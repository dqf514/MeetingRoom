import { ApiError, apiRequest } from './client';
import type {
  ApiKeyCreated,
  ApiKeyInfo,
  Health,
  JoinResponse,
  Meeting,
  MeetingCreated,
  Page,
  Participant,
  Recording,
  Tenant,
  Usage,
  WebhookSubscription,
} from './types';

/* ------------------------------------------------------------------ health */

export async function getHealth(): Promise<Health> {
  try {
    return await apiRequest<Health>('/health');
  } catch (err) {
    // Some deployments expose health outside the versioned prefix.
    if (err instanceof ApiError && err.status === 404) {
      return await apiRequest<Health>('/health', { base: '/api' });
    }
    throw err;
  }
}

/* ---------------------------------------------------------------- meetings */

export function createMeeting(
  accessCode: string,
  payload: { title: string; host_name: string; max_participants?: number; recording_enabled?: boolean },
): Promise<MeetingCreated> {
  return apiRequest<MeetingCreated>('/meetings', { method: 'POST', body: payload, accessCode });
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
  payload: { password: string; display_name: string; client?: string; host_token?: string },
): Promise<JoinResponse> {
  return apiRequest<JoinResponse>(`/meetings/${encodeURIComponent(code)}/join`, {
    method: 'POST',
    body: payload,
  });
}

export function endMeeting(code: string, hostToken: string): Promise<Meeting> {
  return apiRequest<Meeting>(`/meetings/${encodeURIComponent(code)}/end`, {
    method: 'POST',
    hostToken,
  });
}

export function patchMeeting(
  code: string,
  hostToken: string,
  payload: { locked?: boolean; title?: string; max_participants?: number },
): Promise<Meeting> {
  return apiRequest<Meeting>(`/meetings/${encodeURIComponent(code)}`, {
    method: 'PATCH',
    body: payload,
    hostToken,
  });
}

export function listParticipants(code: string, hostToken: string): Promise<{ items: Participant[] }> {
  return apiRequest<{ items: Participant[] }>(`/meetings/${encodeURIComponent(code)}/participants`, {
    hostToken,
  });
}

/* -------------------------------------------------------------- recordings */

export function startRecording(code: string, hostToken: string, layout?: string): Promise<Recording> {
  return apiRequest<Recording>(`/meetings/${encodeURIComponent(code)}/recordings`, {
    method: 'POST',
    body: layout ? { layout } : {},
    hostToken,
  });
}

export function listMeetingRecordings(code: string, hostToken: string): Promise<{ items: Recording[] }> {
  return apiRequest<{ items: Recording[] }>(`/meetings/${encodeURIComponent(code)}/recordings`, {
    hostToken,
  });
}

export function stopRecording(id: string, hostToken: string): Promise<Recording> {
  return apiRequest<Recording>(`/recordings/${encodeURIComponent(id)}/stop`, {
    method: 'POST',
    hostToken,
  });
}

export function getRecording(id: string, hostToken: string): Promise<Recording> {
  return apiRequest<Recording>(`/recordings/${encodeURIComponent(id)}`, { hostToken });
}

export function deleteRecording(id: string, hostToken: string): Promise<void> {
  return apiRequest<void>(`/recordings/${encodeURIComponent(id)}`, { method: 'DELETE', hostToken });
}

export function listRecordings(
  accessCode: string,
  params: { meeting_code?: string; status?: string; limit?: number; cursor?: string | null } = {},
): Promise<Page<Recording>> {
  return apiRequest<Page<Recording>>('/recordings', { query: { ...params }, accessCode });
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
