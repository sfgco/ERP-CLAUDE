import type { WorkflowDefinitionInput } from '@eayni/shared';
import { SUS_AGREEMENT_STATE_AR, SUS_REQUEST_STATE_AR, type SusRequestKind } from '@eayni/shared';

/**
 * Initiative [SUS §6.2] and free destruction request [SUS §9]: registered by Sustainability, executed by Operations in
 * a thin stage on the same record (DECISIONS §26 Q1). The Operations states are the OPS §2.1 list. Editable
 * configuration (/admin/workflows); the service computes the relations `sus_requester`, `sus_manager`, `ops_staff`,
 * `ops_manager` and enforces what a completion needs whatever the configuration says.
 */
export const SUS_WORKFLOW: Record<SusRequestKind, string> = { initiative: 'sustainability_initiative', destruction: 'sustainability_destruction' };
const OPS = ['ops_staff', 'ops_manager'];
const SUS = ['sus_requester', 'sus_manager'];
const t = (code: string, labelAr: string, from: string[], to: string, allow: string[], requireReason = false, requiredFields: string[] = []) => ({ code, labelAr, from, to, allow, requiredFields, requireReason, notify: [] });

const definition = (kind: SusRequestKind, nameAr: string, completeAr: string): WorkflowDefinitionInput => {
  const L = SUS_REQUEST_STATE_AR[kind];
  return {
    type: SUS_WORKFLOW[kind],
    nameAr,
    version: 1,
    initialState: 'ops_new',
    states: {
      ops_new: { labelAr: L.ops_new, category: 'open', owner: 'department', slaBusinessDays: 3 },
      ops_review: { labelAr: L.ops_review, category: 'open', owner: 'department', slaBusinessDays: 3 },
      ops_scheduled: { labelAr: L.ops_scheduled, category: 'open', owner: 'department' },
      ops_in_progress: { labelAr: L.ops_in_progress, category: 'open', owner: 'department' },
      ops_postponed: { labelAr: L.ops_postponed, category: 'waiting', owner: 'department' },
      ops_rejected: { labelAr: L.ops_rejected, category: 'open', owner: 'requester' },
      cancelled: { labelAr: L.cancelled, category: 'cancelled', owner: 'none' },
      done: { labelAr: L.done, category: 'done', owner: 'none' },
    },
    transitions: [
      t('ops_review', 'بدء المراجعة', ['ops_new'], 'ops_review', OPS),
      t('ops_schedule', kind === 'initiative' ? 'تحديد موعد الزيارة' : 'تحديد موعد الاستلام', ['ops_new', 'ops_review', 'ops_postponed'], 'ops_scheduled', OPS, false, ['scheduledAt']),
      t('ops_start', 'بدء التنفيذ', ['ops_scheduled'], 'ops_in_progress', OPS),
      t('ops_complete', completeAr, ['ops_scheduled', 'ops_in_progress'], 'done', OPS),
      t('ops_postpone', 'تأجيل', ['ops_review', 'ops_scheduled', 'ops_in_progress'], 'ops_postponed', OPS, true),
      t('ops_reject', 'رفض الطلب', ['ops_new', 'ops_review'], 'ops_rejected', OPS, true),
      t('resend', 'إعادة الإرسال إلى التشغيل', ['ops_rejected'], 'ops_new', SUS),
      t('cancel', 'إلغاء', ['ops_new', 'ops_review', 'ops_scheduled', 'ops_postponed', 'ops_rejected'], 'cancelled', SUS, true),
    ],
  };
};

/**
 * MoU / agreement approval [SUS §2.2 «رفع مذكرات التفاهم والاتفاقيات للاعتماد حسب الصلاحيات», §13; DECISIONS §26 Q7].
 * A workflow definition, so the financial-authority matrix can change who decides without code. The service computes the
 * relations `sus_manager`, `sus_owner`, `executive` and refuses a decision by the author or the submitter whatever the
 * configuration says.
 */
export const SUS_AGREEMENT_WORKFLOW = 'sustainability_agreement';
const AGREEMENT: WorkflowDefinitionInput = {
  type: SUS_AGREEMENT_WORKFLOW,
  nameAr: 'اعتماد مذكرات التفاهم والاتفاقيات',
  version: 1,
  initialState: 'draft',
  states: {
    draft: { labelAr: SUS_AGREEMENT_STATE_AR.draft, category: 'open', owner: 'requester' },
    awaiting_approval: { labelAr: SUS_AGREEMENT_STATE_AR.awaiting_approval, category: 'waiting', owner: 'approver' },
    approved: { labelAr: SUS_AGREEMENT_STATE_AR.approved, category: 'open', owner: 'requester' },
    returned: { labelAr: SUS_AGREEMENT_STATE_AR.returned, category: 'open', owner: 'requester' },
    signed: { labelAr: SUS_AGREEMENT_STATE_AR.signed, category: 'done', owner: 'none' },
    expired: { labelAr: SUS_AGREEMENT_STATE_AR.expired, category: 'done', owner: 'none' },
    terminated: { labelAr: SUS_AGREEMENT_STATE_AR.terminated, category: 'cancelled', owner: 'none' },
    superseded: { labelAr: SUS_AGREEMENT_STATE_AR.superseded, category: 'done', owner: 'none' },
  },
  transitions: [
    t('submit', 'رفع للاعتماد', ['draft', 'returned'], 'awaiting_approval', ['sus_manager']),
    t('approve', 'اعتماد', ['awaiting_approval'], 'approved', ['executive']),
    t('return', 'إعادة للتعديل', ['awaiting_approval'], 'returned', ['executive'], true),
    t('sign', 'تسجيل التوقيع', ['approved'], 'signed', ['sus_manager', 'sus_owner'], false, ['signedAttachmentId']),
    t('terminate', 'إنهاء الاتفاقية', ['signed'], 'terminated', ['sus_manager'], true),
    t('expire', 'انتهاء المدة', ['signed'], 'expired', ['system']),
    t('supersede', 'حلّ محلها إصدار أحدث', ['signed', 'approved'], 'superseded', ['system']),
  ],
};

export const SUSTAINABILITY_WORKFLOWS: WorkflowDefinitionInput[] = [
  definition('initiative', 'مسار تنفيذ المبادرات', 'رفع الصور والأوزان وإتمام الاستلام'),
  definition('destruction', 'مسار طلبات إتلاف المواد مجاناً', 'إتمام الاستلام وتسجيل الأوزان'),
  AGREEMENT,
];
