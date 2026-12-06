import { badRequest } from '../../core/http/errors';

export interface FieldError {
  path: string;
  message: string;
}

/**
 * An IT write refused for a list of field problems says why (the owner's walk 2026-12-06, point 2 — the rule
 * core applies to the schema's own messages, Finance F6): the headline is the first field message written in Arabic,
 * with the line it belongs to; every message stays on its field in `details[]`. A refusal for one reason names that
 * reason in its own headline. The IT module uses it for every list-refusal (the Procurement rule, DECISIONS §31 walk fix 2).
 */
export function refuse(errors: FieldError[], fallback = 'بيانات غير صالحة') {
  const first = errors.find((e) => /[؀-ۿ]/.test(e.message));
  if (!first) return badRequest(fallback, errors);
  const index = first.path.split('.').find((p) => /^\d+$/.test(p));
  return badRequest(index === undefined ? first.message : `${first.message} (البند ${Number(index) + 1})`, errors);
}
