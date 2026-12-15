import { ApiError } from '../api/client';
import { translateError } from '../i18n/core';

const CODE_MESSAGES: Record<string, string> = {
  invalid_password: '会议密码不正确，请核对后重试',
  meeting_not_found: '会议不存在，请检查 9 位会议号',
  meeting_ended: '会议已结束，无法加入',
  meeting_locked: '会议已锁定，主持人暂不允许加入',
  meeting_full: '会议人数已满，无法加入',
  meeting_not_active: '会议尚未开始，无法执行该操作',
  unauthorized: '登录已失效或凭证无效，请重新登录',
  login_required: '请先登录管理账号',
  invalid_credentials: '用户名或密码错误',
  session_expired: '登录已过期，请重新登录',
  account_disabled: '账号已停用，请联系管理员',
  admin_required: '该操作仅管理员可执行',
  meeting_detail_forbidden: '只有该会议的创建人、受邀人或参会人可以执行此操作',
  participant_user_not_found: '部分参会用户不存在或已停用',
  invitation_email_missing: '所选内部参会人中有用户未配置邮箱',
  invalid_invitation_email: '外部参会邮箱格式不正确',
  too_many_invitees: '邀请人数超过会议人数上限',
  invalid_avatar: '头像内容无法解析，请重新选择图片',
  invalid_avatar_type: '头像仅支持 PNG、JPEG 或 WebP 格式',
  avatar_too_large: '裁剪后的头像不能超过 1 MB',
  avatar_not_found: '头像不存在',
  username_exists: '该用户名已存在',
  cannot_demote_self: '不能停用或降级当前登录账号',
  last_admin_required: '系统至少需要保留一名管理员',
  password_unchanged: '新密码不能与当前密码相同',
  forbidden: '无权限执行该操作',
  host_token_required: '缺少主持人令牌，无法执行该操作',
  recording_not_found: '录制记录不存在',
  recording_in_progress: '该会议已有进行中的录制',
  recording_not_active: '该录制已结束，无需停止',
  recording_still_active: '请先停止录制，再删除录制文件',
  storage_unavailable: '存储服务暂时不可用，录制记录已保留，请稍后重试',
  invalid_cursor: '分页信息已失效，请重新加载列表',
  invalid_date_range: '开始日期不能晚于结束日期',
  request_timeout: '请求超时，请检查网络后重试',
  recorder_unavailable: '录制服务不可用，请稍后再试',
  media_unavailable: '媒体服务不可用，请稍后再试',
  invalid_layout: '不支持的录制布局',
  too_many_attempts: '尝试次数过多，请稍后再试',
  rate_limited: '请求过于频繁，请稍后再试',
  sso_ticket_invalid: '登录票据无效或已过期，请返回业务系统重新进入',
  sso_account_disabled: '账号已停用，请联系管理员',
  sso_provision_denied: '会议系统未开启自动开通账号，请联系管理员',
  sso_account_ambiguous: '该邮箱在会议系统中对应多个账号，请联系管理员处理',
  sso_not_configured: '统一身份（SSO）尚未配置，请联系管理员',
  sso_verify_unavailable: '无法连接统一身份系统，请稍后重试',
  sso_verify_unauthorized: '统一身份系统鉴权失败，请联系管理员检查 SSO 配置',
  email_domain_not_allowed: '该邮箱后缀不在允许登录范围内',
  code_generation_failed: '会议号生成失败，请重试',
  network_error: '网络异常，无法连接服务器',
  ai_provider_no_stt: '该服务商未启用语音转录，请配置支持转录的模型、端点和转录模型标识',
  ai_stt_model_required: '请填写语音转录模型标识',
  ai_audio_too_large: '音频分片超过服务商大小上限，请缩短分片时长后重试',
  minutes_not_ready: 'AI 纪要尚未生成完成',
};

/** Human readable (简体中文) description for any thrown error. */
export function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    return translateError(CODE_MESSAGES[err.code] ?? err.message ?? '请求失败');
  }
  if (err instanceof Error && err.message) return translateError(err.message);
  return translateError('未知错误');
}

/** Error code if the failure came from the API. */
export function errorCode(err: unknown): string | null {
  return err instanceof ApiError ? err.code : null;
}
