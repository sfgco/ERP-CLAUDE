import { getSetting } from '../../core/settings/service';
import { notify } from '../../core/notifications/service';
import { businessDaysBetween, loadHolidaySet, riyadhDate } from '../../core/dates/businessDays';
import { departmentManagerUserIds } from '../../core/tasks/jobs';
import { GovNote, GovTask } from './model';
import { governanceManagerIds, logEvent } from './access';

/**
 * «إرسال تنبيهات تلقائية عند اقتراب موعد التسليم أو تجاوز المدة المحددة. (يومين عمل)» [GOV §1.9; plan §5.5; Q8]. For
 * each responsible not yet approved: once when the due date is `gov.reminderBusinessDays` working days away or less
 * (the owner's value: 2 — Fri–Sat and the holidays skipped, the HR work calendar), and once on overdue to the
 * responsible, the task's sender and the Governance manager (repeated only when the owner sets
 * `gov.overdueRepeatBusinessDays`; empty until then). Each alert is claimed on the record before it is sent, so
 * two runs never send it twice.
 */
const dayStart = (day: string) => new Date(`${day}T00:00:00+03:00`);

export async function runTaskReminders(now = new Date()): Promise<{ reminded: number; overdue: number }> {
  const lead = ((await getSetting('gov.reminderBusinessDays')) as number | null) ?? 2;
  const repeat = (await getSetting('gov.overdueRepeatBusinessDays')) as number | null;
  const holidays = await loadHolidaySet();
  const today = riyadhDate(now);
  const open = await GovTask.find({ stage: { $ne: 'completed' }, 'assignees.state': { $in: ['new', 'in_progress', 'returned'] } }).lean();
  let reminded = 0;
  let overdue = 0;
  let managers: string[] | null = null;
  for (const t of open) {
    for (const a of t.assignees) {
      if (!['new', 'in_progress', 'returned'].includes(a.state)) continue;
      const userId = String(a.userId);
      if (t.dueDate < today) {
        // Once on overdue; again every `gov.overdueRepeatBusinessDays` working days while it stays open, when set.
        if (a.overdueAlertedAt && (!repeat || businessDaysBetween(a.overdueAlertedAt, now, holidays) < repeat)) continue;
        const claimed = await GovTask.updateOne(
          { _id: t._id, assignees: { $elemMatch: { userId: a.userId, overdueAlertedAt: a.overdueAlertedAt ?? null } } },
          { $set: { 'assignees.$[a].overdueAlertedAt': now } },
          { arrayFilters: [{ 'a.userId': a.userId }] },
        );
        if (claimed.modifiedCount !== 1) continue;
        managers ??= await governanceManagerIds();
        await notify({ userIds: [...new Set([userId, String(t.createdBy), ...managers])], type: 'gov.task.overdue', bodyAr: `${t.number} — ${t.title} — ${a.nameAr}`, link: `/governance/tasks/${t._id}`, data: { taskId: String(t._id), userId } });
        await logEvent({ recordType: 'task', recordId: t._id, type: 'overdue_alerted', userId: a.userId, byName: 'النظام', at: now });
        overdue++;
        continue;
      }
      if (a.remindedAt) continue;
      if (businessDaysBetween(now, dayStart(t.dueDate), holidays) > lead) continue;
      const claimed = await GovTask.updateOne(
        { _id: t._id, assignees: { $elemMatch: { userId: a.userId, remindedAt: null } } },
        { $set: { 'assignees.$[a].remindedAt': now } },
        { arrayFilters: [{ 'a.userId': a.userId }] },
      );
      if (claimed.modifiedCount !== 1) continue;
      await notify({ userIds: [userId], type: 'gov.task.reminder', bodyAr: `${t.number} — ${t.title} — موعد التسليم ${t.dueDate}`, link: `/governance/tasks/${t._id}`, data: { taskId: String(t._id) } });
      await logEvent({ recordType: 'task', recordId: t._id, type: 'reminded', userId: a.userId, byName: 'النظام', at: now });
      reminded++;
    }
  }
  return { reminded, overdue };
}

/**
 * Corrective actions are reminded like tasks [GOV §1.9, §1.10; DECISIONS §34 Q15]: once two working days before the
 * deadline (the setting), once on overdue to the responsible, his department's manager and the note's author; repeated
 * only when the owner sets `gov.overdueRepeatBusinessDays`.
 */
export async function runActionReminders(now = new Date()): Promise<{ reminded: number; overdue: number }> {
  const lead = ((await getSetting('gov.reminderBusinessDays')) as number | null) ?? 2;
  const repeat = (await getSetting('gov.overdueRepeatBusinessDays')) as number | null;
  const holidays = await loadHolidaySet();
  const today = riyadhDate(now);
  const open = await GovNote.find({ state: 'open', 'actions.state': { $in: ['requested', 'returned'] } }).lean();
  let reminded = 0;
  let overdue = 0;
  for (const n of open) {
    for (const a of n.actions) {
      if (!['requested', 'returned'].includes(a.state)) continue;
      const who = String(a.responsibleUserId);
      if (a.deadline < today) {
        if (a.overdueAlertedAt && (!repeat || businessDaysBetween(a.overdueAlertedAt, now, holidays) < repeat)) continue;
        const claimed = await GovNote.updateOne(
          { _id: n._id, actions: { $elemMatch: { seq: a.seq, overdueAlertedAt: a.overdueAlertedAt ?? null } } },
          { $set: { 'actions.$[a].overdueAlertedAt': now } },
          { arrayFilters: [{ 'a.seq': a.seq }] },
        );
        if (claimed.modifiedCount !== 1) continue;
        const managers = await departmentManagerUserIds(String(n.departmentId));
        await notify({ userIds: [...new Set([who, ...managers, String(n.createdBy)])], type: 'gov.action.overdue', bodyAr: `${n.number} — ${a.required} — ${a.responsibleName}`, link: `/governance/notes/${n._id}`, data: { noteId: String(n._id), seq: a.seq } });
        await logEvent({ recordType: 'note', recordId: n._id, type: 'action_overdue_alerted', actionSeq: a.seq, byName: 'النظام', at: now });
        overdue++;
        continue;
      }
      if (a.remindedAt) continue;
      if (businessDaysBetween(now, dayStart(a.deadline), holidays) > lead) continue;
      const claimed = await GovNote.updateOne(
        { _id: n._id, actions: { $elemMatch: { seq: a.seq, remindedAt: null } } },
        { $set: { 'actions.$[a].remindedAt': now } },
        { arrayFilters: [{ 'a.seq': a.seq }] },
      );
      if (claimed.modifiedCount !== 1) continue;
      await notify({ userIds: [who], type: 'gov.action.reminder', bodyAr: `${n.number} — ${a.required} — موعد المعالجة ${a.deadline}`, link: `/governance/notes/${n._id}`, data: { noteId: String(n._id), seq: a.seq } });
      await logEvent({ recordType: 'note', recordId: n._id, type: 'action_reminded', actionSeq: a.seq, byName: 'النظام', at: now });
      reminded++;
    }
  }
  return { reminded, overdue };
}
