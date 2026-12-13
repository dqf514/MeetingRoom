import hashlib
from dataclasses import dataclass
from datetime import timedelta

import jwt
from fastapi import Depends, Request
from sqlalchemy.orm import Session

from .config import get_settings
from .db import get_db
from .errors import AppError
from .models import ApiKey, AuthSession, IdempotencyRecord, Meeting, MeetingInvitation, ParticipantSession, Recording, Tenant, User, utcnow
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
    user_id: str | None = None
    session_id: str | None = None
    role: str = "operator"


def default_tenant(db: Session) -> Tenant:
    settings = get_settings()
    tenant = db.query(Tenant).filter(Tenant.slug == settings.tenant_slug).one_or_none()
    if tenant is None:
        tenant = Tenant(slug=settings.tenant_slug, name=settings.tenant_name)
        db.add(tenant)
        db.commit()
        db.refresh(tenant)
    return tenant


def ensure_default_admin(db: Session) -> None:
    if db.query(User).filter(User.role == "admin", User.active.is_(True)).first() is not None:
        return
    settings = get_settings()
    password = settings.admin_password
    if not password and settings.app_env.lower() in {"dev", "development", "test"}:
        password = "admin123456"
    if not password:
        return
    from .security import hash_secret

    username = settings.admin_username.strip().lower()
    user = db.query(User).filter(User.username == username).one_or_none()
    if user is None:
        user = User(
            tenant_id=default_tenant(db).id,
            username=username,
            display_name="系统管理员",
            password_hash=hash_secret(password),
            role="admin",
            active=True,
            must_change_password=not bool(settings.admin_password),
        )
        db.add(user)
    else:
        user.role = "admin"
        user.active = True
        user.password_hash = hash_secret(password)
    db.commit()


def session_token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _bearer_token(request: Request) -> str:
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    return token.strip() if scheme.lower() == "bearer" else ""


async def _user_auth(request: Request, db: Session) -> Auth | None:
    token = _bearer_token(request)
    if not token:
        return None
    session = (
        db.query(AuthSession)
        .filter(AuthSession.token_hash == session_token_hash(token), AuthSession.expires_at > utcnow())
        .one_or_none()
    )
    if session is None:
        raise AppError("session_expired", "登录已失效，请重新登录", 401)
    user = db.get(User, session.user_id)
    if user is None or not user.active:
        raise AppError("account_disabled", "账号已停用，请联系管理员", 403)
    now = utcnow()
    if (now - session.last_used_at).total_seconds() >= 60:
        session.last_used_at = now
        if session.remember_me:
            session.expires_at = now + timedelta(days=get_settings().desktop_session_ttl_days)
        db.commit()
    return Auth(kind="user", tenant_id=user.tenant_id, user_id=user.id, session_id=session.id, role=user.role)


async def optional_user_auth(request: Request, db: Session = Depends(get_db)) -> Auth | None:
    return await _user_auth(request, db)


async def user_auth(request: Request, db: Session = Depends(get_db)) -> Auth:
    auth = await _user_auth(request, db)
    if auth is None:
        raise AppError("login_required", "请先登录", 401)
    return auth


async def admin_auth(request: Request, db: Session = Depends(get_db)) -> Auth:
    auth = await user_auth(request, db)
    if auth.role != "admin":
        raise AppError("admin_required", "该操作仅管理员可执行", 403)
    return auth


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
    return Auth(kind="api_key", tenant_id=api_key.tenant_id, api_key_id=api_key.id, role="integration")


async def staff_auth(request: Request, db: Session = Depends(get_db)) -> Auth:
    auth = await _user_auth(request, db) or await _api_key_auth(request, db)
    if auth is None:
        raise AppError("login_required", "创建和管理会议需要登录，开放 API 需使用签名", 401)
    return auth


async def _require_staff(request: Request, db: Session) -> Auth:
    return await staff_auth(request, db)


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


def user_can_view_meeting_details(db: Session, meeting: Meeting, user_id: str | None) -> bool:
    if not user_id:
        return False
    if meeting.owner_id == user_id:
        return True
    if db.query(MeetingInvitation.id).filter(MeetingInvitation.meeting_id == meeting.id, MeetingInvitation.user_id == user_id).first() is not None:
        return True
    return db.query(ParticipantSession.id).filter(ParticipantSession.meeting_id == meeting.id, ParticipantSession.user_id == user_id).first() is not None


async def meeting_read(code: str, request: Request, db: Session = Depends(get_db)) -> Meeting:
    meeting = load_meeting(db, code)
    if _host_token_matches(meeting, request):
        return meeting
    auth = await _require_staff(request, db)
    if auth.kind != "api_key" and not user_can_view_meeting_details(db, meeting, auth.user_id):
        raise AppError("meeting_detail_forbidden", "你未被邀请或参加此会议，无法查看详情", 403)
    return meeting


async def meeting_admin(code: str, request: Request, db: Session = Depends(get_db)) -> Meeting:
    meeting = load_meeting(db, code)
    if _host_token_matches(meeting, request):
        return meeting
    auth = await _require_staff(request, db)
    if auth.role not in {"admin", "integration"} and (not auth.user_id or meeting.owner_id != auth.user_id):
        raise AppError("meeting_manage_forbidden", "无权管理他人创建的会议", 403)
    return meeting


async def recording_admin(recording_id: str, request: Request, db: Session = Depends(get_db)) -> Recording:
    recording = db.get(Recording, recording_id)
    if recording is None or recording.status == "deleted":
        raise AppError("recording_not_found", "录制不存在或已从清单移除", 404)
    meeting = db.get(Meeting, recording.meeting_id)
    if meeting is None:
        raise AppError("recording_not_found", "录制所属会议不存在", 404)
    if _host_token_matches(meeting, request):
        return recording
    auth = await _require_staff(request, db)
    if auth.kind != "api_key" and not user_can_view_meeting_details(db, meeting, auth.user_id):
        raise AppError("meeting_detail_forbidden", "你未被邀请或参加此会议，无法查看录制详情", 403)
    return recording


def participant_claims(token: str, meeting: Meeting) -> dict:
    settings = get_settings()
    try:
        claims = jwt.decode(
            token,
            settings.livekit_api_secret,
            algorithms=["HS256"],
            issuer=settings.livekit_api_key,
            options={"verify_aud": False},
        )
    except jwt.PyJWTError as exc:
        raise AppError("unauthorized", "参会凭证已失效，请重新加入会议", 401) from exc
    video = claims.get("video", {})
    if not claims.get("sub") or video.get("room") != meeting.room_name or video.get("roomJoin") is not True:
        raise AppError("forbidden", "参会凭证与会议不匹配", 403)
    return claims


def idempotency_lookup(db: Session, tenant_id: str, endpoint: str, key: str | None) -> IdempotencyRecord | None:
    if not key:
        return None
    return (
        db.query(IdempotencyRecord)
        .filter(IdempotencyRecord.tenant_id == tenant_id, IdempotencyRecord.endpoint == endpoint, IdempotencyRecord.key == key)
        .one_or_none()
    )


def idempotency_store(db: Session, tenant_id: str, endpoint: str, key: str | None, status: int, body: dict) -> None:
    if not key:
        return
    db.add(IdempotencyRecord(tenant_id=tenant_id, endpoint=endpoint, key=key, response_status=status, response_body=body))
    db.commit()


def enforce_join_rate_limit(request: Request, code: str) -> None:
    key = f"join:{client_ip(request)}:{code}"
    if not rate_limiter.allow(key, 10, 60):
        raise AppError("too_many_attempts", "加入尝试过于频繁，请稍后再试", 429)
