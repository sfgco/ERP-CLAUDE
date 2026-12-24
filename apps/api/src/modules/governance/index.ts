export { GOV_ROLES, GOV_EXECUTIVE_GRANTS } from './roles';
export { governanceRouter } from './routes';
import { registerRecordAccess, registerRecordLock, registerSensitiveOwnerType } from '../../core/access/registry';
import { registerScopeCaps } from '../../core/rbac/service';
import { registerJob } from '../../core/jobs/registry';
import { registerNumberLookup } from '../../core/records/numberSearch';
import { GovNote, GovNotice, GovTask } from './model';
import { govReach } from './access';
import { registerOrganizationWideAssigners, registerWorkSource } from '../../core/tasks/service';
import { canReadTaskFiles, govTaskWorkItems } from './tasks.service';
import { runActionReminders, runTaskReminders } from './jobs';
import { canReadNoteFiles, govActionWorkItems } from './notes.service';
import { runLowPerformance } from './targets.service';
import { runLateWork } from './lateWork';
import { registerGovExports } from './log.service';
import { NOTICE_DOCUMENT_TYPE, canReadNoticeFiles, noticePagesFor } from './notices.service';
import { APPROVED_ATTACHMENT_OWNER, ATTACHMENT_DOCUMENT_TYPE, approvedAttachmentPagesFor } from './attachments.service';
import { LETTER_SEAL_OWNER, openableLetterIds } from './letters.service';
import { LETTER_DOCUMENT_TYPE } from './letters.numbers';
import { INCOMING_FILE_OWNER, canReadIncomingFiles, openableIncomingIds } from './incoming.service';
import { GOV_INCOMING_DOCUMENT_TYPE } from '@eayni/shared';
import { openOn, registerCodedDocumentAccess } from '../../core/coding';
import { registerSummarySource } from '../../core/insights/weeklySummary';
import { weeklyFigures } from './weekly';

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
  // BD-r (a) [DECISIONS §35]: «لوحة مهام القسم» of Governance lists and assigns every active employee of the organisation.
  registerOrganizationWideAssigners(['gov_staff', 'gov_manager']);
  // GOV-r (b) [DECISIONS §34]: Governance and Oversight reads no one's attendance, lateness or absence but its own — not as a
  // department manager, not as a direct manager; its own punches and days stay («الملف الشخصي» › «الحضور والانصراف»).
  registerScopeCaps(['gov_staff', 'gov_manager'], { 'hr.attendance': 'own', 'hr.attendance.reports': null });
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
  // The search by number [DECISIONS §45 Q15–Q19]: each behind the same check as its files. A notice opens on
  // Governance's page for Governance and the executive, and on «تعاميمي» for a recipient.
  registerNumberLookup('gov_task', 'governance', async (n) => {
    const d = await GovTask.findOne({ number: n }).select('number title').lean();
    return d ? [{ id: String(d._id), label: `${d.number} — ${d.title}` }] : [];
  });
  registerNumberLookup('gov_notice', 'governance', async (n, req) => {
    const d = await GovNotice.findOne({ number: n }).select('number title').lean();
    if (!d) return [];
    const r = govReach(req);
    return [{ id: String(d._id), label: `${d.number} — ${d.title}`, ...(r.member || r.executive ? {} : { sub: 'mine' }) }];
  });
  // I2: Business Development's notices (`BDN-`) sit in the same store, behind the same check; they open on BD's desk for
  // BD and the executive, and on «تعاميمي» of BD for a recipient.
  registerRecordAccess('bd_notice', (req, id) => canReadNoticeFiles(req, id));
  registerNumberLookup('bd_notice', 'business_development', async (n, req) => {
    const d = await GovNotice.findOne({ number: n, senderDepartmentCode: 'business_development' }).select('number title').lean();
    if (!d) return [];
    const codes = req.auth.roleCodes ?? [];
    const desk = codes.includes('bd_staff') || codes.includes('bd_manager') || codes.includes('executive');
    return [{ id: String(d._id), label: `${d.number} — ${d.title}`, ...(desk ? {} : { sub: 'mine' }) }];
  });
  registerNumberLookup('gov_note', 'governance', async (n) => {
    const d = await GovNote.findOne({ number: n }).select('number title').lean();
    return d ? [{ id: String(d._id), label: `${d.number} — ${d.title}` }] : [];
  });
  // BD-r د [DECISIONS §35 «BD-r part 2»]: the files of «المرفقات الإدارية المعتمدة» open only through the place's own
  // download, which checks the reader's department and logs every download; the platform's generic file and documents
  // doors refuse them (the uploader of a file aside — the files core's own rule), and none is ever deleted.
  registerRecordAccess(APPROVED_ATTACHMENT_OWNER, async () => false);
  registerRecordLock(APPROVED_ATTACHMENT_OWNER, async () => true);
  // g4 [GOV §1.6; Q19]: a target below its minimum at period end (or under the owner's pace during it), told once.
  registerJob('gov.lowPerformance', (now) => runLowPerformance(now), 'daily');
  // g5 [GOV §1.6; Q20]: platform tasks and IT and Marketing projects newly past their date, told to Governance once.
  registerJob('gov.lateWork', (now) => runLateWork(now), 'daily');
  // g5 [GOV §1.11, §2 «تصدير التقارير»]: the log and the targets in the core export builder (`governance.reports`).
  registerGovExports();
  // I9 part 3b [INSIGHTS_PLAN §3.6; DECISIONS §45 Q30]: «الملخص الأسبوعي» states Governance's own work of the week (tasks,
  // notices, notes, corrective actions) — never another department's figures, Legal's or anyone's attendance.
  registerSummarySource({ department: 'governance', figures: (week) => weeklyFigures(week) });
  // GOV-r د «الخطابات الصادرة» [DECISIONS §34 GOV-r]: the signature and stamp are private files — no page reads them (only
  // their uploader, the platform's rule), their download is audited, and they are never deleted (approved letters keep
  // them). No job any more: the policy POL-ADM-001 replaced the number hold (DECISIONS §47 NUM2 G4).
  registerSensitiveOwnerType(LETTER_SEAL_OWNER);
  registerRecordAccess(LETTER_SEAL_OWNER, async () => false);
  registerRecordLock(LETTER_SEAL_OWNER, async () => true);
  // NUM2 G9 «الوارد» [DECISIONS §47 «الوارد» I4, I8]: the files of an incoming document open for its readers only, and none
  // is ever deleted.
  registerRecordAccess(INCOMING_FILE_OWNER, (req, id) => canReadIncomingFiles(req, id));
  registerRecordLock(INCOMING_FILE_OWNER, async () => true);
  // «سجل الترميز» [DECISIONS §52 ز]: every department reads the register; a number's link opens for whoever opens its
  // document's page — each page's own check: the letter's readers, the circular's desk and its recipients («تعاميمي»),
  // the approved attachment's readers, the incoming document's readers — one query per type for all the rows.
  registerCodedDocumentAccess(LETTER_DOCUMENT_TYPE, async (req, ids) => openOn(await openableLetterIds(req, ids)));
  registerCodedDocumentAccess(NOTICE_DOCUMENT_TYPE, (req, ids) => noticePagesFor(req, ids));
  registerCodedDocumentAccess(ATTACHMENT_DOCUMENT_TYPE, (req, ids) => approvedAttachmentPagesFor(req, ids));
  registerCodedDocumentAccess(GOV_INCOMING_DOCUMENT_TYPE, async (req, ids) =>
    openOn(await openableIncomingIds(req, ids)),
  );
}
