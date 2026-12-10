import secrets
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import Auth, admin_auth, default_tenant, staff_auth
from ..errors import AppError
from ..models import ApiKey, Meeting, ParticipantSession, Recording, Tenant, utcnow
from ..schemas import (
    ApiKeyCreate,
    ApiKeyCreatedOut,
    ApiKeyListOut,
    ApiKeyOut,
    TenantOut,
    UsageOut,
    UsagePointOut,
)
from ..security import encrypt

router = APIRouter(tags=["admin"])


@router.get("/tenant", response_model=TenantOut)
async def get_tenant(auth: Auth = Depends(staff_auth), db: Session = Depends(get_db)):
    tenant = db.get(Tenant, auth.tenant_id) or default_tenant(db)
    return TenantOut(id=tenant.id, slug=tenant.slug, name=tenant.name, created_at=tenant.created_at)


@router.get("/api-keys", response_model=ApiKeyListOut)
async def list_api_keys(auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    items = (
        db.query(ApiKey)
        .filter(ApiKey.tenant_id == auth.tenant_id, ApiKey.revoked_at.is_(None))
        .order_by(ApiKey.created_at.desc())
        .all()
    )
    return ApiKeyListOut(
        items=[
            ApiKeyOut(
                id=item.id,
                key=item.key,
                name=item.name,
                created_at=item.created_at,
                last_used_at=item.last_used_at,
            )
            for item in items
        ]
    )


@router.post("/api-keys", response_model=ApiKeyCreatedOut, status_code=201)
async def create_api_key(
    payload: ApiKeyCreate,
    auth: Auth = Depends(admin_auth),
    db: Session = Depends(get_db),
):
    key = "mrk_" + secrets.token_urlsafe(16)
    secret = secrets.token_urlsafe(32)
    api_key = ApiKey(
        tenant_id=auth.tenant_id,
        name=payload.name,
        key=key,
        secret_enc=encrypt(secret),
    )
    db.add(api_key)
    db.commit()
    return ApiKeyCreatedOut(
        id=api_key.id,
        key=api_key.key,
        name=api_key.name,
        created_at=api_key.created_at,
        last_used_at=api_key.last_used_at,
        secret=secret,
    )


@router.delete("/api-keys/{api_key_id}", status_code=204)
async def revoke_api_key(
    api_key_id: str,
    auth: Auth = Depends(admin_auth),
    db: Session = Depends(get_db),
):
    api_key = (
        db.query(ApiKey)
        .filter(ApiKey.id == api_key_id, ApiKey.tenant_id == auth.tenant_id, ApiKey.revoked_at.is_(None))
        .one_or_none()
    )
    if api_key is None:
        raise AppError("api_key_not_found", "API Key 不存在", 404)
    api_key.revoked_at = utcnow()
    db.commit()
    return Response(status_code=204)


@router.get("/usage", response_model=UsageOut)
async def get_usage(
    from_date: date | None = Query(default=None, alias="from"),
    to_date: date | None = Query(default=None, alias="to"),
    auth: Auth = Depends(staff_auth),
    db: Session = Depends(get_db),
):
    today = utcnow().date()
    start = from_date or (today - timedelta(days=30))
    end = to_date or today
    if start > end:
        raise AppError("invalid_date_range", "开始日期不能晚于结束日期", 422)
    start_dt = datetime.combine(start, datetime.min.time())
    end_dt = datetime.combine(end + timedelta(days=1), datetime.min.time())

    sessions = (
        db.query(ParticipantSession)
        .filter(
            ParticipantSession.tenant_id == auth.tenant_id,
            ParticipantSession.joined_at < end_dt,
            or_(ParticipantSession.left_at.is_(None), ParticipantSession.left_at > start_dt),
        )
        .all()
    )
    recordings = (
        db.query(Recording)
        .filter(
            Recording.tenant_id == auth.tenant_id,
            Recording.started_at >= start_dt,
            Recording.started_at < end_dt,
        )
        .all()
    )
    meetings_count = (
        db.query(Meeting)
        .filter(
            Meeting.tenant_id == auth.tenant_id,
            Meeting.created_at >= start_dt,
            Meeting.created_at < end_dt,
        )
        .count()
    )

    now = utcnow()
    per_day: dict[str, dict] = {}
    participant_minutes = 0.0
    for session in sessions:
        segment_start = max(session.joined_at, start_dt)
        segment_end = min(session.left_at or now, end_dt)
        current = segment_start
        while current < segment_end:
            day_end = datetime.combine(current.date() + timedelta(days=1), datetime.min.time())
            chunk_end = min(segment_end, day_end)
            minutes = (chunk_end - current).total_seconds() / 60
            participant_minutes += minutes
            key = current.date().isoformat()
            per_day.setdefault(key, {"participant_minutes": 0.0, "recording_seconds": 0})
            per_day[key]["participant_minutes"] += minutes
            current = chunk_end

    recording_seconds = 0
    storage_bytes = 0
    for recording in recordings:
        seconds = recording.duration_sec or 0
        recording_seconds += seconds
        storage_bytes += recording.size_bytes or 0
        key = recording.started_at.date().isoformat()
        per_day.setdefault(key, {"participant_minutes": 0.0, "recording_seconds": 0})
        per_day[key]["recording_seconds"] += seconds

    series = [
        UsagePointOut(
            date=key,
            participant_minutes=round(values["participant_minutes"], 2),
            recording_seconds=values["recording_seconds"],
        )
        for key, values in sorted(per_day.items())
    ]
    return UsageOut(
        participant_minutes=round(participant_minutes, 2),
        recording_seconds=recording_seconds,
        storage_bytes=storage_bytes,
        meetings_count=meetings_count,
        series=series,
    )
