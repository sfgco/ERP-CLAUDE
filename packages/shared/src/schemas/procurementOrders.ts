import { z } from 'zod';
import { isoDateSchema, objectIdSchema, paginationSchema, zodMessages } from './common';
import { PRC_SEND_CHANNELS } from './procurementQuotes';

/**
 * Procurement P3 [PRC §5, §10.4; OPS §2.1, §4; DECISIONS §31 Q9–Q12, Q17–Q19]: the purchase order «أمر الشراء»
 * (`PO-…`, one per request, issued from the quote Finance approved, never edited — an amendment is a new version), its
 * send log, «متابعة التوريد» and «محضر الاستلام» with returns. Labels in «…» are the spec's own words.
 */
const text = (max: number) => z.string().trim().max(max, `النص لا يتجاوز ${max} حرف`);
const halalas = z.number(zodMessages(undefined, 'المبلغ رقم')).int('المبلغ بالهللات عدد صحيح').min(0, 'المبلغ لا يكون سالباً').max(1_000_000_000_000, 'المبلغ كبير جداً');
const quantity = z.number(zodMessages(undefined, 'الكمية رقم')).positive('الكمية أكبر من صفر').max(1_000_000, 'الكمية كبيرة جداً');
const count = z.number(zodMessages(undefined, 'الكمية رقم')).min(0, 'الكمية لا تكون سالبة').max(1_000_000, 'الكمية كبيرة جداً');

// ---- The order's supply state (plan §4.2) ---------------------------------------------------------------------
/** «بانتظار التوريد، قيد التوريد، تم الاستلام، استلام جزئي، متأخر، ملغي» [PRC §5] — «متأخر» is computed, never stored. */
export const PRC_SUPPLY_STATES = ['awaiting_supply', 'in_supply', 'partially_received', 'received', 'cancelled'] as const;
export type PrcSupplyState = (typeof PRC_SUPPLY_STATES)[number];
export const PRC_SUPPLY_STATE_AR: Record<PrcSupplyState, string> = {
  awaiting_supply: 'بانتظار التوريد',
  in_supply: 'قيد التوريد',
  partially_received: 'استلام جزئي',
  received: 'تم الاستلام',
  cancelled: 'ملغي',
};
/** The three states in which something is still to come — «متأخر» once «تاريخ التوريد المتوقع» has passed. */
export const PRC_SUPPLY_OPEN_STATES: PrcSupplyState[] = ['awaiting_supply', 'in_supply', 'partially_received'];
export const PRC_LATE_AR = 'متأخر';
/** «صفحة متابعة التوريد والاستلام» [PRC §10.4]: the lists of the page. */
export const PRC_SUPPLY_VIEWS = ['open', 'awaiting_supply', 'in_supply', 'partially_received', 'late', 'received', 'cancelled', 'all'] as const;
export type PrcSupplyView = (typeof PRC_SUPPLY_VIEWS)[number];
export const PRC_SUPPLY_VIEW_AR: Record<PrcSupplyView, string> = {
  open: 'كل الأوامر المفتوحة',
  awaiting_supply: 'بانتظار التوريد',
  in_supply: 'قيد التوريد',
  partially_received: 'استلام جزئي',
  late: 'متأخر',
  received: 'تم الاستلام',
  cancelled: 'ملغي',
  // P5: every order not cancelled — «إجمالي قيمة طلبات الشراء» opens it.
  all: 'كل الأوامر القائمة',
};

/** Reasons of a return to the supplier (Q12) — provisional until the owner approves the list. */
export const PRC_RETURN_REASONS = ['defective', 'nonconforming', 'excess', 'other'] as const;
export type PrcReturnReason = (typeof PRC_RETURN_REASONS)[number];
export const PRC_RETURN_REASON_AR: Record<PrcReturnReason, string> = {
  defective: 'معيب',
  nonconforming: 'غير مطابق للمواصفات',
  excess: 'زيادة عن المطلوب',
  other: 'أخرى',
};

// ---- The order ---------------------------------------------------------------------------------------------------
export const prcOrderLineInputSchema = z
  .object({
    /** An amendment names the line it changes (receipts point at it); a new line has none. */
    lineId: objectIdSchema.optional(),
    description: z.string().trim().min(2, 'وصف البند مطلوب').max(500, 'الوصف لا يتجاوز 500 حرف'),
    quantity,
    unit: z.string().trim().min(1, 'الوحدة مطلوبة').max(40, 'الوحدة لا تتجاوز 40 حرفاً'),
    /** Before VAT, as the approved quote states it. */
    unitPriceHalalas: halalas,
    /** «حاويات تدخل سجل التشغيل» (Q18): a type from `ops.containerTypes`; received by the Operations desk. */
    registryType: text(80).nullable().optional(),
  })
  .strict()
  .refine((l) => !l.registryType || Number.isInteger(l.quantity), { message: 'عدد الحاويات عدد صحيح', path: ['quantity'] });
export type PrcOrderLineInput = z.infer<typeof prcOrderLineInputSchema>;

export const prcOrderInputSchema = z
  .object({
    lines: z.array(prcOrderLineInputSchema).min(1, 'بند واحد على الأقل').max(50, 'خمسون بنداً على الأكثر'),
    vatRatePercent: z.number(zodMessages(undefined, 'نسبة الضريبة رقم')).min(0, 'النسبة لا تكون سالبة').max(100, 'النسبة لا تزيد على 100').default(15),
    /** «تاريخ التوريد المتوقع» [PRC §5] — a Riyadh calendar day. */
    expectedDeliveryDate: isoDateSchema,
    deliveryPlace: z.string().trim().min(2, 'مكان التسليم مطلوب').max(300, 'مكان التسليم لا يتجاوز 300 حرف'),
    paymentTerms: text(500).optional(),
    notes: text(2000).optional(),
  })
  .strict();
export type PrcOrderInput = z.infer<typeof prcOrderInputSchema>;

export const prcOrderAmendSchema = z
  .object({
    lines: z.array(prcOrderLineInputSchema).min(1, 'بند واحد على الأقل').max(50, 'خمسون بنداً على الأكثر'),
    vatRatePercent: z.number(zodMessages(undefined, 'نسبة الضريبة رقم')).min(0, 'النسبة لا تكون سالبة').max(100, 'النسبة لا تزيد على 100').default(15),
    expectedDeliveryDate: isoDateSchema,
    deliveryPlace: z.string().trim().min(2, 'مكان التسليم مطلوب').max(300, 'مكان التسليم لا يتجاوز 300 حرف'),
    paymentTerms: text(500).optional(),
    notes: text(2000).optional(),
    reason: z.string().trim().min(3, 'سبب التعديل مطلوب').max(1000, 'السبب لا يتجاوز 1000 حرف'),
  })
  .strict();
export type PrcOrderAmendInput = z.infer<typeof prcOrderAmendSchema>;

/** «أُرسلت خارج النظام» (Q10): the order is sent from the employee's mail or phone; the send is logged. */
export const prcOrderSendSchema = z.object({ channel: z.enum(PRC_SEND_CHANNELS), to: text(200).optional(), note: text(500).optional() }).strict();
export type PrcOrderSendInput = z.infer<typeof prcOrderSendSchema>;
export const prcOrderNoteSchema = z.object({ note: text(1000).optional() }).strict();
export type PrcOrderNoteInput = z.infer<typeof prcOrderNoteSchema>;

// ---- «محضر الاستلام» and returns [PRC §5; Q11, Q12] ----------------------------------------------------------------
export const prcReceiptLineInputSchema = z
  .object({
    lineId: objectIdSchema,
    /** «الكمية المستلمة» in this delivery. */
    received: count,
    /** Of it, what is refused at the door (not accepted); the accepted quantity is the difference. */
    rejected: count.default(0),
  })
  .strict()
  .refine((l) => l.rejected <= l.received, { message: 'المرفوض لا يزيد على المستلم', path: ['rejected'] });
export const prcReceiptInputSchema = z
  .object({
    /** «تاريخ الاستلام الفعلي». */
    receivedAt: isoDateSchema,
    lines: z.array(prcReceiptLineInputSchema).min(1, 'سطر واحد على الأقل').max(50),
    /** «محضر الاستلام أو فاتورة المورد» — either document is accepted (PRC §5). */
    documentAttachmentIds: z.array(objectIdSchema).min(1, 'أرفق محضر الاستلام أو فاتورة المورد').max(10),
    photoIds: z.array(objectIdSchema).max(20).optional(),
    /** «ملاحظات أو نواقص». */
    notes: text(2000).optional(),
  })
  .strict()
  .refine((r) => r.lines.some((l) => l.received > 0), { message: 'سجّل كمية مستلمة في سطر واحد على الأقل', path: ['lines'] })
  .refine((r) => new Set(r.lines.map((l) => l.lineId)).size === r.lines.length, { message: 'كل بند مرة واحدة', path: ['lines'] });
export type PrcReceiptInput = z.infer<typeof prcReceiptInputSchema>;

export const prcReturnInputSchema = z
  .object({
    returnedAt: isoDateSchema,
    reason: z.enum(PRC_RETURN_REASONS),
    reasonNote: text(1000).optional(),
    lines: z
      .array(z.object({ lineId: objectIdSchema, quantity }).strict())
      .min(1, 'سطر واحد على الأقل')
      .max(50),
    /** The return note signed with the supplier, or another document. */
    documentAttachmentIds: z.array(objectIdSchema).min(1, 'أرفق مستند الإرجاع').max(10),
    photoIds: z.array(objectIdSchema).max(20).optional(),
    notes: text(2000).optional(),
  })
  .strict()
  .refine((r) => r.reason !== 'other' || !!r.reasonNote?.trim(), { message: 'اذكر سبب الإرجاع', path: ['reasonNote'] })
  .refine((r) => new Set(r.lines.map((l) => l.lineId)).size === r.lines.length, { message: 'كل بند مرة واحدة', path: ['lines'] });
export type PrcReturnInput = z.infer<typeof prcReturnInputSchema>;

export const prcSupplyListQuerySchema = paginationSchema.extend({
  view: z.enum(PRC_SUPPLY_VIEWS).default('open'),
  q: text(100).optional(),
});
export type PrcSupplyListQuery = z.infer<typeof prcSupplyListQuerySchema>;

/** The Operations desk receives registry containers against an order line (Q18). */
export const opsOrderRefSchema = z.object({ orderId: objectIdSchema, lineId: objectIdSchema }).strict();
export type OpsOrderRef = z.infer<typeof opsOrderRefSchema>;
