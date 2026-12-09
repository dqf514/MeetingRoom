import { ApiError } from '../api/client';

const CODE_MESSAGES: Record<string, string> = {
  invalid_password: '会议密码不正确，请核对后重试',
  meeting_not_found: '会议不存在，请检查 9 位会议号',
  meeting_ended: '会议已结束，无法加入',
  meeting_locked: '会议已锁定，主持人暂不允许加入',
  meeting_full: '会议人数已满，无法加入',
  meeting_not_active: '会议尚未开始，无法执行该操作',
  invalid_access_code: '内部访问码不正确',
  unauthorized: '未授权：访问码或主持人令牌无效',
  forbidden: '无权限执行该操作',
  host_token_required: '缺少主持人令牌，无法执行该操作',
  recording_not_found: '录制记录不存在',
  recording_in_progress: '该会议已有进行中的录制',
  recording_not_active: '该录制已结束，无需停止',
  recorder_unavailable: '录制服务不可用，请稍后再试',
  media_unavailable: '媒体服务不可用，请稍后再试',
  invalid_layout: '不支持的录制布局',
  too_many_attempts: '尝试次数过多，请稍后再试',
  rate_limited: '请求过于频繁，请稍后再试',
  code_generation_failed: '会议号生成失败，请重试',
  network_error: '网络异常，无法连接服务器',
};

/** Human readable (简体中文) description for any thrown error. */
export function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    return CODE_MESSAGES[err.code] ?? err.message ?? '请求失败';
  }
  if (err instanceof Error && err.message) return err.message;
  return '未知错误';
}

/** Error code if the failure came from the API. */
export function errorCode(err: unknown): string | null {
  return err instanceof ApiError ? err.code : null;
}
