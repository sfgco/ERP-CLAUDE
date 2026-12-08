import type { ZodTypeAny } from 'zod';

/**
 * Pure helpers of the Legal pages, kept free of React so the web tests (node, no DOM) can run them [LEG; DECISIONS §33].
 */

/** A request number, as the API writes it: «LEG-2026-00002». */
export const LEGAL_NUMBER_IN_TEXT = /LEG-\d{4}-\d{5,}/gi;

/** A text cut into plain parts and request numbers, so each number can be drawn on one line (owner's walk, point 3). */
export function splitNumbers(text: string): { text: string; number: boolean }[] {
  const out: { text: string; number: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(LEGAL_NUMBER_IN_TEXT)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index), number: false });
    out.push({ text: m[0], number: true });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), number: false });
  return out;
}

/** For a plain-text place (a page title): a word joiner after each hyphen keeps «LEG-2026-00002» on one line. */
export const unbrokenNumber = (number: string) => number.replace(/-/g, '-⁠');

/**
 * The field messages that still stand once the user edits the form (owner's walk, point 6): a message goes as soon as
 * its field has changed since the refusal and the shared schema finds nothing wrong with it. A message on a field the
 * form does not hold (a server-only check) stays until the next send.
 */
export function keepUnfixed(errors: Record<string, string>, refusedWith: Record<string, string>, value: Record<string, unknown>, schema: ZodTypeAny): Record<string, string> {
  const parsed = schema.safeParse(value);
  const wrong = new Set(parsed.success ? [] : parsed.error.issues.map((i) => String(i.path[0] ?? '')));
  return Object.fromEntries(Object.entries(errors).filter(([k]) => wrong.has(k) || JSON.stringify(value[k]) === refusedWith[k]));
}

/** What each field held when the server refused it. */
export const snapshotOf = (errors: Record<string, string>, value: Record<string, unknown>) => Object.fromEntries(Object.keys(errors).map((k) => [k, JSON.stringify(value[k])]));
