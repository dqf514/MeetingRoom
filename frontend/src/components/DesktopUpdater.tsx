import { Download, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getDesktopVersion, isDesktop } from '../lib/desktop';
import { useI18n } from '../i18n/I18nProvider';
import { Button, Modal } from './ui';

const CHECK_EVENT = 'meetingroom:check-desktop-update';
const CHECK_INTERVAL = 6 * 60 * 60 * 1000;

type UpdateInfo = { version: string; currentVersion: string; notes: string };
type UpdateStatus = 'checking' | 'available' | 'downloading' | 'ready' | 'latest' | 'error';
type Progress = { chunkLength: number; contentLength?: number };

export function requestDesktopUpdateCheck() {
  window.dispatchEvent(new Event(CHECK_EVENT));
}

export function DesktopUpdater() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<UpdateStatus>('checking');
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [currentVersion, setCurrentVersion] = useState('');
  const [error, setError] = useState('');
  const [downloaded, setDownloaded] = useState(0);
  const [total, setTotal] = useState(0);
  const checking = useRef(false);

  const check = useCallback(async (manual: boolean) => {
    if (!isDesktop() || checking.current) return;
    checking.current = true;
    if (manual) {
      setOpen(true);
      setStatus('checking');
      setError('');
    }
    try {
      const update = await invoke<UpdateInfo | null>('check_desktop_update');
      if (update) {
        setInfo(update);
        setStatus('available');
        setOpen(true);
      } else if (manual) {
        setStatus('latest');
      }
    } catch (requestError) {
      if (manual) {
        setError(String(requestError));
        setStatus('error');
        setOpen(true);
      }
    } finally {
      checking.current = false;
    }
  }, []);

  useEffect(() => {
    if (!isDesktop()) return;
    void getDesktopVersion().then(setCurrentVersion).catch(() => undefined);
    const timer = window.setTimeout(() => void check(false), 4000);
    const interval = window.setInterval(() => void check(false), CHECK_INTERVAL);
    const manual = () => void check(true);
    window.addEventListener(CHECK_EVENT, manual);
    let unlisten: (() => void) | undefined;
    void listen<Progress>('desktop-update-progress', (event) => {
      setDownloaded((current) => current + event.payload.chunkLength);
      if (event.payload.contentLength) setTotal(event.payload.contentLength);
    }).then((cleanup) => { unlisten = cleanup; });
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
      window.removeEventListener(CHECK_EVENT, manual);
      unlisten?.();
    };
  }, [check]);

  async function install() {
    setStatus('downloading');
    setDownloaded(0);
    setTotal(0);
    setError('');
    try {
      await invoke('install_desktop_update');
      setStatus('ready');
    } catch (requestError) {
      setError(String(requestError));
      setStatus('error');
    }
  }

  const busy = status === 'checking' || status === 'downloading';
  const percent = total ? Math.min(100, Math.round(downloaded / total * 100)) : 0;
  const title = status === 'ready' ? t('更新已安装') : status === 'latest' ? t('当前已是最新版本') : t('客户端更新');
  const footer = status === 'available' ? <><Button variant="subtle" onClick={() => setOpen(false)}>{t('稍后更新')}</Button><Button variant="confirm" icon={<Download aria-hidden="true" className="h-4 w-4" />} onClick={() => void install()}>{t('下载并安装')}</Button></>
    : status === 'ready' ? <Button variant="confirm" onClick={() => void invoke('restart_desktop_app')}>{t('立即重启')}</Button>
      : status === 'error' ? <><Button variant="subtle" onClick={() => setOpen(false)}>{t('关闭')}</Button><Button variant="confirm" icon={<RefreshCw aria-hidden="true" className="h-4 w-4" />} onClick={() => info ? void install() : void check(true)}>{t('重试')}</Button></>
        : !busy ? <Button variant="subtle" onClick={() => setOpen(false)}>{t('关闭')}</Button> : undefined;

  return (
    <Modal open={open} title={title} onClose={() => { if (!busy) setOpen(false); }} footer={footer}>
      <div className="flex flex-col gap-4">
        {currentVersion ? <p className="text-xs text-ink-faint">{t('当前版本 {version}', { version: `v${currentVersion}` })}</p> : null}
        {status === 'checking' ? <p className="flex items-center gap-2 text-sm text-ink-dim"><RefreshCw aria-hidden="true" className="h-4 w-4 animate-spin" />{t('正在检查新版本…')}</p> : null}
        {status === 'latest' ? <p className="text-sm leading-6 text-ink-dim">{t('你使用的客户端已经是最新版本，无需更新。')}</p> : null}
        {info && status !== 'latest' ? <div><p className="text-sm leading-6 text-ink"><span className="font-semibold">{t('发现新版本 {version}', { version: info.version })}</span></p>{info.notes ? <p className="mt-3 max-h-40 overflow-auto whitespace-pre-wrap rounded-xl bg-panel-2/50 p-3 text-xs leading-5 text-ink-dim">{info.notes}</p> : null}</div> : null}
        {status === 'available' ? <p className="text-sm leading-6 text-ink-dim">{t('更新包经过数字签名验证，下载安装完成后重启即可使用新版本。')}</p> : null}
        {status === 'downloading' ? <div><div className="flex items-center justify-between gap-3 text-xs text-ink-dim"><span>{t('正在下载并验证更新…')}</span><span className="font-mono tabular-nums">{total ? `${percent}%` : `${(downloaded / 1024 / 1024).toFixed(1)} MB`}</span></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-panel-2"><div className="h-full rounded-full bg-confirm transition-[width]" style={{ width: `${total ? percent : 35}%` }} /></div><p className="mt-2 text-xs leading-5 text-ink-faint">{t('请勿关闭客户端，安装期间请勿断开网络。')}</p></div> : null}
        {status === 'ready' ? <p className="text-sm leading-6 text-ink-dim">{t('新版本已安全安装。重启客户端后生效，未结束的会议请先妥善处理。')}</p> : null}
        {status === 'error' ? <p role="alert" className="rounded-xl border border-danger/30 bg-danger/5 p-3 text-sm leading-6 text-danger-soft">{t('更新失败：{error}', { error })}</p> : null}
      </div>
    </Modal>
  );
}
