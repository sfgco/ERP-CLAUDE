import { z } from 'zod';
import { isoDateSchema, objectIdSchema, requiredAr, strictDateSchema, strictAr } from './common';

/**
 * Marketing module [MKT] — slice M1 (MKT §16 «المرحلة الأولى»: المشاريع، الخطط التشغيلية، المهام، التقويم المشترك،
 * التقارير، مؤشرات الأداء). Arabic labels are the spec's own words; lists the spec leaves open are settings in the
 * group «التسويق» (golden rule 10, DECISIONS §25 Q10). Money is integer halalas, rates are basis points (10000 = 100%).
 */

// ---- Projects [MKT §7.1] ------------------------------------------------------------------------
export const MKT_PROJECT_STATES = ['planned', 'in_progress', 'paused', 'completed', 'cancelled'] as const;
export type MktProjectState = (typeof MKT_PROJECT_STATES)[number];
export const MKT_PROJECT_STATE_AR: Record<MktProjectState, string> = {
  planned: 'مخطط',
  in_progress: 'قيد التنفيذ',
  paused: 'متوقف',
  completed: 'مكتمل',
  cancelled: 'ملغي',
};

/** Target segments [MKT §2.2]. */
export const MKT_SEGMENTS = ['families', 'compounds', 'schools', 'restaurants', 'companies'] as const;
export type MktSegment = (typeof MKT_SEGMENTS)[number];
export const MKT_SEGMENT_AR: Record<MktSegment, string> = {
  families: 'الأسر والأفراد',
  compounds: 'المجمعات السكنية',
  schools: 'المدارس والجامعات',
  restaurants: 'المطاعم',
  companies: 'الشركات والمصانع',
};

/** Typed documents kept in the project file [MKT §6.2–6.5, §7.1]; each upload is a version with uploader and time. */
export const MKT_DOCUMENT_TYPES = [
  'profile', // الملف التعريفي
  'operating_plan', // الخطة التشغيلية
  'official', // المستندات الرسمية
  'performance_report', // تقارير الأداء والمتابعة
  'event_report', // تقارير المشاركة في المعارض والمؤتمرات والمناسبات
  'financial', // الفواتير والمستندات المالية ذات العلاقة
  'contract', // عقود التعاون
  'campaign_report', // التقرير التحليلي للحملة [MKT §2.6]
] as const;
export type MktDocumentType = (typeof MKT_DOCUMENT_TYPES)[number];
export const MKT_DOCUMENT_TYPE_AR: Record<MktDocumentType, string> = {
  profile: 'الملف التعريفي',
  operating_plan: 'الخطة التشغيلية',
  official: 'المستندات الرسمية',
  performance_report: 'تقارير الأداء والمتابعة',
  event_report: 'تقارير المشاركة في المعارض والمؤتمرات والمناسبات',
  financial: 'الفواتير والمستندات المالية',
  contract: 'عقود التعاون',
  campaign_report: 'التقرير التحليلي للحملة',
};

// ---- Lists kept as settings (defaults) [DECISIONS §25 Q10] --------------------------------------------
/** «Instagram، X، TikTok، Snapchat وغيرها» [MKT §12.1]. */
export const DEFAULT_MKT_PLATFORMS = ['Instagram', 'X', 'TikTok', 'Snapchat'];
/** «الحملات الرقمية والميدانية والتوعوية» [MKT §2.3]. */
export const DEFAULT_MKT_CAMPAIGN_KINDS = ['رقمية', 'ميدانية', 'توعوية'];
/** «عقود المؤثرين والمشاهير والجهات المتعاونة» [MKT §7.1]. */
export const DEFAULT_MKT_CONTRACT_KINDS = ['مؤثر', 'مشهور', 'جهة متعاونة'];
/** Provisional: from the purpose line of MKT §9 («المناسبات والمعارض والمؤتمرات والفعاليات البيئية والحملات المشتركة»). */
export const DEFAULT_MKT_EVENT_KINDS = ['معرض', 'مؤتمر', 'فعالية بيئية', 'حملة مشتركة', 'مناسبة'];
/** Provisional: «حالة التجهيز» has no values in MKT §9. */
export const DEFAULT_MKT_PREP_STATUSES = ['لم يبدأ', 'قيد التجهيز', 'جاهز'];
/**
 * Departments that share the calendar [MKT §9]: «التنمية» = sustainability (DECISIONS §25 Q14); Operations joins them by
 * the owner's note «التقويم المشترك» (DECISIONS §52 هـ). A database that stored the list before gets `ops` once, by the
 * baseline (`addOperationsToSharedCalendar`).
 */
export const DEFAULT_MKT_SHARED_CALENDAR_DEPARTMENTS = ['marketing', 'sales', 'sustainability', 'ops'];

// ---- Campaigns [MKT §2.3, §2.6] -------------------------------------------------------------------
/** Provisional labels (DECISIONS §25 Q10): the spec names no campaign states. */
export const MKT_CAMPAIGN_STATES = ['planned', 'running', 'ended', 'cancelled'] as const;
export type MktCampaignState = (typeof MKT_CAMPAIGN_STATES)[number];
export const MKT_CAMPAIGN_STATE_AR: Record<MktCampaignState, string> = {
  planned: 'مخططة',
  running: 'قيد التنفيذ',
  ended: 'منتهية',
  cancelled: 'ملغاة',
};

// ---- Plans [MKT §2.1, §6.5–6.6] -------------------------------------------------------------------
export const MKT_PLAN_KINDS = ['annual', 'content_month', 'operating'] as const;
export type MktPlanKind = (typeof MKT_PLAN_KINDS)[number];
export const MKT_PLAN_KIND_AR: Record<MktPlanKind, string> = {
  annual: 'الخطة التسويقية السنوية',
  content_month: 'تقويم المحتوى الشهري',
  operating: 'الخطة التشغيلية',
};
export const MKT_PLAN_STATES = ['draft', 'awaiting_executive', 'approved', 'returned'] as const;
export type MktPlanState = (typeof MKT_PLAN_STATES)[number];
export const MKT_PLAN_STATE_AR: Record<MktPlanState, string> = {
  draft: 'مسودة',
  awaiting_executive: 'بانتظار اعتماد الإدارة العليا',
  approved: 'معتمدة',
  returned: 'معادة للتعديل',
};
export const MKT_PLAN_ITEM_STATUSES = ['planned', 'done', 'missed'] as const;
export type MktPlanItemStatus = (typeof MKT_PLAN_ITEM_STATUSES)[number];
export const MKT_PLAN_ITEM_STATUS_AR: Record<MktPlanItemStatus, string> = {
  planned: 'مخطط',
  done: 'منجز',
  missed: 'لم ينفذ',
};

// ---- Content [MKT §4 ملاحظة تقنية] ------------------------------------------------------------------
/** The four counted kinds of MKT §4; more may be added in `marketing.extraContentTypes`. */
export const MKT_CONTENT_TYPES = ['post', 'photo', 'video', 'reel'] as const;
export type MktContentType = (typeof MKT_CONTENT_TYPES)[number];
export const MKT_CONTENT_TYPE_AR: Record<MktContentType, string> = {
  post: 'منشور',
  photo: 'صورة',
  video: 'فيديو',
  reel: 'ريلز',
};
/** M1 uses `draft` and `published`; the approval states arrive with the M3 flow [MKT §2.7]. */
export const MKT_CONTENT_STATES = [
  'draft',
  'awaiting_approval',
  'approved',
  'rejected',
  'published',
] as const;
export type MktContentState = (typeof MKT_CONTENT_STATES)[number];
export const MKT_CONTENT_STATE_AR: Record<MktContentState, string> = {
  draft: 'مسودة',
  awaiting_approval: 'بانتظار الاعتماد',
  approved: 'معتمد',
  rejected: 'مرفوض',
  published: 'منشور',
};

// ---- Metrics, targets, actuals [MKT §4, §12, §13] ----------------------------------------------------
export const MKT_METRIC_UNITS = ['count', 'bp', 'halalas'] as const;
export type MktMetricUnit = (typeof MKT_METRIC_UNITS)[number];
export const MKT_ACTUAL_SOURCES = ['manual', 'imported', 'computed'] as const;
export type MktActualSource = (typeof MKT_ACTUAL_SOURCES)[number];
export const MKT_ACTUAL_SOURCE_AR: Record<MktActualSource, string> = {
  manual: 'إدخال يدوي',
  imported: 'مستورد',
  computed: 'محسوب من النظام',
};
export const MKT_TARGET_SCOPES = ['department', 'project', 'campaign'] as const;
export type MktTargetScope = (typeof MKT_TARGET_SCOPES)[number];

export interface MktMetricSeed {
  code: string;
  nameAr: string;
  unit: MktMetricUnit;
  direction: 'higher' | 'lower';
  /** Computed by the system from its own records (never typed in). */
  computeKey?: string;
  /** A rate derived from other metrics: Σ numerators ÷ denominator × 100 (never typed in). */
  formula?: { numerators: string[]; denominator: string };
  /** One of the ten KPIs of MKT §4 (registered in the core KPI registry as `mkt.<code>`). */
  kpi?: boolean;
  /** Offered in the per-project analysis form [MKT §12.1]. */
  analysis?: boolean;
  /** Target the spec itself gives (MKT §4 «30% فأعلى», «3% فأعلى»). */
  specTarget?: number;
}

/**
 * Built-in metrics: the countable fields of MKT §12.1 and the KPIs of MKT §4 and §13. The manager adds more at
 * runtime («إمكانية إضافة مؤشرات جديدة عند الحاجة», §12.2, §15.9). Names are the spec's words.
 */
export const MKT_BUILTIN_METRICS: MktMetricSeed[] = [
  {
    code: 'posts',
    nameAr: 'عدد المنشورات',
    unit: 'count',
    direction: 'higher',
    computeKey: 'content.all',
    kpi: true,
    analysis: true,
  },
  {
    code: 'photos',
    nameAr: 'عدد الصور',
    unit: 'count',
    direction: 'higher',
    computeKey: 'content.photo',
    kpi: true,
    analysis: true,
  },
  {
    code: 'videos',
    nameAr: 'عدد الفيديوهات',
    unit: 'count',
    direction: 'higher',
    computeKey: 'content.video',
    kpi: true,
    analysis: true,
  },
  {
    code: 'reels',
    nameAr: 'عدد الريلز',
    unit: 'count',
    direction: 'higher',
    computeKey: 'content.reel',
    kpi: true,
    analysis: true,
  },
  { code: 'views', nameAr: 'عدد المشاهدات', unit: 'count', direction: 'higher', analysis: true },
  { code: 'likes', nameAr: 'عدد الإعجابات', unit: 'count', direction: 'higher', analysis: true },
  { code: 'comments', nameAr: 'عدد التعليقات', unit: 'count', direction: 'higher', analysis: true },
  { code: 'shares', nameAr: 'عدد المشاركات', unit: 'count', direction: 'higher', analysis: true },
  { code: 'saves', nameAr: 'عدد مرات الحفظ', unit: 'count', direction: 'higher', analysis: true },
  { code: 'visits', nameAr: 'عدد الزيارات', unit: 'count', direction: 'higher', analysis: true },
  { code: 'additions', nameAr: 'عدد الإضافات', unit: 'count', direction: 'higher', analysis: true },
  { code: 'leads', nameAr: 'عدد العملاء المحتملين', unit: 'count', direction: 'higher', analysis: true },
  {
    code: 'promo_customers',
    nameAr: 'عدد العملاء من الترويج',
    unit: 'count',
    direction: 'higher',
    analysis: true,
  },
  { code: 'downloads', nameAr: 'التحميلات الجديدة', unit: 'count', direction: 'higher', kpi: true },
  { code: 'eligible_downloads', nameAr: 'التحميلات المؤهلة للقياس', unit: 'count', direction: 'higher' },
  { code: 'first_orders', nameAr: 'المستخدمون الذين نفذوا أول طلب', unit: 'count', direction: 'higher' },
  { code: 'orders', nameAr: 'عدد الطلبات الناتجة عن الحملات', unit: 'count', direction: 'higher' },
  { code: 'signups', nameAr: 'التسجيلات الجديدة', unit: 'count', direction: 'higher' },
  // MKT-05 lives in the customer app; its figures are typed or imported here until the app is connected (Q2).
  { code: 'referrals', nameAr: 'الإحالات (ادعُ صديقاً)', unit: 'count', direction: 'higher' },
  {
    code: 'download_to_first_order',
    nameAr: 'التحويل من تحميل إلى أول طلب',
    unit: 'bp',
    direction: 'higher',
    formula: { numerators: ['first_orders'], denominator: 'eligible_downloads' },
    kpi: true,
    specTarget: 3000,
  },
  {
    code: 'engagement_rate',
    nameAr: 'معدل التفاعل',
    unit: 'bp',
    direction: 'higher',
    formula: { numerators: ['likes', 'comments', 'shares', 'saves'], denominator: 'views' },
    kpi: true,
    specTarget: 300,
  },
  {
    code: 'b2b_leads',
    nameAr: 'العملاء المحتملون من الشركات',
    unit: 'count',
    direction: 'higher',
    computeKey: 'leads.to_sales',
    kpi: true,
  },
  {
    code: 'content_adherence',
    nameAr: 'نسبة الالتزام بخطة المحتوى',
    unit: 'bp',
    direction: 'higher',
    computeKey: 'plan.content_adherence',
    kpi: true,
  },
  {
    code: 'operating_plan_adherence',
    nameAr: 'نسبة إنجاز الخطة التشغيلية',
    unit: 'bp',
    direction: 'higher',
    computeKey: 'plan.operating_adherence',
    kpi: true,
  },
  {
    code: 'campaigns_executed',
    nameAr: 'عدد الحملات المنفذة',
    unit: 'count',
    direction: 'higher',
    computeKey: 'campaigns.executed',
  },
  {
    code: 'spend',
    nameAr: 'المصروفات التسويقية',
    unit: 'halalas',
    direction: 'lower',
    computeKey: 'expenses.paid',
  },
  {
    code: 'cac',
    nameAr: 'تكلفة اكتساب العميل (CAC)',
    unit: 'halalas',
    direction: 'lower',
    computeKey: 'cac',
    kpi: true,
  },
];
export const MKT_KPI_CODE = (code: string) => `mkt.${code}`;

/** Card status [MKT §13]: «قيد التنفيذ» while the period is open and the target is not met yet (the spec's example). */
export const MKT_KPI_STATUSES = [
  'in_progress',
  'achieved',
  'below',
  'exceeded',
  'no_target',
  'no_data',
] as const;
export type MktKpiStatus = (typeof MKT_KPI_STATUSES)[number];
export const MKT_KPI_STATUS_AR: Record<MktKpiStatus, string> = {
  in_progress: 'قيد التنفيذ',
  achieved: 'محقق',
  below: 'أقل من المستهدف',
  exceeded: 'متجاوز للمستهدف',
  no_target: 'لا يوجد مستهدف',
  no_data: 'لا توجد بيانات',
};

// ---- zod ------------------------------------------------------------------------------------------
const periodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'الشهر بصيغة YYYY-MM');
const name = z.string().trim().min(2).max(200);
const text = (max = 5000) => z.string().trim().max(max);
const halalas = z.number().int().min(0).max(1_000_000_000_00);

export const createMktProjectSchema = z
  .object({
    nameAr: name,
    strategy: text().optional(),
    segments: z.array(z.enum(MKT_SEGMENTS)).default([]),
    platforms: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
    state: z.enum(MKT_PROJECT_STATES).default('planned'),
    ownerUserId: objectIdSchema,
    memberUserIds: z.array(objectIdSchema).max(100).default([]),
    startDate: isoDateSchema,
    endDate: isoDateSchema.optional(),
    /** «ميزانية مخططة» (DECISIONS §25 Q9): a plan figure, not an accounting one. */
    plannedBudgetHalalas: halalas.optional(),
    logoAttachmentId: objectIdSchema.optional(),
  })
  .strict()
  .refine((p) => !p.endDate || p.endDate >= p.startDate, {
    message: 'تاريخ النهاية قبل تاريخ البداية',
    path: ['endDate'],
  });
export type CreateMktProjectInput = z.infer<typeof createMktProjectSchema>;
export const updateMktProjectSchema = z
  .object({
    nameAr: name.optional(),
    strategy: text().optional(),
    segments: z.array(z.enum(MKT_SEGMENTS)).optional(),
    platforms: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
    ownerUserId: objectIdSchema.optional(),
    memberUserIds: z.array(objectIdSchema).max(100).optional(),
    startDate: isoDateSchema.optional(),
    endDate: isoDateSchema.nullable().optional(),
    plannedBudgetHalalas: halalas.nullable().optional(),
    logoAttachmentId: objectIdSchema.nullable().optional(),
  })
  .strict();
export type UpdateMktProjectInput = z.infer<typeof updateMktProjectSchema>;
export const mktProjectStateSchema = z
  .object({ state: z.enum(MKT_PROJECT_STATES), reason: text(1000).optional() })
  .strict();
export const listMktProjectsQuerySchema = z.object({
  state: z.enum(MKT_PROJECT_STATES).optional(),
  mine: z.coerce.boolean().optional(),
  q: z.string().trim().max(80).optional(),
});

/**
 * Platform account [MKT §7.1 «بيانات الحسابات», §15.11; DECISIONS §25 Q1]. There is NO password field: `.strict()`
 * rejects any unknown key, so a client that sends one gets 400 instead of having it silently stored or dropped.
 */
export const mktPlatformAccountSchema = z
  .object({
    platform: z.string().trim().min(1).max(60),
    handle: z.string().trim().min(1).max(120),
    profileUrl: z.string().trim().url().max(500).optional(),
    responsibleUserId: objectIdSchema,
    /** Where the login is kept (e.g. the name of the vault in the password manager) — never the login itself. */
    credentialLocation: text(300).optional(),
    twoFactorHolderUserId: objectIdSchema.optional(),
    recoveryOwner: text(200).optional(),
    lastRotatedAt: isoDateSchema.optional(),
  })
  .strict();
export type MktPlatformAccountInput = z.infer<typeof mktPlatformAccountSchema>;

export const mktContractSchema = z
  .object({
    kind: z.string().trim().min(1).max(60),
    counterpartyName: name,
    partyId: objectIdSchema.optional(),
    startDate: isoDateSchema,
    endDate: isoDateSchema.optional(),
    /** The signed file; kept as a versioned document of the project with an expiry alert. */
    attachmentId: objectIdSchema,
    notes: text(2000).optional(),
  })
  .strict()
  .refine((c) => !c.endDate || c.endDate >= c.startDate, {
    message: 'تاريخ النهاية قبل تاريخ البداية',
    path: ['endDate'],
  });
export type MktContractInput = z.infer<typeof mktContractSchema>;

export const createMktCampaignSchema = z
  .object({
    projectId: objectIdSchema, // every campaign belongs to a project (DECISIONS §25 Q5)
    nameAr: name,
    kind: z.string().trim().min(1).max(60),
    segments: z.array(z.enum(MKT_SEGMENTS)).default([]),
    platforms: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
    ownerUserId: objectIdSchema.optional(),
    startDate: isoDateSchema,
    endDate: isoDateSchema,
    plannedBudgetHalalas: halalas.optional(),
    description: text().optional(),
  })
  .strict()
  .refine((c) => c.endDate >= c.startDate, { message: 'تاريخ النهاية قبل تاريخ البداية', path: ['endDate'] });
export type CreateMktCampaignInput = z.infer<typeof createMktCampaignSchema>;
export const updateMktCampaignSchema = z
  .object({
    nameAr: name.optional(),
    kind: z.string().trim().min(1).max(60).optional(),
    segments: z.array(z.enum(MKT_SEGMENTS)).optional(),
    platforms: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
    ownerUserId: objectIdSchema.optional(),
    startDate: isoDateSchema.optional(),
    endDate: isoDateSchema.optional(),
    plannedBudgetHalalas: halalas.nullable().optional(),
    description: text().optional(),
  })
  .strict();
export type UpdateMktCampaignInput = z.infer<typeof updateMktCampaignSchema>;
export const mktCampaignStateSchema = z
  .object({ state: z.enum(MKT_CAMPAIGN_STATES), reason: text(1000).optional() })
  .strict();
export const mktCampaignReportSchema = z
  .object({ attachmentId: objectIdSchema, summary: text().optional() })
  .strict();
export const listMktCampaignsQuerySchema = z.object({
  projectId: objectIdSchema.optional(),
  state: z.enum(MKT_CAMPAIGN_STATES).optional(),
  reportDue: z.coerce.boolean().optional(),
  /** Campaigns that ran inside a month (dashboard drill-down «عدد الحملات المنفذة»). */
  period: periodSchema.optional(),
});

const planItemSchema = z
  .object({
    title: name,
    /** Annual plan: any day of the month; operating plan: the due date; content calendar: the publishing day. */
    date: isoDateSchema,
    platform: z.string().trim().max(60).optional(),
    contentType: z.string().trim().max(60).optional(),
    projectId: objectIdSchema.optional(),
    campaignId: objectIdSchema.optional(),
    ownerUserId: objectIdSchema.optional(),
    notes: text(1000).optional(),
  })
  .strict();
export type MktPlanItemInput = z.infer<typeof planItemSchema>;
export const createMktPlanSchema = z
  .object({
    kind: z.enum(MKT_PLAN_KINDS),
    year: z.number().int().min(2020).max(2100),
    month: z.number().int().min(1).max(12).optional(),
    projectId: objectIdSchema.optional(),
    title: name,
    attachmentId: objectIdSchema.optional(),
    items: z.array(planItemSchema).max(500).default([]),
  })
  .strict()
  .refine((p) => p.kind !== 'content_month' || !!p.month, {
    message: 'حدّد الشهر لتقويم المحتوى',
    path: ['month'],
  });
export type CreateMktPlanInput = z.infer<typeof createMktPlanSchema>;
export const updateMktPlanSchema = z
  .object({
    title: name.optional(),
    attachmentId: objectIdSchema.nullable().optional(),
    items: z
      .array(planItemSchema.extend({ _id: objectIdSchema.optional() }))
      .max(500)
      .optional(),
  })
  .strict();
export type UpdateMktPlanInput = z.infer<typeof updateMktPlanSchema>;
export const mktPlanDecisionSchema = z
  .object({ approve: z.boolean(), reason: text(2000).optional() })
  .strict()
  .refine((d) => d.approve || !!d.reason?.trim(), { message: 'سبب الإعادة مطلوب', path: ['reason'] });
export const mktPlanItemStatusSchema = z
  .object({ status: z.enum(MKT_PLAN_ITEM_STATUSES), note: text(1000).optional() })
  .strict();
export const listMktPlansQuerySchema = z.object({
  kind: z.enum(MKT_PLAN_KINDS).optional(),
  year: z.coerce.number().int().optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
  projectId: objectIdSchema.optional(),
  state: z.enum(MKT_PLAN_STATES).optional(),
  /** Plans waiting for the caller's decision (executive queue). */
  awaitingMe: z.coerce.boolean().optional(),
});

export const createMktContentSchema = z
  .object({
    projectId: objectIdSchema,
    campaignId: objectIdSchema.optional(),
    platform: z.string().trim().min(1).max(60),
    contentType: z.string().trim().min(1).max(60),
    title: name,
    attachmentIds: z.array(objectIdSchema).max(20).default([]),
    planId: objectIdSchema.optional(),
    planItemId: objectIdSchema.optional(),
  })
  .strict();
export type CreateMktContentInput = z.infer<typeof createMktContentSchema>;
export const publishMktContentSchema = z
  .object({
    publishedAt: strictDateSchema.optional(),
    publishedUrl: z.string().trim().url().max(500).optional(),
  })
  .strict();
export const listMktContentQuerySchema = z.object({
  projectId: objectIdSchema.optional(),
  campaignId: objectIdSchema.optional(),
  platform: z.string().trim().max(60).optional(),
  contentType: z.string().trim().max(60).optional(),
  state: z.enum(MKT_CONTENT_STATES).optional(),
  period: periodSchema.optional(),
});

export const createMktMetricSchema = z
  .object({
    nameAr: name,
    unit: z.enum(MKT_METRIC_UNITS).default('count'),
    direction: z.enum(['higher', 'lower']).default('higher'),
    /** «يحدد نوع الإضافة المقصود» [MKT §12.1] or any clarification of what is counted. */
    description: text(500).optional(),
  })
  .strict();
export const updateMktMetricSchema = z
  .object({ nameAr: name.optional(), description: text(500).optional(), active: z.boolean().optional() })
  .strict();
export const mktAnalysisFormSchema = z
  .object({ metricCodes: z.array(z.string().trim().min(1).max(60)).min(1).max(60) })
  .strict();

export const setMktTargetSchema = z
  .object(
    {
      metricCode: z
        .string(requiredAr('اختر المؤشر'))
        .trim()
        .min(1, 'اختر المؤشر')
        .max(60, 'اختر المؤشر من القائمة'),
      period: z
        .string(requiredAr('اختر الشهر', 'الشهر بصيغة YYYY-MM'))
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'الشهر بصيغة YYYY-MM'),
      scope: z.enum(MKT_TARGET_SCOPES, {
        error: 'اختر المستهدف: للقسم أو لمشروع أو لحملة',
      }),
      scopeId: z
        .string(requiredAr('حدّد المشروع أو الحملة'))
        .regex(/^[a-f\d]{24}$/i, 'معرّف غير صالح')
        .optional(),
      platform: z.string(requiredAr('المنصة نص')).trim().max(60, 'اختر المنصة من القائمة').optional(),
      value: z
        .number(requiredAr('القيمة مطلوبة', 'القيمة رقم'))
        .int('القيمة عدد صحيح')
        .min(0, 'القيمة لا تكون سالبة')
        .max(1_000_000_000_000, 'القيمة كبيرة جداً'),
      reason: z.string(requiredAr('السبب نص')).trim().max(1000, 'السبب لا يتجاوز 1000 حرف').optional(),
    },
    requiredAr('بيانات المستهدف مطلوبة'),
  )
  .apply(strictAr, 'حقل غير معروف في المستهدف')
  .refine((t) => t.scope === 'department' || !!t.scopeId, {
    message: 'حدّد المشروع أو الحملة',
    path: ['scopeId'],
  });
export type SetMktTargetInput = z.infer<typeof setMktTargetSchema>;
export const withdrawMktTargetSchema = z
  .object(
    {
      reason: z
        .string(requiredAr('اذكر سبب السحب'))
        .trim()
        .min(2, 'اذكر سبب السحب')
        .max(1000, 'السبب لا يتجاوز 1000 حرف'),
    },
    requiredAr('اذكر سبب السحب'),
  )
  .apply(strictAr, 'حقل غير معروف');
export const listMktTargetsQuerySchema = z.object({
  period: periodSchema.optional(),
  scope: z.enum(MKT_TARGET_SCOPES).optional(),
  scopeId: objectIdSchema.optional(),
  metricCode: z.string().trim().max(60).optional(),
  history: z.coerce.boolean().optional(),
});

export const recordMktActualSchema = z
  .object({
    metricCode: z.string().trim().min(1).max(60),
    period: periodSchema,
    projectId: objectIdSchema,
    campaignId: objectIdSchema.optional(),
    platform: z.string().trim().max(60).optional(),
    value: z.number().int().min(0).max(1_000_000_000_000),
    /** `computed` is never accepted from a client. */
    source: z.enum(['manual', 'imported']).default('manual'),
    /** Imported numbers name their source (file name, tool) [MKT §12.2 ملاحظة]. */
    sourceDetail: text(300).optional(),
    asOf: strictDateSchema.optional(),
    note: text(1000).optional(),
  })
  .strict()
  .refine((a) => a.source !== 'imported' || !!a.sourceDetail?.trim(), {
    message: 'اذكر مصدر الأرقام المستوردة',
    path: ['sourceDetail'],
  });
export type RecordMktActualInput = z.infer<typeof recordMktActualSchema>;
export const importMktActualsSchema = z
  .object({
    projectId: objectIdSchema,
    period: periodSchema,
    sourceDetail: z.string().trim().min(2).max(300),
    asOf: strictDateSchema.optional(),
    rows: z
      .array(
        z
          .object({
            metricCode: z.string().trim().min(1).max(60),
            campaignId: objectIdSchema.optional(),
            platform: z.string().trim().max(60).optional(),
            value: z.number().int().min(0).max(1_000_000_000_000),
          })
          .strict(),
      )
      .min(1)
      .max(500),
  })
  .strict();
export type ImportMktActualsInput = z.infer<typeof importMktActualsSchema>;
export const mktAnalysisNoteSchema = z
  .object({
    period: periodSchema,
    campaignId: objectIdSchema.optional(),
    platform: z.string().trim().max(60).optional(),
    /** «أبرز المناطق» [MKT §12.1]. */
    topRegions: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
    /** «الملاحظات: تدوين التحليل والتوصيات». */
    notes: text().optional(),
  })
  .strict();
export const mktAnalysisQuerySchema = z.object({
  period: periodSchema.optional(),
  from: periodSchema.optional(),
  to: periodSchema.optional(),
  campaignId: objectIdSchema.optional(),
  platform: z.string().trim().max(60).optional(),
});
export const mktDashboardQuerySchema = z.object({
  period: periodSchema.optional(),
  projectId: objectIdSchema.optional(),
  campaignId: objectIdSchema.optional(),
});

/** Reports [MKT §5]: «قابلة للتصفية حسب المشروع، والحملة، والمنصة، والفترة الزمنية، ونوع المحتوى». */
export const mktReportFiltersSchema = z.object({
  from: periodSchema.optional(),
  to: periodSchema.optional(),
  year: z.coerce.number().int().optional(),
  projectId: objectIdSchema.optional(),
  campaignId: objectIdSchema.optional(),
  platform: z.string().trim().max(60).optional(),
  contentType: z.string().trim().max(60).optional(),
  /** Expenses report [MKT §8.2 التقارير]: type and state of the request. */
  requestType: z.string().trim().max(60).optional(),
  state: z.string().trim().max(40).optional(),
});
export type MktReportFilters = z.infer<typeof mktReportFiltersSchema>;
/** The nine reports of MKT §5; the ones that need M2 / M3 data are listed with the slice that fills them. */
export const MKT_REPORTS = [
  { resource: 'marketing.report.annual_plan', labelAr: 'الخطة التسويقية السنوية', slice: 'M1' },
  { resource: 'marketing.report.content_calendar', labelAr: 'تقويم المحتوى الشهري', slice: 'M1' },
  { resource: 'marketing.report.campaign_monthly', labelAr: 'تقرير أداء شهري لكل حملة', slice: 'M1' },
  { resource: 'marketing.report.platform', labelAr: 'تقرير أداء لكل منصة تسويقية', slice: 'M1' },
  { resource: 'marketing.report.expenses_budget', labelAr: 'تقرير المصروفات والميزانية', slice: 'M2' },
  {
    resource: 'marketing.report.campaign_results',
    labelAr: 'تقرير التحميلات والعملاء الجدد والطلبات الناتجة عن الحملات',
    slice: 'M3',
  },
  {
    resource: 'marketing.report.content_by_type_platform',
    labelAr: 'تقرير المحتوى المنشور حسب النوع والمنصة',
    slice: 'M1',
  },
  {
    resource: 'marketing.report.target_vs_actual',
    labelAr: 'تقرير مقارنة المستهدف بالنتائج الفعلية',
    slice: 'M1',
  },
  {
    resource: 'marketing.report.leads_to_sales',
    labelAr: 'تقرير العملاء المحتملين المحولين إلى قسم المبيعات',
    slice: 'M3',
  },
] as const;

// ---- M2: expenses [MKT §8] and procurement tickets [MKT §10] ---------------------------------------
/** Provisional lists: «نوع الطلب» has no values in MKT §8.1 / §10.1; the Marketing manager edits them. */
export const DEFAULT_MKT_EXPENSE_TYPES = [
  'إعلانات ممولة',
  'مؤثرون ومشاهير',
  'إنتاج محتوى',
  'مطبوعات',
  'فعاليات ومعارض',
  'اشتراكات وأدوات',
  'أخرى',
];
export const DEFAULT_MKT_PROCUREMENT_TYPES = [
  'مطبوعات',
  'هدايا دعائية',
  'تجهيزات فعاليات',
  'خدمات تصوير وإنتاج',
  'أخرى',
];

/** Who holds a request now: the same record moves between departments (golden rule 6). */
export const MKT_REQUEST_HOLDERS = ['marketing', 'procurement', 'finance'] as const;
export type MktRequestHolder = (typeof MKT_REQUEST_HOLDERS)[number];
export const MKT_REQUEST_HOLDER_AR: Record<MktRequestHolder, string> = {
  marketing: 'التسويق',
  procurement: 'المشتريات',
  finance: 'المالية',
};

/** MKT §8.2 «الحالات المقترحة» + «يحتاج استكمال بيانات» (FIN §5; DECISIONS §25 Q3). */
export const MKT_EXPENSE_STATES = [
  'new',
  'at_finance',
  'finance_needs_info',
  'approved',
  'rejected',
  'paying',
  'paid',
  'cancelled',
] as const;
export type MktExpenseState = (typeof MKT_EXPENSE_STATES)[number];
export const MKT_EXPENSE_STATE_AR: Record<MktExpenseState, string> = {
  new: 'جديد',
  at_finance: 'بانتظار اعتماد المالية',
  finance_needs_info: 'يحتاج استكمال بيانات',
  approved: 'معتمد',
  rejected: 'مرفوض',
  paying: 'قيد الصرف',
  paid: 'تم الصرف',
  cancelled: 'ملغي',
};
/** The canonical Finance label of the same state [FIN §5] — what the Finance queue shows (Q3 option a). */
export const MKT_EXPENSE_FINANCE_AR: Record<MktExpenseState, string> = {
  new: 'مسودة',
  at_finance: 'تحت المراجعة',
  finance_needs_info: 'يحتاج استكمال',
  approved: 'معتمد',
  rejected: 'مرفوض',
  paying: 'بانتظار السداد',
  paid: 'مدفوع',
  cancelled: 'ملغي',
};
export const MKT_EXPENSE_HOLDER: Record<MktExpenseState, MktRequestHolder> = {
  new: 'marketing',
  at_finance: 'finance',
  finance_needs_info: 'marketing',
  approved: 'finance',
  rejected: 'marketing',
  paying: 'finance',
  paid: 'marketing',
  cancelled: 'marketing',
};
export const MKT_EXPENSE_ACTIONS = [
  'submit',
  'cancel',
  'finance_return',
  'finance_approve',
  'finance_reject',
  'start_payment',
  'mark_paid',
] as const;
export type MktExpenseAction = (typeof MKT_EXPENSE_ACTIONS)[number];

/** MKT §10.2 «الحالات», verbatim. */
export const MKT_TICKET_STATES = [
  'new',
  'under_review',
  'at_finance',
  'approved',
  'executing',
  'processing',
  'delivered',
  'rejected',
  'cancelled',
] as const;
export type MktTicketState = (typeof MKT_TICKET_STATES)[number];
export const MKT_TICKET_STATE_AR: Record<MktTicketState, string> = {
  new: 'جديد',
  under_review: 'قيد المراجعة',
  at_finance: 'بانتظار اعتماد المالية',
  approved: 'معتمد',
  executing: 'قيد التنفيذ',
  processing: 'قيد المعالجة',
  delivered: 'تم التسليم',
  rejected: 'مرفوض',
  cancelled: 'ملغي',
};
export const MKT_TICKET_HOLDER: Record<MktTicketState, MktRequestHolder> = {
  new: 'marketing',
  under_review: 'procurement',
  at_finance: 'finance',
  approved: 'procurement',
  executing: 'procurement',
  processing: 'procurement',
  delivered: 'marketing',
  rejected: 'marketing',
  cancelled: 'marketing',
};
/**
 * The names of a Marketing expense's or ticket's log types — the same words as the page's `mkt.requests.log` (a web
 * test keeps them equal) — for the Procurement and Finance pages that show that log (QA-e).
 */
export const MKT_REQUEST_LOG_AR: Record<string, string> = {
  created: 'إنشاء الطلب',
  updated: 'تعديل البيانات',
  submit: 'إرسال',
  cancel: 'إلغاء',
  finance_return: 'طلب استكمال من المالية',
  finance_approve: 'اعتماد المالية',
  finance_reject: 'رفض المالية',
  start_payment: 'بدء الصرف',
  mark_paid: 'تم الصرف',
  quote_added: 'إضافة عرض سعر',
  send_to_finance: 'تحويل العروض إلى المالية',
  procurement_reject: 'رفض المشتريات',
  start_execution: 'بدء التنفيذ',
  mark_processing: 'قيد المعالجة',
  deliver: 'التسليم لقسم التسويق',
  receipt_confirmed: 'تأكيد الاستلام',
};
export const MKT_TICKET_ACTIONS = [
  'submit',
  'cancel',
  'send_to_finance',
  'procurement_reject',
  'finance_return',
  'finance_approve',
  'finance_reject',
  'start_execution',
  'mark_processing',
  'deliver',
] as const;
export type MktTicketAction = (typeof MKT_TICKET_ACTIONS)[number];

const requestType = z.string().trim().min(1).max(60);
const attachmentIds = z.array(objectIdSchema).max(20).default([]);
export const createMktExpenseSchema = z
  .object({
    projectId: objectIdSchema.optional(),
    campaignId: objectIdSchema.optional(),
    requestType,
    purpose: text(3000).min(3, 'اكتب الغرض من المصروف'),
    amountHalalas: halalas.min(1, 'المبلغ المطلوب أكبر من صفر'),
    attachmentIds,
  })
  .strict()
  .refine((e) => !!e.projectId || !!e.campaignId, {
    message: 'اربط الطلب بمشروع أو حملة',
    path: ['projectId'],
  });
export type CreateMktExpenseInput = z.infer<typeof createMktExpenseSchema>;
export const updateMktExpenseSchema = z
  .object({
    requestType: requestType.optional(),
    purpose: text(3000).min(3).optional(),
    amountHalalas: halalas.min(1).optional(),
    addAttachmentIds: z.array(objectIdSchema).max(20).optional(),
  })
  .strict();
export type UpdateMktExpenseInput = z.infer<typeof updateMktExpenseSchema>;
export const mktExpenseActionSchema = z
  .object({
    action: z.enum(MKT_EXPENSE_ACTIONS),
    reason: text(2000).optional(),
    notes: text(2000).optional(),
    /** Finance only: the approved and the paid amounts (default: the requested / approved amount). */
    approvedAmountHalalas: halalas.min(1).optional(),
    paidAmountHalalas: halalas.min(1).optional(),
    paymentProofAttachmentId: objectIdSchema.optional(),
  })
  .strict();
export type MktExpenseActionInput = z.infer<typeof mktExpenseActionSchema>;
const requestListBase = {
  view: z.enum(['marketing', 'incoming']).default('marketing'),
  projectId: objectIdSchema.optional(),
  campaignId: objectIdSchema.optional(),
  requestType: z.string().trim().max(60).optional(),
  state: z.string().trim().max(40).optional(),
  /** Month of the request date. */
  period: periodSchema.optional(),
  /** Month in which Finance paid it (expenses) — the drill-down of the spend card. */
  paidPeriod: periodSchema.optional(),
  includeHistory: z.coerce.boolean().optional(),
};
export const listMktExpensesQuerySchema = z.object(requestListBase);
export const mktExpenseReportQuerySchema = z.object({
  period: periodSchema.optional(),
  paidPeriod: periodSchema.optional(),
  projectId: objectIdSchema.optional(),
  campaignId: objectIdSchema.optional(),
  requestType: z.string().trim().max(60).optional(),
  state: z.string().trim().max(40).optional(),
});

export const createMktTicketSchema = z
  .object({
    projectId: objectIdSchema.optional(),
    /** A shared-calendar event («اسم المشروع أو المناسبة»). */
    eventId: objectIdSchema.optional(),
    requestType,
    description: text(3000).min(3, 'صف المواد أو الخدمات المطلوبة'),
    quantity: z.number().positive().max(1_000_000),
    unit: text(40).optional(),
    specifications: text(3000).optional(),
    neededBy: isoDateSchema,
    attachmentIds,
    notes: text(2000).optional(),
  })
  .strict()
  .refine((e) => !!e.projectId || !!e.eventId, {
    message: 'اربط التذكرة بمشروع أو مناسبة',
    path: ['projectId'],
  });
export type CreateMktTicketInput = z.infer<typeof createMktTicketSchema>;
export const updateMktTicketSchema = z
  .object({
    requestType: requestType.optional(),
    description: text(3000).min(3).optional(),
    quantity: z.number().positive().max(1_000_000).optional(),
    unit: text(40).optional(),
    specifications: text(3000).optional(),
    neededBy: isoDateSchema.optional(),
    notes: text(2000).optional(),
    addAttachmentIds: z.array(objectIdSchema).max(20).optional(),
  })
  .strict();
export type UpdateMktTicketInput = z.infer<typeof updateMktTicketSchema>;
/** A supplier quote: added by Procurement only [MKT §10.2.2]. */
export const mktTicketQuoteSchema = z
  .object({
    supplierName: z.string().trim().min(2).max(200),
    amountHalalas: halalas.min(1),
    attachmentId: objectIdSchema,
    deliveryDays: z.number().int().min(0).max(365).optional(),
    notes: text(2000).optional(),
  })
  .strict();
export type MktTicketQuoteInput = z.infer<typeof mktTicketQuoteSchema>;
export const mktTicketActionSchema = z
  .object({
    action: z.enum(MKT_TICKET_ACTIONS),
    reason: text(2000).optional(),
    notes: text(2000).optional(),
    /** Procurement's recommendation when sending to Finance; Finance approves one quote. */
    quoteId: objectIdSchema.optional(),
  })
  .strict();
export type MktTicketActionInput = z.infer<typeof mktTicketActionSchema>;
export const mktTicketReceiptSchema = z.object({ note: text(2000).optional() }).strict();
export const listMktTicketsQuerySchema = z.object({ ...requestListBase, eventId: objectIdSchema.optional() });

// ---- M3: tracking links and promo codes [MKT §2.4, MKT-01] -----------------------------------------
export const MKT_TRACKING_KINDS = ['utm', 'promo'] as const;
export type MktTrackingKind = (typeof MKT_TRACKING_KINDS)[number];
export const MKT_TRACKING_KIND_AR: Record<MktTrackingKind, string> = {
  utm: 'رابط تتبع',
  promo: 'رمز ترويجي',
};
/** What a link or a code is measured by: «التحميلات والتسجيلات والطلبات الناتجة عنها» (+ first orders for the §4 KPI). */
export const MKT_TRACKING_METRICS = ['downloads', 'signups', 'orders', 'first_orders'] as const;
export type MktTrackingMetric = (typeof MKT_TRACKING_METRICS)[number];
const utmPart = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[A-Za-z0-9_.-]+$/, 'أحرف لاتينية وأرقام و _ . - فقط');
export const createMktTrackingSchema = z
  .object({
    kind: z.enum(MKT_TRACKING_KINDS),
    label: name,
    platform: z.string().trim().max(60).optional(),
    /** UTM link: the destination (store page, landing page) and the UTM parts. */
    baseUrl: z.string().trim().url().max(500).optional(),
    utmSource: utmPart.optional(),
    utmMedium: utmPart.optional(),
    utmCampaign: utmPart.optional(),
    utmContent: utmPart.optional(),
    /** Promo code: unique across the system, stored upper-case. */
    promoCode: z
      .string()
      .trim()
      .min(3)
      .max(30)
      .regex(/^[A-Za-z0-9_-]+$/, 'أحرف لاتينية وأرقام فقط')
      .optional(),
    notes: text(1000).optional(),
  })
  .strict()
  .refine((t) => t.kind !== 'utm' || (!!t.baseUrl && !!t.utmSource && !!t.utmMedium && !!t.utmCampaign), {
    message: 'أكمل الرابط ومصدر UTM ووسيطه واسم الحملة',
    path: ['baseUrl'],
  })
  .refine((t) => t.kind !== 'promo' || !!t.promoCode, {
    message: 'اكتب الرمز الترويجي',
    path: ['promoCode'],
  });
export type CreateMktTrackingInput = z.infer<typeof createMktTrackingSchema>;
export const mktTrackingResultSchema = z
  .object({
    period: periodSchema,
    metricCode: z.enum(MKT_TRACKING_METRICS),
    value: z.number().int().min(0).max(1_000_000_000),
    note: text(500).optional(),
  })
  .strict();
export const importMktTrackingResultsSchema = z
  .object({
    period: periodSchema,
    /** The file or tool the figures came from («مع تسجيل مصدر البيانات» — MKT §12.2). */
    sourceDetail: z.string().trim().min(2).max(200),
    asOf: strictDateSchema.optional(),
    rows: z
      .array(
        z
          .object({
            trackingId: objectIdSchema.optional(),
            code: z.string().trim().max(120).optional(),
            metricCode: z.enum(MKT_TRACKING_METRICS),
            value: z.number().int().min(0).max(1_000_000_000),
          })
          .strict(),
      )
      .min(1)
      .max(500),
  })
  .strict();
export type ImportMktTrackingResultsInput = z.infer<typeof importMktTrackingResultsSchema>;

// ---- M3: leads referred to Sales [MKT §4, §5, §14; DECISIONS §25 Q7] --------------------------------
export const referMktLeadSchema = z
  .object({
    campaignId: objectIdSchema.optional(),
    projectId: objectIdSchema.optional(),
    customerName: z.string().trim().min(2).max(200),
    contactName: z.string().trim().max(120).optional(),
    phone: z.string().trim().max(30).optional(),
    email: z.string().trim().email().max(200).optional(),
    interest: z.string().trim().min(2).max(500),
    notes: text(2000).optional(),
  })
  .strict()
  .refine((l) => !!l.campaignId || !!l.projectId, {
    message: 'اربط العميل المحتمل بحملة أو مشروع',
    path: ['campaignId'],
  });
export type ReferMktLeadInput = z.infer<typeof referMktLeadSchema>;
export const listMktLeadsQuerySchema = z.object({
  projectId: objectIdSchema.optional(),
  campaignId: objectIdSchema.optional(),
  period: periodSchema.optional(),
});

// ---- MKT-r (a): «ملفات الحملات للمبيعات» [MKT §4, §5, §14; DECISIONS §25 MKT-r] --------------------------
/** One Excel file per campaign, named after the campaign; a new version never replaces the old one. */
export const MKT_CAMPAIGN_FILE_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const MKT_CAMPAIGN_FILE_EVENTS = ['uploaded', 'version_added', 'downloaded'] as const;
export type MktCampaignFileEvent = (typeof MKT_CAMPAIGN_FILE_EVENTS)[number];
export const MKT_CAMPAIGN_FILE_EVENT_AR: Record<MktCampaignFileEvent, string> = {
  uploaded: 'رفع الملف',
  version_added: 'رفع نسخة جديدة',
  downloaded: 'تنزيل',
};
export const createMktCampaignFileSchema = z
  .object({ campaignId: objectIdSchema, fileId: objectIdSchema, note: text(500).optional() })
  .strict();
export type CreateMktCampaignFileInput = z.infer<typeof createMktCampaignFileSchema>;
export const addMktCampaignFileVersionSchema = z
  .object({ fileId: objectIdSchema, note: text(500).optional() })
  .strict();
export type AddMktCampaignFileVersionInput = z.infer<typeof addMktCampaignFileVersionSchema>;
export const listMktCampaignFilesQuerySchema = z.object({
  campaignId: objectIdSchema.optional(),
  q: z.string().trim().max(100).optional(),
});
export type ListMktCampaignFilesQuery = z.infer<typeof listMktCampaignFilesQuerySchema>;
/**
 * Who reads «ملفات الحملات للمبيعات» (campaignFiles.service `reachOf`): Marketing's members and Sales' — anyone else is
 * refused, the executive included, so the leads pages do not ask for them (QA-c SAL-5) [MKT §14; SAL §15].
 */
export const MKT_CAMPAIGN_FILE_MARKETING_ROLES = ['marketing_manager', 'marketing_staff'] as const;
export const MKT_CAMPAIGN_FILE_SALES_ROLES = ['sales_manager', 'sales_rep'] as const;
export const readsMktCampaignFiles = (roleCodes: readonly string[]): boolean =>
  [...MKT_CAMPAIGN_FILE_MARKETING_ROLES, ...MKT_CAMPAIGN_FILE_SALES_ROLES].some((r) => roleCodes.includes(r));

// ---- MKT-r2: Marketing's own files [MKT §6.3, §7.1, §14, §15.11; DECISIONS §25 MKT-r2] ---------------------------
/**
 * Three shelves of files kept by the Marketing team on the same machinery as the campaign files (versions as documents,
 * the old ones kept, every upload and download logged): «المؤثرون» and «حسابات السوشيال ميديا» are Excel files;
 * «ملفات عامة» holds any accepted file that belongs to no project, sorted into the project folders.
 */
export const MKT_TEAM_FILE_KINDS = ['influencers', 'social_accounts', 'general'] as const;
export type MktTeamFileKind = (typeof MKT_TEAM_FILE_KINDS)[number];
export const MKT_TEAM_FILE_KIND_AR: Record<MktTeamFileKind, string> = {
  influencers: 'المؤثرون',
  social_accounts: 'حسابات السوشيال ميديا',
  general: 'ملفات عامة',
};
/** The kinds whose files are Excel (.xlsx) only. */
export const MKT_TEAM_FILE_EXCEL_KINDS: readonly MktTeamFileKind[] = ['influencers', 'social_accounts'];
/**
 * «مرفقات المشروع» as the team keeps them in Teams: five folders, each the view of a field of the project file [MKT §7.1].
 * `types` are the project document types each folder shows (the logo is the project's own field, contracts the
 * collaboration contracts); every project document falls in exactly one folder.
 */
export const MKT_PROJECT_FOLDERS = ['reports', 'plan', 'logo', 'contracts', 'documents'] as const;
export type MktProjectFolder = (typeof MKT_PROJECT_FOLDERS)[number];
export const MKT_PROJECT_FOLDER_AR: Record<MktProjectFolder, string> = {
  reports: 'التقارير',
  plan: 'الخطة',
  logo: 'الشعار',
  contracts: 'العقود',
  documents: 'المستندات',
};
export const MKT_PROJECT_FOLDER_TYPES: Record<MktProjectFolder, readonly MktDocumentType[]> = {
  reports: ['performance_report', 'event_report', 'campaign_report'],
  plan: ['operating_plan'],
  logo: [],
  contracts: ['contract'],
  documents: ['official', 'profile', 'financial'],
};
/** The folder a project document belongs to (its type before any `:` suffix). */
export const mktFolderOfDocumentType = (type: string): MktProjectFolder => {
  const base = type.split(':')[0];
  for (const f of MKT_PROJECT_FOLDERS)
    if ((MKT_PROJECT_FOLDER_TYPES[f] as readonly string[]).includes(base)) return f;
  return 'documents';
};
export const MKT_TEAM_FILE_EVENTS = ['uploaded', 'version_added', 'downloaded'] as const;
export type MktTeamFileEvent = (typeof MKT_TEAM_FILE_EVENTS)[number];
export const MKT_TEAM_FILE_EVENT_AR: Record<MktTeamFileEvent, string> = {
  uploaded: 'رفع الملف',
  version_added: 'رفع نسخة جديدة',
  downloaded: 'تنزيل',
};
export const createMktTeamFileSchema = z
  .object({
    kind: z.enum(MKT_TEAM_FILE_KINDS),
    name: z.string().trim().min(2).max(120),
    /** «ملفات عامة» only: the folder the file sits in. */
    folder: z.enum(MKT_PROJECT_FOLDERS).optional(),
    fileId: objectIdSchema,
    note: text(500).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.kind === 'general' && !v.folder)
      ctx.addIssue({ code: 'custom', path: ['folder'], message: 'اختر المجلد' });
    if (v.kind !== 'general' && v.folder)
      ctx.addIssue({ code: 'custom', path: ['folder'], message: 'المجلدات للملفات العامة فقط' });
  });
export type CreateMktTeamFileInput = z.infer<typeof createMktTeamFileSchema>;
export const addMktTeamFileVersionSchema = z
  .object({ fileId: objectIdSchema, note: text(500).optional() })
  .strict();
export type AddMktTeamFileVersionInput = z.infer<typeof addMktTeamFileVersionSchema>;
export const listMktTeamFilesQuerySchema = z.object({
  kind: z.enum(MKT_TEAM_FILE_KINDS),
  folder: z.enum(MKT_PROJECT_FOLDERS).optional(),
  q: z.string().trim().max(100).optional(),
});
export type ListMktTeamFilesQuery = z.infer<typeof listMktTeamFilesQuerySchema>;

// ---- M3: content approval [MKT §2.7; DECISIONS §25 Q11] ---------------------------------------------
export const mktContentDecisionSchema = z
  .object({ approve: z.boolean(), reason: text(2000).optional() })
  .strict()
  .refine((d) => d.approve || !!d.reason?.trim(), { message: 'سبب الرفض مطلوب', path: ['reason'] });
export const mktContentAnalysisQuerySchema = z.object({
  from: periodSchema.optional(),
  to: periodSchema.optional(),
  projectId: objectIdSchema.optional(),
  campaignId: objectIdSchema.optional(),
});

// ---- M3: brand guide and asset library [MKT-03; DECISIONS §25 Q18] ----------------------------------
export const MKT_ASSET_KINDS = ['brand_guide', 'logo', 'template', 'image', 'video', 'document'] as const;
export type MktAssetKind = (typeof MKT_ASSET_KINDS)[number];
export const MKT_ASSET_KIND_AR: Record<MktAssetKind, string> = {
  brand_guide: 'دليل الهوية البصرية',
  logo: 'شعار',
  template: 'قالب',
  image: 'صورة',
  video: 'فيديو',
  document: 'مستند',
};
export const MKT_ASSET_STATES = ['pending', 'approved', 'rejected'] as const;
export type MktAssetState = (typeof MKT_ASSET_STATES)[number];
export const MKT_ASSET_STATE_AR: Record<MktAssetState, string> = {
  pending: 'بانتظار الاعتماد',
  approved: 'معتمد',
  rejected: 'مرفوض',
};
export const createMktAssetSchema = z
  .object({
    kind: z.enum(MKT_ASSET_KINDS),
    title: name,
    description: text(2000).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
    attachmentId: objectIdSchema,
    projectId: objectIdSchema.optional(),
    /** A new version of an existing asset. */
    replacesId: objectIdSchema.optional(),
  })
  .strict();
export type CreateMktAssetInput = z.infer<typeof createMktAssetSchema>;
export const listMktAssetsQuerySchema = z.object({
  kind: z.enum(MKT_ASSET_KINDS).optional(),
  state: z.enum(MKT_ASSET_STATES).optional(),
  q: z.string().trim().max(100).optional(),
  projectId: objectIdSchema.optional(),
  includeOld: z.coerce.boolean().optional(),
});

// ---- M4: scheduling and platform connections [MKT-06, §7.1, §15.10, §16] ----------------------------
export const scheduleMktContentSchema = z
  .object({
    scheduledAt: strictDateSchema,
    /** Publish through the connected account when the time comes; otherwise the team is reminded to publish by hand. */
    auto: z.boolean().default(false),
    accountId: objectIdSchema.optional(),
  })
  .strict();
export type ScheduleMktContentInput = z.infer<typeof scheduleMktContentSchema>;
/** `redirectUri` is optional and only checked: the server builds the callback address itself and refuses any other. */
export const startMktConnectionSchema = z
  .object({ provider: z.string().trim().min(2).max(40), redirectUri: z.string().trim().max(500).optional() })
  .strict();
export const completeMktConnectionSchema = z
  .object({ state: z.string().trim().min(10).max(2000), code: z.string().trim().min(1).max(2000) })
  .strict();
