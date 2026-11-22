import { Type } from 'typebox';
import type { App, RouteContext } from '../app.ts';
import { invalid } from '../errors.ts';
import { login, logout, checkPassword, setPassword, setLocale, getUser, SESSION_COOKIE, SESSION_DAYS } from '../domain/users.ts';
import { LOCALES } from '@stash/shared/i18n';
import { message } from '../messages.ts';

export function authRoutes(app: App, { services: { db }, config }: RouteContext): void {
  const cookieOptions = {
    path: '/',
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: config.secureCookie ?? true,
    maxAge: SESSION_DAYS * 86400,
  };

  app.post(
    '/auth/login',
    { schema: { body: Type.Object({ username: Type.String(), password: Type.String() }) } },
    async (req, reply) => {
      const res = await login(db, req.body.username, req.body.password);
      if (!res)
        return reply
          .code(401)
          .send({ error: { code: 'auth.invalidCredentials', message: message('auth.invalidCredentials', {}, req.locale) } });
      reply.setCookie(SESSION_COOKIE, res.token, cookieOptions);
      return res.user;
    },
  );

  app.post('/auth/logout', async (req, reply) => {
    logout(db, req.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/auth/me', async (req) => req.user);

  app.patch(
    '/auth/me',
    { schema: { body: Type.Object({ locale: Type.Union([Type.Null(), ...LOCALES.map((l) => Type.Literal(l))]) }) } },
    async (req) => {
      setLocale(db, req.user.id, req.body.locale);
      return getUser(db, req.user.id);
    },
  );

  app.post(
    '/auth/password',
    { schema: { body: Type.Object({ current: Type.String(), password: Type.String() }) } },
    async (req, reply) => {
      if (!(await checkPassword(db, req.user.username, req.body.current))) throw invalid('auth.wrongCurrentPassword');
      await setPassword(db, req.user.id, req.body.password);
      reply.clearCookie(SESSION_COOKIE, { path: '/' });
      return { ok: true };
    },
  );
}
