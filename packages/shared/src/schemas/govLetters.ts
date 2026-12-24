import { z } from 'zod';
import { zodMessages } from './common';
import type { SettingDefinition } from '../settings';
import { govBlank, govId, govLimit, govNeed, govOptText, govPage, govText } from './governance';

/**
 * «الخطابات الصادرة» — Governance's outgoing letters [GOV; the reviewer's notes of 2026-12-20, GOV-r د; DECISIONS §34
 * «GOV-r — الخطابات الصادرة»]. A department manager or a member of Governance writes a draft; Governance reviews it, the
 * executive approves it, and the approval issues its official code `LTR-OUT-YYYY-NNN` (POL-ADM-001, DECISIONS §47 NUM2 —
 * the policy replaced the two-hour number hold). The rulings are provisional (marked in DECISIONS).
 */

// ---- The states and who moves a letter between them (enforced by the API) -----------------------------------------
export const GOV_LETTER_STATES = [
  'draft',
  'in_review',
  'returned',
  'with_executive',
  'approved',
  'cancelled',
] as const;
export type GovLetterState = (typeof GOV_LETTER_STATES)[number];
export const GOV_LETTER_STATE_AR: Record<GovLetterState, string> = {
  draft: 'مسودة',
  in_review: 'قيد مراجعة الحوكمة',
  returned: 'معاد للتعديل',
  with_executive: 'بانتظار اعتماد الإدارة التنفيذية',
  approved: 'معتمد',
  cancelled: 'ملغى',
};
/**
 * Who acts on a letter: `author` — a manager of the letter's department, or a member of Governance on a Governance
 * letter; `writer` — an author who wrote or edited its text (`writerIds`), or the Governance manager; `governance` — a member of
 * Governance who never wrote or edited the letter's text; `executive` — the executive, on the same condition.
 * [DECISIONS §34 L7, L9 as amended by §50 FLW-22, the owner's decision of 2026-12-24.]
 */
export const GOV_LETTER_ACTORS = ['author', 'writer', 'governance', 'executive'] as const;
export type GovLetterActor = (typeof GOV_LETTER_ACTORS)[number];
export interface GovLetterTransition {
  code: 'submit' | 'return' | 'forward' | 'exec_return' | 'approve' | 'cancel';
  labelAr: string;
  from: readonly GovLetterState[];
  to: GovLetterState;
  by: GovLetterActor;
  /** A reason is required (a return says why). */
  reason?: boolean;
}
export const GOV_LETTER_TRANSITIONS: readonly GovLetterTransition[] = [
  { code: 'submit', labelAr: 'إرسال للمراجعة', from: ['draft', 'returned'], to: 'in_review', by: 'author' },
  {
    code: 'return',
    labelAr: 'إعادة للتعديل',
    from: ['in_review'],
    to: 'returned',
    by: 'governance',
    reason: true,
  },
  {
    code: 'forward',
    labelAr: 'رفع للإدارة التنفيذية',
    from: ['in_review'],
    to: 'with_executive',
    by: 'governance',
  },
  {
    code: 'exec_return',
    labelAr: 'إعادة للتعديل',
    from: ['with_executive'],
    to: 'returned',
    by: 'executive',
    reason: true,
  },
  { code: 'approve', labelAr: 'اعتماد الخطاب', from: ['with_executive'], to: 'approved', by: 'executive' },
  { code: 'cancel', labelAr: 'إلغاء الخطاب', from: ['draft', 'returned'], to: 'cancelled', by: 'writer' },
];
export type GovLetterTransitionCode = GovLetterTransition['code'];
export const govLetterTransition = (code: string) => GOV_LETTER_TRANSITIONS.find((t) => t.code === code);
/** The letter's content is edited by its author while it is a draft or returned. */
export const GOV_LETTER_EDITABLE: readonly GovLetterState[] = ['draft', 'returned'];
/**
 * «نص الخطاب» in the sense of FLW-22 [DECISIONS §50, the owner's decision of 2026-12-24]: whoever saved a change to one
 * of these fields — and the letter's creator — wrote its text, and may not review it, raise it to the executive, return
 * it or approve it. «المرفقات» and «نوع الصادر» describe the letter and do not count (مؤقت حتى اعتماد المالك).
 */
export const GOV_LETTER_TEXT_FIELDS = ['subject', 'body'] as const;
/**
 * Why the letter's page hides a step from the caller (the API refuses it): `writer` — he wrote or edited the text;
 * `no_reviewer` — every member of Governance did, so nobody may review it; `cancel_by_writer` — he edits it but only one
 * of its writers or the Governance manager cancels it.
 */
export const GOV_LETTER_NOTES = ['writer', 'no_reviewer', 'cancel_by_writer'] as const;
export type GovLetterNote = (typeof GOV_LETTER_NOTES)[number];
/** «سجل الخطاب»: every event, append-only (the hold events stay for the letters written before POL-ADM-001). */
export const GOV_LETTER_EVENT_AR: Record<string, string> = {
  created: 'إنشاء المسودة',
  held: 'حجز رقم الصادر',
  hold_expired: 'انتهاء الحجز',
  released: 'إرجاع رقم الصادر',
  edited: 'تعديل',
  submitted: 'إرسال للمراجعة',
  returned: 'إعادة للتعديل من الحوكمة والرقابة',
  forwarded: 'رفع للإدارة التنفيذية',
  exec_returned: 'إعادة للتعديل من الإدارة التنفيذية',
  approved: 'اعتماد',
  cancelled: 'إلغاء',
  printed: 'طباعة',
  downloaded: 'تنزيل ملف Word',
};

// ---- «رقم الصادر» -------------------------------------------------------------------------------------------------
/**
 * `NNNNN/ع`: the number of a letter approved before POL-ADM-001 (five digits, zero-padded, then «/ع»), shown as it was
 * given; new letters take `LTR-OUT-YYYY-NNN` (DECISIONS §47 NUM2 G3).
 */
export const formatOutgoingNumber = (seq: number) => `${String(seq).padStart(5, '0')}/ع`;

// ---- The letter's fields -------------------------------------------------------------------------------------------
export const govLetterInputSchema = z.object(
  {
    /** The issuing department: one the author may write for (asked only when he may write for more than one). */
    departmentId: govBlank(govId('الإدارة غير صالحة')),
    subject: govText(
      'موضوع الخطاب مطلوب',
      3,
      200,
      'موضوع الخطاب لا يتجاوز 200 حرف',
      'موضوع الخطاب قصير: 3 أحرف على الأقل',
    ),
    body: govText(
      'نص الخطاب مطلوب',
      3,
      20_000,
      'نص الخطاب لا يتجاوز 20000 حرف',
      'نص الخطاب قصير: 3 أحرف على الأقل',
    ),
    /** «المرفقات»: typed by hand — a text or a count. */
    attachmentsNote: govOptText(200, 'المرفقات').default(''),
    /** «نوع الصادر»: one of `governance.letters.types` (empty while the list is empty). */
    letterType: govOptText(60, 'نوع الصادر').default(''),
  },
  govNeed('بيانات الخطاب مطلوبة'),
);
export type GovLetterInput = z.infer<typeof govLetterInputSchema>;
export const govLetterEditSchema = govLetterInputSchema.omit({ departmentId: true });
export type GovLetterEditInput = z.infer<typeof govLetterEditSchema>;

export const govLetterListQuerySchema = z.object({
  q: govOptText(200, 'نص البحث').optional(),
  state: govBlank(z.enum(GOV_LETTER_STATES, { error: 'حالة الخطاب غير معروفة' })),
  departmentId: govBlank(govId('الإدارة غير صالحة')),
  page: govPage,
  limit: govLimit,
});
export type GovLetterListQuery = z.infer<typeof govLetterListQuerySchema>;

// ---- Settings (group «الحوكمة والرقابة», edited by the Governance manager) -------------------------------------------
export const govLetterTypesSchema = z
  .array(
    z
      .string(zodMessages(undefined, 'النوع نص'))
      .trim()
      .min(1, 'اسم النوع مطلوب')
      .max(60, 'اسم النوع لا يتجاوز 60 حرفاً'),
    govNeed('الأنواع قائمة'),
  )
  .max(50, 'الأنواع لا تتجاوز 50')
  .refine((l) => new Set(l).size === l.length, 'نوع مكرر في القائمة');
export const govLetterAddressSchema = z
  .string(govNeed('العنوان نص'))
  .trim()
  .max(300, 'العنوان لا يتجاوز 300 حرف');
export const govLetterContactsSchema = z
  .array(
    z
      .string(zodMessages(undefined, 'رقم التواصل نص'))
      .trim()
      .min(1, 'رقم التواصل مطلوب')
      .max(60, 'رقم التواصل لا يتجاوز 60 حرفاً'),
    govNeed('أرقام التواصل قائمة'),
  )
  .max(6, 'أرقام التواصل لا تتجاوز 6');
export const govLetterImageSchema = z
  .string(govNeed('الصورة غير صالحة'))
  .regex(/^[a-f\d]{24}$/i, 'الصورة غير صالحة')
  .nullable();

export const GOV_LETTER_SETTING_KEYS = [
  'governance.letters.types',
  'governance.letters.address',
  'governance.letters.contactNumbers',
  'governance.letters.signatureAttachmentId',
  'governance.letters.stampAttachmentId',
] as const;
export type GovLetterSettingKey = (typeof GOV_LETTER_SETTING_KEYS)[number];
/** The two private images: placed on a letter after its approval only. */
export const GOV_LETTER_IMAGE_KEYS = [
  'governance.letters.signatureAttachmentId',
  'governance.letters.stampAttachmentId',
] as const;

const d = <T>(x: SettingDefinition<T>) => x;
/** Spread into `SETTING_DEFINITIONS` (settings.ts). */
export const GOV_LETTER_SETTING_DEFINITIONS = {
  'governance.letters.types': d({
    key: 'governance.letters.types',
    labelAr: 'أنواع الصادر',
    descriptionAr: 'القائمة التي يُختار منها «نوع الصادر» في الخطاب؛ فارغة حتى يعبئها مدير الحوكمة والرقابة',
    group: 'governance',
    schema: govLetterTypesSchema,
    default: [] as string[],
    provisional: true,
  }),
  'governance.letters.address': d({
    key: 'governance.letters.address',
    labelAr: 'العنوان في تذييل الخطاب',
    descriptionAr: 'يُطبع أسفل الخطاب كما يُكتب هنا؛ فارغ حتى يعبئه المالك، ولا يُطبع شيء مكانه',
    group: 'governance',
    schema: govLetterAddressSchema,
    default: '' as string,
    provisional: true,
  }),
  'governance.letters.contactNumbers': d({
    key: 'governance.letters.contactNumbers',
    labelAr: 'أرقام التواصل في تذييل الخطاب',
    descriptionAr:
      'تُطبع أسفل الخطاب كما تُكتب هنا، سطراً لكل رقم؛ فارغة حتى يعبئها المالك، ولا يُطبع رقم مكانها',
    group: 'governance',
    schema: govLetterContactsSchema,
    default: [] as string[],
    provisional: true,
  }),
  'governance.letters.signatureAttachmentId': d({
    key: 'governance.letters.signatureAttachmentId',
    labelAr: 'صورة التوقيع',
    descriptionAr: 'ملف خاص لا يُعرض في أي صفحة، ويُوضع على الخطاب بعد اعتماده فقط',
    group: 'governance',
    schema: govLetterImageSchema,
    default: null as string | null,
    provisional: true,
  }),
  'governance.letters.stampAttachmentId': d({
    key: 'governance.letters.stampAttachmentId',
    labelAr: 'صورة الختم',
    descriptionAr: 'ملف خاص لا يُعرض في أي صفحة، ويُوضع على الخطاب بعد اعتماده فقط',
    group: 'governance',
    schema: govLetterImageSchema,
    default: null as string | null,
    provisional: true,
  }),
} as const;
