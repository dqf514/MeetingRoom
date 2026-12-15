from datetime import datetime, timezone
from typing import Annotated, Literal

from pydantic import BaseModel, Field, PlainSerializer


def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")


UtcDatetime = Annotated[datetime, PlainSerializer(_iso, return_type=str, when_used="json")]
OptionalUtcDatetime = Annotated[datetime | None, PlainSerializer(_iso, return_type=str | None, when_used="json")]


class MeetingOut(BaseModel):
    id: str
    owner_id: str | None
    meeting_code: str
    title: str
    description: str
    host_name: str
    status: str
    locked: bool
    password_required: bool
    recording_active: bool
    screen_share_enabled: bool
    camera_enabled: bool
    annotation_enabled: bool
    recording_enabled: bool
    max_participants: int
    room_name: str
    created_at: UtcDatetime
    started_at: OptionalUtcDatetime
    ended_at: OptionalUtcDatetime
    expires_at: OptionalUtcDatetime
    scheduled_start_at: OptionalUtcDatetime
    scheduled_end_at: OptionalUtcDatetime
    recurrence: Literal["none", "weekly", "monthly"]
    recurrence_until: OptionalUtcDatetime
    series_id: str | None
    reminder_minutes: list[int]
    email_reminder: bool
    desktop_reminder: bool
    join_url: str
    can_view_details: bool = True
    participant_names: list[str] = Field(default_factory=list)
    ai_summary_status: Literal["none", "queued", "processing", "completed", "failed"] = "none"
    ai_minutes_recording_id: str | None = None


class MeetingCreatedOut(MeetingOut):
    password: str
    host_token: str
    invited_count: int = 0


class MeetingCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)
    host_name: str | None = Field(default=None, max_length=100)
    host_user_id: str | None = None
    max_participants: int = Field(default=10, ge=2, le=500)
    recording_enabled: bool = True
    password_required: bool = True
    screen_share_enabled: bool = True
    camera_enabled: bool = False
    participant_user_ids: list[str] = Field(default_factory=list, max_length=500)
    external_emails: list[str] = Field(default_factory=list, max_length=100)
    scheduled_start_at: datetime | None = None
    scheduled_end_at: datetime | None = None
    recurrence: Literal["none", "weekly", "monthly"] = "none"
    recurrence_until: datetime | None = None
    reminder_minutes: list[int] = Field(default_factory=lambda: [15], max_length=4)
    email_reminder: bool = True
    desktop_reminder: bool = True


class MeetingInvitationCreate(BaseModel):
    participant_user_ids: list[str] = Field(default_factory=list, max_length=100)
    external_emails: list[str] = Field(default_factory=list, max_length=100)


class MeetingInvitationResult(BaseModel):
    invited_count: int


class MeetingPatch(BaseModel):
    locked: bool | None = None
    title: str | None = Field(default=None, min_length=1, max_length=200)
    host_user_id: str | None = None
    max_participants: int | None = Field(default=None, ge=2, le=500)
    screen_share_enabled: bool | None = None
    camera_enabled: bool | None = None
    recording_enabled: bool | None = None
    description: str | None = Field(default=None, max_length=2000)
    scheduled_start_at: datetime | None = None
    scheduled_end_at: datetime | None = None
    reminder_minutes: list[int] | None = Field(default=None, max_length=4)
    email_reminder: bool | None = None
    desktop_reminder: bool | None = None


class MeetingListOut(BaseModel):
    items: list[MeetingOut]
    next_cursor: str | None = None


class JoinRequest(BaseModel):
    password: str = ""
    display_name: str = Field(min_length=1, max_length=100)
    client: str | None = Field(default=None, max_length=32)
    client_id: str | None = Field(default=None, max_length=64)
    host_token: str | None = None


class ParticipantIdentityOut(BaseModel):
    identity: str
    display_name: str
    role: str


class JoinResponse(BaseModel):
    token: str
    ws_url: str
    meeting: MeetingOut
    participant: ParticipantIdentityOut
    host_token: str | None = None
    meeting_password: str = ""


class TrackOut(BaseModel):
    sid: str
    source: str
    kind: str
    muted: bool


class ParticipantOut(BaseModel):
    identity: str
    display_name: str
    role: str
    joined_at: str
    is_publisher: bool
    tracks: list[TrackOut]


class ParticipantListOut(BaseModel):
    items: list[ParticipantOut]


class MediaInvitationOut(BaseModel):
    token: str


class MediaPermissionRequest(BaseModel):
    invitation_token: str = Field(min_length=1)
    participant_token: str = Field(min_length=1)


class ParticipantTokenRequest(BaseModel):
    participant_token: str = Field(min_length=1)


class MediaPermissionOut(BaseModel):
    allowed: bool


class HostTransferOut(BaseModel):
    host_token: str
    identity: str


class ChatMessageOut(BaseModel):
    id: str
    kind: str
    author_identity: str
    author_name: str
    content: str
    file_name: str | None
    file_size: int | None
    mime_type: str | None
    download_url: str | None = None
    created_at: UtcDatetime


class ChatListOut(BaseModel):
    items: list[ChatMessageOut]


class ChatCreate(BaseModel):
    content: str = Field(min_length=1, max_length=2000)


class ChatFileCreate(BaseModel):
    file_name: str = Field(min_length=1, max_length=255)
    mime_type: str = Field(default="application/octet-stream", max_length=128)
    content_base64: str = Field(min_length=4)


class AnnotationCreate(BaseModel):
    kind: Literal["pen", "rect", "ellipse", "text"]
    color: str = Field(default="#ef4444", min_length=4, max_length=7)
    width: int = Field(default=4, ge=1, le=30)
    points: list[list[float]] = Field(default_factory=list, max_length=500)
    text: str = Field(default="", max_length=500)


class AnnotationSettings(BaseModel):
    enabled: bool


class PollCreate(BaseModel):
    question: str = Field(min_length=1, max_length=200)
    options: list[str] = Field(min_length=2, max_length=6)
    anonymous: bool = False


class VoteCreate(BaseModel):
    option_index: int = Field(ge=0)


class CheckInCreate(BaseModel):
    duration_seconds: int = Field(default=60, ge=15, le=600)


class ActivityOut(BaseModel):
    id: str
    kind: str
    actor_identity: str
    actor_name: str
    payload: dict
    created_at: UtcDatetime


class ActivityListOut(BaseModel):
    items: list[ActivityOut]


class CollaborationStateOut(BaseModel):
    active_poll: dict | None = None
    active_checkin: dict | None = None


class RecordingOut(BaseModel):
    id: str
    meeting_code: str
    status: str
    layout: str
    started_at: UtcDatetime
    ended_at: OptionalUtcDatetime
    duration_sec: int | None
    size_bytes: int | None
    error: str | None
    deleted_at: OptionalUtcDatetime
    transcript: str | None
    transcript_segments: list[dict] = Field(default_factory=list)
    summary: str | None
    ai_status: str
    ai_stage: str = "idle"
    ai_metadata: dict = Field(default_factory=dict)
    ai_error: str | None
    download_url: str | None = None


class RecordingMinutesOut(BaseModel):
    id: str
    meeting_code: str
    meeting_title: str
    ai_status: str
    ai_stage: str
    ai_error: str | None
    summary_html: str | None
    transcript: str | None
    started_at: UtcDatetime
    ended_at: OptionalUtcDatetime
    duration_sec: int | None
    participant_count: int = 0


class RecordingCreate(BaseModel):
    layout: str | None = Field(default=None, max_length=32)


class RecordingListOut(BaseModel):
    items: list[RecordingOut]
    next_cursor: str | None = None


class MediaPolicyOut(BaseModel):
    camera_width: int = Field(default=1280, ge=640, le=1920)
    camera_height: int = Field(default=720, ge=360, le=1080)
    camera_framerate: int = Field(default=24, ge=10, le=60)
    camera_bitrate: int = Field(default=1_100_000, ge=100_000, le=8_000_000)
    screen_width: int = Field(default=1920, ge=640, le=2560)
    screen_height: int = Field(default=1080, ge=360, le=1440)
    screen_framerate: int = Field(default=30, ge=10, le=60)
    screen_bitrate: int = Field(default=4_000_000, ge=500_000, le=12_000_000)


class SystemSettingOut(MediaPolicyOut):
    allowed_file_extensions: list[str]
    max_file_size_bytes: int
    allowed_email_domains: list[str]
    ai_provider: str
    ai_base_url: str
    api_key_configured: bool
    ai_model: str
    ai_transcription_model: str
    ai_enabled: bool
    transcription_enabled: bool
    summary_enabled: bool
    auto_transcription_enabled: bool
    auto_summary_enabled: bool
    smtp_host: str
    smtp_port: int
    smtp_security: Literal["SSL", "STARTTLS", "None"]
    smtp_username: str
    smtp_from_name: str
    smtp_configured: bool
    empty_timeout_minutes: int = Field(default=15, ge=1, le=1440)


class SystemSettingUpdate(MediaPolicyOut):
    allowed_file_extensions: list[str] = Field(min_length=1, max_length=30)
    max_file_size_bytes: int = Field(ge=1024, le=200 * 1024 * 1024)
    allowed_email_domains: list[str] = Field(default_factory=lambda: ["hmvic.cn"], max_length=20)
    ai_provider: str = Field(default="openai", max_length=32)
    ai_base_url: str = Field(min_length=8, max_length=512)
    api_key: str | None = Field(default=None, max_length=512)
    ai_model: str = Field(min_length=1, max_length=128)
    ai_transcription_model: str = Field(min_length=1, max_length=128)
    ai_enabled: bool = False
    transcription_enabled: bool = True
    summary_enabled: bool = True
    auto_transcription_enabled: bool = True
    auto_summary_enabled: bool = True
    smtp_host: str = Field(default="smtp.exmail.qq.com", min_length=1, max_length=255)
    smtp_port: int = Field(default=465, ge=1, le=65535)
    smtp_security: Literal["SSL", "STARTTLS", "None"] = "SSL"
    smtp_username: str = Field(default="", max_length=320)
    smtp_password: str | None = Field(default=None, max_length=512)
    smtp_from_name: str = Field(default="MeetingRoom", min_length=1, max_length=128)
    empty_timeout_minutes: int = Field(default=15, ge=1, le=1440)


class BrandingOut(BaseModel):
    name: str
    logo_url: str
    version: int


class BrandingUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=60)


class BrandLogoUpload(BaseModel):
    mime_type: Literal["image/png", "image/jpeg", "image/webp"]
    content_base64: str = Field(min_length=4)


class EmailTestRequest(BaseModel):
    recipient: str = Field(min_length=3, max_length=320)


class AITestOut(BaseModel):
    ok: bool
    detail: str


class MeetingReminderOut(BaseModel):
    id: str
    meeting_code: str
    title: str
    scheduled_start_at: OptionalUtcDatetime
    scheduled_end_at: OptionalUtcDatetime
    remind_at: UtcDatetime
    join_url: str


class MeetingReminderListOut(BaseModel):
    items: list[MeetingReminderOut]


class AIModelConnectionRequest(BaseModel):
    base_url: str = Field(min_length=8, max_length=512)
    api_key: str | None = Field(default=None, max_length=512)
    provider: str = Field(default="custom", max_length=32)
    model: str | None = Field(default=None, max_length=128)
    stt_path: str = Field(default="", max_length=128)
    stt_model: str = Field(default="", max_length=128)
    max_audio_seconds: int = Field(default=0, ge=0, le=3600)
    supports_transcription: bool = False
    purpose: Literal["chat", "transcription"] = "chat"
    model_id: str | None = Field(default=None, max_length=32)


class AIModelDiscoveryOut(BaseModel):
    items: list[str]


class AIModelCreate(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    provider: str = Field(default="custom", max_length=32)
    base_url: str = Field(min_length=8, max_length=512)
    api_key: str = Field(min_length=1, max_length=512)
    model: str = Field(min_length=1, max_length=128)
    enabled: bool = True
    supports_vision: bool = False
    supports_transcription: bool = False
    stt_path: str = Field(default="", max_length=128)
    stt_model: str = Field(default="", max_length=128)
    max_audio_seconds: int = Field(default=0, ge=0, le=3600)
    default_minutes: bool = False
    default_transcription: bool = False
    default_assistant: bool = False


class AIModelPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=128)
    provider: str | None = Field(default=None, max_length=32)
    base_url: str | None = Field(default=None, min_length=8, max_length=512)
    api_key: str | None = Field(default=None, max_length=512)
    model: str | None = Field(default=None, min_length=1, max_length=128)
    enabled: bool | None = None
    supports_vision: bool | None = None
    supports_transcription: bool | None = None
    stt_path: str | None = Field(default=None, max_length=128)
    stt_model: str | None = Field(default=None, max_length=128)
    max_audio_seconds: int | None = Field(default=None, ge=0, le=3600)
    default_minutes: bool | None = None
    default_transcription: bool | None = None
    default_assistant: bool | None = None


class AIModelOut(BaseModel):
    id: str
    name: str
    provider: str
    base_url: str
    model: str
    enabled: bool
    supports_vision: bool
    supports_transcription: bool
    stt_path: str
    stt_model: str
    max_audio_seconds: int
    api_key_configured: bool
    default_minutes: bool
    default_transcription: bool
    default_assistant: bool
    created_at: UtcDatetime
    updated_at: UtcDatetime


class AIModelListOut(BaseModel):
    items: list[AIModelOut]


class AIUsageRecentOut(BaseModel):
    id: str
    model_name: str
    purpose: str
    status: str
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    latency_ms: int
    error: str
    created_at: UtcDatetime


class AIUsageModelOut(BaseModel):
    model_id: str | None
    model_name: str
    requests: int
    failures: int
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    latency_ms: int


class AIUsageOut(BaseModel):
    requests: int
    failures: int
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    by_model: list[AIUsageModelOut]
    recent: list[AIUsageRecentOut]


class AuditLogOut(BaseModel):
    id: str
    actor_user_id: str | None
    actor_name: str
    actor_role: str
    action: str
    target_type: str
    target_id: str
    detail: dict
    ip_address: str
    created_at: UtcDatetime


class AuditLogListOut(BaseModel):
    items: list[AuditLogOut]
    next_cursor: str | None = None


class HealthCheckOut(BaseModel):
    name: str
    ok: bool
    detail: str
    latency_ms: float | None = None


class HealthOut(BaseModel):
    status: str
    version: str
    checks: list[HealthCheckOut]


class WebhookSubscriptionOut(BaseModel):
    id: str
    url: str
    events: list[str]
    active: bool
    created_at: UtcDatetime


class WebhookListOut(BaseModel):
    items: list[WebhookSubscriptionOut]


class WebhookCreate(BaseModel):
    url: str = Field(min_length=8, max_length=512)
    events: list[str] = Field(min_length=1)
    secret: str | None = Field(default=None, min_length=8, max_length=200)


class ApiKeyOut(BaseModel):
    id: str
    key: str
    name: str
    created_at: UtcDatetime
    last_used_at: OptionalUtcDatetime


class ApiKeyListOut(BaseModel):
    items: list[ApiKeyOut]


class ApiKeyCreatedOut(ApiKeyOut):
    secret: str


class ApiKeyCreate(BaseModel):
    name: str = Field(min_length=1, max_length=128)


UserRole = Literal["operator", "admin"]


class UserOut(BaseModel):
    id: str
    username: str
    display_name: str
    email: str
    phone: str
    avatar_url: str = ""
    role: UserRole
    active: bool
    must_change_password: bool
    created_at: UtcDatetime
    last_login_at: OptionalUtcDatetime


class CaptchaOut(BaseModel):
    id: str
    svg: str
    expires_in: int


class LoginRequest(BaseModel):
    username: str = Field(min_length=3, max_length=32)
    password: str = Field(min_length=8, max_length=128)
    captcha_id: str = Field(min_length=16, max_length=64)
    captcha_answer: str = Field(min_length=5, max_length=5)
    remember_me: bool = False


class LoginResponse(BaseModel):
    token: str
    user: UserOut
    expires_at: UtcDatetime


class EmailCodeRequest(BaseModel):
    email: str = Field(min_length=3, max_length=320)


class EmailLoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=320)
    code: str = Field(min_length=6, max_length=6, pattern=r"^[0-9]{6}$")
    remember_me: bool = False


class EmailCodeOut(BaseModel):
    ok: bool
    detail: str


class SsoExchangeRequest(BaseModel):
    ticket: str = Field(min_length=1, max_length=256)


class PasswordChange(BaseModel):
    current_password: str = Field(min_length=8, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class ProfileUpdate(BaseModel):
    display_name: str = Field(min_length=1, max_length=100)
    email: str = Field(default="", max_length=320)
    phone: str = Field(default="", max_length=32)


class AvatarUpdate(BaseModel):
    content_base64: str = Field(min_length=16, max_length=1_500_000)


class UserCreate(BaseModel):
    username: str = Field(min_length=3, max_length=32, pattern=r"^[A-Za-z0-9_.-]+$")
    display_name: str = Field(min_length=1, max_length=100)
    email: str = Field(default="", max_length=320)
    phone: str = Field(default="", max_length=32)
    password: str = Field(min_length=8, max_length=128)
    role: UserRole = "operator"


class UserPatch(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=100)
    email: str | None = Field(default=None, max_length=320)
    phone: str | None = Field(default=None, max_length=32)
    password: str | None = Field(default=None, min_length=8, max_length=128)
    role: UserRole | None = None
    active: bool | None = None


class UserListOut(BaseModel):
    items: list[UserOut]


class TenantOut(BaseModel):
    id: str
    slug: str
    name: str
    created_at: UtcDatetime


class UsagePointOut(BaseModel):
    date: str
    participant_minutes: float
    recording_seconds: int


class UsageOut(BaseModel):
    participant_minutes: float
    recording_seconds: int
    storage_bytes: int
    meetings_count: int
    series: list[UsagePointOut]
