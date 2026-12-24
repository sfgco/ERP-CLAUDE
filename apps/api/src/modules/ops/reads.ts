import { Types } from 'mongoose';
import { OPS_VISIT_UNCOUNTED_STATES, OPS_VISIT_UNCOUNTED_TYPES, type WeekHourHeatmap } from '@eayni/shared';
import { foldHeatmap, heatmapStages } from '../../core/insights/heatmap';
import { Attachment } from '../../core/files/model';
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

/**
 * «جُدول 1 من 4» (R5) [SAL §5.1; OPS §2.4]: the visits of one source request that count against its «عدد الزيارات» —
 * every visit but a cancelled one or one that did not take place — and how many took place. Read by Sales' request page.
 * A delivery («تسليم») is not a counted visit (OR4, DECISIONS §44 Q12): it is left out of both figures.
 */
export async function visitPlanOf(sourceType: string, sourceId: string): Promise<{ scheduled: number; done: number }> {
  if (!Types.ObjectId.isValid(sourceId)) return { scheduled: 0, done: 0 };
  const base = { sourceType, sourceId: new Types.ObjectId(sourceId), deletedAt: null, type: { $nin: [...OPS_VISIT_UNCOUNTED_TYPES] } };
  const [scheduled, done] = await Promise.all([
    OpsVisit.countDocuments({ ...base, state: { $nin: [...OPS_VISIT_UNCOUNTED_STATES] } }),
    OpsVisit.countDocuments({ ...base, state: 'done' }),
  ]);
  return { scheduled, done };
}

/**
 * When requests reached Operations, by Riyadh weekday and hour [OPS §5; DECISIONS §45 Q23]: `referredAt` — Sales' first
 * hand-off, a Sustainability record's creation, a Customer Service transfer's time — never `createdAt`, which is when the
 * sync copied the record. The intake's own filter for the range, so the grid's total is the intake list for those days.
 */
export async function arrivalHeatmap(range: { from: string; to: string }, now = new Date()): Promise<WeekHourHeatmap> {
  await syncJobs();
  const rows = await OpsJob.aggregate<{ _id: { d: number; h: number }; n: number }>([
    { $match: jobFilter({ from: range.from, to: range.to }, '', now) },
    ...heatmapStages('referredAt'),
  ]);
  return foldHeatmap(rows, range, now);
}

/**
 * The people named on a source request's open visits (SR7 [DECISIONS §43 Q22]): a document added on the request after
 * it was sent reaches them with Operations' desk. Visits done, not done or cancelled are left out.
 */
export async function visitAssigneesOfSource(
  sourceType: string,
  sourceId: string,
): Promise<{ visitId: string; userIds: string[] }[]> {
  if (!Types.ObjectId.isValid(sourceId)) return [];
  const rows = await OpsVisit.find({
    sourceType,
    sourceId: new Types.ObjectId(sourceId),
    deletedAt: null,
    state: { $nin: ['done', 'not_done', 'cancelled'] },
  })
    .select('assigneeUserIds')
    .lean();
  return rows.map((v) => ({ visitId: String(v._id), userIds: (v.assigneeUserIds ?? []).map(String) }));
}

/**
 * QA-f FLW-11 [SUS §6.2.4; DECISIONS §26 Q17, §43 Q21]: the photos a source request's visits carry — before, after and per
 * field, on every visit of the request. They are the request's documentation photos (its page shows them under «صور
 * الزيارة ومستنداتها»), so its completion rule counts them with the photos on its weights.
 */
export async function visitPhotoCountOfSource(sourceType: string, sourceId: string): Promise<number> {
  if (!Types.ObjectId.isValid(sourceId)) return 0;
  const rows = await OpsVisit.find({ sourceType, sourceId: new Types.ObjectId(sourceId), deletedAt: null }).select('photosBefore photosAfter fieldPhotos').lean();
  return rows.reduce((s, v) => s + (v.photosBefore?.length ?? 0) + (v.photosAfter?.length ?? 0) + (v.fieldPhotos?.length ?? 0), 0);
}

/**
 * DECISIONS §52 و [SAL §5.4, §5.6; OPS §2.2 step 4, §2.4]: the photos of one «معاينة» visit of a source request, by the
 * visit's number — the image files among its photos (before, after and per field). Read by Sales when the visit records
 * the assessment's result on its request: the result's photos are the visit's, which stay on the visit (nothing copied).
 * Only a finished visit («تمت») counts: one in progress, «لم تتم», postponed or cancelled carries no result, so naming it
 * records nothing without the result's own photos. The visit records its result once it is saved «تمت» (`completeSource`).
 */
export async function inspectionPhotosOf(sourceType: string, sourceId: string, visitNumber: string): Promise<string[]> {
  if (!Types.ObjectId.isValid(sourceId) || !visitNumber.trim()) return [];
  const v = await OpsVisit.findOne({ number: visitNumber.trim().toUpperCase(), sourceType, sourceId: new Types.ObjectId(sourceId), type: 'inspect', state: 'done', deletedAt: null })
    .select('photosBefore photosAfter fieldPhotos')
    .lean();
  if (!v) return [];
  return visitImageIds(v);
}

/** DECISIONS §52 و: the image files among a visit's photos (before, after and per field) — uploaded, not deleted. */
export async function visitImageIds(v: { photosBefore?: unknown[] | null; photosAfter?: unknown[] | null; fieldPhotos?: { attachmentId?: unknown }[] | null }): Promise<string[]> {
  const ids = [...new Set([...(v.photosBefore ?? []), ...(v.photosAfter ?? []), ...(v.fieldPhotos ?? []).map((p) => p.attachmentId)].filter(Boolean).map(String))];
  if (!ids.length) return [];
  const images = await Attachment.find({ _id: { $in: ids }, status: 'uploaded', deletedAt: null, mimeType: /^image\// }).select('_id').lean();
  return images.map((a) => String(a._id));
}
