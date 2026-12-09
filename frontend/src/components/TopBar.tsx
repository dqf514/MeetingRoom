import { KeyRound, Video } from 'lucide-react';
import { useContext, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { AccessCodeDialog, useAccessCode } from './AccessCodeDialog';
import { PageTitleContext } from './PageTitle';
import { Button } from './ui';

const NAV = [
  { to: '/', label: '首页', end: true },
  { to: '/recordings', label: '录制管理', end: false },
  { to: '/guide', label: '导引', end: false },
];

function maskCode(code: string): string {
  if (code.length <= 4) return '····';
  return `····${code.slice(-4)}`;
}

export function TopBar() {
  const { title } = useContext(PageTitleContext);
  const accessCode = useAccessCode();
  const [dialogOpen, setDialogOpen] = useState(false);

  return (
    <>
      <header className="flex h-8 shrink-0 items-center gap-2 border-b border-line bg-panel px-2 text-xs">
        <Link to="/" className="flex items-center gap-1.5 font-semibold text-ink">
          <Video className="h-3.5 w-3.5 text-confirm" />
          <span>视频会议</span>
        </Link>
        <span className="text-ink-faint">/</span>
        <span className="max-w-[40vw] truncate font-medium text-ink" title={title}>
          {title || '首页'}
        </span>

        <nav className="ml-3 flex items-center gap-0.5">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `rounded px-2 py-1 leading-none transition-colors ${
                  isActive ? 'bg-panel-2 text-ink' : 'text-ink-dim hover:bg-panel-2 hover:text-ink'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-1.5">
          <Button
            variant={accessCode ? 'subtle' : 'warn'}
            size="xs"
            icon={<KeyRound className="h-3 w-3" />}
            onClick={() => setDialogOpen(true)}
            title={accessCode ? '点击修改或清除内部访问码' : '设置内部访问码'}
          >
            {accessCode ? `访问码 ${maskCode(accessCode)}` : '设置访问码'}
          </Button>
        </div>
      </header>
      <AccessCodeDialog open={dialogOpen} onClose={() => setDialogOpen(false)} />
    </>
  );
}
