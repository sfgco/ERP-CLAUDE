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
import { publish } from '../../core/outbox/service';
import { type Id, withTransaction } from '../../db';
import { OpsJob, OpsTeam, OpsVisit, OpsVisitEvent } from './model';
import { recordFirstVisitOutcome } from './onTime';
import { opsDeskUserIds } from './people';
import type { OpsSourceClosure, OpsSourceRow } from './ports';
import { PORTS } from './sources';
import { followVisitBooking } from './vehicles.service';
import { WeightReceipt } from './weights/model';

/**
 * QA owner FLW-13 [OPS §2.1, §2.4; SAL §6.2; SUS §6.2, §9; CS §6.7; DECISIONS §50 «قرارات المالك 2026-12-24»]: «لو ألغى
 * القسم المحيل طلبه أو سحبه، الزيارات المفتوحة عليه تنلغي تلقائياً مع السبب، ويوصل إشعار للموظف الميداني ولمكتب التشغيل».
 *
 * The moment is the one FLW-12 already closes the request at: its Operations index turns «مغلق» (`phase: 'closed'`).
 *  - A closing for good — Sales «تم إلغاء المشروع», «تم الإغلاق دون استكمال» or «تم الإغلاق بنجاح» before Operations
 *    finished, Operations' own «ملغي» / «مرفوض» on a Sales request, Sustainability's «إلغاء», Customer Service's «سحب
 *    التحويل» or the desk's «إعادة الطلب: ليس من اختصاص القسم» — cancels every visit still open on it (scheduled,
 *    confirmed, in progress or postponed), in one transaction per request: «ملغاة» with a reason naming the source's step
 *    and its reason, a row in the visit's log by «النظام» with its cause, an audit row, the release of the desk's «إلغاء»
 *    (the vehicle booked for it), the request's on-time outcome (`source_cancelled`, out of the rate) and the event
 *    `ops.visits.cancelled_by_source`, whose subscriber tells each visit's people of their visit and the desk once of the
 *    request — the one who took the step left out.
 *  - «مؤقت حتى اعتماد المالك»: a visit with weights recorded on it is never cancelled by itself (its weights stay counted):
 *    it stays as it is and its people and the desk are told to finish it («تمت» / «لم تتم») — `ops.visit.finish_required`.
 *  - «مؤقت حتى اعتماد المالك»: a step the source may take back (`reversibleSteps`: Sales «تم إيقاف المشروع» and «إعادة إلى
 *    المبيعات للتعديل», Operations' «رفض الطلب» of a Sustainability request) cancels nothing; the visits' people and the
 *    desk are told, once per step, and the desk decides — `ops.request.suspended`.
 * A finished request (`completed`) is never touched; a visit done, not done or cancelled stays as it is; a repeat moves
 * nothing twice (each move is conditional on the state read) and tells nobody twice (each notice has its outbox key).
 */
const OPEN = OPS_OPEN_VISIT_STATES as readonly string[];

/** What started the check: the source's event delivered by the outbox, or a read of the source into the index. */
export interface SourceClosedCause {
  event: string;
  eventId?: string;
}

/** What cancelling a visit releases, whoever cancels it — the desk's «إلغاء» or FLW-13: the vehicle booked for it. */
export async function releaseCancelledVisit(visitId: Id, session?: ClientSession): Promise<void> {
  await followVisitBooking(visitId, 'cancelled', session);
}

/** The source's step in its own words, on which request, and the reason given with it. */
function closingText(
  row: Pick<OpsSourceRow, 'number' | 'departmentCode' | 'stateAr'>,
  step: OpsSourceClosure | null,
): string {
  const label = step?.labelAr || row.stateAr;
  const dept = OPS_DEPARTMENT_AR[row.departmentCode] ?? '';
  return `«${label}» على طلب ${dept} ${row.number}${step?.reason ? ` — السبب: ${step.reason}` : ''}`
    .replace(/\s+/g, ' ')
    .trim();
}
/** The reason written on a visit cancelled with its request. */
export function sourceClosedReason(
  row: Pick<OpsSourceRow, 'number' | 'departmentCode' | 'stateAr'>,
  step: OpsSourceClosure | null,
): string {
  return `أُلغيت تلقائياً: ${closingText(row, step)}`;
}
const FINISH_AR = 'سُجلت عليها أوزان، فلم تُلغَ: أنهِها بـ«تمت» أو «لم تتم»';
const SUSPENDED_AR = 'خطوة يمكن الرجوع عنها، فلم تُلغَ الزيارة: يقرر مكتب التشغيل';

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
/** A visit as the notices name it, with its people at the time of the move. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function visitNote(v: any) {
  return {
    id: String(v._id),
    number: v.number as string,
    typeAr: OPS_VISIT_TYPE_AR[v.type as OpsVisitType] ?? '',
    beneficiaryName: (v.beneficiaryName ?? '') as string,
    people: await peopleOf(v),
  };
}
type VisitNote = Awaited<ReturnType<typeof visitNote>>;

/** Applies FLW-13 to a request its index reads as closed; returns how many visits this call cancelled. */
export async function cancelVisitsOfClosedSource(
  row: OpsSourceRow,
  cause: SourceClosedCause = { event: 'ops.sync' },
): Promise<number> {
  const port = PORTS[row.sourceType];
  // A request back with its source (Sales «إعادة إلى المبيعات للتعديل», a Sustainability request Operations rejected) is
  // not closed, but its step is one the source may take back: told below, nothing moved.
  if (row.phase !== 'closed' && !(row.phase === 'waiting' && port.reversibleSteps?.length)) return 0;
  const open = await OpsVisit.find({
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    state: { $in: OPEN },
    deletedAt: null,
  }).lean();
  if (!open.length) return 0;
  const step = (await port.closedBy?.(row.sourceId)) ?? null;
  const job = await OpsJob.findOne({ sourceType: row.sourceType, sourceId: row.sourceId })
    .select('_id')
    .lean();
  const jobId = job ? String(job._id) : row.sourceId;
  const why = {
    rule: 'FLW-13',
    event: cause.event,
    ...(cause.eventId ? { eventId: cause.eventId } : {}),
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    sourceNumber: row.number,
    sourceState: row.state,
    ...(step
      ? {
          step: step.code,
          stepAr: step.labelAr,
          stepAt: step.at,
          ...(step.byUserId ? { byUserId: step.byUserId } : {}),
        }
      : {}),
  };
  const request = {
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    sourceNumber: row.number,
    byUserId: step?.byUserId ?? null,
  };
  // One notice per closing step: the step's time (or the state, when the source logged none) keys it in the outbox.
  const stepKey = step?.at ? new Date(step.at).toISOString() : row.state;

  if (step && port.reversibleSteps?.includes(step.code)) {
    await publish({
      type: 'ops.request.suspended',
      aggregateType: 'ops_job',
      aggregateId: jobId,
      idempotencyKey: `ops.flw13.suspended:${row.sourceType}:${row.sourceId}:${stepKey}`,
      payload: {
        ...request,
        text: `${closingText(row, step)} — ${SUSPENDED_AR}`,
        cause: why,
        visits: await Promise.all(open.map(visitNote)),
      },
    });
    return 0;
  }
  if (row.phase !== 'closed') return 0;

  const weighed = new Set(
    (
      await WeightReceipt.distinct('visitId', {
        visitId: { $in: open.map((v) => v._id) },
        supersededById: null,
      })
    ).map(String),
  );
  for (const v of open.filter((x) => weighed.has(String(x._id))))
    await publish({
      type: 'ops.visit.finish_required',
      aggregateType: 'ops_visit',
      aggregateId: String(v._id),
      idempotencyKey: `ops.flw13.finish:${v._id}:${stepKey}`,
      payload: {
        ...request,
        text: `${closingText(row, step)} — ${FINISH_AR}`,
        cause: why,
        visit: await visitNote(v),
      },
    });
  const toCancel = open.filter((x) => !weighed.has(String(x._id)));
  if (!toCancel.length) return 0;

  const reason = sourceClosedReason(row, step);
  const notes = new Map(
    await Promise.all(toCancel.map(async (v) => [String(v._id), await visitNote(v)] as const)),
  );
  const now = new Date();
  return withTransaction(async (session) => {
    const done: VisitNote[] = [];
    for (const v of toCancel) {
      const from = v.state as OpsVisitState;
      const upd = await OpsVisit.updateOne(
        { _id: v._id, state: from },
        { $set: { state: 'cancelled', reason } },
        { session },
      );
      if (upd.modifiedCount !== 1) continue;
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
      await recordFirstVisitOutcome(v, 'cancelled', now, { session, bySource: true });
      done.push(notes.get(String(v._id))!);
    }
    // The notices go with the move (the outbox, in the same transaction), so a crash after it loses none.
    if (done.length)
      await publish(
        {
          type: 'ops.visits.cancelled_by_source',
          aggregateType: 'ops_job',
          aggregateId: jobId,
          payload: { ...request, text: reason, cause: why, visits: done },
        },
        session,
      );
    return done.length;
  });
}

// ------------------------------------------------------------------------------------------------
// The notices, from the outbox (registered in `events.ts`)
// ------------------------------------------------------------------------------------------------
interface NoticePayload {
  sourceType: string;
  sourceId: string;
  sourceNumber: string;
  byUserId: string | null;
  text: string;
  visits?: VisitNote[];
  visit?: VisitNote;
}
const visitLine = (v: VisitNote) => `${v.number} — ${v.typeAr} — ${v.beneficiaryName}`;

/**
 * Each visit's people are told of their own visit, the desk once of the request (the visits named), and the one who took
 * the closing step is left out. `finish` is per visit, so the desk is told of that visit.
 */
export async function deliverSourceClosedNotice(
  kind: 'cancelled' | 'suspended' | 'finish',
  p: NoticePayload,
): Promise<void> {
  const type =
    kind === 'cancelled'
      ? 'ops.visit.cancelled'
      : kind === 'suspended'
        ? 'ops.job.suspended'
        : 'ops.visit.finish_required';
  const visits = p.visit ? [p.visit] : (p.visits ?? []);
  const actor = p.byUserId ? String(p.byUserId) : '';
  const desk = (await opsDeskUserIds()).filter((u) => u !== actor);
  const deskSet = new Set(desk);
  for (const v of visits) {
    const people = v.people.filter((u) => u !== actor && !deskSet.has(u));
    if (people.length)
      await notify({
        userIds: people,
        type,
        bodyAr: `${visitLine(v)} — ${p.text}`,
        link: `/ops/visits/${v.id}`,
        data: { visitId: v.id, sourceType: p.sourceType, sourceId: p.sourceId },
      });
  }
  if (!desk.length || !visits.length) return;
  if (kind === 'finish')
    await notify({
      userIds: desk,
      type,
      bodyAr: `${visitLine(visits[0])} — ${p.text}`,
      link: `/ops/visits/${visits[0].id}`,
      data: { visitId: visits[0].id, sourceType: p.sourceType, sourceId: p.sourceId },
    });
  else
    await notify({
      userIds: desk,
      type,
      bodyAr: `${visits.map((v) => v.number).join('، ')} — ${p.text}`,
      link: `/ops/requests/${p.sourceType}/${p.sourceId}`,
      data: { sourceType: p.sourceType, sourceId: p.sourceId, visitIds: visits.map((v) => v.id) },
    });
}
