import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { FieldInfo, ItemData, TypeInfo } from '@stash/shared/model';
import type { FieldError } from '../api.ts';
import i18n, { fmtPrice } from '../i18n.ts';
import { cssToHex, swatchColor } from '../units.tsx';

export type FormValues = Record<string, string | boolean>;

/** Form inputs generated from an item type's fields. */
export default function ItemFields({
  type,
  values,
  onChange,
  errors = [],
}: {
  type: TypeInfo | undefined;
  values: FormValues;
  onChange: (values: FormValues) => void;
  errors?: FieldError[];
}) {
  const { t } = useTranslation();
  if (!type) return null;
  const errorFor = (key: string) => errors.find((e) => e.field === key)?.message;
  const set = (key: string, v: string | boolean) => onChange({ ...values, [key]: v });

  return (
    <>
      {orderFields(type.fields).map((f) => {
        const id = `f-${f.key}`;
        const label = (
          <span>
            {f.label ?? f.key}
            {f.unit && <span className="muted"> ({f.unit})</span>}
            {f.required && <span className="req"> *</span>}
          </span>
        );
        const raw = values[f.key];
        const v = typeof raw === 'string' ? raw : '';
        let input: ReactNode;
        switch (f.type) {
          case 'enum':
            input = (
              <select id={id} value={v} onChange={(e) => set(f.key, e.target.value)}>
                <option value="">—</option>
                {f.values?.map((x) => (
                  <option key={x} value={x}>
                    {f.valueLabels?.[x] ?? x}
                  </option>
                ))}
              </select>
            );
            break;
          case 'boolean':
            return (
              <label key={f.key} className="check">
                <input type="checkbox" checked={raw === true} onChange={(e) => set(f.key, e.target.checked)} />
                {label}
              </label>
            );
          case 'text':
            input = <textarea id={id} rows={3} value={v} onChange={(e) => set(f.key, e.target.value)} />;
            break;
          case 'number':
          case 'integer':
          case 'price':
            input = (
              <>
                <input
                  id={id}
                  inputMode="decimal"
                  list={f.suggestions ? `${id}-list` : undefined}
                  value={v}
                  onChange={(e) => set(f.key, e.target.value)}
                />
                {f.suggestions && (
                  <datalist id={`${id}-list`}>
                    {f.suggestions.map((x) => (
                      <option key={x} value={x} />
                    ))}
                  </datalist>
                )}
              </>
            );
            break;
          case 'si':
            input = (
              <input id={id} placeholder={t('fields.siPlaceholder')} value={v} onChange={(e) => set(f.key, e.target.value)} />
            );
            break;
          case 'color': {
            // a name or suggestion (with labels), or a colour picked as #hex
            const stored = (f.suggestions ?? []).find((x) => (f.valueLabels?.[x] ?? x) === v) ?? v;
            const css = swatchColor(stored);
            const hex = (css && cssToHex(css)) ?? '#808080';
            input = (
              <span className="color-input">
                <input
                  id={id}
                  list={f.suggestions ? `${id}-list` : undefined}
                  value={v}
                  onChange={(e) => set(f.key, e.target.value)}
                />
                <Swatch value={stored} />
                <input type="color" value={hex} onChange={(e) => set(f.key, e.target.value)} aria-label={t('fields.pickColor')} />
                {f.suggestions && (
                  <datalist id={`${id}-list`}>
                    {f.suggestions.map((x) => (
                      <option key={x} value={f.valueLabels?.[x] ?? x} />
                    ))}
                  </datalist>
                )}
              </span>
            );
            break;
          }
          case 'url':
            input = <input id={id} type="url" placeholder="https://" value={v} onChange={(e) => set(f.key, e.target.value)} />;
            break;
          default:
            input = (
              <>
                <input
                  id={id}
                  list={f.suggestions ? `${id}-list` : undefined}
                  value={v}
                  onChange={(e) => set(f.key, e.target.value)}
                />
                {f.suggestions && (
                  <datalist id={`${id}-list`}>
                    {/* labels in the UI language; the server stores a matching label as its key */}
                    {f.suggestions.map((x) => (
                      <option key={x} value={f.valueLabels?.[x] ?? x} />
                    ))}
                  </datalist>
                )}
              </>
            );
        }
        const err = errorFor(f.key);
        return (
          <label key={f.key} htmlFor={id} className={err ? 'invalid' : ''}>
            {label}
            {input}
            {err && <span className="field-error">{err}</span>}
          </label>
        );
      })}
    </>
  );
}

/** A small colour sample, if the value names a colour. */
function Swatch({ value }: { value: string }) {
  const c = swatchColor(value);
  return c ? <span className="swatch" style={{ background: c }} /> : null;
}

/** Text suggestions are keys shown as labels; numeric ones are plain numbers. */
const isText = (f: FieldInfo) => f.type === 'string' || f.type === 'text' || f.type === 'color';

/** Form order: required fields first, multi-line text last, otherwise definition order. */
export function orderFields(fields: FieldInfo[]): FieldInfo[] {
  const rank = (f: FieldInfo) => (f.required ? 0 : f.type === 'text' ? 2 : 1);
  return fields
    .map((f, i) => [f, i] as const)
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1])
    .map(([f]) => f);
}

/** Stored data -> form values (SI fields in readable form). */
export function toFormValues(type: TypeInfo | undefined, data: ItemData): FormValues {
  const out: FormValues = {};
  for (const f of type?.fields ?? []) {
    const v = data?.[f.key];
    if (v === undefined || v === null) continue;
    if (f.type === 'si') out[f.key] = formatSi(v as number, f.unit);
    else if (f.type === 'boolean') out[f.key] = Boolean(v);
    // suggestion keys are edited as their label
    else out[f.key] = (isText(f) && f.valueLabels?.[String(v)]) || String(v);
  }
  return out;
}

/** Defaults for a new item. */
export function defaultValues(type: TypeInfo | undefined): FormValues {
  const out: FormValues = {};
  for (const f of type?.fields ?? []) {
    if (f.default !== undefined) out[f.key] = f.type === 'boolean' ? Boolean(f.default) : String(f.default);
  }
  return out;
}

const PREFIX: Array<[number, string]> = [
  [9, 'G'],
  [6, 'M'],
  [3, 'k'],
  [0, ''],
  [-3, 'm'],
  [-6, 'µ'],
  [-9, 'n'],
  [-12, 'p'],
];

/** Same as the server: farads skip milli (4700µ, not 4.7m). */
export function formatSi(v: number, unit?: string): string {
  if (!v) return String(v);
  for (const [e, p] of PREFIX) {
    if (e === -3 && unit === 'F') continue;
    if (Math.abs(v) >= 10 ** e * (1 - 1e-9)) return `${Number((v / 10 ** e).toPrecision(6))}${p}`;
  }
  return `${Number((v / 1e-12).toPrecision(6))}p`;
}

/** Display value: SI with unit, enum labels, URLs as links. */
export function displayField(f: FieldInfo, v: unknown): ReactNode {
  if (v === undefined || v === null || v === '') return null;
  if (f.type === 'si') return `${formatSi(v as number, f.unit)}${f.unit ?? ''}`;
  if (f.type === 'boolean') return i18n.t(v ? 'common.yes' : 'common.no');
  if (f.type === 'price') return fmtPrice(Number(v));
  if (f.type === 'enum') return f.valueLabels?.[String(v)] ?? String(v);
  if (f.type === 'color')
    return (
      <>
        <Swatch value={String(v)} /> {f.valueLabels?.[String(v)] ?? String(v)}
      </>
    );
  if (isText(f) && f.valueLabels?.[String(v)]) return f.valueLabels[String(v)];
  if (f.type === 'url') {
    const url = String(v);
    return (
      <a href={url} target="_blank" rel="noopener noreferrer">
        {url.replace(/^https?:\/\//, '').slice(0, 48)}
      </a>
    );
  }
  return `${String(v)}${f.unit ? ` ${f.unit}` : ''}`;
}
