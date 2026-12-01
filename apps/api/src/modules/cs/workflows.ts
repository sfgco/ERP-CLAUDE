import type { WorkflowDefinitionInput } from '@eayni/shared';
import { CS_CONVERSATION_STATE_AR as L } from '@eayni/shared';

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

export const CS_WORKFLOWS: WorkflowDefinitionInput[] = [CONVERSATION];
