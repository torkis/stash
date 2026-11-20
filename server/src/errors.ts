// Application errors carry a stable code and parameters. The HTTP layer
// renders them in the request's language as
// `{ error: { code, message, params }, fieldErrors? }`.

import type { Locale } from '@stash/shared/i18n';
import { message, type Params } from './messages.ts';

export interface FieldError {
  /** Field key, or null for errors not tied to a single field. */
  field: string | null;
  code: string;
  params?: Params;
  /** Rendered in the default language; use localizeFieldError for responses. */
  message: string;
}

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly params: Params;
  readonly fieldErrors: FieldError[];

  constructor(status: number, code: string, params: Params = {}, fieldErrors: FieldError[] = []) {
    super(message(code, params));
    this.status = status;
    this.code = code;
    this.params = params;
    this.fieldErrors = fieldErrors;
  }

  /** Response body in the given language. */
  toBody(locale: Locale) {
    return {
      error: { code: this.code, message: message(this.code, this.params, locale), params: this.params },
      fieldErrors: this.fieldErrors.length ? this.fieldErrors.map((e) => localizeFieldError(e, locale)) : undefined,
    };
  }
}

export const notFound = (code: string, params?: Params) => new AppError(404, code, params);
export const forbidden = (code: string, params?: Params) => new AppError(403, code, params);
export const invalid = (code: string, params?: Params, fieldErrors?: FieldError[]) =>
  new AppError(400, code, params, fieldErrors);

export function fieldError(field: string | null, code: string, params: Params = {}): FieldError {
  return { field, code, params, message: message(code, params) };
}

export function localizeFieldError(e: FieldError, locale: Locale): FieldError {
  return { ...e, message: message(e.code, e.params, locale) };
}
