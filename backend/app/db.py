from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import get_settings


class Base(DeclarativeBase):
    pass


def _build_engine():
    url = get_settings().database_url
    connect_args = {"check_same_thread": False, "timeout": 30} if url.startswith("sqlite") else {}
    engine = create_engine(url, connect_args=connect_args, pool_pre_ping=True)
    if url.startswith("sqlite"):

        @event.listens_for(engine, "connect")
        def _enable_wal(dbapi_connection, _record):
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.execute("PRAGMA busy_timeout=30000")
            cursor.execute("PRAGMA synchronous=NORMAL")
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

    return engine


engine = _build_engine()
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


def apply_schema_updates() -> None:
    if not get_settings().database_url.startswith("sqlite"):
        return
    additions = {
        "users": {
            "email": "VARCHAR(320) DEFAULT ''",
            "phone": "VARCHAR(32) DEFAULT ''",
            "avatar_data": "TEXT DEFAULT ''",
            "avatar_mime": "VARCHAR(64) DEFAULT ''",
            "avatar_version": "INTEGER DEFAULT 0",
        },
        "auth_sessions": {
            "remember_me": "BOOLEAN DEFAULT 0",
        },
        "meetings": {
            "description": "TEXT DEFAULT ''",
            "password_enc": "TEXT DEFAULT ''",
            "owner_id": "VARCHAR(32)",
            "host_identity": "VARCHAR(128)",
            "screen_share_enabled": "BOOLEAN DEFAULT 1",
            "camera_enabled": "BOOLEAN DEFAULT 0",
            "annotation_enabled": "BOOLEAN DEFAULT 0",
            "annotation_owner_identity": "VARCHAR(128)",
            "recording_enabled": "BOOLEAN DEFAULT 1",
            "recording_auto_started": "BOOLEAN DEFAULT 0",
            "scheduled_start_at": "DATETIME",
            "scheduled_end_at": "DATETIME",
            "recurrence": "VARCHAR(16) DEFAULT 'none'",
            "recurrence_until": "DATETIME",
            "series_id": "VARCHAR(32)",
            "reminder_minutes": "JSON DEFAULT '[15]'",
            "email_reminder": "BOOLEAN DEFAULT 1",
            "desktop_reminder": "BOOLEAN DEFAULT 1",
            "empty_since": "DATETIME",
        },
        "system_settings": {
            "allowed_email_domains": "JSON DEFAULT '[\"hmvic.cn\"]'",
            "brand_name": "VARCHAR(60) DEFAULT 'MeetingRoom'",
            "brand_logo_data": "TEXT DEFAULT ''",
            "brand_logo_mime": "VARCHAR(64) DEFAULT ''",
            "brand_logo_updated_at": "DATETIME",
            "empty_timeout_minutes": "INTEGER DEFAULT 15",
            "camera_width": "INTEGER DEFAULT 1280",
            "camera_height": "INTEGER DEFAULT 720",
            "camera_framerate": "INTEGER DEFAULT 24",
            "camera_bitrate": "INTEGER DEFAULT 1100000",
            "screen_width": "INTEGER DEFAULT 1920",
            "screen_height": "INTEGER DEFAULT 1080",
            "screen_framerate": "INTEGER DEFAULT 30",
            "screen_bitrate": "INTEGER DEFAULT 4000000",
            "smtp_host": "VARCHAR(255) DEFAULT 'smtp.exmail.qq.com'",
            "smtp_port": "INTEGER DEFAULT 465",
            "smtp_security": "VARCHAR(16) DEFAULT 'SSL'",
            "smtp_username": "VARCHAR(320) DEFAULT ''",
            "smtp_password_enc": "TEXT DEFAULT ''",
            "smtp_from_name": "VARCHAR(128) DEFAULT 'MeetingRoom'",
            "ai_provider": "VARCHAR(32) DEFAULT 'openai'",
            "ai_base_url": "VARCHAR(512) DEFAULT 'https://api.openai.com/v1'",
            "ai_api_key_enc": "TEXT DEFAULT ''",
            "ai_model": "VARCHAR(128) DEFAULT 'gpt-4o-mini'",
            "ai_transcription_model": "VARCHAR(128) DEFAULT 'whisper-1'",
            "ai_enabled": "BOOLEAN DEFAULT 0",
            "transcription_enabled": "BOOLEAN DEFAULT 1",
            "summary_enabled": "BOOLEAN DEFAULT 1",
            "auto_transcription_enabled": "BOOLEAN DEFAULT 1",
            "auto_summary_enabled": "BOOLEAN DEFAULT 1",
        },
        "participant_sessions": {
            "user_id": "VARCHAR(32)",
        },
        "recordings": {
            "deleted_at": "DATETIME",
            "transcript": "TEXT",
            "transcript_segments": "JSON DEFAULT '[]'",
            "summary": "TEXT",
            "summary_html": "TEXT",
            "ai_status": "VARCHAR(16) DEFAULT 'idle'",
            "ai_stage": "VARCHAR(24) DEFAULT 'idle'",
            "ai_metadata": "JSON DEFAULT '{}'",
            "ai_error": "TEXT",
        },
        "ai_models": {
            "supports_vision": "BOOLEAN DEFAULT 0",
            "supports_transcription": "BOOLEAN DEFAULT 0",
            "stt_path": "VARCHAR(128) DEFAULT ''",
            "stt_model": "VARCHAR(128) DEFAULT ''",
            "max_audio_seconds": "INTEGER DEFAULT 0",
        },
    }
    with engine.begin() as connection:
        for table, columns in additions.items():
            existing = {row[1] for row in connection.exec_driver_sql(f"PRAGMA table_info({table})")}
            for name, definition in columns.items():
                if name not in existing:
                    connection.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN {name} {definition}")
        connection.exec_driver_sql("CREATE INDEX IF NOT EXISTS ix_recordings_deleted_at ON recordings (deleted_at)")
        connection.exec_driver_sql("CREATE INDEX IF NOT EXISTS ix_meetings_owner_id ON meetings (owner_id)")
        connection.exec_driver_sql("CREATE INDEX IF NOT EXISTS ix_meetings_scheduled_start_at ON meetings (scheduled_start_at)")
        connection.exec_driver_sql("CREATE INDEX IF NOT EXISTS ix_meetings_series_id ON meetings (series_id)")
        connection.exec_driver_sql("CREATE INDEX IF NOT EXISTS ix_meetings_empty_since ON meetings (empty_since)")
        connection.exec_driver_sql("CREATE INDEX IF NOT EXISTS ix_participant_sessions_user_id ON participant_sessions (user_id)")


def get_db():
    session: Session = SessionLocal()
    try:
        yield session
    finally:
        session.close()
