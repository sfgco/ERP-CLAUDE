import { MktProject } from './model';

/**
 * Marketing's read functions for other modules [MKT §13; CLAUDE.md «Architecture»: never Marketing's models]. Read by
 * Governance's «الأداء التشغيلي» and its late-work alert (GOV §1.2, §1.6). A target cell's actual and names are read through
 * `marketingCellActual()`, `campaignNames()` and `metricNames()` (analysis.service).
 */
const OPEN = { $nin: ['completed', 'cancelled'] as const };
const PAST = (today: string) => ({ $nin: [null, ''], $lt: today });

/** Marketing projects open, and open past their end date (`today` is Riyadh's YYYY-MM-DD). */
export async function marketingProjectCounts(today: string): Promise<{ open: number; late: number }> {
  const [open, late] = await Promise.all([
    MktProject.countDocuments({ deletedAt: null, state: OPEN }),
    MktProject.countDocuments({ deletedAt: null, state: OPEN, endDate: PAST(today) }),
  ]);
  return { open, late };
}

/** The open Marketing projects past their end date: number, name, department and date only. */
export async function lateMarketingProjects(today: string, cap = 500): Promise<{ _id: unknown; number: string; nameAr: string; departmentId: unknown; endDate: string }[]> {
  const rows = await MktProject.find({ deletedAt: null, state: OPEN, endDate: PAST(today) }).select('number nameAr departmentId endDate').limit(cap).lean();
  return rows.map((p) => ({ _id: p._id, number: p.number as string, nameAr: p.nameAr as string, departmentId: p.departmentId ?? null, endDate: String(p.endDate) }));
}
