import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Role, UserInfo } from '@stash/shared/model';
import { api } from '../api.ts';
import { Loading } from '../components/common.tsx';
import { useDialog } from '../components/Dialog.tsx';
import { useApi } from '../hooks.ts';
import { useSession } from '../session.ts';

/** Account management (admin). Location access is set on the location edit page. */
export default function Users() {
  const { t } = useTranslation();
  const { user } = useSession();
  const dialog = useDialog();
  const { data, error, reload } = useApi<UserInfo[]>('/users');
  const [form, setForm] = useState<{ username: string; password: string; role: Role }>({
    username: '',
    password: '',
    role: 'user',
  });
  const [msg, setMsg] = useState<string | null>(null);

  if (user.role !== 'admin') return <div className="error">{t('common.adminOnly')}</div>;
  if (!data) return <Loading error={error} />;

  const run = async (fn: () => Promise<unknown>) => {
    setMsg(null);
    try {
      await fn();
      await reload();
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api.post('/users', form);
      setForm({ username: '', password: '', role: 'user' });
    });
  };

  const resetPassword = async (u: UserInfo) => {
    const password = await dialog.prompt({
      title: t('users.passwordTitle'),
      subject: u.username,
      label: t('users.passwordMin', { min: 8 }),
      inputType: 'password',
      minLength: 8,
      confirmLabel: t('common.save'),
    });
    if (password) void run(() => api.patch(`/users/${u.id}`, { password }));
  };

  const remove = async (u: UserInfo) => {
    const ok = await dialog.confirm({
      title: t('users.deleteTitle'),
      subject: u.username,
      message: t('users.deleteMessage'),
      danger: true,
    });
    if (ok) void run(() => api.del(`/users/${u.id}`));
  };

  return (
    <div>
      <h2>{t('users.title')}</h2>
      <ul className="list">
        {data.map((u) => (
          <li key={u.id} className="row">
            <span className="row-main">
              <span className="title">{u.username}</span>
              <span className="sub">{u.role}</span>
            </span>
            {u.id !== user.id && (
              <span className="actions">
                <button onClick={() => run(() => api.patch(`/users/${u.id}`, { role: u.role === 'admin' ? 'user' : 'admin' }))}>
                  {u.role === 'admin' ? t('users.makeUser') : t('users.makeAdmin')}
                </button>
                <button onClick={() => void resetPassword(u)}>{t('users.password')}</button>
                <button className="danger" onClick={() => void remove(u)}>
                  {t('common.delete')}
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
      <form className="card form" onSubmit={add}>
        <h3>{t('users.newAccount')}</h3>
        <label>
          {t('users.username')}
          <input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required />
        </label>
        <label>
          {t('users.passwordMin', { min: 8 })}
          <input
            type="password"
            autoComplete="new-password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
            required
            minLength={8}
          />
        </label>
        <label>
          {t('users.role')}
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
            <option value="user">user</option>
            <option value="admin">admin</option>
          </select>
        </label>
        {msg && <div className="error">{msg}</div>}
        <button className="primary">{t('users.create')}</button>
      </form>
    </div>
  );
}
