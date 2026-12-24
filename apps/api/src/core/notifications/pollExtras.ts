import type { AuthedRequest } from '../http/context';
import { logger } from '../../logger';

/**
 * DECISIONS §52 ب — what rides on the page's periodic notifications request («عبر الطلبات الدورية التي تجريها الصفحة
 * للإشعارات، بلا خدمة جديدة»). A module registers, in its own `index.ts`, a part the page may ask for by name
 * (`GET /notifications?with=news`); the core never reads the module's collections. A part that fails is left out of
 * the answer and the notifications themselves still arrive.
 */
export type PollExtra = (req: AuthedRequest) => Promise<unknown>;
const extras = new Map<string, PollExtra>();

/** Register a named part of the notifications poll; called once by the owning module. */
export function registerPollExtra(name: string, fn: PollExtra): void {
  extras.set(name, fn);
}

/** The parts asked for (`with=a,b`) that a module registered; unknown names are ignored. */
export async function collectPollExtras(
  req: AuthedRequest,
  asked: string | undefined,
): Promise<Record<string, unknown>> {
  const names = [
    ...new Set(
      (asked ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => extras.has(s)),
    ),
  ];
  const out: Record<string, unknown> = {};
  for (const name of names) {
    try {
      out[name] = await extras.get(name)!(req);
    } catch (err) {
      logger.warn({ err, part: name }, 'notifications poll part failed');
    }
  }
  return out;
}
