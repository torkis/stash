import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Movement, MovementReason } from '@stash/shared/model';
import { api } from '../api.ts';
import { useApi } from '../hooks.ts';
import { isStub, type TreeNode } from '../tree.ts';
import { Loading } from './common.tsx';
import MovementList from './MovementList.tsx';

const PAGE = 50;
const REASONS: MovementReason[] = ['take', 'add', 'correction', 'move', 'create'];
const PERIODS = { all: 0, d7: 7, d30: 30, d365: 365 } as const;
type Period = keyof typeof PERIODS;

/** Movements that happened at a location (optionally with its sub-locations). */
export default function LocationHistory({ locationId, hasChildren }: { locationId: number; hasChildren: boolean }) {
  const { t } = useTranslation();
  const tree = useApi<TreeNode[]>('/locations');
  const [subtree, setSubtree] = useState(hasChildren);
  const [reason, setReason] = useState<MovementReason | ''>('');
  const [period, setPeriod] = useState<Period>('all');
  const [rows, setRows] = useState<Movement[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const query = (offset: number) => {
    const qs = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
    if (subtree) qs.set('subtree', 'true');
    if (reason) qs.set('reason', reason);
    const days = PERIODS[period];
    if (days) qs.set('since', new Date(Date.now() - days * 86_400_000).toISOString());
    return api.get<Movement[]>(`/locations/${locationId}/movements?${qs}`);
  };

  useEffect(() => {
    let stale = false;
    setRows(null);
    query(0)
      .then((r) => {
        if (stale) return;
        setRows(r);
        setMore(r.length === PAGE);
        setError(null);
      })
      .catch((e: Error) => !stale && setError(e));
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationId, subtree, reason, period]);

  const loadMore = async () => {
    try {
      const r = await query(rows?.length ?? 0);
      setRows((prev) => [...(prev ?? []), ...r]);
      setMore(r.length === PAGE);
    } catch (e) {
      setError(e as Error);
    }
  };

  const locName = (id: number | null) => {
    const l = tree.data?.find((x) => x.id === id);
    if (!l) return `#${id}`;
    return ((!isStub(l) && l.shortName) || l.name).replace(/\n/g, ' ');
  };

  return (
    <div className="location-history">
      <div className="filters">
        <select value={reason} onChange={(e) => setReason(e.target.value as MovementReason | '')}>
          <option value="">{t('history.allReasons')}</option>
          {REASONS.map((r) => (
            <option key={r} value={r}>
              {t(`item.reason.${r}`)}
            </option>
          ))}
        </select>
        <select value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
          {(Object.keys(PERIODS) as Period[]).map((p) => (
            <option key={p} value={p}>
              {t(`history.period.${p}`)}
            </option>
          ))}
        </select>
        {hasChildren && (
          <label className="check">
            <input type="checkbox" checked={subtree} onChange={(e) => setSubtree(e.target.checked)} />
            {t('history.subtree')}
          </label>
        )}
      </div>
      {!rows ? (
        <Loading error={error} />
      ) : rows.length ? (
        <>
          <MovementList movements={rows} showItem showLocation={subtree} locName={locName} />
          {more && (
            <button className="more" onClick={() => void loadMore()}>
              {t('history.more')}
            </button>
          )}
        </>
      ) : (
        <div className="empty">{t('history.none')}</div>
      )}
    </div>
  );
}
