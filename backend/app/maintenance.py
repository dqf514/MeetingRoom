import asyncio
import logging
from datetime import timedelta

from . import storage
from .db import SessionLocal
from .models import Recording, utcnow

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
