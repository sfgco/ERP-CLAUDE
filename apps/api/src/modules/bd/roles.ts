import type { PermissionGrant, RoleDefinition } from '@eayni/shared';

/**
 * Business Development roles [BD §1; docs/BD_PLAN.md §15; DECISIONS §35]. «موظف تطوير الأعمال» is implied for every
 * active member of the department `business_development`, «مدير تطوير الأعمال» for its manager
 * (DEPARTMENT_MEMBER_IMPLIED_ROLES / DEPARTMENT_MANAGER_IMPLIED_ROLES). The services check the role codes; the grants
 * below only open BD's own resources. BD holds **no grant on another module's resources**: it reads other departments
 * only through its own door, where personal data and salaries are left out (answers b, c, f).
 */
const GRANTS: PermissionGrant[] = [
  { resource: 'bd.records', actions: ['view', 'create', 'edit', 'approve'], scope: 'all' },
  { resource: 'bd.reports', actions: ['view', 'export'], scope: 'all' },
  // The core export builder's own gate; what may be exported is still `bd.reports:export` (plan §16).
  { resource: 'exports', actions: ['view', 'create'], scope: 'department' },
];

export const BD_ROLES: RoleDefinition[] = [
  { code: 'bd_staff', nameAr: 'موظف تطوير الأعمال', system: true, departmentScoped: true, grants: GRANTS, fieldRules: [] },
  { code: 'bd_manager', nameAr: 'مدير تطوير الأعمال', system: true, departmentScoped: true, grants: GRANTS, fieldRules: [] },
];

/** The executive reads BD's dashboard, registers, KPIs and alerts (Q36): view and export only. */
export const BD_EXECUTIVE_GRANTS: PermissionGrant[] = [{ resource: 'bd.reports', actions: ['view', 'export'], scope: 'all' }];
