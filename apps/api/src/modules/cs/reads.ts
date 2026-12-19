import { Department } from '../../core/org/model';
import { getSetting } from '../../core/settings/service';
import { CsConversation, CsTransfer } from './model';
import { conversationFilter } from './conversations.service';

/**
 * Customer Service's read functions for other modules [CS §6.10; CLAUDE.md «Architecture»: never CS's models]. Read by
 * Governance's «الأداء التشغيلي» (GOV §1.2). The KPIs are read through `kpiActuals()` (kpi.service).
 */

/** Conversations received in the period and open now; `null` while Customer Service is not in the org chart (its own rule). */
export async function conversationCounts(fromDay: string, toDay: string, now = new Date()): Promise<{ received: number; open: number } | null> {
  if (!(await Department.exists({ code: 'cs', deletedAt: null }))) return null;
  const [received, open] = await Promise.all([
    CsConversation.countDocuments(conversationFilter({ from: fromDay, to: toDay } as never, '', now)),
    CsConversation.countDocuments(conversationFilter({ open: 'true' } as never, '', now)),
  ]);
  return { received, open };
}

/** Is Customer Service in the org chart? (its KPIs need it) */
export async function customerServiceActive(): Promise<boolean> {
  return !!(await Department.exists({ code: 'cs', deletedAt: null }));
}

/** Conversations of type «شكوى» received in the period (Business Development's «ارتفاع الشكاوى» [BD §5]); `null` without CS. */
export async function complaintCount(fromDay: string, toDay: string): Promise<number | null> {
  if (!(await Department.exists({ code: 'cs', deletedAt: null }))) return null;
  return CsConversation.countDocuments({ type: 'complaint', receivedAt: { $gte: new Date(`${fromDay}T00:00:00+03:00`), $lte: new Date(`${toDay}T23:59:59.999+03:00`) } });
}

/** Customer Service transfers to a department, in the period, of conversations of type «شكوى» [BD §5 «الأخطاء التشغيلية»; BD Q8]. */
export async function complaintTransfersTo(departmentCode: string, fromDay: string, toDay: string): Promise<number> {
  const rows = await CsTransfer.find({ toDepartmentCode: departmentCode, transferredAt: { $gte: new Date(`${fromDay}T00:00:00+03:00`), $lte: new Date(`${toDay}T23:59:59.999+03:00`) } }).select('conversationId').lean();
  if (!rows.length) return 0;
  return CsConversation.countDocuments({ _id: { $in: rows.map((r) => r.conversationId) }, type: 'complaint' });
}

/**
 * CS-b [OPS §5 «رضاء العملاء»; DECISIONS §44 Q23, O4]: Customer Service's ratings as a whole in a period, for Operations'
 * monthly report — counts and the rate only, never a conversation, a comment or a customer. A «مراجعة» is a rating recorded
 * in the period; a negative one is below the level that counts as satisfied (Customer Service's provisional setting); the
 * rate is the share at or above it, as «نسبة رضا العملاء» computes it. Nothing in the system makes a rating «مكررة»: the two
 * repeated figures stay empty. `null` while Customer Service is not in the org chart (its own rule). Days are Riyadh days.
 */
export async function ratingFacts(fromDay: string, toDay: string): Promise<{ reviews: number; negative: number; satisfactionPct: number | null; repeatedNegative: null; repeatedNegativePct: null; satisfiedFromScore: number } | null> {
  if (!(await Department.exists({ code: 'cs', deletedAt: null }))) return null;
  const [satisfied, rated] = await Promise.all([
    getSetting('cs.satisfiedFromScore') as Promise<number>,
    CsConversation.find({ deletedAt: null, 'rating.at': { $gte: new Date(`${fromDay}T00:00:00+03:00`), $lte: new Date(`${toDay}T23:59:59.999+03:00`) } })
      .select('rating.score')
      .lean(),
  ]);
  const scores = rated.map((c) => c.rating?.score as number).filter((s) => typeof s === 'number');
  const happy = scores.filter((s) => s >= satisfied).length;
  return {
    reviews: scores.length,
    negative: scores.length - happy,
    satisfactionPct: scores.length ? Math.round((happy * 1000) / scores.length) / 10 : null,
    repeatedNegative: null,
    repeatedNegativePct: null,
    satisfiedFromScore: satisfied,
  };
}
