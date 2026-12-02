import ExcelJS from 'exceljs';
import type { Types } from 'mongoose';
import { FIN_PAYMENT_METHOD_AR, FIN_SOURCE_TYPE_AR, type FinExpenseType, type FinLedgerExportInput, type FinPaymentMethod, type FinRequestState, type FinSourceType, type FinTaxCategory } from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { nextNumber } from '../../core/numbering/service';
import { Party } from '../../core/parties/model';
import { getSetting } from '../../core/settings/service';
import { withTransaction } from '../../db';
import { OID, departmentNames, finReach } from './access';
import { FinCase, type FinCaseDoc } from './cases.model';
import { syncCases } from './cases.service';
import { FinLedgerExport, FinLedgerExportLine } from './ledgerExport.model';
import { FinPayment } from './payments.model';
import { FinCostCentre } from './requests.model';

/**
 * «ملف التصدير للبرنامج المحاسبي» [DECISIONS §29 Q1]: the general ledger stays in the cooperative's accounting program
 * and is fed by a period file. The file is generic — no account names of any program are assumed: two sheets, what was
 * approved (one row per classified line) and what was paid (one row per ledger row), with the external account code of
 * each expense type exactly as Finance set it in «إعدادات المالية» (empty until the owner names the program).
 *
 * A batch takes everything of its period that no earlier batch took: an approved file and a ledger row are exported
 * once, so two overlapping periods never post the same amount twice. A batch is never rebuilt — its file can be
 * downloaded again and is the same file. For the Finance roles only: it carries payroll totals and payee tax numbers.
 */
type Case = FinCaseDoc & { _id: Types.ObjectId };
const REGISTER: FinRequestState[] = ['approved', 'awaiting_payment', 'paid', 'closed'];
const start = (day: string) => new Date(`${day}T00:00:00+03:00`);
const end = (day: string) => new Date(`${day}T23:59:59.999+03:00`);
const riyals = (halalas: number) => halalas / 100;

async function assertFinance(req: AuthedRequest) {
  const r = await finReach(req);
  if (!r.finance) throw forbidden('ملف التصدير للبرنامج المحاسبي لموظفي المالية');
  return r;
}
function assertPeriod(from: string, to: string) {
  if (from > to) throw badRequest('بداية الفترة بعد نهايتها', [{ path: 'from', message: 'بعد النهاية' }]);
  if (to > riyadhDate(new Date())) throw badRequest('لا تُصدَّر فترة لم تنتهِ', [{ path: 'to', message: 'نهاية الفترة في المستقبل' }]);
}
/** What of a period is not in any batch yet. */
async function pending(from: string, to: string) {
  const [files, payments] = await Promise.all([
    FinCase.find({ kind: 'payable', approvedHalalas: { $ne: null }, finState: { $in: REGISTER }, approvedAt: { $gte: start(from), $lte: end(to) } }).select('_id approvedHalalas').lean(),
    FinPayment.find({ paidAt: { $gte: from, $lte: to } }).select('_id kind amountHalalas').lean(),
  ]);
  const taken = await FinLedgerExportLine.find({ $or: [{ kind: 'expense', refId: { $in: files.map((c) => c._id) } }, { kind: 'payment', refId: { $in: payments.map((p) => p._id) } }] }).select('kind refId').lean();
  const done = new Set(taken.map((l) => `${l.kind}:${String(l.refId)}`));
  return { files: files.filter((c) => !done.has(`expense:${String(c._id)}`)), payments: payments.filter((p) => !done.has(`payment:${String(p._id)}`)) };
}

const shape = (e: { _id: unknown; number: string; from: string; to: string; expenseCount?: number | null; paymentCount?: number | null; approvedHalalas?: number | null; paidHalalas?: number | null; reversedHalalas?: number | null; note?: string | null; byName?: string | null; at: Date }) => ({
  _id: String(e._id),
  number: e.number,
  from: e.from,
  to: e.to,
  expenseCount: e.expenseCount ?? 0,
  paymentCount: e.paymentCount ?? 0,
  approvedHalalas: e.approvedHalalas ?? 0,
  paidHalalas: e.paidHalalas ?? 0,
  reversedHalalas: e.reversedHalalas ?? 0,
  note: e.note ?? '',
  byName: e.byName ?? '',
  at: e.at,
});

export async function listLedgerExports(req: AuthedRequest, q: { page: number; limit: number }) {
  await assertFinance(req);
  const [rows, total] = await Promise.all([
    FinLedgerExport.find({})
      .sort({ at: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    FinLedgerExport.countDocuments({}),
  ]);
  return { items: rows.map(shape), total, page: q.page, limit: q.limit };
}

/** What a batch for this period would take — shown before it is made. */
export async function previewLedgerExport(req: AuthedRequest, from: string, to: string) {
  await assertFinance(req);
  assertPeriod(from, to);
  await syncCases();
  const p = await pending(from, to);
  return { from, to, expenseCount: p.files.length, paymentCount: p.payments.length, approvedHalalas: p.files.reduce((s, c) => s + (c.approvedHalalas ?? 0), 0) };
}

export async function createLedgerExport(req: AuthedRequest, input: FinLedgerExportInput) {
  await assertFinance(req);
  assertPeriod(input.from, input.to);
  await syncCases();
  const p = await pending(input.from, input.to);
  if (!p.files.length && !p.payments.length) throw conflict('لا يوجد في هذه الفترة ما لم يُصدَّر من قبل — ما صُدِّر لا يُصدَّر مرتين');
  const me = req.auth.user;
  const sum = (kind: string) => p.payments.filter((x) => x.kind === kind).reduce((s, x) => s + x.amountHalalas, 0);
  try {
    const made = await withTransaction(async (session) => {
      const now = new Date();
      const [e] = await FinLedgerExport.create(
        [
          {
            number: await nextNumber('finLedgerExport', session),
            from: input.from,
            to: input.to,
            expenseCount: p.files.length,
            paymentCount: p.payments.length,
            approvedHalalas: p.files.reduce((s, c) => s + (c.approvedHalalas ?? 0), 0),
            paidHalalas: sum('payment'),
            reversedHalalas: sum('reversal'),
            note: input.note ?? '',
            byUserId: me._id,
            byName: me.displayNameAr,
            at: now,
          },
        ],
        { session },
      );
      // The unique index is the guard: a line another batch took at the same moment fails the whole batch.
      await FinLedgerExportLine.insertMany([...p.files.map((c) => ({ exportId: e._id, kind: 'expense', refId: c._id })), ...p.payments.map((x) => ({ exportId: e._id, kind: 'payment', refId: x._id }))], { session });
      await recordAudit(actorFrom(req), { action: 'create', resource: 'finance.ledgerExport', resourceId: String(e._id), after: { number: e.number, from: e.from, to: e.to, expenseCount: e.expenseCount, paymentCount: e.paymentCount } }, session);
      return e;
    });
    return shape(made);
  } catch (err) {
    if ((err as { code?: number }).code === 11000) throw conflict('صُدِّرت بنود من هذه الفترة للتو في ملف آخر؛ حدّث الصفحة');
    throw err;
  }
}

export const EXPENSE_COLUMNS = [
  'رقم ملف التصدير',
  'نوع القيد',
  'المصدر',
  'رقم الطلب',
  'تاريخ الاعتماد',
  'رمز القسم',
  'القسم',
  'رمز مركز التكلفة',
  'رمز نوع المصروف',
  'نوع المصروف',
  'رمز الحساب في البرنامج المحاسبي',
  'التصنيف الضريبي',
  'ضريبة قابلة للاسترداد',
  'المبلغ قبل الضريبة',
  'قيمة الضريبة',
  'الإجمالي',
  'نوع المستفيد',
  'المستفيد',
  'الرقم الضريبي للمورد',
  'رقم فاتورة المورد',
  'تاريخ الاستحقاق',
  'الوصف',
  'مسدد من العهدة رقم',
] as const;
export const PAYMENT_COLUMNS = ['رقم ملف التصدير', 'رقم السداد', 'نوع القيد', 'عكس للسداد رقم', 'تاريخ السداد الفعلي', 'المصدر', 'رقم الطلب', 'رمز القسم', 'المستفيد', 'المبلغ', 'المبلغ بالإشارة', 'طريقة الدفع', 'رقم المرجع', 'حساب الدفع', 'مسجل قبل سجل المدفوعات'] as const;

async function sheets(exportId: unknown, number: string) {
  const lines = await FinLedgerExportLine.find({ exportId }).select('kind refId').lean();
  const ids = (kind: string) => lines.filter((l) => l.kind === kind).map((l) => l.refId);
  const [files, payments, depts, types, taxes, centres] = await Promise.all([
    FinCase.find({ _id: { $in: ids('expense') } }).sort({ approvedAt: 1, _id: 1 }).lean() as unknown as Promise<Case[]>,
    FinPayment.find({ _id: { $in: ids('payment') } }).sort({ paidAt: 1, at: 1 }).lean(),
    departmentNames(),
    getSetting('finance.expenseTypes') as Promise<FinExpenseType[]>,
    getSetting('finance.taxCategories') as Promise<FinTaxCategory[]>,
    FinCostCentre.find({}).select('code').lean(),
  ]);
  const deptAr = new Map([...depts].map(([, d]) => [d.code, d.nameAr]));
  const typeOf = new Map(types.map((t) => [t.code, t]));
  const taxAr = new Map(taxes.map((t) => [t.code, t.nameAr]));
  const centreCode = new Map(centres.map((c) => [String(c._id), c.code]));
  const vatNumbers = new Map((await Party.find({ _id: { $in: files.map((c) => c.payee?.partyId).filter(Boolean) } }).select('vatNumber').lean()).map((x) => [String(x._id), x.vatNumber ?? '']));
  const expenses: unknown[][] = [];
  for (const c of files) {
    // A custody hand-over is cash in an employee's hand, not an expense (Q13): it is exported as its own kind of row so
    // the accounting program posts it to the account Finance chooses for custodies.
    const kind = c.requestTypeCode === 'custody' ? 'عهدة' : 'مصروف';
    const head = [number, kind, FIN_SOURCE_TYPE_AR[c.sourceType as FinSourceType], c.number, c.approvedAt ? riyadhDate(c.approvedAt) : '', c.departmentCode ?? '', deptAr.get(c.departmentCode ?? '') ?? ''];
    const tail = [c.payee?.kind === 'employee' ? 'موظف' : 'مورد', c.payee?.name ?? '', c.payee?.partyId ? (vatNumbers.get(String(c.payee.partyId)) ?? '') : '', c.supplierInvoiceNumber ?? '', c.dueDate ?? ''];
    const custody = c.custody?.settledHalalas ? (c.custody.number ?? '') : '';
    if (!c.lines?.length) {
      // Figures that are the source's own (a payroll run, a settlement, an advance): one row, unclassified.
      const net = c.figures?.netHalalas ?? c.approvedHalalas ?? 0;
      const vat = c.figures?.vatHalalas ?? 0;
      expenses.push([...head, '', '', '', '', '', '', riyals(net), riyals(vat), riyals(c.approvedHalalas ?? net + vat), ...tail, c.title ?? '', custody]);
      continue;
    }
    for (const l of c.lines) {
      const t = typeOf.get(l.expenseTypeCode);
      expenses.push([...head, l.costCentreId ? (centreCode.get(String(l.costCentreId)) ?? '') : '', l.expenseTypeCode, t?.nameAr ?? '', l.externalAccountCode || t?.externalCode || '', taxAr.get(l.taxCategory) ?? l.taxCategory, l.vatRecoverable ? 'نعم' : 'لا', riyals(l.netHalalas), riyals(l.vatHalalas), riyals(l.netHalalas + l.vatHalalas), ...tail, l.description || c.title || '', custody]);
    }
  }
  const paid = payments.map((p) => [
    number,
    p.number,
    p.kind === 'reversal' ? 'عكس سداد' : 'سداد',
    p.reverses?.number ?? '',
    p.paidAt,
    FIN_SOURCE_TYPE_AR[p.sourceType as FinSourceType],
    p.sourceNumber,
    p.departmentCode ?? '',
    p.payeeName ?? '',
    riyals(p.amountHalalas),
    riyals(p.kind === 'reversal' ? -p.amountHalalas : p.amountHalalas),
    p.method ? FIN_PAYMENT_METHOD_AR[p.method as FinPaymentMethod] : '',
    p.reference ?? '',
    p.payingAccountAr ?? '',
    p.adopted ? 'نعم' : 'لا',
  ]);
  return { expenses, paid };
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** A UTF-8 byte-order mark first: spreadsheet programs then read the Arabic columns as they are. */
const BOM = String.fromCharCode(0xfeff);
const toCsv = (header: readonly string[], rows: unknown[][]) => `${BOM}${[header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;

/** The batch's file: Excel with both sheets, or one sheet as CSV. Every download is audited. */
export async function ledgerExportFile(req: AuthedRequest, id: string, format: 'xlsx' | 'csv', sheet?: 'expenses' | 'payments'): Promise<{ fileName: string; contentType: string; body: Buffer | string }> {
  await assertFinance(req);
  if (!OID.test(id)) throw notFound();
  const e = await FinLedgerExport.findById(id).lean();
  if (!e) throw notFound();
  const { expenses, paid } = await sheets(e._id, e.number);
  await recordAudit(actorFrom(req), { action: 'export', resource: 'finance.ledgerExport', resourceId: id, sensitive: true, meta: { number: e.number, format, sheet: sheet ?? 'all', expenses: expenses.length, payments: paid.length } });
  if (format === 'csv') {
    const which = sheet ?? 'expenses';
    return { fileName: `${e.number}-${which}.csv`, contentType: 'text/csv; charset=utf-8', body: which === 'expenses' ? toCsv(EXPENSE_COLUMNS, expenses) : toCsv(PAYMENT_COLUMNS, paid) };
  }
  const wb = new ExcelJS.Workbook();
  for (const [name, header, rows] of [
    ['المصروفات المعتمدة', EXPENSE_COLUMNS, expenses],
    ['المدفوعات', PAYMENT_COLUMNS, paid],
  ] as const) {
    const ws = wb.addWorksheet(name, { views: [{ rightToLeft: true }] });
    ws.addRow([...header]).font = { bold: true };
    for (const r of rows) ws.addRow(r);
    ws.columns.forEach((c) => {
      c.width = 22;
    });
  }
  return { fileName: `${e.number}.xlsx`, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: Buffer.from(await wb.xlsx.writeBuffer()) };
}
