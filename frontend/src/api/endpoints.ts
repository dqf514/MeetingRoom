import { ApiError, apiRequest, getApiBase } from './client';
import { isDesktop } from '../lib/desktop';
import type {
  ApiKeyCreated,
  ApiKeyInfo,
  Branding,
  AIModel,
  AIModelInput,
  AIUsage,
  AuditLog,
  Captcha,
  Annotation,
  AnnotationInput,
  ChatMessage,
  CollaborationState,
  Health,
  JoinResponse,
  LoginResponse,
  MediaPolicy,
  Meeting,
  MeetingActivity,
  MeetingCreated,
  MeetingReminder,
  Page,
  Participant,
  Recording,
  RecordingMinutes,
  SystemSettings,
  Tenant,
  Usage,
  User,
  UserRole,
  WebhookSubscription,
} from './types';

export function getCaptcha(): Promise<Captcha> {
  return apiRequest<Captcha>('/auth/captcha');
}

export function login(username: string, password: string, captchaId: string, captchaAnswer: string): Promise<LoginResponse> {
  return apiRequest<LoginResponse>('/auth/login', {
    method: 'POST',
    body: { username, password, captcha_id: captchaId, captcha_answer: captchaAnswer, remember_me: isDesktop() },
  });
}

export function requestEmailCode(email: string): Promise<{ ok: boolean; detail: string }> {
  return apiRequest<{ ok: boolean; detail: string }>('/auth/email/code', { method: 'POST', body: { email } });
}

export function loginWithEmail(email: string, code: string): Promise<LoginResponse> {
  return apiRequest<LoginResponse>('/auth/email/login', { method: 'POST', body: { email, code, remember_me: isDesktop() } });
}

export function ssoExchange(ticket: string): Promise<LoginResponse> {
  return apiRequest<LoginResponse>('/auth/sso/exchange', { method: 'POST', body: { ticket } });
}

export function getCurrentUser(token: string): Promise<User> {
  return apiRequest<User>('/auth/me', { accessCode: token });
}

export function logout(token: string): Promise<void> {
  return apiRequest<void>('/auth/logout', { method: 'POST', accessCode: token });
}

export function changePassword(token: string, currentPassword: string, newPassword: string): Promise<User> {
  return apiRequest<User>('/auth/password', {
    method: 'POST',
    accessCode: token,
    body: { current_password: currentPassword, new_password: newPassword },
  });
}

export function updateProfile(token: string, payload: { display_name: string; email: string; phone: string }): Promise<User> {
  return apiRequest<User>('/auth/profile', { method: 'PATCH', accessCode: token, body: payload });
}

export function updateAvatar(token: string, contentBase64: string | null): Promise<User> {
  return apiRequest<User>('/auth/avatar', contentBase64 === null
    ? { method: 'DELETE', accessCode: token }
    : { method: 'PUT', accessCode: token, body: { content_base64: contentBase64 } });
}

export function listUsers(token: string): Promise<{ items: User[] }> {
  return apiRequest<{ items: User[] }>('/users', { accessCode: token });
}

export function listUserOptions(token: string): Promise<{ items: User[] }> {
  return apiRequest<{ items: User[] }>('/users/options', { accessCode: token });
}

export function createUser(token: string, payload: { username: string; display_name: string; email?: string; phone?: string; password: string; role: UserRole }): Promise<User> {
  return apiRequest<User>('/users', { method: 'POST', accessCode: token, body: payload });
}

export function updateUser(token: string, id: string, payload: { display_name?: string; email?: string; phone?: string; password?: string; role?: UserRole; active?: boolean }): Promise<User> {
  return apiRequest<User>(`/users/${encodeURIComponent(id)}`, { method: 'PATCH', accessCode: token, body: payload });
}

/* ------------------------------------------------------------------ health */

export async function getHealth(): Promise<Health> {
  try {
    return await apiRequest<Health>('/health');
  } catch (err) {
    // Some deployments expose health outside the versioned prefix.
    if (err instanceof ApiError && err.status === 404) {
      return await apiRequest<Health>('/health', { base: getApiBase(false) });
    }
    throw err;
  }
}

/* ---------------------------------------------------------------- meetings */

export function createMeeting(
  accessCode: string,
  payload: { title: string; description?: string; host_name?: string; host_user_id?: string; max_participants?: number; recording_enabled?: boolean; password_required?: boolean; screen_share_enabled?: boolean; participant_user_ids?: string[]; external_emails?: string[]; scheduled_start_at?: string; scheduled_end_at?: string; recurrence?: Meeting['recurrence']; recurrence_until?: string; reminder_minutes?: number[]; email_reminder?: boolean; desktop_reminder?: boolean },
  idempotencyKey?: string,
): Promise<MeetingCreated> {
  return apiRequest<MeetingCreated>('/meetings', { method: 'POST', body: payload, accessCode, idempotencyKey });
}

export function listMeetings(
  accessCode: string,
  params: { status?: string; limit?: number; cursor?: string | null } = {},
): Promise<Page<Meeting>> {
  return apiRequest<Page<Meeting>>('/meetings', { query: { ...params }, accessCode });
}

export function getMeeting(code: string): Promise<Meeting> {
  return apiRequest<Meeting>(`/meetings/${encodeURIComponent(code)}`);
}

export function joinMeeting(
  code: string,
  payload: { password: string; display_name: string; client?: string; client_id?: string; host_token?: string },
  accessCode = '',
): Promise<JoinResponse> {
  return apiRequest<JoinResponse>(`/meetings/${encodeURIComponent(code)}/join`, {
    method: 'POST',
    body: payload,
    accessCode: accessCode || undefined,
  });
}

export function endMeeting(code: string, hostToken: string, accessCode = ''): Promise<Meeting> {
  return apiRequest<Meeting>(`/meetings/${encodeURIComponent(code)}/end`, {
    method: 'POST',
    hostToken,
    accessCode: accessCode || undefined,
  });
}

export function patchMeeting(
  code: string,
  hostToken: string,
  payload: { locked?: boolean; title?: string; description?: string; host_user_id?: string; max_participants?: number; screen_share_enabled?: boolean; camera_enabled?: boolean; recording_enabled?: boolean; scheduled_start_at?: string; scheduled_end_at?: string; reminder_minutes?: number[]; email_reminder?: boolean; desktop_reminder?: boolean },
  accessCode = '',
): Promise<Meeting> {
  return apiRequest<Meeting>(`/meetings/${encodeURIComponent(code)}`, {
    method: 'PATCH',
    body: payload,
    hostToken,
    accessCode: accessCode || undefined,
  });
}

export function sendMeetingInvitations(code: string, accessCode: string, payload: { participant_user_ids: string[]; external_emails: string[] }): Promise<{ invited_count: number }> {
  return apiRequest<{ invited_count: number }>(`/meetings/${encodeURIComponent(code)}/invitations`, { method: 'POST', accessCode, body: payload });
}

export function resetMeetingPassword(code: string, accessCode: string): Promise<{ password: string }> {
  return apiRequest<{ password: string }>(`/meetings/${encodeURIComponent(code)}/password/reset`, { method: 'POST', accessCode });
}

export function listParticipants(code: string, hostToken: string): Promise<{ items: Participant[] }> {
  return apiRequest<{ items: Participant[] }>(`/meetings/${encodeURIComponent(code)}/participants`, {
    hostToken,
  });
}

export function transferHost(code: string, hostToken: string, identity: string): Promise<{ host_token: string; identity: string }> {
  return apiRequest<{ host_token: string; identity: string }>(`/meetings/${encodeURIComponent(code)}/participants/${encodeURIComponent(identity)}/host`, {
    method: 'POST',
    hostToken,
  });
}

export function recoverHostSession(code: string, identity: string, participantToken: string): Promise<{ host_token: string; identity: string }> {
  return apiRequest<{ host_token: string; identity: string }>(`/meetings/${encodeURIComponent(code)}/participants/${encodeURIComponent(identity)}/host-session`, {
    method: 'POST',
    body: { participant_token: participantToken },
  });
}

export function createMicrophoneInvitation(code: string, hostToken: string, identity: string): Promise<{ token: string }> {
  return apiRequest<{ token: string }>(`/meetings/${encodeURIComponent(code)}/participants/${encodeURIComponent(identity)}/microphone-invitation`, {
    method: 'POST',
    hostToken,
  });
}

export function acceptMicrophoneInvitation(code: string, identity: string, invitationToken: string, participantToken: string): Promise<{ allowed: boolean }> {
  return apiRequest<{ allowed: boolean }>(`/meetings/${encodeURIComponent(code)}/participants/${encodeURIComponent(identity)}/microphone`, {
    method: 'POST',
    body: { invitation_token: invitationToken, participant_token: participantToken },
  });
}

/* ------------------------------------------------------------ collaboration */

export function startAnnotationSession(code: string, participantToken: string): Promise<{ owner_identity: string }> {
  return apiRequest<{ owner_identity: string }>(`/meetings/${encodeURIComponent(code)}/annotations/session`, { method: 'POST', participantToken });
}

export function endAnnotationSession(code: string, participantToken: string): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>(`/meetings/${encodeURIComponent(code)}/annotations/session`, { method: 'DELETE', participantToken });
}

export function listAnnotations(code: string, participantToken: string): Promise<{ items: Annotation[] }> {
  return apiRequest<{ items: Annotation[] }>(`/meetings/${encodeURIComponent(code)}/annotations`, { participantToken });
}

export function createAnnotation(code: string, participantToken: string, payload: AnnotationInput): Promise<Annotation> {
  return apiRequest<Annotation>(`/meetings/${encodeURIComponent(code)}/annotations`, { method: 'POST', participantToken, body: payload });
}

export function deleteAnnotation(code: string, participantToken: string, annotationId: string): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>(`/meetings/${encodeURIComponent(code)}/annotations/${encodeURIComponent(annotationId)}`, { method: 'DELETE', participantToken });
}

export function clearAnnotations(code: string, hostToken: string): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>(`/meetings/${encodeURIComponent(code)}/annotations`, { method: 'DELETE', hostToken });
}

export function updateAnnotationSettings(code: string, hostToken: string, enabled: boolean): Promise<{ enabled: boolean }> {
  return apiRequest<{ enabled: boolean }>(`/meetings/${encodeURIComponent(code)}/annotations/settings`, { method: 'PUT', hostToken, body: { enabled } });
}

export function listChat(code: string, participantToken: string, afterId?: string): Promise<{ items: ChatMessage[] }> {
  return apiRequest<{ items: ChatMessage[] }>(`/meetings/${encodeURIComponent(code)}/chat`, { participantToken, query: { after_id: afterId || undefined } });
}

export function sendChat(code: string, participantToken: string, content: string): Promise<ChatMessage> {
  return apiRequest<ChatMessage>(`/meetings/${encodeURIComponent(code)}/chat`, { method: 'POST', participantToken, body: { content } });
}

export function sendChatFile(code: string, participantToken: string, fileName: string, contentBase64: string): Promise<ChatMessage> {
  return apiRequest<ChatMessage>(`/meetings/${encodeURIComponent(code)}/chat/file`, { method: 'POST', participantToken, body: { file_name: fileName, content_base64: contentBase64 } });
}

export function getCollaborationState(code: string, participantToken: string): Promise<CollaborationState> {
  return apiRequest<CollaborationState>(`/meetings/${encodeURIComponent(code)}/collaboration`, { participantToken });
}

export function createPoll(code: string, hostToken: string, question: string, options: string[], anonymous = false): Promise<{ id: string }> {
  return apiRequest<{ id: string }>(`/meetings/${encodeURIComponent(code)}/polls`, { method: 'POST', hostToken, body: { question, options, anonymous } });
}

export function votePoll(code: string, participantToken: string, pollId: string, optionIndex: number): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>(`/meetings/${encodeURIComponent(code)}/polls/${encodeURIComponent(pollId)}/votes`, { method: 'POST', participantToken, body: { option_index: optionIndex } });
}

export function closePoll(code: string, hostToken: string, pollId: string): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>(`/meetings/${encodeURIComponent(code)}/polls/${encodeURIComponent(pollId)}/close`, { method: 'POST', hostToken });
}

export function startCheckIn(code: string, hostToken: string, durationSeconds = 60): Promise<{ id: string; deadline: string }> {
  return apiRequest<{ id: string; deadline: string }>(`/meetings/${encodeURIComponent(code)}/checkin`, { method: 'POST', hostToken, body: { duration_seconds: durationSeconds } });
}

export function respondCheckIn(code: string, participantToken: string, checkInId: string): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>(`/meetings/${encodeURIComponent(code)}/checkin/${encodeURIComponent(checkInId)}`, { method: 'POST', participantToken });
}

export function listMeetingActivities(code: string, hostToken = '', accessCode = ''): Promise<{ items: MeetingActivity[] }> {
  return apiRequest<{ items: MeetingActivity[] }>(`/meetings/${encodeURIComponent(code)}/activities`, { hostToken: hostToken || undefined, accessCode: accessCode || undefined });
}

/* -------------------------------------------------------------- recordings */

export function startRecording(code: string, hostToken: string, layout?: string): Promise<Recording> {
  return apiRequest<Recording>(`/meetings/${encodeURIComponent(code)}/recordings`, {
    method: 'POST',
    body: layout ? { layout } : {},
    hostToken,
  });
}

export function listMeetingRecordings(code: string, hostToken: string, accessCode = ''): Promise<{ items: Recording[] }> {
  return apiRequest<{ items: Recording[] }>(`/meetings/${encodeURIComponent(code)}/recordings`, {
    hostToken,
    accessCode: accessCode || undefined,
  });
}

export function stopRecording(id: string, hostToken: string): Promise<Recording> {
  return apiRequest<Recording>(`/recordings/${encodeURIComponent(id)}/stop`, {
    method: 'POST',
    hostToken,
  });
}

export function getRecording(id: string, hostToken = '', accessCode = ''): Promise<Recording> {
  return apiRequest<Recording>(`/recordings/${encodeURIComponent(id)}`, { hostToken: hostToken || undefined, accessCode: accessCode || undefined });
}

export function getRecordingMinutes(id: string, hostToken = '', accessCode = ''): Promise<RecordingMinutes> {
  return apiRequest<RecordingMinutes>(`/recordings/${encodeURIComponent(id)}/minutes`, { hostToken: hostToken || undefined, accessCode: accessCode || undefined });
}

export function downloadRecordingMinutes(id: string, hostToken = '', accessCode = ''): Promise<Blob> {
  return apiRequest<Blob>(`/recordings/${encodeURIComponent(id)}/minutes/html`, { hostToken: hostToken || undefined, accessCode: accessCode || undefined, responseType: 'blob' });
}

export function deleteRecording(id: string, hostToken = '', accessCode = ''): Promise<void> {
  return apiRequest<void>(`/recordings/${encodeURIComponent(id)}`, { method: 'DELETE', hostToken: hostToken || undefined, accessCode: accessCode || undefined });
}

export function listRecordings(
  accessCode: string,
  params: { meeting_code?: string; status?: string; limit?: number; cursor?: string | null } = {},
): Promise<Page<Recording>> {
  return apiRequest<Page<Recording>>('/recordings', { query: { ...params }, accessCode });
}

export function getMediaPolicy(): Promise<MediaPolicy> {
  return apiRequest<MediaPolicy>('/settings/media');
}

export function getSystemSettings(accessCode: string): Promise<SystemSettings> {
  return apiRequest<SystemSettings>('/settings', { accessCode });
}

export function updateSystemSettings(accessCode: string, payload: Omit<SystemSettings, 'api_key_configured' | 'smtp_configured'> & { api_key?: string; smtp_password?: string }): Promise<SystemSettings> {
  return apiRequest<SystemSettings>('/settings', { method: 'PUT', accessCode, body: payload });
}

export function testAiConnection(accessCode: string): Promise<{ ok: boolean; detail: string }> {
  return apiRequest<{ ok: boolean; detail: string }>('/settings/test-ai', { method: 'POST', accessCode });
}

export function testEmailConnection(accessCode: string, recipient: string): Promise<{ ok: boolean; detail: string }> {
  return apiRequest<{ ok: boolean; detail: string }>('/settings/test-email', { method: 'POST', accessCode, body: { recipient } });
}

/* ---------------------------------------------------------------- webhooks */

export function listWebhooks(accessCode: string): Promise<{ items: WebhookSubscription[] }> {
  return apiRequest<{ items: WebhookSubscription[] }>('/webhooks', { accessCode });
}

export function createWebhook(
  accessCode: string,
  payload: { url: string; events: string[]; secret?: string },
): Promise<WebhookSubscription> {
  return apiRequest<WebhookSubscription>('/webhooks', { method: 'POST', body: payload, accessCode });
}

export function deleteWebhook(accessCode: string, id: string): Promise<void> {
  return apiRequest<void>(`/webhooks/${encodeURIComponent(id)}`, { method: 'DELETE', accessCode });
}

/* ---------------------------------------------------------------- api keys */

export function listApiKeys(accessCode: string): Promise<{ items: ApiKeyInfo[] }> {
  return apiRequest<{ items: ApiKeyInfo[] }>('/api-keys', { accessCode });
}

export function createApiKey(accessCode: string, name: string): Promise<ApiKeyCreated> {
  return apiRequest<ApiKeyCreated>('/api-keys', { method: 'POST', body: { name }, accessCode });
}

export function deleteApiKey(accessCode: string, id: string): Promise<void> {
  return apiRequest<void>(`/api-keys/${encodeURIComponent(id)}`, { method: 'DELETE', accessCode });
}

/* ------------------------------------------------------------ usage/tenant */

export function getUsage(accessCode: string, params: { from?: string; to?: string } = {}): Promise<Usage> {
  return apiRequest<Usage>('/usage', { query: { ...params }, accessCode });
}

export function getTenant(accessCode: string): Promise<Tenant> {
  return apiRequest<Tenant>('/tenant', { accessCode });
}


export function listReminders(accessCode: string): Promise<{ items: MeetingReminder[] }> {
  return apiRequest<{ items: MeetingReminder[] }>('/reminders', { accessCode });
}

export function acknowledgeReminder(accessCode: string, id: string): Promise<void> {
  return apiRequest<void>(`/reminders/${encodeURIComponent(id)}/ack`, { method: 'POST', accessCode });
}

export function generateRecordingAI(id: string, hostToken = '', accessCode = ''): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>(`/recordings/${encodeURIComponent(id)}/ai`, { method: 'POST', hostToken: hostToken || undefined, accessCode: accessCode || undefined });
}

export function listAIModels(accessCode: string): Promise<{ items: AIModel[] }> {
  return apiRequest<{ items: AIModel[] }>('/ai/models', { accessCode });
}

export function discoverAIModels(accessCode: string, payload: { base_url: string; provider: string; api_key?: string; model_id?: string }): Promise<{ items: string[] }> {
  return apiRequest<{ items: string[] }>('/ai/models/discover', { method: 'POST', accessCode, body: payload, timeoutMs: 30000 });
}

export function testAIModelConnection(accessCode: string, payload: { base_url: string; provider: string; model: string; stt_path: string; stt_model: string; max_audio_seconds: number; supports_transcription: boolean; purpose: 'chat' | 'transcription'; api_key?: string; model_id?: string }): Promise<{ ok: boolean; detail: string }> {
  return apiRequest<{ ok: boolean; detail: string }>('/ai/models/test', { method: 'POST', accessCode, body: payload, timeoutMs: 30000 });
}

export function createAIModel(accessCode: string, payload: AIModelInput & { api_key: string }): Promise<AIModel> {
  return apiRequest<AIModel>('/ai/models', { method: 'POST', accessCode, body: payload });
}

export function updateAIModel(accessCode: string, id: string, payload: Partial<AIModelInput>): Promise<AIModel> {
  return apiRequest<AIModel>(`/ai/models/${encodeURIComponent(id)}`, { method: 'PATCH', accessCode, body: payload });
}

export function deleteAIModel(accessCode: string, id: string): Promise<void> {
  return apiRequest<void>(`/ai/models/${encodeURIComponent(id)}`, { method: 'DELETE', accessCode });
}

export function testAIModel(accessCode: string, id: string, purpose: 'chat' | 'transcription' = 'chat'): Promise<{ ok: boolean; detail: string }> {
  return apiRequest<{ ok: boolean; detail: string }>(`/ai/models/${encodeURIComponent(id)}/test`, { method: 'POST', accessCode, query: { purpose }, timeoutMs: 30000 });
}

export function getAIUsage(accessCode: string, params: { from?: string; to?: string } = {}): Promise<AIUsage> {
  return apiRequest<AIUsage>('/ai/usage', { accessCode, query: { ...params } });
}

export function listAuditLogs(accessCode: string, params: { action?: string; actor?: string; from?: string; to?: string; limit?: number; cursor?: string | null } = {}): Promise<Page<AuditLog>> {
  return apiRequest<Page<AuditLog>>('/audit/logs', { accessCode, query: { ...params } });
}

export function exportAuditLogs(accessCode: string, params: { action?: string; actor?: string; from?: string; to?: string } = {}): Promise<Blob> {
  return apiRequest<Blob>('/audit/export', { accessCode, query: { ...params }, responseType: 'blob' });
}


export function getBranding(): Promise<Branding> {
  return apiRequest<Branding>('/settings/branding');
}

export function updateBranding(accessCode: string, name: string): Promise<Branding> {
  return apiRequest<Branding>('/settings/branding', { method: 'PUT', accessCode, body: { name } });
}

export function uploadBrandLogo(accessCode: string, mimeType: string, contentBase64: string): Promise<Branding> {
  return apiRequest<Branding>('/settings/branding/logo', { method: 'POST', accessCode, body: { mime_type: mimeType, content_base64: contentBase64 } });
}
