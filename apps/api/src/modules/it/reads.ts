import { ItProject } from './projects.model';

/**
 * IT's read functions for other modules [IT §7.2; CLAUDE.md «Architecture»: never IT's models]. Read by Governance's
 * «الأداء التشغيلي» and its late-work alert (GOV §1.2, §1.6).
 */
const OPEN = { $nin: ['completed', 'cancelled'] as const };

/** IT projects open, and open past their due date (`today` is Riyadh's YYYY-MM-DD). */
export async function itProjectCounts(today: string): Promise<{ open: number; late: number }> {
  const [open, late] = await Promise.all([ItProject.countDocuments({ state: OPEN }), ItProject.countDocuments({ state: OPEN, dueDate: { $lt: today } })]);
  return { open, late };
}

/** The open IT projects past their due date: number, name and date only. */
export async function lateItProjects(today: string, cap = 500): Promise<{ _id: unknown; number: string; nameAr: string; dueDate: string }[]> {
  const rows = await ItProject.find({ state: OPEN, dueDate: { $lt: today } }).select('number nameAr dueDate').limit(cap).lean();
  return rows.map((p) => ({ _id: p._id, number: p.number as string, nameAr: p.nameAr as string, dueDate: String(p.dueDate) }));
}
