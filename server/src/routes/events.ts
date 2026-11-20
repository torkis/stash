import { Type } from 'typebox';
import type { App, RouteContext } from '../app.ts';
import { IdParams, Nullable } from './schemas.ts';

const EventBody = Type.Object({
  name: Type.Optional(Type.String({ maxLength: 200 })),
  note: Type.Optional(Nullable(Type.String({ maxLength: 2000 }))),
});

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

  app.post('/events', { schema: { body: EventBody } }, async (req) => s.stock.createEvent(req.user, req.body));

  app.get('/events/:id', { schema: { params: IdParams } }, async (req) => s.stock.getEvent(req.user, req.params.id));

  app.patch('/events/:id', { schema: { params: IdParams, body: EventBody } }, async (req) =>
    s.stock.updateEvent(req.user, req.params.id, req.body),
  );

  app.post('/events/:id/revert', { schema: { params: IdParams } }, async (req) => s.stock.revertEvent(req.user, req.params.id));

  app.delete('/events/:id', { schema: { params: IdParams } }, async (req) => {
    s.stock.deleteEvent(req.user, req.params.id);
    return { ok: true };
  });
}
