import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { DEPARTMENT_CODES, DEPARTMENT_NAMES_AR } from '@eayni/shared';
import {
  baselineDefinitions,
  baselineGate,
  baselineHash,
  ensureBaseline,
  ensureDepartments,
} from '../../bootstrap';
import { Department } from '../org/model';
import { BaselineState } from './model';
import {
  createBaselineGate,
  hashBaselineDefinitions,
  readBaselineMarker,
  releaseBaselineLock,
  tryAcquireBaselineLock,
  writeBaselineMarker,
  type BaselineGateOptions,
} from './service';

/**
 * Staging cold starts (2026-12-08): every new Lambda container ran the whole baseline before serving, ~25 s on Atlas M0
 * when the dashboard's burst of ~20 requests started ~20 containers at once, so API Gateway answered 503 at 29 s.
 * The baseline marker and lock (core/baseline/service.ts) — each "container" below is one gate.
 */
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function counter(delayMs = 0, failFirst = false) {
  const c = { runs: 0, finished: 0 };
  const apply = async () => {
    c.runs++;
    await sleep(delayMs);
    if (failFirst && c.runs === 1) throw new Error('atlas hiccup');
    c.finished++;
  };
  return { c, apply };
}

/** One container running code whose baseline hash is NEW. */
const container = (apply: () => Promise<unknown>, extra: Partial<BaselineGateOptions> = {}) =>
  createBaselineGate({ hash: 'NEW', apply, hasBaseline: async () => true, pollMs: 20, ...extra });

afterEach(() => {
  mongoose.set('debug', false);
});

describe('baseline marker on cold start', () => {
  it('equal marker → one findOne, no upserts; later requests in the container touch nothing', async () => {
    await writeBaselineMarker(baselineHash());
    const ops: string[] = [];
    mongoose.set('debug', (collection: string, method: string) => void ops.push(`${collection}.${method}`));
    const gate = baselineGate(); // the real gate: real definitions, real apply
    expect(await gate()).toBe('current');
    expect(await gate()).toBe('current');
    mongoose.set('debug', false);
    expect(ops).toEqual(['baseline_state.findOne']);
  });

  it('different marker (a new deploy) → applied once, marker updated, lock released; the container stops checking', async () => {
    await writeBaselineMarker('OLD');
    const { c, apply } = counter();
    const gate = container(apply);
    expect(await gate()).toBe('applied');
    expect(c.runs).toBe(1);
    expect(await readBaselineMarker()).toBe('NEW');
    expect(await gate()).toBe('current');
    expect(c.runs).toBe(1);
    const lock = await BaselineState.findById('lock').lean();
    expect(lock!.leaseUntil!.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('the real gate on an outdated marker applies the real baseline and records this code’s hash', async () => {
    await writeBaselineMarker('OLD');
    expect(await baselineGate()()).toBe('applied');
    expect(await readBaselineMarker()).toBe(baselineHash());
    expect((await Department.find().select('code').lean()).map((d) => d.code).sort()).toEqual(
      [...DEPARTMENT_CODES].sort(),
    );
  });

  it('parallel cold starts on a new deploy → exactly one runs it; the others serve at once with the current baseline', async () => {
    await writeBaselineMarker('OLD');
    const { c, apply } = counter(300);
    const gates = Array.from({ length: 5 }, () => container(apply, { leaseMs: 100 }));
    const results = await Promise.all(
      gates.map((g) => g().then((r) => ({ r, finishedWhenServed: c.finished }))),
    );
    expect(c.runs).toBe(1);
    expect(results.filter((x) => x.r === 'applied')).toHaveLength(1);
    const served = results.filter((x) => x.r === 'deferred');
    expect(served).toHaveLength(4);
    expect(served.every((x) => x.finishedWhenServed === 0)).toBe(true); // they did not wait for the apply
    expect(await readBaselineMarker()).toBe('NEW');
    // After one lease the others look again and find the marker current; nobody applies twice.
    await sleep(120);
    expect(await gates[results.findIndex((x) => x.r === 'deferred')]()).toBe('current');
    expect(c.runs).toBe(1);
  });

  it('two parallel cold starts → one run', async () => {
    await writeBaselineMarker('OLD');
    const { c, apply } = counter(200);
    const [a, b] = await Promise.all([container(apply)(), container(apply)()]);
    expect([a, b].sort()).toEqual(['applied', 'deferred']);
    expect(c.runs).toBe(1);
  });

  it('missing marker on a fresh database → applied before the first request; a parallel cold start waits for it', async () => {
    const { c, apply } = counter(200);
    const fresh = { hasBaseline: async () => false };
    const results = await Promise.all(
      [container(apply, fresh), container(apply, fresh)].map((g) =>
        g().then((r) => ({ r, finishedWhenServed: c.finished })),
      ),
    );
    expect(c.runs).toBe(1);
    expect(results.map((x) => x.r).sort()).toEqual(['applied', 'current']);
    expect(results.every((x) => x.finishedWhenServed === 1)).toBe(true); // nobody served before the baseline existed
    expect(await readBaselineMarker()).toBe('NEW');
  });

  it('missing marker on a database that already has a baseline (before the marker existed) → served at once, one applies', async () => {
    const { c, apply } = counter(200);
    const results = await Promise.all(
      [container(apply), container(apply)].map((g) =>
        g().then((r) => ({ r, finishedWhenServed: c.finished })),
      ),
    );
    expect(c.runs).toBe(1);
    expect(results.find((x) => x.r === 'deferred')!.finishedWhenServed).toBe(0);
    expect(await readBaselineMarker()).toBe('NEW');
  });

  it('the lease is renewed while applying; a dead holder’s lease expires and the next container takes over', async () => {
    await writeBaselineMarker('OLD');
    const slow = counter(300);
    const running = container(slow.apply, { leaseMs: 90 })();
    await sleep(200); // past the first lease: still held thanks to the renewal
    const other = counter();
    expect(await container(other.apply, { leaseMs: 90 })()).toBe('deferred');
    expect(await running).toBe('applied');
    expect(other.c.runs).toBe(0);

    // A container killed mid-apply (Lambda timeout) never releases: its lease ends and another one applies.
    await writeBaselineMarker('OLDER');
    // A lease long enough that a loaded CI runner still asks within it, and a wait just past it.
    expect(await tryAcquireBaselineLock('killed-container', 'NEW', 300)).toBe(true);
    expect(await container(other.apply)()).toBe('deferred');
    await sleep(350);
    expect(await container(other.apply)()).toBe('applied');
    expect(other.c.runs).toBe(1);
  });

  it('a failed update still serves the request, frees the lock and is retried after the lease', async () => {
    await writeBaselineMarker('OLD');
    const { c, apply } = counter(0, true);
    // A lease long enough that the lock calls between the two first requests never outlast it on a slow CI runner
    // (main's run of 5b96231 saw 'applied' at the second request with a 50 ms lease).
    const gate = container(apply, { leaseMs: 1_000 });
    expect(await gate()).toBe('deferred');
    expect(await tryAcquireBaselineLock('someone-else', 'NEW')).toBe(true); // the lock was released
    await releaseBaselineLock('someone-else');
    expect(await gate()).toBe('deferred'); // within the lease: no retry on every request
    expect(c.runs).toBe(1);
    await sleep(1_100);
    expect(await gate()).toBe('applied');
    expect(c.runs).toBe(2);
  });

  it('a failure on a fresh database fails the request and the next request retries (go-live F4)', async () => {
    const { c, apply } = counter(0, true);
    const gate = container(apply, { hasBaseline: async () => false });
    await expect(gate()).rejects.toThrow('atlas hiccup');
    expect(await gate()).toBe('applied');
    expect(c.runs).toBe(2);
  });

  it('a fresh database whose holder never finishes → the waiting container gives up instead of hanging', async () => {
    expect(await tryAcquireBaselineLock('stuck-container', 'NEW', 10_000)).toBe(true);
    const { c, apply } = counter();
    await expect(container(apply, { hasBaseline: async () => false, waitMs: 100 })()).rejects.toThrow(
      /another container/,
    );
    expect(c.runs).toBe(0);
  });

  it('the post-deploy baseline function waits for a container that holds the lock, then returns current', async () => {
    await writeBaselineMarker('OLD');
    const { c, apply } = counter(200);
    const api = container(apply)();
    await sleep(50);
    expect(await container(apply, { waitUntilCurrent: true })()).toBe('current');
    expect(await api).toBe('applied');
    expect(c.runs).toBe(1);
  });
});

describe('the baseline upserts the official departments [DECISIONS §3]', () => {
  it('creates every missing department of DEPARTMENT_CODES, never renames an existing one, and records the marker', async () => {
    await Department.create({ code: 'hr', nameAr: 'إدارة الموارد البشرية', active: true });
    const r = await ensureBaseline();
    expect(r.departmentsCreated).toBe(DEPARTMENT_CODES.length - 1);
    const rows = await Department.find().lean();
    expect(rows.map((d) => d.code).sort()).toEqual([...DEPARTMENT_CODES].sort());
    expect(rows.find((d) => d.code === 'hr')!.nameAr).toBe('إدارة الموارد البشرية');
    expect(rows.find((d) => d.code === 'it')!.nameAr).toBe(DEPARTMENT_NAMES_AR.it);
    expect(await readBaselineMarker()).toBe(baselineHash());
    expect((await ensureBaseline()).departmentsCreated).toBe(0);
  });

  it('a department registered after the first bootstrap changes the hash, so the next deploy creates it', async () => {
    const defs = baselineDefinitions();
    expect(hashBaselineDefinitions(baselineDefinitions())).toBe(baselineHash()); // deterministic
    // Legal and Governance joined DEPARTMENT_CODES on 2026-12-08 (DECISIONS §3, §33): part of the baseline itself.
    expect(defs.departments.map((d) => d.code)).toEqual(expect.arrayContaining(['legal', 'governance']));
    const later = {
      ...defs,
      departments: [...defs.departments, { code: 'later_dept', nameAr: 'قسم يُسجَّل لاحقاً' }],
    };
    expect(hashBaselineDefinitions(later)).not.toBe(baselineHash());
    await ensureBaseline();
    expect(await Department.findOne({ code: 'governance' }).lean()).not.toBeNull();
    expect(await ensureDepartments(later.departments)).toBe(1);
    expect((await Department.findOne({ code: 'later_dept' }).lean())!.nameAr).toBe('قسم يُسجَّل لاحقاً');
  });
});

describe('the deploy applies the baseline before any request reaches the new code', () => {
  it('serverless.yml declares the baseline function; first-deploy invokes it after the last deploy, before the web and the smoke checks', () => {
    const root = fileURLToPath(new URL('../../../../../', import.meta.url));
    const yml = readFileSync(root + 'serverless.yml', 'utf8');
    expect(yml).toMatch(
      /\n {2}baseline:\n {4}handler: apps\/api\/src\/handlers\/bootstrap\.baselineHandler\n {4}timeout: 120\n/,
    );
    const first = readFileSync(root + 'scripts/first-deploy.sh', 'utf8');
    const invoke = first.indexOf('aws lambda invoke');
    expect(invoke).toBeGreaterThan(first.lastIndexOf('serverless deploy'));
    expect(invoke).toBeLessThan(first.indexOf('"$HERE/deploy-web.sh"'));
    expect(first).toContain('${SERVICE}-${STAGE}-baseline');
    expect(first).toContain('--cli-read-timeout 150'); // longer than the function's 120 s, so the CLI never re-invokes
    const smoke = readFileSync(root + 'scripts/smoke-staging.sh', 'utf8');
    expect(smoke).toContain('first request');
    expect(smoke).toContain('aws lambda get-account-settings --query AccountLimit.ConcurrentExecutions');
    expect(smoke).toContain('LIMIT - 2 < 20 ? LIMIT - 2 : 20'); // min(20, limit - 2)
    expect(smoke).toContain("$1 != 401 || $2 > 10"); // strict: any 503 or any request over 10 s fails
  });
});
