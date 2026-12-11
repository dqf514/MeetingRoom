import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { User } from '../api/types';
import { inputClass } from './ui';
import { useI18n } from '../i18n/I18nProvider';

export function hostAccountLabel(user: User): string {
  return `${user.display_name} · ${user.username}`;
}

export function HostAccountInput({ users, value, onChange, placeholder = '搜索并选择已有用户', className = '' }: { users: User[]; value: string; onChange: (userId: string) => void; placeholder?: string; className?: string }) {
  const { t } = useI18n();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const selected = users.find((user) => user.id === value);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const filteredUsers = useMemo(() => {
    const keyword = query.trim().toLocaleLowerCase();
    if (!keyword || selected && query === hostAccountLabel(selected)) return users;
    return users.filter((user) => `${user.display_name} ${user.username}`.toLocaleLowerCase().includes(keyword));
  }, [query, selected, users]);

  useEffect(() => {
    if (selected) setQuery(hostAccountLabel(selected));
    else if (!value && !open) setQuery('');
  }, [open, selected, value]);

  function selectUser(user: User) {
    onChange(user.id);
    setQuery(hostAccountLabel(user));
    setOpen(false);
    inputRef.current?.focus();
  }

  return (
    <div className="relative" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <input
        ref={inputRef}
        className={`${inputClass} ${className} pr-11`}
        value={query}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && filteredUsers[activeIndex] ? `${listId}-${filteredUsers[activeIndex].id}` : undefined}
        autoComplete="off"
        placeholder={placeholder}
        onFocus={(event) => {
          setOpen(true);
          setActiveIndex(0);
          event.currentTarget.select();
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          onChange('');
          setOpen(true);
          setActiveIndex(0);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setOpen(true);
            setActiveIndex((current) => filteredUsers.length ? (current + (event.key === 'ArrowDown' ? 1 : -1) + filteredUsers.length) % filteredUsers.length : 0);
          } else if (event.key === 'Enter' && open && filteredUsers[activeIndex]) {
            event.preventDefault();
            selectUser(filteredUsers[activeIndex]);
          } else if (event.key === 'Escape') {
            setOpen(false);
            setQuery(selected ? hostAccountLabel(selected) : '');
          }
        }}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label={t('展开主持人列表')}
        className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-ink-dim outline-none transition hover:bg-panel-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-focus"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (open) setOpen(false);
          else {
            inputRef.current?.focus();
            setOpen(true);
          }
        }}
      >
        <ChevronDown aria-hidden="true" className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open ? (
        <div id={listId} role="listbox" aria-label={t('主持人账号')} className="absolute inset-x-0 top-[calc(100%+6px)] z-40 max-h-64 overflow-y-auto rounded-xl border border-line bg-panel p-1.5 shadow-panel">
          {filteredUsers.length ? filteredUsers.map((user, index) => (
            <button
              id={`${listId}-${user.id}`}
              key={user.id}
              type="button"
              role="option"
              aria-selected={user.id === value}
              className={`flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-left outline-none transition focus-visible:ring-2 focus-visible:ring-focus ${index === activeIndex ? 'bg-panel-2' : 'hover:bg-panel-2/60'}`}
              onMouseEnter={() => setActiveIndex(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => selectUser(user)}
            >
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-ink">{user.display_name}</span><span className="block truncate text-xs text-ink-dim">{user.username} · {user.role === 'admin' ? t('管理员') : t('用户')}</span></span>
              {user.id === value ? <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-link" /> : null}
            </button>
          )) : <p className="px-3 py-4 text-center text-sm text-ink-dim">{t('没有匹配的用户')}</p>}
        </div>
      ) : null}
    </div>
  );
}
