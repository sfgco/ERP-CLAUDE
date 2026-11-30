import type { WorkflowDefinitionInput } from '@eayni/shared';
import { MKT_EXPENSE_STATE_AR, MKT_PLAN_STATE_AR, MKT_TICKET_STATE_AR } from '@eayni/shared';

/**
 * Plan approval [MKT §2.1 «واعتمادها من الإدارة العليا», §14; MARKETING_PLAN §4.1]. Editable configuration
 * (/admin/workflows). The Marketing service computes the relations `marketing_manager` and `executive`, and refuses
 * a decision by the plan's author or submitter whatever the configuration says (DECISIONS §25 Q16).
 */
export const MARKETING_PLAN_WORKFLOW = 'marketing_plan';

export const MARKETING_EXPENSE_WORKFLOW = 'marketing_expense';
export const MARKETING_PROCUREMENT_WORKFLOW = 'marketing_procurement';
const t = (code: string, labelAr: string, from: string[], to: string, allow: string[], requireReason = false, requiredFields: string[] = []) => ({ code, labelAr, from, to, allow, requiredFields, requireReason, notify: [] });

export const MARKETING_WORKFLOWS: WorkflowDefinitionInput[] = [
  /**
   * Expense cycle [MKT §8.2; MARKETING_PLAN §4.3; DECISIONS §25 Q3, Q6]. Relations are computed by the Marketing
   * service: `requester`, `marketing_manager`, `finance_staff`, `finance_manager`. The service also refuses a Finance
   * decision by the requester or the sender whatever this configuration says (FIN §12).
   */
  {
    type: MARKETING_EXPENSE_WORKFLOW,
    nameAr: 'دورة اعتماد المصروفات التسويقية',
    version: 1,
    initialState: 'new',
    states: {
      new: { labelAr: MKT_EXPENSE_STATE_AR.new, category: 'open', owner: 'requester' },
      at_finance: { labelAr: MKT_EXPENSE_STATE_AR.at_finance, category: 'waiting', owner: 'approver' },
      finance_needs_info: { labelAr: MKT_EXPENSE_STATE_AR.finance_needs_info, category: 'open', owner: 'requester' },
      approved: { labelAr: MKT_EXPENSE_STATE_AR.approved, category: 'waiting', owner: 'approver' },
      rejected: { labelAr: MKT_EXPENSE_STATE_AR.rejected, category: 'cancelled', owner: 'none' },
      paying: { labelAr: MKT_EXPENSE_STATE_AR.paying, category: 'waiting', owner: 'approver' },
      paid: { labelAr: MKT_EXPENSE_STATE_AR.paid, category: 'done', owner: 'none' },
      cancelled: { labelAr: MKT_EXPENSE_STATE_AR.cancelled, category: 'cancelled', owner: 'none' },
    },
    transitions: [
      t('submit', 'إرسال إلى المالية', ['new', 'finance_needs_info'], 'at_finance', ['marketing_manager']),
      t('cancel', 'إلغاء الطلب', ['new', 'at_finance', 'finance_needs_info'], 'cancelled', ['requester', 'marketing_manager'], true),
      t('finance_return', 'طلب استكمال بيانات', ['at_finance'], 'finance_needs_info', ['finance_staff', 'finance_manager'], true),
      t('finance_approve', 'اعتماد', ['at_finance'], 'approved', ['finance_manager']),
      t('finance_reject', 'رفض', ['at_finance'], 'rejected', ['finance_manager'], true),
      t('start_payment', 'بدء الصرف', ['approved'], 'paying', ['finance_staff', 'finance_manager']),
      t('mark_paid', 'تم الصرف', ['paying'], 'paid', ['finance_staff', 'finance_manager'], false, ['paymentProofAttachmentId']),
    ],
  },
  /** Procurement ticket route [MKT §10.2; MARKETING_PLAN §4.4; DECISIONS §25 Q12]. */
  {
    type: MARKETING_PROCUREMENT_WORKFLOW,
    nameAr: 'مسار تذاكر المشتريات والتجهيزات التسويقية',
    version: 1,
    initialState: 'new',
    states: {
      new: { labelAr: MKT_TICKET_STATE_AR.new, category: 'open', owner: 'requester' },
      under_review: { labelAr: MKT_TICKET_STATE_AR.under_review, category: 'waiting', owner: 'approver' },
      at_finance: { labelAr: MKT_TICKET_STATE_AR.at_finance, category: 'waiting', owner: 'approver' },
      approved: { labelAr: MKT_TICKET_STATE_AR.approved, category: 'waiting', owner: 'approver' },
      executing: { labelAr: MKT_TICKET_STATE_AR.executing, category: 'waiting', owner: 'approver' },
      processing: { labelAr: MKT_TICKET_STATE_AR.processing, category: 'waiting', owner: 'approver' },
      delivered: { labelAr: MKT_TICKET_STATE_AR.delivered, category: 'done', owner: 'none' },
      rejected: { labelAr: MKT_TICKET_STATE_AR.rejected, category: 'cancelled', owner: 'none' },
      cancelled: { labelAr: MKT_TICKET_STATE_AR.cancelled, category: 'cancelled', owner: 'none' },
    },
    transitions: [
      t('submit', 'رفع التذكرة إلى المشتريات', ['new'], 'under_review', ['marketing_manager']),
      t('cancel', 'إلغاء التذكرة', ['new', 'under_review', 'at_finance'], 'cancelled', ['requester', 'marketing_manager'], true),
      t('send_to_finance', 'تحويل عروض الأسعار إلى المالية', ['under_review'], 'at_finance', ['procurement_staff'], false, ['recommendedQuoteId']),
      t('procurement_reject', 'رفض الطلب', ['under_review'], 'rejected', ['procurement_staff'], true),
      t('finance_return', 'إعادة إلى المشتريات', ['at_finance'], 'under_review', ['finance_staff', 'finance_manager'], true),
      t('finance_approve', 'اعتماد مالي', ['at_finance'], 'approved', ['finance_manager'], false, ['approvedQuoteId']),
      t('finance_reject', 'رفض مالي', ['at_finance'], 'rejected', ['finance_manager'], true),
      t('start_execution', 'بدء التنفيذ', ['approved'], 'executing', ['procurement_staff']),
      t('mark_processing', 'قيد المعالجة', ['approved', 'executing'], 'processing', ['procurement_staff']),
      t('deliver', 'تم التسليم لقسم التسويق', ['executing', 'processing'], 'delivered', ['procurement_staff']),
    ],
  },
  {
    type: MARKETING_PLAN_WORKFLOW,
    nameAr: 'اعتماد الخطط التسويقية',
    version: 1,
    initialState: 'draft',
    states: {
      draft: { labelAr: MKT_PLAN_STATE_AR.draft, category: 'open', owner: 'requester' },
      awaiting_executive: { labelAr: MKT_PLAN_STATE_AR.awaiting_executive, category: 'waiting', owner: 'approver' },
      approved: { labelAr: MKT_PLAN_STATE_AR.approved, category: 'done', owner: 'none' },
      returned: { labelAr: MKT_PLAN_STATE_AR.returned, category: 'open', owner: 'requester' },
    },
    transitions: [
      { code: 'submit', labelAr: 'إرسال للاعتماد', from: ['draft', 'returned'], to: 'awaiting_executive', allow: ['marketing_manager'], requiredFields: [], requireReason: false, notify: ['executive'] },
      { code: 'approve', labelAr: 'اعتماد الخطة', from: ['awaiting_executive'], to: 'approved', allow: ['executive'], requiredFields: [], requireReason: false, notify: ['requester'] },
      { code: 'return', labelAr: 'إعادة للتعديل', from: ['awaiting_executive'], to: 'returned', allow: ['executive'], requiredFields: [], requireReason: true, notify: ['requester'] },
    ],
  },
];
