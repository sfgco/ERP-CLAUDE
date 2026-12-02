import { FIN_REQUEST_STATE_AR, type WorkflowDefinitionInput } from '@eayni/shared';

/**
 * The department financial request [FIN §5 — the ten states verbatim, plus «ملغي» (DECISIONS §29 Q23)]. Editable
 * configuration (/admin/workflows). Relations are computed by the service: `fin_sender` — a manager of the request's
 * department; `fin_delegate` — a delegate of it; `finance_staff`, `finance_manager`, `executive` — the Finance stage;
 * `system` — the steps the ledger takes itself. The segregation rules (FIN §12) are enforced in the service whatever
 * this configuration says.
 */
export const FIN_REQUEST_WORKFLOW = 'fin_request';
const L = FIN_REQUEST_STATE_AR;
const FIN = ['finance_staff', 'finance_manager'];
const t = (code: string, labelAr: string, from: string[], to: string, allow: string[], requireReason = false) => ({ code, labelAr, from, to, allow, requiredFields: [], requireReason, notify: [] });

export const FINANCE_WORKFLOWS: WorkflowDefinitionInput[] = [
  {
    type: FIN_REQUEST_WORKFLOW,
    nameAr: 'الطلب المالي من الأقسام',
    version: 2, // v2 (F2): the approver may send a request back to the reviewer
    initialState: 'draft',
    states: {
      draft: { labelAr: L.draft, category: 'open', owner: 'requester' },
      sent: { labelAr: L.sent, category: 'open', owner: 'department' },
      under_review: { labelAr: L.under_review, category: 'open', owner: 'assignee' },
      needs_completion: { labelAr: L.needs_completion, category: 'waiting', owner: 'requester' },
      awaiting_approval: { labelAr: L.awaiting_approval, category: 'open', owner: 'approver' },
      approved: { labelAr: L.approved, category: 'open', owner: 'department' },
      rejected: { labelAr: L.rejected, category: 'cancelled', owner: 'none' },
      awaiting_payment: { labelAr: L.awaiting_payment, category: 'open', owner: 'department' },
      paid: { labelAr: L.paid, category: 'open', owner: 'department' },
      closed: { labelAr: L.closed, category: 'done', owner: 'none' },
      cancelled: { labelAr: L.cancelled, category: 'cancelled', owner: 'none' },
    },
    transitions: [
      t('send', 'إرسال إلى المالية', ['draft'], 'sent', ['fin_sender']),
      t('withdraw', 'سحب الطلب', ['sent', 'under_review', 'needs_completion'], 'cancelled', ['fin_sender'], true),
      t('start_review', 'بدء المراجعة', ['sent'], 'under_review', FIN),
      t('request_completion', 'طلب استكمال', ['under_review', 'awaiting_approval'], 'needs_completion', [...FIN, 'executive'], true),
      t('answer_completion', 'الرد على طلب الاستكمال', ['needs_completion'], 'under_review', ['fin_sender', 'fin_delegate']),
      t('submit_for_approval', 'تحويل للاعتماد', ['under_review'], 'awaiting_approval', FIN),
      t('return_to_review', 'إعادة إلى المراجعة', ['awaiting_approval'], 'under_review', ['finance_manager', 'executive'], true),
      t('approve', 'اعتماد', ['awaiting_approval'], 'approved', ['finance_manager', 'executive']),
      t('reject', 'رفض', ['awaiting_approval'], 'rejected', ['finance_manager', 'executive'], true),
      t('await_payment', 'تسجيل ضمن المستحقات', ['approved'], 'awaiting_payment', ['system', ...FIN]),
      t('mark_paid', 'تسجيل السداد', ['approved', 'awaiting_payment'], 'paid', ['system']),
      t('reopen_payment', 'عكس السداد', ['paid'], 'awaiting_payment', ['system']),
      t('close', 'إغلاق وأرشفة', ['paid'], 'closed', ['system', ...FIN]),
    ],
  },
];
