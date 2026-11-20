// API tokens: for scripts and the MCP endpoint, sent as "Authorization: Bearer <token>".
// Only a hash is stored; the token itself is shown once, when it is created.

import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '../db/database.ts';
import { invalid, notFound } from '../errors.ts';
import type { ApiToken, User } from '@stash/shared/model';

const PREFIX = 'stash_';
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

interface TokenRow {
  id: number;
  name: string;
  prefix: string;
  can_write: number;
  created_at: string;
  last_used_at: string | null;
}

const toToken = (r: TokenRow): ApiToken => ({
  id: r.id,
  name: r.name,
  prefix: r.prefix,
  write: r.can_write === 1,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
});

export function listTokens(db: Db, userId: number): ApiToken[] {
  return (
    db.prepare('SELECT * FROM api_token WHERE user_id = ? ORDER BY created_at DESC, id DESC').all(userId) as TokenRow[]
  ).map(toToken);
}

/** A new token; `token` is returned only here. */
export function createToken(db: Db, userId: number, input: { name?: unknown; write?: unknown }): ApiToken & { token: string } {
  const name = String(input.name ?? '').trim();
  if (!name) throw invalid('token.nameRequired');
  const token = PREFIX + randomBytes(32).toString('base64url');
  const id = Number(
    db
      .prepare('INSERT INTO api_token (user_id, name, token_hash, prefix, can_write) VALUES (?, ?, ?, ?, ?)')
      .run(userId, name, sha256(token), token.slice(0, PREFIX.length + 4), input.write === true ? 1 : 0).lastInsertRowid,
  );
  return { ...toToken(db.prepare('SELECT * FROM api_token WHERE id = ?').get(id) as TokenRow), token };
}

export function deleteToken(db: Db, userId: number, id: number): void {
  if (!db.prepare('DELETE FROM api_token WHERE id = ? AND user_id = ?').run(id, userId).changes) throw notFound('token.notFound');
}

/** The user behind a bearer token, and whether it may change data. */
export function tokenUser(db: Db, token: string | undefined): { user: User; write: boolean } | null {
  if (!token?.startsWith(PREFIX)) return null;
  const row = db
    .prepare(
      `SELECT t.id AS tokenId, t.can_write, t.last_used_at, u.id, u.username, u.role, u.locale
       FROM api_token t JOIN user u ON u.id = t.user_id WHERE t.token_hash = ?`,
    )
    .get(sha256(token)) as (User & { tokenId: number; can_write: number; last_used_at: string | null }) | undefined;
  if (!row) return null;
  // last use, at most once a minute
  const now = new Date();
  if (!row.last_used_at || now.getTime() - Date.parse(row.last_used_at) > 60_000)
    db.prepare('UPDATE api_token SET last_used_at = ? WHERE id = ?').run(now.toISOString(), row.tokenId);
  const { tokenId: _, can_write, last_used_at: __, ...user } = row;
  return { user, write: can_write === 1 };
}
