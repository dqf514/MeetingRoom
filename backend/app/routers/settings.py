import asyncio
import base64
import binascii

from fastapi import APIRouter, Depends
from fastapi.responses import FileResponse, Response
from sqlalchemy.orm import Session

from ..ai_service import test_ai_connection
from ..config import ROOT_DIR
from ..db import get_db
from ..deps import Auth, admin_auth, default_tenant
from ..mailer import send_email
from ..errors import AppError
from ..models import AIModel, SystemSetting, utcnow
from ..schemas import AITestOut, BrandLogoUpload, BrandingOut, BrandingUpdate, EmailTestRequest, MediaPolicyOut, SystemSettingOut, SystemSettingUpdate
from ..security import encrypt
from ..settings_service import get_system_settings

router = APIRouter(prefix="/settings", tags=["settings"])


def branding_out(settings: SystemSetting) -> BrandingOut:
    version = int(settings.brand_logo_updated_at.timestamp()) if settings.brand_logo_updated_at else 0
    return BrandingOut(name=settings.brand_name, logo_url=f"/api/v1/settings/branding/logo?v={version}", version=version)


@router.get("/branding", response_model=BrandingOut)
async def read_branding(db: Session = Depends(get_db)):
    return branding_out(get_system_settings(db, default_tenant(db).id))


@router.put("/branding", response_model=BrandingOut)
async def update_branding(payload: BrandingUpdate, auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    settings = get_system_settings(db, auth.tenant_id)
    settings.brand_name = payload.name.strip()
    db.commit()
    return branding_out(settings)


@router.post("/branding/logo", response_model=BrandingOut)
async def upload_branding_logo(payload: BrandLogoUpload, auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    try:
        content = base64.b64decode(payload.content_base64, validate=True)
    except (ValueError, binascii.Error) as exc:
        raise AppError("invalid_logo", "Logo 文件编码无效", 422) from exc
    if not content or len(content) > 2 * 1024 * 1024:
        raise AppError("invalid_logo_size", "Logo 文件不能超过 2 MB", 422)
    valid = (
        payload.mime_type == "image/png" and content.startswith(b"\x89PNG\r\n\x1a\n")
        or payload.mime_type == "image/jpeg" and content.startswith(b"\xff\xd8\xff")
        or payload.mime_type == "image/webp" and len(content) >= 12 and content.startswith(b"RIFF") and content[8:12] == b"WEBP"
    )
    if not valid:
        raise AppError("invalid_logo_type", "Logo 仅支持 PNG、JPEG 或 WebP 图片", 422)
    settings = get_system_settings(db, auth.tenant_id)
    settings.brand_logo_data = payload.content_base64
    settings.brand_logo_mime = payload.mime_type
    settings.brand_logo_updated_at = utcnow()
    db.commit()
    return branding_out(settings)


@router.get("/branding/logo")
async def read_branding_logo(db: Session = Depends(get_db)):
    settings = get_system_settings(db, default_tenant(db).id)
    if settings.brand_logo_data:
        return Response(content=base64.b64decode(settings.brand_logo_data), media_type=settings.brand_logo_mime, headers={"Cache-Control": "no-cache"})
    fallback = ROOT_DIR / "frontend" / "dist" / "favicon.png"
    if not fallback.is_file():
        raise AppError("logo_not_found", "默认 Logo 不存在", 404)
    return FileResponse(fallback, media_type="image/png", headers={"Cache-Control": "no-cache"})


def settings_out(settings: SystemSetting) -> SystemSettingOut:
    return SystemSettingOut(
        allowed_file_extensions=settings.allowed_file_extensions,
        max_file_size_bytes=settings.max_file_size_bytes,
        allowed_email_domains=settings.allowed_email_domains,
        camera_width=settings.camera_width,
        camera_height=settings.camera_height,
        camera_framerate=settings.camera_framerate,
        camera_bitrate=settings.camera_bitrate,
        screen_width=settings.screen_width,
        screen_height=settings.screen_height,
        screen_framerate=settings.screen_framerate,
        screen_bitrate=settings.screen_bitrate,
        smtp_host=settings.smtp_host,
        smtp_port=settings.smtp_port,
        smtp_security=settings.smtp_security,
        smtp_username=settings.smtp_username,
        smtp_from_name=settings.smtp_from_name,
        smtp_configured=bool(settings.smtp_host and settings.smtp_username and settings.smtp_password_enc),
        empty_timeout_minutes=settings.empty_timeout_minutes,
        ai_provider=settings.ai_provider,
        ai_base_url=settings.ai_base_url,
        api_key_configured=bool(settings.ai_api_key_enc),
        ai_model=settings.ai_model,
        ai_transcription_model=settings.ai_transcription_model,
        ai_enabled=settings.ai_enabled,
        transcription_enabled=settings.transcription_enabled,
        summary_enabled=settings.summary_enabled,
        auto_transcription_enabled=settings.auto_transcription_enabled,
        auto_summary_enabled=settings.auto_summary_enabled,
    )


@router.get("/media", response_model=MediaPolicyOut)
async def read_media_settings(db: Session = Depends(get_db)):
    return get_system_settings(db, default_tenant(db).id)


@router.get("", response_model=SystemSettingOut)
async def read_settings(auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    return settings_out(get_system_settings(db, auth.tenant_id))


@router.put("", response_model=SystemSettingOut)
async def update_settings(payload: SystemSettingUpdate, auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    settings = get_system_settings(db, auth.tenant_id)
    extensions = sorted({extension.strip().lower().lstrip(".") for extension in payload.allowed_file_extensions if extension.strip().lstrip(".")})
    if not extensions or any(not extension.isalnum() or len(extension) > 10 for extension in extensions):
        raise AppError("invalid_file_extensions", "文件扩展名只能包含字母和数字，每个不超过 10 位", 422)
    domains = sorted({domain.strip().lower().lstrip("@").rstrip(".") for domain in payload.allowed_email_domains if domain.strip().lstrip("@").rstrip(".")})
    if any(len(domain) > 253 or "." not in domain or any(not (char.isalnum() or char in ".-") for char in domain) for domain in domains):
        raise AppError("invalid_email_domains", "邮箱后缀格式不正确，例如 hmvic.cn", 422)
    if not payload.ai_base_url.strip().startswith(("http://", "https://")):
        raise AppError("invalid_ai_url", "AI 接口地址必须以 http:// 或 https:// 开头", 422)
    allowed_resolutions = {(1280, 720), (1920, 1080)}
    if (payload.camera_width, payload.camera_height) not in allowed_resolutions or (payload.screen_width, payload.screen_height) not in {*allowed_resolutions, (2560, 1440)}:
        raise AppError("invalid_media_resolution", "摄像头仅支持 720P/1080P，共享支持 720P/1080P/1440P", 422)
    if payload.camera_framerate not in {24, 30} or payload.screen_framerate not in {24, 30}:
        raise AppError("invalid_media_framerate", "摄像头和共享帧率仅支持 24 或 30 帧", 422)

    settings.allowed_file_extensions = extensions
    settings.max_file_size_bytes = payload.max_file_size_bytes
    settings.allowed_email_domains = domains
    settings.empty_timeout_minutes = payload.empty_timeout_minutes
    settings.camera_width = payload.camera_width
    settings.camera_height = payload.camera_height
    settings.camera_framerate = payload.camera_framerate
    settings.camera_bitrate = payload.camera_bitrate
    settings.screen_width = payload.screen_width
    settings.screen_height = payload.screen_height
    settings.screen_framerate = payload.screen_framerate
    settings.screen_bitrate = payload.screen_bitrate
    settings.smtp_host = payload.smtp_host.strip()
    settings.smtp_port = payload.smtp_port
    settings.smtp_security = payload.smtp_security
    settings.smtp_username = payload.smtp_username.strip()
    settings.smtp_from_name = payload.smtp_from_name.strip()
    if payload.smtp_password:
        settings.smtp_password_enc = encrypt(payload.smtp_password)
    settings.ai_provider = payload.ai_provider
    settings.ai_base_url = payload.ai_base_url.strip().rstrip("/")
    settings.ai_model = payload.ai_model.strip()
    settings.ai_transcription_model = payload.ai_transcription_model.strip()
    settings.ai_enabled = payload.ai_enabled
    settings.transcription_enabled = payload.transcription_enabled
    settings.summary_enabled = payload.summary_enabled
    settings.auto_transcription_enabled = payload.auto_transcription_enabled and payload.transcription_enabled
    settings.auto_summary_enabled = payload.auto_summary_enabled and payload.summary_enabled
    if payload.api_key:
        settings.ai_api_key_enc = encrypt(payload.api_key)
    if settings.ai_enabled and not settings.ai_api_key_enc:
        has_default_model = db.query(AIModel).filter(
            AIModel.tenant_id == auth.tenant_id,
            AIModel.enabled.is_(True),
            (AIModel.default_minutes | AIModel.default_transcription | AIModel.default_assistant),
        ).first()
        if has_default_model is None:
            raise AppError("ai_not_configured", "启用 AI 前请先配置默认模型", 422)
    db.commit()
    return settings_out(settings)


@router.post("/test-ai", response_model=AITestOut)
async def test_settings(auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    settings = get_system_settings(db, auth.tenant_id)
    detail = await asyncio.to_thread(test_ai_connection, settings)
    return AITestOut(ok=True, detail=detail)


@router.post("/test-email", response_model=AITestOut)
async def test_email(payload: EmailTestRequest, auth: Auth = Depends(admin_auth), db: Session = Depends(get_db)):
    recipient = payload.recipient.strip()
    if "@" not in recipient or recipient.startswith("@") or recipient.endswith("@"):
        raise AppError("invalid_email", "请输入有效的收件邮箱", 422)
    settings = get_system_settings(db, auth.tenant_id)
    try:
        await asyncio.to_thread(send_email, settings, recipient, "MeetingRoom SMTP 测试邮件", "这是一封来自 MeetingRoom 的测试邮件。SMTP 配置已生效，可用于登录验证、MFA、会议通知和邀请分享。")
    except (OSError, ValueError, RuntimeError) as exc:
        raise AppError("smtp_test_failed", f"邮件发送失败：{exc}", 502) from exc
    return AITestOut(ok=True, detail=f"测试邮件已发送至 {recipient}")
