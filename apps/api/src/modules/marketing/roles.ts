import type { PermissionGrant, RoleDefinition } from '@eayni/shared';

/**
 * Marketing roles [MKT §14; MARKETING_PLAN §5; DECISIONS §25]. System roles whose grants the admin may tune
 * (/admin/roles); segregation of duties stays in the services. Members of the department whose code is `marketing`
 * carry `marketing_staff`, its manager carries `marketing_manager` (implied roles, never stored on the user).
 *
 * Scope `own` = projects I own or am a member of («المشاريع المسندة إليه»); `department` = the Marketing department.
 * `marketing.projects:view` at department scope is the list and the basic card only (DECISIONS §25 Q13): the project
 * file opens for the owner, the members, whoever may edit the department's projects, and all-scope readers.
 */
const ACCOUNT_FIELDS = ['credentialLocation', 'twoFactorHolderUserId', 'recoveryOwner'];

export const MARKETING_ROLES: RoleDefinition[] = [
  {
    code: 'marketing_staff',
    nameAr: 'موظف التسويق',
    system: true,
    departmentScoped: false,
    grants: [
      { resource: 'marketing.projects', actions: ['view'], scope: 'department' },
      { resource: 'marketing.projects.file', actions: ['view', 'edit'], scope: 'own' },
      { resource: 'marketing.accounts', actions: ['view'], scope: 'own' },
      { resource: 'marketing.contracts', actions: ['view', 'create'], scope: 'own' },
      { resource: 'marketing.campaigns', actions: ['view', 'create', 'edit'], scope: 'own' },
      { resource: 'marketing.content', actions: ['view', 'create', 'edit'], scope: 'own' },
      { resource: 'marketing.plans', actions: ['view'], scope: 'department' },
      { resource: 'marketing.analysis', actions: ['view', 'create'], scope: 'own' },
      { resource: 'marketing.kpi', actions: ['view'], scope: 'own' },
      { resource: 'marketing.dashboard', actions: ['view'], scope: 'own' },
      { resource: 'marketing.reports', actions: ['view'], scope: 'own' },
      // «يقوم موظف التسويق بإضافة طلب المصروف» [MKT §8.2.1]; sending to Finance / Procurement is the manager's (Q6).
      // M3: tracking links and results on own campaigns; leads to Sales; the asset library (uploads wait for approval).
      { resource: 'marketing.tracking', actions: ['view', 'create'], scope: 'own' },
      { resource: 'marketing.leads', actions: ['view', 'create'], scope: 'own' },
      { resource: 'marketing.assets', actions: ['view', 'create'], scope: 'department' },
      { resource: 'marketing.expenses', actions: ['view', 'create'], scope: 'own' },
      { resource: 'marketing.procurement', actions: ['view', 'create'], scope: 'own' },
      { resource: 'calendar', actions: ['view', 'create', 'edit'], scope: 'own' },
      // «الموظف يستطيع إضافة مهمة لنفسه» [MKT §11]: `own` lets him assign a task to himself only.
      { resource: 'tasks', actions: ['view', 'create', 'edit'], scope: 'own' },
    ],
    fieldRules: [{ resource: 'marketing.accounts', fields: ACCOUNT_FIELDS, view: true, edit: false }],
  },
  {
    code: 'marketing_manager',
    nameAr: 'مدير التسويق',
    system: true,
    departmentScoped: true,
    grants: [
      { resource: 'marketing.projects', actions: ['view', 'create', 'edit', 'delete'], scope: 'department' },
      { resource: 'marketing.projects.file', actions: ['view', 'edit'], scope: 'department' },
      { resource: 'marketing.accounts', actions: ['view', 'create', 'edit', 'delete'], scope: 'department' },
      { resource: 'marketing.contracts', actions: ['view', 'create', 'edit', 'delete'], scope: 'department' },
      { resource: 'marketing.campaigns', actions: ['view', 'create', 'edit', 'delete'], scope: 'department' },
      // `approve` on content = marking a piece «منشور» [MKT §2.7; DECISIONS §25 Q11].
      { resource: 'marketing.content', actions: ['view', 'create', 'edit', 'approve', 'delete'], scope: 'department' },
      // `edit` on plans includes sending them to top management; the decision itself is `approve` (executive).
      { resource: 'marketing.plans', actions: ['view', 'create', 'edit'], scope: 'department' },
      // «تحديد المؤشرات والمستهدفات» [MKT §14]: forms, metric definitions and targets are `edit`.
      { resource: 'marketing.analysis', actions: ['view', 'create', 'edit'], scope: 'department' },
      { resource: 'marketing.kpi', actions: ['view', 'edit'], scope: 'department' },
      { resource: 'marketing.dashboard', actions: ['view'], scope: 'department' },
      { resource: 'marketing.reports', actions: ['view', 'export'], scope: 'department' },
      // `approve` on a request = reviewing it and sending it to Finance / Procurement (DECISIONS §25 Q6).
      { resource: 'marketing.tracking', actions: ['view', 'create', 'edit'], scope: 'department' },
      { resource: 'marketing.leads', actions: ['view', 'create'], scope: 'department' },
      { resource: 'marketing.assets', actions: ['view', 'create', 'approve', 'delete'], scope: 'department' },
      { resource: 'marketing.expenses', actions: ['view', 'create', 'edit', 'approve'], scope: 'department' },
      { resource: 'marketing.procurement', actions: ['view', 'create', 'edit', 'approve'], scope: 'department' },
      { resource: 'marketing.lists', actions: ['view', 'edit'], scope: 'department' },
      { resource: 'exports', actions: ['view', 'create'], scope: 'department' },
      { resource: 'calendar', actions: ['view', 'create', 'edit'], scope: 'department' },
    ],
    fieldRules: [{ resource: 'marketing.accounts', fields: ACCOUNT_FIELDS, view: true, edit: true }],
  },
];

/**
 * «الإدارة العليا: الاطلاع على الخطط والتقارير ومؤشرات الأداء واعتماد الخطط» [MKT §14]. Added to the `executive` role by
 * the baseline. No grant on platform accounts.
 */
export const MARKETING_EXECUTIVE_GRANTS: PermissionGrant[] = [
  { resource: 'marketing.projects', actions: ['view'], scope: 'all' },
  { resource: 'marketing.projects.file', actions: ['view'], scope: 'all' },
  { resource: 'marketing.contracts', actions: ['view'], scope: 'all' },
  { resource: 'marketing.campaigns', actions: ['view'], scope: 'all' },
  { resource: 'marketing.content', actions: ['view'], scope: 'all' },
  { resource: 'marketing.plans', actions: ['view', 'approve'], scope: 'all' },
  { resource: 'marketing.analysis', actions: ['view'], scope: 'all' },
  { resource: 'marketing.kpi', actions: ['view'], scope: 'all' },
  { resource: 'marketing.dashboard', actions: ['view'], scope: 'all' },
  { resource: 'marketing.reports', actions: ['view', 'export'], scope: 'all' },
  { resource: 'marketing.tracking', actions: ['view'], scope: 'all' },
  { resource: 'marketing.leads', actions: ['view'], scope: 'all' },
  { resource: 'marketing.assets', actions: ['view'], scope: 'all' },
  { resource: 'marketing.expenses', actions: ['view'], scope: 'all' },
  { resource: 'marketing.procurement', actions: ['view'], scope: 'all' },
];
