import { z } from 'zod';
import { riyadhDaySchema } from './common';
import { VAT_RATE_BP } from './salesPricing';

/**
 * «قائمة أسعار الحاويات والتوصيل» [DECISIONS §51]: the containers the cooperative sells, the delivery rates by vehicle
 * and route, and the crane rates by city. Procurement owns every record and every price; the other departments read what
 * their right allows. Money is integer halalas; the only figures a person types are the cost of a container and the
 * rate of a delivery or a crane — the minimum price, the VAT and the price with VAT are computed here, by one function
 * the API and the web share.
 */
export const PRC_PRICE_KINDS = ['container', 'delivery', 'crane'] as const;
export type PrcPriceKind = (typeof PRC_PRICE_KINDS)[number];
export const PRC_PRICE_KIND_AR: Record<PrcPriceKind, string> = {
  container: 'حاوية',
  delivery: 'توصيل',
  crane: 'رافعة',
};
/** «الخارجية والداخلية»: the two lists of containers. */
export const PRC_PLACEMENTS = ['outdoor', 'indoor'] as const;
export type PrcPlacement = (typeof PRC_PLACEMENTS)[number];
export const PRC_PLACEMENT_AR: Record<PrcPlacement, string> = {
  outdoor: 'الحاويات الخارجية',
  indoor: 'الحاويات الداخلية',
};

const halfUp = (n: number) => Math.floor(n + 0.5);
/** VAT on an amount without it, half up to the halala — the same rule a quote line uses. */
const vatOf = (netHalalas: number) => halfUp((netHalalas * VAT_RATE_BP) / 10_000);
/** «النسبة» as basis points, so 32.5 % stays exact. */
export const markupBp = (percent: number) => Math.round(percent * 100);

export interface PrcPriceFigures {
  /** Before VAT: the minimum selling price of a container, the rate of a delivery or a crane. */
  netHalalas: number;
  vatHalalas: number;
  totalHalalas: number;
}
/** «السعر + النسبة» = the lowest price a container sells at, before VAT; the VAT and the price with it follow. */
export function containerFigures(costHalalas: number, markupPercent: number): PrcPriceFigures {
  const netHalalas = halfUp((costHalalas * (10_000 + markupBp(markupPercent))) / 10_000);
  const vatHalalas = vatOf(netHalalas);
  return { netHalalas, vatHalalas, totalHalalas: netHalalas + vatHalalas };
}
/** A delivery or crane rate: written before VAT (the 15% is added) or with it (`procurement.prices.deliveryIncludesVat`). */
export function serviceFigures(priceHalalas: number, includesVat: boolean): PrcPriceFigures {
  if (!includesVat) {
    const vatHalalas = vatOf(priceHalalas);
    return { netHalalas: priceHalalas, vatHalalas, totalHalalas: priceHalalas + vatHalalas };
  }
  const netHalalas = halfUp((priceHalalas * 10_000) / (10_000 + VAT_RATE_BP));
  return { netHalalas, vatHalalas: priceHalalas - netHalalas, totalHalalas: priceHalalas };
}

// ---- Settings -----------------------------------------------------------------------------------------------------
export const prcMarkupPercentSchema = z
  .number({ invalid_type_error: 'النسبة رقم', required_error: 'النسبة مطلوبة' })
  .min(0, 'النسبة لا تكون سالبة')
  .max(500, 'النسبة لا تتجاوز 500٪')
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, 'النسبة بمنزلتين عشريتين على الأكثر');
export const prcIndoorNoteSchema = z
  .string({ invalid_type_error: 'الملاحظة نص' })
  .trim()
  .max(500, 'الملاحظة: الحد الأقصى 500 حرف');

// ---- Inputs -------------------------------------------------------------------------------------------------------
const MAX_PRICE = 100_000_000_00;
/** A price is above zero: an item without a price has no price entry at all, never a zero one. */
export const prcPriceHalalasSchema = z
  .number({ invalid_type_error: 'السعر رقم', required_error: 'السعر مطلوب' })
  .int('السعر بهللات كاملة')
  .min(1, 'السعر أكبر من صفر')
  .max(MAX_PRICE, 'السعر أكبر من الحد المقبول');
/** Characters nobody sees (direction marks, zero-width, a soft hyphen, a BOM): a pasted name may carry them, never be only them. */
export const INVISIBLE_MARKS = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g;
const text = (label: string, max: number, min = 1) =>
  z
    .string({ required_error: `أدخل ${label}`, invalid_type_error: `${label}: نص` })
    .trim()
    .min(min, min > 1 ? `${label}: حرفان على الأقل` : `أدخل ${label}`)
    .max(max, `${label}: الحد الأقصى ${max} حرف`)
    .refine((s) => s.length < min || s.replace(INVISIBLE_MARKS, '').trim().length >= min, `أدخل ${label}`);
const optionalText = (label: string, max: number) =>
  z
    .string({ invalid_type_error: `${label}: نص` })
    .trim()
    .max(max, `${label}: الحد الأقصى ${max} حرف`);

const containerFields = {
  placement: z.enum(PRC_PLACEMENTS, { errorMap: () => ({ message: 'اختر القائمة: الخارجية أو الداخلية' }) }),
  /** «رقم المنتج» as the owner's file has it: a plain field that several items may share. */
  productCode: optionalText('رقم المنتج', 40).default(''),
  nameAr: text('النوع', 120, 2),
  availabilityNote: optionalText('الملاحظة', 300).default(''),
};
const deliveryFields = {
  vehicleType: text('نوع السيارة', 60),
  fromPlace: text('مدينة الانطلاق', 60),
  toPlace: text('مدينة الوصول', 60),
};
const craneFields = { city: text('المدينة', 60) };
/** The first price may come with the item; without it the item waits for its price and cannot be sold. */
const firstPrice = { priceHalalas: prcPriceHalalasSchema.optional(), validFrom: riyadhDaySchema.optional() };
export const createPrcPriceItemSchema = z.discriminatedUnion(
  'kind',
  [
    z.object({ kind: z.literal('container'), ...containerFields, ...firstPrice }).strict(),
    z.object({ kind: z.literal('delivery'), ...deliveryFields, ...firstPrice }).strict(),
    z.object({ kind: z.literal('crane'), ...craneFields, ...firstPrice }).strict(),
  ],
  {
    errorMap: (issue, ctx) => ({
      message:
        issue.code === 'invalid_union_discriminator'
          ? 'نوع الصنف: حاوية أو توصيل أو رافعة'
          : ctx.defaultError,
    }),
  },
);
export type CreatePrcPriceItemInput = z.infer<typeof createPrcPriceItemSchema>;

/** The item's own details, never its price: a price changes by a new entry only. The service refuses another kind's fields. */
export const updatePrcPriceItemSchema = z
  .object({
    placement: containerFields.placement.optional(),
    productCode: optionalText('رقم المنتج', 40).optional(),
    nameAr: containerFields.nameAr.optional(),
    availabilityNote: optionalText('الملاحظة', 300).optional(),
    vehicleType: deliveryFields.vehicleType.optional(),
    fromPlace: deliveryFields.fromPlace.optional(),
    toPlace: deliveryFields.toPlace.optional(),
    city: craneFields.city.optional(),
  })
  .strict()
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'لا يوجد تعديل');
export type UpdatePrcPriceItemInput = z.infer<typeof updatePrcPriceItemSchema>;
/** The fields each kind has, for the edit form and the service's check. */
export const PRC_PRICE_FIELDS: Record<PrcPriceKind, readonly (keyof UpdatePrcPriceItemInput)[]> = {
  container: ['placement', 'productCode', 'nameAr', 'availabilityNote'],
  delivery: ['vehicleType', 'fromPlace', 'toPlace'],
  crane: ['city'],
};

export const prcPriceItemStatusSchema = z
  .object({
    active: z.boolean({ required_error: 'الحالة مطلوبة' }),
    note: optionalText('السبب', 300).default(''),
  })
  .strict();
/** A new price is a new append-only entry with its own first day [SAL §7.1; golden rule 3]; no day = from now. */
export const addPrcPriceSchema = z
  .object({
    priceHalalas: prcPriceHalalasSchema,
    validFrom: riyadhDaySchema.optional(),
    note: optionalText('الملاحظة', 300).default(''),
  })
  .strict();
export type AddPrcPriceInput = z.infer<typeof addPrcPriceSchema>;

/** «ملاحظة مراجعة» from Operations on a delivery or crane rate, or on the whole list of them (no item). */
export const prcPriceReviewSchema = z
  .object({
    kind: z.enum(['delivery', 'crane'], {
      errorMap: () => ({ message: 'الملاحظة على التوصيل أو الرافعات' }),
    }),
    itemId: z
      .string()
      .regex(/^[0-9a-f]{24}$/i, 'الصنف غير صحيح')
      .optional(),
    note: text('الملاحظة', 1000, 2),
  })
  .strict();
export type PrcPriceReviewInput = z.infer<typeof prcPriceReviewSchema>;

export const prcPriceLogQuerySchema = z
  .object({
    kind: z.enum(PRC_PRICE_KINDS).optional(),
    itemId: z
      .string()
      .regex(/^[0-9a-f]{24}$/i, 'الصنف غير صحيح')
      .optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  })
  .strict();
export type PrcPriceLogQuery = z.infer<typeof prcPriceLogQuerySchema>;

// ---- Import (Excel or CSV) ------------------------------------------------------------------------------------------
const importFile = {
  fileName: z.string().trim().max(200).default(''),
  // The API reads 2 MB of JSON at most (app.ts), so about 1.4 MB of file.
  fileBase64: z
    .string({ required_error: 'اختر الملف' })
    .min(4, 'الملف فارغ')
    .max(1_900_000, 'الملف أكبر من 1.4 ميجابايت'),
};
/** The day the file's prices would start: the comparison is with the price in force on that day. No day = from now. */
const importDay = { validFrom: riyadhDaySchema.optional() };
export const prcPriceImportPreviewSchema = z.object({ ...importFile, ...importDay }).strict();
export const prcPriceImportApplySchema = z
  .object({
    ...importFile,
    /** What the preview showed: another list or another file since then is refused, never saved unseen. */
    fingerprint: z.string({ required_error: 'عاين الملف قبل الحفظ' }).length(64, 'عاين الملف قبل الحفظ'),
    ...importDay,
  })
  .strict();
export type PrcPriceImportPreviewInput = z.infer<typeof prcPriceImportPreviewSchema>;
export type PrcPriceImportApplyInput = z.infer<typeof prcPriceImportApplySchema>;

export const PRC_IMPORT_CHANGES = ['new', 'price', 'details', 'same', 'error'] as const;
export type PrcImportChange = (typeof PRC_IMPORT_CHANGES)[number];
export interface PrcImportRow {
  sheet: string;
  row: number;
  kind: PrcPriceKind;
  label: string;
  change: PrcImportChange;
  /** A container's list; null for a delivery, a crane or a container whose list the file does not say. */
  placement: PrcPlacement | null;
  /** A new item's note as the file has it. */
  note: string;
  /** The list's price in force on the chosen day and the file's; null: none. */
  fromHalalas: number | null;
  toHalalas: number | null;
  /** The figures the system computes from the file's price. */
  figures: PrcPriceFigures | null;
  /** Fields changed on an existing item («الرقم الداخلي» named it, or its note changed). */
  fields: { field: string; from: string; to: string }[];
  /** The file's own computed columns that differ from the system's by more than a halala. */
  mismatches: { column: string; fileHalalas: number; systemHalalas: number }[];
  warnings: string[];
  errors: string[];
}
export interface PrcImportPreview {
  fingerprint: string;
  rows: PrcImportRow[];
  counts: Record<PrcImportChange, number>;
  /** Computed columns checked, and how many of them differ. */
  checked: { cells: number; mismatches: number };
  /** Rows not read as items, each with its reason (a price without a name, a line of text). */
  skipped: { sheet: string; row: number; text: string; reason: string }[];
  /** What each column was read as, per table; «عمود1» and anything unknown are ignored and say so. */
  tables: { sheet: string; row: number; titleAr: string; columns: { header: string; as: string | null }[] }[];
  /** Active items of the lists the file covers that the file does not name: they stay as they are. */
  untouched: string[];
}
