import { emit, listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { drawAnnotations } from './drawing';
import type { Annotation, AnnotationCommand, Point, Tool } from './types';

export function startOverlay() {
  const app = document.querySelector<HTMLDivElement>('#app');
  if (!app) return;
  app.innerHTML = '<canvas id="annotation-canvas" aria-label="桌面标注画布"></canvas><input id="text-editor" maxlength="200" aria-label="文本标记" placeholder="输入文字，回车确认" />';
  document.body.classList.add('overlay-body');
  const canvasElement = document.querySelector<HTMLCanvasElement>('#annotation-canvas');
  const editorElement = document.querySelector<HTMLInputElement>('#text-editor');
  if (!canvasElement || !editorElement) return;
  const canvas: HTMLCanvasElement = canvasElement;
  const editor: HTMLInputElement = editorElement;
  const drawingContext = canvas.getContext('2d');
  if (!drawingContext) return;
  const context: CanvasRenderingContext2D = drawingContext;

  let items: Annotation[] = [];
  let draft: Annotation | null = null;
  let tool: Tool = 'pen';
  let color = '#ef4444';
  let width = 4;
  let drawing = false;
  let textPoint: Point = [0, 0];
  let animationFrame = 0;

  function redraw() {
    if (animationFrame) return;
    animationFrame = requestAnimationFrame(() => {
      animationFrame = 0;
      const bounds = canvas.getBoundingClientRect();
      const ratio = Math.min(3, window.devicePixelRatio || 1);
      const pixelWidth = Math.max(1, Math.round(bounds.width * ratio));
      const pixelHeight = Math.max(1, Math.round(bounds.height * ratio));
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, bounds.width, bounds.height);
      drawAnnotations(context, draft ? [...items, draft] : items, bounds.width, bounds.height);
    });
  }

  function report() {
    void emit('annotation-state', { count: items.length, drawing });
  }

  function setMode(enabled: boolean) {
    drawing = enabled;
    canvas.classList.toggle('drawing', enabled);
    if (!enabled) {
      draft = null;
      editor.style.display = 'none';
      redraw();
    }
    report();
  }

  function point(event: PointerEvent): Point {
    const bounds = canvas.getBoundingClientRect();
    return [(event.clientX - bounds.left) / bounds.width, (event.clientY - bounds.top) / bounds.height];
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (!drawing || event.button !== 0) return;
    event.preventDefault();
    const next = point(event);
    if (tool === 'text') {
      textPoint = next;
      editor.value = '';
      editor.style.left = `${event.clientX}px`;
      editor.style.top = `${event.clientY}px`;
      editor.style.display = 'block';
      editor.style.color = color;
      editor.focus();
      return;
    }
    canvas.setPointerCapture(event.pointerId);
    draft = { kind: tool, color, width, points: [next], text: '' };
    redraw();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!draft || !drawing || draft.kind === 'text') return;
    const events = draft.kind === 'pen' && event.getCoalescedEvents ? event.getCoalescedEvents() : [event];
    const points = draft.kind === 'pen' ? [...draft.points, ...events.map(point)] : [draft.points[0], point(event)];
    draft = { ...draft, points };
    redraw();
  });
  canvas.addEventListener('pointerup', () => {
    if (!draft) return;
    items.push(draft);
    draft = null;
    redraw();
    report();
  });
  canvas.addEventListener('pointercancel', () => { draft = null; redraw(); });
  editor.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      editor.style.display = 'none';
      return;
    }
    if (event.key !== 'Enter' || !editor.value.trim()) return;
    items.push({ kind: 'text', color, width, points: [textPoint], text: editor.value.trim() });
    editor.style.display = 'none';
    redraw();
    report();
    canvas.focus();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') void emit('annotation-command', { action: 'mode', enabled: false } satisfies AnnotationCommand);
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') void emit('annotation-command', { action: 'undo' } satisfies AnnotationCommand);
  });
  document.addEventListener('contextmenu', (event) => event.preventDefault());
  window.addEventListener('resize', redraw);

  void listen<AnnotationCommand>('annotation-command', (event) => {
    const command = event.payload;
    if (command.action === 'tool') tool = command.tool;
    if (command.action === 'style') { color = command.color; width = command.width; }
    if (command.action === 'mode') {
      setMode(command.enabled);
      void invoke('set_overlay_interactive', { enabled: command.enabled });
    }
    if (command.action === 'undo') { items.pop(); redraw(); report(); }
    if (command.action === 'clear') { items = []; draft = null; redraw(); report(); }
  });
  redraw();
  report();
}
