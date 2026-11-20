import { Type } from 'typebox';
import type { FastifyRequest } from 'fastify';
import type { App, RouteContext } from '../app.ts';
import { forbidden } from '../errors.ts';
import { createToken, deleteToken, listTokens } from '../domain/tokens.ts';
import { IdParams } from './schemas.ts';

/** Tokens are managed from the browser only: a token cannot mint or revoke tokens. */
function requireSession(req: FastifyRequest): void {
  if (req.viaToken) throw forbidden('auth.sessionOnly');
}

export function tokenRoutes(app: App, { services: s }: RouteContext): void {
  app.get('/tokens', async (req) => {
    requireSession(req);
    return listTokens(s.db, req.user.id);
  });

  app.post(
    '/tokens',
    { schema: { body: Type.Object({ name: Type.String({ maxLength: 100 }), write: Type.Optional(Type.Boolean()) }) } },
    async (req) => {
      requireSession(req);
      return createToken(s.db, req.user.id, req.body);
    },
  );

  app.delete('/tokens/:id', { schema: { params: IdParams } }, async (req) => {
    requireSession(req);
    deleteToken(s.db, req.user.id, req.params.id);
    return { ok: true };
  });
}
