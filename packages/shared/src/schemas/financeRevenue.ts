import { z } from 'zod';
import { emailSchema, objectIdSchema } from './common';
import { INVOICE_KINDS, PAYMENT_METHODS, PRICE_UNITS } from './salesPricing';

/**
 * Finance, phase 2 — revenue, collection and customer invoices [FIN §7, §9, §10, §13; DECISIONS §30]. The current
 * accounting program, integrated with Fatoora, stays the issuer of tax invoices (Q1): this system prepares the invoice
 * from its source on the one `invoices` record, Finance issues it in the program and records the program's number and
 * PDF here. Money is integer halalas; every value the owner has not given is an empty setting.
 */

// ---- The invoice record (F5) -------------------------------------------------------------------------------------
/** A draft has no `INV` number and no ZATCA sequence; both are given at issue (Q2). A discarded draft stays, numberless. */
export const INVOICE_STATUSES = ['draft', 'issued', 'discarded'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export const INVOICE_STATUS_AR: Record<InvoiceStatus, string> = { draft: 'مسودة فاتورة', issued: 'صادرة', discarded: 'مسودة مستبعدة' };
/** Who issued the tax invoice: the current program today (Q1 option a), this system once phase 3 makes it the issuer. */
export const INVOICE_ISSUERS = ['external_program', 'this_system'] as const;
export type InvoiceIssuer = (typeof INVOICE_ISSUERS)[number];
export const INVOICE_ISSUER_AR: Record<InvoiceIssuer, string> = { external_program: 'البرنامج المحاسبي', this_system: 'هذا النظام' };
/** FIN §7 ب «إشعارات دائنة ومدينة» — credit and debit notes live on the same collection (F7). */
export const INVOICE_DOC_TYPES = ['invoice', 'credit_note', 'debit_note'] as const;
export type InvoiceDocType = (typeof INVOICE_DOC_TYPES)[number];
export const INVOICE_DOC_TYPE_AR: Record<InvoiceDocType, string> = { invoice: 'فاتورة', credit_note: 'إشعار دائن', debit_note: 'إشعار مدين' };
/**
 * Where a credit or debit note stands (the owner's walk, point 1): a draft waits for a Finance manager's approval from
 * the moment it is saved (Q7), then is approved or rejected; an approved draft is issued; a draft may be discarded.
 * `draft` in a filter means every draft.
 */
export const INVOICE_NOTE_STATES = ['awaiting', 'approved', 'rejected', 'issued', 'discarded'] as const;
export type InvoiceNoteState = (typeof INVOICE_NOTE_STATES)[number];
export const INVOICE_NOTE_STATE_AR: Record<InvoiceNoteState, string> = {
  awaiting: 'مسودة بانتظار الاعتماد',
  approved: 'مسودة معتمدة — بانتظار الإصدار',
  rejected: 'مسودة مرفوضة',
  issued: 'صادر',
  discarded: 'مستبعد',
};
export function invoiceNoteState(n: { status?: string | null; otherApproval?: { decision?: string | null } | null }): InvoiceNoteState {
  if (n.status === 'issued') return 'issued';
  if (n.status === 'discarded') return 'discarded';
  const d = n.otherApproval?.decision;
  return d === 'approved' ? 'approved' : d === 'rejected' ? 'rejected' : 'awaiting';
}
/** What an invoice is prepared from (Q3). «أخرى» needs a reason and the Finance manager's approval before issue. */
export const INVOICE_SOURCES = ['order', 'contract', 'scrap', 'initiative', 'other'] as const;
export type InvoiceSource = (typeof INVOICE_SOURCES)[number];
export const INVOICE_SOURCE_AR: Record<InvoiceSource, string> = { order: 'أمر بيع', contract: 'عقد', scrap: 'سكراب', initiative: 'إيراد مبادرة', other: 'أخرى' };

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'التاريخ بصيغة YYYY-MM-DD');
const text = (max: number) => z.string().trim().max(max);
/** A quantity in its unit; tons carry up to three decimals so a weighed kilogram is never rounded away. */
const quantity = z
  .number()
  .min(0)
  .refine((n) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6, 'الكمية بثلاث خانات عشرية على الأكثر');

/** One line of a draft [FIN §7 ب «الوصف، الكمية، سعر الوحدة»; DECISIONS §30 Q10 — the unit is required on every line]. */
export const invoiceDraftLineSchema = z
  .object({
    itemId: objectIdSchema.optional(),
    productCode: text(40).optional(),
    descriptionAr: text(300).min(1, 'الوصف مطلوب'),
    unit: z.enum(PRICE_UNITS, { errorMap: () => ({ message: 'الوحدة مطلوبة' }) }),
    quantity,
    unitPriceHalalas: z.number().int().min(0),
    vatRateBp: z.number().int().min(0).max(10_000).optional(),
    /** The operations job whose weights gave this quantity (F5 — the «جاهز للفوترة» join). */
    opsJobId: objectIdSchema.optional(),
  })
  .strict();
export type InvoiceDraftLine = z.infer<typeof invoiceDraftLineSchema>;

/** A draft prepared from its source [Q3]: the source decides the customer, the lines and what may still be invoiced. */
export const invoiceDraftInputSchema = z
  .object({
    source: z.enum(['order', 'contract', 'scrap', 'initiative', 'other']),
    salesOrderId: objectIdSchema.optional(),
    /** F7 [Q8]: a scrap request the cooperative sells, collected with its actual weight. */
    salesRequestId: objectIdSchema.optional(),
    contractId: objectIdSchema.optional(),
    periodFrom: dateOnly.optional(),
    periodTo: dateOnly.optional(),
    scheduleEntryIds: z.array(objectIdSchema).max(500).optional(),
    /** Use the weights Operations recorded for this job (an order's or a request's completed job). */
    opsJobId: objectIdSchema.optional(),
    /** An approved initiative revenue entry (Sustainability's record of the figure). */
    initiativeRevenueId: objectIdSchema.optional(),
    /** «أخرى»: whom the invoice is for, and why it has no source. */
    customerId: objectIdSchema.optional(),
    partyId: objectIdSchema.optional(),
    otherReason: text(500).optional(),
    kind: z.enum(INVOICE_KINDS).default('tax'),
    dueDate: dateOnly.optional(),
    supplyDate: dateOnly.optional(),
    lines: z.array(invoiceDraftLineSchema).min(1).max(200).optional(),
    notes: text(1000).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.source === 'order' && !v.salesOrderId) ctx.addIssue({ code: 'custom', path: ['salesOrderId'], message: 'حدّد أمر البيع' });
    if (v.source === 'contract' && !v.contractId) ctx.addIssue({ code: 'custom', path: ['contractId'], message: 'حدّد العقد' });
    if (v.source === 'contract' && !v.scheduleEntryIds?.length && !(v.periodFrom && v.periodTo)) ctx.addIssue({ code: 'custom', path: ['periodFrom'], message: 'حدّد الفترة أو المواعيد المنفَّذة المراد فوترتها' });
    if (v.periodFrom && v.periodTo && v.periodFrom > v.periodTo) ctx.addIssue({ code: 'custom', path: ['periodTo'], message: 'نهاية الفترة قبل بدايتها' });
    if (v.source === 'scrap' && !v.salesRequestId) ctx.addIssue({ code: 'custom', path: ['salesRequestId'], message: 'حدّد طلب السكراب' });
    if (v.source === 'initiative' && !v.initiativeRevenueId) ctx.addIssue({ code: 'custom', path: ['initiativeRevenueId'], message: 'حدّد إيراد المبادرة المعتمد' });
    if (v.source === 'other') {
      // A finished operations job names its customer through its Sales request.
      if (!v.customerId && !v.partyId && !v.opsJobId) ctx.addIssue({ code: 'custom', path: ['customerId'], message: 'حدّد العميل' });
      if (!v.otherReason || v.otherReason.length < 3) ctx.addIssue({ code: 'custom', path: ['otherReason'], message: 'اذكر سبب الفوترة دون مصدر' });
      // A finished operations job with no order or contract brings its weights as lines; otherwise Finance types them.
      if (!v.lines?.length && !v.opsJobId) ctx.addIssue({ code: 'custom', path: ['lines'], message: 'أدخل بنود الفاتورة' });
    }
  });
export type InvoiceDraftInput = z.infer<typeof invoiceDraftInputSchema>;

/** A draft is edited until it is issued; an issued invoice is never edited (Q2). */
export const invoiceDraftPatchSchema = z
  .object({
    kind: z.enum(INVOICE_KINDS).optional(),
    dueDate: dateOnly.nullable().optional(),
    supplyDate: dateOnly.nullable().optional(),
    lines: z.array(invoiceDraftLineSchema).min(1).max(200).optional(),
    notes: text(1000).optional(),
  })
  .strict();
export type InvoiceDraftPatch = z.infer<typeof invoiceDraftPatchSchema>;

/** Recording the invoice the program issued: its number, date-time and PDF (Q1, Q10). */
export const invoiceIssueSchema = z
  .object({
    externalNumber: text(60).min(1, 'رقم الفاتورة في البرنامج المحاسبي مطلوب'),
    issueDateTime: z.string().datetime({ offset: true }),
    dueDate: dateOnly,
    pdfAttachmentId: objectIdSchema.optional(),
    /** Required when the draft's total differs from what the source prefilled. */
    differenceReason: text(500).optional(),
  })
  .strict();
export type InvoiceIssueInput = z.infer<typeof invoiceIssueSchema>;
/** The program's PDF attached after issue, once (walk point 3; DECISIONS §30 Q1). */
export const invoicePdfAttachSchema = z.object({ pdfAttachmentId: objectIdSchema }).strict();
export const invoiceDiscardSchema = z.object({ reason: text(500).min(3, 'اذكر سبب الاستبعاد') }).strict();
/** «إرسال للعميل» — composed here, «مسوّدة لم تُرسل» with `mailto:` until confirmed (DECISIONS §20 Q5, §30 Q11). */
export const invoiceSendSchema = z.object({ to: z.array(emailSchema).min(1).max(10), note: text(1000).optional() }).strict();
export type InvoiceSendInput = z.infer<typeof invoiceSendSchema>;

/** «جاهز للفوترة» — a computed queue over the sources (Q3). */
export const INVOICE_READY_KINDS = ['order', 'contract', 'ops', 'scrap', 'initiative'] as const;
export type InvoiceReadyKind = (typeof INVOICE_READY_KINDS)[number];
export const INVOICE_READY_KIND_AR: Record<InvoiceReadyKind, string> = { order: 'أمر بيع بمتبقٍّ غير مفوتر', contract: 'مواعيد عقد منفَّذة غير مفوترة', ops: 'عملية تشغيلية منفذة بأوزان', scrap: 'سكراب مُباع استُلم بوزنه الفعلي', initiative: 'إيراد مبادرة معتمد بلا فاتورة' };
export const invoiceReadyQuerySchema = z.object({ kind: z.enum(INVOICE_READY_KINDS).optional(), q: text(120).optional() }).strict();

/**
 * The revenue side of «التقارير المالية» [FIN §9; DECISIONS §30 Q15 — F8], read through `finance.revenueReports`: Finance
 * and the executive every customer, the Sales manager the invoices their `finance.invoices` scope reaches; no other
 * department manager reads customer revenue. The invoice register of F5 keeps its own `finance.invoices` export.
 */
export const FIN_REVENUE_REPORTS = [
  { resource: 'fin.report.revenue', labelAr: 'تقرير الإيرادات' },
  { resource: 'fin.report.outgoing', labelAr: 'تقرير الفواتير الصادرة' },
  { resource: 'fin.report.collection', labelAr: 'تقرير التحصيل' },
  { resource: 'fin.report.customers', labelAr: 'تقرير العملاء' },
  { resource: 'fin.report.ageing', labelAr: 'تقرير أعمار الذمم' },
  { resource: 'fin.invoices.register', labelAr: 'سجل الفواتير الصادرة' },
] as const;
/** Both sides in the order of FIN §9's table (customers and ageing after the projects, the register last). */
export const FIN_ALL_REPORT_ORDER = [
  'fin.report.revenue',
  'fin.report.expenses',
  'fin.report.incoming',
  'fin.report.outgoing',
  'fin.report.payments',
  'fin.report.collection',
  'fin.report.vat',
  'fin.report.suppliers',
  'fin.report.departments',
  'fin.report.projects',
  'fin.report.customers',
  'fin.report.ageing',
  'fin.report.monthly',
  'fin.report.annual',
  'fin.invoices.register',
] as const;

/** «طلب فوترة» from Sales on its own order or contract: a notification and a mark, not a record (Q3). */
export const billingRequestSchema = z.object({ note: text(500).optional() }).strict();

/** «البيانات الرسمية للجمعية» — entered on screen by the Finance manager, empty until then, never in the repository (Q10). */
export const sellerProfileSchema = z
  .object({
    legalNameAr: text(200).optional(),
    legalNameEn: text(200).optional(),
    vatNumber: z.string().trim().regex(/^(3\d{13}3)?$/, 'الرقم الضريبي 15 رقماً يبدأ وينتهي بـ 3').optional(),
    crNumber: text(30).optional(),
    nationalAddress: text(300).optional(),
    phone: text(30).optional(),
    email: z.union([emailSchema, z.literal('')]).optional(),
    logoAttachmentId: objectIdSchema.optional(),
  })
  .strict();
export type SellerProfile = z.infer<typeof sellerProfileSchema>;


// ---- Collection (F6) ---------------------------------------------------------------------------------------------
/**
 * «سند قبض» `RCT-YYYY-#####` [FIN §7 أ «المبلغ المحصل»; DECISIONS §30 Q5]: money received from one customer, settled
 * against that customer's issued invoices — every halala allocated (no unallocated advance, «مؤقت»). A mistake is a
 * reversal row by another Finance user; a row is never edited.
 */
export const FIN_RECEIPT_KINDS = ['receipt', 'reversal'] as const;
export type FinReceiptKind = (typeof FIN_RECEIPT_KINDS)[number];
export const FIN_RECEIPT_KIND_AR: Record<FinReceiptKind, string> = { receipt: 'سند قبض', reversal: 'عكس سند قبض' };
/** What a receipt settles; F6 builds invoices, F7 adds debit notes, grants, donations and initiative revenue (Q9). */
export const FIN_RECEIPT_TARGETS = ['invoice', 'debit_note', 'grant', 'donation', 'initiative'] as const;
export type FinReceiptTarget = (typeof FIN_RECEIPT_TARGETS)[number];

export const finReceiptInputSchema = z
  .object({
    customerId: objectIdSchema,
    amountHalalas: z.number().int().min(1, 'المبلغ مطلوب'),
    receivedAt: dateOnly,
    method: z.enum(PAYMENT_METHODS),
    reference: text(80).optional(),
    proofAttachmentId: objectIdSchema.optional(),
    /** A label of `finance.payingAccounts` — never an IBAN (Q5). */
    accountCode: text(40).optional(),
    allocations: z
      .array(z.object({ invoiceId: objectIdSchema, amountHalalas: z.number().int().min(1) }).strict())
      .min(1, 'وزّع المبلغ على فاتورة واحدة على الأقل')
      .max(100),
    notes: text(500).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const sum = v.allocations.reduce((a, x) => a + x.amountHalalas, 0);
    if (sum !== v.amountHalalas) ctx.addIssue({ code: 'custom', path: ['allocations'], message: 'مجموع التوزيع لا يساوي مبلغ السند — يُوزَّع المبلغ كله على فواتير صادرة' });
    if (new Set(v.allocations.map((x) => x.invoiceId)).size !== v.allocations.length) ctx.addIssue({ code: 'custom', path: ['allocations'], message: 'الفاتورة مكررة في التوزيع' });
  });
export type FinReceiptInput = z.infer<typeof finReceiptInputSchema>;
export const finReceiptReverseSchema = z.object({ reason: text(500).min(3, 'اذكر سبب العكس') }).strict();
export const finReceiptListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    customerId: objectIdSchema.optional(),
    invoiceId: objectIdSchema.optional(),
    from: dateOnly.optional(),
    to: dateOnly.optional(),
    q: text(120).optional(),
  })
  .strict();
export type FinReceiptListQuery = z.infer<typeof finReceiptListQuerySchema>;

/** «كشف حساب عميل» [Q13] — a view over invoices and receipts, no record of its own. */
export const finStatementQuerySchema = z.object({ customerId: objectIdSchema, from: dateOnly.optional(), to: dateOnly.optional() }).strict();
export type FinStatementQuery = z.infer<typeof finStatementQuerySchema>;
export const finCustomerStatementSendSchema = z.object({ customerId: objectIdSchema, from: dateOnly.optional(), to: dateOnly.optional(), recipients: z.array(emailSchema).min(1).max(10), note: text(1000).optional() }).strict();
export type FinCustomerStatementSendInput = z.infer<typeof finCustomerStatementSendSchema>;
/** «أعمار الذمم» [Q13] — remaining amounts by days past due. */
export const FIN_AGEING_GROUPS = ['customer', 'owner', 'service'] as const;
export const finAgeingQuerySchema = z.object({ asOf: dateOnly.optional(), groupBy: z.enum(FIN_AGEING_GROUPS).default('customer') }).strict();
export type FinAgeingQuery = z.infer<typeof finAgeingQuerySchema>;

// ---- Notes and the other money (F7) ------------------------------------------------------------------------------
/**
 * «إشعار دائن» / «إشعار مدين» [FIN §7 ب «إصدار إشعارات دائنة ومدينة عند الحاجة وفق الصلاحيات والمتطلبات النظامية»;
 * DECISIONS §30 Q7]: the only correction of an issued invoice. Prepared here from the original, approved by a Finance
 * manager who did not prepare it, issued in the program and recorded with its number (`CRN-…` / `DBN-…`).
 */
export const INVOICE_NOTE_TYPES = ['credit_note', 'debit_note'] as const;
export type InvoiceNoteType = (typeof INVOICE_NOTE_TYPES)[number];
export const invoiceNoteInputSchema = z
  .object({
    docType: z.enum(INVOICE_NOTE_TYPES),
    /** One of `finance.creditNoteReasons` when the owner has filled it; free text while it is empty («مؤقت»). */
    reason: text(300).min(3, 'اذكر سبب الإشعار'),
    details: text(1000).optional(),
    /** Credit note: the original's lines by default (Finance edits quantities or prices); debit note: the lines to add. */
    lines: z.array(invoiceDraftLineSchema).min(1).max(200).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.docType === 'debit_note' && !v.lines?.length) ctx.addIssue({ code: 'custom', path: ['lines'], message: 'أدخل بنود الإشعار المدين' });
  });
export type InvoiceNoteInput = z.infer<typeof invoiceNoteInputSchema>;
/** A credit note above what remained left a customer credit: set it against another invoice of the same customer… */
export const creditApplySchema = z.object({ invoiceId: objectIdSchema, amountHalalas: z.number().int().min(1) }).strict();
export type CreditApplyInput = z.infer<typeof creditApplySchema>;
/** …or refund it through the payments ledger, approved and paid like any outgoing payment (Q7). */
export const creditRefundSchema = z.object({ amountHalalas: z.number().int().min(1), note: text(500).optional() }).strict();
export type CreditRefundInput = z.infer<typeof creditRefundSchema>;

/**
 * Money that is not an invoice's [DECISIONS §30 Q9]: a grant's receipts (awarded vs received), a donation (a named donor
 * or «متبرع غير مسمى», a purpose, an optional initiative), and initiative revenue that was not invoiced. Each is a row of
 * «سندات القبض»; the tax category of grants and donations is «مؤقت» until Finance confirms it.
 */
export const FIN_OTHER_RECEIPT_TARGETS = ['grant', 'donation', 'initiative'] as const;
export type FinOtherReceiptTarget = (typeof FIN_OTHER_RECEIPT_TARGETS)[number];
export const FIN_RECEIPT_TARGET_AR: Record<FinReceiptTarget, string> = { invoice: 'فاتورة', debit_note: 'إشعار مدين', grant: 'منحة', donation: 'تبرع', initiative: 'إيراد مبادرة' };
export const UNNAMED_DONOR_AR = 'متبرع غير مسمى';
export const finOtherReceiptInputSchema = z
  .object({
    target: z.enum(FIN_OTHER_RECEIPT_TARGETS),
    grantId: objectIdSchema.optional(),
    initiativeRevenueId: objectIdSchema.optional(),
    donorPartyId: objectIdSchema.optional(),
    donorName: text(200).optional(),
    purpose: text(300).optional(),
    initiativeId: objectIdSchema.optional(),
    amountHalalas: z.number().int().min(1, 'المبلغ مطلوب'),
    receivedAt: dateOnly,
    method: z.enum(PAYMENT_METHODS),
    reference: text(80).optional(),
    proofAttachmentId: objectIdSchema.optional(),
    accountCode: text(40).optional(),
    notes: text(500).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.target === 'grant' && !v.grantId) ctx.addIssue({ code: 'custom', path: ['grantId'], message: 'حدّد المنحة' });
    if (v.target === 'initiative' && !v.initiativeRevenueId) ctx.addIssue({ code: 'custom', path: ['initiativeRevenueId'], message: 'حدّد إيراد المبادرة' });
    if (v.target === 'donation' && (!v.purpose || v.purpose.length < 3)) ctx.addIssue({ code: 'custom', path: ['purpose'], message: 'اذكر الغرض من التبرع' });
  });
export type FinOtherReceiptInput = z.infer<typeof finOtherReceiptInputSchema>;

/** «الإيرادات» [FIN §7 أ] — one register over invoices, notes and the other money; nothing typed twice. */
export const FIN_REVENUE_KINDS = ['invoice', 'credit_note', 'debit_note', 'grant', 'donation', 'initiative'] as const;
export type FinRevenueKind = (typeof FIN_REVENUE_KINDS)[number];
export const FIN_REVENUE_KIND_AR: Record<FinRevenueKind, string> = { invoice: 'فاتورة', credit_note: 'إشعار دائن', debit_note: 'إشعار مدين', grant: 'منحة', donation: 'تبرع', initiative: 'إيراد مبادرة بلا فاتورة' };
export const finRevenueQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(500).default(100),
    kind: z.enum(FIN_REVENUE_KINDS).optional(),
    customerId: objectIdSchema.optional(),
    from: dateOnly.optional(),
    to: dateOnly.optional(),
    q: text(120).optional(),
    /** The dashboard's two lines (F8): invoices and notes, or the money that came without an invoice. */
    side: z.enum(['invoiced', 'other']).optional(),
  })
  .strict();
export type FinRevenueQuery = z.infer<typeof finRevenueQuerySchema>;

