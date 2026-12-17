import {
  SALES_PERFORMANCE_TOTAL,
  SALES_PERFORMANCE_UNSPECIFIED,
  SALES_SERVICE_TYPES,
  SALES_SERVICE_TYPE_AR,
  type SalesPerformanceNoteKind,
  type SalesPerformanceQuery,
  type SalesPerformanceRowKey,
  type SaveSalesPerformanceNoteInput,
} from '@eayni/shared';
import { AppError, badRequest, conflict, forbidden } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { achievementBp } from '../../core/kpi/service';
import { departmentManagerUserIds } from '../../core/tasks/jobs';
import { withTransaction } from '../../db';
import { permissionOn, salesDepartmentId, userNames } from '../crm/service';
import { anyInvoices } from '../finance/invoices.service';
import { SalesReportNote } from './management.model';
import { achievedDocumentsLink, revenueByService, targetOver } from './management.service';
import { salesWindow, windowFacts, type SalesWindow, type WindowTarget } from './periods';

/**
 * «تقرير أداء القسم» [SAL §12, §13; DECISIONS §42 Q5–Q12]: one row per service line with its target, its actual revenue,
 * the share achieved, where the evidence is and the manager's notes, then the total — for a month, a quarter, a year or a
 * range of months, computed live (Q12). Nobody types a figure (golden rule 5): the target is the one target store's
 * (SAL §11.1; DECISIONS §34 a), the actual is Finance's revenue — issued invoices less credit notes plus debit notes,
 * before VAT, by issue date (DECISIONS §30 Q4) — and «موقع الشاهد» opens the documents that figure is made of. Read by the
 * Sales manager and the executive (Q11); a representative has no `sales.reports` and gets 403.
 */

type Eff = { scope: string; departmentIds: string[] };

/** The department's report: a reader of `sales.reports` whose reach is the Sales department, or the whole association. */
async function reportReader(req: AuthedRequest, action: 'view' | 'export' = 'view'): Promise<void> {
  const eff = await permissionOn(req, 'sales.reports', action);
  if (!(await reachesSales(eff))) throw forbidden();
}
async function reachesSales(eff: Eff | null): Promise<boolean> {
  if (!eff || eff.scope === 'own' || eff.scope === 'team') return false;
  return eff.scope === 'all' || eff.departmentIds.includes(await salesDepartmentId());
}

interface NoteVersion {
  text: string;
  version: number;
  byName: string;
  at: Date;
}
/** The wording on a cell now (null when none, or withdrawn) and every version of it, newest first. */
interface NoteCell {
  current: NoteVersion | null;
  versions: NoteVersion[];
}
export interface PerformanceRow {
  key: SalesPerformanceRowKey;
  serviceAr: string;
  targetHalalas: number | null;
  /** Of the period's months, how many have a target: the mark «مستهدف 2 من 3 أشهر» [Q7]. */
  targetMonthsEntered: number;
  actualHalalas: number | null;
  achievementBp: number | null;
  /** «موقع الشاهد», automatic: the invoices and notes behind the actual. */
  evidenceLink: string | null;
  /** The same in words, for a sheet that carries no link: the filter that reproduces the list. */
  evidenceFilterAr: string;
  evidence: NoteCell;
  note: NoteCell;
}
export interface PerformanceTotal extends PerformanceRow {
  /** Where the total's target comes from: the department's own target when entered, otherwise the rows' sum [Q7]. */
  targetSource: 'department' | 'rows' | null;
  rowsTargetHalalas: number | null;
  /** The department's target and the sum of the service lines' targets are both entered and are not equal. */
  targetsDiffer: boolean;
}

const emptyCell = (): NoteCell => ({ current: null, versions: [] });

async function notesOf(w: SalesWindow) {
  const rows = await SalesReportNote.find({
    report: 'performance',
    firstMonth: w.months[0],
    lastMonth: w.months[w.months.length - 1],
  })
    .sort({ version: -1 })
    .lean();
  const names = await userNames(rows.map((r) => r.byUserId));
  const cells = new Map<string, NoteCell>();
  for (const r of rows) {
    const k = `${r.rowKey}|${r.kind}`;
    const cell = cells.get(k) ?? emptyCell();
    cell.versions.push({
      text: r.text ?? '',
      version: r.version,
      byName: r.byName ?? names.get(String(r.byUserId)) ?? '',
      at: r.at,
    });
    cells.set(k, cell);
  }
  for (const cell of cells.values()) cell.current = cell.versions[0]?.text ? cell.versions[0] : null;
  return (rowKey: string, kind: SalesPerformanceNoteKind) => cells.get(`${rowKey}|${kind}`) ?? emptyCell();
}

const filterAr = (w: SalesWindow, serviceAr: string) =>
  `مستندات المبيعات المحققة — ${serviceAr} — من ${w.days.from} إلى ${w.days.to}`;

/** The report's rows and total for a period, in the reach of `req` on Finance's invoices. No permission is asked here. */
export async function buildPerformance(req: AuthedRequest, w: SalesWindow, now = new Date()) {
  const [invEff, hasInvoices, cellOf] = await Promise.all([
    permissionOn(req, 'finance.invoices', 'view'),
    anyInvoices(),
    notesOf(w),
  ]);
  const financeDataAvailable = hasInvoices && !!invEff;
  const facts = invEff && hasInvoices ? await revenueByService(req, invEff, w.days) : null;
  const line = (
    key: SalesPerformanceRowKey,
    serviceAr: string,
    target: Pick<WindowTarget, 'value' | 'monthsEntered'>,
    actual: number | null,
    link: string,
  ): PerformanceRow => ({
    key,
    serviceAr,
    targetHalalas: target.value,
    targetMonthsEntered: target.monthsEntered,
    actualHalalas: actual,
    // No target is no percentage — «—», never 0% [Q7].
    achievementBp: actual === null ? null : achievementBp(actual, target.value),
    evidenceLink: actual === null ? null : link,
    evidenceFilterAr: filterAr(w, serviceAr),
    evidence: cellOf(key, 'evidence'),
    note: cellOf(key, 'note'),
  });

  // The rows: the SAL §5 service types that have a target or revenue in the period [Q8 (a)].
  const rows: PerformanceRow[] = [];
  const targets = await Promise.all(
    SALES_SERVICE_TYPES.map((k) => targetOver(w, { serviceType: k }, 'revenue', now)),
  );
  SALES_SERVICE_TYPES.forEach((k, i) => {
    const r = facts?.byType.get(k);
    if (targets[i].value === null && !r?.count && !r?.revenueHalalas) return;
    rows.push(
      line(
        k,
        SALES_SERVICE_TYPE_AR[k],
        targets[i],
        facts ? (r?.revenueHalalas ?? 0) : null,
        achievedDocumentsLink({ ...w.params, serviceType: k }),
      ),
    );
  });
  // What carries no service type has no target cell of its own: one row «غير محدد», the whole less the named services.
  if (facts && (facts.unspecified.count || facts.unspecified.revenueHalalas))
    rows.push(
      line(
        SALES_PERFORMANCE_UNSPECIFIED,
        'غير محدد',
        { value: null, monthsEntered: 0 },
        facts.unspecified.revenueHalalas,
        achievedDocumentsLink({ ...w.params, noService: true }),
      ),
    );

  // The total: the department's own target when entered, otherwise the sum of the rows' targets [Q7].
  const department = await targetOver(w, {}, 'revenue', now);
  const entered = rows.filter((r) => r.targetHalalas !== null);
  const rowsTarget = entered.length ? entered.reduce((a, r) => a + (r.targetHalalas as number), 0) : null;
  const total: PerformanceTotal = {
    ...line(
      SALES_PERFORMANCE_TOTAL,
      'الإجمالي',
      department.value !== null
        ? department
        : { value: rowsTarget, monthsEntered: Math.max(0, ...entered.map((r) => r.targetMonthsEntered)) },
      facts ? facts.whole.revenueHalalas : null,
      achievedDocumentsLink({ ...w.params }),
    ),
    evidenceFilterAr: filterAr(w, 'كل الخدمات'),
    targetSource: department.value !== null ? 'department' : rowsTarget !== null ? 'rows' : null,
    rowsTargetHalalas: rowsTarget,
    targetsDiffer: department.value !== null && rowsTarget !== null && department.value !== rowsTarget,
  };
  return { financeDataAvailable, rows, total };
}

/** The report as the screen shows it: its head, its rows, its total, and whether the caller writes its notes. */
export async function performanceReport(req: AuthedRequest, q: SalesPerformanceQuery, now = new Date()) {
  await reportReader(req);
  const w = salesWindow(q, now);
  const [built, managers, canWriteNotes] = await Promise.all([
    buildPerformance(req, w, now),
    departmentManagerUserIds(await salesDepartmentId()),
    reachesSales(await permissionOn(req, 'sales.report_notes', 'create')),
  ]);
  const names = await userNames(managers);
  return {
    period: w.key,
    window: windowFacts(w),
    /** «المسؤول» of the report's head: the managers of the Sales department, from the org chart. */
    responsible: managers.map((id) => names.get(id) ?? '').filter(Boolean),
    generatedAt: now,
    canWriteNotes,
    ...built,
  };
}

/**
 * A new version of «ملاحظات» or of the typed reference beside «موقع الشاهد» on one row of one period. Written by the Sales
 * manager only; the executive reads. Never an edit: the earlier versions stay, each with its author and time.
 */
export async function savePerformanceNote(
  req: AuthedRequest,
  input: SaveSalesPerformanceNoteInput,
  now = new Date(),
) {
  if (!(await reachesSales(await permissionOn(req, 'sales.report_notes', 'create'))))
    throw forbidden('ملاحظات تقرير الأداء يكتبها مدير المبيعات');
  const w = salesWindow(input, now);
  // A note belongs to a row the period's report has.
  const report = await buildPerformance(req, w, now);
  if (input.rowKey !== SALES_PERFORMANCE_TOTAL && !report.rows.some((r) => r.key === input.rowKey))
    throw badRequest('هذا السطر ليس في تقرير الفترة', [{ path: 'rowKey', message: 'اختر سطراً من التقرير' }]);
  const key = {
    report: 'performance' as const,
    firstMonth: w.months[0],
    lastMonth: w.months[w.months.length - 1],
    rowKey: input.rowKey,
    kind: input.kind,
  };
  const last = await SalesReportNote.findOne(key).sort({ version: -1 }).lean();
  if (!input.text && !last?.text) throw badRequest('النص مطلوب', [{ path: 'text', message: 'اكتب النص' }]);
  if (last && (last.text ?? '') === input.text)
    throw badRequest('النص لم يتغير', [{ path: 'text', message: 'النص لم يتغير' }]);
  const departmentId = await salesDepartmentId();
  try {
    return await withTransaction(async (session) => {
      const [doc] = await SalesReportNote.create(
        [
          {
            ...key,
            text: input.text,
            version: (last?.version ?? 0) + 1,
            departmentId,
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
          resource: 'sales.report_notes',
          resourceId: String(doc._id),
          before: last ? { text: last.text ?? '', version: last.version } : undefined,
          after: {
            period: w.key,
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
