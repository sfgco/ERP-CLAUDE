import { recordAudit } from '../../core/audit/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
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
