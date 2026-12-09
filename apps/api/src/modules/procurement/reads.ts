import { PrcRequest } from './model';

/**
 * Procurement's read functions for other modules [PRC §7; CLAUDE.md «Architecture»: never Procurement's models]. Read by
 * Governance's «الأداء التشغيلي» (GOV §1.2).
 */
const dayStart = (d: string) => new Date(`${d}T00:00:00+03:00`);
const dayEnd = (d: string) => new Date(`${d}T23:59:59.999+03:00`);

/** Purchase requests received in the period (drafts excluded) and open now. */
export async function purchaseRequestCounts(fromDay: string, toDay: string): Promise<{ received: number; open: number }> {
  const [received, open] = await Promise.all([
    PrcRequest.countDocuments({ deletedAt: null, state: { $ne: 'draft' }, createdAt: { $gte: dayStart(fromDay), $lte: dayEnd(toDay) } }),
    PrcRequest.countDocuments({ deletedAt: null, state: { $ne: 'draft' }, closedAt: null }),
  ]);
  return { received, open };
}
