import secrets
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from .. import lk
from ..config import get_settings
from ..db import get_db
from ..deps import (
    Auth,
    default_tenant,
    enforce_join_rate_limit,
    idempotency_lookup,
    idempotency_store,
    meeting_admin,
    meeting_public,
    staff_auth,
)
from ..errors import AppError
from ..events import emit
from ..models import Meeting, ParticipantSession, Tenant, utcnow
from ..pagination import decode_cursor, page
from ..schemas import (
    JoinRequest,
    JoinResponse,
    MeetingCreate,
    MeetingCreatedOut,
    MeetingListOut,
    MeetingOut,
    MeetingPatch,
    ParticipantIdentityOut,
    ParticipantListOut,
    ParticipantOut,
    TrackOut,
)
from ..security import hash_secret, verify_secret

router = APIRouter(prefix="/meetings", tags=["meetings"])


def meeting_out(meeting: Meeting) -> MeetingOut:
    return MeetingOut(
        id=meeting.id,
        meeting_code=meeting.meeting_code,
        title=meeting.title,
        host_name=meeting.host_name,
        status=meeting.status,
        locked=meeting.locked,
        max_participants=meeting.max_participants,
        room_name=meeting.room_name,
        created_at=meeting.created_at,
        started_at=meeting.started_at,
        ended_at=meeting.ended_at,
        expires_at=meeting.expires_at,
        join_url=f"{get_settings().web_base_url.rstrip('/')}/m/{meeting.meeting_code}",
    )


def _generate_code(db: Session) -> str:
    for _ in range(20):
        code = f"{secrets.randbelow(900_000_000) + 100_000_000}"
        if db.query(Meeting).filter(Meeting.meeting_code == code).first() is None:
            return code
    raise AppError("code_generation_failed", "无法生成会议号，请重试", 500)


@router.post("", response_model=MeetingCreatedOut, status_code=201)
async def create_meeting(
    payload: MeetingCreate,
    request: Request,
    auth: Auth = Depends(staff_auth),
    db: Session = Depends(get_db),
):
    endpoint = "POST /api/v1/meetings"
    idem_key = request.headers.get("idempotency-key")
    cached = idempotency_lookup(db, auth.tenant_id, endpoint, idem_key)
    if cached is not None:
        return JSONResponse(cached.response_body, status_code=cached.response_status)

    tenant = db.get(Tenant, auth.tenant_id) or default_tenant(db)
    code = _generate_code(db)
    password = f"{secrets.randbelow(1_000_000):06d}"
    host_token = secrets.token_urlsafe(24)
    settings = get_settings()

    meeting = Meeting(
        tenant_id=tenant.id,
        meeting_code=code,
        password_hash=hash_secret(password),
        host_token_hash=hash_secret(host_token),
        title=payload.title,
        host_name=payload.host_name,
        room_name=f"t_{tenant.slug}_{code}",
        status="scheduled",
        max_participants=payload.max_participants,
        expires_at=utcnow() + timedelta(hours=settings.meeting_ttl_hours),
    )
    db.add(meeting)
    db.commit()
    db.refresh(meeting)

    body = MeetingCreatedOut(
        **meeting_out(meeting).model_dump(),
        password=password,
        host_token=host_token,
    ).model_dump(mode="json")
    idempotency_store(db, tenant.id, endpoint, idem_key, 201, body)
    return JSONResponse(body, status_code=201)


@router.get("", response_model=MeetingListOut)
async def list_meetings(
    status: str | None = None,
    limit: int = Query(default=20, ge=1, le=100),
    cursor: str | None = None,
    auth: Auth = Depends(staff_auth),
    db: Session = Depends(get_db),
):
    query = db.query(Meeting).filter(Meeting.tenant_id == auth.tenant_id)
    if status:
        query = query.filter(Meeting.status == status)
    items = query.order_by(Meeting.created_at.desc()).all()
    window, next_cursor = page(items, limit, decode_cursor(cursor))
    return MeetingListOut(items=[meeting_out(item) for item in window], next_cursor=next_cursor)


@router.get("/{code}", response_model=MeetingOut)
async def get_meeting(meeting: Meeting = Depends(meeting_public)):
    return meeting_out(meeting)


@router.post("/{code}/join", response_model=JoinResponse)
async def join_meeting(
    code: str,
    payload: JoinRequest,
    request: Request,
    meeting: Meeting = Depends(meeting_public),
    db: Session = Depends(get_db),
):
    enforce_join_rate_limit(request, code)

    if meeting.status == "ended" or (meeting.expires_at and utcnow() > meeting.expires_at):
        raise AppError("meeting_ended", "会议已结束", 410)

    is_host = bool(payload.host_token) and verify_secret(payload.host_token, meeting.host_token_hash)
    if meeting.locked and not is_host:
        raise AppError("meeting_locked", "会议已锁定，无法加入", 423)
    if not is_host and not verify_secret(payload.password, meeting.password_hash):
        raise AppError("invalid_password", "会议密码错误", 403)

    tenant = db.get(Tenant, meeting.tenant_id) or default_tenant(db)
    try:
        await lk.ensure_room(
            meeting.room_name,
            max_participants=meeting.max_participants,
            metadata={"tenant_id": tenant.id, "meeting_code": meeting.meeting_code, "title": meeting.title},
        )
        current = await lk.count_participants(meeting.room_name)
    except AppError:
        raise
    except Exception as exc:
        raise AppError("media_unavailable", f"媒体服务不可用: {exc}", 503) from exc

    if current >= meeting.max_participants:
        raise AppError("meeting_full", "会议人数已达上限", 409)

    identity = f"u_{tenant.slug}_{uuid.uuid4().hex[:12]}"
    role = "host" if is_host else "participant"
    token = lk.issue_token(
        identity=identity,
        name=payload.display_name,
        room=meeting.room_name,
        role=role,
        tenant_id=tenant.id,
        meeting_code=meeting.meeting_code,
    )

    db.add(
        ParticipantSession(
            tenant_id=tenant.id,
            meeting_id=meeting.id,
            identity=identity,
            display_name=payload.display_name,
            role=role,
            client=payload.client,
        )
    )
    if meeting.status == "scheduled":
        meeting.status = "active"
        meeting.started_at = utcnow()
        emit(db, tenant.id, "meeting.started", _meeting_event_data(meeting))
    db.commit()

    return JoinResponse(
        token=token,
        ws_url=get_settings().livekit_public_url,
        meeting=meeting_out(meeting),
        participant=ParticipantIdentityOut(identity=identity, display_name=payload.display_name, role=role),
    )


@router.post("/{code}/end", response_model=MeetingOut)
async def end_meeting(meeting: Meeting = Depends(meeting_admin), db: Session = Depends(get_db)):
    if meeting.status != "ended":
        try:
            await lk.end_room(meeting.room_name)
        except Exception:
            pass
        _close_meeting(db, meeting)
    return meeting_out(meeting)


@router.patch("/{code}", response_model=MeetingOut)
async def update_meeting(
    payload: MeetingPatch,
    meeting: Meeting = Depends(meeting_admin),
    db: Session = Depends(get_db),
):
    if payload.locked is not None:
        meeting.locked = payload.locked
    if payload.title is not None:
        meeting.title = payload.title
    if payload.max_participants is not None:
        meeting.max_participants = payload.max_participants
    db.commit()
    db.refresh(meeting)
    return meeting_out(meeting)


@router.get("/{code}/participants", response_model=ParticipantListOut)
async def list_participants(meeting: Meeting = Depends(meeting_admin)):
    if meeting.status != "active":
        return ParticipantListOut(items=[])
    try:
        infos = await lk.list_participants(meeting.room_name)
    except Exception:
        return ParticipantListOut(items=[])

    items = []
    for info in infos:
        if not info.identity.startswith("u_"):
            continue
        items.append(
            ParticipantOut(
                identity=info.identity,
                display_name=info.name or info.identity,
                role=info.attributes.get("role", "participant"),
                joined_at=datetime.fromtimestamp(info.joined_at, tz=timezone.utc)
                .isoformat()
                .replace("+00:00", "Z"),
                is_publisher=info.is_publisher,
                tracks=[
                    TrackOut(
                        sid=track.sid,
                        source=lk.track_source_name(track.source),
                        kind=lk.track_kind_name(track.type),
                        muted=track.muted,
                    )
                    for track in info.tracks
                ],
            )
        )
    return ParticipantListOut(items=items)


def _meeting_event_data(meeting: Meeting) -> dict:
    return {
        "meeting_id": meeting.id,
        "meeting_code": meeting.meeting_code,
        "title": meeting.title,
        "room_name": meeting.room_name,
        "status": meeting.status,
    }


def _close_meeting(db: Session, meeting: Meeting) -> None:
    now = utcnow()
    meeting.status = "ended"
    meeting.ended_at = now
    for session in (
        db.query(ParticipantSession)
        .filter(ParticipantSession.meeting_id == meeting.id, ParticipantSession.left_at.is_(None))
        .all()
    ):
        session.left_at = now
    emit(db, meeting.tenant_id, "meeting.ended", _meeting_event_data(meeting))
    db.commit()
