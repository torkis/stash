// UI localization: the shared catalogs (packages/shared/src/locales) with
// react-i18next. The language is the user's choice, else the browser's.

import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { DEFAULT_LOCALE, LOCALES, negotiateLocale, resources, isLocale, type Locale } from '@stash/shared/i18n';

void i18next.use(initReactI18next).init({
  resources,
  lng: negotiateLocale(navigator.languages),
  fallbackLng: DEFAULT_LOCALE,
  supportedLngs: [...LOCALES],
  ns: ['web', 'server'],
  defaultNS: 'web',
  initAsync: false,
  interpolation: { escapeValue: false }, // React escapes
});
document.documentElement.lang = i18next.language;

/** Switches the UI language (null: back to the browser's). */
export function applyLocale(locale: Locale | null | undefined): Locale {
  const lang = isLocale(locale) ? locale : negotiateLocale(navigator.languages);
  if (i18next.language !== lang) void i18next.changeLanguage(lang);
  document.documentElement.lang = lang;
  return lang;
}

export const currentLocale = (): Locale => (isLocale(i18next.language) ? i18next.language : DEFAULT_LOCALE);

/** Date and time in the UI language. */
export const fmtDate = (s: string) =>
  new Date(s).toLocaleString(currentLocale(), {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

/** A calendar date (YYYY-MM-DD) in the UI language. */
export const fmtDay = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString(currentLocale(), { year: 'numeric', month: '2-digit', day: '2-digit' });

/** True for the last day of a month: an expiry given as a month alone is stored that way. */
export const isMonthEnd = (d: string) =>
  new Date(`${d}T12:00:00Z`).getUTCDate() === new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)).getUTCDate();

/** An expiry date: month-end dates as year and month ("best before 2028-07"), others as a day. */
export const fmtExpiry = (d: string) =>
  isMonthEnd(d)
    ? new Date(`${d}T12:00:00`).toLocaleDateString(currentLocale(), { year: 'numeric', month: '2-digit' })
    : fmtDay(d);

let currency = 'EUR';
/** Currency of price fields, from the server configuration (STASH_CURRENCY). */
export const setCurrency = (code: string | undefined) => {
  if (code) currency = code;
};

/** Prices are stored in units of the configured currency, to two decimals; whole amounts are shown without them. */
export const fmtPrice = (v: number) =>
  new Intl.NumberFormat(currentLocale(), {
    style: 'currency',
    currency,
    minimumFractionDigits: Number.isInteger(v) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(v);

export default i18next;
