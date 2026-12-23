import { OPS_VISIT_STATES, type EventStatus, type OpsVisitState } from '@eayni/shared';
import { labelOf } from '@/lib/labels';

/**
 * The status of a calendar item [EP §13]: an event's own (SAL §9 «مجدول / تم / لم يتم / إعادة جدولة / ملغي»), or the
 * state of the module record a read-only item shows — an Operations visit carries «حالات الزيارة» [OPS §2.4]
 * (QA-b CAL-1: `in_progress`, `confirmed` and `postponed` showed as raw keys).
 */
export type CalendarStatus = EventStatus | OpsVisitState;

const VISIT_STATES: readonly string[] = OPS_VISIT_STATES;

/** A visit is named by the visit list; anything else (and a visit status that list lacks) by the event list. */
export function eventStatusLabel(e: { type?: string; status?: string | null }): string {
  if (e.type === 'visit' && e.status && VISIT_STATES.includes(e.status))
    return labelOf('calendar.visitStatuses', e.status);
  return labelOf('calendar.statuses', e.status);
}

export const statusTone: Record<CalendarStatus, 'slate' | 'green' | 'red' | 'amber' | 'blue'> = {
  scheduled: 'blue',
  confirmed: 'blue',
  in_progress: 'amber',
  done: 'green',
  not_done: 'red',
  rescheduled: 'amber',
  postponed: 'amber',
  cancelled: 'slate',
};
