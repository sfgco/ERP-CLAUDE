import type { ZodTypeAny } from 'zod';

/**
 * Pure helpers of the Governance forms, free of React so the web tests (node, no DOM) can run them — the rule Legal's walk
 * set (DECISIONS §33, point 6), applied to every Governance form [owner's walk 2026-12-09, point 4].
 */

/**
 * The field messages that still stand once the user edits the form: a message goes as soon as its field has changed since
 * the refusal and nothing is wrong with it — by the shared schema the API checks with, and by `stillWrong` for a rule the
 * schema does not hold (a minimum above the maximum). A message on a field the form does not hold (a server-only check)
 * stays until the next send.
 */
export function keepUnfixed(
  errors: Record<string, string>,
  refusedWith: Record<string, string>,
  value: Record<string, unknown>,
  schema: ZodTypeAny | null,
  stillWrong?: (value: Record<string, unknown>) => string[],
): Record<string, string> {
  const parsed = schema ? schema.safeParse(value) : null;
  const wrong = new Set([...(parsed && !parsed.success ? parsed.error.issues.map((i) => String(i.path[0] ?? '')) : []), ...(stillWrong ? stillWrong(value) : [])]);
  return Object.fromEntries(Object.entries(errors).filter(([k]) => wrong.has(k) || !(k in value) || JSON.stringify(value[k]) === refusedWith[k]));
}

/**
 * The top banner after an edit [owner's approval 2026-12-09, point 1]: it keeps its message while the field it names is still
 * wrong (the API's headline is the first field message, with «(البند n)» on a line), moves to the next field still wrong once
 * that one is fixed, and goes when none is left.
 */
export function bannerAfter(refusal: string, left: Record<string, string>): string {
  const still = Object.values(left);
  if (!still.length) return '';
  return still.some((m) => refusal === m || refusal.startsWith(`${m} (`)) ? refusal : still[0];
}

/** What each field held when the server refused it. */
export const snapshotOf = (errors: Record<string, string>, value: Record<string, unknown>) => Object.fromEntries(Object.keys(errors).map((k) => [k, JSON.stringify(value[k])]));

/** A target's minimum above its maximum (the bound check every edit passes — DECISIONS §34, owner 2026-12-09). */
export const crossedTargetBounds = (v: Record<string, unknown>): string[] =>
  typeof v.minValue === 'number' && typeof v.maxValue === 'number' && v.minValue > v.maxValue ? ['minValue', 'maxValue'] : [];
