import { ArrowLeft, Download, FileText, FileVideo, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { downloadRecordingMinutes, getRecordingMinutes } from '../api/endpoints';
import type { RecordingMinutes } from '../api/types';
import { useAuth } from '../components/AuthProvider';
import { PageHeader } from '../components/PageHeader';
import { usePageTitle } from '../components/PageTitle';
import { Button, ErrorText, Loading, Panel } from '../components/ui';
import { describeError } from '../lib/errors';
import { formatDateTime, formatDuration } from '../lib/format';
import { getDefaultHostToken } from '../lib/storage';

const STAGE_LABELS: Record<string, string> = {
  queued: 'AI 总结已排队，等待后台处理',
  extracting: '正在提取并压缩录像音频',
  transcribing: '正在转录会议发言',
  analyzing: '正在生成 HTML 会议纪要',
};

export default function AISummaryPage() {
  usePageTitle('AI 会议纪要');
  const { id = '' } = useParams();
  const { token: accessCode } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const routeHostToken = (location.state as { hostToken?: string } | null)?.hostToken ?? '';
  const [minutes, setMinutes] = useState<RecordingMinutes | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setMinutes(await getRecordingMinutes(id, routeHostToken || getDefaultHostToken(), accessCode));
      setError('');
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setLoading(false);
    }
  }, [id, routeHostToken, accessCode]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (minutes?.ai_status !== 'processing') return;
    const timer = window.setInterval(() => void load(), 5000);
    return () => window.clearInterval(timer);
  }, [minutes?.ai_status, load]);

  async function download() {
    if (!minutes) return;
    setDownloading(true);
    setError('');
    try {
      const blob = await downloadRecordingMinutes(minutes.id, routeHostToken || getDefaultHostToken(), accessCode);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${minutes.meeting_code}-AI会议纪要.html`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setDownloading(false);
    }
  }

  if (loading && !minutes) return <div className="flex min-h-full items-center justify-center"><Loading label="正在加载 AI 会议纪要…" /></div>;

  return (
    <div className="page-shell">
      <Link to="/console/history" className="inline-flex min-h-11 w-fit items-center gap-2 text-sm text-link"><ArrowLeft aria-hidden="true" className="h-4 w-4" />返回会议历史</Link>
      <PageHeader
        title="AI 会议纪要"
        description={minutes ? `${minutes.meeting_title} · 会议号 ${minutes.meeting_code}` : '会议录制与活动内容整理'}
        icon={<Sparkles aria-hidden="true" className="h-6 w-6" />}
        actions={minutes?.summary_html ? <div className="flex flex-wrap gap-2"><Button variant="subtle" size="sm" icon={<FileVideo aria-hidden="true" className="h-4 w-4" />} onClick={() => navigate(`/recordings/${minutes.id}`, { state: { hostToken: routeHostToken } })}>查看录制</Button><Button variant="confirm" size="sm" busy={downloading} icon={<Download aria-hidden="true" className="h-4 w-4" />} onClick={() => void download()}>下载 HTML</Button></div> : null}
      />
      {error ? <ErrorText>{error}</ErrorText> : null}

      {minutes ? <>
        <dl className="grid gap-4 border-y border-line py-4 sm:grid-cols-3">
          <div><dt className="text-xs text-ink-faint">录制时间</dt><dd className="mt-1 text-sm font-medium text-ink">{formatDateTime(minutes.started_at)}</dd></div>
          <div><dt className="text-xs text-ink-faint">录制时长</dt><dd className="mt-1 text-sm font-medium text-ink">{formatDuration(minutes.duration_sec)}</dd></div>
          <div><dt className="text-xs text-ink-faint">参会人数</dt><dd className="mt-1 text-sm font-medium text-ink">{minutes.participant_count} 人</dd></div>
        </dl>

        {minutes.summary_html ? <Panel bodyClassName="px-5 py-7 sm:px-10 sm:py-9"><article className="ai-summary-content" dangerouslySetInnerHTML={{ __html: minutes.summary_html }} /><footer className="mt-9 border-t border-line pt-4 text-xs leading-5 text-ink-dim">由 AI 根据录制、聊天、协作活动和参会时间线生成，请人工复核发言人归属、结论与行动项。</footer></Panel> : (
          <Panel bodyClassName="flex min-h-72 flex-col items-center justify-center p-8 text-center">
            {minutes.ai_status === 'processing' ? <><Sparkles aria-hidden="true" className="h-9 w-9 animate-pulse text-link" /><h2 className="mt-5 text-lg font-semibold text-ink">{STAGE_LABELS[minutes.ai_stage] || 'AI 总结生成中'}</h2><p className="mt-2 max-w-md text-sm leading-6 text-ink-dim">后台正在处理，页面每 5 秒自动更新。你可以离开此页，稍后从历史会议重新打开。</p></> : <><FileText aria-hidden="true" className="h-9 w-9 text-ink-faint" /><h2 className="mt-5 text-lg font-semibold text-ink">{minutes.ai_status === 'failed' ? 'AI 总结生成失败' : 'AI 总结尚未生成'}</h2><p className="mt-2 max-w-xl break-words text-sm leading-6 text-ink-dim">{minutes.ai_error || '可前往录制详情手动生成，或检查 AI 自动处理设置。'}</p><Button className="mt-5" variant="confirm" onClick={() => navigate(`/recordings/${minutes.id}`, { state: { hostToken: routeHostToken } })}>{minutes.ai_status === 'failed' ? '前往重试' : '前往录制详情'}</Button></>}
          </Panel>
        )}

        {minutes.transcript ? <Panel bodyClassName="p-4 sm:p-5"><details><summary className="cursor-pointer text-sm font-semibold text-ink">查看带时间戳的语音转录</summary><pre className="mt-4 max-h-[32rem] overflow-auto whitespace-pre-wrap break-words font-sans text-sm leading-7 text-ink-dim">{minutes.transcript}</pre></details></Panel> : null}
      </> : <Panel><ErrorText>{error || '会议纪要不存在或无权查看'}</ErrorText></Panel>}
    </div>
  );
}
