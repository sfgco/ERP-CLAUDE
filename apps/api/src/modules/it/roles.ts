import type { PermissionGrant, RoleDefinition } from '@eayni/shared';

/**
 * IT roles [IT §7; docs/IT_PLAN.md §5; DECISIONS §32 plan §12]. Every member of the department whose code is `it`
 * already carries «موظف التقنية» (`it_staff`, implied since H3b — DECISIONS §22 note 3; the role stays in the core list
 * where H3b put it and the module adds its grants in bootstrap). Its manager carries «مدير التقنية» (`it_manager`,
 * implied, new in it1) — the same person who manages the department today.
 *
 * Neither role holds an `approve` right on money: contract values, subscription costs and budgets are information,
 * spending is Finance's request (FIN §11, §12; plan §5.3 rule 4). The services check role codes, not grants alone.
 */
export const IT_STAFF_GRANTS: PermissionGrant[] = [
  { resource: 'it.support', actions: ['view', 'edit'], scope: 'all' },
  { resource: 'it.settings', actions: ['view'], scope: 'all' },
  { resource: 'it.assets', actions: ['view', 'edit'], scope: 'all' },
  // it3: systems and outages are recorded by staff; contracts are read (the IT manager records them).
  { resource: 'it.systems', actions: ['view', 'edit'], scope: 'all' },
  { resource: 'it.contracts', actions: ['view'], scope: 'all' },
  // it4: projects are read by IT; the project manager (an IT member) writes his own — checked in the service.
  { resource: 'it.projects', actions: ['view', 'edit'], scope: 'all' },
  // it5: the register of vulnerabilities, incidents and backups is IT's work; account facts are the manager's (service).
  { resource: 'it.security', actions: ['view', 'edit'], scope: 'all' },
  { resource: 'it.reports', actions: ['view'], scope: 'all' },
];

export const IT_ROLES: RoleDefinition[] = [
  {
    code: 'it_manager',
    nameAr: 'مدير التقنية',
    system: true,
    departmentScoped: true,
    grants: [
      { resource: 'it.offboarding', actions: ['view', 'edit'], scope: 'all' },
      { resource: 'it.support', actions: ['view', 'edit', 'approve'], scope: 'all' },
      { resource: 'it.settings', actions: ['view', 'edit'], scope: 'all' },
      { resource: 'it.assets', actions: ['view', 'edit'], scope: 'all' },
      { resource: 'it.systems', actions: ['view', 'edit'], scope: 'all' },
      { resource: 'it.contracts', actions: ['view', 'edit'], scope: 'all' },
      { resource: 'it.projects', actions: ['view', 'edit'], scope: 'all' },
      { resource: 'it.security', actions: ['view', 'edit'], scope: 'all' },
      { resource: 'it.reports', actions: ['view', 'export'], scope: 'all' },
    ],
    fieldRules: [],
  },
];

/** «الإدارة التنفيذية» reads everything in IT and edits nothing [plan §5.2]. */
export const IT_EXECUTIVE_GRANTS: PermissionGrant[] = [
  { resource: 'it.support', actions: ['view'], scope: 'all' },
  { resource: 'it.settings', actions: ['view'], scope: 'all' },
  { resource: 'it.assets', actions: ['view'], scope: 'all' },
  { resource: 'it.systems', actions: ['view'], scope: 'all' },
  { resource: 'it.contracts', actions: ['view'], scope: 'all' },
  // it4 [Q7]: «قبول الإدارة للمخرجات» — the executive approves project deliverables.
  { resource: 'it.projects', actions: ['view', 'approve'], scope: 'all' },
  // it5: the security panel (counts of account facts), the dashboard, KPIs and reports — read and export only.
  { resource: 'it.security', actions: ['view'], scope: 'all' },
  { resource: 'it.reports', actions: ['view', 'export'], scope: 'all' },
];
