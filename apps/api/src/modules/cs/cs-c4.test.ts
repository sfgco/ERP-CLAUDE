import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { act, conversation, csApi as api, csSetup, day, say, transfer, type CsFx } from '../../test/csFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Notification } from '../../core/notifications/model';
import { Outbox as OutboxEvent } from '../../core/outbox/model';
import { kpiDefinition } from '../../core/kpi/registry';
import { CS_KPIS, CS_REPORTS } from '@eayni/shared';
import { Customer } from '../crm/model';
import { Invoice } from '../finance/invoices.model';
import { MktCampaign, MktProject } from '../marketing/model';
import { CsConversation, CsInactivity } from './model';
import { runInactivityJob } from './inactivity.service';

const DAY = 86_400_000;
/** A followed customer («عميل نشط») whose file is `ageDays` old. */
async function followed(fx: CsFx, nameAr: string, ageDays: number, extra: Record<string, unknown> = {}) {
  const c = (await api(fx.t.arwa).post('/cs/customers', { kind: 'organization', nameAr, ...extra })).body;
  // Raw driver: `createdAt` is immutable through Mongoose (test fixture only).
  await Customer.collection.updateOne({ _id: new Types.ObjectId(c._id) }, { $set: { status: 'active', createdAt: new Date(Date.now() - ageDays * DAY) } });
  return c;
}
const invoiceFor = (fx: CsFx, customerId: string, at: Date, n: number) =>
  Invoice.create({ number: `INV-2026-0${8000 + n}`, kind: 'tax', externalNumber: `EXT-${n}`, source: 'order', customerId, issueDateTime: at, dueDate: new Date(at.getTime() + 30 * DAY), subtotalHalalas: 1000, vatTotalHalalas: 150, totalHalalas: 1150, remainingHalalas: 1150, zatca: { uuid: randomUUID(), sequence: n }, issuedByUserId: fx.u.shahad._id });

describe('Customer Service C4 — inactive customers [CS §6.2; DECISIONS §27 Q8]', () => {
  it('a followed customer with no operational or commercial activity for 60 days is flagged once; a call does not count; an invoice reactivates him', async () => {
    const fx = await csSetup();
    const quiet = await followed(fx, 'جهة تجريبية خاملة', 90, { region: 'الرياض' });
    const busy = await followed(fx, 'جهة تجريبية نشطة', 200);
    await invoiceFor(fx, busy._id, new Date(Date.now() - 10 * DAY), 1);
    const young = await followed(fx, 'جهة تجريبية جديدة', 20);
    const potential = (await api(fx.t.arwa).post('/cs/customers', { kind: 'individual', nameAr: 'عميل تجريبي محتمل' })).body; // «عميل محتمل»: not followed
    await Customer.collection.updateOne({ _id: new Types.ObjectId(potential._id) }, { $set: { createdAt: new Date(Date.now() - 300 * DAY) } });
    // A complaint is contact, not activity.
    await api(fx.t.arwa).post('/cs/conversations', conversation({ customerId: quiet._id, contact: undefined, type: 'complaint' }));
    expect(await runInactivityJob()).toEqual({ opened: 1, closed: 0 });
    expect(await runInactivityJob()).toEqual({ opened: 0, closed: 0 });
    expect(await Notification.countDocuments({ userId: fx.u.muneera._id, type: 'cs.customer.inactive' })).toBe(1);
    const list = await api(fx.t.arwa).get('/cs/inactive');
    expect(list.body).toMatchObject({ total: 1, inactiveAfterDays: 60 });
    expect(list.body.items[0]).toMatchObject({ customerName: 'جهة تجريبية خاملة', region: 'الرياض', lastActivityAr: '' });
    expect(list.body.items[0].days).toBeGreaterThanOrEqual(89);
    void young;
    // The setting moves the threshold.
    await setSetting('cs.inactiveAfterDays', 15, SYSTEM_ACTOR);
    expect((await runInactivityJob()).opened).toBe(1);
    // Activity returns: an invoice is issued → the spell closes and counts as reactivated.
    await invoiceFor(fx, quiet._id, new Date(), 2);
    expect(await runInactivityJob()).toMatchObject({ closed: 1 });
    expect((await api(fx.t.muneera).get(`/cs/inactive?open=false&reactivatedFrom=${day(0)}&reactivatedTo=${day(0)}`)).body.items[0]).toMatchObject({ customerName: 'جهة تجريبية خاملة', reactivatedAr: 'فاتورة صادرة' });
    expect(await OutboxEvent.exists({ type: 'cs.customer.reactivated' })).toBeTruthy();
    // Only the kinds in the setting count: without invoices, the active customer is inactive too.
    await setSetting('cs.activityKinds', ['ops_completed'], SYSTEM_ACTOR);
    await setSetting('cs.inactiveAfterDays', 60, SYSTEM_ACTOR);
    await CsInactivity.deleteMany({});
    expect((await runInactivityJob()).opened).toBe(2);
    expect((await api(fx.t.sami).get('/cs/inactive')).status).toBe(403);
  });

  it('the manager asks Marketing for a reactivation campaign; Marketing sees no contact data and answers with a campaign; Customer Service is told', async () => {
    const fx = await csSetup();
    const a = await followed(fx, 'جهة تجريبية ٧', 120, { region: 'الرياض', phone: '0500000071' });
    await followed(fx, 'جهة تجريبية ٨', 120, { region: 'مكة المكرمة' });
    await runInactivityJob();
    expect((await api(fx.t.arwa).post('/cs/reactivation', { region: 'الرياض', note: 'حملة لإعادة التنشيط' })).status).toBe(403);
    expect((await api(fx.t.muneera).post('/cs/reactivation', { region: 'جدة', note: 'x' })).status).toBe(400);
    const made = await api(fx.t.muneera).post('/cs/reactivation', { region: 'الرياض', note: 'عملاء الرياض غير النشطين منذ أكثر من شهرين' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ count: 1, stateAr: 'مرسل إلى التسويق', filter: { region: 'الرياض' } });
    expect(made.body.number).toMatch(/^RAC-\d{4}-\d{5}$/);
    // Already requested: a second request with the same selection finds nobody left.
    expect((await api(fx.t.muneera).post('/cs/reactivation', { region: 'الرياض', note: 'x' })).status).toBe(400);
    expect(await Notification.exists({ userId: fx.u.lama._id, type: 'cs.reactivation.requested' })).toBeTruthy();
    // Marketing: the request and the customers' names, never their phone; Sales nothing.
    const seen = await api(fx.t.lama).get(`/cs/reactivation/${made.body._id}`);
    expect(seen.status).toBe(200);
    expect(seen.body.customers).toEqual([expect.objectContaining({ nameAr: 'جهة تجريبية ٧', customerId: null })]);
    expect(JSON.stringify(seen.body)).not.toContain('0500000071');
    expect((await api(fx.t.lama).get(`/cs/customers/${a._id}`)).status).toBe(403);
    expect((await api(fx.t.sami).get(`/cs/reactivation/${made.body._id}`)).status).toBe(404);
    expect((await api(fx.t.muneera).post(`/cs/reactivation/${made.body._id}/answer`, { note: 'x' })).status).toBe(403);
    // Marketing answers with one of its campaigns (resolved through the platform's record registry).
    const project = await MktProject.create({ number: 'MKP-2026-09001', nameAr: 'مشروع تجريبي', state: 'in_progress', ownerUserId: fx.u.lama._id, departmentId: fx.dept.marketing._id, memberUserIds: [], startDate: '2026-01-01' });
    const campaign = await MktCampaign.create({ number: 'CMP-2026-09001', projectId: project._id, departmentId: fx.dept.marketing._id, nameAr: 'حملة العودة', kind: 'رقمية', ownerUserId: fx.u.lama._id, startDate: '2026-12-01', endDate: '2026-12-31', state: 'planned' });
    const answer = await api(fx.t.lama).post(`/cs/reactivation/${made.body._id}/answer`, { campaignId: campaign.number, note: 'تُضم العملاء إلى حملة ديسمبر' });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(answer.body).toMatchObject({ state: 'answered', stateAr: 'ردّ التسويق', marketing: { note: 'تُضم العملاء إلى حملة ديسمبر' } });
    expect(answer.body.marketing.campaignLabel).toContain('CMP-2026-09001');
    expect((await api(fx.t.lama).post(`/cs/reactivation/${made.body._id}/answer`, { campaignId: 'CMP-2026-99999', note: 'x' })).status).toBe(400);
    expect((await api(fx.t.lama).post(`/cs/reactivation/${made.body._id}/answer`, { note: 'مرة أخرى' })).status).toBe(409);
    expect(await Notification.exists({ userId: fx.u.muneera._id, type: 'cs.reactivation.answered' })).toBeTruthy();
    expect((await api(fx.t.muneera).get('/cs/inactive')).body.items.find((i: { customerName: string }) => i.customerName === 'جهة تجريبية ٧').requestNumber).toBe(made.body.number);
  });
});

describe('Customer Service C4 — KPIs, dashboard, reports [CS §6.10, §6.11, §6.12]', () => {
  it('the ten KPIs of §6.11 are registered; their figures come from the records; targets are append-only versions; nothing is invented', async () => {
    const fx = await csSetup();
    for (const k of CS_KPIS) expect(kpiDefinition(k.code)?.module, k.code).toBe('cs');
    const period = day(0).slice(0, 7);
    // Two conversations answered after 30 and 90 minutes; one completed after 2 hours with a rating of 5, one rated 3.
    const at = (mins: number) => new Date(Date.now() - mins * 60_000).toISOString();
    const a = (await api(fx.t.arwa).post('/cs/conversations', conversation({ receivedAt: at(180) }))).body;
    await say(fx.t.arwa, a._id, { kind: 'outbound', body: 'رد', occurredAt: at(150) });
    await act(fx.t.arwa, a._id, { action: 'complete', resolution: 'تم' });
    await act(fx.t.arwa, a._id, { action: 'close', rating: { score: 5 } });
    const b = (await api(fx.t.arwa).post('/cs/conversations', conversation({ receivedAt: at(120), type: 'complaint' }))).body;
    await say(fx.t.arwa, b._id, { kind: 'outbound', body: 'رد', occurredAt: at(30) });
    await act(fx.t.arwa, b._id, { action: 'complete', resolution: 'تم' });
    await act(fx.t.arwa, b._id, { action: 'close', rating: { score: 3 } });
    const c = (await api(fx.t.arwa).post('/cs/conversations', conversation({ type: 'complaint', previousConversationId: b._id }))).body;
    void c;
    // Transfers: one misrouted out of two.
    const t1 = (await api(fx.t.arwa).post('/cs/conversations', conversation())).body;
    const first = (await api(fx.t.arwa).post(`/cs/conversations/${t1._id}/transfers`, transfer())).body;
    await api(fx.t.khalid).post(`/cs/transfers/${first._id}/actions`, { action: 'return_misrouted', reason: 'للمالية' });
    await api(fx.t.arwa).post(`/cs/conversations/${t1._id}/transfers`, transfer({ toDepartment: 'finance', topic: 'الفواتير' }));
    const kpis = await api(fx.t.muneera).get(`/cs/kpi?period=${period}`);
    expect(kpis.status, JSON.stringify(kpis.body)).toBe(200);
    const k = Object.fromEntries(kpis.body.items.map((x: { code: string }) => [x.code, x]));
    expect(k['cs.response_time']).toMatchObject({ actual: 1, target: null, status: 'no_target' }); // (0.5 h + 1.5 h) / 2
    expect(k['cs.satisfaction'].actual).toBe(50); // one of two ratings is 4 or 5 (provisional threshold)
    expect(k['cs.within_target']).toMatchObject({ actual: null, note: 'لم تُحدد المدة المستهدفة' });
    expect(k['cs.repeat_complaints'].actual).toBe(0); // b and c belong to no customer file: not «the same customer»
    expect(k['cs.first_time_right'].actual).toBe(50);
    expect(k['cs.new_customers'].actual).toBe(0);
    // Targets: versions with a reason on change; agents cannot set them.
    expect((await api(fx.t.arwa).post('/cs/targets', { kpiCode: 'cs.response_time', period, value: 2 })).status).toBe(403);
    expect((await api(fx.t.muneera).post('/cs/targets', { kpiCode: 'cs.response_time', period, value: 2 })).body.version).toBe(1);
    expect((await api(fx.t.muneera).post('/cs/targets', { kpiCode: 'cs.response_time', period, value: 1.5 })).status).toBe(400);
    expect((await api(fx.t.muneera).post('/cs/targets', { kpiCode: 'cs.response_time', period, value: 1.5, reason: 'خطة الربع' })).body.version).toBe(2);
    expect((await api(fx.t.muneera).get('/cs/targets?kpiCode=cs.response_time')).body.items.map((r: { value: number }) => r.value)).toEqual([1.5, 2]);
    expect((await api(fx.t.muneera).get(`/cs/kpi?period=${period}`)).body.items.find((x: { code: string }) => x.code === 'cs.response_time')).toMatchObject({ target: 1.5, status: 'exceeded' });
    // Who reads: the manager and the executive; not an agent, not Sales.
    expect((await api(fx.t.ceo).get('/cs/kpi')).status).toBe(200);
    expect((await api(fx.t.arwa).get('/cs/kpi')).status).toBe(403);
    expect((await api(fx.t.sami).get('/cs/dashboard')).status).toBe(403);
  });

  it('the twelve dashboard cards of §6.10: each value equals the total of the list it opens', async () => {
    const fx = await csSetup();
    await followed(fx, 'جهة تجريبية ٩', 100);
    await runInactivityJob();
    const a = (await api(fx.t.arwa).post('/cs/conversations', conversation({ type: 'complaint' }))).body;
    await api(fx.t.arwa).post('/cs/conversations', conversation());
    await api(fx.t.arwa).post(`/cs/conversations/${a._id}/transfers`, transfer());
    await api(fx.t.arwa).post(`/cs/conversations/${a._id}/lead`, { targetDepartment: 'sales', customerName: 'شركة تجريبية', interest: 'عقد' });
    const res = await api(fx.t.muneera).get('/cs/dashboard');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.cards.map((c: { labelAr: string }) => c.labelAr)).toEqual(['إجمالي العملاء', 'العملاء الجدد', 'الطلبات الواردة', 'المحادثات المفتوحة', 'الشكاوى', 'الطلبات المحالة', 'الطلبات المتأخرة', 'العملاء المحتملون', 'تحويل العملاء المحتملين', 'العملاء غير النشطين', 'رضا العملاء', 'متوسط وقت الاستجابة']);
    const card = (key: string) => res.body.cards.find((c: { key: string }) => c.key === key);
    const listTotal = async (drill: string) => {
      const [path, qs] = drill.split('?');
      const api$ = { '/cs/inbox': '/cs/conversations', '/cs/transfers': '/cs/transfers', '/cs/leads': '/cs/leads', '/cs/inactive': '/cs/inactive', '/cs/customers': '/cs/customers' }[path] as string;
      return (await api(fx.t.muneera).get(`${api$}${qs ? `?${qs}` : ''}`)).body.total;
    };
    // Every count card (all but the two averages) opens a list with the same count.
    const counted = res.body.cards.filter((c: { key: string }) => !['satisfaction', 'response_time'].includes(c.key));
    expect(counted).toHaveLength(10);
    for (const c of counted) expect(c.value, c.key).toBe(await listTotal(c.drill));
    // An individual too, and an older file outside the month: «إجمالي العملاء» counts both kinds, «العملاء الجدد» the month only.
    const person = (await api(fx.t.arwa).post('/cs/customers', { kind: 'individual', nameAr: 'عميل تجريبي فرد ١١' })).body;
    await Customer.collection.updateOne({ _id: new Types.ObjectId(person._id) }, { $set: { createdAt: new Date(Date.now() - 100 * DAY) } });
    const again = (await api(fx.t.muneera).get('/cs/dashboard')).body.cards;
    const total = again.find((c: { key: string }) => c.key === 'customers');
    const fresh = again.find((c: { key: string }) => c.key === 'new_customers');
    expect(total.value).toBe(2);
    expect(total.value).toBe(await listTotal(total.drill));
    expect(fresh.value).toBe(await listTotal(fresh.drill));
    expect(fresh.value).toBeLessThan(total.value);
    // The KPI «العملاء الجدد» opens the same list.
    const k = (await api(fx.t.muneera).get('/cs/kpi')).body.items.find((x: { code: string }) => x.code === 'cs.new_customers');
    expect(k.actual).toBe(await listTotal(k.drill));
    expect(card('incoming').value).toBe(2);
    expect(card('late')).toMatchObject({ value: 0, note: 'لم تُحدد المدة المستهدفة' });
    expect(card('satisfaction')).toMatchObject({ value: null, note: 'لا توجد تقييمات في الفترة' });
    expect(card('customers').detail.organizations).toBe(1);
  });

  it('the nine reports are registered on the export builder; the manager and the executive export, an agent cannot', async () => {
    const fx = await csSetup();
    const c = (await api(fx.t.arwa).post('/cs/conversations', conversation({ type: 'complaint' }))).body;
    await act(fx.t.arwa, c._id, { action: 'start' });
    const list = (await api(fx.t.muneera).get('/export/resources')).body;
    const resources = list.items.map((r: { resource: string }) => r.resource);
    for (const r of CS_REPORTS) expect(resources, r.resource).toContain(r.resource);
    const preview = await api(fx.t.muneera).post('/export', { format: 'preview', resource: 'cs.report.complaints', fields: ['number', 'type', 'state', 'repeated'], filters: { from: day(-1), to: day(0) } });
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    expect(JSON.stringify(preview.body)).toContain(c.number);
    expect(JSON.stringify(preview.body)).toContain('شكوى');
    expect((await api(fx.t.ceo).post('/export', { format: 'preview', resource: 'cs.report.conversations', fields: ['number'], filters: {} })).status).toBe(200);
    expect((await api(fx.t.arwa).post('/export', { format: 'preview', resource: 'cs.report.conversations', fields: ['number'], filters: {} })).status).toBe(403);
  });

  it('outside production the sandbox channel walks the inbound path; it never reads as a connected channel', async () => {
    const fx = await csSetup();
    expect((await api(fx.t.muneera).get('/cs/meta')).body).toMatchObject({ sandbox: true });
    expect((await api(fx.t.muneera).get('/cs/meta')).body.channels.every((c: { connected: boolean }) => !c.connected)).toBe(true);
    const r1 = await api(fx.t.muneera).post('/cs/sandbox/inbound', { name: 'عميل تجريبي ١٠', phone: '0500000081', body: 'مرحباً، أريد حاوية' });
    expect(r1.status, JSON.stringify(r1.body)).toBe(201);
    expect(r1.body.created).toBe(true);
    const r2 = await api(fx.t.muneera).post('/cs/sandbox/inbound', { name: 'عميل تجريبي ١٠', phone: '0500000081', body: 'هل من رد؟' });
    expect(r2.body).toMatchObject({ conversationId: r1.body.conversationId, created: false });
    expect((await CsConversation.findById(r1.body.conversationId).lean())!.assigneeUserId).toBeFalsy();
    expect((await api(fx.t.arwa).post('/cs/sandbox/inbound', { name: 'x', body: 'y' })).status).toBe(403);
  });
});
