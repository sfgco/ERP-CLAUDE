import type { WorkflowDefinitionInput } from '@eayni/shared';
import { CS_CONVERSATION_STATE_AR as L, CS_TRANSFER_STATE_AR as T } from '@eayni/shared';

/**
 * Conversation [CS §6.5] — the six states of the spec, verbatim. Editable configuration (/admin/workflows); the service
 * computes the relations `cs_agent` (may act on this conversation), `cs_manager` and `cs_system` (moves caused by a
 * transfer or by the customer's reply) and enforces what «مكتمل» needs whatever the configuration says.
 * The engine's stage deadlines are in business days; response and resolution targets are in minutes and are computed
 * by the Customer Service clock instead (docs/CS_PLAN.md §11 item 5).
 */
export const CS_CONVERSATION_WORKFLOW = 'cs_conversation';
const AGENT = ['cs_agent', 'cs_manager'];
const t = (code: string, labelAr: string, from: string[], to: string, allow: string[], requireReason = false, requiredFields: string[] = []) => ({ code, labelAr, from, to, allow, requiredFields, requireReason, notify: [] });

const CONVERSATION: WorkflowDefinitionInput = {
  type: CS_CONVERSATION_WORKFLOW,
  nameAr: 'مسار محادثات وطلبات خدمة العملاء',
  version: 1,
  initialState: 'new',
  states: {
    new: { labelAr: L.new, category: 'open', owner: 'department' },
    in_progress: { labelAr: L.in_progress, category: 'open', owner: 'assignee' },
    awaiting_reply: { labelAr: L.awaiting_reply, category: 'waiting', owner: 'requester' },
    transferred: { labelAr: L.transferred, category: 'waiting', owner: 'department' },
    completed: { labelAr: L.completed, category: 'open', owner: 'assignee' },
    closed: { labelAr: L.closed, category: 'done', owner: 'none' },
  },
  transitions: [
    t('start', 'بدء المعالجة', ['new'], 'in_progress', [...AGENT, 'cs_system']),
    t('await_reply', 'بانتظار رد العميل', ['in_progress'], 'awaiting_reply', AGENT),
    t('resume', 'متابعة المعالجة', ['awaiting_reply'], 'in_progress', [...AGENT, 'cs_system']),
    t('complete', 'تسجيل نتيجة المعالجة', ['in_progress', 'awaiting_reply'], 'completed', AGENT, false, ['resolution']),
    t('return_to_work', 'إعادة إلى المعالجة', ['completed'], 'in_progress', AGENT, true),
    t('close', 'إغلاق بعد إفادة العميل', ['completed'], 'closed', AGENT),
    t('dismiss', 'إغلاق تواصل غير مصنف', ['new', 'in_progress'], 'closed', AGENT, true),
    t('transfer', 'تحويل إلى قسم آخر', ['new', 'in_progress', 'awaiting_reply'], 'transferred', ['cs_system']),
    t('transfer_result', 'عودة نتيجة التحويل', ['transferred'], 'in_progress', ['cs_system']),
  ],
};

/**
 * Transfer to a department [CS §6.7; DECISIONS §27 Q2, Q12]. The service computes the relations `cs_followup` (the
 * follow-up owner or the Customer Service manager), `receiving_staff` and `receiving_manager` (members and manager of
 * the receiving department) and enforces — whatever the configuration says — that only Customer Service closes and
 * that only the department records the result. «معاد إلى خدمة العملاء» is provisional.
 */
export const CS_TRANSFER_WORKFLOW = 'cs_transfer';
const DEPT = ['receiving_staff', 'receiving_manager'];
const CS = ['cs_followup'];
const TRANSFER: WorkflowDefinitionInput = {
  type: CS_TRANSFER_WORKFLOW,
  nameAr: 'مسار تحويل طلبات خدمة العملاء إلى الأقسام',
  version: 1,
  initialState: 'new',
  states: {
    new: { labelAr: T.new, category: 'open', owner: 'department' },
    in_progress: { labelAr: T.in_progress, category: 'open', owner: 'assignee' },
    awaiting_reply: { labelAr: T.awaiting_reply, category: 'waiting', owner: 'requester' },
    completed: { labelAr: T.completed, category: 'open', owner: 'requester' },
    returned: { labelAr: T.returned, category: 'open', owner: 'requester' },
    closed: { labelAr: T.closed, category: 'done', owner: 'none' },
  },
  transitions: [
    t('start', 'بدء المعالجة', ['new'], 'in_progress', DEPT),
    t('ask_cs', 'طلب معلومات من خدمة العملاء', ['new', 'in_progress'], 'awaiting_reply', DEPT, true),
    t('complete', 'تسجيل نتيجة المعالجة', ['new', 'in_progress'], 'completed', DEPT, false, ['result']),
    t('return_misrouted', 'إعادة الطلب: ليس من اختصاص القسم', ['new', 'in_progress'], 'returned', DEPT, true),
    t('answer', 'الرد على استفسار القسم', ['awaiting_reply'], 'in_progress', CS),
    t('send_back', 'إعادة إلى القسم لاستكمال المعالجة', ['completed'], 'in_progress', CS, true),
    t('close', 'إغلاق بعد إفادة العميل', ['completed'], 'closed', CS),
    t('withdraw', 'سحب التحويل', ['new', 'in_progress', 'awaiting_reply', 'returned'], 'closed', CS, true),
  ],
};

export const CS_WORKFLOWS: WorkflowDefinitionInput[] = [CONVERSATION, TRANSFER];
