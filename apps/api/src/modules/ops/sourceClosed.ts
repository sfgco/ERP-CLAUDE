import type { ClientSession } from 'mongoose';
import {
  OPS_DEPARTMENT_AR,
  OPS_OPEN_VISIT_STATES,
  OPS_VISIT_STATE_AR,
  OPS_VISIT_TYPE_AR,
  type OpsVisitState,
  type OpsVisitType,
} from '@eayni/shared';
import { recordAudit } from '../../core/audit/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { notify } from '../../core/notifications/service';
import { withTransaction } from '../../db';
import { OpsJob, OpsTeam, OpsVisit, OpsVisitEvent } from './model';
import { recordFirstVisitOutcome } from './onTime';
import { opsDeskUserIds } from './people';
import type { OpsSourceClosure, OpsSourceRow } from './ports';
import { PORTS } from './sources';
import { followVisitBooking } from './vehicles.service';

/**
 * QA owner FLW-13 [OPS §2.1, §2.4; SAL §6.2; SUS §6.2, §9; CS §6.7; DECISIONS §50 «قرارات المالك 2026-12-24»]: «لو ألغى
 * القسم المحيل طلبه أو سحبه، الزيارات المفتوحة عليه تنلغي تلقائياً مع السبب، ويوصل إشعار للموظف الميداني ولمكتب التشغيل».
 *
 * The moment is the one FLW-12 already closes the request at: its Operations index turns «مغلق» (`phase: 'closed'`) —
 * Sales cancelled, closed or suspended it before Operations finished, or Operations itself cancelled or rejected it;
 * Sustainability cancelled an initiative or a free destruction request; Customer Service withdrew its transfer, or the
 * desk returned it as not Operations'. Every visit still open on it (scheduled, confirmed, in progress or postponed) moves
 * to «ملغاة» with a reason naming the source's step and its own reason, written as any other step: a row in the visit's log
 * by «النظام» with the event that caused it, an audit row, the same release as the desk's «إلغاء» (the vehicle booked for
 * it) and the request's on-time outcome. Its people and the Operations desk are told. A finished request (`completed`) is
 * never touched; a visit done, not done or cancelled stays as it is; a repeat cancels nothing twice (the move is
 * conditional on the state read).
 */
const OPEN = OPS_OPEN_VISIT_STATES as readonly string[];

/** What started the check: the source's event delivered by the outbox, or a read of the source into the index. */
export interface SourceClosedCause {
  event: string;
  eventId?: string;
}

/** What cancelling a visit releases, whoever cancels it — the desk's «إلغاء» or FLW-13: the vehicle booked for it. */
export async function releaseCancelledVisit(visitId: unknown, session?: ClientSession): Promise<void> {
  await followVisitBooking(visitId, 'cancelled', session);
}

/** The reason written on the visit: the source's step in its own words, on which request, and the reason given with it. */
export function sourceClosedReason(
  row: Pick<OpsSourceRow, 'number' | 'departmentCode' | 'stateAr'>,
  step: OpsSourceClosure | null,
): string {
  const label = step?.labelAr || row.stateAr;
  const dept = OPS_DEPARTMENT_AR[row.departmentCode] ?? '';
  return `أُلغيت تلقائياً: «${label}» على طلب ${dept} ${row.number}${step?.reason ? ` — السبب: ${step.reason}` : ''}`
    .replace(/\s+/g, ' ')
    .trim();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function peopleOf(v: any): Promise<string[]> {
  const team = v.teamId ? await OpsTeam.findById(v.teamId).select('memberUserIds leaderUserId').lean() : null;
  return [
    ...new Set([
      ...(v.assigneeUserIds ?? []).map(String),
      ...(team?.memberUserIds ?? []).map(String),
      ...(team?.leaderUserId ? [String(team.leaderUserId)] : []),
    ]),
  ];
}

/** Cancels the open visits of a request its index reads as closed; returns how many this call cancelled. */
export async function cancelVisitsOfClosedSource(
  row: OpsSourceRow,
  cause: SourceClosedCause = { event: 'ops.sync' },
): Promise<number> {
  if (row.phase !== 'closed') return 0;
  const open = await OpsVisit.find({
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    state: { $in: OPEN },
    deletedAt: null,
  }).lean();
  if (!open.length) return 0;
  const step = (await PORTS[row.sourceType].closedBy?.(row.sourceId)) ?? null;
  const reason = sourceClosedReason(row, step);
  const why = {
    rule: 'FLW-13',
    event: cause.event,
    ...(cause.eventId ? { eventId: cause.eventId } : {}),
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    sourceNumber: row.number,
    sourceState: row.state,
    ...(step ? { step: step.code, stepAr: step.labelAr, stepAt: step.at } : {}),
  };
  const desk = await opsDeskUserIds();
  let cancelled = 0;
  for (const v of open) {
    const from = v.state as OpsVisitState;
    const now = new Date();
    const moved = await withTransaction(async (session) => {
      const upd = await OpsVisit.updateOne(
        { _id: v._id, state: from },
        { $set: { state: 'cancelled', reason } },
        { session },
      );
      if (upd.modifiedCount !== 1) return false;
      await OpsVisitEvent.create(
        [
          {
            visitId: v._id,
            type: 'source_closed',
            from: OPS_VISIT_STATE_AR[from],
            to: OPS_VISIT_STATE_AR.cancelled,
            note: reason,
            cause: why,
            byName: 'النظام',
            at: now,
          },
        ],
        { session },
      );
      await recordAudit(
        SYSTEM_ACTOR,
        {
          action: 'transition',
          resource: 'ops.visits',
          resourceId: String(v._id),
          before: { state: from },
          after: { state: 'cancelled', reason },
          meta: why,
        },
        session,
      );
      await releaseCancelledVisit(v._id, session);
      return true;
    });
    if (!moved) continue;
    cancelled++;
    await recordFirstVisitOutcome(v, 'cancelled', now);
    await notify({
      userIds: [...new Set([...(await peopleOf(v)), ...desk])],
      type: 'ops.visit.cancelled',
      bodyAr: `${v.number} — ${OPS_VISIT_TYPE_AR[v.type as OpsVisitType]} — ${v.beneficiaryName ?? ''} — ${reason}`,
      link: `/ops/visits/${v._id}`,
      data: { visitId: String(v._id), sourceType: row.sourceType, sourceId: row.sourceId },
    });
  }
  return cancelled;
}

/**
 * The daily net of FLW-13: a visit still open on a request the index already reads as closed — closed before this rule, or
 * whose closing event and reads were missed — goes the same way, on its request read fresh from its source.
 */
export async function sweepClosedSourceVisits(): Promise<{ cancelled: number }> {
  const jobIds = await OpsVisit.distinct('jobId', { state: { $in: OPEN }, deletedAt: null });
  if (!jobIds.length) return { cancelled: 0 };
  const closed = await OpsJob.find({ _id: { $in: jobIds }, phase: 'closed' })
    .select('sourceType sourceId')
    .lean();
  let cancelled = 0;
  for (const j of closed) {
    const [row] = await PORTS[j.sourceType].rows({ ids: [String(j.sourceId)] });
    if (row) cancelled += await cancelVisitsOfClosedSource(row, { event: 'ops.visits.closed_sources' });
  }
  return { cancelled };
}
