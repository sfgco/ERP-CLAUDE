import type { PermissionGrant, RoleDefinition } from '@eayni/shared';

/**
 * Governance roles [GOV §2; docs/GOV_PLAN.md §11; DECISIONS §34 Q1, Q2, Q21, Q27]. «موظف الحوكمة والرقابة» is implied for
 * every active member of the department `governance`, «مدير الحوكمة والرقابة» for its manager
 * (DEPARTMENT_MEMBER_IMPLIED_ROLES / DEPARTMENT_MANAGER_IMPLIED_ROLES). The services check the role codes; the grants
 * below only open Governance's own resources. Governance holds **no grant on another module's resources**: it reads
 * other departments only through its own API, where personal data is left out (answer b; plan §10).
 */
const GRANTS: PermissionGrant[] = [
  { resource: 'governance.tasks', actions: ['view', 'create', 'edit', 'approve'], scope: 'all' },
  { resource: 'governance.reports', actions: ['view', 'export'], scope: 'all' },
  // The core export builder's own gate; what may be exported is still `governance.reports:export` (plan §14).
  { resource: 'exports', actions: ['view', 'create'], scope: 'department' },
];

export const GOV_ROLES: RoleDefinition[] = [
  { code: 'gov_staff', nameAr: 'موظف الحوكمة والرقابة', system: true, departmentScoped: true, grants: GRANTS, fieldRules: [] },
  { code: 'gov_manager', nameAr: 'مدير الحوكمة والرقابة', system: true, departmentScoped: true, grants: GRANTS, fieldRules: [] },
];

/** The executive reads Governance's dashboards, registers and targets (Q21): view and export only. */
export const GOV_EXECUTIVE_GRANTS: PermissionGrant[] = [{ resource: 'governance.reports', actions: ['view', 'export'], scope: 'all' }];
