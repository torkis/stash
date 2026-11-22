import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams, Link } from 'react-router';
import type { ItemDetail, LocationDetail } from '@stash/shared/model';
import { api, ApiError, type FieldError } from '../api.ts';
import { Loading, Breadcrumb } from '../components/common.tsx';
import ItemFields, { defaultValues, type FormValues } from '../components/ItemFields.tsx';
import { ExpiryInput } from '../components/Expiry.tsx';
import { storage, useApi } from '../hooks.ts';
import { useSession } from '../session.ts';

const LAST_KEY = 'stash:lastItem';

/**
 * New item at the given location. "Save and next" keeps the form filled, so
 * a series (e.g. E12 resistors) can be entered quickly.
 */
export default function ItemNew() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const locationId = Number(params.get('location'));
  const navigate = useNavigate();
  const { typeMap } = useSession();
  const { data: loc, error } = useApi<LocationDetail>(locationId ? `/locations/${locationId}` : null);
  const [typeName, setTypeName] = useState('');
  const [values, setValues] = useState<FormValues>({});
  const [quantity, setQuantity] = useState('');
  const [expires, setExpires] = useState('');
  const [minStock, setMinStock] = useState('');
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!loc) return;
    let last: { type?: string } | null = null;
    try {
      last = JSON.parse(storage.get(LAST_KEY) ?? 'null') as { type?: string } | null;
    } catch {
      /* no previous item */
    }
    const t = last?.type && loc.creatableTypes.includes(last.type) ? last.type : (loc.creatableTypes[0] ?? '');
    setTypeName(t);
    setValues(defaultValues(typeMap[t]));
  }, [loc, typeMap]);

  if (!locationId) return <div className="error">{t('itemNew.missingLocation')}</div>;
  if (!loc) return <Loading error={error} />;
  if (!loc.creatableTypes.length) return <div className="error">{t('itemNew.noItemsHere')}</div>;

  const type = typeMap[typeName];

  const changeType = (name: string) => {
    setTypeName(name);
    // values of fields the new type also has are kept
    const keep = Object.fromEntries(Object.entries(values).filter(([k]) => typeMap[name]?.fields.some((f) => f.key === k)));
    setValues({ ...defaultValues(typeMap[name]), ...keep });
    setErrors([]);
  };

  const save = async (next: boolean) => {
    setErrors([]);
    setMessage(null);
    try {
      const item = await api.post<ItemDetail>('/items', {
        type: typeName,
        locationId,
        data: values,
        quantity: quantity || 0,
        minStock: minStock === '' ? null : minStock,
        expires: type?.expiry && expires ? expires : undefined,
      });
      storage.set(LAST_KEY, JSON.stringify({ type: typeName }));
      if (next) {
        setMessage(t('itemNew.added', { title: item.title }));
        setQuantity('');
        setExpires('');
      } else {
        void navigate(`/${locationId}`);
      }
    } catch (e) {
      setErrors(e instanceof ApiError && e.fieldErrors.length ? e.fieldErrors : [{ field: null, message: (e as Error).message }]);
    }
  };

  const general = errors.filter((e) => !e.field || !type?.fields.some((f) => f.key === e.field));

  return (
    <form
      className="card form"
      onSubmit={(e) => {
        e.preventDefault();
        void save(false);
      }}
    >
      <Breadcrumb path={[...loc.path, { id: loc.id, name: loc.name, shortName: loc.shortName }]} />
      <h2>{t('itemNew.title')}</h2>
      <label>
        {t('itemNew.type')}
        <select value={typeName} onChange={(e) => changeType(e.target.value)}>
          {loc.creatableTypes.map((t) => (
            <option key={t} value={t}>
              {typeMap[t]?.label ?? t}
            </option>
          ))}
        </select>
      </label>
      <ItemFields type={type} values={values} onChange={setValues} errors={errors} />
      <label>
        {t('itemNew.quantity')}
        <input inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="0" />
      </label>
      <label>
        {type?.minStock != null ? t('item.minStockWithDefault', { count: type.minStock }) : t('item.minStock')}
        <input inputMode="numeric" value={minStock} onChange={(e) => setMinStock(e.target.value)} />
      </label>
      {type?.expiry && (
        <label>
          {t('expiry.optional')}
          <ExpiryInput value={expires} onChange={setExpires} />
        </label>
      )}
      {general.map((e, i) => (
        <div key={i} className="error">
          {e.field ? `${e.field}: ` : ''}
          {e.message}
        </div>
      ))}
      {message && <div className="ok">{message}</div>}
      <div className="actions">
        <button className="primary">{t('common.save')}</button>
        <button type="button" onClick={() => void save(true)}>
          {t('itemNew.saveNext')}
        </button>
        <Link className="button" to={`/${locationId}`}>
          {t('common.cancel')}
        </Link>
      </div>
    </form>
  );
}
