import { z } from 'zod';
import { requiredAr, strictAr } from './common';

/**
 * NUM2 — Operations' documents in the coding policy [POL-ADM-001; OPS §5, §6; DECISIONS §47 «NUM2: التشغيل»]. Only
 * «التقرير الشهري» is a document: it takes `RPT-MON` at its «إصدار نهائي», an issued snapshot of an ended month that
 * never changes. The code is issued by the coding core (`issueCode`) inside the issue's transaction, never here. The
 * operational records (requests, visits, deliveries, containers, vehicles, receipts) keep their own numbers (C2).
 */
export const OPS_CODING_DOCUMENT_TYPES = { monthlyReport: 'ops.monthlyReport' } as const;

/** «التقارير — شهري». Operations has no quarterly or annual report and no customer report (DECISIONS §47 NUM2). */
export const OPS_MONTHLY_REPORT_CLASSIFICATION = 'RPT-MON';

/**
 * The state of an issued report, kept beside its code's state in «سجل الترميز»: `issued` — the month's official report;
 * `superseded` — an amended version replaced it (control 6); `cancelled` — cancelled with its reason, its code kept
 * (control 5). A month has at most one `issued` report.
 */
export const OPS_ISSUED_REPORT_STATES = ['issued', 'superseded', 'cancelled'] as const;
export type OpsIssuedReportState = (typeof OPS_ISSUED_REPORT_STATES)[number];
export const OPS_ISSUED_REPORT_STATE_AR: Record<OpsIssuedReportState, string> = {
  issued: 'صادر',
  superseded: 'مستبدل بإصدار معدّل',
  cancelled: 'ملغي',
};

const month = z
  .string(requiredAr('اختر الشهر', 'الشهر بصيغة YYYY-MM'))
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'الشهر بصيغة YYYY-MM');

/**
 * A month may be issued once it has ended in Riyadh: `period` before the current month (DECISIONS §47 NUM2 — «الشهر
 * المنتهي فقط»). Both in `YYYY-MM`, so the comparison is the string order.
 */
export const opsMonthEnded = (period: string, currentPeriod: string): boolean => period < currentPeriod;

/**
 * The first month whose report may be issued: December 2026, the month POL-ADM-001 reached the cooperative — no
 * Operations data exists before it (DECISIONS §47 NUM2 — «أول شهر يُصدر», «مؤقت حتى اعتماد المالك»).
 */
export const OPS_REPORT_ISSUE_FIRST_PERIOD = '2026-12';
export const opsMonthBeforeStart = (period: string): boolean => period < OPS_REPORT_ISSUE_FIRST_PERIOD;

/** The title the report carries in «سجل الترميز». */
export const opsMonthlyReportTitle = (period: string): string => `التقرير الشهري — التشغيل — ${period}`;

/** «إصدار نهائي»: the month only — the figures are the system's, never sent by the caller. */
export const issueOpsMonthlyReportSchema = z
  .object({ period: month })
  .apply(strictAr, 'لا يُقبل رقم أو حقل غير معروف: النظام يحسب التقرير ويصدر رمزه');
export type IssueOpsMonthlyReportInput = z.infer<typeof issueOpsMonthlyReportSchema>;

const reason = (required: string) =>
  z.string(requiredAr(required)).trim().min(1, required).max(500, 'السبب لا يتجاوز 500 حرف');

/** «إصدار معدّل» of an issued report: a new snapshot of the same month, with the reason (control 6). */
export const amendOpsMonthlyReportSchema = z
  .object({ reason: reason('سبب الإصدار المعدّل مطلوب') })
  .apply(strictAr, 'لا يُقبل رقم أو حقل غير معروف: النظام يحسب التقرير ويصدر رمزه');
export type AmendOpsMonthlyReportInput = z.infer<typeof amendOpsMonthlyReportSchema>;

/** «إلغاء» of an issued report: it keeps its code, «ملغي» with the reason (control 5). */
export const cancelOpsMonthlyReportSchema = z.object({ reason: reason('سبب الإلغاء مطلوب') }).strict();
export type CancelOpsMonthlyReportInput = z.infer<typeof cancelOpsMonthlyReportSchema>;

/** The issued reports, all or one month's. */
export const listOpsIssuedReportsQuerySchema = z.object({ period: month.optional() }).strict();
export type ListOpsIssuedReportsQuery = z.infer<typeof listOpsIssuedReportsQuerySchema>;
