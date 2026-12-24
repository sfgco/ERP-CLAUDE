import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { containerFigures, serviceFigures, type PrcImportPreview } from '@eayni/shared';
import { makeUser, loginAs } from '../../test/helpers';
import { prcApi, prcSetup } from '../../test/prcFixtures';
import { AuditLog } from '../../core/audit/model';
import { Department } from '../../core/org/model';
import { Notification } from '../../core/notifications/model';
import { Outbox } from '../../core/outbox/model';
import { processOutbox } from '../../core/outbox/service';
import { registerProcurementSubscribers } from './index';
import { parseCsv, parseGrids, readGrids, toHalalas } from './prices.file';
import { PrcPriceEntry, PrcPriceItem } from './prices.model';
import { notifyReview } from './prices.service';
import { packZip } from './prices.xlsx';

/**
 * «قائمة أسعار الحاويات والتوصيل» [DECISIONS §51]. Every price here is invented: the owner's costs are not in the
 * repository's tests.
 */
type Api = ReturnType<typeof prcApi>;
let as: Record<
  | 'nasser'
  | 'talal'
  | 'shahad'
  | 'aziz'
  | 'ceo'
  | 'admin'
  | 'khalid'
  | 'desk'
  | 'omar'
  | 'reem'
  | 'sultan'
  | 'hind',
  Api
>;
let ids: Record<string, string>;
beforeEach(async () => {
  const s = await prcSetup();
  const ops = await Department.findOne({ code: 'ops' }).lean();
  // «موظف التشغيل» is granted by the system admin (DECISIONS §28 Q11).
  await makeUser(
    'desk@eayni.local',
    [{ role: 'employee' }, { role: 'ops_staff', departmentId: String(ops!._id) }],
    { departmentId: ops!._id },
  );
  const t = { ...s.t, desk: await loginAs('desk@eayni.local') } as Record<string, string>;
  as = Object.fromEntries(
    [
      'nasser',
      'talal',
      'shahad',
      'aziz',
      'ceo',
      'admin',
      'khalid',
      'desk',
      'omar',
      'reem',
      'sultan',
      'hind',
    ].map((k) => [k, prcApi(t[k]!)]),
  ) as typeof as;
  ids = Object.fromEntries(Object.entries(s.u).map(([k, u]) => [k, String(u._id)]));
});

const box = {
  kind: 'container',
  placement: 'outdoor',
  productCode: 'T-100',
  nameAr: 'حاوية تجريبية',
  priceHalalas: 1_000_00,
};
const route = {
  kind: 'delivery',
  vehicleType: 'دينا',
  fromPlace: 'الرياض',
  toPlace: 'القصيم',
  priceHalalas: 300_00,
};
const crane = { kind: 'crane', city: 'الرياض', priceHalalas: 120_00 };
async function add(
  body: object,
  api: Api = as.nasser,
): Promise<{ _id: string; internalNumber: string } & Record<string, unknown>> {
  const res = await api.post('/procurement/prices/items', body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}
const inDays = (n: number) => new Date(Date.now() + 3 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);

describe('the calculation: price + markup, VAT, price with VAT [DECISIONS §51]', () => {
  it('works in whole halalas, half up, and the total is always the sum of its two parts', () => {
    expect(containerFigures(1_000_00, 35)).toEqual({
      netHalalas: 1_350_00,
      vatHalalas: 202_50,
      totalHalalas: 1_552_50,
    });
    // 101.75 × 1.35 = 137.3625 → 137.36; 15% = 20.604 → 20.60
    expect(containerFigures(101_75, 35)).toEqual({
      netHalalas: 137_36,
      vatHalalas: 20_60,
      totalHalalas: 157_96,
    });
    expect(containerFigures(1_000_00, 32.5).netHalalas).toBe(1_325_00);
    expect(containerFigures(1_000_00, 0).netHalalas).toBe(1_000_00);
    for (const cost of [1, 99, 12_345, 987_654_321]) {
      const f = containerFigures(cost, 35);
      expect(f.totalHalalas).toBe(f.netHalalas + f.vatHalalas);
      expect(Number.isInteger(f.netHalalas) && Number.isInteger(f.vatHalalas)).toBe(true);
      expect(f.netHalalas).toBeGreaterThanOrEqual(cost);
    }
  });
  it('a delivery rate is before VAT, or with it when the setting says so', () => {
    expect(serviceFigures(300_00, false)).toEqual({
      netHalalas: 300_00,
      vatHalalas: 45_00,
      totalHalalas: 345_00,
    });
    expect(serviceFigures(345_00, true)).toEqual({
      netHalalas: 300_00,
      vatHalalas: 45_00,
      totalHalalas: 345_00,
    });
    const odd = serviceFigures(100_01, true);
    expect(odd.netHalalas + odd.vatHalalas).toBe(100_01);
  });
});

describe('who may read and who may write [DECISIONS §51: the owner’s notes and provisional rulings]', () => {
  it('Procurement, Finance and the executive read the cost; Operations reads the services only; the others nothing', async () => {
    await add(box);
    await add(route);
    await add(crane);
    for (const who of ['nasser', 'talal', 'shahad', 'aziz', 'ceo'] as const) {
      const res = await as[who].get('/procurement/prices');
      expect(res.status, who).toBe(200);
      expect(res.body.containers[0].costHalalas, who).toBe(1_000_00);
      expect(res.body.containers[0].figures, who).toEqual({
        netHalalas: 1_350_00,
        vatHalalas: 202_50,
        totalHalalas: 1_552_50,
      });
      expect(res.body.rules.markupPercent, who).toBe(35);
      expect(res.body.delivery, who).toHaveLength(1);
      expect(res.body.can.editContainers, who).toBe(who === 'nasser' || who === 'talal');
    }
    for (const who of ['khalid', 'desk'] as const) {
      const res = await as[who].get('/procurement/prices');
      expect(res.status, who).toBe(200);
      expect(res.body.containers, who).toEqual([]);
      expect(res.body.can, who).toMatchObject({
        containers: false,
        services: true,
        cost: false,
        editServices: false,
        review: true,
      });
      expect(res.body.rules, who).not.toHaveProperty('markupPercent');
      expect(res.body.delivery[0], who).toMatchObject({
        priceHalalas: 300_00,
        figures: { netHalalas: 300_00, vatHalalas: 45_00, totalHalalas: 345_00 },
      });
      expect(res.body.cranes, who).toHaveLength(1);
    }
    // The system admin has no price right by default, nor do the field staff or another department's manager.
    for (const who of ['admin', 'omar', 'hind'] as const)
      expect((await as[who].get('/procurement/prices')).status, who).toBe(403);
  });

  it('Sales reads the lowest price and the price with VAT: never the cost, the markup, the coming cost or the log [slice 2]', async () => {
    const item = await add(box);
    await add(crane);
    await as.nasser.post(`/procurement/prices/items/${item._id}/prices`, {
      priceHalalas: 1_200_00,
      validFrom: inDays(3),
    });
    for (const who of ['reem', 'sultan'] as const) {
      const res = await as[who].get('/procurement/prices');
      expect(res.status, who).toBe(200);
      expect(res.body.containers[0].figures, who).toEqual({
        netHalalas: 1_350_00,
        vatHalalas: 202_50,
        totalHalalas: 1_552_50,
      });
      expect(res.body.cranes[0].figures.netHalalas, who).toBe(120_00);
      expect(
        Object.entries(res.body.can)
          .filter(([, v]) => v)
          .map(([k]) => k),
        who,
      ).toEqual(['containers', 'services']);
      const text = JSON.stringify({ ...res.body, delivery: [], cranes: [] });
      for (const secret of ['costHalalas', 'markupPercent', 'scheduled', '100000', '120000'])
        expect(text, secret).not.toContain(secret);
      for (const path of ['log', 'log?kind=crane', 'export', 'reviews'])
        expect((await as[who].get(`/procurement/prices/${path}`)).status, `${who} ${path}`).toBe(403);
      expect((await as[who].post('/procurement/prices/items', route)).status, who).toBe(403);
      expect(
        (await as[who].post(`/procurement/prices/items/${item._id}/prices`, { priceHalalas: 1 })).status,
        who,
      ).toBe(403);
    }
  });

  it('Finance reads the cost and never writes it, even with the edit right added to its role by hand', async () => {
    const item = await add(box);
    const { Role } = await import('../../core/rbac/model');
    const { clearRoleCache } = await import('../../core/rbac/service');
    await Role.updateOne(
      { code: 'finance_staff' },
      {
        $push: {
          grants: { resource: 'procurement.prices', actions: ['view', 'create', 'edit'], scope: 'all' },
        },
      },
    );
    clearRoleCache();
    expect(
      (await as.shahad.post(`/procurement/prices/items/${item._id}/prices`, { priceHalalas: 5_00 })).status,
    ).toBe(403);
    expect((await as.shahad.get('/procurement/prices')).body.can.editContainers).toBe(false);
  });

  it('only Procurement writes; the employee has the same fields, the manager also stops items, saves files and exports', async () => {
    const item = await add(box, as.talal);
    const service = await add(route, as.talal);
    expect(
      (await as.talal.post(`/procurement/prices/items/${item._id}/prices`, { priceHalalas: 1_100_00 }))
        .status,
    ).toBe(201);
    expect(
      (await as.talal.patch(`/procurement/prices/items/${item._id}`, { availabilityNote: 'متوفر حبتان' }))
        .status,
    ).toBe(200);
    expect(
      (await as.talal.post(`/procurement/prices/items/${item._id}/status`, { active: false })).status,
    ).toBe(403);
    expect((await as.talal.get('/procurement/prices/export')).status).toBe(403);
    expect((await as.talal.post('/procurement/prices/import/apply', {})).status).toBe(403);
    expect(
      (await as.talal.put('/procurement/settings/procurement.prices.markupPercent', { value: 40 })).status,
    ).toBe(403);
    for (const who of [
      'shahad',
      'aziz',
      'ceo',
      'khalid',
      'desk',
      'admin',
      'reem',
      'sultan',
      'omar',
    ] as const) {
      // 403 before 400: an empty body never tells a stranger what the fields are.
      expect((await as[who].post('/procurement/prices/items', {})).status, who).toBe(403);
      expect((await as[who].post(`/procurement/prices/items/${service._id}/prices`, {})).status, who).toBe(
        403,
      );
      expect((await as[who].patch(`/procurement/prices/items/${service._id}`, {})).status, who).toBe(403);
      expect((await as[who].post(`/procurement/prices/items/${service._id}/status`, {})).status, who).toBe(
        403,
      );
      expect((await as[who].post('/procurement/prices/import/preview', {})).status, who).toBe(403);
      expect((await as[who].post('/procurement/prices/import/apply', {})).status, who).toBe(403);
    }
    expect(
      (
        await as.nasser.post(`/procurement/prices/items/${item._id}/status`, {
          active: false,
          note: 'توقف المورد',
        })
      ).status,
    ).toBe(200);
    // A stopped item leaves the readers' list and stays, marked, for whoever edits it.
    expect((await as.ceo.get('/procurement/prices')).body.containers).toEqual([]);
    expect((await as.talal.get('/procurement/prices')).body.containers[0].active).toBe(false);
    expect(
      (await as.nasser.post(`/procurement/prices/items/${item._id}/prices`, { priceHalalas: 9_00 })).status,
    ).toBe(409);
  });
});

describe('the items [DECISIONS §51]', () => {
  it('the product code repeats, the internal number never does, and the same item twice is refused', async () => {
    const a = await add({ ...box, nameAr: 'سلتان' });
    const b = await add({ ...box, nameAr: 'سلتان بغطاء' });
    expect(a.internalNumber).toBe('C-0001');
    expect(b.internalNumber).toBe('C-0002');
    expect((await as.nasser.post('/procurement/prices/items', { ...box, nameAr: 'سلتان' })).status).toBe(409);
    // The same name and code on the other list is another item; another spelling of the hamza is not.
    await add({ ...box, nameAr: 'سلتان', placement: 'indoor' });
    await add({ ...box, productCode: '', nameAr: 'أخشاب' });
    expect(
      (await as.nasser.post('/procurement/prices/items', { ...box, productCode: '', nameAr: 'اخشاب' }))
        .status,
    ).toBe(409);
    expect((await as.nasser.patch(`/procurement/prices/items/${b._id}`, { nameAr: 'سلتان' })).status).toBe(
      409,
    );
    await add(route);
    expect((await as.nasser.post('/procurement/prices/items', route)).status).toBe(409);
    await add(crane);
    expect((await as.nasser.post('/procurement/prices/items', crane)).status).toBe(409);
  });

  it('an item may wait for its price: shown without figures until one is entered', async () => {
    const item = await add({ ...box, priceHalalas: undefined });
    expect(item).toMatchObject({ costHalalas: null, figures: null, validFrom: null });
    const priced = await as.nasser.post(`/procurement/prices/items/${item._id}/prices`, {
      priceHalalas: 500_00,
    });
    expect(priced.body.figures.netHalalas).toBe(675_00);
  });

  it('refuses what is not a price or a field of the item, in Arabic', async () => {
    const bad = async (body: object, words: string) => {
      const res = await as.nasser.post('/procurement/prices/items', body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(JSON.stringify(res.body), JSON.stringify(body)).toContain(words);
    };
    await bad({ ...box, priceHalalas: 0 }, 'السعر أكبر من صفر');
    await bad({ ...box, priceHalalas: 10.5 }, 'السعر بهللات كاملة');
    await bad({ ...box, nameAr: ' ' }, 'النوع');
    await bad({ ...box, placement: 'roof' }, 'الخارجية أو الداخلية');
    await bad({ ...route, toPlace: undefined }, 'مدينة الوصول');
    await bad({ kind: 'crane' }, 'المدينة');
    await bad({ kind: 'plane' }, 'نوع الصنف');
    await bad({ ...box, priceHalalas: undefined, validFrom: inDays(2) }, 'أدخل السعر مع تاريخ سريانه');
    await bad({ ...box, validFrom: inDays(-1) }, 'من اليوم فصاعداً');
    const item = await add(box);
    const foreign = await as.nasser.patch(`/procurement/prices/items/${item._id}`, { city: 'جدة' });
    expect(foreign.status).toBe(400);
    expect(
      (await as.nasser.patch(`/procurement/prices/items/${item._id}`, { nameAr: box.nameAr })).status,
    ).toBe(400);
    expect(
      (await as.nasser.patch(`/procurement/prices/items/${'a'.repeat(24)}`, { nameAr: 'اسم آخر' })).status,
    ).toBe(404);
  });
});

describe('the price is an append-only entry with its first day and its writer [SAL §7.1; golden rule 3]', () => {
  it('today replaces, a coming day waits, a past day is refused, the same price is refused', async () => {
    const item = await add(box);
    const path = `/procurement/prices/items/${item._id}/prices`;
    expect(
      (await as.talal.post(path, { priceHalalas: 1_100_00, note: 'عرض المورد الجديد' })).body.costHalalas,
    ).toBe(1_100_00);
    const later = await as.nasser.post(path, { priceHalalas: 1_300_00, validFrom: inDays(5) });
    expect(later.body).toMatchObject({ costHalalas: 1_100_00, scheduled: { priceHalalas: 1_300_00 } });
    expect((await as.nasser.post(path, { priceHalalas: 900_00, validFrom: inDays(-2) })).status).toBe(400);
    expect((await as.nasser.post(path, { priceHalalas: 1_100_00 })).status).toBe(400);
    const { currentPrices } = await import('./prices.service');
    const row = await PrcPriceItem.findById(item._id).lean();
    const at = async (days: number) =>
      (await currentPrices([row!._id], new Date(Date.now() + days * 86_400_000))).get(item._id)?.priceHalalas;
    expect(await at(0)).toBe(1_100_00);
    expect(await at(6)).toBe(1_300_00);
    // Nothing was overwritten, and no route changes or removes an entry.
    expect(await PrcPriceEntry.countDocuments({ itemId: row!._id })).toBe(3);
    const entry = await PrcPriceEntry.findOne({ itemId: row!._id }).lean();
    expect((await as.nasser.del(`${path}/${String(entry!._id)}`)).status).toBe(404);
    expect((await as.nasser.patch(`${path}/${String(entry!._id)}`, { priceHalalas: 1 })).status).toBe(404);
  });

  it('the log shows every change with its writer: prices, details, stops and the markup — and to Operations its own list only', async () => {
    const item = await add(box);
    const service = await add(route);
    await as.talal.post(`/procurement/prices/items/${item._id}/prices`, {
      priceHalalas: 1_100_00,
      note: 'زيادة المورد',
    });
    await as.nasser.patch(`/procurement/prices/items/${item._id}`, { nameAr: 'حاوية تجريبية معدّلة' });
    await as.nasser.put('/procurement/settings/procurement.prices.markupPercent', { value: 40 });
    await as.nasser.put('/procurement/settings/procurement.prices.deliveryIncludesVat', { value: true });
    const log = (await as.aziz.get('/procurement/prices/log')).body;
    expect(log.total).toBe(8);
    const price = log.items.find(
      (x: { log: string; note: string }) => x.log === 'price' && x.note === 'زيادة المورد',
    );
    expect(price).toMatchObject({
      fromHalalas: 1_000_00,
      toHalalas: 1_100_00,
      internalNumber: 'C-0001',
      source: 'manual',
    });
    expect(price.byName).toBeTruthy();
    expect(log.items.find((x: { type?: string }) => x.type === 'updated').changes).toEqual([
      { field: 'nameAr', from: 'حاوية تجريبية', to: 'حاوية تجريبية معدّلة' },
    ]);
    const markup = log.items.find(
      (x: { setting?: string }) => x.setting === 'procurement.prices.markupPercent',
    );
    expect(markup).toMatchObject({ from: 35, to: 40 });
    expect(markup.byName).toBeTruthy();
    const paged = (await as.aziz.get('/procurement/prices/log?limit=3&page=3')).body;
    expect(paged.items).toHaveLength(2);

    const ops = (await as.desk.get('/procurement/prices/log')).body;
    expect(new Set(ops.items.map((x: { kind: string | null }) => x.kind))).toEqual(
      new Set(['delivery', null]),
    );
    expect(JSON.stringify(ops)).not.toContain('markupPercent');
    expect((await as.desk.get('/procurement/prices/log?kind=container')).status).toBe(403);
    expect((await as.desk.get(`/procurement/prices/log?itemId=${item._id}`)).status).toBe(404);
    expect((await as.desk.get(`/procurement/prices/log?itemId=${service._id}`)).body.total).toBe(2);
  });

  it('the log says «من» the price in force on that day, not the entry written before it', async () => {
    const item = await add(box);
    const path = `/procurement/prices/items/${item._id}/prices`;
    await as.talal.post(path, { priceHalalas: 1_300_00, validFrom: inDays(5) });
    await as.talal.post(path, { priceHalalas: 1_100_00 });
    await as.talal.post(path, { priceHalalas: 1_400_00, validFrom: inDays(9) });
    const log = (await as.nasser.get(`/procurement/prices/log?itemId=${item._id}`)).body.items;
    expect(
      log
        .filter((x: { log: string }) => x.log === 'price')
        .map((x: { fromHalalas: number; toHalalas: number }) => [x.fromHalalas, x.toHalalas]),
    ).toEqual([
      [1_300_00, 1_400_00],
      [1_000_00, 1_100_00],
      [1_000_00, 1_300_00],
      [null, 1_000_00],
    ]);
  });

  it('two saves at once: one price once, and an item’s name and code stay one identity', async () => {
    const item = await add(box);
    const path = `/procurement/prices/items/${item._id}`;
    const twice = await Promise.all(
      [1, 2].map(() => as.nasser.post(`${path}/prices`, { priceHalalas: 1_150_00 })),
    );
    expect(twice.map((r) => r.status).sort()).toEqual([201, 400]);
    expect(await PrcPriceEntry.countDocuments()).toBe(2);
    const both = await Promise.all([
      as.nasser.patch(path, { nameAr: 'حاوية باسم جديد' }),
      as.talal.patch(path, { productCode: 'T-101' }),
    ]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    // The item is found under what it is now: the same thing again is refused.
    const same = { ...box, nameAr: 'حاوية باسم جديد', productCode: 'T-101' };
    expect((await as.nasser.post('/procurement/prices/items', same)).status).toBe(409);
    expect((await as.nasser.post('/procurement/prices/items', box)).status).toBe(201);
  });

  it('a name pasted with invisible marks, Persian letters or digits is the same name', async () => {
    await add({ ...box, nameAr: 'حاوية كبيرة 20', productCode: '' });
    for (const nameAr of ['\u200fحاوية كبيرة 20', 'حاویة کبیرة 20', 'حاوية كبيرة ۲۰', 'حاوية كبيرة ٢٠'])
      expect(
        (await as.nasser.post('/procurement/prices/items', { ...box, nameAr, productCode: '' })).status,
        nameAr,
      ).toBe(409);
    // Letters drawn as in a PDF, a soft hyphen, and the Arabic decimal mark of a size.
    await add({ ...box, nameAr: 'حاوية 1.1 متر', productCode: '' });
    for (const nameAr of ['حاوية ١٫١ متر', 'ﺣﺎﻭﻳﺔ 1.1 ﻣﺘﺮ', 'حا\u00adوية 1.1 متر'])
      expect(
        (await as.nasser.post('/procurement/prices/items', { ...box, nameAr, productCode: '' })).status,
        nameAr,
      ).toBe(409);
    // Marks and nothing else are no name.
    expect(
      (await as.nasser.post('/procurement/prices/items', { ...box, nameAr: '\u200f\u200f\u200f' })).status,
    ).toBe(400);
  });

  it('the rules of the calculation are Procurement’s: the system admin’s settings page refuses them', async () => {
    for (const [key, value] of [
      ['procurement.prices.markupPercent', 0],
      ['procurement.prices.deliveryIncludesVat', true],
      ['procurement.prices.indoorNote', 'نص'],
    ] as const) {
      expect((await as.admin.put(`/settings/${key}`, { value })).status, key).toBe(403);
      expect((await as.admin.post(`/settings/${key}/confirm`, {})).status, key).toBe(403);
    }
    expect((await as.nasser.get('/procurement/prices')).body.rules).toMatchObject({
      markupPercent: 35,
      deliveryIncludesVat: false,
    });
  });

  it('the settings change every figure at once, and refuse a bad value', async () => {
    await add(box);
    await add(route);
    await as.nasser.put('/procurement/settings/procurement.prices.markupPercent', { value: 20 });
    await as.nasser.put('/procurement/settings/procurement.prices.deliveryIncludesVat', { value: true });
    const list = (await as.nasser.get('/procurement/prices')).body;
    expect(list.containers[0].figures.netHalalas).toBe(1_200_00);
    expect(list.delivery[0].figures).toEqual({ netHalalas: 260_87, vatHalalas: 39_13, totalHalalas: 300_00 });
    for (const value of [-1, 501, 12.345, '35', null])
      expect(
        (await as.nasser.put('/procurement/settings/procurement.prices.markupPercent', { value })).status,
        String(value),
      ).toBe(400);
  });

  it('reading the cost is recorded, without the figure; reading what has no cost is not', async () => {
    await add(box);
    await add(route);
    await AuditLog.collection.deleteMany({});
    await as.khalid.get('/procurement/prices');
    expect(await AuditLog.countDocuments({ action: 'view', resource: 'procurement.prices' })).toBe(0);
    await as.ceo.get('/procurement/prices');
    await as.ceo.get('/procurement/prices/log');
    await as.ceo.get('/procurement/prices/log?kind=delivery');
    const views = await AuditLog.find({ action: 'view', resource: 'procurement.prices' }).lean();
    expect(views.map((v) => [v.resourceId, v.actorUserId, v.sensitive]).sort()).toEqual([
      ['list', ids.ceo, true],
      ['log', ids.ceo, true],
    ]);
    expect(JSON.stringify(views)).not.toContain('100000');
  });

  it('the audit log records the write and never a container’s cost', async () => {
    const item = await add({ ...box, priceHalalas: 7_777_77 });
    await as.nasser.post(`/procurement/prices/items/${item._id}/prices`, { priceHalalas: 8_888_88 });
    const rows = await AuditLog.find({ resource: 'procurement.prices' }).lean();
    expect(rows.length).toBe(2);
    expect(rows.every((r) => r.sensitive && r.actorUserId === ids.nasser)).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/777777|888888/);
  });
});

describe('«ملاحظة مراجعة» from Operations to Procurement [DECISIONS §51]', () => {
  it('reaches everyone in Procurement as a notification and stays on the list with the rate it was about', async () => {
    // test/setup.ts clears the subscribers before every test; the server registers them in subscribers.ts.
    registerProcurementSubscribers();
    const service = await add(route);
    const res = await as.desk.post('/procurement/prices/reviews', {
      kind: 'delivery',
      itemId: service._id,
      note: 'السعر أقل من تكلفة الرحلة',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      itemLabel: 'دينا: الرياض ← القصيم',
      priceHalalas: 300_00,
      note: 'السعر أقل من تكلفة الرحلة',
    });
    await processOutbox();
    const told = await Notification.find({ type: 'procurement.prices.review_noted' }).lean();
    expect(new Set(told.map((n) => String(n.userId)))).toEqual(new Set([ids.nasser, ids.talal, ids.salem]));
    expect(told[0]!.link).toBe('/procurement/prices?tab=delivery');
    expect(await Outbox.countDocuments({ type: 'procurement.prices.review_noted' })).toBe(1);
    // Delivered once: another run of the worker tells nobody again.
    await processOutbox();
    expect(await Notification.countDocuments({ type: 'procurement.prices.review_noted' })).toBe(told.length);
    await as.nasser.post(`/procurement/prices/items/${service._id}/prices`, { priceHalalas: 350_00 });
    for (const who of ['nasser', 'talal', 'khalid', 'desk', 'ceo'] as const)
      expect((await as[who].get('/procurement/prices/reviews')).body.items[0].priceHalalas, who).toBe(300_00);
    // A note on the whole list needs no item.
    expect(
      (
        await as.khalid.post('/procurement/prices/reviews', {
          kind: 'crane',
          note: 'نحتاج سعر المدينة المنورة',
        })
      ).status,
    ).toBe(201);
    expect((await as.nasser.get('/procurement/prices/reviews?kind=crane')).body.total).toBe(1);
  });
  it('a retry after a failure half way tells only whoever was not told', async () => {
    await add(route);
    await as.desk.post('/procurement/prices/reviews', { kind: 'delivery', note: 'ملاحظة على القائمة' });
    const { reviewId } = (await Outbox.findOne({ type: 'procurement.prices.review_noted' }).lean())!
      .payload as { reviewId: string };
    await notifyReview(reviewId);
    const type = 'procurement.prices.review_noted';
    await Notification.deleteOne({ type, userId: ids.talal });
    await notifyReview(reviewId);
    const told = await Notification.find({ type }).lean();
    expect(told.map((n) => String(n.userId)).sort()).toEqual([ids.nasser, ids.talal, ids.salem].sort());
  });
  it('is Operations’ to send, on its two lists only', async () => {
    const container = await add(box);
    for (const who of ['nasser', 'talal', 'shahad', 'ceo', 'omar', 'reem'] as const)
      expect((await as[who].post('/procurement/prices/reviews', {})).status, who).toBe(403);
    expect(
      (await as.desk.post('/procurement/prices/reviews', { kind: 'container', note: 'ملاحظة' })).status,
    ).toBe(400);
    expect((await as.desk.post('/procurement/prices/reviews', { kind: 'delivery', note: '' })).status).toBe(
      400,
    );
    expect(
      (
        await as.desk.post('/procurement/prices/reviews', {
          kind: 'delivery',
          itemId: container._id,
          note: 'ملاحظة',
        })
      ).status,
    ).toBe(400);
    expect((await as.shahad.get('/procurement/prices/reviews')).status).toBe(403);
  });
});

// ---- The file ---------------------------------------------------------------------------------------------------------
type Aoa = (string | number | null | { formula: string; result: number })[][];
async function xlsx(sheets: Record<string, Aoa>, after?: (wb: ExcelJS.Workbook) => void): Promise<string> {
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) wb.addWorksheet(name).addRows(rows);
  after?.(wb);
  return Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
}
/** One sheet shaped like the owner's file: titles, computed columns, «عمود1», a row without a name — invented prices. */
const FILE: Aoa = [
  ['الحاويات الخارجية'],
  ['رقم المنتج', 'النوع', 'السعر', 'السعر + 35%', 'الضريبة 15%', 'السعر مع الضريبة', 'عمود1'],
  ['T-1', 'حاوية بلا سعر', null, null, null, null, 'س'],
  ['T-2', 'صندوق', 1000, { formula: 'C4*1.35', result: 1350 }, 202.5, 1552.5, 'س'],
  ['T-3', 'سلة', 500, 675, 101.25, 776.25, null],
  ['T-3', 'سلة مع غطاء', '٦٠٠ ريال', 810, 121.5, 931.5, null],
  [null, 'حاوية كبس', '10,000.50', 13500.675, 2025.1, 15525.78, null],
  [],
  ['الحاويات الداخلية'],
  ['رقم المنتج', 'النوع', 'السعر', 'ملاحظات'],
  ['T-9', 'رف فرز', 400, 'متوفر 6 حبات'],
  [null, 'حاوية خارجية للردهة', 700, null],
  [null, null, 77, null],
  [],
  ['التوصيل'],
  ['نوع السيارة', 'من', 'إلى', 'السعر'],
  ['دينا', 'الرياض', 'الرياض', 41],
  [null, null, 'جدة', 523],
  ['تريلة', 'الرياض', 'جدة', 618],
  [],
  ['الرافعات'],
  ['المدينة', 'السعر'],
  ['الرياض', 87],
  ['جدة', 66],
];
const preview = async (
  fileBase64: string,
  fileName = 'ملف.xlsx',
  api: Api = as.nasser,
): Promise<PrcImportPreview> => {
  const res = await api.post('/procurement/prices/import/preview', { fileBase64, fileName });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
};

describe('importing the file: a preview first, then the save [DECISIONS §51]', () => {
  it('reads the four tables of one sheet, leaves the nameless price out, ignores «عمود1» and saves what it showed', async () => {
    const file = await xlsx({ ورقة1: FILE });
    const p = await preview(file, 'ملف.xlsx', as.talal);
    expect(p.counts).toEqual({ new: 12, price: 0, details: 0, same: 0, error: 0 });
    expect(p.tables.map((t) => t.titleAr)).toEqual([
      'الحاويات الخارجية',
      'الحاويات الداخلية',
      'التوصيل',
      'الرافعات',
    ]);
    expect(p.tables[0]!.columns.find((c) => c.header === 'عمود1')!.as).toBeNull();
    expect(p.checked).toEqual({ cells: 12, mismatches: 0 });
    expect(p.skipped).toEqual([
      { sheet: 'ورقة1', row: 13, text: '77', reason: expect.stringContaining('سعر بلا اسم') },
    ]);
    expect(p.rows[0]).toMatchObject({
      label: 'حاوية بلا سعر (T-1)',
      toHalalas: null,
      figures: null,
      warnings: [expect.stringContaining('بلا سعر')],
    });
    // The preview saved nothing.
    expect(await PrcPriceItem.countDocuments()).toBe(0);

    const saved = await as.nasser.post('/procurement/prices/import/apply', {
      fileBase64: file,
      fileName: 'ملف.xlsx',
      fingerprint: p.fingerprint,
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const list = (await as.nasser.get('/procurement/prices')).body;
    const names = (rows: { label: string }[]) => rows.map((x) => x.label);
    expect(names(list.containers.filter((x: { placement: string }) => x.placement === 'outdoor'))).toEqual([
      'حاوية بلا سعر (T-1)',
      'صندوق (T-2)',
      'سلة (T-3)',
      'سلة مع غطاء (T-3)',
      'حاوية كبس',
    ]);
    expect(names(list.containers.filter((x: { placement: string }) => x.placement === 'indoor'))).toEqual([
      'رف فرز (T-9)',
      'حاوية خارجية للردهة',
    ]);
    expect(list.containers.find((x: { nameAr: string }) => x.nameAr === 'سلة مع غطاء').costHalalas).toBe(
      600_00,
    );
    expect(list.containers.find((x: { nameAr: string }) => x.nameAr === 'رف فرز').availabilityNote).toBe(
      'متوفر 6 حبات',
    );
    expect(names(list.delivery)).toEqual([
      'دينا: الرياض ← الرياض',
      'دينا: الرياض ← جدة',
      'تريلة: الرياض ← جدة',
    ]);
    expect(names(list.cranes)).toEqual(['رافعة: الرياض', 'رافعة: جدة']);

    // The same file again changes nothing, and says so.
    const again = await preview(file);
    expect(again.counts).toEqual({ new: 0, price: 0, details: 0, same: 12, error: 0 });
    expect(
      (
        await as.nasser.post('/procurement/prices/import/apply', {
          fileBase64: file,
          fileName: 'ملف.xlsx',
          fingerprint: again.fingerprint,
        })
      ).status,
    ).toBe(400);
  });

  it('shows what differs from the list, writes only that, erases nothing, and refuses a list that moved since the preview', async () => {
    const first = await add({ ...box, nameAr: 'صندوق', productCode: 'T-2', availabilityNote: 'قديمة' });
    await add({ ...box, nameAr: 'باقٍ', productCode: 'T-5' });
    const file = await xlsx({
      'الحاويات الخارجية': [
        ['رقم المنتج', 'النوع', 'السعر', 'ملاحظات'],
        ['T-2', 'صندوق', 1250, null],
        ['T-2', 'صندوق كبير', 2000, null],
      ],
    });
    const p = await preview(file);
    expect(p.rows.map((x) => x.change)).toEqual(['price', 'new']);
    expect(p.rows[0]).toMatchObject({ fromHalalas: 1_000_00, toHalalas: 1_250_00, fields: [] });
    expect(p.rows[1]!.warnings[0]).toContain('C-0001');
    expect(p.untouched).toEqual(['باقٍ (T-5) — C-0002']);
    await as.talal.post(`/procurement/prices/items/${first._id}/prices`, { priceHalalas: 1_010_00 });
    const body = { fileBase64: file, fileName: 'ملف.xlsx', fingerprint: p.fingerprint };
    expect((await as.nasser.post('/procurement/prices/import/apply', body)).status).toBe(409);
    expect(await PrcPriceEntry.countDocuments()).toBe(3);
    const onDay = { fileBase64: file, fileName: 'ملف.xlsx', validFrom: inDays(4) };
    const fresh = (await as.nasser.post('/procurement/prices/import/preview', onDay)).body;
    const saved = await as.nasser.post('/procurement/prices/import/apply', {
      ...onDay,
      fingerprint: fresh.fingerprint,
    });
    expect(saved.status).toBe(200);
    const list = (await as.nasser.get('/procurement/prices')).body.containers;
    expect(list.find((x: { _id: string }) => x._id === first._id)).toMatchObject({
      costHalalas: 1_010_00,
      scheduled: { priceHalalas: 1_250_00 },
      availabilityNote: 'قديمة',
    });
    expect(list).toHaveLength(3);
  });

  it('compares with the price in force on the chosen day, and says when another price is already coming', async () => {
    const item = await add({ ...box, nameAr: 'صندوق', productCode: 'T-2' });
    await as.nasser.post(`/procurement/prices/items/${item._id}/prices`, {
      priceHalalas: 1_300_00,
      validFrom: inDays(5),
    });
    const file = await xlsx({
      'الحاويات الخارجية': [
        ['رقم المنتج', 'النوع', 'السعر'],
        ['T-2', 'صندوق', 1000],
      ],
    });
    // From now: nothing changes, and the coming price is named.
    const now = await preview(file);
    expect(now.rows[0]).toMatchObject({ change: 'same', fromHalalas: 1_000_00 });
    expect(now.rows[0]!.warnings[0]).toContain(inDays(5));
    // From a day after the coming price: the file changes it back.
    const body = { fileBase64: file, fileName: 'ملف.xlsx', validFrom: inDays(10) };
    const later = await as.nasser.post('/procurement/prices/import/preview', body);
    expect(later.body.rows[0]).toMatchObject({ change: 'price', fromHalalas: 1_300_00, warnings: [] });
    // What was previewed for one day is not saved for another.
    const apply = (x: object) => as.nasser.post('/procurement/prices/import/apply', { ...body, ...x });
    expect((await apply({ fingerprint: later.body.fingerprint, validFrom: inDays(11) })).status).toBe(409);
    expect((await apply({ fingerprint: later.body.fingerprint })).status).toBe(200);
    const entries = await PrcPriceEntry.find().sort({ validFrom: 1 }).lean();
    expect(entries.map((e) => e.priceHalalas)).toEqual([1_000_00, 1_300_00, 1_000_00]);
  });

  it('saves once when sent twice at once, and only the file that was shown', async () => {
    const sheet = (note: string): Record<string, Aoa> => ({
      'الحاويات الخارجية': [
        ['رقم المنتج', 'النوع', 'السعر', 'ملاحظات'],
        ['T-1', 'صندوق', 100, note],
      ],
    });
    const file = await xlsx(sheet('متوفر'));
    const p = await preview(file);
    expect(p.rows[0]).toMatchObject({ change: 'new', placement: 'outdoor', note: 'متوفر' });
    const body = { fileBase64: file, fileName: 'ملف.xlsx', fingerprint: p.fingerprint };
    const other = await xlsx(sheet('ملاحظة لم تُعرض'));
    expect(
      (await as.nasser.post('/procurement/prices/import/apply', { ...body, fileBase64: other })).status,
    ).toBe(409);
    const twice = await Promise.all(
      [1, 2].map(() => as.nasser.post('/procurement/prices/import/apply', body)),
    );
    expect(twice.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await PrcPriceItem.countDocuments()).toBe(1);
    expect(await PrcPriceEntry.countDocuments()).toBe(1);
  });

  it('two rows may not end on one name, and single spaces are not a change', async () => {
    const first = await add({ ...box, nameAr: 'حاوية  بمسافتين', availabilityNote: 'سطر\nوسطر' });
    const second = await add({ ...box, productCode: 'T-200' });
    const head = ['رقم المنتج', 'النوع', 'السعر', 'ملاحظات', 'الرقم الداخلي'];
    const sheet = async (...rows: Aoa) =>
      preview(await xlsx({ 'الحاويات الخارجية': [head, ...rows] as Aoa }));
    const same = await sheet(['T-100', 'حاوية بمسافتين', 1000, 'سطر وسطر', first.internalNumber]);
    expect(same.rows[0]).toMatchObject({ change: 'same', fields: [] });
    // One renamed to the name of a new row, then two renamed to one name.
    const beside = await sheet(
      ['T-5', 'اسم واحد', 1000, null, first.internalNumber],
      ['T-5', 'اسم واحد', 1100, null, null],
    );
    expect(beside.rows[1]!.errors).toEqual([expect.stringContaining('لصنفين في الملف (السطر 2)')]);
    const both = await sheet(
      ['T-5', 'اسم واحد', 1000, null, first.internalNumber],
      ['T-5', 'اسم واحد', 1000, null, second.internalNumber],
    );
    expect(both.counts.error).toBe(1);
  });
  it('a file that changes more than one save can hold is split', async () => {
    const rows = (n: number): Aoa => [
      ['المدينة', 'السعر'],
      ...Array.from({ length: n }, (_, i) => [`مدينة ${i}`, 50]),
    ];
    expect((await preview(await xlsx({ الرافعات: rows(100) }))).counts.new).toBe(100);
    const res = await as.nasser.post('/procurement/prices/import/preview', {
      fileBase64: await xlsx({ الرافعات: rows(101) }),
      fileName: 'x.xlsx',
    });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('قسّمه');
  });
  it('points at the cells it cannot accept and saves none of the file', async () => {
    const file = await xlsx({
      'الحاويات الداخلية': [
        ['رقم المنتج', 'النوع', 'السعر', 'السعر مع الضريبة'],
        ['T-1', 'سليم', 100, 170],
        ['T-1', 'سليم', 120, null],
        ['T-2', 'نص', 'اسأل المورد', null],
        ['T-3', 'سالب', -5, null],
      ],
    });
    const p = await preview(file);
    expect(p.rows.map((x) => x.change)).toEqual(['new', 'error', 'error', 'error']);
    expect(p.rows[0]!.mismatches).toEqual([
      { column: 'السعر مع الضريبة', fileHalalas: 170_00, systemHalalas: 155_25 },
    ]);
    expect(p.rows[1]!.errors[0]).toContain('مكرر في الملف');
    expect(p.rows[2]!.errors[0]).toContain('ليس رقماً');
    expect(p.rows[3]!.errors[0]).toContain('أكبر من صفر');
    expect(
      (
        await as.nasser.post('/procurement/prices/import/apply', {
          fileBase64: file,
          fileName: 'ملف.xlsx',
          fingerprint: p.fingerprint,
        })
      ).status,
    ).toBe(400);
    expect(await PrcPriceItem.countDocuments()).toBe(0);
  });

  it('the export is the file the import reads: it comes back unchanged, and its internal numbers rename an item', async () => {
    const file = await xlsx({ ورقة1: FILE });
    const p = await preview(file);
    await as.nasser.post('/procurement/prices/import/apply', {
      fileBase64: file,
      fileName: 'ملف.xlsx',
      fingerprint: p.fingerprint,
    });
    const res = await as.nasser
      .get('/procurement/prices/export')
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    const same = await preview((res.body as Buffer).toString('base64'));
    expect(same.counts).toEqual({ new: 0, price: 0, details: 0, same: 12, error: 0 });
    expect(same.checked.mismatches).toBe(0);
    expect(same.checked.cells).toBeGreaterThan(20);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as never);
    wb.getWorksheet('الحاويات الداخلية')!.getCell('B3').value = 'رف فرز بغطاء';
    const renamed = await preview(Buffer.from(await wb.xlsx.writeBuffer()).toString('base64'));
    expect(renamed.counts).toMatchObject({ details: 1, new: 0 });
    expect(renamed.rows.find((x) => x.change === 'details')!.fields).toEqual([
      { field: 'nameAr', from: 'رف فرز', to: 'رف فرز بغطاء' },
    ]);
    expect(await AuditLog.countDocuments({ resource: 'procurement.prices', action: 'export' })).toBe(1);
  });

  it('refuses a file that is not a price list, with a reason', async () => {
    const say = async (fileBase64: string, words: string) => {
      const res = await as.nasser.post('/procurement/prices/import/preview', { fileBase64, fileName: 'x' });
      expect(res.status).toBe(400);
      expect(res.body.error?.message ?? res.body.message ?? JSON.stringify(res.body)).toContain(words);
    };
    await say(
      await xlsx({
        أ: [
          ['مرحبا', 'بكم'],
          [1, 2],
        ],
      }),
      'لم يُعثر',
    );
    await say(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3, 4]).toString('base64'), 'xls');
    await say(Buffer.from([0x50, 0x4b, 3, 4, 9, 9, 9, 9]).toString('base64'), 'تعذّرت قراءة');
    await say('', 'الملف');
  });
});

describe('the reader of the file', () => {
  const b64 = (s: string | Buffer) => Buffer.from(s as never).toString('base64');
  it('reads CSV: quotes, semicolons, a BOM and the Arabic code page of Excel on Windows', async () => {
    expect(parseCsv('a,"b, ""c""",\r\n1,,3')).toEqual([
      ['a', 'b, "c"', null],
      ['1', null, '3'],
    ]);
    const csv = 'الحاويات الخارجية;;\nرقم المنتج;النوع;السعر\nT-1;صندوق;"1,250.75"\n';
    const parsed = parseGrids(await readGrids(b64('\uFEFF' + csv), 'أسعار.csv'));
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]).toMatchObject({ placement: 'outdoor', nameAr: 'صندوق', priceHalalas: 1_250_75 });
    // «المدينة,السعر / جدة,555» in windows-1256
    const win = Buffer.from([
      0xc7, 0xe1, 0xe3, 0xcf, 0xed, 0xe4, 0xc9, 0x2c, 0xc7, 0xe1, 0xd3, 0xda, 0xd1, 0x0a, 0xcc, 0xcf, 0xc9,
      0x2c, 0x35, 0x35, 0x35,
    ]);
    expect(parseGrids(await readGrids(win.toString('base64'), 'x.csv')).rows[0]).toMatchObject({
      kind: 'crane',
      city: 'جدة',
      priceHalalas: 555_00,
    });
  });
  it('reads tables side by side, with and without a gap, and a list title in the middle of a table', () => {
    const { rows, tables } = parseGrids([
      {
        sheet: 'S',
        rows: [
          ['الحاويات الخارجية', null, null, null, 'التوصيل', null, null, null, 'الرافعات', null],
          ['رقم المنتج', 'النوع', 'السعر', null, 'نوع السيارة', 'من', 'إلى', 'السعر', 'المدينة', 'السعر'],
          ['A', 'أول', 10, null, 'دينا', 'الرياض', 'جدة', 20, 'الرياض', 30],
          ['الحاويات الداخلية', null, null, null, 'تريلة', 'الرياض', 'جدة', 40, null, null],
          ['B', 'ثانٍ', 50, null, null, null, null, null, null, null],
        ],
      },
    ]);
    expect(tables).toHaveLength(3);
    expect(rows.map((r) => [r.kind, r.placement, r.priceHalalas])).toEqual([
      ['container', 'outdoor', 10_00],
      ['delivery', undefined, 20_00],
      ['crane', undefined, 30_00],
      ['delivery', undefined, 40_00],
      ['container', 'indoor', 50_00],
    ]);
  });
  it('tells the computed columns apart, whatever they are called', () => {
    const { rows, tables } = parseGrids([
      {
        sheet: 'الخارجية',
        rows: [
          ['النوع', 'السعر', '35%', 'الإجمالي', 'الضريبة', 'السعر مع الضريبة', 'عمود1'],
          ['صندوق', 100, 35, 135, 20.25, 155.25, 7],
        ],
      },
    ]);
    expect(tables[0]!.columns.map((c) => c.as)).toEqual([
      'النوع',
      'السعر',
      'النسبة (للمقارنة)',
      'السعر قبل الضريبة (للمقارنة)',
      'الضريبة (للمقارنة)',
      'السعر مع الضريبة (للمقارنة)',
      null,
    ]);
    expect(rows[0]!.placement).toBe('outdoor');
    expect(rows[0]!.computed.map((c) => [c.role, c.halalas])).toEqual([
      ['markup', 35_00],
      ['net', 135_00],
      ['vat', 20_25],
      ['total', 155_25],
    ]);
  });
  it('an Excel file is as long as its values; merged cells keep their first text and a huge range costs nothing', async () => {
    const rows: Aoa = [
      ['التوصيل'],
      ['نوع السيارة', 'من', 'إلى', 'السعر'],
      ['دينا', 'الرياض', 'جدة', 20],
      ['', '', 'أبها', 30],
    ];
    const file = await xlsx({ أ: rows }, (wb) => {
      const ws = wb.worksheets[0]!;
      ws.mergeCells('A3:A4');
      ws.mergeCells('B3:B4');
      ws.getCell('C5000').border = { top: { style: 'thin' } };
    });
    const grids = await readGrids(file, 'x.xlsx');
    expect(grids[0]!.rows).toHaveLength(4);
    expect(parseGrids(grids).rows.map((r) => [r.vehicleType, r.fromPlace, r.toPlace])).toEqual([
      ['دينا', 'الرياض', 'جدة'],
      ['دينا', 'الرياض', 'أبها'],
    ]);
    const long = await xlsx({ أ: rows }, (wb) => {
      wb.worksheets[0]!.getCell('A5000').value = 'نص بعيد';
    });
    await expect(readGrids(long, 'x.xlsx')).rejects.toThrow('أكبر من 3000 صف');
  });
  it('an Excel file cannot stop the server: names and columns over the whole sheet, a far row, a zip that lies about its size', async () => {
    const xml = (body: string) => Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>${body}`);
    const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    const RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const inline = (ref: string, text: string) => `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
    const TABLE = `<row r="1">${inline('A1', 'المدينة')}${inline('B1', 'السعر')}</row><row r="2">${inline('A2', 'أبها')}<c r="B2"><v>55</v></c></row>`;
    const book = (o: { names?: string; before?: string; rows?: string }) =>
      packZip([
        {
          name: 'xl/workbook.xml',
          data: xml(
            `<workbook ${MAIN} xmlns:r="${RELS}"><sheets><sheet name="الرافعات" sheetId="1" r:id="rId1"/></sheets>${o.names ?? ''}</workbook>`,
          ),
        },
        {
          name: 'xl/_rels/workbook.xml.rels',
          data: xml(
            `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELS}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
          ),
        },
        {
          name: 'xl/worksheets/sheet1.xml',
          data: xml(
            `<worksheet ${MAIN}>${o.before ?? ''}<sheetData>${o.rows ?? TABLE}</sheetData></worksheet>`,
          ),
        },
      ]);
    const read = (zip: Buffer) => readGrids(zip.toString('base64'), 'x.xlsx');
    const started = Date.now();
    // An ordinary file: a filter and a name pulled down to the last row, a width given to every column.
    const wide = book({
      names:
        '<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">الرافعات!$A$2:$H$1048576</definedName><definedName name="الكل">الرافعات!$A$1:$XFD$1048576</definedName></definedNames>',
      before: '<cols><col min="1" max="2000000000" width="20"/></cols>',
    });
    expect(parseGrids(await read(wide)).rows.map((r) => [r.city, r.priceHalalas])).toEqual([['أبها', 55_00]]);
    await expect(read(book({ rows: `${TABLE}<row r="4000000000"><c><v>1</v></c></row>` }))).rejects.toThrow(
      'تعذّرت قراءة',
    );
    await expect(
      read(book({ rows: `${TABLE}<row r="3">${'<c/>'.repeat(1_000_001)}</row>` })),
    ).rejects.toThrow('محتوى الملف');
    // The directory says 100 bytes; 20 MB come out of the part.
    const part = deflateRawSync(Buffer.alloc(20 * 1024 * 1024, 0x20));
    const lying = packZip([{ name: 'xl/sharedStrings.xml', data: part }]);
    const entry = lying.indexOf('PK\x01\x02', 0, 'latin1');
    lying.writeUInt16LE(8, entry + 10);
    lying.writeUInt32LE(100, entry + 24);
    await expect(read(lying)).rejects.toThrow('محتوى الملف');
    // A zip cut in the middle, and one that is no workbook.
    await expect(read(wide.subarray(0, 300))).rejects.toThrow('تعذّرت قراءة');
    await expect(read(packZip([{ name: 'a.txt', data: Buffer.from('x') }]))).rejects.toThrow('تعذّرت قراءة');
    expect(Date.now() - started).toBeLessThan(8000);
  });
  it('reads a file whose program wrote the sizes in the zip64 field', async () => {
    const zip = Buffer.from(
      await xlsx({
        الرافعات: [
          ['المدينة', 'السعر'],
          ['أبها', 55],
        ],
      }),
      'base64',
    );
    const end = zip.lastIndexOf('PK\x05\x06', undefined, 'latin1');
    const from = zip.readUInt32LE(end + 16);
    const out: Buffer[] = [];
    for (let at = from; zip.readUInt32LE(at) === 0x02014b50;) {
      const length = 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
      const head = Buffer.from(zip.subarray(at, at + 46 + zip.readUInt16LE(at + 28)));
      const extra = Buffer.alloc(20);
      extra.writeUInt16LE(1, 0);
      extra.writeUInt16LE(16, 2);
      extra.writeBigUInt64LE(BigInt(head.readUInt32LE(24)), 4);
      extra.writeBigUInt64LE(BigInt(head.readUInt32LE(20)), 12);
      head.writeUInt32LE(0xffffffff, 20);
      head.writeUInt32LE(0xffffffff, 24);
      head.writeUInt16LE(20, 30);
      head.writeUInt16LE(0, 32);
      out.push(head, extra);
      at += length;
    }
    const wide = Buffer.concat([zip.subarray(0, from), ...out, zip.subarray(end)]);
    expect(parseGrids(await readGrids(wide.toString('base64'), 'x.xlsx')).rows).toMatchObject([
      { city: 'أبها', priceHalalas: 55_00 },
    ]);
  });
  it('a price whose formula failed is an error, not an empty price; a formula waiting for its row is nothing', async () => {
    const file = await xlsx({
      الرافعات: [
        ['المدينة', 'السعر'],
        ['أبها', { error: '#REF!' }],
        ['تبوك', { formula: 'B9*2' }],
        [{ error: '#N/A' }, 60],
        [null, { formula: 'B10*2' }],
        ['حائل', null],
      ] as never,
    });
    const { rows, skipped } = parseGrids(await readGrids(file, 'x.xlsx'));
    expect(rows.map((r) => [r.city, r.errors.length])).toEqual([
      ['أبها', 1],
      ['تبوك', 1],
      ['#N/A', 1],
      ['حائل', 0],
    ]);
    expect(rows[0]!.errors[0]).toContain('#REF!');
    expect(rows[1]!.errors[0]).toContain('معادلة بلا ناتج');
    expect(rows[2]!.errors[0]).toContain('#N/A');
    expect(skipped).toEqual([]);
  });
  it('empty lines under a CSV do not make it long', async () => {
    const csv = `المدينة,السعر\nأبها,55\n${',\n'.repeat(4000)}`;
    const grids = await readGrids(Buffer.from(csv).toString('base64'), 'x.csv');
    expect(grids[0]!.rows).toHaveLength(2);
  });
  it('reads amounts as people write them', () => {
    expect(
      ['1,234.75', '٨٧٠ ريال', '٣١٢٠٫٥', 'ر.س 75', 4321.5, '—', 'قريباً'].map((v) => toHalalas(v)),
    ).toEqual([1_234_75, 870_00, 3_120_50, 75_00, 4_321_50, null, null]);
    // «12,50» may be 12.50 or a slip of 1,250: nobody guesses a price.
    for (const v of ['12,50', '1,2', '1,2345', '1.234,50']) expect(toHalalas(v), v).toBeNull();
    expect(toHalalas('1,234,567.5')).toBe(1_234_567_50);
    expect(toHalalas('٣٬٥٠٠')).toBe(3_500_00);
  });
});

describe('the seed of the list [DECISIONS §51]', () => {
  it('writes the invented sample when the owner’s file is not on the machine, once; and the file when it is', async () => {
    const { privatePriceList, seedPriceList } = await import('../../seedPrices');
    // The owner's file is read by a local seed only: never by a test run, never on a deployed stage.
    expect(privatePriceList()).toBeNull();
    expect(privatePriceList({ NODE_ENV: 'production', STAGE: 'staging' })).toBeNull();
    expect(privatePriceList({ NODE_ENV: 'development', STAGE: 'staging' })).toBeNull();
    expect(privatePriceList({ NODE_ENV: 'development' })).toContain('seed-private');
    const { User } = await import('../../core/auth/model');
    const user = await User.findById(ids.nasser);
    const req = {
      auth: { user, roleCodes: [], ip: '', userAgent: 'seed', requestId: 'seed' },
      headers: {},
    } as never;
    const missing = join(tmpdir(), 'no-such-price-list.json');
    expect((await seedPriceList(req, missing)).prices).toBe(await PrcPriceItem.countDocuments());
    expect((await seedPriceList(req, missing)).prices).toBe(0);
    const names = (await as.nasser.get('/procurement/prices')).body.containers.map(
      (x: { nameAr: string }) => x.nameAr,
    );
    expect(names.length).toBeGreaterThan(3);
    expect(names.every((n: string) => n.includes('تجريبية'))).toBe(true);

    await Promise.all([PrcPriceItem.collection.deleteMany({}), PrcPriceEntry.collection.deleteMany({})]);
    const path = join(mkdtempSync(join(tmpdir(), 'eayni-prices-')), 'price-list.json');
    writeFileSync(path, JSON.stringify({ indoorNote: 'ملاحظة من الملف', items: [box] }));
    expect((await seedPriceList(req, path)).prices).toBe(1);
    const list = (await as.nasser.get('/procurement/prices')).body;
    expect(list.containers.map((x: { nameAr: string }) => x.nameAr)).toEqual([box.nameAr]);
    expect(list.indoorNote).toBe('ملاحظة من الملف');
    // A file with a wrong price stops the seed instead of loading half a list.
    await PrcPriceItem.collection.deleteMany({});
    writeFileSync(path, JSON.stringify({ items: [{ ...box, priceHalalas: 0 }] }));
    await expect(seedPriceList(req, path)).rejects.toThrow();
  });
});
