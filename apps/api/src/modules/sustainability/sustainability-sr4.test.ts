import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { normalizeArabic } from '@eayni/shared';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setup, upload } from '../../test/salesFixtures';
import { Party } from '../../core/parties/model';
import { riyadhPeriod } from '../../core/kpi/service';
import { SusEntity, SusInitiative, SusRevenue } from './model';

/**
 * SR4 — «مستهدف الإيرادات والمتبقي» [SUS §3.5 N5; DECISIONS §43 Q8, Q9 (a), §42 Q5, Q7]: the monthly measure
 * «إيرادات المبادرات» in the one target store, set by the department's manager; «المحقق» is Finance's register (FIN-s);
 * «المتبقي» is target − achieved. Every entity, number and amount here is invented; no target value is shipped.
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
const quarterOf = (month: string) => `${month.slice(0, 4)}-Q${Math.ceil(Number(month.slice(5)) / 3)}`;
const monthsOfQuarter = (q: string) => {
  const first = (Number(q.slice(6)) - 1) * 3 + 1;
  return [0, 1, 2].map((i) => `${q.slice(0, 4)}-${String(first + i).padStart(2, '0')}`);
};

async function world() {
  const ctx = await setup();
  const { t } = ctx;
  const sus = await makeDepartment('sustainability', 'التنمية المستدامة والشراكات');
  const dana = await makeUser(
    'dana@eayni.local',
    [{ role: 'employee' }, { role: 'department_manager', departmentId: String(sus._id) }],
    { departmentId: sus._id },
  );
  const noura = await makeUser('noura@eayni.local', [{ role: 'employee' }], { departmentId: sus._id });
  const party = await Party.create({
    legalNameAr: 'جمعية حي تجريبية',
    normalizedName: normalizeArabic('جمعية حي تجريبية'),
    roles: ['customer'],
  });
  const entity = await SusEntity.create({ partyId: party._id, sector: 'residential', region: 'الرياض' });
  const revenue = async (number: string, amountHalalas: number) => {
    const ini = await SusInitiative.create({
      number,
      departmentId: sus._id,
      entityId: entity._id,
      contact: { name: 'منسق', mobile: '0500000000' },
      region: 'الرياض',
      requesterUserId: noura._id,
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
  // Finance's register this month: one initiative invoiced (10,000.00 before VAT), one received without an invoice (2,000.00).
  const invoiced = await revenue('INI-2026-92001', 10_000_00);
  const received = await revenue('INI-2026-92002', 2_000_00);
  const draft = await as(t.shahad).post('/finance/invoices/drafts', {
    source: 'initiative',
    initiativeRevenueId: String(invoiced._id),
  });
  expect(draft.status, JSON.stringify(draft.body)).toBe(201);
  const issued = await as(t.shahad).post(`/finance/invoices/${draft.body._id}/issue`, {
    externalNumber: 'PRG-SR4',
    issueDateTime: new Date(Date.now() - 60_000).toISOString(),
    dueDate: inDays(30),
    pdfAttachmentId: await upload(t.shahad, 'PRG-SR4.pdf'),
  });
  expect(issued.status, JSON.stringify(issued.body)).toBe(200);
  const rct = await as(t.shahad).post('/finance/receipts/other', {
    target: 'initiative',
    initiativeRevenueId: String(received._id),
    amountHalalas: 2_000_00,
    receivedAt: today(),
    method: 'bank_transfer',
    proofAttachmentId: await upload(t.shahad, 'r.pdf'),
  });
  expect(rct.status, JSON.stringify(rct.body)).toBe(201);
  return { ctx, t, dana: await loginAs(dana.email), noura: await loginAs(noura.email) };
}

describe('SR4 — the revenue target, achieved and remaining', () => {
  it('the manager sets the monthly target with a reason for every change; «المحقق» is Finance’s figure; «المتبقي» is what is left, then the excess', async () => {
    const { t, dana, noura } = await world();
    const month = riyadhPeriod();

    // No target yet: the target, the remainder and the excess are empty; the achieved figure is already Finance's.
    const none = await as(noura).get('/sustainability/revenue/target');
    expect(none.status, JSON.stringify(none.body)).toBe(200);
    expect(none.body).toMatchObject({
      kind: 'month',
      months: [month],
      targetHalalas: null,
      achievedHalalas: 12_000_00,
      remainingHalalas: null,
      exceededHalalas: null,
      achievementBp: null,
      monthsWithoutTarget: [],
    });

    // Only the department's manager sets it; a staff member and Finance cannot.
    for (const tok of [noura, t.shahad])
      expect(
        (
          await as(tok).post('/sustainability/targets', {
            kpiCode: 'sus.initiative_revenue',
            period: month,
            value: 20_000_00,
          })
        ).status,
      ).toBe(403);
    expect(
      (
        await as(dana).post('/sustainability/targets', {
          kpiCode: 'sus.initiative_revenue',
          period: quarterOf(month),
          value: 20_000_00,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await as(dana).post('/sustainability/targets', {
          kpiCode: 'sus.initiative_revenue',
          period: month,
          value: 20_000_00,
        })
      ).status,
    ).toBe(201);

    const set = await as(noura).get(`/sustainability/revenue/target?period=${month}`);
    expect(set.body).toMatchObject({
      targetHalalas: 20_000_00,
      achievedHalalas: 12_000_00,
      remainingHalalas: 8_000_00,
      exceededHalalas: 0,
      achievementBp: 6000,
    });

    // A quarter is the sum of its months; the months with no target are named.
    const quarter = await as(noura).get(`/sustainability/revenue/target?period=${quarterOf(month)}`);
    expect(quarter.body).toMatchObject({
      kind: 'quarter',
      targetHalalas: 20_000_00,
      achievedHalalas: 12_000_00,
      monthsWithoutTarget: monthsOfQuarter(quarterOf(month)).filter((m) => m !== month),
    });
    // A year with nothing in it.
    const before = await as(noura).get('/sustainability/revenue/target?period=2020');
    expect(before.body).toMatchObject({
      kind: 'year',
      targetHalalas: null,
      achievedHalalas: 0,
      remainingHalalas: null,
    });
    // «من شهر – إلى شهر» needs both ends.
    expect((await as(noura).get(`/sustainability/revenue/target?from=${month}`)).status).toBe(400);
    expect(
      (await as(noura).get(`/sustainability/revenue/target?from=${month}&to=${month}`)).body,
    ).toMatchObject({ targetHalalas: 20_000_00 });

    // A lower target needs a reason; above it, the excess.
    expect(
      (
        await as(dana).post('/sustainability/targets', {
          kpiCode: 'sus.initiative_revenue',
          period: month,
          value: 10_000_00,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await as(dana).post('/sustainability/targets', {
          kpiCode: 'sus.initiative_revenue',
          period: month,
          value: 10_000_00,
          reason: 'تعديل الخطة',
        })
      ).status,
    ).toBe(201);
    expect((await as(noura).get('/sustainability/revenue/target')).body).toMatchObject({
      targetHalalas: 10_000_00,
      remainingHalalas: 0,
      exceededHalalas: 2_000_00,
      achievementBp: 12000,
    });

    // The KPI card on «لوحة مؤشرات الأداء» reads the same figure and the same target.
    const card = (await as(dana).get('/sustainability/dashboard')).body.cards.find(
      (c: { code: string }) => c.code === 'sus.initiative_revenue',
    );
    expect(card).toMatchObject({
      nameAr: 'إيرادات المبادرات',
      period: month,
      actual: 12_000_00,
      unit: 'halalas',
      target: 10_000_00,
      note: 'رقم المالية',
    });
  });

  it('who reads it: the department, Finance and the executive; nobody else', async () => {
    const { t, noura } = await world();
    for (const tok of [noura, t.shahad, t.ceo])
      expect((await as(tok).get('/sustainability/revenue/target')).status).toBe(200);
    for (const tok of [t.reem, t.mgr, t.lama])
      expect((await as(tok).get('/sustainability/revenue/target')).status).toBe(403);
  });
});
