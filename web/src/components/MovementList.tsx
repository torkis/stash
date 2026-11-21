import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { Movement } from '@stash/shared/model';
import { fmtDate } from '../i18n.ts';
import { Unit } from '../units.tsx';

/**
 * Stock movement log. `showItem` links each row to its item (event and
 * location pages), `showLocation` names where a stock change happened,
 * `locName` names locations.
 */
export default function MovementList({
  movements,
  showItem = false,
  showEvent = true,
  showLocation = false,
  locName = (id) => `#${id}`,
}: {
  movements: Movement[];
  showItem?: boolean;
  showEvent?: boolean;
  showLocation?: boolean;
  locName?: (id: number | null) => string;
}) {
  const { t } = useTranslation();
  // a deleted location is null in the log: shown as nothing
  const place = (id: number | null) => (id === null ? '' : locName(id));
  if (!movements.length) return null;
  return (
    <ul className="list history">
      {movements.map((m) => (
        <li key={m.id} className="row">
          <span className="row-main">
            {showItem && (
              <Link to={`/items/${m.itemId}`} className="title">
                {m.itemTitle}
              </Link>
            )}
            <span>
              {t(`item.reason.${m.reason}`)}
              {m.reason === 'move'
                ? `: ${place(m.fromLocationId)} → ${place(m.toLocationId)}`.replace(/\s+$/, '')
                : showLocation && (m.fromLocationId ?? m.toLocationId) !== null
                  ? ` · ${place(m.fromLocationId ?? m.toLocationId)}`
                  : ''}
              {showEvent && m.eventId !== null && (
                <>
                  {' · '}
                  <Link to={`/events/${m.eventId}`} className="event">
                    {m.eventName}
                  </Link>
                </>
              )}
              {m.note && <span className="muted"> · {m.note}</span>}
            </span>
            <span className="sub">
              {fmtDate(m.createdAt)} · {m.user ?? '?'}
            </span>
          </span>
          {m.reason !== 'move' && (
            <span className={`delta ${m.delta < 0 ? 'neg' : 'pos'}`}>
              {m.delta > 0 ? `+${m.delta}` : m.delta}
              <Unit type={m.itemType} n={m.delta} />
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
