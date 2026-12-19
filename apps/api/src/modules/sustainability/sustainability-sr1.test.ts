import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { DEFAULT_ORGANIZATION_TYPES } from '@eayni/shared';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { getSetting, setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { AuditLog } from '../../core/audit/model';
import { SusEntity, SusEvent } from './model';

const app = () => testApp();
const api = (token: string) => ({
  get: (path: string) => request(app()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) =>
    request(app())
      .post(`/api/v1${path}`)
      .set(auth(token))
      .send(body ?? {}),
  patch: (path: string, body?: object) =>
    request(app())
      .patch(`/api/v1${path}`)
      .set(auth(token))
      .send(body ?? {}),
  del: (path: string) => request(app()).delete(`/api/v1${path}`).set(auth(token)),
});

/** The reviewer's five sectors, ruled by the owner (DECISIONS §43 Q1, Q2) — entered in the setting, as the admin would. */
const FIVE = ['جمعية أهلية', 'جمعية غير أهلية', 'قطاع حكومي', 'قطاع خاص', 'قطاع عام'];

/**
 * Fixtures: Sustainability (manager reem, staff dana), Operations (field staff turki), an executive. Three entities with
 * the three sectors of today's list, written before the list changes. Names are invented.
 */
async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const sus = await makeDepartment('sustainability', 'التنمية المستدامة والشراكات');
  const ops = await makeDepartment('ops', 'التشغيل');
  const u = {
    reem: await makeUser(
      'reem@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(sus._id) }],
      { departmentId: sus._id },
    ),
    dana: await makeUser('dana@eayni.local', [{ role: 'employee' }], { departmentId: sus._id }),
    turki: await makeUser('turki@eayni.local', [{ role: 'employee' }, { role: 'ops_staff' }], {
      departmentId: ops._id,
    }),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  const make = async (legalNameAr: string, sector: string, n: number) => {
    const r = await api(t.dana).post('/sustainability/entities', {
      legalNameAr,
      sector,
      region: 'الرياض',
      contacts: [{ name: 'مسؤول تجريبي', mobile: `050000000${n}` }],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body._id as string;
  };
  const e = {
    gov: await make('جهة حكومية تجريبية', 'حكومي', 1),
    priv: await make('شركة تجريبية', 'قطاع خاص', 2),
    npo: await make('جمعية تجريبية', 'غير ربحي', 3),
  };
  return { u, t, e };
}

describe('SR1 — the entities’ sectors [SUS §1; DECISIONS §43 Q1–Q4]', () => {
  it('the list is the setting: once it holds the five, an old value is refused on a new entity and marked «قيمة سابقة» on the old ones', async () => {
    const fx = await setup();
    // Before the change nothing is old.
    expect((await api(fx.t.reem).get('/sustainability/meta')).body).toMatchObject({
      needsSector: 0,
      legacySectors: [],
      sectorMoves: [],
    });
    await setSetting('sustainability.sectors', FIVE, SYSTEM_ACTOR);

    const meta = (await api(fx.t.dana).get('/sustainability/meta')).body;
    expect(meta.sectors).toEqual(FIVE);
    expect(meta.legacySectors).toEqual([
      { value: 'حكومي', count: 1 },
      { value: 'غير ربحي', count: 1 },
    ]);
    expect(meta.needsSector).toBe(2);
    expect(meta.sectorMoves).toEqual([{ from: 'حكومي', to: 'قطاع حكومي', count: 1 }]);

    // New entities take a sector from the five only.
    expect(
      (
        await api(fx.t.dana).post('/sustainability/entities', {
          legalNameAr: 'جهة أخرى',
          sector: 'غير ربحي',
          region: 'الرياض',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await api(fx.t.dana).post('/sustainability/entities', {
          legalNameAr: 'جهة أخرى',
          sector: 'جمعية غير أهلية',
          region: 'الرياض',
        })
      ).status,
    ).toBe(201);

    // The table and the entity page mark the old values; «قطاع خاص» is on both lists and stays as it is.
    const list = (await api(fx.t.dana).get('/sustainability/entities')).body.items as {
      _id: string;
      sector: string;
      sectorLegacy: boolean;
    }[];
    const by = new Map(list.map((x) => [x._id, x]));
    expect(by.get(fx.e.gov)).toMatchObject({ sector: 'حكومي', sectorLegacy: true });
    expect(by.get(fx.e.npo)).toMatchObject({ sector: 'غير ربحي', sectorLegacy: true });
    expect(by.get(fx.e.priv)).toMatchObject({ sector: 'قطاع خاص', sectorLegacy: false });
    expect((await api(fx.t.dana).get(`/sustainability/entities/${fx.e.npo}`)).body).toMatchObject({
      sector: 'غير ربحي',
      sectorLegacy: true,
    });

    // An old value stays a filter value; «تحتاج اختيار قطاع» lists only the old ones, and combines with the sector filter.
    expect(
      (await api(fx.t.dana).get(`/sustainability/entities?sector=${encodeURIComponent('حكومي')}`)).body.total,
    ).toBe(1);
    expect((await api(fx.t.dana).get('/sustainability/entities?needsSector=1')).body.total).toBe(2);
    expect(
      (
        await api(fx.t.dana).get(
          `/sustainability/entities?needsSector=1&sector=${encodeURIComponent('غير ربحي')}`,
        )
      ).body.total,
    ).toBe(1);
    expect(
      (
        await api(fx.t.dana).get(
          `/sustainability/entities?needsSector=1&sector=${encodeURIComponent('قطاع خاص')}`,
        )
      ).body.total,
    ).toBe(0);
    expect((await api(fx.t.dana).get('/sustainability/entities?needsSector=yes')).status).toBe(400);

    // A deleted entity is not counted.
    expect((await api(fx.t.reem).del(`/sustainability/entities/${fx.e.gov}`)).status).toBe(204);
    expect((await api(fx.t.reem).get('/sustainability/meta')).body).toMatchObject({
      needsSector: 1,
      legacySectors: [{ value: 'غير ربحي', count: 1 }],
      sectorMoves: [],
    });

    // Other departments' lists are untouched (§27 Q10 stands).
    expect(await getSetting('crm.organizationTypes')).toEqual(DEFAULT_ORGANIZATION_TYPES);
  });

  it('an entity with an old sector is saved only with a sector from the list; the change is logged with its author', async () => {
    const fx = await setup();
    await setSetting('sustainability.sectors', FIVE, SYSTEM_ACTOR);
    // Editing anything else asks for a sector first — nothing keeps or rewrites the old value silently.
    const city = await api(fx.t.dana).patch(`/sustainability/entities/${fx.e.npo}`, { city: 'الخرج' });
    expect(city.status).toBe(400);
    expect(JSON.stringify(city.body)).toContain('sector');
    expect(
      (
        await api(fx.t.dana).patch(`/sustainability/entities/${fx.e.npo}`, {
          sector: 'غير ربحي',
          city: 'الخرج',
        })
      ).status,
    ).toBe(400);
    expect((await SusEntity.findById(fx.e.npo).lean())?.city ?? '').toBe('');

    // The manager picks one of the two association sectors; the old value leaves the lists.
    const picked = await api(fx.t.reem).patch(`/sustainability/entities/${fx.e.npo}`, {
      sector: 'جمعية أهلية',
      city: 'الخرج',
    });
    expect(picked.status, JSON.stringify(picked.body)).toBe(200);
    expect(picked.body).toMatchObject({ sector: 'جمعية أهلية', sectorLegacy: false, city: 'الخرج' });
    const log = picked.body.history.at(-1);
    expect(log).toMatchObject({
      type: 'edited',
      from: 'غير ربحي',
      to: 'جمعية أهلية',
      byName: expect.any(String),
    });
    expect(log.fields).toEqual(expect.arrayContaining(['sector', 'city']));
    const audit = await AuditLog.findOne({
      resource: 'sustainability.entities',
      resourceId: fx.e.npo,
      action: 'update',
    }).lean();
    expect(audit).toMatchObject({ before: { sector: 'غير ربحي' }, after: { sector: 'جمعية أهلية' } });
    const meta = (await api(fx.t.reem).get('/sustainability/meta')).body;
    expect(meta.legacySectors.map((v: { value: string }) => v.value)).toEqual(['حكومي']);

    // An entity whose sector is on the list is edited as before, without repeating it.
    expect(
      (await api(fx.t.dana).patch(`/sustainability/entities/${fx.e.priv}`, { city: 'جدة' })).body.city,
    ).toBe('جدة');
  });

  it('the one-to-one move «حكومي» → «قطاع حكومي» is the manager’s, audited per entity, idempotent, and only once the list changed', async () => {
    const fx = await setup();
    // While the list still has «حكومي», nothing moves.
    expect((await api(fx.t.reem).post('/sustainability/entities/sector-moves')).body).toEqual({
      moved: 0,
      left: 0,
    });
    expect((await SusEntity.findById(fx.e.gov).lean())?.sector).toBe('حكومي');

    await setSetting('sustainability.sectors', FIVE, SYSTEM_ACTOR);
    // Who may: the department's manager (`sustainability.lists: edit`); not the employee, Operations or the executive.
    for (const who of [fx.t.dana, fx.t.turki, fx.t.ceo])
      expect((await api(who).post('/sustainability/entities/sector-moves')).status).toBe(403);
    expect((await SusEntity.findById(fx.e.gov).lean())?.sector).toBe('حكومي');

    const moved = await api(fx.t.reem).post('/sustainability/entities/sector-moves');
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    // «غير ربحي» is not guessed: it waits for the manager's choice.
    expect(moved.body).toEqual({ moved: 1, left: 1 });
    expect((await SusEntity.findById(fx.e.gov).lean())?.sector).toBe('قطاع حكومي');
    expect((await SusEntity.findById(fx.e.npo).lean())?.sector).toBe('غير ربحي');
    expect((await SusEntity.findById(fx.e.priv).lean())?.sector).toBe('قطاع خاص');
    const audit = await AuditLog.find({
      resource: 'sustainability.entities',
      resourceId: fx.e.gov,
      action: 'update',
    }).lean();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      before: { sector: 'حكومي' },
      after: { sector: 'قطاع حكومي' },
      meta: { repair: 'sectors', decision: 'DECISIONS §43 Q3' },
    });
    expect(
      await SusEvent.countDocuments({
        recordType: 'entity',
        recordId: fx.e.gov,
        type: 'edited',
        from: 'حكومي',
        to: 'قطاع حكومي',
      }),
    ).toBe(1);

    // A second run changes nothing.
    expect((await api(fx.t.reem).post('/sustainability/entities/sector-moves')).body).toEqual({
      moved: 0,
      left: 1,
    });
    expect(
      await AuditLog.countDocuments({
        resource: 'sustainability.entities',
        resourceId: fx.e.gov,
        action: 'update',
      }),
    ).toBe(1);
    expect((await api(fx.t.reem).get('/sustainability/meta')).body).toMatchObject({
      needsSector: 1,
      sectorMoves: [],
    });
  });

  it('the legacy figures are the department’s: Operations has no entity view, the executive reads them', async () => {
    const fx = await setup();
    await setSetting('sustainability.sectors', FIVE, SYSTEM_ACTOR);
    expect((await api(fx.t.turki).get('/sustainability/entities?needsSector=1')).status).toBe(403);
    const ceo = (await api(fx.t.ceo).get('/sustainability/meta')).body;
    expect(ceo.needsSector).toBe(2);
    expect(ceo.can.editLists).toBe(false);
    expect((await api(fx.t.ceo).get('/sustainability/entities?needsSector=1')).body.total).toBe(2);
  });
});
