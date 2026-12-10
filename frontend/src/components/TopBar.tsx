import { Home, LayoutDashboard, LogIn, LogOut, Moon, Sun, UserRound, Users, Video } from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { AuthDialog } from './AuthDialog';
import { useAuth } from './AuthProvider';
import { useTheme } from './ThemeProvider';
import { Button } from './ui';

const NAV = [
  { to: '/', label: '首页', end: true, icon: Home },
  { to: '/join', label: '加入会议', end: true, icon: Users },
  { to: '/console', label: '控制台', end: false, icon: LayoutDashboard },
];

export function TopBar() {
  const { pathname } = useLocation();
  const { user, logout, loading } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [dialogOpen, setDialogOpen] = useState(false);
  const isLogin = pathname === '/login';

  if (pathname.startsWith('/m/')) return null;

  return (
    <>
      <header className="z-30 flex h-16 shrink-0 items-center gap-4 border-b border-line/80 bg-bg/90 px-4 backdrop-blur-xl sm:px-6">
        <Link to="/" className="flex min-h-11 shrink-0 items-center gap-2.5" aria-label="MeetingRoom 首页">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-confirm shadow-lg shadow-confirm/20"><Video aria-hidden="true" className="h-5 w-5 text-white" /></span>
          <span className="hidden sm:block"><span className="block text-sm font-bold tracking-tight text-ink">MeetingRoom</span><span className="block text-[11px] text-ink-faint">企业视频协作</span></span>
        </Link>
        <nav className="ml-4 hidden items-center gap-1 md:flex" aria-label="公共导航">
          <Link to="/#product" className="inline-flex min-h-11 items-center rounded-xl px-3.5 py-2 text-sm font-medium text-ink-dim transition-colors hover:bg-panel-2/60 hover:text-ink">产品能力</Link>
          <Link to="/#scenarios" className="inline-flex min-h-11 items-center rounded-xl px-3.5 py-2 text-sm font-medium text-ink-dim transition-colors hover:bg-panel-2/60 hover:text-ink">使用场景</Link>
          <Link to="/#security" className="inline-flex min-h-11 items-center rounded-xl px-3.5 py-2 text-sm font-medium text-ink-dim transition-colors hover:bg-panel-2/60 hover:text-ink">安全与稳定性</Link>
          <NavLink to="/join" className={({ isActive }) => `inline-flex min-h-11 items-center rounded-xl px-3.5 py-2 text-sm font-medium transition-colors ${isActive ? 'bg-panel-2 text-ink' : 'text-ink-dim hover:bg-panel-2/60 hover:text-ink'}`}>加入会议</NavLink>
        </nav>
        <div className="ml-auto flex min-w-0 items-center gap-2">
          <NavLink to="/console" className={({ isActive }) => `inline-flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-medium transition-colors ${isActive ? 'bg-panel-2 text-ink' : 'text-ink-dim hover:bg-panel-2 hover:text-ink'}`} aria-label="进入会议控制台">
            <LayoutDashboard aria-hidden="true" className="h-4 w-4 sm:hidden" /><span className="hidden sm:inline">控制台</span>
          </NavLink>
          <Button
            variant="ghost"
            size="sm"
            onClick={toggleTheme}
            icon={theme === 'light' ? <Moon aria-hidden="true" className="h-4 w-4" /> : <Sun aria-hidden="true" className="h-4 w-4" />}
            aria-label={theme === 'light' ? '切换到深色模式' : '切换到浅色模式'}
            aria-pressed={theme === 'dark'}
            title={theme === 'light' ? '切换到深色模式' : '切换到浅色模式'}
          ><span className="hidden xl:inline">{theme === 'light' ? '深色' : '浅色'}</span></Button>
          {!isLogin ? <Button
            variant={user ? 'subtle' : 'confirm'}
            size="sm"
            disabled={loading}
            icon={user ? <UserRound aria-hidden="true" className="h-4 w-4" /> : <LogIn aria-hidden="true" className="h-4 w-4" />}
            onClick={() => setDialogOpen(true)}
            title={user ? `${user.role === 'admin' ? '高级管理员' : '会议管理员'}，点击管理账号` : '登录管理控制台'}
            aria-label={user ? `${user.display_name}，管理账号` : '登录管理控制台'}
          >
            <span className="hidden max-w-32 truncate sm:inline">{loading ? '检查登录…' : user ? user.display_name : '登录'}</span>
          </Button> : null}
          {user ? <Button variant="ghost" size="sm" onClick={() => void logout()} icon={<LogOut aria-hidden="true" className="h-4 w-4" />} aria-label="退出登录" title="退出登录"><span className="hidden lg:inline">退出</span></Button> : null}
        </div>
      </header>
      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-3 border-t border-line bg-panel/95 px-3 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden" aria-label="移动端公共导航">
        {NAV.map((item) => {
          const Icon = item.icon;
          return <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-medium ${isActive ? 'text-link' : 'text-ink-dim'}`}><Icon aria-hidden="true" className="h-5 w-5" />{item.label}</NavLink>;
        })}
      </nav>
      <AuthDialog open={dialogOpen} onClose={() => setDialogOpen(false)} />
    </>
  );
}
