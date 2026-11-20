import { Type } from 'typebox';
import type { App, RouteContext } from '../app.ts';
import { IdParams, Nullable } from './schemas.ts';

const Entry = {
  itemId: Type.Optional(Nullable(Type.Integer())),
  text: Type.Optional(Nullable(Type.String({ maxLength: 300 }))),
  quantity: Type.Optional(Type.Union([Type.Integer({ minimum: 1 }), Type.String()])),
  supplier: Type.Optional(Nullable(Type.String({ maxLength: 100 }))),
  note: Type.Optional(Nullable(Type.String({ maxLength: 1000 }))),
  source: Type.Optional(Nullable(Type.String({ maxLength: 200 }))),
};

export function shoppingRoutes(app: App, { services: s }: RouteContext): void {
  app.get('/shopping', async (req) => s.shopping.list(req.user));

  app.post('/shopping', { schema: { body: Type.Object(Entry) } }, async (req) => s.shopping.add(req.user, req.body));

  app.patch(
    '/shopping/:id',
    { schema: { params: IdParams, body: Type.Object({ ...Entry, done: Type.Optional(Type.Boolean()) }) } },
    async (req) => s.shopping.update(req.user, req.params.id, req.body),
  );

  app.delete('/shopping/:id', { schema: { params: IdParams } }, async (req) => {
    s.shopping.remove(req.user, req.params.id);
    return { ok: true };
  });

  app.post('/shopping/clear-done', async (req) => ({ removed: s.shopping.clearDone(req.user) }));

  app.get('/export/shopping.csv', async (req, reply) => {
    const stamp = new Date().toISOString().slice(0, 10);
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="stash-shopping-${stamp}.csv"`)
      .send(s.shopping.exportCsv(req.user));
  });
}
