import { emit, listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { register, unregisterAll } from '@tauri-apps/plugin-global-shortcut';
import { Brush, ChevronDown, Circle, Crosshair, createIcons, Monitor, MousePointer2, Pause, Play, Square, Trash2, Type, Undo2, X } from 'lucide';
import type { AnnotationCommand, AnnotationState, Tool } from './types';

const COLORS = ['#ef4444', '#f59e0b', '#22c55e', '#2563eb', '#111827', '#ffffff'];

export function startToolbar() {
  const app = document.querySelector<HTMLDivElement>('#app');
  if (!app) return;
  app.innerHTML = `
    <main class="toolbar-shell">
      <header class="toolbar-title" data-tauri-drag-region>
        <span class="brand-mark"><i data-lucide="crosshair"></i></span>
        <strong data-tauri-drag-region>标注</strong>
        <span id="mode-label" class="mode-label">穿透</span>
        <button id="dock" class="icon-button" aria-label="贴边收起" title="贴边收起"><i data-lucide="mouse-pointer-2"></i></button>
        <button id="close" class="icon-button" aria-label="关闭标注助手" title="关闭"><i data-lucide="x"></i></button>
      </header>
      <div class="tool-group" role="toolbar" aria-label="标记工具">
        <button class="tool-button selected" data-tool="pen" aria-label="画笔" title="画笔（B）"><i data-lucide="brush"></i></button>
        <button class="tool-button" data-tool="rect" aria-label="方框" title="方框（R）"><i data-lucide="square"></i></button>
        <button class="tool-button" data-tool="ellipse" aria-label="圆形" title="圆形（E）"><i data-lucide="circle"></i></button>
        <button class="tool-button" data-tool="text" aria-label="文本" title="文本（T）"><i data-lucide="type"></i></button>
      </div>
      <div class="toolbar-actions">
        <details class="style-menu">
          <summary title="颜色与粗细"><span id="current-color" class="current-color"></span><span>样式</span><i data-lucide="chevron-down"></i></summary>
          <div class="style-popover">
            <span class="style-label">颜色</span>
            <div class="color-group" aria-label="标记颜色">${COLORS.map((color, index) => `<button class="color-button${index === 0 ? ' selected' : ''}" data-color="${color}" style="--swatch:${color}" aria-label="颜色 ${color}"></button>`).join('')}</div>
            <select id="line-width" aria-label="标记粗细" title="标记粗细"><option value="2">细线</option><option value="4" selected>中等</option><option value="8">粗线</option><option value="12">特粗</option></select>
          </div>
        </details>
        <button id="undo" class="icon-button" aria-label="撤销" title="撤销（Alt+Shift+Z）"><i data-lucide="undo-2"></i></button>
        <button id="clear" class="icon-button danger" aria-label="清空标记" title="清空（Alt+Shift+F9）"><i data-lucide="trash-2"></i></button>
        <button id="fit" class="icon-button" aria-label="覆盖当前显示器" title="覆盖工具栏所在显示器"><i data-lucide="monitor"></i></button>
      </div>
      <footer class="toolbar-footer">
        <button id="drawing-toggle" class="drawing-toggle"><i data-lucide="play"></i><span>开始标注</span></button>
        <span id="count">0 个</span>
      </footer>
      <div id="status" class="toolbar-status" title="Alt+Shift+A 启停 · Alt+Shift+Z 撤销 · Alt+Shift+F9 清空">Alt+Shift+A 启停</div>
    </main>
    <button id="dock-handle" class="dock-handle" aria-label="展开标注工具" title="展开标注工具"><i data-lucide="brush"></i></button>`;
  const icons = { Brush, ChevronDown, Circle, Crosshair, Monitor, MousePointer2, Pause, Play, Square, Trash2, Type, Undo2, X };
  createIcons({ icons, attrs: { 'stroke-width': 1.8 } });

  let tool: Tool = 'pen';
  let color = COLORS[0];
  let width = 4;
  let drawing = false;
  let resumeDrawing = false;
  let docked = false;
  let dockSide = 'right';
  let shortcutWarning = '';
  const shell = document.querySelector<HTMLElement>('.toolbar-shell');
  const drawingToggle = document.querySelector<HTMLButtonElement>('#drawing-toggle');
  const modeLabel = document.querySelector<HTMLSpanElement>('#mode-label');
  const status = document.querySelector<HTMLSpanElement>('#status');
  const count = document.querySelector<HTMLSpanElement>('#count');

  function send(command: AnnotationCommand) {
    void emit('annotation-command', command);
  }

  async function setDrawing(enabled: boolean) {
    drawing = enabled;
    await invoke('set_overlay_interactive', { enabled });
    send({ action: 'mode', enabled });
    updateMode();
  }

  function updateMode() {
    if (!drawingToggle || !modeLabel || !status) return;
    drawingToggle.innerHTML = `<i data-lucide="${drawing ? 'pause' : 'play'}"></i><span>${drawing ? '暂停标注' : '开始标注'}</span>`;
    drawingToggle.classList.toggle('active', drawing);
    modeLabel.textContent = drawing ? '标注中' : '穿透';
    modeLabel.classList.toggle('active', drawing);
    status.textContent = shortcutWarning ? '快捷键冲突' : 'Alt+Shift+A 启停';
    status.title = shortcutWarning || 'Alt+Shift+A 启停 · Alt+Shift+Z 撤销 · Alt+Shift+F9 清空';
    createIcons({ icons: { Pause, Play }, attrs: { 'stroke-width': 1.8 } });
  }

  document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((button) => button.addEventListener('click', () => {
    tool = button.dataset.tool as Tool;
    document.querySelectorAll('[data-tool]').forEach((item) => item.classList.toggle('selected', item === button));
    send({ action: 'tool', tool });
  }));
  document.querySelectorAll<HTMLButtonElement>('[data-color]').forEach((button) => button.addEventListener('click', () => {
    color = button.dataset.color ?? color;
    document.querySelectorAll('[data-color]').forEach((item) => item.classList.toggle('selected', item === button));
    document.querySelector<HTMLElement>('#current-color')?.style.setProperty('--swatch', color);
    send({ action: 'style', color, width });
  }));
  document.querySelector<HTMLSelectElement>('#line-width')?.addEventListener('change', (event) => {
    width = Number((event.target as HTMLSelectElement).value);
    send({ action: 'style', color, width });
  });
  drawingToggle?.addEventListener('click', () => { resumeDrawing = false; void setDrawing(!drawing); });
  document.querySelector('#undo')?.addEventListener('click', () => send({ action: 'undo' }));
  document.querySelector('#clear')?.addEventListener('click', () => send({ action: 'clear' }));
  document.querySelector('#fit')?.addEventListener('click', () => void invoke('fit_overlay_command'));
  document.querySelector('#dock')?.addEventListener('click', () => {
    resumeDrawing = false;
    if (drawing) void setDrawing(false);
    void invoke('dock_toolbar', { force: true });
  });
  document.querySelector('.toolbar-title')?.addEventListener('pointerup', (event) => {
    if ((event.target as HTMLElement).closest('button')) return;
    resumeDrawing = false;
    void invoke('dock_toolbar');
  });
  document.querySelector('#dock-handle')?.addEventListener('click', () => void invoke('undock_toolbar', { side: dockSide }));
  document.querySelector('#close')?.addEventListener('click', () => {
    resumeDrawing = false;
    void setDrawing(false).finally(() => invoke('close_annotation_tools'));
  });

  shell?.addEventListener('pointerenter', () => {
    if (!drawing || docked) return;
    resumeDrawing = true;
    void setDrawing(false);
  });
  shell?.addEventListener('pointerleave', () => {
    if (!resumeDrawing || docked) return;
    resumeDrawing = false;
    void setDrawing(true);
  });

  document.addEventListener('keydown', (event) => {
    const shortcuts: Record<string, Tool> = { b: 'pen', r: 'rect', e: 'ellipse', t: 'text' };
    const next = shortcuts[event.key.toLowerCase()];
    if (!next || event.ctrlKey || event.metaKey) return;
    document.querySelector<HTMLButtonElement>(`[data-tool="${next}"]`)?.click();
  });

  void listen<AnnotationState>('annotation-state', (event) => {
    drawing = event.payload.drawing;
    if (count) count.textContent = `${event.payload.count} 个`;
    updateMode();
  });
  void listen<string>('toolbar-docked', (event) => {
    docked = true;
    dockSide = event.payload;
    document.body.classList.add('docked');
  });
  void listen('toolbar-undocked', () => {
    docked = false;
    document.body.classList.remove('docked');
  });

  const shortcuts = [
    ['Alt+Shift+A', () => void setDrawing(!drawing)],
    ['Alt+Shift+Z', () => send({ action: 'undo' })],
    ['Alt+Shift+F9', () => send({ action: 'clear' })],
  ] as const;
  void Promise.all(shortcuts.map(async ([shortcut, handler]) => {
    try {
      await register(shortcut, (event) => { if (event.state === 'Pressed') handler(); });
    } catch {
      shortcutWarning = `全局快捷键 ${shortcut} 被占用，请关闭冲突程序后重启标注助手`;
    }
  })).then(updateMode);
  window.addEventListener('beforeunload', () => void unregisterAll());
  void invoke('fit_overlay_command');
}
