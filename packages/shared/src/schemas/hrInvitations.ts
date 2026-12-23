import { z } from 'zod';
import { objectIdSchema } from './common';
import { updateMyContactSchema } from './portal';

/**
 * «دعوة الموظفين لتفعيل حساباتهم» [EP §3; EP §5–8; HR §3.1; DECISIONS §49]: HR adds the employee, the system makes a
 * personal single-use link, the employee chooses his password, completes what he may edit and accepts the privacy
 * notice. The owner named four states (مرسلة، مفتوحة، مفعّلة، منتهية); a cancelled invitation shows as «ملغاة» (§49).
 */
export const HR_INVITATION_STATES = ['sent', 'opened', 'activated', 'expired', 'cancelled'] as const;
export type HrInvitationState = (typeof HR_INVITATION_STATES)[number];
export const HR_INVITATION_STATE_AR: Record<HrInvitationState, string> = {
  sent: 'مرسلة',
  opened: 'مفتوحة',
  activated: 'مفعّلة',
  expired: 'منتهية',
  cancelled: 'ملغاة',
};
/** States in which the link still works (until its expiry). */
export const HR_INVITATION_LIVE_STATES = ['sent', 'opened'] as const;

/** The invitation's append-only history (§49): who did what, never the token. */
export const HR_INVITATION_EVENTS = [
  'created',
  'sent',
  'resent',
  'opened',
  'activated',
  'expired',
  'cancelled',
  'link_copied',
] as const;
export type HrInvitationEvent = (typeof HR_INVITATION_EVENTS)[number];

/**
 * What happened to the mail: sent by the mailbox provider; kept in the dev outbox (outside production, no provider);
 * waiting for the mail link (a deployed stage without a provider — «نسخ الرابط» still works); the provider failed.
 */
export const HR_INVITATION_DELIVERIES = ['sent', 'dev_outbox', 'queued', 'failed'] as const;
export type HrInvitationDelivery = (typeof HR_INVITATION_DELIVERIES)[number];

/** Why an employee was not invited (one per skipped employee). */
export const HR_INVITATION_SKIP_REASONS = [
  'not_found',
  'left',
  'account_active',
  'account_disabled',
  'email_taken',
  'already_invited',
] as const;
export type HrInvitationSkipReason = (typeof HR_INVITATION_SKIP_REASONS)[number];

/** The link's secret: 32 random bytes in base64url (43 characters). Any other shape is refused like an unknown link. */
export const INVITATION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * The version of the privacy notice the employee accepts (§49): the text is a placeholder until the owner provides the
 * final one; a new text gets a new version and the stored acceptance names the version that was shown.
 */
export const INVITATION_PRIVACY_VERSION = 'placeholder-2026-12-23';

/** The photo the employee uploads from the invitation page: an image, at most 5 MB (§49). */
export const INVITATION_PHOTO_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const INVITATION_PHOTO_MAX_BYTES = 5 * 1024 * 1024;

// ---- HR's side (session, `hr.invitations`) ----------------------------------------------------------------------------
export const createInvitationsSchema = z
  .object({ employeeIds: z.array(objectIdSchema).min(1, 'اختر موظفًا واحدًا على الأقل').max(200) })
  .strict();
export type CreateInvitationsInput = z.infer<typeof createInvitationsSchema>;

export const cancelInvitationSchema = z.object({ reason: z.string().trim().max(300).optional() }).strict();

export const listInvitationsQuerySchema = z.object({
  state: z.enum(HR_INVITATION_STATES).optional(),
  q: z.string().trim().max(100).optional(),
  departmentId: objectIdSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const invitationCandidatesQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  departmentId: objectIdSchema.optional(),
});

/** The Excel import (§49): a dry run reports every row; nothing is written unless every row is valid. */
export const importInvitationsSchema = z
  .object({
    fileBase64: z.string().min(10).max(2_000_000),
    dryRun: z.boolean().default(true),
    /** Send an invitation to every imported employee in the same step. */
    invite: z.boolean().default(true),
  })
  .strict();

/** The template's columns, in order; * = required. The first five are the owner's; the next five the employee file needs. */
export const INVITATION_IMPORT_COLUMNS = [
  { key: 'name', labelAr: 'الاسم', required: true },
  { key: 'email', labelAr: 'البريد', required: true },
  { key: 'department', labelAr: 'القسم', required: true },
  { key: 'position', labelAr: 'المسمى', required: false },
  { key: 'manager', labelAr: 'المدير المباشر', required: false },
  { key: 'gender', labelAr: 'الجنس', required: true },
  { key: 'nationality', labelAr: 'الجنسية', required: true },
  { key: 'identityType', labelAr: 'نوع الهوية', required: true },
  { key: 'identityNumber', labelAr: 'رقم الهوية', required: true },
  { key: 'hireDate', labelAr: 'تاريخ المباشرة', required: true },
  { key: 'employeeNumber', labelAr: 'الرقم الوظيفي', required: false },
  { key: 'mobile', labelAr: 'الجوال', required: false },
] as const;

// ---- The employee's side (no session; the token is the only key) ------------------------------------------------------
/** The token travels in the body, never in the URL, so no access log holds it (§49). */
const tokenField = z.string().max(200);

export const openInvitationSchema = z.object({ token: tokenField }).strict();

export const invitationPhotoSchema = z
  .object({
    token: tokenField,
    fileName: z.string().trim().min(1).max(255),
    mimeType: z.enum(INVITATION_PHOTO_MIME_TYPES, {
      errorMap: () => ({ message: 'الصورة بصيغة JPG أو PNG أو WEBP' }),
    }),
    size: z.number().int().positive().max(INVITATION_PHOTO_MAX_BYTES, 'حجم الصورة أكبر من 5 ميغابايت'),
  })
  .strict();

/**
 * Activation: the password (twice), the photo uploaded through the invitation, the fields the employee may edit himself
 * [EP §5.4, §5.5] — the same schema as the portal's — and the privacy notice. Identity and IBAN are not accepted here:
 * they keep HR's entry and Finance's approval (EP §5.2, §8.1).
 */
export const activateInvitationSchema = z
  .object({
    token: tokenField,
    password: z.string().min(1, 'كلمة المرور مطلوبة').max(128),
    confirmPassword: z.string().min(1, 'أعد كتابة كلمة المرور').max(128),
    photoAttachmentId: objectIdSchema.optional(),
    contact: updateMyContactSchema.strict().optional(),
    privacyAccepted: z.literal(true, { errorMap: () => ({ message: 'يلزم الموافقة على إشعار الخصوصية' }) }),
    privacyVersion: z.string().max(60),
  })
  .strict();
export type ActivateInvitationInput = z.infer<typeof activateInvitationSchema>;

/** What the link reveals: the name and the department, and the password rule (§49). Nothing else. */
export interface OpenedInvitation {
  fullNameAr: string;
  departmentNameAr: string;
  passwordMinLength: number;
  privacyVersion: string;
}
