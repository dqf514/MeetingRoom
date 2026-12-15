import logging

from fastapi import Request
from sqlalchemy.orm import Session

from .db import SessionLocal
from .deps import default_tenant, session_token_hash
from .models import ApiKey, AuditLog, AuthSession, User
from .security import client_ip

logger = logging.getLogger("meetingroom")


def write_audit(
    db: Session,
    *,
    tenant_id: str,
    action: str,
    actor: User | None = None,
    actor_name: str = "系统",
    actor_role: str = "system",
    target_type: str = "",
    target_id: str = "",
    detail: dict | None = None,
    ip_address: str = "",
) -> None:
    db.add(AuditLog(
        tenant_id=tenant_id,
        actor_user_id=actor.id if actor else None,
        actor_name=actor.display_name if actor else actor_name,
        actor_role=actor.role if actor else actor_role,
        action=action,
        target_type=target_type,
        target_id=target_id,
        detail=detail or {},
        ip_address=ip_address,
    ))


async def audit_requests(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    if request.method not in {"POST", "PUT", "PATCH", "DELETE"} or not path.startswith("/api/"):
        return response
    if path in {"/api/v1/auth/login", "/api/v1/auth/email/login", "/api/v1/auth/sso/exchange"}:
        return response
    try:
        with SessionLocal() as db:
            actor = None
            tenant = default_tenant(db)
            tenant_id = tenant.id
            actor_name = "匿名"
            actor_role = "anonymous"
            authorization = request.headers.get("authorization", "")
            if authorization.lower().startswith("bearer "):
                token = authorization.split(" ", 1)[1].strip()
                session = db.query(AuthSession).filter(AuthSession.token_hash == session_token_hash(token)).first()
                if session:
                    actor = db.get(User, session.user_id)
                    tenant_id = actor.tenant_id if actor else tenant_id
            api_key_value = request.headers.get("x-api-key", "")
            if actor is None and api_key_value:
                api_key = db.query(ApiKey).filter(ApiKey.key == api_key_value).first()
                if api_key:
                    tenant_id = api_key.tenant_id
                    actor_name = api_key.name
                    actor_role = "integration"
            if request.headers.get("x-host-token") and actor is None:
                actor_name = "主持人"
                actor_role = "host"
            parts = path.strip("/").split("/")
            target_type = parts[2] if len(parts) > 2 else "api"
            target_id = parts[3] if len(parts) > 3 else ""
            write_audit(
                db,
                tenant_id=tenant_id,
                actor=actor,
                actor_name=actor_name,
                actor_role=actor_role,
                action=f"{request.method} {path}",
                target_type=target_type,
                target_id=target_id,
                detail={"status_code": response.status_code, "query_keys": sorted(request.query_params.keys())},
                ip_address=client_ip(request),
            )
            db.commit()
    except Exception:
        logger.exception("审计日志写入失败")
    return response
