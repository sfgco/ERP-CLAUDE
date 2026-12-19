import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, testApp } from '../../test/helpers';
import { setup } from '../../test/salesFixtures';
import type { AuthedRequest } from '../../core/http/context';
import { Customer } from '../crm/model';
import { salesHome } from './service';

/**
 * The Sales home «الواجهة الرئيسية» [SAL §10.2, §18]: «متابعات مستحقة» is counted to the end of today in Riyadh, not to the
 * end of the UTC day (finding C14 of the insights plan). Every customer and number here is invented.
 */
const app = () => testApp();
const as = (token: string) => ({
  post: (p: string, b?: object) =>
    request(app())
      .post(`/api/v1${p}`)
      .set(auth(token))
      .send(b ?? {}),
});

describe('Sales home — «متابعات مستحقة» counts to the end of the Riyadh day [SAL §10.2, §18]', () => {
  it('counts a follow-up due later today in Riyadh, and not one due after midnight, on either side of 03:00', async () => {
    const ctx = await setup();
    const { t, u } = ctx;
    // Four more customers of reem, each with one follow-up moment. The 11th of December 2026 in Riyadh runs from
    // 2026-12-10T21:00Z to 2026-12-11T21:00Z.
    const moments = {
      overdue: '2026-12-10T12:00:00.000Z', // yesterday afternoon
      thisMorning: '2026-12-11T06:00:00.000Z', // 09:00 on the 11th
      lastInstant: '2026-12-11T20:59:59.999Z', // 23:59:59.999 on the 11th
      nextDay: '2026-12-11T21:00:00.000Z', // 00:00 on the 12th
    };
    let n = 0;
    for (const when of Object.values(moments)) {
      n += 1;
      const c = await as(t.reem).post('/crm/customers', {
        nameAr: `عميل متابعة ${n}`,
        source: 'field_visits',
        phone: `050000000${n}`,
      });
      expect(c.status, JSON.stringify(c.body)).toBe(201);
      await Customer.updateOne({ _id: c.body._id }, { $set: { nextFollowUpAt: new Date(when) } });
    }
    await Customer.updateOne({ _id: ctx.customerId }, { $unset: { nextFollowUpAt: 1 } });
    const req = {
      auth: { user: u.reem, roleCodes: ['employee'] },
      authz: { resource: 'sales.opportunities', action: 'view', scope: 'own', departmentIds: [] },
    } as unknown as AuthedRequest;
    // 00:30 in Riyadh on the 11th — still the 10th in UTC, where the old count stopped at 02:59 Riyadh and missed
    // this morning's follow-up.
    expect((await salesHome(req, {}, new Date('2026-12-10T21:30:00.000Z'))).followUpsDue).toBe(3);
    // 02:59 and 03:00 in Riyadh: the UTC day turns between them; the count does not.
    expect((await salesHome(req, {}, new Date('2026-12-10T23:59:00.000Z'))).followUpsDue).toBe(3);
    expect((await salesHome(req, {}, new Date('2026-12-11T00:00:00.000Z'))).followUpsDue).toBe(3);
    // Noon, and the last instant of the day.
    expect((await salesHome(req, {}, new Date('2026-12-11T09:00:00.000Z'))).followUpsDue).toBe(3);
    expect((await salesHome(req, {}, new Date('2026-12-11T20:59:59.999Z'))).followUpsDue).toBe(3);
    // The first instant of the 12th: its midnight follow-up is due now.
    expect((await salesHome(req, {}, new Date('2026-12-11T21:00:00.000Z'))).followUpsDue).toBe(4);
    // The evening before (the 10th in Riyadh): only yesterday's.
    expect((await salesHome(req, {}, new Date('2026-12-10T20:59:59.999Z'))).followUpsDue).toBe(1);
  });
});
