import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { ApiToken } from '@stash/shared/model';
import { api, errorText } from '../api.ts';
import { useApi } from '../hooks.ts';
import { fmtDate } from '../i18n.ts';
import { useDialog } from './Dialog.tsx';

/** The user's API tokens (scripts, the MCP endpoint): create, list, revoke. */
export default function ApiTokens() {
  const { t } = useTranslation();
  const dialog = useDialog();
  const { data, reload } = useApi<ApiToken[]>('/tokens');
  const [name, setName] = useState('');
  const [write, setWrite] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const tok = await api.post<ApiToken & { token: string }>('/tokens', { name, write });
      setCreated(tok.token);
      setCopied(false);
      setName('');
      setWrite(false);
      await reload();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const revoke = async (tok: ApiToken) => {
    const ok = await dialog.confirm({
      title: t('tokens.revokeTitle'),
      subject: tok.name,
      message: t('tokens.revokeMessage'),
      confirmLabel: t('tokens.revoke'),
      danger: true,
    });
    if (!ok) return;
    await api.del(`/tokens/${tok.id}`);
    await reload();
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(created ?? '');
      setCopied(true);
    } catch {
      /* select it by hand */
    }
  };

  return (
    <div className="card form">
      <h3>{t('tokens.title')}</h3>
      <p className="small muted">{t('tokens.intro')}</p>

      {created && (
        <div className="token-created">
          <div className="small">{t('tokens.createdOnce')}</div>
          <code onFocus={(e) => window.getSelection()?.selectAllChildren(e.currentTarget)} tabIndex={0}>
            {created}
          </code>
          <div className="actions">
            <button type="button" className="primary" onClick={() => void copy()}>
              {copied ? t('tokens.copied') : t('tokens.copy')}
            </button>
            <button type="button" onClick={() => setCreated(null)}>
              {t('tokens.done')}
            </button>
          </div>
        </div>
      )}

      {data && data.length > 0 && (
        <ul className="list">
          {data.map((tok) => (
            <li key={tok.id} className="row">
              <span className="row-main">
                <span className="title">
                  {tok.name}{' '}
                  <span className={`pill ${tok.write ? 'warn' : ''}`}>{tok.write ? t('tokens.write') : t('tokens.read')}</span>
                </span>
                <span className="sub">
                  <code>{tok.prefix}…</code> · {t('tokens.createdAt', { date: fmtDate(tok.createdAt) })} ·{' '}
                  {tok.lastUsedAt ? t('tokens.lastUsed', { date: fmtDate(tok.lastUsedAt) }) : t('tokens.neverUsed')}
                </span>
              </span>
              <button className="danger" onClick={() => void revoke(tok)}>
                {t('tokens.revoke')}
              </button>
            </li>
          ))}
        </ul>
      )}

      <form className="token-new" onSubmit={create}>
        <label>
          {t('tokens.name')}
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('tokens.namePlaceholder')} required />
        </label>
        <label className="check">
          <input type="checkbox" checked={write} onChange={(e) => setWrite(e.target.checked)} />
          {t('tokens.allowWrite')}
        </label>
        {error && <div className="error">{error}</div>}
        <div className="actions">
          <button className="primary">{t('tokens.create')}</button>
        </div>
      </form>
    </div>
  );
}
