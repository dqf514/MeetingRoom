import asyncio

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ..ai_service import test_ai_connection
from ..db import get_db
from ..deps import Auth, admin_auth
from ..errors import AppError
from ..models import SystemSetting
from ..schemas import AITestOut, SystemSettingOut, SystemSettingUpdate
from ..security import encrypt
from ..settings_service import get_system_settings

router = APIRouter(prefix="/settings", tags=["settings"])


def settings_out(settings: SystemSetting) -> SystemSettingOut:
    return SystemSettingOut(
        allowed_file_extensions=settings.allowed_file_extensions,
        max_file_size_bytes=settings.max_file_size_bytes,
        ai_provider=settings.ai_provider,
        ai_base_url=settings.ai_base_url,
        api_key_configured=bool(settings.ai_api_key_enc),
        ai_model=settings.ai_model,
        ai_transcription_model=settings.ai_transcription_model,
        ai_enabled=settings.ai_enabled,
        transcription_enabled=settings.transcription_enabled,
        summary_enabled=settings.summary_enabled,
    )


@router.get("", response_model=SystemSettingOut)
async def read_settings(auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    return settings_out(get_system_settings(db, auth.tenant_id))


@router.put("", response_model=SystemSettingOut)
async def update_settings(payload: SystemSettingUpdate, auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    settings = get_system_settings(db, auth.tenant_id)
    extensions = sorted({extension.strip().lower().lstrip(".") for extension in payload.allowed_file_extensions if extension.strip().lstrip(".")})
    if not extensions or any(not extension.isalnum() or len(extension) > 10 for extension in extensions):
        raise AppError("invalid_file_extensions", "文件扩展名只能包含字母和数字，每个不超过 10 位", 422)
    if not payload.ai_base_url.strip().startswith(("http://", "https://")):
        raise AppError("invalid_ai_url", "AI 接口地址必须以 http:// 或 https:// 开头", 422)

    settings.allowed_file_extensions = extensions
    settings.max_file_size_bytes = payload.max_file_size_bytes
    settings.ai_provider = payload.ai_provider
    settings.ai_base_url = payload.ai_base_url.strip().rstrip("/")
    settings.ai_model = payload.ai_model.strip()
    settings.ai_transcription_model = payload.ai_transcription_model.strip()
    settings.ai_enabled = payload.ai_enabled
    settings.transcription_enabled = payload.transcription_enabled
    settings.summary_enabled = payload.summary_enabled
    if payload.api_key:
        settings.ai_api_key_enc = encrypt(payload.api_key)
    if settings.ai_enabled and not settings.ai_api_key_enc:
        raise AppError("ai_not_configured", "启用 AI 前请填写 API Key", 422)
    db.commit()
    return settings_out(settings)


@router.post("/test-ai", response_model=AITestOut)
async def test_settings(auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    settings = get_system_settings(db, auth.tenant_id)
    detail = await asyncio.to_thread(test_ai_connection, settings)
    return AITestOut(ok=True, detail=detail)
