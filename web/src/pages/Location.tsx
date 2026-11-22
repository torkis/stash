import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { Item, LocationDetail } from '@stash/shared/model';
import { Loading, Breadcrumb, ItemList } from '../components/common.tsx';
import LocationHistory from '../components/LocationHistory.tsx';
import Stocktake from '../components/Stocktake.tsx';
import { useApi } from '../hooks.ts';
import { useSession } from '../session.ts';

export default function Location({ id }: { id: number }) {
  const { t } = useTranslation();
  const { user, typeMap } = useSession();
  const { data: loc, error, setData, reload } = useApi<LocationDetail>(`/locations/${id}`);
  const [showHistory, setShowHistory] = useState(false);
  const [counting, setCounting] = useState(false);
  if (!loc) return <Loading error={error} />;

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
          {loc.items.length > 0 && !counting && <button onClick={() => setCounting(true)}>{t('stocktake.start')}</button>}
          <Link className="button" to={`/labels?ids=${loc.id}`}>
            {t('location.label')}
          </Link>
          {user.role === 'admin' && (
            <Link className="button" to={`/locations/new?parent=${loc.id}`}>
              {t('locations.new')}
            </Link>
          )}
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
        <ItemList items={loc.items} onItemChange={replaceItem} />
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
