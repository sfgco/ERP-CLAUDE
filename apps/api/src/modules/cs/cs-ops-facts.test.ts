import { describe, expect, it } from 'vitest';
import { DEFAULT_CS_SHARE_POLICY } from '@eayni/shared';
import { conversation, transfer } from '../../test/csFixtures';
import { opsApi as api, opsSetup } from '../../test/opsFixtures';
import { setSetting } from '../../core/settings/service';
import { Notification } from '../../core/notifications/model';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { CsEvent } from './model';

/**
 * CS-a [OPS §2.1; CS §6.6, §6.7; DECISIONS §44 Q4 (a)]: a transfer to Operations carries the customer's phone and address
 * read from the one customer file through Customer Service's port — the file's phone, the party's national address for
 * an organization, the caller's phone while there is no file — and nothing while the share policy shares
 * «بيانات العميل الأساسية ووسائل التواصل» with no one. The transfer itself stores neither.
 */
type Fact = { labelAr: string; value: string };
const factsOf = (body: { source: { facts: Fact[] } }) => Object.fromEntries(body.source.facts.map((f) => [f.labelAr, f.value]));

async function orgCustomer(fx: Awaited<ReturnType<typeof opsSetup>>) {
  const c = await api(fx.t.sami).post('/crm/customers', {
    kind: 'organization',
    nameAr: 'مصنع تجريبي للتغليف',
    source: 'field_visits',
    phone: '0500000061',
    region: 'الرياض',
    city: 'الرياض',
    crNumber: '2050099999',
    nationalAddress: 'الرياض — حي تجريبي — مبنى ٧٧',
  });
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  return c.body._id as string;
}
async function transferOf(fx: Awaited<ReturnType<typeof opsSetup>>, extra: Record<string, unknown>) {
  const c = await api(fx.t.arwa).post('/cs/conversations', conversation({ type: 'complaint', subject: 'تأخر الجمع', ...extra }));
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  const t = await api(fx.t.arwa).post(`/cs/conversations/${c.body._id}/transfers`, transfer());
  expect(t.status, JSON.stringify(t.body)).toBe(201);
  return t.body as { _id: string; number: string };
}

describe('CS-a — a transfer’s phone and address in Operations [DECISIONS §44 Q4]', () => {
  it('an organization’s file: its phone, and its party’s national address, on the request page and in the intake', async () => {
    const fx = await opsSetup();
    const customerId = await orgCustomer(fx);
    const t = await transferOf(fx, { customerId, contact: undefined });
    const page = await api(fx.t.khalid).get(`/ops/requests/cs_transfer/${t._id}`);
    expect(page.status, JSON.stringify(page.body)).toBe(200);
    expect(factsOf(page.body)).toMatchObject({ 'جوال العميل': '0500000061', 'عنوان العميل': 'الرياض — حي تجريبي — مبنى ٧٧' });
    const list = await api(fx.t.khalid).get('/ops/requests?source=cs_transfer');
    expect(list.body.items.find((j: { number: string }) => j.number === t.number)).toMatchObject({ address: 'الرياض — حي تجريبي — مبنى ٧٧' });
    // The transfer stores neither: they are read from the file each time.
    const own = await api(fx.t.arwa).get(`/cs/transfers/${t._id}`);
    expect(JSON.stringify(own.body)).not.toContain('مبنى ٧٧');
  });

  it('QA-e: the transfer’s log on the Operations page names each row in Arabic, a row without a state by its type', async () => {
    const fx = await opsSetup();
    const t = await transferOf(fx, { contact: { name: 'متصل تجريبي', phone: '0500000064' } });
    // A row with no state, as the overdue job writes it (the log is append-only; the row is added, never changed).
    await CsEvent.create({ recordType: 'transfer', recordId: t._id, type: 'overdue', byName: 'النظام' });
    const page = await api(fx.t.khalid).get(`/ops/requests/cs_transfer/${t._id}`);
    expect(page.status, JSON.stringify(page.body)).toBe(200);
    const labels = page.body.source.log.map((l: { labelAr: string }) => l.labelAr);
    expect(labels).toContain('تجاوز الموعد المستهدف للمعالجة');
    expect(labels.filter((l: string) => !/[\u0600-\u06FF]/.test(l))).toEqual([]);
  });

  it('a caller without a file: the phone the caller gave, and no address', async () => {
    const fx = await opsSetup();
    const t = await transferOf(fx, { contact: { name: 'متصل تجريبي', phone: '0500000062' } });
    const facts = factsOf((await api(fx.t.khalid).get(`/ops/requests/cs_transfer/${t._id}`)).body);
    expect(facts['جوال العميل']).toBe('0500000062');
    expect(facts['عنوان العميل']).toBeUndefined();
  });

  it('nothing while the share policy shares the basic data with no one (CS §6.6)', async () => {
    const fx = await opsSetup();
    await setSetting('cs.sharePolicy', { ...DEFAULT_CS_SHARE_POLICY, basic: { view: 'none', send: 'none' } }, SYSTEM_ACTOR);
    const customerId = await orgCustomer(fx);
    const t = await transferOf(fx, { customerId, contact: undefined });
    const page = await api(fx.t.khalid).get(`/ops/requests/cs_transfer/${t._id}`);
    expect(page.status).toBe(200);
    const facts = factsOf(page.body);
    expect(facts['جوال العميل']).toBeUndefined();
    expect(facts['عنوان العميل']).toBeUndefined();
    expect(page.body.address).toBe('');
  });

  it('a field employee still cannot open the request page', async () => {
    const fx = await opsSetup();
    const t = await transferOf(fx, { contact: { name: 'متصل تجريبي', phone: '0500000063' } });
    expect((await api(fx.t.fahad).get(`/ops/requests/cs_transfer/${t._id}`)).status).toBe(404);
  });

  it('the notice to Operations names the customer’s kind (Q3)', async () => {
    const fx = await opsSetup();
    const customerId = await orgCustomer(fx);
    const t = await transferOf(fx, { customerId, contact: undefined });
    const n = await Notification.findOne({ type: 'cs.transfer.created', userId: fx.u.khalid._id }).lean();
    expect(n?.bodyAr).toContain(t.number);
    expect(n?.bodyAr).toContain('(منشأة)');
  });
});
