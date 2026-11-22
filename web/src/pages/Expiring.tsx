import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ExpiringLot } from '@stash/shared/model';
import { Loading } from '../components/common.tsx';
import { ExpiringList } from '../components/Expiry.tsx';
import { useApi } from '../hooks.ts';

/** Expired and soon-to-expire lots (or every dated one), earliest first. */
export default function Expiring() {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const { data, error } = useApi<ExpiringLot[]>(`/expiring${all ? '?all=1' : ''}`);
  return (
    <div>
      <div className="heading">
        <h2>{t('expiry.pageTitle')}</h2>
        <label className="check">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
          {t('expiry.showAll')}
        </label>
      </div>
      {!data ? (
        <Loading error={error} />
      ) : data.length ? (
        <ExpiringList lots={data} />
      ) : (
        <div className="empty">{t('expiry.nothing')}</div>
      )}
    </div>
  );
}
