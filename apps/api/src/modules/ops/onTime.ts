import type { ClientSession, Types } from 'mongoose';
import { getSetting } from '../../core/settings/service';
import { dayEnd, riyadhDay } from './access';
import { OpsJob, OpsVisit } from './model';
import type { Id } from '../../db';

/**
 * «الطلبات المنفذة في الوقت» [OPS §5; DECISIONS §44 Q21, Q22 — «مؤقت حتى اعتماد المالك»]. A request is on time when its
 * first visit was scheduled within the scheduling rule (the deadline Operations already counts, `scheduleDueAt`: the
 * source's three business days, or `ops.scheduleWithinBusinessDays` for a transfer) and done on its day. Both facts are
 * stored when they happen, by the first visit only, on a request that had no visit before; a request counts once.
 *  - «جُدولت ضمن المهلة»: the first visit was created by the deadline, or there was no deadline (nothing is late on an
 *    empty rule).
 *  - «تمت في يومها»: the first visit was done by the end of the Riyadh day it was first set for, plus the grace
 *    (`ops.lateGraceHours`) when the owner sets it; a first visit «لم تتم» or «ملغاة» was not.
 */
interface JobForFacts {
  _id: Types.ObjectId;
  scheduleDueAt?: Date | null;
  onTime?: { firstVisitId?: Id | null } | null;
}

/** Called when a visit is created, inside its transaction. Writes nothing when the request had a visit before. */
export async function recordFirstVisit(
  job: JobForFacts,
  visit: { _id: Types.ObjectId; number: string; scheduledStart: Date },
  now: Date,
  session?: ClientSession,
): Promise<void> {
  if (job.onTime?.firstVisitId) return;
  const earlier = await OpsVisit.countDocuments({ jobId: job._id, _id: { $ne: visit._id } }).session(
    session ?? null,
  );
  if (earlier) return;
  const due = job.scheduleDueAt ?? null;
  await OpsJob.updateOne(
    { _id: job._id, 'onTime.firstVisitId': null },
    {
      $set: {
        onTime: {
          firstVisitId: visit._id,
          firstVisitNumber: visit.number,
          scheduledAt: now,
          dueAt: due,
          scheduledWithinRule: !due || now.getTime() <= new Date(due).getTime(),
          visitDay: riyadhDay(visit.scheduledStart),
        },
      },
    },
    { session },
  );
}

/**
 * Called when a visit becomes «تمت», «لم تتم» or «ملغاة». Only the request's first visit counts, and only once. A visit the
 * system cancelled because its source closed the request (QA owner FLW-13, `bySource`) is stored as `source_cancelled`: no
 * Operations failure — the monthly report leaves it out of the on-time rate and shows it as cancelled by the source.
 */
export async function recordFirstVisitOutcome(
  visit: { _id: Types.ObjectId; jobId: Types.ObjectId },
  to: string,
  at: Date,
  opts: { session?: ClientSession; bySource?: boolean } = {},
): Promise<void> {
  if (!['done', 'not_done', 'cancelled'].includes(to)) return;
  const job = await OpsJob.findOne({
    _id: visit.jobId,
    'onTime.firstVisitId': visit._id,
    'onTime.outcome': null,
  })
    .select('onTime')
    .session(opts.session ?? null)
    .lean();
  if (!job?.onTime?.visitDay) return;
  const grace = ((await getSetting('ops.lateGraceHours')) as number | null) ?? 0;
  const doneOnDay = to === 'done' && at.getTime() <= dayEnd(job.onTime.visitDay).getTime() + grace * 3600_000;
  const outcome = to === 'cancelled' && opts.bySource ? 'source_cancelled' : to;
  await OpsJob.updateOne(
    { _id: job._id, 'onTime.outcome': null },
    { $set: { 'onTime.outcome': outcome, 'onTime.outcomeAt': at, 'onTime.doneOnDay': doneOnDay } },
    { session: opts.session },
  );
}
