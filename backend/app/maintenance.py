import asyncio
import logging
from datetime import timedelta

from . import lk, storage
from .ai_service import schedule_meeting_ai
from .db import SessionLocal
from .events import emit
from .models import Meeting, ParticipantSession, Recording, utcnow
from .settings_service import get_system_settings

logger = logging.getLogger("meetingroom")
RECORDING_RETENTION_DAYS = 90
CLEANUP_INTERVAL_SECONDS = 3600


def purge_deleted_recordings() -> int:
    cutoff = utcnow() - timedelta(days=RECORDING_RETENTION_DAYS)
    purged = 0
    with SessionLocal() as db:
        recordings = (
            db.query(Recording)
            .filter(
                Recording.status == "deleted",
                Recording.deleted_at.is_not(None),
                Recording.deleted_at <= cutoff,
            )
            .limit(100)
            .all()
        )
        for recording in recordings:
            try:
                storage.delete_object(recording.object_key)
            except Exception as exc:
                db.rollback()
                logger.warning("过期录制文件清除失败，将在下次任务重试: %s, %s", recording.id, exc)
                continue
            db.delete(recording)
            db.commit()
            purged += 1
    return purged


async def recording_cleanup_worker() -> None:
    while True:
        try:
            purged = await asyncio.to_thread(purge_deleted_recordings)
            if purged:
                logger.info("已清除 %s 个超过保留期的录制文件", purged)
        except Exception:
            logger.exception("录制文件清理任务失败")
        await asyncio.sleep(CLEANUP_INTERVAL_SECONDS)


async def close_empty_meetings() -> int:
    closed = 0
    with SessionLocal() as db:
        candidates = db.query(Meeting).filter(Meeting.status == "active", Meeting.empty_since.is_not(None)).all()
        now = utcnow()
        for meeting in candidates:
            timeout = get_system_settings(db, meeting.tenant_id).empty_timeout_minutes
            if meeting.empty_since > now - timedelta(minutes=timeout):
                continue
            try:
                await lk.end_room(meeting.room_name)
            except Exception:
                logger.info("空会议媒体房间已不存在: %s", meeting.room_name)
            meeting.status = "ended"
            meeting.ended_at = now
            for session in db.query(ParticipantSession).filter(ParticipantSession.meeting_id == meeting.id, ParticipantSession.left_at.is_(None)).all():
                session.left_at = now
            emit(db, meeting.tenant_id, "meeting.ended", {
                "meeting_id": meeting.id,
                "meeting_code": meeting.meeting_code,
                "title": meeting.title,
                "room_name": meeting.room_name,
                "status": "ended",
                "reason": "empty_timeout",
            })
            db.commit()
            schedule_meeting_ai(meeting.id)
            closed += 1
    return closed


async def empty_meeting_cleanup_worker() -> None:
    while True:
        try:
            closed = await close_empty_meetings()
            if closed:
                logger.info("已自动关闭 %s 个超时空会议", closed)
        except Exception:
            logger.exception("空会议清理任务失败")
        await asyncio.sleep(30)
