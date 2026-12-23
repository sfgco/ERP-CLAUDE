import { z } from 'zod';
import { PRIORITIES, TASK_STATUSES } from '../enums';
import { objectIdSchema, strictDateSchema } from './common';

/** Record types a task may link to [EP §10 "رابط إلى مصدرها"]; customers etc. come with their modules. */
export const TASK_SOURCE_TYPES = [
  'hr_request',
  'ticket',
  'customer',
  'opportunity',
  'sales_request',
  // HR H3a [HR §3.7, §3.8]: a course appears in «مهامي»; an improvement plan's follow-up too.
  'training',
  'improvement_plan',
  // The written decision on a disciplinary appeal within 15 days (art. 72) is a task with that deadline.
  'disciplinary',
  // Marketing M1 [MKT §11 «إمكانية ربط المهمة بمشروع أو حملة أو مناسبة»]
  'marketing_project',
  'marketing_campaign',
  'calendar_event',
  // Sustainability [SUS §2.2 «خطة عمل لكل شراكة», §8]: tasks link to an initiative, a destruction request, a partnership or a grant.
  'sustainability_initiative',
  'sustainability_destruction',
  'sustainability_partnership',
  'sustainability_grant',
  // Customer Service [CS §6.9 «إنشاء طلب متابعة من المكالمة», §6.7]
  'cs_conversation',
  'cs_transfer',
  // IT it4 [IT §7.2 «المهام / تقسيم المشروع إلى مهام»]: a project's tasks live in the one store.
  'it_project',
  // Business Development b3–b5 [BD §4 «المهام — مراحل تنفيذ المشروع», §1.4; DECISIONS §35 Q17]: a stage of a development
  // project, an activity of an operating plan, the follow-up of an opportunity, a risk, a recommendation or a hand-over.
  'bd_project',
  'bd_plan',
  'bd_improvement',
  'bd_risk',
  'bd_recommendation',
  'bd_growth',
] as const;
export type TaskSourceType = (typeof TASK_SOURCE_TYPES)[number];
/**
 * Record types only a module links its own tasks to — never offered on the task form, so not in `TASK_SOURCE_TYPES`:
 * HR's end-of-service IT step [HR §3.10]. The screen names them all the same (`tasks.sources`, QA-b TSK-1).
 */
export const MODULE_TASK_SOURCE_TYPES = ['offboarding'] as const;
export type ModuleTaskSourceType = (typeof MODULE_TASK_SOURCE_TYPES)[number];
/**
 * Notes the system writes on a task's history as a code, not as words: the reminders job's «overdue» when it marks a
 * task late [EP §15.3]. The screen names them (`tasks.historyNotes`, QA-b TSK-2); a person's note shows as written.
 */
export const TASK_HISTORY_NOTE_CODES = ['overdue'] as const;
export type TaskHistoryNoteCode = (typeof TASK_HISTORY_NOTE_CODES)[number];

/**
 * Tasks [EP §10, MKT §11, EP §16]. One store; every task links to its source record. The department
 * is set by the server from the assignee (or must be a department the actor manages for a queue task).
 */
export const createTaskSchema = z.object({
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().max(5000).optional(),
  /** Empty = the department queue; the manager distributes it later. */
  assigneeId: objectIdSchema.optional(),
  departmentId: objectIdSchema.optional(),
  priority: z.enum(PRIORITIES).default('medium'),
  startAt: strictDateSchema.optional(),
  dueAt: strictDateSchema.optional(),
  source: z
    .object({ type: z.enum(TASK_SOURCE_TYPES), id: z.string().trim().min(1), label: z.string().optional() })
    .optional(),
  attachmentIds: z.array(objectIdSchema).default([]),
});
export type CreateTaskInput = z.infer<typeof createTaskSchema>;

/** Status and content edits; assignment moves through /assign, review through /review. */
export const updateTaskSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().max(5000).optional(),
  priority: z.enum(PRIORITIES).optional(),
  startAt: strictDateSchema.nullable().optional(),
  dueAt: strictDateSchema.nullable().optional(),
  status: z.enum(TASK_STATUSES).optional(),
  progressPercent: z.number().int().min(0).max(100).optional(),
  attachmentIds: z.array(objectIdSchema).optional(),
});
export const assignTaskSchema = z.object({
  assigneeId: objectIdSchema,
  /** Required when the task already had an assignee (reassignment). */
  reason: z.string().trim().max(1000).optional(),
});
export const reviewTaskSchema = z.object({
  approve: z.boolean(),
  note: z.string().trim().max(1000).optional(),
});
/** Ids in one query parameter, comma-separated: at most 100, each a valid id. */
const taskIdListSchema = z
  .string()
  .transform((s) => s.split(',').filter(Boolean))
  .pipe(z.array(objectIdSchema).min(1).max(100));
export const listTasksQuerySchema = z.object({
  status: z.enum(TASK_STATUSES).optional(),
  assigneeId: objectIdSchema.optional(),
  assignerId: objectIdSchema.optional(),
  departmentId: objectIdSchema.optional(),
  priority: z.enum(PRIORITIES).optional(),
  dueFrom: strictDateSchema.optional(),
  dueTo: strictDateSchema.optional(),
  unassigned: z.coerce.boolean().optional(),
  open: z.coerce.boolean().optional(),
  /** Open tasks past their due date (go-live review H5). */
  overdue: z.coerce.boolean().optional(),
  mine: z.coerce.boolean().optional(),
  /**
   * A group of people, comma-separated ids [DECISIONS §42 Q1, Q2 — the Sales home's «مدير القسم» and «أعضاء الفريق فقط»]:
   * `assigneeIds` — the tasks of these people; `exceptAssigneeIds` — the tasks assigned to anyone else (a task still in
   * the department queue is in neither). Each is added beside the caller's scope and is refused with another assignee
   * filter.
   */
  assigneeIds: taskIdListSchema.optional(),
  exceptAssigneeIds: taskIdListSchema.optional(),
  /**
   * `assigned`: the tasks the caller assigned to someone else — «المهام المسندة» [DECISIONS §40 Q1]. A self-assigned
   * task and a task still in the department queue are left out; `assigneeId` narrows it to one person.
   */
  view: z.enum(['assigned']).optional(),
  /** `urgency`: dated tasks first, the earliest due first (so the late ones lead), then the undated ones [§40 Q1, Q2]. */
  sort: z.enum(['urgency']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(500).default(25),
});
export const OPEN_TASK_STATUSES = ['new', 'in_progress', 'waiting_review', 'late'] as const;
