import { z } from 'zod';
import { objectIdSchema } from './common';

/**
 * IT it2 — «الأجهزة والأصول التقنية» and «الاشتراكات مع الميزانية على كل جهاز» [IT §7.3, closing note; docs/IT_PLAN.md
 * §3.2–§3.5; DECISIONS §32 Q11–Q16, Q21]. The device is IT's record; who holds it is HR's custody row (Q14).
 */

// ---- «الحالة: يعمل، يحتاج صيانة، تالف» [IT §7.3; Q12] -----------------------------------------------------------
export const IT_ASSET_STATUSES = ['working', 'needs_maintenance', 'damaged'] as const;
export type ItAssetStatus = (typeof IT_ASSET_STATUSES)[number];
export const IT_ASSET_STATUS_AR: Record<ItAssetStatus, string> = { working: 'يعمل', needs_maintenance: 'يحتاج صيانة', damaged: 'تالف' };

/** «نوع الجهاز: كمبيوتر، لابتوب، طابعة، شاشة» plus the network kinds of IT §7.6 — the IT manager edits the list. */
export const itAssetTypeSchema = z
  .object({
    code: z.string().trim().regex(/^[a-z0-9_]{2,40}$/, 'الرمز حروف إنجليزية صغيرة وأرقام وشرطة سفلية'),
    labelAr: z.string().trim().min(2, 'الاسم حرفان على الأقل').max(60, 'الاسم لا يتجاوز 60 حرفاً'),
    /** A network or infrastructure device, shown on the branch card (IT §7.6). */
    infra: z.boolean().default(false),
    active: z.boolean().default(true),
  })
  .strict();
export type ItAssetType = z.infer<typeof itAssetTypeSchema>;
export const itAssetTypesSchema = z
  .array(itAssetTypeSchema)
  .min(1, 'نوع واحد على الأقل')
  .max(40, 'أربعون نوعاً على الأكثر')
  .refine((xs) => new Set(xs.map((x) => x.code)).size === xs.length, 'رمز مكرر في القائمة');
export const DEFAULT_IT_ASSET_TYPES: ItAssetType[] = [
  { code: 'computer', labelAr: 'كمبيوتر', infra: false, active: true },
  { code: 'laptop', labelAr: 'لابتوب', infra: false, active: true },
  { code: 'printer', labelAr: 'طابعة', infra: false, active: true },
  { code: 'screen', labelAr: 'شاشة', infra: false, active: true },
  { code: 'router', labelAr: 'جهاز شبكة / راوتر', infra: true, active: true },
  { code: 'wifi', labelAr: 'نقطة اتصال Wi-Fi', infra: true, active: true },
  { code: 'camera', labelAr: 'كاميرا مراقبة', infra: true, active: true },
  { code: 'server', labelAr: 'خادم', infra: true, active: true },
];

/** Preventive maintenance every N days, per asset type (Q16) — empty until the owner gives the days. */
export const itPreventiveDaysSchema = z.record(
  z.string().regex(/^[a-z0-9_]{2,40}$/),
  z.number({ invalid_type_error: 'عدد الأيام رقم' }).int('عدد الأيام عدد صحيح').min(1, 'يوم واحد على الأقل').max(3650, 'لا يتجاوز عشر سنوات').nullable(),
);
export const itAlertDaysSchema = z.number({ invalid_type_error: 'عدد الأيام رقم' }).int('عدد الأيام عدد صحيح').min(1, 'يوم واحد على الأقل').max(365, 'لا يتجاوز سنة').nullable();

// ---- The device ----------------------------------------------------------------------------------------
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'التاريخ بصيغة سنة-شهر-يوم');
const halalas = z.number({ invalid_type_error: 'المبلغ رقم' }).int('المبلغ بالهللات عدد صحيح').min(0, 'المبلغ لا يكون سالباً').max(10_000_000_000, 'المبلغ أكبر من المسموح');
const text = (max: number, label: string) => z.string().trim().max(max, `${label} لا يتجاوز ${max} حرف`);
/** «الموقع / الفرع أو موقع التشغيل»: a branch, or one of its operating sites. */
export const itLocationSchema = z.object({ branchId: objectIdSchema, siteId: objectIdSchema.nullable().optional() }).strict();
export type ItLocation = z.infer<typeof itLocationSchema>;

export const itAssetInputSchema = z
  .object({
    /** An imported device keeps the tag already on it (Q11); otherwise the register gives `ITA-#####`. */
    tag: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9-]{1,30}$/, 'رقم الأصل حروف إنجليزية وأرقام وشرطة').optional(),
    typeCode: z.string().trim().min(1, 'نوع الجهاز مطلوب').max(40),
    brand: text(80, 'الشركة المصنعة').optional(),
    model: text(80, 'الطراز').optional(),
    serialNumber: z.string().trim().min(2, 'الرقم التسلسلي مطلوب').max(80, 'الرقم التسلسلي لا يتجاوز 80 حرفاً'),
    location: itLocationSchema.nullable().optional(),
    receivedAt: day,
    warrantyStart: day.nullable().optional(),
    warrantyEnd: day.nullable().optional(),
    /** «التكلفة المسجلة» typed by the IT manager when the device did not come through Procurement (Q15). */
    costHalalas: halalas.nullable().optional(),
    notes: text(2000, 'الملاحظات').optional(),
    attachmentIds: z.array(objectIdSchema).max(10, 'عشرة مرفقات على الأكثر').default([]),
  })
  .strict()
  .refine((a) => !a.warrantyStart || !a.warrantyEnd || a.warrantyStart <= a.warrantyEnd, { message: 'نهاية الضمان بعد بدايته', path: ['warrantyEnd'] });
export type ItAssetInput = z.infer<typeof itAssetInputSchema>;

/** What may be corrected on a device without a movement: description and warranty. Status, holder and place move only. */
export const itAssetUpdateSchema = z
  .object({
    brand: text(80, 'الشركة المصنعة').optional(),
    model: text(80, 'الطراز').optional(),
    warrantyStart: day.nullable().optional(),
    warrantyEnd: day.nullable().optional(),
    costHalalas: halalas.nullable().optional(),
    notes: text(2000, 'الملاحظات').optional(),
  })
  .strict()
  .refine((a) => !a.warrantyStart || !a.warrantyEnd || a.warrantyStart <= a.warrantyEnd, { message: 'نهاية الضمان بعد بدايته', path: ['warrantyEnd'] });
export type ItAssetUpdateInput = z.infer<typeof itAssetUpdateSchema>;

export const IT_MOVEMENT_KINDS = ['registered', 'assigned', 'returned', 'moved', 'status', 'retired'] as const;
export type ItMovementKind = (typeof IT_MOVEMENT_KINDS)[number];
export const IT_MOVEMENT_AR: Record<ItMovementKind, string> = {
  registered: 'تسجيل في السجل',
  assigned: 'تسليم لموظف',
  returned: 'استرداد من الموظف',
  moved: 'نقل إلى موقع',
  status: 'تغيير الحالة',
  retired: 'استبعاد',
};
/** One movement of a device (append-only) — the only way its holder, place or status change (Q12, Q14). */
export const itAssetMoveSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('assign'), employeeId: objectIdSchema, note: text(500, 'الملاحظة').optional() }).strict(),
  z.object({ kind: z.literal('return'), condition: text(200, 'الحالة عند الإرجاع').optional(), note: text(500, 'الملاحظة').optional() }).strict(),
  z.object({ kind: z.literal('move'), location: itLocationSchema, note: text(500, 'الملاحظة').optional() }).strict(),
  z.object({ kind: z.literal('status'), status: z.enum(IT_ASSET_STATUSES, { errorMap: () => ({ message: 'الحالة: يعمل، يحتاج صيانة، تالف' }) }), reason: z.string().trim().min(3, 'اذكر السبب').max(500, 'السبب لا يتجاوز 500 حرف') }).strict(),
  z.object({ kind: z.literal('retire'), reason: z.string().trim().min(3, 'اذكر سبب الاستبعاد').max(500, 'السبب لا يتجاوز 500 حرف') }).strict(),
]);
export type ItAssetMoveInput = z.infer<typeof itAssetMoveSchema>;

// ---- «سجل الصيانة السابقة» (append-only) ---------------------------------------------------------------------
export const IT_MAINTENANCE_KINDS = ['preventive', 'corrective'] as const;
export const IT_MAINTENANCE_AR: Record<(typeof IT_MAINTENANCE_KINDS)[number], string> = { preventive: 'وقائية', corrective: 'تصحيحية' };
export const itMaintenanceInputSchema = z
  .object({
    kind: z.enum(IT_MAINTENANCE_KINDS, { errorMap: () => ({ message: 'نوع الصيانة: وقائية أو تصحيحية' }) }),
    day,
    description: z.string().trim().min(3, 'وصف الصيانة مطلوب').max(2000, 'الوصف لا يتجاوز 2000 حرف'),
    /** Who did it: an IT member, or the vendor's name as the invoice states it. */
    byUserId: objectIdSchema.nullable().optional(),
    vendorName: text(120, 'اسم الجهة').optional(),
    /** The IT request it answered (the ticket's id). */
    ticketId: objectIdSchema.nullable().optional(),
    outcome: text(500, 'النتيجة').optional(),
    /** As the invoice states it — information; paid through Finance (golden rule 5). */
    costHalalas: halalas.nullable().optional(),
    /** A correction names the row it replaces; the old row stays. */
    supersedesId: objectIdSchema.nullable().optional(),
    attachmentIds: z.array(objectIdSchema).max(10, 'عشرة مرفقات على الأكثر').default([]),
  })
  .strict()
  .refine((m) => !!m.byUserId || !!m.vendorName?.trim(), { message: 'من نفّذ الصيانة: موظف التقنية أو اسم الجهة', path: ['byUserId'] });
export type ItMaintenanceInput = z.infer<typeof itMaintenanceInputSchema>;

// ---- Devices received through Procurement (Q13) -------------------------------------------------------------
export const itRegisterFromReceiptSchema = z
  .object({
    orderId: objectIdSchema,
    lineId: objectIdSchema,
    typeCode: z.string().trim().min(1, 'نوع الجهاز مطلوب').max(40),
    brand: text(80, 'الشركة المصنعة').optional(),
    model: text(80, 'الطراز').optional(),
    location: itLocationSchema.nullable().optional(),
    warrantyEnd: day.nullable().optional(),
    serialNumbers: z.array(z.string().trim().min(2, 'الرقم التسلسلي مطلوب').max(80, 'الرقم التسلسلي لا يتجاوز 80 حرفاً')).min(1, 'جهاز واحد على الأقل').max(200, 'مئتا جهاز على الأكثر'),
  })
  .strict();
export type ItRegisterFromReceiptInput = z.infer<typeof itRegisterFromReceiptSchema>;

// ---- Import (rows pasted from Excel) -----------------------------------------------------------------------
export const itAssetImportSchema = z
  .object({
    rows: z
      .array(
        z
          .object({
            tag: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9-]{1,30}$/, 'رقم الأصل حروف إنجليزية وأرقام وشرطة').optional(),
            typeCode: z.string().trim().min(1, 'نوع الجهاز مطلوب').max(40),
            serialNumber: z.string().trim().min(2, 'الرقم التسلسلي مطلوب').max(80),
            brand: text(80, 'الشركة المصنعة').optional(),
            model: text(80, 'الطراز').optional(),
            receivedAt: day,
            warrantyEnd: day.nullable().optional(),
            costHalalas: halalas.nullable().optional(),
          })
          .strict(),
      )
      .min(1, 'صف واحد على الأقل')
      .max(500, 'خمسمئة صف على الأكثر في المرة'),
  })
  .strict();
export type ItAssetImportInput = z.infer<typeof itAssetImportSchema>;

export const itAssetListQuerySchema = z.object({
  typeCode: z.string().trim().max(40).optional(),
  status: z.enum(IT_ASSET_STATUSES).optional(),
  branchId: objectIdSchema.optional(),
  holder: z.enum(['held', 'free']).optional(),
  employeeId: objectIdSchema.optional(),
  warranty: z.enum(['expired', 'soon', 'valid', 'none']).optional(),
  retired: z
    .union([z.boolean(), z.enum(['true', 'false', ''])])
    .optional()
    .transform((v) => v === true || v === 'true'),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(25),
});
export type ItAssetListQuery = z.infer<typeof itAssetListQuerySchema>;

// ---- «الاشتراكات مع الميزانية على كل جهاز» (Q21) ----------------------------------------------------------------
export const IT_SUBSCRIPTION_PERIODS = ['monthly', 'yearly'] as const;
export const IT_SUBSCRIPTION_PERIOD_AR: Record<(typeof IT_SUBSCRIPTION_PERIODS)[number], string> = { monthly: 'شهري', yearly: 'سنوي' };
export const IT_SUBSCRIPTION_STATES = ['active', 'expired'] as const;
export const IT_SUBSCRIPTION_STATE_AR: Record<(typeof IT_SUBSCRIPTION_STATES)[number], string> = { active: 'ساري', expired: 'منتهي' };
export const DEFAULT_IT_SUBSCRIPTION_KINDS = ['ترخيص برنامج', 'خدمة سحابية', 'دعم فني', 'أخرى'];
export const itSubscriptionKindsSchema = z
  .array(z.string().trim().min(2, 'الاسم حرفان على الأقل').max(60, 'الاسم لا يتجاوز 60 حرفاً'))
  .min(1, 'نوع واحد على الأقل')
  .max(30, 'ثلاثون نوعاً على الأكثر')
  .refine((xs) => new Set(xs).size === xs.length, 'اسم مكرر في القائمة');
export const itSubscriptionInputSchema = z
  .object({
    nameAr: z.string().trim().min(2, 'اسم الاشتراك مطلوب').max(120, 'الاسم لا يتجاوز 120 حرفاً'),
    kind: z.string().trim().min(1, 'نوع الاشتراك مطلوب').max(60),
    /** The vendor: a supplier party (FIN §8; Q17). */
    partyId: objectIdSchema.nullable().optional(),
    period: z.enum(IT_SUBSCRIPTION_PERIODS, { errorMap: () => ({ message: 'الدورة: شهري أو سنوي' }) }),
    /** The agreed cost per period — information; paid through Finance (golden rule 5). */
    costHalalas: halalas,
    startDate: day,
    renewalDate: day,
    assetIds: z.array(objectIdSchema).max(500, 'خمسمئة جهاز على الأكثر').default([]),
    /** `equal`: the cost split over the devices; `per_device`: a figure typed per device. */
    split: z.enum(['equal', 'per_device']).default('equal'),
    perDevice: z.array(z.object({ assetId: objectIdSchema, halalas }).strict()).max(500).default([]),
    notes: text(2000, 'الملاحظات').optional(),
  })
  .strict()
  .refine((s) => s.startDate <= s.renewalDate, { message: 'تاريخ التجديد بعد تاريخ البداية', path: ['renewalDate'] });
export type ItSubscriptionInput = z.infer<typeof itSubscriptionInputSchema>;

/** The share of one subscription on each device (Q21): equal split in whole halalas (the remainder on the first ones). */
export function itSubscriptionShares(s: { costHalalas: number; assetIds: string[]; split: 'equal' | 'per_device'; perDevice: { assetId: string; halalas: number }[] }): Map<string, number> {
  const out = new Map<string, number>();
  if (s.split === 'per_device') {
    for (const p of s.perDevice) out.set(String(p.assetId), p.halalas);
    return out;
  }
  const n = s.assetIds.length;
  if (!n) return out;
  const base = Math.floor(s.costHalalas / n);
  const rest = s.costHalalas - base * n;
  s.assetIds.forEach((id, i) => out.set(String(id), base + (i < rest ? 1 : 0)));
  return out;
}

export const IT_ASSET_EVENT_AR: Record<string, string> = { ...IT_MOVEMENT_AR, updated: 'تعديل البيانات', maintenance: 'صيانة' };
