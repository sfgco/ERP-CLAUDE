export { GOV_ROLES, GOV_EXECUTIVE_GRANTS } from './roles';
export { governanceRouter } from './routes';
import { registerRecordAccess, registerRecordLock } from '../../core/access/registry';
import { registerJob } from '../../core/jobs/registry';
import { registerWorkSource } from '../../core/tasks/service';
import { canReadTaskFiles, govTaskWorkItems } from './tasks.service';
import { runTaskReminders } from './jobs';

let registered = false;
/**
 * Wire Governance and Oversight into the platform [GOV; docs/GOV_PLAN.md; DECISIONS §34]. Idempotent.
 * - A Governance task shows in each responsible's «مهامي» through a work source — never copied into core tasks;
 * - the files of a task open for Governance, the executive and its responsible employees, and none is deleted;
 * - the reminder two working days before the due date and the overdue alert run every few minutes [GOV §1.9].
 */
export function registerGovernanceModule(): void {
  if (registered) return;
  registered = true;
  registerWorkSource('gov_tasks', (req) => govTaskWorkItems(req));
  registerRecordAccess('gov_task', (req, id) => canReadTaskFiles(req, id));
  registerRecordLock('gov_task', async () => true);
  registerJob('gov.taskReminders', (now) => runTaskReminders(now), 'frequent');
}
