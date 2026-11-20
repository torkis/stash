import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams, useNavigate } from 'react-router';
import type { ItemDetail, Movement } from '@stash/shared/model';
import { api, ApiError, errorText, type FieldError } from '../api.ts';
import { Loading, Breadcrumb, StockControl } from '../components/common.tsx';
import { fmtDate } from '../i18n.ts';
import ItemFields, { toFormValues, displayField, orderFields, type FormValues } from '../components/ItemFields.tsx';
import { useApi } from '../hooks.ts';
import { useSession } from '../session.ts';
import { isStub, type TreeNode } from '../tree.ts';

export default function Item() {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const { typeMap } = useSession();
  const { data: item, error, setData } = useApi<ItemDetail>(`/items/${id}`);
  const history = useApi<Movement[]>(`/items/${id}/movements`);
  const tree = useApi<TreeNode[]>('/locations');
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState<FormValues>({});
  const [minStock, setMinStock] = useState('');
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [moveTo, setMoveTo] = useState('');

  if (!item) return <Loading error={error} />;
  const type = typeMap[item.type];

  const update = (it: ItemDetail) => {
    setData(it);
    void history.reload();
  };

  const startEdit = () => {
    setValues(toFormValues(type, item.data));
    setMinStock(item.ownMinStock === null ? '' : String(item.ownMinStock));
    setErrors([]);
    setEditing(true);
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      update(await api.patch<ItemDetail>(`/items/${id}`, { data: values, minStock: minStock === '' ? null : minStock }));
      setEditing(false);
    } catch (err) {
      setErrors(
        err instanceof ApiError && err.fieldErrors.length ? err.fieldErrors : [{ field: null, message: (err as Error).message }],
      );
    }
  };

  const move = async () => {
    try {
      update(await api.post<ItemDetail>(`/items/${id}/move`, { locationId: Number(moveTo) }));
      setMoveTo('');
    } catch (err) {
      window.alert(errorText(err));
    }
  };

  const remove = async () => {
    if (!window.confirm(t('item.confirmDelete', { title: item.title }))) return;
    await api.del(`/items/${id}`);
    void navigate(`/${item.location.id}`);
  };

  const locName = (lid: number | null) => tree.data?.find((l) => l.id === lid)?.name ?? `#${lid}`;

  return (
    <div>
      <Breadcrumb path={[...item.path, item.location]} />
      <div className="heading">
        <h2>{item.title}</h2>
        <StockControl item={item} onChange={update} />
      </div>
      <p className="muted small">
        {item.typeLabel} · #{item.id}
        {item.minStock !== null && <> · {t('item.minimum', { count: item.minStock })}</>}
      </p>

      {editing ? (
        <form className="card form" onSubmit={save}>
          <ItemFields type={type} values={values} onChange={setValues} errors={errors} />
          <label>
            {type?.minStock != null ? t('item.minStockWithDefault', { count: type.minStock }) : t('item.minStock')}
            <input inputMode="numeric" value={minStock} onChange={(e) => setMinStock(e.target.value)} />
          </label>
          {errors
            .filter((e) => !e.field)
            .map((e, i) => (
              <div key={i} className="error">
                {e.message}
              </div>
            ))}
          <div className="actions">
            <button className="primary">{t('common.save')}</button>
            <button type="button" onClick={() => setEditing(false)}>
              {t('common.cancel')}
            </button>
          </div>
        </form>
      ) : (
        <div className="card">
          <dl className="fields">
            {orderFields(type?.fields ?? []).map((f) => {
              const v = displayField(f, item.data[f.key]);
              return v === null ? null : (
                <div key={f.key}>
                  <dt>{f.label ?? f.key}</dt>
                  <dd>{v}</dd>
                </div>
              );
            })}
          </dl>
          <div className="actions">
            <button onClick={startEdit}>{t('common.edit')}</button>
            <button className="danger" onClick={remove}>
              {t('common.delete')}
            </button>
          </div>
        </div>
      )}

      <div className="card move">
        <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
          <option value="">{t('item.moveTo')}</option>
          {(tree.data ?? [])
            .filter((l) => !isStub(l) && l.id !== item.location.id)
            .map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
                {!isStub(l) && l.shortName ? ` (${l.shortName})` : ''}
              </option>
            ))}
        </select>
        <button disabled={!moveTo} onClick={move}>
          {t('item.move')}
        </button>
      </div>

      <h3>{t('item.history')}</h3>
      <ul className="list history">
        {(history.data ?? []).map((m) => (
          <li key={m.id} className="row">
            <span className="row-main">
              <span>
                {t(`item.reason.${m.reason}`)}
                {m.reason === 'move' ? `: ${locName(m.fromLocationId)} → ${locName(m.toLocationId)}` : ''}
                {m.eventName && <span className="event"> · {m.eventName}</span>}
                {m.note && <span className="muted"> · {m.note}</span>}
              </span>
              <span className="sub">
                {fmtDate(m.createdAt)} · {m.user ?? '?'}
              </span>
            </span>
            {m.reason !== 'move' && (
              <span className={`delta ${m.delta < 0 ? 'neg' : 'pos'}`}>{m.delta > 0 ? `+${m.delta}` : m.delta}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
