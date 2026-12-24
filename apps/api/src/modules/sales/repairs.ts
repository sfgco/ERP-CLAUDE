import { DISCOUNT_EXECUTIVE_ONLY_AR } from '@eayni/shared';
import { recordAudit } from '../../core/audit/service';
import { User } from '../../core/auth/model';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { notify } from '../../core/notifications/service';
import { discountFacts, discountNoticeAr, discountSummaryAr } from './quotes.discount';
import { Quote, QuoteEvent } from './quotes.model';
import { SalesRequest } from './requests.model';

/**
 * ERP-012 (DECISIONS §41.8): two seeds wrote the state `closed`, which no sales workflow has; the model now refuses a
 * state without an Arabic label, so such a row could not be saved again. Each one becomes `closed_success` in place —
 * what those seeded requests were — with one audit entry, never through purge and reseed (the reviewers' accounts keep
 * their passwords). Run by the baseline after a deploy; idempotent: a second run finds nothing.
 */
export async function repairRetiredSalesStates(): Promise<number> {
  const rows = await SalesRequest.find({ state: 'closed' }).select('_id number').lean();
  let repaired = 0;
  for (const r of rows) {
    const res = await SalesRequest.updateOne(
      { _id: r._id, state: 'closed' },
      { $set: { state: 'closed_success' } },
    );
    if (!res.modifiedCount) continue;
    repaired++;
    await recordAudit(SYSTEM_ACTOR, {
      action: 'update',
      resource: 'sales.requests',
      resourceId: String(r._id),
      before: { state: 'closed' },
      after: { state: 'closed_success' },
      meta: { repair: 'ERP-012', number: r.number },
    });
  }
  return repaired;
}

/**
 * DECISIONS §52 أ (قرار المالك, 2026-12-24): every discount needs the executive. A quote priced before the rule may
 * still wait at the Sales manager's level, or carry it as a draft: its level becomes `executive` in place, once, with an
 * audit entry; a waiting one also gets its «طلب اعتماد» event (the approvals log and the quote's history show it) and
 * the executives are notified, so it reaches their «بانتظار اعتمادي» and leaves the manager's. Run by the baseline
 * after a deploy; idempotent: a second run finds nothing.
 */
export async function raiseDiscountApprovalLevels(): Promise<number> {
  const rows = await Quote.find({
    deletedAt: null,
    state: { $in: ['draft', 'pending_approval'] },
    'approval.requiredLevel': { $ne: 'executive' },
    $or: [{ maxDiscountBp: { $gt: 0 } }, { discountTotalHalalas: { $gt: 0 } }],
  })
    .select(
      'number state approval maxDiscountBp discountTotalHalalas discountReason ownerUserId createdByUserId',
    )
    .lean();
  if (!rows.length) return 0;
  const executives = (
    await User.find({ status: 'active', deletedAt: null, 'roles.role': 'executive' }).select('_id').lean()
  ).map((u) => String(u._id));
  let raised = 0;
  for (const r of rows) {
    const from = r.approval?.requiredLevel ?? 'none';
    const res = await Quote.updateOne(
      { _id: r._id, state: r.state, 'approval.requiredLevel': { $ne: 'executive' } },
      { $set: { 'approval.requiredLevel': 'executive' } },
    );
    if (!res.modifiedCount) continue;
    raised++;
    const waiting = r.state === 'pending_approval';
    if (waiting)
      await QuoteEvent.create({
        quoteId: r._id,
        type: 'approval_requested',
        fromState: r.state,
        toState: r.state,
        byEmail: SYSTEM_ACTOR.email,
        note: DISCOUNT_EXECUTIVE_ONLY_AR,
        data: { level: 'executive', raisedFrom: from, rule: 'DECISIONS §52 أ', ...discountFacts(r) },
      });
    await recordAudit(SYSTEM_ACTOR, {
      action: 'update',
      resource: 'sales.quotes',
      resourceId: String(r._id),
      before: { requiredLevel: from },
      after: { requiredLevel: 'executive' },
      meta: { repair: 'DECISIONS §52 أ', number: r.number, state: r.state },
    });
    if (waiting)
      await notify({
        userIds: executives.filter(
          (u) => u !== String(r.ownerUserId) && u !== String(r.createdByUserId ?? ''),
        ),
        type: 'sales.quote.approval_requested',
        bodyAr: `${r.number} — ${discountSummaryAr(r)}${discountNoticeAr(r)}`,
        link: `/sales/quotes/${r._id}`,
        data: { quoteId: String(r._id) },
      });
  }
  return raised;
}
