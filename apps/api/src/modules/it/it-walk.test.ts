import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { Outbox } from '../../core/outbox/model';
import { Party } from '../../core/parties/model';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { setSetting } from '../../core/settings/service';
import { PrcRequest } from '../procurement/model';
import { PrcOrder, PrcReceipt } from '../procurement/orders.model';
import { Ticket } from '../tickets/model';
import { day, itAct, itApi as api, itSetup, itTicket, type ItFx } from '../../test/itFixtures';
import { itRouter } from './routes';
import type { Id } from '../../db';

/**
 * The owner's walk of `it-it5` (2026-12-07) [IT §7; DECISIONS §32]: a missing field answers in Arabic with the first
 * field's message as the headline (1); every refusal names its own list or step (2); «أحداث متعثرة» counts only
 * events that failed, truly (3); the received queue is IT's by default, the rest under «كل الاستلامات» (4); the KPI
 * page keeps its units (5). Every name, number and amount here is invented.
 */
type ErrBody = { error?: { code?: string; message?: string; details?: { path: string; message: string }[] } };
const messagesOf = (b: ErrBody) => [b.error?.message, ...(b.error?.details ?? []).map((d) => d.message)].filter((m): m is string => !!m);
/** zod's English, or a message with no Arabic in it at all. */
const english = (m: string) => !/[؀-ۿ]/.test(m) || /\b(Required|Expected|Invalid|Unrecognized|received|must|String|Number|Array)\b/.test(m);

async function records(fx: ItFx) {
  const ok = (res: { status: number; body: unknown }, status = 201) => {
    expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(status);
    return res.body as { _id: string; items?: { _id: string }[]; deliverables?: { _id: string }[] };
  };
  const ticket = await itTicket(fx.t.omar);
  const asset = ok(await api(fx.t.mohammed).post('/it/assets', { typeCode: 'laptop', serialNumber: 'SN-WALK-1', receivedAt: day(-10) }));
  const sub = ok(await api(fx.t.mohammed).post('/it/subscriptions', { nameAr: 'ترخيص برنامج تجريبي', kind: 'ترخيص برنامج', period: 'yearly', costHalalas: 120_000, startDate: day(-5), renewalDate: day(300), assetIds: [asset._id] }));
  const party = await Party.create({ legalNameAr: 'مورد تقنية تجريبي', normalizedName: 'مورد تقنيه تجريبي', roles: ['supplier'] });
  const contract = ok(
    await api(fx.t.faisal).post('/it/contracts', { partyId: String(party._id), serviceCode: 'hosting', titleAr: 'استضافة تجريبية', contact: { name: 'مسؤول تجريبي' }, valueHalalas: 100_000, startDate: day(-30), endDate: day(300) }),
  );
  const system = ok(await api(fx.t.mohammed).post('/it/systems', { nameAr: 'نظام تجريبي', kindCode: 'internal', ownerUserId: String(fx.u.turki._id) }));
  const outage = ok(await api(fx.t.mohammed).post('/it/outages', { kindCode: 'system', title: 'توقف النظام التجريبي', systemIds: [system._id], startedAt: new Date(Date.now() - 3_600_000).toISOString() }));
  const project = ok(await api(fx.t.faisal).post('/it/projects', { nameAr: 'مشروع تجريبي', description: 'مشروع لتجربة الرسائل', managerUserId: String(fx.u.mohammed._id), startDate: day(-10), dueDate: day(50) }));
  const withItem = ok(await api(fx.t.faisal).post(`/it/projects/${project._id}/items`, { kind: 'risk', title: 'خطر تجريبي' }));
  const withDeliverable = ok(await api(fx.t.faisal).post(`/it/projects/${project._id}/deliverables`, { title: 'مخرج تجريبي' }));
  const sec = ok(await api(fx.t.mohammed).post('/it/security/items', { kind: 'vulnerability', title: 'ثغرة تجريبية', severity: 'low', foundOn: day(-1), foundHow: 'فحص دوري', ownerUserId: String(fx.u.turki._id) }));
  return {
    ticket: ticket._id,
    asset: asset._id,
    sub: sub._id,
    contract: contract._id,
    system: system._id,
    outage: outage._id,
    project: project._id,
    item: withItem.items![0]._id,
    deliverable: withDeliverable.deliverables![0]._id,
    sec: sec._id,
  };
}

/** Every write of the IT router (POST, PUT, PATCH), with its path. */
function itWrites(): { method: 'post' | 'put' | 'patch'; path: string }[] {
  type Layer = { route?: { path: string; methods: Record<string, boolean> } };
  const out: { method: 'post' | 'put' | 'patch'; path: string }[] = [];
  for (const layer of (itRouter as unknown as { stack: Layer[] }).stack) {
    if (!layer.route) continue;
    for (const m of ['post', 'put', 'patch'] as const) if (layer.route.methods[m]) out.push({ method: m, path: layer.route.path });
  }
  return out;
}

describe('IT walk 2026-12-07 — a missing field answers in Arabic [owner point 1]', () => {
  it('every IT write sent an empty body answers in Arabic, and the headline is the first field\'s message', async () => {
    const fx = await itSetup();
    const ids = await records(fx);
    const pathOf = (p: string) =>
      p
        .replace(':type', 'ticket')
        .replace(':key', 'it.support.targetHours')
        .replace(':itemId', ids.item)
        .replace(':deliverableId', ids.deliverable)
        .replace(
          ':id',
          p.startsWith('/support') ? ids.ticket
          : p.startsWith('/assets') ? ids.asset
          : p.startsWith('/subscriptions') ? ids.sub
          : p.startsWith('/contracts') ? ids.contract
          : p.startsWith('/systems') ? ids.system
          : p.startsWith('/outages') ? ids.outage
          : p.startsWith('/projects') ? ids.project
          : ids.sec,
        );
    const writes = itWrites();
    expect(writes.length).toBeGreaterThanOrEqual(39);
    const offenders: string[] = [];
    let refused = 0;
    for (const w of writes) {
      // The executive decides deliverables; the IT manager may do everything else.
      const token = w.path.endsWith('/decide') ? fx.t.ceo : fx.t.faisal;
      const res = await api(token)[w.method](`/it${pathOf(w.path)}`, {});
      const body = res.body as ErrBody;
      for (const m of messagesOf(body)) if (english(m)) offenders.push(`${w.method.toUpperCase()} ${w.path}: ${m}`);
      if (res.status === 400) {
        refused++;
        const first = body.error?.details?.[0]?.message;
        if (first) expect(body.error!.message, `${w.method} ${w.path}`).toMatch(new RegExp(`^${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( \\(البند \\d+\\))?$`));
      }
      expect(res.status, `${w.method} ${w.path} ${JSON.stringify(res.body).slice(0, 200)}`).toBeLessThan(500);
    }
    expect(offenders).toEqual([]);
    expect(refused).toBeGreaterThanOrEqual(30);
  });

  it('the owner\'s cases: a status change or a retirement without a reason, an outage ended without its end or cause, a target without the month or the value', async () => {
    const fx = await itSetup();
    const ids = await records(fx);
    const status = await api(fx.t.mohammed).post(`/it/assets/${ids.asset}/moves`, { kind: 'status', status: 'needs_maintenance' });
    expect(status.status).toBe(400);
    expect(status.body.error.message).toBe('اذكر السبب');
    expect(status.body.error.details).toEqual([{ path: 'reason', message: 'اذكر السبب' }]);
    const retire = await api(fx.t.faisal).post(`/it/assets/${ids.asset}/retire`, {});
    expect(retire.body.error.message).toBe('اذكر سبب الاستبعاد');
    const moveNothing = await api(fx.t.mohammed).post(`/it/assets/${ids.asset}/moves`, {});
    expect(moveNothing.body.error.message).toContain('اختر الحركة');
    const end = await api(fx.t.mohammed).post(`/it/outages/${ids.outage}/end`, {});
    expect(end.status).toBe(400);
    expect(end.body.error.message).toBe('وقت انتهاء العطل مطلوب');
    expect(end.body.error.details.map((d: { message: string }) => d.message)).toEqual(['وقت انتهاء العطل مطلوب', 'سبب العطل مطلوب لإنهائه']);
    const noCause = await api(fx.t.mohammed).post(`/it/outages/${ids.outage}/end`, { endedAt: new Date().toISOString() });
    expect(noCause.body.error.message).toBe('سبب العطل مطلوب لإنهائه');
    const target = await api(fx.t.faisal).post('/it/targets', { kpiCode: 'it.k5_closure_rate' });
    expect(target.status).toBe(400);
    expect(target.body.error.message).toBe('الشهر مطلوب');
    expect(target.body.error.details.map((d: { message: string }) => d.message)).toEqual(['الشهر مطلوب', 'القيمة مطلوبة']);
    expect((await api(fx.t.faisal).post('/it/targets', { kpiCode: 'it.k5_closure_rate', period: day(0).slice(0, 7) })).body.error.message).toBe('القيمة مطلوبة');
    // A setting saved with nothing, and a list item with a missing name.
    expect((await api(fx.t.faisal).put('/it/settings/it.offboarding.checklist', {})).body.error.message).toBe('القيمة مطلوبة');
    expect((await api(fx.t.faisal).put('/it/settings/it.offboarding.checklist', { value: [{ code: 'email' }] })).body.error.message).toBe('الاسم مطلوب (البند 1)');
  });
});

describe('IT walk 2026-12-07 — every refusal names its own list or step [owner point 2]', () => {
  it('IT staff retiring or importing are told it is the IT manager\'s step by its name', async () => {
    const fx = await itSetup();
    const ids = await records(fx);
    const retire = await api(fx.t.mohammed).post(`/it/assets/${ids.asset}/retire`, { reason: 'تالف لا يُصلح' });
    expect(retire.status).toBe(403);
    expect(retire.body.error.message).toBe('استبعاد الأجهزة لمدير التقنية');
    expect((await api(fx.t.mohammed).post(`/it/assets/${ids.asset}/moves`, { kind: 'retire', reason: 'تالف لا يُصلح' })).body.error.message).toBe('استبعاد الأجهزة لمدير التقنية');
    expect((await api(fx.t.mohammed).post('/it/assets/import', {})).body.error.message).toBe('استيراد الأجهزة لمدير التقنية');
    expect((await api(fx.t.mohammed).put('/it/settings/it.support.targetHours', {})).body.error.message).toBe('إعدادات التقنية لمدير التقنية');
  });

  it('an employee opening each list is told which list it is and whose', async () => {
    const fx = await itSetup();
    const expected: [string, string][] = [
      ['/it/assets', 'الأجهزة والأصول لقسم التقنية والإدارة التنفيذية'],
      ['/it/assets/meta', 'الأجهزة والأصول لقسم التقنية والإدارة التنفيذية'],
      ['/it/assets/received', 'الأجهزة المستلمة بانتظار التسجيل لقسم التقنية والإدارة التنفيذية'],
      ['/it/subscriptions', 'الاشتراكات التقنية لقسم التقنية والإدارة التنفيذية'],
      ['/it/contracts', 'العقود التقنية لقسم التقنية والإدارة التنفيذية'],
      ['/it/systems', 'الأنظمة والمنصات لقسم التقنية والإدارة التنفيذية'],
      ['/it/outages', 'الأعطال والانقطاعات لقسم التقنية والإدارة التنفيذية'],
      ['/it/infrastructure', 'الشبكات والبنية التحتية لقسم التقنية والإدارة التنفيذية'],
      ['/it/projects', 'المشاريع التقنية لقسم التقنية والإدارة التنفيذية'],
      ['/it/settings', 'إعدادات التقنية لقسم التقنية والإدارة التنفيذية'],
      ['/it/support', 'وارد التقنية لموظفي التقنية ومديرها والإدارة التنفيذية'],
    ];
    for (const [path, message] of expected) {
      const res = await api(fx.t.omar).get(path);
      expect(res.status, path).toBe(403);
      expect(res.body.error.message, path).toBe(message);
    }
    // A write: the employee and the executive are each told what the step is.
    expect((await api(fx.t.omar).post('/it/assets', {})).body.error.message).toBe('تسجيل الأجهزة وتسليمها وصيانتها لموظفي التقنية ومديرها');
    expect((await api(fx.t.ceo).post('/it/assets', {})).body.error.message).toBe('الإدارة التنفيذية تطّلع على الأجهزة والأصول ولا تعدّلها');
    expect((await api(fx.t.ceo).post('/it/subscriptions', {})).body.error.message).toBe('الإدارة التنفيذية تطّلع على الاشتراكات التقنية ولا تعدّلها');
    expect((await api(fx.t.omar).post('/it/assets/received/skip', {})).body.error.message).toBe('تسجيل الأجهزة المستلمة لموظفي التقنية ومديرها');
  });
});

describe('IT walk 2026-12-07 — «أحداث متعثرة» counts the events that failed [owner point 3]', () => {
  it('unhandled events are not stuck; the count is the true one; the executive and the dashboard read the same figure', async () => {
    const fx = await itSetup();
    const at = (min: number) => new Date(Date.now() - min * 60_000);
    // Events nobody listens to: not stuck.
    await Outbox.insertMany(
      ['ticket.closed', 'finance.request.updated', 'ticket.closed'].map((type, i) => ({ type, status: 'unhandled', attempts: 1, createdAt: at(i + 1) })),
    );
    // Delivered after an error: not stuck either.
    await Outbox.create({ type: 'it.asset.moved', status: 'delivered', attempts: 2, createdAt: at(5) });
    // Stuck: retries used up (60 of them, more than the list shows), and one error waiting for its next try.
    await Outbox.insertMany(Array.from({ length: 60 }, (_, i) => ({ type: 'ops.visit.completed', status: 'failed', attempts: 5, lastError: 'handler failed', createdAt: at(100 + i) })));
    await Outbox.create({ type: 'procurement.receipt.recorded', status: 'pending', attempts: 2, lastError: 'timeout', availableAt: new Date(Date.now() + 120_000), createdAt: at(10) });
    const facts = (await api(fx.t.faisal).get('/it/security/facts')).body;
    expect(facts.counts.failedEvents).toBe(61);
    expect(facts.failedEvents).toHaveLength(50);
    expect(facts.failedEvents.map((e: { type: string }) => e.type)).not.toContain('ticket.closed');
    expect(facts.failedEvents[0]).toMatchObject({ type: 'procurement.receipt.recorded', gaveUp: false, attempts: 2, lastError: 'timeout' });
    expect(facts.failedEvents[1]).toMatchObject({ type: 'ops.visit.completed', gaveUp: true, nextTryAt: null });
    const ceo = (await api(fx.t.ceo).get('/it/security/facts')).body;
    expect(ceo.rows).toBe(false);
    expect(ceo.counts.failedEvents).toBe(61);
    for (const who of ['ceo', 'faisal', 'admin'] as const) {
      const d = (await api(fx.t[who]).get('/it/dashboard')).body;
      expect(d.security.accountFacts.failedEvents, who).toMatchObject({ value: 61, link: '/it/security?tab=facts' });
    }
  });
});

describe('IT walk 2026-12-07 — the received queue is IT\'s; the rest under «كل الاستلامات» [owner point 4; DECISIONS §32 Q13]', () => {
  async function receivedOrder(fx: ItFx, o: { number: string; departmentId: Id; typeCode: string; line: string }) {
    const party = await Party.findOneAndUpdate({ legalNameAr: 'مورد تجريبي للاستلام' }, { $setOnInsert: { normalizedName: 'مورد تجريبي للاستلام', roles: ['supplier'] } }, { upsert: true, returnDocument: 'after' });
    const requestId = new Types.ObjectId();
    // Only the request's type is read by the port; the stored document stands for Procurement's request.
    await PrcRequest.collection.insertOne({ _id: requestId, number: `PRQ-${o.number.slice(3)}`, typeCode: o.typeCode, departmentId: o.departmentId });
    const lineId = new Types.ObjectId();
    const order = await PrcOrder.create({
      number: o.number,
      sourceType: 'prc_request',
      sourceId: requestId,
      sourceNumber: `PRQ-${o.number.slice(3)}`,
      departmentId: o.departmentId,
      partyId: party!._id,
      supplier: { legalNameAr: party!.legalNameAr },
      approvedHalalas: 400_000,
      lines: [{ _id: lineId, description: o.line, quantity: 2, unit: 'قطعة', unitPriceHalalas: 380_000, netHalalas: 760_000 }],
      vatRatePercent: 15,
      netHalalas: 760_000,
      vatHalalas: 114_000,
      totalHalalas: 874_000,
      expectedDeliveryDate: day(-2),
      deliveryPlace: 'المستودع',
      supplyState: 'received',
    });
    await PrcReceipt.create({ orderId: order._id, sourceType: 'prc_request', sourceId: requestId, kind: 'receipt', seq: 1, day: day(-1), lines: [{ lineId, received: 2, accepted: 2 }], recordedByUserId: fx.u.faisal._id });
    return { orderId: String(order._id), lineId: String(lineId) };
  }
  const numbers = (res: { body: { items: { orderNumber: string }[] } }) => res.body.items.map((i) => i.orderNumber).sort();

  it('by default only what IT requested; an Operations purchase of «أجهزة» is under «كل الاستلامات»; the owner\'s types bring theirs in', async () => {
    const fx = await itSetup();
    await receivedOrder(fx, { number: 'PO-2026-00091', departmentId: fx.dept.it._id, typeCode: 'devices', line: 'لابتوب تجريبي' });
    const locks = await receivedOrder(fx, { number: 'PO-2026-00092', departmentId: fx.dept.ops._id, typeCode: 'devices', line: 'أقفال للحاويات' });
    await receivedOrder(fx, { number: 'PO-2026-00093', departmentId: fx.dept.ops._id, typeCode: 'supplies', line: 'قفازات عمل' });
    const mine = await api(fx.t.mohammed).get('/it/assets/received');
    expect(mine.status).toBe(200);
    expect(numbers(mine)).toEqual(['PO-2026-00091']);
    expect(mine.body).toMatchObject({ scope: 'it', otherReceipts: 2, deviceTypesSet: false });
    const all = await api(fx.t.mohammed).get('/it/assets/received?scope=all');
    expect(numbers(all)).toEqual(['PO-2026-00091', 'PO-2026-00092', 'PO-2026-00093']);
    expect(all.body.items.find((i: { orderNumber: string }) => i.orderNumber === 'PO-2026-00092')).toMatchObject({ it: false, departmentAr: 'التشغيل', requestTypeAr: 'أجهزة' });
    expect((await api(fx.t.mohammed).get('/it/assets/received?scope=other')).body.error.message).toBe('العرض: أجهزة التقنية أو كل الاستلامات');
    // «ليس جهازاً تقنياً» stays, from either view.
    const skip = await api(fx.t.mohammed).post('/it/assets/received/skip', { ...locks, reason: 'أقفال حاويات وليست جهازاً تقنياً' });
    expect(skip.status).toBe(200);
    expect(skip.body.skipped).toBe(1);
    expect(numbers(await api(fx.t.mohammed).get('/it/assets/received?scope=all'))).toEqual(['PO-2026-00091', 'PO-2026-00093']);
    // The dashboard counts IT's queue only.
    expect((await api(fx.t.faisal).get('/it/dashboard')).body.assets.waitingRegistration.value).toBe(2);
    // The owner names the types that count as IT devices — only Procurement's own types are accepted.
    const unknown = await api(fx.t.faisal).put('/it/settings/it.assets.deviceRequestTypes', { value: ['laptops'] });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.message).toBe('«laptops» ليس من أنواع طلبات الشراء (البند 1)');
    expect((await api(fx.t.faisal).put('/it/settings/it.assets.deviceRequestTypes', { value: ['devices'] })).status).toBe(200);
    await receivedOrder(fx, { number: 'PO-2026-00094', departmentId: fx.dept.ops._id, typeCode: 'devices', line: 'طابعة للمكتب' });
    expect(numbers(await api(fx.t.mohammed).get('/it/assets/received'))).toEqual(['PO-2026-00091', 'PO-2026-00094']);
  });

  it('the setting ships empty and provisional, and the IT settings page offers Procurement\'s types', async () => {
    const fx = await itSetup();
    const s = (await api(fx.t.faisal).get('/it/settings')).body;
    expect(s.items.find((i: { key: string }) => i.key === 'it.assets.deviceRequestTypes')).toMatchObject({ value: [], provisional: true });
    expect(s.requestTypes.map((x: { code: string }) => x.code)).toContain('devices');
  });
});

describe('IT walk 2026-12-07 — the KPIs keep their units [owner point 5]', () => {
  it('a request solved in minutes is not 0 hours; the parts say their unit', async () => {
    const fx = await itSetup();
    const t1 = await itTicket(fx.t.omar);
    await Ticket.collection.updateOne({ _id: new Types.ObjectId(t1._id) }, { $set: { createdAt: new Date(Date.now() - 12 * 60_000) } });
    await itAct(fx.t.faisal, 'ticket', t1._id, { action: 'assign', values: { assigneeId: String(fx.u.mohammed._id) } });
    expect((await itAct(fx.t.mohammed, 'ticket', t1._id, { action: 'resolve', values: { resolution: 'أُعيد تشغيل الطابعة' } })).status).toBe(200);
    await setSetting('it.support.targetHours' as never, { high: 1 } as never, SYSTEM_ACTOR);
    const res = await api(fx.t.ceo).get(`/it/kpi?period=${day(0).slice(0, 7)}`);
    const k = Object.fromEntries((res.body.items as { code: string; actual: number | null; parts?: { unit: string; actual: number | null }[] }[]).map((x) => [x.code, x]));
    // Twelve minutes, kept to the minute (0.2 of an hour) — the page writes «12 دقيقة».
    expect(Math.round(k['it.k1_resolution_hours'].actual! * 60)).toBe(12);
    expect(k['it.k1_resolution_hours'].parts![0].unit).toBe('hours');
    expect(k['it.k7_project_completion'].parts![0].unit).toBe('percent');
    expect(k['it.k10_satisfaction'].parts![0].unit).toBe('rating');
    expect(k['it.k3_late_rate'].parts![0].unit).toBe('count');
  });
});
