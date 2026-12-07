import type { RoleDefinition } from '@eayni/shared';

/**
 * Legal roles [LEG §1; docs/LEGAL_PLAN.md §5.1; DECISIONS §33 a, Q25]. «الموظف القانوني» is implied for every active
 * member of the department `legal`, «مدير الشؤون القانونية» for its manager (DEPARTMENT_MEMBER_IMPLIED_ROLES /
 * DEPARTMENT_MANAGER_IMPLIED_ROLES). The senders hold no role: the four departments are recognised by code (Q5).
 * The executive and the system admin hold no Legal grant (answer d). The services check role codes and department
 * membership, never grants alone.
 */
export const LEGAL_ROLES: RoleDefinition[] = [
  {
    code: 'legal_officer',
    nameAr: 'الموظف القانوني',
    system: true,
    departmentScoped: true,
    grants: [
      { resource: 'legal.requests', actions: ['view', 'edit'], scope: 'all' },
      { resource: 'legal.mail', actions: ['view', 'edit'], scope: 'all' },
      { resource: 'legal.settings', actions: ['view'], scope: 'all' },
      { resource: 'legal.reports', actions: ['view', 'export'], scope: 'all' },
      // The core export builder's own gate; what may be exported is still `legal.reports:export` (plan §7.3).
      { resource: 'exports', actions: ['view', 'create'], scope: 'department' },
    ],
    fieldRules: [],
  },
  {
    code: 'legal_manager',
    nameAr: 'مدير الشؤون القانونية',
    system: true,
    departmentScoped: true,
    grants: [
      { resource: 'legal.requests', actions: ['view', 'edit'], scope: 'all' },
      { resource: 'legal.mail', actions: ['view', 'edit'], scope: 'all' },
      { resource: 'legal.settings', actions: ['view', 'edit'], scope: 'all' },
      { resource: 'legal.reports', actions: ['view', 'export'], scope: 'all' },
      { resource: 'exports', actions: ['view', 'create'], scope: 'department' },
    ],
    fieldRules: [],
  },
];
