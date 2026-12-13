export type Branding = { name: string; logo_url: string; version: number };

export type UserRole = 'operator' | 'admin';
export type User = {
  id: string;
  username: string;
  display_name: string;
  email: string;
  phone: string;
  avatar_url: string;
  role: UserRole;
  active: boolean;
  must_change_password: boolean;
  created_at: string;
  last_login_at: string | null;
};
export type Captcha = { id: string; svg: string; expires_in: number };
export type LoginResponse = { token: string; user: User; expires_at: string };

export type Meeting = {
  id: string;
  owner_id: string | null;
  meeting_code: string; // 9-digit numeric string
  title: string;
  description: string;
  host_name: string;
  status: 'scheduled' | 'active' | 'ended';
  locked: boolean;
  password_required: boolean;
  recording_active: boolean;
  screen_share_enabled: boolean;
  camera_enabled: boolean;
  annotation_enabled: boolean;
  recording_enabled: boolean;
  max_participants: number;
  room_name: string;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  expires_at: string | null;
  scheduled_start_at: string | null;
  scheduled_end_at: string | null;
  recurrence: 'none' | 'weekly' | 'monthly';
  recurrence_until: string | null;
  series_id: string | null;
  reminder_minutes: number[];
  email_reminder: boolean;
  desktop_reminder: boolean;
  join_url: string; // absolute URL of the web meeting page
  can_view_details: boolean;
  participant_names?: string[];
  ai_summary_status: 'none' | 'queued' | 'processing' | 'completed' | 'failed';
  ai_minutes_recording_id: string | null;
};

export type MeetingCreated = Meeting & { password: string; host_token: string; invited_count: number };

export type JoinResponse = {
  token: string;
  ws_url: string; // LiveKit websocket URL, use verbatim
  meeting: Meeting;
  participant: { identity: string; display_name: string; role: 'host' | 'participant' };
  host_token?: string | null;
  meeting_password: string;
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
  deleted_at: string | null;
  transcript: string | null;
  transcript_segments: { start: number; end: number; text: string; speaker?: string }[];
  summary: string | null;
  ai_status: 'idle' | 'processing' | 'completed' | 'failed';
  ai_stage: 'idle' | 'queued' | 'extracting' | 'transcribing' | 'analyzing' | 'completed' | 'failed';
  ai_metadata: {
    audio_format?: string;
    audio_chunks?: number;
    screenshot_count?: number;
    screenshots_used?: number;
    participant_count?: number;
    vision_used?: boolean;
    warnings?: string[];
  };
  ai_error: string | null;
  download_url: string | null; // presigned, present on detail endpoint only
};

export type RecordingMinutes = {
  id: string;
  meeting_code: string;
  meeting_title: string;
  ai_status: Recording['ai_status'];
  ai_stage: Recording['ai_stage'];
  ai_error: string | null;
  summary_html: string | null;
  transcript: string | null;
  started_at: string;
  ended_at: string | null;
  duration_sec: number | null;
  participant_count: number;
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


export type ChatMessage = {
  id: string;
  kind: 'text' | 'file';
  author_identity: string;
  author_name: string;
  content: string;
  file_name: string | null;
  file_size: number | null;
  mime_type: string | null;
  download_url: string | null;
  created_at: string;
};

export type PollState = {
  id: string;
  question: string;
  options: string[];
  anonymous: boolean;
  votes: number[];
  total: number;
  user_vote: number | null;
  host_name: string;
  created_at: string;
  ballots: { identity: string; name: string; option_index: number; created_at: string }[];
};

export type CheckInState = {
  id: string;
  deadline: string;
  host_name: string;
  responses: { identity: string; name: string; created_at: string }[];
  responded: boolean;
};

export type CollaborationState = { active_poll: PollState | null; active_checkin: CheckInState | null };

export type AnnotationKind = 'pen' | 'rect' | 'ellipse' | 'text';
export type Annotation = {
  id: string;
  kind: AnnotationKind;
  color: string;
  width: number;
  points: [number, number][];
  text: string;
  author_identity: string;
  author_name: string;
  created_at: string;
};
export type AnnotationInput = Pick<Annotation, 'kind' | 'color' | 'width' | 'points' | 'text'>;

export type MeetingActivity = {
  id: string;
  kind: 'chat' | 'chat_file' | 'poll' | 'poll_vote' | 'checkin' | 'checkin_response' | 'annotation';
  actor_identity: string;
  actor_name: string;
  payload: Record<string, unknown>;
  created_at: string;
};

export type MeetingReminder = {
  id: string;
  meeting_code: string;
  title: string;
  scheduled_start_at: string | null;
  scheduled_end_at: string | null;
  remind_at: string;
  join_url: string;
};

export type AIModel = {
  id: string;
  name: string;
  provider: string;
  base_url: string;
  model: string;
  enabled: boolean;
  supports_vision: boolean;
  supports_transcription: boolean;
  stt_path: string;
  stt_model: string;
  max_audio_seconds: number;
  api_key_configured: boolean;
  default_minutes: boolean;
  default_transcription: boolean;
  default_assistant: boolean;
  created_at: string;
  updated_at: string;
};

export type AIModelInput = {
  name: string;
  provider: string;
  base_url: string;
  api_key?: string;
  model: string;
  enabled: boolean;
  supports_vision: boolean;
  supports_transcription: boolean;
  stt_path: string;
  stt_model: string;
  max_audio_seconds: number;
  default_minutes: boolean;
  default_transcription: boolean;
  default_assistant: boolean;
};

export type AIUsage = {
  requests: number;
  failures: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  by_model: { model_id: string | null; model_name: string; requests: number; failures: number; prompt_tokens: number; completion_tokens: number; total_tokens: number; latency_ms: number }[];
  recent: { id: string; model_name: string; purpose: string; status: string; prompt_tokens: number; completion_tokens: number; total_tokens: number; latency_ms: number; error: string; created_at: string }[];
};

export type AuditLog = {
  id: string;
  actor_user_id: string | null;
  actor_name: string;
  actor_role: string;
  action: string;
  target_type: string;
  target_id: string;
  detail: { status_code?: number; query_keys?: string[] };
  ip_address: string;
  created_at: string;
};

export type MediaPolicy = {
  camera_width: number;
  camera_height: number;
  camera_framerate: number;
  camera_bitrate: number;
  screen_width: number;
  screen_height: number;
  screen_framerate: number;
  screen_bitrate: number;
};

export type SystemSettings = MediaPolicy & {
  allowed_file_extensions: string[];
  max_file_size_bytes: number;
  allowed_email_domains: string[];
  ai_provider: string;
  ai_base_url: string;
  api_key_configured: boolean;
  ai_model: string;
  ai_transcription_model: string;
  ai_enabled: boolean;
  transcription_enabled: boolean;
  summary_enabled: boolean;
  auto_transcription_enabled: boolean;
  auto_summary_enabled: boolean;
  smtp_host: string;
  smtp_port: number;
  smtp_security: 'SSL' | 'STARTTLS' | 'None';
  smtp_username: string;
  smtp_from_name: string;
  smtp_configured: boolean;
  empty_timeout_minutes: number;
};
