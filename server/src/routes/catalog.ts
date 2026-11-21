import type { App, RouteContext } from '../app.ts';

export function catalogRoutes(app: App, { services, config }: RouteContext): void {
  app.get('/types', async (req) => services.catalog.toJSON(req.user.lang));
  app.get('/config', async () => ({ publicUrl: config.publicUrl || null, currency: config.currency ?? 'EUR' }));
}
