import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import type { LocationDetail, UserInfo } from '@stash/shared/model';
import { api, errorText } from '../api.ts';
import { Loading } from '../components/common.tsx';
import { useDialog } from '../components/Dialog.tsx';
import { useApi } from '../hooks.ts';
import { useSession } from '../session.ts';
import { optionLabel, subtreeIds, treeOrder, type TreeNode } from '../tree.ts';

interface Form {
  name: string;
  shortName: string;
  parentId: string;
  allowedTypes: string[];
  titleFormat: string;
  note: string;
}

/** Create / edit a location and its access list (admin). */
export default function LocationEdit() {
  const { t } = useTranslation();
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const dialog = useDialog();
  const { user, types } = useSession();
  const existing = useApi<LocationDetail>(id ? `/locations/${id}` : null);
  const tree = useApi<TreeNode[]>('/locations');
  const users = useApi<UserInfo[]>('/users');
  const [form, setForm] = useState<Form | null>(null);
  const [access, setAccess] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (id && existing.data) {
      const l = existing.data;
      setForm({
        // line breaks (for labels) are edited as \n
        name: l.name.replace(/\n/g, '\\n'),
        shortName: (l.shortName ?? '').replace(/\n/g, '\\n'),
        parentId: l.parentId === null ? '' : String(l.parentId),
        allowedTypes: l.allowedTypes,
        titleFormat: l.titleFormat ?? '',
        note: l.note ?? '',
      });
      setAccess((l.access ?? []).map((u) => u.id));
    } else if (!id) {
      setForm({ name: '', shortName: '', parentId: params.get('parent') ?? '', allowedTypes: [], titleFormat: '', note: '' });
    }
  }, [id, existing.data, params]);

  if (user.role !== 'admin') return <div className="error">{t('common.adminOnly')}</div>;
  if (!form || !tree.data) return <Loading error={existing.error ?? tree.error} />;

  const set = (k: keyof Form) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm({ ...form, [k]: e.target.value });
  const toggleType = (name: string) =>
    setForm({
      ...form,
      allowedTypes: form.allowedTypes.includes(name) ? form.allowedTypes.filter((t) => t !== name) : [...form.allowedTypes, name],
    });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const body = { ...form, parentId: form.parentId === '' ? null : Number(form.parentId) };
      const saved = id
        ? await api.patch<LocationDetail>(`/locations/${id}`, body)
        : await api.post<LocationDetail>('/locations', body);
      await api.put(`/locations/${saved.id}/access`, { userIds: access });
      void navigate(`/${saved.id}`);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const remove = async () => {
    const ok = await dialog.confirm({
      title: t('locationEdit.deleteTitle'),
      subject: existing.data?.name.replace(/\n/g, ' '),
      message: t('locationEdit.deleteMessage'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.del(`/locations/${id}`);
      void navigate('/locations');
    } catch (err) {
      setError(errorText(err));
    }
  };

  // a location can't be moved under itself or its descendants
  const excluded = new Set(id ? subtreeIds(tree.data, Number(id)) : []);

  return (
    <form className="card form" onSubmit={save}>
      <h2>{id ? t('locationEdit.titleEdit') : t('locationEdit.titleNew')}</h2>
      <label>
        {t('locationEdit.name')}
        <input value={form.name} onChange={set('name')} required autoFocus />
      </label>
      <label>
        {t('locationEdit.shortName')}
        <input value={form.shortName} onChange={set('shortName')} maxLength={40} />
      </label>
      <div className="small muted">{t('locationEdit.lineBreakHint')}</div>
      <label>
        {t('locationEdit.parent')}
        <select value={form.parentId} onChange={set('parentId')}>
          <option value="">{t('locationEdit.topLevel')}</option>
          {treeOrder(tree.data)
            .filter(({ loc }) => !excluded.has(loc.id))
            .map(({ loc, depth }) => (
              <option key={loc.id} value={loc.id}>
                {optionLabel(loc.name, depth)} #{loc.id}
              </option>
            ))}
        </select>
      </label>
      <fieldset>
        <legend>{t('locationEdit.allowedTypes')}</legend>
        <div className="checks">
          {types.map((ty) => (
            <label key={ty.name} className="check" style={{ marginLeft: `${ty.ancestors.length}rem` }}>
              <input type="checkbox" checked={form.allowedTypes.includes(ty.name)} onChange={() => toggleType(ty.name)} />
              {ty.label}
            </label>
          ))}
        </div>
      </fieldset>
      <label>
        {t('locationEdit.titleFormat')}
        <input value={form.titleFormat} onChange={set('titleFormat')} />
      </label>
      <label>
        {t('locationEdit.note')}
        <textarea value={form.note} onChange={set('note')} rows={2} />
      </label>
      <fieldset>
        <legend>{t('locationEdit.access')}</legend>
        <div className="checks">
          {(users.data ?? [])
            .filter((u) => u.role !== 'admin')
            .map((u) => (
              <label key={u.id} className="check">
                <input
                  type="checkbox"
                  checked={access.includes(u.id)}
                  onChange={() => setAccess(access.includes(u.id) ? access.filter((x) => x !== u.id) : [...access, u.id])}
                />
                {u.username}
              </label>
            ))}
        </div>
      </fieldset>
      {error && <div className="error">{error}</div>}
      <div className="actions">
        <button className="primary">{t('common.save')}</button>
        <button type="button" onClick={() => navigate(id ? `/${id}` : form.parentId ? `/${form.parentId}` : '/locations')}>
          {t('common.cancel')}
        </button>
        {id && (
          <button type="button" className="danger push-right" onClick={remove}>
            {t('common.delete')}
          </button>
        )}
      </div>
    </form>
  );
}
