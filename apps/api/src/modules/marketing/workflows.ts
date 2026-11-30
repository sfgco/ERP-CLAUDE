import type { WorkflowDefinitionInput } from '@eayni/shared';
import { MKT_PLAN_STATE_AR } from '@eayni/shared';

/**
 * Plan approval [MKT §2.1 «واعتمادها من الإدارة العليا», §14; MARKETING_PLAN §4.1]. Editable configuration
 * (/admin/workflows). The Marketing service computes the relations `marketing_manager` and `executive`, and refuses
 * a decision by the plan's author or submitter whatever the configuration says (DECISIONS §25 Q16).
 */
export const MARKETING_PLAN_WORKFLOW = 'marketing_plan';

export const MARKETING_WORKFLOWS: WorkflowDefinitionInput[] = [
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
