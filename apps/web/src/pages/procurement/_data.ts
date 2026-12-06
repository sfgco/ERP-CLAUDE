import { useQuery } from '@tanstack/react-query';
import type { PrcActionDescriptor, PrcPhase, PrcPriority, PrcRequestState, PrcRequestType, PrcSourceType } from '@eayni/shared';
import { get } from '@/lib/api';

/** Shapes the Procurement API answers with [PRC §2–§4, §9, §10.1]; the server decides what each role receives. */
export interface PrcMeta {
  staff: boolean;
  manager: boolean;
  executive: boolean;
  reader: boolean;
  canRaise: boolean;
  canSend: boolean;
  departments: { _id: string; nameAr: string; manager: boolean }[];
  types: PrcRequestType[];
  units: string[];
  priorities: { code: PrcPriority; labelAr: string }[];
  sources: { code: PrcSourceType; labelAr: string }[];
  phases: { code: PrcPhase; labelAr: string }[];
  people: { userId: string; fullNameAr: string; manager: boolean }[];
}
export const usePrcMeta = () => useQuery({ queryKey: ['procurement', 'meta'], queryFn: () => get<PrcMeta>('/procurement/meta'), staleTime: 60_000 });

export interface PrcLogRow {
  type: string;
  from?: string | null;
  to?: string | null;
  note?: string | null;
  byName: string;
  at: string;
}
export interface PrcRequestRow {
  _id: string;
  number: string;
  departmentId: string;
  departmentAr: string;
  requesterUserId: string;
  requesterName: string;
  sentByName: string;
  sentAt: string | null;
  typeCode: string | null;
  typeAr: string;
  title: string;
  itemsCount: number;
  neededBy: string | null;
  priority: PrcPriority | null;
  priorityAr: string;
  estimatedBudgetHalalas: number | null;
  state: PrcRequestState;
  stateAr: string;
  buyerName: string;
  createdAt: string;
  updatedAt: string;
}
export interface PrcItem {
  _id?: string;
  description: string;
  quantity: number;
  unit: string;
  specifications: string;
}
export interface PrcRequestFull extends PrcRequestRow {
  items: PrcItem[];
  attachmentIds: string[];
  projectRef: { type: string; typeAr: string; id: string; label: string } | null;
  notes: string;
  completion: { askedBy: 'procurement' | 'finance'; reason: string; askedByName: string; askedAt: string | null; answeredAt: string | null; answerNote: string } | null;
  rejection: { reason: string; byName: string; at: string } | null;
  withdrawal: { reason: string; byName: string; at: string } | null;
  side: 'manager' | 'delegate' | null;
  missing: { path: string; message: string }[];
  actions: { code: 'send' | 'answer' | 'withdraw'; labelAr: string; requireReason: boolean }[];
  can: { edit: boolean; delete: boolean };
  log: PrcLogRow[];
}

export interface PrcCaseCard {
  _id: string;
  sourceType: PrcSourceType;
  sourceAr: string;
  sourceId: string;
  number: string;
  departmentCode: string;
  departmentAr: string;
  title: string;
  typeAr: string;
  neededBy: string | null;
  priority: PrcPriority | null;
  priorityAr: string;
  state: string;
  stateAr: string;
  phase: PrcPhase;
  phaseAr: string;
  arrivedAt: string | null;
  buyerUserId: string | null;
  buyerName: string;
  late: boolean;
  lateReasons: string[];
}
export interface PrcQuote {
  _id: string;
  supplierName: string;
  amountHalalas: number;
  deliveryDays?: number | null;
  recommended?: boolean;
}
export interface PrcCaseFull extends PrcCaseCard {
  notes: string;
  attachmentIds: string[];
  targetDueAt: string | null;
  source: {
    facts: { labelAr: string; value: string }[];
    items: { description: string; quantity: number | null; unit: string; specifications: string }[];
    attachmentIds: string[];
    log: { at: string; byName: string; labelAr: string; note: string }[];
    link: string;
    extra: { quotes?: PrcQuote[]; canAddQuote?: boolean } & Record<string, unknown>;
  };
  actions: PrcActionDescriptor[];
  can: { edit: boolean; assign: boolean; takeOver: boolean; act: boolean };
  events: PrcLogRow[];
}

export interface PrcSettingRow {
  key: 'procurement.requestTypes' | 'procurement.units' | 'procurement.stageTargetDays';
  labelAr: string;
  descriptionAr: string;
  value: unknown;
  provisional: boolean;
}
export interface PrcSettings {
  canEdit: boolean;
  targetStages: { code: string; labelAr: string }[];
  items: PrcSettingRow[];
}

export const REQUEST_TONE: Record<PrcRequestState, 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand'> = {
  draft: 'slate',
  new: 'blue',
  under_review: 'brand',
  needs_info: 'amber',
  at_finance: 'amber',
  approved: 'green',
  rejected: 'red',
  awaiting_supply: 'blue',
  in_supply: 'brand',
  partially_received: 'amber',
  received: 'green',
  cancelled: 'slate',
};
export const PHASE_TONE: Record<PrcPhase, 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand'> = {
  new: 'blue',
  review: 'brand',
  needs_info: 'amber',
  at_finance: 'amber',
  approved: 'green',
  awaiting_supply: 'blue',
  in_supply: 'brand',
  partial: 'amber',
  received: 'green',
  rejected: 'red',
  cancelled: 'slate',
  elsewhere: 'slate',
};
/** Query string of the set filters only. */
export function query(params: Record<string, string | number | boolean | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}
export const casePath = (c: { sourceType: string; sourceId: string }) => `/procurement/requests/${c.sourceType}/${c.sourceId}`;

const nf = new Intl.NumberFormat('ar-SA-u-nu-latn', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Halalas as riyals for display; an amount nobody typed is a dash, never a zero. */
export const sar = (halalas?: number | null) => (typeof halalas === 'number' ? nf.format(halalas / 100) : '—');
