import { ensureCoreRoles } from './core/rbac/service';
import { ensureWorkflow } from './core/workflow/engine';
import { DEFAULT_WORKFLOWS } from './core/workflow/defaults';
import { purgeDeliveredEvents } from './core/outbox/service';
import { registerJob } from './core/jobs/registry';
import { runWeeklySummaries } from './core/insights/weeklySummary';
import { runTaskReminders, runUnassignedTaskReminders } from './core/tasks/jobs';
import { registerTaskAccess } from './core/tasks/service';
import { registerRecordAccess, registerRecordLock } from './core/access/registry';
import { canAccessDiscussion, discussionByNumber } from './core/discussions/service';
import { runEventReminders } from './core/calendar/jobs';
import { runDocumentExpiryAlerts } from './core/documents/service';
import { registerExportResource } from './core/export/service';
import { ensureCodingRegistry, openOn, registerCodedDocumentAccess, registerCodingCore } from './core/coding';
import { withCodingGrants } from './core/coding/roles';
import { withMinutesGrants } from './core/calendar/minutes.roles';
import { canReadMinutesFiles, minutesFilesLocked, openableMinutesIds } from './core/calendar/minutes.service';
import { User } from './core/auth/model';
import { Department } from './core/org/model';
import { Role } from './core/rbac/model';
import {
  createBaselineGate,
  hashBaselineDefinitions,
  writeBaselineMarker,
  type BaselineGateOptions,
  type BaselineOutcome,
} from './core/baseline/service';
import { HR_FINANCE_GRANTS, registerHrModule } from './modules/hr';
import { HR_WORKFLOWS } from './modules/hr/workflows';
import { registerKpiDefinitions } from './core/kpi/registry';
import {
  CODING_SEED,
  DEFAULT_SUS_INDICATORS,
  DEFAULT_SUS_MATERIALS,
  DEPARTMENT_CODES,
  DEPARTMENT_NAMES_AR,
  MEETING_MINUTES_DOCUMENT_TYPE,
  MEETING_MINUTES_OWNER,
  MKT_BUILTIN_METRICS,
  SALES_KPI_AR,
  SALES_KPI_CODES,
} from '@eayni/shared';
import { registerTicketsModule } from './modules/tickets';
import { registerNewsModule } from './modules/news';
import { backfillIdentityHashes } from './modules/hr/service';
import { registerSubscribers } from './subscribers';
import { SALES_ROLES } from './modules/sales/roles';
import { SALES_WORKFLOWS } from './modules/sales/workflows';
import { registerCrmModule } from './modules/crm';
import { registerSalesModule } from './modules/sales';
import { FINANCE_DEPARTMENT_MANAGER_GRANTS, FINANCE_EXECUTIVE_GRANTS, FINANCE_GRANTS, FINANCE_INVOICE_GRANTS, FINANCE_WORKFLOWS, registerFinanceModule } from './modules/finance';
import { ensureDefaultTags } from './core/tags/service';
import { DEFAULT_SALES_TAGS } from '@eayni/shared';
import { CORE_ROLES } from './core/rbac/defaults';
import {
  MARKETING_EXECUTIVE_GRANTS,
  MARKETING_ROLES,
  MARKETING_WORKFLOWS,
  ensureMarketingMetrics,
  registerMarketingModule,
} from './modules/marketing';
import {
  SUSTAINABILITY_EXECUTIVE_GRANTS,
  SUSTAINABILITY_ROLES,
  SUSTAINABILITY_WORKFLOWS,
  ensureSustainabilityIndicators,
  ensureSustainabilityMaterials,
  registerSustainabilityModule,
} from './modules/sustainability';
import { CS_EXECUTIVE_GRANTS, CS_ROLES, CS_WORKFLOWS, registerCsModule } from './modules/cs';
import { OPS_EXECUTIVE_GRANTS, OPS_ROLES, registerOpsModule } from './modules/ops';
import {
  PROCUREMENT_DEPARTMENT_MANAGER_GRANTS,
  PROCUREMENT_EXECUTIVE_GRANTS,
  PROCUREMENT_ROLES,
  PROCUREMENT_WORKFLOWS,
  registerProcurementModule,
} from './modules/procurement';
import { IT_EXECUTIVE_GRANTS, IT_ROLES, IT_STAFF_GRANTS, registerItModule } from './modules/it';
import { LEGAL_ROLES, registerLegalModule } from './modules/legal';
import { GOV_EXECUTIVE_GRANTS, GOV_ROLES, registerGovernanceModule } from './modules/governance';
import { BD_EXECUTIVE_GRANTS, BD_ROLES, registerBdModule } from './modules/bd';
import { runPrepReminders } from './core/calendar/jobs';
import { canAccessEvent } from './core/calendar/service';
import { addOperationsToSharedCalendar } from './core/calendar/repairs';
import { registerRecordResolver } from './core/records/resolvers';
import { registerNumberLookup, singleHit } from './core/records/numberSearch';
import { CalendarEvent } from './core/calendar/model';
import { takeOverModuleTargets } from './core/targets/takeover';
import { raiseDiscountApprovalLevels, repairRetiredSalesStates } from './modules/sales/repairs';
import { logger } from './logger';
import { repairRetiredSalesMirrors } from './modules/ops/repairs';
import { repairFinanceMirrors } from './modules/finance/repairs';
import { snapshotSettlementBanks } from './modules/hr/repairs';

let jobsRegistered = false;
/**
 * Idempotent: jobs, export resources, record-access checkers and outbox subscribers are registered
 * once per process. Every Lambda entry point (api, jobs, outbox) calls this.
 */
export function registerModules(): void {
  if (jobsRegistered) return;
  jobsRegistered = true;
  registerSubscribers();
  registerJob('tasks.reminders', (now) => runTaskReminders(now), 'frequent');
  registerJob('tasks.unassigned', (now) => runUnassignedTaskReminders(now), 'daily');
  // I9 [INSIGHTS_PLAN §3.6; DECISIONS §45 Q14 (a)]: «الملخص الأسبوعي», acting on Sunday — the week just ended in Riyadh.
  registerJob('insights.weeklySummary', (now) => runWeeklySummaries(now), 'daily');
  registerTaskAccess();
  // Department discussions [SAL §10.3]: files on a discussion follow the discussion's circle.
  registerRecordAccess('discussion', (req, id) => canAccessDiscussion(req, id));
  // The search by number [DECISIONS §45 Q15–Q19]: discussions and events, each behind its own access check.
  registerNumberLookup('discussion', 'discussions', singleHit(discussionByNumber));
  registerJob('calendar.reminders', (now) => runEventReminders(now), 'frequent');
  // Shared calendar [MKT §9]: the preparation-start reminder; files and linked tasks hang on the event.
  registerJob('calendar.prep_reminders', (now) => runPrepReminders(now), 'frequent');
  registerRecordAccess('calendar_event', (req, id) => canAccessEvent(req, id));
  // «محاضر الاجتماعات» [DECISIONS §47 NUM2 M5, M8]: the files of a minutes open for its readers and stay once submitted.
  registerRecordAccess(MEETING_MINUTES_OWNER, (req, id) => canReadMinutesFiles(req, id));
  registerRecordLock(MEETING_MINUTES_OWNER, (id) => minutesFilesLocked(id));
  // «سجل الترميز» [DECISIONS §52 ز]: a minutes' number opens for its readers (M8) — the minutes page's own check.
  registerCodedDocumentAccess(MEETING_MINUTES_DOCUMENT_TYPE, async (req, ids) =>
    openOn(await openableMinutesIds(req, ids)),
  );
  registerRecordResolver('calendar_event', async (idOrNumber) => {
    const ev = await CalendarEvent.findOne({
      deletedAt: null,
      $or: [...(/^[0-9a-f]{24}$/i.test(idOrNumber) ? [{ _id: idOrNumber }] : []), { number: idOrNumber.toUpperCase() }],
    })
      .select('number title')
      .lean();
    return ev ? { id: String(ev._id), label: `${ev.number} — ${ev.title}` } : null;
  });
  registerNumberLookup('calendar_event', 'calendar', async (n) => {
    const ev = await CalendarEvent.findOne({ deletedAt: null, number: n }).select('number title').lean();
    return ev ? [{ id: String(ev._id), label: `${ev.number} — ${ev.title}` }] : [];
  });
  registerJob('documents.expiry', (now) => runDocumentExpiryAlerts(now), 'daily');
  registerJob('outbox.retention', (now) => purgeDeliveredEvents(now), 'daily'); // review G8
  registerHrModule();
  registerTicketsModule();
  registerNewsModule();
  registerCrmModule();
  registerSalesModule();
  registerFinanceModule();
  registerMarketingModule();
  registerSustainabilityModule();
  registerCsModule();
  registerOpsModule();
  registerProcurementModule();
  registerItModule();
  registerLegalModule();
  registerGovernanceModule();
  registerBdModule();
  // «الترميز» [POL-ADM-001; DECISIONS §47]: «سجل الترميز» in the export builder.
  registerCodingCore();
  // KPI registry (CLAUDE.md "KPI framework"): the codes an HR goal may point at [HR §3.7 «ربط الأهداف بمؤشرات أداء القسم»].
  registerKpiDefinitions([
    ...SALES_KPI_CODES.map((code) => ({ code, nameAr: SALES_KPI_AR[code], unit: code === 'sales.revenue' ? ('halalas' as const) : code === 'sales.tons_sold' ? ('kg' as const) : code === 'sales.avg_collection_days' ? ('days' as const) : ('bp' as const), direction: code === 'sales.avg_collection_days' ? ('lower' as const) : ('higher' as const), module: 'sales' })),
    { code: 'hr.attendance_rate', nameAr: 'نسبة الحضور', unit: 'percent', direction: 'higher', module: 'hr' },
    { code: 'hr.training_completion', nameAr: 'إكمال الدورات التدريبية', unit: 'percent', direction: 'higher', module: 'hr' },
    { code: 'hr.appraisal_completion', nameAr: 'اكتمال تقييمات الأداء', unit: 'percent', direction: 'higher', module: 'hr' },
    { code: 'hr.requests_sla', nameAr: 'طلبات الموظفين ضمن المهلة', unit: 'percent', direction: 'higher', module: 'hr' },
  ]);

  registerExportResource({
    resource: 'users',
    labelAr: 'المستخدمون',
    permissionResource: 'users',
    fields: [
      { key: 'displayNameAr', labelAr: 'الاسم' },
      { key: 'email', labelAr: 'البريد الإلكتروني' },
      { key: 'status', labelAr: 'الحالة' },
      {
        key: 'roles',
        labelAr: 'الأدوار',
        format: (v) => (Array.isArray(v) ? v.map((r: { role: string }) => r.role).join(', ') : ''),
      },
      { key: 'lastLoginAt', labelAr: 'آخر دخول' },
    ],
    query: async ({ limit }) =>
      User.find({ deletedAt: null }).limit(limit).lean() as unknown as Promise<Record<string, unknown>[]>,
  });
}

/** @deprecated name kept for the existing call sites; same as registerModules(). */
export const registerCoreJobs = registerModules;

/**
 * Bump when an ensure* function below changes what it writes for the same definitions (the marker then differs and
 * one container applies the baseline again after the deploy).
 */
// 2: Governance's takeover of the modules' target rows (g6); 3: the QA repairs of rows written before 2026-12-15 (§41.2, §41.8);
// 4: Operations added once to a stored list of the shared calendar's departments (§52 هـ);
// 5: the quotes with a discount waiting below the executive's level, raised to it (§52 أ).
const BASELINE_LOGIC_VERSION = 5;

/**
 * Everything the baseline writes, as data. Its hash is the marker kept in the database (core/baseline): a deploy whose
 * definitions are unchanged costs a cold container one findOne instead of every upsert.
 */
export function baselineDefinitions() {
  // Finance roles gain the invoice register (Finance phase 0) through the same never-seeded-resource rule.
  const coreWithFinance = CORE_ROLES.map((r) =>
    r.code === 'finance_staff' || r.code === 'finance_manager'
      ? { ...r, grants: [...r.grants, ...FINANCE_INVOICE_GRANTS, ...HR_FINANCE_GRANTS(r.code), ...FINANCE_GRANTS(r.code)] }
      : // «الإدارة العليا: الاطلاع على الخطط والتقارير ومؤشرات الأداء واعتماد الخطط» [MKT §14].
        r.code === 'executive'
        ? { ...r, grants: [...r.grants, ...MARKETING_EXECUTIVE_GRANTS, ...SUSTAINABILITY_EXECUTIVE_GRANTS, ...CS_EXECUTIVE_GRANTS, ...OPS_EXECUTIVE_GRANTS, ...FINANCE_EXECUTIVE_GRANTS, ...PROCUREMENT_EXECUTIVE_GRANTS, ...IT_EXECUTIVE_GRANTS, ...GOV_EXECUTIVE_GRANTS, ...BD_EXECUTIVE_GRANTS] }
        : // «مدير القسم: رفع الفواتير والمطالبات ومتابعة طلبات قسمه» [FIN §12].
          r.code === 'department_manager'
          ? // «الأقسام: رفع طلب الشراء ومتابعة حالته» [PRC §9].
            { ...r, grants: [...r.grants, ...FINANCE_DEPARTMENT_MANAGER_GRANTS, ...PROCUREMENT_DEPARTMENT_MANAGER_GRANTS] }
          : // «موظف التقنية» (implied by membership since H3b) gains the IT inbox [IT §7.1; DECISIONS §32].
            r.code === 'it_staff'
            ? { ...r, grants: [...r.grants, ...IT_STAFF_GRANTS] }
            : r,
  );
  return {
    logicVersion: BASELINE_LOGIC_VERSION,
    // NUM1 [DECISIONS §47 C10]: «سجل الترميز» for Governance, the executive and every department manager (his department);
    // §52 ز: every employee of a department reads the whole register (`employee`), its content behind each document's check.
    // NUM2 [DECISIONS §47 NUM2 M8]: «محاضر الاجتماعات» — every employee on his own, managers approve, Governance and the executive read.
    roles: withMinutesGrants(withCodingGrants([...coreWithFinance, ...SALES_ROLES, ...MARKETING_ROLES, ...SUSTAINABILITY_ROLES, ...CS_ROLES, ...OPS_ROLES, ...PROCUREMENT_ROLES, ...IT_ROLES, ...LEGAL_ROLES, ...GOV_ROLES, ...BD_ROLES])),
    workflows: [...DEFAULT_WORKFLOWS, ...SALES_WORKFLOWS, ...HR_WORKFLOWS, ...MARKETING_WORKFLOWS, ...SUSTAINABILITY_WORKFLOWS, ...CS_WORKFLOWS, ...FINANCE_WORKFLOWS, ...PROCUREMENT_WORKFLOWS],
    // The official departments (DECISIONS §3): a department added to DEPARTMENT_CODES after the first bootstrap
    // (legal, governance, …) changes the hash, so it appears on a deployed stage with the next deploy.
    departments: DEPARTMENT_CODES.map((code) => ({ code, nameAr: DEPARTMENT_NAMES_AR[code] })),
    materials: DEFAULT_SUS_MATERIALS,
    susIndicators: DEFAULT_SUS_INDICATORS,
    marketingMetrics: MKT_BUILTIN_METRICS,
    salesTags: DEFAULT_SALES_TAGS,
    // NUM1 [POL-ADM-001; DECISIONS §47]: the policy's 26 codes.
    codingRegistry: CODING_SEED,
  };
}
export type BaselineDefinitions = ReturnType<typeof baselineDefinitions>;

let currentHash: string | undefined;
/** Hash of this code's baseline definitions (the marker value once applied). */
export function baselineHash(): string {
  return (currentHash ??= hashBaselineDefinitions(baselineDefinitions()));
}

/** Upserts the official departments [DECISIONS §3] by code, never renaming one that exists; returns how many it created. */
export async function ensureDepartments(
  departments: readonly { code: string; nameAr: string }[] = baselineDefinitions().departments,
): Promise<number> {
  let created = 0;
  for (const d of departments) {
    const r = await Department.updateOne(
      { code: d.code },
      { $setOnInsert: { code: d.code, nameAr: d.nameAr, active: true } },
      { upsert: true },
    );
    if (r.upsertedCount) created++;
  }
  return created;
}

/** The upserts themselves, without the marker. Safe to run on every start and from several containers at once. */
export async function applyBaseline(): Promise<{ departmentsCreated: number; repaired: Record<string, number> }> {
  const defs = baselineDefinitions();
  await ensureCoreRoles(defs.roles);
  for (const def of defs.workflows) await ensureWorkflow(def);
  const departmentsCreated = await ensureDepartments(defs.departments);
  await ensureSustainabilityMaterials(); // the materials SUS names (ملابس، ورق); the manager adds the rest
  await ensureSustainabilityIndicators(); // the three impact indicators of SUS §2.1, without units or factors
  await ensureMarketingMetrics(); // the fields of MKT §12.1 and the KPIs of MKT §4
  await ensureDefaultTags('sales', DEFAULT_SALES_TAGS); // [SAL §10.4]
  await ensureCodingRegistry(defs.codingRegistry); // the policy's 26 codes; a deactivation stays [DECISIONS §47 C8]
  await backfillIdentityHashes();
  // g6 [GOV §1.4; answer a]: the six modules' own target rows are carried into the one target store, once (idempotent).
  await takeOverModuleTargets();
  // QA 2026-12-14 (DECISIONS §41.2, §41.8): rows a deployed stage holds from before the fixes, corrected in place, once
  // (idempotent) — a sales request's retired state `closed` and the copies of it, Procurement's priority codes in
  // Finance's files, and the account to pay on settlements already sent to Finance. No purge and reseed, so the
  // reviewers' demo accounts keep their passwords.
  const finance = await repairFinanceMirrors();
  // §52 هـ: «التقويم المشترك» — Operations joins a stored list of the shared departments, once (the owner's note).
  const sharedCalendarOps = await addOperationsToSharedCalendar();
  const repaired = {
    salesStates: await repairRetiredSalesStates(),
    // DECISIONS §52 أ: a discounted quote waiting at the Sales manager's level goes to the executive.
    discountLevels: await raiseDiscountApprovalLevels(),
    opsMirrorStates: await repairRetiredSalesMirrors(),
    settlementBanks: await snapshotSettlementBanks(),
    financeMirrorStates: finance.states,
    financePriorities: finance.priorities,
  };
  // The baseline gate keeps only its outcome; the counts reach the function's log (each row also has its audit entry).
  if (Object.values(repaired).some(Boolean)) logger.info({ repaired }, 'baseline repaired rows (QA 2026-12-14)');
  if (sharedCalendarOps) logger.info('baseline added Operations to the stored shared-calendar departments (§52 هـ)');
  return { departmentsCreated, repaired };
}

/**
 * Make sure configuration data exists (roles, workflow defaults, departments, lists), then record the marker.
 * Unconditional: local dev (server.ts), the seed, the tests and the stage operations call it directly.
 */
export async function ensureBaseline(): Promise<Awaited<ReturnType<typeof applyBaseline>>> {
  const result = await applyBaseline();
  await writeBaselineMarker(baselineHash());
  return result;
}

/**
 * The deployed API's cold-start gate (handlers/api.ts): one findOne when the marker is current; otherwise one
 * container applies under the lock while the others serve (core/baseline/service.ts).
 */
export function baselineGate(options: Partial<BaselineGateOptions> = {}): () => Promise<BaselineOutcome> {
  return createBaselineGate({
    hash: baselineHash,
    apply: applyBaseline,
    hasBaseline: async () => !!(await Role.exists({})),
    ...options,
  });
}

/**
 * Per process: the marker is read once; a failure is forgotten so the next request retries instead of answering 500
 * until the container is recycled (go-live review F4).
 */
export const ensureBaselineOnce = baselineGate();

/** A failure is forgotten so the next call retries (go-live review F4). */
export function memoiseUntilSuccess(fn: () => Promise<void>): () => Promise<void> {
  let pending: Promise<void> | undefined;
  return () => {
    pending ??= fn().catch((err) => {
      pending = undefined;
      throw err;
    });
    return pending;
  };
}
