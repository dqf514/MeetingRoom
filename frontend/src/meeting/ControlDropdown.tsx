import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRoomContext } from '@livekit/components-react';

function DropdownFrame({ label, disabled = false, children, onOpen }: { label: string; disabled?: boolean; children: (close: () => void) => ReactNode; onOpen?: () => void }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        disabled={disabled}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        title={label}
        className="flex h-11 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink-dim outline-none transition-colors hover:bg-panel hover:text-ink focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-40"
        onClick={() => { if (!open) onOpen?.(); setOpen((current) => !current); }}
      ><ChevronDown aria-hidden="true" className="h-4 w-4" /></button>
      {open ? <div role="menu" aria-label={label} className="absolute bottom-[calc(100%+8px)] left-0 z-40 min-w-56 overflow-hidden rounded-xl border border-line bg-panel p-1.5 shadow-panel">{children(() => setOpen(false))}</div> : null}
    </div>
  );
}

export function DeviceDropdown({ kind, disabled = false, onError }: { kind: 'audioinput' | 'videoinput'; disabled?: boolean; onError: (message: string) => void }) {
  const room = useRoomContext();
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [activeId, setActiveId] = useState(() => room.getActiveDevice(kind) ?? 'default');
  const label = kind === 'audioinput' ? '选择麦克风' : '选择摄像头';

  async function refresh() {
    try {
      const items = await navigator.mediaDevices.enumerateDevices();
      setDevices(items.filter((item) => item.kind === kind));
      setActiveId(room.getActiveDevice(kind) ?? 'default');
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <DropdownFrame label={label} disabled={disabled} onOpen={() => void refresh()}>
      {(close) => <>
        {devices.length ? devices.map((device, index) => {
          const active = activeId === device.deviceId;
          return <button key={device.deviceId} type="button" role="menuitemradio" aria-checked={active} className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-lg px-3 text-left text-sm text-ink outline-none transition-colors hover:bg-panel-2 focus-visible:ring-2 focus-visible:ring-focus" onClick={() => {
            void room.switchActiveDevice(kind, device.deviceId, true).then(() => {
              setActiveId(device.deviceId);
              close();
            }).catch((error) => onError(error instanceof Error ? error.message : String(error)));
          }}>
            <span className="min-w-0 flex-1 truncate">{device.label || `${label.slice(2)} ${index + 1}`}</span>{active ? <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-success" /> : null}
          </button>;
        }) : <p className="px-3 py-3 text-sm text-ink-dim">未检测到可用设备</p>}
      </>}
    </DropdownFrame>
  );
}

export function ShareModeDropdown({ allAllowed, disabled = false, onChange }: { allAllowed: boolean; disabled?: boolean; onChange: (allowAll: boolean) => void }) {
  return (
    <DropdownFrame label="设置共享方式" disabled={disabled}>
      {(close) => <>
        {[{ value: true, label: '所有人共享', detail: '所有参会者均可共享屏幕' }, { value: false, label: '仅主持人共享', detail: '其他参会者的共享按钮将禁用' }].map((option) => <button key={option.label} type="button" role="menuitemradio" aria-checked={allAllowed === option.value} className="flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-left outline-none transition-colors hover:bg-panel-2 focus-visible:ring-2 focus-visible:ring-focus" onClick={() => { onChange(option.value); close(); }}>
          <span className="min-w-0 flex-1"><span className="block text-sm font-medium text-ink">{option.label}</span><span className="mt-0.5 block text-xs text-ink-dim">{option.detail}</span></span>{allAllowed === option.value ? <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-success" /> : null}
        </button>)}
      </>}
    </DropdownFrame>
  );
}
