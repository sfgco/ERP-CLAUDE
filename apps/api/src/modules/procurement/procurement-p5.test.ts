import { describe, expect, it } from 'vitest';
import { PRC_DASHBOARD_LINES, PRC_KPIS, PRC_REPORTS } from '@eayni/shared';
import { AuditLog } from '../../core/audit/model';
import { businessDaysBetween, loadHolidaySet, riyadhDayStartOf } from '../../core/dates/businessDays';
import { listKpiDefinitions } from '../../core/kpi/registry';
import { day, inboxAct, prcApi as api, prcSetup, sentRequest, upload, type PrcFx } from '../../test/prcFixtures';
import { Target, TargetVersion } from '../../core/targets/model';
import { PrcCase, PrcRequest } from './model';
import { PrcOrder } from './orders.model';

/**
 * Procurement P5 [PRC §7, §8, §10.6; plan §7.9–§7.11; DECISIONS §31 Q21, Q22]: «لوحة التحكم» — each card equals the
 * total of the list it opens, per role; the six KPIs on fixtures; the monthly targets (versioned, empty until the owner
 * sets them); the seven reports and their scope. Every supplier, amount and number here is invented.
 */
const finStep = (token: string, type: string, id: string, action: string, extra: Record<string, unknown> = {}) => api(token).post(`/finance/cases/${type}/${id}/actions`, { action, ...extra });
/** The API list behind a dashboard link: the inbox, the department's list, supply, invoices. */
const apiOf = (link: string) => link.replace(/^\/procurement\/requests/, '/procurement/inbox').replace(/^\/purchase-requests/, '/procurement/requests');
const total = async (token: string, link: string) => {
  const res = await api(token).get(apiOf(link));
  expect(res.status, `${link} ${JSON.stringify(res.body).slice(0, 200)}`).toBe(200);
  return res.body as { total: number };
};

/** R7: Sales asks Procurement for a supplier of a service it sells — «خدمات» with the Sales service. */
const SALES_SUPPLIER = { typeCode: 'services', salesServiceType: 'containerSale' };
async function approved(fx: PrcFx, token = fx.t.khalid, extra: Record<string, unknown> = {}) {
  const r = await sentRequest(token, extra);
  expect((await inboxAct(fx.t.talal, 'prc_request', r._id, { action: 'take' })).status).toBe(200);
  const q = await api(fx.t.talal).post(`/procurement/inbox/prc_request/${r._id}/quotes`, { supplier: { partyId: String(fx.p.paper._id) }, netHalalas: 100_000, vatRateBp: 1500, vatHalalas: 15_000, totalHalalas: 115_000, deliveryDays: 7, validUntil: day(30), attachmentId: await upload(fx.t.talal) });
  expect(q.status, JSON.stringify(q.body)).toBe(201);
  expect((await api(fx.t.talal).post(`/procurement/inbox/prc_request/${r._id}/recommendation`, { quoteId: q.body.quotes[0]._id, reason: 'الوحيد' })).status).toBe(200);
  expect((await inboxAct(fx.t.nasser, 'prc_request', r._id, { action: 'send_to_finance', values: {} })).status).toBe(200);
  expect((await finStep(fx.t.aziz, 'prc_request', r._id, 'finance_approve')).status).toBe(200);
  return r;
}
async function ordered(fx: PrcFx, expected = 7, token = fx.t.khalid, extra: Record<string, unknown> = {}) {
  const r = await approved(fx, token, extra);
  const o = await api(fx.t.nasser).post(`/procurement/inbox/prc_request/${r._id}/order`, { lines: [{ description: 'أوراق تغليف', quantity: 20, unit: 'كرتون', unitPriceHalalas: 5_000 }], vatRatePercent: 15, expectedDeliveryDate: day(expected), deliveryPlace: 'مستودع تجريبي' });
  expect(o.status, JSON.stringify(o.body)).toBe(201);
  return { r, o: o.body as { _id: string; number: string; lines: { _id: string }[] } };
}
const receive = async (fx: PrcFx, o: { _id: string; lines: { _id: string }[] }, received: number, rejected = 0, offset = 0) => {
  const res = await api(fx.t.talal).post(`/procurement/orders/${o._id}/receipts`, { receivedAt: day(offset), lines: [{ lineId: o.lines[0]._id, received, rejected }], documentAttachmentIds: [await upload(fx.t.talal, 'receipt.pdf')] });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
};

describe('Procurement P5 — «لوحة التحكم» [PRC §7; plan §7.9]', () => {
  it('the eight lines of PRC §7; each card equals the total of the list it opens — Procurement and the executive over every source, a department manager over his own requests; others are refused', async () => {
    const fx = await prcSetup();
    const { o } = await ordered(fx);
    await receive(fx, o, 10);
    await ordered(fx, 5, fx.t.sultan, SALES_SUPPLIER);
    await approved(fx);
    const fresh = await sentRequest(fx.t.khalid);
    expect((await inboxAct(fx.t.talal, 'prc_request', fresh._id, { action: 'take' })).status).toBe(200);
    await sentRequest(fx.t.sultan, SALES_SUPPLIER);
    const rejected = await sentRequest(fx.t.khalid);
    expect((await inboxAct(fx.t.nasser, 'prc_request', rejected._id, { action: 'take' })).status).toBe(200);
    expect(PRC_DASHBOARD_LINES.flatMap((l) => l.keys)).toEqual(['total', 'new', 'pending', 'at_finance', 'approved', 'rejected', 'not_supplied', 'received', 'partial', 'value', 'invoices']);
    for (const token of [fx.t.talal, fx.t.nasser, fx.t.ceo]) {
      const d = (await api(token).get('/procurement/dashboard')).body;
      expect(d.scope).toBe('procurement');
      for (const k of ['total', 'new', 'pending', 'at_finance', 'approved', 'rejected', 'not_supplied']) expect(d.cards[k].value, k).toBe((await total(token, d.cards[k].link)).total);
      for (const k of ['received', 'partial']) expect(d.cards[k].value, k).toBe((await total(token, d.cards[k].link)).total);
      const all = await total(token, d.cards.value.link);
      expect(d.cards.value.count).toBe(all.total);
      expect(d.cards.value.value).toBe(230_000);
      expect(d.cards.invoices.value).toBe((await total(token, d.cards.invoices.link)).total);
    }
    const d = (await api(fx.t.talal).get('/procurement/dashboard')).body;
    expect(d.cards).toMatchObject({ approved: { value: 3 }, at_finance: { value: 0 }, partial: { value: 1 }, received: { value: 0 }, not_supplied: { value: 2 }, pending: { value: 2 } });
    // khalid: his own department's purchase requests, opening his own list.
    const k = (await api(fx.t.khalid).get('/procurement/dashboard')).body;
    expect(k.scope).toBe('department');
    for (const key of ['total', 'new', 'pending', 'at_finance', 'approved', 'rejected', 'not_supplied', 'received', 'partial', 'invoices']) expect(k.cards[key].value, key).toBe((await total(fx.t.khalid, k.cards[key].link)).total);
    expect(k.cards).toMatchObject({ approved: { value: 2 }, partial: { value: 1 }, value: { value: 115_000, count: 1 } });
    expect(k.cards.total.link).toBe('/purchase-requests');
    // Nobody else: an employee, Finance (no department to manage here), the system admin.
    for (const token of [fx.t.omar, fx.t.shahad, fx.t.admin]) expect((await api(token).get('/procurement/dashboard')).status).toBe(403);
  });

  it('the inbox «متأخر» includes a file whose order passed its expected day; the department list filters by several states, Finance’s decision and an invoice sent', async () => {
    const fx = await prcSetup();
    const { r, o } = await ordered(fx, 3);
    expect((await api(fx.t.talal).get('/procurement/inbox?late=true')).body.total).toBe(0);
    await PrcOrder.updateOne({ _id: o._id }, { $set: { expectedDeliveryDate: day(-1) } });
    const late = (await api(fx.t.talal).get('/procurement/inbox?late=true')).body;
    expect(late.items.map((c: { number: string }) => c.number)).toEqual([r.number]);
    expect(late.items[0].lateReasons).toContain('تجاوز موعد التوريد المتوقع');
    expect((await api(fx.t.talal).get('/procurement/inbox?phases=awaiting_supply,in_supply')).body.total).toBe(1);
    expect((await api(fx.t.talal).get('/procurement/inbox?phases=nope')).status).toBe(400);
    expect((await api(fx.t.khalid).get('/procurement/requests?states=awaiting_supply,approved')).body.total).toBe(1);
    expect((await api(fx.t.khalid).get('/procurement/requests?decision=approved')).body.total).toBe(1);
    expect((await api(fx.t.khalid).get('/procurement/requests?invoiced=true')).body.total).toBe(0);
    await receive(fx, o, 20);
    const made = await api(fx.t.talal).post(`/procurement/orders/${o._id}/invoices`, { supplierInvoiceNumber: 'INV-P5-1', invoiceDate: day(0), dueDate: day(30), netHalalas: 100_000, vatRateBp: 1500, vatHalalas: 15_000, totalHalalas: 115_000, invoiceAttachmentId: await upload(fx.t.talal, 'invoice.pdf'), receiptIds: (await api(fx.t.talal).get(`/procurement/orders/${o._id}`)).body.receipts.map((x: { _id: string }) => x._id) });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect((await api(fx.t.khalid).get('/procurement/requests?invoiced=true')).body.total).toBe(0); // a draft is not at Finance
    expect((await api(fx.t.nasser).post(`/procurement/invoices/${made.body.raised.id}/send`, {})).status).toBe(200);
    expect((await api(fx.t.khalid).get('/procurement/requests?invoiced=true')).body.total).toBe(1);
    expect((await api(fx.t.talal).get('/procurement/invoices?view=sent')).body.invoices).toHaveLength(1);
    expect((await api(fx.t.talal).get('/procurement/supply?view=all')).body.total).toBe(1);
  });
});

describe('Procurement P5 — the six KPIs and their targets [PRC §8; plan §7.10; Q21]', () => {
  it('registered in the core registry; computed on fixtures — business days, on time, full receipt, late now, Finance’s approval time; no target until the manager sets one', async () => {
    const fx = await prcSetup();
    expect(listKpiDefinitions('procurement').map((k) => k.code).sort()).toEqual(PRC_KPIS.map((k) => k.code).sort());
    const holidays = await loadHolidaySet();
    // A: arrived 10 days ago, received in full today with nothing refused — on time for its need date and its order.
    const a = await ordered(fx, 7);
    const arrivedA = new Date(Date.now() - 10 * 86_400_000);
    // The file's arrival is the request's own «sent to Procurement» time, copied on every sync.
    await PrcRequest.updateOne({ _id: a.r._id }, { $set: { sentAt: arrivedA } });
    await PrcCase.updateOne({ sourceType: 'prc_request', sourceId: a.r._id }, { $set: { arrivedAt: arrivedA } });
    await receive(fx, a.o, 20);
    // B: received in full with two refused at the door and the rest later — past its expected day.
    const b = await ordered(fx, 7);
    await PrcOrder.updateOne({ _id: b.o._id }, { $set: { expectedDeliveryDate: day(-3) } });
    await receive(fx, b.o, 20, 2);
    await receive(fx, b.o, 2);
    const period = day(0).slice(0, 7);
    const k = (await api(fx.t.talal).get(`/procurement/kpi?period=${period}`)).body;
    const of = (code: string) => k.items.find((x: { code: string }) => x.code === code);
    const caseB = (await PrcCase.findOne({ sourceType: 'prc_request', sourceId: b.r._id }).lean())!;
    const expectedA = businessDaysBetween(arrivedA, riyadhDayStartOf(day(0)), holidays);
    const expectedB = businessDaysBetween(caseB.arrivedAt!, riyadhDayStartOf(day(0)), holidays);
    expect(of('prc.processing_days')).toMatchObject({ actual: Math.round(((expectedA + expectedB) / 2) * 10) / 10, basis: 2, target: null, status: 'no_target' });
    // The three parts beside it (plan §7.10): to Finance, at Finance (same day here), approval to full receipt.
    expect(of('prc.processing_days').parts.map((x: { actual: number }) => x.actual)).toEqual([of('prc.processing_days').actual, 0, 0]);
    expect(of('prc.supplier_on_time')).toMatchObject({ actual: 50, basis: 2 });
    expect(of('prc.full_receipt_rate')).toMatchObject({ actual: 50, basis: 2 });
    expect(of('prc.on_time_requests').basis).toBe(2);
    expect(of('prc.finance_approval_days')).toMatchObject({ actual: 0, basis: 2 });
    expect(of('prc.late_requests')).toMatchObject({ actual: 0, drill: '/procurement/requests?late=true' });
    // A month without data says so.
    const empty = (await api(fx.t.talal).get('/procurement/kpi?period=2020-01')).body;
    expect(empty.items.find((x: { code: string }) => x.code === 'prc.processing_days')).toMatchObject({ actual: null, basis: 0, status: 'no_data' });
    expect((await api(fx.t.talal).get('/procurement/kpi?period=2026-13')).status).toBe(400);
    for (const token of [fx.t.khalid, fx.t.aziz, fx.t.omar]) expect((await api(token).get('/procurement/kpi')).status).toBe(403);
    expect((await api(fx.t.ceo).get('/procurement/kpi')).status).toBe(200);
  });

  it('targets: monthly, by the Procurement manager only, each change a new version with its reason; a percentage above 100 is refused', async () => {
    const fx = await prcSetup();
    const set = (token: string, body: Record<string, unknown>) => api(token).post('/procurement/targets', body);
    const period = day(0).slice(0, 7);
    for (const token of [fx.t.talal, fx.t.ceo, fx.t.khalid, fx.t.aziz]) expect((await set(token, { kpiCode: 'prc.supplier_on_time', period, value: 90 })).status).toBe(403);
    expect((await set(fx.t.nasser, { kpiCode: 'prc.supplier_on_time', period, value: 120 })).status).toBe(400);
    // Each refusal heads with its reason (the owner's walk 2026-12-06, point 2).
    expect((await set(fx.t.nasser, { kpiCode: 'prc.nope', period, value: 1 })).body.error.message).toBe('اختر مؤشراً من مؤشرات المشتريات');
    expect((await set(fx.t.nasser, { kpiCode: 'prc.supplier_on_time', period: '2026-1', value: 1 })).body.error.message).toBe('الشهر بصيغة YYYY-MM');
    expect((await set(fx.t.nasser, { kpiCode: 'prc.supplier_on_time', period, value: -1 })).body.error.message).toBe('القيمة لا تكون سالبة');
    expect((await set(fx.t.nasser, { kpiCode: 'prc.supplier_on_time', period, value: 90 })).status).toBe(200);
    expect((await set(fx.t.nasser, { kpiCode: 'prc.supplier_on_time', period, value: 90, reason: 'نفسه' })).status).toBe(400);
    const noReason = await set(fx.t.nasser, { kpiCode: 'prc.supplier_on_time', period, value: 85 });
    expect(noReason.status).toBe(400);
    expect(noReason.body.error.details[0].path).toBe('reason');
    expect((await set(fx.t.nasser, { kpiCode: 'prc.supplier_on_time', period, value: 85, reason: 'موسم رمضان' })).status).toBe(200);
    // One record in the one target store [GOV §1.4; answer a], two versions.
    const cell = await Target.findOne({ measure: 'prc.supplier_on_time', period, departmentCode: 'procurement' }).lean();
    expect(await TargetVersion.countDocuments({ targetId: cell!._id })).toBe(2);
    expect(await AuditLog.countDocuments({ resource: 'procurement.kpi' })).toBe(2);
    const k = (await api(fx.t.talal).get(`/procurement/kpi?period=${period}`)).body;
    expect(k.items.find((x: { code: string }) => x.code === 'prc.supplier_on_time')).toMatchObject({ target: 85, status: 'no_data' });
    expect((await api(fx.t.talal).get('/procurement/targets')).body.items).toMatchObject([{ value: 85, version: 2, previousValue: 90, reason: 'موسم رمضان' }, { value: 90, version: 1 }]);
  });
});

describe('Procurement P5 — the seven reports [PRC §10.6; plan §7.11; Q22]', () => {
  it('the Procurement manager and the executive export; staff, departments and Finance do not; each report returns its rows with the filters', async () => {
    const fx = await prcSetup();
    const { o } = await ordered(fx);
    await receive(fx, o, 10, 1);
    const res = await api(fx.t.nasser).get('/export/resources');
    expect(res.body.items.filter((r: { resource: string }) => r.resource.startsWith('procurement.report.')).map((r: { resource: string }) => r.resource)).toEqual(PRC_REPORTS.map((r) => r.resource));
    for (const token of [fx.t.talal, fx.t.khalid, fx.t.aziz]) {
      const other = await api(token).get('/export/resources');
      // No export right at all answers 403; any other export right lists no Procurement report.
      expect(other.status === 403 || !other.body.items.some((r: { resource: string }) => r.resource.startsWith('procurement.report.'))).toBe(true);
    }
    const run = async (token: string, resource: string, filters: Record<string, unknown> = {}) => {
      const fields = (res.body.items.find((r: { resource: string }) => r.resource === resource) as { fields: { key: string }[] }).fields.map((f) => f.key);
      return api(token).post('/export', { resource, fields, filters, format: 'preview', limit: 500 });
    };
    expect((await run(fx.t.talal, 'procurement.report.orders')).status).toBe(403);
    for (const r of PRC_REPORTS) {
      const out = await run(fx.t.ceo, r.resource, { from: day(-1), to: day(0) });
      expect(out.status, `${r.resource} ${JSON.stringify(out.body).slice(0, 300)}`).toBe(200);
    }
    expect((await run(fx.t.nasser, 'procurement.report.orders')).body.total).toBe(1);
    expect((await run(fx.t.nasser, 'procurement.report.orders', { department: 'sales' })).body.total).toBe(0);
    expect((await run(fx.t.nasser, 'procurement.report.receipts')).body.rows[0]).toContain(1); // the refused one
    expect((await run(fx.t.nasser, 'procurement.report.quotes')).body.total).toBe(1);
    expect((await run(fx.t.nasser, 'procurement.report.suppliers', { supplier: String(fx.p.paper._id) })).body.total).toBe(1);
    expect((await run(fx.t.nasser, 'procurement.report.requests', { from: day(1), to: day(0) })).status).toBe(400);
    expect(await AuditLog.countDocuments({ resource: 'procurement.reports', action: 'export' })).toBeGreaterThan(0);
  });
});
