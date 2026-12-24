import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';

/**
 * «تنزيل PDF» for Marketing's plan [MKT §2.1; DECISIONS §52 ط]: the plan for its readers (Marketing, the executive who
 * approves it) with its items, and its state at the top until approved; another department is refused as on the plan's
 * page. Invented data only.
 */
async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const marketing = await makeDepartment('marketing', 'التسويق');
  const sales = await makeDepartment('sales', 'المبيعات');
  const mk = { departmentId: marketing._id };
  const u = {
    hind: await makeUser(
      'hind@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(marketing._id) }],
      mk,
    ),
    lama: await makeUser('lama@eayni.local', [{ role: 'employee' }], mk),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
    reem: await makeUser('reem@eayni.local', [{ role: 'employee' }], { departmentId: sales._id }),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  return { u, t };
}
const get = (token: string, path: string) => request(testApp()).get(`/api/v1${path}`).set(auth(token));
const post = (token: string, path: string, body: object = {}) =>
  request(testApp()).post(`/api/v1${path}`).set(auth(token)).send(body);

describe('«الخطة التسويقية» as a PDF [MKT §2.1; DECISIONS §52 ط]', () => {
  it('Marketing and the executive print it — a draft says so; another department is refused', async () => {
    const { t } = await setup();
    const made = await post(t.hind, '/marketing/plans', {
      kind: 'annual',
      year: 2026,
      title: 'خطة تسويقية تجريبية',
      items: [{ title: 'بند تجريبي للخطة', date: '2026-06-05' }],
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = String(made.body._id);
    for (const who of ['hind', 'lama'] as const) {
      const res = await get(t[who], `/print/marketing.plan/${id}`);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain('خطة تسويقية تجريبية');
      expect(res.text).toContain('بند تجريبي للخطة');
      expect(res.text).toContain(String(made.body.number));
      expect(res.text).toContain('class="ribbon"');
    }
    expect((await post(t.hind, `/marketing/plans/${id}/submit`)).status).toBe(200);
    expect((await get(t.ceo, `/print/marketing.plan/${id}`)).status).toBe(200);
    expect((await get(t.reem, `/print/marketing.plan/${id}`)).status).toBe(403);
  });
});
