import { z } from 'zod';
import { objectIdSchema } from './common';

/**
 * Operations [OPS; docs/OPS_PLAN.md; DECISIONS §28]. Shared enums, labels and request schemas of the department.
 * Arabic labels in «…» are verbatim from the spec.
 */

// ---- Roles [OPS §7; DECISIONS §28 Q11] -------------------------------------------------------------
/**
 * «مدير التشغيل» (implied for the department manager), «موظف التشغيل» (granted by the system admin), «الموظف الميداني»
 * (implied for every member of the department — the narrowest). The three thin stages built before the module (Sales,
 * Sustainability, Customer Service) use these relations: `ops_staff` for the desk (staff and manager), `ops_manager`.
 */
export const OPS_ROLE_CODES = ['ops_manager', 'ops_staff', 'ops_field'] as const;
export type OpsRoleCode = (typeof OPS_ROLE_CODES)[number];
export const OPS_ROLE_AR: Record<OpsRoleCode, string> = {
  ops_manager: 'مدير التشغيل',
  ops_staff: 'موظف التشغيل',
  ops_field: 'الموظف الميداني',
};
/** Stage relations a user carries on the Operations stage of any source record (from their role codes, implied included). */
export function opsStageRelations(roleCodes: readonly string[]): string[] {
  const manager = roleCodes.includes('ops_manager');
  const desk = manager || roleCodes.includes('ops_staff');
  return [...(desk ? ['ops_staff'] : []), ...(manager ? ['ops_manager'] : [])];
}

// ---- Intake [OPS §2.1; Q1] ---------------------------------------------------------------------------
export const OPS_SOURCE_TYPES = ['sales_request', 'sus_initiative', 'sus_destruction', 'cs_transfer'] as const;
export type OpsSourceType = (typeof OPS_SOURCE_TYPES)[number];
/** «القسم المحيل» of each source. */
export const OPS_SOURCE_DEPARTMENT: Record<OpsSourceType, string> = {
  sales_request: 'sales',
  sus_initiative: 'sustainability',
  sus_destruction: 'sustainability',
  cs_transfer: 'cs',
};
export const OPS_SOURCE_AR: Record<OpsSourceType, string> = {
  sales_request: 'طلب خدمة من المبيعات',
  sus_initiative: 'مبادرة',
  sus_destruction: 'طلب إتلاف مواد مجاناً',
  cs_transfer: 'طلب محال من خدمة العملاء',
};
export const OPS_DEPARTMENT_AR: Record<string, string> = {
  sales: 'المبيعات',
  sustainability: 'التنمية المستدامة والشراكات',
  cs: 'خدمة العملاء',
  procurement: 'المشتريات',
};

/** «حالات الطلب» [OPS §2.1] — the codes the Sales and Sustainability workflows already use for the Operations stage. */
export const OPS_REQUEST_STATE_AR: Record<string, string> = {
  ops_new: 'جديد',
  ops_review: 'قيد المراجعة',
  ops_scheduled: 'مجدول',
  ops_in_progress: 'قيد التنفيذ',
  ops_completed: 'مكتمل',
  ops_postponed: 'مؤجل',
  ops_cancelled: 'ملغي',
  ops_rejected: 'مرفوض',
};

/**
 * Where a source record stands for Operations, whatever its own workflow (the §5 rows «الجديدة والمعلقة والمتأخرة
 * والمكتملة»): `new` — nobody in Operations has acted yet; `in_progress` — Operations is working on it; `waiting` — it
 * waits on the referring department (price, answer, resend); `completed` — Operations finished its part; `closed` —
 * cancelled, rejected or withdrawn.
 */
export const OPS_PHASES = ['new', 'in_progress', 'waiting', 'completed', 'closed'] as const;
export type OpsPhase = (typeof OPS_PHASES)[number];
export const OPS_PHASE_AR: Record<OpsPhase, string> = {
  new: 'جديد',
  in_progress: 'قيد العمل',
  waiting: 'بانتظار القسم المحيل',
  completed: 'مكتمل',
  closed: 'مغلق',
};
/** Phases that count as «معلقة» (open for Operations). */
export const OPS_OPEN_PHASES: readonly OpsPhase[] = ['new', 'in_progress', 'waiting'];

/** A field an Operations action asks for (the Operations page renders the form from this list). */
export const OPS_FIELD_KINDS = ['datetime', 'date', 'text', 'textarea', 'kg', 'number', 'files', 'user', 'receipt'] as const;
export type OpsFieldKind = (typeof OPS_FIELD_KINDS)[number];
export interface OpsActionField {
  key: string;
  kind: OpsFieldKind;
  labelAr: string;
  required: boolean;
}
export interface OpsActionDescriptor {
  code: string;
  labelAr: string;
  requireReason: boolean;
  fields: OpsActionField[];
}

export const listOpsJobsQuerySchema = z
  .object({
    source: z.enum(OPS_SOURCE_TYPES).optional(),
    department: z.string().trim().max(40).optional(),
    phase: z.enum(OPS_PHASES).optional(),
    open: z.enum(['true']).optional(),
    late: z.enum(['true']).optional(),
    region: z.string().trim().max(60).optional(),
    city: z.string().trim().max(60).optional(),
    service: z.string().trim().max(80).optional(),
    assigneeUserId: objectIdSchema.optional(),
    unassigned: z.enum(['true']).optional(),
    mine: z.enum(['true']).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    q: z.string().trim().max(120).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();
export type ListOpsJobsQuery = z.infer<typeof listOpsJobsQuerySchema>;

/** Operations' own data on a job: «الموظف المسؤول عن التنفيذ», the site, «الموعد المقترح للتنفيذ», notes. */
export const updateOpsJobSchema = z
  .object({
    assigneeUserId: objectIdSchema.nullable().optional(),
    teamId: objectIdSchema.nullable().optional(),
    reason: z.string().trim().max(500).optional(),
    region: z.string().trim().max(60).optional(),
    city: z.string().trim().max(60).optional(),
    address: z.string().trim().max(500).optional(),
    lat: z.number().min(-90).max(90).nullable().optional(),
    lng: z.number().min(-180).max(180).nullable().optional(),
    proposedAt: z.string().datetime({ offset: true }).nullable().optional(),
    notes: z.string().trim().max(2000).optional(),
    addAttachmentIds: z.array(objectIdSchema).max(20).optional(),
  })
  .strict();
export type UpdateOpsJobInput = z.infer<typeof updateOpsJobSchema>;

/** One Operations action on a source record, through the source's port. */
export const opsJobActionSchema = z
  .object({
    action: z.string().trim().min(1).max(40),
    reason: z.string().trim().max(2000).optional(),
    note: z.string().trim().max(2000).optional(),
    values: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();
export type OpsJobActionInput = z.infer<typeof opsJobActionSchema>;

// ---- Lists and settings [Q5, Q10, Q12] -----------------------------------------------------------
/** «المدينة أو المحافظة» per region (Q5): empty until the owner lists the cities; free text meanwhile. */
export const opsCitiesSchema = z.record(z.string().trim().min(1).max(60), z.array(z.string().trim().min(1).max(60)).max(300));

export const opsTeamSchema = z
  .object({
    nameAr: z.string().trim().min(2).max(80),
    leaderUserId: objectIdSchema.optional(),
    memberUserIds: z.array(objectIdSchema).max(50).default([]),
    active: z.boolean().default(true),
  })
  .strict();
export type OpsTeamInput = z.infer<typeof opsTeamSchema>;

/** Settings the Operations manager edits on `/ops/settings` (the others stay with the system admin). */
export const OPS_MANAGER_SETTINGS = ['ops.cities', 'ops.scheduleWithinBusinessDays', 'ops.lateGraceHours', 'ops.visitReminderMinutes', 'ops.requireLocation'] as const;
export const setOpsSettingSchema = z.object({ value: z.unknown() }).strict();
