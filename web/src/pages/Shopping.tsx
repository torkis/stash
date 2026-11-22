import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { Item, ShoppingEntry, ShoppingList } from '@stash/shared/model';
import { api, errorText } from '../api.ts';
import { Loading } from '../components/common.tsx';
import { useDialog } from '../components/Dialog.tsx';
import StockDialog from '../components/StockDialog.tsx';
import { useApi } from '../hooks.ts';
import { useSession } from '../session.ts';
import { unitText } from '../units.tsx';

/** Today as YYYY-MM-DD in local time. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Shopping list: parts to buy (grouped by supplier) and the items below their minimum. */
export default function Shopping() {
  const { typeMap } = useSession();
  const withUnit = (type: string, n: number) => {
    const u = unitText(typeMap[type], n);
    return u ? `${n} ${u}` : String(n);
  };
  const { t } = useTranslation();
  const dialog = useDialog();
  const { data, error, reload } = useApi<ShoppingList>('/shopping');
  const [text, setText] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [supplier, setSupplier] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  // checking off an entry linked to an item: book the pieces bought
  const [booking, setBooking] = useState<{ entry: ShoppingEntry; item: Item } | null>(null);

  if (!data) return <Loading error={error} />;

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await reload();
    } catch (err) {
      await dialog.alert(errorText(err));
    }
  };

  const markDone = (id: number) => run(() => api.patch(`/shopping/${id}`, { done: true }));

  const checkOff = async (entry: ShoppingEntry) => {
    if (!entry.item) return markDone(entry.id);
    try {
      setBooking({ entry, item: await api.get<Item>(`/items/${entry.item.id}`) });
    } catch {
      await markDone(entry.id); // the item is gone or hidden: just check it off
    }
  };

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    try {
      await api.post('/shopping', { text, quantity, supplier: supplier || null });
      setText('');
      setQuantity('1');
      await reload();
    } catch (err) {
      setFormError(errorText(err));
    }
  };

  const open = data.entries.filter((e) => !e.doneAt);
  const done = data.entries.filter((e) => e.doneAt);
  const groups = new Map<string, ShoppingEntry[]>();
  for (const e of open) {
    const k = e.supplier ?? '';
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  const listed = new Set(open.filter((e) => e.item).map((e) => e.item!.id));
  const suppliers = [...new Set(data.entries.map((e) => e.supplier).filter(Boolean))] as string[];

  return (
    <div>
      <div className="heading">
        <h2>{t('shopping.title')}</h2>
        {(open.length > 0 || data.low.length > 0) && (
          <a className="button" href="/api/export/shopping.csv" download>
            {t('shopping.csv')}
          </a>
        )}
      </div>

      <form className="card shopping-add" onSubmit={add}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t('shopping.textPlaceholder')} required />
        <input
          className="qty-input"
          inputMode="numeric"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          aria-label={t('shopping.quantity')}
        />
        <input
          className="supplier-input"
          list="shopping-suppliers"
          value={supplier}
          onChange={(e) => setSupplier(e.target.value)}
          placeholder={t('shopping.supplier')}
        />
        <datalist id="shopping-suppliers">
          {suppliers.map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
        <button className="primary">{t('shopping.add')}</button>
        {formError && <div className="error">{formError}</div>}
      </form>

      <h3>{t('shopping.toBuy')}</h3>
      {open.length === 0 && <div className="empty small">{t('shopping.empty')}</div>}
      {[...groups].map(([sup, list]) => (
        <section key={sup}>
          <div className="group-head">{sup || t('shopping.noSupplier')}</div>
          <ul className="list">
            {list.map((e) => (
              <EntryRow
                key={e.id}
                e={e}
                onToggle={() => void checkOff(e)}
                onDelete={() => run(() => api.del(`/shopping/${e.id}`))}
              />
            ))}
          </ul>
        </section>
      ))}

      {done.length > 0 && (
        <>
          <div className="section-head">
            <h3>{t('shopping.done')}</h3>
            <button className="link" onClick={() => void run(() => api.post('/shopping/clear-done'))}>
              {t('shopping.clearDone')}
            </button>
          </div>
          <ul className="list done">
            {done.map((e) => (
              <EntryRow
                key={e.id}
                e={e}
                onToggle={() => run(() => api.patch(`/shopping/${e.id}`, { done: false }))}
                onDelete={() => run(() => api.del(`/shopping/${e.id}`))}
              />
            ))}
          </ul>
        </>
      )}

      {booking && (
        <StockDialog
          item={booking.item}
          initial={{
            mode: 'add',
            amount: booking.entry.quantity,
            note: t('shopping.boughtNote'),
            event: booking.entry.supplier ? `${booking.entry.supplier} ${today()}` : '',
          }}
          onChange={() => void markDone(booking.entry.id)}
          extraAction={{ label: t('shopping.checkOffOnly'), onClick: () => void markDone(booking.entry.id) }}
          onClose={() => setBooking(null)}
        />
      )}

      <h3>{t('shopping.low')}</h3>
      {data.low.length === 0 ? (
        <div className="empty small">{t('search.allInStock')}</div>
      ) : (
        <ul className="list">
          {data.low.map((i) => {
            const need = Math.max(1, (i.minStock ?? 0) - i.quantity);
            return (
              <li key={i.id} className="row">
                <Link to={`/items/${i.id}`} className="row-main">
                  <span className="title">{i.title}</span>
                  <span className="sub">
                    {t('shopping.lowLine', {
                      quantity: withUnit(i.type, i.quantity),
                      min: withUnit(i.type, i.minStock ?? 0),
                    })}{' '}
                    · {(i.location.shortName || i.location.name).replace(/\n/g, ' ')}
                    {i.data.supplier ? <> · {String(i.data.supplier)}</> : null}
                  </span>
                </Link>
                {listed.has(i.id) ? (
                  <span className="pill">{t('shopping.onList')}</span>
                ) : (
                  <button onClick={() => void run(() => api.post('/shopping', { itemId: i.id, quantity: need }))}>
                    {t('shopping.addNeed', { count: need })}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function EntryRow({ e, onToggle, onDelete }: { e: ShoppingEntry; onToggle: () => void; onDelete: () => void }) {
  const { t } = useTranslation();
  return (
    <li className="row shopping-row">
      <input type="checkbox" checked={Boolean(e.doneAt)} onChange={onToggle} aria-label={t('shopping.bought')} />
      <span className="row-main">
        <span className="title">
          {e.item ? <Link to={`/items/${e.item.id}`}>{e.text}</Link> : e.text} <span className="qty-tag">×{e.quantity}</span>
        </span>
        {(e.source || e.note || e.item) && (
          <span className="sub">
            {[e.item ? t('shopping.inStock', { count: e.item.quantity, location: e.item.location }) : null, e.source, e.note]
              .filter(Boolean)
              .join(' · ')}
          </span>
        )}
      </span>
      <button className="link danger" onClick={onDelete} aria-label={t('common.delete')} title={t('common.delete')}>
        ✕
      </button>
    </li>
  );
}
