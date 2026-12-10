import { History, LayoutDashboard, Settings2 } from 'lucide-react';
import { NavLink, Outlet } from 'react-router-dom';

const CONSOLE_NAV = [
  { to: '/console', label: '会议', icon: LayoutDashboard, end: true },
  { to: '/console/history', label: '会议历史', icon: History, end: false },
  { to: '/guide', label: '系统管理', icon: Settings2, end: false },
];

export function ConsoleLayout() {
  return (
    <>
      <div className="border-b border-line/80 bg-panel/70">
        <nav className="mx-auto flex max-w-[1600px] gap-1 overflow-x-auto px-4 sm:px-6" aria-label="控制台子导航">
          {CONSOLE_NAV.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => `inline-flex min-h-12 shrink-0 items-center gap-2 border-b-2 px-4 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-focus ${isActive ? 'border-confirm text-link' : 'border-transparent text-ink-dim hover:bg-panel-2/50 hover:text-ink'}`}
              >
                <Icon aria-hidden="true" className="h-4 w-4" />{item.label}
              </NavLink>
            );
          })}
        </nav>
      </div>
      <Outlet />
    </>
  );
}
