import { useQuery } from '@tanstack/react-query';
import type { ItActionDescriptor, ItPriority, ItSourceType, ItStatus } from '@eayni/shared';
import { get } from '@/lib/api';
import i18n from '@/i18n';

/** Shapes the IT API answers with [IT §7.1; DECISIONS §32]; the server decides what each role receives. */
export interface ItMeta {
  staff: boolean;
  manager: boolean;
  executive: boolean;
  reader: boolean;
  sources: { code: ItSourceType; labelAr: string }[];
  statuses: { code: ItStatus; labelAr: string }[];
  priorities: { code: ItPriority; labelAr: string }[];
  types: { code: string; labelAr: string }[];
  people: { userId: string; fullNameAr: string; manager: boolean }[];
}
export const useItMeta = () => useQuery({ queryKey: ['it', 'meta'], queryFn: () => get<ItMeta>('/it/meta'), staleTime: 60_000 });

export interface ItRow {
  sourceType: ItSourceType;
  sourceAr: string;
  sourceId: string;
  number: string;
  title: string;
  typeCode: string;
  typeAr: string;
  requesterName: string;
  departmentAr: string;
  priority: ItPriority | null;
  priorityAr: string;
  status: ItStatus;
  statusAr: string;
  state: string;
  stateAr: string;
  assigneeUserId: string | null;
  assigneeName: string;
  createdAt: string;
  processingStartedAt: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  rating: number | null;
  late: boolean;
  dueAt: string | null;
  dueLabelAr: string;
}
export interface ItList {
  items: ItRow[];
  total: number;
  page: number;
  limit: number;
  counts: Record<ItStatus | 'late' | 'unassigned', number>;
  targetsSet: boolean;
}
export interface ItFull extends ItRow {
  facts: { labelAr: string; value: string }[];
  attachmentIds: string[];
  sourceLog: { at: string; byName: string; labelAr: string; note: string }[];
  sourceLink: string;
  actions: ItActionDescriptor[];
  canEdit: boolean;
  notes: string;
  assets: { _id: string; number: string; label: string }[];
  // it3 [DECISIONS §32 Q22, Q24]: the systems the request is about and the outage it belongs to.
  systems: { _id: string; nameAr: string }[];
  outage: { _id: string; number: string; title: string; ongoing: boolean } | null;
  checklist: { code: string; labelAr: string; done: boolean; note: string; at: string | null; byName: string }[];
  log: { type: string; from: string | null; to: string | null; note: string | null; byName: string; at: string }[];
}

export function query(params: Record<string, string | number | boolean | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}
export const supportPath = (r: { sourceType: string; sourceId: string }) => `/it/support/${r.sourceType}/${r.sourceId}`;
export const STATUS_TONE: Record<ItStatus, 'blue' | 'amber' | 'green' | 'red' | 'slate'> = { new: 'blue', in_progress: 'amber', done: 'green', stalled: 'red' };

// ---- Formats (the owner's walk 2026-12-07, point 5) -------------------------------------------------------------
const money2 = new Intl.NumberFormat('ar-SA-u-nu-latn', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** An amount in halalas as the other modules write it — «3,800.00 ر.س», a space before the currency. */
export const itMoney = (halalas: number | null | undefined): string =>
  typeof halalas === 'number' ? `${money2.format(halalas / 100)} ${i18n.t('common.currency')}` : '—';
const one = new Intl.NumberFormat('ar-SA-u-nu-latn', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** A duration in hours: minutes under an hour («12 دقيقة»), hours with one decimal above («2.5 ساعة»). */
export const itDuration = (hours: number | null | undefined): string => {
  if (hours === null || hours === undefined) return '—';
  if (hours < 1) return i18n.t('it.kpi.minutes', { n: Math.round(hours * 60) });
  return i18n.t('it.kpi.hours', { n: one.format(hours) });
};
const upTo1 = new Intl.NumberFormat('ar-SA-u-nu-latn', { maximumFractionDigits: 1 });
/** A KPI value in its unit: «40٪», a duration, or a number (a count, a rating out of five). */
export const itKpiValue = (v: number | null | undefined, unit: string | undefined): string => {
  if (v === null || v === undefined) return '—';
  if (unit === 'percent') return i18n.t('it.kpi.percent', { n: upTo1.format(v) });
  if (unit === 'hours') return itDuration(v);
  return upTo1.format(v);
};

/**
 * One device movement as a line [IT §7.3]: «من ← إلى», each side the holder, the location and the state — the names
 * only. A movement stores ids and codes beside them (the employee's id on a hand-over, the state `working` on a
 * registration): neither is shown (QA-b IT-1). A state stored as a code is named through `statusName`.
 */
export function movementLine(mv: { from: Record<string, unknown> | null; to: Record<string, unknown> | null }, statusName: (code: string) => string | undefined): string {
  const side = (s: Record<string, unknown> | null) => {
    if (!s) return '';
    const status = typeof s.status === 'string' ? (statusName(s.status) ?? s.status) : '';
    return [s.holder, s.location, status].filter((x): x is string => typeof x === 'string' && !!x.trim()).join(' · ');
  };
  const [from, to] = [side(mv.from), side(mv.to)];
  return from && to ? `${from} ← ${to}` : from || to;
}
