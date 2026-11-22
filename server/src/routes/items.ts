import { Type } from 'typebox';
import type { App, RouteContext } from '../app.ts';
import { IdParams, ItemData, LooseInt, Nullable } from './schemas.ts';

const SearchQuery = Type.Object({
  q: Type.Optional(Type.String()),
  type: Type.Optional(Type.String()),
  low: Type.Optional(Type.String()),
  limit: Type.Optional(Type.Integer({ minimum: 1 })),
});

export function itemRoutes(app: App, { services: s }: RouteContext): void {
  app.get('/items', { schema: { querystring: SearchQuery } }, async (req) => {
    const { q, type, low, limit } = req.query;
    return s.items.search(req.user, { q, type, low: low === '1' || low === 'true', limit });
  });

  app.get('/items/:id', { schema: { params: IdParams } }, async (req) => s.items.get(req.user, req.params.id));

  app.post(
    '/items',
    {
      schema: {
        body: Type.Object({
          type: Type.String(),
          locationId: Type.Integer(),
          data: Type.Optional(ItemData),
          quantity: Type.Optional(LooseInt),
          minStock: Type.Optional(LooseInt),
          note: Type.Optional(Nullable(Type.String())),
          expires: Type.Optional(Nullable(Type.String())),
        }),
      },
    },
    async (req) => s.items.create(req.user, req.body),
  );

  app.patch(
    '/items/:id',
    {
      schema: {
        params: IdParams,
        body: Type.Object({
          type: Type.Optional(Type.String()),
          data: Type.Optional(ItemData),
          minStock: Type.Optional(LooseInt),
        }),
      },
    },
    async (req) => s.items.update(req.user, req.params.id, req.body),
  );

  app.delete('/items/:id', { schema: { params: IdParams } }, async (req) => {
    s.items.remove(req.user, req.params.id);
    return { ok: true };
  });

  app.post(
    '/items/:id/stock',
    {
      schema: {
        params: IdParams,
        body: Type.Object({
          delta: Type.Optional(LooseInt),
          set: Type.Optional(LooseInt),
          note: Type.Optional(Nullable(Type.String())),
          event: Type.Optional(Nullable(Type.String())),
          eventId: Type.Optional(Nullable(Type.Integer())),
          expires: Type.Optional(Nullable(Type.String())),
        }),
      },
    },
    async (req) => s.stock.change(req.user, req.params.id, { ...req.body, delta: req.body.delta ?? undefined }),
  );

  app.post(
    '/items/:id/move',
    {
      schema: {
        params: IdParams,
        body: Type.Object({ locationId: Type.Integer(), note: Type.Optional(Nullable(Type.String())) }),
      },
    },
    async (req) => s.stock.move(req.user, req.params.id, req.body),
  );

  // several items to one location at once (all or none)
  app.post(
    '/items/move',
    {
      schema: {
        body: Type.Object({
          itemIds: Type.Array(Type.Integer(), { minItems: 1, maxItems: 1000 }),
          locationId: Type.Integer(),
          note: Type.Optional(Nullable(Type.String())),
        }),
      },
    },
    async (req) => ({ moved: s.stock.moveMany(req.user, req.body.itemIds, req.body) }),
  );

  // dated lots of an item (types that track expiry): corrects dates, not the quantity
  app.put(
    '/items/:id/lots',
    {
      schema: {
        params: IdParams,
        body: Type.Object({ lots: Type.Array(Type.Object({ expires: Type.String(), quantity: LooseInt })) }),
      },
    },
    async (req) => s.items.setLots(req.user, req.params.id, req.body.lots),
  );

  // lots that are expired or expire soon (all=1: every dated lot)
  app.get(
    '/expiring',
    {
      schema: {
        querystring: Type.Object({ all: Type.Optional(Type.String()), locationId: Type.Optional(Type.Integer()) }),
      },
    },
    async (req) => s.items.expiring(req.user, { all: req.query.all === '1', locationId: req.query.locationId }),
  );

  app.get(
    '/items/:id/movements',
    { schema: { params: IdParams, querystring: Type.Object({ limit: Type.Optional(Type.Integer({ minimum: 1 })) }) } },
    async (req) => s.stock.movements(req.user, { itemId: req.params.id, limit: req.query.limit }),
  );
}
