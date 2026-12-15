from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=ROOT_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = "dev"
    version: str = "0.1.0"

    database_url: str = f"sqlite:///{(ROOT_DIR / 'backend' / 'data' / 'meetingroom.db').as_posix()}"
    app_secret_key: str = ""
    admin_username: str = "admin"
    admin_password: str = ""
    session_ttl_hours: int = 12
    desktop_session_ttl_days: int = 365

    tenant_slug: str = "default"
    tenant_name: str = "公司内部"

    web_base_url: str = "http://localhost:5173"
    cors_origins: str = "http://localhost:5173,http://tauri.localhost,https://tauri.localhost,tauri://localhost"
    trusted_proxies: str = "127.0.0.1,::1"

    # bizSys SSO (relying party): identity source base url + service API key.
    # Keep both out of the settings UI / DB — env only, restart to apply.
    bizsys_base_url: str = ""
    bizsys_api_key: str = ""
    sso_auto_provision: bool = True
    sso_default_role: str = "operator"

    livekit_url: str = "http://127.0.0.1:7880"
    livekit_public_url: str = "ws://127.0.0.1:7880"
    livekit_api_key: str = ""
    livekit_api_secret: str = ""
    recorder_base_url: str = "http://host.docker.internal:8000/recorder/"

    s3_endpoint: str = "http://127.0.0.1:9000"
    s3_endpoint_internal: str = "http://minio:9000"
    s3_region: str = "us-east-1"
    s3_bucket: str = "meeting-recordings"
    s3_access_key: str = ""
    s3_secret_key: str = ""
    s3_force_path_style: bool = True

    meeting_ttl_hours: int = 24
    token_ttl_hours: int = 2
    download_url_ttl_seconds: int = 3600

    recording_layout: str = "grid"
    recording_width: int = 1920
    recording_height: int = 1080
    recording_framerate: int = 30
    recording_video_bitrate: int = 2500
    recording_audio_bitrate: int = 128

    @property
    def cors_origin_list(self) -> list[str]:
        configured = [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]
        desktop = ["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost"]
        return list(dict.fromkeys([*configured, *desktop]))

    @property
    def trusted_proxy_list(self) -> list[str]:
        return [proxy.strip() for proxy in self.trusted_proxies.split(",") if proxy.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
