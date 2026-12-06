import type { PermissionGrant, RoleDefinition } from '@eayni/shared';

/**
 * Procurement roles [PRC §9; docs/PRC_PLAN.md §5; DECISIONS §31]. Every member of the department whose code is
 * `procurement` carries `procurement_staff` (implied) and its manager `procurement_manager` (implied) — the same people
 * who held the Procurement seat on Sales requests and Marketing tickets by department code until now.
 *
 *  «المشتريات: استلام الطلبات، طلب عروض الأسعار، المقارنة، التوصية، رفع الطلب للمالية، متابعة التوريد والاستلام»
 *  «مدير المشتريات»: the same, plus assigning, refusing a request, sending to Finance, orders, settings and reports.
 *
 * Neither role holds an `approve` right on money (PRC_PLAN §5.3 rule 2); the services check role codes, not grants.
 */
export const PROCUREMENT_ROLES: RoleDefinition[] = [
  {
    code: 'procurement_staff',
    nameAr: 'موظف المشتريات',
    system: true,
    departmentScoped: false,
    grants: [
      { resource: 'procurement.cases', actions: ['view', 'edit'], scope: 'all' },
      { resource: 'procurement.requests', actions: ['view'], scope: 'all' },
    ],
    fieldRules: [],
  },
  {
    code: 'procurement_manager',
    nameAr: 'مدير المشتريات',
    system: true,
    departmentScoped: true,
    grants: [
      { resource: 'procurement.cases', actions: ['view', 'edit', 'approve'], scope: 'all' },
      { resource: 'procurement.requests', actions: ['view'], scope: 'all' },
      { resource: 'procurement.settings', actions: ['view', 'edit'], scope: 'all' },
      // P5 «تقارير مختصرة» [PRC §10.6; plan §5.2]: the manager exports; staff work from the lists.
      { resource: 'procurement.reports', actions: ['view', 'export'], scope: 'all' },
    ],
    fieldRules: [],
  },
];

/** «الإدارة التنفيذية: الاطلاع على كل شيء» [PRC §9; plan §5.2] — read only. */
export const PROCUREMENT_EXECUTIVE_GRANTS: PermissionGrant[] = [
  { resource: 'procurement.cases', actions: ['view'], scope: 'all' },
  { resource: 'procurement.requests', actions: ['view'], scope: 'all' },
  { resource: 'procurement.reports', actions: ['view', 'export'], scope: 'all' },
];

/** «الأقسام: رفع طلب الشراء ومتابعة حالته» [PRC §9; EP §9.1] — department managers, over their own department. */
export const PROCUREMENT_DEPARTMENT_MANAGER_GRANTS: PermissionGrant[] = [{ resource: 'procurement.requests', actions: ['view', 'create', 'edit'], scope: 'department' }];
