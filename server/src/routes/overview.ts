import type { App, RouteContext } from '../app.ts';

export function overviewRoutes(app: App, { services: s }: RouteContext): void {
  app.get('/overview', async (req) => s.overview(req.user));
}
