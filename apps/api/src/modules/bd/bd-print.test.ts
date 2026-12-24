import { describe, expect, it } from 'vitest';
import { bdApi as api, bdSetup, dayFromToday } from '../../test/bdFixtures';

/**
 * «تنزيل PDF» for Business Development's documents [BD §3, §4; DECISIONS §35, §52 ط]: «مشروع التطوير» — BD, the
 * executive, the responsible and the concerned manager; anyone else 404 — and BD's notices: BD's desk copy for BD and
 * the executive, the recipient's copy for whom it reached. Invented data only.
 */
const print = (token: string, kind: string, id: string) => api(token).get(`/print/${kind}/${id}`);

describe('«مشروع التطوير» as a PDF [BD §3; DECISIONS §52 ط]', () => {
  it('its readers print it with Finance’s figures read, others are refused', async () => {
    const fx = await bdSetup();
    const made = await api(fx.t.raghad).post('/bd/projects', {
      nameAr: 'مشروع تطويري تجريبي',
      goal: 'هدف تجريبي للمشروع',
      departmentId: String(fx.dept.sales._id),
      responsibleUserId: String(fx.u.reem._id),
      startDate: dayFromToday(0),
      endDate: dayFromToday(30),
      plannedBudgetHalalas: 2_500_000,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = String(made.body._id);
    for (const who of ['raghad', 'nawaf', 'ceo', 'reem', 'sultan'] as const) {
      const res = await print(fx.t[who], 'bd.project', id);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain('مشروع تطويري تجريبي');
      expect(res.text).toContain(String(made.body.number));
      expect(res.text).toContain('25,000.00');
    }
    for (const who of ['rashed', 'majed', 'admin'] as const)
      expect((await print(fx.t[who], 'bd.project', id)).status, who).toBe(404);
  });
});

describe('BD notices as a PDF [BD §4; DECISIONS §52 ط]', () => {
  it('BD and the executive print the desk copy; the recipients print theirs; others are refused', async () => {
    const fx = await bdSetup();
    const sent = await api(fx.t.raghad).post('/bd/notices', {
      recipientKind: 'employee',
      recipientUserIds: [String(fx.u.reem._id)],
      title: 'تذكير تجريبي من تطوير الأعمال',
      body: 'نص تجريبي للتذكير',
      type: 'reminder',
    });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    const id = String(sent.body._id);
    for (const who of ['raghad', 'ceo'] as const)
      expect((await print(fx.t[who], 'bd.notice', id)).status, who).toBe(200);
    for (const who of ['reem', 'ziad', 'admin'] as const)
      expect((await print(fx.t[who], 'bd.notice', id)).status, who).toBe(403);
    const mine = await print(fx.t.reem, 'bd.my-notice', id);
    expect(mine.status, mine.text).toBe(200);
    expect(mine.text).toContain('نص تجريبي للتذكير');
    for (const who of ['majed', 'rashed'] as const)
      expect((await print(fx.t[who], 'bd.my-notice', id)).status, who).toBe(404);
  });
});
