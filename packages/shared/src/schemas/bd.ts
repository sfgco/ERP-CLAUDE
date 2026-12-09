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
