import asyncio
import base64
import binascii
import mimetypes
import math
import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, Query, Request
from livekit import api as lkapi
from sqlalchemy.orm import Session

from .. import lk, storage
from ..config import get_settings
from ..db import get_db
from ..deps import meeting_admin, meeting_public, meeting_read, participant_claims
from ..errors import AppError
from ..models import ChatMessage, Meeting, MeetingActivity, ParticipantSession, new_id, utcnow
from ..schemas import (
    ActivityListOut,
    ActivityOut,
    AnnotationCreate,
    AnnotationSettings,
    ChatCreate,
    ChatFileCreate,
    ChatListOut,
    ChatMessageOut,
    CheckInCreate,
    CollaborationStateOut,
    PollCreate,
    VoteCreate,
)
from ..settings_service import get_system_settings

router = APIRouter(prefix="/meetings/{code}", tags=["collaboration"])


@dataclass
class ParticipantContext:
    identity: str
    name: str
    activity_identity: str


async def current_participant(request: Request, meeting: Meeting = Depends(meeting_public), db: Session = Depends(get_db)) -> ParticipantContext:
    if meeting.status == "ended":
        raise AppError("meeting_ended", "会议已结束", 410)
    token = request.headers.get("x-participant-token", "")
    claims = participant_claims(token, meeting)
    identity = claims["sub"]
    session = (
        db.query(ParticipantSession)
        .filter(ParticipantSession.meeting_id == meeting.id, ParticipantSession.identity == identity, ParticipantSession.left_at.is_(None))
        .first()
    )
    if session is None:
        raise AppError("forbidden", "你当前不在该会议中", 403)
    return ParticipantContext(identity=identity, name=session.display_name, activity_identity=claims.get("activity_identity", identity))


def chat_out(message: ChatMessage) -> ChatMessageOut:
    download_url = None
    if message.kind == "file" and message.file_key:
        download_url = storage.presign_download(message.file_key, get_settings().download_url_ttl_seconds)
    return ChatMessageOut(
        id=message.id,
        kind=message.kind,
        author_identity=message.author_identity,
        author_name=message.author_name,
        content=message.content,
        file_name=message.file_name,
        file_size=message.file_size,
        mime_type=message.mime_type,
        download_url=download_url,
        created_at=message.created_at,
    )


def activity_out(activity: MeetingActivity) -> ActivityOut:
    return ActivityOut(
        id=activity.id,
        kind=activity.kind,
        actor_identity=activity.actor_identity,
        actor_name=activity.actor_name,
        payload=activity.payload,
        created_at=activity.created_at,
    )


async def notify_collaboration_changed(meeting: Meeting) -> None:
    try:
        await lk.notify_collaboration_changed(meeting.room_name)
    except Exception:
        return


def latest_activity(db: Session, meeting: Meeting, kind: str) -> MeetingActivity | None:
    return (
        db.query(MeetingActivity)
        .filter(MeetingActivity.meeting_id == meeting.id, MeetingActivity.kind == kind)
        .order_by(MeetingActivity.created_at.desc(), MeetingActivity.id.desc())
        .first()
    )


def poll_state(db: Session, meeting: Meeting, participant: ParticipantContext) -> dict | None:
    poll = latest_activity(db, meeting, "poll")
    if poll is None or not poll.payload.get("active"):
        return None
    votes = [item for item in db.query(MeetingActivity).filter(MeetingActivity.meeting_id == meeting.id, MeetingActivity.kind == "poll_vote").all() if item.payload.get("poll_id") == poll.id]
    counts = [0] * len(poll.payload.get("options", []))
    user_vote = None
    for vote in votes:
        index = vote.payload.get("option_index", -1)
        if 0 <= index < len(counts):
            counts[index] += 1
        if vote.actor_identity == participant.activity_identity:
            user_vote = index
    anonymous = bool(poll.payload.get("anonymous"))
    is_host = meeting.host_identity == participant.identity
    ballots = []
    if is_host and not anonymous:
        ballots = [
            {
                "identity": vote.actor_identity,
                "name": vote.actor_name,
                "option_index": vote.payload.get("option_index", -1),
                "created_at": vote.created_at.isoformat(),
            }
            for vote in votes
        ]
    return {
        "id": poll.id,
        "question": poll.payload["question"],
        "options": poll.payload["options"],
        "anonymous": anonymous,
        "votes": counts,
        "total": len(votes),
        "user_vote": user_vote,
        "host_name": poll.actor_name,
        "created_at": poll.created_at.isoformat(),
        "ballots": ballots,
    }


def checkin_state(db: Session, meeting: Meeting, participant: ParticipantContext) -> dict | None:
    checkin = latest_activity(db, meeting, "checkin")
    if checkin is None or not checkin.payload.get("active"):
        return None
    deadline = datetime.fromisoformat(checkin.payload["deadline"])
    if deadline <= datetime.now(timezone.utc):
        return None
    responses = [item for item in db.query(MeetingActivity).filter(MeetingActivity.meeting_id == meeting.id, MeetingActivity.kind == "checkin_response").all() if item.payload.get("checkin_id") == checkin.id]
    return {
        "id": checkin.id,
        "deadline": checkin.payload["deadline"],
        "host_name": checkin.actor_name,
        "responses": [{"identity": item.actor_identity, "name": item.actor_name, "created_at": item.created_at.isoformat()} for item in responses],
        "responded": any(item.actor_identity == participant.activity_identity for item in responses),
    }


@router.get("/collaboration", response_model=CollaborationStateOut)
async def collaboration_state(meeting: Meeting = Depends(meeting_public), participant: ParticipantContext = Depends(current_participant), db: Session = Depends(get_db)):
    return CollaborationStateOut(active_poll=poll_state(db, meeting, participant), active_checkin=checkin_state(db, meeting, participant))


async def notify_annotations_changed(meeting: Meeting) -> None:
    try:
        await lk.notify_annotations_changed(meeting.room_name)
    except Exception:
        return


def annotation_out(activity: MeetingActivity) -> dict:
    return {
        "id": activity.id,
        "kind": activity.payload["annotation_kind"],
        "color": activity.payload["color"],
        "width": activity.payload["width"],
        "points": activity.payload["points"],
        "text": activity.payload.get("text", ""),
        "author_identity": activity.actor_identity,
        "author_name": activity.actor_name,
        "created_at": activity.created_at.isoformat(),
    }


async def is_screen_presenter(meeting: Meeting, identity: str) -> bool:
    participants = await lk.list_participants(meeting.room_name)
    participant = next((item for item in participants if item.identity == identity), None)
    return bool(participant and any(track.source == lkapi.TrackSource.SCREEN_SHARE for track in participant.tracks))


async def annotation_editor_allowed(meeting: Meeting, identity: str) -> bool:
    return meeting.annotation_enabled or await is_screen_presenter(meeting, identity)


@router.post("/annotations/session")
async def start_annotation_session(meeting: Meeting = Depends(meeting_public), participant: ParticipantContext = Depends(current_participant), db: Session = Depends(get_db)):
    if not await is_screen_presenter(meeting, participant.identity):
        raise AppError("annotation_permission_denied", "仅当前共享者可开始标记会话", 403)
    if meeting.annotation_owner_identity:
        db.query(MeetingActivity).filter(MeetingActivity.meeting_id == meeting.id, MeetingActivity.kind == "annotation").delete(synchronize_session=False)
    meeting.annotation_owner_identity = participant.identity
    db.commit()
    await notify_annotations_changed(meeting)
    return {"owner_identity": participant.identity}


@router.delete("/annotations/session")
async def end_annotation_session(meeting: Meeting = Depends(meeting_public), participant: ParticipantContext = Depends(current_participant), db: Session = Depends(get_db)):
    if meeting.annotation_owner_identity != participant.identity and meeting.host_identity != participant.identity:
        raise AppError("annotation_permission_denied", "仅共享者或主持人可结束标记会话", 403)
    db.query(MeetingActivity).filter(MeetingActivity.meeting_id == meeting.id, MeetingActivity.kind == "annotation").delete(synchronize_session=False)
    meeting.annotation_owner_identity = None
    db.commit()
    await notify_annotations_changed(meeting)
    return {"ok": True}


@router.get("/annotations")
async def list_annotations(meeting: Meeting = Depends(meeting_public), _participant: ParticipantContext = Depends(current_participant), db: Session = Depends(get_db)):
    items = db.query(MeetingActivity).filter(MeetingActivity.meeting_id == meeting.id, MeetingActivity.kind == "annotation").order_by(MeetingActivity.created_at.asc()).all()
    return {"items": [annotation_out(item) for item in items]}


@router.post("/annotations", status_code=201)
async def create_annotation(payload: AnnotationCreate, meeting: Meeting = Depends(meeting_public), participant: ParticipantContext = Depends(current_participant), db: Session = Depends(get_db)):
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", payload.color):
        raise AppError("invalid_annotation", "标记颜色无效", 422)
    if any(len(point) != 2 or not all(math.isfinite(value) and 0 <= value <= 1 for value in point) for point in payload.points):
        raise AppError("invalid_annotation", "标记坐标无效", 422)
    if (payload.kind == "pen" and len(payload.points) < 2) or (payload.kind in {"rect", "ellipse"} and len(payload.points) != 2) or (payload.kind == "text" and (len(payload.points) != 1 or not payload.text.strip())):
        raise AppError("invalid_annotation", "标记内容不完整", 422)
    if not await annotation_editor_allowed(meeting, participant.identity):
        raise AppError("annotation_permission_denied", "仅共享者可在共享画面标记，主持人可开启共同标记", 403)
    activity = MeetingActivity(
        tenant_id=meeting.tenant_id,
        meeting_id=meeting.id,
        kind="annotation",
        actor_identity=participant.identity,
        actor_name=participant.name,
        payload={
            "annotation_kind": payload.kind,
            "color": payload.color,
            "width": payload.width,
            "points": payload.points,
            "text": payload.text.strip(),
        },
    )
    db.add(activity)
    db.commit()
    await notify_annotations_changed(meeting)
    return annotation_out(activity)


@router.delete("/annotations/{annotation_id}")
async def delete_annotation(annotation_id: str, meeting: Meeting = Depends(meeting_public), participant: ParticipantContext = Depends(current_participant), db: Session = Depends(get_db)):
    activity = db.get(MeetingActivity, annotation_id)
    if activity is None or activity.meeting_id != meeting.id or activity.kind != "annotation":
        raise AppError("annotation_not_found", "标记不存在", 404)
    if activity.actor_identity != participant.identity and meeting.host_identity != participant.identity:
        raise AppError("annotation_permission_denied", "只能撤销自己的标记", 403)
    db.delete(activity)
    db.commit()
    await notify_annotations_changed(meeting)
    return {"ok": True}


@router.delete("/annotations")
async def clear_annotations(meeting: Meeting = Depends(meeting_admin), db: Session = Depends(get_db)):
    db.query(MeetingActivity).filter(MeetingActivity.meeting_id == meeting.id, MeetingActivity.kind == "annotation").delete(synchronize_session=False)
    meeting.annotation_owner_identity = None
    db.commit()
    await notify_annotations_changed(meeting)
    return {"ok": True}


@router.put("/annotations/settings")
async def update_annotation_settings(payload: AnnotationSettings, meeting: Meeting = Depends(meeting_admin), db: Session = Depends(get_db)):
    meeting.annotation_enabled = payload.enabled
    db.commit()
    await notify_annotations_changed(meeting)
    return {"enabled": meeting.annotation_enabled}


@router.get("/chat", response_model=ChatListOut)
async def list_chat(after_id: str | None = Query(default=None), meeting: Meeting = Depends(meeting_public), _participant: ParticipantContext = Depends(current_participant), db: Session = Depends(get_db)):
    query = db.query(ChatMessage).filter(ChatMessage.meeting_id == meeting.id)
    if after_id:
        after = db.get(ChatMessage, after_id)
        if after and after.meeting_id == meeting.id:
            query = query.filter(ChatMessage.created_at > after.created_at)
    items = query.order_by(ChatMessage.created_at.asc()).limit(100).all()
    return ChatListOut(items=[chat_out(item) for item in items])


@router.post("/chat", response_model=ChatMessageOut, status_code=201)
async def send_chat(payload: ChatCreate, meeting: Meeting = Depends(meeting_public), participant: ParticipantContext = Depends(current_participant), db: Session = Depends(get_db)):
    content = payload.content.strip()
    if not content:
        raise AppError("invalid_message", "消息不能为空", 422)
    message = ChatMessage(tenant_id=meeting.tenant_id, meeting_id=meeting.id, author_identity=participant.identity, author_name=participant.name, kind="text", content=content)
    db.add(message)
    db.commit()
    return chat_out(message)


@router.post("/chat/file", response_model=ChatMessageOut, status_code=201)
async def send_chat_file(payload: ChatFileCreate, meeting: Meeting = Depends(meeting_public), participant: ParticipantContext = Depends(current_participant), db: Session = Depends(get_db)):
    settings = get_system_settings(db, meeting.tenant_id)
    file_name = Path(payload.file_name).name.strip()
    extension = Path(file_name).suffix.lower().lstrip(".")
    allowed = {item.lower().lstrip(".") for item in settings.allowed_file_extensions}
    if not extension or extension not in allowed:
        raise AppError("file_type_not_allowed", f"不支持 .{extension or '未知'} 文件，允许格式：{', '.join(sorted(allowed))}", 422)
    encoded = payload.content_base64
    if encoded.startswith("data:"):
        encoded = encoded.split(",", 1)[-1]
    if len(encoded) > settings.max_file_size_bytes * 4 // 3 + 16:
        raise AppError("file_too_large", f"文件超过 {settings.max_file_size_bytes // 1024 // 1024} MB 限制", 413)
    try:
        content = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise AppError("invalid_file", "文件内容无法解析", 422) from exc
    if not content or len(content) > settings.max_file_size_bytes:
        raise AppError("file_too_large", f"文件超过 {settings.max_file_size_bytes // 1024 // 1024} MB 限制", 413)

    mime_type = mimetypes.guess_type(file_name)[0] or "application/octet-stream"
    object_key = f"chat/{meeting.meeting_code}/{new_id()}/{file_name}"
    try:
        await asyncio.to_thread(storage.upload_bytes, object_key, content, mime_type)
    except Exception as exc:
        raise AppError("storage_unavailable", "文件上传失败，请稍后重试", 503) from exc
    message = ChatMessage(
        tenant_id=meeting.tenant_id,
        meeting_id=meeting.id,
        author_identity=participant.identity,
        author_name=participant.name,
        kind="file",
        content=file_name,
        file_key=object_key,
        file_name=file_name,
        file_size=len(content),
        mime_type=mime_type,
    )
    db.add(message)
    db.commit()
    return chat_out(message)


@router.post("/polls", status_code=201)
async def create_poll(payload: PollCreate, meeting: Meeting = Depends(meeting_admin), db: Session = Depends(get_db)):
    question = payload.question.strip()
    options = [option.strip() for option in payload.options]
    if not question or any(not option for option in options):
        raise AppError("invalid_poll", "投票问题和选项不能为空", 422)
    options.append("弃权（都可以）")
    poll = MeetingActivity(tenant_id=meeting.tenant_id, meeting_id=meeting.id, kind="poll", actor_name=meeting.host_name, payload={"question": question, "options": options, "anonymous": payload.anonymous, "active": True})
    db.add(poll)
    db.commit()
    await notify_collaboration_changed(meeting)
    return {"id": poll.id}


@router.post("/polls/{poll_id}/votes", status_code=201)
async def vote_poll(poll_id: str, payload: VoteCreate, meeting: Meeting = Depends(meeting_public), participant: ParticipantContext = Depends(current_participant), db: Session = Depends(get_db)):
    poll = db.get(MeetingActivity, poll_id)
    if poll is None or poll.meeting_id != meeting.id or poll.kind != "poll" or not poll.payload.get("active"):
        raise AppError("poll_closed", "投票不存在或已结束", 409)
    if payload.option_index >= len(poll.payload.get("options", [])):
        raise AppError("invalid_vote", "投票选项无效", 422)
    existing = [item for item in db.query(MeetingActivity).filter(MeetingActivity.meeting_id == meeting.id, MeetingActivity.kind == "poll_vote", MeetingActivity.actor_identity == participant.activity_identity).all() if item.payload.get("poll_id") == poll_id]
    if existing:
        raise AppError("already_voted", "你已经投过票了", 409)
    vote = MeetingActivity(tenant_id=meeting.tenant_id, meeting_id=meeting.id, kind="poll_vote", actor_identity=participant.activity_identity, actor_name=participant.name, payload={"poll_id": poll_id, "option_index": payload.option_index})
    db.add(vote)
    db.commit()
    await notify_collaboration_changed(meeting)
    return {"ok": True}


@router.post("/polls/{poll_id}/close")
async def close_poll(poll_id: str, meeting: Meeting = Depends(meeting_admin), db: Session = Depends(get_db)):
    poll = db.get(MeetingActivity, poll_id)
    if poll is None or poll.meeting_id != meeting.id or poll.kind != "poll":
        raise AppError("poll_closed", "投票不存在", 404)
    poll.payload = {**poll.payload, "active": False}
    db.commit()
    await notify_collaboration_changed(meeting)
    return {"ok": True}


@router.post("/checkin", status_code=201)
async def start_checkin(payload: CheckInCreate, meeting: Meeting = Depends(meeting_admin), db: Session = Depends(get_db)):
    previous = latest_activity(db, meeting, "checkin")
    if previous and previous.payload.get("active"):
        previous.payload = {**previous.payload, "active": False}
    deadline = datetime.now(timezone.utc) + timedelta(seconds=payload.duration_seconds)
    checkin = MeetingActivity(tenant_id=meeting.tenant_id, meeting_id=meeting.id, kind="checkin", actor_name=meeting.host_name, payload={"active": True, "deadline": deadline.isoformat()})
    db.add(checkin)
    db.commit()
    await notify_collaboration_changed(meeting)
    return {"id": checkin.id, "deadline": deadline.isoformat()}


@router.post("/checkin/{checkin_id}", status_code=201)
async def respond_checkin(checkin_id: str, meeting: Meeting = Depends(meeting_public), participant: ParticipantContext = Depends(current_participant), db: Session = Depends(get_db)):
    checkin = db.get(MeetingActivity, checkin_id)
    if checkin is None or checkin.meeting_id != meeting.id or checkin.kind != "checkin" or not checkin.payload.get("active"):
        raise AppError("checkin_closed", "签到不存在或已结束", 409)
    if datetime.fromisoformat(checkin.payload["deadline"]) <= datetime.now(timezone.utc):
        raise AppError("checkin_closed", "签到已截止", 409)
    existing = [item for item in db.query(MeetingActivity).filter(MeetingActivity.meeting_id == meeting.id, MeetingActivity.kind == "checkin_response", MeetingActivity.actor_identity == participant.activity_identity).all() if item.payload.get("checkin_id") == checkin_id]
    if existing:
        raise AppError("already_checked_in", "你已完成本次签到", 409)
    response = MeetingActivity(tenant_id=meeting.tenant_id, meeting_id=meeting.id, kind="checkin_response", actor_identity=participant.activity_identity, actor_name=participant.name, payload={"checkin_id": checkin_id})
    db.add(response)
    db.commit()
    await notify_collaboration_changed(meeting)
    return {"ok": True}


@router.get("/activities", response_model=ActivityListOut)
async def meeting_activities(meeting: Meeting = Depends(meeting_read), db: Session = Depends(get_db)):
    activities = []
    for item in db.query(MeetingActivity).filter(MeetingActivity.meeting_id == meeting.id).all():
        output = activity_out(item)
        if item.kind == "poll_vote":
            poll = db.get(MeetingActivity, item.payload.get("poll_id", ""))
            if poll and poll.payload.get("anonymous"):
                output.actor_identity = "anonymous"
                output.actor_name = "匿名参会者"
        activities.append(output)
    chats = [
        ActivityOut(
            id=item.id,
            kind="chat_file" if item.kind == "file" else "chat",
            actor_identity=item.author_identity,
            actor_name=item.author_name,
            payload={
                "content": item.content,
                "file_name": item.file_name,
                "file_size": item.file_size,
                "mime_type": item.mime_type,
                "download_url": storage.presign_download(item.file_key, get_settings().download_url_ttl_seconds) if item.file_key else None,
            },
            created_at=item.created_at,
        )
        for item in db.query(ChatMessage).filter(ChatMessage.meeting_id == meeting.id).all()
    ]
    return ActivityListOut(items=sorted([*activities, *chats], key=lambda item: item.created_at))
