from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.orm import Session

import secrets

from .. import lk
from ..ai_service import schedule_meeting_ai
from ..db import get_db
from ..deps import Auth, admin_auth
from ..errors import AppError
from ..events import EVENTS, emit
from ..models import (
    Meeting,
    ParticipantSession,
    Recording,
    WebhookSubscription,
    new_id,
    utcnow,
)
from ..schemas import WebhookCreate, WebhookListOut, WebhookSubscriptionOut
from ..security import encrypt

router = APIRouter(prefix="/webhooks", tags=["webhooks"])

EGRESS_STATUS_MAP = {
    "EGRESS_STARTING": "starting",
    "EGRESS_ACTIVE": "active",
    "EGRESS_ENDING": "active",
    "EGRESS_COMPLETE": "completed",
    "EGRESS_FAILED": "failed",
    "EGRESS_ABORTED": "aborted",
    "EGRESS_LIMIT_REACHED": "failed",
}


def _meeting_event_data(meeting: Meeting) -> dict:
    return {
        "meeting_id": meeting.id,
        "meeting_code": meeting.meeting_code,
        "title": meeting.title,
        "room_name": meeting.room_name,
        "status": meeting.status,
    }


def _handle_livekit_event(db: Session, event) -> None:
    room = event.room
    if not room or not room.name:
        return
    meeting = db.query(Meeting).filter(Meeting.room_name == room.name).one_or_none()
    if meeting is None:
        return

    name = event.event
    if name == "room_started":
        if meeting.status == "scheduled":
            meeting.status = "active"
            meeting.started_at = utcnow()
            emit(db, meeting.tenant_id, "meeting.started", _meeting_event_data(meeting))
    elif name == "room_finished":
        if meeting.status != "ended":
            now = utcnow()
            for session in (
                db.query(ParticipantSession)
                .filter(ParticipantSession.meeting_id == meeting.id, ParticipantSession.left_at.is_(None))
                .all()
            ):
                session.left_at = now
            meeting.empty_since = now
    elif name in {"participant_joined", "participant_left"}:
        participant = event.participant
        if participant is None or not participant.identity.startswith("u_"):
            return
        display_name = participant.name or participant.identity
        role = participant.attributes.get("role", "participant") if participant.attributes else "participant"
        if name == "participant_joined":
            meeting.empty_since = None
            session = (
                db.query(ParticipantSession)
                .filter(
                    ParticipantSession.meeting_id == meeting.id,
                    ParticipantSession.identity == participant.identity,
                    ParticipantSession.left_at.is_(None),
                )
                .one_or_none()
            )
            if session is None:
                db.add(
                    ParticipantSession(
                        tenant_id=meeting.tenant_id,
                        meeting_id=meeting.id,
                        identity=participant.identity,
                        display_name=display_name,
                        role=role,
                    )
                )
            emit(
                db,
                meeting.tenant_id,
                "participant.joined",
                {
                    "meeting_code": meeting.meeting_code,
                    "identity": participant.identity,
                    "display_name": display_name,
                    "role": role,
                },
            )
        else:
            now = utcnow()
            for session in (
                db.query(ParticipantSession)
                .filter(
                    ParticipantSession.meeting_id == meeting.id,
                    ParticipantSession.identity == participant.identity,
                    ParticipantSession.left_at.is_(None),
                )
                .all()
            ):
                session.left_at = now
            db.flush()
            open_sessions = db.query(ParticipantSession).filter(ParticipantSession.meeting_id == meeting.id, ParticipantSession.left_at.is_(None)).count()
            meeting.empty_since = now if open_sessions == 0 else None
            emit(
                db,
                meeting.tenant_id,
                "participant.left",
                {
                    "meeting_code": meeting.meeting_code,
                    "identity": participant.identity,
                    "display_name": display_name,
                    "role": role,
                },
            )
    elif name in {"egress_started", "egress_updated", "egress_ended"}:
        info = event.egress_info
        if info is None:
            return
        recording = db.query(Recording).filter(Recording.egress_id == info.egress_id).one_or_none()
        if recording is None:
            return
        status_name = lk.egress_status_name(info.status)
        recording.status = EGRESS_STATUS_MAP.get(status_name, recording.status)
        if info.error:
            recording.error = info.error
        results = list(info.file_results)
        if results:
            result = results[0]
            if result.filename:
                recording.object_key = result.filename
            # Egress reports duration in nanoseconds.
            recording.duration_sec = int(result.duration / 1_000_000_000) if result.duration else None
            recording.size_bytes = int(result.size) if result.size else None
        if name == "egress_ended":
            recording.ended_at = utcnow()
            event_name = "recording.ready" if recording.status == "completed" else "recording.failed"
            emit(
                db,
                meeting.tenant_id,
                event_name,
                {
                    "recording_id": recording.id,
                    "meeting_code": meeting.meeting_code,
                    "status": recording.status,
                    "duration_sec": recording.duration_sec,
                    "size_bytes": recording.size_bytes,
                    "error": recording.error,
                },
            )
    db.commit()
    if name == "egress_ended" and recording.status == "completed" and meeting.status == "ended":
        schedule_meeting_ai(meeting.id)


@router.post("/livekit", include_in_schema=False)
async def livekit_webhook(request: Request, db: Session = Depends(get_db)):
    body = await request.body()
    try:
        event = lk.verify_webhook(body.decode("utf-8"), request.headers.get("authorization", ""))
    except Exception as exc:
        raise AppError("invalid_webhook_signature", "LiveKit webhook 签名校验失败", 401) from exc
    _handle_livekit_event(db, event)
    return {"ok": True}


@router.get("", response_model=WebhookListOut)
async def list_subscriptions(auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    items = (
        db.query(WebhookSubscription)
        .filter(WebhookSubscription.tenant_id == auth.tenant_id)
        .order_by(WebhookSubscription.created_at.desc())
        .all()
    )
    return WebhookListOut(
        items=[
            WebhookSubscriptionOut(
                id=item.id,
                url=item.url,
                events=item.events or [],
                active=item.active,
                created_at=item.created_at,
            )
            for item in items
        ]
    )


@router.post("", response_model=WebhookSubscriptionOut, status_code=201)
async def create_subscription(
    payload: WebhookCreate,
    auth: Auth = Depends(admin_auth),
    db: Session = Depends(get_db),
):
    if not payload.url.startswith(("http://", "https://")):
        raise AppError("invalid_url", "回调地址必须以 http:// 或 https:// 开头", 422)
    unknown = [name for name in payload.events if name != "*" and name not in EVENTS]
    if unknown:
        raise AppError("invalid_events", f"未知事件: {', '.join(unknown)}", 422)

    secret = payload.secret or secrets.token_urlsafe(24)
    subscription = WebhookSubscription(
        id=new_id(),
        tenant_id=auth.tenant_id,
        url=payload.url,
        secret_enc=encrypt(secret),
        events=payload.events,
        active=True,
    )
    db.add(subscription)
    db.commit()
    return WebhookSubscriptionOut(
        id=subscription.id,
        url=subscription.url,
        events=subscription.events,
        active=subscription.active,
        created_at=subscription.created_at,
    )


@router.delete("/{subscription_id}", status_code=204)
async def delete_subscription(
    subscription_id: str,
    auth: Auth = Depends(admin_auth),
    db: Session = Depends(get_db),
):
    subscription = (
        db.query(WebhookSubscription)
        .filter(WebhookSubscription.id == subscription_id, WebhookSubscription.tenant_id == auth.tenant_id)
        .one_or_none()
    )
    if subscription is None:
        raise AppError("subscription_not_found", "回调订阅不存在", 404)
    db.delete(subscription)
    db.commit()
    return Response(status_code=204)
