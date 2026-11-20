import { Type } from 'typebox';
import type { App, RouteContext } from '../app.ts';
import { IdParams, Nullable } from './schemas.ts';
import type { MovementReason } from '@stash/shared/model';

const LocationBody = Type.Object({
  name: Type.Optional(Type.String()),
  shortName: Type.Optional(Nullable(Type.String())),
  parentId: Type.Optional(Nullable(Type.Integer())),
  allowedTypes: Type.Optional(Type.Array(Type.String())),
  titleFormat: Type.Optional(Nullable(Type.String())),
  note: Type.Optional(Nullable(Type.String())),
});

export function locationRoutes(app: App, { services: s }: RouteContext): void {
  app.get('/locations', async (req) => s.locations.tree(req.user));

  app.get('/locations/:id', { schema: { params: IdParams } }, async (req) => s.locations.get(req.user, req.params.id));

  app.post('/locations', { schema: { body: LocationBody } }, async (req) => s.locations.create(req.user, req.body));

  app.patch('/locations/:id', { schema: { params: IdParams, body: LocationBody } }, async (req) =>
    s.updateLocation(req.user, req.params.id, req.body),
  );

  app.delete('/locations/:id', { schema: { params: IdParams } }, async (req) => {
    s.locations.remove(req.user, req.params.id);
    return { ok: true };
  });

  app.put(
    '/locations/:id/access',
    { schema: { params: IdParams, body: Type.Object({ userIds: Type.Array(Type.Integer()) }) } },
    async (req) => s.locations.setAccess(req.user, req.params.id, req.body.userIds),
  );

  app.post(
    '/locations/:id/stocktake',
    {
      schema: {
        params: IdParams,
        body: Type.Object({
          counts: Type.Array(Type.Object({ itemId: Type.Integer(), quantity: Type.Integer({ minimum: 0 }) })),
          event: Type.Optional(Nullable(Type.String({ maxLength: 200 }))),
        }),
      },
    },
    async (req) => {
      s.locations.get(req.user, req.params.id); // visibility check
      return { event: s.stock.stocktake(req.user, req.params.id, req.body) };
    },
  );

  app.get(
    '/locations/:id/movements',
    {
      schema: {
        params: IdParams,
        querystring: Type.Object({
          subtree: Type.Optional(Type.Boolean()),
          reason: Type.Optional(
            Type.Union(['add', 'take', 'correction', 'move', 'create'].map((r) => Type.Literal(r as MovementReason))),
          ),
          since: Type.Optional(Type.String({ format: 'date-time' })),
          limit: Type.Optional(Type.Integer({ minimum: 1 })),
          offset: Type.Optional(Type.Integer({ minimum: 0 })),
        }),
      },
    },
    async (req) => {
      s.locations.get(req.user, req.params.id); // visibility check
      return s.stock.movements(req.user, { locationId: req.params.id, ...req.query });
    },
  );
}
