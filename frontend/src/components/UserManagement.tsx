import { KeyRound, Pencil, Plus, RefreshCw, ShieldCheck, UserRound } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { createUser, listUsers, updateUser } from '../api/endpoints';
import type { User, UserRole } from '../api/types';
import { describeError } from '../lib/errors';
import { formatDateTime } from '../lib/format';
import { Badge, Button, EmptyHint, ErrorText, Field, Loading, Modal, Panel, PasswordInput, inputClass, tableClass, tdClass, thClass } from './ui';

export function UserManagement({ token, currentUser }: { token: string; currentUser: User }) {
  const [items, setItems] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('operator');
  const [creating, setCreating] = useState(false);
  const [resetUser, setResetUser] = useState<User | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [editUser, setEditUser] = useState<User | null>(null);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const page = await listUsers(token);
      setItems(page.items ?? []);
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { void load(); }, [load]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setCreating(true);
    setError('');
    try {
      await createUser(token, { username: username.trim(), display_name: displayName.trim(), email: email.trim(), phone: phone.trim(), password, role });
      setUsername('');
      setDisplayName('');
      setEmail('');
      setPhone('');
      setPassword('');
      setRole('operator');
      await load();
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setCreating(false);
    }
  }

  async function patch(user: User, payload: { display_name?: string; email?: string; phone?: string; role?: UserRole; active?: boolean; password?: string }) {
    setBusyId(user.id);
    setError('');
    try {
      const updated = await updateUser(token, user.id, payload);
      setItems((current) => current.map((item) => item.id === updated.id ? updated : item));
      if (payload.password) {
        setResetUser(null);
        setResetPassword('');
      }
      if (payload.display_name !== undefined || payload.email !== undefined || payload.phone !== undefined) setEditUser(null);
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusyId('');
    }
  }

  return (
    <Panel
      title="用户与角色"
      description="会议管理员可创建和管理会议；高级管理员还可管理用户与系统设置"
      actions={<Button variant="ghost" size="xs" icon={<RefreshCw aria-hidden="true" className="h-4 w-4" />} busy={loading} onClick={() => void load()}>刷新</Button>}
    >
      <form className="grid items-end gap-3 rounded-xl bg-panel-2/35 p-4 sm:grid-cols-2 xl:grid-cols-3" onSubmit={submit}>
        <Field label="用户名"><input className={inputClass} value={username} minLength={3} maxLength={32} pattern="[A-Za-z0-9_.\-]+" autoComplete="off" placeholder="字母、数字或 _ . -" onChange={(event) => setUsername(event.target.value)} /></Field>
        <Field label="显示姓名"><input className={inputClass} value={displayName} maxLength={100} autoComplete="off" placeholder="用户显示名称" onChange={(event) => setDisplayName(event.target.value)} /></Field>
        <Field label="邮箱（选填）"><input className={inputClass} type="email" value={email} maxLength={320} autoComplete="off" placeholder="name@example.com" onChange={(event) => setEmail(event.target.value)} /></Field>
        <Field label="手机号（选填）"><input className={inputClass} type="tel" value={phone} maxLength={32} autoComplete="off" placeholder="+86 138 0013 8000" onChange={(event) => setPhone(event.target.value)} /></Field>
        <Field label="初始密码" hint="至少 8 位"><PasswordInput value={password} minLength={8} maxLength={128} autoComplete="new-password" onChange={(event) => setPassword(event.target.value)} /></Field>
        <Field label="角色"><select className={inputClass} value={role} onChange={(event) => setRole(event.target.value as UserRole)}><option value="operator">会议管理员</option><option value="admin">高级管理员</option></select></Field>
        <Button type="submit" variant="confirm" size="md" busy={creating} icon={<Plus aria-hidden="true" className="h-4 w-4" />}>创建用户</Button>
      </form>
      {error ? <div className="mt-4"><ErrorText>{error}</ErrorText></div> : null}
      <div className="mt-5 overflow-x-auto">
        {loading && items.length === 0 ? <Loading label="正在加载用户…" /> : items.length === 0 ? <EmptyHint>暂无用户</EmptyHint> : (
          <table className={tableClass}>
            <thead><tr><th className={thClass}>用户</th><th className={thClass}>角色</th><th className={thClass}>状态</th><th className={thClass}>最近登录</th><th className={`${thClass} text-right`}>操作</th></tr></thead>
            <tbody>{items.map((item) => {
              const self = item.id === currentUser.id;
              const busy = busyId === item.id;
              return <tr key={item.id} className="transition-colors hover:bg-panel-2/35">
                <td className={tdClass}><div className="flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-confirm/10 text-link"><UserRound aria-hidden="true" className="h-4 w-4" /></span><div><p className="font-medium text-ink">{item.display_name}{self ? <span className="ml-2 text-xs text-ink-faint">（当前账号）</span> : null}</p><p className="mt-0.5 text-xs text-ink-dim">@{item.username}</p>{item.email ? <p className="mt-0.5 text-xs text-ink-dim">{item.email}</p> : null}{item.phone ? <p className="mt-0.5 text-xs text-ink-dim">{item.phone}</p> : null}</div></div></td>
                <td className={tdClass}><Badge tone={item.role === 'admin' ? 'info' : 'muted'}>{item.role === 'admin' ? '高级管理员' : '会议管理员'}</Badge></td>
                <td className={tdClass}><Badge tone={item.active ? 'ok' : 'danger'}>{item.active ? '正常' : '已停用'}</Badge>{item.must_change_password ? <span className="ml-2 text-xs text-warn-ink">需改密</span> : null}</td>
                <td className={tdClass}>{formatDateTime(item.last_login_at)}</td>
                <td className={tdClass}><div className="flex justify-end gap-2">
                  <Button size="xs" variant="subtle" busy={busy} icon={<Pencil aria-hidden="true" className="h-4 w-4" />} onClick={() => { setEditUser(item); setEditDisplayName(item.display_name); setEditEmail(item.email); setEditPhone(item.phone); }}>编辑资料</Button>
                  <Button size="xs" variant="subtle" busy={busy} disabled={self} title={self ? '不能修改当前账号角色' : '切换用户角色'} icon={<ShieldCheck aria-hidden="true" className="h-4 w-4" />} onClick={() => void patch(item, { role: item.role === 'admin' ? 'operator' : 'admin' })}>切换角色</Button>
                  <Button size="xs" variant="subtle" busy={busy} icon={<KeyRound aria-hidden="true" className="h-4 w-4" />} onClick={() => setResetUser(item)}>重置密码</Button>
                  <Button size="xs" variant={item.active ? 'danger' : 'go'} busy={busy} disabled={self} onClick={() => void patch(item, { active: !item.active })}>{item.active ? '停用' : '启用'}</Button>
                </div></td>
              </tr>;
            })}</tbody>
          </table>
        )}
      </div>
      <Modal
        open={Boolean(editUser)}
        title={`编辑 ${editUser?.display_name ?? ''} 的资料`}
        onClose={() => setEditUser(null)}
        footer={<><Button variant="subtle" onClick={() => setEditUser(null)}>取消</Button><Button variant="confirm" busy={Boolean(editUser && busyId === editUser.id)} disabled={!editDisplayName.trim()} onClick={() => { if (editUser) void patch(editUser, { display_name: editDisplayName.trim(), email: editEmail.trim(), phone: editPhone.trim() }); }}>保存资料</Button></>}
      >
        <div className="flex flex-col gap-4">
          <Field label="显示姓名"><input className={inputClass} value={editDisplayName} maxLength={100} data-autofocus onChange={(event) => setEditDisplayName(event.target.value)} /></Field>
          <Field label="邮箱（选填）"><input className={inputClass} type="email" value={editEmail} maxLength={320} placeholder="name@example.com" onChange={(event) => setEditEmail(event.target.value)} /></Field>
          <Field label="手机号（选填）"><input className={inputClass} type="tel" value={editPhone} maxLength={32} placeholder="+86 138 0013 8000" onChange={(event) => setEditPhone(event.target.value)} /></Field>
        </div>
      </Modal>
      <Modal
        open={Boolean(resetUser)}
        title={`重置 ${resetUser?.display_name ?? ''} 的密码`}
        onClose={() => setResetUser(null)}
        footer={<><Button variant="subtle" onClick={() => setResetUser(null)}>取消</Button><Button variant="confirm" busy={Boolean(resetUser && busyId === resetUser.id)} disabled={resetPassword.length < 8} onClick={() => { if (resetUser) void patch(resetUser, { password: resetPassword }); }}>确认重置</Button></>}
      >
        <Field label="新密码" hint="至少 8 位"><PasswordInput value={resetPassword} minLength={8} maxLength={128} autoComplete="new-password" data-autofocus onChange={(event) => setResetPassword(event.target.value)} /></Field>
        <p className="mt-3 text-xs text-warn-ink">重置后，该用户的所有登录会话将失效。</p>
      </Modal>
    </Panel>
  );
}
