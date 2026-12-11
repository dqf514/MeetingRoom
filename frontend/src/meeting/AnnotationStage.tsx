import { Brush, Camera, Check, ChevronDown, Circle, Eraser, PictureInPicture2, Square, Trash2, Type, Undo2, Users, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ParticipantTile, useLocalParticipant, useRoomContext, type TrackReference } from '@livekit/components-react';
import { RoomEvent, type RemoteParticipant } from 'livekit-client';
import { clearAnnotations, createAnnotation, deleteAnnotation, getMeeting, listAnnotations, sendChatFile, startAnnotationSession, updateAnnotationSettings } from '../api/endpoints';
import type { Annotation, AnnotationKind, JoinResponse, Meeting } from '../api/types';
import { Badge, Button, ErrorText, Field, Modal, inputClass } from '../components/ui';
import { describeError } from '../lib/errors';
import { isDesktop, openDesktopAnnotations } from '../lib/desktop';

type Tool = AnnotationKind;
type PictureInPictureApi = { requestWindow: (options: { width: number; height: number }) => Promise<Window> };
type Geometry = { x: number; y: number; width: number; height: number };
type Props = {
  trackRef: TrackReference;
  code: string;
  join: JoinResponse;
  meeting: Meeting;
  hostToken: string;
  onMeetingChange: (meeting: Meeting) => void;
  onSessionEnd: (snapshot: string) => void;
};

const COLORS = [
  { value: '#ef4444', name: '红色' },
  { value: '#f59e0b', name: '黄色' },
  { value: '#22c55e', name: '绿色' },
  { value: '#2563eb', name: '蓝色' },
  { value: '#111827', name: '黑色' },
  { value: '#ffffff', name: '白色' },
];
const TOOLS: { kind: Tool; label: string; icon: typeof Brush }[] = [
  { kind: 'pen', label: 'Mark 画笔', icon: Brush },
  { kind: 'rect', label: '方框标记', icon: Square },
  { kind: 'ellipse', label: '圆形标记', icon: Circle },
  { kind: 'text', label: '文本标记', icon: Type },
];

function videoGeometry(width: number, height: number, aspect: number): Geometry {
  if (width / height > aspect) {
    const videoWidth = height * aspect;
    return { x: (width - videoWidth) / 2, y: 0, width: videoWidth, height };
  }
  const videoHeight = width / aspect;
  return { x: 0, y: (height - videoHeight) / 2, width, height: videoHeight };
}

function drawItems(context: CanvasRenderingContext2D, items: Annotation[], geometry: Geometry) {
  for (const item of items) {
    const points = item.points.map(([x, y]) => [geometry.x + x * geometry.width, geometry.y + y * geometry.height] as const);
    const lineWidth = Math.max(1, item.width * geometry.width / 1000);
    context.strokeStyle = item.color;
    context.fillStyle = item.color;
    context.lineWidth = lineWidth;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    if (item.kind === 'pen' && points.length > 1) {
      context.beginPath();
      context.moveTo(points[0][0], points[0][1]);
      for (let index = 1; index < points.length - 1; index += 1) {
        const [x, y] = points[index];
        const [nextX, nextY] = points[index + 1];
        context.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2);
      }
      const last = points[points.length - 1];
      context.lineTo(last[0], last[1]);
      context.stroke();
    } else if (item.kind === 'rect' && points.length === 2) {
      context.strokeRect(points[0][0], points[0][1], points[1][0] - points[0][0], points[1][1] - points[0][1]);
    } else if (item.kind === 'ellipse' && points.length === 2) {
      context.beginPath();
      context.ellipse((points[0][0] + points[1][0]) / 2, (points[0][1] + points[1][1]) / 2, Math.abs(points[1][0] - points[0][0]) / 2, Math.abs(points[1][1] - points[0][1]) / 2, 0, 0, Math.PI * 2);
      context.stroke();
    } else if (item.kind === 'text' && points.length === 1 && item.text) {
      context.font = `600 ${Math.max(12, (16 + item.width * 2) * geometry.width / 1000)}px "Segoe UI", "Microsoft YaHei", sans-serif`;
      context.textBaseline = 'top';
      context.fillText(item.text, points[0][0], points[0][1]);
    }
  }
}

export function AnnotationStage({ trackRef, code, join, meeting, hostToken, onMeetingChange, onSessionEnd }: Props) {
  const room = useRoomContext();
  const { localParticipant } = useLocalParticipant();
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [items, setItems] = useState<Annotation[]>([]);
  const [draft, setDraft] = useState<Annotation | null>(null);
  const [tool, setTool] = useState<Tool>(() => {
    const saved = window.localStorage.getItem('meeting_annotation_tool');
    return TOOLS.some((item) => item.kind === saved) ? saved as Tool : 'pen';
  });
  const [color, setColor] = useState(() => window.localStorage.getItem('meeting_annotation_color') ?? COLORS[0].value);
  const [width, setWidth] = useState(() => Number(window.localStorage.getItem('meeting_annotation_width')) || 4);
  const [toolsOpen, setToolsOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [textPoint, setTextPoint] = useState<[number, number]>([0.5, 0.5]);
  const [textOpen, setTextOpen] = useState(false);
  const [textValue, setTextValue] = useState('');
  const [clearOpen, setClearOpen] = useState(false);
  const [aspect, setAspect] = useState(16 / 9);
  const [floatingWindow, setFloatingWindow] = useState<Window | null>(null);
  const itemsRef = useRef(items);
  const presenterRef = useRef(false);
  const sessionEndRef = useRef(onSessionEnd);
  const lastSnapshotRef = useRef('');
  const metadata = localParticipant.metadata ?? '';
  const isHost = join.participant.role === 'host' || metadata.includes('"role":"host"') || metadata.includes('"role": "host"');
  const canEdit = localParticipant.isScreenShareEnabled || meeting.annotation_enabled;
  itemsRef.current = items;
  sessionEndRef.current = onSessionEnd;

  const load = useCallback(async () => {
    try {
      const page = await listAnnotations(code, join.token);
      setItems(page.items);
      setError('');
    } catch (requestError) {
      setError(describeError(requestError));
    }
  }, [code, join.token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!localParticipant.isScreenShareEnabled) return;
    presenterRef.current = true;
    let cancelled = false;
    const begin = async () => {
      for (let attempt = 0; attempt < 6 && !cancelled; attempt += 1) {
        try {
          await startAnnotationSession(code, join.token);
          await load();
          return;
        } catch (requestError) {
          if (attempt === 5 && !cancelled) setError(describeError(requestError));
          await new Promise((resolve) => window.setTimeout(resolve, 350));
        }
      }
    };
    void begin();
    return () => {
      cancelled = true;
    };
  }, [code, join.token, load, localParticipant.isScreenShareEnabled, trackRef.publication?.trackSid]);

  useEffect(() => {
    return () => {
      if (!presenterRef.current) return;
      sessionEndRef.current(lastSnapshotRef.current || captureSnapshot());
    };
  }, []);

  useEffect(() => {
    const receive = (_payload: Uint8Array, _participant: RemoteParticipant | undefined, _kind: unknown, topic: string | undefined) => {
      if (topic !== 'meeting-annotations') return;
      void load();
      void getMeeting(code).then(onMeetingChange).catch(() => undefined);
    };
    room.on(RoomEvent.DataReceived, receive);
    const timer = window.setInterval(() => void load(), 15000);
    return () => {
      room.off(RoomEvent.DataReceived, receive);
      window.clearInterval(timer);
    };
  }, [room, code, load, onMeetingChange]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const redraw = () => {
      const bounds = canvas.getBoundingClientRect();
      const ratio = Math.min(3, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round(bounds.width * ratio));
      canvas.height = Math.max(1, Math.round(bounds.height * ratio));
      const context = canvas.getContext('2d');
      if (!context) return;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, bounds.width, bounds.height);
      drawItems(context, draft ? [...items, draft] : items, videoGeometry(bounds.width, bounds.height, aspect));
    };
    const observer = new ResizeObserver(redraw);
    observer.observe(canvas);
    const video = container.querySelector('video');
    const updateAspect = () => {
      if (video?.videoWidth && video.videoHeight) setAspect(video.videoWidth / video.videoHeight);
    };
    updateAspect();
    video?.addEventListener('loadedmetadata', updateAspect);
    redraw();
    return () => {
      observer.disconnect();
      video?.removeEventListener('loadedmetadata', updateAspect);
    };
  }, [items, draft, aspect, trackRef]);

  function pointFromEvent(event: ReactPointerEvent<HTMLCanvasElement>): [number, number] {
    const bounds = event.currentTarget.getBoundingClientRect();
    const geometry = videoGeometry(bounds.width, bounds.height, aspect);
    return [
      Math.min(1, Math.max(0, (event.clientX - bounds.left - geometry.x) / geometry.width)),
      Math.min(1, Math.max(0, (event.clientY - bounds.top - geometry.y) / geometry.height)),
    ];
  }

  function pointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (!canEdit || !toolsOpen || busy || event.button !== 0) return;
    event.preventDefault();
    if (localParticipant.isScreenShareEnabled && !floatingWindow) void openFloatingTools(true);
    const point = pointFromEvent(event);
    if (tool === 'text') {
      setTextPoint(point);
      setTextValue('');
      setTextOpen(true);
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    setDraft({ id: 'draft', kind: tool, color, width, points: [point], text: '', author_identity: join.participant.identity, author_name: join.participant.display_name, created_at: '' });
  }

  function pointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (!draft || draft.kind === 'text') return;
    const point = pointFromEvent(event);
    setDraft((current) => {
      if (!current) return null;
      if (current.kind === 'pen') return { ...current, points: [...current.points, point] };
      return { ...current, points: [current.points[0], point] };
    });
  }

  async function submitAnnotation(annotation: Annotation) {
    setBusy(true);
    setError('');
    try {
      const created = await createAnnotation(code, join.token, { kind: annotation.kind, color: annotation.color, width: annotation.width, points: annotation.points, text: annotation.text });
      const updated = [...itemsRef.current, created];
      itemsRef.current = updated;
      setItems(updated);
      lastSnapshotRef.current = captureSnapshot(updated);
      await load();
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  async function pointerUp() {
    if (!draft) return;
    const completed = draft.kind === 'pen' && draft.points.length === 1 ? { ...draft, points: [...draft.points, draft.points[0]] } : draft;
    setDraft(null);
    await submitAnnotation(completed);
  }

  async function submitText() {
    if (!textValue.trim()) return;
    await submitAnnotation({ id: '', kind: 'text', color, width, points: [textPoint], text: textValue.trim(), author_identity: join.participant.identity, author_name: join.participant.display_name, created_at: '' });
    setTextOpen(false);
    setTextValue('');
  }

  async function undo() {
    const latest = [...items].reverse().find((item) => isHost || item.author_identity === join.participant.identity);
    if (!latest) return;
    setBusy(true);
    setError('');
    try {
      await deleteAnnotation(code, join.token, latest.id);
      await load();
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    setBusy(true);
    setError('');
    try {
      await clearAnnotations(code, hostToken);
      setClearOpen(false);
      await load();
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  async function toggleCollaboration() {
    setBusy(true);
    setError('');
    try {
      await updateAnnotationSettings(code, hostToken, !meeting.annotation_enabled);
      onMeetingChange(await getMeeting(code));
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  function captureSnapshot(snapshotItems = itemsRef.current): string {
    const video = containerRef.current?.querySelector('video');
    if (!video?.videoWidth || !video.videoHeight) return '';
    const screenshot = document.createElement('canvas');
    screenshot.width = video.videoWidth;
    screenshot.height = video.videoHeight;
    const context = screenshot.getContext('2d');
    if (!context) return '';
    context.drawImage(video, 0, 0, screenshot.width, screenshot.height);
    drawItems(context, snapshotItems, { x: 0, y: 0, width: screenshot.width, height: screenshot.height });
    return screenshot.toDataURL('image/jpeg', 0.9);
  }

  async function saveScreenshot() {
    const dataUrl = captureSnapshot();
    if (!dataUrl) {
      setError('共享画面尚未准备好，请稍后重试');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const name = `会议截图_${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`;
      await sendChatFile(code, join.token, name, dataUrl.slice(dataUrl.indexOf(',') + 1));
      setNotice('截图已保存为本次会议附件');
      window.setTimeout(() => setNotice(''), 5000);
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  async function openFloatingTools(silent = false) {
    if (isDesktop()) {
      try {
        await openDesktopAnnotations();
      } catch (requestError) {
        if (!silent) setError(describeError(requestError));
      }
      return;
    }
    if (floatingWindow && !floatingWindow.closed) {
      floatingWindow.focus();
      return;
    }
    const api = (window as Window & { documentPictureInPicture?: PictureInPictureApi }).documentPictureInPicture;
    if (!api) {
      if (!silent) setError('当前浏览器不支持悬浮工具窗，请使用最新版 Edge 或 Chrome');
      return;
    }
    try {
      const pip = await api.requestWindow({ width: 680, height: 148 });
      pip.document.title = 'Mark 标记工具';
      pip.document.documentElement.dataset.theme = document.documentElement.dataset.theme ?? 'light';
      pip.document.body.style.margin = '0';
      pip.document.body.style.background = 'var(--color-panel)';
      document.querySelectorAll('style, link[rel="stylesheet"]').forEach((node) => pip.document.head.appendChild(node.cloneNode(true)));
      pip.addEventListener('pagehide', () => setFloatingWindow(null));
      setFloatingWindow(pip);
    } catch (requestError) {
      if (!silent) setError(describeError(requestError));
    }
  }

  useEffect(() => {
    return () => {
      floatingWindow?.close();
    };
  }, [floatingWindow]);

  useEffect(() => {
    window.localStorage.setItem('meeting_annotation_tool', tool);
    window.localStorage.setItem('meeting_annotation_color', color);
    window.localStorage.setItem('meeting_annotation_width', String(width));
  }, [tool, color, width]);

  useEffect(() => {
    const handleKeyboard = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (!canEdit || !toolsOpen || textOpen || clearOpen || target?.matches('input, textarea, select, [contenteditable="true"]')) return;
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === 'z') {
        event.preventDefault();
        void undo();
        return;
      }
      const shortcuts: Record<string, Tool> = { b: 'pen', r: 'rect', e: 'ellipse', t: 'text' };
      if (shortcuts[key]) {
        event.preventDefault();
        setTool(shortcuts[key]);
      }
    };
    document.addEventListener('keydown', handleKeyboard);
    floatingWindow?.document.addEventListener('keydown', handleKeyboard);
    return () => {
      document.removeEventListener('keydown', handleKeyboard);
      floatingWindow?.document.removeEventListener('keydown', handleKeyboard);
    };
  }, [canEdit, toolsOpen, textOpen, clearOpen, items, busy, floatingWindow]);

  return (
    <div ref={containerRef} className="relative h-full w-full">
      <ParticipantTile trackRef={trackRef} className="h-full w-full" />
      <canvas
        ref={canvasRef}
        aria-label="共享画面标记层"
        className={`absolute inset-0 z-10 h-full w-full ${canEdit && toolsOpen ? 'cursor-crosshair' : 'pointer-events-none'}`}
        style={{ touchAction: 'none' }}
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={() => void pointerUp()}
        onPointerCancel={() => setDraft(null)}
      />

      <div className="absolute left-3 top-3 z-20 flex max-w-[calc(100%-1.5rem)] flex-col items-start gap-2">
        {canEdit ? <Button size="xs" variant={toolsOpen ? 'confirm' : 'subtle'} icon={toolsOpen ? <X aria-hidden="true" className="h-4 w-4" /> : <Brush aria-hidden="true" className="h-4 w-4" />} title={toolsOpen ? '收起标记工具' : '展开标记工具并打开悬浮窗'} onClick={() => {
          const next = !toolsOpen;
          setToolsOpen(next);
          if (next) void openFloatingTools(true);
          else floatingWindow?.close();
        }}>{toolsOpen ? '收起' : 'Mark 标记'}</Button> : null}
        {canEdit && toolsOpen ? <div className="max-w-full rounded-2xl border border-line bg-panel/95 p-1.5 shadow-2xl backdrop-blur">
          <div className="flex flex-wrap items-center gap-1" role="toolbar" aria-label="标记工具">
            {TOOLS.map((item) => { const Icon = item.icon; return <Button key={item.kind} size="xs" variant={tool === item.kind ? 'confirm' : 'ghost'} className="h-11 w-11 px-0" icon={<Icon aria-hidden="true" className="h-5 w-5" />} aria-label={item.label} title={item.label} onClick={() => setTool(item.kind)} />; })}
            <span className="mx-1 h-6 w-px bg-line" />
            <Button size="xs" variant="ghost" className="h-11 w-11 px-0" icon={<Undo2 aria-hidden="true" className="h-5 w-5" />} aria-label="撤销上一个标记" title="撤销上一个标记（仅自己的标记）" disabled={busy || items.length === 0} onClick={() => void undo()} />
            {isHost ? <Button size="xs" variant="ghost" className="h-11 w-11 px-0 !text-danger-soft" icon={<Trash2 aria-hidden="true" className="h-5 w-5" />} aria-label="清空全部标记" title="清空全部标记" disabled={busy || items.length === 0} onClick={() => setClearOpen(true)} /> : null}
            <Button size="xs" variant="ghost" className="h-11 w-11 px-0 text-link" busy={busy} icon={<Camera aria-hidden="true" className="h-5 w-5" />} aria-label="截图并保存为会议附件" title="截图并保存为会议附件" onClick={() => void saveScreenshot()} />
            <Button size="xs" variant={floatingWindow ? 'confirm' : 'ghost'} className="h-11 w-11 px-0" icon={<PictureInPicture2 aria-hidden="true" className="h-5 w-5" />} aria-label="悬浮标记工具" title="在可拖动的独立窗口中打开标记工具" onClick={() => void openFloatingTools()} />
            <span className="mx-1 h-6 w-px bg-line" />
            <details className="relative" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) event.currentTarget.removeAttribute('open'); }}>
              <summary className="flex h-11 cursor-pointer list-none items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 text-xs text-ink outline-none transition hover:border-ink-faint/70 focus-visible:ring-2 focus-visible:ring-focus [&::-webkit-details-marker]:hidden" title="选择标记颜色" aria-label="选择标记颜色" style={{ listStyle: 'none' }}><span className="h-5 w-5 rounded-full border border-black/20" style={{ backgroundColor: color }} /><ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-ink-dim" /></summary>
              <div className="absolute left-0 top-full z-30 mt-1 w-36 rounded-xl border border-line bg-panel p-1.5 shadow-2xl">{COLORS.map((option) => <button key={option.value} type="button" aria-label={`标记颜色 ${option.name}`} title={`标记颜色 ${option.name}`} aria-pressed={color === option.value} className="flex h-10 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-xs text-ink hover:bg-panel-2" onClick={(event) => { setColor(option.value); event.currentTarget.closest('details')?.removeAttribute('open'); }}><span className="flex h-6 w-6 items-center justify-center rounded-full border border-black/20" style={{ backgroundColor: option.value }}>{color === option.value ? <Check aria-hidden="true" className={`h-4 w-4 ${option.value === '#ffffff' || option.value === '#f59e0b' ? 'text-black' : 'text-white'}`} /> : null}</span>{option.name}</button>)}</div>
            </details>
            <label className="flex items-center gap-1.5 text-xs text-ink-dim">粗细<select className="h-11 rounded-lg border border-line bg-bg px-2 text-xs text-ink" value={width} aria-label="标记粗细" onChange={(event) => setWidth(Number(event.target.value))}><option value={2}>细</option><option value={4}>中</option><option value={8}>粗</option><option value={12}>特粗</option></select></label>
          </div>
        </div> : null}
      </div>

      {isHost ? <div className="absolute right-3 top-3 z-20 flex items-center gap-2 rounded-xl border border-line bg-panel/95 px-3 py-2 shadow-lg"><Users aria-hidden="true" className="h-4 w-4 text-link" /><span className="text-xs font-medium text-ink">共同标记</span><button type="button" role="switch" aria-label="允许与会者共同标记" aria-checked={meeting.annotation_enabled} disabled={busy} className={`relative h-6 w-11 rounded-full transition-colors ${meeting.annotation_enabled ? 'bg-confirm' : 'bg-line'}`} onClick={() => void toggleCollaboration()}><span className={`absolute top-1 h-4 w-4 rounded-full bg-white transition-transform ${meeting.annotation_enabled ? 'translate-x-5' : 'translate-x-1'}`} /></button></div> : null}
      {notice ? <div role="status" className="absolute bottom-3 left-1/2 z-20 -translate-x-1/2"><Badge tone="ok">{notice}</Badge></div> : null}
      {error ? <div className="absolute bottom-3 left-3 z-20 max-w-md rounded-xl bg-panel p-2 shadow-lg"><ErrorText>{error}</ErrorText></div> : null}

      <Modal open={textOpen} title="添加文本标记" onClose={() => setTextOpen(false)} footer={<><Button variant="subtle" onClick={() => setTextOpen(false)}>取消</Button><Button variant="confirm" busy={busy} disabled={!textValue.trim()} onClick={() => void submitText()}>添加文本</Button></>}>
        <Field label="文本内容"><input className={inputClass} value={textValue} maxLength={500} placeholder="输入要显示在共享画面上的文字" data-autofocus onChange={(event) => setTextValue(event.target.value)} /></Field>
      </Modal>
      <Modal open={clearOpen} title="清空全部标记？" onClose={() => setClearOpen(false)} footer={<><Button variant="subtle" onClick={() => setClearOpen(false)}>取消</Button><Button variant="danger" busy={busy} icon={<Eraser aria-hidden="true" className="h-4 w-4" />} onClick={() => void clear()}>确认清空</Button></>}>
        <p className="text-sm leading-6 text-ink-dim">所有与会者的标记都会从共享画面中移除，此操作不影响会议截图附件。</p>
      </Modal>
      {floatingWindow ? createPortal(<div className="flex min-h-full flex-col gap-2 bg-panel p-3 text-ink">
        <div className="flex items-center gap-2"><Brush aria-hidden="true" className="h-4 w-4 text-link" /><strong className="text-sm">Mark 标记工具</strong><span className="text-xs text-ink-dim">拖动标题栏移动</span><button type="button" aria-label="关闭悬浮工具" title="关闭悬浮工具" className="ml-auto rounded-lg p-2 text-ink-dim hover:bg-panel-2" onClick={() => floatingWindow.close()}><X aria-hidden="true" className="h-4 w-4" /></button></div>
        <div className="flex flex-wrap items-center gap-1" role="toolbar" aria-label="悬浮标记工具">
          {TOOLS.map((item) => { const Icon = item.icon; return <Button key={item.kind} size="xs" variant={tool === item.kind ? 'confirm' : 'ghost'} className="h-11 w-11 px-0" icon={<Icon aria-hidden="true" className="h-5 w-5" />} aria-label={item.label} title={item.label} onClick={() => setTool(item.kind)} />; })}
          <span className="mx-1 h-6 w-px bg-line" />
          <Button size="xs" variant="ghost" className="h-11 w-11 px-0" icon={<Undo2 aria-hidden="true" className="h-5 w-5" />} aria-label="撤销上一个标记" title="撤销（Ctrl/⌘ Z）" disabled={busy || items.length === 0} onClick={() => void undo()} />
          {isHost ? <Button size="xs" variant="ghost" className="h-11 w-11 px-0 !text-danger-soft" icon={<Trash2 aria-hidden="true" className="h-5 w-5" />} aria-label="清空全部标记" title="清空全部标记" disabled={busy || items.length === 0} onClick={() => setClearOpen(true)} /> : null}
          <Button size="xs" variant="ghost" className="h-11 w-11 px-0 text-link" busy={busy} icon={<Camera aria-hidden="true" className="h-5 w-5" />} aria-label="截图并保存为会议附件" title="截图并保存为会议附件" onClick={() => void saveScreenshot()} />
          <select className="h-11 rounded-lg border border-line bg-bg px-2 text-xs text-ink" value={color} aria-label="悬浮标记颜色" title="标记颜色" onChange={(event) => setColor(event.target.value)}>{COLORS.map((option) => <option key={option.value} value={option.value}>{option.name}</option>)}</select>
          <select className="h-11 rounded-lg border border-line bg-bg px-2 text-xs text-ink" value={width} aria-label="悬浮标记粗细" title="标记粗细" onChange={(event) => setWidth(Number(event.target.value))}><option value={2}>细</option><option value={4}>中</option><option value={8}>粗</option><option value={12}>特粗</option></select>
        </div>
        <p className="text-xs text-ink-dim">B 画笔 · R 方框 · E 圆形 · T 文本 · Ctrl/⌘ Z 撤销。绘制在会议共享预览上。</p>
      </div>, floatingWindow.document.body) : null}
    </div>
  );
}
