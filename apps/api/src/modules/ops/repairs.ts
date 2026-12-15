import { SALES_REQUEST_STATE_AR } from '@eayni/shared';
import { recordAudit } from '../../core/audit/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { OpsJob } from './model';

/**
 * ERP-012 (DECISIONS §41.8): the same seeds wrote Operations' copy of those sales requests with the state `closed` and
 * no Arabic label. The copy follows its source: `closed_success` with its label, in place, with one audit entry each.
 * Run by the baseline after a deploy; idempotent.
 */
export async function repairRetiredSalesMirrors(): Promise<number> {
  const rows = await OpsJob.find({ sourceType: 'sales_request', state: 'closed' })
    .select('_id number')
    .lean();
  let repaired = 0;
  for (const r of rows) {
    const after = { state: 'closed_success', stateAr: SALES_REQUEST_STATE_AR.closed_success };
    const res = await OpsJob.updateOne({ _id: r._id, state: 'closed' }, { $set: after });
    if (!res.modifiedCount) continue;
    repaired++;
    await recordAudit(SYSTEM_ACTOR, {
      action: 'update',
      resource: 'ops.jobs',
      resourceId: String(r._id),
      before: { state: 'closed' },
      after,
      meta: { repair: 'ERP-012', number: r.number },
    });
  }
  return repaired;
}
