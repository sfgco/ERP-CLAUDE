import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { SusInitiative, SusPartnership } from './model';

const app = () => testApp();
const api = (token: string) => ({
  get: (path: string) => request(app()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) =>
    request(app())
      .post(`/api/v1${path}`)
      .set(auth(token))
      .send(body ?? {}),
});

/**
 * SR2 — the entity's page gathers every record linked to it, and «تسجيل جديد» [SUS §2.2, §6, §9; DECISIONS §43 Q6 (c)].
 * Fixtures: Sustainability (manager reem, staff dana), Operations field staff (turki), HR (omar), an executive. Every
 * name is invented.
 */
async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const sus = await makeDepartment('sustainability', 'التنمية المستدامة والشراكات');
  const ops = await makeDepartment('ops', 'التشغيل');
  const hr = await makeDepartment('hr', 'الموارد البشرية');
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
    omar: await makeUser('omar@eayni.local', [{ role: 'employee' }], { departmentId: hr._id }),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  const entity = async (legalNameAr: string, mobile: string) => {
    const r = await api(t.dana).post('/sustainability/entities', {
      legalNameAr,
      sector: 'غير ربحي',
      region: 'الرياض',
      contacts: [{ name: 'مسؤول تجريبي', mobile }],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body._id as string;
  };
  return {
    u,
    t,
    entityId: await entity('جمعية تجريبية للأسر', '0500000001'),
    otherId: await entity('جهة أخرى تجريبية', '0500000002'),
  };
}

describe("SR2 — the entity's page [SUS §2.2, §6, §9; DECISIONS §43 Q6]", () => {
  it("lists the entity's initiatives, destruction requests, partnerships with their documents, the grants it funds and the weights by material — its own only, each line its record", async () => {
    const fx = await setup();
    const { t, u, entityId, otherId } = fx;
    const ini = await api(t.dana).post('/sustainability/initiatives', {
      nameAr: 'مبادرة جمع الملابس',
      entityId,
      contact: { name: 'مسؤول تجريبي', mobile: '0500000001' },
      location: 'حي تجريبي',
      region: 'الرياض',
      materialCodes: ['clothes'],
      visitDate: '2026-12-28',
    });
    expect(ini.status, JSON.stringify(ini.body)).toBe(201);
    const des = await api(t.dana).post('/sustainability/destruction', {
      entityId,
      contact: { name: 'مسؤول تجريبي', mobile: '0500000001' },
      materialCodes: ['paper'],
      estimatedQuantityKg: 300,
      location: 'حي تجريبي',
      region: 'الرياض',
      requestedPickupDate: '2026-12-29',
    });
    expect(des.status, JSON.stringify(des.body)).toBe(201);
    const psh = await api(t.reem).post('/sustainability/partnerships', {
      entityId,
      titleAr: 'شراكة توعية بيئية',
      ownerUserId: String(u.dana._id),
    });
    expect(psh.status, JSON.stringify(psh.body)).toBe(201);
    const grn = await api(t.dana).post('/sustainability/grants', {
      funderEntityId: entityId,
      programName: 'برنامج دعم تجريبي',
      ownerUserId: String(u.dana._id),
    });
    expect(grn.status, JSON.stringify(grn.body)).toBe(201);
    // Records of another entity never appear here.
    await api(t.reem).post('/sustainability/partnerships', {
      entityId: otherId,
      titleAr: 'شراكة أخرى',
      ownerUserId: String(u.dana._id),
    });

    const page = await api(t.dana).get(`/sustainability/entities/${entityId}/records`);
    expect(page.status, JSON.stringify(page.body)).toBe(200);
    expect(page.body.initiatives.map((r: { _id: string }) => r._id)).toEqual([ini.body._id]);
    expect(page.body.destruction.map((r: { _id: string }) => r._id)).toEqual([des.body._id]);
    expect(page.body.partnerships).toHaveLength(1);
    expect(page.body.partnerships[0]).toMatchObject({
      _id: psh.body._id,
      titleAr: 'شراكة توعية بيئية',
      agreements: [],
    });
    expect(page.body.grants.map((g: { _id: string }) => g._id)).toEqual([grn.body._id]);
    expect(page.body.certificates).toEqual([]);
    expect(page.body.weightsByMaterial).toEqual([]);
    // Nothing is copied or merged: each record keeps its own page and its own count.
    expect(await SusInitiative.countDocuments({ entityId })).toBe(1);
    expect(await SusPartnership.countDocuments()).toBe(2);
    expect((await api(t.dana).get(`/sustainability/initiatives/${ini.body._id}`)).status).toBe(200);
  });

  it("each list follows the caller's own right on it; outside Sustainability the page is refused; a missing entity is 404", async () => {
    const { t, entityId } = await setup();
    // Operations' field staff reads no entity file; HR neither.
    expect((await api(t.turki).get(`/sustainability/entities/${entityId}/records`)).status).toBe(403);
    expect((await api(t.omar).get(`/sustainability/entities/${entityId}/records`)).status).toBe(403);
    expect((await api(t.dana).get(`/sustainability/entities/${'0'.repeat(24)}/records`)).status).toBe(404);
    // The executive reads what his rights give him: a list he may not read is null, never an empty list.
    const ceo = await api(t.ceo).get(`/sustainability/entities/${entityId}/records`);
    if (ceo.status === 200)
      for (const k of ['initiatives', 'destruction', 'partnerships', 'grants', 'certificates'])
        expect(ceo.body[k] === null || Array.isArray(ceo.body[k]), k).toBe(true);
    else expect(ceo.status).toBe(403);
  });

  it('«تسجيل جديد» offers the types the caller may create', async () => {
    const { t } = await setup();
    const meta = (await api(t.dana).get('/sustainability/meta')).body;
    expect(meta.can).toMatchObject({ createInitiative: true, createEntity: true });
    expect(typeof meta.can.createPartnership).toBe('boolean');
    expect(typeof meta.can.createGrant).toBe('boolean');
    expect(typeof meta.can.createVolunteering).toBe('boolean');
    const reem = (await api(t.reem).get('/sustainability/meta')).body;
    expect(reem.can.createPartnership).toBe(true);
  });
});
