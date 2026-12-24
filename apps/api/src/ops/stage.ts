import mongoose from 'mongoose';
import { env } from '../config';
import { logger } from '../logger';
import { ensureBaseline } from '../bootstrap';
import { User } from '../core/auth/model';
import { hashPassword, randomToken } from '../core/auth/crypto';
import { generateTemporaryPassword } from '../core/auth/service';
import { Department } from '../core/org/model';
import { recordAudit } from '../core/audit/service';
import { SYSTEM_ACTOR } from '../core/http/context';
import { SAMPLE_STEPS } from '../seedSample';
import { processOutbox } from '../core/outbox/service';
import { storage } from '../core/files/storage';
import { Employee } from '../modules/hr/model';
import { DemoRecord, DemoSeedState } from './demo.model';

/**
 * First run on a deployed stage (staging readiness item 1): the official departments (DECISIONS §3) and the
 * first system admin. No sample branches, sites, positions or people — those belong to the local seed only.
 * Refuses when an active system admin already exists; the admin's temporary password is returned once.
 */
export async function bootstrapStage(input: { adminEmail: string; displayNameAr?: string }): Promise<{
  adminEmail: string;
  temporaryPassword: string;
  departments: number;
}> {
  const adminEmail = input.adminEmail.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(adminEmail)) throw new Error('adminEmail is not a valid email');
  // The baseline upserts the official departments too (so a department added later appears with the next deploy).
  const { departmentsCreated: departments } = await ensureBaseline();
  if (await User.exists({ 'roles.role': 'system_admin', status: 'active', deletedAt: null }))
    throw new Error('bootstrap refused: an active system admin already exists (use the users screen)');
  if (await User.exists({ email: adminEmail }))
    throw new Error(`bootstrap refused: a user with email ${adminEmail} already exists`);
  const it = await Department.findOne({ code: 'it' }).select('_id').lean();
  const temporaryPassword = await generateTemporaryPassword();
  const user = await User.create({
    email: adminEmail,
    displayNameAr: input.displayNameAr?.trim() || 'مدير النظام',
    passwordHash: await hashPassword(temporaryPassword),
    passwordChangedAt: new Date(),
    roles: [{ role: 'system_admin' }, { role: 'employee' }],
    departmentId: it?._id,
    mustChangePassword: true, // forced change on first login; TOTP enrolment follows from auth.mfaRequiredRoles (DECISIONS §2)
  });
  await recordAudit(SYSTEM_ACTOR, {
    action: 'create',
    resource: 'users',
    resourceId: String(user._id),
    after: { email: adminEmail, roles: ['system_admin', 'employee'] },
    meta: { bootstrap: true, stage: env().STAGE ?? null, departmentsCreated: departments },
  });
  logger.info(
    { adminEmail, departments },
    'stage bootstrapped (temporary password returned to the caller only)',
  );
  return { adminEmail, temporaryPassword, departments };
}

/** Collections the demo purge never touches: baseline config, logs that must stay append-only, counters. */
const KEEP = new Set([
  'roles',
  'workflowdefs',
  'settings',
  'auditlogs',
  'loginlogs',
  'counters',
  'demo_records',
  'demo_seed_state', // the demo seed's own progress (removed by purgeDemo)
  'tags', // baseline config [SAL §10.4]
  'baseline_state', // baseline marker and lock (core/baseline)
]);

async function snapshotIds(): Promise<Map<string, Set<string>>> {
  const db = mongoose.connection.db!;
  const out = new Map<string, Set<string>>();
  for (const c of await db.listCollections().toArray()) {
    if (KEEP.has(c.name)) continue;
    const ids = await db.collection(c.name).distinct('_id');
    out.set(c.name, new Set(ids.map(String)));
  }
  return out;
}

/** Only the staging stage may load demo people (item 3): never prod/production, never an unnamed production process. */
export function assertStagingDemoAllowed(e: { STAGE?: string; NODE_ENV: string } = env()): void {
  if (e.STAGE !== 'staging')
    throw new Error(`demo seed refused: stage is ${e.STAGE ?? '(unset)'}; only "staging" may load demo data`);
}

/**
 * Deliver the domain events the demo seed published, now, inside the seed: the notifications and the hand-off rows
 * their subscribers write (another department's queue, a Finance notice…) are then created before the tagging, so
 * they are tagged and purged with the rest. Locally `pnpm dev` delivers them on start; on staging the outbox function
 * would deliver the last ones after the seed returned, untagged. Safe beside the scheduled outbox function (each event
 * is claimed with a lease). Stops when nothing is left to claim; an event whose handler failed waits for its retry
 * like any other (bounded: 50 rounds of 200).
 */
async function deliverDemoEvents(): Promise<{ delivered: number; failed: number; unhandled: number }> {
  const total = { delivered: 0, failed: 0, unhandled: 0 };
  for (let round = 0; round < 50; round++) {
    const r = await processOutbox(200);
    total.delivered += r.delivered;
    total.failed += r.failed;
    total.unhandled += r.unhandled;
    if (r.delivered + r.failed + r.unhandled === 0) break;
  }
  return total;
}

/** The fields of a document that existed before the seed and that the seed sets (Legal's and BD's seeds name a department's manager). */
const RESTORED_FIELDS: Record<string, string[]> = { departments: ['managerUserId'] };

type FieldSnapshot = Record<string, Record<string, Record<string, unknown>>>;

async function snapshotRestoredFields(): Promise<FieldSnapshot> {
  const db = mongoose.connection.db!;
  const out: FieldSnapshot = {};
  for (const [name, fields] of Object.entries(RESTORED_FIELDS)) {
    const docs = await db
      .collection(name)
      .find({}, { projection: Object.fromEntries(fields.map((f) => [f, 1])) })
      .toArray();
    out[name] = Object.fromEntries(
      docs.map((d) => [String(d._id), Object.fromEntries(fields.map((f) => [f, d[f] ?? null]))]),
    );
  }
  return out;
}

const DEMO_STATE_ID = 'staging';
/**
 * A call starts the next step only while this much of its 900 s is left: the longest step (attendance, ~19,000 database
 * round trips) takes 3–7 minutes on Atlas M0 (100 operations a second; ~21 ms a round trip from the Lambda, DECISIONS
 * §1), then the events it published are delivered and the new documents tagged.
 */
export const DEMO_STEP_RESERVE_MS = 600_000;
const DEMO_LOCK_MS = 16 * 60_000; // longer than the function's 900 s timeout

/**
 * Tag every document that appeared since the first call (ids not in `preIds`) and is not tagged yet, and record the
 * restorable fields the seed changed on documents that existed before. Runs at the end of each call, and from
 * `purgeDemo` when a run never finished (a call cut short by its timeout tags nothing itself).
 */
async function tagSinceStart(state: {
  batch: string;
  preIds: Record<string, string[]>;
  preFields: FieldSnapshot;
}): Promise<{ tagged: Record<string, number>; restored: number }> {
  const db = mongoose.connection.db!;
  const tagged: Record<string, number> = {};
  const already = new Map<string, Set<string>>();
  for (const t of await DemoRecord.find({}, { collectionName: 1, docId: 1 }).lean()) {
    if (!already.has(t.collectionName)) already.set(t.collectionName, new Set());
    already.get(t.collectionName)!.add(String(t.docId));
  }
  for (const [name, ids] of await snapshotIds()) {
    const pre = new Set(state.preIds[name] ?? []);
    const seen = already.get(name) ?? new Set<string>();
    const fresh = new Set([...ids].filter((id) => !pre.has(id) && !seen.has(id)));
    if (!fresh.size) continue;
    const raw = await db
      .collection(name)
      .find({}, { projection: { _id: 1 } })
      .toArray();
    const docs = raw.filter((d) => fresh.has(String(d._id)));
    await DemoRecord.insertMany(
      docs.map((d) => ({ collectionName: name, docId: d._id, batch: state.batch })),
      { ordered: false },
    ).catch(() => undefined);
    tagged[name] = docs.length;
  }
  let restored = 0;
  const now = await snapshotRestoredFields();
  for (const [name, docs] of Object.entries(now)) {
    for (const [id, current] of Object.entries(docs)) {
      const was = state.preFields[name]?.[id];
      if (!was) continue; // created by the seed: tagged above, removed whole
      const changed = Object.keys(current).filter((f) => String(current[f] ?? '') !== String(was[f] ?? ''));
      if (!changed.length) continue;
      // The first value seen before the seed is kept; the value the seed left is the latest one.
      await DemoRecord.updateOne(
        { collectionName: name, docId: new mongoose.Types.ObjectId(id) },
        {
          $setOnInsert: {
            batch: state.batch,
            restore: Object.fromEntries(changed.map((f) => [f, was[f] ?? null])),
          },
          $set: { seeded: Object.fromEntries(changed.map((f) => [f, current[f] ?? null])) },
        },
        { upsert: true },
      );
      restored += 1;
    }
  }
  return { tagged, restored };
}

export interface DemoAccount {
  email: string;
  name: string;
  department: string | null;
  roles: string[];
}

/** The demo's accounts as they are once every step has run (a later step may add a role), without passwords. */
async function demoRoster(): Promise<DemoAccount[]> {
  const ids = await DemoRecord.find({ collectionName: 'users', restore: null }).distinct('docId');
  // An account still waiting for its invitation has no password to hand over (DECISIONS §49): not on the roster.
  const users = await User.find({ _id: { $in: ids }, disabledReason: { $ne: 'awaiting_activation' } })
    .select('email displayNameAr departmentId roles')
    .lean();
  const departments = new Map(
    (await Department.find().select('nameAr').lean()).map((d) => [String(d._id), d.nameAr as string]),
  );
  return users
    .map((u) => ({
      email: u.email,
      name: u.displayNameAr,
      department: u.departmentId ? (departments.get(String(u.departmentId)) ?? null) : null,
      roles: (u.roles ?? []).map((r) => r.role).filter((r) => r !== 'employee'),
    }))
    .sort(
      (a, b) =>
        (a.department ?? '').localeCompare(b.department ?? '', 'ar') || a.email.localeCompare(b.email),
    );
}

/**
 * Staging demo data: **every department's** sample people and records — the steps of `SAMPLE_STEPS`, the same list as
 * `pnpm seed` — each account with its own random password, returned once by the call that set it (never stored, never
 * logged). Atlas M0 serves 100 operations a second and the whole set is ~63,000, more than one call's 900 s: each call
 * runs the next steps while `DEMO_STEP_RESERVE_MS` of its time is left, delivers the events they published, tags what
 * appeared since the first call, and returns `done: false` until every step has run; `scripts/seed-staging-demo.sh`
 * calls it again until `done` and prints the accounts. A field the seed set on a document that existed before (a
 * department's manager) is tagged with its previous value, so `purgeDemo` undoes exactly what the seed did.
 */
export async function seedStagingDemo(opts: { remainingMs?: () => number; maxSteps?: number } = {}): Promise<{
  batch: string;
  done: boolean;
  ran: string[];
  remaining: string[];
  accounts: { email: string; password: string }[];
  roster?: DemoAccount[];
  tagged: Record<string, number>;
  restored: number;
  events: { delivered: number; failed: number; unhandled: number };
  ms: number;
}> {
  assertStagingDemoAllowed();
  const started = Date.now();
  const remainingMs = opts.remainingMs ?? (() => Number.POSITIVE_INFINITY);
  const now = new Date();
  let state = await DemoSeedState.findById(DEMO_STATE_ID).lean();
  if (state?.finishedAt)
    throw new Error(
      `demo seed refused: the demo data is already loaded (batch ${state.batch}); run purgeDemo first to load it again`,
    );
  if (!state) {
    const earlier = await DemoRecord.findOne().select('batch').lean();
    if (earlier)
      throw new Error(
        `demo seed refused: demo data of an earlier run is present (batch ${earlier.batch}); run purgeDemo first`,
      );
    if (await Employee.exists({}))
      throw new Error(
        'demo seed refused: the database already holds employees; the demo needs an empty HR (the sample people would be skipped)',
      );
    await ensureBaseline(); // roles, workflows, lists and the official departments
    const preIds = Object.fromEntries([...(await snapshotIds())].map(([name, ids]) => [name, [...ids]]));
    try {
      await DemoSeedState.create({
        _id: DEMO_STATE_ID,
        batch: now.toISOString(),
        startedAt: now,
        done: [],
        preIds,
        preFields: await snapshotRestoredFields(),
        lockedUntil: new Date(now.getTime() + DEMO_LOCK_MS),
      });
    } catch {
      throw new Error('demo seed refused: another call started the demo seed at the same moment');
    }
    state = (await DemoSeedState.findById(DEMO_STATE_ID).lean())!;
  } else {
    const locked = await DemoSeedState.findOneAndUpdate(
      { _id: DEMO_STATE_ID, finishedAt: null, $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }] },
      { $set: { lockedUntil: new Date(now.getTime() + DEMO_LOCK_MS) } },
      { returnDocument: 'after' },
    ).lean();
    if (!locked)
      throw new Error(
        `demo seed refused: another call is running (until ${state.lockedUntil?.toISOString() ?? '?'}); wait for it`,
      );
    state = locked;
  }
  const passwords = new Map<string, string>();
  const passwordFor = (email: string) => {
    const p = passwords.get(email) ?? `Demo-${randomToken(9)}`;
    passwords.set(email, p);
    return p;
  };
  const ran: string[] = [];
  try {
    for (const step of SAMPLE_STEPS) {
      if (state.done.includes(step.key)) continue;
      if (opts.maxSteps !== undefined && ran.length >= opts.maxSteps) break;
      if (remainingMs() < DEMO_STEP_RESERVE_MS) break;
      await step.run(passwordFor);
      await DemoSeedState.updateOne({ _id: DEMO_STATE_ID }, { $addToSet: { done: step.key } });
      ran.push(step.key);
    }
    const events = await deliverDemoEvents();
    const { tagged, restored } = await tagSinceStart({
      batch: state.batch,
      preIds: state.preIds as Record<string, string[]>,
      preFields: state.preFields as FieldSnapshot,
    });
    const doneKeys = new Set([...state.done, ...ran]);
    const remaining = SAMPLE_STEPS.map((s) => s.key).filter((k) => !doneKeys.has(k));
    const done = remaining.length === 0;
    if (done) await DemoSeedState.updateOne({ _id: DEMO_STATE_ID }, { $set: { finishedAt: new Date() } });
    const accounts = [...passwords.entries()].map(([email, password]) => ({ email, password }));
    const ms = Date.now() - started;
    logger.info(
      { batch: state.batch, ran, remaining, tagged, restored, events, ms, accounts: accounts.length },
      'staging demo data loaded (passwords returned to the caller only)',
    );
    return {
      batch: state.batch,
      done,
      ran,
      remaining,
      accounts,
      ...(done ? { roster: await demoRoster() } : {}),
      tagged,
      restored,
      events,
      ms,
    };
  } finally {
    await DemoSeedState.updateOne({ _id: DEMO_STATE_ID }, { $set: { lockedUntil: null } });
  }
}

/**
 * Remove exactly what the demo seed did (item 3): every tagged document, the stored file of every tagged attachment
 * (the sample PDFs and the generated certificates and quotes), and the previous value of every field the seed set on a
 * document that existed before it. Baseline config, counters, real users and the audit and login logs stay. A run
 * that never finished is tagged first (what a call cut short left behind belongs to the seed). Refused while a seed
 * call is running.
 */
export async function purgeDemo(): Promise<{
  removed: Record<string, number>;
  files: number;
  restoredFields: number;
}> {
  const db = mongoose.connection.db!;
  const state = await DemoSeedState.findById(DEMO_STATE_ID).lean();
  if (state?.lockedUntil && state.lockedUntil > new Date())
    throw new Error(
      `demo purge refused: a demo seed call is running (until ${state.lockedUntil.toISOString()})`,
    );
  if (state && !state.finishedAt)
    await tagSinceStart({
      batch: state.batch,
      preIds: state.preIds as Record<string, string[]>,
      preFields: state.preFields as FieldSnapshot,
    });
  const removed: Record<string, number> = {};
  const tags = await DemoRecord.find().lean();
  const byCollection = new Map<string, unknown[]>();
  let restoredFields = 0;
  for (const t of tags) {
    if (t.restore) {
      const restore = t.restore as Record<string, unknown>;
      const seeded = (t.seeded ?? {}) as Record<string, unknown>;
      for (const [field, previous] of Object.entries(restore)) {
        // Only while the field still holds what the seed left: a value set since by hand is kept.
        const r = await db
          .collection(t.collectionName)
          .updateOne(
            { _id: t.docId as never, [field]: seeded[field] as never },
            previous === null ? { $unset: { [field]: '' } } : { $set: { [field]: previous } },
          );
        restoredFields += r.modifiedCount;
      }
      continue;
    }
    byCollection.set(t.collectionName, [...(byCollection.get(t.collectionName) ?? []), t.docId]);
  }
  let files = 0;
  const attachmentIds = byCollection.get('attachments') ?? [];
  if (attachmentIds.length) {
    const keys = await db
      .collection('attachments')
      .find({ _id: { $in: attachmentIds as never[] } }, { projection: { key: 1 } })
      .toArray();
    for (const { key } of keys) {
      if (typeof key !== 'string' || !key) continue;
      try {
        await storage().delete(key);
        files += 1;
      } catch (err) {
        logger.warn({ err, key }, 'demo purge: stored file not deleted');
      }
    }
  }
  for (const [name, ids] of byCollection) {
    if (KEEP.has(name)) continue;
    const r = await db.collection(name).deleteMany({ _id: { $in: ids as never[] } });
    removed[name] = r.deletedCount ?? 0;
  }
  await DemoRecord.deleteMany({});
  await DemoSeedState.deleteMany({});
  await recordAudit(SYSTEM_ACTOR, {
    action: 'delete',
    resource: 'demo_data',
    meta: { removed, files, restoredFields, stage: env().STAGE ?? null },
  });
  logger.info({ removed, files, restoredFields }, 'demo data purged');
  return { removed, files, restoredFields };
}
