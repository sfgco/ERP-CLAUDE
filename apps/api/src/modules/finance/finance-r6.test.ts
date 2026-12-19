import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { auth, loginAs, makeUser, testApp } from '../../test/helpers';
import { setup, soldAndInvoiced, upload } from '../../test/salesFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { AuditLog } from '../../core/audit/model';
import { EmailMessage } from '../../core/email/model';
import { Attachment } from '../../core/files/model';
import { storage } from '../../core/files/storage';
import { BRAND_LOCKUP } from '../../core/templates/brandLogo';
import { Quote } from '../sales/quotes.model';
import { Invoice } from './invoices.model';
import { sellerForDocuments } from './reads';

/**
 * Sales review, slice R6 — Finance's side [SAL §7.3; FIN §7 ب, §12; DECISIONS §30 Q10, Q11, §39, §42 Q14, Q18–Q20, Q26].
 * The issued invoice printed, downloaded and sent by the customer's Sales owner and the Sales manager, each send in the
 * invoice's log; «أُرسلت خارج النظام» by its sender; Finance's seller read on Sales' quotation, with the logo upload; the
 * delegates reached from «الطلبات المالية». Every name, number, address and amount here is invented and matches no real
 * registration.
 */
const app = () => testApp();
const as = (token: string) => ({
  get: (p: string) => request(app()).get(`/api/v1${p}`).set(auth(token)),
  post: (p: string, b?: object) =>
    request(app())
      .post(`/api/v1${p}`)
      .set(auth(token))
      .send(b ?? {}),
  put: (p: string, b?: object) =>
    request(app())
      .put(`/api/v1${p}`)
      .set(auth(token))
      .send(b ?? {}),
  del: (p: string) => request(app()).delete(`/api/v1${p}`).set(auth(token)),
});
const TO = { to: ['ap@customer.example'] };
/** A made-up seller profile: no real name, tax number, address or phone. */
const PROFILE = {
  legalNameAr: 'جمعية تجريبية للاختبار',
  vatNumber: '399999999900003',
  nationalAddress: 'حي تجريبي، مدينة تجريبية 00000',
  phone: '0500000009',
};
const pngOf = (bytes = '%PDF-1.4 ok') => `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`;

describe('R6 — the issued invoice for Sales: print, download, send (DECISIONS §42 Q18)', () => {
  it("the customer's Sales owner and the Sales manager send it; another representative, the executive and other departments are refused", async () => {
    const ctx = await setup();
    const { t, u } = ctx;
    const { invoice } = await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-R6-1' });
    const id = invoice._id as string;
    // The file says who may send: the owner and the manager yes, the executive reads but does not send.
    expect((await as(t.reem).get(`/finance/invoices/${id}`)).body.can).toMatchObject({
      send: true,
      edit: false,
      issue: false,
      note: false,
    });
    expect((await as(t.mgr).get(`/finance/invoices/${id}`)).body.can.send).toBe(true);
    expect((await as(t.shahad).get(`/finance/invoices/${id}`)).body.can.send).toBe(true);
    const ceoFile = await as(t.ceo).get(`/finance/invoices/${id}`);
    expect(ceoFile.status).toBe(200);
    expect(ceoFile.body.can.send).toBe(false);
    expect((await as(t.majed).get(`/finance/invoices/${id}`)).status).toBe(404);

    // Print: the internal copy, with the committed lockup while the profile has no logo.
    const doc = await as(t.reem).get(`/finance/invoices/${id}/document`);
    expect(doc.status).toBe(200);
    expect(doc.text).toContain('نسخة داخلية — الفاتورة الأصلية صادرة من البرنامج المحاسبي');
    expect(doc.text).toContain(BRAND_LOCKUP.dataUri);
    expect((await as(t.majed).get(`/finance/invoices/${id}/document`)).status).toBe(404);

    // Download: the program's PDF follows the invoice; every download of it is audited.
    const pdf = invoice.pdfAttachmentId as string;
    expect((await as(t.reem).get(`/files/${pdf}/url`)).status).toBe(200);
    expect((await as(t.mgr).get(`/files/${pdf}/url`)).status).toBe(200);
    expect((await as(t.majed).get(`/files/${pdf}/url`)).status).toBe(403);
    expect((await as(t.lama).get(`/files/${pdf}/url`)).status).toBe(403);
    expect(
      await AuditLog.exists({
        action: 'download',
        resource: 'files',
        resourceId: pdf,
        actorUserId: String(u.reem._id),
      }),
    ).toBeTruthy();

    // Send: the right is checked before the body — a reader the rule leaves out is 403 or 404, never 400.
    expect((await as(t.lama).post(`/finance/invoices/${id}/send`, TO)).status).toBe(403);
    expect((await as(t.majed).post(`/finance/invoices/${id}/send`, TO)).status).toBe(404);
    expect((await as(t.ceo).post(`/finance/invoices/${id}/send`, TO)).status).toBe(403);
    expect((await as(t.ceo).post(`/finance/invoices/${id}/send`, { to: ['not-an-email'] })).status).toBe(403);
    expect((await as(t.reem).post(`/finance/invoices/${id}/send`, { to: ['not-an-email'] })).status).toBe(
      400,
    );
    const sent = await as(t.reem).post(`/finance/invoices/${id}/send`, { ...TO, note: 'مرفق ملف الفاتورة' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body).toMatchObject({ emailState: 'draft_unsent' });
    expect(sent.body.mailto).toMatch(/^mailto:ap@customer\.example\?subject=/);
    expect(sent.body.sendLog).toHaveLength(1);
    expect(sent.body.sendLog[0]).toMatchObject({
      to: TO.to,
      byName: u.reem.displayNameAr,
      emailState: 'draft_unsent',
      canConfirm: true,
    });
    // From the representative's own mailbox, with the program's PDF — what the customer receives.
    const mail = await EmailMessage.findById(sent.body.emailMessageId).lean();
    expect(mail).toMatchObject({
      recordType: 'invoice',
      recordId: id,
      fromMailbox: 'user',
      state: 'draft_unsent',
    });
    expect(String(mail!.fromUserId)).toBe(String(u.reem._id));
    expect(mail!.attachmentIds.map(String)).toEqual([pdf]);
    expect(
      await AuditLog.exists({
        action: 'send',
        resource: 'finance.invoices',
        resourceId: id,
        actorUserId: String(u.reem._id),
      }),
    ).toBeTruthy();
    const byMgr = await as(t.mgr).post(`/finance/invoices/${id}/send`, { to: ['billing@customer.example'] });
    expect(byMgr.status, JSON.stringify(byMgr.body)).toBe(200);

    // Finance sees every send on the same page, each with its e-mail's state; the confirmation is its sender's only.
    const fin = await as(t.shahad).get(`/finance/invoices/${id}`);
    expect(
      fin.body.sendLog.map((s: { byName: string; emailState: string; canConfirm: boolean }) => [
        s.byName,
        s.emailState,
        s.canConfirm,
      ]),
    ).toEqual([
      [u.reem.displayNameAr, 'draft_unsent', false],
      [u.mgr.displayNameAr, 'draft_unsent', false],
    ]);
    expect(fin.body.history.filter((h: { type: string }) => h.type === 'sent')).toHaveLength(2);
    // Sales reads the send log, not Finance's history.
    expect((await as(t.reem).get(`/finance/invoices/${id}`)).body.history).toEqual([]);
    // The figures stay Finance's: Sales has no write on the invoice.
    expect(
      (
        await as(t.reem).post(`/finance/invoices/${id}/pdf`, {
          pdfAttachmentId: await upload(t.reem, 'x.pdf'),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await as(t.reem).post(`/finance/invoices/${id}/notes`, {
          docType: 'credit_note',
          reason: 'تصحيح سعر',
        })
      ).status,
    ).toBe(403);
  });

  it("an invoice without the program's PDF, or a note, is sent by Finance only", async () => {
    const ctx = await setup();
    const { t } = ctx;
    const a = (await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-R6-2' })).invoice;
    const b = (await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-R6-3' })).invoice;
    // Without the program's PDF there is nothing for the customer: no send, for anyone.
    await Invoice.updateOne({ _id: a._id }, { $unset: { pdfAttachmentId: 1 } });
    expect((await as(t.reem).get(`/finance/invoices/${a._id}`)).body).toMatchObject({
      missingPdf: true,
      can: { send: false },
    });
    expect((await as(t.reem).post(`/finance/invoices/${a._id}/send`, TO)).status).toBe(400);
    expect((await as(t.shahad).post(`/finance/invoices/${a._id}/send`, TO)).status).toBe(400);
    // A credit or debit note is Finance's to send (the ruling names the invoice).
    await Invoice.updateOne({ _id: b._id }, { $set: { docType: 'credit_note' } });
    expect((await as(t.reem).get(`/finance/invoices/${b._id}`)).body.can.send).toBe(false);
    expect((await as(t.reem).post(`/finance/invoices/${b._id}/send`, TO)).status).toBe(403);
    expect((await as(t.mgr).post(`/finance/invoices/${b._id}/send`, TO)).status).toBe(403);
    expect((await as(t.shahad).post(`/finance/invoices/${b._id}/send`, TO)).status).toBe(200);
  });
});

describe('R6 — «أُرسلت خارج النظام» (DECISIONS §20 Q5, §42 Q20)', () => {
  it('the sender confirms his own send once; the send log is not rewritten; nobody else confirms it', async () => {
    const ctx = await setup();
    const { t, u } = ctx;
    const id = (await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-R6-4' })).invoice._id as string;
    const sent = await as(t.reem).post(`/finance/invoices/${id}/send`, TO);
    const msg = sent.body.emailMessageId as string;
    const confirm = (token: string, m = msg) =>
      as(token).post(`/finance/invoices/${id}/sends/${m}/sent-externally`);
    for (const tok of [t.shahad, t.abdulaziz, t.mgr, t.majed]) expect((await confirm(tok)).status).toBe(404);
    expect((await confirm(t.lama)).status).toBe(403);
    expect((await confirm(t.reem, '000000000000000000000000')).status).toBe(404);
    expect((await as(t.reem).post(`/finance/invoices/not-an-id/sends/${msg}/sent-externally`)).status).toBe(
      404,
    );
    const ok = await confirm(t.reem);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.sendLog[0]).toMatchObject({
      emailState: 'sent_externally',
      canConfirm: false,
      byName: u.reem.displayNameAr,
    });
    expect((await EmailMessage.findById(msg).lean())!.state).toBe('sent_externally');
    const again = await confirm(t.reem);
    expect(again.status).toBe(409);
    expect(again.body.error.details).toMatchObject({ code: 'already_confirmed' });
    // One row in the log as written; Finance's history and the audit say who confirmed.
    const row = (await Invoice.findById(id).lean())!;
    expect(row.sendLog).toHaveLength(1);
    expect(row.history.at(-1)).toMatchObject({ type: 'sent_externally', byName: u.reem.displayNameAr });
    expect(
      await AuditLog.exists({
        action: 'update',
        resource: 'finance.invoices',
        resourceId: id,
        'after.emailState': 'sent_externally',
      }),
    ).toBeTruthy();
  });
});

describe("R6 — Finance's seller read for Sales' quotation, and the logo (DECISIONS §39, §42 Q14)", () => {
  /** Quote → approved (no discount) as the representative. */
  async function quote(ctx: Awaited<ReturnType<typeof setup>>) {
    await setSetting('sales.discountLimitBp', { rep: 500, manager: 1500 }, SYSTEM_ACTOR);
    const q = await as(ctx.t.reem).post('/sales/quotes', {
      customerId: ctx.customerId,
      lines: [{ itemId: ctx.cardboardId, quantity: 2 }],
    });
    expect(q.status, JSON.stringify(q.body)).toBe(201);
    await as(ctx.t.reem).post(`/sales/quotes/${q.body._id}/submit`);
    return q.body._id as string;
  }

  it('an empty profile prints the name and the lockup, leaves out the missing lines, names them to Sales, and blocks nothing', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const id = await quote(ctx);
    expect((await as(t.reem).get(`/sales/quotes/${id}`)).body.sellerMissing).toEqual([
      'vatNumber',
      'nationalAddress',
      'phone',
    ]);
    const html = (await as(t.reem).get(`/sales/quotes/${id}/document`)).text;
    expect(html).toContain(BRAND_LOCKUP.dataUri);
    expect(html).not.toContain('الرقم الضريبي');
    expect(html).not.toContain('الجوال');
    // Not blocked: a quotation is not a tax invoice.
    expect((await as(t.reem).post(`/sales/quotes/${id}/send`, TO)).status).toBe(200);
    // A partial profile: only what is there prints, the rest is named.
    await as(t.abdulaziz).put('/finance/settings/finance.sellerProfile', {
      value: { legalNameAr: PROFILE.legalNameAr, vatNumber: PROFILE.vatNumber },
    });
    expect((await sellerForDocuments()).missing).toEqual(['nationalAddress', 'phone']);
    const id2 = await quote(ctx);
    const html2 = (await as(t.reem).get(`/sales/quotes/${id2}/document`)).text;
    expect(html2).toContain(PROFILE.legalNameAr);
    expect(html2).toContain(PROFILE.vatNumber);
    expect(html2).not.toContain('الجوال');
  });

  it('the Finance manager enters the profile and uploads the logo; the quotation and the internal copy print them; the stored copy keeps the day it was sent', async () => {
    const ctx = await setup();
    const { t } = ctx;
    // Who edits: the Finance manager only.
    const logo = await upload(t.abdulaziz, 'logo.png', 'image/png');
    for (const tok of [t.shahad, t.mgr, t.reem, t.ceo])
      expect(
        (
          await as(tok).put('/finance/settings/finance.sellerProfile', {
            value: { ...PROFILE, logoAttachmentId: logo },
          })
        ).status,
      ).toBe(403);
    // A logo is an image the Finance manager uploaded himself.
    const pdf = await upload(t.abdulaziz, 'not-a-logo.pdf');
    expect(
      (
        await as(t.abdulaziz).put('/finance/settings/finance.sellerProfile', {
          value: { ...PROFILE, logoAttachmentId: pdf },
        })
      ).status,
    ).toBe(400);
    const others = await upload(t.shahad, 'someone-elses.png', 'image/png');
    expect(
      (
        await as(t.abdulaziz).put('/finance/settings/finance.sellerProfile', {
          value: { ...PROFILE, logoAttachmentId: others },
        })
      ).status,
    ).toBe(400);
    const saved = await as(t.abdulaziz).put('/finance/settings/finance.sellerProfile', {
      value: { ...PROFILE, logoAttachmentId: logo },
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const row = saved.body.items.find((i: { key: string }) => i.key === 'finance.sellerProfile');
    expect(row.logo).toEqual({ attachmentId: logo, fileName: 'logo.png', dataUri: pngOf() });
    expect(await Attachment.exists({ _id: logo, ownerType: 'fin_seller_logo' })).toBeTruthy();
    expect(
      await AuditLog.exists({
        resource: 'settings',
        resourceId: 'finance.sellerProfile',
        'after.value.logoAttachmentId': logo,
      }),
    ).toBeTruthy();
    // Saving again with the same logo, by the same or another Finance manager, keeps it.
    expect(
      (
        await as(t.abdulaziz).put('/finance/settings/finance.sellerProfile', {
          value: { ...PROFILE, logoAttachmentId: logo },
        })
      ).status,
    ).toBe(200);
    // The logo file: Finance's readers open it; it is kept once used.
    expect((await as(t.shahad).get(`/files/${logo}/url`)).status).toBe(200);
    expect((await as(t.reem).get(`/files/${logo}/url`)).status).toBe(403);
    const admin = await makeUser('admin-r6@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }]);
    expect((await as(await loginAs(admin.email)).del(`/files/${logo}`)).status).toBe(409);

    // Sales reads it through Finance's read and keeps no copy.
    expect(await sellerForDocuments()).toMatchObject({
      nameAr: PROFILE.legalNameAr,
      vatNumber: PROFILE.vatNumber,
      missing: [],
      logo: { uploaded: true, dataUri: pngOf() },
    });
    const id = await quote(ctx);
    expect((await as(t.reem).get(`/sales/quotes/${id}`)).body.sellerMissing).toEqual([]);
    const html = (await as(t.reem).get(`/sales/quotes/${id}/document`)).text;
    for (const s of [
      PROFILE.legalNameAr,
      PROFILE.vatNumber,
      PROFILE.nationalAddress,
      PROFILE.phone,
      'الرقم الضريبي',
      pngOf(),
    ])
      expect(html, s).toContain(s);
    expect(html).not.toContain(BRAND_LOCKUP.dataUri);
    // The head keeps the previous program's order: «عرض سعر», «Quotation», the seller, then the customer.
    expect(html.indexOf('Quotation')).toBeLessThan(html.indexOf(PROFILE.vatNumber));
    expect(html.indexOf(PROFILE.vatNumber)).toBeLessThan(html.indexOf('تفاصيل بيانات العميل'));

    // Sent: the stored copy is the record of the seller's data that day, whatever is edited later.
    expect((await as(t.reem).post(`/sales/quotes/${id}/send`, TO)).status).toBe(200);
    const stored = await Attachment.findById((await Quote.findById(id).lean())!.documentAttachmentId).lean();
    await as(t.abdulaziz).put('/finance/settings/finance.sellerProfile', {
      value: { legalNameAr: 'اسم تجريبي آخر' },
    });
    const copy = (await storage().getObject(stored!.key)).toString('utf8');
    expect(copy).toContain(PROFILE.vatNumber);
    expect(copy).not.toContain('اسم تجريبي آخر');
    // Removing the logo brings back the committed lockup.
    expect((await sellerForDocuments()).logo).toMatchObject({
      uploaded: false,
      dataUri: BRAND_LOCKUP.dataUri,
    });

    // The internal copy of an invoice prints the uploaded logo too.
    await as(t.abdulaziz).put('/finance/settings/finance.sellerProfile', {
      value: { ...PROFILE, logoAttachmentId: logo },
    });
    const inv = (await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-R6-5' })).invoice;
    expect((await as(t.shahad).get(`/finance/invoices/${inv._id}/document`)).text).toContain(pngOf());
  });
});

describe('R6 — «المفوضون عن القسم» from «الطلبات المالية» (DECISIONS §42 Q26 (a))', () => {
  it('the department manager reaches his delegates from the requests; a delegate named before stays', async () => {
    const ctx = await setup();
    const { t, u } = ctx;
    // The requests page shows the link to whoever may name delegates (`canSend`): the department's manager.
    expect((await as(t.mgr).get('/finance/meta')).body).toMatchObject({ canRaise: true, canSend: true });
    expect((await as(t.reem).get('/finance/meta')).body).toMatchObject({ canSend: false });
    const named = await as(t.mgr).post('/finance/delegates', { userId: String(u.reem._id) });
    expect(named.status, JSON.stringify(named.body)).toBe(201);
    const list = await as(t.mgr).get('/finance/delegates');
    expect(list.body.items.map((d: { fullNameAr: string }) => d.fullNameAr)).toEqual([u.reem.displayNameAr]);
    // The delegate prepares; only the manager names or ends a delegation.
    expect((await as(t.reem).get('/finance/meta')).body).toMatchObject({ canRaise: true, canSend: false });
    expect(
      (
        await as(t.reem).post('/finance/delegates', {
          userId: String(u.majed._id),
          departmentId: ctx.depts.sales,
        })
      ).status,
    ).toBe(403);
  });
});
