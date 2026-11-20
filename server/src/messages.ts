// User-facing texts produced by the server, from the shared "server"
// namespace (packages/shared/src/locales). Codes are stable; texts are
// rendered in the language of the request.

import { createI18n, DEFAULT_LOCALE, type Locale } from '@stash/shared/i18n';

export type Params = Record<string, string | number | null | undefined>;

const i18n = createI18n(DEFAULT_LOCALE, 'server');

/** Renders a message. Empty parameters show as "—". Unknown codes fall back to the code itself. */
export function message(code: string, params: Params = {}, locale: Locale = DEFAULT_LOCALE): string {
  const values: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(params)) values[k] = v === undefined || v === null || v === '' ? '—' : v;
  return i18n.t(code, { ...values, lng: locale, ns: 'server', defaultValue: code });
}

export function hasMessage(code: string): boolean {
  return i18n.exists(code, { ns: 'server' });
}

/** A message renderer bound to one language. */
export type Translate = (code: string, params?: Params) => string;
export const translator =
  (locale: Locale): Translate =>
  (code, params) =>
    message(code, params, locale);
