import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { upload } from '../../test/salesFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Notification } from '../../core/notifications/model';
import { AuditLog } from '../../core/audit/model';
import { Outbox as OutboxEvent } from '../../core/outbox/model';
import { periodDays, riyadhPeriod } from '../../core/kpi/service';
import { kpiCards, kpiPeriodMonths, kpiPeriodOf } from './impact.service';
import { SusImpactFactor, SusRevenue } from './model';
import { Target } from '../../core/targets/model';
import { WeightReceipt as SusReceipt } from '../ops/weights/model'; // the store is Operations' since O2 (DECISIONS §28 Q8)

const app = () => testApp();
const api = (token: string) => ({
  get: (path: string) => request(app()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) => request(app()).post(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  put: (path: string, body?: object) => request(app()).put(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
});

/** Sustainability (manager reem, staff sara), Operations (manager majed, staff turki), Finance (manager fahad, staff shahad, and `both` who holds both Finance roles), an executive, HR. */
async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const sus = await makeDepartment('sustainability', 'التنمية المستدامة والشراكات');
  const ops = await makeDepartment('ops', 'التشغيل');
  const finance = await makeDepartment('finance', 'المالية');
  const hr = await makeDepartment('hr', 'الموارد البشرية');
  const u = {
    reem: await makeUser('reem@eayni.local', [{ role: 'employee' }, { role: 'department_manager', departmentId: String(sus._id) }], { departmentId: sus._id }),
    sara: await makeUser('sara@eayni.local', [{ role: 'employee' }], { departmentId: sus._id }),
    majed: await makeUser('majed@eayni.local', [{ role: 'employee' }, { role: 'department_manager', departmentId: String(ops._id) }], { departmentId: ops._id }),
    turki: await makeUser('turki@eayni.local', [{ role: 'employee' }, { role: 'ops_staff' }], { departmentId: ops._id }), // «موظف التشغيل» (DECISIONS §28 Q11)
    fahad: await makeUser('fahad@eayni.local', [{ role: 'employee' }, { role: 'finance_manager' }], { departmentId: finance._id }),
    shahad: await makeUser('shahad@eayni.local', [{ role: 'employee' }, { role: 'finance_staff' }], { departmentId: finance._id }),
    both: await makeUser('both@eayni.local', [{ role: 'employee' }, { role: 'finance_staff' }, { role: 'finance_manager' }], { departmentId: finance._id }),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
    omar: await makeUser('omar@eayni.local', [{ role: 'employee' }], { departmentId: hr._id }),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  const entity = async (name: string, region: string) => (await api(t.sara).post('/sustainability/entities', { legalNameAr: name, sector: 'غير ربحي', region })).body._id as string;
  return { u, t, charity: await entity('جمعية تجريبية أ', 'الرياض'), school: await entity('جهة تجريبية ب', 'القصيم') };
}
type Fx = Awaited<ReturnType<typeof setup>>;
const period = riyadhPeriod();
const day = (d: number) => `${period}-${String(d).padStart(2, '0')}`;
async function doneInitiative(fx: Fx, lines: { materialCode: string; weightKg: number }[], entityId = fx.charity, on = day(1), name = 'مبادرة تجريبية') {
  const made = await api(fx.t.sara).post('/sustainability/initiatives', { nameAr: name, entityId, contact: { name: 'مسؤول تجريبي', mobile: '0500000001' }, location: 'مقر الجهة', region: 'الرياض', materialCodes: lines.map((l) => l.materialCode), visitDate: on });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const id = made.body._id as string;
  await api(fx.t.turki).post(`/sustainability/initiatives/${id}/actions`, { action: 'ops_schedule', scheduledAt: `${on}T07:00:00.000Z` });
  const photo = await upload(fx.t.turki, 'p.jpg', 'image/jpeg');
  const done = await api(fx.t.turki).post(`/sustainability/initiatives/${id}/actions`, { action: 'ops_complete', receipt: { receivedAt: on, lines, photoAttachmentIds: [photo] } });
  expect(done.status, JSON.stringify(done.body)).toBe(200);
  return { id, number: made.body.number as string };
}
const factor = (extra: Record<string, unknown> = {}) => ({ materialCode: 'clothes', indicatorCode: 'co2e_avoided', value: 800, unit: 'وحدة اختبار', source: 'مصدر اختباري', methodology: 'منهجية اختبارية', effectiveFrom: '2020-01-01', ...extra });

describe('Sustainability SU2 — the weights form and the daily report [SUS §10]', () => {
  it('Operations fill the form after login for an initiative, a destruction request or an entity; the data shows to Sustainability without re-entry; nobody else writes', async () => {
    const fx = await setup();
    const ini = await doneInitiative(fx, [{ materialCode: 'clothes', weightKg: 100 }]);
    // No public link: without a session the form and its sources are closed.
    expect((await request(app()).get('/api/v1/sustainability/receipts/sources')).status).toBe(401);
    expect((await request(app()).post('/api/v1/sustainability/receipts').send({})).status).toBe(401);
    const sources = await api(fx.t.turki).get('/sustainability/receipts/sources');
    expect(sources.status).toBe(200);
    expect(sources.body.title).toBe(`أوزان الجمعيات والمبادرات ${period.slice(0, 4)}`);
    expect(sources.body.entities).toHaveLength(2);
    expect(sources.body.initiatives[0]).toMatchObject({ number: ini.number, entityName: 'جمعية تجريبية أ' });
    for (const token of [fx.t.sara, fx.t.reem, fx.t.ceo, fx.t.omar, fx.t.fahad]) {
      expect((await api(token).get('/sustainability/receipts/sources')).status).toBe(403);
      expect((await api(token).post('/sustainability/receipts', { sourceType: 'entity', entityId: fx.charity, receivedAt: day(1), lines: [{ materialCode: 'paper', weightKg: 5 }] })).status).toBe(403);
    }
    // A charity that delivers without a request: the row belongs to the entity.
    const photo = await upload(fx.t.turki, 'r.jpg', 'image/jpeg');
    const direct = await api(fx.t.turki).post('/sustainability/receipts', { sourceType: 'entity', entityId: fx.school, receivedAt: day(1), lines: [{ materialCode: 'paper', weightKg: 60 }], photoAttachmentIds: [photo], notes: 'تسليم مباشر' });
    expect(direct.status, JSON.stringify(direct.body)).toBe(201);
    expect(direct.body).toMatchObject({ sourceType: 'entity', entityName: 'جهة تجريبية ب', region: 'القصيم', totalKg: 60, origin: 'form', byName: fx.u.turki.displayNameAr });
    expect(direct.body.number).toMatch(/^WGT-\d{4}-\d{5}$/);
    // A second pickup on the same initiative adds to it.
    const more = await api(fx.t.turki).post('/sustainability/receipts', { sourceType: 'initiative', sourceId: ini.id, receivedAt: day(1), lines: [{ materialCode: 'clothes', weightKg: 30 }] });
    expect(more.status).toBe(201);
    const seen = await api(fx.t.sara).get(`/sustainability/initiatives/${ini.id}`);
    expect(seen.body).toMatchObject({ receivedKg: 130 });
    expect(seen.body.receipts).toHaveLength(2);
    expect((await api(fx.t.sara).get(`/sustainability/entities/${fx.school}`)).body.counts).toMatchObject({ receipts: 1, receivedKg: 60 });
    expect((await api(fx.t.sara).get(`/files/${photo}/url`)).status).toBe(200);
    expect((await api(fx.t.omar).get(`/files/${photo}/url`)).status).toBeGreaterThanOrEqual(403);
    // Validation.
    for (const bad of [{ entityId: undefined }, { lines: [] }, { lines: [{ materialCode: 'gold', weightKg: 1 }] }, { lines: [{ materialCode: 'paper', weightKg: 0 }] }, { receivedAt: '2999-01-01' }, { lines: [{ materialCode: 'paper', weightKg: 1 }, { materialCode: 'paper', weightKg: 2 }] }])
      expect((await api(fx.t.turki).post('/sustainability/receipts', { sourceType: 'entity', entityId: fx.school, receivedAt: day(1), lines: [{ materialCode: 'paper', weightKg: 5 }], ...bad })).status, JSON.stringify(bad)).toBe(400);
    // The daily report: Sustainability, Operations and the executive read it; totals by material.
    const daily = await api(fx.t.sara).get(`/sustainability/receipts?from=${day(1)}&to=${day(1)}`);
    expect(daily.body).toMatchObject({ total: 3, totalKg: 190, can: { add: false, correct: false } });
    expect(daily.body.byMaterial).toEqual([{ materialCode: 'clothes', materialName: 'ملابس', kg: 130 }, { materialCode: 'paper', materialName: 'ورق', kg: 60 }]);
    expect((await api(fx.t.turki).get('/sustainability/receipts')).body.can).toEqual({ add: true, correct: false });
    expect((await api(fx.t.ceo).get('/sustainability/receipts')).status).toBe(200);
    expect((await api(fx.t.omar).get('/sustainability/receipts')).status).toBe(403);
    expect((await api(fx.t.sara).get('/sustainability/receipts?materialCode=paper')).body).toMatchObject({ total: 1, totalKg: 60 });
    expect(await AuditLog.exists({ resource: 'sustainability.receipts', action: 'create' })).toBeTruthy();
    expect(await OutboxEvent.countDocuments({ type: 'sustainability.receipt.recorded' })).toBe(3);
  });

  it('a correction never edits a row: the Operations manager adds a new one with a reason; totals follow the latest', async () => {
    const fx = await setup();
    const ini = await doneInitiative(fx, [{ materialCode: 'clothes', weightKg: 100 }]);
    const row = (await api(fx.t.sara).get(`/sustainability/initiatives/${ini.id}`)).body.receipts[0];
    const fix = { receivedAt: day(1), lines: [{ materialCode: 'clothes', weightKg: 90 }], reason: 'خطأ في قراءة الميزان' };
    for (const token of [fx.t.turki, fx.t.sara, fx.t.reem]) expect((await api(token).post(`/sustainability/receipts/${row._id}/correct`, fix)).status).toBe(403);
    expect((await api(fx.t.majed).post(`/sustainability/receipts/${row._id}/correct`, { ...fix, reason: '' })).status).toBe(400);
    const fixed = await api(fx.t.majed).post(`/sustainability/receipts/${row._id}/correct`, fix);
    expect(fixed.status, JSON.stringify(fixed.body)).toBe(201);
    expect(fixed.body).toMatchObject({ totalKg: 90, correctionOf: row._id, correctionReason: 'خطأ في قراءة الميزان' });
    const old = await SusReceipt.findById(row._id).lean();
    expect(old).toMatchObject({ totalKg: 100 });
    expect(String(old!.supersededById)).toBe(fixed.body._id);
    expect((await api(fx.t.majed).post(`/sustainability/receipts/${row._id}/correct`, fix)).status).toBe(409);
    const seen = (await api(fx.t.sara).get(`/sustainability/initiatives/${ini.id}`)).body;
    expect(seen.receivedKg).toBe(90);
    expect(seen.receipts.map((r: { corrected: boolean }) => r.corrected)).toEqual([false, true]);
    expect((await api(fx.t.sara).get('/sustainability/receipts')).body).toMatchObject({ total: 1, totalKg: 90 });
    expect((await api(fx.t.sara).get('/sustainability/receipts?includeCorrected=true')).body).toMatchObject({ total: 2, totalKg: 90 });
    expect(await SusReceipt.countDocuments({})).toBe(2);
  });
});

describe('Sustainability SU2 — which records the weights form offers (owner walk 2026-12-01)', () => {
  it('only scheduled, in-progress and finished records are offered and accepted; new, under review, postponed, rejected and cancelled are not', async () => {
    const fx = await setup();
    const act = (token: string, kind: string, id: string, body: Record<string, unknown>) => api(token).post(`/sustainability/${kind}/${id}/actions`, body);
    const at = `${day(1)}T07:00:00.000Z`;
    const make = async (name: string) => (await api(fx.t.sara).post('/sustainability/initiatives', { nameAr: name, entityId: fx.charity, contact: { name: 'مسؤول تجريبي', mobile: '0500000001' }, location: 'مقر الجهة', region: 'الرياض', materialCodes: ['clothes'], visitDate: day(1) })).body._id as string;
    const ids = { fresh: await make('جديدة'), review: await make('قيد المراجعة'), scheduled: await make('مجدولة'), running: await make('قيد التنفيذ'), postponed: await make('مؤجلة'), rejected: await make('مرفوضة'), cancelled: await make('ملغاة') };
    await act(fx.t.turki, 'initiatives', ids.review, { action: 'ops_review' });
    await act(fx.t.turki, 'initiatives', ids.scheduled, { action: 'ops_schedule', scheduledAt: at });
    await act(fx.t.turki, 'initiatives', ids.running, { action: 'ops_schedule', scheduledAt: at });
    await act(fx.t.turki, 'initiatives', ids.running, { action: 'ops_start' });
    await act(fx.t.turki, 'initiatives', ids.postponed, { action: 'ops_schedule', scheduledAt: at });
    await act(fx.t.turki, 'initiatives', ids.postponed, { action: 'ops_postpone', reason: 'تعطل السيارة' });
    await act(fx.t.turki, 'initiatives', ids.rejected, { action: 'ops_reject', reason: 'خارج النطاق' });
    await act(fx.t.sara, 'initiatives', ids.cancelled, { action: 'cancel', reason: 'اعتذرت الجهة' });
    const done = await doneInitiative(fx, [{ materialCode: 'clothes', weightKg: 10 }], fx.charity, day(1), 'منجزة');
    // Destruction requests follow the same rule.
    const destruction = async () => (await api(fx.t.sara).post('/sustainability/destruction', { entityId: fx.school, contact: { name: 'مسؤول تجريبي', mobile: '0500000001' }, materialCodes: ['paper'], estimatedQuantityKg: 50, location: 'مستودع', region: 'القصيم', requestedPickupDate: day(1) })).body._id as string;
    const dRejected = await destruction();
    const dScheduled = await destruction();
    await act(fx.t.turki, 'destruction', dRejected, { action: 'ops_reject', reason: 'كمية غير مناسبة' });
    await act(fx.t.turki, 'destruction', dScheduled, { action: 'ops_schedule', scheduledAt: at });
    const sources = (await api(fx.t.turki).get('/sustainability/receipts/sources')).body;
    expect(sources.initiatives.map((i: { _id: string }) => i._id).sort()).toEqual([ids.scheduled, ids.running, done.id].sort());
    expect(sources.destruction.map((d: { _id: string }) => d._id)).toEqual([dScheduled]);
    // The API refuses what the picker hides, and accepts what it shows.
    const receive = (sourceType: string, sourceId: string) => api(fx.t.turki).post('/sustainability/receipts', { sourceType, sourceId, receivedAt: day(1), lines: [{ materialCode: sourceType === 'initiative' ? 'clothes' : 'paper', weightKg: 5 }] });
    for (const id of [ids.fresh, ids.review, ids.postponed, ids.rejected, ids.cancelled]) expect((await receive('initiative', id)).status, id).toBe(400);
    expect((await receive('destruction', dRejected)).status).toBe(400);
    for (const id of [ids.scheduled, ids.running, done.id]) expect((await receive('initiative', id)).status, id).toBe(201);
    expect((await receive('destruction', dScheduled)).status).toBe(201);
    expect(await SusReceipt.countDocuments({})).toBe(5);
  });
});

describe('Sustainability SU2 — totals, impact factors and reports [SUS §11]', () => {
  it('weights add up automatically by material, entity, initiative, region, day, month and year, with a date filter', async () => {
    const fx = await setup();
    // Two different days are needed, and a receipt cannot be dated in the future: use last month, which is always past
    // (on the first day of a month «the 2nd» has not come yet).
    const [py, pm] = period.split('-').map(Number);
    const prev = pm === 1 ? `${py - 1}-12` : `${py}-${String(pm - 1).padStart(2, '0')}`;
    const day = (d: number) => `${prev}-${String(d).padStart(2, '0')}`;
    const a = await doneInitiative(fx, [{ materialCode: 'clothes', weightKg: 1500 }, { materialCode: 'paper', weightKg: 200 }], fx.charity, day(1), 'مبادرة أ');
    await doneInitiative(fx, [{ materialCode: 'clothes', weightKg: 500 }], fx.school, day(2), 'مبادرة ب');
    await api(fx.t.turki).post('/sustainability/receipts', { sourceType: 'entity', entityId: fx.school, receivedAt: day(2), lines: [{ materialCode: 'paper', weightKg: 300 }] });
    const sum = (q: string) => api(fx.t.sara).get(`/sustainability/weights/summary?${q}`);
    const byMaterial = await sum('groupBy=material');
    expect(byMaterial.body).toMatchObject({ totalKg: 2500, receipts: 3 });
    expect(byMaterial.body.items.map((i: { label: string; kg: number }) => [i.label, i.kg])).toEqual([['ملابس', 2000], ['ورق', 500]]);
    expect((await sum('groupBy=entity')).body.items.map((i: { label: string; kg: number }) => [i.label, i.kg])).toEqual([['جمعية تجريبية أ', 1700], ['جهة تجريبية ب', 800]]);
    const byInitiative = (await sum('groupBy=initiative')).body.items;
    expect(byInitiative.map((i: { label: string; kg: number }) => [i.label, i.kg])).toEqual([[`${a.number} — مبادرة أ`, 1700], [expect.stringContaining('مبادرة ب'), 500], ['استلام مباشر من الجهات', 300]]);
    expect((await sum('groupBy=region')).body.items.map((i: { label: string; kg: number }) => [i.label, i.kg])).toEqual([['الرياض', 2200], ['القصيم', 300]]);
    expect((await sum('groupBy=day')).body.items.map((i: { key: string; kg: number }) => [i.key, i.kg])).toEqual([[day(1), 1700], [day(2), 800]]);
    expect((await sum('groupBy=month')).body.items).toEqual([expect.objectContaining({ key: prev, kg: 2500 })]);
    expect((await sum('groupBy=year')).body.items[0]).toMatchObject({ key: prev.slice(0, 4), kg: 2500 });
    expect((await sum(`groupBy=material&from=${day(2)}&to=${day(2)}`)).body.totalKg).toBe(800);
    expect((await sum('groupBy=entity&materialCode=paper')).body).toMatchObject({ totalKg: 500 });
    expect((await api(fx.t.omar).get('/sustainability/weights/summary')).status).toBe(403);
    expect((await api(fx.t.turki).get('/sustainability/weights/summary')).status).toBe(200);
  });

  it('no factor is seeded; the manager sets one with source, methodology, unit and date; the example of §11; a change is a new version and past months keep their figure', async () => {
    const fx = await setup();
    await doneInitiative(fx, [{ materialCode: 'clothes', weightKg: 1500 }, { materialCode: 'paper', weightKg: 200 }]);
    // Nothing invented: three indicators without units, no factor, no figure.
    expect(await SusImpactFactor.countDocuments({})).toBe(0);
    const setup0 = await api(fx.t.reem).get('/sustainability/impact');
    expect(setup0.body.indicators).toEqual([{ code: 'co2e_avoided', nameAr: 'الانبعاثات المتجنبة', unit: '', active: true }, { code: 'water_saved', nameAr: 'المياه الموفرة', unit: '', active: true }, { code: 'energy_saved', nameAr: 'الطاقة الموفرة', unit: '', active: true }]);
    expect(setup0.body.factors.every((f: { current: unknown }) => f.current === null)).toBe(true);
    const before = await api(fx.t.sara).get(`/sustainability/impact/summary?from=${period}&to=${period}`);
    expect(before.body.totals.every((x: { value: unknown }) => x.value === null)).toBe(true);
    expect(before.body.months[0].materials[0].impact[0]).toEqual({ indicatorCode: 'co2e_avoided', value: null, factor: null });
    // Who edits: the authorized role only; every documentation field is required.
    for (const token of [fx.t.sara, fx.t.turki, fx.t.ceo, fx.t.fahad]) expect((await api(token).post('/sustainability/impact/factors', factor())).status).toBe(403);
    for (const bad of [{ source: '' }, { methodology: '' }, { unit: '' }, { value: 0 }, { effectiveFrom: '' }, { materialCode: 'gold' }, { indicatorCode: 'nothing' }])
      expect((await api(fx.t.reem).post('/sustainability/impact/factors', factor(bad))).status, JSON.stringify(bad)).toBe(400);
    const set = await api(fx.t.reem).post('/sustainability/impact/factors', factor());
    expect(set.status, JSON.stringify(set.body)).toBe(201);
    expect(set.body).toMatchObject({ version: 1, value: 800, unit: 'وحدة اختبار', byName: fx.u.reem.displayNameAr });
    // «إجمالي الملابس المستلمة خلال الشهر بالطن × معامل الأثر المعتمد (مثلاً 800) = قيمة مؤشر الأثر»: 1.5 طن × 800 = 1200.
    const after = await api(fx.t.sara).get(`/sustainability/impact/summary?from=${period}&to=${period}`);
    const clothes = after.body.months[0].materials.find((m: { materialCode: string }) => m.materialCode === 'clothes');
    expect(clothes.kg).toBe(1500);
    expect(clothes.impact[0]).toMatchObject({ indicatorCode: 'co2e_avoided', value: 1200, factor: { value: 800, unit: 'وحدة اختبار', source: 'مصدر اختباري', methodology: 'منهجية اختبارية' } });
    expect(after.body.totals[0]).toMatchObject({ indicatorCode: 'co2e_avoided', unit: 'وحدة اختبار', value: 1200, missingMaterials: ['ورق'] });
    // One unit per indicator; a change needs a reason and is a new version.
    expect((await api(fx.t.reem).post('/sustainability/impact/factors', factor({ materialCode: 'paper', unit: 'وحدة أخرى' }))).status).toBe(400);
    expect((await api(fx.t.reem).post('/sustainability/impact/factors', factor({ value: 900 }))).status).toBe(400);
    // Dated next month: this month keeps 800.
    const [y, m] = period.split('-').map(Number);
    const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    const changed = await api(fx.t.reem).post('/sustainability/impact/factors', factor({ value: 900, effectiveFrom: next, reason: 'تحديث المنهجية' }));
    expect(changed.body).toMatchObject({ version: 2, previousValue: 800, reason: 'تحديث المنهجية' });
    expect((await api(fx.t.sara).get(`/sustainability/impact/summary?from=${period}&to=${period}`)).body.totals[0].value).toBe(1200);
    const cell = (await api(fx.t.reem).get('/sustainability/impact')).body.factors.find((f: { materialCode: string; indicatorCode: string }) => f.materialCode === 'clothes' && f.indicatorCode === 'co2e_avoided');
    expect(cell.current.value).toBe(800);
    expect(cell.history.map((h: { version: number; value: number }) => [h.version, h.value])).toEqual([[2, 900], [1, 800]]);
    expect(await SusImpactFactor.countDocuments({})).toBe(2);
    // The indicator took the unit of its first factor and cannot change it under the factors.
    expect((await api(fx.t.reem).post('/sustainability/impact/indicators', { code: 'co2e_avoided', nameAr: 'الانبعاثات المتجنبة', unit: 'غير' })).status).toBe(400);
    expect((await api(fx.t.reem).post('/sustainability/impact/indicators', { code: 'landfill_space', nameAr: 'مساحة المردم الموفرة', unit: 'م٣' })).body.items).toHaveLength(4);
    expect((await api(fx.t.sara).post('/sustainability/impact/indicators', { code: 'x_y', nameAr: 'مؤشر' })).status).toBe(403);
    expect(await AuditLog.countDocuments({ resource: 'sustainability.impact' })).toBeGreaterThanOrEqual(3);
  });

  it('reports on the export builder: daily, monthly, yearly, impact, initiatives; Excel and a printable page; only the manager and the executive export', async () => {
    const fx = await setup();
    const a = await doneInitiative(fx, [{ materialCode: 'clothes', weightKg: 1500 }, { materialCode: 'paper', weightKg: 200 }]);
    await api(fx.t.reem).post('/sustainability/impact/factors', factor());
    const run = (token: string, resource: string, fields: string[], filters: Record<string, unknown> = {}, format = 'preview') => api(token).post('/export', { resource, fields, filters, format, limit: 1000 });
    const resources = (await api(fx.t.reem).get('/export/resources')).body.items.map((r: { resource: string }) => r.resource);
    for (const r of ['sustainability.report.receipts_daily', 'sustainability.report.weights_monthly', 'sustainability.report.weights_yearly', 'sustainability.report.impact', 'sustainability.report.initiatives', 'sustainability.report.destruction', 'sustainability.report.certificates']) expect(resources, r).toContain(r);
    const daily = await run(fx.t.reem, 'sustainability.report.receipts_daily', ['receivedOn', 'sourceNumber', 'entityName', 'materialName', 'weightKg'], { from: day(1), to: day(1) });
    expect(daily.status, JSON.stringify(daily.body)).toBe(200);
    expect(daily.body.header).toEqual(['تاريخ الاستلام', 'رقم المبادرة / الطلب', 'الجهة', 'نوع المادة', 'الوزن (كجم)']);
    expect(daily.body.rows).toEqual([[day(1), a.number, 'جمعية تجريبية أ', 'ملابس', 1500], [day(1), a.number, 'جمعية تجريبية أ', 'ورق', 200]]);
    const monthly = await run(fx.t.ceo, 'sustainability.report.weights_monthly', ['period', 'materialName', 'kg', 'tons'], { year: Number(period.slice(0, 4)) });
    expect(monthly.body.rows).toEqual([[period, 'ملابس', 1500, 1.5], [period, 'ورق', 200, 0.2]]);
    expect((await run(fx.t.reem, 'sustainability.report.weights_yearly', ['period', 'materialName', 'tons'])).body.rows[0]).toEqual([period.slice(0, 4), 'ملابس', 1.5]);
    const impact = await run(fx.t.reem, 'sustainability.report.impact', ['period', 'materialName', 'indicator', 'factor', 'value', 'unit', 'source'], { from: day(1), to: day(1), materialCode: 'clothes' });
    expect(impact.body.rows[0]).toEqual([period, 'ملابس', 'الانبعاثات المتجنبة', 800, 1200, 'وحدة اختبار', 'مصدر اختباري']);
    expect(impact.body.rows[1][3]).toBe('لم يُعتمد معامل الأثر');
    expect((await run(fx.t.reem, 'sustainability.report.initiatives', ['number', 'entityName', 'receivedKg', 'stateAr'])).body.rows).toEqual([[a.number, 'جمعية تجريبية أ', 1700, 'تم الإنجاز بنجاح']]);
    const xlsx = await run(fx.t.reem, 'sustainability.report.weights_monthly', ['period', 'materialName', 'kg'], {}, 'xlsx');
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    const pdf = await run(fx.t.reem, 'sustainability.report.weights_monthly', ['period', 'materialName', 'kg'], {}, 'pdf');
    expect(pdf.status).toBe(200);
    expect(pdf.text).toContain('إجمالي الكميات حسب نوع المادة والشهر');
    for (const token of [fx.t.sara, fx.t.turki, fx.t.omar]) expect((await run(token, 'sustainability.report.weights_monthly', ['period'])).status).toBe(403);
    expect(await AuditLog.exists({ resource: 'sustainability.reports', action: 'export' })).toBeTruthy();
  });
});

describe('Sustainability SU2 — KPIs and dashboard [SUS §3, §14]', () => {
  it('tons diverted and CO₂e avoided are computed; targets are versions; card value = report total; status and pace', async () => {
    const fx = await setup();
    await doneInitiative(fx, [{ materialCode: 'clothes', weightKg: 1500 }, { materialCode: 'paper', weightKg: 500 }]);
    const dash0 = await api(fx.t.sara).get('/sustainability/dashboard');
    expect(dash0.status, JSON.stringify(dash0.body)).toBe(200);
    expect(dash0.body.cards.map((c: { nameAr: string }) => c.nameAr)).toEqual(['المواد المحولة عن المرادم (طن)', 'الانبعاثات المتجنبة (طن CO₂e)', 'عدد الشراكات الفعالة', 'قيمة المنح والدعم المستقطب', 'عدد المستفيدين من برامج التوعية', 'إيرادات المبادرات', 'التوعية والمبادرات', 'الفعاليات المجتمعية', 'الشراكات المجتمعية']);
    const [tons0, co20] = dash0.body.cards;
    expect(tons0).toMatchObject({ code: 'sus.tons_diverted', periodAr: 'شهري', period, actual: 2, unit: 'طن', target: null, status: 'no_target', note: 'من المبادرات والجهات' });
    expect(co20).toMatchObject({ code: 'sus.co2e_avoided', periodAr: 'ربع سنوي', actual: null, status: 'no_data', note: 'لم يُعتمد معامل الأثر' });
    // Card value = the total of the list behind it.
    // The month's own first and last days: «-31» does not exist in a 30-day month and is refused [SUS §10].
    const days = periodDays(period);
    const report = await api(fx.t.sara).get(`/sustainability/weights/summary?groupBy=material&from=${days.from}&to=${days.to}`);
    expect(report.status, JSON.stringify(report.body)).toBe(200);
    expect(report.body.totalKg / 1000).toBe(tons0.actual);
    expect(dash0.body).toMatchObject({ yearTotalKg: 2000, initiatives: { done: 1 } });
    // Targets «حسب الخطة»: the manager only; the period matches the KPI; an edit is a new version with a reason.
    expect(await Target.countDocuments({ departmentCode: 'sustainability' })).toBe(0);
    expect((await api(fx.t.sara).post('/sustainability/targets', { kpiCode: 'sus.tons_diverted', period, value: 4 })).status).toBe(403);
    expect((await api(fx.t.ceo).post('/sustainability/targets', { kpiCode: 'sus.tons_diverted', period, value: 4 })).status).toBe(403);
    expect((await api(fx.t.reem).post('/sustainability/targets', { kpiCode: 'sus.tons_diverted', period: period.slice(0, 4), value: 4 })).status).toBe(400);
    expect((await api(fx.t.reem).post('/sustainability/targets', { kpiCode: 'sus.co2e_avoided', period, value: 4 })).status).toBe(400);
    expect((await api(fx.t.reem).post('/sustainability/targets', { kpiCode: 'sus.tons_diverted', period, value: 4 })).body.version).toBe(1);
    expect((await api(fx.t.reem).post('/sustainability/targets', { kpiCode: 'sus.tons_diverted', period, value: 5 })).status).toBe(400);
    expect((await api(fx.t.reem).post('/sustainability/targets', { kpiCode: 'sus.tons_diverted', period, value: 5, reason: 'تعديل الخطة' })).body.version).toBe(2);
    const targets = (await api(fx.t.sara).get('/sustainability/targets')).body.items;
    expect(targets.map((x: { value: number; previousValue: number | null; current: boolean; reason: string }) => [x.value, x.previousValue, x.current, x.reason])).toEqual([[5, 4, true, 'تعديل الخطة'], [4, null, false, '']]);
    // While the month is open and the target is not met: «قيد التنفيذ»; after the month: «أقل من المستهدف».
    const [open] = await kpiCards(period, new Date(`${period}-15T12:00:00+03:00`));
    expect(open).toMatchObject({ actual: 2, target: 5, achievementBp: 4000, remaining: 3, status: 'in_progress', pace: 'behind' });
    const [closed] = await kpiCards(period, new Date(Date.now() + 40 * 86_400_000));
    expect(closed.status).toBe('below');
    await api(fx.t.reem).post('/sustainability/targets', { kpiCode: 'sus.tons_diverted', period, value: 2, reason: 'تصحيح' });
    expect((await kpiCards(period))[0].status).toBe('achieved');
    // CO₂e once a factor exists: the quarter's tons × the factor, in the factor's unit; paper has none and is named.
    await api(fx.t.reem).post('/sustainability/impact/factors', factor());
    const co2 = (await api(fx.t.ceo).get('/sustainability/dashboard')).body.cards[1];
    expect(co2).toMatchObject({ actual: 1200, unit: 'وحدة اختبار', note: 'بلا معامل: ورق' });
    expect(kpiPeriodOf('quarter', '2026-11')).toBe('2026-Q4');
    expect(kpiPeriodMonths('2026-Q4')).toEqual({ from: '2026-10', to: '2026-12' });
    expect(kpiPeriodMonths('2026')).toEqual({ from: '2026-01', to: '2026-12' });
    expect((await api(fx.t.omar).get('/sustainability/dashboard')).status).toBe(403);
    expect((await api(fx.t.turki).get('/sustainability/dashboard')).status).toBe(403);
  });
});

describe('Sustainability SU2 — certificates [SUS §6.2; DECISIONS §26 Q3]', () => {
  it('without a configured criterion the manager issues by hand and the log says so; with one, the weight must reach it; one certificate per initiative; send log', async () => {
    const fx = await setup();
    const small = await doneInitiative(fx, [{ materialCode: 'clothes', weightKg: 80 }], fx.charity, day(1), 'مبادرة صغيرة');
    const big = await doneInitiative(fx, [{ materialCode: 'clothes', weightKg: 150 }, { materialCode: 'paper', weightKg: 70 }], fx.school, day(1), 'مبادرة كبيرة');
    const open = (await api(fx.t.sara).post('/sustainability/initiatives', { nameAr: 'مبادرة مفتوحة', entityId: fx.charity, contact: { name: 'مسؤول', mobile: '0500000001' }, location: 'مقر', region: 'الرياض', materialCodes: ['clothes'], visitDate: day(1) })).body._id;
    // The setting is empty and cannot exceed 200.
    const list0 = await api(fx.t.sara).get('/sustainability/certificates');
    expect(list0.body).toMatchObject({ criterionKg: null, can: { issue: false } });
    expect(list0.body.candidates.map((c: { number: string; meets: unknown }) => [c.number, c.meets]).sort()).toEqual([[small.number, null], [big.number, null]].sort());
    await expect(setSetting('sustainability.certificateMinWeightKg', 250, SYSTEM_ACTOR)).rejects.toThrow();
    // Who issues: the manager only; only for a finished initiative.
    for (const token of [fx.t.sara, fx.t.turki, fx.t.ceo, fx.t.fahad]) expect((await api(token).post('/sustainability/certificates', { initiativeId: big.id })).status).toBe(403);
    expect((await api(fx.t.reem).post('/sustainability/certificates', { initiativeId: open })).status).toBe(400);
    const cert = await api(fx.t.reem).post('/sustainability/certificates', { initiativeId: big.id });
    expect(cert.status, JSON.stringify(cert.body)).toBe(201);
    expect(cert.body).toMatchObject({ entityName: 'جهة تجريبية ب', initiativeNumber: big.number, weightKg: 220, criterionKg: null, issuedByName: fx.u.reem.displayNameAr, sendLog: [] });
    expect(cert.body.number).toMatch(/^CRT-\d{4}-\d{5}$/);
    expect(cert.body.lines).toEqual([{ materialCode: 'clothes', materialName: 'ملابس', weightKg: 150 }, { materialCode: 'paper', materialName: 'ورق', weightKg: 70 }]);
    expect((await api(fx.t.reem).post('/sustainability/certificates', { initiativeId: big.id })).status).toBe(409);
    const page = (await api(fx.t.sara).get(`/sustainability/initiatives/${big.id}`)).body;
    expect(page.certificate).toMatchObject({ number: cert.body.number });
    expect(page.log.at(-1)).toMatchObject({ type: 'certificate_issued', note: expect.stringContaining('لم يُحدد شرط الوزن المعتمد') });
    expect(await Notification.exists({ userId: fx.u.sara._id, type: 'sustainability.certificate.issued' })).toBeTruthy();
    // The file opens for the department, not for others.
    expect((await api(fx.t.sara).get(`/files/${cert.body.attachmentId}/url`)).status).toBe(200);
    expect((await api(fx.t.omar).get(`/files/${cert.body.attachmentId}/url`)).status).toBeGreaterThanOrEqual(403);
    // Send log.
    expect((await api(fx.t.sara).post(`/sustainability/certificates/${cert.body._id}/sends`, { to: 'مسؤول الجهة' })).status).toBe(403);
    const sent = await api(fx.t.reem).post(`/sustainability/certificates/${cert.body._id}/sends`, { to: 'مسؤول الجهة — بالبريد', note: 'نسخة مطبوعة' });
    expect(sent.body.sendLog).toEqual([expect.objectContaining({ to: 'مسؤول الجهة — بالبريد', byName: fx.u.reem.displayNameAr })]);
    expect(await AuditLog.exists({ resource: 'sustainability.certificates', action: 'send' })).toBeTruthy();
    // Once the owner sets the criterion: 80 kg does not reach 100; 100 would.
    await setSetting('sustainability.certificateMinWeightKg', 100, SYSTEM_ACTOR);
    const list1 = await api(fx.t.reem).get('/sustainability/certificates');
    expect(list1.body).toMatchObject({ criterionKg: 100, can: { issue: true } });
    expect(list1.body.candidates).toEqual([expect.objectContaining({ number: small.number, receivedKg: 80, meets: false })]);
    expect(list1.body.issued).toHaveLength(1);
    expect((await api(fx.t.reem).post('/sustainability/certificates', { initiativeId: small.id })).status).toBe(400);
    await setSetting('sustainability.certificateMinWeightKg', 80, SYSTEM_ACTOR);
    expect((await api(fx.t.reem).post('/sustainability/certificates', { initiativeId: small.id })).body).toMatchObject({ weightKg: 80, criterionKg: 80 });
    expect((await api(fx.t.omar).get('/sustainability/certificates')).status).toBe(403);
  });
});

describe('Sustainability SU2 — initiative revenue, Finance only [SUS §6.2, §13; FIN §12; golden rule 5]', () => {
  it('Finance staff enter, the Finance manager approves — never the one who entered it; Sustainability reads the approved figure and has no write path', async () => {
    const fx = await setup();
    const ini = await doneInitiative(fx, [{ materialCode: 'clothes', weightKg: 400 }]);
    const open = (await api(fx.t.sara).post('/sustainability/initiatives', { nameAr: 'مبادرة مفتوحة', entityId: fx.charity, contact: { name: 'مسؤول', mobile: '0500000001' }, location: 'مقر', region: 'الرياض', materialCodes: ['clothes'], visitDate: day(1) })).body._id;
    const entry = { amountHalalas: 1_200_00, basis: 'بيع الملابس المستلمة وفق قائمة الأسعار المعتمدة', invoiceNumber: 'INV-TEST-1' };
    // No Sustainability role, nor Operations nor the executive, writes revenue.
    for (const token of [fx.t.sara, fx.t.reem, fx.t.turki, fx.t.ceo, fx.t.omar]) {
      expect((await api(token).post(`/sustainability/initiatives/${ini.id}/revenue`, entry)).status).toBe(403);
      expect((await api(token).get('/sustainability/revenue?view=finance')).status).toBe(403);
    }
    expect((await api(fx.t.shahad).post(`/sustainability/initiatives/${open}/revenue`, entry)).status).toBeGreaterThanOrEqual(400);
    expect((await api(fx.t.shahad).post(`/sustainability/initiatives/${ini.id}/revenue`, { ...entry, basis: '' })).status).toBe(400);
    // Finance sees the finished initiative in its queue and opens it.
    const queue = await api(fx.t.shahad).get('/sustainability/revenue?view=finance');
    expect(queue.body.items).toEqual([expect.objectContaining({ number: ini.number, receivedKg: 400, revenue: null, can: { enter: true, decide: false } })]);
    expect((await api(fx.t.shahad).get(`/sustainability/initiatives/${ini.id}`)).status).toBe(200);
    expect((await api(fx.t.shahad).get(`/sustainability/initiatives/${open}`)).status).toBe(404);
    const entered = await api(fx.t.shahad).post(`/sustainability/initiatives/${ini.id}/revenue`, entry);
    expect(entered.status, JSON.stringify(entered.body)).toBe(201);
    expect(entered.body).toMatchObject({ state: 'awaiting_approval', stateAr: 'بانتظار اعتماد المالية', amountHalalas: 1_200_00, enteredByName: fx.u.shahad.displayNameAr });
    expect(await Notification.exists({ userId: fx.u.fahad._id, type: 'sustainability.revenue.awaiting_approval' })).toBeTruthy();
    expect((await api(fx.t.shahad).post(`/sustainability/initiatives/${ini.id}/revenue`, entry)).status).toBe(409);
    // Until it is approved Sustainability sees that an entry waits, not its amount.
    const waiting = (await api(fx.t.sara).get(`/sustainability/initiatives/${ini.id}`)).body.revenue;
    expect(waiting.current).toMatchObject({ state: 'awaiting_approval', amountHalalas: null, basis: null });
    expect(waiting.entries).toEqual([]);
    // Staff cannot approve; a rejection needs a reason; the entry stays and a new one is entered.
    expect((await api(fx.t.shahad).post(`/sustainability/revenue/${entered.body._id}/decision`, { decision: 'approve' })).status).toBe(403);
    expect((await api(fx.t.reem).post(`/sustainability/revenue/${entered.body._id}/decision`, { decision: 'approve' })).status).toBe(403);
    expect((await api(fx.t.fahad).post(`/sustainability/revenue/${entered.body._id}/decision`, { decision: 'reject' })).status).toBe(400);
    expect((await api(fx.t.fahad).post(`/sustainability/revenue/${entered.body._id}/decision`, { decision: 'reject', reason: 'المبلغ لا يطابق الفاتورة' })).body).toMatchObject({ state: 'rejected', rejectionReason: 'المبلغ لا يطابق الفاتورة' });
    // FIN §12: `both` holds the two Finance roles — what he enters, he cannot approve.
    const second = await api(fx.t.both).post(`/sustainability/initiatives/${ini.id}/revenue`, { ...entry, amountHalalas: 1_150_00 });
    expect(second.status).toBe(201);
    expect((await api(fx.t.both).post(`/sustainability/revenue/${second.body._id}/decision`, { decision: 'approve' })).status).toBe(403);
    const approved = await api(fx.t.fahad).post(`/sustainability/revenue/${second.body._id}/decision`, { decision: 'approve' });
    expect(approved.body).toMatchObject({ state: 'approved', stateAr: 'معتمد', decidedByName: fx.u.fahad.displayNameAr, amountHalalas: 1_150_00 });
    expect((await api(fx.t.fahad).post(`/sustainability/revenue/${second.body._id}/decision`, { decision: 'reject', reason: 'x' })).status).toBe(400);
    expect((await api(fx.t.shahad).post(`/sustainability/initiatives/${ini.id}/revenue`, entry)).status).toBe(409);
    // §6.2.5: the revenue shows to Sustainability on the initiative, read-only, and in its list.
    const page = (await api(fx.t.sara).get(`/sustainability/initiatives/${ini.id}`)).body;
    expect(page.revenue.current).toMatchObject({ state: 'approved', amountHalalas: 1_150_00, basis: entry.basis, invoiceNumber: 'INV-TEST-1', rejectionReason: null });
    const list = await api(fx.t.reem).get('/sustainability/revenue');
    expect(list.body).toMatchObject({ totalApprovedHalalas: 1_150_00, awaiting: 0, finance: false });
    expect(list.body.items[0].can).toEqual({ enter: false, decide: false });
    for (const who of [fx.u.sara, fx.u.reem]) expect(await Notification.exists({ userId: who._id, type: 'sustainability.revenue.approved' })).toBeTruthy();
    expect(await SusRevenue.countDocuments({})).toBe(2);
    expect(await AuditLog.countDocuments({ resource: 'sustainability.revenue', sensitive: true })).toBe(4);
    expect(await OutboxEvent.exists({ type: 'sustainability.revenue.approved' })).toBeTruthy();
  });
});
