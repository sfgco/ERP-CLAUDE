import { SALES_REQUEST_STATE_AR } from '@eayni/shared';
import { recordAudit } from '../../core/audit/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { FinCase } from './cases.model';
import { PRC_TO_FIN_PRIORITY } from '../procurement/financePort';

/**
 * Finance's files that copied a value the fixes of 2026-12-15 no longer write (DECISIONS §41.8), corrected in place with
 * one audit entry each — never through purge and reseed. Run by the baseline after a deploy; idempotent.
 *
 * - ERP-011: a purchase request's file kept Procurement's own priority (`medium`, `low`), which Finance's table has no
 *   label for; it becomes Finance's, by the same map the port now uses (PRC_TO_FIN_PRIORITY).
 * - ERP-012: a sales request's file kept the state `closed`; it becomes `closed_success`, as its source does.
 */
export async function repairFinanceMirrors(): Promise<{ priorities: number; states: number }> {
  let priorities = 0;
  const old = Object.keys(PRC_TO_FIN_PRIORITY).filter(
    (p) => p !== PRC_TO_FIN_PRIORITY[p as keyof typeof PRC_TO_FIN_PRIORITY],
  );
  const prc = await FinCase.find({ sourceType: 'prc_request', priority: { $in: old } })
    .select('_id number priority')
    .lean();
  for (const c of prc) {
    const to = PRC_TO_FIN_PRIORITY[c.priority as keyof typeof PRC_TO_FIN_PRIORITY];
    const res = await FinCase.updateOne({ _id: c._id, priority: c.priority }, { $set: { priority: to } });
    if (!res.modifiedCount) continue;
    priorities++;
    await recordAudit(SYSTEM_ACTOR, {
      action: 'update',
      resource: 'finance.cases',
      resourceId: String(c._id),
      before: { priority: c.priority },
      after: { priority: to },
      meta: { repair: 'ERP-011', number: c.number },
    });
  }
  let states = 0;
  const sales = await FinCase.find({ sourceType: 'sales_request', state: 'closed' })
    .select('_id number')
    .lean();
  for (const c of sales) {
    const after = { state: 'closed_success', stateAr: SALES_REQUEST_STATE_AR.closed_success };
    const res = await FinCase.updateOne({ _id: c._id, state: 'closed' }, { $set: after });
    if (!res.modifiedCount) continue;
    states++;
    await recordAudit(SYSTEM_ACTOR, {
      action: 'update',
      resource: 'finance.cases',
      resourceId: String(c._id),
      before: { state: 'closed' },
      after,
      meta: { repair: 'ERP-012', number: c.number },
    });
  }
  return { priorities, states };
}
