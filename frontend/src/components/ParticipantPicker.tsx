import { BookOpen, Check, Search, UserRound, X } from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';
import type { User } from '../api/types';
import { Button, EmptyHint, Modal, inputClass } from './ui';
import { useI18n } from '../i18n/I18nProvider';

function matches(user: User, query: string): boolean {
  const keyword = query.trim().toLowerCase();
  return !keyword || `${user.display_name} ${user.username} ${user.email}`.toLowerCase().includes(keyword);
}

export function ParticipantPicker({ users, value, onChange }: { users: User[]; value: string[]; onChange: (ids: string[]) => void }) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalQuery, setModalQuery] = useState('');
  const [draft, setDraft] = useState<string[]>([]);
  const selected = useMemo(() => value.map((id) => users.find((user) => user.id === id)).filter((user): user is User => Boolean(user)), [users, value]);
  const draftUsers = useMemo(() => draft.map((id) => users.find((user) => user.id === id)).filter((user): user is User => Boolean(user)), [users, draft]);
  const results = users.filter((user) => matches(user, query)).slice(0, 8);
  const contacts = users.filter((user) => matches(user, modalQuery));

  function add(id: string) {
    onChange(value.includes(id) ? value : [...value, id]);
    setQuery('');
    setSearchOpen(false);
    inputRef.current?.focus();
  }

  function openDirectory() {
    setDraft(value);
    setModalQuery('');
    setModalOpen(true);
  }

  return (
    <>
      <div className="relative">
        <div className="flex min-h-12 flex-wrap items-center gap-1.5 rounded-xl border border-line bg-panel px-2 py-1.5 outline-none transition focus-within:border-focus focus-within:ring-2 focus-within:ring-focus/15" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setSearchOpen(false); }}>
          <Search aria-hidden="true" className="ml-1 h-4 w-4 shrink-0 text-ink-faint" />
          {selected.map((user) => <span key={user.id} className="inline-flex h-8 items-center gap-0.5 rounded-lg bg-confirm/8 pl-2.5 pr-1 text-xs font-medium text-link">{user.display_name}<button type="button" className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md hover:bg-confirm/10" aria-label={t('移除 {name}', { name: user.display_name })} onClick={() => onChange(value.filter((id) => id !== user.id))}><X aria-hidden="true" className="h-3.5 w-3.5" /></button></span>)}
          <input
            ref={inputRef}
            className="h-9 min-w-[180px] flex-1 bg-transparent px-1 text-[15px] text-ink outline-none placeholder:text-ink-faint"
            value={query}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={searchOpen}
            aria-controls={listId}
            autoComplete="off"
            placeholder={selected.length ? t('继续输入') : t('输入姓名、账号或邮箱检索参会人')}
            onFocus={() => setSearchOpen(true)}
            onChange={(event) => { setQuery(event.target.value); setSearchOpen(true); }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setSearchOpen(false);
              if (event.key === 'Enter' && searchOpen && results.length) {
                event.preventDefault();
                add(results[0].id);
              }
            }}
          />
          <button type="button" className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink-dim transition-colors hover:bg-panel-2 hover:text-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus" aria-label={t('打开通讯录')} title={t('从通讯录选择')} onClick={openDirectory}><BookOpen aria-hidden="true" className="h-5 w-5" /></button>
          {searchOpen ? <div id={listId} role="listbox" className="absolute inset-x-0 top-[calc(100%+6px)] z-30 max-h-72 overflow-y-auto rounded-xl border border-line bg-panel p-1.5 shadow-panel">
            {results.length ? results.map((user) => {
              const checked = value.includes(user.id);
              return <button key={user.id} type="button" role="option" aria-selected={checked} className="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-left transition-colors hover:bg-panel-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus" onClick={() => add(user.id)}>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-confirm/10 text-link"><UserRound aria-hidden="true" className="h-4 w-4" /></span>
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-ink">{user.display_name}</span><span className="block truncate text-xs text-ink-faint">{user.email || `@${user.username}`}</span></span>
                {checked ? <Check aria-hidden="true" className="h-4 w-4 text-success" /> : null}
              </button>;
            }) : <p className="p-4 text-center text-sm text-ink-dim">{t('没有匹配的联系人')}</p>}
          </div> : null}
        </div>
      </div>

      <Modal open={modalOpen} title={t('选择内部参会人')} width="max-w-4xl" onClose={() => setModalOpen(false)} footer={<><Button variant="subtle" onClick={() => setModalOpen(false)}>{t('取消')}</Button><Button variant="confirm" onClick={() => { onChange(draft); setModalOpen(false); }}>{t('确定')}{draft.length ? `（${draft.length}）` : ''}</Button></>}>
        <div className="grid min-h-0 gap-5 md:grid-cols-2">
          <section className="flex min-h-0 flex-col">
            <h3 className="text-sm font-semibold text-ink">{t('通讯录')}</h3>
            <div className="relative mt-3"><Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" /><input className={`${inputClass} pl-9`} value={modalQuery} placeholder={t('搜索姓名、账号或邮箱')} onChange={(event) => setModalQuery(event.target.value)} /></div>
            <div className="mt-3 max-h-80 min-h-48 overflow-y-auto rounded-xl border border-line bg-panel-2/20 p-1.5">
              {contacts.length ? contacts.map((user) => {
                const added = draft.includes(user.id);
                return <button key={user.id} type="button" disabled={added} className="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-left transition-colors hover:bg-panel-2 disabled:cursor-default disabled:opacity-55" onClick={() => setDraft((current) => [...current, user.id])}>
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-ink">{user.display_name}</span><span className="block truncate text-xs text-ink-faint">{user.email || `@${user.username}`}</span></span>
                  <span className="text-xs font-medium text-link">{added ? t('已加入') : t('添加')}</span>
                </button>;
              }) : <EmptyHint>{t('没有匹配的联系人')}</EmptyHint>}
            </div>
          </section>
          <section className="flex min-h-0 flex-col">
            <h3 className="text-sm font-semibold text-ink">{t('已选参会人')} <span className="font-normal text-ink-faint">{t('{count} 人', { count: draft.length })}</span></h3>
            <div className="mt-3 max-h-[362px] min-h-48 overflow-y-auto rounded-xl border border-line bg-panel-2/20 p-1.5 md:mt-[52px]">
              {draftUsers.length ? draftUsers.map((user) => <div key={user.id} className="flex min-h-12 items-center gap-3 rounded-lg px-3">
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-ink">{user.display_name}</span><span className="block truncate text-xs text-ink-faint">{user.email || `@${user.username}`}</span></span>
                <button type="button" className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-ink-dim hover:bg-danger/10 hover:text-danger-soft" aria-label={t('移除 {name}', { name: user.display_name })} onClick={() => setDraft((current) => current.filter((id) => id !== user.id))}><X aria-hidden="true" className="h-4 w-4" /></button>
              </div>) : <EmptyHint>{t('从左侧通讯录点击姓名添加')}</EmptyHint>}
            </div>
          </section>
        </div>
      </Modal>
    </>
  );
}
