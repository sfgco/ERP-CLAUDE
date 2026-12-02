import { useQuery } from '@tanstack/react-query';
import type { FinAttachmentKind, FinPriority, FinRequestState, FinRequestType, FinStatementPeriod, FinStatementState } from '@eayni/shared';
import { ApiError, get } from '@/lib/api';
import { errorMessage } from '@/lib/errors';

/** Shapes the Finance API answers with [FIN §3–§5, §8]; the server decides what each role receives. */
export interface FinDepartment {
  _id: string;
  nameAr: string;
  code: string;
  manager?: boolean;
  delegate?: boolean;
}
export interface CostCentre {
  _id: string;
  code: string;
  nameAr: string;
  departmentId: string | null;
  departmentAr?: string;
  externalCode?: string;
  active?: boolean;
}
export interface FinMeta {
  finance: boolean;
  financeManager: boolean;
  executive: boolean;
  reader: boolean;
  canRaise: boolean;
  canSend: boolean;
  departments: FinDepartment[];
  allDepartments: FinDepartment[];
  requestTypes: FinRequestType[];
  costCentres: CostCentre[];
}
export interface Claimed {
  netHalalas: number | null;
  vatRateBp: number | null;
  vatHalalas: number | null;
  totalHalalas: number | null;
}
export interface FinRequestRow {
  _id: string;
  number: string;
  departmentId: string;
  departmentAr: string;
  requesterName: string;
  sentByName: string;
  sentAt: string | null;
  typeCode: string | null;
  typeAr: string;
  supplier: { partyId: string | null; proposed: { name: string; vatNumber: string | null; crNumber: string | null } | null; name: string };
  payee: { kind: 'supplier' | 'employee'; employeeId: string | null; name: string };
  supplierInvoiceNumber: string;
  invoiceDate: string | null;
  dueDate: string | null;
  description: string;
  claimed: Claimed;
  projectRef: { type: string; typeAr: string; id: string; label: string } | null;
  costCentreId: string | null;
  costCentreAr: string;
  priority: FinPriority;
  priorityAr: string;
  notes: string;
  statementId: string | null;
  statementNumber: string | null;
  state: FinRequestState;
  stateAr: string;
  flags: string[];
  attachmentCount: number;
  withdrawal: { reason: string; at: string } | null;
  createdAt: string;
  side: 'manager' | 'delegate' | 'finance' | 'reader';
}
export interface FinAttachment {
  attachmentId: string;
  kind: FinAttachmentKind;
  kindAr: string;
  fileName: string;
  addedByName: string;
  addedAt: string | null;
}
export interface FinLogRow {
  at: string;
  byName: string;
  kind: 'stage' | 'edit';
  labelAr: string;
  toStateAr: string;
  note: string;
  fields: string[];
}
export interface DuplicateMatch {
  _id: string;
  number: string;
  supplierInvoiceNumber: string;
  invoiceDate: string | null;
  totalHalalas: number | null;
  stateAr?: string;
}
export interface FinRequestFull extends FinRequestRow {
  duplicate: { confirmedReason: string; matchIds: string[] };
  duplicateMatches: DuplicateMatch[];
  actions: { code: string; labelAr: string; requireReason: boolean }[];
  can: { edit: boolean; remove: boolean; send: boolean };
  attachments: FinAttachment[];
  log: FinLogRow[];
}
export interface StatementRow {
  _id: string;
  number: string;
  departmentId: string;
  departmentAr: string;
  periodType: FinStatementPeriod;
  periodAr: string;
  from: string;
  to: string;
  uploaderName: string;
  count: number;
  totalHalalas: number;
  draftCount: number;
  file: { attachmentId: string; fileName: string } | null;
  notes: string;
  declaredEmpty: boolean;
  state: FinStatementState;
  stateAr: string;
  sentAt: string | null;
  sentByName: string;
  can: { edit: boolean; remove: boolean; send: boolean };
  members?: { _id: string; number: string; supplierName: string; supplierInvoiceNumber: string; invoiceDate: string | null; totalHalalas: number | null; state: FinRequestState }[];
}
export interface DelegateRow {
  _id: string;
  departmentId: string;
  departmentAr: string;
  userId: string;
  fullNameAr: string;
  byName: string;
  from: string;
  until: string | null;
  canRevoke: boolean;
}
export interface PartyRow {
  _id: string;
  legalNameAr: string;
  legalNameEn: string;
  roles: string[];
  crNumber: string | null;
  unifiedNumber: string | null;
  vatNumber: string | null;
  nationalAddress: string;
  email: string | null;
  phone: string | null;
  status: 'active' | 'inactive';
  notes?: string;
  bank?: { bankName: string; accountName: string; ibanMasked: string; approvedAt: string | null } | null;
  canEdit?: boolean;
  canApprove?: boolean;
}
export interface BankChangeRow {
  _id: string;
  state: 'pending' | 'approved' | 'rejected';
  stateAr: string;
  bankName: string;
  accountName: string;
  ibanMasked: string;
  proofAttachmentId: string | null;
  note: string;
  proposedByName: string;
  proposedAt: string;
  decidedByName: string;
  decidedAt: string | null;
  decisionReason: string;
  canDecide: boolean;
}
export interface FinSettingRow {
  key: string;
  labelAr: string;
  descriptionAr: string;
  value: unknown;
  provisional: boolean;
  canEdit: boolean;
  owner: 'executive' | 'finance_manager';
}

export const useFinMeta = () => useQuery({ queryKey: ['finance', 'meta'], queryFn: () => get<FinMeta>('/finance/meta'), staleTime: 60_000 });

const nf = new Intl.NumberFormat('ar-SA-u-nu-latn', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Halalas as riyals for display; an amount nobody typed yet is a dash, never a zero. */
export const sar = (halalas?: number | null) => (typeof halalas === 'number' ? nf.format(halalas / 100) : '—');
/** What the user typed as riyals, to integer halalas; empty or not a number → null. */
export function toHalalas(text: string): number | null {
  // Arabic-Indic digits (U+0660–U+0669), the Arabic thousands separator (U+066C) and decimal separator (U+066B).
  const clean = text.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[,\s\u066C]/g, '').replace('\u066B', '.');
  if (!clean || !/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}
export const fromHalalas = (h?: number | null) => (typeof h === 'number' ? (h / 100).toFixed(2) : '');

export const STATE_TONE: Record<FinRequestState, 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand'> = {
  draft: 'slate',
  sent: 'blue',
  under_review: 'blue',
  needs_completion: 'amber',
  awaiting_approval: 'amber',
  approved: 'green',
  rejected: 'red',
  awaiting_payment: 'amber',
  paid: 'green',
  closed: 'slate',
  cancelled: 'slate',
};
export const STATEMENT_TONE: Record<FinStatementState, 'slate' | 'green' | 'blue' | 'amber'> = { draft: 'slate', sent: 'blue', under_review: 'amber', completed: 'green' };

/** The server's own Arabic sentence for a refusal that carries one (duplicates, same name…), else the usual message. */
export function finError(e: unknown): string {
  if (e instanceof ApiError && e.status === 409 && e.message) return e.message;
  return errorMessage(e);
}
/** The `kind` of a 409 the user must answer (a duplicate warning, a same-name party). */
export function conflictOf<T extends { kind: string }>(e: unknown): T | null {
  if (!(e instanceof ApiError) || e.status !== 409 || !e.details || typeof e.details !== 'object') return null;
  const d = e.details as { kind?: unknown };
  return typeof d.kind === 'string' ? (e.details as T) : null;
}
export const qs = (params: Record<string, string | number | undefined | null>) => {
  const s = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');
  return s ? `?${s}` : '';
};
