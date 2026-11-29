import type { FilterQuery } from 'mongoose';
import { dayTime } from './attendance.service';
import { Contract } from './model';
import { Goal } from './performance.model';

/**
 * Filters shared by the HR dashboard and the list endpoints its cards open [HR §5]: the count on a card and the
 * rows behind it are built from the same query, so they cannot disagree (`hr-h4.test.ts`).
 */
const DAY = 86_400_000;

/** The dashboard's population: every file that is not resigned or terminated. */
export const ON_STAFF: FilterQuery<unknown> = { status: { $nin: ['resigned', 'terminated'] } };
const LIVE_CONTRACT = { status: { $in: ['active', 'renewing'] } };

/** Employees whose probation ends within `days` from now (live contracts only). */
export async function probationEndingEmployeeIds(days: number, now = new Date()): Promise<unknown[]> {
  return Contract.find({
    ...LIVE_CONTRACT,
    probationEndDate: { $gte: now, $lte: new Date(now.getTime() + days * DAY) },
  }).distinct('employeeId');
}

/** Employees holding a live contract of this type. */
export async function contractTypeEmployeeIds(type: string): Promise<unknown[]> {
  return Contract.find({ ...LIVE_CONTRACT, type }).distinct('employeeId');
}

/** Employees with an active or achieved goal. */
export async function goalEmployeeIds(): Promise<unknown[]> {
  return Goal.distinct('employeeId', { deletedAt: null, state: { $in: ['active', 'achieved'] } });
}

/** Approved leave requests covering the Riyadh day `day` («في إجازة اليوم»). */
export function leaveActiveOnFilter(day: string): FilterQuery<unknown> {
  return {
    type: 'leave',
    $or: [{ state: 'approved' }, { state: 'closed', 'decision.outcome': 'approved' }],
    'details.startDate': { $lte: dayTime(day, '23:59') },
    'details.endDate': { $gte: new Date(dayTime(day, '00:00').getTime() - DAY) },
  };
}

/** Requests submitted between `minAgeDays` and `maxAgeDays` whole days ago. */
export function requestAgeFilter(minAgeDays?: number, maxAgeDays?: number, now = new Date()): FilterQuery<unknown> | null {
  if (minAgeDays === undefined && maxAgeDays === undefined) return null;
  const createdAt: Record<string, Date> = {};
  if (minAgeDays !== undefined) createdAt.$lte = new Date(now.getTime() - minAgeDays * DAY);
  if (maxAgeDays !== undefined) createdAt.$gt = new Date(now.getTime() - (maxAgeDays + 1) * DAY);
  return { createdAt };
}
