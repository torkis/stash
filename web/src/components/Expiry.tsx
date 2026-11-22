import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { ExpiringLot, ExpiryStatus, Item, ItemDetail } from '@stash/shared/model';
import { api, errorText } from '../api.ts';
import { fmtDay } from '../i18n.ts';
import { Unit } from '../units.tsx';

/** An expiry date, coloured when expired or soon. */
export function ExpiryBadge({ date, status }: { date: string; status: ExpiryStatus | null }) {
  const { t } = useTranslation();
  const title = status === 'expired' ? t('expiry.expired') : status === 'soon' ? t('expiry.soon') : t('expiry.expires');
  return (
    <span className={`expiry ${status ? `expiry-${status}` : ''}`} title={title}>
      ⏳ {fmtDay(date)}
    </span>
  );
}

/** The earliest date of an item in a list row (types with expiry only). */
export function ItemExpiry({ item }: { item: Item }) {
  if (!item.expiry?.next) return null;
  return (
    <>
      {' · '}
      <ExpiryBadge date={item.expiry.next} status={item.expiry.status} />
    </>
  );
}

/** Expired and soon-to-expire lots, earliest first. */
export function ExpiringList({ lots, showLocation = true }: { lots: ExpiringLot[]; showLocation?: boolean }) {
  return (
    <ul className="list">
      {lots.map((l) => (
        <li key={`${l.item.id}-${l.expires}`} className="row">
          <Link to={`/items/${l.item.id}`} className="row-main">
            <span className="title">{l.item.title}</span>
            <span className="sub">
              <ExpiryBadge date={l.expires} status={l.status} />
              {showLocation && <> · {(l.item.location.shortName || l.item.location.name).replace(/\n/g, ' ')}</>}
            </span>
          </Link>
          <span className="qty-tag">
            ×{l.quantity}
            <Unit type={l.item.type} n={l.quantity} />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Expiry dates of an item: the lots, the undated rest, and an editor to correct the dates. */
export function LotsCard({ item, onChange }: { item: ItemDetail; onChange: (item: ItemDetail) => void }) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<Array<{ expires: string; quantity: string }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const exp = item.expiry;
  if (!exp) return null;

  const edit = () => {
    setRows(exp.lots.map((l) => ({ expires: l.expires, quantity: String(l.quantity) })));
    setError(null);
  };
  const set = (i: number, k: 'expires' | 'quantity', v: string) =>
    setRows((r) => r!.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const save = async () => {
    try {
      onChange(
        await api.put<ItemDetail>(`/items/${item.id}/lots`, {
          lots: rows!.filter((r) => r.expires && r.quantity).map((r) => ({ expires: r.expires, quantity: r.quantity })),
        }),
      );
      setRows(null);
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <section>
      <h3>{t('expiry.title')}</h3>
      <div className="card">
        {rows ? (
          <div className="form lots-edit">
            {rows.map((r, i) => (
              <div key={i} className="lot-row">
                <input type="date" value={r.expires} onChange={(e) => set(i, 'expires', e.target.value)} />
                <input
                  inputMode="numeric"
                  value={r.quantity}
                  onChange={(e) => set(i, 'quantity', e.target.value.replace(/\D/g, ''))}
                  aria-label={t('stock.amount')}
                />
                <button type="button" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                  {t('expiry.remove')}
                </button>
              </div>
            ))}
            <div>
              <button type="button" className="link" onClick={() => setRows([...rows, { expires: '', quantity: '1' }])}>
                {t('expiry.addRow')}
              </button>
            </div>
            {error && <div className="error">{error}</div>}
            <div className="actions">
              <button className="primary" onClick={() => void save()}>
                {t('common.save')}
              </button>
              <button type="button" onClick={() => setRows(null)}>
                {t('common.cancel')}
              </button>
            </div>
          </div>
        ) : (
          <>
            {exp.lots.length ? (
              <ul className="lots">
                {exp.lots.map((l, i) => (
                  <li key={l.expires}>
                    <ExpiryBadge date={l.expires} status={i === 0 ? exp.status : null} />
                    <span>
                      ×{l.quantity}
                      <Unit type={item.type} n={l.quantity} />
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">{t('expiry.none')}</p>
            )}
            {exp.undated > 0 && exp.lots.length > 0 && (
              <p className="muted small">{t('expiry.undated', { count: exp.undated })}</p>
            )}
            <p className="muted small">{t('expiry.hint')}</p>
            <div className="actions">
              <button onClick={edit} disabled={item.quantity === 0}>
                {t('expiry.edit')}
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
