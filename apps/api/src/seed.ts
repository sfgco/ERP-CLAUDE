import { DEPARTMENT_CODES, DEPARTMENT_NAMES_AR } from '@eayni/shared';
import { env } from './config';
import { logger } from './logger';
import { connectDb, disconnectDb } from './db';
import { ensureBaseline, registerModules } from './bootstrap';
import { User } from './core/auth/model';
import { hashPassword } from './core/auth/crypto';
import { Department } from './core/org/model';
import { startDevMongo } from './devMongo';
import { seedSampleData } from './seedSample';

/**
 * The seed carries a default admin password and sample data. It may only ever run against the local
 * development database: loopback host, no Atlas/SRV, never in production.
 */
export function assertLocalDatabase(uri: string | undefined): void {
  if (env().NODE_ENV === 'production') throw new Error('seed refused: NODE_ENV=production');
  if (!uri) throw new Error('seed refused: no database URI');
  if (uri.startsWith('mongodb+srv://'))
    throw new Error('seed refused: SRV/Atlas URI is not a local database');
  const host = new URL(uri.replace(/^mongodb:\/\//, 'http://')).hostname;
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host))
    throw new Error(`seed refused: ${host} is not a local database`);
}

/**
 * Local seed: departments (DECISIONS §3), one system admin, then every department's sample data (`seedSampleData`:
 * sample branch/site/positions — real branches are pending —, national holidays placeholders, people and records).
 * Re-runnable: existing records are kept.
 */
export async function seed(): Promise<{
  adminEmail: string;
  adminPassword: string | undefined;
  sampleEmployees: number;
  sampleLogins: { email: string; role: string }[];
  samplePassword: string;
}> {
  // Module registration (KPI registry, subscribers, record access) happens here, first, unconditionally. It used to
  // happen inside seedSales — after its early return — so a database that already had customers but no H3a sample
  // (a re-run after a partial seed, or a reseed of a reused database) failed with «مؤشر الأداء غير معروف» when the goals
  // were created. The seed must never depend on which blocks ran before or on a server starting in parallel.
  registerModules();
  await ensureBaseline();
  for (const code of DEPARTMENT_CODES) {
    await Department.updateOne(
      { code },
      { $setOnInsert: { code, nameAr: DEPARTMENT_NAMES_AR[code], active: true } },
      { upsert: true },
    );
  }
  // A database seeded before 2026-12-08 holds Legal's demo «الحوكمة»: the same department (one code, never a second
  // one) takes its official name «الحوكمة والرقابة». A name HR changed by hand is left alone.
  await Department.updateOne(
    { code: 'governance', nameAr: 'الحوكمة' },
    { $set: { nameAr: DEPARTMENT_NAMES_AR.governance } },
  );
  const itDept = await Department.findOne({ code: 'it' });

  const adminEmail = env().SEED_ADMIN_EMAIL.toLowerCase();
  const existing = await User.findOne({ email: adminEmail });
  let adminPassword: string | undefined;
  if (!existing) {
    adminPassword = env().SEED_ADMIN_PASSWORD;
    await User.create({
      email: adminEmail,
      displayNameAr: 'مدير النظام',
      passwordHash: await hashPassword(adminPassword),
      roles: [{ role: 'system_admin' }, { role: 'employee' }],
      departmentId: itDept?._id,
      mustChangePassword: true,
    });
  }
  const samplePassword = process.env.SEED_SAMPLE_PASSWORD ?? 'Sample12345!';
  // Every department's sample data — the same list the staging demo runs (seedSample.ts, ops/stage.ts).
  const { sampleEmployees, sampleLogins } = await seedSampleData(samplePassword);
  return { adminEmail, adminPassword, sampleEmployees, sampleLogins, samplePassword };
}

const isMain = process.argv[1]?.endsWith('seed.ts') || process.argv[1]?.endsWith('seed.js');
if (isMain) {
  (async () => {
    let uri = env().MONGODB_URI;
    let stop = async () => {};
    if (!uri && env().DEV_AUTO_MONGO) ({ uri, stop } = await startDevMongo());
    assertLocalDatabase(uri);
    await connectDb(uri);
    const r = await seed();
    await disconnectDb();
    await stop();
    logger.info(r, 'seed done');
  })().catch((err) => {
    logger.error({ err }, 'seed failed');
    process.exit(1);
  });
}
