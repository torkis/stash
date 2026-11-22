// Shared request schemas (TypeBox -> JSON Schema for Fastify, and TS types).

import { Type } from 'typebox';
import { forbidden } from '../errors.ts';
import { isAdmin, type Actor } from '@stash/shared/model';

export const IdParams = Type.Object({ id: Type.Integer({ minimum: 1 }) });

// null comes first in the unions: the validator coerces types and would turn
// null into 0 (or "") if it tried the other branch first.
export const Nullable = <T extends Parameters<typeof Type.Union>[0][number]>(t: T) => Type.Union([Type.Null(), t]);

/** Integer given as number or numeric string (form inputs). */
export const LooseInt = Type.Union([Type.Null(), Type.Integer(), Type.String()]);

export const ItemData = Type.Record(Type.String(), Type.Unknown());

export function requireAdmin(user: Actor): void {
  if (!isAdmin(user)) throw forbidden('auth.adminOnly');
}
