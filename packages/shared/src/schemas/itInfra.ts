import { z } from 'zod';
import { normalizeArabic } from '../arabic';
import { objectIdSchema, partialAr, dateTimeAr } from './common';
import { itLocationSchema } from './itAssets';
import { itCode, itDay, itHalalas, itId, itNeed, itOptText, itText } from './it';

/**
 * IT it3 — «الموردون والعقود التقنية» [IT §7.4], «الأنظمة والمنصات» [IT §7.5] and «الشبكات والبنية التحتية» with
 * «الأعطال والانقطاعات» [IT §7.6] (docs/IT_PLAN.md §3.6–§3.8, §8; DECISIONS §32 Q17–Q20, Q22–Q24). The vendor is a
 * supplier party of the one party master (FIN §8, PRC §3); values are agreed figures, spending goes through Finance.
 */

const day = itDay();
/** A required time with its words («وقت انتهاء العطل مطلوب»). */
const atOf = (message = 'الوقت مطلوب') => z.string(itNeed(message)).apply(dateTimeAr, 'الوقت غير صالح');
const at = atOf();
const text = itOptText;
const ids = (max: number, label: string) => z.array(objectIdSchema, itNeed(`${label} قائمة`)).max(max, `${label}: ${max} على الأكثر`).default([]);

/** A coded list the IT manager edits (services, system kinds, outage kinds) — the code stays when the label changes. */
export const itCodeItemSchema = z
  .object({
    code: itCode(),
    labelAr: z.string(itNeed('الاسم مطلوب')).trim().min(2, 'الاسم حرفان على الأقل').max(60, 'الاسم لا يتجاوز 60 حرفاً'),
    active: z.boolean(itNeed('حدّد إن كان العنصر مفعّلاً')).default(true),
  })
  .strict();
export type ItCodeItem = z.infer<typeof itCodeItemSchema>;
export const itCodeListSchema = z
  .array(itCodeItemSchema, itNeed('القائمة مطلوبة'))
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
/**
 * NUM2 — the vendor contract in the coding policy [POL-ADM-001; DECISIONS §47 «NUM2: التقنية»]. The contract takes an
 * official code `CTR-XXX-YYYY-NNN` from the coding core when it is recorded (it has no draft), in the classification its
 * author chose among the registry's `CTR-*`, else the default by its service. The code itself is never made here.
 */
export const IT_CODING_DOCUMENT_TYPES = { contract: 'it.contract' } as const;
/** The contract's classifications are the registry's `CTR-*` (the policy's eleven, and any added from «الترميز»). */
export const IT_CONTRACT_CODE_TYPE = 'CTR';
/** «العقود — توريد»: a supplier's contract (hosting, development, internet, any service the IT manager adds). */
export const IT_CONTRACT_DEFAULT_CLASSIFICATION = 'CTR-SUP';
export const IT_CONTRACT_MAINTENANCE_CLASSIFICATION = 'CTR-MNT';
export const IT_CONTRACT_TRANSPORT_CLASSIFICATION = 'CTR-TRN';
/**
 * The classification a contract takes when its author leaves the choice, from its service (the owner's ruling,
 * «مؤقت حتى اعتماد المالك»): «صيانة» → `CTR-MNT`, transport → `CTR-TRN`, anything else → `CTR-SUP`. The service list is
 * the IT manager's, so its code and its name are both read (normalized like search).
 */
export function defaultItContractClassification(service?: { code?: string | null; labelAr?: string | null } | null): string {
  const code = service?.code ?? '';
  const words = normalizeArabic(service?.labelAr ?? '').split(/\s+/);
  if (code === 'maintenance' || words.some((w) => w.includes('صيانه'))) return IT_CONTRACT_MAINTENANCE_CLASSIFICATION;
  if (code === 'transport' || words.some((w) => /^و?(?:ب|ل|لل)?(?:ال)?نقل$/.test(w))) return IT_CONTRACT_TRANSPORT_CLASSIFICATION;
  return IT_CONTRACT_DEFAULT_CLASSIFICATION;
}
/** A contract classification as the form sends it: `CTR-XXX` — the registry decides whether it is known and active. */
export const itContractClassificationSchema = z
  .string(itNeed('تصنيف العقد غير صالح'))
  .trim()
  .toUpperCase()
  .regex(/^CTR-[A-Z]{3}$/, 'تصنيف العقد من تصنيفات العقود CTR في «سجل الترميز»');

/** «حالة العقد: ساري، منتهي، يحتاج تجديد» [IT §7.4], verbatim — computed, never typed (Q18). */
export const IT_CONTRACT_STATES = ['active', 'expired', 'needs_renewal'] as const;
export type ItContractState = (typeof IT_CONTRACT_STATES)[number];
export const IT_CONTRACT_STATE_AR: Record<ItContractState, string> = { active: 'ساري', expired: 'منتهي', needs_renewal: 'يحتاج تجديد' };

/** «مسؤول التواصل / ممثل الشركة» — a snapshot on the contract, the party keeps its own data (Q17). */
export const itContractContactSchema = z
  .object({
    name: itText('اسم مسؤول التواصل مطلوب', 2, 120, 'الاسم لا يتجاوز 120 حرفاً'),
    jobTitle: text(120, 'الصفة').optional(),
    phone: z.string(itNeed('رقم الجوال نص')).trim().regex(/^[0-9+\s-]{7,20}$/, 'رقم الجوال أرقام فقط').optional().or(z.literal('')),
    email: z.string(itNeed('البريد الإلكتروني نص')).trim().email('البريد الإلكتروني غير صالح').max(160, 'البريد الإلكتروني لا يتجاوز 160 حرفاً').optional().or(z.literal('')),
  }, itNeed('بيانات مسؤول التواصل مطلوبة'))
  .strict();

const contractBase = {
  serviceCode: itText('الخدمة مطلوبة', 1, 40, 'الخدمة غير معروفة'),
  titleAr: itText('وصف العقد مطلوب', 3, 200, 'الوصف لا يتجاوز 200 حرف'),
  contact: itContractContactSchema,
  /** «قيمة العقد / التكلفة» — the agreed value, information only (golden rule 5). */
  valueHalalas: itHalalas('قيمة العقد مطلوبة'),
  startDate: itDay('تاريخ البداية مطلوب'),
  endDate: itDay('تاريخ الانتهاء مطلوب'),
  /** «مدة الاستجابة / حسب الاتفاق» (Q19): the words of the agreement, and the hours when it names them. */
  responseTimeText: text(300, 'مدة الاستجابة').default(''),
  responseHours: z.number(itNeed('الساعات رقم')).int('الساعات عدد صحيح').min(1, 'ساعة واحدة على الأقل').max(720, 'لا تتجاوز 720 ساعة').nullable().optional(),
  /** The branches and operating sites it covers (IT §7.6 «عقود الإنترنت والصيانة»). */
  locations: z.array(itLocationSchema, itNeed('المواقع قائمة')).max(50, 'خمسون موقعاً على الأكثر').default([]),
  attachmentIds: ids(20, 'المرفقات'),
  notes: text(2000, 'الملاحظات').optional(),
  /**
   * «تصنيف الترميز» (NUM2): empty → the default by the service. Fixed once the code is issued, at the contract's
   * recording (409 on a change). No official code is ever accepted from a form (the schema is strict).
   */
  codeClassification: itContractClassificationSchema.optional(),
};
export const itContractInputSchema = z
  .object({
    /** «اسم المورد / الشركة»: a supplier of the party master — a proposed name is refused (Q17). */
    partyId: itId('اختر المورد'),
    ...contractBase,
  })
  .strict()
  .refine((c) => c.startDate <= c.endDate, { message: 'تاريخ الانتهاء بعد تاريخ البداية', path: ['endDate'] });
export type ItContractInput = z.infer<typeof itContractInputSchema>;
export const itContractUpdateSchema = z
  .object(contractBase)
  .apply(partialAr)
  .strict()
  .refine((c) => !c.startDate || !c.endDate || c.startDate <= c.endDate, { message: 'تاريخ الانتهاء بعد تاريخ البداية', path: ['endDate'] });
export type ItContractUpdateInput = z.infer<typeof itContractUpdateSchema>;
/** A renewal is a new contract linked to the old one, which is never edited (Q18). */
export const itContractRenewSchema = z
  .object({
    startDate: itDay('تاريخ البداية مطلوب'),
    endDate: itDay('تاريخ الانتهاء مطلوب'),
    valueHalalas: itHalalas('قيمة العقد مطلوبة'),
    responseTimeText: text(300, 'مدة الاستجابة').optional(),
    responseHours: z.number(itNeed('الساعات رقم')).int('الساعات عدد صحيح').min(1, 'ساعة واحدة على الأقل').max(720, 'لا تتجاوز 720 ساعة').nullable().optional(),
    attachmentIds: ids(20, 'المرفقات'),
    notes: text(2000, 'الملاحظات').optional(),
    /** NUM2: the new contract's classification — empty → the previous contract's. */
    codeClassification: itContractClassificationSchema.optional(),
  })
  .strict()
  .refine((c) => c.startDate <= c.endDate, { message: 'تاريخ الانتهاء بعد تاريخ البداية', path: ['endDate'] });
export type ItContractRenewInput = z.infer<typeof itContractRenewSchema>;
/** «يحتاج تجديد» marked by the IT manager (Q18), or the mark taken off — with the reason. */
export const itContractMarkSchema = z
  .object({ needsRenewal: z.boolean(itNeed('حدّد: يحتاج تجديداً أم لا')), reason: itText('اذكر السبب', 3, 500, 'السبب لا يتجاوز 500 حرف') })
  .strict();
/** «تقييم المورد / جودة الخدمة والالتزام» (Q20): append-only, 1–5 each; no score, ranking or block. */
const stars = (label: string) => z.number(itNeed(`${label} مطلوب`, `${label} رقم`)).int(`${label} عدد صحيح`).min(1, `${label} من 1 إلى 5`).max(5, `${label} من 1 إلى 5`);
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
    nameAr: itText('اسم النظام مطلوب', 2, 120, 'الاسم لا يتجاوز 120 حرفاً'),
    kindCode: itText('نوع النظام مطلوب', 1, 40, 'نوع النظام غير معروف'),
    /** The IT member who looks after it. */
    ownerUserId: itId('المسؤول غير صالح').nullable().optional(),
    contractId: itId('العقد غير صالح').nullable().optional(),
    /** Where it is hosted, in general terms — no address, account or password (plan §8). */
    hosting: text(200, 'الاستضافة').optional(),
    hostAssetId: itId('الجهاز المستضيف غير صالح').nullable().optional(),
    locations: z.array(itLocationSchema, itNeed('المواقع قائمة')).max(50, 'خمسون موقعاً على الأكثر').default([]),
    version: text(60, 'الإصدار').optional(),
    critical: z.boolean(itNeed('حدّد إن كان النظام حرجاً')).default(false),
    notes: text(2000, 'الملاحظات').optional(),
  })
  .strict();
export type ItSystemInput = z.infer<typeof itSystemInputSchema>;
export const itSystemUpdateSchema = itSystemInputSchema.apply(partialAr).strict();
/** «التحديثات»: append-only; the system's version is the last update's. */
export const itSystemReleaseSchema = z
  .object({
    day: itDay('تاريخ التحديث مطلوب'),
    version: text(60, 'الإصدار').optional(),
    description: itText('وصف التحديث مطلوب', 3, 2000, 'الوصف لا يتجاوز 2000 حرف'),
    plannedDowntimeMinutes: z.number(itNeed('الدقائق رقم')).int('الدقائق عدد صحيح').min(0, 'الدقائق لا تكون سالبة').max(10_080, 'لا تتجاوز أسبوعاً').nullable().optional(),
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
    kindCode: itText('نوع العطل مطلوب', 1, 40, 'نوع العطل غير معروف'),
    title: itText('وصف العطل مطلوب', 3, 200, 'الوصف لا يتجاوز 200 حرف'),
    systemIds: ids(20, 'الأنظمة'),
    assetIds: ids(50, 'الأجهزة'),
    location: itLocationSchema.nullable().optional(),
    startedAt: atOf('وقت بدء العطل مطلوب'),
    details: text(2000, 'التفاصيل').optional(),
    /** The vendor contract called, and when (Q19). */
    contractId: itId('العقد غير صالح').nullable().optional(),
    vendorCalledAt: at.nullable().optional(),
  })
  .strict()
  .refine((o) => o.systemIds.length || o.assetIds.length || o.location, { message: 'حدّد ما تأثر: نظاماً أو جهازاً أو موقعاً', path: ['systemIds'] });
export type ItOutageInput = z.infer<typeof itOutageInputSchema>;
/** An update on an open outage: a note, and the vendor's call and answer (append-only). */
export const itOutageNoteSchema = z
  .object({
    note: itText('اكتب ما جرى', 3, 2000, 'الملاحظة لا تتجاوز 2000 حرف'),
    contractId: itId('العقد غير صالح').nullable().optional(),
    vendorCalledAt: at.nullable().optional(),
    vendorAnsweredAt: at.nullable().optional(),
  })
  .strict();
export type ItOutageNoteInput = z.infer<typeof itOutageNoteSchema>;
/** Ending an outage needs its end time and its cause (plan §4.3). */
export const itOutageEndSchema = z
  .object({
    endedAt: atOf('وقت انتهاء العطل مطلوب'),
    cause: itText('سبب العطل مطلوب لإنهائه', 3, 1000, 'السبب لا يتجاوز 1000 حرف'),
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
