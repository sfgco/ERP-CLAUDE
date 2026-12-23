import type { PermissionGrant, RoleDefinition } from '@eayni/shared';

/**
 * «محاضر الاجتماعات» [EP §13; DECISIONS §47 NUM2 M8]: the coarse gate of `calendar.minutes`. The service decides each
 * record by its people — the organizer writes, the manager of the minutes' department approves, the meeting's invitees
 * read issued minutes — and the grants say who may ask at all:
 * - every employee views, creates and edits what concerns him (`own`);
 * - a department manager also approves, for his department;
 * - Governance (its staff and its manager) and the executive read every issued minutes (`all`).
 * The system admin holds none beyond the employee's: he reads minutes only as an invitee.
 */
export const MINUTES_GRANTS_BY_ROLE: Record<string, PermissionGrant[]> = {
  employee: [{ resource: 'calendar.minutes', actions: ['view', 'create', 'edit'], scope: 'own' }],
  department_manager: [{ resource: 'calendar.minutes', actions: ['view', 'approve'], scope: 'department' }],
  executive: [{ resource: 'calendar.minutes', actions: ['view'], scope: 'all' }],
  gov_staff: [{ resource: 'calendar.minutes', actions: ['view'], scope: 'all' }],
  gov_manager: [{ resource: 'calendar.minutes', actions: ['view'], scope: 'all' }],
};

/** The roles of the baseline with the minutes' grants added (seeded once per resource, like every module's grants). */
export function withMinutesGrants(roles: RoleDefinition[]): RoleDefinition[] {
  return roles.map((r) =>
    MINUTES_GRANTS_BY_ROLE[r.code] ? { ...r, grants: [...r.grants, ...MINUTES_GRANTS_BY_ROLE[r.code]!] } : r,
  );
}
