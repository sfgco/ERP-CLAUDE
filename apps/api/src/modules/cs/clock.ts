import type { CsPriority, CsTargets, CsWorkingHours } from '@eayni/shared';
import { getSetting } from '../../core/settings/service';

/**
 * The Customer Service clock [CS §6.10 «المدة المستهدفة»; DECISIONS §27 Q6]. Targets are minutes per priority; they
 * count inside the department's working hours (Riyadh time) when those are set, in calendar time otherwise. A target
 * that is not set yields no deadline at all, so nothing is ever marked late before the owner gives the values.
 */
const MIN = 60_000;
const RIYADH = 3 * 3600_000;
const hm = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

/** Working windows from `from` onwards, one per working day, as UTC instants. */
function* windows(from: Date, hours: NonNullable<CsWorkingHours>, maxDays = 800): Generator<[number, number]> {
  const local = new Date(from.getTime() + RIYADH);
  let day = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  for (let i = 0; i < maxDays; i += 1, day += 24 * 3600_000) {
    if (!hours.days.includes(new Date(day).getUTCDay())) continue;
    yield [day + hm(hours.from) * MIN - RIYADH, day + hm(hours.to) * MIN - RIYADH];
  }
}

export function addWorkingMinutes(from: Date, minutes: number, hours: CsWorkingHours): Date {
  if (!hours) return new Date(from.getTime() + minutes * MIN);
  let remaining = minutes * MIN;
  for (const [start, end] of windows(from, hours)) {
    const begin = Math.max(start, from.getTime());
    if (begin >= end) continue;
    if (remaining <= end - begin) return new Date(begin + remaining);
    remaining -= end - begin;
  }
  return new Date(from.getTime() + minutes * MIN);
}

/** Working minutes between two instants (0 when `to` is not after `from`). */
export function workingMinutesBetween(from: Date, to: Date, hours: CsWorkingHours): number {
  if (to <= from) return 0;
  if (!hours) return Math.round((to.getTime() - from.getTime()) / MIN);
  let total = 0;
  for (const [start, end] of windows(from, hours)) {
    if (start >= to.getTime()) break;
    const a = Math.max(start, from.getTime());
    const b = Math.min(end, to.getTime());
    if (b > a) total += b - a;
  }
  return Math.round(total / MIN);
}

export interface CsClock {
  response: CsTargets;
  resolution: CsTargets;
  hours: CsWorkingHours;
}
export async function loadClock(): Promise<CsClock> {
  const [response, resolution, hours] = await Promise.all([getSetting('cs.responseTargetMinutes'), getSetting('cs.resolutionTargetMinutes'), getSetting('cs.workingHours')]);
  return { response: response as CsTargets, resolution: resolution as CsTargets, hours: hours as CsWorkingHours };
}
/** Deadlines of a conversation received at `receivedAt`; `null` where the owner has not set the target. */
export function deadlines(clock: CsClock, priority: CsPriority, receivedAt: Date) {
  const r = clock.response[priority];
  const s = clock.resolution[priority];
  return {
    responseDueAt: r ? addWorkingMinutes(receivedAt, r, clock.hours) : null,
    resolveDueAt: s ? addWorkingMinutes(receivedAt, s, clock.hours) : null,
    hadResolveTarget: !!s,
  };
}
