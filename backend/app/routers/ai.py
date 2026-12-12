import asyncio
from collections import defaultdict
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from ..ai_service import discover_models, ensure_legacy_models, test_model_connection
from ..db import get_db
from ..deps import Auth, admin_auth
from ..errors import AppError
from ..models import AIModel, AIUsage, utcnow
from ..schemas import AIModelConnectionRequest, AIModelCreate, AIModelDiscoveryOut, AIModelListOut, AIModelOut, AIModelPatch, AITestOut, AIUsageModelOut, AIUsageOut, AIUsageRecentOut
from ..security import encrypt

router = APIRouter(prefix="/ai", tags=["ai"])

DEFAULT_FIELDS = ("default_minutes", "default_transcription", "default_assistant")


def _out(model: AIModel) -> AIModelOut:
    return AIModelOut(
        id=model.id,
        name=model.name,
        provider=model.provider,
        base_url=model.base_url,
        model=model.model,
        enabled=model.enabled,
        supports_vision=model.supports_vision,
        api_key_configured=bool(model.api_key_enc),
        default_minutes=model.default_minutes,
        default_transcription=model.default_transcription,
        default_assistant=model.default_assistant,
        created_at=model.created_at,
        updated_at=model.updated_at,
    )


def _validate_url(value: str) -> str:
    base_url = value.strip().rstrip("/")
    if not base_url.startswith(("http://", "https://")):
        raise AppError("invalid_ai_url", "AI 接口地址必须以 http:// 或 https:// 开头", 422)
    return base_url


def _clear_default(db: Session, tenant_id: str, field: str, except_id: str) -> None:
    for item in db.query(AIModel).filter(AIModel.tenant_id == tenant_id, AIModel.id != except_id).all():
        setattr(item, field, False)


def _get_model(db: Session, tenant_id: str, model_id: str) -> AIModel:
    model = db.query(AIModel).filter(AIModel.id == model_id, AIModel.tenant_id == tenant_id).one_or_none()
    if model is None:
        raise AppError("ai_model_not_found", "模型配置不存在", 404)
    return model


def _connection_model(payload: AIModelConnectionRequest, auth: Auth, db: Session) -> AIModel:
    api_key = (payload.api_key or "").strip()
    api_key_enc = encrypt(api_key) if api_key else ""
    if not api_key_enc and payload.model_id:
        api_key_enc = _get_model(db, auth.tenant_id, payload.model_id).api_key_enc
    return AIModel(
        tenant_id=auth.tenant_id,
        name="未保存配置",
        base_url=_validate_url(payload.base_url),
        api_key_enc=api_key_enc,
        model=(payload.model or "connection-test").strip(),
    )


@router.get("/models", response_model=AIModelListOut)
async def list_models(auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    ensure_legacy_models(db, auth.tenant_id)
    items = db.query(AIModel).filter(AIModel.tenant_id == auth.tenant_id).order_by(AIModel.created_at.asc()).all()
    return AIModelListOut(items=[_out(item) for item in items])


@router.post("/models/discover", response_model=AIModelDiscoveryOut)
async def discover_available_models(payload: AIModelConnectionRequest, auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    config = _connection_model(payload, auth, db)
    items = await asyncio.to_thread(discover_models, config)
    return AIModelDiscoveryOut(items=items)


@router.post("/models/test", response_model=AITestOut)
async def test_unsaved_model(payload: AIModelConnectionRequest, auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    if not (payload.model or "").strip():
        raise AppError("ai_model_required", "请先输入或选择模型标识", 422)
    config = _connection_model(payload, auth, db)
    detail, _data, _latency = await asyncio.to_thread(test_model_connection, config)
    return AITestOut(ok=True, detail=detail)


@router.post("/models", response_model=AIModelOut, status_code=201)
async def create_model(payload: AIModelCreate, auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    if not payload.enabled and any(getattr(payload, field) for field in DEFAULT_FIELDS):
        raise AppError("disabled_default_model", "停用的模型不能设为默认", 422)
    model = AIModel(
        tenant_id=auth.tenant_id,
        name=payload.name.strip(),
        provider=payload.provider,
        base_url=_validate_url(payload.base_url),
        api_key_enc=encrypt(payload.api_key),
        model=payload.model.strip(),
        enabled=payload.enabled,
        supports_vision=payload.supports_vision,
        default_minutes=payload.default_minutes,
        default_transcription=payload.default_transcription,
        default_assistant=payload.default_assistant,
    )
    db.add(model)
    db.flush()
    for field in DEFAULT_FIELDS:
        if getattr(model, field):
            _clear_default(db, auth.tenant_id, field, model.id)
    db.commit()
    return _out(model)


@router.patch("/models/{model_id}", response_model=AIModelOut)
async def update_model(model_id: str, payload: AIModelPatch, auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    model = _get_model(db, auth.tenant_id, model_id)
    values = payload.model_dump(exclude_unset=True)
    if "base_url" in values:
        model.base_url = _validate_url(values["base_url"])
    for field in ("name", "provider", "model"):
        if field in values:
            setattr(model, field, values[field].strip())
    if "supports_vision" in values:
        model.supports_vision = values["supports_vision"]
    if values.get("api_key"):
        model.api_key_enc = encrypt(values["api_key"])
    if "enabled" in values:
        model.enabled = values["enabled"]
    for field in DEFAULT_FIELDS:
        if field in values:
            setattr(model, field, values[field])
    if not model.enabled:
        for field in DEFAULT_FIELDS:
            setattr(model, field, False)
    model.updated_at = utcnow()
    for field in DEFAULT_FIELDS:
        if getattr(model, field):
            _clear_default(db, auth.tenant_id, field, model.id)
    db.commit()
    return _out(model)


@router.delete("/models/{model_id}", status_code=204)
async def delete_model(model_id: str, auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    model = _get_model(db, auth.tenant_id, model_id)
    if db.query(AIUsage.id).filter(AIUsage.model_id == model.id).first() is not None:
        raise AppError("ai_model_has_usage", "该模型已有用量记录，请停用而不是删除", 409)
    db.delete(model)
    db.commit()
    return Response(status_code=204)


@router.post("/models/{model_id}/test", response_model=AITestOut)
async def test_model(model_id: str, auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    model = _get_model(db, auth.tenant_id, model_id)
    try:
        detail, data, latency = await asyncio.to_thread(test_model_connection, model)
    except AppError as exc:
        db.add(AIUsage(tenant_id=auth.tenant_id, model_id=model.id, model_name=model.model, purpose="test", status="failed", error=exc.message[:500]))
        db.commit()
        raise
    usage = data.get("usage") or {}
    prompt = int(usage.get("prompt_tokens") or usage.get("input_tokens") or 0)
    completion = int(usage.get("completion_tokens") or usage.get("output_tokens") or 0)
    db.add(AIUsage(tenant_id=auth.tenant_id, model_id=model.id, model_name=model.model, purpose="test", status="success", prompt_tokens=prompt, completion_tokens=completion, total_tokens=int(usage.get("total_tokens") or prompt + completion), latency_ms=latency))
    db.commit()
    return AITestOut(ok=True, detail=detail)


@router.get("/usage", response_model=AIUsageOut)
async def get_ai_usage(
    from_date: date | None = Query(default=None, alias="from"),
    to_date: date | None = Query(default=None, alias="to"),
    auth: Auth = Depends(admin_auth),
    db: Session = Depends(get_db),
):
    end = to_date or utcnow().date()
    start = from_date or end - timedelta(days=30)
    if start > end:
        raise AppError("invalid_date_range", "开始日期不能晚于结束日期", 422)
    rows = db.query(AIUsage).filter(
        AIUsage.tenant_id == auth.tenant_id,
        AIUsage.created_at >= datetime.combine(start, datetime.min.time()),
        AIUsage.created_at < datetime.combine(end + timedelta(days=1), datetime.min.time()),
    ).order_by(AIUsage.created_at.desc()).all()
    grouped = defaultdict(lambda: {"requests": 0, "failures": 0, "prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0, "latency_ms": 0})
    for row in rows:
        key = (row.model_id, row.model_name)
        values = grouped[key]
        values["requests"] += 1
        values["failures"] += int(row.status != "success")
        for field in ("prompt_tokens", "completion_tokens", "total_tokens", "latency_ms"):
            values[field] += getattr(row, field)
    return AIUsageOut(
        requests=len(rows),
        failures=sum(row.status != "success" for row in rows),
        prompt_tokens=sum(row.prompt_tokens for row in rows),
        completion_tokens=sum(row.completion_tokens for row in rows),
        total_tokens=sum(row.total_tokens for row in rows),
        by_model=[AIUsageModelOut(model_id=key[0], model_name=key[1], **values) for key, values in grouped.items()],
        recent=[AIUsageRecentOut(
            id=row.id,
            model_name=row.model_name,
            purpose=row.purpose,
            status=row.status,
            prompt_tokens=row.prompt_tokens,
            completion_tokens=row.completion_tokens,
            total_tokens=row.total_tokens,
            latency_ms=row.latency_ms,
            error=row.error,
            created_at=row.created_at,
        ) for row in rows[:30]],
    )
