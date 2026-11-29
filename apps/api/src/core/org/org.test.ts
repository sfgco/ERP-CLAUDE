import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeUser, testApp } from '../../test/helpers';
import { AuditLog } from '../audit/model';
import { setSetting } from '../settings/service';
import { SYSTEM_ACTOR } from '../http/context';

const app = () => testApp();

describe('org structure [HR §3.1] + audit [golden rule 4]', () => {
  it('creates, updates and soft-deletes a department, auditing before/after', async () => {
    await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
    await makeUser('hrm@eayni.local', [{ role: 'hr_manager' }]);
    const t = await loginAs('hrm@eayni.local');
    const created = await request(app())
      .post('/api/v1/org/departments')
      .set(auth(t))
      .send({ code: 'sales', nameAr: 'المبيعات' });
    expect(created.status).toBe(201);
    const dup = await request(app())
      .post('/api/v1/org/departments')
      .set(auth(t))
      .send({ code: 'sales', nameAr: 'مكرر' });
    expect(dup.status).toBe(409);
    const upd = await request(app())
      .patch(`/api/v1/org/departments/${created.body._id}`)
      .set(auth(t))
      .send({ nameAr: 'إدارة المبيعات' });
    expect(upd.body.nameAr).toBe('إدارة المبيعات');
    const del = await request(app()).delete(`/api/v1/org/departments/${created.body._id}`).set(auth(t));
    expect(del.status).toBe(204);
    expect((await request(app()).get('/api/v1/org/departments').set(auth(t))).body.items).toHaveLength(0);
    const logs = await AuditLog.find({ resource: 'org.departments' }).sort({ at: 1 }).lean();
    expect(logs.map((l) => l.action)).toEqual(['create', 'update', 'delete']);
    expect(logs[1].changedFields).toEqual(['nameAr']);
  });

  it('stores sites as GeoJSON points with a geofence radius', async () => {
    await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
    await makeUser('hro@eayni.local', [{ role: 'hr_officer' }]);
    const t = await loginAs('hro@eayni.local');
    const b = await request(app())
      .post('/api/v1/org/branches')
      .set(auth(t))
      .send({ code: 'dmm', nameAr: 'الدمام' });
    const s = await request(app())
      .post('/api/v1/org/sites')
      .set(auth(t))
      .send({
        branchId: b.body._id,
        nameAr: 'المستودع',
        location: { lat: 26.43, lng: 50.1 },
        geofenceRadiusM: 150,
      });
    expect(s.status).toBe(201);
    expect(s.body.location).toEqual({ type: 'Point', coordinates: [50.1, 26.43] });
  });

  /**
   * H4 (deferred from the H1 audit, DECISIONS §21): the remaining master data of «الهيكل التنظيمي» [HR §3.1] —
   * units, branches, positions and sites — through the same generic CRUD: validation, filters, the inactive flag,
   * soft delete, audit, and who may write.
   */
  it('units, branches, positions and sites: create, validate, filter, deactivate, soft-delete — each write audited', async () => {
    await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
    await makeUser('hrm@eayni.local', [{ role: 'hr_manager' }]);
    const t = await loginAs('hrm@eayni.local');
    const api = {
      get: (p: string) => request(app()).get(`/api/v1/org${p}`).set(auth(t)),
      post: (p: string, b: object) => request(app()).post(`/api/v1/org${p}`).set(auth(t)).send(b),
      patch: (p: string, b: object) => request(app()).patch(`/api/v1/org${p}`).set(auth(t)).send(b),
      del: (p: string) => request(app()).delete(`/api/v1/org${p}`).set(auth(t)),
    };
    const ops = (await api.post('/departments', { code: 'ops', nameAr: 'التشغيل' })).body;
    const sales = (await api.post('/departments', { code: 'sales', nameAr: 'المبيعات' })).body;

    // Units belong to a department; the list filters by it.
    expect((await api.post('/units', { nameAr: 'الفرز' })).status).toBe(400); // department required
    expect((await api.post('/units', { departmentId: 'x', nameAr: 'الفرز' })).status).toBe(400);
    expect((await api.post('/units', { departmentId: ops._id, nameAr: 'ا' })).status).toBe(400); // name too short
    const sorting = await api.post('/units', { departmentId: ops._id, nameAr: 'الفرز' });
    expect(sorting.status).toBe(201);
    expect(sorting.body.active).toBe(true);
    await api.post('/units', { departmentId: ops._id, nameAr: 'الجمع الميداني' });
    await api.post('/units', { departmentId: sales._id, nameAr: 'مبيعات الشركات' });
    expect((await api.get('/units')).body.items).toHaveLength(3);
    expect((await api.get(`/units?departmentId=${ops._id}`)).body.items.map((u: { nameAr: string }) => u.nameAr)).toEqual(['الجمع الميداني', 'الفرز']);
    // Deactivating hides the unit from the default list; renaming it later does not switch it back on.
    expect((await api.patch(`/units/${sorting.body._id}`, { active: false })).body.active).toBe(false);
    expect((await api.get(`/units?departmentId=${ops._id}`)).body.items).toHaveLength(1);
    expect((await api.get(`/units?departmentId=${ops._id}&all=true`)).body.items).toHaveLength(2);
    const renamed = await api.patch(`/units/${sorting.body._id}`, { nameAr: 'الفرز والتجهيز' });
    expect(renamed.body).toMatchObject({ nameAr: 'الفرز والتجهيز', active: false });
    expect((await api.get(`/units/${sorting.body._id}`)).body.nameAr).toBe('الفرز والتجهيز');
    expect((await api.del(`/units/${sorting.body._id}`)).status).toBe(204);
    expect((await api.get(`/units/${sorting.body._id}`)).status).toBe(404);
    expect((await api.patch(`/units/${sorting.body._id}`, { nameAr: 'محذوف' })).status).toBe(404);
    expect((await api.del(`/units/${sorting.body._id}`)).status).toBe(404);
    expect((await api.get('/units?all=true')).body.items).toHaveLength(2);

    // Branches: unique code, sorted by code, region and city kept.
    const ruh = await api.post('/branches', { code: 'ruh', nameAr: 'الرياض', region: 'الرياض', city: 'الرياض' });
    expect(ruh.status).toBe(201);
    expect((await api.post('/branches', { code: 'ruh', nameAr: 'مكرر' })).status).toBe(409);
    expect((await api.post('/branches', { code: 'x', nameAr: 'قصير' })).status).toBe(400);
    await api.post('/branches', { code: 'dmm', nameAr: 'الدمام', region: 'الشرقية' });
    expect((await api.get('/branches')).body.items.map((b: { code: string }) => b.code)).toEqual(['dmm', 'ruh']);
    expect((await api.patch(`/branches/${ruh.body._id}`, { address: 'حي الصناعية' })).body).toMatchObject({ address: 'حي الصناعية', city: 'الرياض' });

    // Sites belong to a branch; the geofence can be changed and removed.
    const site = await api.post('/sites', { branchId: ruh.body._id, nameAr: 'مستودع الفرز', location: { lat: 24.7, lng: 46.7 }, geofenceRadiusM: 150 });
    expect(site.status).toBe(201);
    expect((await api.post('/sites', { branchId: ruh.body._id, nameAr: 'خطأ', location: { lat: 124.7, lng: 46.7 } })).status).toBe(400);
    expect((await api.post('/sites', { branchId: ruh.body._id, nameAr: 'خطأ', geofenceRadiusM: -5 })).status).toBe(400);
    expect((await api.get(`/sites?branchId=${ruh.body._id}`)).body.items).toHaveLength(1);
    const moved = await api.patch(`/sites/${site.body._id}`, { location: { lat: 24.8, lng: 46.6 }, geofenceRadiusM: 200 });
    expect(moved.body.location.coordinates).toEqual([46.6, 24.8]);
    expect(moved.body.geofenceRadiusM).toBe(200);

    // Positions: unique code, optional department, filter by department.
    const driver = await api.post('/positions', { code: 'driver', titleAr: 'سائق', departmentId: ops._id, grade: '5' });
    expect(driver.status).toBe(201);
    expect((await api.post('/positions', { code: 'driver', titleAr: 'مكرر' })).status).toBe(409);
    expect((await api.post('/positions', { code: 'rep' })).status).toBe(400); // title required
    await api.post('/positions', { code: 'rep', titleAr: 'مندوب مبيعات', departmentId: sales._id });
    await api.post('/positions', { code: 'clerk', titleAr: 'موظف إداري' });
    expect((await api.get('/positions')).body.items.map((x: { code: string }) => x.code)).toEqual(['clerk', 'driver', 'rep']);
    expect((await api.get(`/positions?departmentId=${ops._id}`)).body.items.map((x: { code: string }) => x.code)).toEqual(['driver']);
    expect((await api.patch(`/positions/${driver.body._id}`, { grade: '6' })).body).toMatchObject({ grade: '6', titleAr: 'سائق' });
    expect((await api.del(`/positions/${driver.body._id}`)).status).toBe(204);
    expect((await api.get('/positions?all=true')).body.items.map((x: { code: string }) => x.code)).toEqual(['clerk', 'rep']);

    // Audit [HR §7.6]: one row per write, with the changed fields on updates.
    const actions = async (resource: string) => (await AuditLog.find({ resource }).sort({ at: 1 }).lean()).map((l) => l.action);
    expect(await actions('org.units')).toEqual(['create', 'create', 'create', 'update', 'update', 'delete']);
    expect(await actions('org.branches')).toEqual(['create', 'create', 'update']);
    expect(await actions('org.sites')).toEqual(['create', 'update']);
    expect(await actions('org.positions')).toEqual(['create', 'create', 'create', 'update', 'delete']);
    const unitUpdates = await AuditLog.find({ resource: 'org.units', action: 'update' }).sort({ at: 1 }).lean();
    expect(unitUpdates.map((l) => l.changedFields)).toEqual([['active'], ['nameAr']]);
  });

  it('who may change the structure [HR §6]: HR writes, every employee reads, nobody else writes', async () => {
    await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
    await makeUser('hrm@eayni.local', [{ role: 'hr_manager' }]);
    const hrm = await loginAs('hrm@eayni.local');
    const dept = (await request(app()).post('/api/v1/org/departments').set(auth(hrm)).send({ code: 'ops', nameAr: 'التشغيل' })).body;
    const branch = (await request(app()).post('/api/v1/org/branches').set(auth(hrm)).send({ code: 'ruh', nameAr: 'الرياض' })).body;
    await makeUser('hro@eayni.local', [{ role: 'employee' }, { role: 'hr_officer' }]);
    await makeUser('emp@eayni.local', [{ role: 'employee' }]);
    await makeUser('dm@eayni.local', [{ role: 'employee' }, { role: 'department_manager', departmentId: String(dept._id) }], { departmentId: dept._id });
    await makeUser('fm@eayni.local', [{ role: 'employee' }, { role: 'finance_manager' }]);
    await makeUser('exec@eayni.local', [{ role: 'employee' }, { role: 'executive' }]);
    const bodies: Record<string, object> = {
      units: { departmentId: dept._id, nameAr: 'وحدة' },
      branches: { code: 'jed', nameAr: 'جدة' },
      sites: { branchId: branch._id, nameAr: 'موقع' },
      positions: { code: 'pos', titleAr: 'مسمى' },
    };
    for (const who of ['emp', 'dm', 'fm', 'exec']) {
      const t = await loginAs(`${who}@eayni.local`);
      for (const [path, body] of Object.entries(bodies)) {
        expect((await request(app()).get(`/api/v1/org/${path}`).set(auth(t))).status, `${who} reads ${path}`).toBe(200);
        expect((await request(app()).post(`/api/v1/org/${path}`).set(auth(t)).send(body)).status, `${who} must not create ${path}`).toBe(403);
      }
      expect((await request(app()).patch(`/api/v1/org/branches/${branch._id}`).set(auth(t)).send({ nameAr: 'تغيير' })).status, `${who} edit`).toBe(403);
      expect((await request(app()).delete(`/api/v1/org/branches/${branch._id}`).set(auth(t))).status, `${who} delete`).toBe(403);
    }
    const hro = await loginAs('hro@eayni.local');
    for (const [path, body] of Object.entries(bodies))
      expect((await request(app()).post(`/api/v1/org/${path}`).set(auth(hro)).send(body)).status, `hr_officer creates ${path}`).toBe(201);
    expect((await request(app()).get('/api/v1/org/units')).status).toBe(401);
  });
});
