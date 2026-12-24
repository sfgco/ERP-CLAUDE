import { SusInitiative } from './model';

/**
 * Sustainability's read functions for other modules [CLAUDE.md «Architecture»: never Sustainability's models]. Read by
 * Business Development's smart alerts [BD §5 «التنمية المستدامة — تأخر تنفيذ المبادرات»].
 */
const FINISHED = ['done', 'cancelled', 'ops_rejected'] as const;

/** Initiatives whose visit day is more than `graceDays` behind `today` and that are not finished. Number and name only. */
export async function lateInitiatives(today: string, graceDays: number, cap = 500): Promise<{ _id: unknown; number: string; nameAr: string; visitDate: string }[]> {
  const d = new Date(`${today}T12:00:00+03:00`);
  d.setUTCDate(d.getUTCDate() - graceDays);
  const limit = d.toISOString().slice(0, 10);
  const rows = await SusInitiative.find({ deletedAt: null, state: { $nin: FINISHED }, visitDate: { $lt: limit } }).select('number nameAr visitDate').sort({ visitDate: 1 }).limit(cap).lean();
  return rows.map((r) => ({ _id: r._id, number: r.number as string, nameAr: r.nameAr, visitDate: r.visitDate }));
}
