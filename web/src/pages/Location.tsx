import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { Item, LocationDetail } from '@stash/shared/model';
import { Loading, Breadcrumb, ItemList } from '../components/common.tsx';
import LocationHistory from '../components/LocationHistory.tsx';
import Stocktake from '../components/Stocktake.tsx';
import { api, errorText } from '../api.ts';
import { useApi } from '../hooks.ts';
import { useSession } from '../session.ts';
import { isStub, optionLabel, treeOrder, type TreeNode } from '../tree.ts';

export default function Location({ id }: { id: number }) {
  const { t } = useTranslation();
  const { user, typeMap } = useSession();
  const { data: loc, error, setData, reload } = useApi<LocationDetail>(`/locations/${id}`);
  const [showHistory, setShowHistory] = useState(false);
  const [counting, setCounting] = useState(false);
  // selection mode: several items moved to one place at once
  const [selected, setSelected] = useState<Set<number> | null>(null);
  const [moveTo, setMoveTo] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const tree = useApi<TreeNode[]>(selected ? '/locations' : null);
  if (!loc) return <Loading error={error} />;

  const startSelecting = () => {
    setSelected(new Set());
    setMoveTo('');
    setMessage(null);
  };
  const toggle = (itemId: number) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  const allSelected = selected !== null && loc.items.length > 0 && loc.items.every((i) => selected.has(i.id));
  const moveSelected = async () => {
    if (!selected?.size || !moveTo) return;
    try {
      const r = await api.post<{ moved: number }>('/items/move', { itemIds: [...selected], locationId: Number(moveTo) });
      setSelected(null);
      setMessage({ ok: true, text: t('location.moved', { count: r.moved }) });
      void reload();
    } catch (e) {
      setMessage({ ok: false, text: errorText(e) });
    }
  };

  const replaceItem = (it: Item) => setData({ ...loc, items: loc.items.map((x) => (x.id === it.id ? { ...x, ...it } : x)) });

  return (
    <div>
      <Breadcrumb path={loc.path} />
      <div className="heading">
        <h2>
          {loc.name}
          {loc.shortName && <span className="badge">{loc.shortName}</span>}
          <span className="muted small"> #{loc.id}</span>
        </h2>
        <div className="actions">
          {loc.creatableTypes.length > 0 && (
            <Link className="button primary" to={`/items/new?location=${loc.id}`}>
              {t('location.newItem')}
            </Link>
          )}
          {user.role === 'admin' && (
            <Link className="button" to={`/locations/new?parent=${loc.id}`}>
              {t('locations.new')}
            </Link>
          )}
          {loc.items.length > 0 && !counting && !selected && (
            <button onClick={() => setCounting(true)}>{t('stocktake.start')}</button>
          )}
          {loc.items.length > 0 && !counting && !selected && <button onClick={startSelecting}>{t('location.select')}</button>}
          <Link className="button" to={`/labels?ids=${loc.id}`}>
            {t('location.label')}
          </Link>
          {user.role === 'admin' && (
            <Link className="button" to={`/locations/${loc.id}/edit`}>
              {t('common.edit')}
            </Link>
          )}
        </div>
      </div>
      {loc.note && <p className="muted">{loc.note}</p>}
      {loc.effectiveAllowedTypes.length > 0 && (
        <p className="small muted">
          {t('location.allowed', { types: loc.effectiveAllowedTypes.map((name) => typeMap[name]?.label ?? name).join(', ') })}
        </p>
      )}

      {loc.children.length > 0 && (
        <ul className="list">
          {loc.children.map((c) => (
            <li key={c.id} className="row">
              <Link to={`/${c.id}`} className="row-main">
                <span className="title">📦 {c.name}</span>
                {c.shortName && <span className="sub">{c.shortName}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}

      {counting ? (
        <Stocktake
          key={loc.id}
          locationId={loc.id}
          items={loc.items}
          onDone={() => {
            setCounting(false);
            void reload();
          }}
        />
      ) : (
        <>
          {selected && (
            <div className="select-bar card">
              <label>
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={() => setSelected(allSelected ? new Set() : new Set(loc.items.map((i) => i.id)))}
                />{' '}
                {t('location.selectAll')}
              </label>
              <span className="muted">{t('location.selected', { count: selected.size })}</span>
              <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)} aria-label={t('location.moveTo')}>
                <option value="">{t('location.moveTo')}</option>
                {/* in tree order; stubs and this location are not targets */}
                {treeOrder(tree.data ?? []).map(({ loc: l, depth }) => (
                  <option key={l.id} value={l.id} disabled={isStub(l) || l.id === loc.id}>
                    {optionLabel(l.name, depth)}
                    {!isStub(l) && l.shortName ? ` (${l.shortName.replace(/\n/g, ' ')})` : ''}
                  </option>
                ))}
              </select>
              <button className="primary" disabled={!selected.size || !moveTo} onClick={() => void moveSelected()}>
                {t('location.moveSelected')}
              </button>
              <button onClick={() => setSelected(null)}>{t('common.cancel')}</button>
            </div>
          )}
          {message && <div className={message.ok ? 'ok' : 'error'}>{message.text}</div>}
          <ItemList items={loc.items} onItemChange={replaceItem} selected={selected ?? undefined} onToggle={toggle} />
        </>
      )}
      {!loc.items.length && !loc.children.length && <div className="empty">{t('location.empty')}</div>}

      <h3>
        <button className="link section-toggle" aria-expanded={showHistory} onClick={() => setShowHistory((v) => !v)}>
          {showHistory ? '▾' : '▸'} {t('history.title')}
        </button>
      </h3>
      {showHistory && <LocationHistory key={loc.id} locationId={loc.id} hasChildren={loc.children.length > 0} />}
    </div>
  );
}
