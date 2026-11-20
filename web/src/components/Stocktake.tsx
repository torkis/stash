import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { Item, StockEventDetail } from '@stash/shared/model';
import { api, errorText } from '../api.ts';
import { useDialog } from './Dialog.tsx';

/**
 * Stocktake of one location: a counted quantity per item (prefilled with the
 * current one); only the differences are booked, as one event.
 */
export default function Stocktake({ locationId, items, onDone }: { locationId: number; items: Item[]; onDone: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dialog = useDialog();
  const [counts, setCounts] = useState<Record<number, string>>(() =>
    Object.fromEntries(items.map((i) => [i.id, String(i.quantity)])),
  );
  const [busy, setBusy] = useState(false);

  const value = (i: Item) => {
    const n = Number(counts[i.id]);
    return counts[i.id] !== '' && Number.isInteger(n) && n >= 0 ? n : null;
  };
  const changed = items.filter((i) => value(i) !== null && value(i) !== i.quantity);
  const invalid = items.some((i) => value(i) === null);
  const set = (id: number, v: string) => setCounts((c) => ({ ...c, [id]: v }));
  const step = (i: Item, d: number) => set(i.id, String(Math.max(0, (value(i) ?? i.quantity) + d)));

  const book = async () => {
    setBusy(true);
    try {
      const res = await api.post<{ event: StockEventDetail | null }>(`/locations/${locationId}/stocktake`, {
        counts: changed.map((i) => ({ itemId: i.id, quantity: value(i) })),
      });
      if (res.event) {
        await dialog.alert(t('stocktake.saved', { count: changed.length }), t('stocktake.title'));
        void navigate(`/events/${res.event.id}`);
      } else {
        await dialog.alert(t('stocktake.nothingChanged'), t('stocktake.title'));
        onDone();
      }
    } catch (err) {
      await dialog.alert(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stocktake">
      <p className="small muted">{t('stocktake.intro')}</p>
      <ul className="list">
        {items.map((i) => {
          const v = value(i);
          const diff = v === null ? null : v - i.quantity;
          return (
            <li key={i.id} className={`row ${diff ? 'changed' : ''}`}>
              <span className="row-main">
                <span className="title">{i.title}</span>
                <span className="sub">
                  {t('stocktake.was', { count: i.quantity })}
                  {diff ? <span className={`delta ${diff < 0 ? 'neg' : 'pos'}`}> {diff > 0 ? `+${diff}` : diff}</span> : null}
                </span>
              </span>
              <div className="stock">
                <button type="button" className="round" onClick={() => step(i, -1)} aria-label="−1">
                  −
                </button>
                <input
                  className={`count ${v === null ? 'invalid' : ''}`}
                  inputMode="numeric"
                  value={counts[i.id] ?? ''}
                  onChange={(e) => set(i.id, e.target.value.replace(/\D/g, ''))}
                  onFocus={(e) => e.target.select()}
                  aria-label={t('stocktake.counted')}
                />
                <button type="button" className="round" onClick={() => step(i, 1)} aria-label="+1">
                  +
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="stocktake-bar">
        <span className="small">
          {changed.length ? t('stocktake.changes', { count: changed.length }) : t('stocktake.noChanges')}
        </span>
        <button type="button" onClick={onDone}>
          {t('common.cancel')}
        </button>
        <button type="button" className="primary" disabled={busy || invalid || !changed.length} onClick={() => void book()}>
          {t('stocktake.book')}
        </button>
      </div>
    </div>
  );
}
