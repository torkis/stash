// Label PNGs for thermal label printers (Niimbot D110: 203 dpi = 8 dots/mm).
// QR code on the left (the location's short URL), the short name large on the
// right, the number below. Every dot is pure black or white, as the thermal
// head prints. Size, resolution and a few details come from a LabelSpec.

import qrcode from 'qrcode-generator';
import { zipSync } from 'fflate';
// The label font ships with the app, so every device renders the same image.
// Latin and Latin Extended (ő, ű) subsets only.
import '@fontsource/roboto-condensed/latin-500.css';
import '@fontsource/roboto-condensed/latin-700.css';
import '@fontsource/roboto-condensed/latin-ext-500.css';
import '@fontsource/roboto-condensed/latin-ext-700.css';

export interface LabelPreset {
  /** Width and height in mm, as the roll is labelled. */
  w: number;
  h: number;
  dpi: number;
}

/**
 * Common label rolls, grouped by printer family. A preset sets the size and
 * the resolution; every (w, h, dpi) appears once, so the selected preset can
 * be found again from the settings.
 */
export const PRESET_GROUPS: { printer: string; presets: LabelPreset[] }[] = [
  {
    printer: 'Niimbot D11 / D110 / D101, Phomemo D30',
    presets: [
      { w: 30, h: 12, dpi: 203 },
      { w: 40, h: 12, dpi: 203 },
      { w: 30, h: 15, dpi: 203 },
    ],
  },
  {
    printer: 'Niimbot B1 / B21 / B3S',
    presets: [
      { w: 30, h: 20, dpi: 203 },
      { w: 40, h: 30, dpi: 203 },
      { w: 50, h: 30, dpi: 203 },
    ],
  },
  {
    printer: 'Brother QL (DK)',
    presets: [
      { w: 54, h: 17, dpi: 300 },
      { w: 62, h: 29, dpi: 300 },
      { w: 90, h: 29, dpi: 300 },
    ],
  },
  {
    printer: 'Dymo LabelWriter',
    presets: [
      { w: 51, h: 19, dpi: 300 },
      { w: 54, h: 25, dpi: 300 },
      { w: 89, h: 36, dpi: 300 },
    ],
  },
  {
    printer: 'Zebra (203 dpi)',
    presets: [
      { w: 50, h: 25, dpi: 203 },
      { w: 57, h: 32, dpi: 203 },
    ],
  },
];

export const presetKey = (p: LabelPreset) => `${p.w}x${p.h}@${p.dpi}`;
const PRESETS = new Map(PRESET_GROUPS.flatMap((g) => g.presets).map((p) => [presetKey(p), p]));
export const findPreset = (key: string): LabelPreset | undefined => PRESETS.get(key);

export interface LabelSpec {
  /** Width and height in mm. */
  w: number;
  h: number;
  /** Printer resolution. */
  dpi: number;
  /** Quiet zone around the QR code, in modules. */
  quiet: number;
  /** Grey dots darker than this (0–255) print black; higher keeps thin strokes. */
  threshold: number;
  /** Margin at the right edge, in mm. */
  margin: number;
  /** The location number below the name. */
  number: boolean;
}

export const DEFAULT_SPEC: LabelSpec = { w: 40, h: 12, dpi: 203, quiet: 2, threshold: 190, margin: 1, number: true };
export const DPI_OPTIONS = [203, 300];
/** Allowed ranges of the numeric settings. */
export const LIMITS = {
  w: [10, 100],
  h: [8, 50],
  quiet: [0, 4],
  threshold: [100, 240],
  margin: [0, 5],
} as const satisfies Partial<Record<keyof LabelSpec, readonly [number, number]>>;

const clamp = (v: unknown, [lo, hi]: readonly [number, number], fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

/** A complete, valid spec from anything (e.g. saved settings). */
export function normalizeSpec(raw: unknown): LabelSpec {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof LabelSpec, unknown>>;
  const d = DEFAULT_SPEC;
  return {
    w: clamp(r.w, LIMITS.w, d.w),
    h: clamp(r.h, LIMITS.h, d.h),
    dpi: DPI_OPTIONS.includes(Number(r.dpi)) ? Number(r.dpi) : d.dpi,
    quiet: Math.round(clamp(r.quiet, LIMITS.quiet, d.quiet)),
    threshold: Math.round(clamp(r.threshold, LIMITS.threshold, d.threshold)),
    margin: clamp(r.margin, LIMITS.margin, d.margin),
    number: typeof r.number === 'boolean' ? r.number : d.number,
  };
}

export const dotsPerMm = (spec: LabelSpec) => spec.dpi / 25.4;

/** Image size in dots and the QR module size for a spec. */
export function labelGeometry(spec: LabelSpec, baseUrl: string, sampleId = 9999) {
  const dpmm = dotsPerMm(spec);
  const W = Math.round(spec.w * dpmm);
  const H = Math.round(spec.h * dpmm);
  const n = qrMatrix(locationUrl(baseUrl, sampleId)).n;
  const mod = Math.floor(H / (n + 2 * spec.quiet));
  return { W, H, modules: n, mod, qrMm: (n * mod) / dpmm };
}

export interface LabelLocation {
  id: number;
  name: string;
  shortName?: string | null;
}

export const LABEL_FONT = '"Roboto Condensed", sans-serif';

/** Loads the font files; the canvas uses the font only once they are loaded. */
export function loadLabelFont(): Promise<unknown> {
  const sample = 'AaÁáŐőŰű0123#';
  return Promise.all([
    document.fonts.load('700 40px "Roboto Condensed"', sample),
    document.fonts.load('500 16px "Roboto Condensed"', sample),
  ]);
}

export function locationUrl(baseUrl: string, id: number): string {
  return `${baseUrl.replace(/\/$/, '')}/${id}`;
}

function qrMatrix(text: string) {
  const q = qrcode(0, 'L');
  q.addData(text, 'Byte');
  q.make();
  return { n: q.getModuleCount(), dark: (r: number, c: number) => q.isDark(r, c) };
}

/** Largest font size (down to minSize) at which `text` fits `maxWidth`. */
function fitFont(
  ctx: CanvasRenderingContext2D,
  text: string,
  weight: number,
  font: string,
  maxWidth: number,
  maxSize: number,
  minSize: number,
): number {
  for (let size = maxSize; size > minSize; size--) {
    ctx.font = `${weight} ${size}px ${font}`;
    if (ctx.measureText(text).width <= maxWidth) return size;
  }
  ctx.font = `${weight} ${minSize}px ${font}`;
  return minSize;
}

function truncate(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > maxWidth) s = s.slice(0, -1);
  return `${s}…`;
}

/** Renders one label. Call `await loadLabelFont()` first. */
export function renderLabel(loc: LabelLocation, spec: LabelSpec, baseUrl: string, font = LABEL_FONT): HTMLCanvasElement {
  const dpmm = dotsPerMm(spec);
  const W = Math.round(spec.w * dpmm);
  const H = Math.round(spec.h * dpmm);
  const QUIET = spec.quiet;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H);

  // QR: whole dots per module, centered vertically
  const { n, dark } = qrMatrix(locationUrl(baseUrl, loc.id));
  const mod = Math.max(1, Math.floor(H / (n + 2 * QUIET)));
  const qrSize = (n + 2 * QUIET) * mod;
  const qy = Math.floor((H - qrSize) / 2);
  ctx.fillStyle = '#000';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (dark(r, c)) ctx.fillRect((QUIET + c) * mod, qy + (QUIET + r) * mod, mod, mod);
    }
  }

  // text next to the QR code: the short name (or name) large, one or more
  // lines (a line break in the name splits it), the number below
  // sizes below were tuned at 8 dots/mm; scale them with the resolution
  const k = dpmm / 8;
  const x = qrSize + Math.round(2 * k);
  const maxW = W - x - Math.round(spec.margin * dpmm);
  const lines = (loc.shortName || loc.name).split('\n');
  const small = spec.number ? Math.max(Math.round(13 * k), Math.round(H * 0.17)) : 0;
  const gap = spec.number ? Math.round(8 * k) : 0;
  const detail = `#${loc.id}`;

  // cap height ~0.78 of the font size; lines 0.22 apart; `gap` dots above the
  // small line; at least 0.5 mm free at the top and the bottom
  const CAP = 0.78;
  const LEAD = 0.22;
  const lineCount = lines.length;
  const byHeight = Math.floor((H - dpmm - gap - small * CAP) / (lineCount * CAP + (lineCount - 1) * LEAD));
  ctx.textBaseline = 'alphabetic';
  const bigSize = Math.min(
    ...lines.map((l) =>
      fitFont(ctx, l, 700, font, maxW, Math.min(Math.round(H * (spec.number ? 0.5 : 0.7)), byHeight), Math.round(12 * k)),
    ),
  );

  // vertically centered: large lines + small line
  const total = bigSize * (lineCount * CAP + (lineCount - 1) * LEAD) + gap + small * CAP;
  let y = Math.round((H - total) / 2 + bigSize * CAP);
  ctx.font = `700 ${bigSize}px ${font}`;
  for (const [i, l] of lines.entries()) {
    if (i) y += Math.round(bigSize * (CAP + LEAD));
    ctx.fillText(truncate(ctx, l, maxW), x, y);
  }
  if (spec.number) {
    y += gap + Math.round(small * CAP);
    ctx.font = `500 ${small}px ${font}`;
    ctx.fillText(truncate(ctx, detail, maxW), x, y);
  }

  threshold(ctx, W, H, spec.threshold);
  return canvas;
}

/** Anti-aliased grey dots -> black/white. */
function threshold(ctx: CanvasRenderingContext2D, W: number, H: number, limit: number): void {
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = d[i]! * 0.299 + d[i + 1]! * 0.587 + d[i + 2]! * 0.114 < limit ? 0 : 255;
    d[i] = d[i + 1] = d[i + 2] = v;
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

/** File name for a label; `fallback` is used when the name has no usable characters. */
export function labelFileName(loc: LabelLocation, fallback = 'location'): string {
  const name = (loc.shortName || loc.name).replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '');
  return `${loc.id}-${name || fallback}.png`;
}

export const canvasToBlob = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png'),
  );

export async function zipLabels(entries: Array<{ name: string; blob: Blob }>): Promise<Blob> {
  const files: Record<string, Uint8Array> = {};
  for (const { name, blob } of entries) files[name] = new Uint8Array(await blob.arrayBuffer());
  return new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' });
}

export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** On phones, the share sheet (e.g. straight into the Niimbot app), if available. */
export function canShareFiles(files: File[]): boolean {
  try {
    return Boolean(navigator.canShare?.({ files }));
  } catch {
    return false;
  }
}
