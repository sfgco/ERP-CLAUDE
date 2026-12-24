/**
 * RBAC model (CLAUDE.md "Platform core → RBAC", HR §6, EP §16):
 * permission = resource × action × scope, plus field-level rules for sensitive fields.
 * "Direct manager" and "team" come from the org chart, never from a role (DECISIONS §4).
 */
export const ACTIONS = ['view', 'create', 'edit', 'approve', 'delete', 'export'] as const;
export type Action = (typeof ACTIONS)[number];

export const SCOPES = ['own', 'team', 'department', 'all'] as const;
export type Scope = (typeof SCOPES)[number];
export const SCOPE_RANK: Record<Scope, number> = { own: 0, team: 1, department: 2, all: 3 };

/** Resources known to the platform core. Modules add their own in their packages. */
export const CORE_RESOURCES = [
  'users',
  'roles',
  'settings',
  'audit',
  'outbox',
  'org.departments',
  'org.units',
  'org.branches',
  'org.sites',
  'org.positions',
  'holidays',
  'workflows',
  'files',
  'notifications',
  'tasks',
  'calendar',
  // «محاضر الاجتماعات» [EP §13; DECISIONS §47 NUM2 M8]: the minutes of a calendar meeting, coded MIN-MTG at approval.
  'calendar.minutes',
  'documents',
  'comments',
  'drafts',
  'exports',
  'tickets',
  'news',
  'hr.reports',
] as const;
export type CoreResource = (typeof CORE_RESOURCES)[number];
/** Any resource id (core or module). */
export type Resource = string;

export interface PermissionGrant {
  resource: Resource;
  actions: Action[];
  scope: Scope;
}

/** Field-level rule: which fields of a resource a role may view / edit. Absent → governed by the grant alone. */
export interface FieldRule {
  resource: Resource;
  fields: string[];
  view: boolean;
  edit: boolean;
}

export interface RoleDefinition {
  code: string;
  nameAr: string;
  /** System roles are seeded and cannot be deleted; their grants can still be edited by the admin. */
  system: boolean;
  /** When true the role is assigned together with a departmentId and all its department-scoped grants apply to it. */
  departmentScoped: boolean;
  grants: PermissionGrant[];
  fieldRules: FieldRule[];
}

/** Role assignment stored on a user. `implied` marks a role derived at runtime (see DEPARTMENT_MANAGER_IMPLIED_ROLES). */
export interface RoleAssignment {
  role: string;
  departmentId?: string;
  implied?: boolean;
}

/**
 * Roles a department manager carries implicitly for a given department code (DECISIONS §20 change 3): the
 * manager of the Sales department always has Sales-manager rights, so there is never a Sales manager without them.
 * Resolved by the RBAC service for permissions, field rules and role codes; never stored on the user.
 */
export const DEPARTMENT_MANAGER_IMPLIED_ROLES: Record<string, string> = {
  sales: 'sales_manager',
  // M1 [MKT §14, DECISIONS §25]: the manager of the Marketing department is «مدير التسويق».
  marketing: 'marketing_manager',
  // SU1 [SUS §13, DECISIONS §26]: the manager of «التنمية المستدامة والشراكات».
  sustainability: 'sustainability_manager',
  // C1 [CS §6.12, DECISIONS §27]: the manager of the Customer Service department is «مدير خدمة العملاء».
  cs: 'cs_manager',
  // O1 [OPS §7, DECISIONS §28 Q11]: the manager of the Operations department is «مدير التشغيل».
  ops: 'ops_manager',
  // P1 [PRC §9, DECISIONS §31]: the manager of the Procurement department is «مدير المشتريات» — the seat Sales and
  // Marketing gave by department code until now becomes a role (PRC_PLAN §5.1).
  procurement: 'procurement_manager',
  // it1 [IT §7; DECISIONS §32 plan §12]: the manager of «التقنية» is «مدير التقنية» — the same person as today.
  it: 'it_manager',
  // l1 [LEG; DECISIONS §33 a]: the manager of «الشؤون القانونية» is «مدير الشؤون القانونية».
  legal: 'legal_manager',
  // g1 [GOV §2; DECISIONS §34 Q1, Q27]: the manager of «الحوكمة والرقابة» is «مدير الحوكمة والرقابة».
  governance: 'gov_manager',
  // b1 [BD §1; DECISIONS §35 Q21, Q38]: the manager of «تطوير الأعمال» is «مدير تطوير الأعمال».
  business_development: 'bd_manager',
};

/**
 * Roles every active member of a department carries implicitly (DECISIONS §20, S1 approval fix 2): placing someone
 * in the Sales department (HR, org chart) is what makes them a Sales rep; no separate grant is needed.
 */
export const DEPARTMENT_MEMBER_IMPLIED_ROLES: Record<string, string> = {
  sales: 'sales_rep',
  // M1 [MKT §14]: every member of the Marketing department is «موظف التسويق».
  marketing: 'marketing_staff',
  // SU1 [SUS §13]: every member of the Sustainability department is «موظف التنمية المستدامة».
  sustainability: 'sustainability_staff',
  // C1 [CS §6.12]: every member of the Customer Service department is «موظف خدمة العملاء».
  cs: 'cs_agent',
  // O1 [OPS §7, DECISIONS §28 Q11]: every member of Operations is at least «الموظف الميداني» (the narrowest role);
  // «موظف التشغيل» (`ops_staff`) is granted explicitly by the system admin.
  ops: 'ops_field',
  // P1 [PRC §9, DECISIONS §31]: every member of the Procurement department is «موظف المشتريات».
  procurement: 'procurement_staff',
  // H3b [HR §3.10.6]: anyone in the IT department works the thin offboarding queue (accounts, assets) — IT §7.3.
  it: 'it_staff',
  // l1 [LEG §1; DECISIONS §33 a]: every member of «الشؤون القانونية» is «الموظف القانوني».
  legal: 'legal_officer',
  // g1 [GOV §2; DECISIONS §34 Q1]: every member of «الحوكمة والرقابة» is «موظف الحوكمة والرقابة».
  governance: 'gov_staff',
  // b1 [BD §1; DECISIONS §35 Q9]: every member of «تطوير الأعمال» is «موظف تطوير الأعمال».
  business_development: 'bd_staff',
};

export const ALL_ACTIONS: Action[] = [...ACTIONS];

export function maxScope(a: Scope | undefined, b: Scope): Scope {
  if (!a) return b;
  return SCOPE_RANK[a] >= SCOPE_RANK[b] ? a : b;
}

/** Core role codes (DECISIONS §4). Module roles (sales_rep, ops_field…) are added by their modules. */
export const CORE_ROLE_CODES = [
  'system_admin',
  'employee',
  'department_manager',
  'hr_officer',
  'hr_manager',
  'finance_staff',
  'finance_manager',
  'executive',
] as const;
export type CoreRoleCode = (typeof CORE_ROLE_CODES)[number];

/**
 * Which roles a user holding a given role may assign to others (security review A5). The union over the
 * actor's roles is the whitelist; anything outside it is refused by the API. The system admin may assign
 * every role; HR assigns only the two roles it needs for the org chart (DECISIONS §4). '*' = any known role.
 */
export const GRANTABLE_ROLES: Record<string, readonly string[] | '*'> = {
  system_admin: '*',
  hr_officer: ['employee', 'department_manager'],
  hr_manager: ['employee', 'department_manager'],
};

export function grantableRolesFor(actorRoles: readonly string[]): Set<string> | '*' {
  const out = new Set<string>();
  for (const r of actorRoles) {
    const g = GRANTABLE_ROLES[r];
    if (g === '*') return '*';
    for (const code of g ?? []) out.add(code);
  }
  return out;
}

/**
 * Grants every direct manager gets implicitly, scoped to their team (direct reports from the org
 * chart), without holding any role (DECISIONS §4; EP §10, EP §16). Applied by the RBAC service when the
 * user has at least one direct report.
 */
/**
 * Fields that are hidden unless an assigned role has an explicit `view: true` rule for them (go-live review E1).
 * Default-deny: a scope grant alone never reveals them.
 */
export const SENSITIVE_FIELDS_BY_RESOURCE: Record<string, readonly string[]> = {
  'hr.employees': ['identity.number', 'religion', 'birthDate', 'basicSalaryHalalas', 'allowances', 'bank', 'pregnancy'],
  // H3b (HR_PLAN §6): salary data on requisitions and offers, settlement amounts, applicant identity numbers.
  'hr.recruitment': ['salaryRange', 'identityNumber'],
  'hr.offers': ['basicSalaryHalalas', 'allowances'],
  'hr.offboarding': ['settlement'],
  // M1 [MKT §7.1, §15.11; MARKETING_PLAN §5]: where a platform login is kept and who holds its second factor.
  'marketing.accounts': ['credentialLocation', 'twoFactorHolderUserId', 'recoveryOwner'],
  // [DECISIONS §51 (ب)] «سعر التكلفة»: Procurement, Finance and the executive only; everyone else reads the minimum price.
  'procurement.prices': ['costHalalas'],
};

export const TEAM_LEAD_GRANTS: PermissionGrant[] = [
  { resource: 'hr.employees', actions: ['view'], scope: 'team' },
  { resource: 'tasks', actions: ['view', 'create', 'edit'], scope: 'team' },
  { resource: 'hr.requests', actions: ['view'], scope: 'team' },
  { resource: 'hr.reports', actions: ['view'], scope: 'team' },
  // H2 [HR §3.4, HR_PLAN §6]: a direct manager follows the team's attendance and leave balances (no coordinates).
  { resource: 'hr.attendance', actions: ['view'], scope: 'team' },
  { resource: 'hr.attendance.reports', actions: ['view'], scope: 'team' },
  { resource: 'hr.leave', actions: ['view'], scope: 'team' },
  { resource: 'hr.shifts', actions: ['view'], scope: 'team' },
  // H3a [HR §3.7, §3.8, HR_PLAN §6]: a direct manager sets goals, scores appraisals, follows plans, drafts actions, nominates to courses.
  { resource: 'hr.goals', actions: ['view', 'create', 'edit'], scope: 'team' },
  { resource: 'hr.appraisals', actions: ['view', 'edit'], scope: 'team' },
  { resource: 'hr.improvement_plans', actions: ['view', 'create', 'edit'], scope: 'team' },
  { resource: 'hr.discipline', actions: ['view', 'create'], scope: 'team' },
  { resource: 'hr.training', actions: ['view'], scope: 'team' },
];
