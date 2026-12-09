import { notify } from '../../core/notifications/service';
import { governanceUserIds } from './access';
import { GovLateAlert } from './model';
import { lateWork } from './ports';

/**
 * «توفير تنبيهات تلقائية عند … تأخر تنفيذ المهام والمشاريع» [GOV §1.6; plan §12; DECISIONS §34 Q20] — job
 * `gov.lateWork` (daily). Every platform task, IT project and Marketing project that has newly passed its date is told to
 * Governance once: each run sends one notification listing what became late since the last run, and the key collection
 * guarantees an item is never told twice (unless its date moves and it becomes late again). Governance's own tasks and
 * corrective actions have their own overdue alerts (g1, g3) and are not repeated here.
 */
export async function runLateWork(now = new Date()): Promise<{ alerted: number }> {
  const items = await lateWork(now);
  if (!items.length) return { alerted: 0 };
  const keyOf = (i: (typeof items)[number]) => `${i.kind}:${String(i.refId)}:${i.due}`;
  const told = new Set((await GovLateAlert.find({ key: { $in: items.map(keyOf) } }).select('key').lean()).map((r) => r.key));
  const fresh = items.filter((i) => !told.has(keyOf(i)));
  if (!fresh.length) return { alerted: 0 };
  try {
    await GovLateAlert.insertMany(
      fresh.map((i) => ({ key: keyOf(i), kind: i.kind, refId: i.refId, departmentId: i.departmentId, number: i.number, titleAr: i.titleAr, due: i.due, alertedAt: now })),
      { ordered: false },
    );
  } catch (e) {
    // A run that overlapped this one already told some of them: only a duplicate key is expected here.
    if ((e as { code?: number }).code !== 11000) throw e;
  }
  const ids = await governanceUserIds();
  const list = fresh.slice(0, 5).map((i) => `${i.number} — ${i.titleAr}`).join('، ');
  if (ids.length)
    await notify({
      userIds: ids,
      type: 'gov.late_work',
      bodyAr: `${fresh.length} من المهام والمشاريع تجاوزت موعدها: ${list}${fresh.length > 5 ? '…' : ''}`,
      link: '/governance/compliance',
      data: { count: fresh.length },
    });
  return { alerted: fresh.length };
}
