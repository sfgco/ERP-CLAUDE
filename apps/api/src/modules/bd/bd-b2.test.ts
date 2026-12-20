import { describe, expect, it } from 'vitest';
import { riyadhDate } from '../../core/dates/businessDays';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { Target, TargetVersion } from '../../core/targets/model';
import { Invoice } from '../finance/invoices.model';
import { runLowPerformance } from '../governance/targets.service';
import { previousPeriods } from './dashboard';
import { bdApi as api, bdSetup, english, messagesOf, type BdFx } from '../../test/bdFixtures';

/**
 * Business Development b2 [BD §3, §1.2, §1.3, §1.5, §1.7; answers a, e; DECISIONS §35 Q9–Q12, Q28, Q36; ports P1, P3, P4]:
 * BD writes the same records of the one target store Governance writes — one record per cell, a version with the reason
 * and the editor for every change, the other department told; the actual read, never typed; the performance board and the
 * analysis read-only; the low-performance alert reaches BD once. Invented data only.
 */
const year = Number(riyadhDate(new Date()).slice(0, 4));
const month = riyadhDate(new Date()).slice(0, 7);
const lastYear = year - 1;
const target = (fx: BdFx, extra: Record<string, unknown> = {}) => ({
  year,
  periodKind: 'monthly',
  period: month,
  departmentId: String(fx.dept.sales._id),
  measure: 'finance.revenue',
  minValue: 1_000_000,
  maxValue: 1_500_000,
  developmentActions: 'زيارة عشرة عملاء جدد كل أسبوع',
  ...extra,
});
async function invoice(subtotal: number, at: Date) {
  await Invoice.collection.insertOne({ source: 'other', status: 'issued', docType: 'invoice', issueDateTime: at, subtotalHalalas: subtotal, vatTotalHalalas: Math.round(subtotal * 0.15), totalHalalas: Math.round(subtotal * 1.15), remainingHalalas: 0, collectedHalalas: 0, serviceType: 'sortingContract', deletedAt: null, payments: [], lines: [] });
}

describe('BD b2 — «المستهدفات»: the one store, written by BD through the same core service [BD §3; answer a; Q9, Q10]', () => {
  it('BD creates a target; Governance reads the same record; a second record for the cell is refused whoever writes it', async () => {
    const fx = await bdSetup();
    const res = await api(fx.t.raghad).post('/bd/targets', { ...target(fx), actual: 999_999, number: 'TGT-1999-00001', source: 'governance' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.number).toMatch(/^TGT-\d{4}-\d{5}$/);
    expect(res.body).toMatchObject({ source: 'business_development', version: 1, departmentNameAr: 'المبيعات', siteNameAr: 'كل الجمعية' });
    // «المحقق» is read from Finance's approved figures, never typed.
    expect(res.body.actual).not.toBe(999_999);
    const v1 = await TargetVersion.findOne({ targetId: res.body._id }).lean();
    expect(v1).toMatchObject({ version: 1, byRole: 'business_development', byName: 'رغد' });
    // Governance sees the same record on its own screen.
    const asGov = await api(fx.t.ziad).get(`/governance/targets/${res.body._id}`);
    expect(asGov.status, JSON.stringify(asGov.body)).toBe(200);
    expect(asGov.body).toMatchObject({ number: res.body.number, source: 'business_development' });
    // Governance was told of BD's new cell (Q10).
    expect(await Notification.countDocuments({ userId: fx.u.ziad._id, type: 'target.changed', link: `/governance/targets/${res.body._id}` })).toBe(1);
    expect(await Target.countDocuments()).toBe(1);
    // One record per cell, whoever writes the second (Q16): BD again, or Governance.
    const again = await api(fx.t.nawaf).post('/bd/targets', target(fx));
    expect(again.status).toBe(409);
    expect(again.body.error.message).toMatch(/يوجد مستهدف لنفس الفترة/);
    expect((await api(fx.t.ziad).post('/governance/targets', target(fx))).status).toBe(409);
    expect(await Target.countDocuments()).toBe(1);
    expect(await AuditLog.countDocuments({ resource: 'bd.targets', action: 'create' })).toBe(1);
  });

  it('«المنطقة» is an operating or collection site (answer e); every missing field is named in Arabic', async () => {
    const fx = await bdSetup();
    const bySite = await api(fx.t.raghad).post('/bd/targets', target(fx, { siteId: String(fx.site._id) }));
    expect(bySite.status, JSON.stringify(bySite.body)).toBe(201);
    expect(bySite.body.siteNameAr).toBe('موقع الجمع التجريبي');
    const empty = await api(fx.t.raghad).post('/bd/targets', {});
    expect(empty.status).toBe(400);
    expect(messagesOf(empty.body).filter(english)).toEqual([]);
    const swapped = await api(fx.t.raghad).post('/bd/targets', target(fx, { minValue: 10, maxValue: 5, period: `${year}-01` }));
    expect(swapped.status).toBe(400);
  });

  it('BD changes a target with a reason — version 2 by «تطوير الأعمال»; Governance is told; the executive reads and never writes; others are refused', async () => {
    const fx = await bdSetup();
    const created = (await api(fx.t.raghad).post('/bd/targets', target(fx))).body;
    const noReason = await api(fx.t.nawaf).post(`/bd/targets/${created._id}/versions`, { minValue: 1_100_000, maxValue: 1_500_000, version: 1 });
    expect(noReason.status).toBe(400);
    expect(messagesOf(noReason.body).filter(english)).toEqual([]);
    const changed = await api(fx.t.nawaf).post(`/bd/targets/${created._id}/versions`, { minValue: 1_100_000, maxValue: 1_500_000, version: 1, reason: 'رفع الحد الأدنى بعد دخول عقد جديد' });
    expect(changed.status, JSON.stringify(changed.body)).toBe(201);
    expect(changed.body.version).toBe(2);
    expect(changed.body.versions[0]).toMatchObject({ version: 2, byRoleAr: 'تطوير الأعمال', reason: 'رفع الحد الأدنى بعد دخول عقد جديد', previousMin: 1_000_000 });
    // raghad (BD, not the editor) is told with BD's own link; the editor is not.
    expect(await Notification.countDocuments({ userId: fx.u.raghad._id, type: 'target.changed', link: `/bd/targets/${created._id}` })).toBe(1);
    expect(await Notification.countDocuments({ userId: fx.u.nawaf._id, type: 'target.changed' })).toBe(0);
    // A stale version is refused (someone saved in between).
    const stale = await api(fx.t.raghad).post(`/bd/targets/${created._id}/versions`, { minValue: 1_200_000, maxValue: 1_500_000, version: 1, reason: 'تعديل متأخر' });
    expect(stale.status).toBe(409);
    expect((await api(fx.t.ceo).get(`/bd/targets/${created._id}`)).status).toBe(200);
    expect((await api(fx.t.ceo).post(`/bd/targets/${created._id}/versions`, {})).status).toBe(403);
    expect((await api(fx.t.ceo).post('/bd/targets', {})).status).toBe(403);
    for (const who of ['reem', 'admin'] as const) expect((await api(fx.t[who]).get('/bd/targets')).status, who).toBe(403);
    expect((await api(fx.t.reem).post('/bd/targets', {})).status).toBe(403);
  });
});

describe('BD b2 — «لوحة الأداء» and «التحليل والتقارير» [BD §1.2, §1.7; Q36; port P3]', () => {
  it('BD and the executive read the board; its target counts equal the targets list; profitability is computed from Finance', async () => {
    const fx = await bdSetup();
    await api(fx.t.raghad).post('/bd/targets', target(fx));
    for (const who of ['raghad', 'nawaf', 'ceo'] as const) expect((await api(fx.t[who]).get('/bd/dashboard')).status, who).toBe(200);
    for (const who of ['reem', 'sultan', 'admin'] as const) expect((await api(fx.t[who]).get('/bd/dashboard')).status, who).toBe(403);
    const d = (await api(fx.t.raghad).get(`/bd/dashboard?period=${month}`)).body;
    const list = (await api(fx.t.raghad).get(`/bd/targets?period=${month}`)).body;
    for (const s of ['below', 'achieved', 'exceeded', 'no_data', 'no_source']) expect(d.targets.find((c: { key: string }) => c.key === `target_${s}`).value, s).toBe(list.counts[s] ?? 0);
    const revenue = d.financial.find((c: { key: string }) => c.key === 'revenue').value;
    const expenses = d.financial.find((c: { key: string }) => c.key === 'expensesApproved').value;
    expect(d.financial.find((c: { key: string }) => c.key === 'profit').value).toBe(revenue - expenses);
    expect(await AuditLog.countDocuments({ resource: 'bd.dashboard', action: 'view' })).toBeGreaterThan(0);
  });

  it('the analysis groups the period\'s targets by department with the average achievement and a trend over the last periods', async () => {
    const fx = await bdSetup();
    await api(fx.t.raghad).post('/bd/targets', target(fx));
    await api(fx.t.raghad).post('/bd/targets', target(fx, { departmentId: String(fx.dept.ops._id) }));
    const a = (await api(fx.t.nawaf).get(`/bd/analysis?period=${month}`)).body;
    // BD-r هـ: every active department is listed; those without a target in the period say so instead of being left out.
    expect(a.departments.filter((d: { noTargets: boolean }) => !d.noTargets).map((d: { departmentNameAr: string }) => d.departmentNameAr).sort()).toEqual(['التشغيل', 'المبيعات']);
    expect(a.departments.filter((d: { noTargets: boolean }) => d.noTargets).map((d: { departmentNameAr: string }) => d.departmentNameAr).sort()).toEqual(['الحوكمة والرقابة', 'المالية', 'تطوير الأعمال'].sort());
    expect(a.trend).toHaveLength(6);
    expect(a.trend[5].period).toBe(month);
    const one = (await api(fx.t.nawaf).get(`/bd/analysis?period=${month}&departmentId=${fx.dept.sales._id}`)).body;
    expect(one.targets).toHaveLength(1);
    const bad = await api(fx.t.nawaf).get('/bd/analysis?departmentId=123');
    expect(bad.status).toBe(400);
    expect(messagesOf(bad.body).filter(english)).toEqual([]);
    expect(previousPeriods('2026-02', 3)).toEqual(['2025-11', '2025-12', '2026-01']);
    expect(previousPeriods('2026-Q1', 2)).toEqual(['2025-Q3', '2025-Q4']);
    expect(previousPeriods('2026', 2)).toEqual(['2024', '2025']);
  });
});

describe('BD b2 — the low-performance alert reaches BD once [BD §1.5, §5 «المبيعات»; Q28; port P4]', () => {
  it('a period that ended below its minimum: Governance, the department manager and BD are told once — BD with its own link', async () => {
    const fx = await bdSetup();
    const past = (await api(fx.t.raghad).post('/bd/targets', target(fx, { year: lastYear, periodKind: 'yearly', period: String(lastYear), minValue: 5_000_000, maxValue: null }))).body;
    await invoice(1_000_000, new Date(`${lastYear}-06-15T09:00:00+03:00`));
    expect((await runLowPerformance()).alerted).toBe(1);
    expect((await runLowPerformance()).alerted).toBe(0);
    for (const who of ['raghad', 'nawaf', 'fahad'] as const) expect(await Notification.countDocuments({ userId: fx.u[who]._id, type: 'gov.target.low', link: `/bd/targets/${past._id}` }), who).toBe(1);
    expect(await Notification.countDocuments({ userId: fx.u.sultan._id, type: 'gov.target.low' })).toBe(1);
  });
});
