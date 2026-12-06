import type { StateDef, TransitionDef, WorkflowDefinitionInput } from '@eayni/shared';
import { PRC_REQUEST_STATE_AR, type PrcRequestState } from '@eayni/shared';

/**
 * The purchase request's workflow `prc_request` [PRC §2, §4, §5; docs/PRC_PLAN.md §4.1; DECISIONS §31 Q20] — editable
 * configuration (/admin/workflows) seeded by the baseline. The Procurement module computes the actor relations:
 *   dept_manager (manages the request's department) · dept_delegate (named by that manager for Finance, FIN §12) ·
 *   procurement_staff · procurement_manager.
 * Version 1 (P1) carried the steps up to Procurement's review: sending, taking, completion, refusal, withdrawal.
 * Version 2 (P2) adds the hand-over to Finance and Finance's decision (PRC §4): the Procurement manager sends (Q7);
 * Finance approves one quote, rejects with a reason or returns it to Procurement — the quotes are Procurement's, so the
 * question goes there and not to the department (the Marketing rule); the manager sends it again. The relations
 * finance_staff / finance_manager come from the roles; `assertFinanceStep` decides who of them may (FIN §12).
 * Version 3 (P3) adds supply (PRC §5): the order moves the request — «بانتظار التوريد» when issued, «قيد التوريد»,
 * «استلام جزئي» and «تم الاستلام» from the receipts (a return after a full receipt goes back to «استلام جزئي»); these
 * steps are taken by the order's service, not from the inbox. The Procurement manager cancels before anything arrives.
 */
export const PRC_REQUEST_WORKFLOW = 'prc_request';

const S = (code: PrcRequestState, extra: Partial<StateDef> = {}): [string, StateDef] => [code, { labelAr: PRC_REQUEST_STATE_AR[code], category: 'open', owner: 'none', ...extra }];
const T = (code: string, labelAr: string, from: PrcRequestState[], to: PrcRequestState, allow: string[], extra: Partial<TransitionDef> = {}): TransitionDef => ({
  code,
  labelAr,
  from,
  to,
  allow,
  requiredFields: [],
  requireReason: false,
  notify: [],
  ...extra,
});

const PROC = ['procurement_staff', 'procurement_manager'];
const DEPT = ['dept_manager'];
const FIN = ['finance_staff', 'finance_manager'];

export const PRC_REQUEST_WORKFLOW_DEF: WorkflowDefinitionInput = {
  type: PRC_REQUEST_WORKFLOW,
  nameAr: 'طلب شراء',
  version: 3,
  initialState: 'draft',
  states: Object.fromEntries([
    S('draft', { owner: 'requester' }),
    S('new', { owner: 'department' }),
    S('under_review', { owner: 'department' }),
    S('needs_info', { category: 'waiting', owner: 'requester' }),
    S('at_finance', { category: 'waiting', owner: 'approver' }),
    S('approved', { owner: 'department' }),
    S('rejected', { category: 'done' }),
    S('awaiting_supply', { owner: 'department' }),
    S('in_supply', { owner: 'department' }),
    S('partially_received', { owner: 'department' }),
    S('received', { category: 'done' }),
    S('cancelled', { category: 'cancelled' }),
  ]),
  transitions: [
    // «يرسل الطلب إلى المشتريات» [PRC §2]: the department manager's sending is the department's approval (Q2).
    T('send', 'إرسال إلى المشتريات', ['draft'], 'new', DEPT),
    // «مراجعة الطلب» [PRC §3 المهام]: the employee who takes it becomes the buyer.
    T('take', 'استلام الطلب للمراجعة', ['new'], 'under_review', PROC),
    T('ask_department', 'طلب استكمال بيانات من القسم', ['new', 'under_review'], 'needs_info', PROC, { requireReason: true }),
    T('answer', 'إرسال الاستكمال إلى المشتريات', ['needs_info'], 'under_review', ['dept_manager', 'dept_delegate']),
    // A refusal of what cannot be supplied — not a decision on money (plan §4.1).
    T('procurement_reject', 'رفض الطلب', ['new', 'under_review'], 'rejected', ['procurement_manager'], { requireReason: true }),
    T('withdraw', 'سحب الطلب', ['new', 'under_review', 'needs_info', 'at_finance'], 'cancelled', DEPT, { requireReason: true }),
    // P2 «رفع الطلبات إلى المالية» [PRC §4]: staff prepare the recommendation, the Procurement manager sends (Q7).
    T('send_to_finance', 'تحويل إلى المالية للاعتماد', ['under_review'], 'at_finance', ['procurement_manager']),
    T('resubmit', 'إعادة الإرسال إلى المالية', ['needs_info'], 'at_finance', ['procurement_manager']),
    T('finance_return', 'طلب استكمال من المشتريات', ['at_finance'], 'needs_info', FIN, { requireReason: true }),
    T('finance_approve', 'اعتماد المالية', ['at_finance'], 'approved', ['finance_manager']),
    T('finance_reject', 'رفض المالية', ['at_finance'], 'rejected', ['finance_manager'], { requireReason: true }),
    // P3 «أمر الشراء» and «متابعة التوريد والاستلام» [PRC §5] — the order's steps (plan §4.1).
    T('issue_order', 'إصدار أمر الشراء', ['approved'], 'awaiting_supply', ['procurement_manager']),
    T('start_supply', 'قيد التوريد', ['awaiting_supply'], 'in_supply', PROC),
    T('receive_partial', 'استلام جزئي', ['awaiting_supply', 'in_supply', 'received'], 'partially_received', PROC),
    T('receive_full', 'تم الاستلام', ['awaiting_supply', 'in_supply', 'partially_received'], 'received', PROC),
    T('cancel', 'إلغاء الطلب', ['approved', 'awaiting_supply', 'in_supply'], 'cancelled', ['procurement_manager'], { requireReason: true }),
  ],
};

export const PROCUREMENT_WORKFLOWS: WorkflowDefinitionInput[] = [PRC_REQUEST_WORKFLOW_DEF];
