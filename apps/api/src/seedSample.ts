import { logger } from './logger';
import { Branch, Department, Position, Site } from './core/org/model';
import { Holiday } from './core/dates/model';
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
import { seedInvitations } from './seedInvitations';
import { seedMeetingMinutes } from './seedMinutes';
import { takeOverModuleTargets } from './core/targets/takeover';

/** One password for every sample account (`pnpm seed`), or one per account (the staging demo: random, returned once). */
export type SamplePassword = string | ((email: string) => string);

/** Context for the sample blocks before HR: the sample branch and site, two IT positions, holiday placeholders. */
async function seedOrgSamples(): Promise<void> {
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
    { upsert: true, returnDocument: 'after' },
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
}

export interface SampleStep {
  key: string;
  run: (password: SamplePassword) => Promise<unknown>;
}

/**
 * Every department's sample data, in dependency order: the one list that `pnpm seed` (local, `seedSampleData`) and
 * `seedStagingDemo` (staging, docs/DEPLOY.md "Staging demo data") both run, so the two never drift apart again — until
 * 2026-12-14 the staging demo stopped at Sales (its own list was written on 2026-11-08 and never followed the
 * departments added after). The staging demo runs the steps over several calls (Atlas M0's 100 operations a second),
 * so each step is a unit that is run whole. The blocks need the baseline and the official departments; none creates an
 * admin or a setting. Re-runnable: each block keeps what exists.
 */
export const SAMPLE_STEPS: SampleStep[] = [
  { key: 'org', run: () => seedOrgSamples() },
  { key: 'hr', run: (password) => seedHr(password) },
  // Operations roles (DECISIONS §28 Q11) before any seed acts as Operations: the sample site supervisor is «موظف التشغيل».
  { key: 'opsRoles', run: () => seedOpsRoles() },
  // Shifts, sites, opening leave balances and punches come before the requests so the leave checks see a balance (H2).
  { key: 'attendance', run: () => seedAttendance() },
  { key: 'requests', run: () => seedRequests() },
  { key: 'tasks', run: (password) => seedTasks(password) },
  { key: 'tickets', run: () => seedTickets() },
  { key: 'news', run: () => seedNews() },
  { key: 'reports', run: () => seedEmployeeReports() },
  { key: 'sales', run: () => seedSales() },
  // Payroll, performance and training samples come last: they read the employees, the attendance and the tasks (H3a).
  { key: 'h3a', run: () => seedH3a() },
  // Recruitment and end of service samples (H3b): they read the departments, the employees and the H3a payroll.
  { key: 'h3b', run: () => seedH3b() },
  // Dashboard samples (H4): the cards the earlier seeds leave at zero [HR §5].
  { key: 'h4', run: () => seedH4() },
  // Marketing M1 samples [MKT §16]: projects, campaigns, plans, content, targets and actuals, a shared event.
  { key: 'marketing', run: () => seedMarketing() },
  // Sustainability samples [SUS §5, §6, §9]: entities (invented names), initiatives in every state, destruction requests.
  { key: 'sustainability', run: () => seedSustainability() },
  // Customer Service samples [CS §6.4, §6.5]: conversations in every state on invented customers; needs the Sales customers.
  { key: 'cs', run: () => seedCs() },
  // Operations samples [OPS]: the intake over everything the earlier seeds sent to Operations, a team, assignments.
  { key: 'ops', run: () => seedOps() },
  // Finance F1 samples [FIN §3–§5, §8]: invented suppliers, requests in every state, statements, a delegate, bank changes.
  { key: 'finance', run: () => seedFinance() },
  // Procurement P1 samples [PRC §2–§4, §10.1]: purchase requests in every state; needs Finance's delegate in Operations.
  { key: 'procurement', run: () => seedProcurement() },
  // IT it1 samples [IT §7.1]: Customer Service transfers to IT and the closing checklist on the end of service.
  { key: 'it', run: () => seedIt() },
  // Legal l1 [LEG §1, §2; DECISIONS §33 b]: «تطوير الأعمال» (demo only; «الحوكمة والرقابة» is an official department
  // since 2026-12-08), Legal's people, sample requests.
  { key: 'legal', run: (password) => seedLegal(password) },
  // Governance g1 [GOV §3; DECISIONS §34]: sample tasks in every state from «الحوكمة والرقابة» to Sales and Operations.
  { key: 'governance', run: () => seedGovernance() },
  // Business Development b1 [BD; DECISIONS §35]: its manager (its member comes from Legal's seed); later slices add samples.
  { key: 'bd', run: (password) => seedBd(password) },
  // NUM2 [POL-ADM-001; DECISIONS §47 NUM2 M10]: two past internal meetings of Sales and Operations with approved minutes.
  { key: 'minutes', run: () => seedMeetingMinutes() },
  // «دعوة الموظفين لتفعيل حساباتهم» [DECISIONS §49]: invented sample people, one invitation in every state.
  { key: 'invitations', run: (password) => seedInvitations(password) },
  // g6 [GOV §1.4; answer a]: any target row left in a module's old collection is carried into the one store (idempotent).
  { key: 'targets', run: () => takeOverModuleTargets() },
];

/** `pnpm seed`: every step of `SAMPLE_STEPS`, in order, in one go. */
export async function seedSampleData(password: SamplePassword): Promise<{
  sampleEmployees: number;
  sampleLogins: { email: string; role: string }[];
}> {
  const results: Record<string, unknown> = {};
  for (const step of SAMPLE_STEPS) results[step.key] = await step.run(password);
  logger.info(results, 'sample data of every department');
  const hr = results.hr as Awaited<ReturnType<typeof seedHr>>;
  const legalData = results.legal as Awaited<ReturnType<typeof seedLegal>>;
  const bdData = results.bd as Awaited<ReturnType<typeof seedBd>>;
  const invitations = results.invitations as Awaited<ReturnType<typeof seedInvitations>>;
  // Legal's six demo people are employees too (DECISIONS §33 b).
  return {
    sampleEmployees: hr.created + legalData.legalPeople + bdData.bdPeople + invitations.created,
    sampleLogins: [
      ...hr.logins,
      ...(legalData.legalPeople ? LEGAL_LOGINS : []),
      ...(bdData.bdPeople ? BD_DEMO_LOGINS : []),
    ],
  };
}
