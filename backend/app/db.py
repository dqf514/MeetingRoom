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
        },
        "meetings": {
            "description": "TEXT DEFAULT ''",
            "owner_id": "VARCHAR(32)",
            "host_identity": "VARCHAR(128)",
            "screen_share_enabled": "BOOLEAN DEFAULT 1",
            "annotation_enabled": "BOOLEAN DEFAULT 0",
            "annotation_owner_identity": "VARCHAR(128)",
            "recording_enabled": "BOOLEAN DEFAULT 1",
            "recording_auto_started": "BOOLEAN DEFAULT 0",
        },
        "system_settings": {
            "allowed_email_domains": "JSON DEFAULT '[\"hmvic.cn\"]'",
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
        },
        "recordings": {
            "deleted_at": "DATETIME",
            "transcript": "TEXT",
            "summary": "TEXT",
            "ai_status": "VARCHAR(16) DEFAULT 'idle'",
            "ai_error": "TEXT",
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


def get_db():
    session: Session = SessionLocal()
    try:
        yield session
    finally:
        session.close()
