// Configuration from environment variables.

import { DEFAULT_LOCALE, isLocale, type Locale } from '@stash/shared/i18n';
import { fileURLToPath } from 'node:url';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export interface Config {
  port: number;
  host: string;
  dbPath: string;
  /** Item type catalog: bundled packs, the user's config folder, the packs to load. */
  catalog: { bundledDir: string; configDir: string | null; packs: string[] | null };
  webRoot: string;
  /** Reverse proxy IP(s)/CIDR(s) whose X-Forwarded-* headers are trusted; false: none. */
  trustProxy: string[] | false;
  /** Disable for local development over plain http. */
  secureCookie: boolean;
  logLevel: string;
  /** Language when neither the user nor the browser chooses one. */
  defaultLocale: Locale;
  /** Base URL encoded in label QR codes, e.g. https://stash.example.com (empty: the browser's origin). */
  publicUrl: string;
  /** ISO 4217 code for price fields (prices are stored in its units, to two decimals). */
  currency: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? '0.0.0.0',
    dbPath: env.STASH_DB ?? here('../../data/stash.db'),
    catalog: {
      bundledDir: here('../../config/catalog'),
      configDir: env.STASH_CONFIG_DIR || null,
      packs: env.STASH_PACKS
        ? env.STASH_PACKS.split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : null,
    },
    webRoot: env.STASH_WEB_ROOT ?? here('../../web/dist'),
    trustProxy: env.TRUST_PROXY ? env.TRUST_PROXY.split(',').map((s) => s.trim()) : false,
    secureCookie: env.COOKIE_SECURE !== 'false',
    logLevel: env.LOG_LEVEL ?? 'info',
    publicUrl: (env.PUBLIC_URL ?? '').replace(/\/$/, ''),
    defaultLocale: isLocale(env.STASH_DEFAULT_LOCALE) ? env.STASH_DEFAULT_LOCALE : DEFAULT_LOCALE,
    currency: /^[A-Z]{3}$/.test(env.STASH_CURRENCY ?? '') ? env.STASH_CURRENCY! : 'EUR',
  };
}
