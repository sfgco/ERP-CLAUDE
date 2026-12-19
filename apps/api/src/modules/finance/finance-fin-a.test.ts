import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { auth, testApp } from '../../test/helpers';
import { setup, soldAndInvoiced, upload } from '../../test/salesFixtures';
import { Customer } from '../crm/model';
import { SalesRequest } from '../sales/requests.model';
import { soldRevenueByPlace } from './reads';

/**
 * FIN-a — what Operations' monthly report reads of Finance [OPS §5 «مبيعات السكراب والورق»; DECISIONS §44 Q25, Q26, O8]:
 * revenue before VAT and invoiced weight, totals only, by the region and city of the invoice's source. Every customer,
 * number and amount here is invented.
 */
const app = () => testApp();
const as = (token: string) => ({
  post: (p: string, b?: object) =>
    request(app())
      .post(`/api/v1${p}`)
      .set(auth(token))
      .send(b ?? {}),
});
const inDays = (n: number) => new Date(Date.now() + 3 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const today = () => inDays(0);

describe('FIN-a: sold scrap and material sales by place, from Finance’s register', () => {
  it('scrap by where the load left, material by the buyer; revenue before VAT with notes, weight from the invoices only; nothing else', async () => {
    const ctx = await setup();
    const { t } = ctx;
    await Customer.updateOne({ _id: ctx.customerId }, { $set: { region: 'الرياض', city: 'الرياض' } });
    const issue = (id: string, externalNumber: string) =>
      upload(t.shahad, `${externalNumber}.pdf`).then((pdf) =>
        as(t.shahad).post(`/finance/invoices/${id}/issue`, {
          externalNumber,
          issueDateTime: new Date(Date.now() - 30_000).toISOString(),
          dueDate: inDays(30),
          pdfAttachmentId: pdf,
        }),
      );

    // Scrap sold from a site in «المنطقة الشرقية»: 2.5 tons at 34,000.00 = 85,000.00 before VAT; then a credit note of half a ton.
    const made = await as(t.reem).post('/sales/requests', {
      type: 'scrap',
      customerId: ctx.customerId,
      details: { materialType: 'حديد', estimatedQuantityKg: 3000 },
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    await SalesRequest.updateOne(
      { _id: made.body._id },
      {
        $set: {
          state: 'collected',
          holder: 'sales',
          'details.region': 'المنطقة الشرقية',
          'details.agreedPriceHalalas': 85_000_00,
          'scrap.agreedPriceHalalas': 85_000_00,
          'scrap.actualWeightKg': 2500,
          'scrap.direction': 'sell',
          'scrap.transferStatus': 'not_transferred',
        },
      },
    );
    const draft = await as(t.shahad).post('/finance/invoices/drafts', {
      source: 'scrap',
      salesRequestId: made.body._id,
    });
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    const scrapInv = await issue(draft.body._id, 'PRG-FA1');
    expect(scrapInv.status, JSON.stringify(scrapInv.body)).toBe(200);
    const note = await as(t.shahad).post(`/finance/invoices/${draft.body._id}/notes`, {
      docType: 'credit_note',
      reason: 'فرق سعر',
      lines: [{ descriptionAr: 'فرق سعر', unit: 'ton', quantity: 0.5, unitPriceHalalas: 34_000_00 }],
    });
    expect(note.status, JSON.stringify(note.body)).toBe(201);
    expect(
      (
        await as(t.abdulaziz).post(`/finance/invoices/${note.body._id}/other-decision`, {
          decision: 'approve',
        })
      ).status,
    ).toBe(200);
    expect((await issue(note.body._id, 'PRG-FA1-CN')).status).toBe(200);

    // A material sale of 2 tons of cardboard (120,000.00 before VAT) to the buyer in الرياض.
    const { invoice: material } = await soldAndInvoiced(ctx, { tons: 2, externalNumber: 'PRG-FA2' });

    const both = await soldRevenueByPlace(inDays(-1), today(), {
      materialItemIds: [String(ctx.cardboardId)],
    });
    expect(both.rows.map((r) => ({ ...r, invoiceIds: [...r.invoiceIds].sort() }))).toEqual([
      {
        kind: 'material',
        region: 'الرياض',
        city: 'الرياض',
        revenueHalalas: 120_000_00,
        weightKg: 2000,
        invoiceIds: [String(material._id)],
      },
      {
        kind: 'scrap',
        region: 'المنطقة الشرقية',
        city: 'الرياض',
        revenueHalalas: 85_000_00 - 17_000_00,
        weightKg: 2500,
        invoiceIds: [draft.body._id, note.body._id].sort(),
      },
    ]);
    expect(both.totals).toEqual({
      scrap: { revenueHalalas: 68_000_00, weightKg: 2500 },
      material: { revenueHalalas: 120_000_00, weightKg: 2000 },
    });

    // No items given (the setting is empty until the owner gives it): no material row; another period: nothing.
    expect((await soldRevenueByPlace(inDays(-1), today())).rows.map((r) => r.kind)).toEqual(['scrap']);
    expect(
      await soldRevenueByPlace('2020-01-01', '2020-01-31', { materialItemIds: [String(ctx.cardboardId)] }),
    ).toEqual({
      rows: [],
      totals: { scrap: { revenueHalalas: 0, weightKg: 0 }, material: { revenueHalalas: 0, weightKg: 0 } },
    });
  });
});
