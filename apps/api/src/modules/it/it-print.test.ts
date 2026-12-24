import { describe, expect, it } from 'vitest';
import { makeEmployee } from '../../test/financeFixtures';
import { day, itApi as api, itSetup } from '../../test/itFixtures';

/**
 * «تنزيل PDF» for «نموذج عهدة الجهاز» [IT §7.3; DECISIONS §52 ط]: IT's readers print the custody form of a device held
 * by an employee (the executive reads too); the holder, another manager, Finance and the system admin are refused as on
 * the asset's page; a device nobody holds has no form. The cost is never printed. Invented data only.
 */
const print = (token: string, id: string) => api(token).get(`/print/it.asset-custody/${id}`);

describe('«نموذج عهدة الجهاز» as a PDF [IT §7.3; DECISIONS §52 ط]', () => {
  it('IT prints the form of a held device; others are refused; a free device has none', async () => {
    const fx = await itSetup();
    const made = await api(fx.t.mohammed).post('/it/assets', {
      typeCode: 'laptop',
      brand: 'شركة مصنعة تجريبية',
      model: 'طراز تجريبي',
      serialNumber: 'SN-PRINT-0001',
      receivedAt: day(-30),
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = String(made.body._id);
    expect((await print(fx.t.mohammed, id)).status).toBe(400);
    const omar = await makeEmployee(fx.u.omar, fx.dept.ops._id, 851);
    const out = await api(fx.t.mohammed).post(`/it/assets/${id}/moves`, {
      kind: 'assign',
      employeeId: String(omar._id),
    });
    expect(out.status, JSON.stringify(out.body)).toBe(200);
    for (const who of ['mohammed', 'faisal', 'ceo'] as const) {
      const res = await print(fx.t[who], id);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain('نموذج عهدة جهاز');
      expect(res.text).toContain('SN-PRINT-0001');
      expect(res.text).toContain(omar.fullNameAr);
      // The acknowledgment comes from IT's setting (our text by default).
      expect(res.text).toContain('أقرّ أنا الموقّع أدناه');
    }
    for (const who of ['omar', 'khalid', 'shahad', 'admin'] as const)
      expect((await print(fx.t[who], id)).status, who).toBe(403);
  });
});
