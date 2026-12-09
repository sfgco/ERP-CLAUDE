import { DEFAULT_PRC_EVALUATION_CRITERIA } from './schemas/procurementInvoices';
import { z } from 'zod';
import { sellerProfileSchema, type SellerProfile } from './schemas/financeRevenue';
import { DEFAULT_HR_REQUEST_ROUTES, hrRequestRoutesSchema } from './schemas/hrRequests';
import { DEFAULT_TICKET_DEPARTMENT_FIELDS, ticketDepartmentFieldsSchema } from './schemas/tickets';
import { DEFAULT_REPORT_TYPES, reportTypesSchema } from './schemas/hrReports';
import { DEFAULT_ORGANIZATION_TYPES } from './schemas/crm';
import { DEFAULT_PRC_REQUEST_TYPES, DEFAULT_PRC_UNITS, prcRequestTypesSchema, prcStageTargetsSchema, type PrcStageTargets } from './schemas/procurement';
import { prcQuoteRulesSchema, type PrcQuoteRule } from './schemas/procurementQuotes';
import { DEFAULT_IT_OFFBOARDING_CHECKLIST, itChecklistSchema, itTargetHoursSchema, type ItTargetHours } from './schemas/it';
import { DEFAULT_IT_ASSET_TYPES, DEFAULT_IT_SUBSCRIPTION_KINDS, itAlertDaysSchema, itAssetTypesSchema, itDeviceRequestTypesSchema, itPreventiveDaysSchema, itSubscriptionKindsSchema } from './schemas/itAssets';
import { DEFAULT_IT_CONTRACT_SERVICES, DEFAULT_IT_OUTAGE_KINDS, DEFAULT_IT_SYSTEM_KINDS, itCodeListSchema } from './schemas/itInfra';
import { itBackupFrequencySchema, type ItBackupFrequency } from './schemas/itSecurity';
import {
  DEFAULT_LEGAL_SENDER_DEPARTMENT_CODES,
  legalDepartmentCodesSchema,
  legalEmailListSchema,
  legalMailboxAddressSchema,
  legalMaxAttachmentMbSchema,
  legalNoReplyDaysSchema,
  type LegalNoReplyDays,
} from './schemas/legal';
import { govBusinessDaysSchema, govOptBusinessDaysSchema, govOptPaceBpSchema } from './schemas/governance';
import { DEFAULT_BD_IMPROVEMENT_KINDS, DEFAULT_BD_RISK_LEVELS, bdListSchema, bdOptBpSchema, bdOptCountSchema, bdOptDaysSchema, bdOptMonthsSchema} from './schemas/bd';
import { DEFAULT_FACILITY_SIZES, DEFAULT_LOSS_REASONS } from './schemas/sales';
import { SALES_LIST_KEYS } from './schemas/salesRequests';
import {
  DEFAULT_MKT_CAMPAIGN_KINDS,
  DEFAULT_MKT_CONTRACT_KINDS,
  DEFAULT_MKT_EXPENSE_TYPES,
  DEFAULT_MKT_PROCUREMENT_TYPES,
  DEFAULT_MKT_EVENT_KINDS,
  DEFAULT_MKT_PLATFORMS,
  DEFAULT_MKT_PREP_STATUSES,
  DEFAULT_MKT_SHARED_CALENDAR_DEPARTMENTS,
} from './schemas/marketing';
import { CS_ACTIVITY_KINDS, DEFAULT_CS_SHARE_POLICY, csSharePolicySchema, type CsSharePolicy, DEFAULT_CS_PLATFORMS, DEFAULT_CS_TRANSFER_DEPARTMENTS, DEFAULT_CS_TRANSFER_TOPICS, DEFAULT_LEAD_ENTITY_TYPES, EMPTY_CS_TARGETS, csTransferTopicsSchema, csTargetsSchema, csWorkingHoursSchema, type CsTargets, type CsWorkingHours } from './schemas/cs';
import { DEFAULT_OPS_CONTAINER_TYPES, opsCitiesSchema } from './schemas/ops';
import {
  DEFAULT_FIN_EXPENSE_TYPES,
  DEFAULT_FIN_REQUEST_TYPES,
  DEFAULT_FIN_TAX_CATEGORIES,
  finAuthorityMatrixSchema,
  finExpenseTypesSchema,
  finPayingAccountsSchema,
  finRequestTypesSchema,
  finSodSchema,
  finStatementPeriodsSchema,
  finTaxCategoriesSchema,
  type FinAuthorityRow,
  type FinPayingAccount,
  type FinStatementPeriod,
} from './schemas/finance';
import { DEFAULT_SUS_REGIONS, DEFAULT_SUS_REVIEW_RECOMMENDATIONS, DEFAULT_SUS_SECTORS } from './schemas/sustainability';
import { DEFAULT_QUOTE_REJECTION_REASONS } from './schemas/salesPricing';
import {
  DEFAULT_APPRAISAL_POLICY,
  DEFAULT_DISCIPLINE_POLICY,
  appraisalPolicySchema,
  disciplinePolicySchema,
} from './schemas/performance';
import { DEFAULT_GOSI_RATES, DEFAULT_PAYROLL_POLICY, gosiRatesSchema, payrollPolicySchema } from './schemas/payroll';
import { DEFAULT_TRAINING_POLICY, trainingPolicySchema } from './schemas/training';
import {
  DEFAULT_GOV_DEADLINES,
  DEFAULT_RECRUITMENT_POLICY,
  DEFAULT_SAUDIZATION_SETTING,
  govDeadlinesSchema,
  recruitmentPolicySchema,
  saudizationSettingSchema,
} from './schemas/recruitment';
import { DEFAULT_EOS_POLICY, DEFAULT_EXIT_INTERVIEW_TEMPLATE, eosPolicySchema, exitInterviewTemplateSchema, retirementRulesSchema } from './schemas/offboarding';
import {
  attendanceRulesSchema,
  correctionPolicySchema,
  DEFAULT_LEAVE_POLICIES,
  leavePoliciesSchema,
  locationPolicySchema,
  overtimePolicySchema,
} from './schemas/attendance';

/**
 * Settings registry: everything the specs want configurable lives here with a default and a schema
 * (golden rule 10). Values are stored in the `settings` collection and edited from the admin screen.
 */
export interface SettingDefinition<T = unknown> {
  key: string;
  labelAr: string;
  descriptionAr?: string;
  group: 'auth' | 'tickets' | 'hr' | 'notifications' | 'general' | 'system' | 'crm' | 'sales' | 'marketing' | 'sustainability' | 'cs' | 'ops' | 'finance' | 'procurement' | 'it' | 'legal' | 'governance' | 'business_development';
  schema: z.ZodType<T>;
  default: T;
  /**
   * The default is a proposal awaiting the owner's or the HR team's confirmation (DECISIONS §21): screens show
   * «مؤقت حتى اعتماد الموارد البشرية» until an admin confirms the setting (stored flag) or stores a value.
   */
  provisional?: boolean;
}

function def<T>(d: SettingDefinition<T>): SettingDefinition<T> {
  return d;
}

export const SETTING_DEFINITIONS = {
  // ---- CRM / Sales [SAL §3, §4.1, DECISIONS §20]
  'crm.leadRegistrationHours': def({
    key: 'crm.leadRegistrationHours',
    labelAr: 'مهلة تسجيل العميل المحتمل المحال من خدمة العملاء (ساعات)',
    descriptionAr:
      'ساعات زمنية من وقت الإحالة؛ عند تجاوزها يُنبَّه الموظف المسؤول ومدير المبيعات مرة واحدة [SAL §3]',
    group: 'crm',
    schema: z
      .number()
      .int()
      .min(1)
      .max(24 * 14),
    default: 24, // DECISIONS §20 Q13
  }),
  'crm.organizationTypes': def({
    key: 'crm.organizationTypes',
    labelAr: 'أنواع الجهات',
    descriptionAr: 'القائمة الأولية من SAL §4.1؛ تُضاف قيم خدمة العملاء لاحقًا (DECISIONS §20 Q8)',
    group: 'crm',
    schema: z.array(z.string().trim().min(1).max(80)).max(50),
    default: DEFAULT_ORGANIZATION_TYPES,
  }),
  'sales.facilitySizes': def({
    key: 'sales.facilitySizes',
    labelAr: 'أحجام المنشآت (مؤقتة حتى اعتماد المالك)',
    group: 'sales',
    schema: z.array(z.string().trim().min(1).max(80)).max(50),
    default: DEFAULT_FACILITY_SIZES, // provisional (DECISIONS §20 Q7)
  }),
  'sales.lossReasons': def({
    key: 'sales.lossReasons',
    labelAr: 'أسباب خسارة الفرصة (مؤقتة حتى اعتماد المالك)',
    group: 'sales',
    schema: z.array(z.string().trim().min(1).max(120)).min(1).max(50),
    default: DEFAULT_LOSS_REASONS, // provisional (DECISIONS §20 Q7)
  }),
  'sales.lists': def({
    key: 'sales.lists',
    labelAr:
      'قوائم طلبات المبيعات (أنواع الحاويات وأحجامها وألوانها، أنواع العقود، أنواع النفايات والخدمة، مواد الإتلاف، تصنيفات السكراب وأنواع مهامه، مصادر المناقصات، أنواع الاجتماعات)',
    descriptionAr:
      'تبدأ فارغة قابلة للتعديل حتى يرسلها المالك (DECISIONS §20 Q7)؛ النماذج تقبل نصًا حرًا عندما تكون القائمة فارغة',
    group: 'sales',
    schema: z.record(z.enum(SALES_LIST_KEYS), z.array(z.string().trim().min(1).max(120)).max(100)),
    default: Object.fromEntries(SALES_LIST_KEYS.map((k) => [k, [] as string[]])) as Record<
      (typeof SALES_LIST_KEYS)[number],
      string[]
    >,
  }),
  'sales.scrapTransferRoles': def({
    key: 'sales.scrapTransferRoles',
    labelAr: 'الأدوار المخوّلة بتسجيل «حالة تحويل المبلغ» في السكراب',
    descriptionAr:
      'المبلغ يكتبه القسم المالي وحده (DECISIONS §30 Q8): أدوار المالية فقط؛ طلب السكراب ذو الاتجاه يُسجَّل تحويله من دفتر المدفوعات أو سندات القبض تلقائياً',
    group: 'sales',
    schema: z
      .array(z.string())
      .min(1)
      .refine((roles) => roles.every((r) => !r.startsWith('sales_')), 'لا يكتب دور من المبيعات مبلغ السكراب (DECISIONS §30 Q8)'),
    default: ['finance_manager', 'finance_staff'],
  }),
  'sales.discountLimitBp': def({
    key: 'sales.discountLimitBp',
    labelAr: 'حدود الخصم (نقاط أساس من سعر القائمة): موظف المبيعات ومدير المبيعات',
    descriptionAr:
      'Q1 لم يُجَب بعد: الحدّان فارغان → كل خصم يحتاج اعتماد المدير التنفيذي ويظهر «حدود الخصم غير محددة» (DECISIONS §20 change 7). 1000 = 10%',
    group: 'sales',
    schema: z.object({
      rep: z.number().int().min(0).max(10_000).nullable(),
      manager: z.number().int().min(0).max(10_000).nullable(),
    }),
    default: { rep: null, manager: null },
  }),
  'sales.quoteApprovalMode': def({
    key: 'sales.quoteApprovalMode',
    labelAr: 'اعتماد عرض السعر: فوق حد الخصم فقط أو دائمًا',
    group: 'sales',
    schema: z.enum(['above_limit', 'always']),
    default: 'above_limit', // DECISIONS §20 Q2
  }),
  'sales.priceEditorRoles': def({
    key: 'sales.priceEditorRoles',
    labelAr: 'الأدوار المخوّلة بتعديل قائمة الأسعار وأسعار السوق',
    group: 'sales',
    schema: z.array(z.string()).min(1),
    default: ['sales_manager'], // DECISIONS §20 Q6 default
  }),
  'sales.quoteValidityDays': def({
    key: 'sales.quoteValidityDays',
    labelAr: 'مدة صلاحية عرض السعر الافتراضية (أيام)',
    group: 'sales',
    schema: z.number().int().min(1).max(365),
    default: 30,
  }),
  'sales.quoteRejectionReasons': def({
    key: 'sales.quoteRejectionReasons',
    labelAr: 'أسباب رفض عرض السعر (مؤقتة حتى اعتماد المالك)',
    group: 'sales',
    schema: z.array(z.string().trim().min(1).max(120)).min(1).max(50),
    default: DEFAULT_QUOTE_REJECTION_REASONS, // provisional (Q7)
  }),
  'sales.contractAlertDaysBefore': def({
    key: 'sales.contractAlertDaysBefore',
    labelAr: 'التنبيه قبل انتهاء العقود السنوية (أيام)',
    descriptionAr: 'ثلاثة أشهر بنص SAL §6.3؛ شهادة التعاون تُتاح من هذا الموعد',
    group: 'sales',
    schema: z.number().int().min(1).max(365),
    default: 90,
  }),
  'sales.kpiTargets': def({
    key: 'sales.kpiTargets',
    labelAr: 'مستهدفات مؤشرات المبيعات الثابتة',
    descriptionAr:
      'نسبة تحويل العروض 40% ومتوسط مدة التحصيل 45 يومًا أو أقل بنص SAL §11؛ الإيرادات والكمية من المستهدفات الشهرية',
    group: 'sales',
    schema: z.object({
      quoteConversionBp: z.number().int().min(0).max(10_000),
      collectionDays: z.number().int().min(1).max(365),
    }),
    default: { quoteConversionBp: 4000, collectionDays: 45 },
  }),
  'sales.followUpReminderHours': def({
    key: 'sales.followUpReminderHours',
    labelAr: 'التنبيه قبل موعد متابعة العميل (ساعات)',
    descriptionAr: 'إشعار «قرب موعد متابعة العميل» للموظف المسؤول [SAL §10.2, §14]',
    group: 'sales',
    schema: z
      .number()
      .int()
      .min(0)
      .max(24 * 7),
    default: 24,
  }),
  'auth.sessionIdleMinutes': def({
    key: 'auth.sessionIdleMinutes',
    labelAr: 'مهلة الخمول للجلسة (دقائق)',
    group: 'auth',
    schema: z
      .number()
      .int()
      .min(5)
      .max(24 * 60),
    default: 30, // DECISIONS §2
  }),
  'auth.sessionMaxHours': def({
    key: 'auth.sessionMaxHours',
    labelAr: 'الحد الأقصى لعمر الجلسة (ساعات)',
    group: 'auth',
    schema: z
      .number()
      .int()
      .min(1)
      .max(24 * 7),
    default: 12, // DECISIONS §2
  }),
  'auth.mfaRequiredRoles': def({
    key: 'auth.mfaRequiredRoles',
    labelAr: 'الأدوار التي يُلزم فيها التحقق الثنائي',
    group: 'auth',
    schema: z.array(z.string()),
    default: ['system_admin', 'hr_officer', 'hr_manager', 'finance_staff', 'finance_manager'], // DECISIONS §2
  }),
  'auth.maxFailedLogins': def({
    key: 'auth.maxFailedLogins',
    labelAr: 'عدد محاولات الدخول الفاشلة قبل القفل المؤقت',
    group: 'auth',
    schema: z.number().int().min(3).max(20),
    default: 5,
  }),
  'auth.lockoutMinutes': def({
    key: 'auth.lockoutMinutes',
    labelAr: 'مدة القفل المؤقت (دقائق)',
    group: 'auth',
    schema: z
      .number()
      .int()
      .min(1)
      .max(24 * 60),
    default: 15,
  }),
  'auth.passwordMinLength': def({
    key: 'auth.passwordMinLength',
    labelAr: 'الحد الأدنى لطول كلمة المرور',
    group: 'auth',
    schema: z.number().int().min(8).max(64),
    default: 10,
  }),
  'auth.mfaMaxFailuresPerUser': def({
    key: 'auth.mfaMaxFailuresPerUser',
    labelAr: 'عدد رموز التحقق الخاطئة قبل قفل المصادقة للمستخدم',
    group: 'auth',
    schema: z.number().int().min(3).max(50),
    default: 10, // slice 5 review follow-up 1
  }),
  'auth.mfaFailureWindowMinutes': def({
    key: 'auth.mfaFailureWindowMinutes',
    labelAr: 'نافذة احتساب رموز التحقق الخاطئة (دقائق)',
    group: 'auth',
    schema: z
      .number()
      .int()
      .min(1)
      .max(24 * 60),
    default: 30,
  }),
  'auth.mfaLockMinutes': def({
    key: 'auth.mfaLockMinutes',
    labelAr: 'مدة قفل المصادقة الثنائية للمستخدم (دقائق)',
    group: 'auth',
    schema: z
      .number()
      .int()
      .min(1)
      .max(24 * 60),
    default: 30,
  }),
  'auth.temporaryPasswordHours': def({
    key: 'auth.temporaryPasswordHours',
    labelAr: 'صلاحية كلمة المرور المؤقتة (ساعات)',
    descriptionAr: 'بعدها يُرفض الدخول بكلمة المرور المؤقتة ويلزم إعادة تعيينها من مدير النظام',
    group: 'auth',
    schema: z
      .number()
      .int()
      .min(1)
      .max(24 * 30),
    default: 72, // security review A8
  }),
  'tasks.unassignedReminderBusinessDays': def({
    key: 'tasks.unassignedReminderBusinessDays',
    labelAr: 'تذكير مدير القسم بالمهام غير المسندة بعد (أيام عمل)',
    group: 'notifications',
    schema: z.number().int().min(1),
    default: 1, // EP §16: the manager distributes department work
  }),
  'news.staffAuthoringDepartments': def({
    key: 'news.staffAuthoringDepartments',
    labelAr: 'موظفو القسم يكتبون أخبار قسمهم ويرسلونها لاعتماد المدير (لكل قسم؛ الافتراضي مفعّل)',
    group: 'general',
    schema: z.record(z.string(), z.boolean()),
    default: {}, // slice 5 review change: missing department = on [EP §12.2, §12.3.3]
  }),
  'news.directPublishRoles': def({
    key: 'news.directPublishRoles',
    labelAr: 'الأدوار التي تنشر مباشرة دون اعتماد (مع قسم من أقسام النشر المباشر)',
    group: 'general',
    schema: z.array(z.string()),
    default: ['hr_officer', 'hr_manager', 'executive'], // go-live review E4
  }),
  'news.directPublishDepartments': def({
    key: 'news.directPublishDepartments',
    labelAr: 'أقسام تنشر أخبارها وتعاميمها مباشرة دون اعتماد',
    group: 'general',
    schema: z.array(z.string()),
    default: ['hr', 'executive'], // DECISIONS §10
  }),
  'tickets.hiddenTargets': def({
    key: 'tickets.hiddenTargets',
    labelAr: 'أقسام لا تُرفع إليها تذاكر (المالية تُفتح بنموذج «طلب مالي جديد»، والمشتريات بنموذج «طلب شراء جديد»)',
    group: 'tickets',
    schema: z.array(z.string()),
    default: ['finance', 'procurement'], // DECISIONS §8: same record as FIN §3 / PRC §2 once those modules exist
  }),
  'tickets.managersOnlyTargets': def({
    key: 'tickets.managersOnlyTargets',
    labelAr: 'أقسام تظهر كوجهة لمديري الأقسام فقط',
    group: 'tickets',
    schema: z.array(z.string()),
    default: ['finance', 'procurement'], // EP §9.1 note
  }),
  'tickets.departmentFields': def({
    key: 'tickets.departmentFields',
    labelAr: 'حقول التذاكر الخاصة بكل قسم (نوع، تسميات الأولوية…)',
    group: 'tickets',
    schema: ticketDepartmentFieldsSchema,
    default: DEFAULT_TICKET_DEPARTMENT_FIELDS, // IT §7.1
  }),
  'tickets.staffQueueDepartments': def({
    key: 'tickets.staffQueueDepartments',
    labelAr: 'موظفو القسم يرون قائمة تذاكر قسمهم ويستلمون غير المسند منها (لكل قسم؛ الافتراضي مفعّل)',
    group: 'tickets',
    schema: z.record(z.string(), z.boolean()),
    default: {}, // slice 4 review change 1: missing department = enabled
  }),
  'tickets.remindAfterBusinessDays': def({
    key: 'tickets.remindAfterBusinessDays',
    labelAr: 'تذكير مقدّم الطلب بعد الحل (أيام عمل)',
    group: 'tickets',
    schema: z.number().int().min(1),
    default: 3, // DECISIONS §8
  }),
  'tickets.autoCloseAfterBusinessDays': def({
    key: 'tickets.autoCloseAfterBusinessDays',
    labelAr: 'الإغلاق التلقائي بعد الحل (أيام عمل)',
    group: 'tickets',
    schema: z.number().int().min(1),
    default: 5, // DECISIONS §8
  }),
  'tickets.reopenWithinDays': def({
    key: 'tickets.reopenWithinDays',
    labelAr: 'السماح بإعادة الفتح خلال (أيام)',
    group: 'tickets',
    schema: z.number().int().min(1),
    default: 10, // DECISIONS §8
  }),
  'outbox.retentionDays': def({
    key: 'outbox.retentionDays',
    labelAr: 'الاحتفاظ بالأحداث المُسلَّمة في صندوق الأحداث (أيام)',
    descriptionAr:
      'تُحذف الأحداث المُسلَّمة الأقدم من هذه المدة يوميًا. الأحداث الفاشلة أو غير المعالَجة لا تُحذف.',
    group: 'system',
    schema: z.number().int().min(7).max(3650),
    default: 90, // go-live review G8
  }),
  'outbox.replayWindowDays': def({
    key: 'outbox.replayWindowDays',
    labelAr: 'إعادة تشغيل الأحداث غير المعالَجة لمشترك جديد خلال (أيام)',
    descriptionAr:
      'حدث لم يكن له مشترك ويزيد عمره عن هذه المدة يُعلَّم "منتهيًا" بدل إعادة تشغيله، ويمكن للمسؤول إعادته يدويًا.',
    group: 'system',
    schema: z.number().int().min(1).max(3650),
    default: 30, // go-live review G8
  }),
  'hr.advanceLimitHalalas': def({
    key: 'hr.advanceLimitHalalas',
    labelAr: 'الحد الأقصى للسلفة (هللة). فارغ = غير محدد بعد، يُعلَّم الطلب للموارد البشرية',
    group: 'hr',
    schema: z.number().int().positive().nullable(),
    default: null, // DECISIONS §5: not decided
  }),
  'hr.requestAutoCloseBusinessDays': def({
    key: 'hr.requestAutoCloseBusinessDays',
    labelAr: 'إغلاق وأرشفة الطلب المعتمد أو المرفوض تلقائياً بعد (أيام عمل)',
    group: 'hr',
    schema: z.number().int().min(0).max(60),
    default: 5, // H1: same cadence as the tickets' auto-close (DECISIONS §8); HR may close earlier by hand
  }),
  // ---- Attendance and leave [HR §3.4, §3.5.1; HR_PLAN §8; DECISIONS §21 Q1–Q7, Q16–Q17]
  'hr.attendance.defaultShiftCode': def({
    key: 'hr.attendance.defaultShiftCode',
    labelAr: 'جدول الدوام الافتراضي لمن لا إسناد له (رمز الوردية)',
    descriptionAr:
      'الدوام الأساسي 08:00–16:00 الأحد–الخميس ورمضان 10:00–16:00 (المادتان 98 و101) — مؤقت حتى اعتماد الموارد البشرية (Q1)',
    group: 'hr',
    schema: z.string().trim().min(2).max(30).nullable(),
    default: 'standard',
    provisional: true,
  }),
  'hr.attendance.geofenceDefaultRadiusM': def({
    key: 'hr.attendance.geofenceDefaultRadiusM',
    labelAr: 'نصف قطر النطاق الجغرافي الافتراضي للموقع (متر) عندما لا يحدَّد على الموقع',
    group: 'hr',
    schema: z.number().int().min(20).max(5000),
    default: 150, // Q2
    provisional: true,
  }),
  'hr.attendance.locationPolicy': def({
    key: 'hr.attendance.locationPolicy',
    labelAr: 'سياسة الموقع الجغرافي عند التسجيل: إلزامية الموقع، حد الدقة، والتعامل مع تعذر تحديده',
    descriptionAr: 'Q3: الموقع إلزامي، الدقة حتى ضِعف نصف القطر، وعند التعذر يُرفض التسجيل ويُطلب استثناء',
    group: 'hr',
    schema: locationPolicySchema,
    default: { requireLocation: true, maxAccuracyFactor: 2, onUnavailable: 'refuse' as const },
  }),
  'hr.attendance.exceptionMaxDays': def({
    key: 'hr.attendance.exceptionMaxDays',
    labelAr: 'الحد الأقصى لمدة طلب الاستثناء من النطاق الجغرافي (أيام)',
    group: 'hr',
    schema: z.number().int().min(1).max(90),
    default: 5, // Q3
  }),
  'hr.attendance.rules': def({
    key: 'hr.attendance.rules',
    labelAr: 'قواعد التأخير والغياب والانصراف المبكر والتنبيه بنسيان التسجيل (دقائق)',
    descriptionAr:
      'Q4: سماح 10 دقائق، الغياب = لا تسجيل حضور حتى نهاية الدوام، نسيان الانصراف يُعلَّم وتنتظر ساعاته طلب تعديل. latenessCounting: from_start = كامل التأخير من بداية الدوام (20 دقيقة مع سماح 15 تُحسب 20) أو beyond_grace = ما بعد السماح فقط (5) — مؤقت حتى اعتماد الموارد البشرية',
    group: 'hr',
    schema: attendanceRulesSchema,
    default: {
      graceMinutes: 10,
      earlyLeaveGraceMinutes: 10,
      absentWhenNoCheckIn: true,
      missingCheckoutPolicy: 'wait_correction' as const,
      missedCheckInAlertMinutes: 30,
      missedCheckOutAlertMinutes: 60,
      latenessCounting: 'from_start' as const,
    },
    provisional: true,
  }),
  'hr.overtime': def({
    key: 'hr.overtime',
    labelAr: 'سياسة العمل الإضافي: الموافقة المسبقة، النسبة، التقريب، الحد، وطريقة التعويض',
    descriptionAr:
      'Q5 + DECISIONS §21: 150% من أجر الساعة الأساسي (المادة 107)، تقريب 15 دقيقة، التعويض صرف / إجازة / اختيار الموظف (1.5 ساعة إجازة لكل ساعة، خلال 60 يوماً، حتى 30 يوماً سنوياً)',
    group: 'hr',
    schema: overtimePolicySchema,
    default: {
      requiresPreApproval: true,
      rateBp: 15_000,
      roundingMinutes: 15,
      monthlyCapMinutes: null,
      compensation: 'pay' as const,
      leaveHoursPerOvertimeHour: 1.5,
      leaveUseWithinDays: 60,
      leaveMaxDaysPerYear: 30,
    },
  }),
  'hr.attendance.correction': def({
    key: 'hr.attendance.correction',
    labelAr: 'طلبات تعديل البصمة: المهلة بالأيام والحد الشهري قبل التعليم للموارد البشرية',
    group: 'hr',
    schema: correctionPolicySchema,
    default: { deadlineDays: 7, perMonth: 3 }, // Q6
  }),
  'hr.leave.policies': def({
    key: 'hr.leave.policies',
    labelAr: 'سياسات الإجازات لكل نوع: الاستحقاق، الاستحقاق الشهري، الترحيل، نسبة الأجر، المرفقات، وتجاوز الرصيد',
    descriptionAr:
      'Q7 + تعديلات 2025 (DECISIONS §21): أرقام نظام العمل بمواده؛ إجازات الجمعية الخاصة (اضطرارية) مؤقتة حتى اعتماد الموارد البشرية',
    group: 'hr',
    schema: leavePoliciesSchema,
    default: DEFAULT_LEAVE_POLICIES,
    provisional: true,
  }),
  // ---- Payroll, performance, training [HR §3.6–3.8; HR_PLAN §8; DECISIONS §21 Q8, Q11, Q12, Q18]
  'hr.payroll.policy': def({
    key: 'hr.payroll.policy',
    labelAr: 'سياسة الرواتب: البدلات، أجر التأمينات (العمولات والحدين)، صيغة يوم الغياب، خصم التأخير، سقف قسط السلفة، حد الاستقطاع، يوم القطع ويوم الصرف، إظهار القسيمة',
    descriptionAr:
      'قرارات المالك 2026-11-24: يوم الغياب = (الأساسي + البدلات) ÷ 30؛ أجر التأمينات = الأساسي + السكن + العمولات الشهرية (مفعّل) بين 1,500 و45,000 ر.س؛ ساعة العمل الإضافي = الأجر الفعلي ÷ 30 ÷ ساعات اليوم + 50% × الأساسي ÷ 30 ÷ ساعات اليوم (المادة 107)؛ قسط السلفة فوق 10% من الأجر يحتاج إقرار الموظف وإلا يُقسَّم؛ الاستقطاعات ≤ 50% (المادة 92)؛ القطع 25 والصرف 27 — قائمة البدلات ومواعيد القطع والصرف مؤقتة حتى اعتماد الموارد البشرية',
    group: 'hr',
    schema: payrollPolicySchema,
    default: DEFAULT_PAYROLL_POLICY,
    provisional: true,
  }),
  'hr.payroll.gosiRates': def({
    key: 'hr.payroll.gosiRates',
    labelAr: 'نسب التأمينات الاجتماعية بتاريخ فعالية حسب المجموعة (سعودي قبل 3 يوليو 2024 / بعده / غير سعودي)',
    descriptionAr: 'DECISIONS §21 Q8: حصة الموظف وصاحب العمل بنقاط الأساس؛ المجموعة من الجنسية وتاريخ الانضمام للتأمينات على الملف',
    group: 'hr',
    schema: gosiRatesSchema,
    default: DEFAULT_GOSI_RATES,
  }),
  'hr.appraisal': def({
    key: 'hr.appraisal',
    labelAr: 'تقييم الأداء: الحد الأدنى للخدمة، مدة خطة التحسين، مواعيد الدورات نصف السنوية والسنوية',
    descriptionAr: 'Q11 (مقترح): خدمة 90 يوماً، خطة تحسين 90 يوماً، النصف الأول يناير–يونيو يُفتح 1 يوليو ويُسلَّم 31 يوليو، السنوي يُفتح 1 يناير ويُسلَّم 31 يناير — مؤقت حتى اعتماد الموارد البشرية',
    group: 'hr',
    schema: appraisalPolicySchema,
    default: DEFAULT_APPRAISAL_POLICY,
    provisional: true,
  }),
  'hr.discipline': def({
    key: 'hr.discipline',
    labelAr: 'الإجراءات الإدارية: سلّم الإنذارات، مهلة التظلم والبت فيه ومهلة الاعتراض أمام المحكمة، استثناء نهاية الأسبوع من مهل الموظف، مهلتا الاكتشاف والتحقيق، حدود الغرامة، من يُصدر ومن يعتمد',
    descriptionAr:
      'قرارات المالك 2026-11-24 و2026-11-25 (نظام العمل): التظلم خلال 30 يوماً من تاريخ الإبلاغ عدا العطل الرسمية ونهاية الأسبوع (الاستثناء الأخير إعداد مفعّل، ويخص مهل الموظف وحدها) ويثبت الجزاء بانتهائها دون تظلم؛ البت في التظلم كتابياً خلال 15 يوماً تقويمياً (مهمة بموعد نهائي تُحال لمدير الموارد البشرية عند تجاوزه)؛ بعد رفض التظلم أو انتهاء مهلة البت دون قرار — الأسبق — يبقى الجزاء موقوفاً 30 يوماً (مهلة الاعتراض أمام المحكمة العمالية) ثم يصير نهائياً، وتسجيل «اعتراض أمام المحكمة» يوقفه حتى تسجيل الحكم؛ كل جزاء بتحقيق له تاريخ انتهاء ومحضر (نص أو مرفق)، والاستجواب الشفهي للإنذار أو غرامة ≤ أجر يوم فقط؛ لا جزاء لمخالفة مضى على اكتشافها 30 يوماً ولا يُوقَّع بعد 30 يوماً من انتهاء التحقيق (المادة 71)؛ غرامة المخالفة الواحدة ≤ أجر 5 أيام ومجموع غرامات الشهر ≤ أجر 5 أيام والزائد يُرحَّل (المادة 70)؛ جزاء واحد لكل مخالفة — السلّم من المواد 66–73 مؤقت حتى مطابقته مع لائحة تنظيم العمل المعتمدة',
    group: 'hr',
    schema: disciplinePolicySchema,
    default: DEFAULT_DISCIPLINE_POLICY,
    provisional: true,
  }),
  'hr.training': def({
    key: 'hr.training',
    labelAr: 'التدريب: من يرفع الاحتياجات، من يعتمد الخطة السنوية، التذكير قبل الدورة',
    descriptionAr: 'Q12 (مقترح): مديرو الأقسام يرفعون الاحتياجات ومدير الموارد البشرية يعتمد الخطة',
    group: 'hr',
    schema: trainingPolicySchema,
    default: DEFAULT_TRAINING_POLICY,
  }),
  // ---- Recruitment and end of service [HR §3.2, §3.10; HR_PLAN §8; DECISIONS §22; docs/HR_H3B_LEGAL.md]
  'hr.recruitment': def({
    key: 'hr.recruitment',
    labelAr: 'التوظيف: من يرفع طلب الاحتياج ومن يعتمده، قنوات الإعلان، معايير المقابلات، من يعتمد العرض، مدة حفظ السير الذاتية، أسباب الرفض المهنية، الحد الأدنى لسن العمل، حد التجربة',
    descriptionAr:
      'Q10 (DECISIONS §21): مديرو الأقسام يرفعون ومدير الموارد البشرية يعتمد؛ القنوات داخلي / جدارات / لينكدإن / أخرى؛ معايير 1–5؛ السير الذاتية للمرفوضين تُحذف بعد 12 شهراً (نظام حماية البيانات). T1 (المادة 3): أسباب الرفض مهنية فقط. T2 (المادتان 162–163): لا توظيف دون 15 وتعليم دون 18. T7 (المادة 53): التجربة ≤ 180 يوماً. T8 (المادة 54): لا تجربة ثانية قبل 6 أشهر إلا لمهنة أخرى',
    group: 'hr',
    schema: recruitmentPolicySchema,
    default: DEFAULT_RECRUITMENT_POLICY,
    provisional: true,
  }),
  'hr.saudization': def({
    key: 'hr.saudization',
    labelAr: 'نسبة التوطين المطلوبة (من قوى — نطاقات) ونسبة ذوي الإعاقة',
    descriptionAr: 'T3 (المادتان 26 و28، DECISIONS §22 Q4): لا نسبة ثابتة؛ تُدخل الموارد البشرية النسبة المطلوبة من قوى مع النطاق وتاريخ القراءة؛ فارغة = لا تحذير حتى تُملأ. 4 % لذوي الإعاقة لمن لديه 25 عاملاً فأكثر',
    group: 'hr',
    schema: saudizationSettingSchema,
    default: DEFAULT_SAUDIZATION_SETTING,
  }),
  'hr.gov': def({
    key: 'hr.gov',
    labelAr: 'مهل التسجيل والإشعار في قوى والتأمينات الاجتماعية (أيام) — فارغة حتى تأكيد الموارد البشرية',
    descriptionAr: 'T13 / E22 (DECISIONS §22 Q3): توثيق العقد في قوى، التسجيل في التأمينات عند المباشرة، إشعار التأمينات وتحديث قوى عند انتهاء الخدمة؛ التنبيه لا يعمل حتى تُدخل القيم. إدخال يدوي حتى التكامل (المرحلة 7)',
    group: 'hr',
    schema: govDeadlinesSchema,
    default: DEFAULT_GOV_DEADLINES,
  }),
  'hr.retirement.rules': def({
    key: 'hr.retirement.rules',
    labelAr: 'سن التقاعد وفق نظام التأمينات الاجتماعية — صفوف بتاريخ الاشتراك والجنس (فارغ حتى تملؤه الموارد البشرية)',
    descriptionAr: 'E1 (المادة 74 بتعديل 1446هـ، DECISIONS §22): لا 60/55 في الكود؛ كل صف: من تاريخ الاشتراك في التأمينات (أو فارغ للجميع)، الجنس (أو فارغ)، السن بالسنوات. التنبيه قبل 90 يوماً (إعداد hr.eos) لا يعمل حتى يُملأ',
    group: 'hr',
    schema: retirementRulesSchema,
    default: [] as z.infer<typeof retirementRulesSchema>,
  }),
  'hr.eos': def({
    key: 'hr.eos',
    labelAr: 'نهاية الخدمة: من يعتمد الطلب والمخالصة، أيام الاستقالة (30 / 60 / 7)، مهل الإشعار (المادة 75)، مهل السداد (المادة 88)، تنبيه التقاعد، متوسط العمولات، أنواع بدلات العمولة، تذكرة العودة، مدة حفظ الملف',
    descriptionAr:
      'DECISIONS §22: أرقام نظام العمل ثابتة بمادتها ولا تقبل أقل منها؛ متوسط العمولات 12 شهراً (أو مدة الخدمة إن أقل) يُؤكَّد من الموارد البشرية (O3)؛ الملف يُحفظ 10 سنوات (Q14)',
    group: 'hr',
    schema: eosPolicySchema,
    default: DEFAULT_EOS_POLICY,
    provisional: true,
  }),
  'hr.exitInterview.template': def({
    key: 'hr.exitInterview.template',
    labelAr: 'أسئلة مقابلة الخروج (نموذج مُرقَّم)',
    descriptionAr: 'Q13 (DECISIONS §21): الإصدار الأول قابل للتعديل؛ كل مقابلة تحفظ رقم إصدار النموذج الذي أُجريت به',
    group: 'hr',
    schema: exitInterviewTemplateSchema,
    default: DEFAULT_EXIT_INTERVIEW_TEMPLATE,
  }),
  'hr.offboarding.warnNoticeDuringLeave': def({
    key: 'hr.offboarding.warnNoticeDuringLeave',
    labelAr: 'تحذير (غير حاجب) عندما يقع تاريخ الإشعار داخل إجازة معتمدة',
    descriptionAr: 'E4 / O1 (DECISIONS §22): سياسة داخلية لا سند لها في نظام العمل (المادة 79 عن الوفاة)؛ مفعَّلة افتراضياً بقرار المالك',
    group: 'hr',
    schema: z.boolean(),
    default: true,
  }),
  'hr.probationAlertDaysBefore': def({
    key: 'hr.probationAlertDaysBefore',
    labelAr: 'تنبيه انتهاء فترة التجربة قبل (أيام)',
    group: 'hr',
    schema: z.array(z.number().int().min(0)),
    default: [30, 7], // slice 1 review: time for HR to decide on an extension
  }),
  'hr.secondmentReportFirstReminderDays': def({
    key: 'hr.secondmentReportFirstReminderDays',
    labelAr: 'تذكير برفع تقرير الانتداب بعد انتهائه بـ (أيام)',
    group: 'hr',
    schema: z.number().int().min(0),
    default: 1, // slice 2 review: the day after the end date
  }),
  'hr.secondmentReportSecondReminderBusinessDays': def({
    key: 'hr.secondmentReportSecondReminderBusinessDays',
    labelAr: 'التذكير الثاني بعد الأول بـ (أيام عمل)',
    group: 'hr',
    schema: z.number().int().min(1),
    default: 3, // slice 2 review
  }),
  'hr.reportTypes': def({
    key: 'hr.reportTypes',
    labelAr: 'أنواع تقارير الموظفين إلى المدير المباشر',
    group: 'hr',
    schema: reportTypesSchema,
    default: [...DEFAULT_REPORT_TYPES] as { code: string; labelAr: string }[], // EP §14.1
  }),
  'hr.requestRoutes': def({
    key: 'hr.requestRoutes',
    labelAr: 'مسارات طلبات الموظفين: عبر المدير المباشر؟ ومن يعتمد نهائيًا',
    group: 'hr',
    schema: hrRequestRoutesSchema,
    default: DEFAULT_HR_REQUEST_ROUTES, // DECISIONS §5
  }),
  'hr.requestStageSlaBusinessDays': def({
    key: 'hr.requestStageSlaBusinessDays',
    labelAr: 'مهلة كل مرحلة في طلبات الموظفين (أيام عمل)',
    group: 'hr',
    schema: z.number().int().min(1),
    default: 2, // DECISIONS §5
  }),
  'notifications.emailEnabled': def({
    key: 'notifications.emailEnabled',
    labelAr: 'تفعيل قناة البريد الإلكتروني للإشعارات',
    group: 'notifications',
    schema: z.boolean(),
    default: false, // DECISIONS §9: off until the sending domain is verified
  }),
  'notifications.taskReminderDaysBefore': def({
    key: 'notifications.taskReminderDaysBefore',
    labelAr: 'تذكير بالمهمة قبل الاستحقاق بـ (أيام)',
    group: 'notifications',
    schema: z.number().int().min(0),
    default: 1,
  }),
  // ---- Marketing [MKT §2, §7.1, §9, §12.1; DECISIONS §25 Q10, Q14, Q15]
  'marketing.platforms': def({
    key: 'marketing.platforms',
    labelAr: 'المنصات التسويقية',
    descriptionAr: 'Instagram، X، TikTok، Snapchat وغيرها [MKT §12.1]؛ يضيف مدير التسويق ما يلزم',
    group: 'marketing',
    schema: z.array(z.string().trim().min(1).max(60)).min(1).max(40),
    default: DEFAULT_MKT_PLATFORMS,
  }),
  'marketing.campaignKinds': def({
    key: 'marketing.campaignKinds',
    labelAr: 'أنواع الحملات',
    descriptionAr: 'الرقمية والميدانية والتوعوية [MKT §2.3]',
    group: 'marketing',
    schema: z.array(z.string().trim().min(1).max(60)).min(1).max(40),
    default: DEFAULT_MKT_CAMPAIGN_KINDS,
  }),
  'marketing.contractKinds': def({
    key: 'marketing.contractKinds',
    labelAr: 'أنواع عقود التعاون',
    descriptionAr: 'عقود المؤثرين والمشاهير والجهات المتعاونة [MKT §7.1]',
    group: 'marketing',
    schema: z.array(z.string().trim().min(1).max(60)).min(1).max(40),
    default: DEFAULT_MKT_CONTRACT_KINDS,
  }),
  'marketing.expenseTypes': def({
    key: 'marketing.expenseTypes',
    labelAr: 'أنواع طلبات المصروف',
    descriptionAr: '«نوع الطلب» في طلب المصروف [MKT §8.1]؛ قائمة مؤقتة يعدّلها مدير التسويق',
    group: 'marketing',
    schema: z.array(z.string().trim().min(1).max(60)).min(1).max(40),
    default: DEFAULT_MKT_EXPENSE_TYPES,
    provisional: true,
  }),
  'marketing.procurementTypes': def({
    key: 'marketing.procurementTypes',
    labelAr: 'أنواع طلبات المشتريات والتجهيزات',
    descriptionAr: '«نوع الطلب» في تذكرة المشتريات [MKT §10.1]؛ قائمة مؤقتة يعدّلها مدير التسويق',
    group: 'marketing',
    schema: z.array(z.string().trim().min(1).max(60)).min(1).max(40),
    default: DEFAULT_MKT_PROCUREMENT_TYPES,
    provisional: true,
  }),
  'marketing.maxVideoMb': def({
    key: 'marketing.maxVideoMb',
    labelAr: 'الحد الأقصى لحجم ملف الفيديو (ميغابايت)',
    descriptionAr: 'ملفات الفيديو للمحتوى ومكتبة المواد التسويقية [MKT §15.6]؛ قيمة مؤقتة حتى اعتماد المالك',
    group: 'marketing',
    schema: z.number().int().min(1).max(1024),
    default: 200,
    provisional: true,
  }),
  'marketing.publishMaxAttempts': def({
    key: 'marketing.publishMaxAttempts',
    labelAr: 'عدد محاولات النشر الآلي قبل الإبلاغ عن الفشل',
    descriptionAr: 'النشر المجدول عبر حساب مربوط [MKT-06]؛ تُعاد المحاولة بفاصل متزايد ثم يُبلَّغ صاحب المادة ومدير التسويق',
    group: 'marketing',
    schema: z.number().int().min(1).max(10),
    default: 3,
    provisional: true,
  }),
  'marketing.extraContentTypes': def({
    key: 'marketing.extraContentTypes',
    labelAr: 'أنواع محتوى إضافية',
    descriptionAr: 'تضاف إلى الأنواع الأربعة: منشور، صورة، فيديو، ريلز [MKT §4، §15.9]',
    group: 'marketing',
    schema: z.array(z.string().trim().min(1).max(60)).max(40),
    default: [] as string[],
  }),
  'marketing.eventKinds': def({
    key: 'marketing.eventKinds',
    labelAr: 'أنواع المناسبات في التقويم المشترك',
    descriptionAr: 'قائمة مؤقتة مأخوذة من غرض التقويم المشترك [MKT §9]؛ تُعتمد من المالك',
    group: 'marketing',
    schema: z.array(z.string().trim().min(1).max(80)).min(1).max(40),
    default: DEFAULT_MKT_EVENT_KINDS,
    provisional: true,
  }),
  'marketing.prepStatuses': def({
    key: 'marketing.prepStatuses',
    labelAr: 'حالات التجهيز للمناسبات',
    descriptionAr: 'لم تحدد الوثيقة قيمًا لحالة التجهيز [MKT §9]؛ قائمة مؤقتة حتى الاعتماد',
    group: 'marketing',
    schema: z.array(z.string().trim().min(1).max(80)).min(1).max(20),
    default: DEFAULT_MKT_PREP_STATUSES,
    provisional: true,
  }),
  'marketing.sharedCalendarDepartments': def({
    key: 'marketing.sharedCalendarDepartments',
    labelAr: 'أقسام التقويم المشترك (رموز الأقسام)',
    descriptionAr: 'التسويق والمبيعات والتنمية [MKT §9]؛ «التنمية» = التنمية المستدامة والشراكات (DECISIONS §25)',
    group: 'marketing',
    schema: z.array(z.string().trim().min(1).max(40)).min(1).max(10),
    default: DEFAULT_MKT_SHARED_CALENDAR_DEPARTMENTS,
  }),
  'marketing.campaignReportDays': def({
    key: 'marketing.campaignReportDays',
    labelAr: 'مهلة التقرير التحليلي للحملة (أيام تقويمية)',
    descriptionAr: 'إعداد تقرير تحليلي خلال 7 أيام من تاريخ انتهاء الحملة [MKT §2.6]',
    group: 'marketing',
    schema: z.number().int().min(1).max(60),
    default: 7,
  }),
  'sustainability.sectors': def({
    key: 'sustainability.sectors',
    labelAr: 'قطاعات الجهات',
    descriptionAr: 'من هدف القسم: الجهات الحكومية والقطاع الخاص والقطاع غير الربحي [SUS §1]؛ قائمة مؤقتة حتى اعتماد المالك',
    group: 'sustainability',
    schema: z.array(z.string().trim().min(1).max(60)).min(1).max(20),
    default: DEFAULT_SUS_SECTORS,
    provisional: true,
  }),
  'sustainability.regions': def({
    key: 'sustainability.regions',
    labelAr: 'المناطق',
    descriptionAr: 'المناطق الإدارية للمملكة — قائمة واحدة للتنمية المستدامة والتشغيل [SUS §6.1، §11، §12، OPS §2.3 رابعاً؛ DECISIONS §28 Q5]',
    group: 'sustainability',
    schema: z.array(z.string().trim().min(1).max(60)).min(1).max(40),
    default: DEFAULT_SUS_REGIONS,
  }),
  'sustainability.certificateMinWeightKg': def({
    key: 'sustainability.certificateMinWeightKg',
    labelAr: 'شرط الوزن المعتمد لإصدار شهادة للجهة (كجم)',
    descriptionAr: 'حد أدنى لوزن ما استُلم في المبادرة، لا يتجاوز 200 كجم [SUS §6.2]؛ يبقى فارغاً حتى يحدده المالك، وعندها تصدر الشهادات بقرار المدير (DECISIONS §26 Q3)',
    group: 'sustainability',
    schema: z.number().int().min(1).max(200).nullable(),
    default: null as number | null,
  }),
  'sustainability.partnershipKinds': def({
    key: 'sustainability.partnershipKinds',
    labelAr: 'أنواع الشراكات',
    descriptionAr: 'لم تحدد الوثيقة أنواعاً للشراكات [SUS §2.2]؛ القائمة تبدأ فارغة ويضيفها مدير القسم (مؤقت حتى اعتماد المالك)',
    group: 'sustainability',
    schema: z.array(z.string().trim().min(1).max(80)).max(40),
    default: [] as string[],
    provisional: true,
  }),
  'sustainability.reviewRecommendations': def({
    key: 'sustainability.reviewRecommendations',
    labelAr: 'توصيات تقييم الشراكة',
    descriptionAr: 'نتيجة التقييم نصف السنوي [SUS §2.2]؛ قائمة مؤقتة حتى اعتماد المالك',
    group: 'sustainability',
    schema: z.array(z.string().trim().min(1).max(80)).min(1).max(20),
    default: DEFAULT_SUS_REVIEW_RECOMMENDATIONS,
    provisional: true,
  }),
  'sustainability.partnershipReviewMonths': def({
    key: 'sustainability.partnershipReviewMonths',
    labelAr: 'دورية تقييم الشراكات (أشهر)',
    descriptionAr: 'تقييم الشراكات كل 6 أشهر [SUS §2.2]',
    group: 'sustainability',
    schema: z.number().int().min(1).max(24),
    default: 6,
  }),
  'crm.leadEntityTypes': def({
    key: 'crm.leadEntityTypes',
    labelAr: 'نوع الجهة للعميل المحتمل',
    descriptionAr: 'تحديد نوع العميل: فرد، شركة، جهة حكومية، جمعية، مؤسسة [CS §6.8]؛ قائمة مؤقتة حتى اعتماد المالك (DECISIONS §27 Q10)',
    group: 'crm',
    schema: z.array(z.string().trim().min(1).max(60)).min(1).max(20),
    default: DEFAULT_LEAD_ENTITY_TYPES,
    provisional: true,
  }),
  'cs.transferDepartments': def({
    key: 'cs.transferDepartments',
    labelAr: 'الأقسام التي تُحال إليها طلبات خدمة العملاء',
    descriptionAr: 'الأقسام المرتبطة [CS §6.7]: المبيعات، التنمية المستدامة والشراكات، التشغيل، المالية، التقنية، التسويق (رموز الأقسام في الهيكل التنظيمي)',
    group: 'cs',
    schema: z.array(z.string().trim().min(1).max(40)).min(1).max(20),
    default: DEFAULT_CS_TRANSFER_DEPARTMENTS,
  }),
  'cs.transferTopics': def({
    key: 'cs.transferTopics',
    labelAr: 'أنواع الطلبات المحالة لكل قسم',
    descriptionAr: 'أمثلة الطلبات المحالة لكل قسم في الوثيقة [CS §6.7]؛ قائمة مؤقتة حتى اعتماد المالك، يعدّلها مدير خدمة العملاء',
    group: 'cs',
    schema: csTransferTopicsSchema,
    default: DEFAULT_CS_TRANSFER_TOPICS as Record<string, string[]>,
    provisional: true,
  }),
  'cs.sharePolicy': def({
    key: 'cs.sharePolicy',
    labelAr: 'سياسة إتاحة بيانات العميل لخدمة العملاء',
    descriptionAr: 'لكل نوع معلومة: من يطّلع ومن يرسل (لا أحد / الموظف / المدير) [CS §6.6]؛ يعدّلها مدير النظام أو الإدارة التنفيذية، لا مدير خدمة العملاء (DECISIONS §27 Q3)',
    group: 'cs',
    schema: csSharePolicySchema as unknown as z.ZodType<CsSharePolicy>,
    default: DEFAULT_CS_SHARE_POLICY,
  }),
  'cs.inactiveAfterDays': def({
    key: 'cs.inactiveAfterDays',
    labelAr: 'مدة عدم النشاط قبل التنبيه (أيام)',
    descriptionAr: 'تنبيه آلي بالعملاء غير النشطين لأكثر من 60 يوماً [CS §6.2]',
    group: 'cs',
    schema: z.number().int().min(7).max(730),
    default: 60,
  }),
  'cs.activityKinds': def({
    key: 'cs.activityKinds',
    labelAr: 'ما يُعد نشاطاً للعميل',
    descriptionAr: 'نشاط تشغيلي أو تجاري فقط؛ الاتصال والشكوى ليسا نشاطاً (DECISIONS §27 Q8)؛ قائمة مؤقتة حتى اعتماد المالك، تُضاف طلبات التطبيق عند وجوده',
    group: 'cs',
    schema: z.array(z.enum(CS_ACTIVITY_KINDS)).min(1),
    default: [...CS_ACTIVITY_KINDS] as (typeof CS_ACTIVITY_KINDS)[number][],
    provisional: true,
  }),
  'cs.platforms': def({
    key: 'cs.platforms',
    labelAr: 'منصات التواصل الاجتماعي',
    descriptionAr: 'منصات التواصل الاجتماعي، مثل Instagram وX وSnapchat [CS §6.4]؛ يضيف مدير خدمة العملاء غيرها',
    group: 'cs',
    schema: z.array(z.string().trim().min(1).max(60)).min(1).max(20),
    default: DEFAULT_CS_PLATFORMS,
  }),
  'cs.responseTargetMinutes': def({
    key: 'cs.responseTargetMinutes',
    labelAr: 'المدة المستهدفة للرد الأول حسب الأولوية (دقائق)',
    descriptionAr: 'المدة بين وصول الطلب وأول رد [CS §6.10]؛ تبقى فارغة حتى يحددها المالك، ولا تُحتسب أي محادثة متأخرة قبل ذلك (DECISIONS §27 Q6)',
    group: 'cs',
    schema: csTargetsSchema,
    default: EMPTY_CS_TARGETS as CsTargets,
  }),
  'cs.resolutionTargetMinutes': def({
    key: 'cs.resolutionTargetMinutes',
    labelAr: 'المدة المستهدفة لمعالجة الطلب حسب الأولوية (دقائق)',
    descriptionAr: 'الطلبات التي تجاوزت المدة المستهدفة [CS §6.10، §6.11]؛ تبقى فارغة حتى يحددها المالك (DECISIONS §27 Q6)',
    group: 'cs',
    schema: csTargetsSchema,
    default: EMPTY_CS_TARGETS as CsTargets,
  }),
  'cs.workingHours': def({
    key: 'cs.workingHours',
    labelAr: 'ساعات عمل خدمة العملاء',
    descriptionAr: 'تُحتسب المدد المستهدفة داخل ساعات العمل بتوقيت الرياض؛ فارغة = الاحتساب بالوقت التقويمي (DECISIONS §27 Q6)',
    group: 'cs',
    schema: csWorkingHoursSchema,
    default: null as CsWorkingHours,
  }),
  'cs.repeatComplaintDays': def({
    key: 'cs.repeatComplaintDays',
    labelAr: 'نافذة اقتراح الشكاوى السابقة (أيام)',
    descriptionAr: 'عند تسجيل شكوى تُعرض شكاوى العميل نفسه خلال هذه المدة لربطها كشكوى متكررة [CS §6.11]؛ فارغة = تُعرض كل شكاواه السابقة (DECISIONS §27 Q14)',
    group: 'cs',
    schema: z.number().int().min(1).max(3650).nullable(),
    default: null as number | null,
  }),
  'cs.satisfiedFromScore': def({
    key: 'cs.satisfiedFromScore',
    labelAr: 'أدنى تقييم يُعد رضا (من 5)',
    descriptionAr: 'نسبة رضا العملاء = نسبة التقييمات من هذه الدرجة فأعلى [CS §6.11]؛ مؤقت حتى اعتماد المالك (DECISIONS §27 Q7)',
    group: 'cs',
    schema: z.number().int().min(1).max(5),
    default: 4,
    provisional: true,
  }),
  // ---- Operations [OPS; DECISIONS §28]
  'ops.scheduleWithinBusinessDays': def({
    key: 'ops.scheduleWithinBusinessDays',
    labelAr: 'مهلة جدولة الطلب لدى التشغيل (أيام عمل)',
    descriptionAr: '«يقوم التشغيل بجدولة الزيارة خلال 3 أيام عمل» [SAL §5.4]؛ تُطبق على كل مصدر (المبيعات، التنمية، خدمة العملاء) — مؤقت حتى اعتماد المالك (DECISIONS §28 Q10)',
    group: 'ops',
    schema: z.number().int().min(1).max(60).nullable(),
    default: 3 as number | null,
    provisional: true,
  }),
  'ops.lateGraceHours': def({
    key: 'ops.lateGraceHours',
    labelAr: 'مهلة السماح بعد يوم الزيارة قبل اعتبارها متأخرة (ساعات)',
    descriptionAr: 'فارغة = لا تُعد الزيارة متأخرة بعد يومها حتى يحدد المالك القيمة؛ لا شيء يتأخر على قاعدة فارغة (DECISIONS §28 Q10)',
    group: 'ops',
    schema: z.number().int().min(0).max(720).nullable(),
    default: null as number | null,
  }),
  'ops.visitReminderMinutes': def({
    key: 'ops.visitReminderMinutes',
    labelAr: 'التذكير قبل موعد الزيارة (دقائق)',
    descriptionAr: 'فارغة = يُستخدم إعداد تذكيرات التقويم (DECISIONS §28 Q10)',
    group: 'ops',
    schema: z.array(z.number().int().min(5).max(10080)).max(5).nullable(),
    default: null as number[] | null,
  }),
  'ops.cities': def({
    key: 'ops.cities',
    labelAr: 'المدن والمحافظات لكل منطقة',
    descriptionAr: 'المدن التي تعمل فيها الجمعية لكل منطقة إدارية [OPS §2.3 رابعاً]؛ فارغة حتى يحددها المالك ويُقبل النص الحر حتى ذلك الحين (DECISIONS §28 Q5)',
    group: 'ops',
    schema: opsCitiesSchema,
    default: {} as Record<string, string[]>,
  }),
  'ops.containerTypes': def({
    key: 'ops.containerTypes',
    labelAr: 'أنواع الحاويات',
    descriptionAr: 'النوعان اللذان تسميهما الوثيقة وأنواع أخرى تتم إضافتها [OPS §2.3 أولاً]؛ قائمة واحدة للتشغيل والمبيعات — مؤقت حتى اعتماد المالك (DECISIONS §28 Q3)',
    group: 'ops',
    schema: z.array(z.string().trim().min(1).max(80)).min(1).max(40),
    default: DEFAULT_OPS_CONTAINER_TYPES,
    provisional: true,
  }),
  'ops.vehicleTypes': def({
    key: 'ops.vehicleTypes',
    labelAr: 'أنواع المركبات',
    descriptionAr: 'فارغة حتى يحددها المالك؛ يُقبل النص الحر حتى ذلك الحين (DECISIONS §28 Q4)',
    group: 'ops',
    schema: z.array(z.string().trim().min(1).max(80)).max(40),
    default: [] as string[],
  }),
  'ops.requireLocation': def({
    key: 'ops.requireLocation',
    labelAr: 'اشتراط تحديد الموقع لبدء الزيارة وإنهائها',
    descriptionAr: 'معطّل: إن رفض الموظف إذن الموقع تُسجل الزيارة مع «لم يُسمح بتحديد الموقع» (DECISIONS §28 Q6)',
    group: 'ops',
    schema: z.boolean(),
    default: false,
  }),
  // ---- Finance, phase 1 [FIN §3–§6, §12, §13; DECISIONS §29]. Every value the owner has not given is empty, and
  // nothing is flagged or late on an empty rule. These keys are edited from «إعدادات المالية», never from the admin page.
  'finance.requestTypes': def({
    key: 'finance.requestTypes',
    labelAr: 'أنواع الطلب المالي',
    descriptionAr: '«نوع الطلب» [FIN §3]: فاتورة مورد، مصروف تشغيلي، عهدة، تعويض، اشتراك، أخرى — قابلة للتعديل (DECISIONS §29 Q7)',
    group: 'finance',
    schema: finRequestTypesSchema,
    default: DEFAULT_FIN_REQUEST_TYPES,
  }),
  'finance.expenseTypes': def({
    key: 'finance.expenseTypes',
    labelAr: 'أنواع المصروف',
    descriptionAr: '«نوع المصروف» [FIN §6 أ]: تشغيلي، إداري، تسويقي، صيانة، رواتب، أخرى؛ رمز الحساب الخارجي فارغ حتى يُسمّى البرنامج المحاسبي (Q1)',
    group: 'finance',
    schema: finExpenseTypesSchema,
    default: DEFAULT_FIN_EXPENSE_TYPES,
  }),
  'finance.taxCategories': def({
    key: 'finance.taxCategories',
    labelAr: 'التصنيفات الضريبية لفواتير الموردين',
    descriptionAr: 'الفئات الأربع لمعيار الفوترة الإلكترونية مع خانة «ضريبة قابلة للاسترداد» لكل بند — مؤقت حتى اعتماد المالك (Q6)',
    group: 'finance',
    schema: finTaxCategoriesSchema,
    default: DEFAULT_FIN_TAX_CATEGORIES,
    provisional: true,
  }),
  'finance.payingAccounts': def({
    key: 'finance.payingAccounts',
    labelAr: 'حسابات الصرف (بالاسم فقط)',
    descriptionAr: 'تسمية الحساب الذي صُرف منه فقط؛ لا يُحفظ أي آيبان للجمعية (Q8)',
    group: 'finance',
    schema: finPayingAccountsSchema,
    default: [] as FinPayingAccount[],
  }),
  'finance.authorityMatrix': def({
    key: 'finance.authorityMatrix',
    labelAr: 'مصفوفة الصلاحيات المالية',
    descriptionAr: 'سقف المبلغ (شامل الضريبة) وصاحب صلاحية الاعتماد [FIN §12]. فارغة: يعتمد مدير المالية أي مبلغ ويظهر «حدود الاعتماد غير محددة» — مؤقت حتى اعتماد المالك (Q3). تعدّلها الإدارة التنفيذية فقط',
    group: 'finance',
    schema: finAuthorityMatrixSchema,
    default: [] as FinAuthorityRow[],
    provisional: true,
  }),
  'finance.sod': def({
    key: 'finance.sod',
    labelAr: 'فصل المهام: المراجِع والسداد، ومسجل الفاتورة والتحصيل',
    descriptionAr: 'القواعد الثابتة في الخادم: صاحب الطلب لا يراجعه ولا يعتمده ولا يصرفه، ومدخل أرقام المالية لا يعتمدها، والمعتمِد لا يسجل السداد. والمسجل لسند القبض لا يعكسه. قابلان للتغيير: هل يسجل المراجِع السداد، وهل يسجل من سجّل الفاتورة تحصيلها (المرحلة الثانية Q6 — أكد المالك أن في المالية موظفَين أو أكثر)',
    group: 'finance',
    schema: finSodSchema,
    default: { reviewerMayPay: true, issuerMayCollect: true },
    provisional: true,
  }),
  'finance.statementPeriods': def({
    key: 'finance.statementPeriods',
    labelAr: 'الأقسام المطالبة بكشف فواتير ودوريته',
    descriptionAr: 'رمز القسم ← أسبوعي أو شهري [FIN §4 ب]. فارغ: لا يُعد أي قسم متأخراً عن كشفه — مؤقت حتى اعتماد المالك (Q11)',
    group: 'finance',
    schema: finStatementPeriodsSchema,
    default: {} as Record<string, FinStatementPeriod>,
    provisional: true,
  }),
  'finance.monthlyCutoffDay': def({
    key: 'finance.monthlyCutoffDay',
    labelAr: 'يوم الإغلاق الشهري لاستقبال مستندات الفترة',
    descriptionAr: '«موعد إغلاق شهري» [FIN §4]: يوم من الشهر التالي. فارغ: لا يُعلَّم أي طلب «بعد موعد الإغلاق» — مؤقت حتى اعتماد المالك (Q12)',
    group: 'finance',
    schema: z.number().int().min(1).max(28).nullable(),
    default: null as number | null,
    provisional: true,
  }),
  'finance.dueAlertDaysBefore': def({
    key: 'finance.dueAlertDaysBefore',
    labelAr: 'التنبيه قبل موعد الاستحقاق (أيام)',
    descriptionAr: '«تنبيه قبل موعد استحقاق الفواتير» [FIN §13]. فارغة: لا تنبيه قبل الموعد؛ تنبيه التأخر بعد الموعد لا يحتاج قيمة — مؤقت حتى اعتماد المالك (Q17)',
    group: 'finance',
    schema: z.array(z.number().int().min(1).max(120)).max(6),
    default: [] as number[],
    provisional: true,
  }),
  'finance.reviewSlaBusinessDays': def({
    key: 'finance.reviewSlaBusinessDays',
    labelAr: 'المدة المستهدفة لمراجعة الطلب (أيام عمل)',
    descriptionAr: 'فارغة: لا يُعد أي طلب متأخراً في المراجعة — مؤقت حتى اعتماد المالك (Q17)',
    group: 'finance',
    schema: z.number().int().min(1).max(60).nullable(),
    default: null as number | null,
    provisional: true,
  }),
  'finance.duplicateWarnDays': def({
    key: 'finance.duplicateWarnDays',
    labelAr: 'نافذة تحذير «نفس المورد ونفس المبلغ» (أيام حول تاريخ الفاتورة)',
    descriptionAr: 'فارغة: يُحذَّر دائماً ويؤكد المرسل بسبب [FIN §13] — مؤقت حتى اعتماد المالك (Q10)',
    group: 'finance',
    schema: z.number().int().min(1).max(730).nullable(),
    default: null as number | null,
    provisional: true,
  }),
  'finance.paymentProofRequired': def({
    key: 'finance.paymentProofRequired',
    labelAr: 'اشتراط إثبات الدفع لكل عملية سداد',
    descriptionAr: '«يرفق إثبات التحويل» [FIN §3 الخطوة 10، §6] (Q8)',
    group: 'finance',
    schema: z.boolean(),
    default: true,
  }),
  'finance.invoicePdfRequired': def({
    key: 'finance.invoicePdfRequired',
    labelAr: 'اشتراط ملف الفاتورة من البرنامج المحاسبي عند تسجيل الإصدار',
    descriptionAr: 'ملف البرنامج هو فاتورة العميل ويُحفظ نسخة إلكترونية منها [FIN §7 ب؛ DECISIONS §30 Q1]. عند الإيقاف تُعلَّم الفاتورة «بلا ملف البرنامج» ويُرفق الملف لاحقًا مرة واحدة',
    group: 'finance',
    schema: z.boolean(),
    default: true,
  }),
  'finance.archiveRetentionYears': def({
    key: 'finance.archiveRetentionYears',
    labelAr: 'مدة حفظ المستندات في الأرشيف (سنوات)',
    descriptionAr: 'لا يُحذف شيء في المرحلة الأولى؛ القيمة تُسجَّل لقرار لاحق — مؤقت حتى اعتماد المالك (Q16)',
    group: 'finance',
    schema: z.number().int().min(1).max(50).nullable(),
    default: null as number | null,
    provisional: true,
  }),
  'finance.custodyCeilingHalalas': def({
    key: 'finance.custodyCeilingHalalas',
    labelAr: 'سقف العهدة النقدية للموظف (هللة)',
    descriptionAr: 'فارغ: لا سقف مطبّق — مؤقت حتى اعتماد المالك (Q13)',
    group: 'finance',
    schema: z.number().int().positive().nullable(),
    default: null as number | null,
    provisional: true,
  }),
  'finance.custodySettleWithinDays': def({
    key: 'finance.custodySettleWithinDays',
    labelAr: 'مهلة تسوية العهدة (أيام)',
    descriptionAr: 'فارغة: لا تُعد أي عهدة متأخرة التسوية — مؤقت حتى اعتماد المالك (Q13)',
    group: 'finance',
    schema: z.number().int().min(1).max(365).nullable(),
    default: null as number | null,
    provisional: true,
  }),
  // ---- Finance, phase 2 [FIN §7, §10, §13; DECISIONS §30] — the seller profile and the payment terms are the owner's.
  'finance.sellerProfile': def({
    key: 'finance.sellerProfile',
    labelAr: 'البيانات الرسمية للجمعية',
    descriptionAr: 'الاسم النظامي والرقم الضريبي والسجل والعنوان الوطني والهاتف والشعار — يدخلها مدير المالية من الشاشة ولا تُكتب في المستودع؛ تظهر على النسخة الداخلية للفاتورة وتُجمَّد على كل فاتورة عند تسجيلها (Q10)',
    group: 'finance',
    schema: sellerProfileSchema,
    default: {} as SellerProfile,
    provisional: true,
  }),
  'finance.defaultPaymentTermsDays': def({
    key: 'finance.defaultPaymentTermsDays',
    labelAr: 'مدة السداد الافتراضية لفواتير العملاء (أيام)',
    descriptionAr: 'تُقترح بها «تاريخ الاستحقاق» عند إعداد الفاتورة. فارغة: يُكتب تاريخ الاستحقاق لكل فاتورة — مؤقت حتى اعتماد المالك (Q12)',
    group: 'finance',
    schema: z.number().int().min(1).max(365).nullable(),
    default: null as number | null,
    provisional: true,
  }),
  // ---- Finance phase 2, F6: collection [FIN §7 أ, §13; DECISIONS §30 Q5, Q12, Q13] --------------------------
  'finance.receiptProofRequired': def({
    key: 'finance.receiptProofRequired',
    labelAr: 'إثبات التحصيل إلزامي في سند القبض',
    descriptionAr: 'لا يُسجَّل سند قبض بلا إثبات (صورة الحوالة أو الإيصال) ما دام هذا الخيار مفعّلاً [FIN §7؛ Q5]',
    group: 'finance',
    schema: z.boolean(),
    default: true,
  }),
  'finance.receivableAlertDays': def({
    key: 'finance.receivableAlertDays',
    labelAr: 'تنبيه قبل استحقاق فواتير العملاء (أيام)',
    descriptionAr: 'يُنبَّه القسم المالي ومسؤول المبيعات قبل موعد استحقاق الفاتورة بهذه الأيام. فارغة: لا تنبيه قبل الموعد؛ تنبيه التأخر يصدر مرة واحدة دون قيمة — مؤقت حتى اعتماد المالك (Q12)',
    group: 'finance',
    schema: z.array(z.number().int().min(1).max(120)).max(6),
    default: [] as number[],
    provisional: true,
  }),
  'finance.ageingBucketsDays': def({
    key: 'finance.ageingBucketsDays',
    labelAr: 'فئات أعمار الذمم (أيام التأخر)',
    descriptionAr: 'حدود الفئات بالأيام بعد تاريخ الاستحقاق، مثل 30، 60، 90 (المقترح في Q13). فارغة: يظهر «غير مستحق بعد» و«متأخر» فقط — مؤقت حتى اعتماد المالك (Q13)',
    group: 'finance',
    schema: z.array(z.number().int().min(1).max(3650)).max(8),
    default: [] as number[],
    provisional: true,
  }),
  'finance.creditNoteReasons': def({
    key: 'finance.creditNoteReasons',
    labelAr: 'أسباب الإشعارات الدائنة والمدينة',
    descriptionAr: 'القائمة المقترحة في Q7: إرجاع مواد، تصحيح سعر، تصحيح كمية، إلغاء الفاتورة، خصم بعد البيع. فارغة: يُكتب السبب نصاً — مؤقت حتى اعتماد المالك (DECISIONS §30 Q7)',
    group: 'finance',
    schema: z.array(z.string().trim().min(2).max(80)).max(30),
    default: [] as string[],
    provisional: true,
  }),
  'documents.expiryAlertOffsetsDays': def({
    key: 'documents.expiryAlertOffsetsDays',
    labelAr: 'تنبيهات انتهاء الوثائق قبل (أيام)',
    group: 'general',
    schema: z.array(z.number().int().min(0)),
    default: [90, 30, 7],
  }),
  // ---- Procurement [PRC; docs/PRC_PLAN.md §3.10; DECISIONS §31]. Every value the owner has not given is empty and
  // «مؤقت حتى اعتماد المالك»; nothing is late on an empty rule. Edited from «إعدادات المشتريات» by the Procurement manager.
  'procurement.requestTypes': def({
    key: 'procurement.requestTypes',
    labelAr: 'أنواع طلب الشراء',
    descriptionAr: '«أجهزة، أدوات، مواد تشغيلية، خدمات، صيانة، أخرى» [PRC §2]؛ تُضاف أنواع وتُعطّل ولا يُحذف نوع استُخدم (DECISIONS §31 Q4)',
    group: 'procurement',
    schema: prcRequestTypesSchema,
    default: DEFAULT_PRC_REQUEST_TYPES,
  }),
  'procurement.units': def({
    key: 'procurement.units',
    labelAr: 'وحدات الكمية المقترحة',
    descriptionAr: 'اقتراحات عند كتابة سطر الطلب؛ تبقى الوحدة نصاً حراً — مؤقت حتى اعتماد المالك',
    group: 'procurement',
    schema: z.array(z.string().trim().min(1, 'اسم الوحدة مطلوب').max(40, 'اسم الوحدة لا يتجاوز 40 حرفاً')).max(60, 'ستون وحدة على الأكثر'),
    default: DEFAULT_PRC_UNITS,
    provisional: true,
  }),
  'procurement.stageTargetDays': def({
    key: 'procurement.stageTargetDays',
    labelAr: 'المدة المستهدفة لكل مرحلة (أيام عمل)',
    descriptionAr: 'فارغة حتى يحددها المالك؛ لا تتأخر مرحلة على قاعدة فارغة (DECISIONS §31 Q17)',
    group: 'procurement',
    schema: prcStageTargetsSchema,
    default: {} as PrcStageTargets,
    provisional: true,
  }),
  'procurement.quoteRules': def({
    key: 'procurement.quoteRules',
    labelAr: 'عدد عروض الأسعار المطلوبة حسب القيمة',
    descriptionAr: 'صفوف «من قيمة — أقل عدد عروض»؛ فارغة حتى يحددها المالك: عرض واحد يكفي ويظهر «قاعدة عدد العروض غير محددة» (DECISIONS §31 Q5)',
    group: 'procurement',
    schema: prcQuoteRulesSchema,
    default: [] as PrcQuoteRule[],
    provisional: true,
  }),
  'procurement.directPurchaseCeilingHalalas': def({
    key: 'procurement.directPurchaseCeilingHalalas',
    labelAr: 'سقف الشراء المباشر (هللة)',
    descriptionAr: 'ما دونه يكفي عرض واحد دون مقارنة؛ فارغ حتى يحدده المالك (DECISIONS §31 Q6)',
    group: 'procurement',
    schema: z.number({ invalid_type_error: 'المبلغ بالهللات رقم' }).int('هللات كاملة').min(1, 'هللة واحدة على الأقل').nullable(),
    default: null as number | null,
    provisional: true,
  }),
  // P3 [PRC §5; DECISIONS §31 Q11, Q17, Q19]
  'procurement.deliveryAlertDays': def({
    key: 'procurement.deliveryAlertDays',
    labelAr: 'تنبيه قرب موعد التوريد قبل (أيام)',
    descriptionAr: 'فارغ حتى يحدده المالك: لا تنبيه قبل الموعد؛ تنبيه التأخر بعد التاريخ المتوقع لا يحتاج قيمة (DECISIONS §31 Q17)',
    group: 'procurement',
    schema: z.number({ invalid_type_error: 'عدد الأيام رقم' }).int('أيام كاملة').min(1, 'يوم واحد على الأقل').max(90, 'لا يتجاوز 90 يوماً').nullable(),
    default: null as number | null,
    provisional: true,
  }),
  'procurement.quoteExpiryAlertDays': def({
    key: 'procurement.quoteExpiryAlertDays',
    labelAr: 'تنبيه قرب انتهاء صلاحية العرض قبل (أيام)',
    descriptionAr: 'فارغ حتى يحدده المالك (DECISIONS §31 Q17)',
    group: 'procurement',
    schema: z.number({ invalid_type_error: 'عدد الأيام رقم' }).int('أيام كاملة').min(1, 'يوم واحد على الأقل').max(90, 'لا يتجاوز 90 يوماً').nullable(),
    default: null as number | null,
    provisional: true,
  }),
  'procurement.receiptTolerancePercent': def({
    key: 'procurement.receiptTolerancePercent',
    labelAr: 'نسبة التجاوز المسموحة في الاستلام %',
    descriptionAr: 'فارغة = لا يُقبل أكثر من كمية أمر الشراء (DECISIONS §31 Q11)',
    group: 'procurement',
    schema: z.number({ invalid_type_error: 'النسبة رقم' }).min(0, 'النسبة لا تكون سالبة').max(50, 'النسبة لا تتجاوز 50٪').nullable(),
    default: null as number | null,
    provisional: true,
  }),
  'procurement.buyerMayReceive': def({
    key: 'procurement.buyerMayReceive',
    labelAr: 'يسجّل المشتري استلام أمره',
    descriptionAr: 'مفعّل حتى يحدد المالك عدد موظفي المشتريات (DECISIONS §31 Q19)',
    group: 'procurement',
    schema: z.boolean(),
    default: true,
    provisional: true,
  }),
  // P4 [PRC §6; DECISIONS §31 Q13, Q16, Q24]
  'procurement.matchToleranceHalalas': def({
    key: 'procurement.matchToleranceHalalas',
    labelAr: 'فرق المطابقة المسموح (هللة)',
    descriptionAr: 'فارغ = مطابقة تامة بين قيمة الفواتير وقيمة المقبول (DECISIONS §31 Q13)',
    group: 'procurement',
    schema: z.number({ invalid_type_error: 'الفرق بالهللات رقم' }).int('هللات كاملة').min(0, 'الفرق لا يكون سالباً').nullable(),
    default: null as number | null,
    provisional: true,
  }),
  'procurement.orderRequiredAboveHalalas': def({
    key: 'procurement.orderRequiredAboveHalalas',
    labelAr: 'فاتورة مورد فوق هذه القيمة بلا أمر شراء تُعلَّم للمالية (هللة)',
    descriptionAr: 'فارغ حتى يحدده المالك: لا تُعلَّم فاتورة (DECISIONS §31 Q24)',
    group: 'procurement',
    schema: z.number({ invalid_type_error: 'المبلغ بالهللات رقم' }).int('هللات كاملة').min(1, 'هللة واحدة على الأقل').nullable(),
    default: null as number | null,
    provisional: true,
  }),
  'procurement.evaluationCriteria': def({
    key: 'procurement.evaluationCriteria',
    labelAr: 'معايير تقييم المورد',
    descriptionAr: 'تقييم اختياري من 1 إلى 5 لكل معيار بعد اكتمال الأمر؛ لا درجة كلية ولا ترتيب ولا إيقاف تلقائي (DECISIONS §31 Q16)',
    group: 'procurement',
    schema: z.array(z.string().trim().min(1, 'اسم المعيار مطلوب').max(80, 'اسم المعيار لا يتجاوز 80 حرفاً')).max(20, 'عشرون معياراً على الأكثر'),
    default: DEFAULT_PRC_EVALUATION_CRITERIA,
    provisional: true,
  }),
  // ---- IT [IT §7.1; DECISIONS §32] — owner values ship empty; nothing is late on an empty rule.
  'it.support.targetHours': def({
    key: 'it.support.targetHours',
    labelAr: 'المدة المستهدفة لحل طلب التقنية حسب الأولوية (ساعات)',
    descriptionAr: 'ساعات من إنشاء الطلب حتى «تم الحل» لكل أولوية (عاجل، مرتفع، متوسط، منخفض)؛ فارغة حتى يحددها المالك ولا يتأخر طلب على قاعدة فارغة (DECISIONS §32 Q3)',
    group: 'it',
    schema: itTargetHoursSchema,
    default: {} as ItTargetHours,
    provisional: true,
  }),
  'it.offboarding.checklist': def({
    key: 'it.offboarding.checklist',
    labelAr: 'الحسابات التي تُغلق عند إنهاء الخدمة',
    descriptionAr: 'تؤشّر التقنية كل بند أو تذكر سبب عدم إغلاقه قبل تأكيد الإغلاق (DECISIONS §32 Q31)',
    group: 'it',
    schema: itChecklistSchema,
    default: DEFAULT_IT_OFFBOARDING_CHECKLIST,
    provisional: true,
  }),
  // ---- IT it2 [IT §7.3, closing note; DECISIONS §32 Q11–Q16, Q21] — the days ship empty: no alert until the owner sets them.
  'it.assetTypes': def({
    key: 'it.assetTypes',
    labelAr: 'أنواع الأجهزة والأصول التقنية',
    descriptionAr: 'كمبيوتر، لابتوب، طابعة، شاشة وأجهزة الشبكة (IT §7.3، §7.6)؛ «بنية تحتية» تُظهر النوع في بطاقة الفرع؛ قائمة مؤقتة حتى اعتماد المالك',
    group: 'it',
    schema: itAssetTypesSchema,
    default: DEFAULT_IT_ASSET_TYPES,
    provisional: true,
  }),
  'it.assets.warrantyAlertDays': def({
    key: 'it.assets.warrantyAlertDays',
    labelAr: 'التنبيه قبل انتهاء الضمان (أيام)',
    descriptionAr: 'فارغ حتى يحدده المالك؛ «الضمان منتهٍ» يظهر حقيقةً بلا تنبيه (DECISIONS §32 Q16)',
    group: 'it',
    schema: itAlertDaysSchema,
    default: null as number | null,
    provisional: true,
  }),
  'it.assets.preventiveIntervalDays': def({
    key: 'it.assets.preventiveIntervalDays',
    labelAr: 'الصيانة الوقائية كل (أيام) حسب نوع الجهاز',
    descriptionAr: 'فارغة حتى يحددها المالك؛ لا صيانة مستحقة ولا تنبيه على نوع بلا أيام (DECISIONS §32 Q16)',
    group: 'it',
    schema: itPreventiveDaysSchema,
    default: {} as Record<string, number | null>,
    provisional: true,
  }),
  // The owner's walk 2026-12-07, point 4 [DECISIONS §32 Q13]: empty — the queue shows what IT itself requested.
  'it.assets.deviceRequestTypes': def({
    key: 'it.assets.deviceRequestTypes',
    labelAr: 'أنواع طلبات الشراء التي تُعد أجهزة تقنية',
    descriptionAr: 'استلامات طلبات هذه الأنواع تظهر في «أجهزة مستلمة بانتظار التسجيل» مع ما طلبته التقنية نفسها؛ فارغة حتى يحددها المالك، وبقية الاستلامات تحت «كل الاستلامات» (DECISIONS §32 Q13)',
    group: 'it',
    schema: itDeviceRequestTypesSchema,
    default: [] as string[],
    provisional: true,
  }),
  'it.subscriptions.kinds': def({
    key: 'it.subscriptions.kinds',
    labelAr: 'أنواع الاشتراكات التقنية',
    group: 'it',
    schema: itSubscriptionKindsSchema,
    default: DEFAULT_IT_SUBSCRIPTION_KINDS,
    provisional: true,
  }),
  'it.subscriptions.renewalAlertDays': def({
    key: 'it.subscriptions.renewalAlertDays',
    labelAr: 'التنبيه قبل تجديد الاشتراك (أيام)',
    descriptionAr: 'فارغ حتى يحدده المالك (DECISIONS §32 Q21)',
    group: 'it',
    schema: itAlertDaysSchema,
    default: null as number | null,
    provisional: true,
  }),
  // ---- IT it3 [IT §7.4, §7.5, §7.6; DECISIONS §32 Q17–Q19, Q22–Q24] — the renewal days ship empty.
  'it.contracts.services': def({
    key: 'it.contracts.services',
    labelAr: 'خدمات العقود التقنية',
    descriptionAr: 'استضافة، تطوير، صيانة (IT §7.4) وإنترنت لعقود الفروع (IT §7.6)؛ قائمة مؤقتة حتى اعتماد المالك',
    group: 'it',
    schema: itCodeListSchema,
    default: DEFAULT_IT_CONTRACT_SERVICES,
    provisional: true,
  }),
  'it.contracts.renewalAlertDays': def({
    key: 'it.contracts.renewalAlertDays',
    labelAr: '«يحتاج تجديد» قبل انتهاء العقد (أيام)',
    descriptionAr: 'فارغ حتى يحدده المالك؛ العقد «ساري» حتى تاريخ انتهائه ما لم يعلّمه مدير التقنية (DECISIONS §32 Q18)',
    group: 'it',
    schema: itAlertDaysSchema,
    default: null as number | null,
    provisional: true,
  }),
  'it.systems.kinds': def({
    key: 'it.systems.kinds',
    labelAr: 'أنواع الأنظمة والخدمات التقنية',
    group: 'it',
    schema: itCodeListSchema,
    default: DEFAULT_IT_SYSTEM_KINDS,
    provisional: true,
  }),
  'it.outages.kinds': def({
    key: 'it.outages.kinds',
    labelAr: 'أنواع الأعطال والانقطاعات',
    group: 'it',
    schema: itCodeListSchema,
    default: DEFAULT_IT_OUTAGE_KINDS,
    provisional: true,
  }),
  'it.infra.camerasOwnedByIt': def({
    key: 'it.infra.camerasOwnedByIt',
    labelAr: 'الكاميرات وأنظمة المراقبة ضمن مسؤولية التقنية',
    descriptionAr: '«إن كانت ضمن مسؤولية التقنية» (IT §7.6)؛ مفعّل مؤقتاً حتى اعتماد المالك (DECISIONS §32 Q23)',
    group: 'it',
    schema: z.boolean(),
    default: true as boolean,
    provisional: true,
  }),
  // it5 [IT §7.5; DECISIONS §32 Q26–Q27] — empty: no backup is «فائت» and no review is due on an empty rule.
  'it.backups.expectedEveryDays': def({
    key: 'it.backups.expectedEveryDays',
    labelAr: 'تكرار النسخ الاحتياطي المتوقع لكل نظام (أيام)',
    descriptionAr: 'لكل نظام: عدد الأيام التي يُتوقع خلالها نسخة ناجحة؛ فارغ حتى يحدده المالك ولا تُعد نسخة «فائتة» على قاعدة فارغة (DECISIONS §32 Q26)',
    group: 'it',
    schema: itBackupFrequencySchema,
    default: {} as ItBackupFrequency,
    provisional: true,
  }),
  'it.accessReviews.everyDays': def({
    key: 'it.accessReviews.everyDays',
    labelAr: 'تكرار مراجعة الصلاحيات (أيام)',
    descriptionAr: 'فارغ حتى يحدده المالك؛ لا تُعد مراجعة مستحقة على قاعدة فارغة (DECISIONS §32 Q27)',
    group: 'it',
    schema: itAlertDaysSchema,
    default: null as number | null,
    provisional: true,
  }),
  // Legal l1 [LEG; DECISIONS §33]: edited by the legal manager from «إعدادات الشؤون القانونية» only; every owner value empty.
  'legal.representativeEmails': def({
    key: 'legal.representativeEmails',
    labelAr: 'البريد الإلكتروني للممثل القانوني',
    // DECISIONS §33 c. The help text users read carries no internal reference (owner's walk 2026-12-07, point 2).
    descriptionAr: 'تُرسل إليه الطلبات القانونية، ولا يُقبل رد إلا من عنوان في هذه القائمة؛ فارغ حتى يحدده المالك ولا يُرسل بريد على قائمة فارغة',
    group: 'legal',
    schema: legalEmailListSchema,
    default: [] as string[],
    provisional: true,
  }),
  'legal.mailboxAddress': def({
    key: 'legal.mailboxAddress',
    labelAr: 'بريد الشؤون القانونية الذي تُرسل منه الطلبات',
    // DECISIONS §33 c: the email system is an open decision (CLAUDE.md «Legal Affairs email provider»).
    descriptionAr: 'عنوان المرسل في بريد الطلبات، وإليه تصل الردود؛ يحدده نظام البريد الذي تختاره التقنية ولم يُختر بعد',
    group: 'legal',
    schema: legalMailboxAddressSchema,
    default: '' as string,
    provisional: true,
  }),
  'legal.senderDepartmentCodes': def({
    key: 'legal.senderDepartmentCodes',
    labelAr: 'الإدارات التي ترسل طلبات قانونية',
    // DECISIONS §33 Q5: stored as department codes, chosen from the org chart's departments by their Arabic names.
    descriptionAr: 'الإدارات التي يرسل موظفوها طلبات قانونية؛ في وثيقة الشؤون القانونية: الحوكمة وتطوير الأعمال والمالية والموارد البشرية',
    group: 'legal',
    schema: legalDepartmentCodesSchema,
    default: [...DEFAULT_LEGAL_SENDER_DEPARTMENT_CODES] as string[],
    provisional: true,
  }),
  'legal.noReplyAlertDays': def({
    key: 'legal.noReplyAlertDays',
    labelAr: 'تنبيه الطلب القانوني بلا رد (أيام عمل حسب الأولوية)',
    // DECISIONS §33 Q20.
    descriptionAr: 'فارغ حتى يحدده المالك؛ لا يُنبَّه على طلب بقاعدة فارغة',
    group: 'legal',
    schema: legalNoReplyDaysSchema,
    default: {} as LegalNoReplyDays,
    provisional: true,
  }),
  'legal.maxAttachmentMb': def({
    key: 'legal.maxAttachmentMb',
    labelAr: 'الحد الأعلى لحجم مرفق الطلب القانوني (ميغابايت)',
    // DECISIONS §33 Q21.
    descriptionAr: 'فارغ حتى يحدده المالك، وعندها يسري حد المنصة فقط',
    group: 'legal',
    schema: legalMaxAttachmentMbSchema,
    default: null as number | null,
    provisional: true,
  }),
  // Governance g1 [GOV §1.9; DECISIONS §34 Q8, Q27]: edited by the Governance manager from «إعدادات الحوكمة والرقابة» only.
  'gov.reminderBusinessDays': def({
    key: 'gov.reminderBusinessDays',
    labelAr: 'التنبيه قبل موعد تسليم المهمة (أيام عمل)',
    // The owner's value: «(يومين عمل)» [GOV §1.9].
    descriptionAr: 'يُنبَّه الموظف المسؤول مرة واحدة حين يبقى على موعد التسليم هذا العدد من أيام العمل أو أقل (تُستثنى الجمعة والسبت والإجازات الرسمية)',
    group: 'governance',
    schema: govBusinessDaysSchema,
    default: 2 as number,
  }),
  'gov.overdueRepeatBusinessDays': def({
    key: 'gov.overdueRepeatBusinessDays',
    labelAr: 'تكرار تنبيه تجاوز موعد التسليم (أيام عمل)',
    descriptionAr: 'فارغ حتى يحدده المالك: يُرسل تنبيه التجاوز مرة واحدة؛ وإن حُدد تكرر كل هذا العدد من أيام العمل ما دامت المهمة مفتوحة',
    group: 'governance',
    schema: govOptBusinessDaysSchema,
    default: null as number | null,
    provisional: true,
  }),
  // Business Development b4 [BD §1.7; DECISIONS §35 Q23, Q24, Q38; golden rule 10]: the lists BD's records use, edited by the
  // BD manager from «إعدادات تطوير الأعمال» only.
  'bd.improvementKinds': def({
    key: 'bd.improvementKinds',
    labelAr: 'أنواع فرص التطوير',
    descriptionAr: 'الأنواع التي تُختار لفرصة التطوير؛ «خدمة جديدة» (new_service) يُحتسب في مؤشر «عدد الخدمات المستحدثة»',
    group: 'business_development',
    schema: bdListSchema,
    default: DEFAULT_BD_IMPROVEMENT_KINDS as { code: string; labelAr: string }[],
  }),
  'bd.riskLevels': def({
    key: 'bd.riskLevels',
    labelAr: 'مستويات الاحتمالية والأثر للمخاطر والتحديات',
    descriptionAr: 'المستويات التي تُختار لاحتمالية الخطر وأثره؛ لا توجد درجة حدّية مسبقة',
    group: 'business_development',
    schema: bdListSchema,
    default: DEFAULT_BD_RISK_LEVELS as { code: string; labelAr: string }[],
  }),
  // Business Development b6 [BD §5, §6; DECISIONS §35 Q27–Q34]: the owner's thresholds — empty until given; an empty one never alerts.
  'bd.alert.costRiseBp': def({
    key: 'bd.alert.costRiseBp',
    labelAr: 'تنبيه ارتفاع التكاليف (٪ زيادة المصروفات المعتمدة عن الشهر السابق)',
    descriptionAr: 'بالنقاط الأساسية (10000 = 100٪)؛ فارغ حتى يحدده المالك: القاعدة لا تنبّه',
    group: 'business_development',
    schema: bdOptBpSchema,
    default: null as number | null,
    provisional: true,
  }),
  'bd.alert.marginMinBp': def({
    key: 'bd.alert.marginMinBp',
    labelAr: 'تنبيه انخفاض الربحية (أدنى هامش ربح ٪)',
    descriptionAr: 'الهامش = (الإيرادات المعتمدة − المصروفات المعتمدة) ÷ الإيرادات المعتمدة للشهر المنتهي؛ فارغ = لا تنبيه',
    group: 'business_development',
    schema: bdOptBpSchema,
    default: null as number | null,
    provisional: true,
  }),
  'bd.alert.opsErrorsMax': def({
    key: 'bd.alert.opsErrorsMax',
    labelAr: 'تنبيه ارتفاع الأخطاء التشغيلية (أعلى عدد في الشهر)',
    descriptionAr: 'الزيارات «لم تتم» وطلبات التشغيل المتأخرة والمرفوضة وشكاوى خدمة العملاء المحالة للتشغيل في الشهر المنتهي؛ فارغ = لا تنبيه',
    group: 'business_development',
    schema: bdOptCountSchema,
    default: null as number | null,
    provisional: true,
  }),
  'bd.alert.conversionMinBp': def({
    key: 'bd.alert.conversionMinBp',
    labelAr: 'تنبيه انخفاض معدل تحويل العملاء (أدنى ٪)',
    descriptionAr: 'العملاء المحتملون من التسويق الذين تحولوا إلى عملاء ÷ المستلمين في الشهر المنتهي؛ فارغ = لا تنبيه',
    group: 'business_development',
    schema: bdOptBpSchema,
    default: null as number | null,
    provisional: true,
  }),
  'bd.alert.onTimeMinBp': def({
    key: 'bd.alert.onTimeMinBp',
    labelAr: 'تنبيه انخفاض إنجاز المهام في موعدها (أدنى ٪ لكل إدارة)',
    descriptionAr: 'مهام المنصة المنجزة في موعدها ÷ المهام المستحقة في الشهر المنتهي لكل إدارة؛ فارغ = لا تنبيه',
    group: 'business_development',
    schema: bdOptBpSchema,
    default: null as number | null,
    provisional: true,
  }),
  'bd.alert.attendanceMaxBp': def({
    key: 'bd.alert.attendanceMaxBp',
    labelAr: 'تنبيه مخالفات الحضور (أعلى ٪ لكل إدارة)',
    descriptionAr: '(التأخر والغياب ونقص البصمة) ÷ أيام الحضور المحتسبة في الشهر المنتهي لكل إدارة؛ فارغ = لا تنبيه',
    group: 'business_development',
    schema: bdOptBpSchema,
    default: null as number | null,
    provisional: true,
  }),
  'bd.alert.initiativeGraceDays': def({
    key: 'bd.alert.initiativeGraceDays',
    labelAr: 'تنبيه تأخر المبادرات (أيام سماح بعد تاريخ الزيارة)',
    descriptionAr: 'فارغ = يُنبَّه من أول يوم تأخر بعد تاريخ الزيارة ما لم تُنجز المبادرة',
    group: 'business_development',
    schema: bdOptDaysSchema,
    default: null as number | null,
    provisional: true,
  }),
  'bd.alert.complaintsRiseBp': def({
    key: 'bd.alert.complaintsRiseBp',
    labelAr: 'تنبيه ارتفاع الشكاوى (٪ زيادة عن الشهر السابق)',
    descriptionAr: 'محادثات خدمة العملاء من نوع «شكوى»؛ فارغ = لا تنبيه',
    group: 'business_development',
    schema: bdOptBpSchema,
    default: null as number | null,
    provisional: true,
  }),
  'bd.alert.supplyCostRiseBp': def({
    key: 'bd.alert.supplyCostRiseBp',
    labelAr: 'تنبيه ارتفاع تكلفة التوريد (٪ زيادة عن الشهر السابق)',
    descriptionAr: 'فواتير الموردين المعتمدة من المالية؛ فارغ = لا تنبيه',
    group: 'business_development',
    schema: bdOptBpSchema,
    default: null as number | null,
    provisional: true,
  }),
  'bd.kpi.newRevenueMonths': def({
    key: 'bd.kpi.newRevenueMonths',
    labelAr: 'مدة احتساب إيرادات الفرص الجديدة (أشهر بعد الإحالة)',
    descriptionAr: 'فارغ = بلا حد زمني',
    group: 'business_development',
    schema: bdOptMonthsSchema,
    default: null as number | null,
    provisional: true,
  }),
  // Governance g4 [GOV §1.6; DECISIONS §34 Q19]: empty — a running period never alerts until the owner sets it.
  'gov.lowPerformancePaceBp': def({
    key: 'gov.lowPerformancePaceBp',
    labelAr: 'تنبيه انخفاض الأداء أثناء الفترة (٪ من المتوقع حتى اليوم)',
    descriptionAr: 'فارغ حتى يحدده المالك: يُنبَّه عند انتهاء الفترة دون المستهدف فقط؛ وإن حُدد نُبِّه أثناء الفترة مرة واحدة حين يقل الفعلي عن هذه النسبة من المتوقع حتى اليوم',
    group: 'governance',
    schema: govOptPaceBpSchema,
    default: null as number | null,
    provisional: true,
  }),
  'general.organizationNameAr': def({
    key: 'general.organizationNameAr',
    labelAr: 'اسم الجهة',
    group: 'general',
    schema: z.string().min(1),
    default: 'جمعية عيني لإعادة التدوير التعاونية',
  }),
} as const;

export type SettingKey = keyof typeof SETTING_DEFINITIONS;
export type SettingValue<K extends SettingKey> = (typeof SETTING_DEFINITIONS)[K]['default'];
export const SETTING_KEYS = Object.keys(SETTING_DEFINITIONS) as SettingKey[];
