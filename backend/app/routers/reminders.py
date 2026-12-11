from datetime import timedelta

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import get_db
from ..deps import Auth, user_auth
from ..errors import AppError
from ..models import Meeting, MeetingReminder, utcnow
from ..schemas import MeetingReminderListOut, MeetingReminderOut

router = APIRouter(prefix="/reminders", tags=["reminders"])


@router.get("", response_model=MeetingReminderListOut)
async def list_ready_reminders(auth: Auth = Depends(user_auth), db: Session = Depends(get_db)):
    cutoff = utcnow() - timedelta(hours=2)
    rows = (
        db.query(MeetingReminder, Meeting)
        .join(Meeting, MeetingReminder.meeting_id == Meeting.id)
        .filter(
            MeetingReminder.tenant_id == auth.tenant_id,
            MeetingReminder.user_id == auth.user_id,
            MeetingReminder.channel == "desktop",
            MeetingReminder.status == "ready",
            Meeting.status != "ended",
            Meeting.scheduled_end_at > cutoff,
        )
        .order_by(MeetingReminder.remind_at.asc())
        .limit(20)
        .all()
    )
    return MeetingReminderListOut(items=[
        MeetingReminderOut(
            id=reminder.id,
            meeting_code=meeting.meeting_code,
            title=meeting.title,
            scheduled_start_at=meeting.scheduled_start_at,
            scheduled_end_at=meeting.scheduled_end_at,
            remind_at=reminder.remind_at,
            join_url=f"{get_settings().web_base_url.rstrip('/')}/m/{meeting.meeting_code}",
        )
        for reminder, meeting in rows
    ])


@router.post("/{reminder_id}/ack", status_code=204)
async def acknowledge_reminder(reminder_id: str, auth: Auth = Depends(user_auth), db: Session = Depends(get_db)):
    reminder = db.query(MeetingReminder).filter(
        MeetingReminder.id == reminder_id,
        MeetingReminder.tenant_id == auth.tenant_id,
        MeetingReminder.user_id == auth.user_id,
        MeetingReminder.channel == "desktop",
    ).one_or_none()
    if reminder is None:
        raise AppError("reminder_not_found", "提醒不存在或已失效", 404)
    reminder.status = "sent"
    reminder.sent_at = utcnow()
    db.commit()
