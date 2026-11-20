// Shared request schemas (TypeBox -> JSON Schema for Fastify, and TS types).

import { Type } from 'typebox';
import { forbidden } from '../errors.ts';
import { isAdmin, type Actor } from '@stash/shared/model';

export const IdParams = Type.Object({ id: Type.Integer({ minimum: 1 }) });

export const Nullable = <T extends Parameters<typeof Type.Union>[0][number]>(t: T) => Type.Union([t, Type.Null()]);

/** Integer given as number or numeric string (form inputs). */
export const LooseInt = Type.Union([Type.Integer(), Type.String(), Type.Null()]);

export const ItemData = Type.Record(Type.String(), Type.Unknown());

export function requireAdmin(user: Actor): void {
  if (!isAdmin(user)) throw forbidden('auth.adminOnly');
}
