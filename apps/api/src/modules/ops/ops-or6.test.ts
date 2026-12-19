import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_OPS_REPORT_AREAS, OPS_KPIS, OPS_MONTHLY_BLOCKS, OPS_UNPLACED_AREA } from '@eayni/shared';
import { AuditLog } from '../../core/audit/model';
import { kpiReader } from '../../core/kpi/registry';
import { setModuleTarget } from '../../core/targets/modules';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import {
  initiativeAtOps,
  opsApi as api,
  opsSetup,
  salesCustomer,
  scrapAtOps,
  transferToOps,
  type OpsFx,
} from '../../test/opsFixtures';
import { upload } from '../../test/salesFixtures';
import { CsTransfer } from '../cs/model';
import { SalesRequest } from '../sales/requests.model';
import { rebuildJobs } from './jobs.service';
import { OpsJob, OpsReportEntry } from './model';
import { areaColumns, areaIndex } from './monthlyReport';

/**
 * OR6 — «التقرير الشهري» [OPS §5, §6; DECISIONS §44 N5 — Q17–Q30, Q48–Q50, O3–O5, O8]: the template's head and three
 * sections, computed live; four blocks whose computed three add up to the intake; on-time facts stored when they happen;
 * the typed cells as append-only versions; the areas a list that grows and is never cut; read by the Operations manager
 * and the executive only. Every name, number and weight is invented.
 */
const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const riyadhDay = (d = new Date()) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
const period = () => riyadhDay().slice(0, 7);
const lastDay = (p: string) =>
  new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 0)).toISOString().slice(0, 10);
const act = (token: string, id: string, body: Record<string, unknown>) =>
  api(token).post(`/ops/visits/${id}/actions`, body);
const report = (token: string, p = period()) => api(token).get(`/ops/reports/monthly?period=${p}`);
const block = (body: { onTime: { blocks: { key: string }[] } }, key: string) =>
  body.onTime.blocks.find((b) => b.key === key) as unknown as Record<string, unknown> & {
    requests: Record<string, unknown>[];
  };
const binary = (req: ReturnType<ReturnType<typeof api>['get']>) =>
  req.buffer(true).parse((r, cb) => {
    const chunks: Buffer[] = [];
    r.on('data', (c: Buffer) => chunks.push(c));
    r.on('end', () => cb(null, Buffer.concat(chunks)));
  });

/** A scrap pickup weighed by Operations: a collect visit with its receipt, finished (the first visit of the request). */
async function weighedScrap(fx: OpsFx, direction: 'sell' | 'buy' | null, kg: number, customerId?: string) {
  const scrap = await scrapAtOps(fx, customerId);
  if (direction) await SalesRequest.updateOne({ _id: scrap.id }, { $set: { 'scrap.direction': direction } });
  await rebuildJobs();
  const visit = await api(fx.t.turki).post(`/ops/requests/sales_request/${scrap.id}/visits`, {
    type: 'collect',
    scheduledStart: inHours(1),
    assigneeUserIds: [String(fx.u.fahad._id)],
  });
  expect(visit.status, JSON.stringify(visit.body)).toBe(201);
  expect((await act(fx.t.fahad, visit.body._id, { action: 'start' })).status).toBe(200);
  const w = await api(fx.t.fahad).post(`/ops/visits/${visit.body._id}/weights`, {
    receivedAt: riyadhDay(),
    lines: [{ materialCode: 'paper', weightKg: kg }],
  });
  expect(w.status, JSON.stringify(w.body)).toBe(200);
  const done = await act(fx.t.fahad, visit.body._id, { action: 'finish' });
  expect(done.status, JSON.stringify(done.body)).toBe(200);
  return { ...scrap, visitId: visit.body._id as string, visitNumber: visit.body.number as string };
}

describe('OR6 — who reads and who writes «التقرير الشهري»', () => {
  it('the Operations manager and the executive read and export; the desk, field staff and other departments are refused', async () => {
    const fx = await opsSetup();
    for (const who of ['khalid', 'ceo'] as const) {
      const r = await report(fx.t[who]);
      expect(r.status, `${who} ${JSON.stringify(r.body)}`).toBe(200);
      const x = await binary(api(fx.t[who]).get(`/ops/reports/monthly/xlsx?period=${period()}`));
      expect(x.status, who).toBe(200);
    }
    expect((await report(fx.t.khalid)).body).toMatchObject({ canWrite: true, canExport: true });
    expect((await report(fx.t.ceo)).body).toMatchObject({ canWrite: false, canExport: true });
    for (const who of ['turki', 'fahad', 'sami', 'saleh', 'reem', 'arwa', 'shahad'] as const) {
      expect((await report(fx.t[who])).status, who).toBe(403);
      expect((await api(fx.t[who]).get(`/ops/reports/monthly/xlsx?period=${period()}`)).status, who).toBe(
        403,
      );
    }
    // Writing is the manager's only: the executive and the desk are refused every typed cell.
    for (const who of ['ceo', 'turki', 'fahad'] as const) {
      expect(
        (
          await api(fx.t[who]).post('/ops/reports/monthly/notes', {
            period: period(),
            section: 'onTime',
            text: 'ملاحظة',
          })
        ).status,
        who,
      ).toBe(403);
      expect(
        (
          await api(fx.t[who]).post('/ops/reports/monthly/evidence', {
            period: period(),
            row: 'scrap',
            text: 'مرجع',
          })
        ).status,
        who,
      ).toBe(403);
      expect(
        (
          await api(fx.t[who]).post('/ops/reports/monthly/app-counts', {
            period: period(),
            total: 1,
            onTime: 1,
            errors: 0,
            source: 'hand_count',
          })
        ).status,
        who,
      ).toBe(403);
    }
    expect(await OpsReportEntry.countDocuments()).toBe(0);
  });

  it('validates the month, the section, the counts and an unchanged text', async () => {
    const fx = await opsSetup();
    expect((await api(fx.t.khalid).get('/ops/reports/monthly?period=2026-13')).status).toBe(400);
    const post = (path: string, body: Record<string, unknown>) =>
      api(fx.t.khalid).post(`/ops/reports/monthly/${path}`, { period: period(), ...body });
    expect((await post('notes', { section: 'satisfaction', text: 'نص' })).status).toBe(400);
    expect((await post('notes', { section: 'onTime', text: '' })).status).toBe(400);
    expect((await post('evidence', { row: 'other', text: 'نص' })).status).toBe(400);
    const over = await post('app-counts', { total: 3, onTime: 4, errors: 0, source: 'hand_count' });
    expect(over.status).toBe(400);
    expect(JSON.stringify(over.body)).toContain('لا تزيد على إجمالي الطلبات');
    expect((await post('app-counts', { total: 3, onTime: 2, errors: -1, source: 'hand_count' })).status).toBe(
      400,
    );
    expect((await post('app-counts', { total: 3, onTime: 2, errors: 0, source: 'app_panel' })).status).toBe(
      400,
    );
    expect((await post('notes', { section: 'onTime', text: 'أول ملاحظة' })).status).toBe(201);
    expect((await post('notes', { section: 'onTime', text: 'أول ملاحظة' })).status).toBe(400);
  });
});

describe('OR6 — the head and «رضاء العملاء»', () => {
  it('the year, the month and its first and last day; «المسؤول» from the org chart; Customer Service’s counts, the repeated ones «—»', async () => {
    const fx = await opsSetup();
    const r = (await report(fx.t.khalid)).body;
    expect(r).toMatchObject({
      period: period(),
      year: Number(period().slice(0, 4)),
      month: Number(period().slice(5, 7)),
      from: `${period()}-01`,
      to: lastDay(period()),
    });
    expect(r.responsible).toContain(fx.u.khalid.displayNameAr);
    expect(r.satisfaction).toMatchObject({
      reviews: 0,
      negative: 0,
      satisfactionPct: null,
      repeatedNegative: null,
      repeatedNegativePct: null,
    });
  });
});

describe('OR6 — «تنفيذ الطلبات في الوقت»', () => {
  it('four blocks; the computed three add up to the intake; on time by the first visit; errors by the one definition', async () => {
    const fx = await opsSetup();
    const scrap = await weighedScrap(fx, 'sell', 400);
    const ini = await initiativeAtOps(fx);
    const tr = await transferToOps(fx);
    await rebuildJobs();
    // The initiative's first visit did not take place: «لم تتم» is an error and the request was not done on its day.
    const v = await api(fx.t.turki).post(`/ops/requests/sus_initiative/${ini.id}/visits`, {
      type: 'collect',
      scheduledStart: inHours(1),
      assigneeUserIds: [String(fx.u.fahad._id)],
    });
    expect(v.status, JSON.stringify(v.body)).toBe(201);
    expect((await act(fx.t.fahad, v.body._id, { action: 'not_done', reason: 'الجهة مغلقة' })).status).toBe(
      200,
    );

    const r = (await report(fx.t.khalid)).body;
    expect(r.onTime.blocks.map((b: { key: string }) => b.key)).toEqual([...OPS_MONTHLY_BLOCKS]);
    const sales = block(r, 'sales');
    const sus = block(r, 'sustainability');
    const ops = block(r, 'ops');
    const app = block(r, 'app');
    expect(sales).toMatchObject({
      labelAr: 'المبيعات',
      typed: false,
      total: 1,
      onTime: 1,
      unknown: 0,
      onTimeBp: 10_000,
      errors: 0,
      errorBp: 0,
      onTimeTarget: null,
    });
    expect(sales.requests[0]).toMatchObject({
      number: scrap.number,
      scheduled: 'yes',
      done: 'yes',
      onTime: true,
      errors: [],
      link: `/ops/requests/sales_request/${scrap.id}`,
    });
    expect(sus).toMatchObject({
      labelAr: 'التنمية',
      total: 1,
      onTime: 0,
      onTimeBp: 0,
      errors: 1,
      errorBp: 10_000,
    });
    expect(sus.requests[0]).toMatchObject({
      number: ini.number,
      scheduled: 'yes',
      done: 'no',
      onTime: false,
    });
    expect(sus.requests[0].errors).toEqual([
      { kind: 'visit_not_done', number: v.body.number, link: `/ops/visits/${v.body._id}` },
    ]);
    // «التشغيل» is Customer Service's transfers: not scheduled yet (within its rule), and a complaint counts as an error.
    expect(ops).toMatchObject({
      labelAr: 'التشغيل',
      total: 1,
      onTime: 0,
      complaints: 1,
      errors: 1,
      errorBp: 10_000,
    });
    expect(ops.requests[0]).toMatchObject({
      number: tr.number,
      scheduled: 'pending',
      done: 'pending',
      errors: [],
    });
    expect(app).toMatchObject({
      labelAr: 'التطبيق',
      typed: true,
      total: null,
      onTime: null,
      onTimeBp: null,
      errors: null,
      entry: { current: null, versions: [] },
    });

    // «إجمالي الطلبات» of the three equals the intake of the month, and each block's link opens as many requests.
    const from = `${period()}-01`;
    const to = lastDay(period());
    const intake = await api(fx.t.khalid).get(`/ops/requests?from=${from}&to=${to}&limit=100`);
    expect(intake.body.total).toBe((sales.total as number) + (sus.total as number) + (ops.total as number));
    for (const b of [sales, sus, ops]) {
      const [path, query] = String(b.intakeLink).split('?');
      expect(path).toBe('/ops/requests');
      expect((await api(fx.t.khalid).get(`/ops/requests?${query}&limit=100`)).body.total, String(b.key)).toBe(
        b.total,
      );
    }
    expect(ops.intakeLink).toContain('department=cs');

    // Governance reads the same rates through Operations' registered reader (GOV-a).
    const read = kpiReader('ops');
    expect(read).toBeTruthy();
    const month = await read!(period());
    expect(month['ops.on_time_sales']).toEqual({ actual: 10_000 });
    expect(month['ops.error_rate_sustainability']).toEqual({ actual: 10_000 });
    expect(Object.keys(month).sort()).toEqual(OPS_KPIS.map((k) => k.code).sort());

    // A request whose visit predates the stored facts shows «—»: its block's rate is «—», never a guess.
    await OpsJob.updateOne({ sourceType: 'sales_request', sourceId: scrap.id }, { $unset: { onTime: 1 } });
    const after = block((await report(fx.t.khalid)).body, 'sales');
    expect(after).toMatchObject({ total: 1, onTime: 0, unknown: 1, onTimeBp: null });
    expect(after.requests[0]).toMatchObject({ scheduled: 'unknown', done: 'unknown' });
  });

  it('a request still unscheduled past its deadline is late: «لم تُجدول ضمن المهلة» and an error, in the month it was referred', async () => {
    const fx = await opsSetup();
    const tr = await transferToOps(fx);
    // Referred eight days ago: past the three business days of `ops.scheduleWithinBusinessDays`.
    const referred = new Date(Date.now() - 8 * 86_400_000);
    await CsTransfer.updateOne({ _id: tr.id }, { $set: { transferredAt: referred, updatedAt: new Date() } });
    await rebuildJobs();
    const p = riyadhDay(referred).slice(0, 7);
    const ops = block((await report(fx.t.khalid, p)).body, 'ops');
    expect(ops.requests.find((x) => x.number === tr.number)).toMatchObject({
      scheduled: 'no',
      done: 'pending',
      onTime: false,
      errors: [{ kind: 'late' }],
    });
    // The late error and the complaint transfer: two errors on one request.
    expect(ops).toMatchObject({ total: 1, errors: 2, errorBp: 20_000, complaints: 1 });
  });

  it('the target at a block’s head comes from the one store; none shows «—» with no status', async () => {
    const fx = await opsSetup();
    await weighedScrap(fx, 'sell', 100);
    await setModuleTarget(
      { source: 'ops', period: period(), measure: 'ops.on_time_sales', unit: 'bp', direction: 'higher' },
      9_000,
      { userId: String(fx.u.khalid._id), name: 'خالد' },
      'مستهدف الشهر',
      { expectedVersion: null },
    );
    const r = (await report(fx.t.khalid)).body;
    expect(block(r, 'sales').onTimeTarget).toMatchObject({
      value: 9_000,
      minValue: 9_000,
      status: 'achieved',
      statusAr: 'محقق',
    });
    expect(block(r, 'sales').errorTarget).toBeNull();
    for (const k of ['app', 'sustainability', 'ops']) expect(block(r, k).onTimeTarget, k).toBeNull();
  });

  it('«التطبيق»: three typed counts with their source, the rates computed, each save a version, audited', async () => {
    const fx = await opsSetup();
    const file = await upload(fx.t.khalid, 'app-team-report.pdf');
    const first = await api(fx.t.khalid).post('/ops/reports/monthly/app-counts', {
      period: period(),
      total: 20,
      onTime: 15,
      errors: 2,
      source: 'app_team_report',
      attachmentIds: [file],
    });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const second = await api(fx.t.khalid).post('/ops/reports/monthly/app-counts', {
      period: period(),
      total: 20,
      onTime: 16,
      errors: 2,
      source: 'hand_count',
      note: 'بعد المراجعة',
    });
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    const app = block((await report(fx.t.ceo)).body, 'app');
    expect(app).toMatchObject({
      typed: true,
      total: 20,
      onTime: 16,
      onTimeBp: 8_000,
      errors: 2,
      errorBp: 1_000,
    });
    const entry = app.entry as { current: Record<string, unknown>; versions: Record<string, unknown>[] };
    expect(entry.current).toMatchObject({
      version: 2,
      source: 'hand_count',
      sourceAr: 'عدّ يدوي',
      text: 'بعد المراجعة',
      byName: fx.u.khalid.displayNameAr,
    });
    expect(entry.versions.map((x) => x.version)).toEqual([2, 1]);
    expect(entry.versions[1]).toMatchObject({
      counts: { total: 20, onTime: 15, errors: 2 },
      sourceAr: 'تقرير فريق التطبيق',
      attachmentIds: [file],
    });
    expect(await OpsReportEntry.countDocuments({ kind: 'app_counts' })).toBe(2);
    expect(
      await AuditLog.countDocuments({ resource: 'ops.reports', action: { $in: ['create', 'update'] } }),
    ).toBe(2);
    expect((await kpiReader('ops')!(period()))['ops.on_time_app']).toEqual({ actual: 8_000 });
  });

  it('«ملاحظات» and the typed «موقع الشاهد»: versions that keep the earlier ones; a withdrawal is a version too', async () => {
    const fx = await opsSetup();
    const note = (text: string) =>
      api(fx.t.khalid).post('/ops/reports/monthly/notes', { period: period(), section: 'sales', text });
    expect((await note('تأخر تحصيل فاتورتين')).status).toBe(201);
    expect((await note('تحصّلت الفاتورتان')).status).toBe(201);
    expect((await note('')).status).toBe(201);
    const file = await upload(fx.t.khalid, 'evidence.pdf');
    expect(
      (
        await api(fx.t.khalid).post('/ops/reports/monthly/evidence', {
          period: period(),
          row: 'scrap',
          text: 'محضر الوزن رقم ٧',
          attachmentIds: [file],
        })
      ).status,
    ).toBe(201);
    // A later version carrying the same file keeps it on the cell.
    expect(
      (
        await api(fx.t.khalid).post('/ops/reports/monthly/evidence', {
          period: period(),
          row: 'scrap',
          text: 'محضر الوزن رقم ٨',
          attachmentIds: [file],
        })
      ).status,
    ).toBe(201);
    const r = (await report(fx.t.khalid)).body;
    expect(r.sales.note.current).toBeNull();
    expect(r.sales.note.versions.map((x: { text: string }) => x.text)).toEqual([
      '',
      'تحصّلت الفاتورتان',
      'تأخر تحصيل فاتورتين',
    ]);
    expect(r.sales.scrap.evidence.current).toMatchObject({
      version: 2,
      text: 'محضر الوزن رقم ٨',
      attachmentIds: [file],
    });
    expect(r.onTime.note).toEqual({ current: null, versions: [] });
    expect(await AuditLog.countDocuments({ resource: 'ops.reports' })).toBe(5);
  });
});

describe('OR6 — «مبيعات السكراب والورق»', () => {
  it('the weight that left by area, the bought scrap on its own line, «غير محددة» and «المجموع»; revenue is Finance’s', async () => {
    const fx = await opsSetup();
    const customer = await salesCustomer(fx, 'مصنع تجريبي للحديد', '0500000073');
    const sold = await weighedScrap(fx, 'sell', 500, customer);
    await weighedScrap(fx, 'buy', 300, customer);
    await weighedScrap(fx, null, 50, customer); // no direction yet: in neither line
    let s = (await report(fx.t.khalid)).body.sales;
    expect(s.columns.map((c: { key: string }) => c.key)).toEqual([
      ...DEFAULT_OPS_REPORT_AREAS.map((a) => a.key),
      OPS_UNPLACED_AREA,
    ]);
    // No city is placed under an area yet (the owner's value): every sale shows in «غير محددة», counted in «المجموع».
    expect(s.scrap).toMatchObject({
      weightKg: { [OPS_UNPLACED_AREA]: 500 },
      totalWeightKg: 500,
      totalRevenueHalalas: 0,
      totalInvoicedKg: 0,
    });
    expect(s.scrap.records).toEqual([
      {
        number: sold.number,
        link: `/ops/requests/sales_request/${sold.id}`,
        areaKey: OPS_UNPLACED_AREA,
        kg: 500,
        visits: [{ number: sold.visitNumber, link: `/ops/visits/${sold.visitId}` }],
      },
    ]);
    expect(s.bought).toMatchObject({ weightKg: { [OPS_UNPLACED_AREA]: 300 }, totalWeightKg: 300 });
    expect(s.paper).toMatchObject({
      configured: false,
      weightKg: null,
      totalWeightKg: null,
      revenueHalalas: null,
      totalRevenueHalalas: null,
    });

    // The manager places the city under «الرياض» (from the cities list) and adds an area; the sale moves to its column.
    await setSetting('ops.cities', { 'منطقة الرياض': ['الرياض'] }, SYSTEM_ACTOR);
    const areas = DEFAULT_OPS_REPORT_AREAS.map((a) =>
      a.key === 'riyadh' ? { ...a, cities: ['الرياض'] } : a,
    );
    const put = (token: string, value: unknown) => api(token).put('/ops/settings/ops.reportAreas', { value });
    expect((await put(fx.t.turki, areas)).status).toBe(403);
    const saved = await put(fx.t.khalid, [
      ...areas,
      { key: 'north', nameAr: 'الشمال', active: true, cities: [] },
    ]);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    s = (await report(fx.t.khalid)).body.sales;
    expect(s.columns.map((c: { key: string }) => c.key)).toContain('north');
    expect(s.scrap.weightKg).toEqual({ riyadh: 500 });
    expect(s.bought.weightKg).toEqual({ riyadh: 300 });

    // An area is stopped, never removed; a city outside the cities list, or under two areas, is refused.
    const listed = [...areas, { key: 'north', nameAr: 'الشمال', active: true, cities: [] }];
    expect(
      (
        await put(
          fx.t.khalid,
          listed.filter((a) => a.key !== 'south'),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await put(
          fx.t.khalid,
          listed.map((a) => (a.key === 'south' ? { ...a, cities: ['أبها'] } : a)),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await put(
          fx.t.khalid,
          listed.map((a) => (a.key === 'south' ? { ...a, cities: ['الرياض'] } : a)),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await put(
          fx.t.khalid,
          listed.map((a) => (a.key === 'south' || a.key === 'riyadh' ? { ...a, active: false } : a)),
        )
      ).status,
    ).toBe(200);
    // A stopped area keeps its column while it has a figure in the month; one with none leaves the month's columns.
    s = (await report(fx.t.khalid)).body.sales;
    const keys = s.columns.map((c: { key: string }) => c.key);
    expect(keys).toContain('riyadh');
    expect(keys).not.toContain('south');

    // The Excel carries the same figures, in tons.
    const x = await binary(api(fx.t.khalid).get(`/ops/reports/monthly/xlsx?period=${period()}`));
    expect(x.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(x.body as ArrayBuffer);
    const ws = wb.worksheets[0];
    expect(ws.getRow(1).getCell(1).value).toBe('التقرير الشهري — التشغيل');
    const rows: unknown[][] = [];
    ws.eachRow((row) => rows.push((row.values as unknown[]).slice(1)));
    const scrapRow = rows.find((row) => row[0] === 'السكراب' && row[1] === 'الوزن (طن)')!;
    expect(scrapRow[keys.indexOf('riyadh') + 2]).toBe(0.5);
    expect(scrapRow[keys.length + 2]).toBe(0.5);
    expect(rows.find((row) => row[1] === 'وزن السكراب المشترى (طن)')![keys.length + 2]).toBe(0.3);
    expect(
      await AuditLog.exists({ resource: 'ops.reports', action: 'export', resourceId: `monthly:${period()}` }),
    ).toBeTruthy();
  });

  it('the items of «الكرتون والورق» are material items of the price list, chosen by the manager', async () => {
    const fx = await opsSetup();
    const listed = (await api(fx.t.khalid).get('/ops/settings')).body.items.find(
      (i: { key: string }) => i.key === 'ops.reportPaperItems',
    );
    expect(listed).toMatchObject({ value: [], options: [] });
    expect(
      (
        await api(fx.t.khalid).put('/ops/settings/ops.reportPaperItems', {
          value: ['0123456789abcdef01234567'],
        })
      ).status,
    ).toBe(400);
  });
});

describe('OR6 — the areas, without a database', () => {
  it('a city falls under its area (Arabic normalized); any other city, or none, is «غير محددة»', () => {
    const of = areaIndex([{ key: 'ahsa', nameAr: 'الأحساء', active: true, cities: ['الهفوف', 'المبرز'] }]);
    expect(of('الهفوف')).toBe('ahsa');
    expect(of('المبرّز')).toBe('ahsa');
    expect(of('جدة')).toBe(OPS_UNPLACED_AREA);
    expect(of('')).toBe(OPS_UNPLACED_AREA);
  });
  it('the columns are the active areas and any stopped one with a figure, in order, then «غير محددة»', () => {
    const areas = [
      { key: 'a', nameAr: 'أ', active: true, cities: [] },
      { key: 'b', nameAr: 'ب', active: false, cities: [] },
      { key: 'c', nameAr: 'ج', active: false, cities: [] },
    ];
    expect(areaColumns(areas, new Set(['c'])).map((c) => c.key)).toEqual(['a', 'c', OPS_UNPLACED_AREA]);
  });
});
