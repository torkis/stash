import { Type } from 'typebox';
import type { App, RouteContext } from '../app.ts';

const PlanLine = Type.Object({
  key: Type.String(),
  designators: Type.Array(Type.String()),
  comment: Type.String(),
  footprint: Type.String(),
  quantity: Type.Integer({ minimum: 0 }),
  action: Type.Union([Type.Literal('item'), Type.Literal('manual'), Type.Literal('skip')]),
  itemId: Type.Optional(Type.Union([Type.Integer(), Type.Null()])),
  pins: Type.Optional(Type.Union([Type.Integer(), Type.Null()])),
  pitch: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
  dnp: Type.Optional(Type.Boolean()),
  remember: Type.Optional(Type.Boolean()),
});

export function bomRoutes(app: App, { services: s }: RouteContext): void {
  app.post('/bom/analyze', { schema: { body: Type.Object({ text: Type.String() }) } }, async (req) =>
    s.bom.analyze(req.user, req.body.text),
  );

  app.post(
    '/bom/plan',
    {
      schema: {
        body: Type.Object({
          name: Type.String({ maxLength: 200 }),
          boards: Type.Integer({ minimum: 1 }),
          lines: Type.Array(PlanLine),
        }),
      },
    },
    async (req) => s.bom.plan(req.user, req.body),
  );

  app.post(
    '/bom/commit',
    { schema: { body: Type.Object({ planId: Type.String(), remember: Type.Optional(Type.Boolean()) }) } },
    async (req) => s.bom.commit(req.user, req.body.planId, { remember: req.body.remember }),
  );
}
