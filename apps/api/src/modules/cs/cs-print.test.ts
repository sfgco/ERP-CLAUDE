import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CS_SHARE_POLICY } from '@eayni/shared';
import { upload } from '../../test/salesFixtures';
import { conversation, csApi as api, csSetup, say, type CsFx } from '../../test/csFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { AuditLog } from '../../core/audit/model';
import { Party } from '../../core/parties/model';
import { CommunicationLog, Customer } from '../crm/model';
import { SalesContract } from '../sales/contracts.model';
import { Invoice } from '../finance/invoices.model';
import { SusEntity } from '../sustainability/model';
import { WeightReceipt as SusReceipt } from '../ops/weights/model';
import { CsShareLog } from './model';
import { CS_FILE_PRINT_NOTE_AR } from './share.service';

/**
 * «تنزيل PDF» of the customer file [CS §6.3, §6.6; DECISIONS §27 Q3, §52 ط]: the print holds exactly what the share
 * policy lets its reader see on the page — a kind for the manager only is absent from the agent's print — and nothing
 * the policy never shares (internal notes, other conversations, the share log's recipients, Sales' own text). Every
 * print is a download: «download» rows in the share log (one per kind, one per contract and for the invoice with its
 * number), no «view» row, and one sensitive audit entry. The page's readers print it; another department is refused as
 * on the page; a bad or unknown id is 404.
 *
 * Fixture data owned by other departments is written straight to their collections (test only), as in cs-c3.test.ts:
 * a signed contract, an issued invoice with its file, a Sales communication log entry with text, a Sustainability
 * receipt for the entity that shares the customer's party. Every name, number and text is invented.
 */
async function customerWithData(fx: CsFx) {
  const customer = (
    await api(fx.t.arwa).post('/cs/customers', {
      kind: 'organization',
      nameAr: 'جهة تجريبية للطباعة',
      phone: '0500000061',
      email: 'print@example.test',
    })
  ).body as { _id: string; number: string };
  // A contact person through the real route [CS §6.3], before the contract and the invoice exist: the route answers
  // with the page's file, whose views would otherwise be logged.
  const contact = await api(fx.t.arwa).post(`/cs/customers/${customer._id}/contacts`, {
    nameAr: 'مسؤول تجريبي للطباعة',
    jobTitle: 'مدير المرافق',
    phone: '0500000062',
    notes: 'ملاحظة على المسؤول لا تطبع',
  });
  expect(contact.status, JSON.stringify(contact.body)).toBe(201);
  const party = await Party.create({
    legalNameAr: 'جهة تجريبية للطباعة',
    normalizedName: 'جهه تجريبيه للطباعه',
    roles: ['customer', 'partner'],
    crNumber: '1010000061',
    vatNumber: '300000000000061',
  });
  await Customer.updateOne({ _id: customer._id }, { $set: { partyId: party._id } });
  const contractFile = await upload(fx.t.saleh, 'contract.pdf');
  const invoiceFile = await upload(fx.t.shahad, 'invoice.pdf');
  const contract = await SalesContract.create({
    number: 'CNT-2026-09061',
    customerId: customer._id,
    contractType: 'عقد فرز تجريبي',
    ownerUserId: fx.u.saleh._id,
    departmentId: fx.dept.sales._id,
    startDate: new Date('2026-01-01'),
    endDate: new Date('2026-12-31'),
    state: 'active',
    items: [{ descriptionAr: 'فرز', quantity: 1, unit: 'month', agreedPriceHalalas: 999_900 }],
    schedule: [
      { plannedAt: new Date('2026-11-15'), kind: 'visit', status: 'done', doneAt: new Date('2026-11-15') },
    ],
    signedFileAttachmentId: contractFile,
  });
  const invoice = await Invoice.create({
    number: 'INV-2026-09061',
    kind: 'tax',
    externalNumber: 'EXT-61',
    source: 'contract',
    contractId: contract._id,
    customerId: customer._id,
    partyId: party._id,
    issueDateTime: new Date('2026-11-20'),
    dueDate: new Date('2026-12-20'),
    customer: { nameAr: 'جهة تجريبية للطباعة', vatNumber: '300000000000061' },
    lines: [
      {
        descriptionAr: 'فرز',
        quantity: 1,
        unitPriceHalalas: 999_900,
        lineTotalHalalas: 999_900,
        vatRateBp: 1500,
        vatHalalas: 149_985,
      },
    ],
    subtotalHalalas: 999_900,
    vatTotalHalalas: 149_985,
    totalHalalas: 1_149_885,
    remainingHalalas: 1_149_885,
    collectionState: 'due',
    zatca: { uuid: randomUUID(), sequence: 61 },
    pdfAttachmentId: invoiceFile,
    issuedByUserId: fx.u.shahad._id,
  });
  await CommunicationLog.create({
    customerId: customer._id,
    authorUserId: fx.u.saleh._id,
    authorName: fx.u.saleh.displayNameAr,
    method: 'call',
    details: 'نص داخلي للمبيعات: خصم خاص تجريبي',
    outcome: 'متابعة',
  });
  const entity = await SusEntity.create({ partyId: party._id, sector: 'قطاع خاص', region: 'الرياض' });
  await SusReceipt.create({
    number: 'WGT-2026-09061',
    receivedOn: '2026-11-10',
    period: '2026-11',
    sourceType: 'entity',
    entityId: entity._id,
    region: 'الرياض',
    lines: [{ materialCode: 'paper', weightKg: 1_420 }],
    totalKg: 1_420,
    byUserId: fx.u.reem._id,
  });
  // A complaint with an internal note, and an inquiry: only the complaint is in the print, never the note.
  const complaint = await api(fx.t.arwa).post(
    '/cs/conversations',
    conversation({
      customerId: customer._id,
      contact: undefined,
      type: 'complaint',
      subject: 'شكوى تجريبية عن تأخر الجمع',
    }),
  );
  expect(complaint.status, JSON.stringify(complaint.body)).toBe(201);
  expect(
    (await say(fx.t.arwa, complaint.body._id, { kind: 'internal_note', body: 'ملاحظة داخلية سرية للطباعة' }))
      .status,
  ).toBe(201);
  const inquiry = await api(fx.t.arwa).post(
    '/cs/conversations',
    conversation({
      customerId: customer._id,
      contact: undefined,
      type: 'inquiry',
      subject: 'استفسار تجريبي لا يطبع',
    }),
  );
  expect(inquiry.status, JSON.stringify(inquiry.body)).toBe(201);
  return { customer, contract, invoice, contractFile, complaint: complaint.body as { number: string } };
}

const print = (token: string, id: string) => api(token).get(`/print/cs.customer-file/${id}`);
/** What the policy never lets Customer Service see or print (CS §6.6; DECISIONS §27 Q3). */
const NEVER = [
  'ملاحظة داخلية سرية للطباعة', // the conversation's internal note
  'استفسار تجريبي لا يطبع', // a conversation that is not a complaint
  'يسأل العميل عن موعد الجمع القادم', // a conversation's details
  'خصم خاص', // Sales' own text in its communication log
  '9,999.00', // the contract's agreed price and the invoice's lines
  '300000000000061', // the party's VAT number
  'EXT-61', // the invoice's external number
  '0500000077', // the recipient of a send, from the share log
  'ملاحظة على المسؤول لا تطبع', // a contact person's notes
];
/** Every reader is told the files are not in the print (DECISIONS §52 ط rule 9). */
const FILES_LINE = 'ليست جزءاً من هذه النسخة';
const hiddenItem = (label: string) => `<li>${label}</li>`;

describe('«ملف العميل» as a PDF [CS §6.6; DECISIONS §52 ط]', () => {
  it('the agent prints what the policy gives agents; a kind for the manager only is in the manager’s print alone', async () => {
    const fx = await csSetup();
    const d = await customerWithData(fx);
    // The manager sends the contract's file to a recipient: the share log's addresses are never printed.
    const sent = await api(fx.t.muneera).post(`/cs/customers/${d.customer._id}/send`, {
      kind: 'contract_file',
      recordId: String(d.contract._id),
      attachmentId: d.contractFile,
      channel: 'whatsapp',
      recipient: '0500000077',
    });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    // «آخر فاتورة وحالتها» for the manager only.
    await setSetting(
      'cs.sharePolicy',
      { ...DEFAULT_CS_SHARE_POLICY, invoice: { view: 'manager', send: 'none' } },
      SYSTEM_ACTOR,
    );

    const agent = await print(fx.t.arwa, d.customer._id);
    expect(agent.status, agent.text).toBe(200);
    expect(agent.headers['content-type']).toMatch(/text\/html/);
    for (const text of [
      'ملف العميل',
      'لخدمة العملاء — حسب سياسة المشاركة — للاستخدام الداخلي',
      d.customer.number,
      'جهة تجريبية للطباعة',
      '0500000061',
      'print@example.test',
      'مسؤول تجريبي للطباعة',
      '0500000062',
      'مدير المرافق',
      'CNT-2026-09061',
      'عقد فرز تجريبي',
      'ساري',
      '1,420 كجم',
      'ورق 1,420',
      'شكوى تجريبية عن تأخر الجمع',
      d.complaint.number,
      'اتصال',
      'غير مشمول حسب سياسة المشاركة',
      hiddenItem('ملف العقد الموقع ومرفقاته'),
      hiddenItem('آخر فاتورة وحالتها'),
      FILES_LINE,
    ])
      expect(agent.text, text).toContain(text);
    expect(agent.text).not.toContain('INV-2026-09061');
    expect(agent.text).not.toContain('<h3>آخر فاتورة وحالتها</h3>');
    for (const leak of NEVER) expect(agent.text, leak).not.toContain(leak);

    const manager = await print(fx.t.muneera, d.customer._id);
    expect(manager.status, manager.text).toBe(200);
    for (const text of [
      '<h3>آخر فاتورة وحالتها</h3>',
      'INV-2026-09061',
      '11,498.85 ر.س',
      'مستحق',
      'CNT-2026-09061',
      FILES_LINE,
    ])
      expect(manager.text, text).toContain(text);
    expect(manager.text).not.toContain('غير مشمول حسب سياسة المشاركة');
    for (const leak of NEVER) expect(manager.text, leak).not.toContain(leak);

    // A print is a download: one row per kind printed — the contract and the invoice with their numbers — and no view.
    const rows = (who: CsFx['u'][keyof CsFx['u']]) =>
      CsShareLog.find({ customerId: d.customer._id, byUserId: who._id, action: 'download' }).lean();
    const agentRows = await rows(fx.u.arwa);
    expect(agentRows.map((r) => r.dataKind).sort()).toEqual(
      ['basic', 'certificates', 'complaints', 'contract', 'requests', 'sales_log', 'weights'].sort(),
    );
    expect(agentRows.find((r) => r.dataKind === 'contract')).toMatchObject({
      recordType: 'sales_contract',
      recordNumber: 'CNT-2026-09061',
    });
    expect(String(agentRows.find((r) => r.dataKind === 'contract')?.recordId)).toBe(String(d.contract._id));
    // Each print's rows are marked, so the log tells them from a file's download.
    expect(agentRows.every((r) => r.note === CS_FILE_PRINT_NOTE_AR)).toBe(true);
    const managerRows = await rows(fx.u.muneera);
    expect(managerRows).toHaveLength(8);
    const invoiceRow = managerRows.find((r) => r.dataKind === 'invoice');
    expect(invoiceRow).toMatchObject({ recordType: 'invoice', recordNumber: 'INV-2026-09061' });
    expect(String(invoiceRow?.recordId)).toBe(String(d.invoice._id));
    expect(await CsShareLog.countDocuments({ customerId: d.customer._id, action: 'view' })).toBe(0);
    // The share-log rows are sensitive downloads, and so is the print itself (one entry per print).
    expect(await AuditLog.countDocuments({ resource: 'cs.share', action: 'download', sensitive: true })).toBe(
      15,
    );
    const audits = await AuditLog.find({
      action: 'download',
      resource: 'cs.customers',
      resourceId: d.customer._id,
    }).lean();
    expect(audits).toHaveLength(2);
    expect(
      audits.every((a) => a.sensitive && (a.meta as { print?: string }).print === 'cs.customer-file'),
    ).toBe(true);
  });

  it('without «basic» the print names the customer by name and number only, as the page does', async () => {
    const fx = await csSetup();
    const d = await customerWithData(fx);
    await setSetting(
      'cs.sharePolicy',
      { ...DEFAULT_CS_SHARE_POLICY, basic: { view: 'manager', send: 'none' } },
      SYSTEM_ACTOR,
    );
    const res = await print(fx.t.arwa, d.customer._id);
    expect(res.status, res.text).toBe(200);
    expect(res.text).toContain('جهة تجريبية للطباعة');
    expect(res.text).toContain(d.customer.number);
    for (const leak of [
      '0500000061',
      'print@example.test',
      'المسؤولون المعنيون',
      'مسؤول تجريبي للطباعة',
      '0500000062',
    ])
      expect(res.text, leak).not.toContain(leak);
    expect(res.text).toContain('بيانات العميل الأساسية ووسائل التواصل'); // named under «غير مشمول»
    expect(
      await CsShareLog.exists({ customerId: d.customer._id, action: 'download', dataKind: 'basic' }),
    ).toBeFalsy();
    // The page still logs its views of the contract and the invoice; the print added none.
    const page = await api(fx.t.arwa).get(`/cs/customers/${d.customer._id}`);
    expect(page.status, JSON.stringify(page.body)).toBe(200);
    expect(page.body.customer.phone).toBeUndefined();
    expect(await CsShareLog.countDocuments({ customerId: d.customer._id, action: 'view' })).toBe(2);
  });

  it('a bare file: an allowed contract or invoice kind with no record is one row without a record; a kind nobody sees is no row and is named', async () => {
    const fx = await csSetup();
    const bare = (
      await api(fx.t.arwa).post('/cs/customers', { kind: 'individual', nameAr: 'عميل تجريبي بلا بيانات' })
    ).body as { _id: string; number: string };
    await setSetting(
      'cs.sharePolicy',
      { ...DEFAULT_CS_SHARE_POLICY, sales_log: { view: 'none', send: 'none' } },
      SYSTEM_ACTOR,
    );
    const salesLog = 'سجل تواصل المبيعات (التاريخ والوسيلة والموظف فقط)';
    for (const who of ['muneera', 'ceo'] as const) {
      const res = await print(fx.t[who], bare._id);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      for (const text of [
        bare.number,
        'لا توجد عقود',
        'لا توجد فواتير',
        'لا توجد طلبات',
        '0 كجم',
        'غير مشمول حسب سياسة المشاركة',
        hiddenItem(salesLog),
        FILES_LINE,
      ])
        expect(res.text, `${who}: ${text}`).toContain(text);
      expect(res.text, who).not.toContain(`<h3>${salesLog}</h3>`);
      const rows = await CsShareLog.find({ customerId: bare._id, byUserId: fx.u[who]._id }).lean();
      expect(rows.map((r) => r.dataKind).sort(), who).toEqual(
        ['basic', 'certificates', 'complaints', 'contract', 'invoice', 'requests', 'weights'].sort(),
      );
      expect(
        rows.every((r) => r.action === 'download' && r.note === CS_FILE_PRINT_NOTE_AR),
        who,
      ).toBe(true);
      for (const kind of ['contract', 'invoice']) {
        const row = rows.find((r) => r.dataKind === kind);
        expect(row?.recordId, `${who}: ${kind}`).toBeUndefined();
        expect(row?.recordNumber, `${who}: ${kind}`).toBeUndefined();
      }
    }
    // The share log shows the marker on every printed row (the export carries the same «ملاحظة» column).
    const log = await api(fx.t.muneera).get(`/cs/share-log?customerId=${bare._id}`);
    expect(log.status, JSON.stringify(log.body)).toBe(200);
    expect(log.body.total).toBe(14);
    expect(
      log.body.items.every(
        (i: { action: string; note: string }) => i.action === 'download' && i.note === CS_FILE_PRINT_NOTE_AR,
      ),
    ).toBe(true);
  });

  it('the executive prints it; another department is refused as on the page; a bad or unknown id is 404', async () => {
    const fx = await csSetup();
    const d = await customerWithData(fx);
    const exec = await print(fx.t.ceo, d.customer._id);
    expect(exec.status, exec.text).toBe(200);
    // The executive reads what the manager reads (DECISIONS §27 Q3).
    expect(exec.text).toContain('INV-2026-09061');
    expect(exec.text).toContain('CNT-2026-09061');
    for (const leak of NEVER) expect(exec.text, leak).not.toContain(leak);
    for (const who of ['sami', 'lama', 'omar'] as const) {
      expect((await api(fx.t[who]).get(`/cs/customers/${d.customer._id}`)).status, who).toBe(403);
      const res = await print(fx.t[who], d.customer._id);
      expect(res.status, who).toBe(403);
      expect(res.text).not.toContain('جهة تجريبية للطباعة');
    }
    expect((await print(fx.t.arwa, 'not-an-id')).status).toBe(404);
    expect((await print(fx.t.arwa, '0123456789abcdef01234567')).status).toBe(404);
    // Only the executive's print was written down.
    expect(await AuditLog.countDocuments({ action: 'download', resource: 'cs.customers' })).toBe(1);
    expect(await CsShareLog.countDocuments({ action: 'download', byUserId: fx.u.ceo._id })).toBe(8);
    expect(await CsShareLog.countDocuments({ action: 'download', byUserId: { $ne: fx.u.ceo._id } })).toBe(0);
  });
});
