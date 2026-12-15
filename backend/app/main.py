import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse

from . import storage
from .ai_service import schedule_pending_automatic_ai
from .audit import audit_requests
from .config import ROOT_DIR, get_settings
from .db import Base, SessionLocal, apply_schema_updates, engine
from .deps import default_tenant, ensure_default_admin
from .errors import AppError, register_error_handlers
from .events import delivery_worker
from .maintenance import empty_meeting_cleanup_worker, recording_cleanup_worker
from .reminder_service import reminder_worker
from .routers import admin, ai, audit as audit_router, auth, collaboration, health, meetings, recordings, reminders, settings as settings_router, sso, users, webhooks

logger = logging.getLogger("meetingroom")
DIST_DIR = ROOT_DIR / "frontend" / "dist"
API_PREFIX = "/api/v1"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    Base.metadata.create_all(bind=engine)
    apply_schema_updates()
    with SessionLocal() as db:
        default_tenant(db)
        ensure_default_admin(db)
    try:
        storage.ensure_bucket()
    except Exception as exc:
        logger.warning("对象存储初始化失败: %s", exc)

    worker = asyncio.create_task(delivery_worker())
    cleanup_worker = asyncio.create_task(recording_cleanup_worker())
    meeting_reminder_worker = asyncio.create_task(reminder_worker())
    empty_meeting_worker = asyncio.create_task(empty_meeting_cleanup_worker())
    schedule_pending_automatic_ai()
    try:
        yield
    finally:
        for task in (worker, cleanup_worker, meeting_reminder_worker, empty_meeting_worker):
            task.cancel()
        for task in (worker, cleanup_worker, meeting_reminder_worker, empty_meeting_worker):
            try:
                await task
            except asyncio.CancelledError:
                pass


def create_app() -> FastAPI:
    settings = get_settings()
    if settings.app_env.lower() in {"prod", "production"}:
        required = {
            "APP_SECRET_KEY": settings.app_secret_key,
            "ADMIN_PASSWORD": settings.admin_password,
            "LIVEKIT_API_KEY": settings.livekit_api_key,
            "LIVEKIT_API_SECRET": settings.livekit_api_secret,
            "S3_ACCESS_KEY": settings.s3_access_key,
            "S3_SECRET_KEY": settings.s3_secret_key,
        }
        missing = [name for name, value in required.items() if not value]
        if missing:
            raise RuntimeError(f"生产环境缺少必要配置: {', '.join(missing)}")
        if "*" in settings.cors_origin_list:
            raise RuntimeError("生产环境不允许 CORS_ORIGINS 使用通配符")

    app = FastAPI(
        title="MeetingRoom 开放 API",
        version=settings.version,
        docs_url="/api/docs",
        openapi_url="/api/openapi.json",
        lifespan=lifespan,
    )
    app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=5)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    register_error_handlers(app)
    app.middleware("http")(audit_requests)

    @app.middleware("http")
    async def security_headers(request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", "camera=(self), microphone=(self), display-capture=(self)")
        return response

    app.include_router(health.router, prefix=API_PREFIX)
    app.include_router(auth.router, prefix=API_PREFIX)
    app.include_router(sso.router, prefix=API_PREFIX)
    app.include_router(users.router, prefix=API_PREFIX)
    app.include_router(meetings.router, prefix=API_PREFIX)
    app.include_router(reminders.router, prefix=API_PREFIX)
    app.include_router(collaboration.router, prefix=API_PREFIX)
    app.include_router(recordings.router, prefix=API_PREFIX)
    app.include_router(webhooks.router, prefix=API_PREFIX)
    app.include_router(admin.router, prefix=API_PREFIX)
    app.include_router(settings_router.router, prefix=API_PREFIX)
    app.include_router(audit_router.router, prefix=API_PREFIX)
    app.include_router(ai.router, prefix=API_PREFIX)

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_frontend(full_path: str):
        if full_path.startswith("api/"):
            raise AppError("not_found", "接口不存在", 404)
        if not DIST_DIR.exists():
            return JSONResponse(
                {"error": {"code": "frontend_not_built", "message": "前端尚未构建，请先在 frontend 目录执行 npm run build"}},
                status_code=503,
            )
        if full_path:
            candidate = (DIST_DIR / full_path).resolve()
            if candidate.is_file() and DIST_DIR in candidate.parents:
                headers = {"Cache-Control": "public, max-age=31536000, immutable"} if full_path.startswith("assets/") else {"Cache-Control": "no-cache"}
                return FileResponse(candidate, headers=headers)
            if full_path.rstrip("/") == "recorder" or full_path.startswith("recorder/"):
                return FileResponse(DIST_DIR / "recorder" / "index.html", headers={"Cache-Control": "no-cache"})
        return FileResponse(DIST_DIR / "index.html", headers={"Cache-Control": "no-cache"})

    return app


app = create_app()
