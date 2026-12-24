import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { upload } from '../../test/salesFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Notification } from '../../core/notifications/model';
import { AuditLog } from '../../core/audit/model';
import { Outbox as OutboxEvent } from '../../core/outbox/model';
import { StageLog } from '../../core/workflow/model';
import { Task } from '../../core/tasks/model';
import { riyadhPeriod } from '../../core/kpi/service';
import { kpiCards, kpiPeriodOf } from './impact.service';
import { SusAgreement, SusPartnership, SusPartnershipReview } from './model';
import { runGrantDeadlineJob } from './grants.service';
import { runAgreementExpiryJob, runPartnershipReviewJob } from './partnerships.service';
import { Lead } from '../crm/model';
import { runLeadOverdueAlerts } from '../crm/jobs';

const app = () => testApp();
const api = (token: string) => ({
  get: (path: string) => request(app()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) => request(app()).post(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  patch: (path: string, body?: object) => request(app()).patch(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  put: (path: string, body?: object) => request(app()).put(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
});

/** Sustainability (manager reem, staff sara and dana), two executives (ceo; `both` is also the department's manager), Customer Service (noura), Sales manager, HR. */
async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const sus = await makeDepartment('sustainability', 'التنمية المستدامة والشراكات');
  const cs = await makeDepartment('cs', 'خدمة العملاء');
  const sales = await makeDepartment('sales', 'المبيعات');
  const hr = await makeDepartment('hr', 'الموارد البشرية');
  const mgr = (d: { _id: unknown }) => [{ role: 'employee' }, { role: 'department_manager', departmentId: String(d._id) }];
  const u = {
    reem: await makeUser('reem@eayni.local', mgr(sus), { departmentId: sus._id }),
    sara: await makeUser('sara@eayni.local', [{ role: 'employee' }], { departmentId: sus._id }),
    dana: await makeUser('dana@eayni.local', [{ role: 'employee' }], { departmentId: sus._id }),
    both: await makeUser('both@eayni.local', [...mgr(sus), { role: 'executive' }], { departmentId: sus._id }),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
    noura: await makeUser('noura@eayni.local', [{ role: 'employee' }], { departmentId: cs._id }),
    saleh: await makeUser('saleh@eayni.local', mgr(sales), { departmentId: sales._id }),
    omar: await makeUser('omar@eayni.local', [{ role: 'employee' }], { departmentId: hr._id }),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  const entity = (await api(t.sara).post('/sustainability/entities', { legalNameAr: 'جهة شريكة تجريبية', sector: 'حكومي', region: 'الرياض' })).body._id as string;
  return { u, t, entity };
}
type Fx = Awaited<ReturnType<typeof setup>>;
const partnership = (fx: Fx, extra: Record<string, unknown> = {}) => ({ entityId: fx.entity, titleAr: 'شراكة توعية بيئية', ownerUserId: String(fx.u.sara._id), ...extra });
const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
const shift = (days: number) => new Date(Date.now() + 3 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);

describe('Sustainability SU3 — partnerships [SUS §2.2]', () => {
  it('a prospect is registered with its follow-up owner; the feasibility study moves it to study; the action plan is its tasks; who may', async () => {
    const fx = await setup();
    expect((await api(fx.t.sara).post('/sustainability/partnerships', partnership(fx, { ownerUserId: String(fx.u.omar._id) }))).status).toBe(400);
    expect((await api(fx.t.sara).post('/sustainability/partnerships', partnership(fx, { entityId: '0'.repeat(24) }))).status).toBe(400);
    const made = await api(fx.t.reem).post('/sustainability/partnerships', partnership(fx));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.number).toMatch(/^PSH-\d{4}-\d{5}$/);
    expect(made.body).toMatchObject({ state: 'prospect', stateAr: 'محتملة', entityName: 'جهة شريكة تجريبية', ownerName: fx.u.sara.displayNameAr, feasibility: null, hasFeasibility: false });
    // «تحديد مسؤول متابعة»: the owner is told.
    expect(await Notification.exists({ userId: fx.u.sara._id, type: 'sustainability.partnership.assigned' })).toBeTruthy();
    const id = made.body._id as string;
    // dana is in the department but neither owner nor author: she reads, cannot edit; the owner can.
    expect((await api(fx.t.dana).get(`/sustainability/partnerships/${id}`)).status).toBe(200);
    expect((await api(fx.t.dana).put(`/sustainability/partnerships/${id}/feasibility`, { summary: 'ملخص', addedValue: 'قيمة' })).status).toBe(403);
    expect((await api(fx.t.sara).put(`/sustainability/partnerships/${id}/feasibility`, { summary: '', addedValue: 'قيمة' })).status).toBe(400);
    const file = await upload(fx.t.sara, 'study.pdf');
    const studied = await api(fx.t.sara).put(`/sustainability/partnerships/${id}/feasibility`, { summary: 'الشراكة تتيح نقاط تجميع في مرافق الجهة', addedValue: 'زيادة الكميات المستلمة ورفع الوعي', attachmentIds: [file] });
    expect(studied.body).toMatchObject({ state: 'study', stateAr: 'قيد الدراسة', feasibility: { addedValue: 'زيادة الكميات المستلمة ورفع الوعي', byName: fx.u.sara.displayNameAr } });
    // Reassigning the owner is the manager's.
    expect((await api(fx.t.sara).patch(`/sustainability/partnerships/${id}`, { ownerUserId: String(fx.u.dana._id) })).status).toBe(403);
    expect((await api(fx.t.reem).patch(`/sustainability/partnerships/${id}`, { ownerUserId: String(fx.u.dana._id) })).body.ownerName).toBe(fx.u.dana.displayNameAr);
    expect(await Notification.exists({ userId: fx.u.dana._id, type: 'sustainability.partnership.assigned' })).toBeTruthy();
    // «خطة عمل لكل شراكة»: a task in the one tasks store, linked to the partnership.
    // The HR module decides who may receive work: dana needs an employee file (test fixture only).
    const { Employee } = await import('../hr/model');
    await Employee.create({ employeeNumber: 'EMP-T-1', userId: fx.u.dana._id, firstNameAr: 'دانة', lastNameAr: 'اختبار', fullNameAr: 'دانة اختبار', gender: 'female', nationality: 'سعودي', identity: { type: 'national_id', numberEnc: 'x', last4: '0001' }, workEmail: 'dana@eayni.local', departmentId: fx.u.dana.departmentId ?? undefined, hireDate: new Date('2024-01-01'), status: 'active' });
    const task = await api(fx.t.reem).post('/tasks', { title: 'اجتماع تعريفي مع الجهة', assigneeId: String(fx.u.dana._id), source: { type: 'sustainability_partnership', id } });
    expect(task.status, JSON.stringify(task.body)).toBe(201);
    const page = (await api(fx.t.dana).get(`/sustainability/partnerships/${id}`)).body;
    expect(page.tasks).toEqual([expect.objectContaining({ title: 'اجتماع تعريفي مع الجهة', assigneeName: fx.u.dana.displayNameAr })]);
    expect(page.log.map((l: { type: string }) => l.type)).toEqual(['created', 'feasibility_saved', 'edited']);
    // Other departments have no access; the executive reads only.
    expect((await api(fx.t.omar).get('/sustainability/partnerships')).status).toBe(403);
    expect((await api(fx.t.saleh).get(`/sustainability/partnerships/${id}`)).status).toBe(403);
    expect((await api(fx.t.ceo).get(`/sustainability/partnerships/${id}`)).status).toBe(200);
    expect((await api(fx.t.ceo).post('/sustainability/partnerships', partnership(fx))).status).toBe(403);
    expect((await api(fx.t.reem).get('/sustainability/partnerships?state=study')).body).toMatchObject({ total: 1, byState: { study: 1 } });
    expect(await AuditLog.exists({ resource: 'sustainability.partnerships', action: 'create' })).toBeTruthy();
  });

  it('an MoU is prepared, sent by the manager, decided by the executive — never by its author or sender; approved is read-only; signing activates the partnership; a change is a new version', async () => {
    const fx = await setup();
    const id = (await api(fx.t.reem).post('/sustainability/partnerships', partnership(fx))).body._id as string;
    const file = await upload(fx.t.sara, 'mou.pdf');
    const body = { kind: 'mou', title: 'مذكرة تفاهم للتوعية البيئية', fileAttachmentId: file, endDate: shift(365) };
    expect((await api(fx.t.dana).post(`/sustainability/partnerships/${id}/agreements`, body)).status).toBe(403);
    expect((await api(fx.t.sara).post(`/sustainability/partnerships/${id}/agreements`, { ...body, startDate: shift(10), endDate: shift(5) })).status).toBe(400);
    const made = await api(fx.t.sara).post(`/sustainability/partnerships/${id}/agreements`, body);
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.number).toMatch(/^MOU-\d{4}-\d{5}$/);
    expect(made.body).toMatchObject({ kindAr: 'مذكرة تفاهم', state: 'draft', stateAr: 'مسودة', version: 1, authorName: fx.u.sara.displayNameAr });
    const aid = made.body._id as string;
    const act = (token: string, b: Record<string, unknown>) => api(token).post(`/sustainability/agreements/${aid}/actions`, b);
    // Staff prepare; only the manager sends; nobody decides before it is sent.
    expect((await act(fx.t.sara, { action: 'submit' })).status).toBe(403);
    expect((await act(fx.t.ceo, { action: 'approve' })).status).toBe(400);
    const sent = await act(fx.t.reem, { action: 'submit' });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body).toMatchObject({ state: 'awaiting_approval', stateAr: 'بانتظار الاعتماد' });
    expect(sent.body.agreements[0]).toMatchObject({ state: 'awaiting_approval' });
    expect(await Notification.exists({ userId: fx.u.ceo._id, type: 'sustainability.agreement.awaiting_approval' })).toBeTruthy();
    // No Sustainability role decides; the executive returns it with a reason.
    for (const token of [fx.t.reem, fx.t.sara, fx.t.omar]) expect((await act(token, { action: 'approve' })).status).toBe(403);
    expect((await act(fx.t.ceo, { action: 'return' })).status).toBe(400);
    const returned = await act(fx.t.ceo, { action: 'return', reason: 'أضيفوا مدة المذكرة' });
    expect(returned.body.agreements[0]).toMatchObject({ state: 'returned', stateAr: 'معادة للتعديل', returnReason: 'أضيفوا مدة المذكرة', decidedByName: fx.u.ceo.displayNameAr });
    expect(await Notification.exists({ userId: fx.u.sara._id, type: 'sustainability.agreement.decided' })).toBeTruthy();
    expect((await api(fx.t.sara).patch(`/sustainability/agreements/${aid}`, { title: 'مذكرة تفاهم للتوعية البيئية — سنة واحدة' })).body.title).toContain('سنة واحدة');
    // `both` manages the department and is an executive: what he sends he cannot approve.
    await act(fx.t.both, { action: 'submit' });
    expect((await act(fx.t.both, { action: 'approve' })).status).toBe(403);
    expect((await api(fx.t.both).get('/sustainability/agreements?state=awaiting_approval')).body.items[0].actions).toEqual([]);
    const queue = await api(fx.t.ceo).get('/sustainability/agreements?state=awaiting_approval');
    expect(queue.body).toMatchObject({ total: 1, awaiting: 1 });
    expect(queue.body.items[0].actions.map((a: { code: string }) => a.code)).toEqual(['approve', 'return']);
    const approved = await act(fx.t.ceo, { action: 'approve' });
    expect(approved.body.agreements[0]).toMatchObject({ state: 'approved', stateAr: 'معتمدة' });
    // An approved document is read-only.
    expect((await api(fx.t.reem).patch(`/sustainability/agreements/${aid}`, { title: 'عنوان آخر' })).status).toBe(400);
    // Signing needs the signed copy; it makes the partnership «فعالة» and starts the review clock.
    expect((await act(fx.t.sara, { action: 'sign' })).status).toBe(400);
    const signedFile = await upload(fx.t.sara, 'signed.pdf');
    const signed = await act(fx.t.sara, { action: 'sign', signedAttachmentId: signedFile, startDate: today });
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    expect(signed.body).toMatchObject({ state: 'active', stateAr: 'فعالة', startDate: today, endDate: shift(365) });
    expect(signed.body.agreements[0]).toMatchObject({ state: 'signed', stateAr: 'موقعة', signedAttachmentId: signedFile });
    expect(signed.body.nextReviewOn?.slice(0, 7)).toBe(new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 + 6, 1)).toISOString().slice(0, 7));
    // The file opens for the department and the executive, not for others.
    expect((await api(fx.t.dana).get(`/files/${signedFile}/url`)).status).toBe(200);
    expect((await api(fx.t.ceo).get(`/files/${signedFile}/url`)).status).toBe(200);
    expect((await api(fx.t.omar).get(`/files/${signedFile}/url`)).status).toBeGreaterThanOrEqual(403);
    // A change after approval is a new version of the same number that goes through approval again.
    const file2 = await upload(fx.t.sara, 'mou-v2.pdf');
    const v2 = await api(fx.t.sara).post(`/sustainability/agreements/${aid}/revise`, { kind: 'mou', title: 'مذكرة تفاهم — ملحق', fileAttachmentId: file2 });
    expect(v2.status, JSON.stringify(v2.body)).toBe(201);
    expect(v2.body).toMatchObject({ number: made.body.number, version: 2, state: 'draft' });
    expect((await api(fx.t.sara).post(`/sustainability/agreements/${aid}/revise`, { kind: 'mou', title: 'ثالث', fileAttachmentId: file2 })).status).toBe(400);
    const act2 = (token: string, b: Record<string, unknown>) => api(token).post(`/sustainability/agreements/${v2.body._id}/actions`, b);
    await act2(fx.t.reem, { action: 'submit' });
    await act2(fx.t.ceo, { action: 'approve' });
    expect((await SusAgreement.findById(aid).lean())!.state).toBe('signed');
    await act2(fx.t.reem, { action: 'sign', signedAttachmentId: await upload(fx.t.reem, 'signed2.pdf') });
    expect((await SusAgreement.findById(aid).lean())!.state).toBe('superseded');
    expect((await api(fx.t.reem).post(`/sustainability/agreements/${v2.body._id}/actions`, { action: 'terminate' })).status).toBe(400);
    // Stage log, audit and hand-off events.
    expect(await StageLog.countDocuments({ recordType: 'sustainability_agreement' })).toBeGreaterThanOrEqual(6);
    expect(await AuditLog.exists({ resource: 'sustainability.agreements', action: 'approve' })).toBeTruthy();
    for (const type of ['sustainability.agreement.submitted', 'sustainability.agreement.decided']) expect(await OutboxEvent.exists({ type }), type).toBeTruthy();
  });

  it('state by hand: active without a signed agreement is the manager\'s, with a note; pausing and ending need a reason and stop the active count', async () => {
    const fx = await setup();
    const id = (await api(fx.t.reem).post('/sustainability/partnerships', partnership(fx))).body._id as string;
    const set = (token: string, b: Record<string, unknown>) => api(token).post(`/sustainability/partnerships/${id}/state`, b);
    expect((await set(fx.t.sara, { state: 'active', note: 'تعاون قائم' })).status).toBe(403);
    expect((await set(fx.t.reem, { state: 'active' })).status).toBe(400);
    expect((await set(fx.t.dana, { state: 'study' })).status).toBe(403);
    const active = await set(fx.t.reem, { state: 'active', note: 'تعاون قائم دون مذكرة مكتوبة', startDate: shift(-200) });
    expect(active.body).toMatchObject({ state: 'active', startDate: shift(-200), reviewDue: true });
    const quarter = kpiPeriodOf('quarter', riyadhPeriod());
    const card = async () => (await kpiCards(riyadhPeriod())).find((c) => c.code === 'sus.active_partnerships')!;
    expect(await card()).toMatchObject({ period: quarter, actual: 1, status: 'no_target' });
    expect((await set(fx.t.sara, { state: 'paused' })).status).toBe(400);
    expect((await set(fx.t.sara, { state: 'paused', note: 'بطلب الجهة' })).body).toMatchObject({ state: 'paused', stateAr: 'متوقفة' });
    expect((await SusPartnership.findById(id).lean())!.activeTo).toBe(today);
    expect((await card()).actual).toBe(0);
    // The dashboard card and the list behind it agree.
    await set(fx.t.reem, { state: 'active', note: 'استؤنف التعاون' });
    const dash = (await api(fx.t.reem).get('/sustainability/dashboard')).body.cards.find((c: { code: string }) => c.code === 'sus.active_partnerships');
    expect(dash).toMatchObject({ actual: 1, drill: '/sustainability/partnerships?state=active' });
    expect((await api(fx.t.reem).get('/sustainability/partnerships?state=active')).body.total).toBe(dash.actual);
    expect((await set(fx.t.reem, { state: 'ended', note: 'انتهت المدة' })).body).toMatchObject({ state: 'ended', endDate: today });
  });

  it('every six months: one task and one notice for the owner when a review is due, the managers once when it is late; a review restarts the clock', async () => {
    const fx = await setup();
    const id = (await api(fx.t.reem).post('/sustainability/partnerships', partnership(fx))).body._id as string;
    await api(fx.t.reem).post(`/sustainability/partnerships/${id}/state`, { state: 'active', note: 'تعاون قائم', startDate: shift(-180 - 20) });
    // Not due before six months: a partnership that started yesterday raises nothing.
    const fresh = (await api(fx.t.reem).post('/sustainability/partnerships', partnership(fx, { titleAr: 'شراكة حديثة' }))).body._id as string;
    await api(fx.t.reem).post(`/sustainability/partnerships/${fresh}/state`, { state: 'active', note: 'جديدة', startDate: shift(-1) });
    expect(await runPartnershipReviewJob()).toEqual({ due: 1, overdue: 1 });
    expect(await runPartnershipReviewJob()).toEqual({ due: 0, overdue: 0 });
    const tasks = await Task.find({ 'source.type': 'sustainability_partnership', 'source.id': id }).lean();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ title: 'تقييم الشراكة نصف السنوي — شراكة توعية بيئية', status: 'new' });
    expect(String(tasks[0].assigneeId)).toBe(String(fx.u.sara._id));
    expect(await Notification.countDocuments({ userId: fx.u.sara._id, type: 'sustainability.partnership.review_due' })).toBe(1);
    expect(await Notification.countDocuments({ userId: fx.u.reem._id, type: 'sustainability.partnership.review_overdue' })).toBe(1);
    expect((await api(fx.t.reem).get('/sustainability/partnerships?reviewDue=true')).body.total).toBe(1);
    // The review: recommendation from the list, period not in the future; append-only.
    const review = { periodFrom: shift(-200), periodTo: today, summary: 'نُفذت ثلاث فعاليات مشتركة', achievements: 'نقطتا تجميع', obstacles: 'تأخر التصاريح', recommendation: 'استمرار' };
    expect((await api(fx.t.dana).post(`/sustainability/partnerships/${id}/reviews`, review)).status).toBe(403);
    expect((await api(fx.t.sara).post(`/sustainability/partnerships/${id}/reviews`, { ...review, recommendation: 'غير معروفة' })).status).toBe(400);
    expect((await api(fx.t.sara).post(`/sustainability/partnerships/${id}/reviews`, { ...review, periodTo: shift(5) })).status).toBe(400);
    const done = await api(fx.t.sara).post(`/sustainability/partnerships/${id}/reviews`, review);
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    expect(done.body).toMatchObject({ lastReviewOn: today, reviewDue: false });
    expect(done.body.reviews).toEqual([expect.objectContaining({ recommendation: 'استمرار', byName: fx.u.sara.displayNameAr })]);
    expect((await Task.findById(tasks[0]._id).lean())!.status).toBe('done');
    expect(await runPartnershipReviewJob()).toEqual({ due: 0, overdue: 0 });
    expect(await SusPartnershipReview.countDocuments({})).toBe(1);
    // The half-yearly report and the register on the export builder.
    const run = (resource: string, fields: string[]) => api(fx.t.reem).post('/export', { resource, fields, filters: {}, format: 'preview', limit: 100 });
    expect((await run('sustainability.report.partnership_reviews', ['titleAr', 'entityName', 'recommendation'])).body.rows).toEqual([['شراكة توعية بيئية', 'جهة شريكة تجريبية', 'استمرار']]);
    const register = await run('sustainability.report.partnerships', ['titleAr', 'stateAr', 'ownerName', 'agreementNumber']);
    expect(register.body.rows).toHaveLength(2);
    expect(register.body.rows[0].slice(0, 3)).toEqual(['شراكة توعية بيئية', 'فعالة', fx.u.sara.displayNameAr]);
  });

  it('a signed agreement near its end date alerts the owner and the managers once per offset, then expires', async () => {
    const fx = await setup();
    const id = (await api(fx.t.reem).post('/sustainability/partnerships', partnership(fx))).body._id as string;
    const made = await api(fx.t.sara).post(`/sustainability/partnerships/${id}/agreements`, { kind: 'agreement', title: 'اتفاقية تعاون', fileAttachmentId: await upload(fx.t.sara, 'a.pdf'), endDate: shift(20) });
    const act = (token: string, b: Record<string, unknown>) => api(token).post(`/sustainability/agreements/${made.body._id}/actions`, b);
    await act(fx.t.reem, { action: 'submit' });
    await act(fx.t.ceo, { action: 'approve' });
    await act(fx.t.sara, { action: 'sign', signedAttachmentId: await upload(fx.t.sara, 's.pdf'), startDate: shift(-100) });
    expect(await runAgreementExpiryJob()).toEqual({ expiring: 1, expired: 0 });
    expect(await runAgreementExpiryJob()).toEqual({ expiring: 0, expired: 0 });
    for (const who of [fx.u.sara, fx.u.reem]) expect(await Notification.countDocuments({ userId: who._id, type: 'sustainability.agreement.expiring' })).toBe(1);
    expect(await runAgreementExpiryJob(new Date(Date.now() + 30 * 86_400_000))).toEqual({ expiring: 0, expired: 1 });
    expect((await SusAgreement.findById(made.body._id).lean())!.state).toBe('expired');
    // Termination by the manager, with a reason, on a signed agreement only.
    const other = await api(fx.t.sara).post(`/sustainability/partnerships/${id}/agreements`, { kind: 'mou', title: 'مذكرة', fileAttachmentId: await upload(fx.t.sara, 'm.pdf') });
    const act2 = (token: string, b: Record<string, unknown>) => api(token).post(`/sustainability/agreements/${other.body._id}/actions`, b);
    await act2(fx.t.reem, { action: 'submit' });
    await act2(fx.t.ceo, { action: 'approve' });
    await act2(fx.t.reem, { action: 'sign', signedAttachmentId: await upload(fx.t.reem, 's2.pdf') });
    expect((await act2(fx.t.sara, { action: 'terminate', reason: 'سبب' })).status).toBe(403);
    expect((await act2(fx.t.reem, { action: 'terminate' })).status).toBe(400);
    expect((await act2(fx.t.reem, { action: 'terminate', reason: 'باتفاق الطرفين' })).body.agreements[0]).toMatchObject({ state: 'terminated', terminationReason: 'باتفاق الطرفين' });
  });
});

describe('Sustainability SU3 — grants and funding [SUS §2.2, §3]', () => {
  it('an opportunity is followed to its result; the awarded value comes from the award letter; the KPI adds accepted grants of the year', async () => {
    const fx = await setup();
    const grant = { funderEntityId: fx.entity, programName: 'برنامج دعم تجريبي', deadline: shift(5), ownerUserId: String(fx.u.sara._id), requestedHalalas: 500_000_00 };
    expect((await api(fx.t.sara).post('/sustainability/grants', { ...grant, ownerUserId: String(fx.u.omar._id) })).status).toBe(400);
    const made = await api(fx.t.sara).post('/sustainability/grants', grant);
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.number).toMatch(/^GRN-\d{4}-\d{5}$/);
    expect(made.body).toMatchObject({ state: 'opportunity', stateAr: 'فرصة', funderName: 'جهة شريكة تجريبية', requestedHalalas: 500_000_00, awardedHalalas: null });
    const id = made.body._id as string;
    // The deadline reminder: once.
    expect(await runGrantDeadlineJob()).toEqual({ notified: 1 });
    expect(await runGrantDeadlineJob()).toEqual({ notified: 0 });
    expect(await Notification.countDocuments({ userId: fx.u.sara._id, type: 'sustainability.grant.deadline' })).toBe(1);
    const move = (token: string, b: Record<string, unknown>) => api(token).post(`/sustainability/grants/${id}/state`, b);
    expect((await move(fx.t.dana, { state: 'preparing' })).status).toBe(403);
    expect((await move(fx.t.sara, { state: 'accepted', awardedHalalas: 1 })).status).toBe(400);
    expect((await move(fx.t.sara, { state: 'preparing' })).body.stateAr).toBe('قيد الإعداد');
    expect((await move(fx.t.sara, { state: 'submitted', submittedOn: shift(3) })).status).toBe(400);
    expect((await move(fx.t.sara, { state: 'submitted', applicationReference: 'REF-TEST-1', applicationAttachmentIds: [await upload(fx.t.sara, 'app.pdf')] })).body).toMatchObject({ state: 'submitted', stateAr: 'تم التقديم', application: { submittedOn: today, reference: 'REF-TEST-1' } });
    // Accepted: amount and letter are both required (Q11).
    const letter = await upload(fx.t.sara, 'award.pdf');
    expect((await move(fx.t.sara, { state: 'accepted', awardedHalalas: 300_000_00 })).status).toBe(400);
    expect((await move(fx.t.sara, { state: 'accepted', awardDocumentId: letter })).status).toBe(400);
    const won = await move(fx.t.sara, { state: 'accepted', awardedHalalas: 300_000_00, awardDocumentId: letter });
    expect(won.body).toMatchObject({ state: 'accepted', stateAr: 'مقبولة', awardedHalalas: 300_000_00, awardDocumentId: letter, decidedOn: today, nextStates: [], can: { edit: false } });
    expect(await Notification.exists({ userId: fx.u.reem._id, type: 'sustainability.grant.decided' })).toBeTruthy();
    expect((await api(fx.t.sara).patch(`/sustainability/grants/${id}`, { programName: 'اسم آخر' })).status).toBe(400);
    // A rejected one needs a reason and does not count.
    const lost = (await api(fx.t.reem).post('/sustainability/grants', { ...grant, programName: 'فرصة أخرى', deadline: undefined })).body._id as string;
    await api(fx.t.reem).post(`/sustainability/grants/${lost}/state`, { state: 'submitted' });
    expect((await api(fx.t.reem).post(`/sustainability/grants/${lost}/state`, { state: 'rejected' })).status).toBe(400);
    expect((await api(fx.t.reem).post(`/sustainability/grants/${lost}/state`, { state: 'rejected', note: 'لم تُستوفَ الشروط' })).body.stateAr).toBe('مرفوضة');
    const list = await api(fx.t.dana).get(`/sustainability/grants?year=${today.slice(0, 4)}`);
    expect(list.body).toMatchObject({ total: 2, totalAwardedHalalas: 300_000_00, open: 0 });
    // KPI «قيمة المنح والدعم المستقطب» (yearly) = the list total.
    const card = (await api(fx.t.reem).get('/sustainability/dashboard')).body.cards.find((c: { code: string }) => c.code === 'sus.grants_value');
    expect(card).toMatchObject({ periodAr: 'سنوي', period: today.slice(0, 4), actual: 300_000_00, unit: 'halalas', note: 'حسب خطابات المنح' });
    expect((await api(fx.t.reem).post('/sustainability/targets', { kpiCode: 'sus.grants_value', period: today.slice(0, 4), value: 600_000_00 })).status).toBe(201);
    expect((await kpiCards(riyadhPeriod())).find((c) => c.code === 'sus.grants_value')).toMatchObject({ target: 600_000_00, achievementBp: 5000 });
    const report = await api(fx.t.reem).post('/export', { resource: 'sustainability.report.grants', fields: ['programName', 'stateAr', 'awardedHalalas'], filters: {}, format: 'preview', limit: 100 });
    expect(report.body.rows).toEqual([['برنامج دعم تجريبي', 'مقبولة', 300000], ['فرصة أخرى', 'مرفوضة', '']]);
    // Access.
    expect((await api(fx.t.omar).get('/sustainability/grants')).status).toBe(403);
    expect((await api(fx.t.ceo).get(`/sustainability/grants/${id}`)).status).toBe(200);
    expect((await api(fx.t.ceo).post(`/sustainability/grants/${id}/state`, { state: 'rejected', note: 'x' })).status).toBe(403);
    expect((await api(fx.t.dana).get(`/files/${letter}/url`)).status).toBe(200);
    expect((await api(fx.t.omar).get(`/files/${letter}/url`)).status).toBeGreaterThanOrEqual(403);
    expect(await AuditLog.exists({ resource: 'sustainability.grants', action: 'transition', sensitive: true })).toBeTruthy();
    expect(await OutboxEvent.countDocuments({ type: 'sustainability.grant.decided' })).toBe(2);
  });
});

describe('Sustainability SU3 — leads Customer Service refers to the department [CS §6.8, SUS §13]', () => {
  it('the department sees its inbox, the manager distributes, the assignee follows up; Sales leads stay with Sales', async () => {
    const fx = await setup();
    const toSus = await api(fx.t.noura).post('/crm/leads', { customerName: 'جهة مهتمة تجريبية', interest: 'مبادرة لجمع الملابس في المقر', targetDepartment: 'sustainability', phone: '0500000009' });
    expect(toSus.status, JSON.stringify(toSus.body)).toBe(201);
    await api(fx.t.noura).post('/crm/leads', { customerName: 'عميل مبيعات تجريبي', interest: 'عقد نظافة', targetDepartment: 'sales' });
    expect(await Notification.exists({ userId: fx.u.reem._id, type: 'crm.lead.referred' })).toBeTruthy();
    // QA-c SAL-3 [SUS §13]: the notice opens the department's own leads page; Sales' leads page is not Sustainability's.
    expect((await Notification.findOne({ userId: fx.u.reem._id, type: 'crm.lead.referred' }).lean())?.link).toBe('/sustainability/leads');
    const inbox = await api(fx.t.sara).get('/sustainability/leads');
    expect(inbox.body).toMatchObject({ total: 1, open: 1, can: { assign: false, edit: true } });
    expect(inbox.body.items[0]).toMatchObject({ customerName: 'جهة مهتمة تجريبية', stateAr: 'جديد', referredByName: fx.u.noura.displayNameAr });
    const id = inbox.body.items[0]._id as string;
    expect((await api(fx.t.sara).patch(`/sustainability/leads/${id}`, { assigneeUserId: String(fx.u.dana._id) })).status).toBe(403);
    expect((await api(fx.t.reem).patch(`/sustainability/leads/${id}`, { assigneeUserId: String(fx.u.saleh._id) })).status).toBe(400);
    expect((await api(fx.t.reem).patch(`/sustainability/leads/${id}`, { assigneeUserId: String(fx.u.dana._id) })).status).toBe(200);
    expect(await Notification.exists({ userId: fx.u.dana._id, type: 'sustainability.lead.assigned' })).toBeTruthy();
    // QA-c SAL-3: past the registration hours the assignee is told on the department's own leads page too.
    await Lead.updateOne({ _id: id }, { $set: { referredAt: new Date(Date.now() - 25 * 3_600_000) } });
    expect((await runLeadOverdueAlerts()).flagged).toBe(1);
    expect((await Notification.findOne({ userId: fx.u.dana._id, type: 'crm.lead.overdue' }).lean())?.link).toBe('/sustainability/leads');
    expect((await api(fx.t.dana).patch(`/sustainability/leads/${id}`, { state: 'closed' })).status).toBe(400);
    expect((await api(fx.t.dana).patch(`/sustainability/leads/${id}`, { state: 'opportunity', outcome: 'سُجلت جهة وأُنشئت مبادرة' })).status).toBe(200);
    expect((await api(fx.t.reem).get('/sustainability/leads')).body.items[0]).toMatchObject({ stateAr: 'فرصة قائمة', assigneeName: fx.u.dana.displayNameAr, outcome: 'سُجلت جهة وأُنشئت مبادرة' });
    // A Sales lead cannot be moved from here; other departments have no inbox.
    const salesLead = (await api(fx.t.saleh).get('/crm/leads')).body.items[0]._id as string;
    expect((await api(fx.t.reem).patch(`/sustainability/leads/${salesLead}`, { state: 'contacted' })).status).toBe(404);
    for (const token of [fx.t.omar, fx.t.saleh, fx.t.noura]) expect((await api(token).get('/sustainability/leads')).status).toBe(403);
    expect((await api(fx.t.noura).get('/crm/leads')).body.items).toHaveLength(2);
  });
});
