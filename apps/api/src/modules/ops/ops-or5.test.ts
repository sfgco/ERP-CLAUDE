import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { OPS_REPORTS } from '@eayni/shared';
import { AuditLog } from '../../core/audit/model';
import { initiativeAtOps, opsApi as api, opsSetup, scrapAtOps, type OpsFx } from '../../test/opsFixtures';
import { rebuildJobs } from './jobs.service';
import { OPS_DAILY_WEIGHTS_EXPORT } from './weights/export';
import { WeightReceipt } from './weights/model';

/**
 * OR5 — «التقرير اليومي لعمليات الاستلام والأوزان» and its export [OPS §5, §6; SUS §10; DECISIONS §44 N6 — Q31–Q35]:
 * the file equals the page; totals cover the whole filter; corrected rows stay out of every total; the export is the
 * Operations manager's and the executive's.
 */
const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
const act = (token: string, id: string, body: Record<string, unknown>) =>
  api(token).post(`/ops/visits/${id}/actions`, body);
const DAILY = OPS_DAILY_WEIGHTS_EXPORT;
const run = (token: string, body: Record<string, unknown>) =>
  api(token).post('/export', {
    resource: DAILY,
    format: 'preview',
    filters: { from: today(), to: today() },
    ...body,
  });
const binary = (req: ReturnType<ReturnType<typeof api>['post']>) =>
  req.buffer(true).parse((r, cb) => {
    const chunks: Buffer[] = [];
    r.on('data', (c: Buffer) => chunks.push(c));
    r.on('end', () => cb(null, Buffer.concat(chunks)));
  });

/** A scrap pickup of 500 kg of paper (a Sales request) and an initiative's 340 kg of clothes, both through visits. */
async function twoSources(fx: OpsFx) {
  const scrap = await scrapAtOps(fx);
  const ini = await initiativeAtOps(fx);
  await rebuildJobs();
  const pickup = (
    await api(fx.t.turki).post(`/ops/requests/sales_request/${scrap.id}/visits`, {
      type: 'collect',
      scheduledStart: inHours(1),
      assigneeUserIds: [String(fx.u.fahad._id)],
    })
  ).body;
  await act(fx.t.fahad, pickup._id, { action: 'start' });
  expect(
    (
      await api(fx.t.fahad).post(`/ops/visits/${pickup._id}/weights`, {
        receivedAt: today(),
        lines: [{ materialCode: 'paper', weightKg: 500 }],
      })
    ).status,
  ).toBe(200);
  const collect = (
    await api(fx.t.turki).post(`/ops/requests/sus_initiative/${ini.id}/visits`, {
      type: 'collect',
      scheduledStart: inHours(1),
      assigneeUserIds: [String(fx.u.fahad._id)],
    })
  ).body;
  await act(fx.t.fahad, collect._id, { action: 'start' });
  expect(
    (
      await api(fx.t.fahad).post(`/ops/visits/${collect._id}/weights`, {
        receivedAt: today(),
        lines: [{ materialCode: 'clothes', weightKg: 340 }],
      })
    ).status,
  ).toBe(200);
  return { scrap, ini };
}
/** A receipt written straight to the store, for volume and for a receipt of two materials. */
const stored = (
  fx: OpsFx,
  n: number,
  lines: { materialCode: string; weightKg: number }[],
  extra: Record<string, unknown> = {},
) => ({
  number: `WGT-T-${String(n).padStart(5, '0')}`,
  receivedOn: today(),
  period: today().slice(0, 7),
  sourceType: 'entity' as const,
  region: 'الرياض',
  lines,
  totalKg: lines.reduce((s, l) => s + l.weightKg, 0),
  byUserId: fx.u.khalid._id,
  byName: 'مدير تجريبي',
  at: new Date(Date.now() - n * 1000),
  ...extra,
});
const column = (header: string[], rows: unknown[][], label: string) =>
  rows.map((r) => r[header.indexOf(label)]);
const sum = (xs: unknown[]) => xs.reduce<number>((s, x) => s + (typeof x === 'number' ? x : 0), 0);

describe('Operations OR5 — the daily report and its export [OPS §5, §6; SUS §10; DECISIONS §44 N6]', () => {
  it('the file equals the page: a row for each receipt, a numeric column for each material, totals in kilograms and tons, a subtotal for each source', async () => {
    const fx = await opsSetup();
    await twoSources(fx);
    await WeightReceipt.create(
      stored(fx, 1, [
        { materialCode: 'clothes', weightKg: 10 },
        { materialCode: 'paper', weightKg: 20 },
      ]),
    );

    const page = (await api(fx.t.turki).get(`/ops/weights?from=${today()}&to=${today()}`)).body;
    expect(page).toMatchObject({
      total: 3,
      totalKg: 870,
      corrected: 0,
      truncated: false,
      can: { add: true, correct: false, export: false },
    });
    expect(page.byMaterial).toEqual([
      expect.objectContaining({ materialCode: 'paper', kg: 520 }),
      expect.objectContaining({ materialCode: 'clothes', kg: 350 }),
    ]);
    expect(
      page.bySource.map((s: { sourceType: string; labelAr: string; receipts: number; kg: number }) => [
        s.sourceType,
        s.labelAr,
        s.receipts,
        s.kg,
      ]),
    ).toEqual([
      ['initiative', 'مبادرة', 1, 340],
      ['entity', 'جهة / جمعية', 1, 30],
      ['sales_request', 'طلب من المبيعات', 1, 500],
    ]);
    expect((await api(fx.t.khalid).get('/ops/weights')).body.can).toMatchObject({
      correct: true,
      export: true,
    });
    expect((await api(fx.t.ceo).get('/ops/weights')).body.can).toMatchObject({
      add: false,
      correct: false,
      export: true,
    });

    // The columns offered: the fixed ones and one for each material of the list.
    const offered = (await api(fx.t.khalid).get('/export/resources')).body.items.find(
      (r: { resource: string }) => r.resource === DAILY,
    );
    const keys = offered.fields.map((f: { key: string }) => f.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'receivedOn',
        'number',
        'source',
        'm:clothes',
        'm:paper',
        'totalKg',
        'corrected',
      ]),
    );
    expect(offered.fields.find((f: { key: string }) => f.key === 'm:paper').labelAr).toMatch(/\(كجم\)$/);
    // It is the page's export, not an eighth report of §6.
    expect(OPS_REPORTS).toHaveLength(7);
    expect(DAILY.startsWith('ops.report.')).toBe(false);

    const fields = ['receivedOn', 'number', 'source', 'm:clothes', 'm:paper', 'totalKg'];
    const file = await run(fx.t.khalid, { fields });
    expect(file.status, JSON.stringify(file.body)).toBe(200);
    const { header, rows, footer, total } = file.body as {
      header: string[];
      rows: unknown[][];
      footer: unknown[][];
      total: number;
    };
    expect([header[0], header[1], header[2], header[5]]).toEqual([
      'تاريخ الاستلام',
      'رقم سجل الوزن',
      'مصدر الاستلام',
      'الإجمالي (كجم)',
    ]);
    expect(header[3]).toMatch(/\(كجم\)$/);
    expect(header[4]).toMatch(/\(كجم\)$/);
    expect(total).toBe(page.total);
    expect(column(header, rows, 'مصدر الاستلام').sort()).toEqual(
      ['جهة / جمعية', 'طلب من المبيعات', 'مبادرة'].sort(),
    );
    // Numbers that add up: each material's column equals its card, the total column equals «إجمالي المستلم».
    expect(sum(rows.map((r) => r[3]))).toBe(350);
    expect(sum(rows.map((r) => r[4]))).toBe(520);
    expect(sum(rows.map((r) => r[5]))).toBe(page.totalKg);
    expect(rows.every((r) => typeof r[5] === 'number')).toBe(true);
    expect(footer).toEqual([
      ['عدد الاستلامات: 3', '', '', '', '', ''],
      ['الإجمالي (كجم)', '', '', 350, 520, 870],
      ['الإجمالي (طن)', '', '', 0.35, 0.52, 0.87],
      ['مجموع «مبادرة» (كجم) — عدد الاستلامات: 1', '', '', 340, '', 340],
      ['مجموع «جهة / جمعية» (كجم) — عدد الاستلامات: 1', '', '', 10, 20, 30],
      ['مجموع «طلب من المبيعات» (كجم) — عدد الاستلامات: 1', '', '', '', 500, 500],
    ]);

    // Excel: the totals are numeric cells; the printable page carries the same lines.
    const xlsx = await binary(
      api(fx.t.khalid).post('/export', {
        resource: DAILY,
        format: 'xlsx',
        fields,
        filters: { from: today(), to: today() },
      }),
    );
    expect(xlsx.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.body as never);
    const ws = wb.worksheets[0];
    expect(ws.rowCount).toBe(1 + 3 + 6);
    expect(ws.getRow(6).getCell(1).value).toBe('الإجمالي (كجم)');
    expect(ws.getRow(6).getCell(6).value).toBe(870);
    expect(ws.getRow(7).getCell(6).value).toBe(0.87);
    expect(typeof ws.getRow(2).getCell(6).value).toBe('number');
    const print = await api(fx.t.khalid).post('/export', {
      resource: DAILY,
      format: 'pdf',
      fields,
      filters: { from: today(), to: today() },
    });
    expect(print.text).toContain('الإجمالي (طن)');
    expect(print.text).toContain('مجموع «طلب من المبيعات» (كجم)');

    // The export follows the right that exists (Q35): the manager and the executive; the Operations employee reads the page only.
    expect((await run(fx.t.ceo, { fields })).status).toBe(200);
    expect((await run(fx.t.turki, { fields })).status).toBe(403);
    expect((await run(fx.t.fahad, { fields })).status).toBe(403);
    expect((await run(fx.t.reem, { fields })).status).toBe(403);
    // Only allow-listed columns, wrong filters refused, and every export audited.
    expect((await run(fx.t.khalid, { fields: ['number', 'm:not-a-material'] })).status).toBe(400);
    expect(
      (await run(fx.t.khalid, { fields, filters: { from: '2026-12-10', to: '2026-12-01' } })).status,
    ).toBe(400);
    expect((await run(fx.t.khalid, { fields, filters: { sourceType: 'nothing' } })).status).toBe(400);
    expect(
      await AuditLog.countDocuments({ action: 'export', resource: 'ops.reports', 'meta.fields': 'm:paper' }),
    ).toBe(4);
  });

  it("the page's filters are the file's: a source, and a material whose kilograms alone are shown and added", async () => {
    const fx = await opsSetup();
    await twoSources(fx);
    await WeightReceipt.create(
      stored(fx, 1, [
        { materialCode: 'clothes', weightKg: 10 },
        { materialCode: 'paper', weightKg: 20 },
      ]),
    );
    const fields = ['number', 'source', 'm:clothes', 'm:paper', 'totalKg'];

    const sales = await run(fx.t.khalid, {
      fields,
      filters: { from: today(), to: today(), sourceType: 'sales_request' },
    });
    expect(sales.body.total).toBe(1);
    expect(sales.body.footer[1]).toEqual(['الإجمالي (كجم)', '', '', 500, 500]);
    expect(sales.body.footer).toHaveLength(4);

    // Finding 3: with a material chosen, the row's total is that material's — the column equals the card.
    const page = (await api(fx.t.turki).get(`/ops/weights?materialCode=paper`)).body;
    expect(page).toMatchObject({ total: 2, totalKg: 520 });
    expect(page.byMaterial).toEqual([expect.objectContaining({ materialCode: 'paper', kg: 520 })]);
    expect(
      page.items.map((r: { countedKg: number }) => r.countedKg).sort((a: number, b: number) => a - b),
    ).toEqual([20, 500]);
    expect(page.items.find((r: { countedKg: number }) => r.countedKg === 20).totalKg).toBe(30); // the receipt itself is unchanged
    const paper = await run(fx.t.khalid, { fields, filters: { materialCode: 'paper' } });
    expect(paper.body.total).toBe(2);
    expect(sum(paper.body.rows.map((r: unknown[]) => r[4]))).toBe(520);
    expect(paper.body.rows.every((r: unknown[]) => r[2] === '')).toBe(true);
    expect(paper.body.footer[1]).toEqual(['الإجمالي (كجم)', '', '', 520, 520]);

    // «تقرير الأوزان والمواد المستلمة» of §6 prints the source by its Arabic name.
    const report = await api(fx.t.khalid).post('/export', {
      resource: 'ops.report.weights',
      format: 'preview',
      fields: ['source', 'kg'],
      filters: {},
    });
    expect(report.body.rows.map((r: unknown[]) => r[0]).sort()).toEqual(
      ['جهة / جمعية', 'جهة / جمعية', 'طلب من المبيعات', 'مبادرة'].sort(),
    );
  });

  it('a corrected row is out of every total; it is shown only on request, marked, and counted apart (findings 2 and 5)', async () => {
    const fx = await opsSetup();
    await twoSources(fx);
    const before = (await api(fx.t.khalid).get('/ops/weights')).body;
    const paper = before.items.find((r: { sourceType: string }) => r.sourceType === 'sales_request');
    expect(
      (
        await api(fx.t.khalid).post(`/ops/weights/${paper._id}/correct`, {
          receivedAt: today(),
          lines: [{ materialCode: 'paper', weightKg: 450 }],
          reason: 'خطأ في الميزان',
        })
      ).status,
    ).toBe(201);

    const page = (await api(fx.t.khalid).get('/ops/weights')).body;
    expect(page).toMatchObject({ total: 2, totalKg: 790, corrected: 0 });
    expect(page.items).toHaveLength(2);
    const withOld = (await api(fx.t.khalid).get('/ops/weights?includeCorrected=true')).body;
    expect(withOld).toMatchObject({ total: 2, totalKg: 790, corrected: 1 });
    expect(withOld.items).toHaveLength(3);

    const fields = ['number', 'm:paper', 'totalKg'];
    const plain = await run(fx.t.khalid, { fields });
    expect(plain.body.total).toBe(2);
    expect(plain.body.footer[1]).toEqual(['الإجمالي (كجم)', 450, 790]);
    // A corrected row is never exported unmarked.
    const unmarked = await run(fx.t.khalid, {
      fields,
      filters: { from: today(), to: today(), includeCorrected: true },
    });
    expect(unmarked.status).toBe(400);
    expect(unmarked.body.error.message).toMatch(/صُحّح بسجل أحدث/);
    const marked = await run(fx.t.khalid, {
      fields: [...fields, 'corrected', 'correctionReason'],
      filters: { from: today(), to: today(), includeCorrected: true },
    });
    expect(marked.body.total).toBe(3);
    expect(marked.body.rows.filter((r: unknown[]) => r[3] === 'نعم')).toHaveLength(1);
    expect(marked.body.rows.find((r: unknown[]) => r[3] === 'نعم')[2]).toBe(500);
    expect(marked.body.rows.filter((r: unknown[]) => r[4] === 'خطأ في الميزان')).toHaveLength(1);
    expect(marked.body.footer[0][0]).toBe('عدد الاستلامات: 2');
    expect(marked.body.footer[1].slice(0, 3)).toEqual(['الإجمالي (كجم)', 450, 790]);
    expect(marked.body.footer.at(-1)[0]).toMatch(/لا تدخل في أي مجموع/);
  });

  it("a period of more than a thousand receipts: the page shows a thousand rows and says so; its totals and the file's are of all of them (finding 1)", async () => {
    const fx = await opsSetup();
    const many = Array.from({ length: 1005 }, (_, i) =>
      stored(
        fx,
        i + 1,
        [{ materialCode: 'clothes', weightKg: 2 }],
        i % 5 === 0 ? { sourceType: 'cs_transfer' } : {},
      ),
    );
    await WeightReceipt.insertMany(many);

    const page = (await api(fx.t.turki).get('/ops/weights')).body;
    expect(page.items).toHaveLength(1000);
    expect(page).toMatchObject({ truncated: true, total: 1005, totalKg: 2010 });
    expect(
      page.bySource.map((s: { sourceType: string; receipts: number; kg: number }) => [
        s.sourceType,
        s.receipts,
        s.kg,
      ]),
    ).toEqual([
      ['entity', 804, 1608],
      ['cs_transfer', 201, 402],
    ]);

    const whole = await run(fx.t.khalid, { fields: ['number', 'totalKg'], limit: 5000 });
    expect(whole.body.total).toBe(1005);
    expect(whole.body.footer.slice(0, 3)).toEqual([
      ['عدد الاستلامات: 1005', ''],
      ['الإجمالي (كجم)', 2010],
      ['الإجمالي (طن)', 2.01],
    ]);
    expect(whole.body.footer).toHaveLength(5);
    // A file cut at the builder's limit keeps the totals of the whole filter and says it was cut.
    const cut = await run(fx.t.khalid, { fields: ['number', 'totalKg'], limit: 100 });
    expect(cut.body.total).toBe(100);
    expect(cut.body.footer[1]).toEqual(['الإجمالي (كجم)', 2010]);
    expect(cut.body.footer.at(-1)[0]).toBe('الملف يعرض أحدث 100 سجل من 1005؛ المجاميع تشمل الفترة كلها');
  });
});
