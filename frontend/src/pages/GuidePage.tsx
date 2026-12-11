import { ExternalLink, KeyRound, Plus, RefreshCw, Settings2, Trash2, Webhook } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  createApiKey,
  createWebhook,
  deleteApiKey,
  deleteWebhook,
  getHealth,
  getTenant,
  getUsage,
  listApiKeys,
  listWebhooks,
} from '../api/endpoints';
import type { ApiKeyCreated, ApiKeyInfo, Health, Tenant, Usage, WebhookSubscription } from '../api/types';
import { AIModelManagement } from '../components/AIModelManagement';
import { AuditManagement } from '../components/AuditManagement';
import { AuthDialog } from '../components/AuthDialog';
import { BrandSettings } from '../components/BrandSettings';
import { useAuth } from '../components/AuthProvider';
import { PageHeader } from '../components/PageHeader';
import { usePageTitle } from '../components/PageTitle';
import { SystemMediaSettings } from '../components/SystemMediaSettings';
import { UserManagement } from '../components/UserManagement';
import {
  Badge,
  Button,
  CopyButton,
  ConfirmDialog,
  EmptyHint,
  ErrorText,
  Field,
  Loading,
  Panel,
  PasswordInput,
  inputClass,
  tableClass,
  tdClass,
  thClass,
} from '../components/ui';
import { describeError } from '../lib/errors';
import { formatBytes, formatDateTime, formatNumber, todayISO } from '../lib/format';
import { useI18n } from '../i18n/I18nProvider';

const WEBHOOK_EVENTS = [
  { name: 'meeting.started', desc: '会议开始（首位参会者加入）' },
  { name: 'meeting.ended', desc: '会议结束' },
  { name: 'participant.joined', desc: '参会者加入' },
  { name: 'participant.left', desc: '参会者离开' },
  { name: 'recording.started', desc: '录制开始' },
  { name: 'recording.ready', desc: '录制完成，文件可下载' },
  { name: 'recording.failed', desc: '录制失败' },
];

const SIGNING_STRING = 'METHOD\\nPATH\\nQUERY\\nX-Timestamp\\nX-Nonce\\nhex(sha256(raw_body))';
const GUIDE_SECTIONS = [
  { id: 'overview', label: '概览', adminOnly: false },
  { id: 'users', label: '用户与权限', adminOnly: true },
  { id: 'integrations', label: '开放集成', adminOnly: false },
  { id: 'ai', label: 'AI 与模型', adminOnly: true },
  { id: 'audit', label: '审计日志', adminOnly: true },
  { id: 'brand', label: '品牌设置', adminOnly: true },
  { id: 'settings', label: '系统设置', adminOnly: true },
] as const;
type GuideSection = (typeof GUIDE_SECTIONS)[number]['id'];

export default function GuidePage() {
  usePageTitle('系统管理');
  const { token: accessCode, user } = useAuth();
  const { t } = useI18n();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [section, setSection] = useState<GuideSection>('overview');

  /* ------------------------------------------------------------- health */
  const [health, setHealth] = useState<Health | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState('');

  const loadHealth = useCallback(async () => {
    setHealthLoading(true);
    setHealthError('');
    try {
      setHealth(await getHealth());
    } catch (err) {
      setHealthError(describeError(err));
      setHealth(null);
    } finally {
      setHealthLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
    const timer = window.setInterval(() => void loadHealth(), 30000);
    return () => window.clearInterval(timer);
  }, [loadHealth]);

  /* ------------------------------------------------- tenant / usage */
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [from, setFrom] = useState(() => todayISO(-6));
  const [to, setTo] = useState(() => todayISO(0));
  const [adminError, setAdminError] = useState('');
  const [adminLoading, setAdminLoading] = useState(false);

  /* ------------------------------------------------------------ webhooks */
  const [webhooks, setWebhooks] = useState<WebhookSubscription[]>([]);
  const [hookUrl, setHookUrl] = useState('');
  const [hookSecret, setHookSecret] = useState('');
  const [hookEvents, setHookEvents] = useState<string[]>(['meeting.ended', 'recording.ready']);
  const [hookBusy, setHookBusy] = useState(false);

  /* ------------------------------------------------------------ api keys */
  const [apiKeys, setApiKeys] = useState<ApiKeyInfo[]>([]);
  const [keyName, setKeyName] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [newKey, setNewKey] = useState<ApiKeyCreated | null>(null);
  const [pendingWebhook, setPendingWebhook] = useState<WebhookSubscription | null>(null);
  const [pendingApiKey, setPendingApiKey] = useState<ApiKeyInfo | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const loadAdmin = useCallback(async () => {
    if (!accessCode) {
      setTenant(null);
      setUsage(null);
      setWebhooks([]);
      setApiKeys([]);
      return;
    }
    setAdminLoading(true);
    setAdminError('');
    if (from > to) {
      setAdminError('开始日期不能晚于结束日期');
      setAdminLoading(false);
      return;
    }
    try {
      const [t, u] = await Promise.all([getTenant(accessCode), getUsage(accessCode, { from, to })]);
      setTenant(t);
      setUsage(u);
      if (user?.role === 'admin') {
        const [hooks, keys] = await Promise.all([listWebhooks(accessCode), listApiKeys(accessCode)]);
        setWebhooks(hooks.items ?? []);
        setApiKeys(keys.items ?? []);
      } else {
        setWebhooks([]);
        setApiKeys([]);
      }
    } catch (err) {
      setAdminError(describeError(err));
    } finally {
      setAdminLoading(false);
    }
  }, [accessCode, from, to, user?.role]);

  useEffect(() => {
    void loadAdmin();
  }, [loadAdmin]);

  async function submitWebhook(e: React.FormEvent) {
    e.preventDefault();
    if (!accessCode) return;
    if (!hookUrl.trim()) {
      setAdminError('请填写 Webhook 回调地址');
      return;
    }
    if (hookEvents.length === 0) {
      setAdminError('请至少选择一个事件');
      return;
    }
    setHookBusy(true);
    setAdminError('');
    try {
      await createWebhook(accessCode, {
        url: hookUrl.trim(),
        events: hookEvents,
        ...(hookSecret.trim() ? { secret: hookSecret.trim() } : {}),
      });
      setHookUrl('');
      setHookSecret('');
      void loadAdmin();
    } catch (err) {
      setAdminError(describeError(err));
    } finally {
      setHookBusy(false);
    }
  }

  async function submitApiKey(e: React.FormEvent) {
    e.preventDefault();
    if (!accessCode) return;
    if (!keyName.trim()) {
      setAdminError('请填写 API 密钥名称，便于后续识别');
      return;
    }
    setKeyBusy(true);
    setAdminError('');
    try {
      const created = await createApiKey(accessCode, keyName.trim());
      setNewKey(created);
      setKeyName('');
      void loadAdmin();
    } catch (err) {
      setAdminError(describeError(err));
    } finally {
      setKeyBusy(false);
    }
  }

  async function confirmDeleteWebhook() {
    if (!accessCode || !pendingWebhook) return;
    setDeleteBusy(true);
    setAdminError('');
    try {
      await deleteWebhook(accessCode, pendingWebhook.id);
      setPendingWebhook(null);
      await loadAdmin();
    } catch (err) {
      setAdminError(describeError(err));
    } finally {
      setDeleteBusy(false);
    }
  }

  async function confirmDeleteApiKey() {
    if (!accessCode || !pendingApiKey) return;
    setDeleteBusy(true);
    setAdminError('');
    try {
      await deleteApiKey(accessCode, pendingApiKey.id);
      setPendingApiKey(null);
      await loadAdmin();
    } catch (err) {
      setAdminError(describeError(err));
    } finally {
      setDeleteBusy(false);
    }
  }

  const healthTone = health?.status === 'ok' ? 'ok' : health?.status === 'degraded' ? 'warn' : 'danger';
  const healthLabel = health?.status === 'ok' ? '正常' : health?.status === 'degraded' ? '降级' : '异常';
  const visibleSections = GUIDE_SECTIONS.filter((item) => !item.adminOnly || user?.role === 'admin');

  return (
    <div className="page-shell">
      <PageHeader title="系统管理" description="监控服务状态、查看用量，并管理开放 API 与事件订阅。" icon={<Settings2 aria-hidden="true" className="h-6 w-6" />} />
      <ErrorText>{adminError}</ErrorText>
      <div className="flex max-w-full gap-1 overflow-x-auto rounded-2xl border border-line/80 bg-panel p-1.5 shadow-sm sm:w-fit" role="tablist" aria-label="系统管理分类">
        {visibleSections.map((item, index) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`guide-tab-${item.id}`}
            aria-selected={section === item.id}
            aria-controls={`guide-panel-${item.id}`}
            tabIndex={section === item.id ? 0 : -1}
            className={`min-h-11 shrink-0 cursor-pointer rounded-xl px-4 text-sm font-semibold outline-none transition focus-visible:ring-2 focus-visible:ring-focus ${section === item.id ? 'bg-confirm/10 text-link shadow-sm' : 'text-ink-dim hover:bg-panel-2/60 hover:text-ink'}`}
            onClick={() => setSection(item.id)}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
              event.preventDefault();
              const direction = event.key === 'ArrowRight' ? 1 : -1;
              const next = visibleSections[(index + direction + visibleSections.length) % visibleSections.length];
              setSection(next.id);
              document.getElementById(`guide-tab-${next.id}`)?.focus();
            }}
          >{item.label}</button>
        ))}
      </div>
      <div role="tabpanel" id={`guide-panel-${section}`} aria-labelledby={`guide-tab-${section}`} className="contents">
      {/* ---------------------------------------------------------- health */}
      {section === 'overview' ? <Panel
        title="系统状态"
        actions={
          <>
            {health ? <Badge tone={healthTone}>{healthLabel}</Badge> : null}
            {health ? <span className="text-xs text-ink-faint">版本 {health.version}</span> : null}
            <Button
              variant="ghost"
              size="xs"
              icon={<RefreshCw className="h-3 w-3" />}
              busy={healthLoading}
              onClick={() => void loadHealth()}
            >
              刷新
            </Button>
          </>
        }
        bodyClassName="overflow-x-auto"
      >
        {healthError ? (
          <ErrorText>{healthError}</ErrorText>
        ) : !health ? (
          <Loading label="正在检测服务状态…" />
        ) : (
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>检查项</th>
                <th className={thClass}>结果</th>
                <th className={thClass}>详情</th>
                <th className={thClass}>耗时</th>
              </tr>
            </thead>
            <tbody>
              {health.checks.map((check) => (
                <tr key={check.name} className="hover:bg-panel-2/60">
                  <td className={`${tdClass} font-mono`}>{check.name}</td>
                  <td className={tdClass}>
                    <Badge tone={check.ok ? 'ok' : 'danger'}>{check.ok ? '正常' : '失败'}</Badge>
                  </td>
                  <td className={`${tdClass} max-w-96 truncate`} title={check.detail}>
                    {check.detail || '—'}
                  </td>
                  <td className={tdClass}>
                    {check.latency_ms === undefined ? '—' : `${Math.round(check.latency_ms)} ms`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel> : null}

      {section === 'overview' || section === 'integrations' ? <div className="grid gap-4">
        {/* ------------------------------------------------- open api doc */}
        {section === 'integrations' ? <Panel title="开放 API 接入说明">
          <div className="flex flex-col gap-3 text-sm leading-6 text-ink-dim">
            <p>
              集成方使用 HMAC-SHA256 签名调用开放接口（网页端不使用该方式）。每个请求需携带以下请求头：
            </p>
            <ul className="list-inside list-disc space-y-0.5">
              <li>
                <code className="text-ink">X-Api-Key</code>：API 密钥的 key 字段
              </li>
              <li>
                <code className="text-ink">X-Timestamp</code>：Unix 秒级时间戳，与服务器偏差需在 300 秒内
              </li>
              <li>
                <code className="text-ink">X-Nonce</code>：随机字符串，用于防重放
              </li>
              <li>
                <code className="text-ink">X-Signature</code>：签名值，见下方算法
              </li>
            </ul>
            <p>签名串（各段以换行符连接，PATH 不含查询串，QUERY 为原始查询串、无查询串时为空，raw_body 为请求体原始字节）：</p>
            <pre className="overflow-x-auto rounded-xl border border-line/70 bg-panel-2/45 p-3 font-mono text-xs leading-5 text-ink">
              {SIGNING_STRING}
            </pre>
            <p>
              签名算法：<code className="text-ink">X-Signature = hex(HMAC-SHA256(secret, {t('签名串')}))</code>
              ，其中 secret 为创建 API 密钥时一次性返回的 secret。服务端以相同算法重算并做常量时间比对。
            </p>
            <p>curl 示例（KEY / SECRET 为占位变量）：</p>
            <pre className="overflow-x-auto rounded-xl border border-line/70 bg-panel-2/45 p-3 font-mono text-xs leading-5 text-ink">
              {[
                'TS=$(date +%s); NONCE=$(head -c 8 /dev/urandom | xxd -p)',
                'BODY=\'{"title":"Weekly review","host_name":"Zhang San"}\'',
                'BODY_HASH=$(printf %s "$BODY" | sha256sum | cut -d" " -f1)',
                'SIGN_STRING="POST\\n/api/v1/meetings\\n\\n$TS\\n$NONCE\\n$BODY_HASH"',
                'SIG=$(printf %b "$SIGN_STRING" | openssl dgst -sha256 -hmac "$SECRET" -hex | awk \'{print $2}\')',
                'curl -X POST https://<host>/api/v1/meetings \\',
                '  -H "Content-Type: application/json" -H "X-Api-Key: $KEY" \\',
                '  -H "X-Timestamp: $TS" -H "X-Nonce: $NONCE" -H "X-Signature: $SIG" \\',
                '  -d "$BODY"',
              ].join('\n')}
            </pre>
            <p>
              错误响应统一为 <code className="text-ink">{'{"error":{"code":"...","message":"..."}}'}</code>
              {t('。完整接口定义见')}{' '}
              <a href="/api/docs" target="_blank" rel="noreferrer" className="text-link hover:underline">
                /api/docs
              </a>
              。
            </p>
          </div>
        </Panel> : null}

        {/* ------------------------------------------------ tenant + usage */}
        {section === 'overview' ? <div className="grid gap-4 xl:grid-cols-2">
          <Panel
            title="租户信息"
            actions={
              accessCode ? (
                <Button variant="ghost" size="xs" busy={adminLoading} onClick={() => void loadAdmin()}>
                  刷新
                </Button>
              ) : (
                <Button variant="warn" size="xs" onClick={() => setDialogOpen(true)}>
                  立即登录
                </Button>
              )
            }
          >
            {!accessCode ? (
              <EmptyHint>登录后可查看租户与用量；Webhook、API 密钥和用户管理仅管理员可用。</EmptyHint>
            ) : !tenant ? (
              <Loading />
            ) : (
              <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs sm:grid-cols-4">
                <div>
                  <div className="text-xs text-ink-faint">名称</div>
                  <div className="truncate text-ink">{tenant.name}</div>
                </div>
                <div>
                  <div className="text-xs text-ink-faint">标识</div>
                  <div className="truncate font-mono text-ink">{tenant.slug}</div>
                </div>
                <div>
                  <div className="text-xs text-ink-faint">ID</div>
                  <div className="truncate font-mono text-ink" title={tenant.id}>
                    {tenant.id}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-ink-faint">创建时间</div>
                  <div className="truncate text-ink">{formatDateTime(tenant.created_at)}</div>
                </div>
              </div>
            )}
          </Panel>

          <Panel title="用量统计">
            {!accessCode ? (
              <EmptyHint>需要登录</EmptyHint>
            ) : (
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-end gap-2">
                  <Field label="开始日期" className="w-32">
                    <input type="date" className={inputClass} value={from} onChange={(e) => setFrom(e.target.value)} />
                  </Field>
                  <Field label="结束日期" className="w-32">
                    <input type="date" className={inputClass} value={to} onChange={(e) => setTo(e.target.value)} />
                  </Field>
                  <Button variant="subtle" size="md" busy={adminLoading} onClick={() => void loadAdmin()}>
                    查询
                  </Button>
                </div>
                {usage ? (
                  <>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
                      <div className="min-w-0">
                        <div className="text-xs text-ink-faint">参会人分钟</div>
                        <div className="mt-1 text-xl font-bold tracking-[-0.02em] text-ink">{formatNumber(usage.participant_minutes)}</div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs text-ink-faint">录制秒数</div>
                        <div className="mt-1 text-xl font-bold tracking-[-0.02em] text-ink">{formatNumber(usage.recording_seconds)}</div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs text-ink-faint">存储占用</div>
                        <div className="mt-1 text-xl font-bold tracking-[-0.02em] text-ink">{formatBytes(usage.storage_bytes)}</div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs text-ink-faint">会议数</div>
                        <div className="mt-1 text-xl font-bold tracking-[-0.02em] text-ink">{formatNumber(usage.meetings_count)}</div>
                      </div>
                    </div>
                    {usage.series?.length ? (
                      <div className="max-h-40 overflow-auto">
                        <table className={tableClass}>
                          <thead>
                            <tr>
                              <th className={thClass}>日期</th>
                              <th className={thClass}>参会人分钟</th>
                              <th className={thClass}>录制秒数</th>
                            </tr>
                          </thead>
                          <tbody>
                            {usage.series.map((point) => (
                              <tr key={point.date}>
                                <td className={`${tdClass} font-mono`}>{point.date}</td>
                                <td className={tdClass}>{formatNumber(point.participant_minutes)}</td>
                                <td className={tdClass}>{formatNumber(point.recording_seconds)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <EmptyHint>所选区间内无数据</EmptyHint>
                    )}
                  </>
                ) : (
                  <Loading />
                )}
              </div>
            )}
          </Panel>
        </div> : null}
      </div> : null}

      {section === 'users' && accessCode && user?.role === 'admin' ? <UserManagement token={accessCode} currentUser={user} /> : null}

      {section === 'integrations' ? <div className="grid gap-4 lg:grid-cols-2">
        {/* -------------------------------------------------------- webhooks */}
        <Panel title="Webhook 订阅" bodyClassName="overflow-x-auto">
          <div className="flex flex-col gap-2">
            <div className="grid gap-1 sm:grid-cols-2">
              {WEBHOOK_EVENTS.map((evt) => (
                <div key={evt.name} className="flex items-center gap-1.5 text-xs">
                  <span className="font-mono text-ink">{evt.name}</span>
                  <span className="text-ink-faint">{evt.desc}</span>
                </div>
              ))}
            </div>
            <p className="text-xs leading-relaxed text-ink-faint">
              回调请求头：<code className="text-ink-dim">X-Webhook-Event</code>、
              <code className="text-ink-dim">X-Webhook-Timestamp</code>、
              <code className="text-ink-dim">X-Webhook-Delivery</code>，
              <code className="text-ink-dim">
                X-Webhook-Signature = &quot;sha256=&quot; + hex(HMAC-SHA256(secret, timestamp + &quot;.&quot; + {t('原始请求体')}))
              </code>
              。失败后按指数退避重试，最多 5 次。
            </p>

            {accessCode && user?.role === 'admin' ? (
              <>
                <form className="flex flex-col gap-2 border-t border-line pt-2" onSubmit={submitWebhook}>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <Field label="回调地址" className="sm:col-span-2">
                      <input
                        className={inputClass}
                        type="url"
                        value={hookUrl}
                        placeholder="https://example.com/webhook"
                        onChange={(e) => setHookUrl(e.target.value)}
                      />
                    </Field>
                    <Field label="签名密钥" hint="可选">
                      <PasswordInput
                        value={hookSecret}
                        autoComplete="off"
                        placeholder="留空则自动生成"
                        onChange={(e) => setHookSecret(e.target.value)}
                      />
                    </Field>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {WEBHOOK_EVENTS.map((evt) => {
                      const checked = hookEvents.includes(evt.name);
                      return (
                        <button
                          key={evt.name}
                          type="button"
                          aria-pressed={checked}
                          aria-label={`${checked ? '取消订阅' : '订阅'} ${evt.name}`}
                          onClick={() =>
                            setHookEvents((prev) =>
                              prev.includes(evt.name) ? prev.filter((n) => n !== evt.name) : [...prev, evt.name],
                            )
                          }
                          className={`min-h-9 cursor-pointer rounded-lg border px-3 py-1.5 font-mono text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-focus ${
                            checked
                              ? 'border-confirm/50 bg-confirm/10 font-semibold text-link shadow-sm'
                              : 'border-line bg-panel-2 text-ink-dim hover:text-ink'
                          }`}
                        >
                          {evt.name}
                        </button>
                      );
                    })}
                  </div>
                  <div>
                    <Button
                      type="submit"
                      variant="confirm"
                      busy={hookBusy}
                      icon={<Webhook className="h-3 w-3" />}
                    >
                      添加订阅
                    </Button>
                  </div>
                </form>

                {webhooks.length === 0 ? (
                  <EmptyHint>暂无订阅</EmptyHint>
                ) : (
                  <table className={tableClass}>
                    <thead>
                      <tr>
                        <th className={thClass}>地址</th>
                        <th className={thClass}>事件</th>
                        <th className={thClass}>状态</th>
                        <th className={thClass}>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {webhooks.map((hook) => (
                        <tr key={hook.id}>
                          <td className={`${tdClass} max-w-56 truncate`} title={hook.url}>
                            {hook.url}
                          </td>
                          <td className={`${tdClass} max-w-56 truncate font-mono text-xs`} title={hook.events.join(', ')}>
                            {hook.events.join(', ')}
                          </td>
                          <td className={tdClass}>
                            <Badge tone={hook.active ? 'ok' : 'muted'}>{hook.active ? '启用' : '停用'}</Badge>
                          </td>
                          <td className={tdClass}>
                            <Button
                              variant="danger"
                              size="xs"
                              icon={<Trash2 className="h-3 w-3" />}
                              onClick={() => setPendingWebhook(hook)}
                            >
                              删除
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            ) : <EmptyHint>Webhook 管理仅管理员可用</EmptyHint>}
          </div>
        </Panel>

        {/* -------------------------------------------------------- api keys */}
        <Panel title="API 密钥" bodyClassName="overflow-x-auto">
          {!accessCode || user?.role !== 'admin' ? (
            <EmptyHint>API 密钥管理仅管理员可用</EmptyHint>
          ) : (
            <div className="flex flex-col gap-2">
              <form className="flex items-end gap-2" onSubmit={submitApiKey}>
                <Field label="密钥名称" className="flex-1">
                  <input
                    className={inputClass}
                    value={keyName}
                    placeholder="例如：OA 系统集成"
                    onChange={(e) => setKeyName(e.target.value)}
                  />
                </Field>
                <Button type="submit" variant="confirm" size="md" busy={keyBusy} icon={<Plus className="h-3 w-3" />}>
                  创建密钥
                </Button>
              </form>

              {newKey ? (
                <div className="flex flex-col gap-2 rounded-xl border border-warn/40 bg-warn/10 p-3">
                  <div className="flex items-center gap-2">
                    <KeyRound className="h-3 w-3 text-warn-ink" />
                    <span className="text-xs text-ink">密钥已创建，secret 仅显示一次，请立即保存。</span>
                    <Button variant="ghost" size="xs" className="ml-auto" onClick={() => setNewKey(null)}>
                      关闭
                    </Button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="w-14 text-xs text-ink-dim">key</span>
                    <code className="min-w-0 flex-1 truncate rounded border border-line bg-bg px-2 py-0.5 font-mono text-xs text-ink">
                      {newKey.key}
                    </code>
                    <CopyButton value={newKey.key} />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="w-14 text-xs text-ink-dim">secret</span>
                    <code className="min-w-0 flex-1 truncate rounded border border-line bg-bg px-2 py-0.5 font-mono text-xs text-ink">
                      {newKey.secret}
                    </code>
                    <CopyButton value={newKey.secret} />
                  </div>
                </div>
              ) : null}

              {apiKeys.length === 0 ? (
                <EmptyHint>暂无密钥</EmptyHint>
              ) : (
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th className={thClass}>名称</th>
                      <th className={thClass}>key</th>
                      <th className={thClass}>创建时间</th>
                      <th className={thClass}>最近使用</th>
                      <th className={thClass}>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {apiKeys.map((key) => (
                      <tr key={key.id}>
                        <td className={tdClass}>{key.name}</td>
                        <td className={`${tdClass} max-w-40 truncate font-mono text-xs`} title={key.key}>
                          {key.key}
                        </td>
                        <td className={tdClass}>{formatDateTime(key.created_at)}</td>
                        <td className={tdClass}>{formatDateTime(key.last_used_at)}</td>
                        <td className={tdClass}>
                          <Button
                            variant="danger"
                            size="xs"
                            icon={<Trash2 className="h-3 w-3" />}
                            onClick={() => setPendingApiKey(key)}
                          >
                            删除
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </Panel>
      </div> : null}

      {section === 'integrations' ? <Panel title="相关链接">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <a
            href="/api/docs"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-link hover:underline"
          >
            OpenAPI 文档 /api/docs
            <ExternalLink className="h-3 w-3" />
          </a>
          <a href="/recorder/" target="_blank" rel="noreferrer" className="text-link hover:underline">
            录制模板页 /recorder/
          </a>
          <span className="text-xs text-ink-faint">
            录制模板仅在 LiveKit Egress 容器内使用，需携带 url / token / layout 查询参数。
          </span>
        </div>
      </Panel> : null}

      {section === 'ai' && accessCode && user?.role === 'admin' ? <AIModelManagement token={accessCode} /> : null}
      {section === 'audit' && accessCode && user?.role === 'admin' ? <AuditManagement token={accessCode} /> : null}
      {section === 'brand' ? <BrandSettings /> : null}
      {section === 'settings' ? <SystemMediaSettings /> : null}
      </div>

      <ConfirmDialog
        open={Boolean(pendingWebhook)}
        title="删除 Webhook 订阅？"
        message={pendingWebhook ? `删除后将不再向 ${pendingWebhook.url} 推送事件。` : ''}
        confirmText="删除订阅"
        variant="danger"
        busy={deleteBusy}
        onConfirm={() => void confirmDeleteWebhook()}
        onCancel={() => setPendingWebhook(null)}
      />
      <ConfirmDialog
        open={Boolean(pendingApiKey)}
        title="吊销 API 密钥？"
        message={pendingApiKey ? `密钥“${pendingApiKey.name}”将立即失效，使用它的集成可能无法继续调用接口。` : ''}
        confirmText="吊销密钥"
        variant="danger"
        busy={deleteBusy}
        onConfirm={() => void confirmDeleteApiKey()}
        onCancel={() => setPendingApiKey(null)}
      />
      <AuthDialog open={dialogOpen} onClose={() => setDialogOpen(false)} />
    </div>
  );
}
