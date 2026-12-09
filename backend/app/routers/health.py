import time

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from .. import lk, storage
from ..config import get_settings
from ..db import get_db
from ..schemas import HealthCheckOut, HealthOut

router = APIRouter(tags=["health"])


def _check(name: str, ok: bool, detail: str, started: float) -> HealthCheckOut:
    return HealthCheckOut(name=name, ok=ok, detail=detail, latency_ms=round((time.perf_counter() - started) * 1000, 1))


@router.get("/health", response_model=HealthOut)
async def health(db: Session = Depends(get_db)):
    checks: list[HealthCheckOut] = []

    started = time.perf_counter()
    try:
        db.execute(text("SELECT 1"))
        checks.append(_check("database", True, "连接正常", started))
    except Exception as exc:
        checks.append(_check("database", False, str(exc), started))

    started = time.perf_counter()
    try:
        rooms = await lk.list_rooms()
        checks.append(_check("livekit", True, f"{len(rooms)} 个房间", started))
    except Exception as exc:
        checks.append(_check("livekit", False, str(exc), started))

    started = time.perf_counter()
    try:
        items = await lk.list_egress(active=True)
        checks.append(_check("egress", True, f"{len(items)} 个进行中的录制", started))
    except Exception as exc:
        checks.append(_check("egress", False, str(exc), started))

    started = time.perf_counter()
    try:
        exists = await run_in_threadpool(storage.bucket_exists)
        bucket = get_settings().s3_bucket
        checks.append(_check("storage", exists, f"存储桶 {bucket}" if exists else f"存储桶 {bucket} 不可访问", started))
    except Exception as exc:
        checks.append(_check("storage", False, str(exc), started))

    if all(check.ok for check in checks):
        status = "ok"
    elif checks[0].ok:
        status = "degraded"
    else:
        status = "error"
    return HealthOut(status=status, version=get_settings().version, checks=checks)
