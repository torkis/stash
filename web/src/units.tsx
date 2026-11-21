import type { TypeInfo } from '@stash/shared/model';
import { useSession } from './session.ts';

/** The quantity unit of a type for an amount ("1 skein", "3 skeins"); '' for pieces. */
export function unitText(type: TypeInfo | undefined, n: number): string {
  const u = type?.quantityUnit;
  if (!u) return '';
  return Math.abs(n) === 1 ? u.one : u.other;
}

/** The unit after a quantity, if the item's type has one. */
export function Unit({ type, n }: { type: string; n: number }) {
  const { typeMap } = useSession();
  const text = unitText(typeMap[type], n);
  return text ? <span className="unit"> {text}</span> : null;
}

/** #rrggbb of a CSS colour (for the colour picker); null if the browser cannot tell. */
export function cssToHex(css: string): string | null {
  if (/^#[0-9a-f]{6}$/i.test(css)) return css.toLowerCase();
  const ctx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  if (!ctx) return null;
  ctx.fillStyle = css;
  return /^#[0-9a-f]{6}$/i.test(ctx.fillStyle) ? ctx.fillStyle : null;
}

/** A CSS colour for a colour field value: #hex, a CSS name, or a key such as dark_green; null if none. */
export function swatchColor(v: string): string | null {
  if (v === 'multicolor') return 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)';
  const css = v.startsWith('#') ? v : v.replace(/_/g, '');
  return typeof CSS !== 'undefined' && CSS.supports('color', css) ? css : null;
}
