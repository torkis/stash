import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { LOCALES, LOCALE_NAMES, isLocale } from '@stash/shared/i18n';
import { api } from '../api.ts';
import { useSession } from '../session.ts';
import ApiTokens from '../components/ApiTokens.tsx';

const MIN_PASSWORD = 8;

export default function Account({ onLogout }: { onLogout: () => void }) {
  const { t } = useTranslation();
  const { user, refreshUser } = useSession();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  const logout = async () => {
    await api.post('/auth/logout').catch(() => {});
    onLogout();
  };

  const changeLocale = async (value: string) => {
    await api.patch('/auth/me', { locale: isLocale(value) ? value : null });
    await refreshUser(); // the server resolves the effective language
  };

  const change = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/auth/password', { current, password });
      onLogout(); // changing the password ends every session
    } catch (err) {
      setMsg((err as Error).message);
    }
  };

  return (
    <div>
      <h2>
        {user.username} <span className="muted small">({user.role})</span>
      </h2>
      <button onClick={logout}>{t('account.logout')}</button>

      <div className="card form">
        <label>
          {t('account.language')}
          <select value={user.locale ?? ''} onChange={(e) => void changeLocale(e.target.value)}>
            <option value="">{t('account.languageAuto')}</option>
            {LOCALES.map((l) => (
              <option key={l} value={l}>
                {LOCALE_NAMES[l]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <form className="card form" onSubmit={change}>
        <h3>{t('account.changePassword')}</h3>
        <label>
          {t('account.currentPassword')}
          <input
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            required
          />
        </label>
        <label>
          {t('account.newPassword', { min: MIN_PASSWORD })}
          <input
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={MIN_PASSWORD}
          />
        </label>
        {msg && <div className="error">{msg}</div>}
        <button className="primary">{t('account.submit')}</button>
      </form>

      <ApiTokens />
    </div>
  );
}
