import type { ClientSession } from 'mongoose';
import { SCRAP_DIRECTION_AR, type SCRAP_TRANSFER_STATUSES, type ScrapDirection } from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import type { ReceiptChange } from '../sustainability/weightsPort';
import { SalesRequest, SalesRequestAction } from './requests.model';

/**
 * The Sales part of scrap for Operations [SAL §5.6; OPS §2.2; DECISIONS §44 Q38 (c), OPS_REVIEW_PLAN §3.6 finding 4,
 * §3.8]. Sales owns the scrap request, its money and its follow-up tasks; Operations reads them through Sales' port and
 * raises a task through Sales' own service, whose checks stay here.
 */

/**
 * The states past «تم الاستلام» where the money is followed: the Finance stage of SAL §6.1 (`at_finance`,
 * `finance_needs_info`, `finance_rejected`), a purchase's «اعتمدت المالية المبلغ — بانتظار السداد» and «تم التحويل»
 * (DECISIONS §30 Q8).
 */
const MONEY_STATES = new Set([
  'at_finance',
  'finance_needs_info',
  'finance_rejected',
  'transfer_approved',
  'transferred',
]);
const CLOSED_STATES = new Set(['closed_success', 'closed_incomplete', 'suspended', 'cancelled']);

/**
 * Where a scrap request's money stands, for Operations' pages (Q38 (c)): its direction and, once Operations' part is
 * done, the record's own state as Sales and Finance give it. **No amount**: Sales' agreed price stays the one figure
 * Operations reads (golden rule 5; DECISIONS §30 Q8).
 */
export function scrapMoney(r: {
  state: string;
  scrap?: { direction?: string | null } | null;
  states?: Record<string, { labelAr: string }>;
}): {
  direction: ScrapDirection | null;
  directionAr: string | null;
  stage: 'finance' | 'closed' | null;
  stateAr: string | null;
} {
  const direction = (r.scrap?.direction as ScrapDirection | undefined) ?? null;
  const stage = CLOSED_STATES.has(r.state) ? 'closed' : MONEY_STATES.has(r.state) ? 'finance' : null;
  return {
    direction,
    directionAr: direction ? SCRAP_DIRECTION_AR[direction] : null,
    stage,
    stateAr: stage ? (r.states?.[r.state]?.labelAr ?? r.state) : null,
  };
}

/** One SAL §5.6 follow-up task as Operations reads it: who, what, when, done or not, the transfer — never a price. */
export interface ScrapTaskForOps {
  _id: string;
  taskNumber: string | null;
  assigneeUserId: string;
  assigneeName: string;
  taskType: string;
  customersToContact: number | null;
  assignedAt: Date | null;
  visitAt: Date | null;
  taskStatus: 'done' | 'not_done';
  transferStatus: (typeof SCRAP_TRANSFER_STATUSES)[number];
  notes: string | null;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function scrapTasksForOps(rows: any[]): ScrapTaskForOps[] {
  return rows.map((t) => ({
    _id: String(t._id),
    taskNumber: t.task?.number ?? null,
    assigneeUserId: String(t.assigneeUserId),
    assigneeName: t.assigneeName ?? '',
    taskType: t.taskType,
    customersToContact: t.customersToContact ?? null,
    assignedAt: t.assignedAt ?? null,
    visitAt: t.visitAt ?? null,
    taskStatus: t.taskStatus === 'done' ? 'done' : 'not_done',
    transferStatus: t.transferStatus ?? 'not_transferred',
    notes: t.notes ?? null,
  }));
}

/**
 * A corrected weight receipt on a scrap request [OPS_REVIEW_PLAN §3.6 finding 4]: the weight Sales copied when
 * Operations recorded «الوزن الفعلي» follows the correction, as an initiative's does. A new receipt is not added here —
 * it reaches the request through «تسجيل الوزن الفعلي ومحضر الاستلام» — and a request with no actual weight yet is left
 * as it is. The request's log keeps the old and the new figure (append-only), and the audit the change.
 */
export async function onScrapReceipt(
  req: AuthedRequest,
  sourceId: unknown,
  change: ReceiptChange,
  session?: ClientSession,
): Promise<void> {
  if (!change.corrected || !change.addKg) return;
  const r = await SalesRequest.findOne({
    _id: sourceId,
    type: 'scrap',
    deletedAt: null,
    'scrap.actualWeightKg': { $ne: null },
  })
    .select('number scrap')
    .session(session ?? null)
    .lean();
  const before = r?.scrap?.actualWeightKg;
  if (!r || typeof before !== 'number') return;
  const after = Math.max(0, before + change.addKg);
  await SalesRequest.updateOne({ _id: r._id }, { $set: { 'scrap.actualWeightKg': after } }, { session });
  await SalesRequestAction.create(
    [
      {
        requestId: r._id,
        action: 'weight_corrected',
        actorUserId: String(req.auth.user._id),
        actorEmail: req.auth.user.email,
        actorRelations: ['ops_manager'],
        note: change.note,
      },
    ],
    { session },
  );
  await recordAudit(
    actorFrom(req),
    {
      action: 'update',
      resource: 'sales.requests',
      resourceId: String(r._id),
      before: { actualWeightKg: before },
      after: { actualWeightKg: after },
    },
    session,
  );
}
