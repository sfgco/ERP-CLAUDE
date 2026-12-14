import { describe, expect, it } from 'vitest';
import { DEPARTMENT_CODES } from '@eayni/shared';
import request from 'supertest';
import { resetEnvCache } from '../config';
import { auth, loginAs, makeDepartment, makeUser, testApp, tokenFromCookies } from '../test/helpers';
import { existsSync } from 'node:fs';
import mongoose from 'mongoose';
import { BSON } from 'mongodb';
import {
  DEMO_STEP_RESERVE_MS,
  assertStagingDemoAllowed,
  bootstrapStage,
  purgeDemo,
  seedStagingDemo,
} from './stage';
import { DemoRecord, DemoSeedState } from './demo.model';
import { SAMPLE_STEPS } from '../seedSample';
import { ensureBaseline } from '../bootstrap';
import { storage } from '../core/files/storage';
import type { LocalStorageAdapter } from '../core/files/storage';
import { User } from '../core/auth/model';
import { AuditLog } from '../core/audit/model';
import { Branch, Department, Position, Site, Unit } from '../core/org/model';
import { Employee } from '../modules/hr/model';

const app = () => testApp();

describe('staging readiness 1 — bootstrap Lambda: departments + first admin, once', () => {
  it('creates the DECISIONS §3 departments and one system admin with a temporary password; never sample data; audited', async () => {
    const r = await bootstrapStage({ adminEmail: 'Admin@Eayni.SA' });
    expect(r.adminEmail).toBe('admin@eayni.sa');
    expect(r.departments).toBe(DEPARTMENT_CODES.length); // twelve: DECISIONS §3, Legal (§33) and Governance (2026-12-08)
    expect(r.temporaryPassword.length).toBeGreaterThanOrEqual(12);
    const codes = (await Department.find().select('code').lean()).map((d) => d.code).sort();
    expect(codes).toEqual([...DEPARTMENT_CODES].sort()); // DECISIONS §3, Legal and Governance — every stage creates them
    // No sample branches, sites, positions or people.
    expect(await Branch.countDocuments()).toBe(0);
    expect(await Site.countDocuments()).toBe(0);
    expect(await Position.countDocuments()).toBe(0);
    expect(await Employee.countDocuments()).toBe(0);
    const admin = await User.findOne({ email: 'admin@eayni.sa' }).lean();
    expect(admin?.mustChangePassword).toBe(true);
    expect(admin?.roles.map((x) => x.role).sort()).toEqual(['employee', 'system_admin']);
    expect(
      await AuditLog.countDocuments({
        resource: 'users',
        resourceId: String(admin!._id),
        'meta.bootstrap': true,
        system: true,
      }),
    ).toBe(1);
    // The temporary password logs in and forces a change (TOTP enrolment then follows from auth.mfaRequiredRoles).
    const login = await request(app())
      .post('/api/v1/auth/login')
      .send({ email: 'admin@eayni.sa', password: r.temporaryPassword });
    expect(login.status).toBe(200);
    const me = await request(app())
      .get('/api/v1/auth/me')
      .set(auth(tokenFromCookies(login)));
    expect(me.body.mustChangePassword).toBe(true);
    // Second run: refused, nothing changes.
    await expect(bootstrapStage({ adminEmail: 'second@eayni.sa' })).rejects.toThrow(/already exists/);
    expect(await User.countDocuments({ 'roles.role': 'system_admin' })).toBe(1);
    expect(await Department.countDocuments()).toBe(DEPARTMENT_CODES.length);
  });

  it('refuses when an active system admin already exists, and rejects a bad email', async () => {
    await makeUser('root@eayni.local', [{ role: 'system_admin' }]);
    await expect(bootstrapStage({ adminEmail: 'new@eayni.sa' })).rejects.toThrow(
      /system admin already exists/,
    );
    expect(await User.countDocuments({ email: 'new@eayni.sa' })).toBe(0);
    await expect(bootstrapStage({ adminEmail: 'not-an-email' })).rejects.toThrow(/valid email/);
  });
});

describe('staging readiness 3 — demo data only on staging, random passwords, purgeable', () => {
  it('is refused outside the staging stage', async () => {
    expect(() => assertStagingDemoAllowed({ NODE_ENV: 'production', STAGE: 'prod' })).toThrow(/refused/);
    expect(() => assertStagingDemoAllowed({ NODE_ENV: 'production', STAGE: 'production' })).toThrow(
      /refused/,
    );
    expect(() => assertStagingDemoAllowed({ NODE_ENV: 'production' })).toThrow(/refused/);
    expect(() => assertStagingDemoAllowed({ NODE_ENV: 'development' })).toThrow(/refused/);
    expect(() => assertStagingDemoAllowed({ NODE_ENV: 'production', STAGE: 'staging' })).not.toThrow();
    await expect(seedStagingDemo()).rejects.toThrow(/refused/); // env has no STAGE in tests
  });

  it('loads every department over several calls with one random password per account, and purgeDemo puts the database back exactly', async () => {
    app(); // module handlers (workflow relations, record access, subscribers) are registered by createApp, as in the Lambda's registerModules()
    await makeUser('root@eayni.local', [{ role: 'system_admin' }]); // a real admin that must survive the purge
    await ensureBaseline();
    process.env.STAGE = 'staging';
    resetEnvCache();
    try {
      const before = await contentSnapshot();
      // Call 1 stops after three steps; call 2 has less than the reserve left and starts none; call 3 finishes.
      const r1 = await seedStagingDemo({ maxSteps: 3 });
      expect(r1).toMatchObject({ done: false, ran: ['org', 'hr', 'opsRoles'] });
      expect(r1.roster).toBeUndefined();
      expect(r1.accounts.length).toBeGreaterThan(20); // HR's sample people get their passwords in the call that made them
      const r2 = await seedStagingDemo({ remainingMs: () => DEMO_STEP_RESERVE_MS - 1 });
      expect(r2).toMatchObject({ done: false, ran: [], accounts: [] });
      expect(r2.remaining).toEqual(r1.remaining);
      const r3 = await seedStagingDemo();
      expect(r3.done).toBe(true);
      expect([...r1.ran, ...r3.ran]).toEqual(SAMPLE_STEPS.map((s) => s.key)); // every department, once, in order
      expect(r3.remaining).toEqual([]);
      await expect(seedStagingDemo()).rejects.toThrow(/already loaded/);

      // One password per account, the last call that set it wins; every demo account has one, none is the local one.
      const passwords = new Map([...r1.accounts, ...r3.accounts].map((a) => [a.email, a.password]));
      const roster = r3.roster!;
      expect(roster.length).toBeGreaterThan(30);
      expect([...passwords.keys()].sort()).toEqual(roster.map((a) => a.email).sort());
      expect(new Set(passwords.values()).size).toBe(passwords.size);
      for (const p of passwords.values()) expect(p).not.toBe('Sample12345!');
      expect(roster.every((a) => a.department)).toBe(true);
      // The people of the departments added after 2026-11-08 are there too (Legal, Governance, Business Development).
      for (const email of [
        'layan@eayni.local',
        'bassam@eayni.local',
        'nawaf@eayni.local',
        'shahad@eayni.local',
      ])
        expect(passwords.has(email), email).toBe(true);
      const omar = { email: 'omar@eayni.local', password: passwords.get('omar@eayni.local')! };
      const testerFrom = new Date();
      const ok = await request(app()).post('/api/v1/auth/login').send(omar);
      expect(ok.status).toBe(200);
      expect(
        (
          await request(app())
            .post('/api/v1/auth/login')
            .send({ email: omar.email, password: 'Sample12345!' })
        ).status,
      ).toBe(401);

      // Every department's records, as `pnpm seed` makes them.
      const tagged = { ...r1.tagged };
      for (const [k, n] of Object.entries(r3.tagged)) tagged[k] = (tagged[k] ?? 0) + n;
      for (const name of [
        'employees',
        'attendancepunches',
        'hrrequests',
        'payrollruns',
        'jobrequisitions',
        'offboardings', // HR
        'tasks',
        'tickets',
        'news',
        'employeereports', // portal
        'customers',
        'opportunities',
        'salesrequests',
        'quotes',
        'salescontracts', // Sales / CRM
        'csconversations',
        'cstransfers', // Customer Service
        'opsjobs',
        'opsvisits',
        'opscontainers',
        'opsvehicles', // Operations
        'finrequests',
        'finpayments',
        'invoices',
        'finreceipts', // Finance 1 and 2
        'prcrequests',
        'prcorders',
        'prcquotes', // Procurement
        'itcases',
        'itassets',
        'itprojects', // IT
        'mktprojects',
        'mktcampaigns', // Marketing
        'susinitiatives',
        'susentities',
        'suscertificates', // Sustainability
        'legalrequests', // Legal
        'govtasks',
        'govnotices',
        'targets', // Governance (and the one target store)
      ])
        expect(tagged[name] ?? 0, name).toBeGreaterThan(0);
      expect(await DemoRecord.countDocuments({ restore: { $ne: null } })).toBeGreaterThanOrEqual(3); // the managers of Legal, Governance, BD
      expect(existsSync((storage() as LocalStorageAdapter).pathFor('seed/cs-sample-contract.pdf'))).toBe(
        true,
      );

      const purged = await purgeDemo();
      expect(purged.removed.employees).toBeGreaterThan(30);
      expect(purged.files).toBeGreaterThan(0);
      expect(purged.restoredFields).toBeGreaterThanOrEqual(3);
      expect(existsSync((storage() as LocalStorageAdapter).pathFor('seed/cs-sample-contract.pdf'))).toBe(
        false,
      ); // the stored files go too
      // Exactly what the seed did is undone: no document added, none lost, none left changed — except the baseline's
      // own `updatedAt` (the first call re-applies the baseline, as every deploy does).
      // What testers do after the seed is theirs, not the seed's, and stays: here the session of the login above.
      const testerSessions = await mongoose.connection
        .db!.collection('sessions')
        .find({ createdAt: { $gte: testerFrom } })
        .toArray();
      expect(testerSessions).toHaveLength(1);
      const after = await contentSnapshot();
      after.get('sessions')?.delete(String(testerSessions[0]._id));
      expect(diffSnapshots(before, after)).toEqual({ added: [], removed: [], changed: [] });
      expect(await User.countDocuments({ email: 'root@eayni.local' })).toBe(1);
      expect(await DemoRecord.countDocuments()).toBe(0);
      expect(await DemoSeedState.countDocuments()).toBe(0);
      expect(await AuditLog.countDocuments({ resource: 'demo_data', action: 'delete' })).toBe(1);
      expect(await AuditLog.countDocuments({ resource: 'hr.employees' })).toBeGreaterThan(0); // append-only log kept
      expect(
        (
          await request(app())
            .get('/api/v1/auth/me')
            .set(auth(tokenFromCookies(ok)))
        ).status,
      ).toBe(401); // session gone with its user
    } finally {
      delete process.env.STAGE;
      resetEnvCache();
    }
  }, 300_000);

  it('refuses over data of an earlier run, over existing employees and beside a running call; a purge after an interrupted run removes what it left', async () => {
    app();
    await ensureBaseline();
    process.env.STAGE = 'staging';
    resetEnvCache();
    try {
      // Tags of an earlier run (the 2026-11-08 seed kept no progress record): purge first.
      await DemoRecord.create({
        collectionName: 'tasks',
        docId: new mongoose.Types.ObjectId(),
        batch: 'old',
      });
      await expect(seedStagingDemo()).rejects.toThrow(/earlier run.*purgeDemo first/);
      await purgeDemo();
      // Employees that are not the demo's: the HR sample would be skipped.
      const dept = await makeDepartment('hr-x', 'قسم');
      await Employee.collection.insertOne({
        departmentId: dept._id,
        workEmail: 'real@eayni.sa',
        createdAt: new Date(),
      });
      await expect(seedStagingDemo()).rejects.toThrow(/already holds employees/);
      await Employee.deleteMany({});

      const before = await contentSnapshot();
      const r = await seedStagingDemo({ maxSteps: 1 });
      expect(r).toMatchObject({ done: false, ran: ['org'] });
      expect(await Branch.countDocuments()).toBe(1);
      // A call in progress holds the lock: a second call and the purge wait.
      await DemoSeedState.updateOne(
        { _id: 'staging' },
        { $set: { lockedUntil: new Date(Date.now() + 60_000) } },
      );
      await expect(seedStagingDemo()).rejects.toThrow(/another call is running/);
      await expect(purgeDemo()).rejects.toThrow(/seed call is running/);
      // That call is cut short by its timeout after writing a document it never tagged; the lock expires.
      await DemoSeedState.updateOne({ _id: 'staging' }, { $set: { lockedUntil: new Date(Date.now() - 1) } });
      await Unit.create({ departmentId: dept._id, nameAr: 'وحدة من استدعاء انقطع', active: true });
      const purged = await purgeDemo();
      expect(purged.removed.units).toBe(1);
      expect(diffSnapshots(before, await contentSnapshot())).toEqual({ added: [], removed: [], changed: [] });
      expect(await DemoSeedState.countDocuments()).toBe(0);
    } finally {
      delete process.env.STAGE;
      resetEnvCache();
    }
  });
});

describe('the local seed and the staging demo run one list', () => {
  it('seed.ts runs no department seed of its own, and every seed module is reached from SAMPLE_STEPS', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const dir = fileURLToPath(new URL('../', import.meta.url));
    const imports = (f: string) =>
      [...readFileSync(dir + f, 'utf8').matchAll(/from '\.\/(seed[A-Z]\w*)'/g)].map((m) => m[1]);
    expect(imports('seed.ts')).toEqual(['seedSample']);
    const modules = readdirSync(dir)
      .filter((f) => /^seed[A-Z]\w*\.ts$/.test(f) && !f.endsWith('.test.ts') && f !== 'seedSample.ts')
      .map((f) => f.replace(/\.ts$/, ''));
    const reached = new Set([
      'seedSample',
      ...modules.flatMap((m) => imports(m + '.ts')),
      ...imports('seedSample.ts'),
    ]);
    for (const m of modules) expect(reached.has(m), `${m} is not run by SAMPLE_STEPS`).toBe(true);
  });
});

/**
 * Every document of every collection the purge must leave as it was: logs, counters and the demo's own records aside,
 * and the outbox, whose earlier events the seed's delivery hands to their subscribers as the outbox function would.
 */
async function contentSnapshot(): Promise<Map<string, Map<string, string>>> {
  const skip = new Set([
    'auditlogs',
    'loginlogs',
    'counters',
    'baseline_state',
    'demo_records',
    'demo_seed_state',
    'outboxes',
  ]);
  const db = mongoose.connection.db!;
  const out = new Map<string, Map<string, string>>();
  for (const c of await db.listCollections().toArray()) {
    if (skip.has(c.name)) continue;
    const docs = await db.collection(c.name).find({}).toArray();
    out.set(
      c.name,
      new Map(
        docs.map((d) => {
          const { updatedAt: _ignored, ...rest } = d;
          return [String(d._id), BSON.EJSON.stringify(rest)];
        }),
      ),
    );
  }
  return out;
}

function diffSnapshots(a: Map<string, Map<string, string>>, b: Map<string, Map<string, string>>) {
  const added: string[] = [];
  const removed: string[] = [];
  const changed: string[] = [];
  for (const name of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(name) ?? new Map<string, string>();
    const y = b.get(name) ?? new Map<string, string>();
    for (const [id, v] of y) {
      if (!x.has(id)) added.push(`${name}/${id}`);
      else if (x.get(id) !== v) changed.push(`${name}/${id}`);
    }
    for (const id of x.keys()) if (!y.has(id)) removed.push(`${name}/${id}`);
  }
  return { added, removed, changed };
}

describe('staging readiness 2/4/5 — scripts and config', () => {
  it('first-deploy handles the app-url chicken-and-egg; deploy-web never deletes; prune and smoke exist; the stack exposes the API URL and the one-off functions', async () => {
    const { readFileSync, statSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const root = fileURLToPath(new URL('../../../../', import.meta.url));
    for (const f of [
      'scripts/first-deploy.sh',
      'scripts/prune-web-assets.sh',
      'scripts/deploy-web.sh',
      'scripts/smoke-staging.sh',
    ])
      expect(statSync(root + f).mode & 0o111, `${f} executable`).not.toBe(0);
    const first = readFileSync(root + 'scripts/first-deploy.sh', 'utf8');
    expect(first).toContain('placeholder');
    // the web URL is the stack output WebUrl (custom domain or CloudFront domain); HttpApiUrl is emitted by the
    // framework for httpApi events, so serverless.yml must not declare it again (CloudFormation rejects the merge)
    expect(first).toContain('stack_output WebUrl');
    expect(first).toContain('stack_output HttpApiUrl');
    expect(first).toContain('ensure-secrets.sh');
    expect(first).toContain('deploy-web.sh');
    expect(first).toContain('smoke-staging.sh');
    expect((first.match(/serverless deploy/g) ?? []).length).toBeGreaterThanOrEqual(2);
    const deploy = readFileSync(root + 'scripts/deploy-web.sh', 'utf8');
    expect(deploy).not.toMatch(/s3 sync[^\n]*--delete/);
    const prune = readFileSync(root + 'scripts/prune-web-assets.sh', 'utf8');
    expect(prune).toContain('_deploy/files.txt');
    expect(prune).toContain('LastModified');
    const smoke = readFileSync(root + 'scripts/smoke-staging.sh', 'utf8');
    expect(smoke).toContain('PASS (IPv6)');
    expect(smoke).toContain('session ip');
    const yml = readFileSync(root + 'serverless.yml', 'utf8');
    for (const must of [
      'WebUrl:',
      'bootstrap:',
      'seedStagingDemo:',
      'purgeDemo:',
      'handlers/bootstrap.handler',
    ])
      expect(yml).toContain(must);
    expect(yml).not.toMatch(/^\s{4}HttpApiUrl:/m);
    expect(
      statSync(root + 'scripts/ensure-secrets.sh').mode & 0o111,
      'ensure-secrets.sh executable',
    ).not.toBe(0);
    // The demo seed runs over several calls of Lambda's longest timeout; its script keeps the passwords off the disk.
    expect(yml).toMatch(/seedStagingDemo:\n\s+handler: [^\n]+\n\s+timeout: 900/);
    expect(yml).toMatch(/purgeDemo:\n\s+handler: [^\n]+\n\s+timeout: 900/);
    const demo = readFileSync(root + 'scripts/seed-staging-demo.sh', 'utf8');
    expect(
      statSync(root + 'scripts/seed-staging-demo.sh').mode & 0o111,
      'seed-staging-demo.sh executable',
    ).not.toBe(0);
    expect(demo).toContain('AWS_MAX_ATTEMPTS=1'); // a CLI retry never starts a second invocation
    expect(demo).toContain('/dev/fd/3'); // the answer goes to a pipe, never to a file
    expect(demo).not.toMatch(/\btee\b|mktemp|> *"?\$?[A-Za-z_./-]*\.json/);
    expect(readFileSync(root + 'apps/web/src/main.tsx', 'utf8')).toContain("'vite:preloadError'");
    expect(makeDepartment).toBeTruthy();
    expect(loginAs).toBeTruthy();
  });
});
