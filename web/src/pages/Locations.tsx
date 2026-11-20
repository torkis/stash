import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Loading } from '../components/common.tsx';
import { BoxIcon, ChevronIcon, ShelfIcon } from '../components/icons.tsx';
import { storage, useApi } from '../hooks.ts';
import { useSession } from '../session.ts';
import { isStub, type TreeNode } from '../tree.ts';

const OPEN_KEY = 'stash:treeOpen';

const oneLine = (s: string) => s.replace(/\n/g, ' ');

/** The visible location tree: collapsible, with item counts and a name filter. */
export default function Locations() {
  const { t } = useTranslation();
  const { user } = useSession();
  const { data, error } = useApi<TreeNode[]>('/locations');
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<Set<number> | null>(() => {
    try {
      const saved = storage.get(OPEN_KEY);
      return saved ? new Set(JSON.parse(saved) as number[]) : null;
    } catch {
      return null;
    }
  });

  // children by parent, and item counts including sub-locations
  const { roots, children, totals } = useMemo(() => {
    const list = data ?? [];
    const ids = new Set(list.map((l) => l.id));
    const children = new Map<number, TreeNode[]>();
    const roots: TreeNode[] = [];
    for (const l of list) {
      if (l.parentId !== null && ids.has(l.parentId)) {
        if (!children.has(l.parentId)) children.set(l.parentId, []);
        children.get(l.parentId)!.push(l);
      } else roots.push(l);
    }
    const totals = new Map<number, number>();
    const total = (l: TreeNode): number => {
      const n = (isStub(l) ? 0 : l.itemCount) + (children.get(l.id) ?? []).reduce((s, c) => s + total(c), 0);
      totals.set(l.id, n);
      return n;
    };
    roots.forEach(total);
    return { roots, children, totals };
  }, [data]);

  // first visit: top-level locations open
  const expanded = useMemo(
    () => open ?? new Set(roots.filter((r) => children.has(r.id)).map((r) => r.id)),
    [open, roots, children],
  );
  useEffect(() => {
    if (open) storage.set(OPEN_KEY, JSON.stringify([...open]));
  }, [open]);

  // with a filter: matching locations and their ancestors, everything open
  const matches = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q || !data) return null;
    const byId = new Map(data.map((l) => [l.id, l]));
    const keep = new Set<number>();
    for (const l of data) {
      const text = `${l.name} ${isStub(l) ? '' : (l.shortName ?? '')}`.toLowerCase();
      if (!text.includes(q)) continue;
      for (let p: TreeNode | undefined = l; p && !keep.has(p.id); p = p.parentId !== null ? byId.get(p.parentId) : undefined)
        keep.add(p.id);
    }
    return keep;
  }, [filter, data]);

  if (!data) return <Loading error={error} />;

  const toggle = (id: number) =>
    setOpen(() => {
      const n = new Set(expanded);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const setAll = (on: boolean) => setOpen(new Set(on ? [...children.keys()] : []));

  const rows: Array<{ loc: TreeNode; depth: number }> = [];
  const walk = (nodes: TreeNode[], depth: number) => {
    for (const l of nodes) {
      if (matches && !matches.has(l.id)) continue;
      rows.push({ loc: l, depth });
      if (children.has(l.id) && (matches || expanded.has(l.id))) walk(children.get(l.id)!, depth + 1);
    }
  };
  walk(roots, 0);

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
        <>
          <div className="tree-tools">
            <input type="search" placeholder={t('locations.filter')} value={filter} onChange={(e) => setFilter(e.target.value)} />
            {!matches && children.size > 0 && (
              <span className="small">
                <button className="link" onClick={() => setAll(true)}>
                  {t('locations.expandAll')}
                </button>
                {' · '}
                <button className="link" onClick={() => setAll(false)}>
                  {t('locations.collapseAll')}
                </button>
              </span>
            )}
          </div>
          {rows.length ? (
            <div className="tree">
              {rows.map(({ loc: l, depth }) => {
                const parent = children.has(l.id);
                const isOpen = Boolean(matches) || expanded.has(l.id);
                const count = totals.get(l.id) ?? 0;
                return (
                  <div key={l.id} className="tree-row" style={{ paddingLeft: `${0.4 + depth * 1.35}rem` }}>
                    {parent ? (
                      <button
                        className="tree-toggle"
                        onClick={() => toggle(l.id)}
                        aria-expanded={isOpen}
                        aria-label={oneLine(l.name)}
                        disabled={Boolean(matches)}
                      >
                        <ChevronIcon open={isOpen} />
                      </button>
                    ) : (
                      <span className="tree-toggle" />
                    )}
                    <span className="tree-icon">{parent ? <ShelfIcon /> : <BoxIcon />}</span>
                    {isStub(l) ? (
                      <span className="tree-name muted">{oneLine(l.name)}</span>
                    ) : (
                      <Link to={`/${l.id}`} className="tree-name">
                        {oneLine(l.name)}
                        {l.shortName && <span className="badge">{oneLine(l.shortName)}</span>}
                      </Link>
                    )}
                    {count > 0 && (
                      <span className="tree-count" title={parent ? t('locations.countWithSub') : undefined}>
                        {count}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="empty">{t('locations.noMatch')}</div>
          )}
        </>
      ) : (
        <div className="empty">{t('locations.none')}</div>
      )}
    </div>
  );
}
