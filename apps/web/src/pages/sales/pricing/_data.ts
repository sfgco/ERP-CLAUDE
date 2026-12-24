import { useQuery } from '@tanstack/react-query';
import type { PriceUnit, QuoteApprovalLevel, QuoteState } from '@eayni/shared';
import i18n from '@/i18n';
import { get, type Paged } from '@/lib/api';
import { isoDatesInText } from '@/lib/dates';
import { labelOf } from '@/lib/labels';
import type { DiscountApproval } from './_discount';

export interface PriceItemRow {
  _id: string;
  kind: 'material' | 'service';
  nameAr: string;
  category?: string;
  unit: PriceUnit;
  active: boolean;
  notes?: string;
  priceHalalas: number | null;
  validFrom: string | null;
  marketPriceHalalas: number | null;
  marketWeekOf: string | null;
}
export interface PriceListResponse {
  items: PriceItemRow[];
  matrix: {
    limits: { rep: number | null; manager: number | null };
    mode: 'above_limit' | 'always';
    limitsUnset: boolean;
  };
  canEdit: boolean;
}
export interface QuoteLine {
  itemId: string;
  /** The price-list item's name, on lines made since R3 (DECISIONS §42 Q14). */
  itemNameAr?: string;
  descriptionAr: string;
  unit: string;
  quantity: number;
  listPriceHalalas?: number;
  marketPriceHalalas?: number;
  discountPercentBp?: number;
  discountHalalas?: number;
  netUnitPriceHalalas: number;
  lineTotalHalalas: number;
  vatRateBp?: number;
  vatHalalas: number;
}
export interface QuoteRow {
  _id: string;
  number: string;
  /** NUM2 [POL-ADM-001; DECISIONS §47]: the official code `QTN-GEN-…`, from the approval on; `number` is the internal reference. */
  code?: string;
  version: number;
  customerId: string;
  customerName?: string;
  customerNumber?: string;
  opportunityId?: string;
  requestId?: string;
  ownerUserId: string;
  ownerName?: string;
  lines: QuoteLine[];
  subtotalHalalas: number;
  discountTotalHalalas?: number;
  vatTotalHalalas: number;
  totalHalalas: number;
  maxDiscountBp?: number;
  state: QuoteState;
  stateAr: string;
  approval?: {
    requiredLevel: QuoteApprovalLevel;
    limitsUnset: boolean;
    escalatedFrom?: QuoteApprovalLevel;
    escalationReason?: string;
    approvedLevel?: QuoteApprovalLevel;
    approvedByName?: string;
    approvedAt?: string;
    note?: string;
  };
  validityDays: number;
  validUntil?: string;
  sentAt?: string;
  customerResponse?: { state: string; reason?: string; note?: string; at: string };
  salesOrderId?: string;
  notesForCustomer?: string;
  internalNotes?: string;
  /** «الخصم والاعتماد» [DECISIONS §52 أ]: internal — absent for a reader the API keeps the internal fields from. */
  discountReason?: string | null;
  discountApproval?: DiscountApproval;
  attachmentIds: string[];
  documentAttachmentId?: string;
  /** «بيع مباشر» from the customer file (Q17): never sent; completed into an order and a billing request. */
  directSale?: boolean;
  updatedAt: string;
}
export interface QuoteDetail extends QuoteRow {
  events?: {
    _id: string;
    type: string;
    fromState?: string;
    toState?: string;
    byName?: string;
    note?: string;
    at: string;
  }[];
  salesOrder: {
    _id: string;
    number: string;
    state: string;
    invoiceIds: string[];
    billingRequest: { at: string; byName: string; note?: string } | null;
    canRequestBilling: boolean;
  } | null;
  files: { _id: string; originalName: string }[];
  canEdit: boolean;
  canSubmit: boolean;
  canApprove: boolean;
  canSend: boolean;
  canRespond: boolean;
  canRevise: boolean;
  canCompleteDirectSale?: boolean;
  /** «مواصفات الحاوية» of the container sale this quote serves (R4, Q52): the quote's own copy once sent. */
  containerSpec?: ContainerSpec | null;
  rejectionReasons: string[];
  /** R6 (DECISIONS §42 Q14): the seller's lines Finance has not entered yet — named above the document, never blocking. */
  sellerMissing?: ('vatNumber' | 'nationalAddress' | 'phone')[];
}
export const CONTAINER_SPEC_FIELDS = ['containerType', 'size', 'dimensions', 'color', 'containerMaterial', 'count'] as const;
export type ContainerSpec = Partial<Record<(typeof CONTAINER_SPEC_FIELDS)[number], string | number>>;
export interface ContractRow {
  _id: string;
  number: string;
  /** NUM2: the official code `CTR-…`, issued when the contract became «ساري»; a draft has none. */
  code?: string;
  codeClassification?: string;
  customerId: string;
  customerName?: string;
  contractType?: string;
  ownerName?: string;
  startDate: string;
  endDate: string;
  durationMonths?: number;
  state: string;
  stateAr: string;
  daysLeft: number;
  yearOrMore: boolean;
}
export interface ContractDetail extends ContractRow {
  codeClassificationAr?: string;
  billingRequest?: { at: string; byName: string; note?: string };
  items: {
    itemId?: string;
    descriptionAr: string;
    quantity?: number;
    unit?: string;
    agreedPriceHalalas?: number;
  }[];
  schedule: {
    _id: string;
    plannedAt: string;
    kind: string;
    status: string;
    doneAt?: string;
    note?: string;
    quantities?: { itemId?: string; descriptionAr?: string; quantity: number }[];
    invoiceId?: string;
  }[];
  signedFileAttachmentId?: string;
  notes?: string;
  renewalOf?: string;
  renewedById?: string;
  certificateWindowFrom: string;
  canCertify: boolean;
  canEdit: boolean;
  events: ContractEventRow[];
  certificates: {
    _id: string;
    number: string;
    code?: string;
    issuedAt: string;
    attachmentId: string;
    sendLog: { at: string; to: string[] }[];
  }[];
  files: { _id: string; originalName: string }[];
}
export interface InvoiceLineRow {
  itemId?: string;
  descriptionAr: string;
  unit?: string;
  quantity: number;
  unitPriceHalalas: number;
  lineTotalHalalas: number;
  vatRateBp: number;
  vatHalalas: number;
}
export interface InvoiceTotals {
  subtotalHalalas: number;
  vatTotalHalalas: number;
  totalHalalas: number;
}
/** Prefilled from the order or the contract period before Finance registers the issued invoice (S3 fix 1). */
export interface InvoicePrefill {
  source: 'order' | 'contract';
  sourceNumber: string;
  salesOrderId?: string;
  contractId?: string;
  lines: InvoiceLineRow[];
  totals: InvoiceTotals;
  remainingHalalas: number | null;
  periodFrom?: string;
  periodTo?: string;
  scheduleEntryIds: string[];
  scheduleEntries: { _id: string; plannedAt: string; kind: string; doneAt?: string }[];
  previousInvoices: { _id: string; number: string; externalNumber: string; totalHalalas: number }[];
}
export interface InvoiceRow {
  _id: string;
  number: string;
  externalNumber: string;
  kind: string;
  source: 'order' | 'contract';
  sourceNumber?: string;
  salesOrderId?: string;
  contractId?: string;
  periodFrom?: string;
  periodTo?: string;
  prefilled?: InvoiceTotals;
  difference?: { halalas: number; reason: string };
  customerId: string;
  customer?: { nameAr?: string; legalNameAr?: string; vatNumber?: string };
  issueDateTime: string;
  dueDate: string;
  totalHalalas: number;
  collectedHalalas: number;
  remainingHalalas: number;
  collectionState: string;
  collectionStateAr: string;
  zatca?: { state: string; uuid: string; sequence: number };
  zatcaStateAr?: string;
  ownerName?: string;
  daysToCollect?: number | null;
  payments: {
    amountHalalas: number;
    paidAt: string;
    method: string;
    methodAr?: string;
    reference?: string;
  }[];
  canRecordPayment?: boolean;
  pdfAttachmentId?: string;
}

const qs = (params: Record<string, string | number | boolean | undefined>) =>
  Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '' && v !== false)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');

export const usePriceList = (includeInactive = false) =>
  useQuery({
    queryKey: ['sales', 'pricelist', includeInactive],
    queryFn: () =>
      get<PriceListResponse>(`/sales/pricelist${includeInactive ? '?includeInactive=true' : ''}`),
  });
export const usePriceHistory = (id: string | null) =>
  useQuery({
    queryKey: ['sales', 'pricelist', 'history', id],
    queryFn: () =>
      get<{
        entries: {
          _id: string;
          priceHalalas: number;
          validFrom: string;
          byEmail?: string;
          note?: string;
          at: string;
        }[];
        market: { _id: string; weekOf: string; priceHalalas: number; source?: string; byEmail?: string }[];
      }>(`/sales/pricelist/items/${id}/history`),
    enabled: !!id,
  });
export const useQuotes = (params: Record<string, string | number | boolean | undefined>) =>
  useQuery({
    queryKey: ['sales', 'quotes', params],
    queryFn: () => get<Paged<QuoteRow>>(`/sales/quotes?${qs(params)}`),
  });
export const useQuote = (id: string) =>
  useQuery({
    queryKey: ['sales', 'quote', id],
    queryFn: () => get<QuoteDetail>(`/sales/quotes/${id}`),
    enabled: !!id,
  });
export const useContracts = (params: Record<string, string | number | boolean | undefined>) =>
  useQuery({
    queryKey: ['sales', 'contracts', params],
    queryFn: () => get<Paged<ContractRow>>(`/sales/contracts?${qs(params)}`),
  });
export const useContract = (id: string) =>
  useQuery({
    queryKey: ['sales', 'contract', id],
    queryFn: () => get<ContractDetail>(`/sales/contracts/${id}`),
    enabled: !!id,
  });
/** NUM2 [POL-ADM-001; DECISIONS §47]: the contract classifications (`CTR-*`) of «سجل الترميز». */
export interface ContractClassification {
  code: string;
  nameAr: string;
  nameEn: string;
  active: boolean;
}
export const useContractClassifications = (enabled = true) =>
  useQuery({
    queryKey: ['sales', 'contract-classifications'],
    queryFn: () => get<{ items: ContractClassification[] }>('/sales/contracts/classifications'),
    enabled,
    staleTime: 5 * 60_000,
  });
export const useInvoices = (params: Record<string, string | number | boolean | undefined>) =>
  useQuery({
    queryKey: ['finance', 'invoices', params],
    queryFn: () => get<Paged<InvoiceRow>>(`/finance/invoices?${qs(params)}`),
  });
export const useInvoice = (id: string) =>
  useQuery({
    queryKey: ['finance', 'invoice', id],
    queryFn: () => get<InvoiceRow>(`/finance/invoices/${id}`),
    enabled: !!id,
  });

export const quoteTone: Record<QuoteState, 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand'> = {
  draft: 'slate',
  pending_approval: 'amber',
  approved: 'blue',
  sent: 'brand',
  accepted: 'green',
  rejected: 'red',
  negotiating: 'amber',
  cancelled: 'slate',
};
export const collectionTone: Record<string, 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand'> = {
  due: 'blue',
  partially_collected: 'amber',
  collected: 'green',
  overdue: 'red',
};
export const contractTone: Record<string, 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand'> = {
  draft: 'slate',
  active: 'green',
  expiring: 'amber',
  expired: 'red',
  renewed: 'blue',
  terminated: 'slate',
};

/**
 * A contract log row (QA-e). Codes are kept in `data` and named on the page: «إضافة موعد» its planned time
 * (`plannedAt`), «تحديث موعد» the move between schedule statuses (`from`, `status`), «تعديل» the fields changed
 * (`fields`), «تنبيه قرب الانتهاء» the days left (`daysLeft`). Older rows carry them as text in the note.
 */
export interface ContractEventRow {
  _id: string;
  type: string;
  note?: string;
  data?: { plannedAt?: string; from?: string; status?: string; fields?: string[]; daysLeft?: number } | null;
  byName?: string;
  at: string;
}
const scheduleStatus = (code: string) => labelOf('sales.contracts.scheduleStatuses', code);
/**
 * The words of a contract log row, in Arabic whatever the row's age: names for the codes, «←» for a move, the days left
 * in words and every timestamp in the reader's format. The rows themselves are never rewritten (golden rule 3).
 */
export function contractEventNote(e: ContractEventRow, fmt: (d: string) => string): string {
  const d = e.data ?? {};
  const note = e.note ?? '';
  switch (e.type) {
    case 'schedule_added':
      return [isoDatesInText(note, fmt), d.plannedAt ? fmt(d.plannedAt) : ''].filter(Boolean).join(' ');
    case 'schedule_status': {
      if (d.from && d.status) return [`${scheduleStatus(d.from)} ← ${scheduleStatus(d.status)}`, note].filter(Boolean).join(' — ');
      // Older rows: «planned → done — the note».
      const old = /^([a-z_]+) → ([a-z_]+)(?: — ([\s\S]*))?$/.exec(note);
      return old ? [`${scheduleStatus(old[1])} ← ${scheduleStatus(old[2])}`, old[3] ?? ''].filter(Boolean).join(' — ') : note;
    }
    case 'updated': {
      // Older rows: the fields' keys joined with «, ».
      const fields = d.fields ?? (note ? note.split(/,\s*/) : []);
      return fields.map((f) => labelOf('sales.contracts.fieldNames', f)).join(i18n.t('common.listSeparator'));
    }
    case 'expiring_alert': {
      // Older rows: «88d».
      const days = typeof d.daysLeft === 'number' ? d.daysLeft : /^(\d+)d$/.exec(note)?.[1];
      return days !== undefined ? i18n.t('sales.contracts.daysLeftNote', { days }) : note;
    }
    default:
      return isoDatesInText(note, fmt);
  }
}
