import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { auth, testApp } from '../../test/helpers';
import { setup } from '../../test/salesFixtures';

/**
 * «تنزيل PDF» for «العقد الدوري» [SAL §6.3, §7.4; DECISIONS §52 ط]: the contract's summary for the readers of the
 * contract — its representative and the Sales manager; another representative gets 404 and a department without the
 * grant 403, as on the contract's page. Invented data only.
 */
const get = (token: string, path: string) => request(testApp()).get(`/api/v1${path}`).set(auth(token));

describe('«العقد الدوري» as a PDF [SAL §7.4; DECISIONS §52 ط]', () => {
  it('its representative and the manager print it; another representative and Marketing cannot', async () => {
    const { t, customerId } = await setup();
    const made = await request(testApp())
      .post('/api/v1/sales/contracts')
      .set(auth(t.reem))
      .send({ customerId, contractType: 'عقد فرز تجريبي', startDate: '2026-01-01', endDate: '2027-06-30' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = String(made.body._id);
    for (const who of ['reem', 'mgr'] as const) {
      const res = await get(t[who], `/print/sales.contract/${id}`);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain('عقد فرز تجريبي');
      expect(res.text).toContain(String(made.body.code ?? made.body.number));
    }
    expect((await get(t.majed, `/print/sales.contract/${id}`)).status).toBe(404);
    expect((await get(t.lama, `/print/sales.contract/${id}`)).status).toBe(403);
  });
});
