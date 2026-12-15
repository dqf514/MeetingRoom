"""One-way SSO (bizSys → MeetingRoom): exchange a one-time ticket for a local session.

The browser carries the ticket; this backend consumes it on bizSys' verify
endpoint (``X-API-Key`` service auth) and maps the whitelisted identity onto a
local account, then issues a normal MeetingRoom session via
``create_login_response``. The ticket value never enters logs or audit detail.
"""

import httpx
from fastapi import APIRouter, Depends, Request
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..audit import write_audit
from ..config import Settings, get_settings
from ..db import get_db
from ..deps import default_tenant
from ..errors import AppError
from ..models import User
from ..schemas import LoginResponse, SsoExchangeRequest
from ..security import client_ip, rate_limiter
from .auth import create_login_response, ensure_email_domain_allowed, normalize_login_email, provision_user

router = APIRouter(prefix="/auth", tags=["auth"])

VERIFY_PATH = "/api/v1/auth/sso/verify"
VERIFY_TIMEOUT = httpx.Timeout(10.0, connect=5.0)

# bizSys error codes (docs/sso-meetingroom-design.md §4.4): 20023 feature
# disabled · 20024 ticket invalid/consumed/expired · 20025 service auth failed
# · 20026 identity-source account disabled/deleted. Everything unexpected
# fails closed as an invalid ticket.
_IDP_ACCOUNT_DISABLED = 20026
_IDP_VERIFY_UNAUTHORIZED = 20025


def _identity_email(value: str) -> str:
    """Lowercase an identity-source email; malformed values become "" (username fallback)."""
    if not value:
        return ""
    try:
        return normalize_login_email(value)
    except AppError:
        return ""


async def _verify_ticket(settings: Settings, ticket: str) -> dict:
    """Consume the one-time ticket on bizSys and return the whitelisted identity payload."""
    url = settings.bizsys_base_url.rstrip("/") + VERIFY_PATH
    headers = {"X-API-Key": settings.bizsys_api_key, "Accept": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=VERIFY_TIMEOUT) as client:
            response = await client.post(url, json={"ticket": ticket}, headers=headers)
    except httpx.HTTPError as exc:
        raise AppError("sso_verify_unavailable", "无法连接统一身份系统，请稍后重试", 502) from exc
    try:
        body = response.json()
    except ValueError:
        raise AppError("sso_verify_unavailable", "统一身份系统返回了无法解析的响应", 502) from None
    if not isinstance(body, dict):
        raise AppError("sso_verify_unavailable", "统一身份系统返回了无法解析的响应", 502)
    code = body.get("code")
    if response.status_code == 429:
        raise AppError("too_many_attempts", "统一身份系统繁忙，请稍后重试", 429)
    if code == _IDP_ACCOUNT_DISABLED:
        raise AppError("sso_account_disabled", "账号已在统一身份系统中停用，请联系管理员", 403)
    if code == _IDP_VERIFY_UNAUTHORIZED:
        raise AppError("sso_verify_unauthorized", "统一身份系统鉴权失败，请联系管理员检查 SSO 配置", 502)
    if response.status_code != 200 or code != 0:
        raise AppError("sso_ticket_invalid", "登录票据无效或已过期，请返回业务系统重新进入", 401)
    data = body.get("data")
    if not isinstance(data, dict):
        raise AppError("sso_ticket_invalid", "登录票据无效或已过期，请返回业务系统重新进入", 401)
    return {
        "username": str(data.get("username") or "").strip(),
        "name": str(data.get("name") or "").strip(),
        "email": str(data.get("email") or "").strip(),
        "deptName": str(data.get("deptName") or "").strip(),
    }


def _audit(db: Session, request: Request, action: str, detail: dict, user: User | None = None) -> None:
    write_audit(
        db,
        tenant_id=user.tenant_id if user else default_tenant(db).id,
        actor=user,
        action=action,
        target_type="auth",
        detail=detail,
        ip_address=client_ip(request),
    )
    db.commit()


@router.post("/sso/exchange", response_model=LoginResponse)
async def sso_exchange(payload: SsoExchangeRequest, request: Request, db: Session = Depends(get_db)):
    settings = get_settings()
    if not rate_limiter.allow(f"sso-exchange:{client_ip(request)}", 10, 60):
        raise AppError("too_many_attempts", "登录尝试过于频繁，请稍后再试", 429)
    ticket = payload.ticket.strip()
    if not ticket:
        raise AppError("sso_ticket_invalid", "登录票据无效或已过期，请返回业务系统重新进入", 401)
    if not settings.bizsys_base_url or not settings.bizsys_api_key:
        raise AppError("sso_not_configured", "统一身份（SSO）尚未配置，请联系管理员", 503)

    identity = await _verify_ticket(settings, ticket)
    username = identity["username"].lower()[:32]
    display_name = identity["name"][:100]
    email = _identity_email(identity["email"])
    tenant = default_tenant(db)

    user: User | None = None
    matched_by_email = False
    if email:
        ensure_email_domain_allowed(db, email)
        matches = db.query(User).filter(User.tenant_id == tenant.id, func.lower(User.email) == email).limit(2).all()
        if len(matches) > 1:
            _audit(db, request, "auth.sso_login_failed", {"reason": "ambiguous_email", "source": "bizsys_sso"})
            raise AppError("sso_account_ambiguous", "该邮箱在会议系统中对应多个账号，请联系管理员处理", 403)
        if matches:
            user = matches[0]
            matched_by_email = True
    if user is None and username:
        user = db.query(User).filter(User.tenant_id == tenant.id, User.username == username).one_or_none()
    provisioned = False
    if user is None:
        if not settings.sso_auto_provision:
            raise AppError("sso_provision_denied", "会议系统未开启自动开通账号，请联系管理员", 403)
        role = settings.sso_default_role if settings.sso_default_role in {"operator", "admin"} else "operator"
        user = provision_user(
            db,
            email,
            display_name or username or "user",
            role=role,
            username_source=email.split("@", 1)[0] if email else username,
        )
        provisioned = True
    if not user.active:
        raise AppError("sso_account_disabled", "账号已停用，请联系管理员", 403)

    if display_name:
        user.display_name = display_name
    if matched_by_email and email and user.email != email:
        user.email = email

    _audit(db, request, "auth.sso_login", {"source": "bizsys_sso", "provisioned": provisioned}, user=user)
    return create_login_response(db, user, request, None, remember_me=False)
