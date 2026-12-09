import { OpsJob, OpsVisit } from './model';
import { jobFilter, syncJobs } from './jobs.service';
import { summarize } from './weights/service';

/**
 * Operations' read functions for other modules [OPS §5; CLAUDE.md «Architecture»: never Operations' models]. Read by
 * Governance's «الأداء التشغيلي» (GOV §1.2).
 */
const dayStart = (d: string) => new Date(`${d}T00:00:00+03:00`);
const dayEnd = (d: string) => new Date(`${d}T23:59:59.999+03:00`);

/** The period's requests (incoming, open, late, completed), visits scheduled and done, and weights received (kg). */
export async function operationsSummary(fromDay: string, toDay: string, now = new Date()) {
  await syncJobs();
  const count = (q: Record<string, unknown>) => OpsJob.countDocuments(jobFilter(q, '', now));
  const [incoming, open, late, completed] = await Promise.all([count({ from: fromDay, to: toDay }), count({ open: 'true' }), count({ late: 'true' }), count({ from: fromDay, to: toDay, phase: 'completed' })]);
  const visits = await OpsVisit.aggregate<{ _id: string; n: number }>([{ $match: { deletedAt: null, scheduledStart: { $gte: dayStart(fromDay), $lte: dayEnd(toDay) } } }, { $group: { _id: '$state', n: { $sum: 1 } } }]);
  const scheduled = visits.filter((x) => x._id !== 'cancelled').reduce((s, x) => s + x.n, 0);
  const weights = await summarize({ from: fromDay, to: toDay, groupBy: 'material' }, 'ops');
  return { incoming, open, late, completed, visitsScheduled: scheduled, visitsDone: visits.find((x) => x._id === 'done')?.n ?? 0, weightKg: weights.totalKg };
}

/** Field visits recorded «لم تتم» in the period — one of Business Development's operational-error figures [BD §5; BD Q8]. */
export async function visitsNotDone(fromDay: string, toDay: string): Promise<number> {
  return OpsVisit.countDocuments({ deletedAt: null, state: 'not_done', scheduledStart: { $gte: dayStart(fromDay), $lte: dayEnd(toDay) } });
}

/** Requests referred to Operations in the period and rejected by it («مرفوض») — another operational-error figure [BD §5; BD Q8]. */
export async function rejectedRequests(fromDay: string, toDay: string): Promise<number> {
  await syncJobs();
  return OpsJob.countDocuments({ state: 'ops_rejected', referredAt: { $gte: dayStart(fromDay), $lte: dayEnd(toDay) } });
}
