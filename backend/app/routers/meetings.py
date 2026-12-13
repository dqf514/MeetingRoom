import asyncio
import logging
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone

import jwt

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy import or_
from sqlalchemy.orm import Session

from .. import lk
from ..ai_service import automatic_ai_recordings, schedule_meeting_ai
from ..avatar_service import user_avatar_url
from ..config import get_settings
from ..db import SessionLocal, get_db
from ..deps import (
    Auth,
    default_tenant,
    enforce_join_rate_limit,
    idempotency_lookup,
    idempotency_store,
    meeting_admin,
    meeting_public,
    optional_user_auth,
    staff_auth,
    user_can_view_meeting_details,
)
from ..errors import AppError
from ..events import emit
from ..mailer import send_email
from ..models import Meeting, MeetingInvitation, MeetingReminder, ParticipantSession, Recording, Tenant, User, new_id, utcnow
from ..scheduling import DEFAULT_TIMEZONE, normalize_reminders, occurrence_starts, schedule_values
from ..settings_service import get_system_settings
from ..pagination import decode_cursor, encode_cursor
from ..schemas import (
    HostTransferOut,
    JoinRequest,
    JoinResponse,
    MediaInvitationOut,
    MediaPermissionOut,
    MediaPermissionRequest,
    MeetingCreate,
    MeetingCreatedOut,
    MeetingInvitationCreate,
    MeetingInvitationResult,
    MeetingListOut,
    MeetingOut,
    MeetingPatch,
    ParticipantIdentityOut,
    ParticipantListOut,
    ParticipantOut,
    ParticipantTokenRequest,
    TrackOut,
)
from ..security import decrypt, encrypt, hash_secret, verify_secret

router = APIRouter(prefix="/meetings", tags=["meetings"])
logger = logging.getLogger("meetingroom")


def _ai_summary_state(db: Session, meeting: Meeting) -> tuple[str, str | None]:
    recordings = db.query(Recording).filter(Recording.meeting_id == meeting.id, Recording.status != "deleted").order_by(Recording.started_at.desc()).all()
    with_summary = next((recording for recording in recordings if recording.summary), None)
    if with_summary:
        return "completed", with_summary.id
    processing = next((recording for recording in recordings if recording.ai_status == "processing" and (recording.ai_metadata or {}).get("summary", True)), None)
    if processing:
        return "processing", processing.id
    failed = next((recording for recording in recordings if recording.ai_status == "failed" and (recording.ai_metadata or {}).get("summary", True)), None)
    if failed:
        return "failed", failed.id
    pending = automatic_ai_recordings(db, meeting)
    if pending:
        return "queued", pending[0].id
    return "none", None


def _participant_names(db: Session, meeting_id: str) -> list[str]:
    sessions = (
        db.query(ParticipantSession)
        .filter(ParticipantSession.meeting_id == meeting_id)
        .order_by(ParticipantSession.joined_at.asc(), ParticipantSession.id.asc())
        .all()
    )
    names = []
    seen = set()
    for session in sessions:
        name = session.display_name.strip()
        if not name:
            continue
        key = f"user:{session.user_id}" if session.user_id else f"name:{name.casefold()}"
        if key in seen:
            continue
        seen.add(key)
        names.append(name)
    return names


def meeting_out(meeting: Meeting, db: Session | None = None, detail_access: bool = True, include_ai: bool = False) -> MeetingOut:
    recording_active = False
    ai_summary_status = "none"
    ai_minutes_recording_id = None
    if include_ai and detail_access and db is not None:
        ai_summary_status, ai_minutes_recording_id = _ai_summary_state(db, meeting)
    if db is not None:
        recording_active = (
            db.query(Recording.id)
            .filter(Recording.meeting_id == meeting.id, Recording.status.in_(["starting", "active"]))
            .first()
            is not None
        )
    return MeetingOut(
        id=meeting.id,
        owner_id=meeting.owner_id,
        meeting_code=meeting.meeting_code,
        title=meeting.title,
        description=meeting.description,
        host_name=meeting.host_name,
        status=meeting.status,
        locked=meeting.locked,
        password_required=bool(meeting.password_hash),
        recording_active=recording_active,
        screen_share_enabled=meeting.screen_share_enabled,
        camera_enabled=meeting.camera_enabled,
        annotation_enabled=meeting.annotation_enabled,
        recording_enabled=meeting.recording_enabled,
        max_participants=meeting.max_participants,
        room_name=meeting.room_name,
        created_at=meeting.created_at,
        started_at=meeting.started_at,
        ended_at=meeting.ended_at,
        expires_at=meeting.expires_at,
        scheduled_start_at=meeting.scheduled_start_at or meeting.created_at,
        scheduled_end_at=meeting.scheduled_end_at,
        recurrence=meeting.recurrence or "none",
        recurrence_until=meeting.recurrence_until,
        series_id=meeting.series_id,
        reminder_minutes=meeting.reminder_minutes or [15],
        email_reminder=meeting.email_reminder,
        desktop_reminder=meeting.desktop_reminder,
        join_url=f"{get_settings().web_base_url.rstrip('/')}/m/{meeting.meeting_code}",
        can_view_details=detail_access,
        participant_names=_participant_names(db, meeting.id) if db is not None and detail_access else [],
        ai_summary_status=ai_summary_status,
        ai_minutes_recording_id=ai_minutes_recording_id,
    )


def _generate_code(db: Session) -> str:
    for _ in range(20):
        code = f"{secrets.randbelow(900_000_000) + 100_000_000}"
        if db.query(Meeting).filter(Meeting.meeting_code == code).first() is None:
            return code
    raise AppError("code_generation_failed", "无法生成会议号，请重试", 500)


async def _start_automatic_recording(meeting_id: str) -> None:
    try:
        with SessionLocal() as db:
            meeting = db.get(Meeting, meeting_id)
            if meeting is None or not meeting.recording_enabled:
                return
            if db.query(Recording).filter(Recording.meeting_id == meeting.id, Recording.status.in_(["starting", "active"])).first():
                return
            room_name = meeting.room_name
            meeting_code = meeting.meeting_code
            tenant_id = meeting.tenant_id
            tenant_slug = (db.get(Tenant, tenant_id) or default_tenant(db)).slug

        if await lk.list_egress(room_name=room_name, active=True):
            return
        recording_id = new_id()
        object_key = f"{tenant_slug}/{meeting_code}/{recording_id}.mp4"
        layout = get_settings().recording_layout
        info = await lk.start_composite_recording(room_name, layout, object_key)
        with SessionLocal() as db:
            db.add(
                Recording(
                    id=recording_id,
                    tenant_id=tenant_id,
                    meeting_id=meeting_id,
                    egress_id=info.egress_id,
                    status="starting",
                    layout=layout,
                    object_key=object_key,
                )
            )
            db.commit()
            emit(db, tenant_id, "recording.started", {"recording_id": recording_id, "meeting_code": meeting_code, "automatic": True})
    except Exception:
        logger.exception("会议自动录制启动失败: %s", meeting_id)


def _send_meeting_invitations(meeting_id: str, password: str, inviter_name: str = "", invitation_ids: list[str] | None = None) -> None:
    with SessionLocal() as db:
        meeting = db.get(Meeting, meeting_id)
        if meeting is None:
            return
        settings = get_system_settings(db, meeting.tenant_id)
        query = db.query(MeetingInvitation).filter(MeetingInvitation.meeting_id == meeting_id)
        if invitation_ids is None:
            query = query.filter(MeetingInvitation.sent_at.is_(None))
        else:
            query = query.filter(MeetingInvitation.id.in_(invitation_ids))
        invitations = query.all()
        for invitation in invitations:
            if not invitation.email:
                invitation.error = "用户未配置邮箱"
                continue
            content = f"{inviter_name or meeting.host_name} 邀请你参加 MeetingRoom 视频会议。\n\n会议主题：{meeting.title}\n会议号：{meeting.meeting_code}\n"
            if meeting.scheduled_start_at:
                content += f"会议时间：{_format_schedule(meeting)}\n"
            if meeting.recurrence != "none":
                content += f"周期规则：{'每周' if meeting.recurrence == 'weekly' else '每月'}重复，各场次可从会议控制台查看\n"
            if meeting.description:
                content += f"会议说明：{meeting.description}\n"
            if password:
                content += f"会议密码：{password}\n"
            content += f"加入链接：{get_settings().web_base_url.rstrip('/')}/m/{meeting.meeting_code}"
            try:
                send_email(settings, invitation.email, f"会议邀请：{meeting.title}", content)
                invitation.sent_at = utcnow()
                invitation.error = ""
            except (OSError, ValueError, RuntimeError) as exc:
                invitation.error = str(exc)
        db.commit()


def _format_schedule(meeting: Meeting) -> str:
    if not meeting.scheduled_start_at or not meeting.scheduled_end_at:
        return "时间待定"
    start = meeting.scheduled_start_at.replace(tzinfo=timezone.utc).astimezone(DEFAULT_TIMEZONE)
    end = meeting.scheduled_end_at.replace(tzinfo=timezone.utc).astimezone(DEFAULT_TIMEZONE)
    return f"{start:%Y-%m-%d %H:%M}–{end:%H:%M}（北京时间）"


def _add_invitations(db: Session, meeting: Meeting, users: list[User], external_emails: list[str]) -> list[MeetingInvitation]:
    invitations = [
        MeetingInvitation(tenant_id=meeting.tenant_id, meeting_id=meeting.id, user_id=user.id, email=user.email)
        for user in users
    ]
    invitations.extend(MeetingInvitation(tenant_id=meeting.tenant_id, meeting_id=meeting.id, email=email) for email in external_emails)
    db.add_all(invitations)
    db.flush()
    return invitations


def _schedule_reminders(db: Session, meeting: Meeting, invitations: list[MeetingInvitation], owner_id: str | None) -> None:
    if not meeting.scheduled_start_at:
        return
    now = utcnow()
    rows: list[MeetingReminder] = []
    covered_users: set[str] = set()
    for invitation in invitations:
        for minute in meeting.reminder_minutes or []:
            remind_at = meeting.scheduled_start_at - timedelta(minutes=minute)
            if remind_at < now - timedelta(minutes=1):
                continue
            if meeting.email_reminder and invitation.email:
                rows.append(MeetingReminder(tenant_id=meeting.tenant_id, meeting_id=meeting.id, user_id=invitation.user_id, email=invitation.email, channel="email", remind_at=remind_at))
            if meeting.desktop_reminder and invitation.user_id:
                rows.append(MeetingReminder(tenant_id=meeting.tenant_id, meeting_id=meeting.id, user_id=invitation.user_id, channel="desktop", remind_at=remind_at))
                covered_users.add(invitation.user_id)
    if owner_id and owner_id not in covered_users:
        owner = db.get(User, owner_id)
        for minute in meeting.reminder_minutes or []:
            remind_at = meeting.scheduled_start_at - timedelta(minutes=minute)
            if remind_at < now - timedelta(minutes=1):
                continue
            if meeting.desktop_reminder:
                rows.append(MeetingReminder(tenant_id=meeting.tenant_id, meeting_id=meeting.id, user_id=owner_id, channel="desktop", remind_at=remind_at))
            if meeting.email_reminder and owner and owner.email:
                rows.append(MeetingReminder(tenant_id=meeting.tenant_id, meeting_id=meeting.id, user_id=owner_id, email=owner.email, channel="email", remind_at=remind_at))
    db.add_all(rows)


@router.post("", response_model=MeetingCreatedOut, status_code=201)
async def create_meeting(
    payload: MeetingCreate,
    request: Request,
    background_tasks: BackgroundTasks,
    auth: Auth = Depends(staff_auth),
    db: Session = Depends(get_db),
):
    endpoint = "POST /api/v1/meetings"
    idem_key = request.headers.get("idempotency-key")
    cached = idempotency_lookup(db, auth.tenant_id, endpoint, idem_key)
    if cached is not None:
        return JSONResponse(cached.response_body, status_code=cached.response_status)

    tenant = db.get(Tenant, auth.tenant_id) or default_tenant(db)
    password = f"{secrets.randbelow(1_000_000):06d}" if payload.password_required else ""
    host_token = secrets.token_urlsafe(24)
    settings = get_settings()
    host_user = None
    if payload.host_user_id:
        host_user = db.query(User).filter(User.id == payload.host_user_id, User.tenant_id == tenant.id, User.active.is_(True)).one_or_none()
        if host_user is None:
            raise AppError("host_user_not_found", "所选主持人账号不存在或已停用", 404)
    current_user = db.get(User, auth.user_id) if auth.user_id else None
    owner_id = host_user.id if host_user else auth.user_id
    host_name = host_user.display_name if host_user else (payload.host_name or (current_user.display_name if current_user else ""))
    if not host_name.strip():
        raise AppError("invalid_host", "请选择主持人账号或填写主持人姓名", 422)

    scheduled_start, scheduled_end, recurrence_until = schedule_values(payload.scheduled_start_at, payload.scheduled_end_at, payload.recurrence, payload.recurrence_until)
    reminder_minutes = normalize_reminders(payload.reminder_minutes)
    participant_ids = list(dict.fromkeys(payload.participant_user_ids))
    invited_users = db.query(User).filter(User.id.in_(participant_ids), User.tenant_id == tenant.id, User.active.is_(True)).all() if participant_ids else []
    if len(invited_users) != len(participant_ids):
        raise AppError("participant_user_not_found", "部分参会用户不存在或已停用", 422)
    external_emails = list(dict.fromkeys(email.strip().lower() for email in payload.external_emails if email.strip()))
    if any(not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email) for email in external_emails):
        raise AppError("invalid_invitation_email", "外部参会邮箱格式不正确", 422)
    internal_emails = {user.email for user in invited_users if user.email}
    external_emails = [email for email in external_emails if email not in internal_emails]
    invited_count = len(invited_users) + len(external_emails)
    if invited_count + 1 > payload.max_participants:
        raise AppError("too_many_invitees", "邀请人数超过会议人数上限", 422)

    starts = occurrence_starts(scheduled_start, payload.recurrence, recurrence_until)
    duration = scheduled_end - scheduled_start
    series_id = new_id() if payload.recurrence != "none" else None
    meeting = None
    for index, occurrence_start in enumerate(starts):
        code = _generate_code(db)
        occurrence_token = host_token if index == 0 else secrets.token_urlsafe(24)
        occurrence = Meeting(
            tenant_id=tenant.id,
            meeting_code=code,
            password_hash=hash_secret(password) if password else "",
            password_enc=encrypt(password) if password else "",
            host_token_hash=hash_secret(occurrence_token),
            owner_id=owner_id,
            title=payload.title,
            description=payload.description.strip(),
            host_name=host_name,
            room_name=f"t_{tenant.slug}_{code}",
            status="scheduled",
            screen_share_enabled=payload.screen_share_enabled,
            camera_enabled=payload.camera_enabled,
            recording_enabled=payload.recording_enabled,
            max_participants=payload.max_participants,
            scheduled_start_at=occurrence_start,
            scheduled_end_at=occurrence_start + duration,
            recurrence=payload.recurrence,
            recurrence_until=recurrence_until,
            series_id=series_id,
            reminder_minutes=reminder_minutes,
            email_reminder=payload.email_reminder,
            desktop_reminder=payload.desktop_reminder,
            expires_at=occurrence_start + duration + timedelta(hours=settings.meeting_ttl_hours),
        )
        db.add(occurrence)
        db.flush()
        invitations = _add_invitations(db, occurrence, invited_users, external_emails)
        _schedule_reminders(db, occurrence, invitations, owner_id)
        if index == 0:
            meeting = occurrence
    db.commit()
    db.refresh(meeting)
    if invited_count:
        inviter_name = current_user.display_name if current_user else host_name
        background_tasks.add_task(_send_meeting_invitations, meeting.id, password, inviter_name)

    body = MeetingCreatedOut(
        **meeting_out(meeting, db).model_dump(),
        password=password,
        host_token=host_token,
        invited_count=invited_count,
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
    if auth.user_id and auth.role != "admin":
        invited = db.query(MeetingInvitation).filter(MeetingInvitation.meeting_id == Meeting.id, MeetingInvitation.user_id == auth.user_id).exists()
        participated = db.query(ParticipantSession).filter(ParticipantSession.meeting_id == Meeting.id, ParticipantSession.user_id == auth.user_id).exists()
        visibility = or_(Meeting.owner_id == auth.user_id, invited, participated)
        if status == "ended":
            query = query.filter(visibility)
        elif not status:
            query = query.filter(or_(Meeting.status != "ended", visibility))
    if status:
        query = query.filter(Meeting.status == status)
    offset = decode_cursor(cursor)
    ordering = (Meeting.scheduled_start_at.asc(), Meeting.id.asc()) if status == "scheduled" else (Meeting.created_at.desc(), Meeting.id.desc())
    items = query.order_by(*ordering).offset(offset).limit(limit + 1).all()
    window = items[:limit]
    next_cursor = encode_cursor(offset + limit) if len(items) > limit else None
    return MeetingListOut(items=[meeting_out(item, db, user_can_view_meeting_details(db, item, auth.user_id) if auth.user_id else True, include_ai=True) for item in window], next_cursor=next_cursor)


@router.get("/{code}", response_model=MeetingOut)
async def get_meeting(meeting: Meeting = Depends(meeting_public), db: Session = Depends(get_db), auth: Auth | None = Depends(optional_user_auth)):
    detail_access = bool(auth and (auth.kind == "api_key" or user_can_view_meeting_details(db, meeting, auth.user_id)))
    return meeting_out(meeting, db, detail_access)


@router.post("/{code}/join", response_model=JoinResponse)
async def join_meeting(
    code: str,
    payload: JoinRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    meeting: Meeting = Depends(meeting_public),
    db: Session = Depends(get_db),
    auth: Auth | None = Depends(optional_user_auth),
):
    enforce_join_rate_limit(request, code)

    if meeting.status == "ended" or (meeting.expires_at and utcnow() > meeting.expires_at):
        raise AppError("meeting_ended", "会议已结束", 410)

    has_host_token = bool(payload.host_token) and verify_secret(payload.host_token, meeting.host_token_hash)
    is_creator = bool(auth and auth.user_id and auth.user_id == meeting.owner_id)
    is_invited_member = False
    if auth and auth.user_id and auth.tenant_id == meeting.tenant_id:
        is_invited_member = (
            db.query(MeetingInvitation.id).filter(MeetingInvitation.meeting_id == meeting.id, MeetingInvitation.user_id == auth.user_id).first() is not None
            or db.query(ParticipantSession.id).filter(ParticipantSession.meeting_id == meeting.id, ParticipantSession.user_id == auth.user_id).first() is not None
        )
    can_join_without_password = has_host_token or is_creator or is_invited_member
    if meeting.locked and not (has_host_token or is_creator):
        raise AppError("meeting_locked", "会议已锁定，无法加入", 423)
    if not can_join_without_password and meeting.password_hash and not verify_secret(payload.password, meeting.password_hash):
        raise AppError("invalid_password", "会议密码错误", 403)

    meeting_password = ""
    if meeting.password_hash:
        if not meeting.password_enc and payload.password and verify_secret(payload.password, meeting.password_hash):
            meeting.password_enc = encrypt(payload.password)
        if meeting.password_enc:
            meeting_password = decrypt(meeting.password_enc)

    tenant = db.get(Tenant, meeting.tenant_id) or default_tenant(db)
    try:
        async with asyncio.timeout(8):
            await lk.ensure_room(
                meeting.room_name,
                max_participants=meeting.max_participants,
                metadata={"tenant_id": tenant.id, "meeting_code": meeting.meeting_code, "title": meeting.title},
            )
            participants = await lk.list_participants(meeting.room_name)
    except AppError:
        raise
    except Exception as exc:
        raise AppError("media_unavailable", f"媒体服务不可用: {exc}", 503) from exc

    current = sum(1 for participant in participants if participant.identity.startswith("u_"))
    if current >= meeting.max_participants:
        raise AppError("meeting_full", "会议人数已达上限", 409)

    host_online = bool(meeting.host_identity) and any(participant.identity == meeting.host_identity for participant in participants)
    is_host = has_host_token or (is_creator and not host_online)
    issued_host_token = None
    if is_host and not has_host_token:
        issued_host_token = secrets.token_urlsafe(24)
        meeting.host_token_hash = hash_secret(issued_host_token)

    identity = f"u_{tenant.slug}_{uuid.uuid4().hex[:12]}"
    if auth and auth.user_id:
        activity_identity = f"user:{auth.user_id}"
    elif payload.client_id and re.fullmatch(r"[A-Za-z0-9_-]{16,64}", payload.client_id):
        activity_identity = f"client:{payload.client_id}"
    else:
        activity_identity = identity
    role = "host" if is_host else "participant"
    previous_identity = meeting.host_identity
    if is_host:
        if previous_identity and previous_identity != identity and any(participant.identity == previous_identity for participant in participants):
            try:
                await lk.set_participant_role(meeting.room_name, previous_identity, "participant", meeting.tenant_id, meeting.meeting_code, meeting.screen_share_enabled, meeting.camera_enabled)
            except Exception as exc:
                raise AppError("media_unavailable", "暂时无法更新原主持人权限，请重试", 503) from exc
        db.query(ParticipantSession).filter(ParticipantSession.meeting_id == meeting.id, ParticipantSession.identity == previous_identity).update({"role": "participant"})
        meeting.host_identity = identity
        meeting.host_name = payload.display_name
    join_user = db.get(User, auth.user_id) if auth and auth.user_id else None
    token = lk.issue_token(
        identity=identity,
        name=payload.display_name,
        room=meeting.room_name,
        role=role,
        tenant_id=tenant.id,
        meeting_code=meeting.meeting_code,
        screen_share_enabled=meeting.screen_share_enabled,
        camera_enabled=meeting.camera_enabled,
        activity_identity=activity_identity,
        avatar_url=user_avatar_url(join_user) if join_user else "",
    )

    start_automatic_recording = is_host and meeting.recording_enabled and not meeting.recording_auto_started
    if start_automatic_recording:
        meeting.recording_auto_started = True

    meeting.empty_since = None
    db.add(
        ParticipantSession(
            tenant_id=tenant.id,
            meeting_id=meeting.id,
            identity=identity,
            user_id=auth.user_id if auth else None,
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
    if start_automatic_recording:
        background_tasks.add_task(_start_automatic_recording, meeting.id)

    return JoinResponse(
        token=token,
        ws_url=get_settings().livekit_public_url,
        meeting=meeting_out(meeting, db),
        participant=ParticipantIdentityOut(identity=identity, display_name=payload.display_name, role=role),
        host_token=issued_host_token,
        meeting_password=meeting_password,
    )


@router.post("/{code}/invitations", response_model=MeetingInvitationResult, status_code=202)
async def invite_meeting_participants(
    payload: MeetingInvitationCreate,
    background_tasks: BackgroundTasks,
    meeting: Meeting = Depends(meeting_public),
    auth: Auth = Depends(staff_auth),
    db: Session = Depends(get_db),
):
    if meeting.status == "ended":
        raise AppError("meeting_ended", "已结束会议不能发送邀请", 409)
    if auth.kind != "user" or not auth.user_id or auth.tenant_id != meeting.tenant_id or not user_can_view_meeting_details(db, meeting, auth.user_id):
        raise AppError("meeting_detail_forbidden", "只有该会议的创建人、受邀人或参会人可以发送邮件邀请", 403)
    inviter = db.get(User, auth.user_id)
    if inviter is None or not inviter.active:
        raise AppError("login_required", "邮件邀请需要有效的登录用户", 401)

    participant_ids = list(dict.fromkeys(payload.participant_user_ids))
    invited_users = db.query(User).filter(User.id.in_(participant_ids), User.tenant_id == meeting.tenant_id, User.active.is_(True)).all() if participant_ids else []
    if len(invited_users) != len(participant_ids):
        raise AppError("participant_user_not_found", "部分参会用户不存在或已停用", 422)
    if any(not user.email for user in invited_users):
        raise AppError("invitation_email_missing", "所选内部参会人中有用户未配置邮箱", 422)
    external_emails = list(dict.fromkeys(email.strip().lower() for email in payload.external_emails if email.strip()))
    if any(not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email) for email in external_emails):
        raise AppError("invalid_invitation_email", "外部参会邮箱格式不正确", 422)

    existing = db.query(MeetingInvitation).filter(MeetingInvitation.meeting_id == meeting.id).all()
    existing_user_ids = {invitation.user_id for invitation in existing if invitation.user_id}
    existing_emails = {invitation.email.strip().lower() for invitation in existing if invitation.email}
    invited_users = [user for user in invited_users if user.id not in existing_user_ids and user.email.lower() not in existing_emails]
    internal_emails = {user.email.lower() for user in invited_users}
    external_emails = [email for email in external_emails if email not in existing_emails and email not in internal_emails]
    invited_count = len(invited_users) + len(external_emails)
    if not invited_count:
        return MeetingInvitationResult(invited_count=0)
    if len(existing) + invited_count + 1 > meeting.max_participants:
        raise AppError("too_many_invitees", "邀请人数超过会议人数上限", 422)

    invitations = _add_invitations(db, meeting, invited_users, external_emails)
    db.commit()
    password = decrypt(meeting.password_enc) if meeting.password_hash else ""
    background_tasks.add_task(_send_meeting_invitations, meeting.id, password, inviter.display_name, [invitation.id for invitation in invitations])
    return MeetingInvitationResult(invited_count=invited_count)


@router.post("/{code}/password/reset")
async def reset_meeting_password(meeting: Meeting = Depends(meeting_admin), db: Session = Depends(get_db)):
    if meeting.status == "ended":
        raise AppError("meeting_ended", "已结束会议不能重置密码", 409)
    password = f"{secrets.randbelow(1_000_000):06d}"
    meeting.password_hash = hash_secret(password)
    meeting.password_enc = encrypt(password)
    db.commit()
    return {"password": password}


@router.post("/{code}/end", response_model=MeetingOut)
async def end_meeting(meeting: Meeting = Depends(meeting_admin), db: Session = Depends(get_db)):
    if meeting.status != "ended":
        try:
            await lk.end_room(meeting.room_name)
        except Exception:
            pass
        _close_meeting(db, meeting)
    return meeting_out(meeting, db)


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
    if payload.host_user_id:
        host_user = db.query(User).filter(User.id == payload.host_user_id, User.tenant_id == meeting.tenant_id, User.active.is_(True)).one_or_none()
        if host_user is None:
            raise AppError("host_user_not_found", "所选主持人账号不存在或已停用", 404)
        meeting.owner_id = host_user.id
        meeting.host_name = host_user.display_name
    if payload.max_participants is not None:
        meeting.max_participants = payload.max_participants
    permissions_changed = (
        (payload.screen_share_enabled is not None and payload.screen_share_enabled != meeting.screen_share_enabled)
        or (payload.camera_enabled is not None and payload.camera_enabled != meeting.camera_enabled)
    )
    if permissions_changed:
        next_screen_share = payload.screen_share_enabled if payload.screen_share_enabled is not None else meeting.screen_share_enabled
        next_camera = payload.camera_enabled if payload.camera_enabled is not None else meeting.camera_enabled
        try:
            participants = await lk.list_participants(meeting.room_name)
            for participant in participants:
                if participant.identity.startswith("u_"):
                    role = participant.attributes.get("role", "participant") if participant.attributes else "participant"
                    await lk.set_participant_role(meeting.room_name, participant.identity, role, meeting.tenant_id, meeting.meeting_code, next_screen_share, next_camera)
        except Exception as exc:
            raise AppError("media_unavailable", "暂时无法更新媒体权限", 503) from exc
    if payload.screen_share_enabled is not None:
        meeting.screen_share_enabled = payload.screen_share_enabled
    if payload.camera_enabled is not None:
        meeting.camera_enabled = payload.camera_enabled
    if payload.recording_enabled is not None:
        meeting.recording_enabled = payload.recording_enabled
    if payload.description is not None:
        meeting.description = payload.description.strip()
    schedule_changed = payload.scheduled_start_at is not None or payload.scheduled_end_at is not None
    reminders_changed = schedule_changed or payload.reminder_minutes is not None or payload.email_reminder is not None or payload.desktop_reminder is not None
    if schedule_changed:
        start, end, _ = schedule_values(payload.scheduled_start_at or meeting.scheduled_start_at, payload.scheduled_end_at or meeting.scheduled_end_at)
        meeting.scheduled_start_at = start
        meeting.scheduled_end_at = end
        meeting.expires_at = end + timedelta(hours=get_settings().meeting_ttl_hours)
    if payload.reminder_minutes is not None:
        meeting.reminder_minutes = normalize_reminders(payload.reminder_minutes)
    if payload.email_reminder is not None:
        meeting.email_reminder = payload.email_reminder
    if payload.desktop_reminder is not None:
        meeting.desktop_reminder = payload.desktop_reminder
    if reminders_changed:
        db.query(MeetingReminder).filter(MeetingReminder.meeting_id == meeting.id, MeetingReminder.status.in_(["pending", "ready"])).delete(synchronize_session=False)
        invitations = db.query(MeetingInvitation).filter(MeetingInvitation.meeting_id == meeting.id).all()
        _schedule_reminders(db, meeting, invitations, meeting.owner_id)
    db.commit()
    db.refresh(meeting)
    try:
        await lk.notify_meeting_settings_changed(meeting.room_name)
    except Exception:
        logger.warning("会议设置变更通知发送失败: %s", meeting.room_name)
    return meeting_out(meeting, db)


@router.post("/{code}/participants/{identity}/host", response_model=HostTransferOut)
async def transfer_host(identity: str, meeting: Meeting = Depends(meeting_admin), db: Session = Depends(get_db)):
    try:
        participants = await lk.list_participants(meeting.room_name)
        target = next((item for item in participants if item.identity == identity), None)
        if target is None:
            raise AppError("participant_not_found", "该成员已离开会议", 404)
        previous_identity = meeting.host_identity
        await lk.set_participant_role(meeting.room_name, identity, "host", meeting.tenant_id, meeting.meeting_code, meeting.screen_share_enabled, meeting.camera_enabled)
        if previous_identity and previous_identity != identity:
            await lk.set_participant_role(meeting.room_name, previous_identity, "participant", meeting.tenant_id, meeting.meeting_code, meeting.screen_share_enabled, meeting.camera_enabled)
    except AppError:
        raise
    except Exception as exc:
        raise AppError("media_unavailable", "暂时无法转让主持人", 503) from exc

    host_token = secrets.token_urlsafe(24)
    meeting.host_token_hash = hash_secret(host_token)
    meeting.host_identity = identity
    meeting.host_name = target.name or identity
    db.query(ParticipantSession).filter(ParticipantSession.meeting_id == meeting.id, ParticipantSession.identity == previous_identity).update({"role": "participant"})
    db.query(ParticipantSession).filter(ParticipantSession.meeting_id == meeting.id, ParticipantSession.identity == identity).update({"role": "host"})
    db.commit()
    return HostTransferOut(host_token=host_token, identity=identity)


@router.post("/{code}/participants/{identity}/host-session", response_model=HostTransferOut)
async def recover_host_session(identity: str, payload: ParticipantTokenRequest, meeting: Meeting = Depends(meeting_public), db: Session = Depends(get_db)):
    if meeting.status == "ended":
        raise AppError("meeting_ended", "会议已结束", 410)
    settings = get_settings()
    try:
        participant = jwt.decode(
            payload.participant_token,
            settings.livekit_api_secret,
            algorithms=["HS256"],
            issuer=settings.livekit_api_key,
            options={"verify_aud": False},
        )
    except jwt.PyJWTError as exc:
        raise AppError("invalid_participant_token", "参会身份已失效，请重新加入会议", 403) from exc
    if (
        participant.get("sub") != identity
        or participant.get("video", {}).get("room") != meeting.room_name
        or participant.get("video", {}).get("roomJoin") is not True
        or participant.get("meeting_code") != meeting.meeting_code
    ):
        raise AppError("media_permission_denied", "参会身份与会议不匹配", 403)
    if meeting.host_identity != identity:
        raise AppError("host_required", "当前身份不是会议主持人", 403)

    host_token = secrets.token_urlsafe(24)
    meeting.host_token_hash = hash_secret(host_token)
    db.commit()
    return HostTransferOut(host_token=host_token, identity=identity)


@router.post("/{code}/participants/{identity}/microphone-invitation", response_model=MediaInvitationOut)
async def invite_participant_microphone(identity: str, meeting: Meeting = Depends(meeting_admin)):
    if meeting.status != "active":
        raise AppError("meeting_not_active", "会议尚未开始，无法邀请发言", 409)
    now = datetime.now(timezone.utc)
    token = jwt.encode(
        {
            "sub": identity,
            "room": meeting.room_name,
            "type": "microphone_invitation",
            "iat": now,
            "exp": now + timedelta(minutes=2),
            "jti": secrets.token_urlsafe(12),
        },
        get_settings().livekit_api_secret,
        algorithm="HS256",
    )
    return MediaInvitationOut(token=token)


@router.post("/{code}/participants/{identity}/microphone", response_model=MediaPermissionOut)
async def accept_participant_microphone(
    identity: str,
    payload: MediaPermissionRequest,
    meeting: Meeting = Depends(meeting_public),
):
    settings = get_settings()
    try:
        invitation = jwt.decode(
            payload.invitation_token,
            settings.livekit_api_secret,
            algorithms=["HS256"],
            options={"verify_aud": False},
        )
        participant = jwt.decode(
            payload.participant_token,
            settings.livekit_api_secret,
            algorithms=["HS256"],
            issuer=settings.livekit_api_key,
            options={"verify_aud": False},
        )
    except jwt.PyJWTError as exc:
        raise AppError("invalid_invitation", "开麦邀请已失效，请让主持人重新邀请", 403) from exc

    if (
        invitation.get("type") != "microphone_invitation"
        or invitation.get("sub") != identity
        or invitation.get("room") != meeting.room_name
        or participant.get("sub") != identity
        or participant.get("video", {}).get("room") != meeting.room_name
        or participant.get("video", {}).get("roomJoin") is not True
    ):
        raise AppError("media_permission_denied", "开麦邀请与参会身份不匹配", 403)

    try:
        await lk.allow_participant_microphone(meeting.room_name, identity, meeting.screen_share_enabled, meeting.camera_enabled)
    except Exception as exc:
        raise AppError("media_unavailable", "暂时无法授予麦克风权限，请稍后重试", 503) from exc
    return MediaPermissionOut(allowed=True)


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
    schedule_meeting_ai(meeting.id)
