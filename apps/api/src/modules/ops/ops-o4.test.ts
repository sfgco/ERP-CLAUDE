import { describe, expect, it } from 'vitest';
import { OPS_REPORTS } from '@eayni/shared';
import { Notification } from '../../core/notifications/model';
import { Outbox } from '../../core/outbox/model';
import { loginAs, makeUser } from '../../test/helpers';
import { upload } from '../../test/salesFixtures';
import { initiativeAtOps, opsApi as api, opsSetup, rentalAtOps, transferToOps, type OpsFx } from '../../test/opsFixtures';
import { rebuildJobs } from './jobs.service';
import { Branch, Site } from '../../core/org/model';

const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
/** Two hours ago, but never before today's Riyadh midnight — the visit is scheduled and finished on the same Riyadh day
 * whatever the clock says (performance counts «done on its day» by the Riyadh calendar). */
const earlierToday = () => new Date(Math.max(Date.now() - 2 * 3600_000, Date.parse(`${today()}T00:00:00+03:00`) + 60_000)).toISOString();

/** A rental delivered by a final visit (its stage completes) and an initiative still new, with a finance user. */
async function scene(fx: OpsFx) {
  const finance = await makeUser('fin.staff@eayni.local', [{ role: 'employee' }, { role: 'finance_staff' }], { departmentId: fx.dept.finance._id });
  const tFinance = await loginAs(finance.email);
  const rental = await rentalAtOps(fx);
  await initiativeAtOps(fx);
  await transferToOps(fx);
  await rebuildJobs();
  const v = (await api(fx.t.turki).post(`/ops/requests/sales_request/${rental.id}/visits`, { type: 'collect', scheduledStart: earlierToday(), assigneeUserIds: [String(fx.u.fahad._id)], final: true })).body;
  await api(fx.t.fahad).post(`/ops/visits/${v._id}/actions`, { action: 'start' });
  await api(fx.t.fahad).post(`/ops/visits/${v._id}/weights`, { receivedAt: today(), lines: [{ materialCode: 'paper', weightKg: 320 }] });
  const report = await upload(fx.t.fahad, 'mahdar.pdf');
  const done = await api(fx.t.fahad).post(`/ops/visits/${v._id}/actions`, { action: 'finish', receiptReportAttachmentId: report });
  expect(done.body.stateAr).toBe('تمت');
  return { finance, tFinance, rental, visit: v };
}

describe('Operations O4 — dashboard, performance, reports, Finance notices [OPS §4, §5, §6; DECISIONS §28 Q9, Q15, Q16]', () => {
  it('the dashboard is the manager\'s and the executive\'s; every count card equals the total of the list it opens', async () => {
    const fx = await opsSetup();
    await scene(fx);
    expect((await api(fx.t.turki).get('/ops/dashboard')).status).toBe(403);
    expect((await api(fx.t.fahad).get('/ops/dashboard')).status).toBe(403);
    expect((await api(fx.t.ceo).get('/ops/dashboard')).status).toBe(200);
    const d = await api(fx.t.khalid).get('/ops/dashboard');
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    for (const key of ['incoming', 'new', 'open', 'waiting', 'late', 'completed', 'visitsScheduled', 'visitsDone', 'collections', 'containersAvailable', 'containersInUse', 'containersMaintenance', 'vehiclesAvailable', 'vehiclesBusy']) {
      const card = d.body.cards[key];
      const list = await api(fx.t.khalid).get(card.link.replace(/^\/ops\/(requests|visits|containers|vehicles)/, '/ops/$1'));
      expect(list.status, key).toBe(200);
      const total = list.body.total ?? list.body.items.length;
      expect(total, `${key} = ${card.link}`).toBe(card.value);
    }
    expect(d.body.cards).toMatchObject({ incoming: { value: 3 }, completed: { value: 1 }, visitsDone: { value: 1 }, collections: { value: 1 } });
    expect(d.body.weights).toMatchObject({ totalKg: 320, byMaterial: [{ materialCode: 'paper', kg: 320 }] });
    expect(d.body.distribution.requests.length).toBeGreaterThan(0);
  });

  it('«الحاويات المستخدمة» and «السيارات المشغولة» open lists filtered to what they count (reserved + delivered; on a mission)', async () => {
    const fx = await opsSetup();
    const branch = await Branch.create({ code: 'BR-T9', nameAr: 'فرع تجريبي', region: 'الرياض', city: 'الرياض' });
    const site = String((await Site.create({ branchId: branch._id, nameAr: 'مستودع تجريبي', location: { type: 'Point', coordinates: [46.7, 24.7] } }))._id);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await api(fx.t.khalid).post('/ops/containers', { typeLabel: 'حاويات عيني للملابس', siteId: site })).body._id);
    const rental = await rentalAtOps(fx);
    await rebuildJobs();
    const v = (await api(fx.t.turki).post(`/ops/requests/sales_request/${rental.id}/visits`, { type: 'deliver', scheduledStart: new Date(Date.now() + 3600_000).toISOString(), assigneeUserIds: [String(fx.u.fahad._id)] })).body;
    expect((await api(fx.t.turki).post('/ops/containers/move', { kind: 'reserved', containerIds: ids.slice(0, 2), visitId: v._id })).body.moved).toBe(2);
    const car = (await api(fx.t.khalid).post('/ops/vehicles', { plate: 'تجريبي-٩٠١', typeLabel: 'شاحنة', homeSiteId: site, serviceAreas: [{ region: 'الرياض' }] })).body;
    await api(fx.t.khalid).post('/ops/vehicles', { plate: 'تجريبي-٩٠٢', typeLabel: 'شاحنة', homeSiteId: site, serviceAreas: [{ region: 'الرياض' }] });
    expect((await api(fx.t.turki).post('/ops/vehicles/bookings', { vehicleId: car._id, from: new Date(Date.now() - 3600_000).toISOString(), to: new Date(Date.now() + 2 * 3600_000).toISOString() })).status).toBe(201);
    const cards = (await api(fx.t.khalid).get('/ops/dashboard')).body.cards;
    expect(cards.containersInUse).toEqual({ value: 2, link: '/ops/containers?inUse=true', snapshot: true });
    expect(cards.vehiclesBusy).toEqual({ value: 1, link: '/ops/vehicles?status=on_mission', snapshot: true });
    const inUse = (await api(fx.t.khalid).get(cards.containersInUse.link)).body;
    expect(inUse.total).toBe(2);
    expect(inUse.items.map((c: { status: string }) => c.status)).toEqual(['reserved', 'reserved']);
    expect((await api(fx.t.khalid).get('/ops/containers')).body.total).toBe(3);
    const busy = (await api(fx.t.khalid).get(cards.vehiclesBusy.link)).body;
    expect(busy.items.map((x: { plate: string }) => x.plate)).toEqual(['تجريبي-٩٠١']);
    expect((await api(fx.t.khalid).get(cards.vehiclesAvailable.link)).body.items.length).toBe(cards.vehiclesAvailable.value);
    expect(cards.vehiclesAvailable.value).toBe(1);
  });

  it('performance (Q15): counts and times per employee and team — no score, ranking or target', async () => {
    const fx = await opsSetup();
    await scene(fx);
    const p = (await api(fx.t.khalid).get('/ops/dashboard')).body.performance;
    const fahad = p.employees.find((e: { userId: string }) => e.userId === String(fx.u.fahad._id));
    expect(fahad).toMatchObject({ assigned: 1, done: 1, notDone: 0, postponed: 0, onDayShareBp: 10_000, kgRecorded: 320, openPastDay: 0 });
    expect(typeof fahad.avgHoursToFinish).toBe('number');
    expect(Object.keys(fahad)).not.toEqual(expect.arrayContaining(['score', 'rank', 'target']));
  });

  it('Finance is told once when Operations finishes a request — weights and documents, no amount; Finance reads the list and the documents', async () => {
    const fx = await opsSetup();
    const { tFinance, finance, rental } = await scene(fx);
    expect(await Notification.countDocuments({ userId: finance._id, type: 'ops.finance.notice' })).toBe(1);
    expect(await Outbox.exists({ type: 'ops.request.completed' })).toBeTruthy();
    await rebuildJobs();
    expect(await Notification.countDocuments({ userId: finance._id, type: 'ops.finance.notice' })).toBe(1);
    const list = await api(tFinance).get(`/ops/finance/operations?number=${rental.number}`);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    // The material shows by its Arabic name, not its code (ERP-013).
    expect(list.body.items[0]).toMatchObject({ number: rental.number, totalKg: 320, byMaterial: [{ materialCode: 'paper', materialName: 'ورق', kg: 320 }] });
    expect(JSON.stringify(list.body)).not.toMatch(/Halalas|price|amount/i);
    const doc = list.body.items[0].visits[0].documents[0];
    expect(doc).toBeTruthy();
    expect((await api(tFinance).get(`/files/${doc}/url`)).status).toBe(200);
    expect((await api(fx.t.omar).get(`/files/${doc}/url`)).status).not.toBe(200); // someone outside Sales, Operations and Finance
    expect((await api(fx.t.sami).get('/ops/finance/operations')).status).toBe(403);
  });

  it('the seven reports of §6 run on the export builder for the manager and the executive, with the §6 filters', async () => {
    const fx = await opsSetup();
    await scene(fx);
    expect(OPS_REPORTS).toHaveLength(7);
    for (const r of OPS_REPORTS) {
      const res = await api(fx.t.khalid).post('/export', { format: 'preview', resource: r.resource, fields: [r.resource === 'ops.report.vehicles' ? 'plate' : 'number'], filters: { from: today(), to: today(), region: 'الرياض' } });
      expect(res.status, `${r.resource}: ${JSON.stringify(res.body)}`).toBe(200);
    }
    const visits = await api(fx.t.khalid).post('/export', { format: 'preview', resource: 'ops.report.visits', fields: ['number', 'type', 'state'], filters: {} });
    expect(visits.body.rows.length).toBe(1);
    expect((await api(fx.t.ceo).post('/export', { format: 'preview', resource: 'ops.report.requests', fields: ['number'], filters: {} })).status).toBe(200);
    expect((await api(fx.t.turki).post('/export', { format: 'preview', resource: 'ops.report.requests', fields: ['number'], filters: {} })).status).toBe(403);
  });
});
