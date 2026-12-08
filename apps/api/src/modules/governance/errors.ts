import { badRequest } from '../../core/http/errors';

export interface FieldError {
  path: string;
  message: string;
}

/**
 * A Governance write refused for a list of field problems says why (the rule of every module since the IT walk): the
 * headline is the first field message written in Arabic; every message stays on its field in `details[]`.
 */
export function refuse(errors: FieldError[], fallback = 'بيانات غير صالحة') {
  const first = errors.find((e) => /[؀-ۿ]/.test(e.message));
  return badRequest(first ? first.message : fallback, errors);
}
