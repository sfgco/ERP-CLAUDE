import { ensureCoreRoles } from './core/rbac/service';
import { ensureWorkflow } from './core/workflow/engine';
import { DEFAULT_WORKFLOWS } from './core/workflow/defaults';
import { purgeDeliveredEvents } from './core/outbox/service';
import { registerJob } from './core/jobs/registry';
import { runTaskReminders, runUnassignedTaskReminders } from './core/tasks/jobs';
import { registerTaskAccess } from './core/tasks/service';
import { registerRecordAccess } from './core/access/registry';
import { canAccessDiscussion } from './core/discussions/service';
import { runEventReminders } from './core/calendar/jobs';
import { runDocumentExpiryAlerts } from './core/documents/service';
import { registerExportResource } from './core/export/service';
import { User } from './core/auth/model';
import { HR_FINANCE_GRANTS, registerHrModule } from './modules/hr';
import { HR_WORKFLOWS } from './modules/hr/workflows';
import { registerKpiDefinitions } from './core/kpi/registry';
import { SALES_KPI_AR, SALES_KPI_CODES } from '@eayni/shared';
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
import { runPrepReminders } from './core/calendar/jobs';
import { canAccessEvent } from './core/calendar/service';
import { registerRecordResolver } from './core/records/resolvers';
import { CalendarEvent } from './core/calendar/model';
import { takeOverModuleTargets } from './core/targets/takeover';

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
  registerTaskAccess();
  // Department discussions [SAL §10.3]: files on a discussion follow the discussion's circle.
  registerRecordAccess('discussion', (req, id) => canAccessDiscussion(req, id));
  registerJob('calendar.reminders', (now) => runEventReminders(now), 'frequent');
  // Shared calendar [MKT §9]: the preparation-start reminder; files and linked tasks hang on the event.
  registerJob('calendar.prep_reminders', (now) => runPrepReminders(now), 'frequent');
  registerRecordAccess('calendar_event', (req, id) => canAccessEvent(req, id));
  registerRecordResolver('calendar_event', async (idOrNumber) => {
    const ev = await CalendarEvent.findOne({
      deletedAt: null,
      $or: [...(/^[0-9a-f]{24}$/i.test(idOrNumber) ? [{ _id: idOrNumber }] : []), { number: idOrNumber.toUpperCase() }],
    })
      .select('number title')
      .lean();
    return ev ? { id: String(ev._id), label: `${ev.number} — ${ev.title}` } : null;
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

/** Make sure configuration data exists (roles, workflow defaults). Safe to run on every start. */
export async function ensureBaseline(): Promise<void> {
  // Finance roles gain the invoice register (Finance phase 0) through the same never-seeded-resource rule.
  const coreWithFinance = CORE_ROLES.map((r) =>
    r.code === 'finance_staff' || r.code === 'finance_manager'
      ? { ...r, grants: [...r.grants, ...FINANCE_INVOICE_GRANTS, ...HR_FINANCE_GRANTS(r.code), ...FINANCE_GRANTS(r.code)] }
      : // «الإدارة العليا: الاطلاع على الخطط والتقارير ومؤشرات الأداء واعتماد الخطط» [MKT §14].
        r.code === 'executive'
        ? { ...r, grants: [...r.grants, ...MARKETING_EXECUTIVE_GRANTS, ...SUSTAINABILITY_EXECUTIVE_GRANTS, ...CS_EXECUTIVE_GRANTS, ...OPS_EXECUTIVE_GRANTS, ...FINANCE_EXECUTIVE_GRANTS, ...PROCUREMENT_EXECUTIVE_GRANTS, ...IT_EXECUTIVE_GRANTS, ...GOV_EXECUTIVE_GRANTS] }
        : // «مدير القسم: رفع الفواتير والمطالبات ومتابعة طلبات قسمه» [FIN §12].
          r.code === 'department_manager'
          ? // «الأقسام: رفع طلب الشراء ومتابعة حالته» [PRC §9].
            { ...r, grants: [...r.grants, ...FINANCE_DEPARTMENT_MANAGER_GRANTS, ...PROCUREMENT_DEPARTMENT_MANAGER_GRANTS] }
          : // «موظف التقنية» (implied by membership since H3b) gains the IT inbox [IT §7.1; DECISIONS §32].
            r.code === 'it_staff'
            ? { ...r, grants: [...r.grants, ...IT_STAFF_GRANTS] }
            : r,
  );
  await ensureCoreRoles([...coreWithFinance, ...SALES_ROLES, ...MARKETING_ROLES, ...SUSTAINABILITY_ROLES, ...CS_ROLES, ...OPS_ROLES, ...PROCUREMENT_ROLES, ...IT_ROLES, ...LEGAL_ROLES, ...GOV_ROLES]);
  for (const def of [...DEFAULT_WORKFLOWS, ...SALES_WORKFLOWS, ...HR_WORKFLOWS, ...MARKETING_WORKFLOWS, ...SUSTAINABILITY_WORKFLOWS, ...CS_WORKFLOWS, ...FINANCE_WORKFLOWS, ...PROCUREMENT_WORKFLOWS])
    await ensureWorkflow(def);
  await ensureSustainabilityMaterials(); // the materials SUS names (ملابس، ورق); the manager adds the rest
  await ensureSustainabilityIndicators(); // the three impact indicators of SUS §2.1, without units or factors
  await ensureMarketingMetrics(); // the fields of MKT §12.1 and the KPIs of MKT §4
  await ensureDefaultTags('sales', DEFAULT_SALES_TAGS); // [SAL §10.4]
  await backfillIdentityHashes();
  // g6 [GOV §1.4; answer a]: the six modules' own target rows are carried into the one target store, once (idempotent).
  await takeOverModuleTargets();
}

/**
 * Memoised per process; a failure is forgotten so the next request retries instead of answering 500
 * until the container is recycled (go-live review F4).
 */
export const ensureBaselineOnce = memoiseUntilSuccess(ensureBaseline);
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
