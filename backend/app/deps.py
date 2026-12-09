from dataclasses import dataclass

import hmac
from fastapi import Depends, Request
from sqlalchemy.orm import Session

from .config import get_settings
from .db import get_db
from .errors import AppError
from .models import ApiKey, IdempotencyRecord, Meeting, Recording, Tenant, utcnow
from .security import (
    client_ip,
    decrypt,
    nonce_store,
    rate_limiter,
    timestamp_is_fresh,
    verify_secret,
    verify_signature,
)

API_KEY_RATE_LIMIT = 120
API_KEY_RATE_WINDOW = 60


@dataclass
class Auth:
    kind: str
    tenant_id: str
    api_key_id: str | None = None


def default_tenant(db: Session) -> Tenant:
    settings = get_settings()
    tenant = db.query(Tenant).filter(Tenant.slug == settings.tenant_slug).one_or_none()
    if tenant is None:
        tenant = Tenant(slug=settings.tenant_slug, name=settings.tenant_name)
        db.add(tenant)
        db.commit()
        db.refresh(tenant)
    return tenant


async def _api_key_auth(request: Request, db: Session) -> Auth | None:
    key = request.headers.get("x-api-key")
    signature = request.headers.get("x-signature")
    if not key or not signature:
        return None

    timestamp = request.headers.get("x-timestamp", "")
    nonce = request.headers.get("x-nonce", "")
    if not timestamp_is_fresh(timestamp):
        raise AppError("signature_expired", "签名时间戳超出有效窗口", 401)
    if not nonce or not nonce_store.claim(nonce):
        raise AppError("nonce_reused", "nonce 无效或已被使用", 401)

    api_key = db.query(ApiKey).filter(ApiKey.key == key, ApiKey.revoked_at.is_(None)).one_or_none()
    if api_key is None:
        raise AppError("invalid_api_key", "API Key 不存在或已吊销", 401)

    secret = decrypt(api_key.secret_enc)
    body = await request.body()
    if not verify_signature(secret, request.method, request.url.path, request.url.query, timestamp, nonce, body, signature):
        raise AppError("invalid_signature", "签名校验失败", 401)

    if not rate_limiter.allow(f"apikey:{key}", API_KEY_RATE_LIMIT, API_KEY_RATE_WINDOW):
        raise AppError("rate_limited", "API 调用频率超限", 429)

    api_key.last_used_at = utcnow()
    db.commit()
    return Auth(kind="api_key", tenant_id=api_key.tenant_id, api_key_id=api_key.id)


def _access_code_auth(request: Request, db: Session) -> Auth | None:
    provided = request.headers.get("x-access-code")
    if not provided:
        return None
    expected = get_settings().access_code
    if not expected or not hmac.compare_digest(provided, expected):
        raise AppError("invalid_access_code", "访问码错误", 401)
    return Auth(kind="access_code", tenant_id=default_tenant(db).id)


async def staff_auth(request: Request, db: Session = Depends(get_db)) -> Auth:
    """Integration API key (HMAC) or the internal staff access code."""
    auth = await _api_key_auth(request, db) or _access_code_auth(request, db)
    if auth is None:
        raise AppError("unauthorized", "需要 API Key 签名或访问码", 401)
    return auth


async def _require_staff(request: Request, db: Session) -> Auth:
    auth = await _api_key_auth(request, db) or _access_code_auth(request, db)
    if auth is None:
        raise AppError("unauthorized", "需要主持人令牌、访问码或 API Key 签名", 401)
    return auth


async def api_key_auth(request: Request, db: Session = Depends(get_db)) -> Auth:
    auth = await _api_key_auth(request, db)
    if auth is None:
        raise AppError("unauthorized", "需要 API Key 签名", 401)
    return auth


def load_meeting(db: Session, code: str) -> Meeting:
    meeting = db.query(Meeting).filter(Meeting.meeting_code == code).one_or_none()
    if meeting is None:
        raise AppError("meeting_not_found", "会议不存在", 404)
    return meeting


async def meeting_public(code: str, db: Session = Depends(get_db)) -> Meeting:
    return load_meeting(db, code)


def _host_token_matches(meeting: Meeting, request: Request) -> bool:
    token = request.headers.get("x-host-token")
    return bool(token) and verify_secret(token, meeting.host_token_hash)


async def meeting_admin(code: str, request: Request, db: Session = Depends(get_db)) -> Meeting:
    """Host token for this meeting, staff access code, or a signed API key."""
    meeting = load_meeting(db, code)
    if _host_token_matches(meeting, request):
        return meeting
    await _require_staff(request, db)
    return meeting


async def recording_admin(recording_id: str, request: Request, db: Session = Depends(get_db)) -> Recording:
    recording = db.get(Recording, recording_id)
    if recording is None:
        raise AppError("recording_not_found", "录制不存在", 404)
    meeting = db.get(Meeting, recording.meeting_id)
    if meeting is None:
        raise AppError("recording_not_found", "录制所属会议不存在", 404)
    if not _host_token_matches(meeting, request):
        await _require_staff(request, db)
    return recording


def idempotency_lookup(db: Session, tenant_id: str, endpoint: str, key: str | None) -> IdempotencyRecord | None:
    if not key:
        return None
    return (
        db.query(IdempotencyRecord)
        .filter(
            IdempotencyRecord.tenant_id == tenant_id,
            IdempotencyRecord.endpoint == endpoint,
            IdempotencyRecord.key == key,
        )
        .one_or_none()
    )


def idempotency_store(db: Session, tenant_id: str, endpoint: str, key: str | None, status: int, body: dict) -> None:
    if not key:
        return
    db.add(
        IdempotencyRecord(
            tenant_id=tenant_id,
            endpoint=endpoint,
            key=key,
            response_status=status,
            response_body=body,
        )
    )
    db.commit()


def enforce_join_rate_limit(request: Request, code: str) -> None:
    key = f"join:{client_ip(request)}:{code}"
    if not rate_limiter.allow(key, 10, 60):
        raise AppError("too_many_attempts", "加入尝试过于频繁，请稍后再试", 429)
