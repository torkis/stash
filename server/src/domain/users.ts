// Users, passwords (argon2id) and sessions.

import { hash, verify } from '@node-rs/argon2';
import { randomBytes, createHash } from 'node:crypto';
import type { Db } from '../db/database.ts';
import { invalid, notFound } from '../errors.ts';
import type { Role, User, UserInfo } from '@stash/shared/model';
import { isLocale, type Locale } from '@stash/shared/i18n';

export const SESSION_DAYS = 90;
export const SESSION_COOKIE = 'stash_session';
export const MIN_PASSWORD_LENGTH = 8;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

// Unknown usernames still verify against a hash, so timing does not reveal them.
const DUMMY_HASH = hash('dummy-password-for-timing');

export function hashPassword(password: unknown): Promise<string> {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw invalid('auth.passwordTooShort', { min: MIN_PASSWORD_LENGTH });
  }
  return hash(password);
}

const isRole = (r: unknown): r is Role => r === 'admin' || r === 'user';

export async function createUser(db: Db, input: { username?: unknown; password?: unknown; role?: unknown }): Promise<UserInfo> {
  const username = String(input.username ?? '').trim();
  const role = input.role ?? 'user';
  if (!/^[\p{L}\p{N}._-]{2,32}$/u.test(username)) throw invalid('auth.invalidUsername');
  if (!isRole(role)) throw invalid('auth.invalidRole');
  if (db.prepare('SELECT 1 FROM user WHERE username = ?').get(username)) throw invalid('auth.usernameTaken');
  const passwordHash = await hashPassword(input.password);
  const { lastInsertRowid } = db
    .prepare('INSERT INTO user (username, password_hash, role) VALUES (?, ?, ?)')
    .run(username, passwordHash, role);
  return getUser(db, Number(lastInsertRowid))!;
}

export async function setPassword(db: Db, userId: number, password: unknown): Promise<void> {
  const passwordHash = await hashPassword(password);
  db.prepare('UPDATE user SET password_hash = ? WHERE id = ?').run(passwordHash, userId);
  db.prepare('DELETE FROM session WHERE user_id = ?').run(userId);
}

export function setRole(db: Db, userId: number, role: unknown): void {
  if (!isRole(role)) throw invalid('auth.invalidRole');
  if (!getUser(db, userId)) throw notFound('user.notFound');
  db.prepare('UPDATE user SET role = ? WHERE id = ?').run(role, userId);
}

/** Sets the preferred language; null follows the browser. */
export function setLocale(db: Db, userId: number, locale: unknown): void {
  if (locale !== null && !isLocale(locale)) throw invalid('auth.invalidLocale', { locale: String(locale) });
  db.prepare('UPDATE user SET locale = ? WHERE id = ?').run(locale as Locale | null, userId);
}

export function getUser(db: Db, id: number): UserInfo | null {
  return (
    (db.prepare('SELECT id, username, role, locale, created_at FROM user WHERE id = ?').get(id) as UserInfo | undefined) ?? null
  );
}

export function findUserByName(db: Db, username: string): UserInfo | null {
  return (
    (db.prepare('SELECT id, username, role, locale, created_at FROM user WHERE username = ?').get(username) as
      UserInfo | undefined) ?? null
  );
}

export function listUsers(db: Db): UserInfo[] {
  return db.prepare('SELECT id, username, role, locale, created_at FROM user ORDER BY username').all() as UserInfo[];
}

export function deleteUser(db: Db, id: number): void {
  db.prepare('DELETE FROM user WHERE id = ?').run(id);
}

export function hasAdmin(db: Db): boolean {
  return Boolean(db.prepare("SELECT 1 FROM user WHERE role = 'admin'").get());
}

export async function checkPassword(db: Db, username: unknown, password: unknown): Promise<User | null> {
  const row = db
    .prepare('SELECT id, username, role, locale, password_hash FROM user WHERE username = ?')
    .get(String(username ?? '').trim()) as (User & { password_hash: string }) | undefined;
  const ok = await verify(row?.password_hash ?? (await DUMMY_HASH), String(password ?? ''));
  return row && ok ? { id: row.id, username: row.username, role: row.role, locale: row.locale } : null;
}

/** Verifies the password and opens a session. Returns the session token. */
export async function login(db: Db, username: unknown, password: unknown): Promise<{ token: string; user: UserInfo } | null> {
  const user = await checkPassword(db, username, password);
  if (!user) return null;
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString();
  db.prepare('DELETE FROM session WHERE expires_at < ?').run(new Date().toISOString());
  db.prepare('INSERT INTO session (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha256(token), user.id, expires);
  return { token, user: getUser(db, user.id)! };
}

export function sessionUser(db: Db, token: string | undefined): User | null {
  if (!token) return null;
  return (
    (db
      .prepare(
        `SELECT u.id, u.username, u.role, u.locale FROM session s JOIN user u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`,
      )
      .get(sha256(token), new Date().toISOString()) as User | undefined) ?? null
  );
}

export function logout(db: Db, token: string | undefined): void {
  if (token) db.prepare('DELETE FROM session WHERE token_hash = ?').run(sha256(token));
}
