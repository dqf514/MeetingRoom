import { BarChart3, Bot, CheckCircle2, ListPlus, Pencil, Plus, Save, Sparkles, TestTube2, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { createAIModel, deleteAIModel, discoverAIModels, getAIUsage, getSystemSettings, listAIModels, testAIModel, testAIModelConnection, updateAIModel, updateSystemSettings } from '../api/endpoints';
import type { AIModel, AIModelInput, AIUsage, SystemSettings } from '../api/types';
import { describeError } from '../lib/errors';
import { formatDateTime, formatNumber, todayISO } from '../lib/format';
import { Badge, Button, ConfirmDialog, EmptyHint, ErrorText, Field, Modal, Panel, PasswordInput, inputClass, tableClass, tdClass, thClass } from './ui';

const PROVIDERS = [
  { value: 'openai', label: 'OpenAI', base: 'https://api.openai.com/v1', model: 'gpt-4o-mini', sttModel: 'whisper-1', sttPath: 'audio/transcriptions', maxSeconds: 1200, supportsStt: true },
  { value: 'minimax', label: 'MiniMax', base: 'https://api.minimax.cn/v1', model: 'MiniMax-M3.1-Flash', sttModel: 'asr-1.0', sttPath: 'speech_to_text', maxSeconds: 480, supportsStt: true },
  { value: 'deepseek', label: 'DeepSeek', base: 'https://api.deepseek.com/v1', model: 'deepseek-chat', sttModel: '', sttPath: '', maxSeconds: 480, supportsStt: false },
  { value: 'qwen', label: '通义千问', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', sttModel: '', sttPath: '', maxSeconds: 480, supportsStt: false },
  { value: 'zhipu', label: '智谱 AI', base: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash', sttModel: '', sttPath: '', maxSeconds: 480, supportsStt: false },
  { value: 'custom', label: 'OpenAI 兼容接口', base: '', model: '', sttModel: '', sttPath: 'audio/transcriptions', maxSeconds: 480, supportsStt: true },
];
const PURPOSE_LABELS: Record<string, string> = { minutes: '会议纪要', transcription: '语音转录', assistant: 'AI 助手', test: '连接测试', test_transcription: '转录测试' };
const EMPTY_FORM: AIModelInput = { name: '', provider: 'openai', base_url: PROVIDERS[0].base, model: PROVIDERS[0].model, enabled: true, supports_vision: false, supports_transcription: true, stt_path: PROVIDERS[0].sttPath, stt_model: PROVIDERS[0].sttModel, max_audio_seconds: 0, default_minutes: false, default_transcription: false, default_assistant: false };

function settingsPayload(settings: SystemSettings) {
  return {
    allowed_file_extensions: settings.allowed_file_extensions,
    max_file_size_bytes: settings.max_file_size_bytes,
    allowed_email_domains: settings.allowed_email_domains,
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
}

export function AIModelManagement({ token }: { token: string }) {
  const [view, setView] = useState<'models' | 'usage'>('models');
  const [models, setModels] = useState<AIModel[]>([]);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [usage, setUsage] = useState<AIUsage | null>(null);
  const [from, setFrom] = useState(() => todayISO(-30));
  const [to, setTo] = useState(() => todayISO());
  const [editing, setEditing] = useState<AIModel | 'new' | null>(null);
  const [form, setForm] = useState<AIModelInput>(EMPTY_FORM);
  const [apiKey, setApiKey] = useState('');
  const [deleting, setDeleting] = useState<AIModel | null>(null);
  const [busy, setBusy] = useState(false);
  const [testingId, setTestingId] = useState('');
  const [discovering, setDiscovering] = useState(false);
  const [draftTesting, setDraftTesting] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [discoveryMessage, setDiscoveryMessage] = useState('');
  const [draftMessage, setDraftMessage] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const loadModels = useCallback(async () => {
    setError('');
    try {
      const [modelPage, currentSettings] = await Promise.all([listAIModels(token), getSystemSettings(token)]);
      setModels(modelPage.items);
      setSettings(currentSettings);
    } catch (requestError) {
      setError(describeError(requestError));
    }
  }, [token]);

  const loadUsage = useCallback(async () => {
    setError('');
    try {
      setUsage(await getAIUsage(token, { from, to }));
    } catch (requestError) {
      setError(describeError(requestError));
    }
  }, [token, from, to]);

  useEffect(() => { void loadModels(); }, [loadModels]);
  useEffect(() => { if (view === 'usage') void loadUsage(); }, [view, loadUsage]);

  function openEditor(model: AIModel | 'new') {
    setEditing(model);
    setApiKey('');
    setError('');
    setMessage('');
    setAvailableModels([]);
    setDiscoveryMessage('');
    setDraftMessage('');
    setForm(model === 'new' ? EMPTY_FORM : {
      name: model.name,
      provider: model.provider,
      base_url: model.base_url,
      model: model.model,
      enabled: model.enabled,
      supports_vision: model.supports_vision,
      supports_transcription: model.supports_transcription,
      stt_path: model.stt_path,
      stt_model: model.stt_model,
      max_audio_seconds: model.max_audio_seconds,
      default_minutes: model.default_minutes,
      default_transcription: model.default_transcription,
      default_assistant: model.default_assistant,
    });
  }

  function connectionPayload() {
    return {
      base_url: form.base_url.trim(),
      provider: form.provider,
      stt_path: form.stt_path.trim(),
      stt_model: form.stt_model.trim(),
      max_audio_seconds: form.max_audio_seconds,
      supports_transcription: form.supports_transcription,
      ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}),
      ...(editing && editing !== 'new' ? { model_id: editing.id } : {}),
    };
  }

  function validateConnection(purpose: 'discovery' | 'chat' | 'transcription') {
    const modelMissing = purpose === 'chat' ? !form.model.trim() : purpose === 'transcription' ? !form.stt_model.trim() : false;
    if (!form.base_url.trim() || modelMissing) {
      setError(purpose === 'discovery' ? '请先填写接口地址' : purpose === 'transcription' ? '请填写接口地址和转录模型标识' : '请填写接口地址和模型标识');
      return false;
    }
    if (editing === 'new' && !apiKey.trim()) {
      setError('新模型需要填写 API Key');
      return false;
    }
    return true;
  }

  function resetDiscovery() {
    setAvailableModels([]);
    setDiscoveryMessage('');
    setDraftMessage('');
  }

  async function detectModels() {
    if (!validateConnection('discovery')) return;
    setDiscovering(true);
    setError('');
    setDraftMessage('');
    try {
      const result = await discoverAIModels(token, connectionPayload());
      setAvailableModels(result.items);
      setDiscoveryMessage(result.items.length ? `检测到 ${result.items.length} 个模型，可选择或直接输入` : '接口未返回模型清单，请手动输入模型标识');
      if (!form.model.trim() && result.items.length) setForm((current) => ({ ...current, model: result.items[0] }));
    } catch (requestError) {
      setAvailableModels([]);
      setDiscoveryMessage('未检测到清单，仍可手动输入模型标识');
      setError(describeError(requestError));
    } finally {
      setDiscovering(false);
    }
  }

  async function testDraft(purpose: 'chat' | 'transcription') {
    if (!validateConnection(purpose)) return;
    setDraftTesting(true);
    setError('');
    setDraftMessage('');
    try {
      const result = await testAIModelConnection(token, { ...connectionPayload(), model: form.model.trim(), purpose });
      setDraftMessage(result.detail);
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setDraftTesting(false);
    }
  }

  async function saveModel(event: React.FormEvent) {
    event.preventDefault();
    if (!form.name.trim() || !form.base_url.trim() || !form.model.trim()) {
      setError('请完整填写模型名称、接口地址和模型标识');
      return;
    }
    if (form.default_transcription && (!form.supports_transcription || !form.stt_model.trim())) {
      setError('默认语音转录需要启用转录能力并填写转录模型标识');
      return;
    }
    if (editing === 'new' && !apiKey.trim()) {
      setError('新模型需要填写 API Key');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (editing === 'new') await createAIModel(token, { ...form, api_key: apiKey.trim() });
      else if (editing) await updateAIModel(token, editing.id, { ...form, ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}) });
      setEditing(null);
      setMessage('模型配置已保存');
      await loadModels();
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  async function saveFeatures() {
    if (!settings) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      setSettings(await updateSystemSettings(token, settingsPayload(settings)));
      setMessage('AI 功能设置已保存');
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  async function test(model: AIModel, purpose: 'chat' | 'transcription') {
    setTestingId(`${model.id}:${purpose}`);
    setError('');
    setMessage('');
    try {
      const result = await testAIModel(token, model.id, purpose);
      setMessage(result.detail);
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setTestingId('');
    }
  }

  async function remove() {
    if (!deleting) return;
    setBusy(true);
    setError('');
    try {
      await deleteAIModel(token, deleting.id);
      setDeleting(null);
      setMessage('模型配置已删除');
      await loadModels();
    } catch (requestError) {
      setError(describeError(requestError));
      setDeleting(null);
    } finally {
      setBusy(false);
    }
  }

  const selectedProvider = PROVIDERS.find((item) => item.value === form.provider) ?? PROVIDERS[PROVIDERS.length - 1];
  const transcriptionAvailable = selectedProvider.supportsStt && form.supports_transcription;

  return (
    <>
      <div className="flex w-fit gap-1 rounded-xl border border-line bg-panel p-1" role="tablist" aria-label="AI 管理视图">
        {([{ id: 'models', label: '模型配置', icon: Bot }, { id: 'usage', label: '调用用量', icon: BarChart3 }] as const).map((item) => <button key={item.id} type="button" role="tab" aria-selected={view === item.id} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus ${view === item.id ? 'bg-confirm/10 text-link' : 'text-ink-dim hover:bg-panel-2 hover:text-ink'}`} onClick={() => { setView(item.id); setError(''); setMessage(''); }}><item.icon aria-hidden="true" className="h-4 w-4" />{item.label}</button>)}
      </div>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {message ? <p role="status" className="flex items-start gap-2 rounded-xl border border-go/30 bg-go/10 p-3 text-sm text-success"><CheckCircle2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />{message}</p> : null}

      {view === 'models' ? <>
        <Panel title="AI 会议纪要" description="自动任务仅处理已结束且录制文件就绪的会议；未开启或没有录制不会创建任务" actions={<Button variant="confirm" size="sm" busy={busy} icon={<Save aria-hidden="true" className="h-4 w-4" />} onClick={() => void saveFeatures()}>保存功能设置</Button>}>
          {settings ? <>
            <div className="grid gap-3 md:grid-cols-3">{([
              ['ai_enabled', '启用 AI 处理', '允许系统调用已配置的默认模型'],
              ['transcription_enabled', '语音转录', '从完成录制生成会议文字记录'],
              ['summary_enabled', '智能会议纪要', '整合会议资料、协作活动与转录'],
            ] as const).map(([key, label, detail]) => <label key={key} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors ${settings[key] ? 'border-confirm/30 bg-confirm/5' : 'border-line bg-panel-2/35'}`}><input type="checkbox" className="mt-1 h-4 w-4 accent-confirm" checked={settings[key]} onChange={(event) => { const checked = event.target.checked; setSettings((current) => current ? { ...current, [key]: checked, ...(key === 'transcription_enabled' && !checked ? { auto_transcription_enabled: false } : {}), ...(key === 'summary_enabled' && !checked ? { auto_summary_enabled: false } : {}) } : current); }} /><span><span className="text-sm font-semibold text-ink">{label}</span><span className="mt-1 block text-xs leading-5 text-ink-dim">{detail}</span></span></label>)}</div>
            <div className="mt-3 grid gap-3 md:grid-cols-2">{([
              ['auto_transcription_enabled', '会后自动转录', '会议结束后，待录制文件就绪即自动生成文字记录', 'transcription_enabled'],
              ['auto_summary_enabled', '会后自动生成 AI 总结', '自动整合转录、截图和会议活动，生成可查看及下载的 HTML 纪要', 'summary_enabled'],
            ] as const).map(([key, label, detail, parent]) => {
              const disabled = !settings.ai_enabled || !settings[parent];
              return <label key={key} className={`flex items-start gap-3 rounded-xl border p-4 transition-colors ${disabled ? 'cursor-not-allowed opacity-55' : 'cursor-pointer'} ${settings[key] && !disabled ? 'border-confirm/30 bg-confirm/5' : 'border-line bg-panel-2/35'}`}><input type="checkbox" className="mt-1 h-4 w-4 accent-confirm" checked={settings[key]} disabled={disabled} onChange={(event) => setSettings((current) => current ? { ...current, [key]: event.target.checked } : current)} /><span><span className="text-sm font-semibold text-ink">{label}</span><span className="mt-1 block text-xs leading-5 text-ink-dim">{detail}</span></span></label>;
            })}</div>
          </> : <p className="text-sm text-ink-dim">正在加载功能设置…</p>}
        </Panel>
        <Panel title="模型配置" description="每种用途使用一个默认模型；密钥加密保存在服务端，不会返回浏览器" actions={<Button variant="confirm" size="sm" icon={<Plus aria-hidden="true" className="h-4 w-4" />} onClick={() => openEditor('new')}>添加模型</Button>} bodyClassName="p-0">
          {!models.length ? <EmptyHint>尚未配置模型，请先添加会议纪要或语音转录模型</EmptyHint> : <div className="divide-y divide-line">{models.map((model) => <article key={model.id} className="flex flex-col gap-4 p-4 lg:flex-row lg:items-center">
            <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${model.enabled ? 'bg-confirm/10 text-link' : 'bg-panel-2 text-ink-faint'}`}><Sparkles aria-hidden="true" className="h-5 w-5" /></span>
            <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold text-ink">{model.name}</h3><Badge tone={model.enabled ? 'ok' : 'muted'}>{model.enabled ? '启用' : '停用'}</Badge>{model.supports_vision ? <Badge tone="muted">图像输入</Badge> : null}{(['default_minutes', 'default_transcription', 'default_assistant'] as const).filter((key) => model[key]).map((key) => <Badge key={key} tone="info">默认{PURPOSE_LABELS[key.replace('default_', '')]}</Badge>)}</div><p className="mt-1 truncate font-mono text-xs text-ink-dim">{model.model}{model.default_transcription ? ` · ${model.stt_model}` : ''} · {model.base_url}</p></div>
            <div className="flex flex-wrap gap-2"><Button variant="subtle" size="xs" busy={testingId === `${model.id}:chat`} disabled={Boolean(testingId)} icon={<TestTube2 aria-hidden="true" className="h-3.5 w-3.5" />} onClick={() => void test(model, 'chat')}>测试对话</Button>{model.supports_transcription ? <Button variant="subtle" size="xs" busy={testingId === `${model.id}:transcription`} disabled={Boolean(testingId)} onClick={() => void test(model, 'transcription')}>测试转录</Button> : null}<Button variant="subtle" size="xs" icon={<Pencil aria-hidden="true" className="h-3.5 w-3.5" />} onClick={() => openEditor(model)}>编辑</Button><Button variant="danger" size="xs" icon={<Trash2 aria-hidden="true" className="h-3.5 w-3.5" />} onClick={() => setDeleting(model)}>删除</Button></div>
          </article>)}</div>}
        </Panel>
      </> : <>
        <Panel title="模型用量" description="token 数以服务商返回为准；未返回时计为 0，不进行估算" actions={<Button variant="subtle" size="sm" busy={!usage} onClick={() => void loadUsage()}>刷新</Button>}>
          <div className="flex flex-wrap items-end gap-3"><Field label="开始日期"><input className={inputClass} type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></Field><Field label="结束日期"><input className={inputClass} type="date" value={to} onChange={(event) => setTo(event.target.value)} /></Field></div>
          {usage ? <div className="mt-5 grid grid-cols-2 gap-4 lg:grid-cols-4">{[
            ['调用次数', usage.requests], ['失败次数', usage.failures], ['输入 Tokens', usage.prompt_tokens], ['输出 Tokens', usage.completion_tokens],
          ].map(([label, value]) => <div key={String(label)} className="rounded-xl border border-line bg-panel-2/30 p-4"><div className="text-xs text-ink-faint">{label}</div><div className="mt-2 text-2xl font-bold tracking-tight text-ink">{formatNumber(Number(value))}</div></div>)}</div> : <p className="mt-4 text-sm text-ink-dim">正在加载用量…</p>}
        </Panel>
        {usage ? <Panel title="按模型汇总" bodyClassName="p-0">{!usage.by_model.length ? <EmptyHint>所选日期内没有模型调用</EmptyHint> : <div className="overflow-x-auto"><table className={tableClass}><thead><tr><th className={thClass}>模型</th><th className={thClass}>调用</th><th className={thClass}>失败</th><th className={thClass}>总 Tokens</th><th className={thClass}>累计耗时</th></tr></thead><tbody>{usage.by_model.map((item) => <tr key={`${item.model_id}-${item.model_name}`}><td className={`${tdClass} font-mono`}>{item.model_name}</td><td className={tdClass}>{item.requests}</td><td className={tdClass}>{item.failures}</td><td className={tdClass}>{formatNumber(item.total_tokens)}</td><td className={tdClass}>{(item.latency_ms / 1000).toFixed(1)} 秒</td></tr>)}</tbody></table></div>}</Panel> : null}
        {usage?.recent.length ? <Panel title="最近调用" bodyClassName="p-0"><div className="overflow-x-auto"><table className={tableClass}><thead><tr><th className={thClass}>时间</th><th className={thClass}>用途</th><th className={thClass}>模型</th><th className={thClass}>结果</th><th className={thClass}>Tokens</th><th className={thClass}>耗时</th></tr></thead><tbody>{usage.recent.map((item) => <tr key={item.id} title={item.error}><td className={`${tdClass} text-ink-dim`}>{formatDateTime(item.created_at)}</td><td className={tdClass}>{PURPOSE_LABELS[item.purpose] ?? item.purpose}</td><td className={`${tdClass} font-mono text-xs`}>{item.model_name}</td><td className={tdClass}><Badge tone={item.status === 'success' ? 'ok' : 'danger'}>{item.status === 'success' ? '成功' : '失败'}</Badge></td><td className={tdClass}>{formatNumber(item.total_tokens)}</td><td className={tdClass}>{(item.latency_ms / 1000).toFixed(1)} 秒</td></tr>)}</tbody></table></div></Panel> : null}
      </>}

      <Modal open={Boolean(editing)} title={editing === 'new' ? '添加模型' : '编辑模型'} width="max-w-2xl" onClose={() => { if (!busy && !discovering && !draftTesting) setEditing(null); }} footer={<><div className="mr-auto flex flex-wrap gap-2"><Button variant="subtle" busy={draftTesting} disabled={busy || discovering || draftTesting} icon={<TestTube2 aria-hidden="true" className="h-4 w-4" />} onClick={() => void testDraft('chat')}>测试对话</Button><Button variant="subtle" busy={draftTesting} disabled={busy || discovering || draftTesting || !transcriptionAvailable || !form.stt_path.trim()} onClick={() => void testDraft('transcription')}>测试转录</Button></div><Button variant="subtle" disabled={busy || discovering || draftTesting} onClick={() => setEditing(null)}>取消</Button><Button variant="confirm" type="submit" form="ai-model-form" busy={busy} disabled={discovering || draftTesting}>保存模型</Button></>}>
        <form id="ai-model-form" className="flex flex-col gap-4" onSubmit={saveModel}>
          <div className="grid gap-4 sm:grid-cols-2"><Field label="配置名称"><input className={inputClass} value={form.name} maxLength={128} placeholder="例如：会议纪要主模型" onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field><Field label="服务商"><select className={inputClass} value={form.provider} onChange={(event) => { const provider = PROVIDERS.find((item) => item.value === event.target.value); resetDiscovery(); setForm({ ...form, provider: event.target.value, ...(provider ? { base_url: provider.base, model: provider.model, stt_model: provider.sttModel, stt_path: provider.sttPath, supports_transcription: provider.supportsStt, default_transcription: provider.supportsStt ? form.default_transcription : false } : {}) }); }}>{PROVIDERS.map((provider) => <option key={provider.value} value={provider.value}>{provider.label}</option>)}</select></Field></div>
          <Field label="接口地址" hint="OpenAI 兼容 API 的根地址"><input className={inputClass} type="url" value={form.base_url} placeholder="https://api.example.com/v1" onChange={(event) => { resetDiscovery(); setForm({ ...form, base_url: event.target.value }); }} /></Field>
          <div className="grid gap-4 sm:grid-cols-2"><Field label="API Key" hint={editing !== 'new' ? '留空则保留原密钥' : '仅保存在服务端'}><PasswordInput autoComplete="new-password" value={apiKey} onChange={(event) => { setApiKey(event.target.value); resetDiscovery(); }} /></Field><Field label="对话模型标识" hint="可手动输入"><div className="flex min-w-0 gap-2"><input className={`${inputClass} min-w-0 flex-1`} list="ai-model-options" value={form.model} placeholder="输入或选择模型" onChange={(event) => { setDraftMessage(''); setForm({ ...form, model: event.target.value }); }} /><Button variant="subtle" className="shrink-0 px-3" busy={discovering} disabled={busy || draftTesting} icon={<ListPlus aria-hidden="true" className="h-4 w-4" />} onClick={() => void detectModels()}>检测</Button><datalist id="ai-model-options">{availableModels.map((item) => <option key={item} value={item} />)}</datalist></div></Field></div>
          {discoveryMessage ? <div role="status" className="-mt-2 text-xs leading-5 text-ink-dim"><p>{discoveryMessage}</p><p>模型清单可能不包含语音转录模型，请以实测为准</p></div> : null}
          {selectedProvider.supportsStt ? <>
            <div className="grid gap-4 sm:grid-cols-2"><Field label="转录模型标识" hint="独立于对话模型，可手动输入"><input className={inputClass} value={form.stt_model} placeholder="例如：whisper-1 / asr-1.0" onChange={(event) => { setDraftMessage(''); setForm({ ...form, stt_model: event.target.value }); }} /></Field><Field label="单段音频上限（秒）" hint={`0 使用服务商默认值 ${selectedProvider.maxSeconds} 秒`}><input className={inputClass} type="number" min={0} max={form.provider === 'custom' ? 3600 : selectedProvider.maxSeconds} step={1} value={form.max_audio_seconds} onChange={(event) => setForm({ ...form, max_audio_seconds: Number(event.target.value) })} /></Field></div>
            {form.provider === 'custom' ? <><Field label="转录端点路径" hint="相对于接口地址，不要重复填写 /v1"><input className={inputClass} value={form.stt_path} placeholder="audio/transcriptions" onChange={(event) => { setDraftMessage(''); setForm({ ...form, stt_path: event.target.value }); }} /></Field><label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-line px-3 text-sm text-ink"><input type="checkbox" className="h-4 w-4 accent-confirm" checked={form.supports_transcription} onChange={(event) => setForm({ ...form, supports_transcription: event.target.checked, default_transcription: event.target.checked ? form.default_transcription : false })} />提供兼容的语音转录接口</label></> : null}
          </> : <p className="rounded-xl border border-line bg-panel-2/40 p-3 text-sm leading-6 text-ink-dim">该服务商暂未适配语音转录；可选择“OpenAI 兼容接口”并填写其实际转录端点。</p>}
          <label className="flex min-h-11 cursor-pointer items-start gap-2 rounded-xl border border-line px-3 py-3 text-sm text-ink"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-confirm" checked={form.supports_vision} onChange={(event) => setForm({ ...form, supports_vision: event.target.checked })} /><span><span className="block font-medium">支持图像输入</span><span className="mt-0.5 block text-xs leading-5 text-ink-dim">生成纪要时分析会议截图；接口不兼容时会自动退回纯文字</span></span></label>
          <fieldset><legend className="mb-2 text-sm font-medium text-ink">设为默认用途</legend><div className="grid gap-2 sm:grid-cols-3">{(['default_minutes', 'default_transcription', 'default_assistant'] as const).map((key) => <label key={key} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-line px-3 text-sm text-ink"><input type="checkbox" className="h-4 w-4 accent-confirm" checked={form[key]} disabled={!form.enabled || (key === 'default_transcription' && (!transcriptionAvailable || !form.stt_path.trim()))} title={key === 'default_transcription' && !transcriptionAvailable ? '该服务商未启用语音转录' : undefined} onChange={(event) => setForm({ ...form, [key]: event.target.checked })} />{PURPOSE_LABELS[key.replace('default_', '')]}</label>)}</div></fieldset>
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-ink"><input type="checkbox" className="h-4 w-4 accent-confirm" checked={form.enabled} onChange={(event) => setForm({ ...form, enabled: event.target.checked, ...(event.target.checked ? {} : { default_minutes: false, default_transcription: false, default_assistant: false }) })} />启用此模型</label>
          {draftMessage ? <p role="status" className="flex items-start gap-2 rounded-xl border border-go/30 bg-go/10 p-3 text-sm text-success"><CheckCircle2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />{draftMessage}</p> : null}
          {error ? <ErrorText>{error}</ErrorText> : null}
        </form>
      </Modal>
      <ConfirmDialog open={Boolean(deleting)} title="删除模型配置？" message={deleting ? `将删除“${deleting.name}”。已有用量记录的模型只能停用，不能删除。` : ''} confirmText="删除模型" variant="danger" busy={busy} onConfirm={() => void remove()} onCancel={() => setDeleting(null)} />
    </>
  );
}
