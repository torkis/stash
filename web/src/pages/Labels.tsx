import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { TreeLocation } from '@stash/shared/model';
import { Loading } from '../components/common.tsx';
import { useDialog } from '../components/Dialog.tsx';
import { storage, useApi } from '../hooks.ts';
import { useSession } from '../session.ts';
import { isStub, subtreeIds, treeOrder, type TreeNode } from '../tree.ts';
import {
  SIZES,
  DOTS_PER_MM,
  isSizeKey,
  renderLabel,
  labelFileName,
  canvasToBlob,
  zipLabels,
  download,
  canShareFiles,
  loadLabelFont,
  type SizeKey,
} from '../labels.ts';

const SIZE_KEY = 'stash:labelSize';

/**
 * Labels for locations: selection (with subtrees), size, preview, download
 * one by one or as a ZIP, or share (on phones, into the Niimbot app).
 */
export default function Labels() {
  const { t } = useTranslation();
  const { config } = useSession();
  const dialog = useDialog();
  const [params] = useSearchParams();
  const { data: tree, error } = useApi<TreeNode[]>('/locations');
  const [selected, setSelected] = useState(() => new Set((params.get('ids') ?? '').split(',').filter(Boolean).map(Number)));
  const [size, setSize] = useState<SizeKey>(() => {
    const saved = storage.get(SIZE_KEY);
    return isSizeKey(saved) ? saved : '40x12';
  });
  const [busy, setBusy] = useState(false);
  const [fontReady, setFontReady] = useState(false);

  useEffect(() => {
    // if the font fails to load, labels still render with the fallback font
    loadLabelFont()
      .catch(() => {})
      .finally(() => setFontReady(true));
  }, []);

  useEffect(() => storage.set(SIZE_KEY, size), [size]);

  const locations = useMemo(() => (tree ?? []).filter((l): l is TreeLocation => !isStub(l)), [tree]);
  const ordered = useMemo(() => treeOrder(tree ?? []), [tree]);
  const chosen = locations.filter((l) => selected.has(l.id));
  const baseUrl = config.publicUrl || window.location.origin;

  if (!tree || !fontReady) return <Loading error={error} />;

  const toggle = (id: number) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const withChildren = (id: number) => setSelected((s) => new Set([...s, ...subtreeIds(locations, id)]));

  const render = () =>
    Promise.all(
      chosen.map(async (l) => ({
        name: labelFileName(l, t('labels.fileFallback')),
        blob: await canvasToBlob(renderLabel(l, size, baseUrl)),
      })),
    );

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') await dialog.alert((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const downloadAll = () =>
    run(async () => {
      const files = await render();
      if (files.length === 1) download(files[0]!.blob, files[0]!.name);
      else download(await zipLabels(files), `stash-labels-${size}.zip`);
    });

  const share = () =>
    run(async () => {
      const files = (await render()).map((f) => new File([f.blob], f.name, { type: 'image/png' }));
      await navigator.share({ files });
    });

  const shareAvailable = typeof navigator.share === 'function' && canShareFiles([new File([''], 'x.png', { type: 'image/png' })]);

  return (
    <div>
      <h2>{t('labels.title')}</h2>
      <div className="card form">
        <label>
          {t('labels.size')}
          <select value={size} onChange={(e) => isSizeKey(e.target.value) && setSize(e.target.value)}>
            {Object.entries(SIZES).map(([k, s]) => (
              <option key={k} value={k}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <div className="muted small">{t('labels.qrContent', { url: baseUrl })}</div>
        <div className="actions">
          <button className="primary" disabled={!chosen.length || busy} onClick={downloadAll}>
            {chosen.length > 1 ? t('labels.downloadZip', { count: chosen.length }) : t('labels.downloadPng')}
          </button>
          {shareAvailable && (
            <button disabled={!chosen.length || busy} onClick={share}>
              {t('labels.share')}
            </button>
          )}
          {selected.size > 0 && <button onClick={() => setSelected(new Set())}>{t('labels.clear')}</button>}
        </div>
      </div>

      {chosen.length > 0 && (
        <div className="label-previews">
          {chosen.map((l) => (
            <LabelPreview key={l.id} loc={l} size={size} baseUrl={baseUrl} />
          ))}
        </div>
      )}

      <h3>{t('labels.locations')}</h3>
      <div className="tree">
        {ordered.map(({ loc: l, depth }) => (
          <div key={l.id} className="tree-row" style={{ paddingLeft: `${0.75 + depth * 1.25}rem` }}>
            {isStub(l) ? (
              <span className="muted">{l.name}</span>
            ) : (
              <label className="check">
                <input type="checkbox" checked={selected.has(l.id)} onChange={() => toggle(l.id)} />
                {l.name}
                {l.shortName && <span className="badge">{l.shortName}</span>}
              </label>
            )}
            {!isStub(l) && locations.some((c) => c.parentId === l.id) && (
              <button className="link small" onClick={() => withChildren(l.id)}>
                {t('labels.withChildren')}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function LabelPreview({ loc, size, baseUrl }: { loc: TreeLocation; size: SizeKey; baseUrl: string }) {
  const { t } = useTranslation();
  const src = useMemo(() => renderLabel(loc, size, baseUrl).toDataURL('image/png'), [loc, size, baseUrl]);
  const s = SIZES[size];
  // integer, pixelated zoom: every printed dot stays visible
  const zoom = window.innerWidth >= 2.2 * s.w * DOTS_PER_MM ? 2 : 1;
  return (
    <figure className="label-preview">
      <img src={src} alt={loc.name} style={{ width: s.w * DOTS_PER_MM * zoom, height: s.h * DOTS_PER_MM * zoom }} />
      <figcaption className="small muted">{labelFileName(loc, t('labels.fileFallback'))}</figcaption>
    </figure>
  );
}
