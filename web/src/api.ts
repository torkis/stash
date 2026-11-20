// Thin fetch wrapper. Failures throw ApiError with the server's error code
// and field errors (see ApiErrorBody in @stash/shared).

import type { ApiErrorBody } from '@stash/shared/model';

export interface FieldError {
  field: string | null;
  code?: string;
  message: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors: FieldError[];

  constructor(status: number, body: Partial<ApiErrorBody> | null) {
    super(body?.error?.message ?? `HTTP ${status}`);
    this.status = status;
    this.code = body?.error?.code ?? 'common.http';
    this.fieldErrors = body?.fieldErrors ?? [];
  }
}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn: () => void) => {
  onUnauthorized = fn;
};

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${url}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  const data: unknown = res.status === 204 ? null : await res.json().catch(() => null);
  if (res.status === 401 && url !== '/auth/login') onUnauthorized();
  if (!res.ok) throw new ApiError(res.status, data as Partial<ApiErrorBody> | null);
  return data as T;
}

export const api = {
  get: <T>(url: string) => request<T>('GET', url),
  post: <T>(url: string, body: unknown = {}) => request<T>('POST', url, body),
  patch: <T>(url: string, body: unknown) => request<T>('PATCH', url, body),
  put: <T>(url: string, body: unknown) => request<T>('PUT', url, body),
  del: <T>(url: string) => request<T>('DELETE', url),
};

/** Location number from /123, https://stash.example.com/123 or /l/123. */
export function locationIdFromCode(text: string): number | null {
  const m = /(?:^|\/)(?:l\/)?(\d{1,9})\/?$/.exec(String(text).trim());
  return m ? Number(m[1]) : null;
}

/** Field errors as one line, for forms that don't show them per field. */
export function errorText(e: unknown): string {
  if (e instanceof ApiError && e.fieldErrors.length) {
    return e.fieldErrors.map((f) => (f.field ? `${f.field}: ${f.message}` : f.message)).join('; ');
  }
  return e instanceof Error ? e.message : String(e);
}
