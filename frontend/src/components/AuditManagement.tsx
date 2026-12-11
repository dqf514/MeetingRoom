import { Download, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { exportAuditLogs, listAuditLogs } from '../api/endpoints';
import type { AuditLog } from '../api/types';
import { describeError } from '../lib/errors';
import { formatDateTime, todayISO } from '../lib/format';
import { Badge, Button, EmptyHint, ErrorText, Field, Panel, inputClass, tableClass, tdClass, thClass } from './ui';
import { useI18n } from '../i18n/I18nProvider';

const ROLE_LABELS: Record<string, string> = { admin: '管理员', operator: '用户', system: '系统', anonymous: '匿名', integration: '集成', host: '主持人' };

export function AuditManagement({ token }: { token: string }) {
  const { t } = useI18n();
  const [items, setItems] = useState<AuditLog[]>([]);
  const [action, setAction] = useState('');
  const [actor, setActor] = useState('');
  const [from, setFrom] = useState(() => todayISO(-7));
  const [to, setTo] = useState(() => todayISO());
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [stack, setStack] = useState<(string | null)[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (next: string | null = null) => {
    setLoading(true);
    setError('');
    try {
      const page = await listAuditLogs(token, { action: action.trim(), actor: actor.trim(), from, to, limit: 30, cursor: next });
      setItems(page.items);
      setNextCursor(page.next_cursor);
      setCursor(next);
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setLoading(false);
    }
  }, [token, action, actor, from, to]);

  useEffect(() => {
    void load();
  }, [token]);

  async function download() {
    setExporting(true);
    setError('');
    try {
      const blob = await exportAuditLogs(token, { action: action.trim(), actor: actor.trim(), from, to });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `MeetingRoom-审计日志-${todayISO()}.csv`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <Panel title={<span className="inline-flex items-center gap-2"><ShieldCheck aria-hidden="true" className="h-5 w-5 text-link" />审计日志</span>} description="记录登录、会议、用户、设置与集成变更；不保存密码、密钥或请求正文" actions={<div className="flex gap-2"><Button variant="ghost" size="sm" icon={<RefreshCw aria-hidden="true" className="h-4 w-4" />} busy={loading} onClick={() => void load(cursor)}>刷新</Button><Button variant="subtle" size="sm" icon={<Download aria-hidden="true" className="h-4 w-4" />} busy={exporting} onClick={() => void download()}>导出 CSV</Button></div>} bodyClassName="p-0">
        <form className="grid items-end gap-3 border-b border-line p-4 sm:grid-cols-2 xl:grid-cols-[minmax(180px,1fr)_minmax(160px,1fr)_150px_150px_auto]" onSubmit={(event) => { event.preventDefault(); setStack([]); void load(); }}>
          <Field label="操作或资源"><input className={inputClass} value={action} placeholder="例如 meetings 或 settings" onChange={(event) => setAction(event.target.value)} /></Field>
          <Field label="操作人"><input className={inputClass} value={actor} placeholder="姓名" onChange={(event) => setActor(event.target.value)} /></Field>
          <Field label="开始日期"><input className={inputClass} type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></Field>
          <Field label="结束日期"><input className={inputClass} type="date" value={to} onChange={(event) => setTo(event.target.value)} /></Field>
          <Button type="submit" variant="confirm" icon={<Search aria-hidden="true" className="h-4 w-4" />} busy={loading}>查询</Button>
        </form>
        {error ? <div className="p-4"><ErrorText>{error}</ErrorText></div> : null}
        {!items.length && !loading ? <EmptyHint>所选条件下暂无审计记录</EmptyHint> : <div className="overflow-x-auto"><table className={tableClass}><thead><tr><th className={thClass}>时间</th><th className={thClass}>操作人</th><th className={thClass}>操作</th><th className={thClass}>资源</th><th className={thClass}>结果</th><th className={thClass}>IP 地址</th></tr></thead><tbody>{items.map((item) => {
          const status = item.detail.status_code;
          const success = status === undefined || status < 400;
          return <tr key={item.id}><td className={`${tdClass} whitespace-nowrap text-ink-dim`}>{formatDateTime(item.created_at)}</td><td className={tdClass}><div className="font-medium text-ink">{item.actor_name}</div><div className="mt-1 text-xs text-ink-faint">{ROLE_LABELS[item.actor_role] ?? item.actor_role}</div></td><td className={`${tdClass} max-w-md break-all font-mono text-xs`}>{item.action}</td><td className={tdClass}><div>{item.target_type || '—'}</div><div className="mt-1 font-mono text-xs text-ink-faint">{item.target_id || '—'}</div></td><td className={tdClass}><Badge tone={success ? 'ok' : 'danger'}>{status ?? '已记录'}</Badge></td><td className={`${tdClass} font-mono text-xs text-ink-dim`}>{item.ip_address || '—'}</td></tr>;
        })}</tbody></table></div>}
      </Panel>
      <div className="flex items-center justify-between text-xs text-ink-faint"><span>{t('第 {page} 页', { page: stack.length + 1 })}</span><div className="flex gap-2"><Button variant="subtle" size="xs" disabled={!stack.length || loading} onClick={() => { const previous = stack[stack.length - 1]; setStack((current) => current.slice(0, -1)); void load(previous); }}>上一页</Button><Button variant="subtle" size="xs" disabled={!nextCursor || loading} onClick={() => { setStack((current) => [...current, cursor]); void load(nextCursor); }}>下一页</Button></div></div>
    </>
  );
}
