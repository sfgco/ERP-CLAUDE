import { Types } from 'mongoose';
import {
  SUS_ISSUED_REPORT_KIND_AR,
  SUS_REPORT_CLASSIFICATION,
  SUS_REPORT_DOCUMENT_TYPE,
  type CancelSusIssuedReportInput,
  type IssueSusReportInput,
  type ListSusIssuedReportsQuery,
  type SusIssuedReportKind,
} from '@eayni/shared';
import { cancelCode, issueAmendedCode, issueCode } from '../../core/coding';
import { recordAudit } from '../../core/audit/service';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { withTransaction } from '../../db';
import { objectIdsOf } from '../../core/coding/access';
import { OID, sustainabilityDepartmentId, wide } from './access';
import { readyCodingRegistry } from './coding';
import { annualHtmlOf, annualReport, type AnnualHtmlData } from './community.service';
import { canIssueReports, issuedMeta, periodEnded, type IssuedMeta } from './issuedReads';
import {
  annualXlsxOf,
  monthlyReportData,
  monthlyXlsxOf,
  type AnnualReportData,
  type MonthlyReportData,
} from './monthlyReport';
import { SusIssuedReport } from './model';

/**
 * «إصدار نهائي» of «التقرير الشهري» (`RPT-MON`) and «تقرير الاستدامة السنوي» (`RPT-ANN`) [SUS §2.1, §4, §11;
 * POL-ADM-001; DECISIONS §47 NUM2 — the owner's ruling]. Both reports are computed from the records each time they are
 * opened (§43 Q10), so the department's manager issues a finished period: a snapshot of the report as it is that moment,
 * which never changes, with its official code issued in the same transaction. A re-issue of a period with a live copy is
 * «إصدار معدّل» (a reason is required; the earlier copy becomes «مستبدل»); a cancellation keeps the code «ملغي».
 */
const RES = 'sustainability.reports';

const titleOf = (kind: SusIssuedReportKind, period: string) =>
  kind === 'monthly'
    ? `التقرير الشهري لقسم التنمية المستدامة والشراكات — ${period}`
    : `تقرير الاستدامة السنوي ${period}`;
/** The issued copy's page in the app: the report's page showing that copy. */
const linkOf = (kind: SusIssuedReportKind, period: string, id: string) =>
  kind === 'monthly'
    ? `/sustainability/monthly-report?period=${period}&issued=${id}`
    : `/sustainability/annual-report?year=${period}&issued=${id}`;

/** The report as the page reads it, without what belongs to the reader (rights, the issued panel). */
async function snapshotOf(req: AuthedRequest, kind: SusIssuedReportKind, period: string) {
  if (kind === 'monthly') return monthlyReportData(period);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { can, issued, canIssue, issuable, ...report } = await annualReport(req, Number(period));
  return report;
}

async function assertIssuer(req: AuthedRequest): Promise<void> {
  if (!(await canIssueReports(req))) throw forbidden('الإصدار النهائي للتقارير لمدير القسم');
}
/** Who reads the issued copies: whoever reads the reports — the department and the executive. */
async function assertReader(req: AuthedRequest): Promise<void> {
  if (!(await wide(req, RES, 'view'))) throw forbidden();
}

/**
 * «سجل الترميز» [DECISIONS §52 ز]: of these issued copies of one report, those the caller opens — the report page's own
 * check (`assertReader`: the department and the executive) over the copies that exist, in one query.
 */
export async function openableIssuedReportIds(
  req: AuthedRequest,
  kind: SusIssuedReportKind,
  ids: readonly string[],
): Promise<Set<string>> {
  const valid = objectIdsOf(ids);
  if (!valid.length || !(await wide(req, RES, 'view'))) return new Set();
  const rows = await SusIssuedReport.find({ _id: { $in: valid }, kind })
    .select('_id')
    .lean();
  return new Set(rows.map((r) => String(r._id)));
}

/** Also run by the route before the body is read (403 before 400 — QA API-2). */
export const requireReportIssuer = assertIssuer;

export async function issueReport(req: AuthedRequest, input: IssueSusReportInput, now = new Date()) {
  await assertIssuer(req);
  const { kind, period } = input;
  if (!periodEnded(kind, period, now))
    throw badRequest(
      kind === 'monthly' ? 'يصدر التقرير الشهري بعد انتهاء الشهر' : 'يصدر التقرير السنوي بعد انتهاء السنة',
      [{ path: 'period', message: 'الفترة لم تنته بعد' }],
    );
  const live = await SusIssuedReport.findOne({ kind, period, state: 'issued' }).select('-snapshot').lean();
  const reason = input.reason?.trim() ?? '';
  if (live && !reason)
    throw badRequest(`للفترة نسخة صادرة ${live.code}؛ اكتب سبب الإصدار المعدّل`, [
      { path: 'reason', message: 'سبب الإصدار المعدّل مطلوب' },
    ]);
  const snapshot = await snapshotOf(req, kind, period);
  const [departmentId, last] = await Promise.all([
    sustainabilityDepartmentId(),
    SusIssuedReport.findOne({ kind, period }).select('version').sort({ version: -1 }).lean(),
  ]);
  const actor = actorFrom(req);
  const documentType = SUS_REPORT_DOCUMENT_TYPE[kind];
  await readyCodingRegistry();
  try {
    const doc = await withTransaction(async (session) => {
      const id = new Types.ObjectId();
      const link = linkOf(kind, period, String(id));
      const title = titleOf(kind, period);
      let code: string;
      if (live) {
        // Control 6: the new copy takes a new number linked to the one it replaces, which becomes «مستبدل».
        code = (
          await issueAmendedCode(
            { code: live.code, documentType, documentId: String(live._id) },
            { reason, documentId: String(id), title, departmentId, link },
            actor,
            session,
          )
        ).code;
        const moved = await SusIssuedReport.updateOne(
          { _id: live._id, state: 'issued' },
          { $set: { state: 'superseded', supersededById: id, supersededByCode: code, supersededAt: now } },
          { session },
        );
        if (moved.modifiedCount !== 1) throw conflict('تغيّرت النسخة الصادرة للتو؛ حدّث الصفحة');
      } else
        code = (
          await issueCode(
            {
              classification: SUS_REPORT_CLASSIFICATION[kind],
              documentType,
              documentId: String(id),
              title,
              departmentId,
              link,
            },
            actor,
            session,
          )
        ).code;
      const [row] = await SusIssuedReport.create(
        [
          {
            _id: id,
            kind,
            period,
            version: (last?.version ?? 0) + 1,
            code,
            state: 'issued',
            snapshot,
            departmentId,
            ...(live ? { amendsId: live._id, amendsCode: live.code, amendmentReason: reason } : {}),
            issuedByUserId: req.auth.user._id,
            issuedByName: req.auth.user.displayNameAr,
            issuedAt: now,
          },
        ],
        { session, ordered: true },
      );
      await recordAudit(
        actor,
        {
          action: 'approve',
          resource: RES,
          resourceId: String(id),
          after: {
            kind,
            period,
            version: row!.version,
            code,
            ...(live ? { amends: live.code, reason } : {}),
          },
          meta: { issued: `${kind}:${period}` },
        },
        session,
      );
      return row!;
    });
    return issuedMeta(doc.toObject());
  } catch (err) {
    // Two issues of one period at once: the one-live-copy index lets one through.
    if ((err as { code?: number }).code === 11000) throw conflict('صدرت نسخة لهذه الفترة للتو؛ حدّث الصفحة');
    throw err;
  }
}

/** «إلغاء الإصدار»: the copy and its code stay; the state becomes «ملغي» with the reason (control 5). */
export async function cancelIssuedReport(
  req: AuthedRequest,
  id: string,
  input: CancelSusIssuedReportInput,
  now = new Date(),
) {
  await assertIssuer(req);
  const row = OID.test(id) ? await SusIssuedReport.findById(id).select('-snapshot').lean() : null;
  if (!row) throw notFound();
  if (row.state !== 'issued')
    throw conflict(
      row.state === 'cancelled'
        ? `النسخة ${row.code} ملغاة من قبل`
        : `النسخة ${row.code} مستبدلة بإصدار معدّل`,
    );
  const actor = actorFrom(req);
  const reason = input.reason.trim();
  const kind = row.kind as SusIssuedReportKind;
  await withTransaction(async (session) => {
    await cancelCode(
      { code: row.code, documentType: SUS_REPORT_DOCUMENT_TYPE[kind], documentId: id },
      reason,
      actor,
      session,
    );
    const r = await SusIssuedReport.updateOne(
      { _id: row._id, state: 'issued' },
      {
        $set: {
          state: 'cancelled',
          cancelReason: reason,
          cancelledAt: now,
          cancelledByUserId: req.auth.user._id,
          cancelledByName: req.auth.user.displayNameAr,
        },
      },
      { session },
    );
    if (r.modifiedCount !== 1) throw conflict('تغيّرت النسخة الصادرة للتو؛ حدّث الصفحة');
    await recordAudit(
      actor,
      {
        action: 'transition',
        resource: RES,
        resourceId: id,
        before: { state: 'issued' },
        after: { state: 'cancelled', reason },
        meta: { code: row.code, issued: `${kind}:${row.period}` },
      },
      session,
    );
  });
  return issuedMeta((await SusIssuedReport.findById(id).select('-snapshot').lean())!);
}

export async function listIssuedReports(req: AuthedRequest, q: ListSusIssuedReportsQuery) {
  await assertReader(req);
  const rows = await SusIssuedReport.find({
    ...(q.kind ? { kind: q.kind } : {}),
    ...(q.period ? { period: q.period } : {}),
  })
    .select('-snapshot')
    .sort({ issuedAt: -1, _id: -1 })
    .limit(500)
    .lean();
  return { items: rows.map(issuedMeta), total: rows.length, canIssue: await canIssueReports(req) };
}

async function loadIssued(req: AuthedRequest, id: string) {
  await assertReader(req);
  const row = OID.test(id) ? await SusIssuedReport.findById(id).lean() : null;
  if (!row) throw notFound();
  return row;
}

/** An issued copy with its snapshot: the page shows it as it was issued. */
export async function getIssuedReport(req: AuthedRequest, id: string) {
  const row = await loadIssued(req, id);
  return { ...issuedMeta(row), report: row.snapshot as Record<string, unknown> };
}

const stampOf = (m: IssuedMeta) => ({
  code: m.code,
  issuedAt: m.issuedAt,
  state: m.state,
  stateAr: m.state === 'superseded' && m.supersededByCode ? `${m.stateAr} ${m.supersededByCode}` : m.stateAr,
  note: m.state === 'cancelled' ? m.cancelReason : undefined,
});

/** The issued copy's Excel, with its code on top: the monthly report's layout or the annual one's. */
export async function issuedReportXlsx(
  req: AuthedRequest,
  id: string,
): Promise<{ file: Buffer; name: string }> {
  const row = await loadIssued(req, id);
  if (!(await wide(req, RES, 'export'))) throw forbidden('تصدير التقارير لمدير القسم والإدارة التنفيذية');
  const meta = issuedMeta(row);
  const file =
    meta.kind === 'monthly'
      ? await monthlyXlsxOf(row.snapshot as MonthlyReportData, stampOf(meta))
      : await annualXlsxOf(row.snapshot as AnnualReportData, stampOf(meta));
  await recordAudit(actorFrom(req), {
    action: 'export',
    resource: RES,
    resourceId: id,
    meta: { code: meta.code, format: 'xlsx' },
  });
  return { file, name: `${meta.code}.xlsx` };
}

/** The issued annual report's printable page, with its code. */
export async function issuedReportHtml(req: AuthedRequest, id: string): Promise<string> {
  const row = await loadIssued(req, id);
  const meta = issuedMeta(row);
  if (meta.kind !== 'annual')
    throw badRequest(`لا صفحة طباعة لـ«${SUS_ISSUED_REPORT_KIND_AR[meta.kind]}»؛ صدّره Excel`);
  await recordAudit(actorFrom(req), {
    action: 'export',
    resource: RES,
    resourceId: id,
    meta: { code: meta.code, format: 'html' },
  });
  return annualHtmlOf(row.snapshot as AnnualHtmlData, stampOf(meta));
}
