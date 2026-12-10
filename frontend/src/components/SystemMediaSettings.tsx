import { CheckCircle2, KeyRound, Save, TestTube2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getSystemSettings, testAiConnection, updateSystemSettings } from '../api/endpoints';
import type { SystemSettings } from '../api/types';
import { describeError } from '../lib/errors';
import { useAuth } from './AuthProvider';
import { Button, ErrorText, Field, Panel, PasswordInput, inputClass } from './ui';

const PROVIDERS = [
  { value: 'openai', label: 'OpenAI', base: 'https://api.openai.com/v1', model: 'gpt-4o-mini', transcription: 'whisper-1' },
  { value: 'deepseek', label: 'DeepSeek', base: 'https://api.deepseek.com/v1', model: 'deepseek-chat', transcription: 'whisper-1' },
  { value: 'qwen', label: '通义千问（兼容模式）', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', transcription: 'whisper-1' },
  { value: 'zhipu', label: '智谱 AI', base: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash', transcription: 'whisper-1' },
  { value: 'custom', label: '自定义 OpenAI 兼容接口', base: '', model: '', transcription: 'whisper-1' },
];

export function SystemMediaSettings() {
  const { token, user } = useAuth();
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [extensions, setExtensions] = useState('');
  const [maxMB, setMaxMB] = useState(10);
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (user?.role !== 'admin') return;
    void getSystemSettings(token).then((value) => {
      setSettings(value);
      setExtensions(value.allowed_file_extensions.join(', '));
      setMaxMB(Math.round(value.max_file_size_bytes / 1024 / 1024));
    }).catch((requestError) => setError(describeError(requestError)));
  }, [token, user]);

  if (user?.role !== 'admin') return null;

  function changeProvider(value: string) {
    const provider = PROVIDERS.find((item) => item.value === value);
    if (!settings || !provider) return;
    setSettings((current) => current ? {
      ...current,
      ai_provider: value,
      ...(provider.base ? { ai_base_url: provider.base, ai_model: provider.model, ai_transcription_model: provider.transcription } : {}),
    } : current);
  }

  async function save(): Promise<boolean> {
    if (!settings) return false;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const payload = {
        allowed_file_extensions: extensions.split(/[,，\s]+/).filter(Boolean),
        max_file_size_bytes: Math.max(1, maxMB) * 1024 * 1024,
        ai_provider: settings.ai_provider,
        ai_base_url: settings.ai_base_url,
        ai_model: settings.ai_model,
        ai_transcription_model: settings.ai_transcription_model,
        ai_enabled: settings.ai_enabled,
        transcription_enabled: settings.transcription_enabled,
        summary_enabled: settings.summary_enabled,
        ...(apiKey ? { api_key: apiKey } : {}),
      };
      const updated = await updateSystemSettings(token, payload);
      setSettings(updated);
      setApiKey('');
      setMessage('设置已保存');
      return true;
    } catch (requestError) {
      setError(describeError(requestError));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    if (!await save()) return;
    setTesting(true);
    setMessage('');
    try {
      const result = await testAiConnection(token);
      setMessage(result.detail);
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setTesting(false);
    }
  }

  if (!settings) return <Panel title="文件与 AI 设置">{error ? <ErrorText>{error}</ErrorText> : <p className="text-sm text-ink-dim">正在加载设置…</p>}</Panel>;

  return (
    <>
      <Panel title="会议文件设置" description="限制聊天文件格式和单个文件大小，服务端会再次校验">
        <div className="grid gap-4 lg:grid-cols-[1fr_220px]">
          <Field label="允许的扩展名" hint="使用逗号分隔"><input className={inputClass} value={extensions} onChange={(event) => setExtensions(event.target.value)} /></Field>
          <Field label="单文件上限" hint="1–200 MB"><input className={inputClass} type="number" min={1} max={200} value={maxMB} onChange={(event) => setMaxMB(Number(event.target.value))} /></Field>
        </div>
      </Panel>
      <Panel title="AI 转录与会议总结" description="录制完成后异步执行；关闭后不影响会议和录制">
        <div className="flex flex-col gap-5">
          <div className="grid gap-4 lg:grid-cols-2">
            <Field label="服务商"><select className={inputClass} value={settings.ai_provider} onChange={(event) => changeProvider(event.target.value)}>{PROVIDERS.map((provider) => <option key={provider.value} value={provider.value}>{provider.label}</option>)}</select></Field>
            <Field label="API Key" hint={settings.api_key_configured ? '已保存，留空保持不变' : '启用 AI 前必填'}><PasswordInput autoComplete="off" value={apiKey} placeholder={settings.api_key_configured ? '留空使用已保存密钥' : '输入服务商 API Key'} onChange={(event) => setApiKey(event.target.value)} /></Field>
            <Field label="接口地址"><input className={inputClass} value={settings.ai_base_url} placeholder="https://api.openai.com/v1" onChange={(event) => setSettings((current) => current ? { ...current, ai_base_url: event.target.value } : current)} /></Field>
            <Field label="总结模型"><input className={inputClass} value={settings.ai_model} onChange={(event) => setSettings((current) => current ? { ...current, ai_model: event.target.value } : current)} /></Field>
            <Field label="语音转录模型" hint="需服务商支持 audio/transcriptions"><input className={inputClass} value={settings.ai_transcription_model} onChange={(event) => setSettings((current) => current ? { ...current, ai_transcription_model: event.target.value } : current)} /></Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              ['ai_enabled', '启用 AI 处理', '录制完成后执行转录和总结'],
              ['transcription_enabled', '语音转录', '生成会议文字记录'],
              ['summary_enabled', '会议总结', '根据转录生成摘要与行动项'],
            ].map(([key, label, description]) => {
              const checked = settings[key as keyof SystemSettings] as boolean;
              return <label key={key} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors ${checked ? 'border-confirm/30 bg-confirm/5' : 'border-line bg-panel-2/35 hover:border-ink-faint/50'}`}><input type="checkbox" className="mt-1 h-4 w-4 accent-confirm" checked={checked} onChange={() => setSettings((current) => current ? { ...current, [key]: !checked } : current)} /><span><span className="text-sm font-medium text-ink">{label}</span><span className="mt-1 block text-xs leading-5 text-ink-dim">{description}</span></span></label>;
            })}
          </div>
          {error ? <ErrorText>{error}</ErrorText> : null}
          {message ? <p role="status" className="flex items-start gap-2 rounded-xl border border-go/30 bg-go/10 p-3 text-sm text-success"><CheckCircle2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />{message}</p> : null}
          <div className="flex flex-wrap gap-2 border-t border-line pt-4">
            <Button variant="confirm" busy={busy} icon={<Save aria-hidden="true" className="h-4 w-4" />} onClick={() => void save()}>保存设置</Button>
            <Button variant="subtle" busy={testing} icon={<TestTube2 aria-hidden="true" className="h-4 w-4" />} onClick={() => void test()}>保存并测试连接</Button>
            <span className="inline-flex items-center gap-1.5 text-xs text-ink-faint"><KeyRound aria-hidden="true" className="h-3.5 w-3.5" />密钥仅用于服务端请求，不会返回浏览器</span>
          </div>
        </div>
      </Panel>
    </>
  );
}
