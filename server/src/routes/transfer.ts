import { Type } from 'typebox';
import type { FastifyReply } from 'fastify';
import type { App, RouteContext } from '../app.ts';
import { Nullable } from './schemas.ts';

const stamp = () => new Date().toISOString().slice(0, 10);

function sendCsv(reply: FastifyReply, name: string, text: string) {
  return reply
    .header('Content-Type', 'text/csv; charset=utf-8')
    .header('Content-Disposition', `attachment; filename="${name}"`)
    .send(text);
}

export function transferRoutes(app: App, { services: s }: RouteContext): void {
  app.get(
    '/export/items.csv',
    {
      schema: {
        querystring: Type.Object({
          q: Type.Optional(Type.String()),
          type: Type.Optional(Type.String()),
          low: Type.Optional(Type.String()),
        }),
      },
    },
    async (req, reply) => {
      const { q, type, low } = req.query;
      return sendCsv(reply, `stash-items-${stamp()}.csv`, s.transfer.exportItems(req.user, { q, type, low: low === '1' }));
    },
  );

  app.get('/export/locations.csv', async (req, reply) =>
    sendCsv(reply, `stash-locations-${stamp()}.csv`, s.transfer.exportLocations(req.user)),
  );

  app.post(
    '/import/items',
    {
      schema: {
        body: Type.Object({
          csv: Type.String(),
          dryRun: Type.Optional(Type.Boolean()),
          createLocations: Type.Optional(Type.Boolean()),
          event: Type.Optional(Nullable(Type.String())),
        }),
      },
    },
    async (req) => s.transfer.importItems(req.user, req.body.csv, { ...req.body, dryRun: req.body.dryRun !== false }),
  );

  app.post(
    '/import/locations',
    { schema: { body: Type.Object({ csv: Type.String(), dryRun: Type.Optional(Type.Boolean()) }) } },
    async (req) => s.transfer.importLocations(req.user, req.body.csv, { dryRun: req.body.dryRun !== false }),
  );
}
