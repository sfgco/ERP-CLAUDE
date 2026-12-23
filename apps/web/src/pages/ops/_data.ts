import { useQuery } from '@tanstack/react-query';
import { get } from '@/lib/api';
import i18n from '@/i18n';
import type { OpsActionDescriptor } from '@eayni/shared';

/** Operations [OPS] — shared types, queries and helpers of the department's screens. */
export type Tone = 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand';
export const PHASE_TONE: Record<string, Tone> = { new: 'slate', in_progress: 'blue', waiting: 'amber', completed: 'green', closed: 'slate' };

export interface Person {
  userId: string;
  fullNameAr: string;
  desk: boolean;
}
export interface OpsMeta {
  member: boolean;
  desk: boolean;
  manager: boolean;
  field: boolean;
  reader: boolean;
  regions: string[];
  cities: Record<string, string[]>;
  teams: { _id: string; nameAr: string }[];
  people: Person[];
  sources: { code: string; labelAr: string }[];
  /** OR1: the service types the intake holds (desk readers only). */
  services?: { code: string; labelAr: string }[];
  materials?: { code: string; nameAr: string; active: boolean }[];
}
export const useOpsMeta = () => useQuery({ queryKey: ['ops', 'meta'], queryFn: () => get<OpsMeta>('/ops/meta'), staleTime: 5 * 60_000 });

export interface JobCard {
  _id: string;
  sourceType: string;
  sourceAr: string;
  sourceId: string;
  number: string;
  departmentCode: string;
  departmentAr: string;
  referredAt: string;
  beneficiaryName: string;
  /** OR1 [DECISIONS §44 Q3]: from the one customer file; null for an entity or a caller with no file. */
  customerKind: 'individual' | 'organization' | null;
  serviceType: string;
  serviceAr: string;
  region: string;
  city: string;
  address: string;
  locationUrl: string;
  lat: number | null;
  lng: number | null;
  requestedAt: string | null;
  scheduledAt: string | null;
  proposedAt: string | null;
  assigneeUserId: string | null;
  assigneeName: string;
  teamId: string | null;
  teamName: string;
  state: string;
  stateAr: string;
  phase: string;
  phaseAr: string;
  scheduleDueAt: string | null;
  late: boolean;
}
export interface LogRow {
  at: string;
  byName: string;
  labelAr: string;
  note: string;
  /** An appointment set on the source's row, as a date (QA-e SUS-2). */
  scheduledAt?: string | null;
}
/** A visit's log row as the API gives it: the appointment of «إنشاء» and «إعادة جدولة» as dates (QA-e SUS-2). */
export interface VisitEvent {
  _id: string;
  type: string;
  from: string | null;
  to: string | null;
  note: string;
  previousStart?: string | null;
  scheduledStart?: string | null;
  byName: string;
  at: string;
}
/** A vehicle's log row as the API gives it: a booking's window as dates (QA-e SUS-2). */
export interface VehicleEvent {
  type: string;
  from: string | null;
  to: string | null;
  note: string;
  bookedFrom?: string | null;
  bookedTo?: string | null;
  byName: string;
  at: string;
}
type Fmt = (d: string) => string;
/** The words under a visit's log row: the state it moved between, the appointment in the reader's format, the note. */
export function visitEventNote(e: VisitEvent, fmt: Fmt): string {
  const when =
    e.previousStart && e.scheduledStart
      ? `${fmt(e.previousStart)} ← ${fmt(e.scheduledStart)}`
      : e.scheduledStart
        ? i18n.t('common.appointmentAt', { at: fmt(e.scheduledStart) })
        : '';
  return [e.from && e.to ? `${e.from} ← ${e.to}` : '', when, e.note].filter(Boolean).join(' — ');
}
/** The words under a vehicle's log row: a booking's window in the reader's format, a change from → to, the note. */
export function vehicleEventNote(e: VehicleEvent, fmt: Fmt): string {
  const span = e.bookedFrom && e.bookedTo ? `${fmt(e.bookedFrom)} — ${fmt(e.bookedTo)}` : '';
  return [span, e.from && e.to ? `${e.from} ← ${e.to}` : (e.to ?? ''), e.note].filter(Boolean).join(' — ');
}
export interface JobFull extends JobCard {
  notes: string;
  attachmentIds: string[];
  siteCorrected: boolean;
  source: { facts: { labelAr: string; value: string }[]; attachmentIds: string[]; log: LogRow[]; link: string; extra: Record<string, unknown> };
  actions: OpsActionDescriptor[];
  /** OR9 (Q38 (c)): `tasks` — the desk raises a scrap follow-up task here; `markTasks` — the manager marks any of them. */
  can: { edit: boolean; assign: boolean; act: boolean; tasks?: boolean; markTasks?: boolean };
  /** The caller, so the assignee of a follow-up task may mark it. */
  userId?: string;
  /** «جُدول 1 من 4» (R5): the visits against «عدد الزيارات» Sales set; null when the request has no count. */
  visitPlan?: { count: number; scheduled: number; done: number } | null;
  /** A container sale: «تم التواصل مع العميل» before the first visit date (R5, Q30). */
  contactFirst?: boolean;
  customerContacted?: { at: string; byName: string; outcome: string } | null;
  events: { _id: string; type: string; from: string | null; to: string | null; note: string; byName: string; at: string }[];
}

export const jobPath = (j: Pick<JobCard, 'sourceType' | 'sourceId'>) => `/ops/requests/${j.sourceType}/${j.sourceId}`;
/** «فتح في الخرائط» (DECISIONS §28 Q6): a plain link the phone opens in its own maps application — no provider, no key. */
export const mapsLink = (lat: number | null | undefined, lng: number | null | undefined, fallback?: string): string | null =>
  lat != null && lng != null ? `https://www.google.com/maps/search/?api=1&query=${lat},${lng}` : fallback || null;

const nf = new Intl.NumberFormat('ar-SA-u-nu-latn');
export const num = (v: number): string => nf.format(v);
export const kg = (v: number): string => `${nf.format(v)} ${i18n.t('ops.units.kg')}`;
export function query(params: Record<string, string | number | boolean | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}
