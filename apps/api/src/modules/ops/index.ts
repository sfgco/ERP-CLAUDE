import { registerRecordAccess } from '../../core/access/registry';
import { registerJob } from '../../core/jobs/registry';
import { registerRecordResolver } from '../../core/records/resolvers';
import { canReadJob, jobLabel, runJobLateAlerts } from './jobs.service';
import { canReadContainerFiles, runReturnDueAlerts } from './containers.service';
import { registerOpsReports } from './reports';
import { registerCalendarSource } from '../../core/calendar/sources';
import { registerTaskSourceResolver, registerWorkSource } from '../../core/tasks/service';
import { canReadVisit, migrateLegacyVisits, runVisitLateAlerts, runVisitReminders, visitCalendarItems, visitLabel, visitWorkItems } from './visits.service';

export { OPS_EXECUTIVE_GRANTS, OPS_ROLES } from './roles';

let registered = false;
/** Wire the Operations module into the platform (record access for files, labels, jobs). Idempotent. */
export function registerOpsModule(): void {
  if (registered) return;
  registered = true;
  // O1 [OPS §2.1, §5; DECISIONS §28 Q10]: files on Operations' own file of a request; the late-to-schedule notice.
  registerRecordAccess('ops_job', (req, id) => canReadJob(req, id));
  registerRecordResolver('ops_job', jobLabel);
  registerJob('ops.jobs.late', (now) => runJobLateAlerts(now), 'frequent');
  // O2 [OPS §2.4, §3; DECISIONS §28 Q1, Q10, plan §11 item 5]: visits — files, labels, the calendar, «مهامي», reminders,
  // late visits (only when the grace is set) and the takeover of the appointments the thin stages had set.
  registerRecordAccess('ops_visit', (req, id) => canReadVisit(req, id));
  registerRecordResolver('ops_visit', visitLabel);
  registerTaskSourceResolver('ops_visit', visitLabel);
  registerCalendarSource('ops_visits', (req, from, to) => visitCalendarItems(req, from, to));
  registerWorkSource('ops_visits', (req) => visitWorkItems(req));
  registerJob('ops.visits.reminders', (now) => runVisitReminders(now), 'frequent');
  registerJob('ops.visits.late', (now) => runVisitLateAlerts(now), 'frequent');
  registerJob('ops.visits.migrate', () => migrateLegacyVisits(), 'daily');
  // O3 [OPS §2.3]: photos of containers and the supplier's receipt document; rentals past their period, told once.
  registerRecordAccess('ops_container', (req) => canReadContainerFiles(req));
  registerRecordAccess('ops_stock_receipt', (req) => canReadContainerFiles(req));
  registerJob('ops.containers.return_due', (now) => runReturnDueAlerts(now), 'daily');
  // O4 [OPS §6]: the seven reports on the core export builder.
  registerOpsReports();
}
