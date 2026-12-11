import { Eye, FileVideo, FilterX, KeyRound, RefreshCw, Search } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { listRecordings } from '../api/endpoints';
import type { Recording } from '../api/types';
import { AuthDialog } from '../components/AuthDialog';
import { useAuth } from '../components/AuthProvider';
import { PageHeader } from '../components/PageHeader';
import { usePageTitle } from '../components/PageTitle';
import {
  Badge,
  Button,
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
import { formatBytes, formatDateTime, formatDuration, isMeetingCode } from '../lib/format';
import { recordingStatusMeta } from '../lib/status';
import { getDefaultHostToken, resolveHostToken, setDefaultHostToken } from '../lib/storage';
import { useI18n } from '../i18n/I18nProvider';

const PAGE_SIZE = 20;
const STATUS_OPTIONS = [
  { value: '', label: '全部状态' },
  { value: 'starting', label: '启动中' },
  { value: 'active', label: '录制中' },
  { value: 'completed', label: '已完成' },
  { value: 'failed', label: '失败' },
  { value: 'aborted', label: '已中止' },
];

export default function RecordingsPage() {
  usePageTitle('录制管理');
  const { token: accessCode } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const successMessage = (location.state as { message?: string } | null)?.message ?? '';
  const [dialogOpen, setDialogOpen] = useState(false);
  const [meetingCode, setMeetingCode] = useState('');
  const [status, setStatus] = useState('');
  const [hostToken, setHostToken] = useState(() => getDefaultHostToken());
  const [items, setItems] = useState<Recording[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [stack, setStack] = useState<(string | null)[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');

  const load = useCallback(async (nextCursorValue: string | null) => {
    if (!accessCode) {
      setItems([]);
      setNextCursor(null);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const page = await listRecordings(accessCode, {
        meeting_code: meetingCode.trim() || undefined,
        status: status || undefined,
        limit: PAGE_SIZE,
        cursor: nextCursorValue ?? undefined,
      });
      setItems(page.items ?? []);
      setNextCursor(page.next_cursor ?? null);
      setCursor(nextCursorValue);
    } catch (requestError) {
      setError(describeError(requestError));
      setItems([]);
      setNextCursor(null);
    } finally {
      setLoading(false);
    }
  }, [accessCode, meetingCode, status]);

  useEffect(() => {
    setStack([]);
    void load(null);
    // Filters are applied explicitly by the search form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessCode]);

  useEffect(() => {
    if (!items.some((item) => item.status === 'starting' || item.status === 'active')) return;
    const timer = window.setInterval(() => void load(cursor), 15000);
    return () => window.clearInterval(timer);
  }, [cursor, items, load]);

  function applyFilters(event: React.FormEvent) {
    event.preventDefault();
    const code = meetingCode.trim();
    if (code && !isMeetingCode(code)) {
      setError('会议号应为 9 位数字，或留空查询全部录制');
      return;
    }
    setActionError('');
    setStack([]);
    void load(null);
  }

  function resetFilters() {
    setMeetingCode('');
    setStatus('');
    setStack([]);
    setError('');
    setActionError('');
    if (!accessCode) return;
    setLoading(true);
    void listRecordings(accessCode, { limit: PAGE_SIZE })
      .then((page) => {
        setItems(page.items ?? []);
        setNextCursor(page.next_cursor ?? null);
        setCursor(null);
      })
      .catch((requestError) => setError(describeError(requestError)))
      .finally(() => setLoading(false));
  }

  function goNext() {
    if (!nextCursor) return;
    setStack((previous) => [...previous, cursor]);
    void load(nextCursor);
  }

  function goPrevious() {
    if (stack.length === 0) return;
    const previous = stack[stack.length - 1];
    setStack((itemsStack) => itemsStack.slice(0, -1));
    void load(previous);
  }

  const actions = (recording: Recording) => (
    <Button
      variant="go"
      size="xs"
      icon={<Eye aria-hidden="true" className="h-4 w-4" />}
      title="查看录制详情与回放"
      onClick={() => navigate(`/recordings/${recording.id}`, { state: { hostToken: resolveHostToken(recording.meeting_code) } })}
    >查看</Button>
  );

  return (
    <div className="page-shell">
      {successMessage ? <p role="status" className="rounded-xl border border-go/30 bg-go/10 px-4 py-3 text-sm text-success">{successMessage}</p> : null}
      <PageHeader title="录制管理" description="查找和回放会议录制，进行中的录制每 15 秒自动更新。" icon={<FileVideo aria-hidden="true" className="h-6 w-6" />} />

      <Panel title="筛选与权限" description="管理员可直接查看，主持人也可使用对应会议的令牌" className="border-confirm/10">
        <form className="grid items-end gap-4 sm:grid-cols-2 xl:grid-cols-[180px_180px_minmax(240px,1fr)_auto]" onSubmit={applyFilters}>
          <Field label="会议号" hint="可选">
            <input className={`${inputClass} font-mono tracking-wider`} value={meetingCode} inputMode="numeric" maxLength={9} placeholder="9 位数字" onChange={(event) => setMeetingCode(event.target.value.replace(/[^\d]/g, ''))} />
          </Field>
          <Field label="录制状态">
            <select className={inputClass} value={status} onChange={(event) => setStatus(event.target.value)}>
              {STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value} className="bg-panel">{option.label}</option>)}
            </select>
          </Field>
          <Field label="默认主持人令牌" hint="仅保存在当前标签页">
            <PasswordInput autoComplete="off" value={hostToken} placeholder="创建会议时返回的 host_token" onChange={(event) => {
              setHostToken(event.target.value);
              setDefaultHostToken(event.target.value);
            }} />
          </Field>
          <div className="flex flex-wrap gap-2 sm:col-span-2 xl:col-span-1">
            <Button type="submit" variant="confirm" size="md" busy={loading} icon={<Search aria-hidden="true" className="h-4 w-4" />}>查询</Button>
            <Button variant="ghost" size="md" icon={<FilterX aria-hidden="true" className="h-4 w-4" />} onClick={resetFilters}>重置</Button>
          </div>
        </form>
        {error || actionError ? <div className="mt-4"><ErrorText>{error || actionError}</ErrorText></div> : null}
      </Panel>

      <Panel
        title="录制列表"
        description={loading ? t('正在更新…') : t('本页 {count} 条 · 第 {page} 页', { count: items.length, page: stack.length + 1 })}
        actions={<Button variant="ghost" size="xs" icon={<RefreshCw aria-hidden="true" className="h-4 w-4" />} busy={loading} onClick={() => void load(cursor)}>刷新</Button>}
        bodyClassName="p-0"
      >
        {!accessCode ? (
          <EmptyHint><div className="mx-auto flex max-w-md flex-col items-center gap-3"><KeyRound aria-hidden="true" className="h-6 w-6" /><span>查看录制列表需要登录管理账号。</span><Button variant="warn" onClick={() => setDialogOpen(true)}>立即登录</Button></div></EmptyHint>
        ) : loading && items.length === 0 ? (
          <Loading label="正在加载录制…" />
        ) : items.length === 0 ? (
          <EmptyHint><div className="flex flex-col items-center gap-2"><FileVideo aria-hidden="true" className="h-8 w-8 text-ink-faint" /><span>{error ? '录制列表加载失败，请处理后重试。' : '没有符合条件的录制。'}</span>{error ? <Button size="sm" onClick={() => void load(cursor)}>重新加载</Button> : null}</div></EmptyHint>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className={tableClass}>
                <thead><tr><th className={thClass}>会议号</th><th className={thClass}>状态</th><th className={thClass}>开始时间</th><th className={thClass}>时长</th><th className={thClass}>大小</th><th className={thClass}>布局</th><th className={thClass}>错误信息</th><th className={`${thClass} text-right`}>操作</th></tr></thead>
                <tbody>{items.map((recording) => {
                  const meta = recordingStatusMeta(recording.status);
                  return <tr key={recording.id} className="transition-colors hover:bg-panel-2/40">
                    <td className={`${tdClass} font-mono tracking-wider`}>{recording.meeting_code}</td>
                    <td className={tdClass}><Badge tone={meta.tone}>{meta.label}</Badge></td>
                    <td className={tdClass}>{formatDateTime(recording.started_at)}</td>
                    <td className={tdClass}>{formatDuration(recording.duration_sec)}</td>
                    <td className={tdClass}>{formatBytes(recording.size_bytes)}</td>
                    <td className={tdClass}>{recording.layout}</td>
                    <td className={`${tdClass} max-w-64 truncate text-danger-soft`} title={recording.error ?? ''}>{recording.error ?? '—'}</td>
                    <td className={tdClass}><div className="flex justify-end gap-2">{actions(recording)}</div></td>
                  </tr>;
                })}</tbody>
              </table>
            </div>
            <div className="divide-y divide-line/70 md:hidden">{items.map((recording) => {
              const meta = recordingStatusMeta(recording.status);
              return <article key={recording.id} className="p-4">
                <div className="flex items-center gap-3"><span className="font-mono text-sm tracking-wider text-ink">{recording.meeting_code}</span><Badge tone={meta.tone}>{meta.label}</Badge></div>
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                  <div><dt className="text-ink-faint">开始时间</dt><dd className="mt-0.5 text-ink-dim">{formatDateTime(recording.started_at)}</dd></div>
                  <div><dt className="text-ink-faint">时长 / 大小</dt><dd className="mt-0.5 text-ink-dim">{formatDuration(recording.duration_sec)} · {formatBytes(recording.size_bytes)}</dd></div>
                </dl>
                {recording.error ? <p className="mt-3 text-xs text-danger-soft">{recording.error}</p> : null}
                <div className="mt-4 flex gap-2">{actions(recording)}</div>
              </article>;
            })}</div>
          </>
        )}
        <div className="flex items-center justify-between border-t border-line/70 px-4 py-3 sm:px-5">
          <span className="text-xs text-ink-faint">{t('第 {page} 页', { page: stack.length + 1 })}{nextCursor ? t(' · 还有更多') : ''}</span>
          <div className="flex gap-2"><Button variant="subtle" size="xs" disabled={stack.length === 0 || loading} onClick={goPrevious}>上一页</Button><Button variant="subtle" size="xs" disabled={!nextCursor || loading} onClick={goNext}>下一页</Button></div>
        </div>
      </Panel>

      <AuthDialog open={dialogOpen} onClose={() => setDialogOpen(false)} />
    </div>
  );
}
