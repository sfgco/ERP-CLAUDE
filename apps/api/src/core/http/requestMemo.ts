/**
 * Keyed by the request object itself, not stored on it: a copy such as `{ ...req, auth: { …other roles } }` (Operations'
 * `asDesk`) is another object and never sees the original caller's answers.
 */
const memos = new WeakMap<object, Map<string, Promise<unknown>>>();

/**
 * A route's gate (403 before 400 — QA API-2) asks who the caller is before `validate`; the service asks again. A gate
 * turns this memo on for its request, so the second ask reuses the first answer instead of reading it twice. Only
 * that request object is affected: a service called without a gate (jobs, other modules' calls, tests) computes every
 * time.
 */
export function rememberPerRequest(req: object): void {
  if (!memos.has(req)) memos.set(req, new Map());
}

/** `compute()` once per request and key when the request's memo is on; on every call otherwise. */
export function perRequest<T>(req: object, key: string, compute: () => Promise<T>): Promise<T> {
  const memo = memos.get(req);
  if (!memo) return compute();
  let held = memo.get(key) as Promise<T> | undefined;
  if (!held) {
    held = compute();
    memo.set(key, held);
  }
  return held;
}
