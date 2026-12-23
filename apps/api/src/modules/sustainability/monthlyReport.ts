import { Types } from 'mongoose';
import {
  SUS_MONTHLY_ROWS,
  SUS_MONTHLY_ROW_AR,
  type SaveSusReportNoteInput,
  type SusMonthlyRow,
  type SusReportNoteKind,
} from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { AppError, badRequest, conflict, forbidden } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { toLayoutXlsx } from '../../core/export/service';
import { CalendarEvent } from '../../core/calendar/model';
import { riyadhPeriod } from '../../core/kpi/service';
import { departmentManagerUserIds } from '../../core/tasks/jobs';
import { withTransaction } from '../../db';
import { initiativeRevenue } from '../finance/reads';
import { listMaterials } from '../ops/weights/materials';
import { summarize } from '../ops/weights/service';
import { sustainabilityDepartmentId, wide } from './access';
import { currentTarget } from './impact.service';
import { SusAgreement, SusEntity, SusInitiative, SusReportNote } from './model';
import { annualReport } from './community.service';
import { User } from '../../core/auth/model';
import { riyadhDate } from '../../core/dates/businessDays';
import { isLive, issuedPanel, liveNumberLine, type ReportStamp } from './issuedReads';

/**
 * «التقرير الشهري» [SUS §11; the reviewer's template «التقرير الشهري لقسم التنمية»; DECISIONS §43 Q10–Q17]: six rows in
 * the template's order, computed live from the records every time it is opened, with no issued copy (as §42 Q12). Nothing
 * is typed but the manager's notes and the typed reference beside «موقع الشاهد», kept as append-only versions:
 * - the three counts are measures of the one target store, their values empty until the owner gives them;
 * - weights are the one weights store (Operations', read through its function), each receipt counted once — an
 *   initiative's under «التوعية والمبادرات», a destruction request's or an entity's drop-off under the associations or
 *   the other entities by the entity's sector; Sales' and Customer Service's receipts are not Sustainability's;
 * - revenue is Finance's register for initiatives (FIN-s), per row; per material it is «—» (Q15 (a));
 * - there is no impact row.
 * «إصدار نهائي» (POL-ADM-001; DECISIONS §47 NUM2) keeps a snapshot of a finished month with its code `RPT-MON-…`
 * (`issuedReports.ts`); the live report stays as it is and names its issued copy.
 */

const lastDayOf = (month: string) =>
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
const bounds = (from: string, to: string) => ({
  $gte: new Date(`${from}T00:00:00+03:00`),
  $lte: new Date(`${to}T23:59:59.999+03:00`),
});
/**
 * The two association sectors of `sustainability.sectors` («جمعية أهلية»، «جمعية غير أهلية» — §43 Q1): a sector whose
 * name begins with «جمعية». «مؤقت حتى اعتماد المالك», with the sector list.
 */
const isAssociation = (sector: string | null | undefined) => (sector ?? '').trim().startsWith('جمعية');

interface NoteVersion {
  text: string;
  version: number;
  byName: string;
  at: Date;
}
interface NoteCell {
  current: NoteVersion | null;
  versions: NoteVersion[];
}
export interface MonthlyEvidence {
  labelAr: string;
  link: string;
}
export interface MonthlyRow {
  key: SusMonthlyRow;
  labelAr: string;
  /** The measure's target for the month — for «الفعاليات المجتمعية», the year's (`targetPeriod`). Null: not set. */
  target: number | null;
  targetPeriod: 'month' | 'year' | null;
  /** What the row counts: initiatives, events, agreements, kilograms, or halalas for «الإيراد الشهري». */
  actual: number | null;
  unit: 'count' | 'kg' | 'halalas';
  /** «الفعاليات المجتمعية» is read against the year: its events from January to the end of the month. */
  actualYearToDate?: number;
  achievementBp: number | null;
  /** «تفاصيل المواد»: the list's active materials, in its order, with their kilograms; the revenue per material is «—». */
  materials: { materialCode: string; materialName: string; kg: number }[] | null;
  /** The row's revenue before VAT (Finance's figure), when the row has one. */
  revenueHalalas: number | null;
  /** «موقع الشاهد»: the records behind the number. */
  evidenceLinks: MonthlyEvidence[];
  evidence: NoteCell;
  note: NoteCell;
}

async function notesOf(period: string) {
  const rows = await SusReportNote.find({ report: 'monthly', period }).sort({ version: -1 }).lean();
  const ids = [...new Set(rows.filter((r) => !r.byName).map((r) => String(r.byUserId)))];
  const names = new Map(
    (ids.length
      ? await User.find({ _id: { $in: ids } })
          .select('displayNameAr')
          .lean()
      : []
    ).map((u) => [String(u._id), u.displayNameAr ?? '']),
  );
  const cells = new Map<string, NoteCell>();
  for (const r of rows) {
    const k = `${r.rowKey}|${r.kind}`;
    const cell = cells.get(k) ?? { current: null, versions: [] };
    cell.versions.push({
      text: r.text ?? '',
      version: r.version,
      byName: r.byName ?? names.get(String(r.byUserId)) ?? '',
      at: r.at,
    });
    cells.set(k, cell);
  }
  for (const cell of cells.values()) cell.current = cell.versions[0]?.text ? cell.versions[0] : null;
  return (rowKey: string, kind: SusReportNoteKind): NoteCell =>
    cells.get(`${rowKey}|${kind}`) ?? { current: null, versions: [] };
}

/** Kilograms per material in the list's order (active entries), from a weights summary's totals. */
function byList(list: { code: string; nameAr: string }[], totals: Map<string, number>) {
  return list.map((m) => ({ materialCode: m.code, materialName: m.nameAr, kg: totals.get(m.code) ?? 0 }));
}

/** The report's rows for a month. No permission is asked here. */
export async function buildMonthlyReport(period: string) {
  const from = `${period}-01`;
  const to = lastDayOf(period);
  const yearFrom = `${period.slice(0, 4)}-01-01`;
  const deptId = await sustainabilityDepartmentId();
  const [
    list,
    cellOf,
    initiatives,
    events,
    eventsYear,
    agreements,
    initiativeWeights,
    destructionWeights,
    entityWeights,
    revenue,
  ] = await Promise.all([
    listMaterials(true),
    notesOf(period),
    SusInitiative.find({ deletedAt: null, state: 'done', closedAt: bounds(from, to) })
      .select('number nameAr')
      .sort({ closedAt: 1 })
      .lean(),
    CalendarEvent.find({
      deletedAt: null,
      responsibleDepartmentId: new Types.ObjectId(deptId),
      status: { $ne: 'cancelled' },
      startAt: bounds(from, to),
    })
      .select('title startAt')
      .sort({ startAt: 1 })
      .lean(),
    CalendarEvent.countDocuments({
      deletedAt: null,
      responsibleDepartmentId: new Types.ObjectId(deptId),
      status: { $ne: 'cancelled' },
      startAt: bounds(yearFrom, to),
    }),
    SusAgreement.find({ deletedAt: null, signedAt: bounds(from, to) })
      .select('number title partnershipId kind')
      .sort({ signedAt: 1 })
      .lean(),
    summarize({ from, to, groupBy: 'material', sourceType: 'initiative' }),
    summarize({ from, to, groupBy: 'entity', sourceType: 'destruction' }),
    summarize({ from, to, groupBy: 'entity', sourceType: 'entity' }),
    initiativeRevenue(from, to),
  ]);
  // An agreement keeps its number across versions: a number signed twice in the month is one agreement.
  const signed = [...new Map(agreements.map((a) => [a.number, a])).values()];
  // The associations and the other entities: each receipt of a destruction request or of an entity's drop-off once, by
  // the sector of its entity.
  const entityRows = [...destructionWeights.items, ...entityWeights.items];
  const entityIds = [...new Set(entityRows.map((r) => r.key).filter((k) => Types.ObjectId.isValid(k)))];
  const sectors = new Map(
    (entityIds.length
      ? await SusEntity.find({ _id: { $in: entityIds } })
          .select('sector')
          .lean()
      : []
    ).map((e) => [String(e._id), e]),
  );
  const split = { associations: new Map<string, number>(), others: new Map<string, number>() };
  const entitiesOf = { associations: new Map<string, string>(), others: new Map<string, string>() };
  for (const r of entityRows) {
    const side = isAssociation(sectors.get(r.key)?.sector) ? 'associations' : 'others';
    for (const m of r.byMaterial)
      split[side].set(m.materialCode, (split[side].get(m.materialCode) ?? 0) + m.kg);
    if (Types.ObjectId.isValid(r.key)) entitiesOf[side].set(r.key, r.label);
  }
  const kg = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
  const initiativeKg = new Map(initiativeWeights.byMaterial.map((m) => [m.materialCode, m.kg]));
  const [awarenessTarget, eventsTarget, partnershipsTarget, revenueTarget] = await Promise.all([
    currentTarget('sus.awareness_initiatives', period),
    currentTarget('sus.community_events', period.slice(0, 4)),
    currentTarget('sus.community_partnerships', period),
    currentTarget('sus.initiative_revenue', period),
  ]);
  const bp = (actual: number | null, target: number | null) =>
    actual === null || !target ? null : Math.round((actual * 10_000) / target);
  const row = (
    key: SusMonthlyRow,
    r: Omit<MonthlyRow, 'key' | 'labelAr' | 'evidence' | 'note'>,
  ): MonthlyRow => ({
    key,
    labelAr: SUS_MONTHLY_ROW_AR[key],
    ...r,
    evidence: cellOf(key, 'evidence'),
    note: cellOf(key, 'note'),
  });
  const entityLinks = (m: Map<string, string>) =>
    [...m.entries()].map(([id, name]) => ({ labelAr: name, link: `/sustainability/partners/${id}` }));
  const rows: MonthlyRow[] = [
    row('awareness', {
      target: awarenessTarget,
      targetPeriod: 'month',
      actual: initiatives.length,
      unit: 'count',
      achievementBp: bp(initiatives.length, awarenessTarget),
      materials: byList(list, initiativeKg),
      revenueHalalas: revenue.totalHalalas,
      evidenceLinks: initiatives.map((i) => ({
        labelAr: `${i.number} — ${i.nameAr}`,
        link: `/sustainability/initiatives/${String(i._id)}`,
      })),
    }),
    row('events', {
      target: eventsTarget,
      targetPeriod: 'year',
      actual: events.length,
      unit: 'count',
      actualYearToDate: eventsYear,
      // Against the year's target: the events of the year to the end of the month (Q12 (a)).
      achievementBp: bp(eventsYear, eventsTarget),
      materials: null,
      revenueHalalas: null,
      evidenceLinks: events.map((e) => ({
        labelAr: e.title,
        link: `/calendar?date=${new Date(e.startAt).toISOString().slice(0, 10)}`,
      })),
    }),
    row('partnerships', {
      target: partnershipsTarget,
      targetPeriod: 'month',
      actual: signed.length,
      unit: 'count',
      achievementBp: bp(signed.length, partnershipsTarget),
      materials: null,
      revenueHalalas: null,
      evidenceLinks: signed.map((a) => ({
        labelAr: `${a.number} — ${a.title}`,
        link: `/sustainability/partnerships/${String(a.partnershipId)}`,
      })),
    }),
    row('associations', {
      target: null,
      targetPeriod: null,
      actual: kg(split.associations),
      unit: 'kg',
      achievementBp: null,
      materials: byList(list, split.associations),
      revenueHalalas: null,
      evidenceLinks: entityLinks(entitiesOf.associations),
    }),
    row('others', {
      target: null,
      targetPeriod: null,
      actual: kg(split.others),
      unit: 'kg',
      achievementBp: null,
      materials: byList(list, split.others),
      revenueHalalas: null,
      evidenceLinks: entityLinks(entitiesOf.others),
    }),
    row('revenue', {
      target: revenueTarget,
      targetPeriod: 'month',
      actual: revenue.totalHalalas,
      unit: 'halalas',
      achievementBp: bp(revenue.totalHalalas, revenueTarget),
      materials: null,
      revenueHalalas: revenue.totalHalalas,
      evidenceLinks: [
        { labelAr: 'سجل الإيرادات — المبادرات', link: `/sustainability/revenue?period=${period}` },
      ],
    }),
  ];
  return {
    period,
    from,
    to,
    rows,
    materials: list.map((m) => ({ materialCode: m.code, materialName: m.nameAr })),
  };
}

/** The month's report with its head, as the page reads it and as an issued copy keeps it. No permission is asked here. */
export async function monthlyReportData(period: string, now = new Date()) {
  const deptId = await sustainabilityDepartmentId();
  const [built, managers] = await Promise.all([buildMonthlyReport(period), departmentManagerUserIds(deptId)]);
  const names = new Map(
    (managers.length
      ? await User.find({ _id: { $in: managers } })
          .select('displayNameAr')
          .lean()
      : []
    ).map((u) => [String(u._id), u.displayNameAr ?? '']),
  );
  return {
    ...built,
    year: Number(period.slice(0, 4)),
    month: Number(period.slice(5, 7)),
    /** «المسؤول»: the department's manager, read from the org chart, never typed (Q16). */
    responsible: managers.map((id) => names.get(id) ?? '').filter(Boolean),
    generatedAt: now,
  };
}
export type MonthlyReportData = Awaited<ReturnType<typeof monthlyReportData>>;

/** The department reads the report (staff, manager), and the executive; the manager writes the notes. */
export async function monthlyReport(req: AuthedRequest, q: { period?: string }) {
  if (!(await wide(req, 'sustainability.reports', 'view')))
    throw forbidden('التقرير الشهري لقسم التنمية المستدامة والشراكات');
  const period = q.period ?? riyadhPeriod();
  const [data, canWriteNotes, canExport, panel] = await Promise.all([
    monthlyReportData(period),
    canWriteReportNotes(req),
    wide(req, 'sustainability.reports', 'export'),
    issuedPanel(req, 'monthly', period),
  ]);
  return { ...data, canWriteNotes, canExport, ...panel };
}

/**
 * The notes are the manager's: whoever sets the department's targets «حسب الخطة» (`sustainability.kpi` edit). The
 * executive reads. «مؤقت حتى اعتماد المالك».
 */
async function canWriteReportNotes(req: AuthedRequest): Promise<boolean> {
  return wide(req, 'sustainability.kpi', 'edit');
}

/** A new version of a row's «ملاحظات» or typed «موقع الشاهد» for a month — never an edit; the earlier versions stay. */
export async function saveReportNote(req: AuthedRequest, input: SaveSusReportNoteInput, now = new Date()) {
  if (!(await canWriteReportNotes(req))) throw forbidden('ملاحظات التقرير الشهري يكتبها مدير القسم');
  if (!SUS_MONTHLY_ROWS.includes(input.rowKey))
    throw badRequest('اختر بنداً من التقرير', [{ path: 'rowKey', message: 'اختر بنداً من التقرير' }]);
  const key = { report: 'monthly' as const, period: input.period, rowKey: input.rowKey, kind: input.kind };
  const last = await SusReportNote.findOne(key).sort({ version: -1 }).lean();
  if (!input.text && !last?.text) throw badRequest('النص مطلوب', [{ path: 'text', message: 'اكتب النص' }]);
  if (last && (last.text ?? '') === input.text)
    throw badRequest('النص لم يتغير', [{ path: 'text', message: 'النص لم يتغير' }]);
  try {
    return await withTransaction(async (session) => {
      const [doc] = await SusReportNote.create(
        [
          {
            ...key,
            text: input.text,
            version: (last?.version ?? 0) + 1,
            byUserId: req.auth.user._id,
            byName: req.auth.user.displayNameAr,
            at: now,
          },
        ],
        { session, ordered: true },
      );
      await recordAudit(
        actorFrom(req),
        {
          action: last ? 'update' : 'create',
          resource: 'sustainability.reports',
          resourceId: String(doc._id),
          before: last ? { text: last.text ?? '', version: last.version } : undefined,
          after: {
            report: 'monthly',
            period: input.period,
            rowKey: input.rowKey,
            kind: input.kind,
            text: input.text,
            version: doc.version,
          },
        },
        session,
      );
      return {
        _id: String(doc._id),
        rowKey: doc.rowKey,
        kind: doc.kind,
        text: doc.text,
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

// ---- Excel, in the page's layout [DECISIONS §43 Q10 (c)] ------------------------------------------------------
const sar = (halalas: number | null) => (halalas === null ? '—' : Math.round(halalas) / 100);
const pct = (bp: number | null) => (bp === null ? '—' : `${(bp / 100).toFixed(1)}%`);
const value = (r: MonthlyRow, v: number | null) => (v === null ? '—' : r.unit === 'halalas' ? sar(v) : v);

/**
 * The official code on an exported issued copy [POL-ADM-001; DECISIONS §47 NUM2]; a live report says it has none, and
 * names the period's issued copy when there is one.
 */
function stampHead(stamp: ReportStamp): [string, string][] {
  if (isLive(stamp)) return [['الرقم الرسمي', liveNumberLine(stamp)]];
  return [
    ['الرقم الرسمي', stamp.code],
    ['تاريخ الإصدار', riyadhDate(new Date(stamp.issuedAt))],
    ...(stamp.state === 'issued'
      ? []
      : ([['الحالة', [stamp.stateAr, stamp.note].filter(Boolean).join(' — ')]] as [string, string][])),
  ];
}

/** «تصدير Excel» of «التقرير الشهري»: the head, the two-row header, the six rows (a line per material) and the total. */
export async function monthlyReportXlsx(
  req: AuthedRequest,
  q: { period?: string },
): Promise<{ file: Buffer; name: string }> {
  if (!(await wide(req, 'sustainability.reports', 'export')))
    throw forbidden('تصدير التقرير الشهري لمدير القسم والإدارة التنفيذية');
  const r = await monthlyReport(req, q);
  const file = await monthlyXlsxOf(r, { live: true, issuedCode: r.issued.current?.code ?? null });
  await recordAudit(actorFrom(req), {
    action: 'export',
    resource: 'sustainability.reports',
    resourceId: `monthly:${r.period}`,
    after: { rows: r.rows.length },
  });
  return { file, name: `monthly-report-${r.period}.xlsx` };
}

/** The monthly report's Excel from its data — the live report's, or an issued copy's with its code. */
export async function monthlyXlsxOf(r: MonthlyReportData, stamp: ReportStamp): Promise<Buffer> {
  const lines: unknown[][] = [];
  for (const row of r.rows) {
    const evidence = [...row.evidenceLinks.map((e) => e.labelAr), row.evidence.current?.text]
      .filter(Boolean)
      .join('، ');
    const first = [
      row.labelAr,
      row.target === null ? '—' : value(row, row.target),
      value(row, row.actual),
      pct(row.achievementBp),
    ];
    const tail = [evidence || '—', row.note.current?.text ?? ''];
    const materials = row.materials?.length ? row.materials : null;
    if (!materials)
      lines.push([...first, '—', '—', row.revenueHalalas === null ? '—' : sar(row.revenueHalalas), ...tail]);
    else
      materials.forEach((m, i) =>
        // The revenue per material is «—» (Q15 (a)); the row's revenue is its total, on its first line.
        lines.push([
          ...(i === 0 ? first : ['', '', '', '']),
          m.materialName,
          m.kg,
          i === 0 && row.revenueHalalas !== null ? sar(row.revenueHalalas) : '—',
          ...(i === 0 ? tail : ['', '']),
        ]),
      );
  }
  const totalKg = r.rows
    .filter((x) => x.unit === 'kg' || x.key === 'awareness')
    .reduce((s, x) => s + (x.materials ?? []).reduce((a, m) => a + m.kg, 0), 0);
  const revenue = r.rows.find((x) => x.key === 'revenue')?.actual ?? null;
  return toLayoutXlsx('التقرير الشهري', [
    {
      title: 'التقرير الشهري لقسم التنمية المستدامة والشراكات',
      head: [
        ...stampHead(stamp),
        ['السنة', String(r.year)],
        ['الشهر', String(r.month)],
        ['الفترة', `${r.from} — ${r.to}`],
        ['المسؤول', r.responsible.join('، ') || '—'],
      ],
      columns: [
        { labelAr: 'البند' },
        { labelAr: 'المستهدف الشهري' },
        { labelAr: 'المحقق الفعلي' },
        { labelAr: 'نسبة الإنجاز' },
        { labelAr: 'تفاصيل المواد', children: ['نوع المادة', 'الوزن (كجم)', 'الإيراد (ريال)'] },
        { labelAr: 'موقع الشاهد' },
        { labelAr: 'ملاحظات' },
      ],
      rows: lines,
      totals: [['الإجمالي', '', '', '', '', totalKg, sar(revenue), '', '']],
    },
  ]);
}

/**
 * «تصدير Excel» of «تقرير الاستدامة السنوي» [SUS §4, §14; Q10 (c)]: the page's sections in its order — the cards, the
 * quantities by material, the initiatives, the partnerships and grants — without «الأثر البيئي»: the emissions KPI and the
 * impact section stay on the page only (SUS §2.1, §3, §11).
 */
export async function annualReportXlsx(
  req: AuthedRequest,
  year: number,
): Promise<{ file: Buffer; name: string }> {
  if (!(await wide(req, 'sustainability.reports', 'export')))
    throw forbidden('تصدير التقرير السنوي لمدير القسم والإدارة التنفيذية');
  const a = await annualReport(req, year);
  const file = await annualXlsxOf(a, { live: true, issuedCode: a.issued.current?.code ?? null });
  await recordAudit(actorFrom(req), {
    action: 'export',
    resource: 'sustainability.reports',
    resourceId: `annual:${year}`,
    after: { sections: 4 },
  });
  return { file, name: `annual-report-${year}.xlsx` };
}

/** What the annual Excel reads of the report (the live one, or an issued copy's snapshot). */
export type AnnualReportData = Pick<
  Awaited<ReturnType<typeof annualReport>>,
  'year' | 'organizationNameAr' | 'kpis' | 'weights' | 'initiatives' | 'partnerships' | 'grants'
>;
/** The annual report's Excel from its data — the live report's, or an issued copy's with its code. */
export async function annualXlsxOf(a: AnnualReportData, stamp: ReportStamp): Promise<Buffer> {
  const year = a.year;
  const IMPACT_KPIS = new Set(['sus.co2e_avoided']);
  const num = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v);
  return toLayoutXlsx('التقرير السنوي', [
    {
      title: `تقرير الاستدامة السنوي ${year}`,
      head: [...stampHead(stamp), ['الجهة', String(a.organizationNameAr ?? '')]],
      columns: [{ labelAr: 'المؤشر' }, { labelAr: 'الفترة' }, { labelAr: 'المحقق' }, { labelAr: 'المستهدف' }],
      rows: a.kpis
        .filter((k) => !IMPACT_KPIS.has(k.code))
        .map((k) => [k.nameAr, k.periodAr, num(k.actual), num(k.target)]),
    },
    {
      title: 'الكميات حسب نوع المادة',
      columns: [{ labelAr: 'نوع المادة' }, { labelAr: 'الوزن (كجم)' }],
      rows: a.weights.byMaterial.map((m) => [m.materialName, m.kg]),
      totals: [['الإجمالي', a.weights.totalKg]],
    },
    {
      title: 'المبادرات',
      columns: [{ labelAr: 'البند' }, { labelAr: 'العدد' }],
      rows: [
        ['المبادرات المسجلة', a.initiatives.registered],
        ['المبادرات المنجزة', a.initiatives.done],
        ['طلبات الإتلاف المنجزة', a.initiatives.destructionDone],
        ['الشهادات الصادرة', a.initiatives.certificates],
      ],
    },
    {
      title: 'الشراكات والمنح',
      columns: [{ labelAr: 'البند' }, { labelAr: 'القيمة' }],
      rows: [
        ['الشراكات الفعالة', a.partnerships.active],
        ['الشراكات المسجلة', a.partnerships.registered],
        ['الاتفاقيات الموقعة', a.partnerships.agreementsSigned],
        ['تقييمات الشراكات', a.partnerships.reviews],
        ['طلبات المنح', a.grants.applications],
        ['المنح المقبولة', a.grants.accepted],
        ['قيمة المنح المقبولة (ريال)', a.grants.awardedHalalas / 100],
      ],
    },
  ]);
}

// ---- The three counts as KPIs of the one store (their targets empty until the owner gives them) ------------------
/** «التوعية والمبادرات» of a month: the initiatives completed in it (Q11 (a)). */
export async function awarenessInitiativesOf(month: string): Promise<number> {
  return awarenessInitiativesBetween(`${month}-01`, lastDayOf(month));
}
/**
 * The same counts over any run of Riyadh days (`YYYY-MM-DD`) — the month's, the year's, or a week for «الملخص الأسبوعي»
 * [DECISIONS §45 «I9 built — part 3b»]: the initiatives closed «تم الإنجاز», the shared-calendar events Sustainability is
 * responsible for, and the agreements and MoUs signed (each number once).
 */
export async function awarenessInitiativesBetween(fromDay: string, toDay: string): Promise<number> {
  return SusInitiative.countDocuments({
    deletedAt: null,
    state: 'done',
    closedAt: bounds(fromDay, toDay),
  });
}
/** «الفعاليات المجتمعية» of a year: the shared-calendar events Sustainability is responsible for (Q12 (a)). */
export async function communityEventsOf(year: string): Promise<number> {
  return communityEventsBetween(`${year}-01-01`, `${year}-12-31`);
}
export async function communityEventsBetween(fromDay: string, toDay: string): Promise<number> {
  const deptId = await sustainabilityDepartmentId();
  return CalendarEvent.countDocuments({
    deletedAt: null,
    responsibleDepartmentId: new Types.ObjectId(deptId),
    status: { $ne: 'cancelled' },
    startAt: bounds(fromDay, toDay),
  });
}
/** «الشراكات المجتمعية» of a month: the agreements and MoUs signed in it, each number once (Q13 (a)). */
export async function communityPartnershipsOf(month: string): Promise<number> {
  return communityPartnershipsBetween(`${month}-01`, lastDayOf(month));
}
export async function communityPartnershipsBetween(fromDay: string, toDay: string): Promise<number> {
  return (
    await SusAgreement.distinct('number', {
      deletedAt: null,
      signedAt: bounds(fromDay, toDay),
    })
  ).length;
}
