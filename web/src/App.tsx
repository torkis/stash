import { useCallback, useEffect, useMemo, useState } from 'react';
import { Routes, Route, Link, NavLink, Navigate, useParams, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { Actor, TypeInfo } from '@stash/shared/model';
import { api, setUnauthorizedHandler } from './api.ts';
import { applyLocale, setCurrency } from './i18n.ts';
import { SessionContext, type AppConfig } from './session.ts';
import { EventsIcon, LocationsIcon, CartIcon, ScanIcon, SearchIcon } from './components/icons.tsx';
import AccountMenu from './components/AccountMenu.tsx';
import Logo from './components/Logo.tsx';
import { DialogProvider } from './components/Dialog.tsx';
import Scanner from './components/Scanner.tsx';
import Login from './pages/Login.tsx';
import Search from './pages/Search.tsx';
import Location from './pages/Location.tsx';
import Locations from './pages/Locations.tsx';
import LocationEdit from './pages/LocationEdit.tsx';
import Item from './pages/Item.tsx';
import ItemNew from './pages/ItemNew.tsx';
import Users from './pages/Users.tsx';
import Account from './pages/Account.tsx';
import Labels from './pages/Labels.tsx';
import Transfer from './pages/Transfer.tsx';
import Events from './pages/Events.tsx';
import Shopping from './pages/Shopping.tsx';
import Event from './pages/Event.tsx';
import Expiring from './pages/Expiring.tsx';

export default function App() {
  const { t } = useTranslation();
  const [user, setUser] = useState<Actor | null | undefined>(undefined); // undefined: loading, null: logged out
  const [types, setTypes] = useState<TypeInfo[]>([]);
  const [config, setConfig] = useState<AppConfig>({});
  const [scanning, setScanning] = useState(false);

  const refreshUser = useCallback(async () => {
    try {
      setUser(await api.get<Actor>('/auth/me'));
    } catch {
      setUser(null);
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null));
    void refreshUser();
  }, [refreshUser]);

  // the server resolves the language (user setting, else browser); follow it
  const lang = user ? applyLocale(user.lang) : null;

  useEffect(() => {
    if (!lang) return;
    // type and field labels come localized from the server
    void api.get<TypeInfo[]>('/types').then(setTypes);
    api
      .get<AppConfig>('/config')
      .then((c) => {
        setCurrency(c.currency);
        setConfig(c);
      })
      .catch(() => {});
  }, [lang]);

  const typeMap = useMemo(() => Object.fromEntries(types.map((ty) => [ty.name, ty])), [types]);
  const session = useMemo(
    () => (user ? { user, types, typeMap, config, refreshUser, openScanner: () => setScanning(true) } : null),
    [user, types, typeMap, config, refreshUser],
  );

  if (user === undefined) return null;
  if (!session) return <Login onLogin={() => void refreshUser()} />;

  return (
    <SessionContext.Provider value={session}>
      <DialogProvider>
        <header className="topbar">
          <Link to="/" className="brand" aria-label="stash">
            <Logo />
            <span>stash</span>
          </Link>
          <button className="scan-button" onClick={() => setScanning(true)} aria-label={t('nav.scan')} title={t('nav.scan')}>
            <ScanIcon />
          </button>
          <nav>
            <NavLink to="/" end>
              {t('nav.search')}
            </NavLink>
            <NavLink to="/locations">{t('nav.locations')}</NavLink>
            <NavLink to="/shopping">{t('nav.shopping')}</NavLink>
            <NavLink to="/events">{t('nav.events')}</NavLink>
          </nav>
          <AccountMenu onLogout={() => setUser(null)} />
        </header>
        {/* phones: tab bar at the bottom instead of the links above */}
        <nav className="tabbar" aria-label={t('nav.main')}>
          <NavLink to="/" end>
            <SearchIcon />
            <span>{t('nav.search')}</span>
          </NavLink>
          <NavLink to="/locations">
            <LocationsIcon />
            <span>{t('nav.locations')}</span>
          </NavLink>
          <button className="tab-scan" onClick={() => setScanning(true)} aria-label={t('nav.scan')}>
            <span className="tab-scan-circle">
              <ScanIcon />
            </span>
            <span>{t('nav.scanShort')}</span>
          </button>
          <NavLink to="/shopping">
            <CartIcon />
            <span>{t('nav.shopping')}</span>
          </NavLink>
          <NavLink to="/events">
            <EventsIcon />
            <span>{t('nav.events')}</span>
          </NavLink>
        </nav>
        <main>
          <Routes>
            <Route path="/" element={<Search />} />
            <Route path="/shopping" element={<Shopping />} />
            <Route path="/low" element={<Navigate to="/shopping" replace />} />
            <Route path="/locations" element={<Locations />} />
            <Route path="/locations/new" element={<LocationEdit />} />
            <Route path="/locations/:id/edit" element={<LocationEdit />} />
            <Route path="/items/new" element={<ItemNew />} />
            <Route path="/items/:id" element={<Item />} />
            <Route path="/events" element={<Events />} />
            <Route path="/events/:id" element={<Event />} />
            <Route path="/expiring" element={<Expiring />} />
            <Route path="/labels" element={<Labels />} />
            <Route path="/data" element={<Transfer />} />
            <Route path="/users" element={<Users />} />
            <Route path="/account" element={<Account onLogout={() => setUser(null)} />} />
            {/* short URL in label QR codes: /123 (and the older /l/123) */}
            <Route path="/l/:id" element={<LocationRoute />} />
            <Route path="/:id" element={<LocationRoute />} />
            <Route path="/locations/:id" element={<LocationRedirect />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </main>
        {scanning && <Scanner onClose={() => setScanning(false)} />}
      </DialogProvider>
    </SessionContext.Provider>
  );
}

function LocationRoute() {
  const { id = '' } = useParams();
  return /^\d+$/.test(id) ? <Location key={id} id={Number(id)} /> : <NotFound />;
}

/** /locations/123 (a guessed address) -> the location page /123. */
function LocationRedirect() {
  const { id = '' } = useParams();
  return /^\d+$/.test(id) ? <Navigate to={`/${id}`} replace /> : <NotFound />;
}

function NotFound() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <div className="empty">
      {t('location.noSuchPage')}{' '}
      <button className="link" onClick={() => navigate('/')}>
        {t('location.backToSearch')}
      </button>
    </div>
  );
}
