import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams, useNavigate } from 'react-router';
import type { ItemWithLocation } from '@stash/shared/model';
import { api, locationIdFromCode } from '../api.ts';
import { ItemList, Loading } from '../components/common.tsx';
import { ScanIcon } from '../components/icons.tsx';
import Overview from '../components/Overview.tsx';
import { useSession } from '../session.ts';

/** Home page: search; with `low`, the items below their minimum stock. */
export default function Search({ low = false }: { low?: boolean }) {
  const { t } = useTranslation();
  const { types, openScanner } = useSession();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const q = params.get('q') ?? '';
  const type = params.get('type') ?? '';
  const [input, setInput] = useState(q);
  const [items, setItems] = useState<ItemWithLocation[] | null>(null);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => setInput(q), [q]);

  const setParam = (key: string, value: string, replace = false) =>
    setParams(
      (p) => {
        if (value) p.set(key, value);
        else p.delete(key);
        return p;
      },
      { replace },
    );

  // update the URL shortly after typing stops
  useEffect(() => {
    const t = setTimeout(() => {
      if (input !== q) setParam('q', input, true);
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input, q]);

  useEffect(() => {
    if (!low && !q && !type) {
      setItems(null);
      return;
    }
    const qs = new URLSearchParams();
    if (q) qs.set('q', q);
    if (type) qs.set('type', type);
    if (low) qs.set('low', '1');
    let stale = false;
    api
      .get<ItemWithLocation[]>(`/items?${qs}`)
      .then((r) => {
        if (stale) return;
        setItems(r);
        setError(null);
      })
      .catch((e: Error) => !stale && setError(e));
    return () => {
      stale = true;
    };
  }, [q, type, low]);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    // a typed or scanned location code / QR URL opens the location
    const id = /^\s*(#|https?:\/\/|\/)/.test(input) ? locationIdFromCode(input.replace('#', '')) : null;
    if (id) void navigate(`/${id}`);
  };

  const replaceItem = (it: ItemWithLocation) =>
    setItems((list) => list?.map((x) => (x.id === it.id ? { ...x, ...it } : x)) ?? null);
  const exportQuery = new URLSearchParams({ ...(q && { q }), ...(type && { type }), ...(low && { low: '1' }) });

  return (
    <div>
      {low ? (
        <h2>{t('search.lowTitle')}</h2>
      ) : (
        <form onSubmit={onSubmit} className="searchbar">
          <input
            type="search"
            placeholder={t('search.placeholder')}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            autoFocus
            enterKeyHint="search"
          />
          <button type="button" className="primary scan-inline" onClick={openScanner} aria-label={t('nav.scan')}>
            <ScanIcon /> <span>{t('search.scan')}</span>
          </button>
          <select value={type} onChange={(e) => setParam('type', e.target.value)}>
            <option value="">{t('search.allTypes')}</option>
            {types.map((ty) => (
              <option key={ty.name} value={ty.name}>
                {' '.repeat(ty.ancestors.length * 2)}
                {ty.label}
              </option>
            ))}
          </select>
        </form>
      )}
      {items && items.length > 0 && (
        <div className="small muted result-bar">
          {t('search.count', { count: items.length })} ·{' '}
          <a href={`/api/export/items.csv?${exportQuery}`} download>
            {t('search.csvExport')}
          </a>
        </div>
      )}
      {error && <Loading error={error} />}
      {items && !items.length && <div className="empty">{low ? t('search.allInStock') : t('search.noResults')}</div>}
      {items && <ItemList items={items} onItemChange={replaceItem} showLocation />}
      {!low && !q && !type && <Overview />}
    </div>
  );
}
