import type { PermissionGrant, RoleDefinition } from '@eayni/shared';

/**
 * Sustainability roles [SUS §13; docs/SUS_PLAN.md §5; DECISIONS §26]. System roles whose grants the admin may tune;
 * members of the department whose code is `sustainability` carry `sustainability_staff`, its manager carries
 * `sustainability_manager` (implied roles, never stored on the user). §13 «صلاحيات منفصلة للإضافة والتعديل والاطلاع
 * والاعتماد» = the core actions per resource. Scope `own` = records I registered or am assigned to.
 *
 * Operations and Finance hold no grant here: they act on the records in their queue through the stage rules of the
 * services (thin stages, Q1 and Q5).
 */
export const SUSTAINABILITY_ROLES: RoleDefinition[] = [
  {
    code: 'sustainability_staff',
    nameAr: 'موظف التنمية المستدامة',
    system: true,
    departmentScoped: false,
    grants: [
      { resource: 'sustainability.entities', actions: ['view', 'create', 'edit'], scope: 'department' },
      { resource: 'sustainability.initiatives', actions: ['view', 'create'], scope: 'department' },
      { resource: 'sustainability.initiatives', actions: ['edit'], scope: 'own' },
      { resource: 'sustainability.destruction', actions: ['view', 'create'], scope: 'department' },
      { resource: 'sustainability.destruction', actions: ['edit'], scope: 'own' },
      { resource: 'sustainability.receipts', actions: ['view'], scope: 'department' },
      // SU2: impact figures, KPIs and the dashboard are read by the whole department; certificates and the approved revenue too.
      { resource: 'sustainability.impact', actions: ['view'], scope: 'department' },
      { resource: 'sustainability.kpi', actions: ['view'], scope: 'department' },
      { resource: 'sustainability.dashboard', actions: ['view'], scope: 'department' },
      { resource: 'sustainability.certificates', actions: ['view'], scope: 'department' },
      { resource: 'sustainability.revenue', actions: ['view'], scope: 'department' },
      { resource: 'calendar', actions: ['view', 'create', 'edit'], scope: 'own' },
      { resource: 'tasks', actions: ['view', 'create', 'edit'], scope: 'own' },
    ],
    fieldRules: [],
  },
  {
    code: 'sustainability_manager',
    nameAr: 'مدير التنمية المستدامة',
    system: true,
    departmentScoped: true,
    grants: [
      { resource: 'sustainability.entities', actions: ['view', 'create', 'edit', 'delete'], scope: 'department' },
      { resource: 'sustainability.initiatives', actions: ['view', 'create', 'edit', 'delete'], scope: 'department' },
      { resource: 'sustainability.destruction', actions: ['view', 'create', 'edit', 'delete'], scope: 'department' },
      { resource: 'sustainability.receipts', actions: ['view', 'export'], scope: 'department' },
      { resource: 'sustainability.lists', actions: ['view', 'edit'], scope: 'department' },
      // «معامل الأثر قابلاً للتعديل من المسؤول المخول» [SUS §11; Q4]; targets «حسب الخطة» [SUS §3]; `approve` = issuing a certificate.
      { resource: 'sustainability.impact', actions: ['view', 'edit'], scope: 'department' },
      { resource: 'sustainability.kpi', actions: ['view', 'edit'], scope: 'department' },
      { resource: 'sustainability.dashboard', actions: ['view'], scope: 'department' },
      { resource: 'sustainability.reports', actions: ['view', 'export'], scope: 'department' },
      { resource: 'sustainability.certificates', actions: ['view', 'approve'], scope: 'department' },
      // No write action on revenue exists for any Sustainability role (golden rule 5).
      { resource: 'sustainability.revenue', actions: ['view'], scope: 'department' },
      { resource: 'exports', actions: ['view', 'create'], scope: 'department' },
      { resource: 'calendar', actions: ['view', 'create', 'edit'], scope: 'department' },
    ],
    fieldRules: [],
  },
];

/** «الإدارة العليا: الاطلاع والاعتماد حسب مصفوفة الصلاحيات» [SUS §13]. Added to the `executive` role by the baseline. */
export const SUSTAINABILITY_EXECUTIVE_GRANTS: PermissionGrant[] = [
  { resource: 'sustainability.entities', actions: ['view'], scope: 'all' },
  { resource: 'sustainability.initiatives', actions: ['view'], scope: 'all' },
  { resource: 'sustainability.destruction', actions: ['view'], scope: 'all' },
  { resource: 'sustainability.receipts', actions: ['view'], scope: 'all' },
  { resource: 'sustainability.impact', actions: ['view'], scope: 'all' },
  { resource: 'sustainability.kpi', actions: ['view'], scope: 'all' },
  { resource: 'sustainability.dashboard', actions: ['view'], scope: 'all' },
  { resource: 'sustainability.reports', actions: ['view', 'export'], scope: 'all' },
  { resource: 'sustainability.certificates', actions: ['view'], scope: 'all' },
  { resource: 'sustainability.revenue', actions: ['view'], scope: 'all' },
];
