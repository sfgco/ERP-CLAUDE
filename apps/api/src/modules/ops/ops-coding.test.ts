import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditLog } from '../../core/audit/model';
import { getCode, liveCodeOf } from '../../core/coding';
import { opsApi as api, opsSetup, type OpsFx } from '../../test/opsFixtures';
import { OpsIssuedReport } from './model';

/**
 * NUM2 — «التقرير الشهري» takes `RPT-MON` at «إصدار نهائي» [POL-ADM-001; OPS §5, §6; DECISIONS §47 «NUM2: التشغيل»]:
 * the Operations manager issues an ended month from 2026-12 on, once, as a snapshot that never changes, with its code
 * from the coding core in the same transaction; a change is «إصدار معدّل» (a new code linked to the original, only when
 * the figures changed); a cancellation keeps the code, «ملغي» with its reason. The live report stays a draft. The clock
 * is fixed in March 2027, so the ended months are after the policy's first month whatever day the suite runs. Every name
 * is invented (public repo rule).
 */
const FIXED_NOW = new Date('2027-03-15T09:00:00Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(FIXED_NOW);
});
afterEach(() => {
  vi.useRealTimers();
});
const YEAR = '2027';
const NOW = '2027-03';
const LAST = '2027-02';
const BEFORE = '2027-01';
const code = (n: number) => `RPT-MON-${YEAR}-${String(n).padStart(3, '0')}`;
const issue = (token: string, period: string) => api(token).post('/ops/reports/monthly/issue', { period });
const issued = (token: string, id: string) => api(token).get(`/ops/reports/monthly/issued/${id}`);
const binary = (req: ReturnType<ReturnType<typeof api>['get']>) =>
  req.buffer(true).parse((r, cb) => {
    const chunks: Buffer[] = [];
    r.on('data', (c: Buffer) => chunks.push(c));
    r.on('end', () => cb(null, Buffer.concat(chunks)));
  });
async function sheetRows(buf: unknown): Promise<unknown[][]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as ArrayBuffer);
  const rows: unknown[][] = [];
  wb.worksheets[0]!.eachRow((row) => rows.push((row.values as unknown[]).slice(1)));
  return rows;
}
const headOf = (rows: unknown[][], label: string) => rows.find((r) => r[0] === label)?.[1];
async function xlsx(token: string, path: string) {
  const x = await binary(api(token).get(path));
  expect(x.status, path).toBe(200);
  return sheetRows(x.body);
}
async function issueLast(fx: OpsFx, period = LAST) {
  const r = await issue(fx.t.khalid, period);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as { _id: string; code: string; period: string; state: string };
}
/** A note typed into the month after its issue: the figures of the next snapshot differ from the issued one. */
async function changeMonth(fx: OpsFx, text: string, section: 'onTime' | 'sales' = 'sales') {
  const r = await api(fx.t.khalid).post('/ops/reports/monthly/notes', { period: LAST, section, text });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
}

describe('NUM2 Operations — who issues, amends and cancels «التقرير الشهري»', () => {
  it('the Operations manager only: the desk, field staff, the executive and other departments are refused, 403 before 400', async () => {
    const fx = await opsSetup();
    for (const who of ['turki', 'fahad', 'yousef', 'ceo', 'sami', 'saleh', 'reem', 'arwa'] as const) {
      expect((await issue(fx.t[who], LAST)).status, who).toBe(403);
      // A caller without the right is told 403 whatever he sent (QA API-2).
      expect((await api(fx.t[who]).post('/ops/reports/monthly/issue', {})).status, who).toBe(403);
    }
    expect(await OpsIssuedReport.countDocuments()).toBe(0);
    const first = await issueLast(fx);
    for (const who of ['turki', 'fahad', 'ceo', 'sami'] as const) {
      const path = `/ops/reports/monthly/issued/${first._id}`;
      expect((await api(fx.t[who]).post(`${path}/amend`, { reason: 'تصحيح' })).status, who).toBe(403);
      expect((await api(fx.t[who]).post(`${path}/amend`, {})).status, who).toBe(403);
      expect((await api(fx.t[who]).post(`${path}/cancel`, { reason: 'خطأ' })).status, who).toBe(403);
      expect((await api(fx.t[who]).post(`${path}/cancel`, {})).status, who).toBe(403);
    }
    expect((await getCode(first.code))?.state).toBe('approved');
  });

  it('the issued reports are read by whoever reads the monthly report: the manager and the executive', async () => {
    const fx = await opsSetup();
    const first = await issueLast(fx);
    for (const who of ['khalid', 'ceo'] as const) {
      const list = await api(fx.t[who]).get('/ops/reports/monthly/issued');
      expect(list.status, who).toBe(200);
      expect(list.body.items.map((i: { code: string; kind: string }) => [i.code, i.kind])).toEqual([
        [first.code, 'monthly'],
      ]);
      expect(list.body.canAct).toBe(who === 'khalid');
      const one = await issued(fx.t[who], first._id);
      expect(one.status, who).toBe(200);
      expect(one.body).toMatchObject({
        code: first.code,
        kind: 'monthly',
        period: LAST,
        canAct: who === 'khalid',
      });
      // `report` is the frozen figures, never the kind; the stored JSON is not sent as such.
      expect(one.body.report).toMatchObject({ period: LAST });
      expect(one.body.snapshot).toBeUndefined();
      await xlsx(fx.t[who], `/ops/reports/monthly/issued/${first._id}/xlsx`);
    }
    for (const who of ['turki', 'fahad', 'sami', 'reem'] as const) {
      expect((await api(fx.t[who]).get('/ops/reports/monthly/issued')).status, who).toBe(403);
      expect((await issued(fx.t[who], first._id)).status, who).toBe(403);
      expect((await api(fx.t[who]).get(`/ops/reports/monthly/issued/${first._id}/xlsx`)).status, who).toBe(
        403,
      );
    }
    expect((await issued(fx.t.khalid, 'aaaaaaaaaaaaaaaaaaaaaaaa')).status).toBe(404);
    expect((await issued(fx.t.khalid, 'not-an-id')).status).toBe(404);
  });
});

describe('NUM2 Operations — «إصدار نهائي»', () => {
  it('an ended month takes RPT-MON in the coding register, the Operations department responsible, linked to its page', async () => {
    const fx = await opsSetup();
    const first = await issueLast(fx);
    expect(first).toMatchObject({ code: code(1), period: LAST, state: 'issued', stateAr: 'صادر' });
    const reg = await liveCodeOf('ops.monthlyReport', first._id);
    expect(reg).toMatchObject({
      code: code(1),
      classification: 'RPT-MON',
      departmentId: String(fx.dept.ops._id),
      link: `/ops/monthly-report?issued=${first._id}`,
      state: 'approved',
    });
    expect(reg?.title).toContain(LAST);
    // The core and the module both audit the issue.
    expect(await AuditLog.countDocuments({ resource: 'coding.code', resourceId: code(1) })).toBe(1);
    expect(
      await AuditLog.exists({ resource: 'ops.reports', action: 'create', resourceId: first._id }),
    ).toBeTruthy();
    // Another ended month is its own document, the next number of the year's series.
    expect((await issueLast(fx, BEFORE)).code).toBe(code(2));
  });

  it('only an ended month from 2026-12 on, by its month alone: the current or a coming month, an earlier month, a bad month or a typed number are refused', async () => {
    const fx = await opsSetup();
    for (const p of [NOW, '2027-04']) {
      const r = await issue(fx.t.khalid, p);
      expect(r.status, p).toBe(400);
      expect(JSON.stringify(r.body)).toContain('بعد انتهائه');
    }
    for (const p of ['2026-11', '2020-01']) {
      const r = await issue(fx.t.khalid, p);
      expect(r.status, p).toBe(400);
      expect(JSON.stringify(r.body)).toContain('أول شهر يُصدر تقريره 2026-12');
    }
    expect((await api(fx.t.khalid).get('/ops/reports/monthly?period=2026-11')).body.issue).toMatchObject({
      ended: true,
      beforeStart: true,
      canIssue: false,
    });
    expect((await issue(fx.t.khalid, '2026-13')).status).toBe(400);
    expect((await api(fx.t.khalid).post('/ops/reports/monthly/issue', {})).status).toBe(400);
    const typed = await api(fx.t.khalid).post('/ops/reports/monthly/issue', {
      period: LAST,
      code: 'RPT-MON-2026-777',
    });
    expect(typed.status).toBe(400);
    expect(await OpsIssuedReport.countDocuments()).toBe(0);
    // The policy's first month itself is issued.
    expect((await issueLast(fx, '2026-12')).code).toBe(code(1));
  });

  it('one issued report per month: a second issue is refused (409) and the live view names the issued one', async () => {
    const fx = await opsSetup();
    const live = await api(fx.t.khalid).get(`/ops/reports/monthly?period=${LAST}`);
    expect(live.body.issue).toEqual({
      ended: true,
      beforeStart: false,
      issued: null,
      cancelledCodes: [],
      canIssue: true,
    });
    const first = await issueLast(fx);
    const again = await issue(fx.t.khalid, LAST);
    expect(again.status).toBe(409);
    expect(JSON.stringify(again.body)).toContain('إصدار معدّل');
    expect(await OpsIssuedReport.countDocuments({ period: LAST })).toBe(1);
    const after = await api(fx.t.khalid).get(`/ops/reports/monthly?period=${LAST}`);
    expect(after.body.issue).toMatchObject({
      ended: true,
      canIssue: false,
      issued: { _id: first._id, code: code(1) },
    });
    // The executive reads it but never issues; the current month is not ended.
    expect((await api(fx.t.ceo).get(`/ops/reports/monthly?period=${BEFORE}`)).body.issue.canIssue).toBe(
      false,
    );
    expect((await api(fx.t.khalid).get(`/ops/reports/monthly?period=${NOW}`)).body.issue).toEqual({
      ended: false,
      beforeStart: false,
      issued: null,
      cancelledCodes: [],
      canIssue: false,
    });
  });

  it('the issued figures never change: what the manager types after the issue reaches the live report only', async () => {
    const fx = await opsSetup();
    const first = await issueLast(fx);
    await changeMonth(fx, 'ملاحظة بعد الإصدار', 'onTime');
    const live = await api(fx.t.khalid).get(`/ops/reports/monthly?period=${LAST}`);
    expect(live.body.onTime.note.current.text).toBe('ملاحظة بعد الإصدار');
    const frozen = await issued(fx.t.khalid, first._id);
    expect(frozen.body.report.period).toBe(LAST);
    expect(frozen.body.report.onTime.note.current).toBeNull();
    expect(frozen.body.report.onTime.blocks).toHaveLength(4);
    // The Excel of the issued report carries its code and its issue day in Riyadh; the live one says it is not the
    // official report and names the month's issued code.
    const rows = await xlsx(fx.t.khalid, `/ops/reports/monthly/issued/${first._id}/xlsx`);
    expect(headOf(rows, 'رمز التقرير')).toBe(code(1));
    expect(headOf(rows, 'حالة التقرير')).toBe('صادر');
    expect(headOf(rows, 'تاريخ الإصدار')).toBe('2027-03-15');
    const draft = await xlsx(fx.t.khalid, `/ops/reports/monthly/xlsx?period=${LAST}`);
    expect(headOf(draft, 'حالة التقرير')).toBe('مسودة حية — ليس تقريراً رسمياً صادراً');
    expect(headOf(draft, 'التقرير الصادر للشهر')).toBe(code(1));
    expect(draft.some((r) => r[0] === 'رمز التقرير')).toBe(false);
    const other = await xlsx(fx.t.khalid, `/ops/reports/monthly/xlsx?period=${BEFORE}`);
    expect(other.some((r) => r[0] === 'التقرير الصادر للشهر')).toBe(false);
  });

  it('the model keeps an issued report: no field but its state moves, and nothing is deleted', async () => {
    const fx = await opsSetup();
    const first = await issueLast(fx);
    for (const set of [
      { snapshot: '{}' },
      { code: 'RPT-MON-2027-900' },
      { period: BEFORE },
      { issuedByName: 'x' },
    ])
      await expect(OpsIssuedReport.updateOne({ _id: first._id }, { $set: set })).rejects.toThrow(
        /لا يُعدَّل/,
      );
    await expect(OpsIssuedReport.updateMany({}, { $unset: { amendsCode: 1 } })).rejects.toThrow(/لا يُعدَّل/);
    // A bare object is a replacement or Mongoose's implicit `$set` of a frozen field: refused either way.
    await expect(OpsIssuedReport.findOneAndUpdate({ _id: first._id }, { period: BEFORE })).rejects.toThrow(
      /لا يُستبدل|لا يُعدَّل/,
    );
    await expect(OpsIssuedReport.replaceOne({ _id: first._id }, { report: 'monthly' })).rejects.toThrow(
      /لا يُستبدل/,
    );
    await expect(OpsIssuedReport.deleteOne({ _id: first._id })).rejects.toThrow(/لا يُحذف/);
    await expect(OpsIssuedReport.deleteMany({})).rejects.toThrow(/لا يُحذف/);
    await expect(OpsIssuedReport.findOneAndDelete({ _id: first._id })).rejects.toThrow(/لا يُحذف/);
    await expect(OpsIssuedReport.bulkWrite([{ deleteOne: { filter: { _id: first._id } } }])).rejects.toThrow(
      /دفعة واحدة/,
    );
    const doc = await OpsIssuedReport.findById(first._id);
    doc!.snapshot = '{}';
    await expect(doc!.save()).rejects.toThrow(/لا يُعدَّل/);
    await expect(doc!.deleteOne()).rejects.toThrow(/لا يُحذف/);
    const kept = await OpsIssuedReport.findById(first._id).lean();
    expect(kept).toMatchObject({ code: code(1), period: LAST, state: 'issued' });
    expect(kept!.snapshot).not.toBe('{}');
  });
});

describe('NUM2 Operations — «إصدار معدّل» and «إلغاء»', () => {
  it('an amended version: a reason and changed figures, a new snapshot and a new code linked both ways; the original «مستبدل بإصدار معدّل»', async () => {
    const fx = await opsSetup();
    const first = await issueLast(fx);
    const amend = (id: string, body: Record<string, unknown>) =>
      api(fx.t.khalid).post(`/ops/reports/monthly/issued/${id}/amend`, body);
    expect((await amend(first._id, {})).status).toBe(400);
    expect((await amend(first._id, { reason: '   ' })).status).toBe(400);
    expect((await amend(first._id, { reason: 'تصحيح', code: 'RPT-MON-2026-900' })).status).toBe(400);
    // Nothing changed in the month's figures: no amended version, no number spent.
    const same = await amend(first._id, { reason: 'تصحيح' });
    expect(same.status).toBe(400);
    expect(JSON.stringify(same.body)).toContain('لم يتغير شيء في أرقام التقرير');
    expect(await getCode(code(2))).toBeNull();
    expect((await getCode(code(1)))?.state).toBe('approved');
    await changeMonth(fx, 'شاهد مضاف');
    const second = await amend(first._id, { reason: 'إضافة ملاحظة المبيعات' });
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect(second.body).toMatchObject({
      code: code(2),
      period: LAST,
      state: 'issued',
      amendsId: first._id,
      amendsCode: code(1),
      amendmentReason: 'إضافة ملاحظة المبيعات',
    });
    const original = (await issued(fx.t.khalid, first._id)).body;
    expect(original).toMatchObject({
      state: 'superseded',
      stateAr: 'مستبدل بإصدار معدّل',
      amendedById: second.body._id,
      amendedByCode: code(2),
      canAct: false,
    });
    expect(original.report.sales.note.current).toBeNull();
    expect((await issued(fx.t.khalid, second.body._id)).body.report.sales.note.current.text).toBe(
      'شاهد مضاف',
    );
    // Each Excel names the other version.
    const was = await xlsx(fx.t.khalid, `/ops/reports/monthly/issued/${first._id}/xlsx`);
    expect(headOf(was, 'استُبدل بالإصدار المعدّل')).toBe(code(2));
    const now = await xlsx(fx.t.khalid, `/ops/reports/monthly/issued/${second.body._id}/xlsx`);
    expect(headOf(now, 'إصدار معدّل من')).toBe(`${code(1)} — إضافة ملاحظة المبيعات`);
    // The register: the original superseded, the new one approved and linked to it.
    expect(await getCode(code(1))).toMatchObject({ state: 'superseded', amendedBy: code(2) });
    expect(await liveCodeOf('ops.monthlyReport', second.body._id)).toMatchObject({
      code: code(2),
      amendsCode: code(1),
      link: `/ops/monthly-report?issued=${second.body._id}`,
    });
    expect(await liveCodeOf('ops.monthlyReport', first._id)).toBeNull();
    // A superseded report is neither amended nor cancelled again; the month still has one issued report.
    expect((await amend(first._id, { reason: 'مرة أخرى' })).status).toBe(409);
    expect(
      (await api(fx.t.khalid).post(`/ops/reports/monthly/issued/${first._id}/cancel`, { reason: 'خطأ' }))
        .status,
    ).toBe(409);
    expect(await OpsIssuedReport.countDocuments({ period: LAST, state: 'issued' })).toBe(1);
    expect((await issue(fx.t.khalid, LAST)).status).toBe(409);
    expect(
      await AuditLog.exists({ resource: 'ops.reports', action: 'transition', resourceId: first._id }),
    ).toBeTruthy();
    const list = (await api(fx.t.khalid).get(`/ops/reports/monthly/issued?period=${LAST}`)).body.items;
    expect(list.map((i: { code: string; state: string }) => [i.code, i.state])).toEqual([
      [code(2), 'issued'],
      [code(1), 'superseded'],
    ]);
  });

  it('a cancellation keeps the code «ملغي» with its reason; the month may then be issued afresh with a new code', async () => {
    const fx = await opsSetup();
    const first = await issueLast(fx);
    const cancel = (id: string, body: Record<string, unknown>) =>
      api(fx.t.khalid).post(`/ops/reports/monthly/issued/${id}/cancel`, body);
    expect((await cancel(first._id, {})).status).toBe(400);
    const done = await cancel(first._id, { reason: 'صدر بالخطأ قبل اكتمال الأوزان' });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body).toMatchObject({
      code: code(1),
      state: 'cancelled',
      stateAr: 'ملغي',
      cancelReason: 'صدر بالخطأ قبل اكتمال الأوزان',
    });
    expect(await getCode(code(1))).toMatchObject({
      state: 'cancelled',
      stateAr: 'ملغي',
      cancelReason: 'صدر بالخطأ قبل اكتمال الأوزان',
    });
    // Its figures stay readable, its Excel carries the reason; it is neither cancelled nor amended again.
    expect((await issued(fx.t.ceo, first._id)).body.report.period).toBe(LAST);
    const rows = await xlsx(fx.t.khalid, `/ops/reports/monthly/issued/${first._id}/xlsx`);
    expect(headOf(rows, 'حالة التقرير')).toBe('ملغي');
    expect(headOf(rows, 'سبب الإلغاء')).toBe('صدر بالخطأ قبل اكتمال الأوزان');
    expect((await cancel(first._id, { reason: 'مرة أخرى' })).status).toBe(409);
    expect(
      (await api(fx.t.khalid).post(`/ops/reports/monthly/issued/${first._id}/amend`, { reason: 'تصحيح' }))
        .status,
    ).toBe(409);
    expect(
      await AuditLog.exists({
        resource: 'ops.reports',
        action: 'transition',
        resourceId: first._id,
        'meta.to': 'cancelled',
      }),
    ).toBeTruthy();
    // The live view names the cancelled code and offers the issue again.
    expect((await api(fx.t.khalid).get(`/ops/reports/monthly?period=${LAST}`)).body.issue).toMatchObject({
      issued: null,
      cancelledCodes: [code(1)],
      canIssue: true,
    });
    // The month is issued again: a new document with the next code, not linked to the cancelled one.
    const fresh = await issueLast(fx);
    expect(fresh).toMatchObject({ code: code(2), state: 'issued', amendsCode: null });
    expect((await getCode(code(1)))?.state).toBe('cancelled');
  });
});
