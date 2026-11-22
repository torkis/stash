import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Item, StockEvent } from '@stash/shared/model';
import { api } from '../api.ts';
import { useSession } from '../session.ts';
import { ExpiryInput } from './Expiry.tsx';

export type StockMode = 'take' | 'add' | 'set';
type Mode = StockMode;
const MODES: Mode[] = ['take', 'add', 'set'];
const LAST_EVENT = 'stash:lastEvent';

function sessionGet(key: string): string {
  try {
    return sessionStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

/** Starting values, e.g. when a shopping list entry is checked off. */
export interface StockDialogInitial {
  mode?: Mode;
  amount?: number;
  note?: string;
  event?: string;
}

/**
 * Stock change with any amount, a note and an optional event
 * (e.g. "Power supply board v1") that groups movements.
 */
export default function StockDialog({
  item,
  onClose,
  onChange,
  initial,
  extraAction,
}: {
  item: Item;
  onClose: () => void;
  onChange: (item: Item) => void;
  initial?: StockDialogInitial;
  /** A further button next to Record and Cancel (closes the dialog). */
  extraAction?: { label: string; onClick: () => void };
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<Mode>(initial?.mode ?? 'take');
  const [amount, setAmount] = useState(initial?.amount !== undefined ? String(initial.amount) : '');
  const [note, setNote] = useState(initial?.note ?? '');
  const [event, setEvent] = useState(() => initial?.event ?? sessionGet(LAST_EVENT));
  const shownMode = useRef(mode); // the amount resets only when the mode changes
  const [events, setEvents] = useState<StockEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [expires, setExpires] = useState('');
  const tracksExpiry = Boolean(useSession().typeMap[item.type]?.expiry);

  useEffect(() => {
    ref.current?.showModal();
    api
      .get<StockEvent[]>('/events?limit=30')
      .then(setEvents)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (shownMode.current === mode && mode !== 'set') return;
    shownMode.current = mode;
    setAmount(mode === 'set' ? String(item.quantity) : '');
  }, [mode, item.quantity]);

  const n = Number(amount);
  const valid = amount !== '' && Number.isInteger(n) && n >= 0 && (mode === 'set' || n > 0);
  const result = !valid ? null : mode === 'set' ? n : mode === 'add' ? item.quantity + n : item.quantity - n;
  // pieces added (or found in a stocktake) can get an expiry date
  const adding = tracksExpiry && (mode === 'add' || (mode === 'set' && result !== null && result > item.quantity));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      const body = {
        ...(mode === 'set' ? { set: n } : { delta: mode === 'add' ? n : -n }),
        note: note || (mode === 'set' ? t('stock.stocktakeNote') : undefined),
        event: event || undefined,
        expires: adding && expires ? expires : undefined,
      };
      try {
        sessionStorage.setItem(LAST_EVENT, event);
      } catch {
        /* private mode */
      }
      onChange(await api.post<Item>(`/items/${item.id}/stock`, body));
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <dialog ref={ref} className="dialog" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <form className="form" onSubmit={submit}>
        <div>
          <div className="title">{item.title}</div>
          <div className="muted small">{t('stock.inStock', { count: item.quantity })}</div>
        </div>
        <div className="segmented">
          {MODES.map((k) => (
            <button type="button" key={k} className={mode === k ? 'active' : ''} onClick={() => setMode(k)}>
              {t(`stock.${k}`)}
            </button>
          ))}
        </div>
        <label>
          {mode === 'set' ? t('stock.actualAmount') : t('stock.amount')}
          <input
            inputMode="numeric"
            pattern="[0-9]*"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))}
            autoFocus
          />
        </label>
        {adding && (
          <label>
            {t('expiry.optional')}
            <ExpiryInput value={expires} onChange={setExpires} />
          </label>
        )}
        <label>
          {t('stock.event')}
          <input
            list="stock-events"
            value={event}
            onChange={(e) => setEvent(e.target.value)}
            placeholder={t('stock.eventPlaceholder')}
          />
          <datalist id="stock-events">
            {events.map((ev) => (
              <option key={ev.id} value={ev.name} />
            ))}
          </datalist>
        </label>
        <label>
          {t('stock.note')}
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('stock.notePlaceholder')} />
        </label>
        {result !== null && (
          <div className={result < 0 ? 'error' : 'muted small'}>
            {result < 0 ? t('stock.onlyHave', { count: item.quantity }) : t('stock.after', { count: result })}
          </div>
        )}
        {error && <div className="error">{error}</div>}
        <div className="actions">
          <button className="primary" disabled={!valid || busy || (result ?? 0) < 0}>
            {t('stock.record')}
          </button>
          {extraAction && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                extraAction.onClick();
                onClose();
              }}
            >
              {extraAction.label}
            </button>
          )}
          <button type="button" onClick={onClose}>
            {t('common.cancel')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
