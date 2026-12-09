export { GOV_ROLES, GOV_EXECUTIVE_GRANTS } from './roles';
export { governanceRouter } from './routes';
import { registerRecordAccess, registerRecordLock } from '../../core/access/registry';
import { registerJob } from '../../core/jobs/registry';
import { registerWorkSource } from '../../core/tasks/service';
import { canReadTaskFiles, govTaskWorkItems } from './tasks.service';
import { runActionReminders, runTaskReminders } from './jobs';
import { canReadNoteFiles, govActionWorkItems } from './notes.service';
import { runLowPerformance } from './targets.service';
import { runLateWork } from './lateWork';
import { registerGovExports } from './log.service';
import { canReadNoticeFiles } from './notices.service';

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
  // g2 [GOV §4]: the files of a notice — Governance, the executive and its recipients (a circular's News readers are).
  registerRecordAccess('gov_notice', (req, id) => canReadNoticeFiles(req, id));
  registerRecordLock('gov_notice', async () => true);
  // g3 [GOV §1.10, §2]: corrective actions in «مهامي», their reminders, and the files of a note.
  registerWorkSource('gov_actions', govActionWorkItems);
  registerJob('gov.actionReminders', (now) => runActionReminders(now), 'frequent');
  registerRecordAccess('gov_note', (req, id) => canReadNoteFiles(req, id));
  registerRecordLock('gov_note', async () => true);
  // g4 [GOV §1.6; Q19]: a target below its minimum at period end (or under the owner's pace during it), told once.
  registerJob('gov.lowPerformance', (now) => runLowPerformance(now), 'daily');
  // g5 [GOV §1.6; Q20]: platform tasks and IT and Marketing projects newly past their date, told to Governance once.
  registerJob('gov.lateWork', (now) => runLateWork(now), 'daily');
  // g5 [GOV §1.11, §2 «تصدير التقارير»]: the log and the targets in the core export builder (`governance.reports`).
  registerGovExports();
}
