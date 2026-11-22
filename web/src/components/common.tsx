import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { Item, ItemWithLocation, LocationRef } from '@stash/shared/model';
import { api, ApiError } from '../api.ts';
import StockDialog from './StockDialog.tsx';
import { Unit } from '../units.tsx';
import { ItemExpiry } from './Expiry.tsx';

export function Loading({ error }: { error?: Error | null }) {
  const { t } = useTranslation();
  if (error) {
    return (
      <div className="error">
        {error instanceof ApiError && error.status === 404 ? t('common.notFoundOrForbidden') : error.message}
      </div>
    );
  }
  return <div className="empty">{t('common.loading')}</div>;
}

/** Location path: Workshop › Cabinet › Box */
export function Breadcrumb({ path = [], current }: { path?: LocationRef[]; current?: string }) {
  return (
    <div className="breadcrumb">
      {path.map((p) => (
        <span key={p.id}>
          {p.stub ? <span className="muted">{p.name}</span> : <Link to={`/${p.id}`}>{p.name}</Link>}
          <span className="sep">›</span>
        </span>
      ))}
      {current && <span>{current}</span>}
    </div>
  );
}

/** − count + ; tapping the count opens the quantity dialog. */
export function StockControl<T extends Item>({ item, onChange }: { item: T; onChange: (item: T) => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState(false);

  const send = async (body: object) => {
    setBusy(true);
    setError(null);
    try {
      onChange({ ...item, ...(await api.post<Item>(`/items/${item.id}/stock`, body)) });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stock" title={error ?? undefined}>
      <button
        className="round"
        disabled={busy || item.quantity === 0}
        onClick={() => send({ delta: -1 })}
        aria-label={t('stock.take')}
      >
        −
      </button>
      <button
        className={`qty ${item.low ? 'low' : ''}`}
        disabled={busy}
        onClick={() => setDialog(true)}
        aria-label={t('stock.setExact')}
      >
        {item.quantity}
        <Unit type={item.type} n={item.quantity} />
      </button>
      <button className="round" disabled={busy} onClick={() => send({ delta: 1 })} aria-label={t('stock.add')}>
        +
      </button>
      {error && <span className="error-dot">!</span>}
      {dialog && <StockDialog item={item} onClose={() => setDialog(false)} onChange={(it) => onChange({ ...item, ...it })} />}
    </div>
  );
}

/** Item rows with stock controls. */
export function ItemList<T extends Item | ItemWithLocation>({
  items,
  onItemChange,
  showLocation,
  selected,
  onToggle,
}: {
  items: T[];
  onItemChange: (item: T) => void;
  showLocation?: boolean;
  /** Selection mode: a checkbox per row instead of the stock buttons. */
  selected?: Set<number>;
  onToggle?: (id: number) => void;
}) {
  if (!items.length) return null;
  const sub = (it: T) => (
    <span className="sub">
      {it.typeLabel}
      {showLocation && 'location' in it && <> · {it.location.shortName || it.location.name}</>}
      <ItemExpiry item={it} />
    </span>
  );
  return (
    <ul className="list">
      {items.map((it) =>
        selected ? (
          <li key={it.id} className={`row selectable${selected.has(it.id) ? ' selected' : ''}`}>
            <input id={`select-${it.id}`} type="checkbox" checked={selected.has(it.id)} onChange={() => onToggle?.(it.id)} />
            <label htmlFor={`select-${it.id}`} className="row-main">
              <span className="title">{it.title}</span>
              {sub(it)}
            </label>
            <span className="qty-tag">
              ×{it.quantity}
              <Unit type={it.type} n={it.quantity} />
            </span>
          </li>
        ) : (
          <li key={it.id} className="row">
            <Link to={`/items/${it.id}`} className="row-main">
              <span className="title">{it.title}</span>
              {sub(it)}
            </Link>
            <StockControl item={it} onChange={onItemChange} />
          </li>
        ),
      )}
    </ul>
  );
}
