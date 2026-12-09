import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from . import storage
from .config import ROOT_DIR, get_settings
from .db import Base, SessionLocal, engine
from .deps import default_tenant
from .errors import AppError, register_error_handlers
from .events import delivery_worker
from .routers import admin, health, meetings, recordings, webhooks

logger = logging.getLogger("meetingroom")
DIST_DIR = ROOT_DIR / "frontend" / "dist"
API_PREFIX = "/api/v1"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        default_tenant(db)
    try:
        storage.ensure_bucket()
    except Exception as exc:
        logger.warning("对象存储初始化失败: %s", exc)

    worker = asyncio.create_task(delivery_worker())
    try:
        yield
    finally:
        worker.cancel()
        try:
            await worker
        except asyncio.CancelledError:
            pass


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="MeetingRoom 开放 API",
        version=settings.version,
        docs_url="/api/docs",
        openapi_url="/api/openapi.json",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    register_error_handlers(app)

    app.include_router(health.router, prefix=API_PREFIX)
    app.include_router(meetings.router, prefix=API_PREFIX)
    app.include_router(recordings.router, prefix=API_PREFIX)
    app.include_router(webhooks.router, prefix=API_PREFIX)
    app.include_router(admin.router, prefix=API_PREFIX)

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
                return FileResponse(candidate)
            if full_path.rstrip("/") == "recorder" or full_path.startswith("recorder/"):
                return FileResponse(DIST_DIR / "recorder" / "index.html")
        return FileResponse(DIST_DIR / "index.html")

    return app


app = create_app()
