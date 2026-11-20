import { Type } from 'typebox';
import type { App, RouteContext } from '../app.ts';
import { invalid, notFound } from '../errors.ts';
import { createUser, deleteUser, getUser, listUsers, setPassword, setRole } from '../domain/users.ts';
import { IdParams, requireAdmin } from './schemas.ts';

const Role = Type.Union([Type.Literal('admin'), Type.Literal('user')]);

export function userRoutes(app: App, { services: { db } }: RouteContext): void {
  app.get('/users', async (req) => {
    requireAdmin(req.user);
    return listUsers(db);
  });

  app.post(
    '/users',
    { schema: { body: Type.Object({ username: Type.String(), password: Type.String(), role: Type.Optional(Role) }) } },
    async (req) => {
      requireAdmin(req.user);
      return createUser(db, req.body);
    },
  );

  app.patch(
    '/users/:id',
    { schema: { params: IdParams, body: Type.Object({ role: Type.Optional(Role), password: Type.Optional(Type.String()) }) } },
    async (req) => {
      requireAdmin(req.user);
      const id = req.params.id;
      if (!getUser(db, id)) throw notFound('user.notFound');
      if (req.body.role !== undefined) {
        if (id === req.user.id && req.body.role !== 'admin') throw invalid('user.cannotDemoteSelf');
        setRole(db, id, req.body.role);
      }
      if (req.body.password !== undefined) await setPassword(db, id, req.body.password);
      return getUser(db, id);
    },
  );

  app.delete('/users/:id', { schema: { params: IdParams } }, async (req) => {
    requireAdmin(req.user);
    if (req.params.id === req.user.id) throw invalid('user.cannotDeleteSelf');
    deleteUser(db, req.params.id);
    return { ok: true };
  });
}
