import { z } from 'zod';
import { isoDateSchema, objectIdSchema, paginationSchema, zodMessages } from './common';
import type { FinRequestState } from './finance';

/**
 * Procurement P4 [PRC §6, §10.5; FIN §3, §11, §13; DECISIONS §31 Q13–Q16, Q24]: the supplier invoice raised to Finance
 * from a purchase order. It **is** a FIN §3 request (`FRQ-…`, «فاتورة مورد») carrying the order's reference; Procurement
 * shows PRC §6's five words for Finance's states; the match of order, receipts and invoices; «دفعة مقدمة للمورد»; the
 * supplier evaluation (computed facts plus an optional rating — no score, ranking or block).
 */
const text = (max: number) => z.string().trim().max(max, `النص لا يتجاوز ${max} حرف`);
const halalas = z.number(zodMessages(undefined, 'المبلغ رقم')).int('المبلغ بالهللات عدد صحيح').min(0, 'المبلغ لا يكون سالباً').max(1_000_000_000_000, 'المبلغ كبير جداً');

// ---- PRC §6 «حالة المعاملة» over Finance's FIN §5 states (plan §4.3; DECISIONS §25 Q3) ---------------------------
export const PRC_INVOICE_STATES = ['new', 'under_review', 'approved', 'rejected', 'paid', 'needs_completion', 'cancelled'] as const;
export type PrcInvoiceState = (typeof PRC_INVOICE_STATES)[number];
/** The five words of PRC §6; «يحتاج استكمال» and «ملغي» are shown as Finance names them. */
export const PRC_INVOICE_STATE_AR: Record<PrcInvoiceState, string> = {
  new: 'جديدة',
  under_review: 'بانتظار المراجعة',
  approved: 'معتمدة',
  rejected: 'مرفوضة',
  paid: 'تم الصرف',
  needs_completion: 'يحتاج استكمال',
  cancelled: 'ملغي',
};
export const PRC_INVOICE_OF_FIN: Record<FinRequestState, PrcInvoiceState> = {
  draft: 'new',
  sent: 'under_review',
  under_review: 'under_review',
  awaiting_approval: 'under_review',
  needs_completion: 'needs_completion',
  approved: 'approved',
  awaiting_payment: 'approved',
  rejected: 'rejected',
  paid: 'paid',
  closed: 'paid',
  cancelled: 'cancelled',
};
/** «صفحة رفع الفواتير والمستندات للمالية» [PRC §10.5]: orders to invoice, then the invoices by PRC §6 state. */
export const PRC_INVOICE_VIEWS = ['to_invoice', 'new', 'under_review', 'needs_completion', 'approved', 'rejected', 'paid', 'sent'] as const;
export type PrcInvoiceView = (typeof PRC_INVOICE_VIEWS)[number];
export const PRC_INVOICE_VIEW_AR: Record<PrcInvoiceView, string> = {
  to_invoice: 'استلام بلا فاتورة',
  new: 'جديدة',
  under_review: 'بانتظار المراجعة',
  needs_completion: 'يحتاج استكمال',
  approved: 'معتمدة',
  rejected: 'مرفوضة',
  paid: 'تم الصرف',
  // P5: everything that reached Finance — «الفواتير المرفوعة للمالية» opens it.
  sent: 'كل المرفوعة للمالية',
};
export const prcInvoiceListQuerySchema = paginationSchema.extend({
  view: z.enum(PRC_INVOICE_VIEWS).default('to_invoice'),
  q: text(100).optional(),
});
export type PrcInvoiceListQuery = z.infer<typeof prcInvoiceListQuerySchema>;

/** The match result (plan §7.5): «مطابق» or «غير مطابق» with each difference named. */
/**
 * The match's four words (the owner's walk 2026-12-06, point 1): «مطابق للمستلم — أمر الشراء مفتوح» when the invoices
 * equal what was accepted on an order still partly received — no reason asked; «غير مطابق» (a reason required) when
 * invoices exceed the accepted value, prices differ from the order, or returned quantities are invoiced.
 */
export const PRC_MATCH_AR = { matched: 'مطابق', matched_open: 'مطابق للمستلم — أمر الشراء مفتوح', unmatched: 'غير مطابق', none: 'لا فاتورة على الأمر بعد' } as const;
export type PrcMatchState = keyof typeof PRC_MATCH_AR;
export const PRC_ADVANCE_AR = 'دفعة مقدمة للمورد';

/**
 * «رفع الفاتورة للمالية» [PRC §6 البيانات]: «رقم طلب الشراء» and «اسم المورد» come from the order; «رقم الفاتورة»,
 * «قيمة الفاتورة», «تاريخ الفاتورة», «فاتورة المورد» (the file), «محضر الاستلام» (the receipts it covers, chosen from
 * the order — none for an advance) and «ملاحظات المشتريات». An invoice that does not match needs Procurement's reason.
 */
export const prcInvoiceInputSchema = z
  .object({
    supplierInvoiceNumber: text(60).min(1, 'رقم الفاتورة مطلوب'),
    invoiceDate: isoDateSchema,
    dueDate: isoDateSchema,
    netHalalas: halalas,
    vatRateBp: z.number(zodMessages(undefined, 'نسبة الضريبة رقم')).int('نسبة الضريبة غير صالحة').min(0, 'نسبة الضريبة لا تكون سالبة').max(10_000, 'نسبة الضريبة لا تتجاوز 100٪'),
    vatHalalas: halalas,
    totalHalalas: halalas.refine((v) => v > 0, 'قيمة الفاتورة مطلوبة'),
    invoiceAttachmentId: objectIdSchema,
    receiptIds: z.array(objectIdSchema).max(100).default([]),
    notes: text(2000).optional(),
    unmatchedReason: text(1000).optional(),
    duplicateConfirmReason: text(500).optional(),
  })
  .strict()
  .refine((v) => v.netHalalas + v.vatHalalas === v.totalHalalas, { message: 'الإجمالي لا يساوي المبلغ قبل الضريبة زائد الضريبة', path: ['totalHalalas'] })
  .refine((v) => v.dueDate >= v.invoiceDate, { message: 'تاريخ الاستحقاق قبل تاريخ الفاتورة', path: ['dueDate'] });
export type PrcInvoiceInput = z.infer<typeof prcInvoiceInputSchema>;

/** Link a request a department already raised («فاتورة مورد») to its order — same supplier only; no amount is copied. */
export const prcInvoiceLinkSchema = z
  .object({ requestNumber: text(30).min(1, 'رقم الطلب المالي مطلوب'), receiptIds: z.array(objectIdSchema).max(100).default([]), unmatchedReason: text(1000).optional() })
  .strict();
export type PrcInvoiceLinkInput = z.infer<typeof prcInvoiceLinkSchema>;

/** «إرسال للمالية» — the Procurement manager's step; Finance's own answers (same amount, cut-off) come back as 409. */
export const prcInvoiceSendSchema = z
  .object({ unmatchedReason: text(1000).optional(), duplicateConfirmReason: text(500).optional(), lateReason: text(500).optional(), note: text(1000).optional() })
  .strict();
export type PrcInvoiceSendInput = z.infer<typeof prcInvoiceSendSchema>;

// ---- Supplier evaluation (Q16) ---------------------------------------------------------------------------------
/** «الالتزام بالموعد، الجودة والمطابقة، السعر، التجاوب» — «مؤقت حتى اعتماد المالك». */
export const DEFAULT_PRC_EVALUATION_CRITERIA = ['الالتزام بالموعد', 'الجودة والمطابقة', 'السعر', 'التجاوب'];
export const prcEvaluationInputSchema = z
  .object({
    ratings: z
      .array(z.object({ criterion: text(80).min(1, 'اسم المعيار مطلوب'), score: z.number().int().min(1, 'التقييم من 1 إلى 5').max(5, 'التقييم من 1 إلى 5') }).strict())
      .min(1, 'قيّم معياراً واحداً على الأقل')
      .max(20),
    note: text(1000).optional(),
    /** «توصية بإيقاف التعامل»: a notice to the Finance manager, who owns the party's status. */
    recommendStop: z.boolean().default(false),
    stopReason: text(1000).optional(),
  })
  .strict()
  .refine((v) => !v.recommendStop || !!v.stopReason?.trim(), { message: 'اذكر سبب التوصية بإيقاف التعامل', path: ['stopReason'] });
export type PrcEvaluationInput = z.infer<typeof prcEvaluationInputSchema>;
