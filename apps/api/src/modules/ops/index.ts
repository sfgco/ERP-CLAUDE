import { registerRecordAccess, registerRecordPageAccess } from '../../core/access/registry';
import { registerJob } from '../../core/jobs/registry';
import { registerRecordResolver } from '../../core/records/resolvers';
import { canReadJob, jobLabel, materialSaleWorkItems, runJobLateAlerts, sweepOpenVisitSources } from './jobs.service';
import { canReadContainerFiles, runReturnDueAlerts } from './containers.service';
import { registerOpsReports } from './reports';
import { registerCalendarSource } from '../../core/calendar/sources';
import { registerSharedCalendarSource } from '../../core/calendar/sharedRules';
import { registerNumberLookup, singleHit } from '../../core/records/numberSearch';
import { OpsJob } from './model';
import { registerTaskSourceResolver, registerWorkSource } from '../../core/tasks/service';
import { canOpenVisit, canReadVisit, migrateLegacyVisits, runVisitLateAlerts, runVisitReminders, visitCalendarItems, visitLabel, visitSharedItems, visitWorkItems } from './visits.service';
import { OPS_CODING_DOCUMENT_TYPES, OPS_KPIS } from '@eayni/shared';
import { openOn, registerCodedDocumentAccess } from '../../core/coding';
import { openableIssuedReportIds } from './coding';
import { registerKpiDefinitions, registerKpiReader } from '../../core/kpi/registry';
import { canReadReportFiles, opsKpiMonth } from './monthlyReport';
import { registerSummarySource } from '../../core/insights/weeklySummary';
import { weeklyFigures } from './dashboard.service';
import { arrivalHeatmap } from './reads';

export { OPS_EXECUTIVE_GRANTS, OPS_ROLES } from './roles';

let registered = false;
/** Wire the Operations module into the platform (record access for files, labels, jobs). Idempotent. */
export function registerOpsModule(): void {
  if (registered) return;
  registered = true;
  // O1 [OPS §2.1, §5; DECISIONS §28 Q10]: files on Operations' own file of a request; the late-to-schedule notice.
  registerRecordAccess('ops_job', (req, id) => canReadJob(req, id));
  registerRecordResolver('ops_job', jobLabel);
  // The search by number [DECISIONS §45 Q15–Q19; INSIGHTS_PLAN §4.2]: Operations' file carries its source's number and
  // opens on the source's key (`/ops/requests/:type/:id`); a visit has its own number.
  registerNumberLookup('ops_job', 'ops', async (n) => {
    const jobs = await OpsJob.find({ number: n }).select('number serviceAr beneficiary sourceType sourceId').lean();
    return jobs.map((j) => ({ id: String(j._id), linkId: String(j.sourceId), sub: j.sourceType, label: `${j.number} — ${j.serviceAr ?? ''} — ${j.beneficiary?.name ?? ''}` }));
  });
  registerJob('ops.jobs.late', (now) => runJobLateAlerts(now), 'frequent');
  // I9 [INSIGHTS_PLAN §3.6; DECISIONS §45 Q30]: «الملخص الأسبوعي» reads the dashboard's period cards and, from the
  // dashboard's heatmap, the three busiest hours of the week.
  registerSummarySource({
    department: 'ops',
    figures: (week) => weeklyFigures(week),
    busiest: async (week, now) => ({ cells: (await arrivalHeatmap(week, now)).busiest, link: '/ops/dashboard' }),
  });
  // O2 [OPS §2.4, §3; DECISIONS §28 Q1, Q10, plan §11 item 5]: visits — files, labels, the calendar, «مهامي», reminders,
  // late visits (only when the grace is set) and the takeover of the appointments the thin stages had set.
  // OPS-s [DECISIONS §43 Q21–Q23]: with the file in hand, one of the visit's files also opens for the source's reader.
  registerRecordAccess('ops_visit', (req, id, ctx) => canReadVisit(req, id, ctx));
  // QA-c SAL-4: the visit's page is the desk's and the visit's people's (`load`), without the file doors.
  registerRecordPageAccess('ops_visit', (req, id) => canOpenVisit(req, id));
  registerRecordResolver('ops_visit', visitLabel);
  registerNumberLookup('ops_visit', 'ops', singleHit(visitLabel));
  registerTaskSourceResolver('ops_visit', visitLabel);
  registerCalendarSource('ops_visits', (req, from, to) => visitCalendarItems(req, from, to));
  // CAL-ops (DECISIONS §44 Q45 (a), Q46 (b)): the visits of «التقويم المشترك», for the departments its rule names.
  registerSharedCalendarSource('ops_visits', (req, from, to) => visitSharedItems(req, from, to));
  registerWorkSource('ops_visits', (req) => visitWorkItems(req));
  // OR11 (DECISIONS §44 Q41 (a)): a material sale reaches its responsible employee's «مهامي».
  registerWorkSource('ops_material_sales', (req) => materialSaleWorkItems(req));
  registerJob('ops.visits.reminders', (now) => runVisitReminders(now), 'frequent');
  registerJob('ops.visits.late', (now) => runVisitLateAlerts(now), 'frequent');
  registerJob('ops.visits.migrate', () => migrateLegacyVisits(), 'daily');
  // QA owner FLW-13 (DECISIONS §50): the daily net — every request with an open visit read again from its source.
  registerJob('ops.visits.closed_sources', () => sweepOpenVisitSources(), 'daily');
  // O3 [OPS §2.3]: photos of containers and the supplier's receipt document; rentals past their period, told once.
  registerRecordAccess('ops_container', (req) => canReadContainerFiles(req));
  registerRecordAccess('ops_stock_receipt', (req) => canReadContainerFiles(req));
  registerJob('ops.containers.return_due', (now) => runReturnDueAlerts(now), 'daily');
  // O4 [OPS §6]: the seven reports on the core export builder.
  registerOpsReports();
  // OR6 [OPS §5; DECISIONS §44 Q20, Q21; GOV-a]: «التقرير الشهري» — Operations' measures in the one target store (the on-time
  // rate and the error rate of each block; no value shipped), their month reader for Governance, and the report's files.
  registerKpiDefinitions(OPS_KPIS.map((k) => ({ code: k.code, nameAr: k.nameAr, unit: k.unit, direction: k.direction, module: 'ops' })));
  registerKpiReader('ops', (month) => opsKpiMonth(month));
  registerRecordAccess('ops_monthly_report', (req) => canReadReportFiles(req));
  // «سجل الترميز» [DECISIONS §52 ز]: an issued monthly report that exists opens for the report's readers — its page's own
  // check, one query for all the rows.
  registerCodedDocumentAccess(OPS_CODING_DOCUMENT_TYPES.monthlyReport, async (req, ids) =>
    openOn(await openableIssuedReportIds(req, ids)),
  );
}
