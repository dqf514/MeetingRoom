import { ImageUp, Save } from 'lucide-react';
import { useState } from 'react';
import { updateBranding, uploadBrandLogo } from '../api/endpoints';
import { describeError } from '../lib/errors';
import { useAuth } from './AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { BrandMark, useBrand } from './BrandProvider';
import { Button, ErrorText, Field, Panel, inputClass } from './ui';

export function BrandSettings() {
  const { token } = useAuth();
  const brand = useBrand();
  const { t } = useI18n();
  const [name, setName] = useState(brand.name);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function save() {
    if (!name.trim()) {
      setError(t('品牌名称不能为空'));
      return;
    }
    if (file && file.size > 2 * 1024 * 1024) {
      setError(t('Logo 文件不能超过 2 MB'));
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const updated = await updateBranding(token, name.trim());
      if (file) {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('无法读取 Logo 文件'));
          reader.readAsDataURL(file);
        });
        const withLogo = await uploadBrandLogo(token, file.type, dataUrl.slice(dataUrl.indexOf(',') + 1));
        brand.setBrand(withLogo);
      } else {
        brand.setBrand(updated);
      }
      setFile(null);
      setMessage(t('品牌设置已保存并全站生效'));
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title={t('品牌设置')} description={t('自定义网站与桌面客户端显示的名称和 Logo')}>
      <div className="grid items-end gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(280px,.7fr)_auto]">
        <Field label={t('品牌名称')}><input className={inputClass} value={name} maxLength={60} onChange={(event) => setName(event.target.value)} /></Field>
        <Field label={t('品牌 Logo')} hint={t('PNG、JPEG、WebP，最大 2 MB')}><input className={`${inputClass} py-2`} type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></Field>
        <Button variant="confirm" size="md" busy={busy} icon={<Save aria-hidden="true" className="h-4 w-4" />} onClick={() => void save()}>{t('保存品牌设置')}</Button>
      </div>
      <div className="mt-5 flex items-center gap-3 rounded-xl border border-line bg-panel-2/30 p-4"><BrandMark className="h-14 w-14" /><div><div className="font-semibold text-ink">{name || brand.name}</div><div className="mt-1 flex items-center gap-1.5 text-xs text-ink-dim"><ImageUp aria-hidden="true" className="h-4 w-4" />{file?.name || t('当前全站品牌预览')}</div></div></div>
      {error ? <div className="mt-4"><ErrorText>{error}</ErrorText></div> : null}
      {message ? <p role="status" className="mt-4 text-sm text-success">{message}</p> : null}
    </Panel>
  );
}
