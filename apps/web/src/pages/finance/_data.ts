import { useQuery } from '@tanstack/react-query';
import type { FinArchiveKind, FinActionDescriptor, FinAttachmentKind, FinCaseKind, FinCustodyState, FinPaymentState, FinExpenseType, FinInboxQueue, FinPriority, FinRequestState, FinRequestType, FinSourceType, FinStatementPeriod, FinStatementState, FinTaxCategory, KpiComparison, KpiFreshness } from '@eayni/shared';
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
  custodyId?: string | null;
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
  can: { edit: boolean; remove: boolean; send: boolean; answer?: boolean };
  attachments: FinAttachment[];
  log: FinLogRow[];
  /** F2: «طلب استكمال» and the department's answers, oldest first. */
  completions?: FinCompletionRow[];
  lateReason?: string;
  /** F2: what Finance decided, read-only for the department (golden rule 5). */
  finance?: {
    reviewerName: string;
    totalHalalas: number | null;
    approvedHalalas: number | null;
    approvedAt: string | null;
    paidHalalas: number | null;
    /** F3: the payments of the request, read-only — amounts and dates; the proof stays with Finance. */
    lastPaidAt?: string | null;
    paymentState?: FinPaymentState | null;
    payments?: { number: string; kind: 'payment' | 'reversal'; amountHalalas: number; paidAt: string; methodAr: string; reversed: boolean; reversesNumber: string }[];
  };
  /** F3 «تُسدَّد من العهدة» and the custody a «عهدة» request opened (Q13). */
  custody?: FinCustodyCard | null;
  openedCustody?: FinCustodyCard | null;
}
export interface FinCustodyCard {
  _id: string;
  number: string;
  holderName: string;
  balanceHalalas: number;
  state?: string;
}
export interface FinCompletionRow {
  kind: 'request' | 'answer';
  text: string;
  byName: string;
  at: string;
  attachmentIds?: string[];
}
/** One row of «استقبال ومراجعة الفواتير» [FIN §14.3]: a file of Finance over a record of any department. */
export interface FinCaseRow {
  _id: string;
  sourceType: FinSourceType;
  sourceTypeAr: string;
  sourceId: string;
  number: string;
  departmentCode: string;
  departmentAr: string;
  kind: FinCaseKind;
  kindAr: string;
  title: string;
  stateAr: string;
  finState: FinRequestState;
  finStateAr: string;
  priority: FinPriority;
  receivedAt: string;
  sourceAmountHalalas: number | null;
  totalHalalas: number | null;
  approvedHalalas: number | null;
  payeeName: string;
  supplierInvoiceNumber: string;
  dueDate: string | null;
  reviewerUserId: string | null;
  reviewerName: string;
  requiredRole: string;
  requiredRoleAr: string;
  flags: string[];
  reviewDueAt: string | null;
  /** F3: read copies of the payments ledger. */
  paidHalalas?: number | null;
  remainingHalalas?: number | null;
}
export interface FinCaseLine {
  expenseTypeCode: string;
  costCentreId: string | null;
  taxCategory: string;
  vatRecoverable: boolean;
  netHalalas: number;
  vatHalalas: number;
  description: string;
}
export type FinCaseAction = FinActionDescriptor & { blockedAr?: string };
export interface FinCaseFile extends FinCaseRow {
  facts: { labelAr: string; value: string }[];
  attachments: { attachmentId: string; labelAr: string }[];
  sourceLog: { at: string; byName: string; labelAr: string; note: string }[];
  sourceLink: string;
  figuresFrom: 'entered' | 'source';
  figures: { netHalalas: number; vatHalalas: number; totalHalalas: number; enteredByName: string; at: string | null; differenceReason: string } | null;
  lines: FinCaseLine[];
  supplier: { partyId: string; name: string; vatRegistered: boolean; active: boolean } | null;
  authority: { role: string | null; roleAr: string; unset: boolean; amountMissing?: boolean };
  approvalSteps: { role: string; byName: string; at: string | null; decision: string; note: string }[];
  approvedAt: string | null;
  completions: FinCompletionRow[];
  events: { type: string; byName: string; at: string; note: string }[];
  actions: FinCaseAction[];
  can: { take: boolean; figures: boolean };
  ledger: FinLedger;
  closedAt: string | null;
  /** FLW-3: the file closed by itself with its source — the source's state as it was then. */
  closedWithSource?: { at: string; sourceStateAr: string; event: string | null; transition: string | null } | null;
  lists: { expenseTypes: FinExpenseType[]; taxCategories: FinTaxCategory[]; costCentres: CostCentre[] };
}
export interface FinInboxMeta {
  queues: { queue: FinInboxQueue; count: number }[];
  mine: number;
  late: number;
  reviewTargetSet: boolean;
  sources: { code: FinSourceType; labelAr: string }[];
  departments: { code: string; nameAr: string }[];
  finance: boolean;
  financeManager: boolean;
  executive: boolean;
  /** «بانتظار اعتمادك» (walk point 1): prepared invoices and notes a Finance manager decides, other than their own. */
  invoiceApprovals: { _id: string; kind: string; customerName: string; totalHalalas: number; reason: string; original: string; originalId?: string | null; preparedByName: string; preparedAt: string; link: string }[];
}
export interface StatementOverview {
  month: string;
  ruleSet: boolean;
  items: { departmentId: string; departmentAr: string; owes: string | null; owesAr: string; statements: { _id: string; number: string; periodAr: string; from: string; to: string; state: FinStatementState; stateAr: string }[]; invoiceCount: number; totalHalalas: number; missing: boolean }[];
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
  /** R6 (DECISIONS §42 Q14): «البيانات الرسمية للجمعية» only — the uploaded logo, shown beside the profile. */
  logo?: { attachmentId: string; fileName: string; dataUri: string } | null;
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

// ---- F3: payments, the expense register, dues and custody [FIN §6] -----------------------------------------
/** One row of the payments ledger: a payment, or the reversal of one. */
export interface FinPaymentRow {
  _id: string;
  number: string;
  kind: 'payment' | 'reversal';
  sourceType: FinSourceType;
  sourceTypeAr: string;
  sourceId: string;
  sourceNumber: string;
  departmentCode: string;
  departmentAr?: string;
  payeeName: string;
  supplierInvoiceNumber: string;
  amountHalalas: number;
  paidAt: string;
  method: string;
  methodAr: string;
  reference: string;
  payingAccountAr: string;
  proofAttachmentId: string | null;
  note: string;
  adopted: boolean;
  advanceReason: string;
  reverses: { number: string; reason: string } | null;
  reversedBy: string | null;
  byName: string;
  at: string;
}
export interface FinLedger {
  payments: FinPaymentRow[];
  paymentState: FinPaymentState | null;
  custody: { custodyId: string; number: string; settledHalalas: number } | null;
  lastPaidAt: string | null;
  canPay: boolean;
  canReverse: boolean;
  payBlockedAr: string;
  payingAccounts: { code: string; labelAr: string }[];
  proofRequired: boolean;
  /** P4 [DECISIONS §31 Q13]: nothing accepted on the purchase order yet — the payment is «دفعة مقدمة للمورد». */
  advanceRequired: boolean;
}
/** One row of «سجل المصروفات» and of «المستحقات»: an approved payable file. */
export interface FinMoneyRow {
  _id: string;
  sourceType: FinSourceType;
  sourceTypeAr: string;
  sourceId: string;
  number: string;
  date: string | null;
  expenseTypes: string[];
  departmentCode: string;
  departmentAr: string;
  payeeName: string;
  title: string;
  supplierInvoiceNumber: string;
  projectLabel: string;
  approvedHalalas: number;
  paidHalalas: number;
  remainingHalalas: number;
  paymentState: FinPaymentState;
  paymentStateAr: string;
  methods: string[];
  proofAttachmentIds: string[];
  fromCustody: string;
  lastPaidAt: string | null;
  dueDate: string | null;
  overdue: boolean;
  finState: FinRequestState;
  finStateAr: string;
}
export interface FinMoneyTotals {
  count: number;
  approvedHalalas: number;
  paidHalalas: number;
  remainingHalalas: number;
}
export interface FinMoneyList {
  items: FinMoneyRow[];
  total: number;
  totals: FinMoneyTotals;
  sources: { code: FinSourceType; labelAr: string }[];
  departments: { code: string; nameAr: string }[];
  expenseTypes?: { code: string; nameAr: string }[];
  cards?: { all: { count: number; remainingHalalas: number }; overdue: { count: number; remainingHalalas: number }; dueSoon: { count: number; remainingHalalas: number } };
  dueSoonDays?: number | null;
}
export interface FinCustodyRow {
  _id: string;
  number: string;
  requestId: string;
  departmentAr: string;
  holderName: string;
  purpose: string;
  amountHalalas: number;
  settledHalalas: number;
  returnedHalalas: number;
  balanceHalalas: number;
  state: FinCustodyState;
  stateAr: string;
  openedAt: string;
  ageDays: number;
  dueAt: string | null;
  overdue: boolean;
  settledAt: string | null;
}
export interface FinCustodyFull extends FinCustodyRow {
  events: { type: string; amountHalalas: number; refNumber: string; refId: string; day: string; note: string; byName: string; at: string; proofAttachmentId: string | null }[];
  can: { return: boolean };
  proofRequired: boolean;
}
export const PAYMENT_TONE: Record<FinPaymentState, 'slate' | 'amber' | 'green'> = { unpaid: 'slate', partially_paid: 'amber', paid: 'green' };

// ---- F4: the dashboard, the archive and the export file [FIN §2, §13; DECISIONS §29 Q1] ------------------------
export interface FinDashboardCard {
  code: string;
  labelAr: string;
  count: number | null;
  amountHalalas: number | null;
  link: string | null;
  parts?: { labelAr: string; count: number | null; amountHalalas: number | null; link: string | null }[];
  noteAr?: string;
  /** Against the same days of the previous period, on the amount when the card has one (DECISIONS §45 Q1). */
  compare?: KpiComparison | null;
  /** «لقطة حالية»: what waits now (Q2 (a)). */
  snapshot?: boolean;
}
export interface FinDashboard extends KpiFreshness {
  side: 'finance' | 'department';
  from: string;
  to: string;
  department: string;
  cards: FinDashboardCard[];
  departments: { code: string; nameAr: string }[];
  finance: boolean;
  executive: boolean;
}
export interface FinArchiveList {
  items: { attachmentId: string; kind: FinArchiveKind; kindAr: string; docAr: string; number: string; departmentCode: string; departmentAr: string; payeeName: string; supplierInvoiceNumber: string; day: string; link: string; fileName: string; mimeType: string; size: number }[];
  total: number;
  years: string[];
  kinds: { code: FinArchiveKind; labelAr: string }[];
  departments: { code: string; nameAr: string }[];
  retentionYears: number | null;
  truncated: boolean;
}
export interface FinLedgerExportRow {
  _id: string;
  number: string;
  from: string;
  to: string;
  expenseCount: number;
  paymentCount: number;
  approvedHalalas: number;
  paidHalalas: number;
  reversedHalalas: number;
  revenueCount: number;
  receiptCount: number;
  revenueHalalas: number;
  receivedHalalas: number;
  note: string;
  byName: string;
  at: string;
}
