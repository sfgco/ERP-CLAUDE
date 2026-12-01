import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { upload } from '../../test/salesFixtures';
import { conversation, csApi as api, csSetup, type CsFx } from '../../test/csFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { AuditLog } from '../../core/audit/model';
import { EmailMessage } from '../../core/email/model';
import { Party } from '../../core/parties/model';
import { DEFAULT_CS_SHARE_POLICY } from '@eayni/shared';
import { CommunicationLog, Customer, CustomerEvent } from '../crm/model';
import { SalesContract } from '../sales/contracts.model';
import { Invoice } from '../finance/invoices.model';
import { SusEntity } from '../sustainability/model';
import { WeightReceipt as SusReceipt } from '../ops/weights/model'; // the store is Operations' since O2 (DECISIONS §28 Q8)
import { CsMessage, CsShareLog } from './model';

/**
 * Fixture data owned by other departments, written straight to their collections (test only): a signed contract, an
 * issued invoice with its file and lines, a Sales communication log entry with text, and a Sustainability receipt for
 * the entity that shares the customer's party. Names and numbers are invented.
 */
async function customerWithData(fx: CsFx) {
  const customer = (await api(fx.t.arwa).post('/cs/customers', { kind: 'organization', nameAr: 'جهة تجريبية للبيانات', phone: '0500000041', email: 'contact@example.test' })).body;
  const party = await Party.create({ legalNameAr: 'جهة تجريبية للبيانات', normalizedName: 'جهه تجريبيه للبيانات', roles: ['customer', 'partner'], crNumber: '1010000041', vatNumber: '300000000000041' });
  await Customer.updateOne({ _id: customer._id }, { $set: { partyId: party._id } });
  const contractFile = await upload(fx.t.saleh, 'contract.pdf');
  const invoiceFile = await upload(fx.t.shahad, 'invoice.pdf');
  const contract = await SalesContract.create({ number: 'CNT-2026-09001', customerId: customer._id, contractType: 'عقد فرز', ownerUserId: fx.u.saleh._id, departmentId: fx.dept.sales._id, startDate: new Date('2026-01-01'), endDate: new Date('2026-12-31'), state: 'active', items: [{ descriptionAr: 'فرز', quantity: 1, unit: 'month', agreedPriceHalalas: 999_900 }], schedule: [{ plannedAt: new Date('2026-11-15'), kind: 'visit', status: 'done', doneAt: new Date('2026-11-15') }], signedFileAttachmentId: contractFile });
  const invoice = await Invoice.create({ number: 'INV-2026-09001', kind: 'tax', externalNumber: 'EXT-41', source: 'contract', contractId: contract._id, customerId: customer._id, partyId: party._id, issueDateTime: new Date('2026-11-20'), dueDate: new Date('2026-12-20'), customer: { nameAr: 'جهة تجريبية للبيانات', vatNumber: '300000000000041' }, lines: [{ descriptionAr: 'فرز', quantity: 1, unitPriceHalalas: 999_900, lineTotalHalalas: 999_900, vatRateBp: 1500, vatHalalas: 149_985 }], subtotalHalalas: 999_900, vatTotalHalalas: 149_985, totalHalalas: 1_149_885, remainingHalalas: 1_149_885, collectionState: 'due', zatca: { uuid: randomUUID(), sequence: 41 }, pdfAttachmentId: invoiceFile, issuedByUserId: fx.u.shahad._id });
  await CommunicationLog.create({ customerId: customer._id, authorUserId: fx.u.saleh._id, authorName: fx.u.saleh.displayNameAr, method: 'call', details: 'نص داخلي للمبيعات: خصم خاص 12٪', outcome: 'متابعة' });
  const entity = await SusEntity.create({ partyId: party._id, sector: 'قطاع خاص', region: 'الرياض' });
  await SusReceipt.create({ number: 'WGT-2026-09001', receivedOn: '2026-11-10', period: '2026-11', sourceType: 'entity', entityId: entity._id, region: 'الرياض', lines: [{ materialCode: 'paper', weightKg: 420 }], totalKg: 420, byUserId: fx.u.reem._id });
  return { customer, contract, invoice, contractFile, invoiceFile };
}

describe('Customer Service C3 — data shared with Customer Service [CS §6.6; DECISIONS §27 Q3]', () => {
  it('the agent sees what the policy gives agents and nothing else; prices, lines, payments, tax data and Sales notes are on no response', async () => {
    const fx = await csSetup();
    const d = await customerWithData(fx);
    const res = await api(fx.t.arwa).get(`/cs/customers/${d.customer._id}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { data } = res.body;
    expect(data.contracts).toEqual([expect.objectContaining({ number: 'CNT-2026-09001', contractType: 'عقد فرز', stateAr: 'ساري', hasSignedFile: true, canDownload: false, canSend: false })]);
    expect(data.contracts[0].schedule).toEqual([expect.objectContaining({ kind: 'visit', status: 'done' })]);
    expect(data.lastInvoice).toMatchObject({ number: 'INV-2026-09001', totalHalalas: 1_149_885, collectionStateAr: 'مستحق', canDownload: false, canSend: false });
    expect(data.weights.totalKg).toBe(420);
    expect(data.weights.rows[0].lines).toEqual([{ materialName: 'ورق', weightKg: 420 }]);
    expect(data.salesLog).toEqual([expect.objectContaining({ methodAr: 'اتصال', authorName: fx.u.saleh.displayNameAr })]);
    // Absent, not hidden: no price, line, payment, VAT number, legal snapshot or Sales text anywhere in the response.
    const text = JSON.stringify(res.body);
    for (const leak of ['999900', 'agreedPriceHalalas', 'unitPriceHalalas', 'lines":[{"descriptionAr', 'payments', '300000000000041', 'vatNumber', 'خصم خاص', 'details', 'iban', 'zatca']) expect(text, leak).not.toContain(leak);
    expect(res.body.hidden.map((h: { kind: string }) => h.kind)).toEqual(['contract_file', 'invoice_file']);
    // Each view of a contract or invoice is logged and audited as sensitive.
    expect(await CsShareLog.countDocuments({ customerId: d.customer._id, action: 'view' })).toBe(2);
    expect(await AuditLog.exists({ resource: 'cs.share', sensitive: true, action: 'view' })).toBeTruthy();
    // The agent cannot download or send the contract or the invoice file — 403 from the API, whatever the screen shows.
    const file = { kind: 'contract_file', recordId: String(d.contract._id), attachmentId: d.contractFile };
    expect((await api(fx.t.arwa).post(`/cs/customers/${d.customer._id}/download`, file)).status).toBe(403);
    expect((await api(fx.t.arwa).post(`/cs/customers/${d.customer._id}/send`, { ...file, channel: 'email', recipient: 'contact@example.test' })).status).toBe(403);
    // Other departments have no access at all.
    expect((await api(fx.t.sami).get(`/cs/customers/${d.customer._id}`)).status).toBe(403);
  });

  it('the manager downloads and sends the contract and invoice files; every send is logged, by email through the mailbox adapter; a file of another record is refused', async () => {
    const fx = await csSetup();
    const d = await customerWithData(fx);
    const file = await api(fx.t.muneera).get(`/cs/customers/${d.customer._id}`);
    expect(file.body.data.contracts[0]).toMatchObject({ canDownload: true, canSend: true });
    expect(file.body.data.lastInvoice).toMatchObject({ canDownload: true, canSend: true });
    expect(file.body.hidden).toEqual([]);
    const contract = { kind: 'contract_file', recordId: String(d.contract._id), attachmentId: d.contractFile };
    const dl = await api(fx.t.muneera).post(`/cs/customers/${d.customer._id}/download`, contract);
    expect(dl.status, JSON.stringify(dl.body)).toBe(200);
    expect(dl.body.url).toBeTruthy();
    // The invoice file is not the contract's file; another customer's contract is not this customer's.
    expect((await api(fx.t.muneera).post(`/cs/customers/${d.customer._id}/download`, { ...contract, attachmentId: d.invoiceFile })).status).toBe(404);
    const other = (await api(fx.t.arwa).post('/cs/customers', { kind: 'individual', nameAr: 'عميل تجريبي آخر' })).body;
    expect((await api(fx.t.muneera).post(`/cs/customers/${other._id}/download`, contract)).status).toBe(404);
    // Send by email inside a conversation of the customer: a draft through the adapter, a line in the thread, the log.
    const c = (await api(fx.t.arwa).post('/cs/conversations', conversation({ customerId: d.customer._id, contact: undefined, type: 'document_request', subject: 'طلب نسخة من العقد' }))).body;
    expect((await api(fx.t.muneera).post(`/cs/customers/${d.customer._id}/send`, { ...contract, channel: 'email', recipient: 'not-an-email' })).status).toBe(400);
    const sent = await api(fx.t.muneera).post(`/cs/customers/${d.customer._id}/send`, { ...contract, channel: 'email', recipient: 'contact@example.test', conversationId: c._id, note: 'مرفق العقد حسب طلبكم' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    expect(sent.body).toMatchObject({ sent: true, state: 'draft_unsent' });
    expect(sent.body.mailto).toMatch(/^mailto:contact@example\.test/);
    expect(await EmailMessage.exists({ _id: sent.body.emailMessageId, customerId: d.customer._id, attachmentIds: d.contractFile })).toBeTruthy();
    const thread = await CsMessage.find({ conversationId: c._id, kind: 'outbound' }).lean();
    expect(thread).toEqual([expect.objectContaining({ channel: 'email', attachmentIds: [expect.anything()] })]);
    // WhatsApp: sent from the channel's tool and recorded here.
    const invoice = { kind: 'invoice_file', recordId: String(d.invoice._id), attachmentId: d.invoiceFile };
    expect((await api(fx.t.muneera).post(`/cs/customers/${d.customer._id}/send`, { ...invoice, channel: 'whatsapp', recipient: '0500000041' })).body).toMatchObject({ sent: true, state: 'recorded', mailto: null });
    // The share log: the manager sees all with masked recipients; the agent only what he did; Sales nothing.
    const logRes = await api(fx.t.muneera).get(`/cs/share-log?customerId=${d.customer._id}`);
    expect(logRes.body.items.map((i: { action: string }) => i.action)).toEqual(['send', 'send', 'download', 'view', 'view']);
    expect(logRes.body.items[0]).toMatchObject({ dataKindAr: 'ملف الفاتورة', channelAr: 'واتساب', recipient: '•••••••041', recordNumber: 'INV-2026-09001' });
    expect(logRes.body.items[1].recipient).toBe('c***@example.test');
    expect((await api(fx.t.arwa).get('/cs/share-log')).body.total).toBe(0);
    expect((await api(fx.t.sami).get('/cs/share-log')).status).toBe(403);
    // No route changes or removes a log row.
    const id = logRes.body.items[0]._id;
    for (const res of [await api(fx.t.muneera).patch(`/cs/share-log/${id}`, {}), await api(fx.t.muneera).del(`/cs/share-log/${id}`)]) expect(res.status).toBe(404);
    // The executive reads the files' data but never sends.
    expect((await api(fx.t.ceo).get(`/cs/customers/${d.customer._id}`)).body.data.contracts[0]).toMatchObject({ canDownload: true, canSend: false });
    expect((await api(fx.t.ceo).post(`/cs/customers/${d.customer._id}/send`, { ...contract, channel: 'email', recipient: 'contact@example.test' })).status).toBe(403);
  });

  it('the policy is changed by the executive or the admin, never by the Customer Service manager; a stricter policy removes the data from the agent\'s response', async () => {
    const fx = await csSetup();
    const d = await customerWithData(fx);
    const policy = await api(fx.t.muneera).get('/cs/share-policy');
    expect(policy.body).toMatchObject({ canEdit: false });
    expect(policy.body.items.find((i: { kind: string }) => i.kind === 'contract_file')).toMatchObject({ view: 'manager', send: 'manager', sendable: true });
    const stricter = { ...DEFAULT_CS_SHARE_POLICY, invoice: { view: 'manager', send: 'none' }, sales_log: { view: 'none', send: 'none' } };
    expect((await api(fx.t.muneera).put('/cs/share-policy', { value: stricter })).status).toBe(403);
    expect((await api(fx.t.muneera).put('/cs/settings/cs.sharePolicy', { value: stricter })).status).toBe(404);
    expect((await api(fx.t.ceo).put('/cs/share-policy', { value: { ...stricter, weights: { view: 'agent', send: 'agent' } } })).status).toBe(400);
    expect((await api(fx.t.ceo).put('/cs/share-policy', { value: stricter })).body.canEdit).toBe(true);
    const agent = (await api(fx.t.arwa).get(`/cs/customers/${d.customer._id}`)).body;
    expect(agent.data.lastInvoice).toBeUndefined();
    expect(agent.data.salesLog).toBeUndefined();
    expect(agent.hidden.map((h: { kind: string }) => h.kind)).toEqual(expect.arrayContaining(['invoice', 'sales_log']));
    expect((await api(fx.t.muneera).get(`/cs/customers/${d.customer._id}`)).body.data.lastInvoice).toBeTruthy();
    // Certificates: the agent views and sends what the policy allows (sending turned off here).
    await setSetting('cs.sharePolicy', { ...DEFAULT_CS_SHARE_POLICY, certificates: { view: 'agent', send: 'none' } }, SYSTEM_ACTOR);
    expect((await api(fx.t.arwa).get(`/cs/customers/${d.customer._id}`)).body.data.certificates).toEqual([]);
  });
});

describe('Customer Service C3 — individuals and organizations, segment, email [CS §6.2, §6.3, §6.9, §6.13.1–2; Q16]', () => {
  it('two pages by kind with region and segment; the segment is one of the five MKT §2.2 segments and every change is a history row', async () => {
    const fx = await csSetup();
    const person = (await api(fx.t.arwa).post('/cs/customers', { kind: 'individual', nameAr: 'عميل تجريبي فرد', phone: '0500000042', region: 'الرياض' })).body;
    await api(fx.t.arwa).post('/cs/customers', { kind: 'organization', nameAr: 'مطعم تجريبي', phone: '0500000043', region: 'مكة المكرمة' });
    expect((await api(fx.t.arwa).get('/cs/customers?kind=individual')).body.items.map((c: { nameAr: string }) => c.nameAr)).toEqual(['عميل تجريبي فرد']);
    expect((await api(fx.t.arwa).get('/cs/customers?kind=organization&region=' + encodeURIComponent('مكة المكرمة'))).body.total).toBe(1);
    expect((await api(fx.t.arwa).patch(`/cs/customers/${person._id}/segment`, { segment: 'unknown' })).status).toBe(400);
    const set = await api(fx.t.arwa).patch(`/cs/customers/${person._id}/segment`, { segment: 'families' });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(set.body.customer.segment).toBe('families');
    expect((await api(fx.t.arwa).get('/cs/customers?kind=individual&segment=families')).body.items[0]).toMatchObject({ segmentAr: 'الأسر والأفراد' });
    expect(await CustomerEvent.exists({ customerId: person._id, type: 'segment_changed', to: 'families' })).toBeTruthy();
    expect((await api(fx.t.ceo).patch(`/cs/customers/${person._id}/segment`, { segment: 'schools' })).status).toBe(403);
    expect((await api(fx.t.sami).get('/cs/customers?kind=individual')).status).toBe(403);
    // «تسجيل بيانات التواصل والمسؤولين المعنيين» [CS §6.3]: at most three.
    const org = (await api(fx.t.arwa).get('/cs/customers?kind=organization')).body.items[0];
    for (const n of [1, 2, 3]) expect((await api(fx.t.arwa).post(`/cs/customers/${org._id}/contacts`, { nameAr: `مسؤول تجريبي ${n}`, jobTitle: 'مدير المرافق', phone: `050000005${n}` })).status).toBe(201);
    expect((await api(fx.t.arwa).post(`/cs/customers/${org._id}/contacts`, { nameAr: 'مسؤول رابع' })).status).toBe(400);
    expect((await api(fx.t.arwa).get(`/cs/customers/${org._id}`)).body.customer.contacts).toHaveLength(3);
    expect((await api(fx.t.ceo).post(`/cs/customers/${org._id}/contacts`, { nameAr: 'مسؤول' })).status).toBe(403);
  });

  it('an email from a conversation is composed through the mailbox adapter, kept in the thread and the correspondence, and marked sent outside', async () => {
    const fx = await csSetup();
    const c = (await api(fx.t.arwa).post('/cs/conversations', conversation({ channel: 'email' }))).body;
    const own = await upload(fx.t.arwa);
    await api(fx.t.arwa).post(`/cs/conversations/${c._id}/messages`, { kind: 'inbound', body: 'صورة من العميل', attachmentIds: [own] });
    const foreign = await upload(fx.t.saleh);
    const mail = (extra: Record<string, unknown> = {}) => ({ to: ['customer@example.test'], subject: 'رد على استفساركم', body: 'موعد الجمع القادم يوم الأحد.', ...extra });
    expect((await api(fx.t.arwa).post(`/cs/conversations/${c._id}/email`, mail({ attachmentIds: [foreign] }))).status).toBe(400);
    expect((await api(fx.t.arwa).post(`/cs/conversations/${c._id}/email`, mail({ to: ['x'] }))).status).toBe(400);
    const sent = await api(fx.t.arwa).post(`/cs/conversations/${c._id}/email`, mail({ attachmentIds: [own] }));
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    expect(sent.body).toMatchObject({ state: 'draft_unsent' });
    expect(sent.body.mailto).toMatch(/^mailto:customer@example\.test/);
    const page = (await api(fx.t.arwa).get(`/cs/conversations/${c._id}`)).body;
    expect(page.firstResponseAt).toBeTruthy();
    expect(page.messages.at(-1)).toMatchObject({ kind: 'outbound', channel: 'email', delivery: 'recorded', attachmentIds: [own] });
    expect((await api(fx.t.badr).post(`/cs/emails/${sent.body.emailMessageId}/sent`)).status).toBe(404); // only the author
    expect((await api(fx.t.arwa).post(`/cs/emails/${sent.body.emailMessageId}/sent`)).body.state).toBe('sent_externally');
    expect((await api(fx.t.arwa).get(`/cs/conversations/${c._id}`)).body.messages.at(-1).delivery).toBe('sent');
    expect(await EmailMessage.exists({ recordType: 'cs_conversation', recordId: c._id, state: 'sent_externally' })).toBeTruthy();
    expect((await api(fx.t.sami).post(`/cs/conversations/${c._id}/email`, mail())).status).toBe(403);
  });
});
