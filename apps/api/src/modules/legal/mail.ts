import { randomBytes } from 'node:crypto';
import { LEGAL_PRIORITY_AR, LEGAL_REQUEST_TYPE_AR, type LegalDelivery, type LegalPriority, type LegalRequestType } from '@eayni/shared';
import { isProd } from '../../config';
import { mailboxProvider } from '../../core/email/service';
import { getSetting } from '../../core/settings/service';
import { formatHijri } from '../../core/dates/businessDays';

/**
 * The outbound port of the two-way email link [LEG §1, §1.1; DECISIONS §33 c, Q13, Q26]. The cooperative's email system
 * is not known yet (open decision): a mail goes through the platform's mailbox provider (`core/email`) as soon as one is
 * enabled. Until then, outside production, the dev outbox records it as sent (`dev-outbox`) and «البريد الصادر» shows
 * it; in a deployed stage without a provider it waits «بانتظار ربط البريد» and Legal is told.
 */
const TOKEN_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** The per-request reply token (answer c): `R-` and eight characters, no 0/O or 1/I to misread. */
export function newReplyToken(): string {
  const bytes = randomBytes(8);
  return `R-${[...bytes].map((b) => TOKEN_CHARS[b % TOKEN_CHARS.length]).join('')}`;
}

export interface LegalMailOut {
  subject: string;
  bodyText: string;
  attachmentIds: string[];
}
export interface LegalDeliveryResult {
  delivery: Extract<LegalDelivery, 'sent' | 'queued' | 'failed' | 'no_recipient'>;
  to: string[];
  from: string;
  provider: string | null;
  providerMessageId: string | null;
  error: string | null;
}

export const DEV_OUTBOX = 'dev-outbox';

/** Send one mail to every configured address of the representative (Q13, Q14). Never throws. */
export async function deliver(mail: LegalMailOut, by: { userId: string; nameAr: string }): Promise<LegalDeliveryResult> {
  const [to, mailbox] = await Promise.all([getSetting('legal.representativeEmails') as Promise<string[]>, getSetting('legal.mailboxAddress') as Promise<string>]);
  const base = { to, from: mailbox, providerMessageId: null, error: null };
  if (!to.length) return { ...base, delivery: 'no_recipient', provider: null };
  const p = mailboxProvider();
  if (p.enabled) {
    try {
      const out = await p.send({
        from: { userId: by.userId, name: 'الشؤون القانونية', mailbox: 'department', ...(mailbox ? { email: mailbox } : {}) },
        to,
        cc: [],
        subject: mail.subject,
        bodyText: mail.bodyText,
        attachmentIds: mail.attachmentIds,
      });
      return { ...base, delivery: 'sent', provider: p.name, providerMessageId: out.providerMessageId ?? null };
    } catch (e) {
      return { ...base, delivery: 'failed', provider: p.name, error: String((e as Error).message ?? e).slice(0, 300) };
    }
  }
  if (!isProd()) return { ...base, delivery: 'sent', provider: DEV_OUTBOX };
  return { ...base, delivery: 'queued', provider: null };
}

/** The dev outbox and the reply simulator exist only outside production (Q26). */
export const devMailAvailable = () => !isProd();

const riyadh = (d: Date) => new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { timeZone: 'Asia/Riyadh', dateStyle: 'long', timeStyle: 'short' }).format(d);

/** The subject carries the number and the token the reply must keep (answer c). */
export const subjectOf = (number: string, token: string, title: string) => `${number} · ${token} · ${title}`;

/** The mail of a request or of a modified version [LEG §2 «الإرسال — إلى البريد الإلكتروني للممثل القانوني»]. */
export function composeRequestMail(r: {
  number: string;
  replyToken: string;
  departmentNameAr: string;
  requesterNameAr: string;
  sentAt: Date;
  type: LegalRequestType;
  typeOther: string;
  title: string;
  details: string;
  priority: LegalPriority;
  version: number;
  changeNote?: string;
  attachmentIds: string[];
}): LegalMailOut {
  const lines = [
    r.version > 1 ? `نسخة معدلة (النسخة ${r.version}) من طلب قانوني` : 'طلب قانوني جديد',
    '',
    `رقم الطلب: ${r.number}`,
    `رمز الرد: ${r.replyToken}`,
    `الإدارة المرسلة: ${r.departmentNameAr}`,
    `اسم مقدم الطلب: ${r.requesterNameAr}`,
    `تاريخ الإرسال: ${riyadh(r.sentAt)} (${formatHijri(r.sentAt)})`,
    `نوع الطلب: ${LEGAL_REQUEST_TYPE_AR[r.type]}${r.type === 'other' && r.typeOther ? ` — ${r.typeOther}` : ''}`,
    `الأولوية: ${LEGAL_PRIORITY_AR[r.priority]}`,
    `عنوان الطلب: ${r.title}`,
    '',
    'تفاصيل الطلب:',
    r.details,
    ...(r.changeNote ? ['', 'التعديلات:', r.changeNote] : []),
    '',
    `المرفقات: ${r.attachmentIds.length ? `${r.attachmentIds.length} ملف` : 'لا يوجد'}`,
    '',
    '—',
    `للرد: أرسل ردك ومرفقاتك من بريدك المعتمد لدى الجمعية، مع إبقاء رقم الطلب ${r.number} ورمز الرد ${r.replyToken} في موضوع الرسالة.`,
  ];
  return { subject: subjectOf(r.number, r.replyToken, r.title), bodyText: lines.join('\n'), attachmentIds: r.attachmentIds };
}
