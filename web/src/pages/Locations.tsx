import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Loading } from '../components/common.tsx';
import { useApi } from '../hooks.ts';
import { useSession } from '../session.ts';
import { isStub, treeOrder, type TreeNode } from '../tree.ts';

/** The visible location tree. */
export default function Locations() {
  const { t } = useTranslation();
  const { user } = useSession();
  const { data, error } = useApi<TreeNode[]>('/locations');
  if (!data) return <Loading error={error} />;

  return (
    <div>
      <div className="heading">
        <h2>{t('locations.title')}</h2>
        {user.role === 'admin' && (
          <Link className="button primary" to="/locations/new">
            {t('locations.new')}
          </Link>
        )}
      </div>
      {data.length ? (
        <div className="tree">
          {treeOrder(data).map(({ loc: l, depth }) => (
            <div key={l.id} className="tree-row" style={{ paddingLeft: `${0.75 + depth * 1.25}rem` }}>
              {isStub(l) ? (
                <span className="muted">{l.name}</span>
              ) : (
                <Link to={`/${l.id}`}>
                  {l.name}
                  {l.shortName && <span className="badge">{l.shortName}</span>}
                </Link>
              )}
              {!isStub(l) && l.itemCount > 0 && (
                <span className="muted small">{t('locations.itemCount', { count: l.itemCount })}</span>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="empty">{t('locations.none')}</div>
      )}
    </div>
  );
}
