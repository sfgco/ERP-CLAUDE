import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { riyadhPeriod } from '../../core/kpi/service';
import { ensureCodingRegistry } from '../../core/coding';

/**
 * «تنزيل PDF» for Sustainability's monthly report [SUS §4, §14; DECISIONS §47 NUM2, §52 ط]: the live month for the
 * department and the executive, saying it has no official code; an issued copy with its code; another department is
 * refused as on the report's page. Invented data only.
 */
async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  await ensureCodingRegistry();
  const sus = await makeDepartment('sustainability', 'التنمية المستدامة والشراكات');
  const hr = await makeDepartment('hr', 'الموارد البشرية');
  const u = {
    reem: await makeUser(
      'reem@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(sus._id) }],
      { departmentId: sus._id },
    ),
    sara: await makeUser('sara@eayni.local', [{ role: 'employee' }], { departmentId: sus._id }),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
    omar: await makeUser('omar@eayni.local', [{ role: 'employee' }], { departmentId: hr._id }),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  return { t };
}
const get = (token: string, path: string) => request(testApp()).get(`/api/v1${path}`).set(auth(token));
const previousMonth = (m: string) => {
  const [y, mm] = m.split('-').map(Number);
  return mm === 1 ? `${y - 1}-12` : `${y}-${String(mm - 1).padStart(2, '0')}`;
};

describe('«التقرير الشهري» of Sustainability as a PDF [SUS §4; DECISIONS §52 ط]', () => {
  it('the live month and an issued copy for the department and the executive; HR is refused', async () => {
    const { t } = await setup();
    const last = previousMonth(riyadhPeriod());
    for (const who of ['reem', 'sara', 'ceo'] as const) {
      const res = await get(t[who], `/print/sustainability.monthly/${last}`);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain('التقرير الشهري لقسم التنمية المستدامة والشراكات');
      expect(res.text).toContain('بلا رقم رسمي');
    }
    expect((await get(t.omar, `/print/sustainability.monthly/${last}`)).status).toBe(403);
    expect((await get(t.reem, '/print/sustainability.monthly/2026-13')).status).toBe(404);

    const issued = await request(testApp())
      .post('/api/v1/sustainability/reports/issued')
      .set(auth(t.reem))
      .send({ kind: 'monthly', period: last });
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    const copy = await get(t.sara, `/print/sustainability.monthly-issued/${issued.body._id}`);
    expect(copy.status, copy.text).toBe(200);
    expect(copy.text).toContain(String(issued.body.code));
    expect(copy.text).not.toContain('بلا رقم رسمي');
    expect((await get(t.omar, `/print/sustainability.monthly-issued/${issued.body._id}`)).status).toBe(403);
    // The live month now names its issued copy.
    expect((await get(t.reem, `/print/sustainability.monthly/${last}`)).text).toContain(
      String(issued.body.code),
    );
  });
});
