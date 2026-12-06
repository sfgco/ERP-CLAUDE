import { describe, expect, it } from 'vitest';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { Branch, Site } from '../../core/org/model';
import { Party } from '../../core/parties/model';
import { upload } from '../../test/financeFixtures';
import { day, itApi as api, itSetup, itTicket, type ItFx } from '../../test/itFixtures';
import { ItContract, ItContractRating } from './infra.model';
import { runItContractAlerts } from './infra.service';

/**
 * IT it3 — vendors and contracts, systems and updates, outages, networks and infrastructure [IT §7.4, §7.5, §7.6;
 * DECISIONS §32 Q17–Q20, Q22–Q24]. Every vendor, system, amount and place here is invented (public repo rule).
 */
type Contract = { _id: string; number: string; state: string; stateAr: string; renewedBy: { number: string } | null; previous: { number: string } | null; valueHalalas: number; spend: unknown; ratingsLog: unknown[] };

async function supplier(name = 'شركة استضافة تجريبية') {
  return String((await Party.create({ legalNameAr: name, normalizedName: name, roles: ['supplier'] }))._id);
}
async function place() {
  const branch = await Branch.create({ code: `B${Math.floor(Math.random() * 1e6)}`, nameAr: 'فرع تجريبي' });
  const site = await Site.create({ branchId: branch._id, nameAr: 'موقع فرز تجريبي' });
  return { branchId: String(branch._id), siteId: String(site._id) };
}
const body = (partyId: string, extra: Record<string, unknown> = {}) => ({
  partyId,
  serviceCode: 'hosting',
  titleAr: 'استضافة الموقع الإلكتروني',
  contact: { name: 'مسؤول حسابات تجريبي', jobTitle: 'مدير حساب' },
  valueHalalas: 1_200_000,
  startDate: day(-100),
  endDate: day(265),
  responseTimeText: 'خلال أربع ساعات عمل',
  responseHours: 4,
  ...extra,
});
async function contract(fx: ItFx, extra: Record<string, unknown> = {}, partyId?: string) {
  const res = await api(fx.t.faisal).post('/it/contracts', body(partyId ?? (await supplier()), extra));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Contract;
}

describe('IT it3 — vendor contracts [IT §7.4; DECISIONS §32 Q17–Q20]', () => {
  it('contracts are the IT manager\'s: staff and the executive read, others are refused — always before the body is read', async () => {
    const fx = await itSetup();
    for (const who of ['mohammed', 'ceo'] as const) expect((await api(fx.t[who]).get('/it/contracts')).status).toBe(200);
    for (const who of ['omar', 'khalid', 'shahad'] as const) expect((await api(fx.t[who]).get('/it/contracts')).status).toBe(403);
    // 403 before 400: an empty body is refused for the right, not for the fields.
    const staff = await api(fx.t.mohammed).post('/it/contracts', {});
    expect(staff.status).toBe(403);
    expect(staff.body.error.message).toContain('لمدير التقنية');
    const exec = await api(fx.t.ceo).post('/it/contracts', {});
    expect(exec.status).toBe(403);
    expect(exec.body.error.message).toContain('تطّلع');
    expect((await api(fx.t.mohammed).post('/it/contracts/000000000000000000000000/ratings', {})).status).toBe(403);
  });

  it('fields are validated; the vendor is a supplier of the party master — a customer or an unknown name is refused with the way to ask', async () => {
    const fx = await itSetup();
    const bad = await api(fx.t.faisal).post('/it/contracts', {});
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.map((d: { path: string }) => d.path)).toEqual(expect.arrayContaining(['partyId', 'serviceCode', 'titleAr', 'contact', 'valueHalalas', 'startDate', 'endDate']));
    const customer = String((await Party.create({ legalNameAr: 'عميل تجريبي', normalizedName: 'عميل تجريبي', roles: ['customer'] }))._id);
    const refused = await api(fx.t.faisal).post('/it/contracts', body(customer));
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toContain('طلب إضافة مورد');
    const p = await supplier();
    expect((await api(fx.t.faisal).post('/it/contracts', body(p, { serviceCode: 'catering' }))).body.error.message).toContain('ليس في القائمة');
    expect((await api(fx.t.faisal).post('/it/contracts', body(p, { endDate: day(-200) }))).body.error.message).toContain('بعد تاريخ البداية');
    const c = await contract(fx, {}, p);
    expect(c.number).toMatch(/^ITC-\d{4}-00001$/);
    expect(c.stateAr).toBe('ساري');
    expect(await AuditLog.countDocuments({ resource: 'it.contracts', action: 'create' })).toBe(1);
  });

  it('«ساري، منتهي، يحتاج تجديد» are computed: never by days while the setting is empty; by the owner\'s days, once alerted; or by the manager\'s mark with its reason', async () => {
    const fx = await itSetup();
    const past = await contract(fx, { startDate: day(-400), endDate: day(-1) });
    expect(past.stateAr).toBe('منتهي');
    const soon = await contract(fx, { endDate: day(10) });
    expect(soon.stateAr).toBe('ساري');
    expect(await runItContractAlerts()).toBe(0);
    expect((await api(fx.t.mohammed).put('/it/settings/it.contracts.renewalAlertDays', { value: 30 })).status).toBe(403);
    expect((await api(fx.t.faisal).put('/it/settings/it.contracts.renewalAlertDays', { value: 30 })).status).toBe(200);
    expect((await api(fx.t.faisal).get(`/it/contracts/${soon._id}`)).body.stateAr).toBe('يحتاج تجديد');
    expect(await runItContractAlerts()).toBe(1);
    expect(await runItContractAlerts()).toBe(0);
    expect(await Notification.countDocuments({ type: 'it.contract.renewal', userId: fx.u.faisal._id })).toBe(1);
    // The manager's mark on a contract far from its end, with the reason; taken off with a reason; never on an expired one.
    const far = await contract(fx);
    expect((await api(fx.t.faisal).post(`/it/contracts/${far._id}/mark`, { needsRenewal: true, reason: '' })).status).toBe(400);
    const marked = await api(fx.t.faisal).post(`/it/contracts/${far._id}/mark`, { needsRenewal: true, reason: 'السعر أعلى من السوق ونفاوض مورداً آخر' });
    expect(marked.body.stateAr).toBe('يحتاج تجديد');
    expect((await api(fx.t.faisal).post(`/it/contracts/${far._id}/mark`, { needsRenewal: true, reason: 'مرة أخرى' })).body.error.message).toContain('من قبل');
    expect((await api(fx.t.faisal).post(`/it/contracts/${far._id}/mark`, { needsRenewal: false, reason: 'اتفقنا على السعر' })).body.stateAr).toBe('ساري');
    expect((await api(fx.t.faisal).post(`/it/contracts/${past._id}/mark`, { needsRenewal: true, reason: 'تجديد' })).body.error.message).toContain('منتهٍ');
    expect(await AuditLog.countDocuments({ resource: 'it.contracts', action: 'update', resourceId: far._id })).toBe(2);
  });

  it('a renewal is a new contract linked to the old one, which is never edited; an expired contract keeps its terms', async () => {
    const fx = await itSetup();
    const old = await contract(fx, { endDate: day(5) });
    expect((await api(fx.t.faisal).post(`/it/contracts/${old._id}/renew`, { startDate: day(-200), endDate: day(400), valueHalalas: 1_300_000 })).body.error.message).toContain('بعد بداية العقد السابق');
    const renewed = await api(fx.t.faisal).post(`/it/contracts/${old._id}/renew`, { startDate: day(6), endDate: day(371), valueHalalas: 1_300_000 });
    expect(renewed.status, JSON.stringify(renewed.body)).toBe(201);
    expect(renewed.body.previous.number).toBe(old.number);
    expect(renewed.body.number).not.toBe(old.number);
    const before = await api(fx.t.faisal).get(`/it/contracts/${old._id}`);
    expect(before.body).toMatchObject({ valueHalalas: 1_200_000, stateAr: 'ساري', renewedBy: { number: renewed.body.number } });
    expect((await api(fx.t.faisal).post(`/it/contracts/${old._id}/renew`, { startDate: day(7), endDate: day(371), valueHalalas: 1 })).body.error.message).toContain('من قبل');
    expect((await api(fx.t.faisal).patch(`/it/contracts/${old._id}`, { valueHalalas: 5 })).body.error.message).toContain('شروطه لا تتغير');
    expect((await api(fx.t.faisal).patch(`/it/contracts/${old._id}`, { notes: 'أُرفق محضر التسليم' })).status).toBe(200);
    const expired = await contract(fx, { startDate: day(-400), endDate: day(-1) });
    expect((await api(fx.t.faisal).patch(`/it/contracts/${expired._id}`, { endDate: day(30) })).body.error.message).toContain('منتهٍ');
  });

  it('«تقييم المورد»: quality and commitment 1–5 by the IT manager, append-only, never before the service starts', async () => {
    const fx = await itSetup();
    const c = await contract(fx);
    expect((await api(fx.t.faisal).post(`/it/contracts/${c._id}/ratings`, { quality: 6, commitment: 3 })).body.error.message).toContain('من 1 إلى 5');
    expect((await api(fx.t.faisal).post(`/it/contracts/${c._id}/ratings`, { quality: 4, commitment: 5, note: 'استجابة سريعة' })).status).toBe(201);
    const second = await api(fx.t.faisal).post(`/it/contracts/${c._id}/ratings`, { quality: 3, commitment: 4 });
    expect(second.body.ratingsLog).toHaveLength(2);
    expect(second.body.ratings).toMatchObject({ count: 2, last: { quality: 3, commitment: 4 } });
    expect((await api(fx.t.faisal).patch(`/it/contracts/${c._id}/ratings`, { quality: 5 })).status).toBe(404);
    expect(await ItContractRating.countDocuments({ contractId: c._id })).toBe(2);
    const future = await contract(fx, { startDate: day(10), endDate: day(375) });
    expect((await api(fx.t.faisal).post(`/it/contracts/${future._id}/ratings`, { quality: 4, commitment: 4 })).body.error.message).toContain('لم يبدأ العقد');
  });
});

describe('IT it3 — Finance links and spend [FIN §11 «التقنية»; DECISIONS §32 Q9, Q21]', () => {
  it('a Finance request links to an IT contract by its number; its approved amount shows on the contract, which IT never types', async () => {
    const fx = await itSetup();
    const p = await supplier('مزود إنترنت تجريبي');
    const c = await contract(fx, { serviceCode: 'internet', titleAr: 'خط إنترنت الفرع' }, p);
    expect((await api(fx.t.faisal).get(`/it/contracts/${c._id}`)).body.spend).toBeNull();
    const request = async (token: string, ref: Record<string, unknown>) =>
      api(token).post('/finance/requests', {
        typeCode: 'supplier_invoice',
        supplier: { partyId: p },
        supplierInvoiceNumber: `INV-IT-${Math.floor(Math.random() * 1e6)}`,
        invoiceDate: day(-2),
        dueDate: day(20),
        description: 'فاتورة خط الإنترنت لشهر تجريبي',
        netHalalas: 100_000,
        vatRateBp: 1500,
        vatHalalas: 15_000,
        totalHalalas: 115_000,
        attachments: [{ attachmentId: await upload(token), kind: 'invoice' }],
        priority: 'normal',
        projectRef: ref,
      });
    // Another department's manager cannot reach IT's contract: it resolves like a missing one.
    const other = await request(fx.t.khalid, { type: 'it_contract', id: c.number });
    expect(other.status).toBe(400);
    expect(other.body.error.message).toContain('غير موجود');
    const made = await request(fx.t.faisal, { type: 'it_contract', id: c.number });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.projectRef).toMatchObject({ type: 'it_contract', id: c._id, typeAr: 'عقد تقني' });
    const step = (token: string, action: string) => api(token).post(`/finance/cases/fin_request/${made.body._id}/actions`, { action });
    expect((await api(fx.t.faisal).post(`/finance/requests/${made.body._id}/actions`, { action: 'send' })).status).toBe(200);
    expect((await step(fx.t.shahad, 'start_review')).status).toBe(200);
    expect((await api(fx.t.shahad).put(`/finance/cases/fin_request/${made.body._id}/figures`, { lines: [{ expenseTypeCode: 'operational', taxCategory: 'standard', netHalalas: 100_000, vatHalalas: 15_000 }] })).status).toBe(200);
    expect((await step(fx.t.shahad, 'submit_for_approval')).status).toBe(200);
    expect((await step(fx.t.aziz, 'approve')).status).toBe(200);
    expect((await api(fx.t.faisal).get(`/it/contracts/${c._id}`)).body.spend).toEqual({ count: 1, approvedHalalas: 115_000, paidHalalas: 0 });
    // Subscriptions get their number and link the same way.
    const sub = await api(fx.t.mohammed).post('/it/subscriptions', { nameAr: 'ترخيص برنامج تجريبي', kind: 'ترخيص برنامج', period: 'yearly', costHalalas: 50_000, startDate: day(-10), renewalDate: day(355), assetIds: [] });
    expect(sub.body.number).toMatch(/^ITS-\d{5}$/);
    const linked = await request(fx.t.faisal, { type: 'it_subscription', id: sub.body.number });
    expect(linked.status, JSON.stringify(linked.body)).toBe(201);
    expect(linked.body.projectRef).toMatchObject({ type: 'it_subscription', id: sub.body._id, typeAr: 'اشتراك تقني' });
  });
});

describe('IT it3 — systems, updates and outages [IT §7.5, §7.6; DECISIONS §32 Q22, Q24]', () => {
  it('a system is registered by IT staff with an IT owner; updates are append-only and carry the version; others are refused', async () => {
    const fx = await itSetup();
    expect((await api(fx.t.ceo).post('/it/systems', {})).status).toBe(403);
    expect((await api(fx.t.omar).get('/it/systems')).status).toBe(403);
    const base = { nameAr: 'نظام الموارد التجريبي', kindCode: 'internal', ownerUserId: String(fx.u.turki._id), critical: true };
    expect((await api(fx.t.mohammed).post('/it/systems', { ...base, kindCode: 'toaster' })).body.error.message).toContain('ليس في القائمة');
    expect((await api(fx.t.mohammed).post('/it/systems', { ...base, ownerUserId: String(fx.u.omar._id) })).body.error.message).toContain('من موظفي التقنية');
    const s = await api(fx.t.mohammed).post('/it/systems', base);
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    expect(s.body).toMatchObject({ stateAr: 'يعمل', ownerName: expect.any(String), critical: true });
    expect((await api(fx.t.mohammed).post('/it/systems', base)).body.error.message).toContain('مسجل من قبل');
    expect((await api(fx.t.turki).post(`/it/systems/${s.body._id}/releases`, { day: day(3), description: 'تحديث أمني' })).body.error.message).toContain('المستقبل');
    const rel = await api(fx.t.turki).post(`/it/systems/${s.body._id}/releases`, { day: day(0), version: '2.4.1', description: 'تحديث أمني ودمج إصلاحات', plannedDowntimeMinutes: 30 });
    expect(rel.status).toBe(201);
    expect(rel.body).toMatchObject({ version: '2.4.1', lastUpdate: { version: '2.4.1' } });
    expect(rel.body.releases).toHaveLength(1);
  });

  it('an outage names what it hit; the system is «متوقف» exactly while it is open; the vendor\'s answer is measured against the agreed hours; ending needs the cause', async () => {
    const fx = await itSetup();
    const sys = (await api(fx.t.mohammed).post('/it/systems', { nameAr: 'بوابة العملاء التجريبية', kindCode: 'platform', critical: true })).body;
    const c = await contract(fx, { responseHours: 2 });
    const started = new Date(Date.now() - 3 * 3600_000).toISOString();
    expect((await api(fx.t.mohammed).post('/it/outages', { kindCode: 'system', title: 'توقف البوابة', startedAt: started })).body.error.message).toContain('حدّد ما تأثر');
    expect((await api(fx.t.mohammed).post('/it/outages', { kindCode: 'system', title: 'توقف البوابة', startedAt: new Date(Date.now() + 3600_000).toISOString(), systemIds: [sys._id] })).body.error.message).toContain('المستقبل');
    const o = await api(fx.t.mohammed).post('/it/outages', { kindCode: 'system', title: 'توقف البوابة', startedAt: started, systemIds: [sys._id] });
    expect(o.status, JSON.stringify(o.body)).toBe(201);
    expect(o.body.number).toMatch(/^OUT-\d{4}-00001$/);
    expect(o.body.stateAr).toBe('مستمر');
    expect((await api(fx.t.turki).get(`/it/systems/${sys._id}`)).body.stateAr).toBe('متوقف');
    // The other IT members are told; the one who recorded it is not.
    expect(await Notification.countDocuments({ type: 'it.outage.started', userId: fx.u.faisal._id })).toBe(1);
    expect(await Notification.countDocuments({ type: 'it.outage.started', userId: fx.u.mohammed._id })).toBe(0);
    const id = o.body._id;
    const called = new Date(Date.now() - 2.5 * 3600_000).toISOString();
    expect((await api(fx.t.mohammed).post(`/it/outages/${id}/notes`, { note: 'اتصلنا بالمورد', vendorCalledAt: called })).body.error.message).toContain('عقد المورد');
    expect((await api(fx.t.mohammed).post(`/it/outages/${id}/notes`, { note: 'اتصلنا بالمورد', contractId: c._id, vendorCalledAt: called })).status).toBe(200);
    expect((await api(fx.t.mohammed).post(`/it/outages/${id}/notes`, { note: 'رد المورد', vendorAnsweredAt: new Date(Date.now() - 2.6 * 3600_000).toISOString() })).body.error.message).toContain('بعد الاتصال');
    const answered = await api(fx.t.mohammed).post(`/it/outages/${id}/notes`, { note: 'رد المورد وبدأ العمل', vendorAnsweredAt: new Date(Date.now() - 2 * 3600_000).toISOString() });
    expect(answered.body).toMatchObject({ vendorAnswerMinutes: 30, withinAgreed: true });
    expect((await api(fx.t.mohammed).post(`/it/outages/${id}/notes`, { note: 'مرة ثانية', vendorAnsweredAt: new Date().toISOString() })).body.error.message).toContain('من قبل');
    expect((await api(fx.t.faisal).get(`/it/contracts/${c._id}`)).body.outages[0]).toMatchObject({ answerMinutes: 30, withinAgreed: true });
    // A request IT linked to the outage shows on it under its own number.
    const ticket = await itTicket(fx.t.omar, { subject: 'البوابة لا تفتح' });
    expect((await api(fx.t.turki).patch(`/it/support/ticket/${ticket._id}`, { outageId: id })).status).toBe(200);
    expect((await api(fx.t.turki).get(`/it/outages/${id}`)).body.linked[0].label).toContain(ticket.number);
    // Ending: the cause is required; never before it started; once.
    expect((await api(fx.t.mohammed).post(`/it/outages/${id}/end`, { endedAt: new Date().toISOString(), cause: '' })).status).toBe(400);
    expect((await api(fx.t.mohammed).post(`/it/outages/${id}/end`, { endedAt: new Date(Date.now() - 4 * 3600_000).toISOString(), cause: 'تعطل الخادم' })).body.error.message).toContain('بعد بدايته');
    const ended = await api(fx.t.mohammed).post(`/it/outages/${id}/end`, { endedAt: new Date().toISOString(), cause: 'امتلاء قرص الخادم', actions: 'تفريغ السجلات القديمة' });
    expect(ended.body).toMatchObject({ stateAr: 'انتهى', cause: 'امتلاء قرص الخادم' });
    expect((await api(fx.t.mohammed).post(`/it/outages/${id}/end`, { endedAt: new Date().toISOString(), cause: 'مرة ثانية' })).body.error.message).toContain('من قبل');
    expect((await api(fx.t.turki).get(`/it/systems/${sys._id}`)).body.stateAr).toBe('يعمل');
    expect(await Notification.countDocuments({ type: 'it.outage.ended', userId: fx.u.turki._id })).toBe(1);
    expect(ended.body.updates.length).toBe(4);
    expect((await api(fx.t.ceo).post(`/it/outages/${id}/notes`, { note: 'ملاحظة' })).status).toBe(403);
  });
});

describe('IT it3 — networks and infrastructure per branch and site [IT §7.6; DECISIONS §32 Q23]', () => {
  it('each branch and site card counts what is recorded there; cameras only while they are IT\'s responsibility', async () => {
    const fx = await itSetup();
    const { branchId, siteId } = await place();
    const dev = (typeCode: string, location: Record<string, unknown>) =>
      api(fx.t.mohammed).post('/it/assets', { typeCode, serialNumber: `NET-${Math.floor(Math.random() * 1e9)}`, receivedAt: day(-10), location });
    expect((await dev('router', { branchId })).status).toBe(201);
    expect((await dev('wifi', { branchId })).status).toBe(201);
    expect((await dev('wifi', { branchId })).status).toBe(201);
    expect((await dev('camera', { branchId })).status).toBe(201);
    expect((await dev('server', { branchId, siteId })).status).toBe(201);
    const line = (await api(fx.t.mohammed).post('/it/systems', { nameAr: 'خط إنترنت الفرع التجريبي', kindCode: 'internet', locations: [{ branchId }] })).body;
    await api(fx.t.mohammed).post('/it/systems', { nameAr: 'نظام الميزان في موقع الفرز', kindCode: 'internal', locations: [{ branchId, siteId }] });
    await contract(fx, { serviceCode: 'internet', titleAr: 'خط إنترنت الفرع', locations: [{ branchId }] });
    await api(fx.t.mohammed).post('/it/outages', { kindCode: 'internet', title: 'انقطاع الإنترنت في الفرع', startedAt: new Date(Date.now() - 600_000).toISOString(), systemIds: [line._id] });
    const res = await api(fx.t.ceo).get('/it/infrastructure');
    expect(res.status).toBe(200);
    const b = res.body.cards.find((c: { key: string }) => c.key === `${branchId}:`);
    expect(b).toMatchObject({ network: { count: 1 }, wifi: { count: 2 }, cameras: { count: 1 }, servers: { count: 0 }, internet: [{ stateAr: 'متوقف' }], outages: { thisMonth: 1 }, contracts: [{ stateAr: 'ساري', serviceAr: 'إنترنت' }] });
    expect(b.outages.open).toHaveLength(1);
    const s = res.body.cards.find((c: { key: string }) => c.key === `${branchId}:${siteId}`);
    expect(s).toMatchObject({ servers: { count: 1 }, systems: [{ nameAr: 'نظام الميزان في موقع الفرز' }], outages: { thisMonth: 0 } });
    expect((await api(fx.t.faisal).put('/it/settings/it.infra.camerasOwnedByIt', { value: false })).status).toBe(200);
    const off = await api(fx.t.faisal).get('/it/infrastructure');
    expect(off.body.camerasShown).toBe(false);
    expect(off.body.cards.find((c: { key: string }) => c.key === `${branchId}:`).cameras).toBeNull();
    expect((await api(fx.t.omar).get('/it/infrastructure')).status).toBe(403);
    expect(await ItContract.countDocuments()).toBe(1);
  });
});
