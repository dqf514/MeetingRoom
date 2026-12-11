import asyncio
import logging
from datetime import timezone

from .config import get_settings
from .db import SessionLocal
from .mailer import send_email
from .models import Meeting, MeetingReminder, utcnow
from .scheduling import DEFAULT_TIMEZONE
from .settings_service import get_system_settings

logger = logging.getLogger("meetingroom")


def _schedule_text(meeting: Meeting) -> str:
    if not meeting.scheduled_start_at or not meeting.scheduled_end_at:
        return "时间待定"
    start = meeting.scheduled_start_at.replace(tzinfo=timezone.utc).astimezone(DEFAULT_TIMEZONE)
    end = meeting.scheduled_end_at.replace(tzinfo=timezone.utc).astimezone(DEFAULT_TIMEZONE)
    return f"{start:%Y-%m-%d %H:%M}–{end:%H:%M}（北京时间）"


async def process_due_reminders() -> int:
    processed = 0
    with SessionLocal() as db:
        due = (
            db.query(MeetingReminder)
            .filter(MeetingReminder.status == "pending", MeetingReminder.remind_at <= utcnow())
            .order_by(MeetingReminder.remind_at.asc())
            .limit(100)
            .all()
        )
        for reminder in due:
            reminder.status = "processing"
            db.commit()
            meeting = db.get(Meeting, reminder.meeting_id)
            if meeting is None or meeting.status == "ended":
                reminder.status = "sent"
                reminder.sent_at = utcnow()
                db.commit()
                continue
            try:
                if reminder.channel == "desktop":
                    reminder.status = "ready"
                else:
                    content = (
                        f"你参加的会议即将开始。\n\n会议主题：{meeting.title}\n会议号：{meeting.meeting_code}\n"
                        f"会议时间：{_schedule_text(meeting)}\n"
                        f"加入链接：{get_settings().web_base_url.rstrip('/')}/m/{meeting.meeting_code}"
                    )
                    await asyncio.to_thread(send_email, get_system_settings(db, meeting.tenant_id), reminder.email, f"会议提醒：{meeting.title}", content)
                    reminder.status = "sent"
                reminder.sent_at = utcnow()
                reminder.error = ""
            except (OSError, ValueError, RuntimeError) as exc:
                reminder.status = "failed"
                reminder.error = str(exc)[:500]
                logger.warning("会议提醒发送失败: %s, %s", reminder.id, exc)
            db.commit()
            processed += 1
    return processed


async def reminder_worker() -> None:
    while True:
        try:
            await process_due_reminders()
        except Exception:
            logger.exception("会议提醒调度失败")
        await asyncio.sleep(20)
