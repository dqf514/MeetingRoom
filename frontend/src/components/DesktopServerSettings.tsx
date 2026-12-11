import { Server } from 'lucide-react';
import { useState } from 'react';
import { getDesktopServerOrigin, isDesktop, normalizeServerOrigin, setDesktopServerOrigin } from '../lib/desktop';
import { describeError } from '../lib/errors';
import { Button, ErrorText, Field, Modal, inputClass } from './ui';
import { useI18n } from '../i18n/I18nProvider';

export function DesktopServerSettings() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [origin, setOrigin] = useState(() => getDesktopServerOrigin());
  const [error, setError] = useState('');
  if (!isDesktop()) return null;

  function save() {
    try {
      const normalized = normalizeServerOrigin(origin);
      setDesktopServerOrigin(normalized);
      window.location.reload();
    } catch (requestError) {
      setError(describeError(requestError));
    }
  }

  return (
    <>
      <button type="button" aria-label={t('服务器设置')} title={t('服务器设置')} className="absolute right-0 top-2 flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl text-ink-faint outline-none transition hover:bg-panel hover:text-link focus-visible:ring-2 focus-visible:ring-focus" onClick={() => { setOrigin(getDesktopServerOrigin()); setError(''); setOpen(true); }}><Server aria-hidden="true" className="h-5 w-5" /></button>
      <Modal open={open} title={t('服务器设置')} onClose={() => setOpen(false)} footer={<><Button variant="subtle" onClick={() => setOpen(false)}>{t('取消')}</Button><Button variant="confirm" onClick={save}>{t('保存并连接')}</Button></>}>
        <div className="flex flex-col gap-4">
          <Field label={t('服务器地址')} hint={t('输入私有化部署地址，例如 https://meeting.example.com')}>
            <input className={inputClass} value={origin} autoComplete="url" inputMode="url" placeholder="http://127.0.0.1:8000" onChange={(event) => { setOrigin(event.target.value); setError(''); }} onKeyDown={(event) => { if (event.key === 'Enter') save(); }} />
          </Field>
          <ErrorText>{error}</ErrorText>
        </div>
      </Modal>
    </>
  );
}
