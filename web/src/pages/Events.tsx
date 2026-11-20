import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { StockEvent, StockEventDetail } from '@stash/shared/model';
import { api, errorText } from '../api.ts';
import { Loading } from '../components/common.tsx';
import { fmtDate } from '../i18n.ts';

/** Events (e.g. building a board), most recently used first. */
export default function Events() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const [input, setInput] = useState(q);
  const [events, setEvents] = useState<StockEvent[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // update the URL shortly after typing stops
  useEffect(() => {
    const timer = setTimeout(() => {
      if (input !== q) setParams(input ? { q: input } : {}, { replace: true });
    }, 250);
    return () => clearTimeout(timer);
  }, [input, q, setParams]);

  useEffect(() => {
    let stale = false;
    api
      .get<StockEvent[]>(`/events?limit=500${q ? `&q=${encodeURIComponent(q)}` : ''}`)
      .then((r) => !stale && (setEvents(r), setError(null)))
      .catch((e: Error) => !stale && setError(e));
    return () => {
      stale = true;
    };
  }, [q]);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const ev = await api.post<StockEventDetail>('/events', { name, note: note || null });
      void navigate(`/events/${ev.id}`);
    } catch (err) {
      setFormError(errorText(err));
    }
  };

  return (
    <div>
      <div className="heading">
        <h2>{t('events.title')}</h2>
        {!creating && (
          <button className="primary" onClick={() => setCreating(true)}>
            {t('events.new')}
          </button>
        )}
      </div>
      <p className="small muted">{t('events.intro')}</p>

      {creating && (
        <form className="card form" onSubmit={create}>
          <label>
            {t('events.name')}
            <input value={name} onChange={(e) => setName(e.target.value)} autoFocus required />
          </label>
          <label>
            {t('events.note')}
            <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          {formError && <div className="error">{formError}</div>}
          <div className="actions">
            <button className="primary">{t('common.save')}</button>
            <button type="button" onClick={() => setCreating(false)}>
              {t('common.cancel')}
            </button>
          </div>
        </form>
      )}

      <div className="searchbar">
        <input
          type="search"
          placeholder={t('events.search')}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          enterKeyHint="search"
        />
      </div>

      {!events ? (
        <Loading error={error} />
      ) : events.length ? (
        <ul className="list">
          {events.map((ev) => (
            <li key={ev.id} className="row">
              <Link to={`/events/${ev.id}`} className="row-main">
                <span className="title">{ev.name}</span>
                {ev.note && <span className="sub">{ev.note}</span>}
                <span className="sub">
                  {fmtDate(ev.lastUsedAt)} · {t('events.movementCount', { count: ev.movementCount })}
                  {ev.createdBy && <> · {ev.createdBy}</>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="empty">{q ? t('events.noResults') : t('events.none')}</div>
      )}
    </div>
  );
}
