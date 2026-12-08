import { getSetting } from '../../core/settings/service';
import { notify } from '../../core/notifications/service';
import { businessDaysBetween, loadHolidaySet, riyadhDate } from '../../core/dates/businessDays';
import { GovTask } from './model';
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
