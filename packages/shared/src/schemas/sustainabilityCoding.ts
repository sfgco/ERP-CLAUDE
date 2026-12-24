import { z } from 'zod';
import { normalizeArabic } from '../arabic';
import { requiredAr, zodMessages, strictAr } from './common';
import type { SusAgreementKind } from './sustainability';

/**
 * NUM2 — Sustainability's documents in the coding policy [POL-ADM-001; DECISIONS §47 «NUM2: التنمية المستدامة
 * والشراكات»]: which documents take an official code, in which classification, and the defaults. The codes themselves
 * are issued by the coding core (`issueCode`) at the document's final approval, never here.
 */
export const SUS_CODING_DOCUMENT_TYPES = {
  agreement: 'sustainability.agreement',
  certificate: 'sustainability.certificate',
  monthlyReport: 'sustainability.monthlyReport',
  annualReport: 'sustainability.annualReport',
} as const;

/** «الشهادات — إنجاز»: the entity's certificate of an initiative (SUS §6.2). */
export const SUS_CERTIFICATE_CLASSIFICATION = 'CRT-CMP';

/** The type of the classifications an agreement may take: a partnership agreement `CTR-*`, an MoU `MOU-*`. */
export const SUS_AGREEMENT_CODE_TYPE: Record<SusAgreementKind, 'CTR' | 'MOU'> = {
  agreement: 'CTR',
  mou: 'MOU',
};

/**
 * The default when the author leaves the choice (the owner's: «اتفاقية تعاون» `CTR-COO`, «شراكة مجتمعية» `CTR-CSP`;
 * `MOU-COO` for a memorandum of cooperation, `MOU-GEN` for one of understanding). Read from the document's title, then —
 * only when the title says neither — from the partnership's kind: an explicit «شراكة مجتمعية» (an agreement) or «تفاهم»
 * (an MoU) wins; else the whole word «تعاون» marks cooperation («التعاونية» or «تعاوني» do not); else the first.
 * «مؤقت حتى اعتماد المالك».
 */
const DEFAULTS: Record<SusAgreementKind, { cooperation: string; otherwise: string }> = {
  agreement: { cooperation: 'CTR-COO', otherwise: 'CTR-CSP' },
  mou: { cooperation: 'MOU-COO', otherwise: 'MOU-GEN' },
};
/** A word with its attached Arabic particles (و، ف، ب، ل، ك، ال، لل، بال): «التعاون»، «للتعاون»، «وتعاون». */
const word = (stem: string) => new RegExp(`^(?:و|ف)?(?:بال|كال|لل|ال|ب|ل|ك)?${normalizeArabic(stem)}$`);
const COOPERATION = word('تعاون');
/** The words that name the other classification explicitly, per kind. */
const EXPLICIT: Record<SusAgreementKind, (tokens: string[]) => boolean> = {
  agreement: (tokens) => {
    const partnership = word('شراكة');
    const community = new RegExp(`^(?:ال)?${normalizeArabic('مجتمعية')}$`);
    return tokens.some((t, i) => partnership.test(t) && community.test(tokens[i + 1] ?? ''));
  },
  mou: (tokens) => tokens.some((t) => word('تفاهم').test(t)),
};
const tokensOf = (s?: string | null) =>
  normalizeArabic(s ?? '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
export function defaultAgreementClassification(
  kind: SusAgreementKind,
  title?: string | null,
  partnershipKind?: string | null,
): string {
  for (const text of [title, partnershipKind]) {
    const tokens = tokensOf(text);
    if (EXPLICIT[kind](tokens)) return DEFAULTS[kind].otherwise;
    if (tokens.some((t) => COOPERATION.test(t))) return DEFAULTS[kind].cooperation;
  }
  return DEFAULTS[kind].otherwise;
}

/** An agreement's classification as the form sends it: `CTR-XXX` or `MOU-XXX` (the registry decides the rest). */
export const susAgreementClassificationSchema = z
  .string(zodMessages(undefined, 'تصنيف الوثيقة غير صالح'))
  .trim()
  .toUpperCase()
  .regex(/^(CTR|MOU)-[A-Z]{3}$/, 'تصنيف الوثيقة من تصنيفات العقود CTR أو المذكرات MOU في «سجل الترميز»');

// ---- «إصدار نهائي» of the computed reports [SUS §2.1, §4, §11] -------------------------------------------------
/** The two reports that are issued: «التقرير الشهري» (`RPT-MON`) and «تقرير الاستدامة السنوي» (`RPT-ANN`). */
export const SUS_ISSUED_REPORT_KINDS = ['monthly', 'annual'] as const;
export type SusIssuedReportKind = (typeof SUS_ISSUED_REPORT_KINDS)[number];
export const SUS_ISSUED_REPORT_KIND_AR: Record<SusIssuedReportKind, string> = {
  monthly: 'التقرير الشهري',
  annual: 'تقرير الاستدامة السنوي',
};
export const SUS_REPORT_CLASSIFICATION: Record<SusIssuedReportKind, string> = {
  monthly: 'RPT-MON',
  annual: 'RPT-ANN',
};
export const SUS_REPORT_DOCUMENT_TYPE: Record<SusIssuedReportKind, string> = {
  monthly: SUS_CODING_DOCUMENT_TYPES.monthlyReport,
  annual: SUS_CODING_DOCUMENT_TYPES.annualReport,
};
/** An issued copy: the live one, one replaced by an amended issue, or one cancelled (its code kept, «ملغي»). */
export const SUS_ISSUED_REPORT_STATES = ['issued', 'superseded', 'cancelled'] as const;
export type SusIssuedReportState = (typeof SUS_ISSUED_REPORT_STATES)[number];
export const SUS_ISSUED_REPORT_STATE_AR: Record<SusIssuedReportState, string> = {
  issued: 'صادر',
  superseded: 'مستبدل بإصدار معدّل',
  cancelled: 'ملغي',
};

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const YEAR = /^\d{4}$/;
const reason = (required: string) =>
  z.string(requiredAr(required, 'السبب نص')).trim().max(500, 'السبب لا يتجاوز 500 حرف');

/** «إصدار نهائي»: the month `YYYY-MM` of the monthly report, the year `YYYY` of the annual one; a re-issue gives its reason. */
export const issueSusReportSchema = z
  .object({
    kind: z.enum(SUS_ISSUED_REPORT_KINDS, { error: 'اختر التقرير' }),
    period: z.string(requiredAr('الفترة مطلوبة', 'الفترة نص')).trim(),
    reason: reason('السبب مطلوب').optional(),
  })
  .apply(strictAr, 'حقل غير معروف: النظام هو المرجع الوحيد للأرقام')
  .superRefine((v, ctx) => {
    if (!(v.kind === 'monthly' ? MONTH : YEAR).test(v.period))
      ctx.addIssue({
        code: 'custom',
        path: ['period'],
        message: v.kind === 'monthly' ? 'الشهر بصيغة YYYY-MM' : 'السنة بصيغة YYYY',
      });
  });
export type IssueSusReportInput = z.infer<typeof issueSusReportSchema>;

/** «إلغاء الإصدار»: the reason is required; the code stays, «ملغي». */
export const cancelSusIssuedReportSchema = z
  .object({ reason: reason('سبب الإلغاء مطلوب').min(1, 'سبب الإلغاء مطلوب') })
  .apply(strictAr, 'حقل غير معروف');
export type CancelSusIssuedReportInput = z.infer<typeof cancelSusIssuedReportSchema>;

export const listSusIssuedReportsQuerySchema = z
  .object({
    kind: z.enum(SUS_ISSUED_REPORT_KINDS).optional(),
    period: z
      .string()
      .trim()
      .regex(/^\d{4}(-(0[1-9]|1[0-2]))?$/, 'الفترة بصيغة YYYY-MM أو YYYY')
      .optional(),
  })
  .strict();
export type ListSusIssuedReportsQuery = z.infer<typeof listSusIssuedReportsQuerySchema>;
