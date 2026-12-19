import { z } from 'zod';
import { isCalendarDay, NOT_A_CALENDAR_DAY } from './common';

/**
 * Governance and Oversight «الحوكمة والرقابة» [GOV; docs/GOV_PLAN.md; DECISIONS §34]. The section numbers §1–§4 are ours:
 * the owner's PDF has none (docs/SPECS.md). Governance writes only its own records (tasks, notices, oversight notes,
 * the targets it distributes) and reads every other department read-only through its own API (answer b).
 */

// ---- Required values say what is missing, in Arabic (the rule of every module since the IT walk) -----------------
export const govNeed = (message: string, typeMessage = message) => ({ required_error: message, invalid_type_error: typeMessage });
export const govId = (message: string) => z.string(govNeed(message)).regex(/^[a-f\d]{24}$/i, message);
/** A required text: empty answers `message`; shorter than `min` answers its own short-text message. */
export const govText = (message: string, min: number, max: number, maxMessage = `لا يتجاوز ${max} حرف`, shortMessage = message) => {
  const base = z.string(govNeed(message)).trim().min(1, message).max(max, maxMessage);
  return min > 1 ? base.refine((v) => v.length === 0 || v.length >= min, shortMessage) : base;
};
export const govOptText = (max: number, label: string) => z.string(govNeed(`${label} نص`)).trim().max(max, `${label} لا يتجاوز ${max} حرف`);
/**
 * A required day: empty or missing says «… مطلوب», a typed day in another shape says «… بصيغة سنة-شهر-يوم» — one message
 * per field, never both [owner's walk 2026-12-09, point 3].
 */
export const govDay = (label: string) =>
  z.string(govNeed(`${label} مطلوب`)).superRefine((v, ctx) => {
    if (!v.trim()) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${label} مطلوب` });
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${label} بصيغة سنة-شهر-يوم` });
    else if (!isCalendarDay(v)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: NOT_A_CALENDAR_DAY });
  });
export const govFiles = () => z.array(govId('مرفق غير صالح'), govNeed('المرفقات قائمة ملفات')).max(20, 'المرفقات لا تتجاوز 20 ملفاً').default([]);
/** An empty filter is no filter: '' becomes undefined before the check (no zod union, whose error is English). */
export const govBlank = <T extends z.ZodTypeAny>(schema: T) => z.preprocess((v) => (v === '' ? undefined : v), schema.optional());
export const govFlag = z
  .enum(['true', 'false', ''], { errorMap: () => ({ message: 'القيمة نعم أو لا' }) })
  .optional()
  .transform((v) => v === 'true');
export const govPage = z.coerce.number({ invalid_type_error: 'رقم الصفحة رقم' }).int('رقم الصفحة عدد صحيح').min(1, 'رقم الصفحة من 1').default(1);
export const govLimit = z.coerce.number({ invalid_type_error: 'عدد الصفوف رقم' }).int('عدد الصفوف عدد صحيح').min(1, 'عدد الصفوف من 1').max(100, 'عدد الصفوف حتى 100').default(25);

// ---- The department and its roles [GOV §2; DECISIONS §34 Q1, Q2, Q21] ---------------------------------------------
export const GOV_DEPARTMENT_CODE = 'governance';
export const GOV_ROLE_CODES = ['gov_staff', 'gov_manager'] as const;

// ---- «الأولوية: عادي – عاجل» [GOV §3] ----------------------------------------------------------------------------
export const GOV_PRIORITIES = ['normal', 'urgent'] as const;
export type GovPriority = (typeof GOV_PRIORITIES)[number];
export const GOV_PRIORITY_AR: Record<GovPriority, string> = { normal: 'عادي', urgent: 'عاجل' };

// ---- «حالة المهمة: جديدة – قيد التنفيذ – مكتملة – متأخرة» [GOV §3] — computed, never typed (plan §5.2) ----------------
export const GOV_TASK_STATUSES = ['new', 'in_progress', 'completed', 'late'] as const;
export type GovTaskStatus = (typeof GOV_TASK_STATUSES)[number];
export const GOV_TASK_STATUS_AR: Record<GovTaskStatus, string> = { new: 'جديدة', in_progress: 'قيد التنفيذ', completed: 'مكتملة', late: 'متأخرة' };
/** Each responsible employee's own state on the task («رد الموظف»، «اعتماد الإنجاز»). */
export const GOV_ASSIGNEE_STATES = ['new', 'in_progress', 'replied', 'approved', 'returned'] as const;
export type GovAssigneeState = (typeof GOV_ASSIGNEE_STATES)[number];
export const GOV_ASSIGNEE_STATE_AR: Record<GovAssigneeState, string> = {
  new: 'جديدة',
  in_progress: 'قيد التنفيذ',
  replied: 'بانتظار الاعتماد',
  approved: 'معتمدة',
  returned: 'معادة للاستكمال',
};
export const GOV_TASK_EVENT_AR: Record<string, string> = {
  created: 'إسناد المهمة',
  started: 'بدء التنفيذ',
  replied: 'رد الموظف وإثبات الإنجاز',
  approved: 'اعتماد الإنجاز',
  returned: 'إعادة للاستكمال',
  reminded: 'تذكير باقتراب موعد التسليم',
  overdue_alerted: 'تنبيه تجاوز موعد التسليم',
  acknowledged: 'مقروء — تم الاطلاع',
};

// ---- «خانات إرسال المهام» [GOV §3]: the number, «تاريخ الإسناد» and the state are the system's ---------------------
export const govTaskInputSchema = z.object(
  {
    title: govText('عنوان المهمة مطلوب', 3, 200, 'عنوان المهمة لا يتجاوز 200 حرف', 'عنوان المهمة قصير: 3 أحرف على الأقل'),
    departmentId: govId('اختر الإدارة'),
    assigneeUserIds: z
      .array(govId('موظف غير صالح'), govNeed('اختر الموظف المسؤول'))
      .min(1, 'اختر الموظف المسؤول: موظف واحد على الأقل')
      .max(50, 'الموظفون المسؤولون لا يتجاوزون 50'),
    details: govText('تفاصيل المهمة مطلوبة', 3, 20_000, 'تفاصيل المهمة لا تتجاوز 20000 حرف', 'تفاصيل المهمة قصيرة: 3 أحرف على الأقل'),
    attachmentIds: govFiles(),
    priority: z.enum(GOV_PRIORITIES, { errorMap: () => ({ message: 'اختر الأولوية: عادي أو عاجل' }) }),
    dueDate: govDay('تاريخ التسليم'),
  },
  govNeed('بيانات المهمة مطلوبة'),
);
export type GovTaskInput = z.infer<typeof govTaskInputSchema>;

/** «رد الموظف — إرفاق الرد وإثبات الإنجاز» [GOV §3; Q6]: a text and at least one proof file. */
export const govReplySchema = z.object(
  {
    text: govText('نص الرد مطلوب', 3, 20_000, 'نص الرد لا يتجاوز 20000 حرف', 'نص الرد قصير: 3 أحرف على الأقل'),
    attachmentIds: z
      .array(govId('مرفق غير صالح'), govNeed('أرفق إثبات الإنجاز'))
      .min(1, 'أرفق إثبات الإنجاز: ملف واحد على الأقل')
      .max(20, 'المرفقات لا تتجاوز 20 ملفاً'),
  },
  govNeed('بيانات الرد مطلوبة'),
);
export type GovReplyInput = z.infer<typeof govReplySchema>;
/** «إعادة للاستكمال» [Q7]: why. */
export const govReturnSchema = z.object(
  { reason: govText('اذكر سبب الإعادة', 3, 2000, 'سبب الإعادة لا يتجاوز 2000 حرف', 'سبب الإعادة قصير: 3 أحرف على الأقل') },
  govNeed('بيانات الإعادة مطلوبة'),
);
/** «اعتماد الإنجاز» [GOV §3]: an optional note. */
export const govApproveSchema = z.object({ note: govOptText(2000, 'الملاحظة').optional() }, govNeed('بيانات الاعتماد مطلوبة'));

export const govTaskListQuerySchema = z.object({
  q: govOptText(200, 'نص البحث').optional(),
  status: govBlank(z.enum(GOV_TASK_STATUSES, { errorMap: () => ({ message: 'حالة المهمة غير معروفة' }) })),
  departmentId: govBlank(govId('الإدارة غير صالحة')),
  assigneeUserId: govBlank(govId('الموظف غير صالح')),
  priority: govBlank(z.enum(GOV_PRIORITIES, { errorMap: () => ({ message: 'الأولوية غير معروفة' }) })),
  from: govBlank(govDay('من تاريخ')),
  to: govBlank(govDay('إلى تاريخ')),
  mine: govFlag,
  page: govPage,
  limit: govLimit,
});
export type GovTaskListQuery = z.infer<typeof govTaskListQuerySchema>;

// ---- Settings (group «الحوكمة والرقابة») [GOV §1.9; plan §4.5] -----------------------------------------------------
export const govBusinessDaysSchema = z
  .number({ invalid_type_error: 'عدد أيام العمل رقم' })
  .int('عدد أيام العمل عدد صحيح')
  .min(1, 'عدد أيام العمل من 1')
  .max(30, 'عدد أيام العمل حتى 30');
export const govOptBusinessDaysSchema = govBusinessDaysSchema.nullable();
/** g4 [GOV §1.6; DECISIONS §34 Q19]: the share of the expected pace under which a running period alerts, in basis points (owner's value, empty). */
export const govOptPaceBpSchema = z
  .number({ invalid_type_error: 'النسبة رقم' })
  .int('النسبة عدد صحيح من مئة')
  .min(100, 'النسبة من 1٪')
  .max(10_000, 'النسبة حتى 100٪')
  .nullable();
export const GOV_SETTING_KEYS = ['gov.reminderBusinessDays', 'gov.overdueRepeatBusinessDays', 'gov.lowPerformancePaceBp'] as const;

// ---- «خانات إرسال الإشعارات» [GOV §1.7, §4; DECISIONS §34 Q10–Q13] ---------------------------------------------------
/** «المستلم: موظف – إدارة – جميع الموظفين». */
export const GOV_RECIPIENT_KINDS = ['employee', 'department', 'all'] as const;
export type GovRecipientKind = (typeof GOV_RECIPIENT_KINDS)[number];
export const GOV_RECIPIENT_KIND_AR: Record<GovRecipientKind, string> = { employee: 'موظف', department: 'إدارة', all: 'جميع الموظفين' };
/** «نوع الإشعار: تنبيه – تعميم – تذكير – ملاحظة». */
export const GOV_NOTICE_TYPES = ['alert', 'circular', 'reminder', 'note'] as const;
export type GovNoticeType = (typeof GOV_NOTICE_TYPES)[number];
export const GOV_NOTICE_TYPE_AR: Record<GovNoticeType, string> = { alert: 'تنبيه', circular: 'تعميم', reminder: 'تذكير', note: 'ملاحظة' };
/** «حالة القراءة: مقروء – غير مقروء». */
export const GOV_READ_AR = { read: 'مقروء', unread: 'غير مقروء' } as const;

export const govNoticeInputSchema = z
  .object(
    {
      recipientKind: z.enum(GOV_RECIPIENT_KINDS, { errorMap: () => ({ message: 'اختر المستلم: موظف أو إدارة أو جميع الموظفين' }) }),
      recipientUserIds: z.array(govId('موظف غير صالح'), govNeed('الموظفون قائمة')).max(200, 'الموظفون لا يتجاوزون 200').default([]),
      recipientDepartmentIds: z.array(govId('إدارة غير صالحة'), govNeed('الإدارات قائمة')).max(50, 'الإدارات لا تتجاوز 50').default([]),
      title: govText('عنوان الإشعار مطلوب', 3, 200, 'عنوان الإشعار لا يتجاوز 200 حرف', 'عنوان الإشعار قصير: 3 أحرف على الأقل'),
      body: govText('محتوى الإشعار مطلوب', 3, 20_000, 'محتوى الإشعار لا يتجاوز 20000 حرف', 'محتوى الإشعار قصير: 3 أحرف على الأقل'),
      type: z.enum(GOV_NOTICE_TYPES, { errorMap: () => ({ message: 'اختر نوع الإشعار: تنبيه أو تعميم أو تذكير أو ملاحظة' }) }),
      attachmentIds: govFiles(),
    },
    govNeed('بيانات الإشعار مطلوبة'),
  )
  .superRefine((v, ctx) => {
    if (v.recipientKind === 'employee' && !v.recipientUserIds.length) ctx.addIssue({ code: 'custom', path: ['recipientUserIds'], message: 'اختر موظفًا واحدًا على الأقل' });
    if (v.recipientKind === 'department' && !v.recipientDepartmentIds.length) ctx.addIssue({ code: 'custom', path: ['recipientDepartmentIds'], message: 'اختر إدارة واحدة على الأقل' });
  });
export type GovNoticeInput = z.infer<typeof govNoticeInputSchema>;

export const govNoticeListQuerySchema = z.object({
  q: govOptText(200, 'نص البحث').optional(),
  type: govBlank(z.enum(GOV_NOTICE_TYPES, { errorMap: () => ({ message: 'نوع الإشعار غير معروف' }) })),
  recipientKind: govBlank(z.enum(GOV_RECIPIENT_KINDS, { errorMap: () => ({ message: 'نوع المستلم غير معروف' }) })),
  from: govBlank(govDay('من تاريخ')),
  to: govBlank(govDay('إلى تاريخ')),
  page: govPage,
  limit: govLimit,
});
export type GovNoticeListQuery = z.infer<typeof govNoticeListQuerySchema>;

// ---- «الملاحظات الرقابية» and «الإجراءات التصحيحية» [GOV §1.10, §2; DECISIONS §34 Q14, Q15] ----------------------------
/** §2 «رصد المخالفات والملاحظات الإدارية». */
export const GOV_NOTE_KINDS = ['violation', 'administrative'] as const;
export type GovNoteKind = (typeof GOV_NOTE_KINDS)[number];
export const GOV_NOTE_KIND_AR: Record<GovNoteKind, string> = { violation: 'مخالفة', administrative: 'ملاحظة إدارية' };
export const GOV_NOTE_STATES = ['open', 'closed'] as const;
export type GovNoteState = (typeof GOV_NOTE_STATES)[number];
export const GOV_NOTE_STATE_AR: Record<GovNoteState, string> = { open: 'مفتوحة', closed: 'مغلقة' };
export const GOV_ACTION_STATES = ['requested', 'replied', 'closed', 'returned'] as const;
export type GovActionState = (typeof GOV_ACTION_STATES)[number];
export const GOV_ACTION_STATE_AR: Record<GovActionState, string> = { requested: 'مطلوب', replied: 'بانتظار الإغلاق', closed: 'مغلق', returned: 'معاد للاستكمال' };
export const GOV_NOTE_EVENT_AR: Record<string, string> = {
  registered: 'تسجيل الملاحظة',
  action_requested: 'طلب إجراء تصحيحي',
  action_replied: 'رد المسؤول',
  action_closed: 'إغلاق الإجراء',
  action_returned: 'إعادة الإجراء للاستكمال',
  action_reminded: 'تذكير باقتراب موعد المعالجة',
  action_overdue_alerted: 'تنبيه تجاوز موعد المعالجة',
  closed: 'إغلاق الملاحظة',
  acknowledged: 'مقروء — تم الاطلاع',
  action_acknowledged: 'مقروء — تم الاطلاع على الإجراء',
};
/** R13 «مقروء — تم الاطلاع» [DECISIONS §42 Q45, Q46]: what a department manager acknowledges — a task, a note, an action. */
export const govAcknowledgeSchema = z.object({ actionSeq: z.coerce.number().int().min(1).optional() }).strict();

export const govNoteInputSchema = z.object(
  {
    departmentId: govId('اختر الإدارة'),
    kind: z.enum(GOV_NOTE_KINDS, { errorMap: () => ({ message: 'اختر نوع الملاحظة: مخالفة أو ملاحظة إدارية' }) }),
    title: govText('عنوان الملاحظة مطلوب', 3, 200, 'عنوان الملاحظة لا يتجاوز 200 حرف', 'عنوان الملاحظة قصير: 3 أحرف على الأقل'),
    description: govText('وصف الملاحظة مطلوب', 3, 20_000, 'وصف الملاحظة لا يتجاوز 20000 حرف', 'وصف الملاحظة قصير: 3 أحرف على الأقل'),
    employeeUserId: govBlank(govId('الموظف المعني غير صالح')),
    attachmentIds: govFiles(),
  },
  govNeed('بيانات الملاحظة مطلوبة'),
);
export type GovNoteInput = z.infer<typeof govNoteInputSchema>;
/** «طلب إجراء تصحيحي — تحديد المسؤول والمدة المطلوبة للمعالجة» [GOV §2]. */
export const govActionInputSchema = z.object(
  {
    responsibleUserId: govId('اختر المسؤول عن الإجراء'),
    required: govText('اكتب الإجراء المطلوب', 3, 5000, 'الإجراء المطلوب لا يتجاوز 5000 حرف', 'الإجراء المطلوب قصير: 3 أحرف على الأقل'),
    deadline: govDay('موعد المعالجة'),
  },
  govNeed('بيانات الإجراء مطلوبة'),
);
export type GovActionInput = z.infer<typeof govActionInputSchema>;
export const govActionReplySchema = z.object(
  {
    text: govText('اكتب ما تم من معالجة', 3, 20_000, 'نص الرد لا يتجاوز 20000 حرف', 'نص الرد قصير: 3 أحرف على الأقل'),
    attachmentIds: z
      .array(govId('مرفق غير صالح'), govNeed('أرفق ما يثبت المعالجة'))
      .min(1, 'أرفق ما يثبت المعالجة: ملف واحد على الأقل')
      .max(20, 'المرفقات لا تتجاوز 20 ملفاً'),
  },
  govNeed('بيانات الرد مطلوبة'),
);
export const govNoteCloseSchema = z.object({ note: govOptText(2000, 'ملاحظة الإغلاق').optional() }, govNeed('بيانات الإغلاق مطلوبة'));
export const govNoteListQuerySchema = z.object({
  q: govOptText(200, 'نص البحث').optional(),
  state: govBlank(z.enum(GOV_NOTE_STATES, { errorMap: () => ({ message: 'حالة الملاحظة غير معروفة' }) })),
  kind: govBlank(z.enum(GOV_NOTE_KINDS, { errorMap: () => ({ message: 'نوع الملاحظة غير معروف' }) })),
  departmentId: govBlank(govId('الإدارة غير صالحة')),
  overdue: govFlag,
  page: govPage,
  limit: govLimit,
});
export type GovNoteListQuery = z.infer<typeof govNoteListQuerySchema>;

// ---- g5: dashboards, the read-only hub and the log [GOV §1.1–§1.3, §1.6, §1.11, §2; answer b; plan §9, §10, §14] -------
/** «الفترة»: a month `YYYY-MM`, a quarter `YYYY-Qn` or a year `YYYY` (empty = this month in Riyadh). */
export const govPeriodSchema = govBlank(z.string(govNeed('الفترة نص')).regex(/^\d{4}(-Q[1-4]|-(0[1-9]|1[0-2]))?$/, 'الفترة شهر (سنة-شهر) أو ربع سنة (سنة-Q1) أو سنة'));
export const govDashboardQuerySchema = z.object({ period: govPeriodSchema });
export type GovDashboardQuery = z.infer<typeof govDashboardQuerySchema>;

export const govComplianceQuerySchema = z.object({ from: govBlank(govDay('من تاريخ')), to: govBlank(govDay('إلى تاريخ')) });
export type GovComplianceQuery = z.infer<typeof govComplianceQuerySchema>;

/** «الاطلاع على الموظفين — متابعة المهام والأداء والالتزام»: never a phone, an address, an identity or a bank field. */
export const govEmployeesQuerySchema = z.object({
  departmentId: govBlank(govId('الإدارة غير صالحة')),
  q: govOptText(200, 'نص البحث').optional(),
  from: govBlank(govDay('من تاريخ')),
  to: govBlank(govDay('إلى تاريخ')),
  page: govPage,
  limit: govLimit,
});
export type GovEmployeesQuery = z.infer<typeof govEmployeesQuerySchema>;

/** «الاطلاع على التقارير»: a department's report, read-only, its personal-data columns left out (answer b). */
export const GOV_REPORT_FORMATS = ['preview', 'xlsx', 'pdf'] as const;
export const govHubReportSchema = z.object(
  {
    fields: z.array(z.string(govNeed('الحقل نص')).min(1, 'الحقل مطلوب').max(120, 'الحقل غير صالح'), govNeed('الحقول قائمة')).max(200, 'الحقول لا تتجاوز 200').optional(),
    filters: z.record(z.unknown(), govNeed('عوامل التصفية كائن')).default({}),
    format: z.enum(GOV_REPORT_FORMATS, { errorMap: () => ({ message: 'صيغة التقرير: معاينة أو Excel أو PDF' }) }).default('preview'),
    limit: z.number(govNeed('عدد الصفوف رقم')).int('عدد الصفوف عدد صحيح').min(1, 'عدد الصفوف من 1').max(5000, 'عدد الصفوف حتى 5000').default(1000),
  },
  govNeed('بيانات التقرير مطلوبة'),
);
export type GovHubReportInput = z.infer<typeof govHubReportSchema>;

/** «السجل» [GOV §1.11]: every task, notice, note and corrective action. */
export const GOV_LOG_TYPES = ['task', 'notice', 'note', 'action'] as const;
export type GovLogType = (typeof GOV_LOG_TYPES)[number];
export const GOV_LOG_TYPE_AR: Record<GovLogType, string> = { task: 'مهمة', notice: 'إشعار', note: 'ملاحظة رقابية', action: 'إجراء تصحيحي' };
export const govLogQuerySchema = z.object({
  q: govOptText(200, 'نص البحث').optional(),
  type: govBlank(z.enum(GOV_LOG_TYPES, { errorMap: () => ({ message: 'النوع: مهمة أو إشعار أو ملاحظة رقابية أو إجراء تصحيحي' }) })),
  departmentId: govBlank(govId('الإدارة غير صالحة')),
  userId: govBlank(govId('الموظف غير صالح')),
  late: govFlag,
  open: govFlag,
  from: govBlank(govDay('من تاريخ')),
  to: govBlank(govDay('إلى تاريخ')),
  page: govPage,
  limit: govLimit,
});
export type GovLogQuery = z.infer<typeof govLogQuerySchema>;
