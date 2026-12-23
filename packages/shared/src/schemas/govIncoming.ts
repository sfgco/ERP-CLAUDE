import { z } from 'zod';
import {
  govBlank,
  govDay,
  govFiles,
  govId,
  govLimit,
  govNeed,
  govOptText,
  govPage,
  govText,
} from './governance';

/**
 * «الخطابات والمستندات الواردة» — Governance's incoming register [POL-ADM-001 control 8; GOV §1.11; DECISIONS §47 C7,
 * NUM2 G9, «§47 NUM2 — الوارد» I1–I10]. A member of Governance registers what reaches the cooperative from an outside
 * entity: the record takes its internal registration number `NTC-REC-YYYY-NNN` from the coding service at registration
 * (never typed), and keeps the sender's name and its original number beside it. The rulings are provisional (DECISIONS).
 */

// ---- The states ------------------------------------------------------------------------------------------------
/** `registered` — the record and its number are live; `cancelled` — it keeps its number with the reason (control 5). */
export const GOV_INCOMING_STATES = ['registered', 'cancelled'] as const;
export type GovIncomingState = (typeof GOV_INCOMING_STATES)[number];
export const GOV_INCOMING_STATE_AR: Record<GovIncomingState, string> = {
  registered: 'مقيّد',
  cancelled: 'ملغي',
};

/** «سجل الوارد»: every event, append-only. */
export const GOV_INCOMING_EVENT_AR: Record<string, string> = {
  registered: 'قيد الوارد',
  edited: 'تعديل',
  files_added: 'إضافة مرفقات',
  referred: 'إحالة إلى إدارة',
  cancelled: 'إلغاء القيد مع الاحتفاظ برقمه',
};

/** The owning module's kind key of the record in «سجل الترميز». */
export const GOV_INCOMING_DOCUMENT_TYPE = 'gov.incoming';

/**
 * Who does what (I7, I8; enforced by the API): Governance's members (`gov_staff`, `gov_manager`) register, edit, refer and
 * cancel; they and the executive read every record; a department manager reads what is referred to his department.
 */
export const GOV_INCOMING_WRITER_ROLES = ['gov_staff', 'gov_manager'] as const;
export const GOV_INCOMING_READER_ROLES = ['gov_staff', 'gov_manager', 'executive'] as const;

// ---- The fields --------------------------------------------------------------------------------------------------
const NO_NUMBER = 'لا يُقبل رقم القيد ولا حقل غير معروف: رقم القيد يصدره النظام عند القيد';
const FROZEN =
  'لا تتغير الجهة المرسلة ولا رقمها الأصلي ولا التواريخ ولا الموضوع ولا رقم القيد بعد القيد؛ يُعدَّل الملخص والملاحظات وتُضاف المرفقات';

/** «قيد وارد جديد»: strict — no code, number, serial, year or state is ever accepted from a caller (controls 1, 2). */
export const govIncomingInputSchema = z
  .object(
    {
      senderName: govText(
        'اسم الجهة المرسلة مطلوب',
        2,
        200,
        'اسم الجهة المرسلة لا يتجاوز 200 حرف',
        'اسم الجهة المرسلة قصير: حرفان على الأقل',
      ),
      originalNumber: govText(
        'رقم المستند لدى الجهة المرسلة مطلوب',
        1,
        100,
        'الرقم الأصلي لا يتجاوز 100 حرف',
      ),
      originalDate: govBlank(govDay('تاريخ المستند الأصلي')),
      receivedDate: govDay('تاريخ الاستلام'),
      subject: govText(
        'موضوع المستند مطلوب',
        3,
        300,
        'موضوع المستند لا يتجاوز 300 حرف',
        'موضوع المستند قصير: 3 أحرف على الأقل',
      ),
      summary: govOptText(5000, 'الملخص').default(''),
      referredDepartmentId: govBlank(govId('الإدارة المحال إليها غير صالحة')),
      notes: govOptText(5000, 'الملاحظات').default(''),
      attachmentIds: govFiles(),
    },
    govNeed('بيانات المستند الوارد مطلوبة'),
  )
  .strict(NO_NUMBER);
export type GovIncomingInput = z.infer<typeof govIncomingInputSchema>;

/** After registration: the summary, the notes and added files only (I4). */
export const govIncomingEditSchema = z
  .object(
    {
      summary: govOptText(5000, 'الملخص').optional(),
      notes: govOptText(5000, 'الملاحظات').optional(),
      /** Files to add; a file already on the record stays, and none is ever removed. */
      attachmentIds: govFiles(),
    },
    govNeed('بيانات التعديل مطلوبة'),
  )
  .strict(FROZEN);
export type GovIncomingEditInput = z.infer<typeof govIncomingEditSchema>;

/** «إحالة إلى إدارة» (I6). */
export const govIncomingReferSchema = z
  .object({ departmentId: govId('اختر الإدارة المحال إليها') }, govNeed('اختر الإدارة المحال إليها'))
  .strict('حقل غير معروف');
export type GovIncomingReferInput = z.infer<typeof govIncomingReferSchema>;

/** «إلغاء القيد»: the reason is required (control 5). */
export const govIncomingCancelSchema = z
  .object(
    {
      reason: govText(
        'سبب الإلغاء مطلوب',
        3,
        500,
        'سبب الإلغاء لا يتجاوز 500 حرف',
        'سبب الإلغاء قصير: 3 أحرف على الأقل',
      ),
    },
    govNeed('سبب الإلغاء مطلوب'),
  )
  .strict('حقل غير معروف');

/** The list: search by the code, the original number, the sender or the subject; the period is the received date. */
export const govIncomingListQuerySchema = z.object({
  q: govOptText(200, 'نص البحث').optional(),
  state: govBlank(z.enum(GOV_INCOMING_STATES, { errorMap: () => ({ message: 'حالة القيد غير معروفة' }) })),
  referredDepartmentId: govBlank(govId('الإدارة غير صالحة')),
  from: govBlank(govDay('من تاريخ')),
  to: govBlank(govDay('إلى تاريخ')),
  page: govPage,
  limit: govLimit,
});
export type GovIncomingListQuery = z.infer<typeof govIncomingListQuerySchema>;
