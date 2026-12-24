import { z } from 'zod';
import { isoDateSchema, objectIdSchema, zodMessages } from './common';

/**
 * Procurement P2 [PRC §3, §4, §10.2, §10.3; DECISIONS §31 Q5, Q7, Q8, Q23]: suppliers seen from Procurement, «طلب إضافة
 * مورد», requests for quotations, the one append-only store of supplier quotes, the comparison, the recommendation with
 * the quotes rule and its exception, and the hand-over to Finance. Labels in «…» are the spec's own words.
 */
const text = (max: number) => z.string().trim().max(max, `النص لا يتجاوز ${max} حرف`);
const halalas = z.number(zodMessages(undefined, 'المبلغ رقم')).int('المبلغ بالهللات عدد صحيح').min(0, 'المبلغ لا يكون سالباً').max(1_000_000_000_000, 'المبلغ كبير جداً');
const code = z.string().trim().regex(/^[a-z][a-z0-9_]{1,39}$/, 'رمز غير صالح');
/** The shapes of Finance's proposed supplier (FIN §8): ten digits for a commercial registration, fifteen for VAT. */
const crNumber = z.string().trim().regex(/^\d{10}$/, 'رقم السجل التجاري 10 أرقام');
const vatNumber = z.string().trim().regex(/^3\d{14}$/, 'الرقم الضريبي 15 رقمًا يبدأ بـ 3');
const phone = z.string().trim().regex(/^[+\d][\d\s-]{6,19}$/, 'رقم الجوال أو الهاتف غير صحيح');
const email = z.string().trim().email('البريد الإلكتروني غير صحيح').max(120);

/** «بيانات التواصل» [PRC §3]: as used on a quote or kept on a supplier's profile. */
export const prcContactSchema = z
  .object({
    name: text(120).optional(),
    role: text(80).optional(),
    phone: phone.optional().or(z.literal('')),
    email: email.optional().or(z.literal('')),
  })
  .strict();
export type PrcContactInput = z.infer<typeof prcContactSchema>;

/**
 * The supplier of a quote or an RFQ: a party of the register (FIN §8), or a name Procurement proposes until Finance adds
 * it (Q8 — «طلب إضافة مورد»). A proposed supplier is never ordered from and never approved by Finance.
 */
export const prcSupplierRefSchema = z.union([
  z.object({ partyId: objectIdSchema }).strict(),
  z
    .object({
      proposed: z
        .object({
          name: text(160).min(2, 'اكتب اسم المورد'),
          crNumber: crNumber.optional(),
          vatNumber: vatNumber.optional(),
        })
        .strict(),
    })
    .strict(),
]);
export type PrcSupplierRef = z.infer<typeof prcSupplierRefSchema>;

/** «المنتج أو الخدمة» [PRC §3]: the lines as the supplier's quote gives them. */
export const prcQuoteLineSchema = z
  .object({
    description: text(500).min(2, 'صف المنتج أو الخدمة'),
    quantity: z.number(zodMessages(undefined, 'الكمية رقم')).positive('الكمية أكبر من صفر').max(1_000_000).optional(),
    unit: text(40).optional(),
    unitPriceHalalas: halalas.optional(),
  })
  .strict();

/**
 * One supplier quote [PRC §3 «البيانات»]: «اسم المورد»، «بيانات التواصل»، «المنتج أو الخدمة»، «عرض السعر» (the file —
 * required)، «قيمة العرض» (net, VAT and total as the supplier's document states them)، «مدة التوريد»، «صلاحية العرض»،
 * «المرفقات». Append-only: a correction is a new row naming the one it replaces.
 */
export const prcQuoteInputSchema = z
  .object({
    supplier: prcSupplierRefSchema,
    contact: prcContactSchema.optional(),
    lines: z.array(prcQuoteLineSchema).max(50).optional(),
    netHalalas: halalas,
    vatRateBp: z.number(zodMessages(undefined, 'نسبة الضريبة رقم')).int('نسبة الضريبة غير صالحة').min(0, 'نسبة الضريبة لا تكون سالبة').max(10_000, 'نسبة الضريبة لا تتجاوز 100٪'),
    vatHalalas: halalas,
    totalHalalas: halalas,
    deliveryDays: z.number(zodMessages(undefined, 'مدة التوريد رقم')).int('مدة التوريد أيام كاملة').min(0, 'مدة التوريد لا تكون سالبة').max(365, 'مدة التوريد لا تتجاوز 365 يوماً').nullable().optional(),
    validUntil: isoDateSchema.nullable().optional(),
    /** «عرض السعر»: the supplier's document. */
    attachmentId: objectIdSchema,
    attachmentIds: z.array(objectIdSchema).max(10).optional(),
    rfqId: objectIdSchema.optional(),
    /** A correction of an earlier quote of the same file (the earlier one stays, marked replaced). */
    supersedesId: objectIdSchema.optional(),
    notes: text(1000).optional(),
  })
  .strict()
  .superRefine((q, ctx) => {
    if (q.netHalalas + q.vatHalalas !== q.totalHalalas) ctx.addIssue({ code: 'custom', path: ['totalHalalas'], message: 'الإجمالي = المبلغ قبل الضريبة + الضريبة' });
  });
export type PrcQuoteInput = z.infer<typeof prcQuoteInputSchema>;

/** «طلب عروض أسعار من الموردين» [PRC §3 المهام]: the invited suppliers, the specification and the reply date. */
export const prcRfqInputSchema = z
  .object({
    suppliers: z.array(prcSupplierRefSchema).min(1, 'اختر مورداً واحداً على الأقل').max(20),
    specification: text(4000).min(3, 'اكتب ما يُطلب تسعيره'),
    replyBy: isoDateSchema.nullable().optional(),
    attachmentIds: z.array(objectIdSchema).max(10).optional(),
  })
  .strict();
export type PrcRfqInput = z.infer<typeof prcRfqInputSchema>;

/** How an RFQ reached a supplier — composed here, sent from the employee's own mail or phone (Q10). */
export const PRC_SEND_CHANNELS = ['email', 'whatsapp', 'phone', 'hand', 'other'] as const;
export const PRC_SEND_CHANNEL_AR: Record<(typeof PRC_SEND_CHANNELS)[number], string> = { email: 'البريد الإلكتروني', whatsapp: 'واتساب', phone: 'الهاتف', hand: 'تسليم باليد', other: 'أخرى' };
export const prcRfqSendSchema = z
  .object({
    /** The invited suppliers it was sent to (indexes in the RFQ's list); empty = all. */
    suppliers: z.array(z.number().int().min(0).max(19)).max(20).default([]),
    channel: z.enum(PRC_SEND_CHANNELS),
    to: text(200).optional(),
    note: text(500).optional(),
  })
  .strict();
export type PrcRfqSendInput = z.infer<typeof prcRfqSendSchema>;

/**
 * «تحديد العرض الأنسب» and «رفع التوصية للاعتماد» [PRC §3 المهام]. Fewer quotes than the rule needs a written
 * justification («مبرر الاستثناء») that Finance sees (Q5).
 */
export const prcRecommendSchema = z
  .object({
    quoteId: objectIdSchema,
    reason: text(1000).min(2, 'اكتب سبب اختيار العرض'),
    justification: text(1000).optional(),
    costCentreId: objectIdSchema.nullable().optional(),
  })
  .strict();
export type PrcRecommendInput = z.infer<typeof prcRecommendSchema>;

/** «عدد عروض الأسعار المطلوبة» (Q5): from a total with VAT, the minimum number of quotes. Empty until the owner's rows. */
export const prcQuoteRulesSchema = z
  .array(z.object({ fromHalalas: halalas, minQuotes: z.number(zodMessages(undefined, 'عدد العروض رقم')).int('عدد العروض عدد صحيح').min(1, 'عرض واحد على الأقل').max(10, 'عشرة عروض على الأكثر') }).strict())
  .max(10, 'عشرة حدود على الأكثر')
  .refine((rows) => new Set(rows.map((r) => r.fromHalalas)).size === rows.length, 'حد مكرر');
export type PrcQuoteRule = z.infer<typeof prcQuoteRulesSchema>[number];

// ---- Suppliers -----------------------------------------------------------------------------------------
/**
 * Procurement's profile of a supplier party [plan §3.8]: what it supplies, its contact people, delivery and payment
 * notes. Nothing legal, tax or bank is copied — that is the party's, kept by Finance.
 */
export const prcSupplierProfileInputSchema = z
  .object({
    supplies: z.array(code).max(20).optional(),
    contacts: z.array(prcContactSchema).max(10).optional(),
    deliveryNotes: text(1000).optional(),
    paymentNotes: text(1000).optional(),
  })
  .strict();
export type PrcSupplierProfileInput = z.infer<typeof prcSupplierProfileInputSchema>;

/** «طلب إضافة مورد» (Q8): Procurement asks Finance to register a supplier; Finance adds the party and links it. */
export const PRC_SUPPLIER_REQUEST_STATES = ['pending', 'added', 'rejected'] as const;
export type PrcSupplierRequestState = (typeof PRC_SUPPLIER_REQUEST_STATES)[number];
export const PRC_SUPPLIER_REQUEST_STATE_AR: Record<PrcSupplierRequestState, string> = { pending: 'بانتظار المالية', added: 'أُضيف إلى السجل', rejected: 'مرفوض' };
export const prcSupplierRequestInputSchema = z
  .object({
    name: text(160).min(2, 'اكتب اسم المورد'),
    crNumber: crNumber.optional(),
    vatNumber: vatNumber.optional(),
    nationalAddress: text(300).optional(),
    contact: prcContactSchema.optional(),
    supplies: z.array(code).max(20).optional(),
    attachmentIds: z.array(objectIdSchema).max(10).optional(),
    notes: text(1000).optional(),
  })
  .strict();
export type PrcSupplierRequestInput = z.infer<typeof prcSupplierRequestInputSchema>;
export const prcSupplierRequestDecisionSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('added'), partyId: objectIdSchema }).strict(),
  z.object({ decision: z.literal('rejected'), reason: text(500).min(2, 'اكتب السبب') }).strict(),
]);
export type PrcSupplierRequestDecision = z.infer<typeof prcSupplierRequestDecisionSchema>;
export const prcSupplierListQuerySchema = z.object({
  q: text(120).optional(),
  supplies: code.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type PrcSupplierListQuery = z.infer<typeof prcSupplierListQuerySchema>;

/** «صفحة تحويل الطلبات للمالية» [PRC §10.3]: the four queues of the page. */
export const PRC_TO_FINANCE_VIEWS = ['ready', 'waiting', 'returned', 'decided'] as const;
export type PrcToFinanceView = (typeof PRC_TO_FINANCE_VIEWS)[number];
export const PRC_TO_FINANCE_VIEW_AR: Record<PrcToFinanceView, string> = { ready: 'جاهز للتحويل', waiting: 'بانتظار اعتماد المالية', returned: 'أعادته المالية', decided: 'قرار المالية' };
