import { DEPARTMENT_CODES, DEPARTMENT_NAMES_AR } from '@eayni/shared';
import { env } from './config';
import { logger } from './logger';
import { connectDb, disconnectDb } from './db';
import { ensureBaseline, registerModules } from './bootstrap';
import { User } from './core/auth/model';
import { hashPassword } from './core/auth/crypto';
import { Branch, Department, Position, Site } from './core/org/model';
import { Holiday } from './core/dates/model';
import { startDevMongo } from './devMongo';
import { seedHr } from './seedHr';
import { seedRequests } from './seedRequests';
import { seedAttendance } from './seedAttendance';
import { seedTasks } from './seedTasks';
import { seedTickets } from './seedTickets';
import { seedNews } from './seedNews';
import { seedEmployeeReports } from './seedEmployeeReports';
import { seedSales } from './seedSales';
import { seedH3a } from './seedH3a';
import { seedH3b } from './seedH3b';
import { seedH4 } from './seedH4';
import { seedMarketing } from './seedMarketing';
import { seedSustainability } from './seedSustainability';
import { seedCs } from './seedCs';
import { seedOps, seedOpsRoles } from './seedOps';
import { seedFinance } from './seedFinance';
import { seedProcurement } from './seedProcurement';
import { seedIt } from './seedIt';
import { LEGAL_LOGINS, seedLegal } from './seedLegal';
import { seedGovernance } from './seedGovernance';
import { BD_DEMO_LOGINS, seedBd } from './seedBd';
import { takeOverModuleTargets } from './core/targets/takeover';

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
 * Local seed: departments (DECISIONS §3), sample branch/site/positions (sample data only — real
 * branches are pending), national holidays placeholders, and one system admin.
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
  await Department.updateOne({ code: 'governance', nameAr: 'الحوكمة' }, { $set: { nameAr: DEPARTMENT_NAMES_AR.governance } });
  const hq = await Branch.findOneAndUpdate(
    { code: 'hq' },
    {
      $setOnInsert: {
        code: 'hq',
        nameAr: 'المقر الرئيسي (بيانات تجريبية)',
        region: 'المنطقة الشرقية',
        city: 'الدمام',
        active: true,
      },
    },
    { upsert: true, new: true },
  );
  await Site.updateOne(
    { branchId: hq!._id, nameAr: 'موقع التشغيل الرئيسي (تجريبي)' },
    {
      $setOnInsert: {
        branchId: hq!._id,
        nameAr: 'موقع التشغيل الرئيسي (تجريبي)',
        location: { type: 'Point', coordinates: [50.1, 26.43] },
        geofenceRadiusM: 200,
        active: true,
      },
    },
    { upsert: true },
  );
  const itDept = await Department.findOne({ code: 'it' });
  for (const p of [
    { code: 'sys_admin', titleAr: 'مدير النظام', departmentId: itDept?._id },
    { code: 'it_support', titleAr: 'أخصائي دعم فني', departmentId: itDept?._id },
  ]) {
    await Position.updateOne({ code: p.code }, { $setOnInsert: { ...p, active: true } }, { upsert: true });
  }
  for (const h of [
    { date: '2026-09-23', nameAr: 'اليوم الوطني' },
    { date: '2026-02-22', nameAr: 'يوم التأسيس' },
  ]) {
    await Holiday.updateOne({ date: h.date }, { $setOnInsert: h }, { upsert: true });
  }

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
  const hr = await seedHr(samplePassword);
  // Operations roles (DECISIONS §28 Q11) before any seed acts as Operations: the sample site supervisor is «موظف التشغيل».
  const opsRoles = await seedOpsRoles();
  // Shifts, sites, opening leave balances and punches come before the requests so the leave checks see a balance (H2).
  const attendance = await seedAttendance();
  const requests = await seedRequests();
  const tasks = await seedTasks(samplePassword);
  const tickets = await seedTickets();
  const news = await seedNews();
  const reports = await seedEmployeeReports();
  const salesData = await seedSales();
  // Payroll, performance and training samples come last: they read the employees, the attendance and the tasks (H3a).
  const h3a = await seedH3a();
  // Recruitment and end of service samples (H3b): they read the departments, the employees and the H3a payroll.
  const h3b = await seedH3b();
  // Dashboard samples (H4): the cards the earlier seeds leave at zero [HR §5].
  const h4 = await seedH4();
  // Marketing M1 samples [MKT §16]: projects, campaigns, plans, content, targets and actuals, a shared event.
  const marketingData = await seedMarketing();
  // Sustainability samples [SUS §5, §6, §9]: entities (invented names), initiatives in every state, destruction requests.
  const sustainabilityData = await seedSustainability();
  // Customer Service samples [CS §6.4, §6.5]: conversations in every state on invented customers; needs the Sales customers.
  const csData = await seedCs();
  // Operations samples [OPS]: the intake over everything the earlier seeds sent to Operations, a team, assignments.
  const opsData = await seedOps();
  // Finance F1 samples [FIN §3–§5, §8]: invented suppliers, requests in every state, statements, a delegate, bank changes.
  const financeData = await seedFinance();
  // Procurement P1 samples [PRC §2–§4, §10.1]: purchase requests in every state; needs Finance's delegate in Operations.
  const procurementData = await seedProcurement();
  // IT it1 samples [IT §7.1]: Customer Service transfers to IT and the closing checklist on the end of service.
  const itData = await seedIt();
  // Legal l1 [LEG §1, §2; DECISIONS §33 b]: «تطوير الأعمال» (demo only; «الحوكمة والرقابة» is an official department
  // since 2026-12-08), Legal's people, sample requests.
  const legalData = await seedLegal(samplePassword);
  // Governance g1 [GOV §3; DECISIONS §34]: sample tasks in every state from «الحوكمة والرقابة» to Sales and Operations.
  const governanceData = await seedGovernance();
  // Business Development b1 [BD; DECISIONS §35]: its manager (its member comes from Legal's seed); later slices add samples.
  const bdData = await seedBd(samplePassword);
  // g6 [GOV §1.4; answer a]: any target row left in a module's old collection is carried into the one store (idempotent).
  const targetsTakeover = await takeOverModuleTargets();
  logger.info({ targetsTakeover }, 'module targets carried into the one target store');
  logger.info(
    { attendance, requests, tasks, tickets, news, reports, salesData, h3a, h3b, h4, marketingData, sustainabilityData, csData, opsRoles, opsData, financeData, procurementData, itData, legalData, governanceData, bdData },
    'sample HR requests, tasks, tickets, news, reports and sales data',
  );
  // Legal's six demo people are employees too (DECISIONS §33 b).
  return { adminEmail, adminPassword, sampleEmployees: hr.created + legalData.legalPeople + bdData.bdPeople, sampleLogins: [...hr.logins, ...(legalData.legalPeople ? LEGAL_LOGINS : []), ...(bdData.bdPeople ? BD_DEMO_LOGINS : [])], samplePassword };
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
