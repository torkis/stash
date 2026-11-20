import { Type } from 'typebox';
import type { App, RouteContext } from '../app.ts';
import { IdParams } from './schemas.ts';

export function eventRoutes(app: App, { services: s }: RouteContext): void {
  app.get(
    '/events',
    {
      schema: {
        querystring: Type.Object({ q: Type.Optional(Type.String()), limit: Type.Optional(Type.Integer({ minimum: 1 })) }),
      },
    },
    async (req) => s.stock.events(req.user, req.query),
  );

  app.get('/events/:id', { schema: { params: IdParams } }, async (req) => s.stock.getEvent(req.user, req.params.id));
}
