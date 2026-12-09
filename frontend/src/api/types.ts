export type Meeting = {
  id: string;
  meeting_code: string; // 9-digit numeric string
  title: string;
  host_name: string;
  status: 'scheduled' | 'active' | 'ended';
  locked: boolean;
  max_participants: number;
  room_name: string;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  expires_at: string | null;
  join_url: string; // absolute URL of the web meeting page
};

export type MeetingCreated = Meeting & { password: string; host_token: string };

export type JoinResponse = {
  token: string;
  ws_url: string; // LiveKit websocket URL, use verbatim
  meeting: Meeting;
  participant: { identity: string; display_name: string; role: 'host' | 'participant' };
};

export type ParticipantTrack = { sid: string; source: string; kind: string; muted: boolean };

export type Participant = {
  identity: string;
  display_name: string;
  role: string;
  joined_at: string;
  is_publisher: boolean;
  tracks: ParticipantTrack[];
};

export type RecordingStatus = 'starting' | 'active' | 'completed' | 'failed' | 'aborted';

export type Recording = {
  id: string;
  meeting_code: string;
  status: RecordingStatus;
  layout: string;
  started_at: string;
  ended_at: string | null;
  duration_sec: number | null;
  size_bytes: number | null;
  error: string | null;
  download_url: string | null; // presigned, present on detail endpoint only
};

export type HealthCheck = { name: string; ok: boolean; detail: string; latency_ms?: number };

export type Health = {
  status: 'ok' | 'degraded' | 'error';
  version: string;
  checks: HealthCheck[];
};

export type WebhookSubscription = {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  created_at: string;
};

export type ApiKeyInfo = {
  id: string;
  key: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
};

export type ApiKeyCreated = {
  id: string;
  key: string;
  secret: string;
  name: string;
  created_at: string;
};

export type Tenant = { id: string; slug: string; name: string; created_at: string };

export type UsagePoint = { date: string; participant_minutes: number; recording_seconds: number };

export type Usage = {
  participant_minutes: number;
  recording_seconds: number;
  storage_bytes: number;
  meetings_count: number;
  series: UsagePoint[];
};

export type Page<T> = { items: T[]; next_cursor: string | null };
