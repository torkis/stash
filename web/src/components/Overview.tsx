import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { ItemWithLocation, Overview as OverviewData } from '@stash/shared/model';
import { fmtDate } from '../i18n.ts';
import { useApi } from '../hooks.ts';
import { isStub, type TreeNode } from '../tree.ts';
import { ItemList, Loading } from './common.tsx';
import MovementList from './MovementList.tsx';
import { ExpiringList } from './Expiry.tsx';

/** Home page without a search: counts, low stock and recent activity. */
export default function Overview() {
  const { t, i18n } = useTranslation();
  const { data, error, setData } = useApi<OverviewData>('/overview');
  const tree = useApi<TreeNode[]>('/locations');
  if (!data) return <Loading error={error} />;

  const locName = (id: number | null) => {
    const l = tree.data?.find((x) => x.id === id);
    return l ? ((!isStub(l) && l.shortName) || l.name).replace(/\n/g, ' ') : `#${id}`;
  };
  const num = (n: number) => n.toLocaleString(i18n.language);
  const replaceLow = (it: ItemWithLocation) =>
    setData({ ...data, lowItems: data.lowItems.map((x) => (x.id === it.id ? { ...x, ...it } : x)) });

  return (
    <div className="overview">
      <div className="stats">
        <Link to="/locations" className="stat">
          <span className="stat-value">{num(data.items)}</span>
          <span className="stat-label">{t('home.items', { count: data.items })}</span>
          <span className="stat-sub">{t('home.pieces', { count: data.pieces, n: num(data.pieces) })}</span>
        </Link>
        <Link to="/locations" className="stat">
          <span className="stat-value">{num(data.locations)}</span>
          <span className="stat-label">{t('home.locations', { count: data.locations })}</span>
        </Link>
        <Link to="/shopping" className={`stat ${data.low ? 'warn' : ''}`}>
          <span className="stat-value">{num(data.low)}</span>
          <span className="stat-label">{t('home.low', { count: data.low })}</span>
        </Link>
        <Link to="/events" className="stat">
          <span className="stat-value">{num(data.events)}</span>
          <span className="stat-label">{t('home.events', { count: data.events })}</span>
        </Link>
      </div>

      {data.lowItems.length > 0 && (
        <section>
          <div className="section-head">
            <h3>{t('home.lowTitle')}</h3>
            {data.low > data.lowItems.length && <Link to="/shopping">{t('home.all', { count: data.low })}</Link>}
          </div>
          <ItemList items={data.lowItems} onItemChange={replaceLow} showLocation />
        </section>
      )}

      {data.expiringLots.length > 0 && (
        <section>
          <div className="section-head">
            <h3>{t('home.expiringTitle')}</h3>
            <Link to="/expiring">{t('home.all', { count: data.expiring })}</Link>
          </div>
          <ExpiringList lots={data.expiringLots} />
        </section>
      )}

      {data.recentEvents.length > 0 && (
        <section>
          <div className="section-head">
            <h3>{t('home.recentEvents')}</h3>
            <Link to="/events">{t('home.allEvents')}</Link>
          </div>
          <ul className="list">
            {data.recentEvents.map((ev) => (
              <li key={ev.id} className="row">
                <Link to={`/events/${ev.id}`} className="row-main">
                  <span className="title">{ev.name}</span>
                  <span className="sub">
                    {fmtDate(ev.lastUsedAt)} · {t('events.movementCount', { count: ev.movementCount })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.recentMovements.length > 0 ? (
        <section>
          <div className="section-head">
            <h3>{t('home.recentMovements')}</h3>
          </div>
          <MovementList movements={data.recentMovements} showItem locName={locName} />
        </section>
      ) : (
        <div className="empty">{t('home.noActivity')}</div>
      )}
    </div>
  );
}
