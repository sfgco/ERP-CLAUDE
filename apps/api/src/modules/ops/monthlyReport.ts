import {
  OPS_APP_COUNT_SOURCE_AR,
  OPS_ISSUED_REPORT_STATE_AR,
  OPS_MONTHLY_BLOCKS,
  OPS_MONTHLY_BLOCK_AR,
  OPS_MONTHLY_BLOCK_DEPARTMENTS,
  OPS_MONTHLY_SALES_ROW_AR,
  OPS_UNPLACED_AREA,
  TARGET_STATUS_AR,
  normalizeArabic,
  opsErrorRateMeasure,
  opsMonthBeforeStart,
  opsMonthEnded,
  opsOnTimeMeasure,
  type OpsAppCountSource,
  type OpsIssuedReportState,
  type OpsMonthlyBlock,
  type OpsMonthlyNoteSection,
  type OpsMonthlySalesRow,
  type OpsReportArea,
  type SaveOpsAppCountsInput,
  type SaveOpsMonthlyEvidenceInput,
  type SaveOpsMonthlyNoteInput,
  type TargetDirection,
} from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { AppError, badRequest, conflict, forbidden } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { claimAttachments } from '../../core/files/service';
import { toLayoutXlsx, type LayoutBlock } from '../../core/export/service';
import { riyadhPeriod } from '../../core/kpi/service';
import { getSetting } from '../../core/settings/service';
import { moduleTarget, moduleValue } from '../../core/targets/modules';
import { targetStatus } from '../../core/targets/service';
import { withTransaction } from '../../db';
import { soldRevenueByPlace } from '../finance/reads';
import { complaintTransfersTo, ratingFacts } from '../cs/reads';
import { scrapDirection } from '../sales/scrapFinance';
import { assertManager, perm, userNames } from './access';
import { jobFilter, syncJobs } from './jobs.service';
import { OpsIssuedReport, OpsJob, OpsReportEntry, OpsVisit } from './model';
import { opsManagerUserIds } from './people';
import { WeightReceipt } from './weights/model';

/**
 * «التقرير الشهري» [OPS §5, §6; the reviewer's template «التقرير الشهري لقسم إدارة المشاريع»; DECISIONS §44 N5 — Q17–Q30,
 * Q48–Q50, O3–O5, O8]: the template's head and its three sections, in its order, computed live from the records every time
 * it is opened — a live draft, not the official report: an ended month is made official by «إصدار نهائي» (`coding.ts`,
 * an issued snapshot with its `RPT-MON` code — DECISIONS §47 «NUM2: التشغيل»). Nothing is typed but the manager's «ملاحظات» under two sections, the typed reference and
 * files beside «موقع الشاهد», and the three counts of «التطبيق» until the app is linked — each kept as append-only versions.
 *  - «رضاء العملاء» is Customer Service's read (CS-b): counts and the rate only; the two repeated figures stay «—».
 *  - «تنفيذ الطلبات في الوقت»: four blocks, each computed apart; the three computed ones add up to the intake of the month.
 *  - «مبيعات السكراب والورق»: the weight that left, in tons on screen, from the stored kilograms; revenue is Finance's
 *    (FIN-a), read-only; the columns are the report's areas, then «غير محددة», then «المجموع».
 */

const lastDayOf = (month: string) =>
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
const bp = (n: number, of: number) => (of > 0 ? Math.round((n * 10_000) / of) : null);

// ---- The typed cells: one per month and key, as versions -----------------------------------------------------------
type EntryKind = 'note' | 'evidence' | 'app_counts';
export interface EntryVersion {
  version: number;
  text: string;
  counts?: { total: number; onTime: number; errors: number } | null;
  source?: OpsAppCountSource | null;
  sourceAr?: string;
  attachmentIds: string[];
  byName: string;
  at: Date;
}
export interface EntryCell {
  current: EntryVersion | null;
  versions: EntryVersion[];
}
const EMPTY_CELL: EntryCell = { current: null, versions: [] };

async function entriesOf(period: string) {
  const rows = await OpsReportEntry.find({ report: 'monthly', period }).sort({ version: -1 }).lean();
  const names = await userNames(rows.filter((r) => !r.byName).map((r) => r.byUserId));
  const cells = new Map<string, EntryCell>();
  for (const r of rows) {
    const k = `${r.kind}|${r.key}`;
    const cell = cells.get(k) ?? { current: null, versions: [] };
    const source = (r.source ?? null) as OpsAppCountSource | null;
    cell.versions.push({
      version: r.version,
      text: r.text ?? '',
      counts:
        r.counts && typeof r.counts.total === 'number'
          ? { total: r.counts.total, onTime: r.counts.onTime ?? 0, errors: r.counts.errors ?? 0 }
          : null,
      source,
      sourceAr: source ? OPS_APP_COUNT_SOURCE_AR[source] : undefined,
      attachmentIds: (r.attachmentIds ?? []).map(String),
      byName: r.byName ?? names.get(String(r.byUserId)) ?? '',
      at: r.at,
    });
    cells.set(k, cell);
  }
  // The newest version is the cell's value; a version with no text, counts or file withdraws it (the versions stay).
  for (const cell of cells.values()) {
    const top = cell.versions[0];
    cell.current = top && (top.text || top.counts || top.attachmentIds.length) ? top : null;
  }
  return (kind: EntryKind, key: string): EntryCell => cells.get(`${kind}|${key}`) ?? EMPTY_CELL;
}

// ---- «تنفيذ الطلبات في الوقت» ---------------------------------------------------------------------------------------
/** `source`: the first visit was cancelled with its request by the source (QA owner FLW-13) — no Operations failure. */
type Fact = 'yes' | 'no' | 'pending' | 'unknown' | 'source';
export interface BlockError {
  kind: 'visit_not_done' | 'late' | 'rejected' | 'complaint';
  number?: string;
  link?: string;
}
export interface BlockRequest {
  number: string;
  link: string;
  referredAt: Date;
  beneficiaryName: string;
  serviceAr: string;
  stateAr: string;
  /** «جُدولت ضمن المهلة» and «تمت في يومها» — `unknown` for a request whose visits predate the stored facts. */
  scheduled: Fact;
  done: Fact;
  onTime: boolean;
  errors: BlockError[];
}
interface TargetView {
  value: number | null;
  minValue: number | null;
  maxValue: number | null;
  status: string | null;
  statusAr: string | null;
  achievementBp: number | null;
}
export interface BlockView {
  key: OpsMonthlyBlock;
  labelAr: string;
  /** «التطبيق»: typed by the Operations manager until the app is linked (Q30 (b)). */
  typed: boolean;
  total: number | null;
  onTime: number | null;
  /** Requests whose visits predate the stored facts: their on-time figures are «—», and so is the block's rate. */
  unknown: number;
  /** QA owner FLW-13: requests whose first visit was cancelled with the request by its source — out of the on-time rate. */
  bySource: number;
  onTimeBp: number | null;
  errors: number | null;
  /** Customer Service transfers to Operations of type «شكوى» in the month — counted in «التشغيل» (§35 Q8), not listed. */
  complaints: number;
  errorBp: number | null;
  onTimeTarget: TargetView | null;
  errorTarget: TargetView | null;
  /** The intake with the block's filter — its count equals «إجمالي الطلبات». */
  intakeLink: string | null;
  requests: BlockRequest[];
  entry: EntryCell | null;
}

async function targetOf(
  period: string,
  measure: string,
  direction: TargetDirection,
  actual: number | null,
): Promise<TargetView | null> {
  const t = await moduleTarget({ source: 'ops', period, measure, unit: 'bp', direction });
  if (!t || t.withdrawn) return null;
  const value = moduleValue(t);
  if (value === null) return null;
  const s = targetStatus(actual, t.minValue ?? null, t.maxValue ?? null, direction);
  return {
    value,
    minValue: t.minValue ?? null,
    maxValue: t.maxValue ?? null,
    status: s.status,
    statusAr: TARGET_STATUS_AR[s.status],
    achievementBp: s.achievementBp,
  };
}

const blockOf = (departmentCode: string): Exclude<OpsMonthlyBlock, 'app'> =>
  departmentCode === OPS_MONTHLY_BLOCK_DEPARTMENTS.sales
    ? 'sales'
    : departmentCode === OPS_MONTHLY_BLOCK_DEPARTMENTS.sustainability
      ? 'sustainability'
      : 'ops';

/**
 * The four blocks of a month. A request is counted in the month it reached Operations (its referral), once, in the block of
 * its referring department. «عدد الأخطاء التشغيلية» is the one definition of §35 Q8 counted on the block's own requests:
 * each visit «لم تتم», a request late past its scheduling deadline (now, or by its stored fact), a request rejected by
 * Operations, and — for «التشغيل» — Customer Service's transfers of type «شكوى». The rates are over «إجمالي الطلبات».
 */
export async function blockFigures(
  period: string,
  cell: (kind: EntryKind, key: string) => EntryCell,
  now = new Date(),
): Promise<BlockView[]> {
  const from = `${period}-01`;
  const to = lastDayOf(period);
  await syncJobs();
  const jobs = await OpsJob.find(jobFilter({ from, to }, '', now))
    .select(
      'sourceType sourceId number departmentCode referredAt beneficiary serviceAr state stateAr scheduleDueAt onTime',
    )
    .sort({ referredAt: 1, number: 1 })
    .lean();
  const [visits, complaints] = await Promise.all([
    jobs.length
      ? OpsVisit.find({ jobId: { $in: jobs.map((j) => j._id) } })
          .select('jobId number state deletedAt')
          .lean()
      : [],
    complaintTransfersTo('ops', from, to),
  ]);
  const visitsOf = new Map<string, typeof visits>();
  for (const v of visits) visitsOf.set(String(v.jobId), [...(visitsOf.get(String(v.jobId)) ?? []), v]);
  const byBlock = new Map<string, BlockRequest[]>();
  const departments = new Map<string, Set<string>>();
  for (const j of jobs) {
    const vs = visitsOf.get(String(j._id)) ?? [];
    const f = j.onTime?.firstVisitId ? j.onTime : null;
    const lateNow = !!j.scheduleDueAt && new Date(j.scheduleDueAt).getTime() < now.getTime();
    const scheduled: Fact = f
      ? f.scheduledWithinRule
        ? 'yes'
        : 'no'
      : vs.length
        ? 'unknown'
        : lateNow
          ? 'no'
          : 'pending';
    const done: Fact = f
      ? f.outcome === 'source_cancelled'
        ? 'source'
        : f.outcome
          ? f.doneOnDay
            ? 'yes'
            : 'no'
          : 'pending'
      : vs.length
        ? 'unknown'
        : 'pending';
    const errors: BlockError[] = vs
      .filter((v) => !v.deletedAt && v.state === 'not_done')
      .map((v) => ({
        kind: 'visit_not_done' as const,
        number: v.number,
        link: `/ops/visits/${String(v._id)}`,
      }));
    if (lateNow || f?.scheduledWithinRule === false) errors.push({ kind: 'late' });
    if (j.state === 'ops_rejected') errors.push({ kind: 'rejected' });
    const block = blockOf(j.departmentCode);
    departments.set(block, (departments.get(block) ?? new Set()).add(j.departmentCode));
    byBlock.set(block, [
      ...(byBlock.get(block) ?? []),
      {
        number: j.number,
        link: `/ops/requests/${j.sourceType}/${String(j.sourceId)}`,
        referredAt: j.referredAt,
        beneficiaryName: j.beneficiary?.name ?? '',
        serviceAr: j.serviceAr ?? '',
        stateAr: j.stateAr ?? j.state,
        scheduled,
        done,
        onTime: scheduled === 'yes' && done === 'yes',
        errors,
      },
    ]);
  }
  const intake = (block: Exclude<OpsMonthlyBlock, 'app'>) => {
    // «التشغيل» is today Customer Service's transfers; the link names the one department it holds.
    const codes = [
      ...(departments.get(block) ?? new Set([block === 'ops' ? 'cs' : OPS_MONTHLY_BLOCK_DEPARTMENTS[block]])),
    ];
    return codes.length === 1 ? `/ops/requests?department=${codes[0]}&from=${from}&to=${to}` : null;
  };
  return Promise.all(
    OPS_MONTHLY_BLOCKS.map(async (key): Promise<BlockView> => {
      if (key === 'app') {
        const entry = cell('app_counts', 'app');
        const c = entry.current?.counts ?? null;
        const onTimeBp = c ? bp(c.onTime, c.total) : null;
        const errorBp = c ? bp(c.errors, c.total) : null;
        return {
          key,
          labelAr: OPS_MONTHLY_BLOCK_AR[key],
          typed: true,
          total: c?.total ?? null,
          onTime: c?.onTime ?? null,
          unknown: 0,
          bySource: 0,
          onTimeBp,
          errors: c?.errors ?? null,
          complaints: 0,
          errorBp,
          onTimeTarget: await targetOf(period, opsOnTimeMeasure(key), 'higher', onTimeBp),
          errorTarget: await targetOf(period, opsErrorRateMeasure(key), 'lower', errorBp),
          intakeLink: null,
          requests: [],
          entry,
        };
      }
      const requests = byBlock.get(key) ?? [];
      const total = requests.length;
      const onTime = requests.filter((r) => r.onTime).length;
      const unknown = requests.filter((r) => r.scheduled === 'unknown' || r.done === 'unknown').length;
      const extra = key === 'ops' ? complaints : 0;
      const errors = requests.reduce((s, r) => s + r.errors.length, 0) + extra;
      // FLW-13: a request its source closed with its first visit is no Operations failure — left out of the rate.
      const bySource = requests.filter((r) => r.done === 'source').length;
      const onTimeBp = unknown ? null : bp(onTime, total - bySource);
      const errorBp = bp(errors, total);
      return {
        key,
        labelAr: OPS_MONTHLY_BLOCK_AR[key],
        typed: false,
        total,
        onTime,
        unknown,
        bySource,
        onTimeBp,
        errors,
        complaints: extra,
        errorBp,
        onTimeTarget: await targetOf(period, opsOnTimeMeasure(key), 'higher', onTimeBp),
        errorTarget: await targetOf(period, opsErrorRateMeasure(key), 'lower', errorBp),
        intakeLink: intake(key),
        requests,
        entry: null,
      };
    }),
  );
}

/** Operations' measures for a month, read by Governance's «الربط التلقائي» through the core KPI registry (GOV-a). */
export async function opsKpiMonth(month: string): Promise<Record<string, { actual: number | null }>> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || `${month}-01` > riyadhPeriod() + '-01') return {};
  const blocks = await blockFigures(month, await entriesOf(month));
  return Object.fromEntries(
    blocks.flatMap((b) => [
      [opsOnTimeMeasure(b.key), { actual: b.onTimeBp }],
      [opsErrorRateMeasure(b.key), { actual: b.errorBp }],
    ]),
  );
}

// ---- «مبيعات السكراب والورق» ----------------------------------------------------------------------------------------
export interface AreaColumn {
  key: string;
  nameAr: string;
  active: boolean;
}
type ByArea = Record<string, number>;
export interface SalesRecord {
  number: string;
  link: string;
  areaKey: string;
  kg: number;
  visits: { number: string; link: string }[];
}
/** The area of each city (normalized), for every area of the list — a stopped one keeps its cities (Q48 reworded). */
export function areaIndex(areas: readonly OpsReportArea[]): (city: string) => string {
  const byCity = new Map<string, string>();
  for (const a of areas) for (const c of a.cities) byCity.set(normalizeArabic(c), a.key);
  return (city: string) =>
    city ? (byCity.get(normalizeArabic(city)) ?? OPS_UNPLACED_AREA) : OPS_UNPLACED_AREA;
}
/** The columns of a month: the active areas and any stopped one with a figure, in the list's order, then «غير محددة». */
export function areaColumns(areas: readonly OpsReportArea[], used: ReadonlySet<string>): AreaColumn[] {
  return [
    ...areas
      .filter((a) => a.active || used.has(a.key))
      .map((a) => ({ key: a.key, nameAr: a.nameAr, active: a.active })),
    { key: OPS_UNPLACED_AREA, nameAr: '', active: true },
  ];
}
const sumOf = (m: ByArea) => Object.values(m).reduce((s, v) => s + v, 0);
const add = (m: ByArea, k: string, v: number) => (m[k] = (m[k] ?? 0) + v);

async function salesSection(period: string, cell: (kind: EntryKind, key: string) => EntryCell) {
  const from = `${period}-01`;
  const to = lastDayOf(period);
  const [areas, paperItems] = await Promise.all([
    getSetting('ops.reportAreas') as Promise<OpsReportArea[]>,
    getSetting('ops.reportPaperItems') as Promise<string[]>,
  ]);
  const areaOf = areaIndex(areas);
  // The weight that left (Q25): the scrap weighed by Operations in the month — the receipts nobody superseded of the Sales
  // scrap requests — placed at the request's site as the intake has it (the site the load left from).
  const receipts = await WeightReceipt.find({
    supersededById: null,
    sourceType: 'sales_request',
    receivedOn: { $gte: from, $lte: to },
  })
    .select('sourceId totalKg visitId')
    .lean();
  const ids = [...new Set(receipts.map((r) => String(r.sourceId)).filter(Boolean))];
  const jobs = ids.length
    ? await OpsJob.find({ sourceType: 'sales_request', sourceId: { $in: ids }, serviceType: 'scrap' })
        .select('sourceId number site')
        .lean()
    : [];
  const jobOf = new Map(jobs.map((j) => [String(j.sourceId), j]));
  const directions = new Map(
    await Promise.all([...jobOf.keys()].map(async (id) => [id, await scrapDirection(id)] as const)),
  );
  const visitIds = [...new Set(receipts.map((r) => (r.visitId ? String(r.visitId) : '')).filter(Boolean))];
  const visitNumbers = new Map(
    (visitIds.length
      ? await OpsVisit.find({ _id: { $in: visitIds } })
          .select('number')
          .lean()
      : []
    ).map((v) => [String(v._id), v.number]),
  );
  const sold = { weight: {} as ByArea, records: new Map<string, SalesRecord>() };
  const bought = { weight: {} as ByArea, records: new Map<string, SalesRecord>() };
  for (const r of receipts) {
    const job = jobOf.get(String(r.sourceId));
    const dir = job ? directions.get(String(r.sourceId)) : null;
    // «السكراب» is what was sold; the scrap the cooperative bought is its own weight line, with no amount (O5). A scrap
    // request with no direction yet is in neither.
    const side = dir === 'sell' ? sold : dir === 'buy' ? bought : null;
    if (!side || !job) continue;
    const area = areaOf(job.site?.city ?? '');
    add(side.weight, area, r.totalKg);
    const rec = side.records.get(String(r.sourceId)) ?? {
      number: job.number,
      link: `/ops/requests/sales_request/${String(r.sourceId)}`,
      areaKey: area,
      kg: 0,
      visits: [],
    };
    rec.kg += r.totalKg;
    if (r.visitId && !rec.visits.some((v) => v.link.endsWith(String(r.visitId))))
      rec.visits.push({
        number: visitNumbers.get(String(r.visitId)) ?? '',
        link: `/ops/visits/${String(r.visitId)}`,
      });
    side.records.set(String(r.sourceId), rec);
  }
  // Revenue and the invoiced weight are Finance's (FIN-a; golden rule 5), totals only, by the invoice's place.
  const fin = await soldRevenueByPlace(from, to, { materialItemIds: paperItems });
  const money = {
    scrap: { revenue: {} as ByArea, invoicedKg: {} as ByArea, docs: {} as ByArea },
    paper: { revenue: {} as ByArea, invoicedKg: {} as ByArea, docs: {} as ByArea },
  };
  for (const row of fin.rows) {
    const m = row.kind === 'scrap' ? money.scrap : money.paper;
    const area = areaOf(row.city);
    add(m.revenue, area, row.revenueHalalas);
    add(m.invoicedKg, area, row.weightKg);
    add(m.docs, area, row.invoiceIds.length);
  }
  const used = new Set([
    ...Object.keys(sold.weight),
    ...Object.keys(bought.weight),
    ...Object.keys(money.scrap.revenue),
    ...Object.keys(money.paper.revenue),
    ...Object.keys(money.scrap.invoicedKg),
    ...Object.keys(money.paper.invoicedKg),
  ]);
  const columns = areaColumns(areas, used);
  const configured = paperItems.length > 0;
  const records = (m: Map<string, SalesRecord>) =>
    [...m.values()].sort((a, b) => a.number.localeCompare(b.number));
  return {
    columns,
    scrap: {
      weightKg: sold.weight,
      totalWeightKg: sumOf(sold.weight),
      invoicedKg: money.scrap.invoicedKg,
      totalInvoicedKg: fin.totals.scrap.weightKg,
      revenueHalalas: money.scrap.revenue,
      totalRevenueHalalas: fin.totals.scrap.revenueHalalas,
      financeDocs: money.scrap.docs,
      records: records(sold.records),
      evidence: cell('evidence', 'scrap'),
    },
    bought: {
      weightKg: bought.weight,
      totalWeightKg: sumOf(bought.weight),
      records: records(bought.records),
    },
    paper: {
      /** No price-list item is named yet (the owner's value): nothing is read, the row shows «—». */
      configured,
      // Until a material sale has an Operations step, its weight is the weight on Finance's invoice lines (Q25).
      weightKg: configured ? money.paper.invoicedKg : null,
      totalWeightKg: configured ? fin.totals.material.weightKg : null,
      revenueHalalas: configured ? money.paper.revenue : null,
      totalRevenueHalalas: configured ? fin.totals.material.revenueHalalas : null,
      financeDocs: money.paper.docs,
      evidence: cell('evidence', 'paper'),
    },
    note: cell('note', 'sales'),
  };
}

// ---- The page ----------------------------------------------------------------------------------------------------
/** Who reads «التقرير الشهري», live or issued: the Operations manager and the executive (`ops.reports:view`). */
export async function assertReader(req: AuthedRequest) {
  if (!(await perm(req, 'ops.reports', 'view')))
    throw forbidden('التقرير الشهري لمدير التشغيل والإدارة التنفيذية');
}
async function isManager(req: AuthedRequest): Promise<boolean> {
  return assertManager(req).then(
    () => true,
    () => false,
  );
}

/** The report's figures for a month. No permission is asked here. */
export async function buildMonthlyReport(period: string, now = new Date()) {
  const from = `${period}-01`;
  const to = lastDayOf(period);
  const cell = await entriesOf(period);
  const [satisfaction, blocks, sales, managers] = await Promise.all([
    ratingFacts(from, to),
    blockFigures(period, cell, now),
    salesSection(period, cell),
    opsManagerUserIds(),
  ]);
  const names = await userNames(managers);
  return {
    period,
    year: Number(period.slice(0, 4)),
    month: Number(period.slice(5, 7)),
    from,
    to,
    /** «المسؤول»: the Operations manager, read from the org chart, never typed (Q17 (a)). */
    responsible: managers.map((id) => names.get(id) ?? '').filter(Boolean),
    satisfaction,
    onTime: { blocks, note: cell('note', 'onTime') },
    sales,
  };
}

export type MonthlyReportData = Awaited<ReturnType<typeof buildMonthlyReport>>;

/**
 * The month's live issued report, if any — its code, its issue and its issuer — and the codes of the month's cancelled
 * reports (DECISIONS §47 «NUM2: التشغيل»).
 */
async function issuedOf(period: string) {
  const rows = await OpsIssuedReport.find({
    report: 'monthly',
    period,
    state: { $in: ['issued', 'cancelled'] },
  })
    .select('code issuedAt issuedByName state')
    .sort({ issuedAt: 1 })
    .lean();
  const row = rows.find((r) => r.state === 'issued');
  return {
    issued: row
      ? {
          _id: String(row._id),
          code: row.code,
          issuedAt: row.issuedAt,
          issuedByName: row.issuedByName ?? '',
          state: row.state as OpsIssuedReportState,
          stateAr: OPS_ISSUED_REPORT_STATE_AR[row.state as OpsIssuedReportState],
        }
      : null,
    cancelledCodes: rows.filter((r) => r.state === 'cancelled').map((r) => r.code),
  };
}

export async function monthlyReport(req: AuthedRequest, q: { period?: string }) {
  await assertReader(req);
  const now = new Date();
  const period = q.period ?? riyadhPeriod(now);
  const [built, canWrite, canExport, { issued, cancelledCodes }] = await Promise.all([
    buildMonthlyReport(period, now),
    isManager(req),
    perm(req, 'ops.reports', 'export').then(Boolean),
    issuedOf(period),
  ]);
  const ended = opsMonthEnded(period, riyadhPeriod(now));
  const beforeStart = opsMonthBeforeStart(period);
  return {
    ...built,
    generatedAt: now,
    canWrite,
    canExport,
    /**
     * This view is the live draft, never the official report (POL-ADM-001): «إصدار نهائي» of an ended month, by the
     * Operations manager, stores the issued snapshot with its code; a month that has one is amended, not issued again.
     */
    issue: {
      ended,
      beforeStart,
      issued,
      cancelledCodes,
      canIssue: canWrite && ended && !beforeStart && !issued,
    },
  };
}

// ---- The typed cells ----------------------------------------------------------------------------------------------
const OWNER = 'ops_monthly_report';
const cellId = (period: string, kind: EntryKind, key: string) => `monthly:${period}:${kind}:${key}`;

async function saveEntry(
  req: AuthedRequest,
  e: {
    period: string;
    kind: EntryKind;
    key: string;
    text: string;
    counts?: { total: number; onTime: number; errors: number };
    source?: string;
    attachmentIds?: string[];
  },
  now = new Date(),
) {
  await assertManager(req, 'ما يُكتب في التقرير الشهري يكتبه مدير التشغيل');
  const key = { report: 'monthly' as const, period: e.period, kind: e.kind, key: e.key };
  const last = await OpsReportEntry.findOne(key).sort({ version: -1 }).lean();
  const files = [...new Set(e.attachmentIds ?? [])];
  const same =
    !!last &&
    (last.text ?? '') === e.text &&
    JSON.stringify(
      last.counts?.total === undefined
        ? null
        : { total: last.counts.total, onTime: last.counts.onTime, errors: last.counts.errors },
    ) === JSON.stringify(e.counts ?? null) &&
    (last.source ?? null) === (e.source ?? null) &&
    JSON.stringify((last.attachmentIds ?? []).map(String).sort()) === JSON.stringify([...files].sort());
  if (same) throw badRequest('لم يتغير شيء', [{ path: 'text', message: 'لم يتغير شيء' }]);
  if (!last && !e.text && !e.counts && !files.length)
    throw badRequest('النص مطلوب', [{ path: 'text', message: 'اكتب النص' }]);
  try {
    return await withTransaction(async (session) => {
      const [doc] = await OpsReportEntry.create(
        [
          {
            ...key,
            text: e.text,
            counts: e.counts,
            source: e.source,
            attachmentIds: files,
            version: (last?.version ?? 0) + 1,
            byUserId: req.auth.user._id,
            byName: req.auth.user.displayNameAr,
            at: now,
          },
        ],
        { session, ordered: true },
      );
      // The files belong to the cell, so a later version keeps the ones it carries.
      await claimAttachments(files, OWNER, cellId(e.period, e.kind, e.key), req.auth.user._id, session);
      await recordAudit(
        actorFrom(req),
        {
          action: last ? 'update' : 'create',
          resource: 'ops.reports',
          resourceId: String(doc._id),
          before: last
            ? {
                text: last.text ?? '',
                counts: last.counts ?? null,
                source: last.source ?? null,
                attachmentIds: (last.attachmentIds ?? []).map(String),
                version: last.version,
              }
            : undefined,
          after: {
            report: 'monthly',
            period: e.period,
            kind: e.kind,
            key: e.key,
            text: e.text,
            counts: e.counts ?? null,
            source: e.source ?? null,
            attachmentIds: files,
            version: doc.version,
          },
        },
        session,
      );
      return {
        _id: String(doc._id),
        kind: doc.kind,
        key: doc.key,
        version: doc.version,
        byName: doc.byName ?? '',
        at: doc.at,
      };
    });
  } catch (err) {
    if ((err as { code?: number }).code === 11000 || (err instanceof AppError && err.status === 409))
      throw conflict('حُفظت نسخة أخرى في الوقت نفسه، حدّث الصفحة');
    throw err;
  }
}

/** «ملاحظات» under «تنفيذ الطلبات في الوقت» or «مبيعات السكراب والورق»: a new version, never an edit. */
export function saveMonthlyNote(req: AuthedRequest, input: SaveOpsMonthlyNoteInput) {
  return saveEntry(req, {
    period: input.period,
    kind: 'note',
    key: input.section satisfies OpsMonthlyNoteSection,
    text: input.text,
  });
}
/** The typed reference and files beside a row's «موقع الشاهد» (Q28). */
export function saveMonthlyEvidence(req: AuthedRequest, input: SaveOpsMonthlyEvidenceInput) {
  return saveEntry(req, {
    period: input.period,
    kind: 'evidence',
    key: input.row satisfies OpsMonthlySalesRow,
    text: input.text,
    attachmentIds: input.attachmentIds,
  });
}
/** The three counts of «التطبيق» with their source and the app team's report (Q29, Q30 (b)). */
export function saveAppCounts(req: AuthedRequest, input: SaveOpsAppCountsInput) {
  return saveEntry(req, {
    period: input.period,
    kind: 'app_counts',
    key: 'app',
    text: input.note,
    counts: { total: input.total, onTime: input.onTime, errors: input.errors },
    source: input.source,
    attachmentIds: input.attachmentIds,
  });
}

/** Files of the report open for whoever reads the report. */
export async function canReadReportFiles(req: AuthedRequest): Promise<boolean> {
  return !!(await perm(req, 'ops.reports', 'view'));
}

// ---- Excel, in the page's layout ------------------------------------------------------------------------------------
const tons = (kg: number | null | undefined) =>
  kg === null || kg === undefined ? '—' : Math.round(kg) / 1000;
const sar = (h: number | null | undefined) => (h === null || h === undefined ? '—' : Math.round(h) / 100);
const pct = (v: number | null) => (v === null ? '—' : `${(v / 100).toFixed(1)}%`);
const dash = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v);

/**
 * What the head of the workbook says about the report's standing: the live draft says it is not the official report;
 * an issued snapshot carries its code, state and issue (POL-ADM-001; DECISIONS §47 «NUM2: التشغيل»).
 */
export type MonthlyReportMark =
  | { draft: true; issuedCode?: string | null }
  | {
      draft: false;
      code: string;
      stateAr: string;
      issuedAt: string;
      issuedByName: string;
      amendsCode?: string | null;
      amendmentReason?: string;
      amendedByCode?: string | null;
      cancelReason?: string;
    };

/**
 * The blocks of a report — live or issued — the head and the three sections in the template's order: the Excel file's
 * sheet, and its «تنزيل PDF» page (`print.ts`, DECISIONS §52 ط).
 */
export function monthlyReportBlocks(r: MonthlyReportData, mark: MonthlyReportMark): LayoutBlock[] {
  const standing: [string, string][] = mark.draft
    ? [
        ['حالة التقرير', 'مسودة حية — ليس تقريراً رسمياً صادراً'],
        ...(mark.issuedCode ? ([['التقرير الصادر للشهر', mark.issuedCode]] as [string, string][]) : []),
      ]
    : [
        ['رمز التقرير', mark.code],
        ['حالة التقرير', mark.stateAr],
        ['تاريخ الإصدار', mark.issuedAt],
        ['صدر بواسطة', mark.issuedByName || '—'],
        ...(mark.amendsCode
          ? ([['إصدار معدّل من', `${mark.amendsCode} — ${mark.amendmentReason ?? ''}`]] as [string, string][])
          : []),
        ...(mark.amendedByCode
          ? ([['استُبدل بالإصدار المعدّل', mark.amendedByCode]] as [string, string][])
          : []),
        ...(mark.cancelReason ? ([['سبب الإلغاء', mark.cancelReason]] as [string, string][]) : []),
      ];
  const s = r.satisfaction;
  const cols = r.sales.columns;
  const areaName = (c: AreaColumn) => (c.key === OPS_UNPLACED_AREA ? 'غير محددة' : c.nameAr);
  const line = (
    label: string,
    sub: string,
    m: ByArea | null,
    total: number | null,
    fmt: (v: number | null) => unknown,
    evidence = '',
  ) => [
    label,
    sub,
    ...cols.map((c) => (m ? fmt(m[c.key] ?? 0) : '—')),
    total === null ? '—' : fmt(total),
    evidence,
  ];
  const evidenceText = (e: EntryCell, links: string[]) =>
    [...links, e.current?.text].filter(Boolean).join('، ') || '—';
  return [
    {
      title: 'التقرير الشهري — التشغيل',
      head: [
        ...standing,
        ['السنة', String(r.year)],
        ['الشهر', String(r.month)],
        ['المسؤول', r.responsible.join('، ') || '—'],
        ['الفترة الزمنية للتقرير', `${r.from} — ${r.to}`],
      ],
      columns: [
        { labelAr: 'إجمالي مراجعات العملاء' },
        { labelAr: 'عدد المراجعات السلبية' },
        { labelAr: 'نسبة رضاء العملاء' },
        { labelAr: 'عدد المراجعات السلبية المكررة' },
        { labelAr: 'نسبة تكرار المراجعات السلبية' },
      ],
      rows: [
        [
          dash(s?.reviews),
          dash(s?.negative),
          s?.satisfactionPct === null || s?.satisfactionPct === undefined ? '—' : `${s.satisfactionPct}%`,
          '—',
          '—',
        ],
      ],
    },
    {
      title: 'تنفيذ الطلبات في الوقت',
      columns: [
        { labelAr: 'الكتلة' },
        { labelAr: 'المستهدف' },
        { labelAr: 'إجمالي الطلبات' },
        { labelAr: 'الطلبات المنفذة في الوقت' },
        { labelAr: 'نسبة الالتزام بالوقت' },
        { labelAr: 'عدد الأخطاء التشغيلية' },
        { labelAr: 'معدل الأخطاء' },
        { labelAr: 'المصدر' },
      ],
      rows: r.onTime.blocks.map((b) => [
        b.labelAr,
        b.onTimeTarget ? pct(b.onTimeTarget.value) : '—',
        dash(b.total),
        b.unknown ? `${b.onTime ?? 0} (+${b.unknown} —)` : dash(b.onTime),
        pct(b.onTimeBp),
        dash(b.errors),
        pct(b.errorBp),
        b.typed
          ? b.entry?.current
            ? `إدخال يدوي — ${b.entry.current.sourceAr ?? ''} — ${b.entry.current.byName}`
            : 'إدخال يدوي — لم يُدخل'
          : 'محسوب من السجلات',
      ]),
      totals: [['ملاحظات', r.onTime.note.current?.text ?? '', '', '', '', '', '', '']],
    },
    {
      title: 'مبيعات السكراب والورق',
      columns: [
        { labelAr: 'البند' },
        { labelAr: 'السطر' },
        ...cols.map((c) => ({ labelAr: areaName(c) })),
        { labelAr: 'المجموع' },
        { labelAr: 'موقع الشاهد' },
      ],
      rows: [
        line(
          'السكراب',
          'الوزن (طن)',
          r.sales.scrap.weightKg,
          r.sales.scrap.totalWeightKg,
          tons,
          evidenceText(
            r.sales.scrap.evidence,
            r.sales.scrap.records.map((x) => x.number),
          ),
        ),
        line('', 'الإيراد (ريال)', r.sales.scrap.revenueHalalas, r.sales.scrap.totalRevenueHalalas, sar),
        line(
          '',
          'وزن السكراب المشترى (طن)',
          r.sales.bought.weightKg,
          r.sales.bought.totalWeightKg,
          tons,
          r.sales.bought.records.map((x) => x.number).join('، '),
        ),
        line(
          OPS_MONTHLY_SALES_ROW_AR.paper,
          'الوزن (طن)',
          r.sales.paper.weightKg,
          r.sales.paper.totalWeightKg,
          tons,
          evidenceText(r.sales.paper.evidence, []),
        ),
        line('', 'الإيراد (ريال)', r.sales.paper.revenueHalalas, r.sales.paper.totalRevenueHalalas, sar),
      ],
      totals: [['ملاحظات', r.sales.note.current?.text ?? '', ...cols.map(() => ''), '', '']],
    },
  ];
}

/** The workbook of a report — live or issued — from its blocks. */
export async function monthlyReportWorkbook(r: MonthlyReportData, mark: MonthlyReportMark): Promise<Buffer> {
  return toLayoutXlsx('التقرير الشهري', monthlyReportBlocks(r, mark));
}

/** «تصدير Excel» of the live «التقرير الشهري» — marked as the live draft, not the official report. */
export async function monthlyReportXlsx(
  req: AuthedRequest,
  q: { period?: string },
): Promise<{ file: Buffer; name: string }> {
  if (!(await perm(req, 'ops.reports', 'export')))
    throw forbidden('تصدير التقرير الشهري لمدير التشغيل والإدارة التنفيذية');
  const r = await monthlyReport(req, q);
  const file = await monthlyReportWorkbook(r, { draft: true, issuedCode: r.issue.issued?.code ?? null });
  await recordAudit(actorFrom(req), {
    action: 'export',
    resource: 'ops.reports',
    resourceId: `monthly:${r.period}`,
    after: { period: r.period },
  });
  return { file, name: `ops-monthly-report-${r.period}.xlsx` };
}
