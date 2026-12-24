import { Types } from 'mongoose';
import {
  OPS_CODING_DOCUMENT_TYPES,
  OPS_ISSUED_REPORT_STATE_AR,
  OPS_MONTHLY_REPORT_CLASSIFICATION,
  OPS_REPORT_ISSUE_FIRST_PERIOD,
  opsMonthBeforeStart,
  opsMonthEnded,
  opsMonthlyReportTitle,
  type AmendOpsMonthlyReportInput,
  type CancelOpsMonthlyReportInput,
  type IssueOpsMonthlyReportInput,
  type ListOpsIssuedReportsQuery,
  type OpsIssuedReportState,
} from '@eayni/shared';
import {
  cancelCode,
  ensureCodingRegistry,
  issueAmendedCode,
  issueCode,
  objectIdsOf,
} from '../../core/coding';
import { recordAudit } from '../../core/audit/service';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { riyadhPeriod } from '../../core/kpi/service';
import { withTransaction } from '../../db';
import { OID, assertManager, opsReach, perm, riyadhDay } from './access';
import { OPS_ONE_ISSUED_PER_PERIOD, OpsIssuedReport, type OpsIssuedReportDoc } from './model';
import {
  assertReader,
  buildMonthlyReport,
  canReadReportFiles,
  monthlyReportWorkbook,
  type MonthlyReportData,
} from './monthlyReport';
import { opsDepartmentId } from './people';

/**
 * NUM2 — «التقرير الشهري» in the coding policy [POL-ADM-001; OPS §5, §6; DECISIONS §47 «NUM2: التشغيل»]. The report is
 * computed live (a draft); «إصدار نهائي» of an ended month — the Operations manager's only — stores the month's report as
 * an issued snapshot that never changes and takes its official code `RPT-MON-YYYY-NNN` from the coding core in the same
 * transaction. One issued report per month: a change is «إصدار معدّل» (a new snapshot and a new code linked to the
 * original, which becomes «مستبدل بإصدار معدّل»); a cancellation keeps the code, «ملغي» with its reason. Operations never
 * makes a number.
 */
const TYPE = OPS_CODING_DOCUMENT_TYPES.monthlyReport;
const ISSUER = 'الإصدار النهائي للتقرير الشهري لمدير التشغيل';
const link = (id: string) => `/ops/monthly-report?issued=${id}`;

type Row = OpsIssuedReportDoc & { _id: Types.ObjectId };

/** A row as the list and the page read it — never the snapshot (the page asks for it by id). */
function view(r: Row) {
  const state = r.state as OpsIssuedReportState;
  return {
    _id: String(r._id),
    /** The kind of report (`monthly`); the frozen figures are `report` on the one report's page. */
    kind: r.report,
    period: r.period,
    code: r.code,
    issuedAt: r.issuedAt,
    issuedByName: r.issuedByName ?? '',
    state,
    stateAr: OPS_ISSUED_REPORT_STATE_AR[state],
    amendsId: r.amendsId ? String(r.amendsId) : null,
    amendsCode: r.amendsCode ?? null,
    amendmentReason: r.amendmentReason ?? '',
    amendedById: r.amendedById ? String(r.amendedById) : null,
    amendedByCode: r.amendedByCode ?? null,
    supersededAt: r.supersededAt ?? null,
    cancelledAt: r.cancelledAt ?? null,
    cancelledByName: r.cancelledByName ?? '',
    cancelReason: r.cancelReason ?? '',
    link: link(String(r._id)),
  };
}
export type OpsIssuedReportView = ReturnType<typeof view>;

async function isManager(req: AuthedRequest): Promise<boolean> {
  return (await opsReach(req)).manager;
}

/** The department the register names as responsible: Operations. */
async function departmentOrFail(): Promise<string> {
  const id = await opsDepartmentId();
  if (!id) throw badRequest('قسم التشغيل غير موجود في الهيكل التنظيمي');
  return id;
}

/** The month's report as the page reads it, frozen as JSON at the issue. */
async function snapshotOf(period: string, now: Date): Promise<string> {
  return JSON.stringify(await buildMonthlyReport(period, now));
}

const alreadyIssued = (period: string, code?: string) =>
  conflict(`لتقرير ${period} إصدار نهائي${code ? ` ${code}` : ''}؛ التعديل يكون بـ«إصدار معدّل» بسبب`);

/** A duplicate key on the index that keeps one issued report per month — and no other index. */
function isOncePerMonthDuplicate(err: unknown): boolean {
  const e = err as { code?: number; message?: string; keyPattern?: Record<string, unknown> };
  if (e?.code !== 11000) return false;
  if (String(e.message ?? '').includes(OPS_ONE_ISSUED_PER_PERIOD)) return true;
  const keys = Object.keys(e.keyPattern ?? {}).sort();
  return keys.length === 2 && keys[0] === 'period' && keys[1] === 'report';
}

/** A second issue of a month racing the first meets the partial unique index: one issued report per month. */
async function oncePerMonth<T>(period: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (isOncePerMonthDuplicate(err)) throw alreadyIssued(period);
    throw err;
  }
}

/** The month may be issued: ended in Riyadh, and not before the first month of the policy. */
function assertIssuable(period: string, now: Date): void {
  if (opsMonthBeforeStart(period))
    throw badRequest(`أول شهر يُصدر تقريره ${OPS_REPORT_ISSUE_FIRST_PERIOD}`, [
      { path: 'period', message: `الشهر قبل ${OPS_REPORT_ISSUE_FIRST_PERIOD}` },
    ]);
  if (!opsMonthEnded(period, riyadhPeriod(now)))
    throw badRequest('يُصدر تقرير الشهر بعد انتهائه', [{ path: 'period', message: 'الشهر لم ينتهِ بعد' }]);
}

/** The issued report the caller acts on: found, and still the month's issued one. */
async function liveRow(id: string): Promise<Row> {
  const row = OID.test(id) ? await OpsIssuedReport.findOne({ _id: id, report: 'monthly' }).lean() : null;
  if (!row) throw notFound('التقرير الصادر غير موجود');
  if (row.state !== 'issued')
    throw conflict(
      `التقرير ${row.code} حالته «${OPS_ISSUED_REPORT_STATE_AR[row.state as OpsIssuedReportState]}»؛ لا يُعدَّل ولا يُلغى`,
    );
  return row as Row;
}

// ---- Reading --------------------------------------------------------------------------------------------------------
/** «التقارير الصادرة»: code, month, issue date, issuer and state — whoever reads the monthly report. */
export async function listIssuedReports(req: AuthedRequest, q: ListOpsIssuedReportsQuery) {
  await assertReader(req);
  const rows = await OpsIssuedReport.find({ report: 'monthly', ...(q.period ? { period: q.period } : {}) })
    .select('-snapshot')
    .sort({ period: -1, issuedAt: -1 })
    .limit(500)
    .lean();
  return { items: (rows as Row[]).map(view), canAct: await isManager(req) };
}

/**
 * «سجل الترميز» [DECISIONS §52 ز]: of these issued reports, those the caller opens — the report page's own check (its
 * readers: the Operations manager and the executive) over the reports that exist, in one query.
 */
export async function openableIssuedReportIds(
  req: AuthedRequest,
  ids: readonly string[],
): Promise<Set<string>> {
  const valid = objectIdsOf(ids);
  if (!valid.length || !(await canReadReportFiles(req))) return new Set();
  const rows = await OpsIssuedReport.find({ _id: { $in: valid }, report: 'monthly' })
    .select('_id')
    .lean();
  return new Set(rows.map((r) => String(r._id)));
}

/** One issued report with its frozen figures, exactly as they were at the issue. */
export async function getIssuedReport(req: AuthedRequest, id: string) {
  await assertReader(req);
  const row = OID.test(id) ? await OpsIssuedReport.findOne({ _id: id, report: 'monthly' }).lean() : null;
  if (!row) throw notFound('التقرير الصادر غير موجود');
  const [manager, canExport] = await Promise.all([
    isManager(req),
    perm(req, 'ops.reports', 'export').then(Boolean),
  ]);
  return {
    ...view(row as Row),
    report: JSON.parse(row.snapshot) as MonthlyReportData,
    canAct: manager && row.state === 'issued',
    canExport,
  };
}

/** The Excel of an issued report: its frozen figures, its code and state at the head. */
export async function issuedReportXlsx(
  req: AuthedRequest,
  id: string,
): Promise<{ file: Buffer; name: string }> {
  if (!(await perm(req, 'ops.reports', 'export')))
    throw forbidden('تصدير التقرير الشهري لمدير التشغيل والإدارة التنفيذية');
  const r = await getIssuedReport(req, id);
  const file = await monthlyReportWorkbook(r.report, {
    draft: false,
    code: r.code,
    stateAr: r.stateAr,
    issuedAt: riyadhDay(new Date(r.issuedAt)),
    issuedByName: r.issuedByName,
    amendsCode: r.amendsCode,
    amendmentReason: r.amendmentReason,
    amendedByCode: r.amendedByCode,
    cancelReason: r.state === 'cancelled' ? r.cancelReason : '',
  });
  await recordAudit(actorFrom(req), {
    action: 'export',
    resource: 'ops.reports',
    resourceId: r._id,
    after: { period: r.period, code: r.code },
  });
  return { file, name: `${r.code}.xlsx` };
}

// ---- «إصدار نهائي» ------------------------------------------------------------------------------------------------
/**
 * The month's official report: an ended month only, once (a change is «إصدار معدّل»). The snapshot is computed first;
 * the code, the issued row and the audit entry commit — or roll back — together.
 */
export async function issueMonthlyReport(
  req: AuthedRequest,
  input: IssueOpsMonthlyReportInput,
  now: Date = new Date(),
) {
  await assertManager(req, ISSUER);
  const { period } = input;
  assertIssuable(period, now);
  const live = await OpsIssuedReport.findOne({ report: 'monthly', period, state: 'issued' })
    .select('code')
    .lean();
  if (live) throw alreadyIssued(period, live.code);
  const [departmentId, snapshot] = await Promise.all([departmentOrFail(), snapshotOf(period, now)]);
  // The policy's codes are seeded on every start; a transaction does not see rows written after its first read.
  await ensureCodingRegistry();
  const actor = actorFrom(req);
  return oncePerMonth(period, () =>
    withTransaction(async (session) => {
      // Again inside the transaction: an issue that committed since the check above is seen here, before a number.
      const raced = await OpsIssuedReport.exists({ report: 'monthly', period, state: 'issued' }).session(
        session ?? null,
      );
      if (raced) throw alreadyIssued(period);
      const id = new Types.ObjectId();
      const code = await issueCode(
        {
          classification: OPS_MONTHLY_REPORT_CLASSIFICATION,
          documentType: TYPE,
          documentId: String(id),
          title: opsMonthlyReportTitle(period),
          departmentId,
          link: link(String(id)),
        },
        actor,
        session,
        now,
      );
      const [doc] = await OpsIssuedReport.create(
        [
          {
            _id: id,
            report: 'monthly',
            period,
            code: code.code,
            snapshot,
            issuedAt: now,
            issuedByUserId: req.auth.user._id,
            issuedByName: req.auth.user.displayNameAr ?? '',
            state: 'issued',
          },
        ],
        { session },
      );
      await recordAudit(
        actor,
        {
          action: 'create',
          resource: 'ops.reports',
          resourceId: String(id),
          after: { report: 'monthly', period, code: code.code, state: 'issued' },
          meta: { issued: true },
        },
        session,
      );
      return view(doc!.toObject() as Row);
    }),
  );
}

/**
 * «إصدار معدّل»: a new snapshot of the same month with a new code linked to the original (control 6). The original
 * leaves «صادر» first — a month has one issued report — and becomes «مستبدل بإصدار معدّل»; its figures stay as issued.
 */
export async function amendMonthlyReport(
  req: AuthedRequest,
  id: string,
  input: AmendOpsMonthlyReportInput,
  now: Date = new Date(),
) {
  await assertManager(req, ISSUER);
  const original = await liveRow(id);
  const [departmentId, snapshot] = await Promise.all([departmentOrFail(), snapshotOf(original.period, now)]);
  // An amended version is a substantive change (control 6): with the same figures it would only spend a number.
  if (snapshot === original.snapshot)
    throw badRequest('لم يتغير شيء في أرقام التقرير', [
      { path: 'reason', message: 'لم يتغير شيء في أرقام التقرير منذ إصداره' },
    ]);
  await ensureCodingRegistry();
  const actor = actorFrom(req);
  return oncePerMonth(original.period, () =>
    withTransaction(async (session) => {
      const newId = new Types.ObjectId();
      const superseded = await OpsIssuedReport.findOneAndUpdate(
        { _id: original._id, state: 'issued' },
        { $set: { state: 'superseded', supersededAt: now, amendedById: newId } },
        { returnDocument: 'after', session },
      ).lean();
      if (!superseded) throw conflict('تغيّرت حالة التقرير للتو؛ حدّث الصفحة');
      const code = await issueAmendedCode(
        { code: original.code, documentType: TYPE, documentId: String(original._id) },
        {
          reason: input.reason,
          documentId: String(newId),
          title: opsMonthlyReportTitle(original.period),
          departmentId,
          link: link(String(newId)),
        },
        actor,
        session,
        now,
      );
      await OpsIssuedReport.updateOne(
        { _id: original._id },
        { $set: { amendedByCode: code.code } },
        { session },
      );
      const [doc] = await OpsIssuedReport.create(
        [
          {
            _id: newId,
            report: 'monthly',
            period: original.period,
            code: code.code,
            snapshot,
            issuedAt: now,
            issuedByUserId: req.auth.user._id,
            issuedByName: req.auth.user.displayNameAr ?? '',
            state: 'issued',
            amendsId: original._id,
            amendsCode: original.code,
            amendmentReason: input.reason,
          },
        ],
        { session },
      );
      await recordAudit(
        actor,
        {
          action: 'create',
          resource: 'ops.reports',
          resourceId: String(newId),
          after: { report: 'monthly', period: original.period, code: code.code, state: 'issued' },
          meta: { amends: original.code, reason: input.reason },
        },
        session,
      );
      await recordAudit(
        actor,
        {
          action: 'transition',
          resource: 'ops.reports',
          resourceId: String(original._id),
          before: { state: 'issued' },
          after: { state: 'superseded', amendedByCode: code.code },
          meta: { from: 'issued', to: 'superseded', reason: input.reason },
        },
        session,
      );
      return view(doc!.toObject() as Row);
    }),
  );
}

/** «إلغاء»: the issued report keeps its code, «ملغي» with the reason (control 5); its snapshot stays readable. */
export async function cancelMonthlyReport(
  req: AuthedRequest,
  id: string,
  input: CancelOpsMonthlyReportInput,
  now: Date = new Date(),
) {
  await assertManager(req, ISSUER);
  const row = await liveRow(id);
  const actor = actorFrom(req);
  return withTransaction(async (session) => {
    const after = await OpsIssuedReport.findOneAndUpdate(
      { _id: row._id, state: 'issued' },
      {
        $set: {
          state: 'cancelled',
          cancelledAt: now,
          cancelledByUserId: req.auth.user._id,
          cancelledByName: req.auth.user.displayNameAr ?? '',
          cancelReason: input.reason,
        },
      },
      { returnDocument: 'after', session },
    ).lean();
    if (!after) throw conflict('تغيّرت حالة التقرير للتو؛ حدّث الصفحة');
    await cancelCode(
      { code: row.code, documentType: TYPE, documentId: String(row._id) },
      input.reason,
      actor,
      session,
      now,
    );
    await recordAudit(
      actor,
      {
        action: 'transition',
        resource: 'ops.reports',
        resourceId: String(row._id),
        before: { state: 'issued' },
        after: { state: 'cancelled', cancelReason: input.reason },
        meta: { from: 'issued', to: 'cancelled', code: row.code, reason: input.reason },
      },
      session,
    );
    return view(after as Row);
  });
}
