// Configuration from environment variables.

import { existsSync } from 'node:fs';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@stash/shared/i18n';
import { fileURLToPath } from 'node:url';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export interface Config {
  port: number;
  host: string;
  dbPath: string;
  typesPath: string;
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
  /** ISO 4217 code for price fields (prices are stored as whole units). */
  currency: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? '0.0.0.0',
    dbPath: env.STASH_DB ?? here('../../data/stash.db'),
    typesPath: typesPath(env.STASH_TYPES),
    webRoot: env.STASH_WEB_ROOT ?? here('../../web/dist'),
    trustProxy: env.TRUST_PROXY ? env.TRUST_PROXY.split(',').map((s) => s.trim()) : false,
    secureCookie: env.COOKIE_SECURE !== 'false',
    logLevel: env.LOG_LEVEL ?? 'info',
    publicUrl: (env.PUBLIC_URL ?? '').replace(/\/$/, ''),
    defaultLocale: isLocale(env.STASH_DEFAULT_LOCALE) ? env.STASH_DEFAULT_LOCALE : DEFAULT_LOCALE,
    currency: /^[A-Z]{3}$/.test(env.STASH_CURRENCY ?? '') ? env.STASH_CURRENCY! : 'HUF',
  };
}

// Falls back to the bundled catalog if the configured (mounted) one is missing.
// Labels are read from types.properties next to the chosen types.yaml.
function typesPath(configured: string | undefined): string {
  const bundled = here('../../config/types.yaml');
  if (configured && existsSync(configured)) return configured;
  if (configured) console.warn(`${configured} not found, using the bundled catalog: ${bundled}`);
  return bundled;
}
