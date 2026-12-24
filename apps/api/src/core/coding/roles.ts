import type { PermissionGrant, RoleDefinition } from '@eayni/shared';

/**
 * Who reads «سجل الترميز» [DECISIONS §47 C10, widened by the owner's decision §52 ز].
 * - `coding.register` (view): the rows a caller reads. Every staff account that belongs to a department reads the whole
 *   register, read only (`employee`, scope all — §52 ز; the route also asks for the account's department, so a technical
 *   account with none is still refused). Governance (its staff and its manager) and the executive keep scope all, a
 *   department manager his department (C10).
 * - `coding.register` (export): unchanged — Governance and the executive every number, a department manager his
 *   department's (C10). A staff member reads and does not export («مؤقت حتى اعتماد المالك»).
 * - `coding.register.details` (view): the rows a caller reads in full — title, issuer, reasons, the sender of an incoming
 *   document — whatever the document's own check says: what C10's readers read before §52 ز. Any other row shows its
 *   title and its link only to one who may open the document itself (core/coding/access.ts).
 * The registry screen is managed by `coding.registryEditors`, not by a grant (C1).
 */
const ALL: PermissionGrant[] = [
  { resource: 'coding.register', actions: ['view', 'export'], scope: 'all' },
  { resource: 'coding.register.details', actions: ['view'], scope: 'all' },
];
const DEPARTMENT: PermissionGrant[] = [
  { resource: 'coding.register', actions: ['view', 'export'], scope: 'department' },
  { resource: 'coding.register.details', actions: ['view'], scope: 'department' },
];
/** §52 ز: the base role of every employee — every row of the register, read only, its content behind its document. */
const EVERY_EMPLOYEE: PermissionGrant[] = [{ resource: 'coding.register', actions: ['view'], scope: 'all' }];

export const CODING_GRANTS_BY_ROLE: Record<string, PermissionGrant[]> = {
  employee: EVERY_EMPLOYEE,
  executive: ALL,
  gov_staff: ALL,
  gov_manager: ALL,
  department_manager: DEPARTMENT,
};

/**
 * The roles of the baseline with the coding grants added. Grants are seeded once per resource (`ensureCoreRoles` adds
 * only a resource the role was never seeded with): `employee` was never seeded `coding.register` and no role was ever
 * seeded `coding.register.details`, so a database seeded before §52 ز gains both at its next baseline (the definitions'
 * hash changes with them), and an admin's later edit of either grant is kept.
 */
export function withCodingGrants(roles: RoleDefinition[]): RoleDefinition[] {
  return roles.map((r) =>
    CODING_GRANTS_BY_ROLE[r.code] ? { ...r, grants: [...r.grants, ...CODING_GRANTS_BY_ROLE[r.code]!] } : r,
  );
}
