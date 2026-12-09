import { useEffect, useState } from 'react';
import { ACCESS_CODE_EVENT, clearAccessCode, getAccessCode, setAccessCode } from '../lib/storage';
import { Button, Field, Modal, inputClass } from './ui';

/** Reactive read of the internal access code stored in localStorage. */
export function useAccessCode(): string {
  const [code, setCode] = useState(() => getAccessCode());
  useEffect(() => {
    const sync = () => setCode(getAccessCode());
    window.addEventListener(ACCESS_CODE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(ACCESS_CODE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return code;
}

export function AccessCodeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const current = useAccessCode();
  const [value, setValue] = useState(current);

  useEffect(() => {
    if (open) setValue(current);
  }, [open, current]);

  return (
    <Modal
      open={open}
      title="内部访问码"
      onClose={onClose}
      footer={
        <>
          {current ? (
            <Button
              variant="subtle"
              onClick={() => {
                clearAccessCode();
                onClose();
              }}
            >
              清除
            </Button>
          ) : null}
          <Button variant="subtle" onClick={onClose}>
            取消
          </Button>
          <Button
            variant="confirm"
            disabled={!value.trim()}
            onClick={() => {
              setAccessCode(value);
              onClose();
            }}
          >
            保存
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2">
        <Field label="访问码" hint="仅保存在本机浏览器">
          <input
            className={inputClass}
            value={value}
            autoFocus
            placeholder="请输入内部访问码"
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && value.trim()) {
                setAccessCode(value);
                onClose();
              }
            }}
          />
        </Field>
        <p className="text-[11px] leading-relaxed text-ink-faint">
          访问码用于创建会议、查看会议与录制列表、管理 Webhook 与 API 密钥。它只保存在本机
          localStorage，不会随请求以外的方式外传。
        </p>
      </div>
    </Modal>
  );
}
