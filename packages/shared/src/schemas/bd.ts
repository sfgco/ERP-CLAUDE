import { z } from 'zod';
import { govBlank, govDay, govFiles, govFlag, govId, govLimit, govNeed, govOptText, govPage, govText } from './governance';

/**
 * Business Development «تطوير الأعمال» [BD; docs/BD_PLAN.md; DECISIONS §35]. The section numbers §1–§6 are ours: the
 * owner's PDF has none, and §1.7 is its menu drawn as twelve tiles (docs/SPECS.md). BD writes only its own records and,
 * through their owners' services, targets, tasks, notices and hand-overs; it reads every other department read-only
 * through its own door (answers b, c, f).
 */
export const BD_DEPARTMENT_CODE = 'business_development';
export const BD_ROLE_CODES = ['bd_staff', 'bd_manager'] as const;

// ---- §1.7 «القائمة»: the twelve tiles, in the PDF's order ----------------------------------------------------------
export const BD_TILES = [
  { key: 'dashboard', titleAr: 'لوحة الأداء', captionAr: 'أداء جميع الإدارات', to: '/bd' },
  { key: 'targets', titleAr: 'المستهدفات', captionAr: 'المالية والتشغيلية', to: '/bd/targets' },
  { key: 'plans', titleAr: 'الخطط التشغيلية', captionAr: 'إعداد ومتابعة الخطط', to: '/bd/plans' },
  { key: 'projects', titleAr: 'المشاريع', captionAr: 'المشاريع التطويرية', to: '/bd/projects' },
  { key: 'analysis', titleAr: 'التحليل والتقارير', captionAr: 'تحليل نتائج الإدارات', to: '/bd/analysis' },
  { key: 'tasks', titleAr: 'إدارة المهام', captionAr: 'الإسناد والمتابعة', to: '/bd/tasks' },
  { key: 'improvements', titleAr: 'فرص التطوير', captionAr: 'التحسين والابتكار', to: '/bd/improvements' },
  { key: 'risks', titleAr: 'المخاطر والتحديات', captionAr: 'رصد ومعالجة المعوقات', to: '/bd/risks' },
  { key: 'growth', titleAr: 'الفرص والشراكات', captionAr: 'فرص نمو الجمعية', to: '/bd/growth' },
  { key: 'legal', titleAr: 'الشؤون القانونية', captionAr: 'إرسال ومتابعة الطلبات', to: '/legal/requests' },
  { key: 'notices', titleAr: 'الإشعارات', captionAr: 'التواصل مع الإدارات', to: '/bd/notices' },
  { key: 'archive', titleAr: 'الأرشيف', captionAr: 'الدراسات والمستندات', to: '/bd/archive' },
] as const;
export type BdTileKey = (typeof BD_TILES)[number]['key'];

// ---- §2 «صلاحية الاطلاع على الإدارات» — what BD reads of each department (Q2) -----------------------------------------
/**
 * Each §2 row as the export-builder resources that carry its data, read-only through BD's door [BD §2; DECISIONS §35 Q2].
 * A resource not listed here is not shown to BD; a new resource needs an entry. Sales' targets are read in the one target
 * store («المستهدفات»), Legal's requests in Legal's own sender screens (answer b) — neither is a report here.
 */
export const BD_READ_MAP: { departmentCode: string; dataAr: string; resources: string[] }[] = [
  { departmentCode: 'sales', dataAr: 'الإيرادات، المستهدفات، العقود، العملاء، الفرص البيعية', resources: ['sales.report.sales_by_period', 'sales.report.revenue_by_material', 'sales.report.revenue_by_service', 'sales.report.contracts', 'sales.report.customers', 'sales.report.customers_by_classification', 'sales.report.opportunities'] },
  { departmentCode: 'marketing', dataAr: 'الخطط، الحملات، نتائج الحملات، العملاء المحتملون', resources: ['marketing.report.annual_plan', 'marketing.report.operating_plan', 'marketing.report.content_calendar', 'marketing.report.campaign_monthly', 'marketing.report.campaign_results', 'marketing.report.target_vs_actual', 'marketing.report.leads_to_sales'] },
  { departmentCode: 'ops', dataAr: 'الطلبات، الزيارات، الحاويات، الكميات، الأخطاء التشغيلية', resources: ['ops.report.requests', 'ops.report.visits', 'ops.report.containers', 'ops.report.weights', 'ops.report.delays'] },
  { departmentCode: 'finance', dataAr: 'الإيرادات، المصروفات، التكاليف، الربحية', resources: ['fin.report.revenue', 'fin.report.expenses', 'fin.report.departments', 'fin.report.projects', 'fin.report.monthly', 'fin.report.annual'] },
  { departmentCode: 'sustainability', dataAr: 'المبادرات، الفعاليات، الشراكات، الأثر البيئي', resources: ['sustainability.report.initiatives', 'sustainability.report.volunteering', 'sustainability.report.partnerships', 'sustainability.report.partnership_reviews', 'sustainability.report.grants', 'sustainability.report.impact', 'sustainability.report.weights_monthly'] },
  { departmentCode: 'hr', dataAr: 'الهيكل التنظيمي، أداء الموظفين، الاحتياجات الوظيفية', resources: ['hr.appraisals', 'hr.requisitions', 'hr.trainings'] },
  { departmentCode: 'cs', dataAr: 'الشكاوى، رضا العملاء، الطلبات، سرعة الاستجابة', resources: ['cs.report.complaints', 'cs.report.satisfaction', 'cs.report.conversations', 'cs.report.response_times'] },
  { departmentCode: 'it', dataAr: 'المشاريع التقنية، مراحل التنفيذ، التحديات', resources: ['it.report.projects'] },
  { departmentCode: 'procurement', dataAr: 'تكاليف المشتريات، الطلبات، الموردون', resources: ['procurement.report.requests', 'procurement.report.orders', 'procurement.report.invoices', 'procurement.report.suppliers'] },
  { departmentCode: 'governance', dataAr: 'الملاحظات الرقابية والإجراءات التصحيحية', resources: ['gov.notes', 'gov.actions'] },
  { departmentCode: 'legal', dataAr: 'العقود والطلبات القانونية المصرح بالاطلاع عليها', resources: [] },
];
export const BD_READ_RESOURCES: ReadonlySet<string> = new Set(BD_READ_MAP.flatMap((r) => r.resources));

/**
 * «الرواتب» are hidden from BD (answer c; Q3): every pay column, by its key, on top of Governance's personal-data rule —
 * and the payroll resources are never listed at all.
 */
export const BD_PAY_KEYS = ['salary', 'basicpay', 'allowance', 'deduction', 'netpay', 'grosspay', 'payslip', 'overtimepay', 'overtimeamount', 'advance', 'settlement', 'wage', 'compensation'];
export const bdPayResource = (resource: string) => /payroll|payslip|settlement|advance/i.test(resource);

// ---- Shared query and field helpers (the same Arabic rules as Governance's — every module since the IT walk) ---------
export const bdNeed = govNeed;
export const bdId = govId;
export const bdText = govText;
export const bdOptText = govOptText;
export const bdDay = govDay;
export const bdFiles = govFiles;
export const bdBlank = govBlank;
export const bdFlag = govFlag;
export const bdPage = govPage;
export const bdLimit = govLimit;

/** «الاطلاع على الموظفين» through BD's door [BD §2 «الموارد البشرية»; answer c]. */
export const bdEmployeesQuerySchema = z.object({
  departmentId: govBlank(govId('الإدارة غير صالحة')),
  q: govOptText(200, 'نص البحث').optional(),
  from: govBlank(govDay('من تاريخ')),
  to: govBlank(govDay('إلى تاريخ')),
  page: govPage,
  limit: govLimit,
});
export type BdEmployeesQuery = z.infer<typeof bdEmployeesQuerySchema>;

// ---- b2: «لوحة الأداء» and «التحليل والتقارير» [BD §1.2, §1.7] ------------------------------------------------------
export const bdAnalysisQuerySchema = z.object({
  period: govBlank(z.string(govNeed('الفترة نص')).regex(/^\d{4}(-Q[1-4]|-(0[1-9]|1[0-2]))?$/, 'الفترة شهر (سنة-شهر) أو ربع سنة (سنة-Q1) أو سنة')),
  departmentId: govBlank(govId('الإدارة غير صالحة')),
});
export type BdAnalysisQuery = z.infer<typeof bdAnalysisQuerySchema>;

// ---- b3: «المشاريع التطويرية» [BD §4; DECISIONS §35 Q13–Q17] -----------------------------------------------------------
/** «حالة المشروع — جديد – جارٍ – متعثر – مكتمل». */
export const BD_PROJECT_STATES = ['new', 'running', 'stalled', 'completed'] as const;
export type BdProjectState = (typeof BD_PROJECT_STATES)[number];
export const BD_PROJECT_STATE_AR: Record<BdProjectState, string> = { new: 'جديد', running: 'جارٍ', stalled: 'متعثر', completed: 'مكتمل' };
const money = (label: string) =>
  z.preprocess((v) => (v === '' ? null : v), z.number(govNeed(`${label} رقم`)).int(`${label} بالهللات عدد صحيح`).min(0, `${label} لا تقل عن صفر`).max(1_000_000_000_000, `${label} أكبر من المسموح`).nullable().optional());

export const bdProjectInputSchema = z
  .object(
    {
      nameAr: govText('اسم المشروع مطلوب', 3, 200, 'اسم المشروع لا يتجاوز 200 حرف', 'اسم المشروع قصير: 3 أحرف على الأقل'),
      goal: govText('الهدف مطلوب: النتيجة المطلوبة', 3, 5000, 'الهدف لا يتجاوز 5000 حرف', 'الهدف قصير: 3 أحرف على الأقل'),
      departmentId: govId('اختر الإدارة المعنية'),
      responsibleUserId: govId('اختر المسؤول عن التنفيذ'),
      startDate: govDay('تاريخ البداية'),
      endDate: govDay('تاريخ النهاية'),
      plannedBudgetHalalas: money('الميزانية المخططة'),
      attachmentIds: govFiles(),
    },
    govNeed('بيانات المشروع مطلوبة'),
  )
  .superRefine((v, ctx) => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(v.startDate ?? '') && /^\d{4}-\d{2}-\d{2}$/.test(v.endDate ?? '') && v.endDate < v.startDate)
      ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'تاريخ النهاية لا يسبق تاريخ البداية' });
  });
export type BdProjectInput = z.infer<typeof bdProjectInputSchema>;
/** A change of a project's fields (the follower or any BD member); every change is an event with before and after. */
export const bdProjectUpdateSchema = z.object(
  {
    nameAr: govText('اسم المشروع مطلوب', 3, 200, 'اسم المشروع لا يتجاوز 200 حرف', 'اسم المشروع قصير: 3 أحرف على الأقل').optional(),
    goal: govText('الهدف مطلوب: النتيجة المطلوبة', 3, 5000, 'الهدف لا يتجاوز 5000 حرف', 'الهدف قصير: 3 أحرف على الأقل').optional(),
    responsibleUserId: govId('اختر المسؤول عن التنفيذ').optional(),
    startDate: govDay('تاريخ البداية').optional(),
    endDate: govDay('تاريخ النهاية').optional(),
    plannedBudgetHalalas: money('الميزانية المخططة'),
    attachmentIds: govFiles().optional(),
    reason: govText('اذكر سبب التعديل', 3, 1000, 'سبب التعديل لا يتجاوز 1000 حرف', 'سبب التعديل قصير: 3 أحرف على الأقل'),
  },
  govNeed('بيانات التعديل مطلوبة'),
);
export type BdProjectUpdate = z.infer<typeof bdProjectUpdateSchema>;
export const bdObstacleSchema = z.object(
  {
    text: govText('اكتب المعوق: سبب التأخير', 3, 2000, 'المعوق لا يتجاوز 2000 حرف', 'المعوق قصير: 3 أحرف على الأقل'),
    stops: z.boolean(govNeed('حدد إن كان المعوق يوقف المشروع')).default(true),
  },
  govNeed('بيانات المعوق مطلوبة'),
);
export const bdResolveSchema = z.object({ resolution: govText('اكتب كيف عولج المعوق', 3, 2000, 'المعالجة لا تتجاوز 2000 حرف', 'المعالجة قصيرة: 3 أحرف على الأقل') }, govNeed('بيانات المعالجة مطلوبة'));
export const bdProgressSchema = z.object(
  {
    percent: z.number(govNeed('النسبة رقم')).int('النسبة عدد صحيح').min(0, 'النسبة من 0').max(100, 'النسبة حتى 100'),
    reason: govText('اذكر سبب النسبة', 3, 1000, 'السبب لا يتجاوز 1000 حرف', 'السبب قصير: 3 أحرف على الأقل'),
  },
  govNeed('بيانات النسبة مطلوبة'),
);
export const bdNoteSchema = z.object({ note: govOptText(2000, 'الملاحظة').optional() }, govNeed('البيانات مطلوبة'));
export const bdProjectListQuerySchema = z.object({
  q: govOptText(200, 'نص البحث').optional(),
  state: govBlank(z.enum(BD_PROJECT_STATES, { errorMap: () => ({ message: 'حالة المشروع غير معروفة' }) })),
  departmentId: govBlank(govId('الإدارة غير صالحة')),
  late: govFlag,
  page: govPage,
  limit: govLimit,
});
export type BdProjectListQuery = z.infer<typeof bdProjectListQuerySchema>;

// ---- b3: «إدارة المهام — الإسناد والمتابعة» [BD §1.4, §1.7; Q17] — tasks in the platform's one store ----------------------
export const BD_TASK_SOURCE_TYPES = ['bd_project', 'bd_plan', 'bd_improvement', 'bd_risk', 'bd_recommendation', 'bd_growth'] as const;
export type BdTaskSourceType = (typeof BD_TASK_SOURCE_TYPES)[number];
export const BD_TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export const bdTaskInputSchema = z.object(
  {
    title: govText('عنوان المهمة مطلوب', 3, 200, 'عنوان المهمة لا يتجاوز 200 حرف', 'عنوان المهمة قصير: 3 أحرف على الأقل'),
    description: govOptText(5000, 'تفاصيل المهمة').optional(),
    departmentId: govId('اختر الإدارة'),
    assigneeUserId: govId('اختر الموظف المسؤول'),
    dueDate: govDay('تاريخ التسليم'),
    priority: z.enum(BD_TASK_PRIORITIES, { errorMap: () => ({ message: 'اختر الأولوية: منخفضة أو متوسطة أو مرتفعة أو عاجلة' }) }).default('medium'),
    sourceType: govBlank(z.enum(BD_TASK_SOURCE_TYPES, { errorMap: () => ({ message: 'نوع السجل المرتبط غير معروف' }) })),
    sourceId: govBlank(govId('السجل المرتبط غير صالح')),
  },
  govNeed('بيانات المهمة مطلوبة'),
);
export type BdTaskInput = z.infer<typeof bdTaskInputSchema>;
export const BD_TASK_VIEWS = ['open', 'waiting_review', 'late', 'done', 'all'] as const;
export const bdTaskListQuerySchema = z.object({
  view: govBlank(z.enum(BD_TASK_VIEWS, { errorMap: () => ({ message: 'العرض غير معروف' }) })),
  departmentId: govBlank(govId('الإدارة غير صالحة')),
  sourceType: govBlank(z.enum(BD_TASK_SOURCE_TYPES, { errorMap: () => ({ message: 'نوع السجل المرتبط غير معروف' }) })),
  page: govPage,
  limit: govLimit,
});
export type BdTaskListQuery = z.infer<typeof bdTaskListQuerySchema>;

// ---- b4: «الخطط التشغيلية» [BD §1.7; Q20, Q21] -------------------------------------------------------------------------
export const BD_PLAN_STATES = ['draft', 'approved', 'running', 'closed'] as const;
export type BdPlanState = (typeof BD_PLAN_STATES)[number];
export const BD_PLAN_STATE_AR: Record<BdPlanState, string> = { draft: 'مسودة', approved: 'معتمدة', running: 'قيد التنفيذ', closed: 'مغلقة' };
export const BD_ACTIVITY_STATES = ['planned', 'running', 'done', 'not_done', 'cancelled'] as const;
export type BdActivityState = (typeof BD_ACTIVITY_STATES)[number];
export const BD_ACTIVITY_STATE_AR: Record<BdActivityState, string> = { planned: 'مخطط', running: 'قيد التنفيذ', done: 'منفذ', not_done: 'غير منفذ', cancelled: 'ملغى' };
const yearOf = z.preprocess((v) => (v === undefined || v === null || v === '' ? undefined : Number(v)), z.number({ required_error: 'السنة مطلوبة', invalid_type_error: 'السنة رقم' }).int('السنة عدد صحيح').min(2020, 'السنة من 2020').max(2100, 'السنة حتى 2100'));
export const bdPlanInputSchema = z.object(
  {
    year: yearOf,
    scopeDepartmentId: govBlank(govId('الإدارة غير صالحة')),
    title: govText('عنوان الخطة مطلوب', 3, 200, 'عنوان الخطة لا يتجاوز 200 حرف', 'عنوان الخطة قصير: 3 أحرف على الأقل'),
    summary: govOptText(5000, 'ملخص الخطة').optional(),
    attachmentIds: govFiles(),
  },
  govNeed('بيانات الخطة مطلوبة'),
);
export type BdPlanInput = z.infer<typeof bdPlanInputSchema>;
export const bdActivityInputSchema = z
  .object(
    {
      title: govText('النشاط مطلوب', 3, 300, 'النشاط لا يتجاوز 300 حرف', 'النشاط قصير: 3 أحرف على الأقل'),
      departmentId: govId('اختر إدارة النشاط'),
      responsibleUserId: govId('اختر المسؤول عن النشاط'),
      startDate: govDay('تاريخ البداية'),
      endDate: govDay('تاريخ النهاية'),
      weight: z.number(govNeed('الوزن رقم')).int('الوزن عدد صحيح').min(1, 'الوزن من 1').max(100, 'الوزن حتى 100').default(1),
      targetIds: z.array(govId('مستهدف غير صالح'), govNeed('المستهدفات قائمة')).max(20, 'المستهدفات لا تتجاوز 20').default([]),
      projectId: govBlank(govId('المشروع غير صالح')),
      reason: govBlank(govOptText(1000, 'سبب الإضافة')),
    },
    govNeed('بيانات النشاط مطلوبة'),
  )
  .superRefine((v, ctx) => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(v.startDate ?? '') && /^\d{4}-\d{2}-\d{2}$/.test(v.endDate ?? '') && v.endDate < v.startDate)
      ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'تاريخ النهاية لا يسبق تاريخ البداية' });
  });
export type BdActivityInput = z.infer<typeof bdActivityInputSchema>;
export const bdActivityStateSchema = z.object(
  {
    state: z.enum(['running', 'done', 'not_done', 'cancelled'], { errorMap: () => ({ message: 'اختر حالة النشاط: قيد التنفيذ أو منفذ أو غير منفذ أو ملغى' }) }),
    note: govBlank(govOptText(2000, 'الملاحظة')),
  },
  govNeed('بيانات النشاط مطلوبة'),
);

// ---- b4: «فرص التطوير — التحسين والابتكار» [BD §1.4, §1.7; Q23] -----------------------------------------------------------
export const BD_IMPROVEMENT_STATES = ['proposed', 'studying', 'approved', 'running', 'implemented', 'rejected', 'cancelled'] as const;
export type BdImprovementState = (typeof BD_IMPROVEMENT_STATES)[number];
export const BD_IMPROVEMENT_STATE_AR: Record<BdImprovementState, string> = { proposed: 'مقترحة', studying: 'قيد الدراسة', approved: 'معتمدة', running: 'قيد التنفيذ', implemented: 'منفذة', rejected: 'مرفوضة', cancelled: 'ملغاة' };
export const BD_IMPROVEMENT_SOURCES = ['analysis', 'department', 'risk', 'other'] as const;
export const BD_IMPROVEMENT_SOURCE_AR: Record<(typeof BD_IMPROVEMENT_SOURCES)[number], string> = { analysis: 'تحليل تطوير الأعمال', department: 'اقتراح إدارة', risk: 'خطر أو تحدٍ', other: 'أخرى' };
/** The kinds a development opportunity may be (a list in settings — golden rule 10); `new_service` counts in §6. */
export const DEFAULT_BD_IMPROVEMENT_KINDS = [
  { code: 'process', labelAr: 'تحسين إجراء' },
  { code: 'innovation', labelAr: 'ابتكار' },
  { code: 'new_service', labelAr: 'خدمة جديدة' },
];
const days = (label: string) => z.preprocess((v) => (v === '' ? null : v), z.number(govNeed(`${label} رقم`)).min(0, `${label} لا تقل عن صفر`).max(3650, `${label} حتى 3650 يومًا`).nullable().optional());
export const bdImprovementInputSchema = z.object(
  {
    title: govText('عنوان الفرصة مطلوب', 3, 200, 'العنوان لا يتجاوز 200 حرف', 'العنوان قصير: 3 أحرف على الأقل'),
    description: govText('وصف الفرصة مطلوب', 3, 5000, 'الوصف لا يتجاوز 5000 حرف', 'الوصف قصير: 3 أحرف على الأقل'),
    kind: govText('اختر نوع الفرصة', 1, 40),
    departmentId: govId('اختر الإدارة المعنية'),
    source: z.enum(BD_IMPROVEMENT_SOURCES, { errorMap: () => ({ message: 'اختر مصدر الفرصة' }) }),
    expectedBenefit: govOptText(2000, 'الفائدة المتوقعة').optional(),
    durationBeforeDays: days('مدة الإجراء قبل التحسين'),
    attachmentIds: govFiles(),
  },
  govNeed('بيانات الفرصة مطلوبة'),
);
export type BdImprovementInput = z.infer<typeof bdImprovementInputSchema>;

// ---- b4: «المخاطر والتحديات — رصد ومعالجة المعوقات» [BD §1.4, §1.7; Q24] ------------------------------------------------
export const BD_RISK_KINDS = ['risk', 'challenge', 'obstacle'] as const;
export const BD_RISK_KIND_AR: Record<(typeof BD_RISK_KINDS)[number], string> = { risk: 'خطر', challenge: 'تحدٍ', obstacle: 'معوق' };
export const BD_RISK_STATES = ['recorded', 'treating', 'treated', 'closed'] as const;
export type BdRiskState = (typeof BD_RISK_STATES)[number];
export const BD_RISK_STATE_AR: Record<BdRiskState, string> = { recorded: 'مرصود', treating: 'قيد المعالجة', treated: 'تمت المعالجة', closed: 'مغلق دون معالجة' };
/** Likelihood and impact levels (a list in settings — Q24); no score threshold is shipped. */
export const DEFAULT_BD_RISK_LEVELS = [
  { code: 'low', labelAr: 'منخفض' },
  { code: 'medium', labelAr: 'متوسط' },
  { code: 'high', labelAr: 'مرتفع' },
];
export const bdRiskInputSchema = z.object(
  {
    kind: z.enum(BD_RISK_KINDS, { errorMap: () => ({ message: 'اختر النوع: خطر أو تحدٍ أو معوق' }) }),
    title: govText('العنوان مطلوب', 3, 200, 'العنوان لا يتجاوز 200 حرف', 'العنوان قصير: 3 أحرف على الأقل'),
    description: govText('الوصف مطلوب', 3, 5000, 'الوصف لا يتجاوز 5000 حرف', 'الوصف قصير: 3 أحرف على الأقل'),
    departmentId: govId('اختر الإدارة المعنية'),
    likelihood: govText('اختر الاحتمالية', 1, 40),
    impact: govText('اختر الأثر', 1, 40),
    ownerUserId: govId('اختر المسؤول عن المعالجة'),
    treatment: govOptText(5000, 'خطة المعالجة').optional(),
    deadline: govBlank(govDay('موعد المعالجة')),
    projectId: govBlank(govId('المشروع غير صالح')),
    attachmentIds: govFiles(),
  },
  govNeed('بيانات الخطر مطلوبة'),
);
export type BdRiskInput = z.infer<typeof bdRiskInputSchema>;

// ---- b4: «التوصيات ومتابعة تنفيذها» [BD §1.4, §4 «التوصيات»; Q25] ---------------------------------------------------------
export const BD_RECOMMENDATION_STATES = ['proposed', 'executing', 'implemented', 'not_implemented', 'cancelled'] as const;
export type BdRecommendationState = (typeof BD_RECOMMENDATION_STATES)[number];
export const BD_RECOMMENDATION_STATE_AR: Record<BdRecommendationState, string> = { proposed: 'مقترحة', executing: 'معتمدة — قيد التنفيذ', implemented: 'منفذة', not_implemented: 'غير منفذة', cancelled: 'ملغاة' };
export const BD_RECOMMENDATION_SOURCES = ['analysis', 'project', 'plan', 'risk', 'improvement', 'target', 'other'] as const;
export const BD_RECOMMENDATION_SOURCE_AR: Record<(typeof BD_RECOMMENDATION_SOURCES)[number], string> = { analysis: 'تحليل', project: 'مشروع تطويري', plan: 'خطة تشغيلية', risk: 'خطر أو تحدٍ', improvement: 'فرصة تطوير', target: 'مستهدف', other: 'أخرى' };
export const bdRecommendationInputSchema = z.object(
  {
    text: govText('نص التوصية مطلوب', 3, 5000, 'التوصية لا تتجاوز 5000 حرف', 'التوصية قصيرة: 3 أحرف على الأقل'),
    source: z.enum(BD_RECOMMENDATION_SOURCES, { errorMap: () => ({ message: 'اختر مصدر التوصية' }) }),
    sourceId: govBlank(govId('السجل المصدر غير صالح')),
    departmentId: govId('اختر الإدارة المعنية بالتنفيذ'),
    responsibleUserId: govId('اختر المسؤول عن التنفيذ'),
    dueDate: govDay('موعد التنفيذ'),
  },
  govNeed('بيانات التوصية مطلوبة'),
);
export type BdRecommendationInput = z.infer<typeof bdRecommendationInputSchema>;

/** One action on a register record: an optional note (a reason where the action needs one), and its own fields. */
export const bdActionSchema = z
  .object(
    {
      note: govBlank(govOptText(2000, 'الملاحظة')),
      durationBeforeDays: days('مدة الإجراء قبل التحسين'),
      durationAfterDays: days('مدة الإجراء بعد التحسين'),
      durationSource: govBlank(govOptText(300, 'مصدر قياس المدة')),
      savingEstimateHalalas: money('الوفر التقديري'),
      projectId: govBlank(govId('المشروع غير صالح')),
    },
    govNeed('بيانات الإجراء مطلوبة'),
  )
  .passthrough();
export type BdActionInput = z.infer<typeof bdActionSchema>;
export const bdRegisterQuerySchema = z.object({
  q: govOptText(200, 'نص البحث').optional(),
  state: govBlank(z.string().max(40, 'الحالة غير صالحة')),
  departmentId: govBlank(govId('الإدارة غير صالحة')),
  kind: govBlank(z.string().max(40, 'النوع غير صالح')),
  year: govBlank(z.coerce.number({ invalid_type_error: 'السنة رقم' }).int('السنة عدد صحيح').min(2020, 'السنة من 2020').max(2100, 'السنة حتى 2100')),
  page: govPage,
  limit: govLimit,
});
export type BdRegisterQuery = z.infer<typeof bdRegisterQuerySchema>;

/** The settings of the group «تطوير الأعمال» (edited by the BD manager — Q38). */
export const bdListSchema = z
  .array(z.object({ code: z.string(govNeed('الرمز نص')).trim().min(1, 'الرمز مطلوب').max(40, 'الرمز لا يتجاوز 40 حرفًا'), labelAr: z.string(govNeed('الاسم نص')).trim().min(1, 'الاسم مطلوب').max(80, 'الاسم لا يتجاوز 80 حرفًا') }), govNeed('القائمة مطلوبة'))
  .min(1, 'القائمة لا تكون فارغة')
  .max(30, 'القائمة لا تتجاوز 30 عنصرًا');

// ---- b5: «الفرص والشراكات — فرص نمو الجمعية» [BD §1.7; Q22] ---------------------------------------------------------------
export const BD_GROWTH_KINDS = ['commercial', 'partnership', 'grant', 'other'] as const;
export const BD_GROWTH_KIND_AR: Record<(typeof BD_GROWTH_KINDS)[number], string> = { commercial: 'فرصة تجارية', partnership: 'شراكة', grant: 'منحة أو تمويل', other: 'أخرى' };
export const BD_GROWTH_STATES = ['identified', 'studying', 'approved', 'handed_over', 'dropped'] as const;
export type BdGrowthState = (typeof BD_GROWTH_STATES)[number];
export const BD_GROWTH_STATE_AR: Record<BdGrowthState, string> = { identified: 'مرصودة', studying: 'قيد الدراسة', approved: 'معتمدة للمتابعة', handed_over: 'محالة', dropped: 'مستبعدة' };
/** Who a growth opportunity is handed to once approved: Sales as a CRM lead, Sustainability as a partnership prospect (P8). */
export const BD_HANDOVER_TARGETS = ['sales', 'sustainability'] as const;
export const BD_HANDOVER_TARGET_AR: Record<(typeof BD_HANDOVER_TARGETS)[number], string> = { sales: 'المبيعات — عميل محتمل', sustainability: 'التنمية المستدامة — شراكة محتملة' };
export const bdGrowthInputSchema = z.object(
  {
    kind: z.enum(BD_GROWTH_KINDS, { errorMap: () => ({ message: 'اختر نوع الفرصة' }) }),
    title: govText('عنوان الفرصة مطلوب', 3, 200, 'العنوان لا يتجاوز 200 حرف', 'العنوان قصير: 3 أحرف على الأقل'),
    description: govText('وصف الفرصة مطلوب', 3, 5000, 'الوصف لا يتجاوز 5000 حرف', 'الوصف قصير: 3 أحرف على الأقل'),
    /** An organization only — never a person's contact data (answer c). */
    partyName: govText('اسم الجهة مطلوب', 2, 200, 'اسم الجهة لا يتجاوز 200 حرف', 'اسم الجهة قصير: حرفان على الأقل'),
    departmentId: govBlank(govId('الإدارة غير صالحة')),
    expectedValueHalalas: money('القيمة التقديرية'),
    feasibility: govOptText(5000, 'دراسة الجدوى').optional(),
    attachmentIds: govFiles(),
  },
  govNeed('بيانات الفرصة مطلوبة'),
);
/** Owner's walk 2026-12-09, point 4: the entity's other live opportunities, asked while the form is filled. */
export const bdSamePartyQuerySchema = z.object({ partyName: z.string({ errorMap: () => ({ message: 'اسم الجهة نص' }) }).max(200, 'اسم الجهة لا يتجاوز 200 حرف').default('') });
export type BdGrowthInput = z.infer<typeof bdGrowthInputSchema>;
/** The hand-over (checked by the action itself, after the gate): Sales needs nothing more; Sustainability its entity and owner. */
export const bdHandoverSchema = z
  .object(
    {
      to: z.enum(BD_HANDOVER_TARGETS, { errorMap: () => ({ message: 'اختر جهة الإحالة: المبيعات أو التنمية المستدامة' }) }),
      entityId: govBlank(govId('الجهة غير صالحة')),
      ownerUserId: govBlank(govId('المسؤول غير صالح')),
      note: govBlank(govOptText(2000, 'الملاحظة')),
    },
    govNeed('بيانات الإحالة مطلوبة'),
  )
  .superRefine((v, ctx) => {
    if (v.to !== 'sustainability') return;
    if (!v.entityId) ctx.addIssue({ code: 'custom', path: ['entityId'], message: 'اختر الجهة من جهات التنمية المستدامة المسجلة' });
    if (!v.ownerUserId) ctx.addIssue({ code: 'custom', path: ['ownerUserId'], message: 'اختر مسؤول المتابعة من موظفي التنمية المستدامة' });
  });

// ---- b5: «الأرشيف — الدراسات والمستندات» [BD §1.7; Q26] ------------------------------------------------------------------
export const BD_DOCUMENT_KINDS = ['study', 'report', 'plan', 'presentation', 'other'] as const;
export const BD_DOCUMENT_KIND_AR: Record<(typeof BD_DOCUMENT_KINDS)[number], string> = { study: 'دراسة', report: 'تقرير', plan: 'خطة', presentation: 'عرض', other: 'أخرى' };
/** The BD record types an archived document may be linked to (and whose attachments the archive lists). */
export const BD_RECORD_TYPES = ['bd_project', 'bd_plan', 'bd_improvement', 'bd_risk', 'bd_recommendation', 'bd_growth'] as const;
export const bdDocumentInputSchema = z.object(
  {
    title: govText('عنوان المستند مطلوب', 3, 200, 'العنوان لا يتجاوز 200 حرف', 'العنوان قصير: 3 أحرف على الأقل'),
    kind: z.enum(BD_DOCUMENT_KINDS, { errorMap: () => ({ message: 'اختر نوع المستند' }) }),
    departmentId: govBlank(govId('الإدارة غير صالحة')),
    year: z.number(govNeed('السنة رقم')).int('السنة عدد صحيح').min(2020, 'السنة من 2020').max(2100, 'السنة حتى 2100'),
    linkedType: govBlank(z.enum(BD_RECORD_TYPES, { errorMap: () => ({ message: 'نوع السجل المرتبط غير صالح' }) })),
    linkedId: govBlank(govId('السجل المرتبط غير صالح')),
    summary: govOptText(2000, 'الملخص').optional(),
    fileId: govId('أرفق ملف المستند'),
  },
  govNeed('بيانات المستند مطلوبة'),
);
export type BdDocumentInput = z.infer<typeof bdDocumentInputSchema>;
export const bdDocumentVersionSchema = z.object({ fileId: govId('أرفق ملف النسخة الجديدة'), note: govBlank(govOptText(1000, 'الملاحظة')) }, govNeed('بيانات النسخة مطلوبة'));
export const bdArchiveFilesQuerySchema = z.object({
  q: govOptText(200, 'نص البحث').optional(),
  type: govBlank(z.enum(BD_RECORD_TYPES, { errorMap: () => ({ message: 'نوع السجل غير صالح' }) })),
  page: govPage,
  limit: govLimit,
});

// ---- b6: «مؤشرات الأداء» [BD §6; plan §14; Q31, Q34, Q35] — measures of the one store, targets empty ----------------------
export const BD_KPIS = [
  { code: 'bd.plan_execution', nameAr: 'نسبة تنفيذ الخطة التشغيلية', unit: 'bp', direction: 'higher' },
  { code: 'bd.project_execution', nameAr: 'نسبة تنفيذ المشاريع التطويرية', unit: 'bp', direction: 'higher' },
  { code: 'bd.new_revenue', nameAr: 'الإيرادات الناتجة عن الفرص الجديدة', unit: 'halalas', direction: 'higher' },
  { code: 'bd.savings', nameAr: 'الوفورات الناتجة عن تحسين الإجراءات', unit: 'halalas', direction: 'higher' },
  { code: 'bd.duration_reduction', nameAr: 'نسبة تقليل مدة الإجراءات', unit: 'bp', direction: 'higher' },
  { code: 'bd.challenges_treated', nameAr: 'عدد التحديات التي تمت معالجتها', unit: 'count', direction: 'higher' },
  { code: 'bd.recommendations_execution', nameAr: 'نسبة تنفيذ التوصيات المعتمدة', unit: 'bp', direction: 'higher' },
  { code: 'bd.new_services', nameAr: 'عدد الخدمات المستحدثة', unit: 'count', direction: 'higher' },
  { code: 'bd.dept_improvement', nameAr: 'نسبة تحسن أداء الإدارات', unit: 'bp', direction: 'higher' },
] as const;
export type BdKpiCode = (typeof BD_KPIS)[number]['code'];
export const bdKpiQuerySchema = z.object({
  period: govBlank(z.string().regex(/^\d{4}(-(0[1-9]|1[0-2]|Q[1-4]))?$/, 'الفترة شهر (2026-01) أو ربع (2026-Q1) أو سنة (2026)')),
});

// ---- b6: «التنبيهات الذكية» [BD §5; plan §13; Q27–Q30, Q32, Q33] — empty thresholds never alert ---------------------------
export const BD_ALERT_RULES = [
  { code: 'finance.cost_rise', departmentAr: 'المالية', reasonAr: 'ارتفاع التكاليف', setting: 'bd.alert.costRiseBp' },
  { code: 'finance.margin', departmentAr: 'المالية', reasonAr: 'انخفاض الربحية', setting: 'bd.alert.marginMinBp' },
  { code: 'ops.errors', departmentAr: 'التشغيل', reasonAr: 'ارتفاع الأخطاء التشغيلية', setting: 'bd.alert.opsErrorsMax' },
  { code: 'marketing.conversion', departmentAr: 'التسويق', reasonAr: 'انخفاض معدل تحويل العملاء', setting: 'bd.alert.conversionMinBp' },
  { code: 'hr.on_time', departmentAr: 'الموارد البشرية', reasonAr: 'انخفاض مؤشرات الإنتاجية — إنجاز المهام في موعدها', setting: 'bd.alert.onTimeMinBp' },
  { code: 'hr.attendance', departmentAr: 'الموارد البشرية', reasonAr: 'انخفاض مؤشرات الإنتاجية — مخالفات الحضور', setting: 'bd.alert.attendanceMaxBp' },
  { code: 'sus.initiatives', departmentAr: 'التنمية المستدامة', reasonAr: 'تأخر تنفيذ المبادرات', setting: 'bd.alert.initiativeGraceDays' },
  { code: 'cs.complaints', departmentAr: 'خدمة العملاء', reasonAr: 'ارتفاع الشكاوى', setting: 'bd.alert.complaintsRiseBp' },
  { code: 'procurement.supply_cost', departmentAr: 'المشتريات', reasonAr: 'ارتفاع تكلفة التوريد', setting: 'bd.alert.supplyCostRiseBp' },
] as const;
export type BdAlertRule = (typeof BD_ALERT_RULES)[number]['code'];
/** The two §5 rows Governance's own alerts already cover; BD is told through them (port P4). */
export const BD_ALERTS_VIA_GOVERNANCE = [
  { code: 'sales.revenue', departmentAr: 'المبيعات', reasonAr: 'انخفاض الإيرادات عن المستهدف', viaAr: 'تنبيه انخفاض الأداء في مخزن المستهدفات' },
  { code: 'it.late', departmentAr: 'التقنية', reasonAr: 'تأخر تنفيذ مشروع', viaAr: 'تنبيه تأخر المهام والمشاريع' },
] as const;
export const bdAlertsQuerySchema = z.object({
  rule: govBlank(z.string().max(60, 'القاعدة غير صالحة')),
  period: govBlank(z.string().max(20, 'الفترة غير صالحة')),
  page: govPage,
  limit: govLimit,
});
const optInt = (label: string, max: number) => z.number({ invalid_type_error: `${label} رقم` }).int(`${label} عدد صحيح`).min(0, `${label} لا يقل عن صفر`).max(max, `${label} حتى ${max}`).nullable();
export const bdOptBpSchema = optInt('النسبة', 1_000_000);
export const bdOptCountSchema = optInt('العدد', 100_000);
export const bdOptDaysSchema = optInt('عدد الأيام', 3650);
export const bdOptMonthsSchema = optInt('عدد الأشهر', 120);

// ---- b6: Finance confirms a saving (port P9; Q31) ------------------------------------------------------------------------
export const BD_SAVING_STATES = ['pending', 'confirmed', 'rejected'] as const;
export const BD_SAVING_STATE_AR: Record<(typeof BD_SAVING_STATES)[number], string> = { pending: 'بانتظار تأكيد المالية', confirmed: 'مؤكد من المالية', rejected: 'لم تؤكده المالية' };
export const bdSavingDecisionSchema = z
  .object(
    {
      decision: z.enum(['confirmed', 'rejected'], { errorMap: () => ({ message: 'اختر: تأكيد الوفر أو عدم تأكيده' }) }),
      confirmedHalalas: money('الوفر المؤكد'),
      note: govBlank(govOptText(2000, 'الملاحظة')),
    },
    govNeed('بيانات التأكيد مطلوبة'),
  )
  .superRefine((v, ctx) => {
    if (v.decision === 'confirmed' && (v.confirmedHalalas === null || v.confirmedHalalas === undefined)) ctx.addIssue({ code: 'custom', path: ['confirmedHalalas'], message: 'اكتب مبلغ الوفر الذي تؤكده المالية' });
    if (v.decision === 'rejected' && (v.note ?? '').trim().length < 3) ctx.addIssue({ code: 'custom', path: ['note'], message: 'اذكر سبب عدم تأكيد الوفر' });
  });

// ---- b6: «السجل» [BD §1.6] — every change, action and approval, with search and export ---------------------------------
export const BD_LOG_RECORD_TYPES = ['project', 'plan', 'improvement', 'risk', 'recommendation', 'growth', 'document'] as const;
export const BD_LOG_RECORD_TYPE_AR: Record<(typeof BD_LOG_RECORD_TYPES)[number], string> = { project: 'مشروع تطويري', plan: 'خطة تشغيلية', improvement: 'فرصة تطوير', risk: 'خطر أو تحدٍ', recommendation: 'توصية', growth: 'فرصة نمو', document: 'مستند' };
export const bdLogQuerySchema = z.object({
  q: govOptText(200, 'نص البحث').optional(),
  type: govBlank(z.enum(BD_LOG_RECORD_TYPES, { errorMap: () => ({ message: 'نوع السجل غير صالح' }) })),
  from: govBlank(govDay('من تاريخ')),
  to: govBlank(govDay('إلى تاريخ')),
  page: govPage,
  limit: govLimit,
});
export type BdLogQuery = z.infer<typeof bdLogQuerySchema>;
export type BdSavingDecision = z.infer<typeof bdSavingDecisionSchema>;
export const bdSavingsQuerySchema = z.object({
  state: govBlank(z.enum(BD_SAVING_STATES, { errorMap: () => ({ message: 'حالة الوفر غير صالحة' }) })),
  page: govPage,
  limit: govLimit,
});
/** What a step in the log reads as in an export (the screens read `bd.events` from the locale). */
export const BD_EVENT_TYPE_AR: Record<string, string> = {
  created: 'إنشاء',
  updated: 'تعديل',
  started: 'بدء',
  obstacle_added: 'تسجيل معوق',
  obstacle_resolved: 'معالجة معوق',
  progress: 'تسجيل نسبة إنجاز',
  completed: 'اعتماد الاكتمال',
  task_added: 'إضافة مهمة',
  approve: 'اعتماد',
  start: 'بدء التنفيذ',
  close: 'إغلاق',
  study: 'إحالة للدراسة',
  reject: 'رفض',
  implement: 'تسجيل التنفيذ',
  cancel: 'إلغاء',
  treat: 'بدء المعالجة',
  treated: 'تمت المعالجة',
  not_implemented: 'غير منفذة',
  activity_added: 'إضافة نشاط',
  activity_state: 'تحديث نشاط',
  handover: 'إحالة',
  drop: 'استبعاد',
  version_added: 'إضافة نسخة',
  saving_confirmed: 'تأكيد المالية للوفر',
  saving_rejected: 'عدم تأكيد المالية للوفر',
};
/** BD's settings, read by BD and the executive, edited by BD's manager on its own page (Q38). */
export const BD_SETTING_KEYS = [
  'bd.alert.costRiseBp',
  'bd.alert.marginMinBp',
  'bd.alert.opsErrorsMax',
  'bd.alert.conversionMinBp',
  'bd.alert.onTimeMinBp',
  'bd.alert.attendanceMaxBp',
  'bd.alert.initiativeGraceDays',
  'bd.alert.complaintsRiseBp',
  'bd.alert.supplyCostRiseBp',
  'bd.kpi.newRevenueMonths',
  'bd.improvementKinds',
  'bd.riskLevels',
] as const;
