import type { PermissionGrant, RoleDefinition } from '@eayni/shared';

/**
 * Who reads «سجل الترميز» [the owner's request for NUM1; DECISIONS §47 C10]: Governance (its staff and its manager) and
 * the executive see every number, a department manager sees his department's. Everyone else is refused (403). The
 * registry screen is managed by `coding.registryEditors`, not by a grant (C1).
 */
const ALL: PermissionGrant[] = [{ resource: 'coding.register', actions: ['view', 'export'], scope: 'all' }];
const DEPARTMENT: PermissionGrant[] = [
  { resource: 'coding.register', actions: ['view', 'export'], scope: 'department' },
];

export const CODING_GRANTS_BY_ROLE: Record<string, PermissionGrant[]> = {
  executive: ALL,
  gov_staff: ALL,
  gov_manager: ALL,
  department_manager: DEPARTMENT,
};

/** The roles of the baseline with the coding grants added (seeded once per resource, like every module's grants). */
export function withCodingGrants(roles: RoleDefinition[]): RoleDefinition[] {
  return roles.map((r) =>
    CODING_GRANTS_BY_ROLE[r.code] ? { ...r, grants: [...r.grants, ...CODING_GRANTS_BY_ROLE[r.code]!] } : r,
  );
}
