import { describe, expect, it } from 'vitest';
import { riyadhDate } from '../../core/dates/businessDays';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { Target, TargetVersion } from '../../core/targets/model';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Invoice } from '../finance/invoices.model';
import { runLowPerformance } from './targets.service';
import { english, govApi as api, govSetup, messagesOf, type GovFx } from '../../test/govFixtures';

/**
 * Governance g4 [GOV §1.4, §1.5, §1.6; answers a, c; DECISIONS §34 Q16–Q19]: the one target store, Governance's
 * distribution, the department manager's change with a reason, versions, actuals read from the owning module (never
 * typed), achievement and gap, «لا يوجد مصدر للفعلي بهذا التفصيل», the low-performance alert once. Invented data only.
 */
const year = Number(riyadhDate(new Date()).slice(0, 4));
const month = riyadhDate(new Date()).slice(0, 7);
const lastYear = year - 1;
const target = (fx: GovFx, extra: Record<string, unknown> = {}) => ({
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
async function invoice(subtotal: number, at: Date, serviceType = 'sortingContract') {
  await Invoice.collection.insertOne({ source: 'other', status: 'issued', docType: 'invoice', issueDateTime: at, subtotalHalalas: subtotal, vatTotalHalalas: Math.round(subtotal * 0.15), totalHalalas: Math.round(subtotal * 1.15), remainingHalalas: 0, collectedHalalas: 0, serviceType, deletedAt: null, payments: [], lines: [] });
}

describe('GOV g4 — «توزيع المستهدفات» [GOV §1.4]', () => {
  it('Governance creates a target per period, department, site and classification; one record per cell (Q16)', async () => {
    const fx = await govSetup();
    const res = await api(fx.t.ziad).post('/governance/targets', target(fx));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.number).toMatch(/^TGT-\d{4}-\d{5}$/);
    expect(res.body).toMatchObject({ version: 1, periodKindAr: 'شهري', departmentNameAr: 'المبيعات', siteNameAr: 'كل الجمعية', measureAr: 'الإيرادات المعتمدة قبل الضريبة' });
    const again = await api(fx.t.bassam).post('/governance/targets', target(fx));
    expect(again.status).toBe(409);
    expect(again.body.error.message).toMatch(/يوجد مستهدف لنفس الفترة/);
    // A different cell: the sorting contracts only.
    const service = await api(fx.t.ziad).post('/governance/targets', target(fx, { classificationKind: 'service', classificationRef: 'sortingContract', minValue: 400_000 }));
    expect(service.status, JSON.stringify(service.body)).toBe(201);
    expect(service.body.classification).toMatchObject({ kindAr: 'خدمة', ref: 'sortingContract' });
    const yearly = await api(fx.t.ziad).post('/governance/targets', target(fx, { periodKind: 'yearly', period: String(year), minValue: 12_000_000, maxValue: null }));
    expect(yearly.status).toBe(201);
    expect(await Target.countDocuments()).toBe(3);
    expect(await TargetVersion.countDocuments()).toBe(3);
    expect(await AuditLog.countDocuments({ resource: 'governance.targets', action: 'create' })).toBe(3);
  });

  it('every missing field is named in Arabic; the bound a direction needs; refused before the body for others', async () => {
    const fx = await govSetup();
    const empty = await api(fx.t.ziad).post('/governance/targets', {});
    expect(empty.status).toBe(400);
    const msgs = messagesOf(empty.body);
    for (const m of ['السنة مطلوبة', 'اختر الفترة: شهري أو ربع سنوي أو سنوي', 'اختر الإدارة المسؤولة', 'اختر المؤشر']) expect(msgs).toContain(m);
    expect(msgs.filter(english)).toEqual([]);
    const noBounds = await api(fx.t.ziad).post('/governance/targets', target(fx, { minValue: null, maxValue: null }));
    expect(messagesOf(noBounds.body)).toContain('أدخل الحد الأدنى أو الحد الأقصى');
    const noMin = await api(fx.t.ziad).post('/governance/targets', target(fx, { minValue: null, maxValue: 100 }));
    expect(noMin.body.error.message).toBe('أدخل الحد الأدنى: هذا المؤشر كلما زاد كان أفضل');
    const swapped = await api(fx.t.ziad).post('/governance/targets', target(fx, { minValue: 10, maxValue: 5 }));
    expect(swapped.body.error.message).toBe('الحد الأقصى لا يقل عن الحد الأدنى');
    const wrongPeriod = await api(fx.t.ziad).post('/governance/targets', target(fx, { periodKind: 'quarterly', period: month }));
    expect(wrongPeriod.body.error.message).toBe('الفترة لا تطابق السنة ونوع الفترة');
    const unknown = await api(fx.t.ziad).post('/governance/targets', target(fx, { measure: 'x.unknown' }));
    expect(unknown.body.error.message).toBe('المؤشر غير معروف: اختره من القائمة');
    for (const who of ['sultan', 'reem', 'ceo', 'admin'] as const) expect((await api(fx.t[who]).post('/governance/targets', {})).status, who).toBe(403);
  });
});

describe('GOV g4 — «الربط التلقائي بين المستهدفات والنتائج الفعلية» [GOV §1.5; Q17, Q18]', () => {
  it('the actual is Finance\'s approved revenue before VAT; achievement and gap are computed, never stored', async () => {
    const fx = await govSetup();
    const created = (await api(fx.t.ziad).post('/governance/targets', target(fx))).body;
    expect(created).toMatchObject({ actual: 0, status: 'below', achievementBp: 0, gap: 1_000_000 });
    await invoice(600_000, new Date());
    await invoice(200_000, new Date(), 'cleaningContract');
    const view = (await api(fx.t.ziad).get(`/governance/targets/${created._id}`)).body;
    expect(view).toMatchObject({ actual: 800_000, status: 'below', statusAr: 'دون المستهدف', achievementBp: 8000, gap: 200_000 });
    await invoice(900_000, new Date());
    expect((await api(fx.t.ziad).get(`/governance/targets/${created._id}`)).body).toMatchObject({ actual: 1_700_000, status: 'exceeded', statusAr: 'متجاوز', gap: 0 });
    const stored = await Target.findById(created._id).lean();
    expect(stored).not.toHaveProperty('actual');
    // By service: only the sorting contracts.
    const sorting = (await api(fx.t.ziad).post('/governance/targets', target(fx, { classificationKind: 'service', classificationRef: 'sortingContract', minValue: 1_500_000, maxValue: null }))).body;
    expect(sorting).toMatchObject({ actual: 1_500_000, status: 'achieved', statusAr: 'محقق' });
  });

  it('no source at that detail: a site, a material, a quarter of an average — shown, nothing computed', async () => {
    const fx = await govSetup();
    const site = String(fx.site._id);
    const bySite = (await api(fx.t.ziad).post('/governance/targets', target(fx, { siteId: site }))).body;
    expect(bySite).toMatchObject({ status: 'no_source', statusAr: 'لا يوجد مصدر للفعلي بهذا التفصيل', actual: null });
    const material = (await api(fx.t.ziad).post('/governance/targets', target(fx, { classificationKind: 'material', classificationRef: 'ورق', minValue: 10 }))).body;
    expect(material.status).toBe('no_source');
    const list = (await api(fx.t.ziad).get('/governance/targets?status=no_source')).body;
    expect(list.total).toBe(2);
    expect(list.counts.no_source).toBe(2);
  });
});

describe('GOV g4 — the department manager\'s change (answer a) and versions', () => {
  it('the manager changes his department\'s bounds with a reason; Governance is told; history keeps the old values', async () => {
    const fx = await govSetup();
    const created = (await api(fx.t.ziad).post('/governance/targets', target(fx))).body;
    const noReason = await api(fx.t.sultan).post(`/governance/targets/${created._id}/versions`, { minValue: 900_000, maxValue: 1_500_000, version: 1 });
    expect(noReason.status).toBe(400);
    expect(noReason.body.error.message).toBe('اذكر سبب التعديل');
    const changed = await api(fx.t.sultan).post(`/governance/targets/${created._id}/versions`, { minValue: 900_000, maxValue: 1_500_000, version: 1, reason: 'انتهاء عقد عميل كبير هذا الشهر' });
    expect(changed.status, JSON.stringify(changed.body)).toBe(201);
    expect(changed.body).toMatchObject({ version: 2, minValue: 900_000 });
    expect(changed.body.versions[0]).toMatchObject({ version: 2, previousMin: 1_000_000, minValue: 900_000, byName: 'سلطان', byRoleAr: 'مدير الإدارة', reason: 'انتهاء عقد عميل كبير هذا الشهر' });
    expect(changed.body.versions[1]).toMatchObject({ version: 1, minValue: 1_000_000, byRoleAr: 'الحوكمة والرقابة' });
    for (const who of ['ziad', 'bassam', 'hamad'] as const) expect(await Notification.countDocuments({ userId: fx.u[who]._id, type: 'target.changed' }), who).toBe(1);
    // A stale version is refused: someone saved in between.
    const stale = await api(fx.t.ziad).post(`/governance/targets/${created._id}/versions`, { minValue: 950_000, maxValue: 1_500_000, version: 1, reason: 'تصحيح' });
    expect(stale.status).toBe(409);
    // Governance's own change tells the other members, not the editor.
    await api(fx.t.ziad).post(`/governance/targets/${created._id}/versions`, { minValue: 950_000, maxValue: 1_500_000, version: 2, reason: 'تصحيح بعد المراجعة' });
    expect(await Notification.countDocuments({ userId: fx.u.ziad._id, type: 'target.changed' })).toBe(1);
    expect(await Notification.countDocuments({ userId: fx.u.bassam._id, type: 'target.changed' })).toBe(2);
    expect(await TargetVersion.countDocuments({ targetId: created._id })).toBe(3);
  });

  it('another department\'s manager, an employee and the executive cannot change; the manager reads his department only', async () => {
    const fx = await govSetup();
    const sales = (await api(fx.t.ziad).post('/governance/targets', target(fx))).body;
    const ops = (await api(fx.t.ziad).post('/governance/targets', target(fx, { departmentId: String(fx.dept.ops._id) }))).body;
    expect((await api(fx.t.sultan).post(`/governance/targets/${ops._id}/versions`, {})).status).toBe(404);
    expect((await api(fx.t.reem).post(`/governance/targets/${sales._id}/versions`, {})).status).toBe(403);
    expect((await api(fx.t.ceo).post(`/governance/targets/${sales._id}/versions`, {})).status).toBe(403);
    expect((await api(fx.t.sultan).get('/governance/targets')).body.items.map((t: { _id: string }) => t._id)).toEqual([sales._id]);
    expect((await api(fx.t.sultan).get('/governance/targets?mine=true')).body.total).toBe(1);
    expect((await api(fx.t.ceo).get('/governance/targets')).body.total).toBe(2);
    expect((await api(fx.t.reem).get('/governance/targets')).status).toBe(403);
    const bad = await api(fx.t.ziad).get('/governance/targets?status=x&year=abc');
    expect(bad.status).toBe(400);
    expect(messagesOf(bad.body).filter(english)).toEqual([]);
  });
});

describe('GOV g4 — «تنبيهات تلقائية عند انخفاض الأداء عن المستهدف» [GOV §1.6; Q19]', () => {
  it('a period that ended below its minimum tells Governance and the department manager once; a running period is silent until the owner\'s pace', async () => {
    const fx = await govSetup();
    const past = (await api(fx.t.ziad).post('/governance/targets', target(fx, { year: lastYear, periodKind: 'yearly', period: String(lastYear), minValue: 5_000_000, maxValue: null }))).body;
    await invoice(1_000_000, new Date(`${lastYear}-06-15T09:00:00+03:00`));
    const running = (await api(fx.t.ziad).post('/governance/targets', target(fx))).body;
    await invoice(100, new Date());
    expect((await runLowPerformance()).alerted).toBe(1);
    expect((await runLowPerformance()).alerted).toBe(0);
    for (const who of ['ziad', 'bassam', 'sultan'] as const) expect(await Notification.countDocuments({ userId: fx.u[who]._id, type: 'gov.target.low' }), who).toBe(1);
    expect((await Notification.findOne({ type: 'gov.target.low' }).lean())!.link).toBe(`/governance/targets/${past._id}`);
    // The owner's pace threshold (empty by default) makes a running period speak once.
    await setSetting('gov.lowPerformancePaceBp', 8000, SYSTEM_ACTOR);
    const now = new Date(Math.max(Date.now(), new Date(`${month}-10T12:00:00+03:00`).getTime()));
    expect((await runLowPerformance(now)).alerted).toBe(1);
    expect(await Notification.countDocuments({ type: 'gov.target.low', link: `/governance/targets/${running._id}` })).toBeGreaterThan(0);
  });
});
