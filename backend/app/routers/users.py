import re

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import Auth, admin_auth, staff_auth
from ..errors import AppError
from ..models import AuthSession, User
from ..schemas import UserCreate, UserListOut, UserOut, UserPatch
from ..security import hash_secret
from .auth import user_out

router = APIRouter(prefix="/users", tags=["users"])


def normalize_contacts(email: str, phone: str) -> tuple[str, str]:
    normalized_email = email.strip().lower()
    normalized_phone = re.sub(r"[\s-]", "", phone)
    if normalized_email and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", normalized_email):
        raise AppError("invalid_email", "邮箱格式不正确", 422)
    if normalized_phone and not re.fullmatch(r"\+?[0-9]{5,20}", normalized_phone):
        raise AppError("invalid_phone", "手机号格式不正确，应为 5–20 位数字，可带国际区号", 422)
    return normalized_email, normalized_phone


@router.get("", response_model=UserListOut)
async def list_users(auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    users = db.query(User).filter(User.tenant_id == auth.tenant_id).order_by(User.created_at.asc()).all()
    return UserListOut(items=[user_out(user) for user in users])


@router.get("/options", response_model=UserListOut)
async def list_user_options(auth: Auth = Depends(staff_auth), db: Session = Depends(get_db)):
    users = db.query(User).filter(User.tenant_id == auth.tenant_id, User.active.is_(True)).order_by(User.display_name.asc()).all()
    return UserListOut(items=[user_out(user) for user in users])


@router.post("", response_model=UserOut, status_code=201)
async def create_user(payload: UserCreate, auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    username = payload.username.strip().lower()
    email, phone = normalize_contacts(payload.email, payload.phone)
    if email and db.query(User).filter(User.tenant_id == auth.tenant_id, User.email == email).first() is not None:
        raise AppError("email_exists", "该邮箱已绑定其他用户", 409)
    if db.query(User).filter(User.tenant_id == auth.tenant_id, User.username == username).first() is not None:
        raise AppError("username_exists", "该用户名已存在", 409)
    user = User(
        tenant_id=auth.tenant_id,
        username=username,
        display_name=payload.display_name.strip(),
        email=email,
        phone=phone,
        password_hash=hash_secret(payload.password),
        role=payload.role,
        active=True,
        must_change_password=True,
    )
    db.add(user)
    db.commit()
    return user_out(user)


@router.patch("/{user_id}", response_model=UserOut)
async def update_user(user_id: str, payload: UserPatch, auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    user = db.query(User).filter(User.id == user_id, User.tenant_id == auth.tenant_id).one_or_none()
    if user is None:
        raise AppError("user_not_found", "用户不存在", 404)
    removing_admin = user.role == "admin" and user.active and (payload.role == "operator" or payload.active is False)
    if removing_admin:
        if user.id == auth.user_id:
            raise AppError("cannot_demote_self", "不能停用或降级当前登录的管理员", 409)
        other_admins = db.query(User).filter(
            User.tenant_id == auth.tenant_id,
            User.role == "admin",
            User.active.is_(True),
            User.id != user.id,
        ).count()
        if other_admins == 0:
            raise AppError("last_admin_required", "系统至少需要保留一名管理员", 409)
    if user.id == auth.user_id and payload.active is False:
        raise AppError("cannot_demote_self", "不能停用当前登录账号", 409)

    if payload.display_name is not None:
        user.display_name = payload.display_name.strip()
    if payload.email is not None or payload.phone is not None:
        email, phone = normalize_contacts(payload.email if payload.email is not None else user.email, payload.phone if payload.phone is not None else user.phone)
        if email and db.query(User).filter(User.tenant_id == auth.tenant_id, User.email == email, User.id != user.id).first() is not None:
            raise AppError("email_exists", "该邮箱已绑定其他用户", 409)
        user.email = email
        user.phone = phone
    if payload.role is not None:
        user.role = payload.role
    if payload.active is not None:
        user.active = payload.active
    if payload.password is not None:
        user.password_hash = hash_secret(payload.password)
        user.must_change_password = True
        db.query(AuthSession).filter(AuthSession.user_id == user.id).delete(synchronize_session=False)
    if payload.active is False:
        db.query(AuthSession).filter(AuthSession.user_id == user.id).delete(synchronize_session=False)
    db.commit()
    return user_out(user)
