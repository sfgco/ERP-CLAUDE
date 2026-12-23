import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { AuditLog } from '../../core/audit/model';
import { getCode, liveCodeOf } from '../../core/coding';
import { opsApi as api, opsSetup, type OpsFx } from '../../test/opsFixtures';
import { OpsIssuedReport } from './model';

/**
 * NUM2 — «التقرير الشهري» takes `RPT-MON` at «إصدار نهائي» [POL-ADM-001; OPS §5, §6; DECISIONS §47 «NUM2: التشغيل»]:
 * the Operations manager issues an ended month once, as a snapshot that never changes, with its code from the coding
 * core in the same transaction; a change is «إصدار معدّل» (a new code linked to the original); a cancellation keeps
 * the code, «ملغي» with its reason. The live report stays a draft. Every name is invented (public repo rule).
 */
const riyadh = () => new Date(Date.now() + 3 * 3600_000);
const YEAR = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Riyadh', year: 'numeric' }).format(
  new Date(),
);
const monthAt = (offset: number) => {
  const d = riyadh();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1)).toISOString().slice(0, 7);
};
const LAST = monthAt(-1);
const BEFORE = monthAt(-2);
const NOW = monthAt(0);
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
async function issueLast(fx: OpsFx, period = LAST) {
  const r = await issue(fx.t.khalid, period);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as { _id: string; code: string; period: string; state: string };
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
      expect(
        (await api(fx.t[who]).post(`/ops/reports/monthly/issued/${first._id}/amend`, { reason: 'تصحيح' }))
          .status,
        who,
      ).toBe(403);
      expect(
        (await api(fx.t[who]).post(`/ops/reports/monthly/issued/${first._id}/cancel`, { reason: 'خطأ' }))
          .status,
        who,
      ).toBe(403);
      expect(
        (await api(fx.t[who]).post(`/ops/reports/monthly/issued/${first._id}/cancel`, {})).status,
        who,
      ).toBe(403);
    }
    expect((await getCode(first.code))?.state).toBe('approved');
  });

  it('the issued reports are read by whoever reads the monthly report: the manager and the executive', async () => {
    const fx = await opsSetup();
    const first = await issueLast(fx);
    for (const who of ['khalid', 'ceo'] as const) {
      const list = await api(fx.t[who]).get('/ops/reports/monthly/issued');
      expect(list.status, who).toBe(200);
      expect(list.body.items.map((i: { code: string }) => i.code)).toEqual([first.code]);
      expect(list.body.canAct).toBe(who === 'khalid');
      const one = await issued(fx.t[who], first._id);
      expect(one.status, who).toBe(200);
      expect(one.body).toMatchObject({ code: first.code, period: LAST, canAct: who === 'khalid' });
      expect(one.body.snapshot).toBeUndefined();
      const x = await binary(api(fx.t[who]).get(`/ops/reports/monthly/issued/${first._id}/xlsx`));
      expect(x.status, who).toBe(200);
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

  it('only an ended month, by its month alone: the current or a coming month, a bad month or a typed number are refused', async () => {
    const fx = await opsSetup();
    for (const p of [NOW, monthAt(1)]) {
      const r = await issue(fx.t.khalid, p);
      expect(r.status, p).toBe(400);
      expect(JSON.stringify(r.body)).toContain('بعد انتهائه');
    }
    expect((await issue(fx.t.khalid, '2026-13')).status).toBe(400);
    expect((await api(fx.t.khalid).post('/ops/reports/monthly/issue', {})).status).toBe(400);
    const typed = await api(fx.t.khalid).post('/ops/reports/monthly/issue', {
      period: LAST,
      code: 'RPT-MON-2026-777',
    });
    expect(typed.status).toBe(400);
    expect(await OpsIssuedReport.countDocuments()).toBe(0);
  });

  it('one issued report per month: a second issue is refused (409) and the live view names the issued one', async () => {
    const fx = await opsSetup();
    const live = await api(fx.t.khalid).get(`/ops/reports/monthly?period=${LAST}`);
    expect(live.body.issue).toEqual({ ended: true, issued: null, canIssue: true });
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
      issued: null,
      canIssue: false,
    });
  });

  it('the issued figures never change: what the manager types after the issue reaches the live report only', async () => {
    const fx = await opsSetup();
    const first = await issueLast(fx);
    const note = await api(fx.t.khalid).post('/ops/reports/monthly/notes', {
      period: LAST,
      section: 'onTime',
      text: 'ملاحظة بعد الإصدار',
    });
    expect(note.status, JSON.stringify(note.body)).toBe(201);
    const live = await api(fx.t.khalid).get(`/ops/reports/monthly?period=${LAST}`);
    expect(live.body.onTime.note.current.text).toBe('ملاحظة بعد الإصدار');
    const frozen = await issued(fx.t.khalid, first._id);
    expect(frozen.body.report.period).toBe(LAST);
    expect(frozen.body.report.onTime.note.current).toBeNull();
    expect(frozen.body.report.onTime.blocks).toHaveLength(4);
    // The Excel of the issued report carries its code; the live one says it is not the official report.
    const rows = await sheetRows(
      (await binary(api(fx.t.khalid).get(`/ops/reports/monthly/issued/${first._id}/xlsx`))).body,
    );
    expect(rows.find((r) => r[0] === 'رمز التقرير')?.[1]).toBe(code(1));
    expect(rows.find((r) => r[0] === 'حالة التقرير')?.[1]).toBe('صادر');
    const draft = await sheetRows(
      (await binary(api(fx.t.khalid).get(`/ops/reports/monthly/xlsx?period=${LAST}`))).body,
    );
    expect(draft.find((r) => r[0] === 'حالة التقرير')?.[1]).toBe('مسودة حية — ليس تقريراً رسمياً صادراً');
    expect(draft.some((r) => r[0] === 'رمز التقرير')).toBe(false);
  });
});

describe('NUM2 Operations — «إصدار معدّل» and «إلغاء»', () => {
  it('an amended version: a reason, a new snapshot and a new code linked both ways; the original «مستبدل بإصدار معدّل»', async () => {
    const fx = await opsSetup();
    const first = await issueLast(fx);
    const amend = (id: string, body: Record<string, unknown>) =>
      api(fx.t.khalid).post(`/ops/reports/monthly/issued/${id}/amend`, body);
    expect((await amend(first._id, {})).status).toBe(400);
    expect((await amend(first._id, { reason: '   ' })).status).toBe(400);
    expect((await amend(first._id, { reason: 'تصحيح', code: 'RPT-MON-2026-900' })).status).toBe(400);
    await api(fx.t.khalid).post('/ops/reports/monthly/notes', {
      period: LAST,
      section: 'sales',
      text: 'شاهد مضاف',
    });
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
    // Its figures stay readable; it is neither cancelled nor amended again.
    expect((await issued(fx.t.ceo, first._id)).body.report.period).toBe(LAST);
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
    // The month is issued again: a new document with the next code, not linked to the cancelled one.
    const fresh = await issueLast(fx);
    expect(fresh).toMatchObject({ code: code(2), state: 'issued', amendsCode: null });
    expect((await getCode(code(1)))?.state).toBe('cancelled');
  });
});
