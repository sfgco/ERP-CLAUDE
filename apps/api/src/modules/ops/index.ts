import { registerRecordAccess } from '../../core/access/registry';
import { registerJob } from '../../core/jobs/registry';
import { registerRecordResolver } from '../../core/records/resolvers';
import { canReadJob, jobLabel, runJobLateAlerts } from './jobs.service';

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
}
