import { z } from 'zod';
import { calendarDaySchema, emailSchema, isoDateSchema, objectIdSchema, paginationSchema, phoneSchema, partialAr } from './common';

/**
 * Finance, phase 1 [FIN §3–§6, §8, §12, §13; DECISIONS §29]. Money is integer halalas; a VAT rate is basis points
 * (1500 = 15%). Lists the spec names are editable settings seeded with the spec's own words; every value the owner has
 * not given yet is an empty setting, and nothing is flagged or late on an empty rule.
 */

// ---- The department request [FIN §3, §5] ---------------------------------------------------------------
/** FIN §5, verbatim and in the spec's order; «ملغي» is the one added state (DECISIONS §29 Q23). */
export const FIN_REQUEST_STATES = ['draft', 'sent', 'under_review', 'needs_completion', 'awaiting_approval', 'approved', 'rejected', 'awaiting_payment', 'paid', 'closed', 'cancelled'] as const;
export type FinRequestState = (typeof FIN_REQUEST_STATES)[number];
export const FIN_REQUEST_STATE_AR: Record<FinRequestState, string> = {
  draft: 'مسودة',
  sent: 'مرسل للمالية',
  under_review: 'تحت المراجعة',
  needs_completion: 'يحتاج استكمال',
  awaiting_approval: 'بانتظار الاعتماد',
  approved: 'معتمد',
  rejected: 'مرفوض',
  awaiting_payment: 'بانتظار السداد',
  paid: 'مدفوع',
  closed: 'مغلق',
  cancelled: 'ملغي',
};
/** A request that still holds its supplier invoice number (the duplicate block) and counts in a statement. */
export const FIN_REQUEST_LIVE_STATES: FinRequestState[] = ['sent', 'under_review', 'needs_completion', 'awaiting_approval', 'approved', 'awaiting_payment', 'paid', 'closed'];
/** Before the decision: the sender may still withdraw (Q23). */
export const FIN_REQUEST_WITHDRAWABLE_STATES: FinRequestState[] = ['sent', 'under_review', 'needs_completion'];

/** «الأولوية» [FIN §3]. */
export const FIN_PRIORITIES = ['normal', 'urgent', 'very_urgent'] as const;
export type FinPriority = (typeof FIN_PRIORITIES)[number];
export const FIN_PRIORITY_AR: Record<FinPriority, string> = { normal: 'عادي', urgent: 'عاجل', very_urgent: 'عاجل جداً' };

/** «المرفقات: الفاتورة، عرض السعر، أمر الشراء، محضر الاستلام أو أي مستند مؤيد» [FIN §3]. */
export const FIN_ATTACHMENT_KINDS = ['invoice', 'quote', 'purchase_order', 'receipt_report', 'other'] as const;
export type FinAttachmentKind = (typeof FIN_ATTACHMENT_KINDS)[number];
export const FIN_ATTACHMENT_KIND_AR: Record<FinAttachmentKind, string> = { invoice: 'الفاتورة', quote: 'عرض السعر', purchase_order: 'أمر الشراء', receipt_report: 'محضر الاستلام', other: 'مستند مؤيد' };

/** Who a request type pays (Q13): a supplier of the party master, or an employee («عهدة», «تعويض»). */
export const FIN_PAYEE_KINDS = ['supplier', 'employee'] as const;
export type FinPayeeKind = (typeof FIN_PAYEE_KINDS)[number];

const code = z.string().trim().regex(/^[a-z][a-z0-9_]{1,39}$/, 'الرمز بحروف لاتينية صغيرة وأرقام وشرطة سفلية');
const name = z.string().trim().min(1, 'الاسم مطلوب').max(80);
const uniqueCodes = (rows: { code: string }[]) => new Set(rows.map((r) => r.code)).size === rows.length;

/** «نوع الطلب» [FIN §3] — the spec's six, editable (Q7). `invoiceRequired`: supplier, invoice number, date and file are asked for. */
export const finRequestTypeSchema = z.object({ code, nameAr: name, payeeKind: z.enum(FIN_PAYEE_KINDS).default('supplier'), invoiceRequired: z.boolean().default(false), active: z.boolean().default(true) });
export type FinRequestType = z.infer<typeof finRequestTypeSchema>;
export const finRequestTypesSchema = z.array(finRequestTypeSchema).min(1).max(40).refine(uniqueCodes, 'رمز مكرر');
export const DEFAULT_FIN_REQUEST_TYPES: FinRequestType[] = [
  { code: 'supplier_invoice', nameAr: 'فاتورة مورد', payeeKind: 'supplier', invoiceRequired: true, active: true },
  { code: 'operating_expense', nameAr: 'مصروف تشغيلي', payeeKind: 'supplier', invoiceRequired: true, active: true },
  { code: 'custody', nameAr: 'عهدة', payeeKind: 'employee', invoiceRequired: false, active: true },
  { code: 'reimbursement', nameAr: 'تعويض', payeeKind: 'employee', invoiceRequired: false, active: true },
  { code: 'subscription', nameAr: 'اشتراك', payeeKind: 'supplier', invoiceRequired: true, active: true },
  { code: 'other', nameAr: 'أخرى', payeeKind: 'supplier', invoiceRequired: false, active: true },
];
/** The request type whose payment is a custody handed to an employee, not yet an expense (Q13). */
export const FIN_CUSTODY_TYPE = 'custody';

/** «نوع المصروف» [FIN §6 أ] — the spec's six, editable; the external account code stays empty until the owner's program is named (Q1). */
export const finExpenseTypeSchema = z.object({ code, nameAr: name, externalCode: z.string().trim().max(40).default(''), active: z.boolean().default(true) });
export type FinExpenseType = z.infer<typeof finExpenseTypeSchema>;
export const finExpenseTypesSchema = z.array(finExpenseTypeSchema).min(1).max(60).refine(uniqueCodes, 'رمز مكرر');
export const DEFAULT_FIN_EXPENSE_TYPES: FinExpenseType[] = [
  { code: 'operational', nameAr: 'تشغيلي', externalCode: '', active: true },
  { code: 'administrative', nameAr: 'إداري', externalCode: '', active: true },
  { code: 'marketing', nameAr: 'تسويقي', externalCode: '', active: true },
  { code: 'maintenance', nameAr: 'صيانة', externalCode: '', active: true },
  { code: 'salaries', nameAr: 'رواتب', externalCode: '', active: true },
  { code: 'other', nameAr: 'أخرى', externalCode: '', active: true },
];

/** Tax categories of a supplier invoice line — the four of the e-invoicing standard, provisional until Finance confirms (Q6). */
export const finTaxCategorySchema = z.object({ code, nameAr: name, rateBp: z.number().int().min(0).max(10_000), standardCode: z.string().trim().max(4).default(''), active: z.boolean().default(true) });
export type FinTaxCategory = z.infer<typeof finTaxCategorySchema>;
export const finTaxCategoriesSchema = z.array(finTaxCategorySchema).min(1).max(12).refine(uniqueCodes, 'رمز مكرر');
export const DEFAULT_FIN_TAX_CATEGORIES: FinTaxCategory[] = [
  { code: 'standard', nameAr: 'خاضع للنسبة الأساسية', rateBp: 1500, standardCode: 'S', active: true },
  { code: 'zero_rated', nameAr: 'خاضع لنسبة الصفر', rateBp: 0, standardCode: 'Z', active: true },
  { code: 'exempt', nameAr: 'معفى', rateBp: 0, standardCode: 'E', active: true },
  { code: 'out_of_scope', nameAr: 'خارج نطاق الضريبة', rateBp: 0, standardCode: 'O', active: true },
];

/** Paying accounts by label only — no IBAN of the cooperative is stored (Q8). */
export const finPayingAccountsSchema = z.array(z.object({ code, labelAr: name, active: z.boolean().default(true) })).max(20).refine(uniqueCodes, 'رمز مكرر');
export type FinPayingAccount = z.infer<typeof finPayingAccountsSchema>[number];

/**
 * The financial authority matrix [FIN §12; Q3]: rows read in order; the first row whose kinds match (empty = every kind)
 * and whose ceiling covers the total with VAT (null = no ceiling) names the approving role. Ships empty.
 */
export const FIN_APPROVER_ROLES = ['finance_manager', 'executive'] as const;
export type FinApproverRole = (typeof FIN_APPROVER_ROLES)[number];
export const FIN_APPROVER_ROLE_AR: Record<FinApproverRole, string> = { finance_manager: 'مدير المالية', executive: 'الإدارة التنفيذية' };
export const FIN_SOURCE_TYPES = ['fin_request', 'mkt_expense', 'mkt_ticket', 'sales_request', 'hr_payroll_run', 'hr_settlement', 'hr_advance', 'customer_refund', 'prc_request'] as const;
export type FinSourceType = (typeof FIN_SOURCE_TYPES)[number];
export const FIN_SOURCE_TYPE_AR: Record<FinSourceType, string> = {
  fin_request: 'طلب مالي من قسم',
  mkt_expense: 'مصروف تسويقي',
  mkt_ticket: 'تذكرة مشتريات تسويقية',
  sales_request: 'طلب مبيعات',
  hr_payroll_run: 'مسير رواتب',
  hr_settlement: 'مخالصة نهائية',
  hr_advance: 'سلفة موظف',
  customer_refund: 'رد مبلغ لعميل',
  prc_request: 'طلب شراء',
};
export const finAuthorityMatrixSchema = z
  .array(z.object({ kinds: z.array(z.enum(FIN_SOURCE_TYPES)).max(FIN_SOURCE_TYPES.length).default([]), ceilingHalalas: z.number().int().positive().nullable(), role: z.enum(FIN_APPROVER_ROLES) }))
  .max(40);
export type FinAuthorityRow = z.infer<typeof finAuthorityMatrixSchema>[number];

/** Segregation of duties switches (Q4, rule a): the fixed rules live in the service; this one waits for the owner's head-count. */
/** `issuerMayCollect` (phase 2, F6 — DECISIONS §30 Q6): the one who recorded an invoice may record its receipts; absent = on. */
export const finSodSchema = z.object({ reviewerMayPay: z.boolean(), issuerMayCollect: z.boolean().optional() }).strict();
export type FinSod = z.infer<typeof finSodSchema>;

/** «فترة التقرير» [FIN §4 ب]. */
export const FIN_STATEMENT_PERIODS = ['weekly', 'monthly'] as const;
export type FinStatementPeriod = (typeof FIN_STATEMENT_PERIODS)[number];
export const FIN_STATEMENT_PERIOD_AR: Record<FinStatementPeriod, string> = { weekly: 'أسبوعي', monthly: 'شهري' };
/** «حالة الإرسال» [FIN §4 ب], verbatim. */
export const FIN_STATEMENT_STATES = ['draft', 'sent', 'under_review', 'completed'] as const;
export type FinStatementState = (typeof FIN_STATEMENT_STATES)[number];
export const FIN_STATEMENT_STATE_AR: Record<FinStatementState, string> = { draft: 'مسودة', sent: 'مرسل', under_review: 'تحت المراجعة', completed: 'مكتمل' };
/** Which departments owe a statement and how often: department code → period. Empty until the owner decides (Q11). */
export const finStatementPeriodsSchema = z.record(z.string().regex(/^[a-z_]{2,20}$/), z.enum(FIN_STATEMENT_PERIODS));

/** Settings a Finance manager edits, and the ones only the executive edits (Q3: the matrix and the limits). */
export const FIN_MANAGER_SETTING_KEYS = ['finance.requestTypes', 'finance.expenseTypes', 'finance.taxCategories', 'finance.payingAccounts', 'finance.statementPeriods', 'finance.monthlyCutoffDay', 'finance.dueAlertDaysBefore', 'finance.reviewSlaBusinessDays', 'finance.duplicateWarnDays', 'finance.archiveRetentionYears', 'finance.sellerProfile', 'finance.defaultPaymentTermsDays', 'finance.receiptProofRequired', 'finance.receivableAlertDays', 'finance.ageingBucketsDays', 'finance.creditNoteReasons'] as const;
export const FIN_EXECUTIVE_SETTING_KEYS = ['finance.authorityMatrix', 'finance.sod', 'finance.custodyCeilingHalalas', 'finance.custodySettleWithinDays', 'finance.invoicePdfRequired'] as const;
export const setFinSettingSchema = z.object({ value: z.unknown().optional() }).strict();

/** «المشروع أو العقد» [FIN §3]: a link to a record of another module, named by its number — never a copy (Q7). */
export const FIN_PROJECT_REF_TYPES = ['sales_contract', 'marketing_project', 'marketing_campaign', 'sustainability_initiative', 'sustainability_partnership', 'sustainability_grant', 'sustainability_volunteering', 'it_contract', 'it_subscription', 'it_project', 'bd_project'] as const;
export type FinProjectRefType = (typeof FIN_PROJECT_REF_TYPES)[number];
export const FIN_PROJECT_REF_TYPE_AR: Record<FinProjectRefType, string> = {
  sales_contract: 'عقد مبيعات',
  marketing_project: 'مشروع تسويقي',
  marketing_campaign: 'حملة تسويقية',
  sustainability_initiative: 'مبادرة',
  sustainability_partnership: 'شراكة',
  sustainability_grant: 'منحة',
  sustainability_volunteering: 'فرصة تطوعية',
  // IT it3 [FIN §11 «التقنية: الاشتراكات، الأجهزة، الصيانة، عقود الموردين»; DECISIONS §32 Q9, Q21]
  it_contract: 'عقد تقني',
  it_subscription: 'اشتراك تقني',
  it_project: 'مشروع تقني',
  // Business Development b3 [BD §4 «الميزانية — التكلفة المعتمدة»; DECISIONS §35 Q14; port P7]: the approved cost and the
  // spending of a development project are Finance's requests linked to it.
  bd_project: 'مشروع تطويري',
};

// ---- Inputs --------------------------------------------------------------------------------------------
const halalas = z.number().int('المبلغ بالهللات عدد صحيح').min(0).max(1_000_000_000_000);
const text = (max: number) => z.string().trim().max(max);
export const finAttachmentSchema = z.object({ attachmentId: objectIdSchema, kind: z.enum(FIN_ATTACHMENT_KINDS) });
/** «اسم المورد»: a supplier of the party master, or a proposed one Finance will add (Q9). */
export const finSupplierInputSchema = z
  .object({
    partyId: objectIdSchema.optional(),
    proposed: z
      .object({
        name: text(160).min(2, 'اسم المورد مطلوب'),
        vatNumber: z.string().trim().regex(/^3\d{14}$/, 'الرقم الضريبي 15 رقمًا يبدأ بـ 3').optional(),
        crNumber: z.string().trim().regex(/^\d{10}$/, 'رقم السجل التجاري 10 أرقام').optional(),
      })
      .optional(),
  })
  .refine((s) => !(s.partyId && s.proposed), 'اختر مورداً مسجلاً أو اكتب مورداً مقترحاً، لا كليهما');

/**
 * «طلب مالي جديد» [FIN §3]. Every field is optional while the request is a draft («مسودة»); sending checks what the
 * request type needs. The figures are «حسب الفاتورة» — what the department reads on the invoice (Q6); Finance enters
 * its own verified figures at review.
 */
export const finRequestInputSchema = z
  .object({
    departmentId: objectIdSchema.optional(),
    typeCode: code.optional(),
    supplier: finSupplierInputSchema.nullable().optional(),
    payeeEmployeeId: objectIdSchema.nullable().optional(),
    supplierInvoiceNumber: text(60).optional(),
    invoiceDate: isoDateSchema.nullable().optional(),
    dueDate: isoDateSchema.nullable().optional(),
    description: text(2000).optional(),
    netHalalas: halalas.nullable().optional(),
    vatRateBp: z.number().int().min(0).max(10_000).nullable().optional(),
    vatHalalas: halalas.nullable().optional(),
    totalHalalas: halalas.nullable().optional(),
    /** `id` is the record's id or its number, as the manager reads it. */
    projectRef: z.object({ type: z.enum(FIN_PROJECT_REF_TYPES), id: z.string().trim().min(1).max(40) }).nullable().optional(),
    costCentreId: objectIdSchema.nullable().optional(),
    attachments: z.array(finAttachmentSchema).max(40).optional(),
    priority: z.enum(FIN_PRIORITIES).optional(),
    notes: text(2000).optional(),
    /** F3 «تُسدَّد من العهدة» (Q13): the open custody of the department this invoice was paid from. */
    custodyId: objectIdSchema.nullable().optional(),
  })
  .strict();
export type FinRequestInput = z.infer<typeof finRequestInputSchema>;

/** Sending, withdrawing and (from F2 on) the Finance steps: one endpoint, the workflow decides who may. */
export const FIN_REQUEST_ACTIONS = ['send', 'withdraw'] as const;
export const finRequestActionSchema = z
  .object({
    action: z.string().trim().min(1).max(40),
    reason: text(1000).optional(),
    note: text(1000).optional(),
    /** The warning «نفس المورد ونفس المبلغ» was read: the sender says why this is not a duplicate [FIN §13]. */
    duplicateConfirmReason: text(500).optional(),
    /** The cut-off day has passed (Q12): why the invoice is late. Asked for only when a cut-off day is set. */
    lateReason: text(500).optional(),
  })
  .strict();
export type FinRequestActionInput = z.infer<typeof finRequestActionSchema>;

export const FIN_REQUEST_VIEWS = ['mine', 'department', 'all'] as const;
export const finRequestListQuerySchema = paginationSchema.extend({
  view: z.enum(FIN_REQUEST_VIEWS).optional(),
  state: z.enum(FIN_REQUEST_STATES).optional(),
  departmentId: objectIdSchema.optional(),
  typeCode: code.optional(),
  priority: z.enum(FIN_PRIORITIES).optional(),
  statementId: objectIdSchema.optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  /** «بحث برقم الفاتورة أو المورد أو العميل أو القسم» [FIN §13] — request number, invoice number, supplier name. */
  q: text(120).optional(),
  /** The requests of one supplier, for the party's page (Finance and the executive). */
  partyId: objectIdSchema.optional(),
});
export type FinRequestListQuery = z.infer<typeof finRequestListQuerySchema>;

/** «إرسال كشف فواتير مجمع» [FIN §4 ب]: the period is named by any day inside it; count and total are computed. */
export const finStatementInputSchema = z
  .object({ departmentId: objectIdSchema.optional(), periodType: z.enum(FIN_STATEMENT_PERIODS), date: isoDateSchema, fileAttachmentId: objectIdSchema.nullable().optional(), notes: text(1000).optional() })
  .strict();
export type FinStatementInput = z.infer<typeof finStatementInputSchema>;
export const finStatementPatchSchema = z.object({ fileAttachmentId: objectIdSchema.nullable().optional(), notes: text(1000).optional() }).strict();
export const finStatementSendSchema = z.object({ declaredEmpty: z.boolean().optional(), duplicateConfirmReason: text(500).optional(), lateReason: text(500).optional() }).strict();
export const finStatementListQuerySchema = paginationSchema.extend({ departmentId: objectIdSchema.optional(), state: z.enum(FIN_STATEMENT_STATES).optional(), periodType: z.enum(FIN_STATEMENT_PERIODS).optional() });

/** «الموظف المفوض» [FIN §12; Q5]: named by the department manager from the department's own people. */
export const finDelegateInputSchema = z.object({ departmentId: objectIdSchema.optional(), userId: objectIdSchema, until: isoDateSchema.nullable().optional() }).strict();
export type FinDelegateInput = z.infer<typeof finDelegateInputSchema>;

/** Cost centres [FIN §3 «مركز التكلفة»; Q7] — a Finance list, seeded with one centre per department. */
export const finCostCentreInputSchema = z
  .object({ code: z.string().trim().min(1).max(30), nameAr: name, departmentId: objectIdSchema.nullable().optional(), externalCode: z.string().trim().max(40).optional(), active: z.boolean().optional() })
  .strict();
export type FinCostCentreInput = z.infer<typeof finCostCentreInputSchema>;

// ---- The party master, Finance side [FIN §8; Q9] --------------------------------------------------------
export const PARTY_ROLE_CODES = ['customer', 'supplier', 'partner'] as const;
export type PartyRoleCode = (typeof PARTY_ROLE_CODES)[number];
export const PARTY_ROLE_AR: Record<PartyRoleCode, string> = { customer: 'عميل', supplier: 'مورد', partner: 'شريك' };
export const PARTY_STATUS_AR = { active: 'نشطة', inactive: 'غير نشطة' } as const;
/** «المستندات: السجل التجاري، شهادة الضريبة، الآيبان وغيرها» [FIN §8]. */
export const PARTY_DOCUMENT_TYPES = ['cr', 'vat_certificate', 'iban_letter', 'other'] as const;
export type PartyDocumentType = (typeof PARTY_DOCUMENT_TYPES)[number];
export const PARTY_DOCUMENT_TYPE_AR: Record<PartyDocumentType, string> = { cr: 'السجل التجاري', vat_certificate: 'شهادة الضريبة', iban_letter: 'شهادة الآيبان', other: 'مستند آخر' };

const partyFields = {
  legalNameAr: text(160).min(2, 'اسم الجهة مطلوب'),
  legalNameEn: text(160).optional(),
  roles: z.array(z.enum(PARTY_ROLE_CODES)).min(1, 'نوع الجهة مطلوب').max(3),
  crNumber: z.string().trim().regex(/^\d{10}$/, 'رقم السجل التجاري 10 أرقام').nullable().optional(),
  unifiedNumber: z.string().trim().regex(/^7\d{9}$/, 'الرقم الموحد يبدأ بـ 7 ويتكون من 10 أرقام').nullable().optional(),
  vatNumber: z.string().trim().regex(/^3\d{14}$/, 'الرقم الضريبي 15 رقمًا يبدأ بـ 3').nullable().optional(),
  nationalAddress: text(300).optional(),
  email: emailSchema.nullable().optional(),
  phone: phoneSchema.nullable().optional(),
  notes: text(2000).optional(),
};
/** `confirmSameName`: the «تحذير تشابه الاسم» was read — another party carries the same name and this is a different one. */
export const partyCreateSchema = z.object({ ...partyFields, confirmSameName: z.boolean().optional() }).strict();
export type PartyCreateInput = z.infer<typeof partyCreateSchema>;
export const partyUpdateSchema = z.object(partyFields).apply(partialAr).strict();
export type PartyUpdateInput = z.infer<typeof partyUpdateSchema>;
export const partyStatusSchema = z.object({ status: z.enum(['active', 'inactive']), reason: text(500).optional() }).strict();
/** A bank-data change is proposed by one Finance user and approved by another (Q9; segregation rule 5). */
export const partyBankChangeSchema = z
  .object({
    bankName: text(120).min(2, 'اسم البنك مطلوب'),
    accountName: text(160).min(2, 'اسم صاحب الحساب مطلوب'),
    iban: z
      .string()
      .transform((v) => v.replace(/\s+/g, '').toUpperCase())
      .pipe(z.string().regex(/^SA\d{22}$/, 'آيبان سعودي غير صالح')),
    proofAttachmentId: objectIdSchema,
    note: text(500).optional(),
  })
  .strict();
export type PartyBankChangeInput = z.infer<typeof partyBankChangeSchema>;
export const partyBankDecisionSchema = z.object({ decision: z.enum(['approve', 'reject']), reason: text(500).optional() }).strict();
export const PARTY_BANK_CHANGE_STATES = ['pending', 'approved', 'rejected'] as const;
export const PARTY_BANK_CHANGE_STATE_AR: Record<(typeof PARTY_BANK_CHANGE_STATES)[number], string> = { pending: 'بانتظار الاعتماد', approved: 'معتمد', rejected: 'مرفوض' };

// ---- F2: Finance's file over any source, review and approval [FIN §5, §11, §12, §15 steps 3–7] -----------
/** `payable`: Finance approves and pays it; `approval_only`: Finance approves and the money moves elsewhere (Q2). */
export const FIN_CASE_KINDS = ['payable', 'approval_only'] as const;
export type FinCaseKind = (typeof FIN_CASE_KINDS)[number];
export const FIN_CASE_KIND_AR: Record<FinCaseKind, string> = { payable: 'اعتماد وسداد', approval_only: 'اعتماد فقط' };

/** What the reviewer is told about a file; computed by the server, never typed. */
export const FIN_CASE_FLAGS = ['authority_unset', 'supplier_proposed', 'figures_differ', 'vat_on_unregistered_supplier', 'after_cutoff', 'duplicate_amount', 'review_late', 'from_custody', 'no_purchase_order', 'purchase_unmatched', 'supplier_advance'] as const;
export type FinCaseFlag = (typeof FIN_CASE_FLAGS)[number];
export const FIN_CASE_FLAG_AR: Record<FinCaseFlag, string> = {
  authority_unset: 'حدود الاعتماد غير محددة',
  supplier_proposed: 'مورد غير مسجل',
  figures_differ: 'أرقام المالية تختلف عن أرقام القسم',
  vat_on_unregistered_supplier: 'ضريبة على فاتورة مورد غير مسجل ضريبياً',
  after_cutoff: 'بعد موعد الإغلاق',
  duplicate_amount: 'المورد نفسه والمبلغ نفسه',
  review_late: 'تجاوز مدة المراجعة',
  from_custody: 'تُسدَّد من العهدة',
  // Procurement P4 [PRC §6; DECISIONS §31 Q13, Q24]
  no_purchase_order: 'بدون أمر شراء',
  purchase_unmatched: 'غير مطابق لأمر الشراء',
  supplier_advance: 'دفعة مقدمة للمورد',
};

/** A Finance step a source offers to the caller: `review` (return for completion…), `decision`, `payment`. */
export const FIN_ACTION_KINDS = ['review', 'decision', 'payment'] as const;
export type FinActionKind = (typeof FIN_ACTION_KINDS)[number];
export interface FinActionField {
  key: string;
  kind: 'text' | 'textarea' | 'money' | 'date' | 'files' | 'file' | 'select';
  labelAr: string;
  required: boolean;
  options?: { value: string; labelAr: string }[];
}
export interface FinActionDescriptor {
  code: string;
  labelAr: string;
  requireReason: boolean;
  kind: FinActionKind;
  /** The segregation step it counts as (FIN §12). */
  step: 'review' | 'approve' | 'reject' | 'pay';
  fields: FinActionField[];
}

/** «أرقام المالية» (Q6): the verified figures, split by expense type and tax category. Net + VAT of the lines is the total. */
export const finCaseLineSchema = z
  .object({
    expenseTypeCode: code,
    costCentreId: objectIdSchema.nullable().optional(),
    taxCategory: code,
    vatRecoverable: z.boolean().default(true),
    netHalalas: halalas,
    vatHalalas: halalas,
    description: text(300).optional(),
  })
  .strict();
export type FinCaseLineInput = z.infer<typeof finCaseLineSchema>;
export const finCaseFiguresSchema = z
  .object({
    lines: z.array(finCaseLineSchema).min(1, 'أضف بنداً واحداً على الأقل').max(40),
    /** Why Finance's total differs from the department's — asked for when it does. */
    differenceReason: text(500).optional(),
    /** A proposed supplier becomes a party of the master: Finance links the request to it (Q9). */
    supplierPartyId: objectIdSchema.optional(),
  })
  .strict();
export type FinCaseFiguresInput = z.infer<typeof finCaseFiguresSchema>;
export const finCaseActionSchema = z
  .object({ action: z.string().trim().min(1).max(40), reason: text(1000).optional(), note: text(1000).optional(), values: z.record(z.string(), z.unknown()).default({}) })
  .strict();
export type FinCaseActionInput = z.infer<typeof finCaseActionSchema>;
export const FIN_INBOX_QUEUES = ['review', 'completion', 'approval', 'approved', 'payment', 'done', 'all'] as const;
export type FinInboxQueue = (typeof FIN_INBOX_QUEUES)[number];
/** The FIN §5 states each queue of the inbox counts — the cards and the list read the same table. */
export const FIN_INBOX_QUEUE_STATES: Record<FinInboxQueue, FinRequestState[]> = {
  review: ['sent', 'under_review'],
  completion: ['needs_completion'],
  approval: ['awaiting_approval'],
  approved: ['approved'],
  payment: ['awaiting_payment'],
  done: ['paid', 'closed', 'rejected', 'cancelled'],
  all: ['sent', 'under_review', 'needs_completion', 'awaiting_approval', 'approved', 'rejected', 'awaiting_payment', 'paid', 'closed', 'cancelled'],
};
export const FIN_INBOX_QUEUE_AR: Record<FinInboxQueue, string> = {
  review: 'بانتظار المراجعة',
  completion: 'الفواتير الناقصة',
  approval: 'بانتظار الاعتماد',
  approved: 'المعتمدة',
  payment: 'بانتظار السداد',
  done: 'المنتهية',
  all: 'الكل',
};
export const finCaseListQuerySchema = paginationSchema.extend({
  queue: z.enum(FIN_INBOX_QUEUES).optional(),
  source: z.enum(FIN_SOURCE_TYPES).optional(),
  department: z.string().trim().max(40).optional(),
  priority: z.enum(FIN_PRIORITIES).optional(),
  mine: z.enum(['true']).optional(),
  late: z.enum(['true']).optional(),
  flag: z.enum(FIN_CASE_FLAGS).optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  q: text(120).optional(),
});
export type FinCaseListQuery = z.infer<typeof finCaseListQuerySchema>;
/** The department's answer to «طلب استكمال» [FIN §15 step 4]: what was completed and any file added. */
export const finCompletionAnswerSchema = z.object({ text: text(1000).min(2, 'اكتب ما تم استكماله'), attachments: z.array(finAttachmentSchema).max(20).default([]) }).strict();
export type FinCompletionAnswerInput = z.infer<typeof finCompletionAnswerSchema>;
export const finStatementOverviewQuerySchema = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'الشهر بصيغة YYYY-MM') });

// ---- F3: payments, the expense register, dues and custody [FIN §6, §13; DECISIONS §29 Q8, Q13, Q15, Q17] ----
/** «حالة الدفع» [FIN §6 أ] verbatim. */
export const FIN_PAYMENT_STATES = ['unpaid', 'partially_paid', 'paid'] as const;
export type FinPaymentState = (typeof FIN_PAYMENT_STATES)[number];
export const FIN_PAYMENT_STATE_AR: Record<FinPaymentState, string> = { unpaid: 'غير مدفوع', partially_paid: 'مدفوع جزئياً', paid: 'مدفوع' };
/** «طريقة الدفع» [FIN §6 أ] verbatim — the platform's four methods. */
export const FIN_PAYMENT_METHODS = ['bank_transfer', 'card', 'cash', 'other'] as const;
export type FinPaymentMethod = (typeof FIN_PAYMENT_METHODS)[number];
export const FIN_PAYMENT_METHOD_AR: Record<FinPaymentMethod, string> = { bank_transfer: 'تحويل بنكي', card: 'بطاقة', cash: 'نقدي', other: 'أخرى' };
export const finPaymentState = (approvedHalalas: number | null | undefined, paidHalalas: number | null | undefined): FinPaymentState =>
  !paidHalalas ? 'unpaid' : typeof approvedHalalas === 'number' && paidHalalas >= approvedHalalas ? 'paid' : 'partially_paid';

/** One payment [FIN §6 ب]: «تاريخ السداد الفعلي», «إثبات التحويل». A partial payment is its own row (Q8). */
export const finPaymentInputSchema = z
  .object({
    amountHalalas: z.number().int().min(1),
    paidAt: isoDateSchema,
    method: z.enum(FIN_PAYMENT_METHODS),
    /** «رقم العملية». */
    reference: text(120).optional(),
    /** One of `finance.payingAccounts` — a label, never an IBAN (Q8). */
    payingAccountCode: code.optional(),
    proofAttachmentId: objectIdSchema.optional(),
    note: text(1000).optional(),
    /** P4 «دفعة مقدمة للمورد» [DECISIONS §31 Q13]: why a supplier is paid before anything was accepted on its order. */
    advanceReason: text(1000).optional(),
  })
  .strict();
export type FinPaymentInput = z.infer<typeof finPaymentInputSchema>;
export const finPaymentReverseSchema = z.object({ reason: text(500).min(2) }).strict();

export const finPaymentListQuerySchema = paginationSchema.extend({
  source: z.enum(FIN_SOURCE_TYPES).optional(),
  department: code.optional(),
  method: z.enum(FIN_PAYMENT_METHODS).optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  /** «البحث حسب المورد أو رقم الفاتورة أو القسم» [FIN §6 ب]. */
  q: text(120).optional(),
});
export type FinPaymentListQuery = z.infer<typeof finPaymentListQuerySchema>;

/** «سجل المصروفات» [FIN §6 أ]: a view over the approved payable files — an expense carries its request's number (Q15). */
export const finExpenseListQuerySchema = paginationSchema.extend({
  expenseType: code.optional(),
  department: code.optional(),
  source: z.enum(FIN_SOURCE_TYPES).optional(),
  paymentState: z.enum(FIN_PAYMENT_STATES).optional(),
  partyId: objectIdSchema.optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  q: text(120).optional(),
});
export type FinExpenseListQuery = z.infer<typeof finExpenseListQuerySchema>;

/** «المدفوعات والمستحقات» [FIN §6 ب]: what is approved and not fully paid. */
export const FIN_DUE_VIEWS = ['all', 'overdue', 'due_soon'] as const;
export const finDuesQuerySchema = paginationSchema.extend({
  view: z.enum(FIN_DUE_VIEWS).optional(),
  department: code.optional(),
  source: z.enum(FIN_SOURCE_TYPES).optional(),
  q: text(120).optional(),
});
export type FinDuesQuery = z.infer<typeof finDuesQuerySchema>;

/** «عهدة» (Q13): money handed to an employee, not yet an expense. */
export const FIN_CUSTODY_STATES = ['open', 'settled'] as const;
export type FinCustodyState = (typeof FIN_CUSTODY_STATES)[number];
export const FIN_CUSTODY_STATE_AR: Record<FinCustodyState, string> = { open: 'مفتوحة', settled: 'مسوّاة' };
export const finCustodyListQuerySchema = paginationSchema.extend({ state: z.enum(FIN_CUSTODY_STATES).optional(), department: code.optional(), q: text(120).optional() });
export type FinCustodyListQuery = z.infer<typeof finCustodyListQuerySchema>;
/** «إرجاع المتبقي»: the employee hands back what was not spent. */
export const finCustodyReturnSchema = z.object({ amountHalalas: z.number().int().min(1), returnedAt: isoDateSchema, proofAttachmentId: objectIdSchema.optional(), note: text(500).optional() }).strict();
export type FinCustodyReturnInput = z.infer<typeof finCustodyReturnSchema>;

// ---- F4: the dashboard, the reports, the archive and the export file [FIN §2, §9, §13, §14; Q1, Q16, Q18] --------
const dayOnly = calendarDaySchema();
/** «لوحة التحكم المالية» [FIN §2] — the ten indicators in the spec's words and order. */
export const FIN_DASHBOARD_CARDS = ['incoming', 'review', 'incomplete', 'approved', 'awaiting_payment', 'paid', 'revenue', 'expenses', 'dues', 'reports'] as const;
export type FinDashboardCard = (typeof FIN_DASHBOARD_CARDS)[number];
export const FIN_DASHBOARD_CARD_AR: Record<FinDashboardCard, string> = {
  incoming: 'الفواتير الواردة',
  review: 'بانتظار المراجعة',
  incomplete: 'الفواتير الناقصة',
  approved: 'الفواتير المعتمدة',
  awaiting_payment: 'بانتظار السداد',
  paid: 'الفواتير المدفوعة',
  revenue: 'إجمالي الإيرادات',
  expenses: 'إجمالي المصروفات',
  dues: 'المستحقات',
  reports: 'التقارير',
};
export const finDashboardQuerySchema = z.object({ from: dayOnly.optional(), to: dayOnly.optional(), department: code.optional() });
export type FinDashboardQuery = z.infer<typeof finDashboardQuerySchema>;

/**
 * «التقارير المالية» [FIN §9] — the expense side of phase 1 (Q18), read through `finance.reports`; the revenue side of
 * phase 2 (`FIN_REVENUE_REPORTS`, F8) is read through `finance.revenueReports`. `FIN_ALL_REPORTS` is the spec's order.
 */
export const FIN_REPORTS = [
  { resource: 'fin.report.expenses', labelAr: 'تقرير المصروفات' },
  { resource: 'fin.report.incoming', labelAr: 'تقرير الفواتير الواردة' },
  { resource: 'fin.report.payments', labelAr: 'تقرير المدفوعات' },
  { resource: 'fin.report.vat', labelAr: 'تقرير ضريبة القيمة المضافة' },
  { resource: 'fin.report.suppliers', labelAr: 'تقرير الموردين' },
  { resource: 'fin.report.departments', labelAr: 'تقرير الأقسام' },
  { resource: 'fin.report.projects', labelAr: 'تقرير المشاريع' },
  { resource: 'fin.report.monthly', labelAr: 'التقرير الشهري' },
  { resource: 'fin.report.annual', labelAr: 'التقرير السنوي' },
] as const;
/** «قابلة للفلترة حسب التاريخ والقسم والمشروع والمورد والعميل» [FIN §9]; the customer filter applies to the revenue side (F8). */
export const finReportFiltersSchema = z.object({ from: dayOnly.optional(), to: dayOnly.optional(), department: code.optional(), project: text(120).optional(), supplier: text(120).optional(), customer: text(120).optional() }).strict();
export type FinReportFilters = z.infer<typeof finReportFiltersSchema>;

/** «أرشيف إلكتروني للمستندات» [FIN §13, §14.9; Q16] — a view over the files of what is closed, never a copy. */
export const FIN_ARCHIVE_KINDS = ['request_file', 'payment_proof', 'statement', 'party_document'] as const;
export type FinArchiveKind = (typeof FIN_ARCHIVE_KINDS)[number];
export const FIN_ARCHIVE_KIND_AR: Record<FinArchiveKind, string> = { request_file: 'مستند طلب مالي', payment_proof: 'إثبات دفع', statement: 'كشف فواتير مجمع', party_document: 'مستند مورد أو عميل' };
export const finArchiveQuerySchema = paginationSchema.extend({ department: code.optional(), from: dayOnly.optional(), to: dayOnly.optional(), kind: z.enum(FIN_ARCHIVE_KINDS).optional(), q: text(120).optional() });
export type FinArchiveQuery = z.infer<typeof finArchiveQuerySchema>;

/** The period export file for the accounting program (Q1): generic columns, external account codes as Finance set them (empty until the owner names the program). */
export const finLedgerExportInputSchema = z.object({ from: dayOnly, to: dayOnly, note: text(300).optional() }).strict();
export type FinLedgerExportInput = z.infer<typeof finLedgerExportInputSchema>;
export const finLedgerExportListQuerySchema = paginationSchema;
/** F8 (phase-2 Q15): «الإيرادات» and «سندات القبض» beside the two sheets of phase 1. */
export const FIN_LEDGER_EXPORT_SHEETS = ['expenses', 'payments', 'revenue', 'receipts'] as const;
export const finLedgerExportFileQuerySchema = z.object({ format: z.enum(['xlsx', 'csv']).default('xlsx'), sheet: z.enum(FIN_LEDGER_EXPORT_SHEETS).optional() });

// ---- Small helpers shared by the API and the web ---------------------------------------------------------
/** A supplier invoice number as compared for duplicates: Arabic digits to Latin, spaces and separators dropped, upper case. */
export function normalizeInvoiceNumber(raw: string): string {
  return raw
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[\s\-_/\\.#]+/g, '')
    .toUpperCase();
}
/** VAT of a net amount at a rate in basis points, rounded half up to the halala. */
export const vatOf = (netHalalas: number, rateBp: number): number => Math.round((netHalalas * rateBp) / 10_000);
/** The period that holds `day` [FIN §4 ب]: the week is Sunday to Saturday (Q11); the month is the calendar month. */
export function finPeriodOf(periodType: FinStatementPeriod, day: string): { from: string; to: string } {
  const d = new Date(`${day}T00:00:00Z`);
  const iso = (x: Date) => x.toISOString().slice(0, 10);
  if (periodType === 'weekly') {
    const start = new Date(d.getTime() - d.getUTCDay() * 86_400_000);
    return { from: iso(start), to: iso(new Date(start.getTime() + 6 * 86_400_000)) };
  }
  const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  return { from: iso(start), to: iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0))) };
}
