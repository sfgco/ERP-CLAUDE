import { useQuery } from '@tanstack/react-query';
import { get } from '@/lib/api';
import i18n from '@/i18n';

/** Sustainability & Partnerships [SUS] — shared types, queries and formatters of the department's screens. */
export type Tone = 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand';
export const REQUEST_TONE: Record<string, Tone> = { ops_new: 'slate', ops_review: 'amber', ops_scheduled: 'blue', ops_in_progress: 'blue', ops_postponed: 'amber', ops_rejected: 'red', cancelled: 'slate', done: 'green' };

export interface Material {
  code: string;
  nameAr: string;
  active: boolean;
}
export interface SusMeta {
  member: boolean;
  operations: boolean;
  opsManager: boolean;
  finance: boolean;
  materials: Material[];
  sectors: string[];
  /** Old sector values still on entities [DECISIONS §43 Q3], each with its count; shown as «قيمة سابقة». */
  legacySectors: { value: string; count: number }[];
  needsSector: number;
  /** The one-to-one moves open now (old value → its new name on the list). */
  sectorMoves: { from: string; to: string; count: number }[];
  regions: string[];
  can: Record<'viewInitiatives' | 'viewDestruction' | 'createInitiative' | 'createDestruction' | 'viewEntities' | 'createEntity' | 'deleteEntity' | 'editLists', boolean> & Record<string, boolean>;
}
export const useSusMeta = () => useQuery({ queryKey: ['sus', 'meta'], queryFn: () => get<SusMeta>('/sustainability/meta'), staleTime: 5 * 60_000 });

export interface Contact {
  name: string;
  mobile: string;
  altPhone?: string | null;
  jobTitle?: string | null;
}
export interface EntityCard {
  _id: string;
  partyId: string;
  nameAr: string;
  crNumber: string | null;
  unifiedNumber: string | null;
  phone: string | null;
  email: string | null;
  sector: string;
  /** The sector is no longer on the list: «قيمة سابقة» until a sector from the list is picked. */
  sectorLegacy: boolean;
  region: string;
  city: string;
  contacts: Contact[];
  notes: string;
}
export const useEntities = (enabled = true) => useQuery({ queryKey: ['sus', 'entities', 'all'], queryFn: () => get<{ items: EntityCard[] }>('/sustainability/entities'), enabled, staleTime: 60_000 });

export interface LogRow {
  _id: string;
  type: string;
  from: string | null;
  to: string | null;
  note: string;
  fields: string[];
  /** «تحديد الموعد»: the appointment as a date (QA-e SUS-2); older rows carry it as text in the note. */
  scheduledAt?: string | null;
  byName: string;
  at: string;
}
export interface ActionView {
  code: string;
  labelAr: string;
  requireReason: boolean;
}
export interface ReceiptCard {
  _id: string;
  number: string;
  receivedOn: string;
  sourceType: 'initiative' | 'destruction' | 'entity' | 'sales_request' | 'cs_transfer';
  sourceId: string | null;
  sourceNumber: string | null;
  sourceLabel: string | null;
  entityId: string;
  entityName?: string;
  region: string;
  lines: { materialCode: string; materialName: string; weightKg: number }[];
  totalKg: number;
  photoAttachmentIds: string[];
  notes: string;
  origin: string;
  byName: string;
  at: string;
  corrected: boolean;
  correctionOf: string | null;
  correctionReason: string | null;
}
/**
 * «المصدر» of a receipt row [SUS §10; OPS §2.4]: the request's number and name, whichever the row carries — a row written
 * without its request number read «null —» (QA-b OPS-1); a row with neither reads «—».
 */
export const receiptSourceLine = (r: Pick<ReceiptCard, 'sourceNumber' | 'sourceLabel'>): string =>
  [r.sourceNumber, r.sourceLabel].filter((x): x is string => !!x && !!x.trim()).join(' — ') || '—';
export type RequestKind = 'initiative' | 'destruction';
export interface RequestCard {
  _id: string;
  kind: RequestKind;
  number: string;
  nameAr: string | null;
  entityId: string;
  entityName: string;
  region: string;
  location: string;
  locationUrl: string;
  materialCodes: string[];
  materialNames: string[];
  requestedDate: string;
  vehicleRequested?: boolean;
  estimatedQuantityKg?: number;
  scheduledAt: string | null;
  assigneeName: string;
  receivedKg: number;
  requesterName: string;
  createdAt: string;
  state: string;
  stateAr: string;
  holder: string;
  holderAr: string;
  closed: boolean;
  overdue: boolean;
}
export interface RequestFull extends RequestCard {
  contact: Contact;
  entityWorkingHours?: string;
  notes: string;
  attachmentIds: string[];
  ops: {
    scheduledAt: string | null;
    scheduledByName: string;
    assigneeUserId: string | null;
    assigneeName: string;
    photoAttachmentIds: string[];
    completedAt: string | null;
    completedByName: string;
    lastReason: string | null;
    assessmentNote?: string;
    pickupMethod?: string;
  };
  receipts: ReceiptCard[];
  containerRequest: { containerType: string; count: number | null; note: string; at: string; leadNumber: string; leadStateAr: string; leadAssigneeName: string; leadOutcome: string } | null;
  actions: ActionView[];
  certificate?: CertificateCard | null;
  revenue?: { current: RevenueCard | null; entries: RevenueCard[] };
  can: { edit: boolean; addNotes: boolean; containerRequest: boolean; opsStage: boolean };
  log: LogRow[];
}

/** API path and screen path of each request kind. */
export const KIND_PATH: Record<RequestKind, string> = { initiative: 'initiatives', destruction: 'destruction' };

const nf = new Intl.NumberFormat('ar-SA-u-nu-latn', { maximumFractionDigits: 2 });
/** Weights are stored in kilograms; a ton is shown from 1000 kg up. */
export const kg = (v: number): string => `${nf.format(v)} ${i18n.t('sus.units.kg')}`;
export const tons = (v: number): string => `${nf.format(v / 1000)} ${i18n.t('sus.units.ton')}`;
export const num = (v: number): string => nf.format(v);
/** Money is stored in halalas and shown in riyals. */
export const sar = (halalas: number): string => `${nf.format(halalas / 100)} ${i18n.t('common.currency')}`;
export function query(params: Record<string, string | number | boolean | undefined | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : '';
}

export interface CertificateCard {
  _id: string;
  /** The record's number `CRT-…`: the internal reference. */
  number: string;
  /** POL-ADM-001 [DECISIONS §47 NUM2]: the official code `CRT-CMP-…` printed on the certificate; null before the policy. */
  code: string | null;
  initiativeId: string;
  initiativeNumber: string;
  initiativeName: string;
  entityName: string;
  weightKg: number;
  lines: { materialCode: string; materialName: string; weightKg: number }[];
  criterionKg: number | null;
  attachmentId: string;
  issuedByName: string;
  issuedAt: string;
  sendLog: { at: string; to: string; note: string; byName: string }[];
}
export interface RevenueCard {
  _id: string;
  initiativeId: string;
  state: 'awaiting_approval' | 'approved' | 'rejected';
  stateAr: string;
  amountHalalas: number | null;
  basis: string | null;
  invoiceNumber: string | null;
  enteredByName: string;
  enteredAt: string;
  decidedByName: string;
  decidedAt: string | null;
  rejectionReason: string | null;
  /** Finance F8: what Finance collected of the approved amount — read from Finance, never typed here. */
  collection: { collectedHalalas: number; remainingHalalas: number; stateAr: string } | null;
}
export const REVENUE_TONE: Record<string, Tone> = { awaiting_approval: 'amber', approved: 'green', rejected: 'red' };
