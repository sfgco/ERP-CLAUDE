import type { PermissionGrant, RoleDefinition } from '@eayni/shared';

/**
 * Customer Service roles [CS §6.12; docs/CS_PLAN.md §5; DECISIONS §27]. System roles whose grants the admin may tune;
 * members of the department whose code is `cs` carry `cs_agent`, its manager carries `cs_manager` (implied roles, never
 * stored on the user).
 *
 * «موظف خدمة العملاء: استقبال المحادثات والرد على العملاء وفتح الطلبات وتحويلها وفق الصلاحيات» — every agent sees the
 * department inbox (Q11); what he may change on a conversation that another agent holds is narrowed by the service.
 * «مدير خدمة العملاء: إدارة الموظفين والمحادثات والطلبات والتقارير والتحويلات» — `approve` = assigning and reassigning.
 * The receiving departments hold no grant here: they act on the transfers in their queue through the stage rules.
 */
export const CS_ROLES: RoleDefinition[] = [
  {
    code: 'cs_agent',
    nameAr: 'موظف خدمة العملاء',
    system: true,
    departmentScoped: false,
    grants: [
      { resource: 'cs.conversations', actions: ['view', 'create', 'edit'], scope: 'department' },
      { resource: 'cs.customers', actions: ['view', 'create'], scope: 'department' },
      // C2 [CS §6.7, §6.8]: transfers of the department; his own lead referrals.
      { resource: 'cs.transfers', actions: ['view', 'create', 'edit'], scope: 'department' },
      { resource: 'cs.leads', actions: ['view', 'create'], scope: 'own' },
      // C4 [CS §6.2]: the inactive customers and the reactivation requests are read by every agent.
      { resource: 'cs.reactivation', actions: ['view'], scope: 'department' },
      { resource: 'tasks', actions: ['view', 'create', 'edit'], scope: 'own' },
      { resource: 'calendar', actions: ['view', 'create', 'edit'], scope: 'own' },
    ],
    fieldRules: [],
  },
  {
    code: 'cs_manager',
    nameAr: 'مدير خدمة العملاء',
    system: true,
    departmentScoped: true,
    grants: [
      { resource: 'cs.conversations', actions: ['view', 'create', 'edit', 'approve'], scope: 'department' },
      { resource: 'cs.customers', actions: ['view', 'create'], scope: 'department' },
      { resource: 'cs.lists', actions: ['view', 'edit'], scope: 'department' },
      { resource: 'cs.transfers', actions: ['view', 'create', 'edit', 'approve'], scope: 'department' },
      { resource: 'cs.leads', actions: ['view', 'create'], scope: 'department' },
      // C4 [CS §6.10–§6.12]: «مدير خدمة العملاء: … التقارير»; KPI targets; the reactivation request to Marketing.
      { resource: 'cs.dashboard', actions: ['view'], scope: 'department' },
      { resource: 'cs.kpi', actions: ['view', 'edit'], scope: 'department' },
      { resource: 'cs.reports', actions: ['view', 'export'], scope: 'department' },
      { resource: 'cs.reactivation', actions: ['view', 'create'], scope: 'department' },
      { resource: 'exports', actions: ['view', 'create'], scope: 'department' },
      { resource: 'tasks', actions: ['view', 'create', 'edit'], scope: 'department' },
      { resource: 'calendar', actions: ['view', 'create', 'edit'], scope: 'department' },
    ],
    fieldRules: [],
  },
];

/** «الإدارة التنفيذية: الاطلاع على التقارير والمؤشرات حسب الصلاحية» [CS §6.12]. Added to the `executive` role by the baseline. */
export const CS_EXECUTIVE_GRANTS: PermissionGrant[] = [
  { resource: 'cs.conversations', actions: ['view'], scope: 'all' },
  { resource: 'cs.customers', actions: ['view'], scope: 'all' },
  { resource: 'cs.transfers', actions: ['view'], scope: 'all' },
  { resource: 'cs.leads', actions: ['view'], scope: 'all' },
  // «الإدارة التنفيذية: الاطلاع على التقارير والمؤشرات حسب الصلاحية» [CS §6.12].
  { resource: 'cs.dashboard', actions: ['view'], scope: 'all' },
  { resource: 'cs.kpi', actions: ['view'], scope: 'all' },
  { resource: 'cs.reports', actions: ['view', 'export'], scope: 'all' },
  { resource: 'cs.reactivation', actions: ['view'], scope: 'all' },
];
