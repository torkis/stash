import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { ImportAction, ImportReport } from '@stash/shared/model';
import { api } from '../api.ts';
import { useSession } from '../session.ts';

const ACTION_STYLE: Record<ImportAction, string> = { create: 'pos', update: 'warn', unchanged: 'muted', error: 'neg' };
const ACTIONS = Object.keys(ACTION_STYLE) as ImportAction[];

/** CSV export and import (with preview). */
export default function Transfer() {
  const { t } = useTranslation();
  const { user } = useSession();
  const isAdmin = user.role === 'admin';
  const [kind, setKind] = useState<'items' | 'locations'>('items');
  const [file, setFile] = useState<File | null>(null);
  const [csv, setCsv] = useState<string | null>(null);
  const [createLocations, setCreateLocations] = useState(isAdmin);
  const [event, setEvent] = useState('');
  const [report, setReport] = useState<ImportReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [onlyInteresting, setOnlyInteresting] = useState(true);

  const pick = async (f: File | null) => {
    setFile(f);
    setReport(null);
    setError(null);
    setCsv(f ? await f.text() : null);
  };

  const switchKind = (k: 'items' | 'locations') => {
    setKind(k);
    setReport(null);
  };

  const run = async (dryRun: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const body = kind === 'items' ? { csv, dryRun, createLocations, event: event || undefined } : { csv, dryRun };
      setReport(await api.post<ImportReport>(`/import/${kind}`, body));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const rows = report?.rows.filter((r) => !onlyInteresting || r.action !== 'unchanged') ?? [];
  const applicable = report ? report.summary.create + report.summary.update : 0;
  const created = report?.createdLocations ?? [];

  return (
    <div>
      <h2>{t('transfer.title')}</h2>

      <section className="card">
        <h3 style={{ marginTop: 0 }}>{t('transfer.export')}</h3>
        <p className="small muted">{t('transfer.exportHint')}</p>
        <div className="actions">
          <a className="button" href="/api/export/items.csv" download>
            {t('transfer.exportItems')}
          </a>
          <a className="button" href="/api/export/locations.csv" download>
            {t('transfer.exportLocations')}
          </a>
        </div>
      </section>

      <section className="card form">
        <h3 style={{ marginTop: 0 }}>{t('transfer.import')}</h3>
        <div className="segmented">
          <button type="button" className={kind === 'items' ? 'active' : ''} onClick={() => switchKind('items')}>
            {t('transfer.items')}
          </button>
          <button
            type="button"
            className={kind === 'locations' ? 'active' : ''}
            disabled={!isAdmin}
            onClick={() => switchKind('locations')}
          >
            {isAdmin ? t('transfer.locations') : t('transfer.locationsAdmin')}
          </button>
        </div>
        <p className="small muted">{kind === 'items' ? t('transfer.itemsHelp') : t('transfer.locationsHelp')}</p>
        <label>
          {t('transfer.file')}
          <input type="file" accept=".csv,text/csv" onChange={(e) => void pick(e.target.files?.[0] ?? null)} />
        </label>
        {kind === 'items' && (
          <>
            {isAdmin && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={createLocations}
                  onChange={(e) => {
                    setCreateLocations(e.target.checked);
                    setReport(null);
                  }}
                />
                {t('transfer.createLocations')}
              </label>
            )}
            <label>
              {t('transfer.eventName')}
              <input value={event} onChange={(e) => setEvent(e.target.value)} placeholder={t('transfer.eventPlaceholder')} />
            </label>
          </>
        )}
        {error && <div className="error">{error}</div>}
        <div className="actions">
          <button className="primary" disabled={!csv || busy} onClick={() => run(true)}>
            {t('transfer.preview')}
          </button>
          {report?.dryRun && applicable > 0 && (
            <button className="primary" disabled={busy} onClick={() => run(false)}>
              {report.summary.error
                ? t('transfer.runSkipping', { count: applicable, errors: report.summary.error })
                : t('transfer.run', { count: applicable })}
            </button>
          )}
        </div>
      </section>

      {report && (
        <section className="card">
          <h3 style={{ marginTop: 0 }}>
            {report.dryRun ? t('transfer.resultPreview', { file: file?.name }) : t('transfer.resultDone', { file: file?.name })}
          </h3>
          <div className="actions small">
            {ACTIONS.map((k) => (
              <span key={k} className={`pill ${ACTION_STYLE[k]}`}>
                {t(`transfer.action.${k}`)}: {report.summary[k]}
              </span>
            ))}
          </div>
          {created.length > 0 && (
            <p className="small">
              {t(report.dryRun ? 'transfer.wouldCreate' : 'transfer.created', {
                count: created.length,
                paths: created.map((l) => l.path).join(', '),
              })}
            </p>
          )}
          {report.event && <p className="small muted">{t('transfer.event', { name: report.event })}</p>}
          {report.unknownColumns && report.unknownColumns.length > 0 && (
            <p className="small error">{t('transfer.unknownColumns', { columns: report.unknownColumns.join(', ') })}</p>
          )}
          <label className="check small">
            <input type="checkbox" checked={onlyInteresting} onChange={(e) => setOnlyInteresting(e.target.checked)} />
            {t('transfer.onlyChanges')}
          </label>
          <ul className="list import-rows">
            {rows.map((r) => (
              <li key={r.line} className="row">
                <span className={`pill ${ACTION_STYLE[r.action]}`}>{t(`transfer.action.${r.action}`)}</span>
                <span className="row-main">
                  <span>
                    <span className="muted small">{t('transfer.line', { line: r.line })} · </span>
                    {r.id && !report.dryRun && kind === 'items' ? <Link to={`/items/${r.id}`}>{r.title}</Link> : (r.title ?? '—')}
                  </span>
                  {r.errors.map((e, i) => (
                    <span key={i} className="sub error-text">
                      {e}
                    </span>
                  ))}
                  {r.changes.map((c, i) => (
                    <span key={i} className="sub">
                      {c}
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
