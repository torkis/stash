import { createContext, useContext } from 'react';
import type { Actor, TypeInfo } from '@stash/shared/model';

export interface AppConfig {
  publicUrl?: string | null;
  currency?: string;
}

export interface Session {
  user: Actor;
  types: TypeInfo[];
  typeMap: Record<string, TypeInfo>;
  config: AppConfig;
  refreshUser: () => Promise<void>;
  openScanner: () => void;
}

export const SessionContext = createContext<Session | null>(null);

/** The logged-in session; only used below <SessionContext.Provider>. */
export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error('useSession outside of SessionContext');
  return s;
}
