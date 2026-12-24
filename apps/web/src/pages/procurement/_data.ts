import { useQuery } from '@tanstack/react-query';
import type { PrcActionDescriptor, PrcInvoiceState, PrcInvoiceView, PrcMatchState, PrcPhase, PrcPriority, PrcRequestState, PrcRequestType, PrcSourceType, PrcSupplyState } from '@eayni/shared';
import { get } from '@/lib/api';

/** Shapes the Procurement API answers with [PRC §2–§4, §9, §10.1]; the server decides what each role receives. */
export interface PrcMeta {
  staff: boolean;
  manager: boolean;
  executive: boolean;
  reader: boolean;
  canRaise: boolean;
  canSend: boolean;
  /** R7: `typeCodes` — the types the department may ask for (`null`: all); `salesService` — it names a Sales service. */
  departments: { _id: string; nameAr: string; manager: boolean; typeCodes?: string[] | null; salesService?: boolean }[];
  salesServices?: { code: string; labelAr: string }[];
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
  /** R7 «طلب تعاون مع موردين»: the Sales service it serves and the Sales request, by number. */
  salesServiceType?: string | null;
  salesServiceAr?: string;
  salesRequest?: { id: string; label: string } | null;
  /** P3: the order of the request, once issued (the department confirms receipts on its page). */
  order?: PrcOrderCard | null;
  completion: { askedBy: 'procurement' | 'finance'; reason: string; askedByName: string; askedAt: string | null; answeredAt: string | null; answerNote: string } | null;
  rejection: { reason: string; byName: string; at: string } | null;
  withdrawal: { reason: string; byName: string; at: string } | null;
  side: 'manager' | 'delegate' | null;
  /** FLW-4: the department's delegate reads this request and takes no step on it (read only). */
  departmentReader?: boolean;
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
    extra: Record<string, unknown>;
  };
  actions: PrcActionDescriptor[];
  /** P2: the recommended quote of the file (the quotes themselves come from `…/quotes`). */
  recommendation: { quoteId: string; supplierName: string; totalHalalas: number | null; proposed: boolean; reason: string; justification: string } | null;
  can: { edit: boolean; assign: boolean; takeOver: boolean; act: boolean; quotes: boolean; issueOrder: boolean };
  /** P3: the file's purchase order, once issued. */
  order: PrcOrderCard | null;
  events: PrcLogRow[];
}

export interface PrcSettingRow {
  key:
    | 'procurement.requestTypes'
    | 'procurement.units'
    | 'procurement.stageTargetDays'
    | 'procurement.quoteRules'
    | 'procurement.directPurchaseCeilingHalalas'
    | 'procurement.deliveryAlertDays'
    | 'procurement.quoteExpiryAlertDays'
    | 'procurement.receiptTolerancePercent'
    | 'procurement.buyerMayReceive'
    | 'procurement.matchToleranceHalalas'
    | 'procurement.orderRequiredAboveHalalas'
    | 'procurement.evaluationCriteria';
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

// ---- P2: quotes, RFQs, the recommendation, suppliers and the hand-over to Finance [PRC §3, §4, §10.2, §10.3] ------
export interface PrcQuoteView {
  _id: string;
  supplierName: string;
  partyId: string | null;
  proposed: boolean;
  proposedName: string | null;
  contact: { name?: string; phone?: string; email?: string } | null;
  netHalalas: number | null;
  vatRateBp: number | null;
  vatHalalas: number | null;
  totalHalalas: number | null;
  deliveryDays: number | null;
  validUntil: string | null;
  expired: boolean;
  attachmentId: string;
  attachmentIds: string[];
  notes: string;
  rfqId: string | null;
  supersedesId: string | null;
  replacedById: string | null;
  active: boolean;
  adopted: { from: string; at: string | null } | null;
  noAmount: boolean;
  lowest: boolean;
  fastest: boolean;
  recommended: boolean;
  approved: boolean;
  addedByName: string;
  at: string;
}
export interface PrcRfqView {
  _id: string;
  label: string;
  seq: number;
  specification: string;
  replyBy: string | null;
  attachmentIds: string[];
  createdByName: string;
  createdAt: string;
  suppliers: { name: string; partyId: string | null; proposed: boolean }[];
  sends: { at: string; byName: string; suppliers: number[]; channel: string; channelAr: string; to: string; note: string }[];
}
export interface PrcQuotesTab {
  sourceType: string;
  sourceId: string;
  number: string;
  quotes: PrcQuoteView[];
  rfqs: PrcRfqView[];
  rule: { set: boolean; minQuotes: number | null; labelAr: string; count: number; short: boolean };
  recommendation: { quoteId: string; supplierName: string; totalHalalas: number | null; proposed: boolean; reason: string; justification: string; byName: string; at: string | null } | null;
  costCentreId: string | null;
  costCentres: { _id: string; nameAr: string }[];
  can: { add: boolean; recommend: boolean; rfq: boolean };
}
/** A supplier picked on a form: a party of the register, or a proposed name until Finance adds it (Q8). */
export type PrcSupplierRefValue = { partyId: string; label: string } | { proposed: { name: string; crNumber?: string; vatNumber?: string }; label: string };

export interface PrcSupplierCard {
  _id: string;
  legalNameAr: string;
  crNumber: string | null;
  vatRegistered: boolean;
  status: string;
  supplies: { code: string; nameAr: string }[];
  contactsCount: number;
  quotesCount: number;
  lastQuoteAt: string | null;
}
export interface PrcSupplierContact {
  name?: string;
  role?: string;
  phone?: string;
  email?: string;
}
export interface PrcSupplierFull {
  party: { _id: string; legalNameAr: string; legalNameEn?: string; crNumber?: string; vatNumber?: string; nationalAddress?: string; status: string };
  profile: { supplies: { code: string; nameAr: string }[]; contacts: PrcSupplierContact[]; deliveryNotes: string; paymentNotes: string; updatedAt: string | null };
  quotes: { _id: string; sourceType: string; sourceId: string; number: string; title: string; totalHalalas: number | null; deliveryDays: number | null; validUntil: string | null; recommended: boolean; at: string }[];
  facts: { quotes: number; recommended: number; orders: number; received: number; onTime: number; lateReceived: number; lateOpen: number; withReturns: number; withRejections: number; avgQuotedDays: number | null; avgActualDays: number | null; evaluated: number; stopRecommendations: number };
  evaluations: PrcEvaluationRow[];
  can: { editProfile: boolean };
}
export interface PrcEvaluationRow {
  orderId: string;
  orderNumber: string;
  ratings: { criterion: string; score: number }[];
  note: string;
  recommendStop: boolean;
  stopReason: string;
  byName: string;
  at: string;
}
export interface PrcSupplierRequestRow {
  _id: string;
  name: string;
  crNumber: string | null;
  vatNumber: string | null;
  nationalAddress: string;
  contact: PrcSupplierContact | null;
  supplies: string[];
  attachmentIds: string[];
  notes: string;
  state: 'pending' | 'added' | 'rejected';
  stateAr: string;
  requestedByName: string;
  createdAt: string;
  decision: { byName: string; at: string; partyId: string | null; partyName: string; reason: string } | null;
}
export interface PrcToFinanceRow extends PrcCaseCard {
  financeAt: string | null;
  financeDecision: 'approved' | 'rejected' | null;
  recommendation: { supplierName: string; totalHalalas: number | null; proposed: boolean; justification: string } | null;
}

// ---- P3: purchase orders, supply and receipts [PRC §5, §10.4] ---------------------------------------------------
export interface PrcOrderCard {
  _id: string;
  number: string;
  version: number;
  sourceType: PrcSourceType;
  sourceId: string;
  sourceNumber: string;
  sourceAr: string;
  title: string;
  supplierName: string;
  totalHalalas: number;
  expectedDeliveryDate: string;
  supplyState: PrcSupplyState;
  stateAr: string;
  late: boolean;
  displayAr: string;
  receivedPercent: number;
  buyerName: string;
  issuedAt: string;
  link: string;
}
export interface PrcOrderLineView {
  _id: string;
  description: string;
  quantity: number;
  unit: string;
  unitPriceHalalas: number;
  netHalalas: number;
  registryType: string | null;
  received: number;
  accepted: number;
  rejected: number;
  returned: number;
  net: number;
  remaining: number;
}
export interface PrcReceiptView {
  _id: string;
  kind: 'receipt' | 'return';
  seq: number;
  day: string;
  via: 'procurement' | 'operations';
  reasonAr: string;
  reasonNote: string;
  lines: { lineId: string; description: string; unit: string; received: number; accepted: number; rejected: number; returned: number }[];
  documentAttachmentIds: string[];
  photoIds: string[];
  notes: string;
  recordedByName: string;
  at: string;
  confirmation: { byName: string; note: string; at: string } | null;
  canConfirm: boolean;
}
export interface PrcOrderFull extends PrcOrderCard {
  supplier: { partyId: string; legalNameAr: string; crNumber: string; vatNumber: string; nationalAddress: string };
  approvedHalalas: number;
  vatRatePercent: number;
  netHalalas: number;
  vatHalalas: number;
  deliveryPlace: string;
  paymentTerms: string;
  notes: string;
  issuedByName: string;
  cancelReason: string | null;
  lines: PrcOrderLineView[];
  receipts: PrcReceiptView[];
  versions: { version: number; totalHalalas: number; expectedDeliveryDate: string; reason: string; byName: string; at: string }[];
  sends: { version: number; channelAr: string; to: string; note: string; byName: string; at: string }[];
  confirmsOnSource: boolean;
  sourceLink: string;
  can: { send: boolean; start: boolean; receive: boolean; receiveBlockedReason: string | null; returnGoods: boolean; amend: boolean };
}
export interface PrcOrderDraft {
  approved: boolean;
  partyId: string | null;
  supplierName: string;
  amountHalalas: number | null;
  registryAllowed: boolean;
  containerTypes: string[];
  lines: { description: string; quantity: number; unit: string }[];
  order: { _id: string; number: string } | null;
  can: boolean;
}
// ---- P4: supplier invoices to Finance, the match and the evaluation [PRC §3, §6, §10.5] ---------------------------
export interface PrcInvoiceCard {
  _id: string;
  number: string;
  orderId: string;
  orderNumber: string;
  sourceNumber: string;
  state: string;
  prcState: PrcInvoiceState;
  prcStateAr: string;
  raised: boolean;
  supplierName: string;
  supplierInvoiceNumber: string;
  invoiceDate: string | null;
  dueDate: string | null;
  totalHalalas: number;
  receiptSeqs: number[];
  notes: string;
  unmatchedReason: string;
  matchedAtSend: boolean | null;
  matchStateAtSend: PrcMatchState | null;
  matchAtSendAr: string;
  differencesAtSend: string[];
  sentAt: string | null;
  approvedHalalas: number | null;
  paidHalalas: number;
  payments: { number: string; amountHalalas: number; paidAt: string; advanceReason: string; advanceAr: string; reversed: boolean }[];
  completionAsk: string;
  invoiceAttachmentId: string | null;
  link: string;
}
export interface PrcInvoiceList {
  tabs: { view: PrcInvoiceView; labelAr: string; count: number }[];
  view: PrcInvoiceView;
  orders: (PrcOrderCard & { acceptedHalalas: number; invoicedHalalas: number })[];
  invoices: PrcInvoiceCard[];
  total: number;
}
export interface PrcInvoicing {
  order: PrcOrderCard;
  partyId: string;
  match: { state: PrcMatchState; matched: boolean; differences: string[]; orderedHalalas: number; acceptedHalalas: number; invoicedHalalas: number; anyAccepted: boolean; labelAr: string; toleranceHalalas: number };
  receipts: { _id: string; seq: number; day: string; invoiced: boolean }[];
  invoices: PrcInvoiceCard[];
  advance: { labelAr: string; paidHalalas: number; acceptedHalalas: number; covered: boolean; uncoveredHalalas: number } | null;
  evaluation: { criteria: string[]; done: { ratings: { criterion: string; score: number }[]; note: string; recommendStop: boolean; stopReason: string; byName: string; at: string } | null; can: boolean };
  can: { raise: boolean; link: boolean; send: boolean; answer: boolean; remove: boolean };
}
export const INVOICE_TONE: Record<PrcInvoiceState, 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand'> = {
  new: 'slate',
  under_review: 'blue',
  needs_completion: 'amber',
  approved: 'brand',
  rejected: 'red',
  paid: 'green',
  cancelled: 'slate',
};
export const SUPPLY_TONE: Record<PrcSupplyState, 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand'> = {
  awaiting_supply: 'amber',
  in_supply: 'blue',
  partially_received: 'brand',
  received: 'green',
  cancelled: 'slate',
};
