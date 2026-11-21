import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { StockEventDetail } from '@stash/shared/model';
import { api, errorText } from '../api.ts';
import { Loading } from '../components/common.tsx';
import MovementList from '../components/MovementList.tsx';
import { useDialog } from '../components/Dialog.tsx';
import { fmtDate } from '../i18n.ts';
import { useApi } from '../hooks.ts';
import { Unit } from '../units.tsx';

/** One event: what it used or added per item, and its movements. */
export default function Event() {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const dialog = useDialog();
  const { data: ev, error, setData } = useApi<StockEventDetail>(`/events/${id}`);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // net change per item, in order of first appearance (newest first)
  const totals = useMemo(() => {
    const map = new Map<number, { itemId: number; itemTitle: string; itemType: string; delta: number }>();
    for (const m of ev?.movements ?? []) {
      if (m.reason === 'move') continue;
      const row = map.get(m.itemId) ?? { itemId: m.itemId, itemTitle: m.itemTitle, itemType: m.itemType, delta: 0 };
      row.delta += m.delta;
      map.set(m.itemId, row);
    }
    return [...map.values()];
  }, [ev]);

  if (!ev) return <Loading error={error} />;

  const startEdit = () => {
    setName(ev.name);
    setNote(ev.note ?? '');
    setFormError(null);
    setEditing(true);
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      setData(await api.patch<StockEventDetail>(`/events/${ev.id}`, { name, note: note || null }));
      setEditing(false);
    } catch (err) {
      setFormError(errorText(err));
    }
  };

  const remove = async () => {
    const ok = await dialog.confirm({
      title: t('event.deleteTitle'),
      subject: ev.name,
      message: t('event.deleteMessage'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.del(`/events/${ev.id}`);
      void navigate('/events');
    } catch (err) {
      await dialog.alert(errorText(err));
    }
  };

  const revert = async () => {
    const ok = await dialog.confirm({
      title: t('event.revertTitle'),
      subject: ev.name,
      message: t('event.revertMessage'),
      confirmLabel: t('event.revert'),
    });
    if (!ok) return;
    try {
      const rev = await api.post<StockEventDetail>(`/events/${ev.id}/revert`);
      void navigate(`/events/${rev.id}`);
    } catch (err) {
      await dialog.alert(errorText(err));
    }
  };
  const linked = Boolean(ev.reverts || ev.revertedBy);

  const taken = totals.filter((r) => r.delta < 0).reduce((sum, r) => sum - r.delta, 0);
  const added = totals.filter((r) => r.delta > 0).reduce((sum, r) => sum + r.delta, 0);

  return (
    <div>
      <div className="breadcrumb">
        <Link to="/events">{t('events.title')}</Link>
        <span className="sep">›</span>
      </div>

      {editing ? (
        <form className="card form" onSubmit={save}>
          <label>
            {t('events.name')}
            <input value={name} onChange={(e) => setName(e.target.value)} autoFocus required />
          </label>
          <label>
            {t('events.note')}
            <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          {formError && <div className="error">{formError}</div>}
          <div className="actions">
            <button className="primary">{t('common.save')}</button>
            <button type="button" onClick={() => setEditing(false)}>
              {t('common.cancel')}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="heading">
            <h2>{ev.name}</h2>
            {ev.canEdit && (
              <div className="actions">
                <button onClick={startEdit}>{t('common.edit')}</button>
                {!linked && totals.some((r) => r.delta !== 0) && (
                  <button onClick={() => void revert()}>{t('event.revert')}</button>
                )}
                {!linked && (
                  <button className="danger" onClick={remove}>
                    {t('common.delete')}
                  </button>
                )}
              </div>
            )}
          </div>
          {ev.revertedBy && (
            <p className="notice">
              {t('event.revertedBy')} <Link to={`/events/${ev.revertedBy.id}`}>{ev.revertedBy.name}</Link>
            </p>
          )}
          {ev.reverts && (
            <p className="notice">
              {t('event.reverts')} <Link to={`/events/${ev.reverts.id}`}>{ev.reverts.name}</Link>
            </p>
          )}
          {ev.note && <p className="pre-line">{ev.note}</p>}
          <p className="small muted">
            {t('event.created', { date: fmtDate(ev.createdAt), user: ev.createdBy ?? '?' })}
            {totals.length > 0 && (
              <>
                {' · '}
                {t('event.itemCount', { count: totals.length })}
                {taken > 0 && <> · {t('event.taken', { count: taken })}</>}
                {added > 0 && <> · {t('event.added', { count: added })}</>}
              </>
            )}
          </p>
        </>
      )}

      {totals.length > 0 ? (
        <>
          <h3>{t('event.items')}</h3>
          <ul className="list history">
            {totals.map((r) => (
              <li key={r.itemId} className="row">
                <Link to={`/items/${r.itemId}`} className="row-main">
                  <span className="title">{r.itemTitle}</span>
                </Link>
                <span className={`delta ${r.delta < 0 ? 'neg' : 'pos'}`}>
                  {r.delta > 0 ? `+${r.delta}` : r.delta}
                  <Unit type={r.itemType} n={r.delta} />
                </span>
              </li>
            ))}
          </ul>
          <h3>{t('event.movements')}</h3>
          <MovementList movements={ev.movements} showItem showEvent={false} />
        </>
      ) : (
        <div className="empty">{t('event.empty')}</div>
      )}
    </div>
  );
}
