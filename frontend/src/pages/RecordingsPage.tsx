import { Download, RefreshCw, Search, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { deleteRecording, getRecording, listRecordings } from '../api/endpoints';
import type { Recording } from '../api/types';
import { AccessCodeDialog, useAccessCode } from '../components/AccessCodeDialog';
import { usePageTitle } from '../components/PageTitle';
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyHint,
  ErrorText,
  Field,
  Loading,
  Panel,
  inputClass,
  tableClass,
  tdClass,
  thClass,
} from '../components/ui';
import { describeError } from '../lib/errors';
import { formatBytes, formatDateTime, formatDuration } from '../lib/format';
import { recordingStatusMeta } from '../lib/status';
import { getDefaultHostToken, resolveHostToken, setDefaultHostToken } from '../lib/storage';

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
  const accessCode = useAccessCode();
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
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Recording | null>(null);

  const load = useCallback(
    async (nextCursorValue: string | null) => {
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
      } catch (err) {
        setError(describeError(err));
        setItems([]);
        setNextCursor(null);
      } finally {
        setLoading(false);
      }
    },
    [accessCode, meetingCode, status],
  );

  useEffect(() => {
    setStack([]);
    void load(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when filters/access code change
  }, [accessCode]);

  function applyFilters(e: React.FormEvent) {
    e.preventDefault();
    setStack([]);
    void load(null);
  }

  function goNext() {
    if (!nextCursor) return;
    setStack((prev) => [...prev, cursor]);
    void load(nextCursor);
  }

  function goPrev() {
    if (stack.length === 0) return;
    const previous = stack[stack.length - 1];
    setStack((prev) => prev.slice(0, -1));
    void load(previous);
  }

  async function handleDownload(rec: Recording) {
    const token = resolveHostToken(rec.meeting_code);
    if (!token) {
      setActionError('下载需要该会议的主持人令牌，请在上方填写后重试');
      return;
    }
    setBusyId(rec.id);
    setActionError('');
    try {
      const detail = await getRecording(rec.id, token);
      if (!detail.download_url) {
        setActionError('该录制暂无可下载文件（可能仍在进行中）');
        return;
      }
      window.open(detail.download_url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setActionError(describeError(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete() {
    const rec = pendingDelete;
    if (!rec) return;
    const token = resolveHostToken(rec.meeting_code);
    if (!token) {
      setActionError('删除需要该会议的主持人令牌，请在上方填写后重试');
      setPendingDelete(null);
      return;
    }
    setBusyId(rec.id);
    setActionError('');
    try {
      await deleteRecording(rec.id, token);
      setPendingDelete(null);
      void load(cursor);
    } catch (err) {
      setActionError(describeError(err));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="flex flex-col gap-2 p-2">
      <Panel title="筛选">
        <form className="flex flex-wrap items-end gap-2" onSubmit={applyFilters}>
          <Field label="会议号" className="w-32">
            <input
              className={`${inputClass} font-mono tracking-wider`}
              value={meetingCode}
              inputMode="numeric"
              maxLength={9}
              placeholder="9 位数字"
              onChange={(e) => setMeetingCode(e.target.value.replace(/[^\d]/g, ''))}
            />
          </Field>
          <Field label="状态" className="w-28">
            <select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value)}>
              {STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value} className="bg-panel">
                  {opt.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="主持人令牌" hint="下载/删除需要" className="w-56">
            <input
              className={inputClass}
              value={hostToken}
              placeholder="创建会议时返回的 host_token"
              onChange={(e) => {
                setHostToken(e.target.value);
                setDefaultHostToken(e.target.value);
              }}
            />
          </Field>
          <Button type="submit" variant="confirm" size="md" icon={<Search className="h-3.5 w-3.5" />}>
            查询
          </Button>
          <Button
            variant="subtle"
            size="md"
            icon={<RefreshCw className="h-3.5 w-3.5" />}
            busy={loading}
            onClick={() => void load(cursor)}
          >
            刷新
          </Button>
          <span className="text-[11px] text-ink-faint">
            共 {items.length} 条{nextCursor ? '，还有更多' : ''}
          </span>
        </form>
        <ErrorText>{error || actionError}</ErrorText>
      </Panel>

      <Panel title="录制列表" bodyClassName="overflow-x-auto">
        {!accessCode ? (
          <EmptyHint>
            查看录制列表需要内部访问码。
            <Button variant="warn" size="xs" className="ml-2" onClick={() => setDialogOpen(true)}>
              设置访问码
            </Button>
          </EmptyHint>
        ) : loading && items.length === 0 ? (
          <Loading />
        ) : items.length === 0 ? (
          <EmptyHint>没有符合条件的录制</EmptyHint>
        ) : (
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>会议号</th>
                <th className={thClass}>状态</th>
                <th className={thClass}>开始时间</th>
                <th className={thClass}>时长</th>
                <th className={thClass}>大小</th>
                <th className={thClass}>布局</th>
                <th className={thClass}>错误信息</th>
                <th className={thClass}>操作</th>
              </tr>
            </thead>
            <tbody>
              {items.map((rec) => {
                const meta = recordingStatusMeta(rec.status);
                const busy = busyId === rec.id;
                return (
                  <tr key={rec.id} className="hover:bg-panel-2/60">
                    <td className={`${tdClass} font-mono tracking-wider`}>{rec.meeting_code}</td>
                    <td className={tdClass}>
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                    </td>
                    <td className={tdClass}>{formatDateTime(rec.started_at)}</td>
                    <td className={tdClass}>{formatDuration(rec.duration_sec)}</td>
                    <td className={tdClass}>{formatBytes(rec.size_bytes)}</td>
                    <td className={tdClass}>{rec.layout}</td>
                    <td className={`${tdClass} max-w-64 truncate text-danger`} title={rec.error ?? ''}>
                      {rec.error ?? '—'}
                    </td>
                    <td className={tdClass}>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="go"
                          size="xs"
                          icon={<Download className="h-3 w-3" />}
                          busy={busy}
                          disabled={rec.status !== 'completed'}
                          title={rec.status === 'completed' ? '下载录制文件' : '仅已完成的录制可下载'}
                          onClick={() => void handleDownload(rec)}
                        >
                          下载
                        </Button>
                        <Button
                          variant="danger"
                          size="xs"
                          icon={<Trash2 className="h-3 w-3" />}
                          busy={busy}
                          onClick={() => setPendingDelete(rec)}
                        >
                          删除
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        <div className="flex items-center justify-end gap-1 border-t border-line px-2 py-1">
          <Button variant="subtle" size="xs" disabled={stack.length === 0 || loading} onClick={goPrev}>
            上一页
          </Button>
          <Button variant="subtle" size="xs" disabled={!nextCursor || loading} onClick={goNext}>
            下一页
          </Button>
        </div>
      </Panel>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="删除录制"
        message={
          pendingDelete
            ? `确认删除会议 ${pendingDelete.meeting_code} 于 ${formatDateTime(pendingDelete.started_at)} 的录制？该操作不可恢复。`
            : ''
        }
        confirmText="删除"
        variant="danger"
        busy={Boolean(pendingDelete && busyId === pendingDelete.id)}
        onConfirm={() => void handleDelete()}
        onCancel={() => setPendingDelete(null)}
      />

      <AccessCodeDialog open={dialogOpen} onClose={() => setDialogOpen(false)} />
    </div>
  );
}
