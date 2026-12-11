import calendar
from datetime import datetime, timedelta, timezone

from .errors import AppError
from .models import utcnow

DEFAULT_TIMEZONE = timezone(timedelta(hours=8), "Asia/Shanghai")


def as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        value = value.replace(tzinfo=DEFAULT_TIMEZONE)
    return value.astimezone(timezone.utc).replace(tzinfo=None)


def schedule_values(
    start: datetime | None,
    end: datetime | None,
    recurrence: str = "none",
    recurrence_until: datetime | None = None,
) -> tuple[datetime, datetime, datetime | None]:
    start_utc = as_utc(start) if start else utcnow()
    end_utc = as_utc(end) if end else start_utc + timedelta(hours=1)
    if end_utc <= start_utc:
        raise AppError("invalid_schedule", "会议结束时间必须晚于开始时间", 422)
    until_utc = as_utc(recurrence_until) if recurrence_until else None
    if recurrence != "none":
        if start_utc < utcnow() - timedelta(minutes=5):
            raise AppError("invalid_recurrence_start", "周期会议的首次开始时间不能早于当前时间", 422)
        until_utc = until_utc or start_utc + timedelta(days=90)
        if until_utc.date() < start_utc.date():
            raise AppError("invalid_recurrence_until", "周期结束日期不能早于首次会议日期", 422)
        if until_utc > start_utc + timedelta(days=366):
            raise AppError("recurrence_range_too_long", "周期会议一次最多创建一年内的场次", 422)
    return start_utc, end_utc, until_utc


def occurrence_starts(start: datetime, recurrence: str, until: datetime | None) -> list[datetime]:
    if recurrence == "none":
        return [start]
    local_start = start.replace(tzinfo=timezone.utc).astimezone(DEFAULT_TIMEZONE)
    local_until = (until or start + timedelta(days=90)).replace(tzinfo=timezone.utc).astimezone(DEFAULT_TIMEZONE)
    values = [local_start]
    current = local_start
    while len(values) < 53:
        if recurrence == "weekly":
            current = current + timedelta(days=7)
        else:
            year = current.year + (1 if current.month == 12 else 0)
            month = 1 if current.month == 12 else current.month + 1
            day = min(local_start.day, calendar.monthrange(year, month)[1])
            current = current.replace(year=year, month=month, day=day)
        if current.date() > local_until.date():
            break
        values.append(current)
    return [value.astimezone(timezone.utc).replace(tzinfo=None) for value in values]


def normalize_reminders(values: list[int]) -> list[int]:
    minutes = sorted({value for value in values if isinstance(value, int) and not isinstance(value, bool)})
    if len(minutes) != len(set(values)) or any(value < 0 or value > 10080 for value in minutes):
        raise AppError("invalid_reminders", "提醒时间需为 0–10080 分钟内的不重复整数", 422)
    return minutes
