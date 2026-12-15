import asyncio
import base64
import re
import secrets
from datetime import timedelta

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.orm import Session

from ..audit import write_audit
from ..avatar_service import decode_avatar, user_avatar_url
from ..captcha import consume_captcha, issue_captcha
from ..config import get_settings
from ..contacts import normalize_contacts
from ..db import get_db
from ..deps import Auth, default_tenant, session_token_hash, user_auth
from ..errors import AppError
from ..mailer import send_email
from ..models import AuthSession, EmailLoginCode, User, utcnow
from ..schemas import AvatarUpdate, CaptchaOut, EmailCodeOut, EmailCodeRequest, EmailLoginRequest, LoginRequest, LoginResponse, PasswordChange, ProfileUpdate, UserOut
from ..settings_service import get_system_settings
from ..security import client_ip, hash_secret, rate_limiter, verify_secret

router = APIRouter(prefix="/auth", tags=["auth"])


def _auth_audit(db: Session, request: Request, action: str, user: User | None = None, detail: dict | None = None) -> None:
    tenant_id = user.tenant_id if user else default_tenant(db).id
    write_audit(db, tenant_id=tenant_id, actor=user, action=action, target_type="auth", detail=detail or {}, ip_address=client_ip(request))
    db.commit()


def user_out(user: User) -> UserOut:
    return UserOut(
        id=user.id,
        username=user.username,
        display_name=user.display_name,
        email=user.email,
        phone=user.phone,
        avatar_url=user_avatar_url(user),
        role=user.role,
        active=user.active,
        must_change_password=user.must_change_password,
        created_at=user.created_at,
        last_login_at=user.last_login_at,
    )


@router.get("/captcha", response_model=CaptchaOut)
async def captcha(request: Request):
    if not rate_limiter.allow(f"captcha:{client_ip(request)}", 30, 60):
        raise AppError("too_many_attempts", "验证码刷新过于频繁，请稍后再试", 429)
    return issue_captcha()


@router.post("/login", response_model=LoginResponse)
async def login(payload: LoginRequest, request: Request, db: Session = Depends(get_db)):
    if not consume_captcha(payload.captcha_id, payload.captcha_answer):
        _auth_audit(db, request, "auth.login_failed", detail={"reason": "invalid_captcha"})
        raise AppError("invalid_captcha", "验证码不正确或已过期，请重新输入", 400)
    username = payload.username.strip().lower()
    key = f"login:{client_ip(request)}:{username}"
    if not rate_limiter.allow(key, 8, 60):
        raise AppError("too_many_attempts", "登录尝试过于频繁，请稍后再试", 429)
    user = db.query(User).filter(User.username == username, User.active.is_(True)).one_or_none()
    if user is None or not verify_secret(payload.password, user.password_hash):
        _auth_audit(db, request, "auth.login_failed", user=user, detail={"reason": "invalid_credentials"})
        raise AppError("invalid_credentials", "用户名或密码错误", 401)

    return create_login_response(db, user, request, "auth.login", payload.remember_me)


def create_login_response(db: Session, user: User, request: Request | None = None, audit_action: str | None = None, remember_me: bool = False) -> LoginResponse:
    now = utcnow()
    db.query(AuthSession).filter(AuthSession.expires_at <= now).delete(synchronize_session=False)
    token = secrets.token_urlsafe(32)
    expires_at = now + (timedelta(days=get_settings().desktop_session_ttl_days) if remember_me else timedelta(hours=get_settings().session_ttl_hours))
    session = AuthSession(
        user_id=user.id,
        tenant_id=user.tenant_id,
        token_hash=session_token_hash(token),
        expires_at=expires_at,
        remember_me=remember_me,
    )
    user.last_login_at = now
    db.add(session)
    if request is not None and audit_action:
        write_audit(db, tenant_id=user.tenant_id, actor=user, action=audit_action, target_type="auth", ip_address=client_ip(request))
    db.commit()
    return LoginResponse(token=token, user=user_out(user), expires_at=expires_at)


def normalize_login_email(value: str) -> str:
    email = value.strip().lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise AppError("invalid_email", "邮箱格式不正确", 422)
    return email


def ensure_email_domain_allowed(db: Session, email: str) -> None:
    tenant = default_tenant(db)
    domains = get_system_settings(db, tenant.id).allowed_email_domains
    if email.rsplit("@", 1)[1] not in domains:
        raise AppError("email_domain_not_allowed", "该邮箱后缀不在允许登录范围内", 403)


def provision_user(db: Session, email: str, display_name: str, role: str = "operator", *, username_source: str = "") -> User:
    """Create a local account with a random, unusable password.

    Shared by email-code login and SSO auto-provisioning. The username is
    derived from the email prefix (or ``username_source`` when the email is
    absent) with illegal characters stripped and a numeric suffix on
    collision. The caller is responsible for committing the session.
    """
    tenant = default_tenant(db)
    source = username_source or (email.split("@", 1)[0] if email else "")
    base = re.sub(r"[^a-z0-9_.-]", "", source.lower())[:24] or "user"
    username = base
    suffix = 1
    while db.query(User).filter(User.tenant_id == tenant.id, User.username == username).first() is not None:
        suffix += 1
        username = f"{base}{suffix}"
    user = User(
        tenant_id=tenant.id,
        username=username,
        display_name=display_name,
        email=email,
        password_hash=hash_secret(secrets.token_urlsafe(32)),
        role=role,
        active=True,
        must_change_password=False,
    )
    db.add(user)
    db.flush()
    return user


@router.post("/email/code", response_model=EmailCodeOut)
async def request_email_code(payload: EmailCodeRequest, request: Request, db: Session = Depends(get_db)):
    email = normalize_login_email(payload.email)
    ensure_email_domain_allowed(db, email)
    if not rate_limiter.allow(f"email-code:{client_ip(request)}:{email}", 5, 60):
        raise AppError("too_many_attempts", "验证码发送过于频繁，请稍后再试", 429)
    now = utcnow()
    code = f"{secrets.randbelow(1_000_000):06d}"
    db.query(EmailLoginCode).filter(EmailLoginCode.email == email, EmailLoginCode.consumed_at.is_(None)).update({"consumed_at": now})
    db.add(EmailLoginCode(email=email, code_hash=hash_secret(code), expires_at=now + timedelta(minutes=10)))
    db.commit()
    try:
        await asyncio.to_thread(send_email, get_system_settings(db, default_tenant(db).id), email, "MeetingRoom 登录验证码", f"你的登录验证码是 {code}，10 分钟内有效。请勿将验证码告诉他人。")
    except (OSError, ValueError, RuntimeError) as exc:
        raise AppError("email_send_failed", f"验证码邮件发送失败：{exc}", 502) from exc
    return EmailCodeOut(ok=True, detail="验证码已发送至你的邮箱，10 分钟内有效")


@router.post("/email/login", response_model=LoginResponse)
async def email_login(payload: EmailLoginRequest, request: Request, db: Session = Depends(get_db)):
    email = normalize_login_email(payload.email)
    ensure_email_domain_allowed(db, email)
    if not rate_limiter.allow(f"email-login:{client_ip(request)}:{email}", 8, 60):
        raise AppError("too_many_attempts", "登录尝试过于频繁，请稍后再试", 429)
    record = db.query(EmailLoginCode).filter(EmailLoginCode.email == email, EmailLoginCode.consumed_at.is_(None)).order_by(EmailLoginCode.created_at.desc()).first()
    now = utcnow()
    if record is None or record.expires_at <= now or record.attempts >= 5 or not verify_secret(payload.code, record.code_hash):
        if record is not None:
            record.attempts += 1
            if record.attempts >= 5:
                record.consumed_at = now
            db.commit()
        raise AppError("invalid_email_code", "邮箱验证码不正确或已过期", 401)
    record.consumed_at = now
    tenant = default_tenant(db)
    user = db.query(User).filter(User.tenant_id == tenant.id, User.email == email).first()
    if user is not None and not user.active:
        raise AppError("account_disabled", "账号已停用，请联系管理员", 403)
    if user is None:
        user = provision_user(db, email, email.split("@", 1)[0])
    db.commit()
    return create_login_response(db, user, request, "auth.email_login", payload.remember_me)


@router.get("/me", response_model=UserOut)
async def me(auth: Auth = Depends(user_auth), db: Session = Depends(get_db)):
    return user_out(db.get(User, auth.user_id))


@router.put("/avatar", response_model=UserOut)
async def update_avatar(payload: AvatarUpdate, auth: Auth = Depends(user_auth), db: Session = Depends(get_db)):
    content, mime_type = decode_avatar(payload.content_base64)
    user = db.get(User, auth.user_id)
    user.avatar_data = base64.b64encode(content).decode("ascii")
    user.avatar_mime = mime_type
    user.avatar_version += 1
    db.commit()
    return user_out(user)


@router.delete("/avatar", response_model=UserOut)
async def delete_avatar(auth: Auth = Depends(user_auth), db: Session = Depends(get_db)):
    user = db.get(User, auth.user_id)
    user.avatar_data = ""
    user.avatar_mime = ""
    user.avatar_version += 1
    db.commit()
    return user_out(user)


@router.patch("/profile", response_model=UserOut)
async def update_profile(payload: ProfileUpdate, auth: Auth = Depends(user_auth), db: Session = Depends(get_db)):
    user = db.get(User, auth.user_id)
    email, phone = normalize_contacts(payload.email, payload.phone)
    if email and db.query(User).filter(User.tenant_id == user.tenant_id, User.email == email, User.id != user.id).first() is not None:
        raise AppError("email_exists", "该邮箱已绑定其他用户", 409)
    user.display_name = payload.display_name.strip()
    user.email = email
    user.phone = phone
    db.commit()
    return user_out(user)


@router.post("/logout", status_code=204)
async def logout(auth: Auth = Depends(user_auth), db: Session = Depends(get_db)):
    session = db.get(AuthSession, auth.session_id)
    if session is not None:
        db.delete(session)
        db.commit()
    return Response(status_code=204)


@router.post("/password", response_model=UserOut)
async def change_password(payload: PasswordChange, auth: Auth = Depends(user_auth), db: Session = Depends(get_db)):
    user = db.get(User, auth.user_id)
    if not verify_secret(payload.current_password, user.password_hash):
        raise AppError("invalid_credentials", "当前密码不正确", 401)
    if payload.current_password == payload.new_password:
        raise AppError("password_unchanged", "新密码不能与当前密码相同", 422)
    user.password_hash = hash_secret(payload.new_password)
    user.must_change_password = False
    db.query(AuthSession).filter(AuthSession.user_id == user.id, AuthSession.id != auth.session_id).delete(synchronize_session=False)
    db.commit()
    return user_out(user)
