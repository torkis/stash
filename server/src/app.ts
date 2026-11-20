// Fastify application: API routes, error mapping and the built web client.

import Fastify, { type FastifyBaseLogger, type FastifyInstance, type RawServerDefault } from 'fastify';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import type { Actor } from '@stash/shared/model';
import { DEFAULT_LOCALE, negotiateLocale, type Locale } from '@stash/shared/i18n';
import { AppError } from './errors.ts';
import { message, type Params } from './messages.ts';
import { sessionUser, SESSION_COOKIE } from './domain/users.ts';
import { tokenUser } from './domain/tokens.ts';
import type { Services } from './services.ts';
import type { Config } from './config.ts';
import { authRoutes } from './routes/auth.ts';
import { userRoutes } from './routes/users.ts';
import { catalogRoutes } from './routes/catalog.ts';
import { locationRoutes } from './routes/locations.ts';
import { itemRoutes } from './routes/items.ts';
import { eventRoutes } from './routes/events.ts';
import { overviewRoutes } from './routes/overview.ts';
import { tokenRoutes } from './routes/tokens.ts';
import { bomRoutes } from './routes/bom.ts';
import { mcpRoutes } from './routes/mcp.ts';
import { shoppingRoutes } from './routes/shopping.ts';
import { transferRoutes } from './routes/transfer.ts';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by the auth hook for every /api route except login. */
    user: Actor;
    /** Response language: the user's preference, else Accept-Language, else the default. */
    locale: Locale;
    /** Authenticated with an API token (not the browser session). */
    viaToken?: boolean;
    /** false for a read-only API token. */
    canWrite?: boolean;
  }
}

export type App = FastifyInstance<RawServerDefault, IncomingMessage, ServerResponse, FastifyBaseLogger, TypeBoxTypeProvider>;

export type AppConfig = Partial<
  Pick<Config, 'trustProxy' | 'webRoot' | 'secureCookie' | 'publicUrl' | 'defaultLocale' | 'currency'>
> & {
  logger?: boolean | { level: string };
};

const PUBLIC_ROUTES = new Set(['/api/auth/login']);

export function buildApp(services: Services, config: AppConfig = {}): App {
  const app = Fastify({
    logger: config.logger ?? false,
    trustProxy: config.trustProxy ?? false,
    bodyLimit: 20 * 1024 * 1024, // CSV import
  }).withTypeProvider<TypeBoxTypeProvider>();

  app.register(cookie);

  const defaultLocale = config.defaultLocale ?? DEFAULT_LOCALE;
  const browserLocale = (headers: Record<string, unknown>) =>
    negotiateLocale(headers['accept-language'] as string | undefined, defaultLocale);
  const errorBody = (locale: Locale, code: string, params?: Params) => ({
    error: { code, message: message(code, params, locale), params },
  });

  app.setErrorHandler((err, req, reply) => {
    const locale = req.locale ?? browserLocale(req.headers);
    if (err instanceof AppError) return reply.code(err.status).send(err.toBody(locale));
    const e = err as { validation?: unknown; statusCode?: number; message: string };
    if (e.validation || (e.statusCode && e.statusCode < 500)) {
      return reply.code(e.statusCode ?? 400).send(errorBody(locale, 'common.badRequest', { detail: e.message }));
    }
    req.log.error(err);
    return reply.code(500).send(errorBody(locale, 'common.internal'));
  });

  app.addHook('onRequest', async (req) => {
    req.locale = browserLocale(req.headers);
  });

  app.addHook('preHandler', async (req, reply) => {
    const path = req.url.split('?')[0]!;
    if (!path.startsWith('/api/') || PUBLIC_ROUTES.has(path)) return;
    const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
    let user = bearer ? null : sessionUser(services.db, req.cookies[SESSION_COOKIE]);
    if (bearer) {
      const t = tokenUser(services.db, bearer);
      if (!t) return reply.code(401).send(errorBody(req.locale, 'auth.badToken'));
      // the MCP endpoint is always POST; its tools check write access themselves
      if (!t.write && req.method !== 'GET' && req.method !== 'HEAD' && path !== '/api/mcp')
        return reply.code(403).send(errorBody(t.user.locale ?? req.locale, 'auth.readOnlyToken'));
      user = t.user;
      req.viaToken = true;
      req.canWrite = t.write;
    }
    if (!user) return reply.code(401).send(errorBody(req.locale, 'auth.notLoggedIn'));
    req.locale = user.locale ?? req.locale;
    req.user = { ...user, lang: req.locale };
  });

  const ctx = { services, config };
  app.register(
    async (api) => {
      authRoutes(api as App, ctx);
      userRoutes(api as App, ctx);
      catalogRoutes(api as App, ctx);
      locationRoutes(api as App, ctx);
      itemRoutes(api as App, ctx);
      eventRoutes(api as App, ctx);
      overviewRoutes(api as App, ctx);
      tokenRoutes(api as App, ctx);
      bomRoutes(api as App, ctx);
      mcpRoutes(api as App, ctx);
      shoppingRoutes(api as App, ctx);
      transferRoutes(api as App, ctx);
      api.all('/*', async (req, reply) => reply.code(404).send(errorBody(req.locale, 'common.notFound')));
    },
    { prefix: '/api' },
  );

  if (config.webRoot && existsSync(config.webRoot)) {
    app.register(fastifyStatic, {
      root: config.webRoot,
      // hashed asset file names never change
      setHeaders: (reply, path) => {
        if (path.includes('/assets/')) reply.header('Cache-Control', 'public, max-age=31536000, immutable');
      },
    });
    // SPA: any other path (e.g. /123 from a QR code) serves index.html;
    // a missing file (with an extension) is a 404.
    app.setNotFoundHandler((req, reply) => {
      if (req.method !== 'GET' || /\.\w+$/.test(req.url.split('?')[0]!)) {
        return reply.code(404).send(errorBody(req.locale, 'common.notFound'));
      }
      reply.header('Cache-Control', 'no-cache');
      return reply.sendFile('index.html');
    });
  }

  return app;
}

export interface RouteContext {
  services: Services;
  config: AppConfig;
}
