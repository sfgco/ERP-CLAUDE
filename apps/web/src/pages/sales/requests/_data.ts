import { useQuery } from '@tanstack/react-query';
import type {
  RequestHolder,
  RequestRoute,
  RouteQuestionMode,
  SalesListKey,
  SalesServiceType,
} from '@eayni/shared';
import { get, type Paged } from '@/lib/api';
import { labelOf } from '@/lib/labels';

export interface RequestRow {
  _id: string;
  number: string;
  type: SalesServiceType;
  title: string;
  state: string;
  stateAr: string;
  holder: RequestHolder;
  holdersInvolved: RequestHolder[];
  customerId: string;
  customerName?: string;
  customerNumber?: string;
  ownerUserId: string;
  ownerName?: string;
  dueAt?: string;
  overdue: boolean;
  tags: string[];
  lastActivityAt?: string;
  createdAt: string;
  closingOutcome?: string;
}
export interface StageRow {
  _id: string;
  fromState?: string;
  toState: string;
  transition: string;
  actorEmail?: string;
  at: string;
  durationMs?: number;
  overdue: boolean;
  delayReason?: string;
  responsibleDepartment?: RequestHolder;
  delayReasons?: {
    _id: string;
    reason: string;
    responsibleDepartment?: RequestHolder;
    byEmail?: string;
    at: string;
  }[];
  reason?: string;
}
export interface ActionDef {
  code: string;
  labelAr: string;
  to: string;
  requireReason: boolean;
  requiredFields: string[];
}
export interface FileRow {
  _id: string;
  originalName: string;
  mimeType: string;
}
export interface RequestDetail extends RequestRow {
  typeAr: string;
  /** «مسار الطلب» and the form's two questions, computed by the server [DECISIONS §42 Q16, Q51]. */
  route: RequestRoute;
  routeQuestions: { procurement: RouteQuestionMode; operations: RouteQuestionMode };
  details: Record<string, unknown>;
  attachmentIds: string[];
  photoIds: string[];
  needsProcurement?: boolean;
  needsFinanceApproval?: boolean;
  needsOperations?: boolean;
  closingNote?: string;
  procurement?: {
    supplierName?: string;
    supplierQuoteAttachmentIds: string[];
    receiptFormAttachmentId?: string;
    deliveryDate?: string;
    notes?: string;
  };
  finance?: {
    decision?: string;
    decidedAt?: string;
    notes?: string;
    rejectionReason?: string;
    infoRequest?: string;
    purchaseDocumentAttachmentIds: string[];
  };
  operations?: {
    scheduledVisitAt?: string;
    estimatedWeightKg?: number;
    estimatedQuantity?: string;
    quantitiesKg?: number;
    weightsKg?: number;
    receiptReportAttachmentIds: string[];
    deliveryReportAttachmentIds: string[];
    notes?: string;
    postponedTo?: string;
    completedAt?: string;
  };
  scrap?: {
    direction?: 'buy' | 'sell';
    invoiceNumber?: string;
    proposedPriceHalalas?: number;
    agreedPriceHalalas?: number;
    actualWeightKg?: number;
    receiptReportAttachmentIds: string[];
    transferStatus?: string;
    transferProofAttachmentId?: string;
    transferredHalalas?: number;
    transferredAt?: string;
  };
  assetReturn?: { nextConversationAt?: string; nonCooperationReason?: string };
  /** SAL-c «بيع مواد»: the price per ton read from the price list when the price was agreed. */
  materialSale?: { priceItemId?: string; priceItemNameAr?: string; pricePerTonHalalas?: number; priceValidFrom?: string; priceAgreedAt?: string };
  relations: string[];
  actions: ActionDef[];
  canEdit: boolean;
  history: {
    _id: string;
    action: string;
    fromState?: string;
    toState?: string;
    holderFrom?: string;
    holderTo?: string;
    actorName?: string;
    actorEmail?: string;
    note?: string;
    at: string;
  }[];
  stageLog: StageRow[];
  inspections: {
    _id: string;
    phase: string;
    containerNumber?: string;
    photoIds: string[];
    at: string;
    byName?: string;
    containerCondition: string;
    notes?: string;
    signatureAttachmentId?: string;
    receiptProofAttachmentId?: string;
  }[];
  assessments: {
    _id: string;
    visitAt?: string;
    result: string;
    photoIds: string[];
    /** DECISIONS §52 و: the photos of the Operations «معاينة» visit that recorded it (kept on the visit). */
    visitPhotoIds?: string[];
    quantitiesKg?: number;
    estimatedWeightKg?: number;
    categories: string[];
    proposedPriceHalalas?: number;
    agreedPriceHalalas?: number;
    nextAction?: string;
    byName?: string;
    at: string;
  }[];
  scrapTasks: {
    _id: string;
    taskType: string;
    assigneeName?: string;
    customersToContact?: number;
    assignedAt?: string;
    visitAt?: string;
    agreedPriceHalalas?: number;
    transferStatus: string;
    taskStatus: 'done' | 'not_done';
    notes?: string;
    task: { number: string; status: string } | null;
  }[];
  files: FileRow[];
  states: Record<string, { labelAr: string; category: string }>;
  /** R4: «جهة الاتصال في الموقع» read from the customer file; «المواد» by name. */
  siteContact?: { name: string; phone: string; jobTitle: string } | null;
  materialsAr?: string[];
  /** «جُدول 1 من 4» (R5): a container sale's Operations visits against «عدد الزيارات». */
  opsVisitPlan?: { count: number; scheduled: number; done: number } | null;
}
export interface RequestsMeta {
  lists: Record<SalesListKey, string[]>;
  incomingHolders: RequestHolder[];
  /** The one materials list (R4, DECISIONS §44 O1). */
  materials: { code: string; nameAr: string }[];
  /** SAL-c: the price list's materials sold by the ton, for «بيع مواد». */
  tonMaterials?: { _id: string; nameAr: string; category: string }[];
}

const qs = (params: Record<string, string | number | boolean | undefined>) =>
  Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '' && v !== false)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');

export const useRequestsMeta = () =>
  useQuery({
    queryKey: ['sales', 'requests', 'meta'],
    queryFn: () => get<RequestsMeta>('/sales/requests/meta'),
    staleTime: 60_000,
  });
export const useRequests = (params: Record<string, string | number | boolean | undefined>, enabled = true) =>
  useQuery({
    queryKey: ['sales', 'requests', params],
    queryFn: () => get<Paged<RequestRow>>(`/sales/requests?${qs(params)}`),
    enabled,
  });
export const useRequest = (id: string) =>
  useQuery({
    queryKey: ['sales', 'request', id],
    queryFn: () => get<RequestDetail>(`/sales/requests/${id}`),
    enabled: !!id,
  });

export const holderTone: Record<RequestHolder, 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand'> = {
  sales: 'brand',
  procurement: 'amber',
  finance: 'blue',
  ops: 'green',
};
export function stateTone(
  state: string,
  category?: string,
): 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'brand' {
  if (['closed_success', 'cooperated', 'ops_completed', 'execution_done', 'transferred'].includes(state))
    return 'green';
  if (
    [
      'finance_rejected',
      'execution_rejected',
      'ops_rejected',
      'ops_cancelled',
      'execution_cancelled',
      'cancelled',
      'not_cooperated',
      'closed_incomplete',
    ].includes(state)
  )
    return 'red';
  if (['at_finance', 'quote_sent', 'ops_postponed', 'suspended', 'finance_needs_info'].includes(state))
    return 'amber';
  if (category === 'done' || category === 'cancelled') return 'slate';
  return 'blue';
}

/** Field definitions per service [SAL §5.1–§5.7], driving the one-screen-per-service form. */
export type FieldKind =
  | 'text'
  | 'number'
  | 'money'
  | 'kg'
  | 'date'
  | 'datetime'
  | 'phone'
  | 'textarea'
  | 'list'
  | 'select'
  | 'tags'
  /** R4: one of the customer file's contacts. */
  | 'contact'
  /** R4: the one materials list, or «لا يوجد» alone (DECISIONS §44 O1). */
  | 'materials'
  /** SAL-c: a material of the price list sold by the ton. */
  | 'priceItem';
export interface FieldDef {
  key: string;
  kind: FieldKind;
  required?: boolean;
  /** Settings list key for `list` fields (Q7 lists; free text when the list is empty). */
  list?: SalesListKey;
  options?: readonly string[];
  optionLabelKey?: string;
}
export const SERVICE_FIELDS: Record<SalesServiceType, FieldDef[]> = {
  containerSale: [
    { key: 'region', kind: 'text' },
    { key: 'containerType', kind: 'list', list: 'containerTypes' },
    { key: 'size', kind: 'list', list: 'containerSizes' },
    { key: 'count', kind: 'number', required: true },
    { key: 'color', kind: 'list', list: 'containerColors' },
    { key: 'dimensions', kind: 'text' },
    { key: 'requestDate', kind: 'date' },
    { key: 'agreedPriceHalalas', kind: 'money' },
    // R4 (DECISIONS §42 Q29, Q52, Q53; §44 O1)
    { key: 'containerMaterial', kind: 'text' },
    { key: 'requestedDeliveryDate', kind: 'date' },
    { key: 'siteContactId', kind: 'contact' },
    { key: 'visitCount', kind: 'number', required: true },
    { key: 'materialCodes', kind: 'materials', required: true },
    { key: 'notes', kind: 'textarea' },
  ],
  sortingContract: [
    { key: 'contractType', kind: 'list', list: 'contractTypes' },
    { key: 'materialTypes', kind: 'tags' },
    { key: 'expectedQuantityKg', kind: 'kg' },
    { key: 'customerLocation', kind: 'text' },
    { key: 'contractDurationMonths', kind: 'number' },
    { key: 'pickupSchedule', kind: 'text' },
    { key: 'visitCount', kind: 'number', required: true },
    { key: 'materialCodes', kind: 'materials', required: true },
    { key: 'notes', kind: 'textarea' },
  ],
  cleaningContract: [
    { key: 'serviceLocation', kind: 'text' },
    { key: 'wasteType', kind: 'list', list: 'wasteTypes' },
    { key: 'serviceType', kind: 'list', list: 'cleaningServiceTypes' },
    {
      key: 'mode',
      kind: 'select',
      required: true,
      options: ['provide_container', 'direct_collection'],
      optionLabelKey: 'cleaningModes',
    },
    { key: 'containerCount', kind: 'number' },
    { key: 'visitCount', kind: 'number', required: true },
    { key: 'materialCodes', kind: 'materials', required: true },
    { key: 'contractDurationMonths', kind: 'number' },
    { key: 'contractStart', kind: 'date' },
    { key: 'contractEnd', kind: 'date' },
  ],
  destruction: [
    { key: 'contactPersonName', kind: 'text' },
    { key: 'contactPhone', kind: 'phone' },
    { key: 'customerLocation', kind: 'text' },
    { key: 'materialType', kind: 'list', list: 'destructionMaterials' },
    { key: 'estimatedQuantityKg', kind: 'kg' },
    { key: 'visitCount', kind: 'number', required: true },
    { key: 'materialCodes', kind: 'materials', required: true },
    { key: 'notes', kind: 'textarea' },
  ],
  containerRental: [
    { key: 'contactPhone', kind: 'phone' },
    { key: 'address', kind: 'text' },
    { key: 'region', kind: 'text' },
    { key: 'containerSize', kind: 'list', list: 'containerSizes' },
    { key: 'containerCount', kind: 'number', required: true },
    { key: 'color', kind: 'list', list: 'containerColors' },
    { key: 'dimensions', kind: 'text' },
    {
      key: 'deliveryZone',
      kind: 'select',
      required: true,
      options: ['inside_eastern', 'outside_eastern'],
      optionLabelKey: 'deliveryZones',
    },
    { key: 'requestDate', kind: 'date' },
    { key: 'requestedDeliveryDate', kind: 'date' },
    { key: 'rentalDurationDays', kind: 'number' },
    { key: 'visitCount', kind: 'number', required: true },
    { key: 'materialCodes', kind: 'materials', required: true },
    { key: 'agreedPriceHalalas', kind: 'money' },
    { key: 'notes', kind: 'textarea' },
  ],
  scrap: [
    { key: 'region', kind: 'text' },
    { key: 'materialType', kind: 'list', list: 'scrapCategories' },
    { key: 'mobile', kind: 'phone' },
    { key: 'address', kind: 'text' },
    { key: 'contactPersonName', kind: 'text' },
    { key: 'materialDescription', kind: 'textarea' },
    { key: 'estimatedQuantityKg', kind: 'kg' },
    { key: 'proposedPriceHalalas', kind: 'money' },
    { key: 'agreedPriceHalalas', kind: 'money' },
    { key: 'visitCount', kind: 'number', required: true },
    { key: 'materialCodes', kind: 'materials', required: true },
  ],
  // SAL-c «بيع مواد» [DECISIONS §44 Q40 (a), O6]: the buyer is the customer; the price per ton comes from the price list.
  materialSale: [
    { key: 'priceItemId', kind: 'priceItem', required: true },
    { key: 'estimatedQuantityKg', kind: 'kg' },
    { key: 'region', kind: 'text' },
    { key: 'address', kind: 'text' },
    { key: 'siteContactId', kind: 'contact' },
    { key: 'visitCount', kind: 'number', required: true },
    { key: 'materialCodes', kind: 'materials', required: true },
    { key: 'notes', kind: 'textarea' },
  ],
  assetReturn: [
    { key: 'region', kind: 'text' },
    { key: 'facilitySize', kind: 'text' },
    { key: 'tenderSource', kind: 'list', list: 'tenderSources' },
    { key: 'tenderInfo', kind: 'textarea' },
    { key: 'assetType', kind: 'text' },
    { key: 'opportunityDate', kind: 'date' },
    { key: 'lastContactAt', kind: 'datetime' },
    { key: 'nextConversationAt', kind: 'datetime' },
  ],
};

/** The page's formatters `requestDetailValue` writes money, weights and dates with. */
export interface DetailFormat {
  t: (key: string) => string;
  sar: (halalas: number) => string;
  formatDate: (v: string) => string;
  formatDateTime: (v: string) => string;
}
/**
 * One hand-over fact of a request as its page shows it [SAL §5]. The kinds the server names — the materials
 * (`materialsAr`, «لا يوجد» for the code `none`), the site contact and the price-list material — are read from the
 * record before the raw value: the materials are a list of codes, and the list rule showed the code `none` (QA-b SAL-1).
 */
export function requestDetailValue(
  r: Pick<RequestDetail, 'type' | 'materialsAr' | 'siteContact' | 'materialSale'>,
  key: string,
  v: unknown,
  f: DetailFormat,
): string {
  const field = SERVICE_FIELDS[r.type].find((x) => x.key === key);
  // R4: the materials by name, the site contact from the customer file.
  if (field?.kind === 'materials') return r.materialsAr?.join(f.t('common.listSeparator')) || '—';
  if (field?.kind === 'contact')
    return r.siteContact ? [r.siteContact.name, r.siteContact.phone].filter(Boolean).join(' — ') : '—';
  // SAL-c: the material by its price-list name (copied when the price is agreed).
  if (field?.kind === 'priceItem') return r.materialSale?.priceItemNameAr || '—';
  if (v === undefined || v === null || v === '') return '—';
  if (Array.isArray(v)) return v.join(f.t('common.listSeparator'));
  if (field?.kind === 'money') return f.sar(v as number);
  if (field?.kind === 'kg') return `${(v as number).toLocaleString('ar-SA-u-nu-latn')} ${f.t('sales.requests.kg')}`;
  if (field?.kind === 'date') return f.formatDate(v as string);
  if (field?.kind === 'datetime') return f.formatDateTime(v as string);
  if (field?.kind === 'select') return labelOf(`sales.${field.optionLabelKey}`, String(v));
  return String(v);
}

/**
 * The fields of one transition on one type: a material sale's «اعتماد سعر الطن» carries none — the price per ton is read
 * from the price list (SAL-c, DECISIONS §44 Q40 (a)).
 */
export const transitionFields = (type: string, code: string): FieldDef[] =>
  type === 'materialSale' && code === 'agree_price' ? [] : (TRANSITION_FIELDS[code] ?? []);
/** Payload fields a transition may carry, by transition code (the service validates them). */
export const TRANSITION_FIELDS: Record<string, FieldDef[]> = {
  procurement_to_finance: [
    { key: 'supplierName', kind: 'text' },
    { key: 'notes', kind: 'textarea' },
  ],
  execution_start: [{ key: 'notes', kind: 'textarea' }],
  execution_progress: [
    { key: 'deliveryDate', kind: 'date' },
    { key: 'notes', kind: 'textarea' },
  ],
  execution_done: [
    { key: 'deliveryDate', kind: 'date' },
    { key: 'notes', kind: 'textarea' },
  ],
  finance_approve: [{ key: 'notes', kind: 'textarea' }],
  ops_schedule: [
    { key: 'scheduledVisitAt', kind: 'datetime', required: true },
    { key: 'visitDurationMinutes', kind: 'number' },
    { key: 'notes', kind: 'textarea' },
  ],
  schedule_pickup: [{ key: 'scheduledVisitAt', kind: 'datetime', required: true }],
  ops_postpone: [{ key: 'postponedTo', kind: 'datetime' }],
  estimate_done: [
    { key: 'estimatedWeightKg', kind: 'kg', required: true },
    { key: 'estimatedQuantity', kind: 'text' },
    { key: 'notes', kind: 'textarea' },
  ],
  ops_complete: [
    { key: 'quantitiesKg', kind: 'kg' },
    { key: 'weightsKg', kind: 'kg' },
    { key: 'notes', kind: 'textarea' },
  ],
  record_assessment: [
    { key: 'estimatedWeightKg', kind: 'kg', required: true },
    { key: 'proposedPriceHalalas', kind: 'money' },
    { key: 'notes', kind: 'textarea' },
  ],
  // F7 [DECISIONS §30 Q8]: scrap goes both ways — buy (the cooperative pays) or sell (the customer pays).
  agree_price: [
    { key: 'agreedPriceHalalas', kind: 'money', required: true },
    {
      key: 'direction',
      kind: 'select',
      required: true,
      options: ['buy', 'sell'],
      optionLabelKey: 'sales.scrapDirection',
    },
  ],
  record_collection: [
    { key: 'actualWeightKg', kind: 'kg', required: true },
    { key: 'notes', kind: 'textarea' },
  ],
  record_transfer: [{ key: 'transferredHalalas', kind: 'money' }],
  negotiate: [{ key: 'nextConversationAt', kind: 'datetime' }],
  back_to_study: [{ key: 'nextConversationAt', kind: 'datetime' }],
};
/** Attachment lists a transition may carry (uploaded in the dialog). */
export const TRANSITION_FILES: Record<string, { key: string; required?: boolean; images?: boolean }[]> = {
  procurement_to_finance: [{ key: 'supplierQuoteAttachmentIds' }],
  execution_done: [{ key: 'receiptFormAttachmentId' }],
  finance_approve: [{ key: 'purchaseDocumentAttachmentIds' }],
  ops_complete: [{ key: 'receiptReportAttachmentIds' }, { key: 'deliveryReportAttachmentIds' }],
  record_collection: [{ key: 'receiptReportAttachmentIds', required: true }],
  record_transfer: [{ key: 'transferProofAttachmentId', required: true }],
  // DECISIONS §52 و: an assessment's result needs one photo at least (images only; the server refuses it without).
  record_assessment: [{ key: 'photoIds', required: true, images: true }],
  estimate_done: [{ key: 'photoIds', required: true, images: true }],
};
export const SINGLE_FILE_KEYS = new Set(['receiptFormAttachmentId', 'transferProofAttachmentId']);
