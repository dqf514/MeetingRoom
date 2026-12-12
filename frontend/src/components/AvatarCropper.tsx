import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { Button } from './ui';

const PREVIEW_SIZE = 320;
const OUTPUT_SIZE = 256;

type Point = { x: number; y: number };

function clampOffset(point: Point, image: HTMLImageElement, zoom: number): Point {
  const scale = Math.max(PREVIEW_SIZE / image.naturalWidth, PREVIEW_SIZE / image.naturalHeight) * zoom;
  const maxX = Math.max(0, (image.naturalWidth * scale - PREVIEW_SIZE) / 2);
  const maxY = Math.max(0, (image.naturalHeight * scale - PREVIEW_SIZE) / 2);
  return { x: Math.max(-maxX, Math.min(maxX, point.x)), y: Math.max(-maxY, Math.min(maxY, point.y)) };
}

export function AvatarCropper({ source, onCrop, onError }: { source: string; onCrop: (dataUrl: string) => void; onError: () => void }) {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<Point | null>(null);
  const cropRef = useRef(onCrop);
  const errorRef = useRef(onError);
  cropRef.current = onCrop;
  errorRef.current = onError;
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });

  useEffect(() => {
    const next = new Image();
    next.onload = () => {
      setImage(next);
      setZoom(1);
      setOffset({ x: 0, y: 0 });
    };
    next.onerror = () => errorRef.current();
    next.src = source;
    return () => {
      next.onload = null;
      next.onerror = null;
    };
  }, [source]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !image) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const scale = Math.max(PREVIEW_SIZE / image.naturalWidth, PREVIEW_SIZE / image.naturalHeight) * zoom;
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    context.clearRect(0, 0, PREVIEW_SIZE, PREVIEW_SIZE);
    context.drawImage(image, (PREVIEW_SIZE - width) / 2 + offset.x, (PREVIEW_SIZE - height) / 2 + offset.y, width, height);
    const output = document.createElement('canvas');
    output.width = OUTPUT_SIZE;
    output.height = OUTPUT_SIZE;
    output.getContext('2d')?.drawImage(canvas, 0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
    cropRef.current(output.toDataURL('image/jpeg', 0.88));
  }, [image, zoom, offset]);

  function updateZoom(value: number) {
    setZoom(value);
    if (image) setOffset((current) => clampOffset(current, image, value));
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="relative mx-auto aspect-square w-full max-w-80 overflow-hidden rounded-2xl border border-line bg-panel-2">
        <canvas
          ref={canvasRef}
          width={PREVIEW_SIZE}
          height={PREVIEW_SIZE}
          className="h-full w-full cursor-grab touch-none active:cursor-grabbing"
          role="img"
          aria-label={t('头像裁剪预览，拖动调整位置')}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            dragRef.current = { x: event.clientX, y: event.clientY };
          }}
          onPointerMove={(event) => {
            if (!dragRef.current || !image) return;
            const ratio = PREVIEW_SIZE / event.currentTarget.getBoundingClientRect().width;
            const delta = { x: (event.clientX - dragRef.current.x) * ratio, y: (event.clientY - dragRef.current.y) * ratio };
            dragRef.current = { x: event.clientX, y: event.clientY };
            setOffset((current) => clampOffset({ x: current.x + delta.x, y: current.y + delta.y }, image, zoom));
          }}
          onPointerUp={(event) => {
            dragRef.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onPointerCancel={() => { dragRef.current = null; }}
        />
        <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3" aria-hidden="true">
          {Array.from({ length: 9 }, (_, index) => <span key={index} className="border border-white/35" />)}
        </div>
      </div>
      <label className="flex items-center gap-3 text-sm text-ink-dim"><span className="shrink-0">{t('头像缩放')}</span><input className="min-w-0 flex-1 accent-confirm" type="range" min="1" max="3" step="0.01" value={zoom} aria-label={t('头像缩放')} onChange={(event) => updateZoom(Number(event.target.value))} /><span className="w-11 text-right font-mono text-xs tabular-nums">{Math.round(zoom * 100)}%</span></label>
      <div className="flex items-center justify-between gap-3"><p className="text-xs leading-5 text-ink-faint">{t('拖动框选头像区域，缩放后可进一步微调')}</p><Button size="xs" variant="ghost" onClick={() => { setZoom(1); setOffset({ x: 0, y: 0 }); }}>{t('重置裁剪')}</Button></div>
    </div>
  );
}
