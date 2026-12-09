from datetime import datetime, timezone
from typing import Annotated

from pydantic import BaseModel, Field, PlainSerializer


def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")


UtcDatetime = Annotated[datetime, PlainSerializer(_iso, return_type=str, when_used="json")]
OptionalUtcDatetime = Annotated[datetime | None, PlainSerializer(_iso, return_type=str | None, when_used="json")]


class MeetingOut(BaseModel):
    id: str
    meeting_code: str
    title: str
    host_name: str
    status: str
    locked: bool
    max_participants: int
    room_name: str
    created_at: UtcDatetime
    started_at: OptionalUtcDatetime
    ended_at: OptionalUtcDatetime
    expires_at: OptionalUtcDatetime
    join_url: str


class MeetingCreatedOut(MeetingOut):
    password: str
    host_token: str


class MeetingCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    host_name: str = Field(min_length=1, max_length=100)
    max_participants: int = Field(default=50, ge=2, le=500)
    recording_enabled: bool = True


class MeetingPatch(BaseModel):
    locked: bool | None = None
    title: str | None = Field(default=None, min_length=1, max_length=200)
    max_participants: int | None = Field(default=None, ge=2, le=500)


class MeetingListOut(BaseModel):
    items: list[MeetingOut]
    next_cursor: str | None = None


class JoinRequest(BaseModel):
    password: str = ""
    display_name: str = Field(min_length=1, max_length=100)
    client: str | None = Field(default=None, max_length=32)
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
    download_url: str | None = None


class RecordingCreate(BaseModel):
    layout: str | None = Field(default=None, max_length=32)


class RecordingListOut(BaseModel):
    items: list[RecordingOut]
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
