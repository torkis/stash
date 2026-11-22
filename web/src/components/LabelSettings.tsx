import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { storage } from '../hooks.ts';
import {
  DEFAULT_SPEC,
  DPI_OPTIONS,
  LIMITS,
  PRESET_GROUPS,
  canvasToBlob,
  download,
  findPreset,
  labelFileName,
  labelGeometry,
  normalizeSpec,
  presetKey,
  renderLabel,
  type LabelLocation,
  type LabelSpec,
} from '../labels.ts';

const SPEC_KEY = 'stash:labelSpec';
const OLD_SIZE_KEY = 'stash:labelSize'; // before label settings: only a preset key

/** The label settings saved in this browser (with the older size-only setting as a start). */
export function loadSpec(): LabelSpec {
  try {
    const saved = storage.get(SPEC_KEY);
    if (saved) return normalizeSpec(JSON.parse(saved));
  } catch {
    /* defaults */
  }
  const old = storage.get(OLD_SIZE_KEY)?.match(/^(\d+)x(\d+)$/); // e.g. "30x15"
  return normalizeSpec(old ? { ...DEFAULT_SPEC, w: Number(old[1]), h: Number(old[2]) } : DEFAULT_SPEC);
}

export function saveSpec(spec: LabelSpec): void {
  storage.set(SPEC_KEY, JSON.stringify(spec));
}

const presetOf = (spec: LabelSpec) => {
  const key = presetKey(spec);
  return findPreset(key) ? key : 'custom';
};

/**
 * Label size and print settings with a live sample label, so they can be
 * tried with a test print before printing real labels.
 */
export default function LabelSettings({
  spec,
  onChange,
  baseUrl,
}: {
  spec: LabelSpec;
  onChange: (spec: LabelSpec) => void;
  baseUrl: string;
}) {
  const { t } = useTranslation();
  const [sampleText, setSampleText] = useState('ALK\\n0603');
  const [custom, setCustom] = useState(() => presetOf(spec) === 'custom');
  const preset = custom ? 'custom' : presetOf(spec);
  const set = (patch: Partial<LabelSpec>) => onChange(normalizeSpec({ ...spec, ...patch }));
  const num = (key: keyof typeof LIMITS) => ({
    value: spec[key],
    limits: LIMITS[key],
    onValue: (v: number) => set({ [key]: v }),
  });

  const sample: LabelLocation = useMemo(
    () => ({ id: 1234, name: sampleText.replace(/\\n/g, '\n').trim() || t('labels.sampleName') }),
    [sampleText, t],
  );
  const geo = labelGeometry(spec, baseUrl, sample.id);

  const downloadSample = async () => {
    const blob = await canvasToBlob(renderLabel(sample, spec, baseUrl));
    download(blob, labelFileName({ ...sample, name: `${t('labels.sampleFile')}-${spec.w}x${spec.h}` }));
  };

  return (
    <div className="card form label-settings">
      <label>
        {t('labels.size')}
        <select
          value={preset}
          onChange={(e) => {
            const k = e.target.value;
            setCustom(k === 'custom');
            const p = findPreset(k);
            if (p) set(p);
          }}
        >
          {PRESET_GROUPS.map((g) => (
            <optgroup key={g.printer} label={g.printer}>
              {g.presets.map((p) => (
                <option key={presetKey(p)} value={presetKey(p)}>
                  {p.w} × {p.h} mm · {p.dpi} dpi
                </option>
              ))}
            </optgroup>
          ))}
          <option value="custom">{t('labels.custom')}</option>
        </select>
      </label>
      {preset === 'custom' && (
        <div className="row-fields">
          <label>
            {t('labels.width')}
            <NumberInput step={1} {...num('w')} />
          </label>
          <label>
            {t('labels.height')}
            <NumberInput step={1} {...num('h')} />
          </label>
        </div>
      )}

      <details>
        <summary>{t('labels.advanced')}</summary>
        <div className="row-fields">
          <label>
            {t('labels.dpi')}
            <select value={spec.dpi} onChange={(e) => set({ dpi: Number(e.target.value) })}>
              {DPI_OPTIONS.map((d) => (
                <option key={d} value={d}>
                  {d} dpi
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('labels.quiet')}
            <NumberInput step={1} {...num('quiet')} />
          </label>
          <label>
            {t('labels.margin')}
            <NumberInput step={0.5} {...num('margin')} />
          </label>
        </div>
        <label>
          {t('labels.threshold', { value: spec.threshold })}
          <input
            type="range"
            step="5"
            min={LIMITS.threshold[0]}
            max={LIMITS.threshold[1]}
            value={spec.threshold}
            onChange={(e) => set({ threshold: Number(e.target.value) })}
          />
        </label>
        <label className="check">
          <input type="checkbox" checked={spec.number} onChange={(e) => set({ number: e.target.checked })} />
          {t('labels.showNumber')}
        </label>
        <button type="button" className="link small" onClick={() => (setCustom(false), onChange(DEFAULT_SPEC))}>
          {t('labels.reset')}
        </button>
      </details>

      <div className="small muted">
        {t('labels.geometry', { w: geo.W, h: geo.H, mod: geo.mod, qr: geo.qrMm.toFixed(1) })}
        {geo.mod < 2 && <span className="error"> · {t('labels.qrTooSmall')}</span>}
      </div>

      <label>
        {t('labels.sampleText')}
        <input value={sampleText} onChange={(e) => setSampleText(e.target.value)} />
      </label>
      <LabelImage loc={sample} spec={spec} baseUrl={baseUrl} />
      <div className="actions">
        <button type="button" onClick={() => void downloadSample()}>
          {t('labels.downloadSample')}
        </button>
      </div>
    </div>
  );
}

/** A label image at whole-dot zoom where it fits (every printed dot stays visible). */
export function LabelImage({ loc, spec, baseUrl }: { loc: LabelLocation; spec: LabelSpec; baseUrl: string }) {
  const canvas = useMemo(() => renderLabel(loc, spec, baseUrl), [loc, spec, baseUrl]);
  const zoom = window.innerWidth >= 2.2 * canvas.width ? 2 : 1;
  return (
    <img
      className="label-image"
      src={canvas.toDataURL('image/png')}
      alt={loc.name}
      style={{ width: canvas.width * zoom, aspectRatio: `${canvas.width} / ${canvas.height}` }}
    />
  );
}

/**
 * A number field that keeps what is being typed (e.g. "3" on the way to "30")
 * and passes on only values within the limits; leaving it shows the value in use.
 */
function NumberInput({
  value,
  limits: [min, max],
  step,
  onValue,
}: {
  value: number;
  limits: readonly [number, number];
  step: number;
  onValue: (v: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  return (
    <input
      type="number"
      inputMode={Number.isInteger(step) ? 'numeric' : 'decimal'}
      min={min}
      max={max}
      step={step}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        const v = Number(e.target.value);
        if (e.target.value !== '' && v >= min && v <= max) onValue(v);
      }}
      onBlur={() => setDraft(String(value))}
    />
  );
}
