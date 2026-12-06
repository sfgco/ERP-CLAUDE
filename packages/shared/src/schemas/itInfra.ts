import { z } from 'zod';
import { objectIdSchema } from './common';
import { itLocationSchema } from './itAssets';

/**
 * IT it3 — «الموردون والعقود التقنية» [IT §7.4], «الأنظمة والمنصات» [IT §7.5] and «الشبكات والبنية التحتية» with
 * «الأعطال والانقطاعات» [IT §7.6] (docs/IT_PLAN.md §3.6–§3.8, §8; DECISIONS §32 Q17–Q20, Q22–Q24). The vendor is a
 * supplier party of the one party master (FIN §8, PRC §3); values are agreed figures, spending goes through Finance.
 */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'التاريخ بصيغة سنة-شهر-يوم');
const at = z.string().datetime({ offset: true, message: 'الوقت غير صالح' });
const halalas = z.number({ invalid_type_error: 'المبلغ رقم' }).int('المبلغ بالهللات عدد صحيح').min(0, 'المبلغ لا يكون سالباً').max(10_000_000_000, 'المبلغ أكبر من المسموح');
const text = (max: number, label: string) => z.string().trim().max(max, `${label} لا يتجاوز ${max} حرف`);
const ids = (max: number, label: string) => z.array(objectIdSchema).max(max, `${label}: ${max} على الأكثر`).default([]);

/** A coded list the IT manager edits (services, system kinds, outage kinds) — the code stays when the label changes. */
export const itCodeItemSchema = z
  .object({
    code: z.string().trim().regex(/^[a-z0-9_]{2,40}$/, 'الرمز حروف إنجليزية صغيرة وأرقام وشرطة سفلية'),
    labelAr: z.string().trim().min(2, 'الاسم حرفان على الأقل').max(60, 'الاسم لا يتجاوز 60 حرفاً'),
    active: z.boolean().default(true),
  })
  .strict();
export type ItCodeItem = z.infer<typeof itCodeItemSchema>;
export const itCodeListSchema = z
  .array(itCodeItemSchema)
  .min(1, 'عنصر واحد على الأقل')
  .max(40, 'أربعون عنصراً على الأكثر')
  .refine((xs) => new Set(xs.map((x) => x.code)).size === xs.length, 'رمز مكرر في القائمة');

// ---- «الموردون والعقود التقنية» [IT §7.4] -------------------------------------------------------------------
/** «الخدمة: استضافة، تطوير، صيانة» plus «إنترنت» for the internet contracts of IT §7.6 (Q17) — editable. */
export const DEFAULT_IT_CONTRACT_SERVICES: ItCodeItem[] = [
  { code: 'hosting', labelAr: 'استضافة', active: true },
  { code: 'development', labelAr: 'تطوير', active: true },
  { code: 'maintenance', labelAr: 'صيانة', active: true },
  { code: 'internet', labelAr: 'إنترنت', active: true },
];
/** «حالة العقد: ساري، منتهي، يحتاج تجديد» [IT §7.4], verbatim — computed, never typed (Q18). */
export const IT_CONTRACT_STATES = ['active', 'expired', 'needs_renewal'] as const;
export type ItContractState = (typeof IT_CONTRACT_STATES)[number];
export const IT_CONTRACT_STATE_AR: Record<ItContractState, string> = { active: 'ساري', expired: 'منتهي', needs_renewal: 'يحتاج تجديد' };

/** «مسؤول التواصل / ممثل الشركة» — a snapshot on the contract, the party keeps its own data (Q17). */
export const itContractContactSchema = z
  .object({
    name: z.string().trim().min(2, 'اسم مسؤول التواصل مطلوب').max(120, 'الاسم لا يتجاوز 120 حرفاً'),
    jobTitle: text(120, 'الصفة').optional(),
    phone: z.string().trim().regex(/^[0-9+\s-]{7,20}$/, 'رقم الجوال أرقام فقط').optional().or(z.literal('')),
    email: z.string().trim().email('البريد الإلكتروني غير صالح').max(160).optional().or(z.literal('')),
  })
  .strict();

const contractBase = {
  serviceCode: z.string().trim().min(1, 'الخدمة مطلوبة').max(40),
  titleAr: z.string().trim().min(3, 'وصف العقد مطلوب').max(200, 'الوصف لا يتجاوز 200 حرف'),
  contact: itContractContactSchema,
  /** «قيمة العقد / التكلفة» — the agreed value, information only (golden rule 5). */
  valueHalalas: halalas,
  startDate: day,
  endDate: day,
  /** «مدة الاستجابة / حسب الاتفاق» (Q19): the words of the agreement, and the hours when it names them. */
  responseTimeText: text(300, 'مدة الاستجابة').default(''),
  responseHours: z.number({ invalid_type_error: 'الساعات رقم' }).int('الساعات عدد صحيح').min(1, 'ساعة واحدة على الأقل').max(720, 'لا تتجاوز 720 ساعة').nullable().optional(),
  /** The branches and operating sites it covers (IT §7.6 «عقود الإنترنت والصيانة»). */
  locations: z.array(itLocationSchema).max(50, 'خمسون موقعاً على الأكثر').default([]),
  attachmentIds: ids(20, 'المرفقات'),
  notes: text(2000, 'الملاحظات').optional(),
};
export const itContractInputSchema = z
  .object({
    /** «اسم المورد / الشركة»: a supplier of the party master — a proposed name is refused (Q17). */
    partyId: objectIdSchema,
    ...contractBase,
  })
  .strict()
  .refine((c) => c.startDate <= c.endDate, { message: 'تاريخ الانتهاء بعد تاريخ البداية', path: ['endDate'] });
export type ItContractInput = z.infer<typeof itContractInputSchema>;
export const itContractUpdateSchema = z
  .object(contractBase)
  .partial()
  .strict()
  .refine((c) => !c.startDate || !c.endDate || c.startDate <= c.endDate, { message: 'تاريخ الانتهاء بعد تاريخ البداية', path: ['endDate'] });
export type ItContractUpdateInput = z.infer<typeof itContractUpdateSchema>;
/** A renewal is a new contract linked to the old one, which is never edited (Q18). */
export const itContractRenewSchema = z
  .object({
    startDate: day,
    endDate: day,
    valueHalalas: halalas,
    responseTimeText: text(300, 'مدة الاستجابة').optional(),
    responseHours: z.number().int().min(1).max(720).nullable().optional(),
    attachmentIds: ids(20, 'المرفقات'),
    notes: text(2000, 'الملاحظات').optional(),
  })
  .strict()
  .refine((c) => c.startDate <= c.endDate, { message: 'تاريخ الانتهاء بعد تاريخ البداية', path: ['endDate'] });
export type ItContractRenewInput = z.infer<typeof itContractRenewSchema>;
/** «يحتاج تجديد» marked by the IT manager (Q18), or the mark taken off — with the reason. */
export const itContractMarkSchema = z
  .object({ needsRenewal: z.boolean(), reason: z.string().trim().min(3, 'اذكر السبب').max(500, 'السبب لا يتجاوز 500 حرف') })
  .strict();
/** «تقييم المورد / جودة الخدمة والالتزام» (Q20): append-only, 1–5 each; no score, ranking or block. */
const stars = (label: string) => z.number({ invalid_type_error: `${label} رقم` }).int(`${label} عدد صحيح`).min(1, `${label} من 1 إلى 5`).max(5, `${label} من 1 إلى 5`);
export const itContractRatingSchema = z
  .object({ quality: stars('جودة الخدمة'), commitment: stars('الالتزام'), note: text(1000, 'الملاحظة').optional() })
  .strict();
export type ItContractRatingInput = z.infer<typeof itContractRatingSchema>;
export const itContractListQuerySchema = z.object({
  state: z.enum(IT_CONTRACT_STATES).optional(),
  serviceCode: z.string().trim().max(40).optional(),
  partyId: objectIdSchema.optional(),
  q: z.string().trim().max(100).optional(),
});

// ---- «الأنظمة والمنصات / الأنظمة الداخلية والتحديثات» [IT §7.5; Q22] -------------------------------------------
export const DEFAULT_IT_SYSTEM_KINDS: ItCodeItem[] = [
  { code: 'internal', labelAr: 'نظام داخلي', active: true },
  { code: 'platform', labelAr: 'منصة', active: true },
  { code: 'website', labelAr: 'موقع إلكتروني', active: true },
  { code: 'app', labelAr: 'تطبيق', active: true },
  { code: 'cloud', labelAr: 'خدمة سحابية', active: true },
  { code: 'hosting', labelAr: 'استضافة', active: true },
  { code: 'internet', labelAr: 'خط إنترنت', active: true },
];
/** The state of a system is computed from the outages open on it — never typed (Q22). */
export const IT_SYSTEM_STATE_AR = { up: 'يعمل', down: 'متوقف' } as const;
export const itSystemInputSchema = z
  .object({
    nameAr: z.string().trim().min(2, 'اسم النظام مطلوب').max(120, 'الاسم لا يتجاوز 120 حرفاً'),
    kindCode: z.string().trim().min(1, 'نوع النظام مطلوب').max(40),
    /** The IT member who looks after it. */
    ownerUserId: objectIdSchema.nullable().optional(),
    contractId: objectIdSchema.nullable().optional(),
    /** Where it is hosted, in general terms — no address, account or password (plan §8). */
    hosting: text(200, 'الاستضافة').optional(),
    hostAssetId: objectIdSchema.nullable().optional(),
    locations: z.array(itLocationSchema).max(50, 'خمسون موقعاً على الأكثر').default([]),
    version: text(60, 'الإصدار').optional(),
    critical: z.boolean().default(false),
    notes: text(2000, 'الملاحظات').optional(),
  })
  .strict();
export type ItSystemInput = z.infer<typeof itSystemInputSchema>;
export const itSystemUpdateSchema = itSystemInputSchema.partial().strict();
/** «التحديثات»: append-only; the system's version is the last update's. */
export const itSystemReleaseSchema = z
  .object({
    day,
    version: text(60, 'الإصدار').optional(),
    description: z.string().trim().min(3, 'وصف التحديث مطلوب').max(2000, 'الوصف لا يتجاوز 2000 حرف'),
    plannedDowntimeMinutes: z.number({ invalid_type_error: 'الدقائق رقم' }).int('الدقائق عدد صحيح').min(0).max(10_080, 'لا تتجاوز أسبوعاً').nullable().optional(),
  })
  .strict();
export type ItSystemReleaseInput = z.infer<typeof itSystemReleaseSchema>;

// ---- «الأعطال والانقطاعات» [IT §7.6; Q24] ----------------------------------------------------------------------
export const DEFAULT_IT_OUTAGE_KINDS: ItCodeItem[] = [
  { code: 'internet', labelAr: 'انقطاع إنترنت', active: true },
  { code: 'network', labelAr: 'عطل شبكة', active: true },
  { code: 'server', labelAr: 'توقف خادم', active: true },
  { code: 'system', labelAr: 'توقف نظام', active: true },
  { code: 'power', labelAr: 'انقطاع كهرباء', active: true },
  { code: 'other', labelAr: 'أخرى', active: true },
];
export const IT_OUTAGE_STATE_AR = { ongoing: 'مستمر', ended: 'انتهى' } as const;
export const itOutageInputSchema = z
  .object({
    kindCode: z.string().trim().min(1, 'نوع العطل مطلوب').max(40),
    title: z.string().trim().min(3, 'وصف العطل مطلوب').max(200, 'الوصف لا يتجاوز 200 حرف'),
    systemIds: ids(20, 'الأنظمة'),
    assetIds: ids(50, 'الأجهزة'),
    location: itLocationSchema.nullable().optional(),
    startedAt: at,
    details: text(2000, 'التفاصيل').optional(),
    /** The vendor contract called, and when (Q19). */
    contractId: objectIdSchema.nullable().optional(),
    vendorCalledAt: at.nullable().optional(),
  })
  .strict()
  .refine((o) => o.systemIds.length || o.assetIds.length || o.location, { message: 'حدّد ما تأثر: نظاماً أو جهازاً أو موقعاً', path: ['systemIds'] });
export type ItOutageInput = z.infer<typeof itOutageInputSchema>;
/** An update on an open outage: a note, and the vendor's call and answer (append-only). */
export const itOutageNoteSchema = z
  .object({
    note: z.string().trim().min(3, 'اكتب ما جرى').max(2000, 'الملاحظة لا تتجاوز 2000 حرف'),
    contractId: objectIdSchema.nullable().optional(),
    vendorCalledAt: at.nullable().optional(),
    vendorAnsweredAt: at.nullable().optional(),
  })
  .strict();
export type ItOutageNoteInput = z.infer<typeof itOutageNoteSchema>;
/** Ending an outage needs its end time and its cause (plan §4.3). */
export const itOutageEndSchema = z
  .object({
    endedAt: at,
    cause: z.string().trim().min(3, 'سبب العطل مطلوب لإنهائه').max(1000, 'السبب لا يتجاوز 1000 حرف'),
    actions: text(2000, 'الإجراءات المتخذة').optional(),
  })
  .strict();
export type ItOutageEndInput = z.infer<typeof itOutageEndSchema>;
export const itOutageListQuerySchema = z.object({
  state: z.enum(['ongoing', 'ended']).optional(),
  kindCode: z.string().trim().max(40).optional(),
  branchId: objectIdSchema.optional(),
  systemId: objectIdSchema.optional(),
  from: day.optional(),
  to: day.optional(),
});
