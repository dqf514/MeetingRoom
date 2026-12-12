import { ArrowLeft, FileText, FileVideo, KeyRound, Sparkles, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { deleteRecording, generateRecordingAI, getRecording } from '../api/endpoints';
import type { Recording } from '../api/types';
import { AuthDialog } from '../components/AuthDialog';
import { useAuth } from '../components/AuthProvider';
import { PageHeader } from '../components/PageHeader';
import { usePageTitle } from '../components/PageTitle';
import { Badge, Button, ConfirmDialog, ErrorText, Loading, Panel } from '../components/ui';
import { describeError } from '../lib/errors';
import { formatBytes, formatDateTime, formatDuration } from '../lib/format';
import { recordingStatusMeta } from '../lib/status';
import { getDefaultHostToken, resolveHostToken } from '../lib/storage';

const AI_STAGE_LABELS: Record<string, string> = {
  queued: '等待处理',
  extracting: '正在提取并压缩录像音频',
  transcribing: '正在分段转录并恢复发言时间线',
  analyzing: '正在结合会议截图和参会人信息生成纪要',
};

export default function RecordingDetailPage() {
  usePageTitle('查看录制');
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { token: accessCode } = useAuth();
  const routeHostToken = (location.state as { hostToken?: string } | null)?.hostToken ?? '';
  const [recording, setRecording] = useState<Recording | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [generating, setGenerating] = useState(false);

  const load = useCallback(async (initial = false) => {
    if (!id) return;
    const hostToken = routeHostToken || getDefaultHostToken();
    if (!accessCode && !hostToken) {
      setError('查看录制需要登录管理账号或对应会议的主持人令牌');
      setLoading(false);
      return;
    }
    if (initial) setLoading(true);
    else setRefreshing(true);
    setError('');
    try {
      const next = await getRecording(id, hostToken, accessCode);
      setRecording((current) => current?.id === next.id && current.download_url && next.download_url ? { ...next, download_url: current.download_url } : next);
      setError('');
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      if (initial) setLoading(false);
      setRefreshing(false);
    }
  }, [id, accessCode, routeHostToken]);

  useEffect(() => {
    void load(true);
  }, [load]);

  useEffect(() => {
    if (recording?.ai_status !== 'processing') return;
    const timer = window.setInterval(() => void load(), 5000);
    return () => window.clearInterval(timer);
  }, [recording?.ai_status, load]);

  async function generateAI() {
    if (!recording) return;
    setGenerating(true);
    setError('');
    try {
      const hostToken = resolveHostToken(recording.meeting_code) || routeHostToken || getDefaultHostToken();
      await generateRecordingAI(recording.id, hostToken, accessCode);
      setRecording({ ...recording, ai_status: 'processing', ai_stage: 'queued', ai_error: null });
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setGenerating(false);
    }
  }

  async function remove() {
    if (!recording) return;
    setDeleting(true);
    setError('');
    try {
      const hostToken = resolveHostToken(recording.meeting_code) || routeHostToken || getDefaultHostToken();
      await deleteRecording(recording.id, hostToken, accessCode);
      navigate('/console/history', { replace: true, state: { message: '录制已从清单移除，原文件将在 90 天后自动永久清除。' } });
    } catch (requestError) {
      setError(describeError(requestError));
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  }

  if (loading) return <div className="flex min-h-full items-center justify-center"><Loading label="正在加载录制详情…" /></div>;

  if (!recording) {
    return (
      <div className="page-shell items-center justify-center py-12">
        <Panel className="w-full max-w-lg" bodyClassName="p-6 text-center sm:p-8">
          <FileVideo aria-hidden="true" className="mx-auto h-10 w-10 text-ink-faint" />
          <h1 className="mt-4 text-xl font-semibold text-ink">暂时无法查看录制</h1>
          <div className="mt-4 text-left"><ErrorText>{error || '录制不存在或已被移除'}</ErrorText></div>
          {!accessCode ? <Button variant="confirm" className="mt-5" icon={<KeyRound aria-hidden="true" className="h-4 w-4" />} onClick={() => setDialogOpen(true)}>登录管理账号</Button> : null}
          <Link to="/console/history" className="text-link mt-5 inline-flex min-h-11 items-center gap-2"><ArrowLeft aria-hidden="true" className="h-4 w-4" />返回会议历史</Link>
        </Panel>
        <AuthDialog open={dialogOpen} onClose={() => setDialogOpen(false)} />
      </div>
    );
  }

  const status = recordingStatusMeta(recording.status);
  const active = recording.status === 'starting' || recording.status === 'active';
  return (
    <div className="page-shell">
      <div className="flex flex-col gap-2">
        <Link to="/console/history" className="text-link inline-flex min-h-11 items-center gap-2 text-sm"><ArrowLeft aria-hidden="true" className="h-4 w-4" />返回会议历史</Link>
        <PageHeader title="会议录制" description={recording.meeting_code} icon={<FileVideo aria-hidden="true" className="h-6 w-6" />} actions={<Badge tone={status.tone}>{status.label}</Badge>} />
      </div>
      {error ? <ErrorText>{error}</ErrorText> : null}

      <Panel title="录制回放" description="使用安全临时链接播放，链接会在有效期后自动失效" bodyClassName="p-3 sm:p-5">
        {recording.download_url && recording.status === 'completed' ? (
          <video className="aspect-video max-h-[65vh] w-full rounded-xl border border-line/70 bg-black object-contain shadow-panel" controls preload="metadata" src={recording.download_url}>你的浏览器不支持视频播放，请使用最新版浏览器。</video>
        ) : (
          <div className="flex aspect-video max-h-[60vh] min-h-64 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-line bg-bg/50 p-6 text-center">
            <FileVideo aria-hidden="true" className="h-10 w-10 text-ink-faint" />
            <p className="font-medium text-ink">{active ? '录制仍在进行中' : '当前没有可播放的文件'}</p>
            <p className="max-w-md text-sm leading-6 text-ink-dim">{active ? '录制完成并生成文件后即可在这里回放。' : recording.error || '文件尚未生成或暂时不可用，请稍后刷新。'}</p>
            <Button variant="subtle" busy={refreshing} onClick={() => void load()}>刷新状态</Button>
          </div>
        )}
      </Panel>

      <Panel title="录制信息">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ['开始时间', formatDateTime(recording.started_at)],
            ['结束时间', formatDateTime(recording.ended_at)],
            ['时长', formatDuration(recording.duration_sec)],
            ['文件大小', formatBytes(recording.size_bytes)],
            ['布局', recording.layout],
          ].map(([label, value]) => <div key={label} className="border-t border-line/70 pt-3"><dt className="text-xs font-medium text-ink-faint">{label}</dt><dd className="mt-1.5 text-sm font-semibold text-ink">{value}</dd></div>)}
        </dl>
        {recording.error ? <p className="mt-4 rounded-xl border border-danger/30 bg-danger/10 p-3 text-sm text-danger-soft">{recording.error}</p> : null}
      </Panel>

      {recording.status === 'completed' || recording.ai_status !== 'idle' || recording.transcript || recording.summary ? (
        <Panel title={<span className="inline-flex items-center gap-2"><Sparkles aria-hidden="true" className="h-4 w-4 text-link" />AI 会议纪要</span>} description="整合压缩音频、会议截图、聊天与参会人时间线；发言人归属请人工复核" actions={<div className="flex flex-wrap gap-2">{recording.summary ? <Button variant="confirm" size="sm" icon={<FileText aria-hidden="true" className="h-4 w-4" />} onClick={() => navigate(`/recordings/${recording.id}/minutes`, { state: { hostToken: routeHostToken } })}>查看AI总结</Button> : null}{recording.status === 'completed' && recording.ai_status !== 'processing' ? <Button variant="subtle" size="sm" busy={generating} icon={<Sparkles aria-hidden="true" className="h-4 w-4" />} onClick={() => void generateAI()}>{recording.ai_status === 'failed' ? '重试' : recording.summary || recording.transcript ? '重新生成' : '生成纪要'}</Button> : null}</div>}>
          {recording.ai_status === 'processing' ? <div aria-live="polite" className="flex items-center gap-3 rounded-xl border border-confirm/20 bg-confirm/5 p-4"><Sparkles aria-hidden="true" className="h-5 w-5 shrink-0 animate-pulse text-link" /><div><p className="text-sm font-medium text-ink">{AI_STAGE_LABELS[recording.ai_stage] || '正在准备 AI 处理'}</p><p className="mt-1 text-xs leading-5 text-ink-dim">长录像会分段处理，页面每 5 秒自动更新，可稍后回来查看。</p></div></div> : null}
          {recording.ai_status === 'failed' ? <div className="rounded-xl border border-danger/30 bg-danger/5 p-4"><p className="mb-2 text-sm font-medium text-ink">AI 处理失败，可点击右上角“重试”</p><div title={recording.ai_error || undefined}><ErrorText>{recording.ai_error || 'AI 处理失败，可稍后重试'}</ErrorText></div></div> : null}
          {recording.ai_status === 'completed' ? <div className="mb-4 flex flex-wrap gap-2"><Badge tone="info">{recording.ai_metadata.participant_count || 0} 位参会人</Badge><Badge tone="info">{recording.ai_metadata.screenshots_used || 0} / {recording.ai_metadata.screenshot_count || 0} 张截图</Badge>{recording.ai_metadata.audio_chunks ? <Badge tone="muted">{recording.ai_metadata.audio_chunks} 段 {recording.ai_metadata.audio_format?.toUpperCase()} 音频</Badge> : null}<Badge tone={recording.ai_metadata.vision_used ? 'ok' : 'muted'}>{recording.ai_metadata.vision_used ? '已完成图像分析' : '文字纪要'}</Badge></div> : null}
          {recording.ai_metadata.warnings?.length ? <div className="mb-4 rounded-xl border border-line bg-panel-2/50 p-3 text-xs leading-5 text-ink-dim">{recording.ai_metadata.warnings.map((warning) => <p key={warning}>{warning}</p>)}</div> : null}
          {recording.summary ? <article className="whitespace-pre-wrap break-words text-sm leading-7 text-ink">{recording.summary}</article> : null}
          {recording.transcript ? <details className="mt-4 rounded-xl border border-line bg-bg/50 p-4"><summary className="cursor-pointer text-sm font-medium text-ink">查看带时间戳的语音转录</summary><pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap break-words font-sans text-sm leading-7 text-ink-dim">{recording.transcript}</pre></details> : null}
          {recording.ai_status === 'idle' && !recording.summary && !recording.transcript ? <p className="text-sm text-ink-dim">点击“生成纪要”，系统将使用默认模型整理此会议。</p> : null}
          {recording.ai_status === 'completed' && !recording.summary && !recording.transcript ? <p className="text-sm text-ink-dim">AI 处理已完成，但没有可显示的文字内容。</p> : null}
        </Panel>
      ) : null}

      <section className="rounded-2xl border border-danger/30 bg-danger/5 p-5">
        <h2 className="font-semibold text-ink">从清单移除</h2>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-ink-dim">移除后，该录制立即从清单隐藏，原文件继续保留 90 天，随后由系统自动永久清除。此操作无法从清单撤销。</p>
        <Button variant="danger" className="mt-4" disabled={active} title={active ? '进行中的录制不能移除' : '从清单移除录制'} icon={<Trash2 aria-hidden="true" className="h-4 w-4" />} onClick={() => setConfirmDelete(true)}>从清单移除</Button>
      </section>

      <ConfirmDialog
        open={confirmDelete}
        title="从清单移除录制？"
        message={`会议 ${recording.meeting_code} 的录制将立即从清单隐藏，原文件会在 90 天后自动永久清除。`}
        confirmText="确认移除"
        variant="danger"
        busy={deleting}
        onConfirm={() => void remove()}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
}
