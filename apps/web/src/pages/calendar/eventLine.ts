/**
 * «خط العنوان» of a calendar item [EP §13; DECISIONS §40 Q22 (a)]: time · title · type · place or organizer, the same
 * in the day, week and month views and readable on a phone. The place when the event has one (where to go), otherwise
 * «الجهة المنظمة» of an occasion, otherwise the name of the colleague who organized it. An all-day item has no time.
 */
export interface LineItem {
  title: string;
  type: string;
  startAt: string;
  allDay?: boolean;
  location?: string;
  organizer?: string;
  ownerNameAr?: string;
}
export interface LineParts {
  time?: string;
  title: string;
  type: string;
  where?: string;
}

export function eventWhere(e: Pick<LineItem, 'location' | 'organizer' | 'ownerNameAr'>): string | undefined {
  return e.location?.trim() || e.organizer?.trim() || e.ownerNameAr?.trim() || undefined;
}

export function eventLineParts(
  e: LineItem,
  formatTime: (iso: string) => string,
  typeLabel: (type: string) => string,
): LineParts {
  return {
    time: e.allDay ? undefined : formatTime(e.startAt),
    title: e.title,
    type: typeLabel(e.type),
    where: eventWhere(e),
  };
}

export const LINE_SEPARATOR = ' · ';
/** The whole line as one string: the chip's tooltip and its accessible name. */
export function joinLine(p: LineParts): string {
  return [p.time, p.title, p.type, p.where].filter(Boolean).join(LINE_SEPARATOR);
}

/**
 * The record types a new event may link to. A contract, a purchase request and a Marketing procurement ticket feed the
 * shared-calendar rules, beside a Sales request (DECISIONS §40 Q23).
 */
export const LINK_TYPES = [
  'customer',
  'opportunity',
  'sales_request',
  'sales_contract',
  'prc_request',
  'marketing_ticket',
  'task',
  'ticket',
  'hr_request',
] as const;
