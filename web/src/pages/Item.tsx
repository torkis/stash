import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams, useNavigate } from 'react-router';
import type { ItemDetail, Movement } from '@stash/shared/model';
import { api, ApiError, errorText, type FieldError } from '../api.ts';
import { Loading, Breadcrumb, StockControl } from '../components/common.tsx';
import MovementList from '../components/MovementList.tsx';
import { LotsCard } from '../components/Expiry.tsx';
import { useDialog } from '../components/Dialog.tsx';
import ItemFields, { toFormValues, displayField, orderFields, type FormValues } from '../components/ItemFields.tsx';
import { useApi } from '../hooks.ts';
import { useSession } from '../session.ts';
import { isStub, optionLabel, treeOrder, type TreeNode } from '../tree.ts';

export default function Item() {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const dialog = useDialog();
  const { typeMap } = useSession();
  const { data: item, error, setData } = useApi<ItemDetail>(`/items/${id}`);
  const history = useApi<Movement[]>(`/items/${id}/movements`);
  const tree = useApi<TreeNode[]>('/locations');
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState<FormValues>({});
  const [minStock, setMinStock] = useState('');
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [moveTo, setMoveTo] = useState('');
  const [moving, setMoving] = useState(false);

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
      setMoving(false);
    } catch (err) {
      await dialog.alert(errorText(err));
    }
  };

  const addToShopping = async () => {
    const need = item.minStock !== null ? Math.max(1, item.minStock - item.quantity) : 1;
    const value = await dialog.prompt({
      title: t('shopping.addTitle'),
      subject: item.title,
      label: t('shopping.addLabel'),
      confirmLabel: t('shopping.add'),
      initial: String(need),
      inputMode: 'numeric',
    });
    if (!value) return;
    try {
      await api.post('/shopping', { itemId: item.id, quantity: value });
      await dialog.alert(t('shopping.added'), t('shopping.addTitle'));
    } catch (err) {
      await dialog.alert(errorText(err));
    }
  };

  const remove = async () => {
    const ok = await dialog.confirm({
      title: t('item.deleteTitle'),
      subject: item.title,
      message: t('item.deleteMessage'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.del(`/items/${id}`);
      void navigate(`/${item.location.id}`);
    } catch (err) {
      await dialog.alert(errorText(err));
    }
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
              const wide = f.type === 'text' || f.type === 'url' || String(item.data[f.key] ?? '').length > 24;
              return v === null ? null : (
                <div key={f.key} className={wide ? 'wide' : undefined}>
                  <dt>{f.label ?? f.key}</dt>
                  <dd>{v}</dd>
                </div>
              );
            })}
          </dl>
          {moving && (
            <div className="move">
              <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)} autoFocus>
                <option value="">{t('item.moveTo')}</option>
                {/* in tree order; locations seen only as a path (stubs) and the current one are not targets */}
                {treeOrder(tree.data ?? []).map(({ loc: l, depth }) => (
                  <option key={l.id} value={l.id} disabled={isStub(l) || l.id === item.location.id}>
                    {optionLabel(l.name, depth)}
                    {!isStub(l) && l.shortName ? ` (${l.shortName.replace(/\n/g, ' ')})` : ''}
                  </option>
                ))}
              </select>
              <button className="primary" disabled={!moveTo} onClick={move}>
                {t('item.move')}
              </button>
            </div>
          )}
          <div className="actions">
            <button onClick={startEdit}>{t('common.edit')}</button>
            <button onClick={() => setMoving((m) => !m)} aria-expanded={moving}>
              {t('item.moveEllipsis')}
            </button>
            <button onClick={() => void addToShopping()}>{t('shopping.addToList')}</button>
            <button className="danger push-right" onClick={remove}>
              {t('common.delete')}
            </button>
          </div>
        </div>
      )}

      {!editing && <LotsCard item={item} onChange={setData} />}

      <h3>{t('item.history')}</h3>
      <MovementList movements={history.data ?? []} locName={locName} />
    </div>
  );
}
