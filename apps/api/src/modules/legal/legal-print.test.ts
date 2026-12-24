import { describe, expect, it } from 'vitest';
import { AuditLog } from '../../core/audit/model';
import { legalApi as api, legalSetup, sendLegal } from '../../test/legalFixtures';

/**
 * «تنزيل PDF» for «الطلب القانوني» [LEG §1–§3; DECISIONS §33 answer d, §52 ط]: the request's circle prints it — its
 * sender, his department's manager, the legal officer — and no one else: another employee of the department and another
 * sending department get 404, the executive, the system admin and a department with no place 403. Every print is a
 * sensitive download. Every name and text is invented.
 */
const print = (token: string, id: string) => api(token).get(`/print/legal.request/${id}`);

describe('«الطلب القانوني» as a PDF [LEG §2; DECISIONS §52 ط]', () => {
  it('the circle prints it; everyone else is refused as on the request’s page', async () => {
    const fx = await legalSetup();
    const a = await sendLegal(fx.t.ziad);
    for (const who of ['ziad', 'bassam', 'maha', 'layan'] as const) {
      const res = await print(fx.t[who], a._id);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain('طلب قانوني');
      expect(res.text).toContain(a.number);
      expect(res.text).toContain('نرجو مراجعة البنود الأساسية في العقد التجريبي');
      if (a.replyToken) expect(res.text).not.toContain(a.replyToken);
    }
    for (const who of ['hamad', 'raghad'] as const)
      expect((await print(fx.t[who], a._id)).status, who).toBe(404);
    for (const who of ['ceo', 'admin', 'reem'] as const)
      expect((await print(fx.t[who], a._id)).status, who).toBe(403);
    const audits = await AuditLog.find({
      action: 'download',
      resource: 'legal.requests',
      resourceId: a._id,
    }).lean();
    expect(audits).toHaveLength(4);
    expect(audits.every((x) => x.sensitive)).toBe(true);
  });
});
