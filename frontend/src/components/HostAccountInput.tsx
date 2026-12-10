import { useEffect, useId, useState } from 'react';
import type { User } from '../api/types';
import { inputClass } from './ui';

export function hostAccountLabel(user: User): string {
  return `${user.display_name} · ${user.username}`;
}

export function HostAccountInput({ users, value, onChange, placeholder = '搜索并选择已有用户', className = '' }: { users: User[]; value: string; onChange: (userId: string) => void; placeholder?: string; className?: string }) {
  const listId = useId();
  const selected = users.find((user) => user.id === value);
  const [query, setQuery] = useState('');

  useEffect(() => {
    setQuery(selected ? hostAccountLabel(selected) : '');
  }, [selected]);

  return (
    <>
      <input
        className={`${inputClass} ${className}`}
        value={query}
        list={listId}
        autoComplete="off"
        placeholder={placeholder}
        onChange={(event) => {
          const next = event.target.value;
          setQuery(next);
          onChange(users.find((user) => hostAccountLabel(user) === next)?.id ?? '');
        }}
      />
      <datalist id={listId}>{users.map((user) => <option key={user.id} value={hostAccountLabel(user)}>{user.role === 'admin' ? '高级管理员' : '会议管理员'}</option>)}</datalist>
    </>
  );
}
