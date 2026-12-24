import { describe, expect, it } from 'vitest';
import { opsApi as api, opsSetup } from '../../test/opsFixtures';

/**
 * «تنزيل PDF» for Operations' monthly report [OPS §5, §6; DECISIONS §43 Q10, §52 ط]: the same blocks as its Excel
 * file, for its readers — Operations' manager and the executive — and nobody else (field staff, other departments,
 * Finance), as on the report's page; the live month says it is the live draft. Invented data only.
 */
const riyadhDay = (d = new Date()) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
const period = () => riyadhDay().slice(0, 7);

describe('«التقرير الشهري — التشغيل» as a PDF [OPS §6; DECISIONS §52 ط]', () => {
  it('the manager and the executive print the live month; others are refused; a bad period is 404', async () => {
    const fx = await opsSetup();
    for (const who of ['khalid', 'ceo'] as const) {
      const res = await api(fx.t[who]).get(`/print/ops.monthly/${period()}`);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain('التقرير الشهري — التشغيل');
      expect(res.text).toContain('مسودة حية');
      expect(res.text).toContain('<table class="grid">');
    }
    for (const who of ['turki', 'fahad', 'reem', 'shahad'] as const)
      expect((await api(fx.t[who]).get(`/print/ops.monthly/${period()}`)).status, who).toBe(403);
    expect((await api(fx.t.khalid).get('/print/ops.monthly/2026-13')).status).toBe(404);
    expect((await api(fx.t.khalid).get('/print/ops.monthly-issued/000000000000000000000000')).status).toBe(
      404,
    );
  });
});
