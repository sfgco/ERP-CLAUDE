import type { PermissionGrant, RoleDefinition } from '@eayni/shared';

/**
 * Operations roles [OPS §7; docs/OPS_PLAN.md §5; DECISIONS §28 Q11]. System roles whose grants the admin may tune.
 * Members of the department whose code is `ops` carry `ops_field` (implied), its manager carries `ops_manager`
 * (implied); `ops_staff` is granted by the system admin.
 *
 *  «مدير التشغيل: إدارة الطلبات والموارد والموظفين والجدولة والتقارير»
 *  «موظف التشغيل: متابعة الطلبات وتنفيذ المهام وتحديث البيانات» — staff schedule and assign (Q11 confirmed)
 *  «الموظف الميداني: عرض المهام المسندة إليه وتسجيل الزيارات والصور والأوزان والموقع» — own scope only
 *
 * Only the manager adds, imports or retires containers and vehicles, manages teams and exports reports (`approve` /
 * `create` on those resources); the service enforces the rest whatever the grants say.
 */
export const OPS_ROLES: RoleDefinition[] = [
  {
    code: 'ops_field',
    nameAr: 'الموظف الميداني',
    system: true,
    departmentScoped: false,
    grants: [
      { resource: 'ops.visits', actions: ['view', 'edit'], scope: 'own' },
      { resource: 'ops.receipts', actions: ['view', 'create'], scope: 'own' },
      { resource: 'ops.containers', actions: ['view'], scope: 'own' },
      { resource: 'tasks', actions: ['view', 'edit'], scope: 'own' },
      { resource: 'calendar', actions: ['view'], scope: 'own' },
    ],
    fieldRules: [],
  },
  {
    code: 'ops_staff',
    nameAr: 'موظف التشغيل',
    system: true,
    departmentScoped: false,
    grants: [
      { resource: 'ops.jobs', actions: ['view', 'edit'], scope: 'department' },
      { resource: 'ops.visits', actions: ['view', 'create', 'edit'], scope: 'department' },
      { resource: 'ops.receipts', actions: ['view', 'create'], scope: 'department' },
      { resource: 'ops.containers', actions: ['view', 'edit'], scope: 'department' },
      { resource: 'ops.vehicles', actions: ['view', 'edit'], scope: 'department' },
      { resource: 'ops.teams', actions: ['view'], scope: 'department' },
      { resource: 'ops.lists', actions: ['view'], scope: 'department' },
      { resource: 'tasks', actions: ['view', 'create', 'edit'], scope: 'own' },
      { resource: 'calendar', actions: ['view', 'create', 'edit'], scope: 'own' },
    ],
    fieldRules: [],
  },
  {
    code: 'ops_manager',
    nameAr: 'مدير التشغيل',
    system: true,
    departmentScoped: true,
    grants: [
      { resource: 'ops.jobs', actions: ['view', 'edit', 'approve'], scope: 'department' },
      { resource: 'ops.visits', actions: ['view', 'create', 'edit', 'approve'], scope: 'department' },
      { resource: 'ops.receipts', actions: ['view', 'create', 'approve'], scope: 'department' },
      { resource: 'ops.containers', actions: ['view', 'create', 'edit', 'approve'], scope: 'department' },
      { resource: 'ops.vehicles', actions: ['view', 'create', 'edit', 'approve'], scope: 'department' },
      { resource: 'ops.teams', actions: ['view', 'create', 'edit'], scope: 'department' },
      { resource: 'ops.lists', actions: ['view', 'edit'], scope: 'department' },
      { resource: 'ops.dashboard', actions: ['view'], scope: 'department' },
      { resource: 'ops.reports', actions: ['view', 'export'], scope: 'department' },
      { resource: 'exports', actions: ['view', 'create'], scope: 'department' },
      { resource: 'tasks', actions: ['view', 'create', 'edit'], scope: 'department' },
      { resource: 'calendar', actions: ['view', 'create', 'edit'], scope: 'department' },
    ],
    fieldRules: [],
  },
];

/** «الإدارة التنفيذية» reads everything of Operations and exports its reports (DECISIONS §28 Q15). */
export const OPS_EXECUTIVE_GRANTS: PermissionGrant[] = [
  { resource: 'ops.jobs', actions: ['view'], scope: 'all' },
  { resource: 'ops.visits', actions: ['view'], scope: 'all' },
  { resource: 'ops.receipts', actions: ['view'], scope: 'all' },
  { resource: 'ops.containers', actions: ['view'], scope: 'all' },
  { resource: 'ops.vehicles', actions: ['view'], scope: 'all' },
  { resource: 'ops.dashboard', actions: ['view'], scope: 'all' },
  { resource: 'ops.reports', actions: ['view', 'export'], scope: 'all' },
];
