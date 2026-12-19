import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { normalizeArabic } from '@eayni/shared';
import { auth, testApp } from '../../test/helpers';
import { setup, soldAndInvoiced, upload } from '../../test/salesFixtures';
import { Party } from '../../core/parties/model';
import { SusEntity, SusGrant, SusInitiative, SusRevenue } from '../sustainability/model';
import { initiativeRevenue } from './reads';

/**
 * FIN-s — initiative revenue for a period, read from Finance's own register [SUS §3.5 N5; DECISIONS §43 Q9 (a), §30 Q4,
 * Q9]. The function Sustainability's «المحقق» reads, so the department and the executive never hold two figures for one
 * month. Every entity, number and amount here is invented.
 *
 * The world:
 * - INI-2026-91001: approved revenue 10,000.00, invoiced (PRG-INI1, before VAT 10,000.00), then a credit note of 1,500.00;
 * - INI-2026-91002: approved revenue 5,000.00, received without an invoice: 2,000.00 today and 3,000.00 today, the second
 *   reversed;
 * - INI-2026-91003: approved revenue 4,000.00, received without an invoice forty days ago;
 * - beside them, none of which is initiative revenue: a Sales invoice and a grant instalment.
 */
const app = () => testApp();
const as = (token: string) => ({
  get: (p: string) => request(app()).get(`/api/v1${p}`).set(auth(token)),
  post: (p: string, b?: object) =>
    request(app())
      .post(`/api/v1${p}`)
      .set(auth(token))
      .send(b ?? {}),
});
const inDays = (n: number) => new Date(Date.now() + 3 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const today = () => inDays(0);
type Ctx = Awaited<ReturnType<typeof setup>>;

async function initiatives(ctx: Ctx) {
  const party = await Party.create({
    legalNameAr: 'جمعية حي تجريبية',
    normalizedName: normalizeArabic('جمعية حي تجريبية'),
    roles: ['customer'],
  });
  const entity = await SusEntity.create({ partyId: party._id, sector: 'residential', region: 'الرياض' });
  const one = async (number: string, amountHalalas: number) => {
    const ini = await SusInitiative.create({
      number,
      departmentId: ctx.depts.sales,
      entityId: entity._id,
      contact: { name: 'منسق', mobile: '0500000000' },
      region: 'الرياض',
      requesterUserId: ctx.u.reem._id,
      nameAr: `مبادرة ${number}`,
      visitDate: today(),
      state: 'done',
      stateEnteredAt: new Date(),
      holder: 'sustainability',
      receivedKg: 500,
    });
    return SusRevenue.create({
      initiativeId: ini._id,
      initiativeNumber: number,
      amountHalalas,
      basis: 'بيع مواد مستلمة',
      state: 'approved',
      enteredByUserId: ctx.u.shahad._id,
      enteredAt: new Date(),
      decidedByUserId: ctx.u.abdulaziz._id,
      decidedAt: new Date(),
    });
  };
  const grant = await SusGrant.create({
    number: 'GRT-2026-91001',
    funderEntityId: entity._id,
    programName: 'برنامج منح تجريبي',
    ownerUserId: ctx.u.lama._id,
    requesterUserId: ctx.u.lama._id,
    state: 'accepted',
    awardedHalalas: 50_000_00,
  });
  return {
    invoiced: await one('INI-2026-91001', 10_000_00),
    received: await one('INI-2026-91002', 5_000_00),
    old: await one('INI-2026-91003', 4_000_00),
    grant,
  };
}

describe('FIN-s: initiative revenue for a period, from Finance’s register', () => {
  it('counts an initiative invoice by its issue date before VAT, its credit note negative, a receipt without an invoice by its date, a reversed one as nothing — and nothing else', async () => {
    const ctx = await setup();
    const { t } = ctx;
    const w = await initiatives(ctx);
    const other = async (extra: Record<string, unknown>) =>
      as(t.shahad).post('/finance/receipts/other', {
        receivedAt: today(),
        method: 'bank_transfer',
        proofAttachmentId: await upload(t.shahad, 'p.pdf'),
        ...extra,
      });

    // Not initiative revenue: a Sales invoice and a grant instalment.
    await soldAndInvoiced(ctx, { tons: 1, externalNumber: 'PRG-S1' });
    expect(
      (await other({ target: 'grant', grantId: String(w.grant._id), amountHalalas: 30_000_00 })).status,
    ).toBe(201);

    // INI-…91001: invoiced, then a credit note on it.
    const draft = await as(t.shahad).post('/finance/invoices/drafts', {
      source: 'initiative',
      initiativeRevenueId: String(w.invoiced._id),
    });
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    const issue = (id: string, externalNumber: string) =>
      upload(t.shahad, `${externalNumber}.pdf`).then((pdf) =>
        as(t.shahad).post(`/finance/invoices/${id}/issue`, {
          externalNumber,
          issueDateTime: new Date(Date.now() - 60_000).toISOString(),
          dueDate: inDays(30),
          pdfAttachmentId: pdf,
        }),
      );
    const inv = await issue(draft.body._id, 'PRG-INI1');
    expect(inv.status, JSON.stringify(inv.body)).toBe(200);
    expect(inv.body).toMatchObject({ subtotalHalalas: 10_000_00, totalHalalas: 11_500_00 });
    const note = await as(t.shahad).post(`/finance/invoices/${draft.body._id}/notes`, {
      docType: 'credit_note',
      reason: 'خصم على الكمية',
      lines: [{ descriptionAr: 'خصم', unit: 'piece', quantity: 1, unitPriceHalalas: 1_500_00 }],
    });
    expect(note.status, JSON.stringify(note.body)).toBe(201);
    expect(
      (
        await as(t.abdulaziz).post(`/finance/invoices/${note.body._id}/other-decision`, {
          decision: 'approve',
        })
      ).status,
    ).toBe(200);
    expect((await issue(note.body._id, 'PRG-INI1-CN')).status).toBe(200);

    // INI-…91002: two receipts without an invoice, the second reversed by a manager who did not record it.
    expect(
      (
        await other({
          target: 'initiative',
          initiativeRevenueId: String(w.received._id),
          amountHalalas: 2_000_00,
        })
      ).status,
    ).toBe(201);
    const second = await other({
      target: 'initiative',
      initiativeRevenueId: String(w.received._id),
      amountHalalas: 3_000_00,
    });
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect(
      (await as(t.abdulaziz).post(`/finance/receipts/${second.body._id}/reverse`, { reason: 'إيداع خاطئ' }))
        .status,
    ).toBe(201);

    // INI-…91003: received forty days ago.
    expect(
      (
        await other({
          target: 'initiative',
          initiativeRevenueId: String(w.old._id),
          amountHalalas: 4_000_00,
          receivedAt: inDays(-40),
        })
      ).status,
    ).toBe(201);

    // The last two days: the invoice and its note, the two receipts of today; the old receipt and the rest stay out.
    const now = await initiativeRevenue(inDays(-1), today());
    expect(now.totalHalalas).toBe(10_000_00 - 1_500_00 + 2_000_00);
    expect(now.rows.map((r) => [r.kind, r.initiativeNumber, r.amountHalalas, r.reversed]).sort()).toEqual(
      [
        ['invoice', 'INI-2026-91001', 10_000_00, false],
        ['credit_note', 'INI-2026-91001', -1_500_00, false],
        ['initiative', 'INI-2026-91002', 2_000_00, false],
        ['initiative', 'INI-2026-91002', 0, true],
      ].sort(),
    );
    expect(now.rows.find((r) => r.kind === 'invoice')).toMatchObject({
      externalNumber: 'PRG-INI1',
      number: expect.stringMatching(/^INV-/),
      date: today(),
    });
    expect(now.rows.filter((r) => r.kind === 'initiative').every((r) => /^RCT-/.test(r.number))).toBe(true);

    // A period that holds only the old receipt, counted on the day Finance recorded it; a period with nothing.
    const back = await initiativeRevenue(inDays(-45), inDays(-35));
    expect(back).toEqual({
      rows: [
        expect.objectContaining({
          kind: 'initiative',
          initiativeNumber: 'INI-2026-91003',
          amountHalalas: 4_000_00,
          date: inDays(-40),
        }),
      ],
      totalHalalas: 4_000_00,
    });
    expect(await initiativeRevenue('2020-01-01', '2020-01-31')).toEqual({ rows: [], totalHalalas: 0 });

    // The same lines Finance's register shows: its other money of kind «initiative» and the initiative invoices' net.
    const reg = await as(t.ceo).get(`/finance/revenue?kind=initiative&from=${inDays(-1)}&to=${today()}`);
    expect(reg.status, JSON.stringify(reg.body)).toBe(200);
    expect(reg.body.totals.otherHalalas).toBe(2_000_00);
  });
});
