import csv
import io
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import Auth, admin_auth
from ..errors import AppError
from ..models import AuditLog
from ..pagination import decode_cursor, encode_cursor
from ..schemas import AuditLogListOut, AuditLogOut

router = APIRouter(prefix="/audit", tags=["audit"])


def _out(item: AuditLog) -> AuditLogOut:
    return AuditLogOut(
        id=item.id,
        actor_user_id=item.actor_user_id,
        actor_name=item.actor_name,
        actor_role=item.actor_role,
        action=item.action,
        target_type=item.target_type,
        target_id=item.target_id,
        detail=item.detail or {},
        ip_address=item.ip_address,
        created_at=item.created_at,
    )


def _query(db: Session, tenant_id: str, action: str | None, actor: str | None, start: date | None, end: date | None):
    if start and end and start > end:
        raise AppError("invalid_date_range", "开始日期不能晚于结束日期", 422)
    query = db.query(AuditLog).filter(AuditLog.tenant_id == tenant_id)
    if action:
        query = query.filter(AuditLog.action.contains(action.strip()))
    if actor:
        query = query.filter(AuditLog.actor_name.contains(actor.strip()))
    if start:
        query = query.filter(AuditLog.created_at >= datetime.combine(start, datetime.min.time()))
    if end:
        query = query.filter(AuditLog.created_at < datetime.combine(end + timedelta(days=1), datetime.min.time()))
    return query


@router.get("/logs", response_model=AuditLogListOut)
async def list_audit_logs(
    action: str | None = Query(default=None, max_length=100),
    actor: str | None = Query(default=None, max_length=100),
    from_date: date | None = Query(default=None, alias="from"),
    to_date: date | None = Query(default=None, alias="to"),
    limit: int = Query(default=30, ge=1, le=100),
    cursor: str | None = None,
    auth: Auth = Depends(admin_auth),
    db: Session = Depends(get_db),
):
    offset = decode_cursor(cursor)
    rows = _query(db, auth.tenant_id, action, actor, from_date, to_date).order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).offset(offset).limit(limit + 1).all()
    return AuditLogListOut(items=[_out(item) for item in rows[:limit]], next_cursor=encode_cursor(offset + limit) if len(rows) > limit else None)


def _csv_cell(value: object) -> str:
    text = str(value if value is not None else "")
    return f"'{text}" if text.startswith(("=", "+", "-", "@")) else text


@router.get("/export")
async def export_audit_logs(
    action: str | None = Query(default=None, max_length=100),
    actor: str | None = Query(default=None, max_length=100),
    from_date: date | None = Query(default=None, alias="from"),
    to_date: date | None = Query(default=None, alias="to"),
    auth: Auth = Depends(admin_auth),
    db: Session = Depends(get_db),
):
    rows = _query(db, auth.tenant_id, action, actor, from_date, to_date).order_by(AuditLog.created_at.desc()).limit(5000).all()
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["时间", "操作人", "角色", "操作", "资源类型", "资源标识", "结果", "IP 地址"])
    for item in rows:
        writer.writerow([
            item.created_at.isoformat() + "Z",
            _csv_cell(item.actor_name),
            item.actor_role,
            item.action,
            item.target_type,
            _csv_cell(item.target_id),
            (item.detail or {}).get("status_code", "已记录"),
            item.ip_address,
        ])
    content = "\ufeff" + output.getvalue()
    return StreamingResponse(iter([content]), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": "attachment; filename=meetingroom-audit.csv"})
