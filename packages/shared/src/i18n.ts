// Localization shared by the server and the web client.
//
// Catalogs: src/locales/<locale>.json, one object per namespace:
//   server: texts produced by the API (errors, import reports)
//   web:    the user interface
// Keys are identical in every locale (enforced by test/i18n.test.ts).
// Interpolation: {{name}}; plurals: key_one / key_other.

import i18next, { type i18n as I18n, type TFunction } from 'i18next';
import hu from './locales/hu.json' with { type: 'json' };
import en from './locales/en.json' with { type: 'json' };

export const LOCALES = ['hu', 'en'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'hu';

export const LOCALE_NAMES: Record<Locale, string> = { hu: 'Magyar', en: 'English' };

export const resources = { hu, en } as const;
export type Namespace = keyof typeof hu;

export const isLocale = (v: unknown): v is Locale => typeof v === 'string' && (LOCALES as readonly string[]).includes(v);

/** Best supported locale for an Accept-Language header or navigator.languages. */
export function negotiateLocale(
  accepted: string | readonly string[] | null | undefined,
  fallback: Locale = DEFAULT_LOCALE,
): Locale {
  const list = typeof accepted === 'string' ? accepted.split(',') : (accepted ?? []);
  const ranked = list
    .map((part, i) => {
      const [tag = '', ...rest] = part.trim().split(';');
      const q = Number(rest.find((p) => p.trim().startsWith('q='))?.split('=')[1] ?? 1);
      return { lang: tag.toLowerCase().split('-')[0], q: Number.isNaN(q) ? 0 : q, i };
    })
    .filter((x) => x.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i);
  return ranked.map((x) => x.lang).find(isLocale) ?? fallback;
}

/** A synchronously initialized i18next instance with every catalog loaded. */
export function createI18n(lng: Locale = DEFAULT_LOCALE, defaultNS: Namespace = 'web'): I18n {
  const instance = i18next.createInstance();
  void instance.init({
    lng,
    fallbackLng: DEFAULT_LOCALE,
    supportedLngs: [...LOCALES],
    resources,
    ns: Object.keys(hu),
    defaultNS,
    initAsync: false,
    interpolation: { escapeValue: false },
    returnNull: false,
  });
  return instance;
}

export type { I18n, TFunction };

/** A label given as plain text or per locale ({ hu: …, en: … }). */
export type LocalizedText = string | Partial<Record<Locale, string>>;

export function localize(text: LocalizedText | undefined, locale: Locale): string | undefined {
  if (text === undefined || typeof text === 'string') return text;
  return text[locale] ?? text[DEFAULT_LOCALE] ?? Object.values(text)[0];
}
