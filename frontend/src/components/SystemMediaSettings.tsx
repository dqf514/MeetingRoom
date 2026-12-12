import { Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getSystemSettings, testEmailConnection, updateSystemSettings } from '../api/endpoints';
import type { SystemSettings } from '../api/types';
import { describeError } from '../lib/errors';
import { useAuth } from './AuthProvider';
import { Button, ErrorText, Field, Panel, PasswordInput, inputClass } from './ui';

export function SystemMediaSettings() {
  const { token, user } = useAuth();
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [extensions, setExtensions] = useState('');
  const [emailDomains, setEmailDomains] = useState('');
  const [maxMB, setMaxMB] = useState(10);
  const [smtpPassword, setSmtpPassword] = useState('');
  const [testRecipient, setTestRecipient] = useState('');
  const [busy, setBusy] = useState(false);
  const [testingEmail, setTestingEmail] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (user?.role !== 'admin') return;
    void getSystemSettings(token).then((value) => {
      setSettings(value);
      setExtensions(value.allowed_file_extensions.join(', '));
      setEmailDomains(value.allowed_email_domains.join(', '));
      setMaxMB(Math.round(value.max_file_size_bytes / 1024 / 1024));
    }).catch((requestError) => setError(describeError(requestError)));
  }, [token, user]);

  if (user?.role !== 'admin') return null;

  async function save(): Promise<boolean> {
    if (!settings) return false;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const payload = {
        allowed_file_extensions: extensions.split(/[,，\s]+/).filter(Boolean),
        max_file_size_bytes: Math.max(1, maxMB) * 1024 * 1024,
        allowed_email_domains: emailDomains.split(/[,，\s]+/).filter(Boolean),
        empty_timeout_minutes: settings.empty_timeout_minutes,
        camera_width: settings.camera_width,
        camera_height: settings.camera_height,
        camera_framerate: settings.camera_framerate,
        camera_bitrate: settings.camera_bitrate,
        screen_width: settings.screen_width,
        screen_height: settings.screen_height,
        screen_framerate: settings.screen_framerate,
        screen_bitrate: settings.screen_bitrate,
        smtp_host: settings.smtp_host,
        smtp_port: settings.smtp_port,
        smtp_security: settings.smtp_security,
        smtp_username: settings.smtp_username,
        smtp_from_name: settings.smtp_from_name,
        ...(smtpPassword ? { smtp_password: smtpPassword } : {}),
        ai_provider: settings.ai_provider,
        ai_base_url: settings.ai_base_url,
        ai_model: settings.ai_model,
        ai_transcription_model: settings.ai_transcription_model,
        ai_enabled: settings.ai_enabled,
        transcription_enabled: settings.transcription_enabled,
        summary_enabled: settings.summary_enabled,
        auto_transcription_enabled: settings.auto_transcription_enabled,
        auto_summary_enabled: settings.auto_summary_enabled,
      };
      const updated = await updateSystemSettings(token, payload);
      setSettings(updated);
      setSmtpPassword('');
      setMessage('设置已保存');
      return true;
    } catch (requestError) {
      setError(describeError(requestError));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function testEmail() {
    if (!await save()) return;
    setTestingEmail(true);
    setMessage('');
    try {
      const result = await testEmailConnection(token, testRecipient.trim());
      setMessage(result.detail);
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setTestingEmail(false);
    }
  }

  if (!settings) return <Panel title="音视频与邮件设置">{error ? <ErrorText>{error}</ErrorText> : <p className="text-sm text-ink-dim">正在加载设置…</p>}</Panel>;

  return (
    <>
      <Panel title="实时音视频" description="设置摄像头与共享质量；弱网时仍自动降低视频并优先保障音频">
        <div className="grid gap-5 lg:grid-cols-2">
          {([
            { prefix: 'camera' as const, title: '摄像头', width: settings.camera_width, height: settings.camera_height, framerate: settings.camera_framerate, bitrate: settings.camera_bitrate, maxBitrate: 8, resolutions: [['1280x720', '720P'], ['1920x1080', '1080P']] },
            { prefix: 'screen' as const, title: '屏幕共享', width: settings.screen_width, height: settings.screen_height, framerate: settings.screen_framerate, bitrate: settings.screen_bitrate, maxBitrate: 12, resolutions: [['1280x720', '720P'], ['1920x1080', '1080P'], ['2560x1440', '1440P']] },
          ]).map((profile) => <fieldset key={profile.prefix} className="rounded-xl border border-line bg-panel-2/25 p-4">
            <legend className="px-1 text-sm font-semibold text-ink">{profile.title}</legend>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="清晰度"><select className={inputClass} value={`${profile.width}x${profile.height}`} onChange={(event) => {
                const [width, height] = event.target.value.split('x').map(Number);
                setSettings((current) => current ? { ...current, [`${profile.prefix}_width`]: width, [`${profile.prefix}_height`]: height } : current);
              }}>{profile.resolutions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
              <Field label="帧率"><select className={inputClass} value={profile.framerate} onChange={(event) => setSettings((current) => current ? { ...current, [`${profile.prefix}_framerate`]: Number(event.target.value) } : current)}><option value={24}>24 帧</option><option value={30}>30 帧</option></select></Field>
              <Field label="码率" hint="Mbps"><input className={inputClass} type="number" min={0.1} max={profile.maxBitrate} step={0.1} value={profile.bitrate / 1_000_000} onChange={(event) => setSettings((current) => current ? { ...current, [`${profile.prefix}_bitrate`]: Math.round(Number(event.target.value) * 1_000_000) } : current)} /></Field>
            </div>
          </fieldset>)}
        </div>
        <div className="mt-4 flex items-center gap-3"><Button variant="confirm" busy={busy} icon={<Save aria-hidden="true" className="h-4 w-4" />} onClick={() => void save()}>保存音视频设置</Button>{message ? <span role="status" className="text-sm text-success">{message}</span> : null}</div>
      </Panel>
      <Panel title="邮件（SMTP）" description="用于登录验证、MFA、会议通知和邀请分享；授权码加密保存在服务端">
        <div className="flex flex-col gap-4">
          <Field label="允许登录的邮箱后缀" hint="逗号分隔；留空则禁止邮箱验证码登录"><input className={inputClass} value={emailDomains} placeholder="hmvic.cn, example.com" onChange={(event) => setEmailDomains(event.target.value)} /></Field>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_160px_280px]">
            <Field label="SMTP 主机"><input className={inputClass} value={settings.smtp_host} onChange={(event) => setSettings((current) => current ? { ...current, smtp_host: event.target.value } : current)} /></Field>
            <Field label="端口"><input className={inputClass} type="number" min={1} max={65535} value={settings.smtp_port} onChange={(event) => setSettings((current) => current ? { ...current, smtp_port: Number(event.target.value) } : current)} /></Field>
            <Field label="安全模式"><div className="grid grid-cols-3 rounded-xl bg-panel-2 p-1">{(['SSL', 'STARTTLS', 'None'] as const).map((mode) => <button key={mode} type="button" aria-pressed={settings.smtp_security === mode} className={`min-h-9 cursor-pointer rounded-lg px-2 text-sm font-medium ${settings.smtp_security === mode ? 'bg-confirm text-white shadow-sm' : 'text-ink-dim hover:text-ink'}`} onClick={() => setSettings((current) => current ? { ...current, smtp_security: mode, smtp_port: mode === 'SSL' ? 465 : mode === 'STARTTLS' ? 587 : 25 } : current)}>{mode}</button>)}</div></Field>
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <Field label="用户名"><input className={inputClass} type="email" autoComplete="off" value={settings.smtp_username} placeholder="noreply@example.com" onChange={(event) => setSettings((current) => current ? { ...current, smtp_username: event.target.value } : current)} /></Field>
            <Field label="密码 / 授权码" hint={settings.smtp_configured ? '已配置，留空不修改' : undefined}><PasswordInput autoComplete="new-password" value={smtpPassword} placeholder={settings.smtp_configured ? '留空则不修改' : '输入 SMTP 授权码'} onChange={(event) => setSmtpPassword(event.target.value)} /></Field>
            <Field label="发件人"><input className={inputClass} value={settings.smtp_from_name} maxLength={128} onChange={(event) => setSettings((current) => current ? { ...current, smtp_from_name: event.target.value } : current)} /></Field>
          </div>
          <div className="flex flex-wrap items-end gap-3 border-t border-line pt-4">
            <Field label="测试收件邮箱" className="min-w-64 flex-1"><input className={inputClass} type="email" value={testRecipient} placeholder="recipient@example.com" onChange={(event) => setTestRecipient(event.target.value)} /></Field>
            <Button variant="confirm" busy={busy} icon={<Save aria-hidden="true" className="h-4 w-4" />} onClick={() => void save()}>保存</Button>
            <Button variant="subtle" busy={testingEmail} disabled={!testRecipient.trim()} onClick={() => void testEmail()}>测试发送</Button>
          </div>
          {error ? <ErrorText>{error}</ErrorText> : null}
          {message ? <p role="status" className="text-sm text-success">{message}</p> : null}
        </div>
      </Panel>
      <Panel title="会议资源" description="会议开始过且连续无参会者达到设定时长后，自动关闭以释放媒体资源">
        <div className="grid items-end gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
          <Field label="空会议自动关闭" hint="分钟，1–1440"><input className={inputClass} type="number" min={1} max={1440} value={settings.empty_timeout_minutes} onChange={(event) => setSettings((current) => current ? { ...current, empty_timeout_minutes: Math.max(1, Math.min(1440, Number(event.target.value))) } : current)} /></Field>
          <p className="text-xs leading-5 text-ink-dim">默认 15 分钟。有人入会会取消计时；未来日程不会被自动删除。</p>
        </div>
      </Panel>
      <Panel title="会议文件设置" description="限制聊天文件格式和单个文件大小，服务端会再次校验">
        <div className="grid gap-4 lg:grid-cols-[1fr_220px]">
          <Field label="允许的扩展名" hint="使用逗号分隔"><input className={inputClass} value={extensions} onChange={(event) => setExtensions(event.target.value)} /></Field>
          <Field label="单文件上限" hint="1–200 MB"><input className={inputClass} type="number" min={1} max={200} value={maxMB} onChange={(event) => setMaxMB(Number(event.target.value))} /></Field>
        </div>
      </Panel>
    </>
  );
}
