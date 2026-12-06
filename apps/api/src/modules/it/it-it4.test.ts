import { describe, expect, it } from 'vitest';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { Task } from '../../core/tasks/model';
import { Party } from '../../core/parties/model';
import { upload } from '../../test/financeFixtures';
import { day, itApi as api, itSetup, type ItFx } from '../../test/itFixtures';
import { ItProject } from './projects.model';

/**
 * IT it4 — «إدارة المشاريع» [IT §7.2; DECISIONS §32 Q7–Q10]. Every project, task, amount and name is invented.
 */
type Project = {
  _id: string;
  number: string;
  state: string;
  stateAr: string;
  progress: { computed: number | null; manual: { percent: number; reason: string } | null; value: number | null; tasks: { total: number; done: number; late: number } };
  health: { onSchedule: boolean | null; lateTasks: number; missingRequirements: number; tested: boolean; delivered: boolean; deliverables: { total: number; approved: number; waiting: number } };
  items: { _id: string; kind: string; open: boolean; stateAr: string }[];
  deliverables: { _id: string; title: string; state: string; stateAr: string; canDecide: boolean; history: unknown[] }[];
  tests: unknown[];
  spend: unknown;
  remainingHalalas: number | null;
  can: { edit: boolean; budget: boolean; moveTo: string[] };
  warnings?: string[];
};
const body = (fx: ItFx, extra: Record<string, unknown> = {}) => ({
  nameAr: 'تطوير نظام الحجز الداخلي',
  description: 'نظام لحجز قاعات الاجتماعات والسيارات بدل الجداول',
  managerUserId: String(fx.u.mohammed._id),
  startDate: day(-30),
  dueDate: day(60),
  budgetHalalas: 5_000_000,
  ...extra,
});
async function project(fx: ItFx, extra: Record<string, unknown> = {}) {
  const res = await api(fx.t.faisal).post('/it/projects', body(fx, extra));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Project;
}
const get = async (fx: ItFx, id: string, who: keyof ItFx['t'] = 'faisal') => (await api(fx.t[who]).get(`/it/projects/${id}`)).body as Project;
async function task(fx: ItFx, p: Project, extra: Record<string, unknown> = {}) {
  const res = await api(fx.t.faisal).post('/tasks', { title: 'تحليل المتطلبات', assigneeId: String(fx.u.turki._id), dueAt: new Date(Date.now() + 5 * 86_400_000).toISOString(), source: { type: 'it_project', id: p.number }, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { _id: string };
}

describe('IT it4 — projects: who may do what [IT §7.2; plan §5.2; DECISIONS §32 Q7]', () => {
  it('the IT manager creates; the project manager or the IT manager writes; IT staff and the executive read; others are refused — before the body is read', async () => {
    const fx = await itSetup();
    for (const who of ['mohammed', 'ceo', 'omar', 'khalid'] as const) {
      const res = await api(fx.t[who]).post('/it/projects', {});
      expect(res.status, who).toBe(403);
    }
    expect((await api(fx.t.ceo).post('/it/projects', {})).body.error.message).toContain('تعتمد مخرجاتها');
    const bad = await api(fx.t.faisal).post('/it/projects', {});
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.map((d: { path: string }) => d.path)).toEqual(expect.arrayContaining(['nameAr', 'description', 'managerUserId', 'startDate', 'dueDate']));
    expect((await api(fx.t.faisal).post('/it/projects', body(fx, { managerUserId: String(fx.u.omar._id) }))).body.error.message).toContain('من موظفي التقنية');
    expect((await api(fx.t.faisal).post('/it/projects', body(fx, { dueDate: day(-40) }))).body.error.message).toContain('بعد تاريخ البداية');
    const p = await project(fx);
    expect(p.number).toMatch(/^ITP-\d{4}-00001$/);
    expect(p.stateAr).toBe('مخطط');
    expect(await Notification.countDocuments({ userId: fx.u.mohammed._id, link: `/it/projects/${p._id}` })).toBe(1);
    for (const who of ['mohammed', 'turki', 'ceo'] as const) expect((await api(fx.t[who]).get(`/it/projects/${p._id}`)).status).toBe(200);
    for (const who of ['omar', 'khalid', 'shahad'] as const) expect((await api(fx.t[who]).get('/it/projects')).status).toBe(403);
    // turki is IT staff but not the project's manager: refused (403) even with an empty body.
    const other = await api(fx.t.turki).post(`/it/projects/${p._id}/items`, {});
    expect(other.status).toBe(403);
    expect(other.body.error.message).toContain('«مهامي»');
    expect((await api(fx.t.ceo).patch(`/it/projects/${p._id}`, {})).status).toBe(403);
    // The project manager edits; the budget and the manager are the IT manager's.
    expect((await api(fx.t.mohammed).patch(`/it/projects/${p._id}`, { notes: 'تم الاتفاق على النطاق' })).status).toBe(200);
    const budget = await api(fx.t.mohammed).patch(`/it/projects/${p._id}`, { budgetHalalas: 1 });
    expect(budget.status).toBe(403);
    expect(budget.body.error.message).toContain('الميزانية المعتمدة');
    expect((await api(fx.t.faisal).patch(`/it/projects/${p._id}`, { budgetHalalas: 6_000_000 })).status).toBe(200);
    expect(await AuditLog.countDocuments({ resource: 'it.projects', resourceId: p._id })).toBe(3);
  });
});

describe('IT it4 — progress, schedule, blockers, risks, requirements, tests [IT §7.2 KPI; DECISIONS §32 Q8]', () => {
  it('«نسبة الإنجاز» is computed from the project\'s tasks in the one store; a manual figure needs a reason, and both are shown', async () => {
    const fx = await itSetup();
    const p = await project(fx);
    expect((await get(fx, p._id)).progress).toMatchObject({ computed: null, manual: null, value: null });
    const a = await task(fx, p);
    await task(fx, p, { title: 'تصميم الشاشات' });
    const c = await task(fx, p, { title: 'مهمة أُلغيت' });
    await Task.updateOne({ _id: a._id }, { $set: { status: 'done' } });
    await Task.updateOne({ _id: c._id }, { $set: { status: 'cancelled' } });
    expect((await get(fx, p._id)).progress).toMatchObject({ computed: 50, value: 50, tasks: { total: 2, done: 1 } });
    expect((await api(fx.t.mohammed).post(`/it/projects/${p._id}/progress`, { manualPercent: 70, reason: '' })).status).toBe(400);
    const manual = await api(fx.t.mohammed).post(`/it/projects/${p._id}/progress`, { manualPercent: 70, reason: 'أُنجز جزء كبير خارج المهام المسجلة' });
    expect(manual.body.progress).toMatchObject({ computed: 50, manual: { percent: 70 }, value: 70 });
    const back = await api(fx.t.mohammed).post(`/it/projects/${p._id}/progress`, { manualPercent: null, reason: 'العودة إلى النسبة المحسوبة' });
    expect(back.body.progress).toMatchObject({ manual: null, value: 50 });
    // A task cannot link to a project that does not exist.
    expect((await api(fx.t.faisal).post('/tasks', { title: 'مهمة', source: { type: 'it_project', id: 'ITP-2026-99999' }, assigneeId: String(fx.u.turki._id) })).status).toBe(400);
  });

  it('the five §7.2 questions: on schedule, late tasks, requirements not provided, tested before launch, delivered and approved', async () => {
    const fx = await itSetup();
    const p = await project(fx, { startDate: day(-50), dueDate: day(50) });
    // Half the time gone with nothing done: off schedule.
    expect((await get(fx, p._id)).health).toMatchObject({ onSchedule: false, lateTasks: 0, missingRequirements: 0, tested: false, delivered: false });
    const late = await task(fx, p, { dueAt: new Date(Date.now() - 2 * 86_400_000).toISOString() });
    expect((await get(fx, p._id)).health.lateTasks).toBe(1);
    await Task.updateOne({ _id: late._id }, { $set: { status: 'done' } });
    expect((await get(fx, p._id)).health).toMatchObject({ onSchedule: true, lateTasks: 0 });
    const req = await api(fx.t.mohammed).post(`/it/projects/${p._id}/items`, { kind: 'requirement', title: 'صلاحية الوصول إلى خادم الاختبار' });
    expect(req.status).toBe(201);
    expect(req.body.health.missingRequirements).toBe(1);
    const item = (req.body as Project).items[0];
    expect(item.stateAr).toBe('لم يتم توفيره');
    expect((await api(fx.t.mohammed).post(`/it/projects/${p._id}/items/${item._id}/close`, { note: '' })).status).toBe(400);
    const provided = await api(fx.t.mohammed).post(`/it/projects/${p._id}/items/${item._id}/close`, { note: 'وفّرها مدير التقنية' });
    expect(provided.body.health.missingRequirements).toBe(0);
    expect(provided.body.items[0]).toMatchObject({ open: false, stateAr: 'تم توفيره' });
    expect((await api(fx.t.mohammed).post(`/it/projects/${p._id}/items/${item._id}/close`, { note: 'مرة أخرى' })).body.error.message).toContain('مُغلق من قبل');
    await api(fx.t.mohammed).post(`/it/projects/${p._id}/items`, { kind: 'blocker', title: 'تأخر توريد الخادم' });
    await api(fx.t.mohammed).post(`/it/projects/${p._id}/items`, { kind: 'risk', title: 'احتمال تغيير المتطلبات', details: 'احتمال متوسط' });
    const withItems = await get(fx, p._id);
    expect(withItems.items.map((i) => i.stateAr)).toEqual(['تم توفيره', 'قائم', 'قائم']);
    expect((await api(fx.t.mohammed).post(`/it/projects/${p._id}/tests`, { day: day(2), scope: 'اختبار القبول', result: 'passed' })).body.error.message).toContain('المستقبل');
    await api(fx.t.mohammed).post(`/it/projects/${p._id}/tests`, { day: day(-1), scope: 'اختبار القبول', result: 'failed', notes: 'خطأ في الحجز المتكرر' });
    expect((await get(fx, p._id)).health.tested).toBe(false);
    const passed = await api(fx.t.mohammed).post(`/it/projects/${p._id}/tests`, { day: day(0), scope: 'إعادة اختبار القبول', result: 'passed' });
    expect(passed.body.health.tested).toBe(true);
    expect(passed.body.tests).toHaveLength(2);
  });
});

describe('IT it4 — deliverables and completion [IT §7.2 «الاعتماد / قبول الإدارة للمخرجات»; DECISIONS §32 Q7, Q10]', () => {
  it('the project manager submits; the executive approves or returns with a reason; the project manager never approves his own; «مكتمل» waits for every approval', async () => {
    const fx = await itSetup();
    const p = await project(fx);
    expect((await api(fx.t.mohammed).post(`/it/projects/${p._id}/state`, { state: 'completed' })).body.error.message).toContain('من «مخطط» إلى «مكتمل»');
    expect((await api(fx.t.mohammed).post(`/it/projects/${p._id}/state`, { state: 'in_progress' })).body.stateAr).toBe('قيد التنفيذ');
    expect((await api(fx.t.mohammed).post(`/it/projects/${p._id}/state`, { state: 'completed' })).body.error.message).toContain('أضف مخرجات المشروع');
    await api(fx.t.mohammed).post(`/it/projects/${p._id}/deliverables`, { title: 'النظام منشوراً على الخادم' });
    const two = await api(fx.t.mohammed).post(`/it/projects/${p._id}/deliverables`, { title: 'دليل المستخدم', dueDate: day(50) });
    const [d1, d2] = (two.body as Project).deliverables;
    expect(d1.stateAr).toBe('قيد الإعداد');
    // Deciding is the executive's — even the IT manager is refused, before the body is read.
    for (const who of ['faisal', 'mohammed', 'turki'] as const) expect((await api(fx.t[who]).post(`/it/projects/${p._id}/deliverables/${d1._id}/decide`, {})).status).toBe(403);
    expect((await api(fx.t.ceo).post(`/it/projects/${p._id}/deliverables/${d1._id}/decide`, { approve: true })).body.error.message).toContain('ليس بانتظار الاعتماد');
    const file = await upload(fx.t.mohammed, 'release-notes.pdf');
    const sub = await api(fx.t.mohammed).post(`/it/projects/${p._id}/deliverables/${d1._id}/submit`, { note: 'نُشر الإصدار الأول', attachmentIds: [file] });
    expect(sub.status, JSON.stringify(sub.body)).toBe(200);
    expect(sub.body.deliverables[0].stateAr).toBe('بانتظار الاعتماد');
    expect(await Notification.countDocuments({ type: 'it.project.deliverable_submitted', userId: fx.u.ceo._id })).toBe(1);
    expect((await api(fx.t.mohammed).post(`/it/projects/${p._id}/deliverables/${d1._id}/submit`, {})).body.error.message).toContain('بانتظار الاعتماد');
    expect((await get(fx, p._id, 'ceo')).deliverables[0].canDecide).toBe(true);
    expect((await api(fx.t.ceo).post(`/it/projects/${p._id}/deliverables/${d1._id}/decide`, { approve: false })).body.error.message).toContain('سبب الإعادة');
    const returned = await api(fx.t.ceo).post(`/it/projects/${p._id}/deliverables/${d1._id}/decide`, { approve: false, reason: 'ينقصه اختبار الحمل' });
    expect(returned.body.deliverables[0].stateAr).toBe('مُعاد للتعديل');
    expect(await Notification.countDocuments({ type: 'it.project.deliverable_decided', userId: fx.u.mohammed._id })).toBe(1);
    await api(fx.t.mohammed).post(`/it/projects/${p._id}/deliverables/${d1._id}/submit`, { note: 'أُضيف اختبار الحمل' });
    expect((await api(fx.t.ceo).post(`/it/projects/${p._id}/deliverables/${d1._id}/decide`, { approve: true })).body.deliverables[0].stateAr).toBe('معتمد');
    const blocked = await api(fx.t.mohammed).post(`/it/projects/${p._id}/state`, { state: 'completed' });
    expect(blocked.body.error.message).toContain('دليل المستخدم');
    await api(fx.t.mohammed).post(`/it/projects/${p._id}/deliverables/${d2._id}/submit`, {});
    await api(fx.t.ceo).post(`/it/projects/${p._id}/deliverables/${d2._id}/decide`, { approve: true });
    // No passing test recorded: completion goes through with the warning (Q10).
    const done = await api(fx.t.mohammed).post(`/it/projects/${p._id}/state`, { state: 'completed' });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ stateAr: 'مكتمل', health: { delivered: true, tested: false }, warnings: ['لم يُسجَّل اختبار ناجح للنظام قبل إطلاقه'] });
    expect((await ItProject.findById(p._id).lean())?.deliverables?.[0]?.history).toHaveLength(5);
    // A completed project does not change.
    expect((await api(fx.t.faisal).patch(`/it/projects/${p._id}`, { notes: 'تعديل' })).body.error.message).toContain('مكتمل');
    expect((await api(fx.t.mohammed).post(`/it/projects/${p._id}/state`, { state: 'in_progress' })).status).toBe(400);
  });

  it('the project manager never approves his own deliverables, even as an executive; cancelling needs a reason', async () => {
    const fx = await itSetup();
    // The executive is reached as a project manager only through the data (an IT manager naming him is refused by the API).
    const p = await project(fx, { managerUserId: String(fx.u.faisal._id) });
    const d = (await api(fx.t.faisal).post(`/it/projects/${p._id}/deliverables`, { title: 'تقرير الإغلاق' })).body.deliverables[0];
    await api(fx.t.faisal).post(`/it/projects/${p._id}/deliverables/${d._id}/submit`, {});
    expect((await get(fx, p._id, 'ceo')).deliverables[0].canDecide).toBe(true);
    await ItProject.updateOne({ _id: p._id }, { $set: { managerUserId: fx.u.ceo._id } });
    const own = await api(fx.t.ceo).post(`/it/projects/${p._id}/deliverables/${d._id}/decide`, { approve: true });
    expect(own.status).toBe(403);
    expect(own.body.error.message).toContain('لا يعتمد مدير المشروع');
    expect((await api(fx.t.faisal).post(`/it/projects/${p._id}/state`, { state: 'cancelled' })).body.error.message).toContain('سبب الإلغاء');
    expect((await api(fx.t.faisal).post(`/it/projects/${p._id}/state`, { state: 'cancelled', reason: 'أُلغي لتغيّر الأولويات' })).body.stateAr).toBe('ملغي');
  });
});

describe('IT it4 — the budget and Finance [FIN §11; DECISIONS §32 Q9]', () => {
  it('the budget is information; Finance\'s approved spend on requests linked to the project and the remainder are read from Finance', async () => {
    const fx = await itSetup();
    const p = await project(fx, { budgetHalalas: 500_000 });
    expect((await get(fx, p._id)).spend).toBeNull();
    expect((await get(fx, p._id)).remainingHalalas).toBe(500_000);
    const partyId = String((await Party.create({ legalNameAr: 'مورد خوادم تجريبي', normalizedName: 'مورد خوادم تجريبي', roles: ['supplier'] }))._id);
    const made = await api(fx.t.faisal).post('/finance/requests', {
      typeCode: 'supplier_invoice',
      supplier: { partyId },
      supplierInvoiceNumber: 'INV-ITP-1',
      invoiceDate: day(-2),
      dueDate: day(20),
      description: 'خادم الاختبار للمشروع',
      netHalalas: 100_000,
      vatRateBp: 1500,
      vatHalalas: 15_000,
      totalHalalas: 115_000,
      attachments: [{ attachmentId: await upload(fx.t.faisal), kind: 'invoice' }],
      priority: 'normal',
      projectRef: { type: 'it_project', id: p.number },
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.projectRef).toMatchObject({ type: 'it_project', id: p._id, typeAr: 'مشروع تقني' });
    const step = (token: string, action: string) => api(token).post(`/finance/cases/fin_request/${made.body._id}/actions`, { action });
    await api(fx.t.faisal).post(`/finance/requests/${made.body._id}/actions`, { action: 'send' });
    await step(fx.t.shahad, 'start_review');
    await api(fx.t.shahad).put(`/finance/cases/fin_request/${made.body._id}/figures`, { lines: [{ expenseTypeCode: 'operational', taxCategory: 'standard', netHalalas: 100_000, vatHalalas: 15_000 }] });
    await step(fx.t.shahad, 'submit_for_approval');
    expect((await get(fx, p._id)).spend).toBeNull();
    expect((await step(fx.t.aziz, 'approve')).status).toBe(200);
    const after = await get(fx, p._id);
    expect(after.spend).toEqual({ count: 1, approvedHalalas: 115_000, paidHalalas: 0 });
    expect(after.remainingHalalas).toBe(385_000);
  });
});
