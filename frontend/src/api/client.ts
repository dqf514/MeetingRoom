const rawBase = import.meta.env.VITE_API_BASE || '/api/v1';

/** API base path, e.g. `/api/v1`. */
export const API_BASE = rawBase.replace(/\/+$/, '');

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

export type QueryValue = string | number | boolean | null | undefined;

export type RequestOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Record<string, QueryValue>;
  /** Internal staff access code (`X-Access-Code`). */
  accessCode?: string | null;
  /** Per-meeting host token (`X-Host-Token`). */
  hostToken?: string | null;
  /** Override the API base (used for the health fallback probe). */
  base?: string;
  signal?: AbortSignal;
};

function buildQuery(query?: Record<string, QueryValue>): string {
  if (!query) return '';
  const parts: string[] = [];
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

function defaultMessage(status: number): string {
  switch (status) {
    case 400:
      return '请求参数有误';
    case 401:
      return '未授权：访问码或主持人令牌无效';
    case 403:
      return '无权限执行该操作';
    case 404:
      return '资源不存在';
    case 409:
      return '操作冲突，请刷新后重试';
    case 422:
      return '请求参数校验失败';
    case 429:
      return '请求过于频繁，请稍后再试';
    default:
      return status >= 500 ? '服务器内部错误' : '请求失败';
  }
}

function detailToMessage(detail: unknown): string {
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    const parts = detail
      .map((item) => {
        if (item && typeof item === 'object') {
          const msg = (item as Record<string, unknown>).msg;
          const loc = (item as Record<string, unknown>).loc;
          if (typeof msg === 'string') {
            return Array.isArray(loc) && loc.length ? `${loc.join('.')}: ${msg}` : msg;
          }
        }
        return null;
      })
      .filter((v): v is string => Boolean(v));
    if (parts.length) return parts.join('；');
  }
  return '';
}

async function readError(res: Response): Promise<ApiError> {
  let code = `http_${res.status}`;
  let message = '';
  try {
    const data: unknown = await res.json();
    if (data && typeof data === 'object') {
      const record = data as Record<string, unknown>;
      const envelope = record.error;
      if (envelope && typeof envelope === 'object') {
        const err = envelope as Record<string, unknown>;
        if (typeof err.code === 'string' && err.code) code = err.code;
        if (typeof err.message === 'string') message = err.message;
      } else if ('detail' in record) {
        // FastAPI default error shape.
        message = detailToMessage(record.detail);
      }
    }
  } catch {
    // Non-JSON error body (proxy / gateway pages): fall back to the status text.
  }
  if (!message) message = defaultMessage(res.status);
  return new ApiError(code, message, res.status);
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, query, accessCode, hostToken, base, signal } = options;
  const url = `${base ?? API_BASE}${path}${buildQuery(query)}`;

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (accessCode) headers['X-Access-Code'] = accessCode;
  if (hostToken) headers['X-Host-Token'] = hostToken;

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
      credentials: 'same-origin',
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError('network_error', '网络异常，无法连接服务器', 0);
  }

  if (!res.ok) throw await readError(res);

  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError('invalid_response', '服务器返回了无法解析的数据', res.status);
  }
}
