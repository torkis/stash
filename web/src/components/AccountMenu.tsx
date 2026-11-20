import { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { api } from '../api.ts';
import { useSession } from '../session.ts';
import { UserIcon } from './icons.tsx';

/** Pages reached from the account menu; the icon is highlighted on them. */
const MENU_PATHS = ['/account', '/labels', '/data', '/users'];

/** The user icon in the top bar: settings, labels, CSV, accounts and logout. */
export default function AccountMenu({ onLogout }: { onLogout: () => void }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // close on navigation, outside click and Escape
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onClick = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const logout = async () => {
    await api.post('/auth/logout').catch(() => {});
    onLogout();
  };

  const label = t('nav.account', { user: user.username });
  const active = MENU_PATHS.some((p) => pathname.startsWith(p));

  return (
    <div className="account-menu" ref={ref}>
      <button
        className={`account-link ${active ? 'active' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <UserIcon />
      </button>
      {open && (
        <div className="menu" role="menu">
          <div className="menu-header">{user.username}</div>
          <NavLink to="/account" role="menuitem">
            {t('nav.settings')}
          </NavLink>
          <NavLink to="/labels" role="menuitem">
            {t('nav.labels')}
          </NavLink>
          <NavLink to="/data" role="menuitem">
            {t('nav.csvLong')}
          </NavLink>
          {user.role === 'admin' && (
            <NavLink to="/users" role="menuitem">
              {t('nav.users')}
            </NavLink>
          )}
          <hr />
          <button role="menuitem" onClick={logout}>
            {t('account.logout')}
          </button>
        </div>
      )}
    </div>
  );
}
