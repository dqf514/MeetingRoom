import { KeyRound, Languages, LogOut, Moon, RefreshCw, Sun, UserRound } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { AuthDialog } from './AuthDialog';
import { DesktopDownloadLink } from './DesktopDownloadLink';
import { requestDesktopUpdateCheck } from './DesktopUpdater';
import { ProfileDialog } from './ProfileDialog';
import { useAuth } from './AuthProvider';
import { BrandMark, useBrand } from './BrandProvider';
import { useTheme } from './ThemeProvider';
import { UserAvatar } from './UserAvatar';
import { getDesktopVersion, isDesktop } from '../lib/desktop';

const NAV = [
  { to: '/console', label: '会议', end: true },
  { to: '/console/history', label: '会议历史', end: false },
  { to: '/guide', label: '系统管理', end: false },
];

export function TopBar() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const brand = useBrand();
  const { language, setLanguage, t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [desktopVersion, setDesktopVersion] = useState('');
  const accountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isDesktop()) void getDesktopVersion().then(setDesktopVersion).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (!accountRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const closeEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeEscape);
    };
  }, [menuOpen]);

  if (pathname.startsWith('/m/') || !user) return null;
  const accountName = user.display_name.trim() || user.username;
  const navigation = NAV.filter((item) => item.to !== '/guide' || user.role === 'admin');

  return (
    <>
      <header className="z-30 flex h-16 shrink-0 items-center gap-2 border-b border-line/80 bg-panel px-4 shadow-sm sm:gap-6 sm:px-6">
        <Link to="/console" className="flex min-h-11 shrink-0 items-center gap-2.5 text-[17px] font-bold tracking-[-0.02em] text-ink" aria-label={`${brand.name} ${t('控制台')}`}><BrandMark className="h-9 w-9 shadow-sm" />{brand.name}</Link>
        <nav className="hidden items-center gap-1 md:flex" aria-label={t('主导航')}>
          {navigation.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `inline-flex min-h-11 items-center rounded-xl px-3.5 text-sm font-medium transition-colors ${isActive ? 'bg-confirm/10 font-semibold text-link shadow-sm' : 'text-ink-dim hover:bg-panel-2/60 hover:text-ink'}`}>{t(item.label)}</NavLink>
          ))}
        </nav>
        <div className="ml-auto"><DesktopDownloadLink /></div>
        <div ref={accountRef} className="relative">
          <button
            type="button"
            className="flex h-11 max-w-28 cursor-pointer items-center gap-2 rounded-full border border-confirm/20 bg-confirm/10 py-1.5 pl-1.5 pr-3.5 text-link outline-none transition hover:border-focus hover:bg-confirm/15 focus-visible:ring-2 focus-visible:ring-focus sm:max-w-56"
            aria-label={t('账号菜单：{name}', { name: accountName })}
            aria-expanded={menuOpen}
            aria-controls="account-menu"
            title={accountName}
            onClick={() => setMenuOpen((current) => !current)}
          >
            <UserAvatar name={accountName} src={user.avatar_url} className="h-8 w-8 border-0 bg-panel text-sm" />
            <span className="truncate text-sm font-medium text-ink">{accountName}</span>
          </button>
          {menuOpen ? (
            <div id="account-menu" role="menu" className="absolute right-0 top-[calc(100%+8px)] w-52 rounded-2xl border border-line bg-panel p-2 shadow-xl shadow-black/10">
              <button type="button" role="menuitem" onClick={() => { setLanguage(language === 'zh' ? 'en' : 'zh'); setMenuOpen(false); }} className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-left text-sm text-ink outline-none transition hover:bg-panel-2 focus-visible:ring-2 focus-visible:ring-focus"><Languages aria-hidden="true" className="h-4 w-4 text-ink-dim" />{language === 'zh' ? 'English' : '中文'}</button>
              <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); setProfileOpen(true); }} className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-left text-sm text-ink outline-none transition hover:bg-panel-2 focus-visible:ring-2 focus-visible:ring-focus"><UserRound aria-hidden="true" className="h-4 w-4 text-ink-dim" />{t('个人信息')}</button>
              <button type="button" role="menuitem" onClick={() => { toggleTheme(); setMenuOpen(false); }} className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-left text-sm text-ink outline-none transition hover:bg-panel-2 focus-visible:ring-2 focus-visible:ring-focus">{theme === 'light' ? <Moon aria-hidden="true" className="h-4 w-4 text-ink-dim" /> : <Sun aria-hidden="true" className="h-4 w-4 text-ink-dim" />}{theme === 'light' ? t('深色模式') : t('浅色模式')}</button>
              <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); setPasswordOpen(true); }} className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-left text-sm text-ink outline-none transition hover:bg-panel-2 focus-visible:ring-2 focus-visible:ring-focus"><KeyRound aria-hidden="true" className="h-4 w-4 text-ink-dim" />{t('修改密码')}</button>
              {isDesktop() ? <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); requestDesktopUpdateCheck(); }} className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-left text-sm text-ink outline-none transition hover:bg-panel-2 focus-visible:ring-2 focus-visible:ring-focus"><RefreshCw aria-hidden="true" className="h-4 w-4 text-ink-dim" /><span>{t('检查更新')}</span>{desktopVersion ? <span className="ml-auto font-mono text-xs text-ink-faint">v{desktopVersion}</span> : null}</button> : null}
              <div className="my-1 border-t border-line/70" />
              <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); void logout().then(() => navigate('/')); }} className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-left text-sm text-danger-soft outline-none transition hover:bg-danger/10 focus-visible:ring-2 focus-visible:ring-focus"><LogOut aria-hidden="true" className="h-4 w-4" />{t('退出')}</button>
            </div>
          ) : null}
        </div>
      </header>
      <nav className={`fixed inset-x-0 bottom-0 z-40 grid border-t border-line bg-panel/95 px-3 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden ${navigation.length === 2 ? 'grid-cols-2' : 'grid-cols-3'}`} aria-label={t('移动端主导航')}>
        {navigation.map((item) => <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `flex min-h-14 items-center justify-center text-sm font-medium ${isActive ? 'bg-confirm/10 font-semibold text-link' : 'text-ink-dim'}`}>{t(item.label)}</NavLink>)}
      </nav>
      <AuthDialog open={passwordOpen} onClose={() => setPasswordOpen(false)} />
      <ProfileDialog open={profileOpen} onClose={() => setProfileOpen(false)} />
    </>
  );
}
