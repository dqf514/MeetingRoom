from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse, Response
from sqlalchemy import or_
from sqlalchemy.orm import Session

from .. import lk, storage
from ..ai_service import schedule_recording_ai
from ..config import get_settings
from ..db import get_db
from ..deps import (
    Auth,
    idempotency_lookup,
    idempotency_store,
    meeting_admin,
    meeting_read,
    recording_admin,
    staff_auth,
)
from ..errors import AppError
from ..events import emit
from ..minutes_service import markdown_to_html, summary_document
from ..models import Meeting, MeetingInvitation, ParticipantSession, Recording, Tenant, new_id, utcnow
from ..pagination import decode_cursor, encode_cursor
from ..schemas import RecordingCreate, RecordingListOut, RecordingMinutesOut, RecordingOut
from ..settings_service import get_system_settings

router = APIRouter(tags=["recordings"])

VALID_LAYOUTS = {"grid", "speaker", "single-speaker"}


def recording_out(recording: Recording, meeting_code: str, download_url: str | None = None) -> RecordingOut:
    return RecordingOut(
        id=recording.id,
        meeting_code=meeting_code,
        status=recording.status,
        layout=recording.layout,
        started_at=recording.started_at,
        ended_at=recording.ended_at,
        duration_sec=recording.duration_sec,
        size_bytes=recording.size_bytes,
        error=recording.error,
        deleted_at=recording.deleted_at,
        transcript=recording.transcript,
        transcript_segments=recording.transcript_segments or [],
        summary=recording.summary,
        ai_status=recording.ai_status,
        ai_stage=recording.ai_stage,
        ai_metadata=recording.ai_metadata or {},
        ai_error=recording.ai_error,
        download_url=download_url,
    )


def _normalize_layout(layout: str | None) -> str:
    value = (layout or get_settings().recording_layout).strip()
    base = value.removesuffix("-light")
    if base not in VALID_LAYOUTS:
        raise AppError("invalid_layout", f"不支持的录制布局: {value}", 422)
    return value


@router.post("/meetings/{code}/recordings", response_model=RecordingOut, status_code=201)
async def start_recording(
    code: str,
    payload: RecordingCreate,
    request: Request,
    meeting: Meeting = Depends(meeting_admin),
    db: Session = Depends(get_db),
):
    endpoint = f"POST /api/v1/meetings/{code}/recordings"
    idem_key = request.headers.get("idempotency-key")
    cached = idempotency_lookup(db, meeting.tenant_id, endpoint, idem_key)
    if cached is not None:
        return JSONResponse(cached.response_body, status_code=cached.response_status)

    if meeting.status != "active":
        raise AppError("meeting_not_active", "会议尚未开始，无法录制", 409)

    layout = _normalize_layout(payload.layout)
    try:
        active = await lk.list_egress(room_name=meeting.room_name, active=True)
    except Exception as exc:
        raise AppError("recorder_unavailable", f"录制服务不可用: {exc}", 503) from exc
    if active:
        raise AppError("recording_in_progress", "该会议已有正在进行的录制", 409)

    tenant = db.get(Tenant, meeting.tenant_id)
    recording_id = new_id()
    object_key = f"{tenant.slug if tenant else 'default'}/{meeting.meeting_code}/{recording_id}.mp4"
    try:
        info = await lk.start_composite_recording(meeting.room_name, layout, object_key)
    except Exception as exc:
        raise AppError("recorder_unavailable", f"启动录制失败: {exc}", 503) from exc

    recording = Recording(
        id=recording_id,
        tenant_id=meeting.tenant_id,
        meeting_id=meeting.id,
        egress_id=info.egress_id,
        status="starting",
        layout=layout,
        object_key=object_key,
    )
    db.add(recording)
    db.commit()

    emit(
        db,
        meeting.tenant_id,
        "recording.started",
        {"recording_id": recording.id, "meeting_code": meeting.meeting_code, "layout": layout},
    )
    body = recording_out(recording, meeting.meeting_code).model_dump(mode="json")
    idempotency_store(db, meeting.tenant_id, endpoint, idem_key, 201, body)
    return JSONResponse(body, status_code=201)


@router.get("/meetings/{code}/recordings", response_model=RecordingListOut)
async def list_meeting_recordings(meeting: Meeting = Depends(meeting_read), db: Session = Depends(get_db)):
    items = (
        db.query(Recording)
        .filter(Recording.meeting_id == meeting.id, Recording.status != "deleted")
        .order_by(Recording.started_at.desc())
        .all()
    )
    return RecordingListOut(items=[recording_out(item, meeting.meeting_code) for item in items])


@router.get("/recordings", response_model=RecordingListOut)
async def list_recordings(
    meeting_code: str | None = None,
    status: str | None = None,
    limit: int = Query(default=20, ge=1, le=100),
    cursor: str | None = None,
    auth: Auth = Depends(staff_auth),
    db: Session = Depends(get_db),
):
    query = db.query(Recording, Meeting.meeting_code).join(Meeting, Recording.meeting_id == Meeting.id)
    query = query.filter(Recording.tenant_id == auth.tenant_id, Recording.status != "deleted")
    if auth.user_id:
        invited = db.query(MeetingInvitation).filter(MeetingInvitation.meeting_id == Meeting.id, MeetingInvitation.user_id == auth.user_id).exists()
        participated = db.query(ParticipantSession).filter(ParticipantSession.meeting_id == Meeting.id, ParticipantSession.user_id == auth.user_id).exists()
        query = query.filter(or_(Meeting.owner_id == auth.user_id, invited, participated))
    if meeting_code:
        query = query.filter(Meeting.meeting_code == meeting_code)
    if status:
        query = query.filter(Recording.status == status)
    offset = decode_cursor(cursor)
    rows = query.order_by(Recording.started_at.desc(), Recording.id.desc()).offset(offset).limit(limit + 1).all()
    window = rows[:limit]
    next_cursor = encode_cursor(offset + limit) if len(rows) > limit else None
    return RecordingListOut(
        items=[recording_out(recording, code) for recording, code in window],
        next_cursor=next_cursor,
    )


@router.get("/recordings/{recording_id}", response_model=RecordingOut)
async def get_recording(recording: Recording = Depends(recording_admin), db: Session = Depends(get_db)):
    meeting = db.get(Meeting, recording.meeting_id)
    download_url = None
    if recording.status == "completed" and recording.object_key:
        download_url = storage.presign_download(
            recording.object_key, get_settings().download_url_ttl_seconds
        )
    return recording_out(recording, meeting.meeting_code if meeting else "", download_url)


@router.get("/recordings/{recording_id}/minutes", response_model=RecordingMinutesOut)
async def get_recording_minutes(recording: Recording = Depends(recording_admin), db: Session = Depends(get_db)):
    meeting = db.get(Meeting, recording.meeting_id)
    summary_html = recording.summary_html or (markdown_to_html(recording.summary) if recording.summary else None)
    return RecordingMinutesOut(
        id=recording.id,
        meeting_code=meeting.meeting_code if meeting else "",
        meeting_title=meeting.title if meeting else "会议纪要",
        ai_status=recording.ai_status,
        ai_stage=recording.ai_stage,
        ai_error=recording.ai_error,
        summary_html=summary_html,
        transcript=recording.transcript,
        started_at=recording.started_at,
        ended_at=recording.ended_at,
        duration_sec=recording.duration_sec,
        participant_count=int((recording.ai_metadata or {}).get("participant_count") or 0),
    )


@router.get("/recordings/{recording_id}/minutes/html")
async def download_recording_minutes(recording: Recording = Depends(recording_admin), db: Session = Depends(get_db)):
    if not recording.summary:
        raise AppError("minutes_not_ready", "AI 纪要尚未生成完成", 409)
    meeting = db.get(Meeting, recording.meeting_id)
    title = meeting.title if meeting else "会议纪要"
    code = meeting.meeting_code if meeting else "meeting"
    summary_html = recording.summary_html or markdown_to_html(recording.summary)
    document = summary_document(title, code, summary_html, recording.transcript)
    return Response(
        content=document,
        media_type="text/html; charset=utf-8",
        headers={
            "Content-Disposition": f'inline; filename="{code}-ai-minutes.html"',
            "Cache-Control": "no-store",
            "Content-Security-Policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
        },
    )


@router.post("/recordings/{recording_id}/stop", response_model=RecordingOut)
async def stop_recording(recording: Recording = Depends(recording_admin), db: Session = Depends(get_db)):
    if recording.status not in {"starting", "active"}:
        raise AppError("recording_not_active", "录制已结束", 409)
    try:
        await lk.stop_recording(recording.egress_id)
    except Exception as exc:
        raise AppError("recorder_unavailable", f"停止录制失败: {exc}", 503) from exc
    db.commit()
    meeting = db.get(Meeting, recording.meeting_id)
    return recording_out(recording, meeting.meeting_code if meeting else "")


@router.post("/recordings/{recording_id}/ai", status_code=202)
async def generate_recording_ai(recording: Recording = Depends(recording_admin), db: Session = Depends(get_db)):
    if recording.status != "completed":
        raise AppError("recording_not_completed", "录制完成后才能生成 AI 会议纪要", 409)
    settings = get_system_settings(db, recording.tenant_id)
    if not settings.ai_enabled or (not settings.transcription_enabled and not settings.summary_enabled):
        raise AppError("ai_disabled", "请先在 AI 与模型页面启用 AI 处理", 422)
    if recording.ai_status == "processing":
        raise AppError("ai_processing", "该录制正在生成 AI 会议纪要，请稍候", 409)
    recording.ai_status = "processing"
    recording.ai_stage = "queued"
    recording.ai_error = None
    db.commit()
    schedule_recording_ai(recording.id, force=True)
    return {"ok": True}


@router.delete("/recordings/{recording_id}", status_code=204)
async def delete_recording(recording: Recording = Depends(recording_admin), db: Session = Depends(get_db)):
    if recording.status in {"starting", "active"}:
        raise AppError("recording_still_active", "请先停止录制，再删除录制文件", 409)
    recording.status = "deleted"
    recording.deleted_at = utcnow()
    db.commit()
    return Response(status_code=204)
