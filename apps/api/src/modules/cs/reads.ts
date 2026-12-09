import { Department } from '../../core/org/model';
import { CsConversation } from './model';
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
