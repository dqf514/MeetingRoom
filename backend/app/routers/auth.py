import secrets
from datetime import timedelta

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.orm import Session

from ..captcha import consume_captcha, issue_captcha
from ..config import get_settings
from ..db import get_db
from ..deps import Auth, session_token_hash, user_auth
from ..errors import AppError
from ..models import AuthSession, User, utcnow
from ..schemas import CaptchaOut, LoginRequest, LoginResponse, PasswordChange, UserOut
from ..security import client_ip, hash_secret, rate_limiter, verify_secret

router = APIRouter(prefix="/auth", tags=["auth"])


def user_out(user: User) -> UserOut:
    return UserOut(
        id=user.id,
        username=user.username,
        display_name=user.display_name,
        email=user.email,
        phone=user.phone,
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
        raise AppError("invalid_captcha", "验证码不正确或已过期，请重新输入", 400)
    username = payload.username.strip().lower()
    key = f"login:{client_ip(request)}:{username}"
    if not rate_limiter.allow(key, 8, 60):
        raise AppError("too_many_attempts", "登录尝试过于频繁，请稍后再试", 429)
    user = db.query(User).filter(User.username == username, User.active.is_(True)).one_or_none()
    if user is None or not verify_secret(payload.password, user.password_hash):
        raise AppError("invalid_credentials", "用户名或密码错误", 401)

    now = utcnow()
    db.query(AuthSession).filter(AuthSession.expires_at <= now).delete(synchronize_session=False)
    token = secrets.token_urlsafe(32)
    expires_at = now + timedelta(hours=get_settings().session_ttl_hours)
    session = AuthSession(
        user_id=user.id,
        tenant_id=user.tenant_id,
        token_hash=session_token_hash(token),
        expires_at=expires_at,
    )
    user.last_login_at = now
    db.add(session)
    db.commit()
    return LoginResponse(token=token, user=user_out(user), expires_at=expires_at)


@router.get("/me", response_model=UserOut)
async def me(auth: Auth = Depends(user_auth), db: Session = Depends(get_db)):
    return user_out(db.get(User, auth.user_id))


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
