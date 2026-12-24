import { createHash, randomUUID } from 'node:crypto';
import { logger } from '../../logger';
import { BaselineState } from './model';

/**
 * Cold-start gate for the baseline (roles, workflows, lists, departments). Running every upsert in every new Lambda
 * container cost ~25 s on Atlas M0 when a burst of cold containers did it at once, and API Gateway cut the requests at
 * 29 s (503). Instead the database keeps a marker — the hash of the baseline definitions last applied in full — and a
 * cold container reads it with one findOne:
 * - equal → nothing to do;
 * - no marker and no baseline in the database (a fresh database) → applied before the first request is served; one
 *   container applies under the lock, the others wait for it;
 * - different (a new deploy), or no marker on a database that already holds a baseline (a database from before the
 *   marker) → exactly one container applies under the lock; every other container serves at once with the baseline
 *   already in the database and looks again after the lease.
 */

/** Short lease: a container killed mid-apply (Lambda timeout) frees the lock within this time. Renewed while running. */
export const BASELINE_LEASE_MS = 30_000;
const MARKER = 'marker';
const LOCK = 'lock';

export function hashBaselineDefinitions(definitions: unknown): string {
  return createHash('sha256').update(JSON.stringify(definitions)).digest('hex');
}

export async function readBaselineMarker(): Promise<string | null> {
  const doc = await BaselineState.findOne({ _id: MARKER }).select('hash').lean();
  return doc?.hash ?? null;
}

export async function writeBaselineMarker(hash: string): Promise<void> {
  await BaselineState.updateOne({ _id: MARKER }, { $set: { hash, appliedAt: new Date() } }, { upsert: true });
}

/** Atomic: free (absent or lease ended) → taken by `holder`; held → false (the upsert then hits the unique _id). */
export async function tryAcquireBaselineLock(
  holder: string,
  hash: string,
  leaseMs = BASELINE_LEASE_MS,
): Promise<boolean> {
  const now = new Date();
  try {
    const doc = await BaselineState.findOneAndUpdate(
      { _id: LOCK, $or: [{ leaseUntil: { $lte: now } }, { leaseUntil: null }] },
      { $set: { holder, hash, acquiredAt: now, leaseUntil: new Date(now.getTime() + leaseMs) } },
      { upsert: true, returnDocument: 'after' },
    ).lean();
    return doc?.holder === holder;
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return false;
    throw err;
  }
}

async function renewBaselineLock(holder: string, leaseMs: number): Promise<void> {
  await BaselineState.updateOne(
    { _id: LOCK, holder },
    { $set: { leaseUntil: new Date(Date.now() + leaseMs) } },
  );
}

/** Released by ending the lease (the document stays as a trace of the last holder). */
export async function releaseBaselineLock(holder: string): Promise<void> {
  await BaselineState.updateOne({ _id: LOCK, holder }, { $set: { leaseUntil: new Date() } });
}

export type BaselineOutcome = 'current' | 'applied' | 'deferred';

export interface BaselineGateOptions {
  /** Hash of the definitions this code would apply (computed once, on the first call). */
  hash: string | (() => string);
  /** The upserts only; the gate writes the marker after it resolves. */
  apply: () => Promise<unknown>;
  /** True when the database already holds a baseline (used only when there is no marker). */
  hasBaseline: () => Promise<boolean>;
  /** Wait until this code's baseline is in the database before resolving (the post-deploy `baseline` function). */
  waitUntilCurrent?: boolean;
  leaseMs?: number;
  /** How often a waiting container looks at the marker/lock again. */
  pollMs?: number;
  /** How long a waiting container waits before giving up (the request fails and the next one retries). */
  waitMs?: number;
  /** Identity of this container in the lock (random per gate). */
  holder?: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One gate per container (process). Once the baseline is current the gate answers without touching the database; a
 * container that served with an older baseline looks again after the lease; a failure is forgotten, so the next
 * request retries (go-live review F4).
 */
export function createBaselineGate(opts: BaselineGateOptions): () => Promise<BaselineOutcome> {
  const leaseMs = opts.leaseMs ?? BASELINE_LEASE_MS;
  const pollMs = opts.pollMs ?? 1_000;
  const waitMs = opts.waitMs ?? 20_000;
  const holder = opts.holder ?? randomUUID();
  let hash: string | undefined;
  let ready = false;
  let recheckAt = 0;
  let inflight: Promise<BaselineOutcome> | undefined;

  const target = () => (hash ??= typeof opts.hash === 'function' ? opts.hash() : opts.hash);
  const done = (outcome: BaselineOutcome): BaselineOutcome => {
    ready = true;
    return outcome;
  };

  /** 'busy' when another container holds the lock. Errors propagate (the lock is released first). */
  async function applyUnderLock(): Promise<BaselineOutcome | 'busy'> {
    if (!(await tryAcquireBaselineLock(holder, target(), leaseMs))) return 'busy';
    // The last renewal sent is awaited before the release: one still in flight would otherwise land after it and hold
    // the lock for one more lease (CI 2026-12-19: the next container could not take it, baseline.test.ts).
    let renewing: Promise<void> = Promise.resolve();
    const heartbeat = setInterval(() => {
      renewing = renewBaselineLock(holder, leaseMs).catch(() => undefined);
    }, leaseMs / 3);
    try {
      // Another container may have finished between our marker read and the lock.
      if ((await readBaselineMarker()) === target()) return 'current';
      const started = Date.now();
      await opts.apply();
      await writeBaselineMarker(target());
      logger.info({ hash: target(), ms: Date.now() - started }, 'baseline applied');
      return 'applied';
    } finally {
      clearInterval(heartbeat);
      await renewing;
      await releaseBaselineLock(holder).catch(() => undefined);
    }
  }

  async function check(): Promise<BaselineOutcome> {
    const marker = await readBaselineMarker();
    if (marker === target()) return done('current');
    const fresh = marker === null && !(await opts.hasBaseline());
    if (!fresh && !opts.waitUntilCurrent) {
      // Serve with the baseline already in the database; at most one container brings it up to date.
      try {
        const r = await applyUnderLock();
        if (r !== 'busy') return done(r);
      } catch (err) {
        logger.error({ err }, 'baseline update failed; serving with the baseline already in the database');
      }
      recheckAt = Date.now() + leaseMs; // busy or failed: look again after one lease, never on every request
      return 'deferred';
    }
    // Must not go on before the baseline is there: apply it, or wait for the container that holds the lock.
    const deadline = Date.now() + waitMs;
    for (;;) {
      const r = await applyUnderLock();
      if (r !== 'busy') return done(r);
      if (Date.now() >= deadline) throw new Error('baseline is being applied by another container; retry');
      await sleep(pollMs);
      const now = await readBaselineMarker();
      if (now === target()) return done('current');
      if (now !== null && !opts.waitUntilCurrent) return check(); // a baseline exists now: serve with it
    }
  }

  return () => {
    if (ready) return Promise.resolve('current');
    if (Date.now() < recheckAt) return Promise.resolve('deferred');
    inflight ??= check().finally(() => {
      inflight = undefined;
    });
    return inflight;
  };
}
