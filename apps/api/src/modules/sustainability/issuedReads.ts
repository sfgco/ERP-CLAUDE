import {
  SUS_ISSUED_REPORT_KIND_AR,
  SUS_ISSUED_REPORT_STATE_AR,
  type SusIssuedReportKind,
  type SusIssuedReportState,
} from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { riyadhPeriod } from '../../core/kpi/service';
import { wide } from './access';
import { SusIssuedReport } from './model';

/**
 * The issued copies of «التقرير الشهري» and «تقرير الاستدامة السنوي» as the pages read them [POL-ADM-001; DECISIONS §47
 * NUM2]: the period's live copy with its code, and every earlier one. Read-only; issuing is `issuedReports.ts`.
 */
export const REPORT_ISSUE_RESOURCE = 'sustainability.reports.issue';

/** «إصدار نهائي» is the department manager's (`sustainability.reports.issue` approve) — «مؤقت حتى اعتماد المالك». */
export async function canIssueReports(req: AuthedRequest): Promise<boolean> {
  return wide(req, REPORT_ISSUE_RESOURCE, 'approve');
}

/** A month or a year is issued once it has ended: its figures no longer move (DECISIONS §47 NUM2). */
export function periodEnded(kind: SusIssuedReportKind, period: string, now = new Date()): boolean {
  const month = riyadhPeriod(now);
  return kind === 'monthly' ? period < month : Number(period) < Number(month.slice(0, 4));
}

/** What an exported issued copy prints of its code [POL-ADM-001; DECISIONS §47 NUM2]. */
export interface IssuedStamp {
  code: string;
  issuedAt: Date;
  state: string;
  stateAr: string;
  note?: string;
}
/** A live export: no number of its own, and it names the period's issued copy when there is one (its figures may differ). */
export interface LiveStamp {
  live: true;
  issuedCode: string | null;
}
export type ReportStamp = IssuedStamp | LiveStamp;
export const isLive = (s: ReportStamp): s is LiveStamp => 'live' in s;
/** The line a live export carries where an issued copy carries its number. */
export const liveNumberLine = (s: LiveStamp) =>
  s.issuedCode
    ? `أرقام حية محسوبة الآن، وليست النسخة الصادرة ${s.issuedCode}`
    : 'تقرير محسوب غير صادر — بلا رقم رسمي';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
export function issuedMeta(r: Row) {
  const state = r.state as SusIssuedReportState;
  const kind = r.kind as SusIssuedReportKind;
  return {
    _id: String(r._id),
    kind,
    kindAr: SUS_ISSUED_REPORT_KIND_AR[kind],
    period: r.period as string,
    version: r.version as number,
    code: r.code as string,
    state,
    stateAr: SUS_ISSUED_REPORT_STATE_AR[state],
    issuedAt: r.issuedAt as Date,
    issuedByName: (r.issuedByName ?? '') as string,
    amendsCode: (r.amendsCode ?? null) as string | null,
    amendmentReason: (r.amendmentReason ?? '') as string,
    supersededByCode: (r.supersededByCode ?? null) as string | null,
    supersededAt: (r.supersededAt ?? null) as Date | null,
    cancelReason: (r.cancelReason ?? '') as string,
    cancelledAt: (r.cancelledAt ?? null) as Date | null,
    cancelledByName: (r.cancelledByName ?? '') as string,
  };
}
export type IssuedMeta = ReturnType<typeof issuedMeta>;

/** The period's issued copies, newest first, and the live one. */
export async function issuedOf(kind: SusIssuedReportKind, period: string) {
  const rows = await SusIssuedReport.find({ kind, period }).select('-snapshot').sort({ version: -1 }).lean();
  const history = rows.map(issuedMeta);
  return { current: history.find((h) => h.state === 'issued') ?? null, history };
}

/** What the live page adds: the issued copies, whether the caller may issue, and whether the period may be issued. */
export async function issuedPanel(req: AuthedRequest, kind: SusIssuedReportKind, period: string) {
  const [issued, canIssue] = await Promise.all([issuedOf(kind, period), canIssueReports(req)]);
  return { issued, canIssue, issuable: periodEnded(kind, period) };
}
