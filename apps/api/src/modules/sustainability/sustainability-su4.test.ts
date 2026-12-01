import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { upload } from '../../test/salesFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { AuditLog } from '../../core/audit/model';
import { riyadhPeriod } from '../../core/kpi/service';
import { kpiPeriodOf } from './impact.service';
import { SusKpiActual, SusPlan, SusVolunteering } from './model';

const app = () => testApp();
const api = (token: string) => ({
  get: (path: string) => request(app()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) => request(app()).post(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  patch: (path: string, body?: object) => request(app()).patch(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  put: (path: string, body?: object) => request(app()).put(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  del: (path: string) => request(app()).delete(`/api/v1${path}`).set(auth(token)),
});

/** Sustainability (manager reem, staff sara), Marketing (lama), Operations (turki), an executive, HR (omar). */
async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const sus = await makeDepartment('sustainability', 'التنمية المستدامة والشراكات');
  const marketing = await makeDepartment('marketing', 'التسويق');
  const ops = await makeDepartment('ops', 'التشغيل');
  const hr = await makeDepartment('hr', 'الموارد البشرية');
  const u = {
    reem: await makeUser('reem@eayni.local', [{ role: 'employee' }, { role: 'department_manager', departmentId: String(sus._id) }], { departmentId: sus._id }),
    sara: await makeUser('sara@eayni.local', [{ role: 'employee' }], { departmentId: sus._id }),
    lama: await makeUser('lama@eayni.local', [{ role: 'employee' }], { departmentId: marketing._id }),
    turki: await makeUser('turki@eayni.local', [{ role: 'employee' }, { role: 'ops_staff' }], { departmentId: ops._id }), // «موظف التشغيل» (DECISIONS §28 Q11)
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
    omar: await makeUser('omar@eayni.local', [{ role: 'employee' }], { departmentId: hr._id }),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  return { u, t, marketing: String(marketing._id), ops: String(ops._id) };
}
type Fx = Awaited<ReturnType<typeof setup>>;
const period = riyadhPeriod();
const year = Number(period.slice(0, 4));
const day = (d: number) => `${period}-${String(d).padStart(2, '0')}`;
const opportunity = (fx: Fx, extra: Record<string, unknown> = {}) => ({
  nameAr: 'يوم تطوعي لفرز الملابس',
  idea: 'مشاركة المتطوعين في فرز الملابس المستلمة',
  description: 'فرز وتعبئة في المستودع',
  platform: 'المنصة الوطنية للعمل التطوعي',
  platformReference: 'REF-TEST-1',
  platformUrl: 'https://volunteering.example.com/opportunity/1',
  startDate: day(1),
  endDate: day(2),
  targetVolunteers: 20,
  departmentIds: [fx.marketing],
  expectedResult: 'فرز طنين من الملابس',
  region: 'الرياض',
  notes: 'ملاحظات',
  ...extra,
});

describe('Sustainability SU4 — volunteering [SUS §12]', () => {
  it('the §12 fields; the platform is a reference only and no volunteer personal data is accepted; expenses come from Finance; who may', async () => {
    const fx = await setup();
    for (const bad of [{ nameAr: '' }, { idea: '' }, { platform: '' }, { targetVolunteers: 0 }, { startDate: day(3), endDate: day(1) }, { region: 'منطقة غير معروفة' }, { departmentIds: ['0'.repeat(24)] }, { platformUrl: 'not a link' }])
      expect((await api(fx.t.sara).post('/sustainability/volunteering', opportunity(fx, bad))).status, JSON.stringify(bad)).toBe(400);
    // Q8: names and identity numbers stay on the national platform; Q19: no amount is typed here.
    for (const extra of [{ volunteers: [{ name: 'متطوع', nationalId: '1000000000' }] }, { volunteerNames: ['متطوع'] }, { expenses: 500 }, { expensesHalalas: 50_000 }, { estimatedExpenses: 500 }])
      expect((await api(fx.t.sara).post('/sustainability/volunteering', opportunity(fx, extra))).status, JSON.stringify(extra)).toBe(400);
    const made = await api(fx.t.sara).post('/sustainability/volunteering', opportunity(fx));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.number).toMatch(/^VOL-\d{4}-\d{5}$/);
    expect(made.body).toMatchObject({
      nameAr: 'يوم تطوعي لفرز الملابس',
      idea: 'مشاركة المتطوعين في فرز الملابس المستلمة',
      platform: 'المنصة الوطنية للعمل التطوعي',
      platformReference: 'REF-TEST-1',
      durationDays: 2,
      targetVolunteers: 20,
      registeredVolunteers: null,
      actualParticipants: null,
      achievementBp: null,
      departmentNames: ['التسويق'],
      state: 'planned',
      stateAr: 'مخططة',
      expectedResult: 'فرز طنين من الملابس',
      region: 'الرياض',
      expenses: { source: 'finance', amountHalalas: null },
    });
    const id = made.body._id as string;
    expect((await api(fx.t.sara).patch(`/sustainability/volunteering/${id}`, { expenses: 100 })).status).toBe(400);
    // Who: Sustainability adds and follows; a linked department reads its own; others nothing; only the manager deletes.
    for (const token of [fx.t.lama, fx.t.turki, fx.t.omar, fx.t.ceo]) expect((await api(token).post('/sustainability/volunteering', opportunity(fx))).status).toBe(403);
    expect((await api(fx.t.lama).get(`/sustainability/volunteering/${id}`)).status).toBe(200);
    expect((await api(fx.t.lama).get('/sustainability/volunteering')).body).toMatchObject({ total: 1, can: { create: false } });
    expect((await api(fx.t.lama).patch(`/sustainability/volunteering/${id}`, { notes: 'x' })).status).toBe(403);
    expect((await api(fx.t.turki).get(`/sustainability/volunteering/${id}`)).status).toBe(404);
    expect((await api(fx.t.turki).get('/sustainability/volunteering')).body.total).toBe(0);
    expect((await api(fx.t.ceo).get(`/sustainability/volunteering/${id}`)).status).toBe(200);
    expect((await api(fx.t.sara).del(`/sustainability/volunteering/${id}`)).status).toBe(403);
    // The opportunity shows on the calendar of Sustainability and of the linked department.
    const cal = (token: string) => api(token).get(`/calendar/events?from=${period}-01&to=${period}-28`);
    expect(JSON.stringify((await cal(fx.t.sara)).body)).toContain(made.body.number);
    expect(JSON.stringify((await cal(fx.t.lama)).body)).toContain(made.body.number);
    expect(JSON.stringify((await cal(fx.t.turki)).body)).not.toContain(made.body.number);
    expect(await AuditLog.exists({ resource: 'sustainability.volunteering', action: 'create' })).toBeTruthy();
    expect(Object.keys((await SusVolunteering.findById(id).lean())!).some((k) => /volunteerNames|nationalId|expenses/i.test(k))).toBe(false);
  });

  it('states, results and the reports: opportunities, volunteers, achievement of the target, beneficiaries, actual results', async () => {
    const fx = await setup();
    const id = (await api(fx.t.sara).post('/sustainability/volunteering', opportunity(fx))).body._id as string;
    const move = (b: Record<string, unknown>) => api(fx.t.sara).post(`/sustainability/volunteering/${id}/state`, b);
    // Results are recorded once it has started; registered volunteers may be recorded from the platform any time.
    expect((await api(fx.t.sara).patch(`/sustainability/volunteering/${id}`, { actualParticipants: 5 })).status).toBe(400);
    expect((await api(fx.t.sara).patch(`/sustainability/volunteering/${id}`, { registeredVolunteers: 24 })).body.registeredVolunteers).toBe(24);
    expect((await move({ state: 'completed' })).status).toBe(400);
    expect((await move({ state: 'published' })).body.stateAr).toBe('منشورة');
    expect((await move({ state: 'in_progress' })).body.stateAr).toBe('قيد التنفيذ');
    expect((await move({ state: 'completed' })).status).toBe(400);
    const results = await api(fx.t.sara).patch(`/sustainability/volunteering/${id}`, { actualParticipants: 18, actualResult: 'فُرز 1.6 طن من الملابس', beneficiaries: 120 });
    expect(results.body).toMatchObject({ actualParticipants: 18, achievementBp: 9000, beneficiaries: 120, actualResult: 'فُرز 1.6 طن من الملابس' });
    const done = await move({ state: 'completed' });
    expect(done.body).toMatchObject({ state: 'completed', stateAr: 'مكتملة', nextStates: [] });
    // After completion the plan is fixed; results and notes can still be corrected.
    expect((await api(fx.t.sara).patch(`/sustainability/volunteering/${id}`, { targetVolunteers: 10 })).status).toBe(400);
    expect((await api(fx.t.sara).patch(`/sustainability/volunteering/${id}`, { actualParticipants: 19 })).body.achievementBp).toBe(9500);
    expect(done.body.log.map((l: { type: string }) => l.type)).toEqual(['created', 'edited', 'state_changed', 'state_changed', 'edited', 'state_changed']);
    // A cancelled one needs a reason and leaves the counts; a planned one counts as an opportunity without attendance.
    const other = (await api(fx.t.reem).post('/sustainability/volunteering', opportunity(fx, { nameAr: 'حملة تنظيف', targetVolunteers: 30, departmentIds: [] }))).body._id as string;
    const cancelled = (await api(fx.t.reem).post('/sustainability/volunteering', opportunity(fx, { nameAr: 'فرصة ملغاة', targetVolunteers: 50 }))).body._id as string;
    expect((await api(fx.t.reem).post(`/sustainability/volunteering/${cancelled}/state`, { state: 'cancelled' })).status).toBe(400);
    expect((await api(fx.t.reem).post(`/sustainability/volunteering/${cancelled}/state`, { state: 'cancelled', note: 'اعتذار الجهة المستضيفة' })).body).toMatchObject({ state: 'cancelled', cancelReason: 'اعتذار الجهة المستضيفة' });
    expect((await api(fx.t.reem).patch(`/sustainability/volunteering/${cancelled}`, { notes: 'x' })).status).toBe(400);
    const list = await api(fx.t.sara).get(`/sustainability/volunteering?year=${year}`);
    expect(list.body.total).toBe(3);
    // «عدد الفرص التطوعية · عدد المتطوعين · نسبة تحقيق العدد المستهدف · عدد المستفيدين»
    expect(list.body.summary).toEqual({ opportunities: 2, completed: 1, registeredVolunteers: 24, actualParticipants: 19, targetVolunteers: 50, achievementBp: 9500, beneficiaries: 120 });
    expect((await api(fx.t.sara).get('/sustainability/volunteering?state=completed')).body.total).toBe(1);
    // The report on the export builder; «المصروفات» says it comes from Finance.
    const report = await api(fx.t.reem).post('/export', { resource: 'sustainability.report.volunteering', fields: ['nameAr', 'stateAr', 'targetVolunteers', 'registeredVolunteers', 'actualParticipants', 'achievement', 'beneficiaries', 'actualResult', 'expenses'], filters: { year }, format: 'preview', limit: 100 });
    expect(report.status, JSON.stringify(report.body)).toBe(200);
    expect(report.body.header.slice(0, 2)).toEqual(['اسم الفرصة التطوعية', 'حالة الفرصة']);
    expect(report.body.rows.find((r: unknown[]) => r[0] === 'يوم تطوعي لفرز الملابس')).toEqual(['يوم تطوعي لفرز الملابس', 'مكتملة', 20, 24, 19, 95, 120, 'فُرز 1.6 طن من الملابس', 'من المالية — لا توجد بيانات بعد']);
    expect((await api(fx.t.sara).post('/export', { resource: 'sustainability.report.volunteering', fields: ['nameAr'], filters: {}, format: 'preview', limit: 10 })).status).toBe(403);
    // Deleting: only what never ran.
    expect((await api(fx.t.reem).del(`/sustainability/volunteering/${id}`)).status).toBe(400);
    expect((await api(fx.t.reem).del(`/sustainability/volunteering/${other}`)).status).toBe(204);
    expect((await api(fx.t.sara).get('/sustainability/volunteering')).body.total).toBe(2);
  });
});

describe('Sustainability SU4 — plan, awareness KPI and the annual report [SUS §3, §4, §5.5]', () => {
  it('plan files are versions uploaded by the manager; nothing is overwritten', async () => {
    const fx = await setup();
    const file = await upload(fx.t.reem, 'plan.pdf');
    const plan = { kind: 'operating', title: 'الخطة التشغيلية', fromYear: year, toYear: year, fileAttachmentId: file };
    for (const token of [fx.t.sara, fx.t.ceo, fx.t.omar]) expect((await api(token).post('/sustainability/plans', plan)).status).toBe(403);
    expect((await api(fx.t.reem).post('/sustainability/plans', { ...plan, toYear: year + 1 })).status).toBe(400);
    expect((await api(fx.t.reem).post('/sustainability/plans', plan)).body.version).toBe(1);
    expect((await api(fx.t.reem).post('/sustainability/plans', { ...plan, fileAttachmentId: await upload(fx.t.reem, 'plan-v2.pdf'), notes: 'تحديث منتصف العام' })).body.version).toBe(2);
    expect((await api(fx.t.reem).post('/sustainability/plans', { kind: 'strategic', title: 'الخطة الاستراتيجية', fromYear: year, toYear: year + 4, fileAttachmentId: await upload(fx.t.reem, 'strategy.pdf') })).body.version).toBe(1);
    const list = await api(fx.t.sara).get('/sustainability/plans');
    expect(list.body.can.upload).toBe(false);
    expect(list.body.items.map((p: { kindAr: string; version: number; current: boolean }) => [p.kindAr, p.version, p.current])).toEqual([['الخطة التشغيلية', 2, true], ['الخطة التشغيلية', 1, false], ['الخطة الاستراتيجية', 1, true]]);
    expect(await SusPlan.countDocuments({})).toBe(3);
    // The first version's file is still readable by the department and the executive, not by others.
    for (const token of [fx.t.sara, fx.t.ceo]) expect((await api(token).get(`/files/${file}/url`)).status).toBe(200);
    expect((await api(fx.t.omar).get(`/files/${file}/url`)).status).toBeGreaterThanOrEqual(403);
    expect((await api(fx.t.omar).get('/sustainability/plans')).status).toBe(403);
  });

  it('awareness beneficiaries: typed per quarter with its source (append-only) plus the beneficiaries of volunteering; the fifth card is live', async () => {
    const fx = await setup();
    const quarter = kpiPeriodOf('quarter', period);
    const card = async (token = fx.t.sara) => (await api(token).get('/sustainability/dashboard')).body.cards[4];
    expect(await card()).toMatchObject({ code: 'sus.awareness_beneficiaries', nameAr: 'عدد المستفيدين من برامج التوعية', periodAr: 'ربع سنوي', period: quarter, actual: null, status: 'no_data' });
    const entry = { kpiCode: 'sus.awareness_beneficiaries', period: quarter, value: 300, source: 'كشوف حضور ورش التوعية' };
    for (const token of [fx.t.sara, fx.t.ceo, fx.t.lama]) expect((await api(token).post('/sustainability/kpi-actuals', entry)).status).toBe(403);
    expect((await api(fx.t.reem).post('/sustainability/kpi-actuals', { ...entry, source: '' })).status).toBe(400);
    expect((await api(fx.t.reem).post('/sustainability/kpi-actuals', { ...entry, period })).status).toBe(400);
    expect((await api(fx.t.reem).post('/sustainability/kpi-actuals', entry)).status).toBe(201);
    expect(await card()).toMatchObject({ actual: 300, note: 'مُدخل: 300 (كشوف حضور ورش التوعية)' });
    // A correction is a new entry; the latest counts.
    await api(fx.t.reem).post('/sustainability/kpi-actuals', { ...entry, value: 350, note: 'إضافة ورشة' });
    expect(await SusKpiActual.countDocuments({})).toBe(2);
    expect((await api(fx.t.sara).get('/sustainability/kpi-actuals')).body.items.map((i: { value: number; previousValue: number | null; current: boolean }) => [i.value, i.previousValue, i.current])).toEqual([[350, 300, true], [300, null, false]]);
    // Beneficiaries recorded on a volunteering opportunity that ended in the quarter are added.
    const vol = (await api(fx.t.sara).post('/sustainability/volunteering', opportunity(fx))).body._id as string;
    await api(fx.t.sara).post(`/sustainability/volunteering/${vol}/state`, { state: 'in_progress' });
    await api(fx.t.sara).patch(`/sustainability/volunteering/${vol}`, { actualParticipants: 18, actualResult: 'نتيجة', beneficiaries: 120 });
    expect(await card(fx.t.ceo)).toMatchObject({ actual: 470, note: 'مُدخل: 350 (كشوف حضور ورش التوعية) · من الفرص التطوعية: 120' });
    await api(fx.t.reem).post('/sustainability/targets', { kpiCode: 'sus.awareness_beneficiaries', period: quarter, value: 940 });
    expect(await card()).toMatchObject({ target: 940, achievementBp: 5000 });
    // All five cards of §3 are now live.
    expect((await api(fx.t.sara).get('/sustainability/dashboard')).body.cards.some((c: { status: string }) => c.status === 'later')).toBe(false);
  });

  it('the annual report assembles the year from the records; the manager writes its text; a printable page', async () => {
    const fx = await setup();
    const entity = (await api(fx.t.sara).post('/sustainability/entities', { legalNameAr: 'جهة تجريبية', sector: 'غير ربحي', region: 'الرياض' })).body._id as string;
    const ini = (await api(fx.t.sara).post('/sustainability/initiatives', { nameAr: 'مبادرة', entityId: entity, contact: { name: 'مسؤول تجريبي', mobile: '0500000001' }, location: 'مقر', region: 'الرياض', materialCodes: ['clothes'], visitDate: day(1) })).body._id as string;
    await api(fx.t.turki).post(`/sustainability/initiatives/${ini}/actions`, { action: 'ops_schedule', scheduledAt: `${day(1)}T07:00:00.000Z` });
    await api(fx.t.turki).post(`/sustainability/initiatives/${ini}/actions`, { action: 'ops_complete', receipt: { receivedAt: day(1), lines: [{ materialCode: 'clothes', weightKg: 2500 }], photoAttachmentIds: [await upload(fx.t.turki, 'p.jpg', 'image/jpeg')] } });
    const vol = (await api(fx.t.sara).post('/sustainability/volunteering', opportunity(fx))).body._id as string;
    await api(fx.t.sara).post(`/sustainability/volunteering/${vol}/state`, { state: 'in_progress' });
    await api(fx.t.sara).patch(`/sustainability/volunteering/${vol}`, { registeredVolunteers: 22, actualParticipants: 18, actualResult: 'نتيجة', beneficiaries: 120 });
    const report = await api(fx.t.sara).get(`/sustainability/annual-report/${year}`);
    expect(report.status, JSON.stringify(report.body)).toBe(200);
    expect(report.body).toMatchObject({
      year,
      weights: { totalKg: 2500, byMaterial: [{ materialName: 'ملابس', kg: 2500 }] },
      initiatives: { registered: 1, done: 1, destructionDone: 0, certificates: 0 },
      partnerships: { active: 0, registered: 0, agreementsSigned: 0, reviews: 0 },
      grants: { applications: 0, accepted: 0, awardedHalalas: 0 },
      volunteering: { opportunities: 1, registeredVolunteers: 22, actualParticipants: 18, achievementBp: 9000, beneficiaries: 120 },
      awareness: 120,
      can: { edit: false },
    });
    // No factor → no impact figure, in the report as everywhere.
    expect(report.body.impact.every((i: { value: unknown }) => i.value === null)).toBe(true);
    expect(report.body.weights.totalKg).toBe((await api(fx.t.sara).get(`/sustainability/weights/summary?groupBy=year&from=${year}-01-01&to=${year}-12-31`)).body.totalKg);
    // Text sections: the manager only.
    expect((await api(fx.t.sara).put(`/sustainability/annual-report/${year}`, { sections: { intro: 'كلمة' } })).status).toBe(403);
    expect((await api(fx.t.reem).put(`/sustainability/annual-report/${year}`, { sections: { intro: 'كلمة', unknown: 'x' } })).status).toBe(400);
    const saved = await api(fx.t.reem).put(`/sustainability/annual-report/${year}`, { sections: { intro: 'كلمة افتتاحية تجريبية', highlights: 'إنجاز تجريبي <b>' } });
    expect(saved.body).toMatchObject({ sections: { intro: 'كلمة افتتاحية تجريبية', highlights: 'إنجاز تجريبي <b>', challenges: '', outlook: '' }, updatedByName: fx.u.reem.displayNameAr, can: { edit: true } });
    const page = await api(fx.t.ceo).get(`/sustainability/annual-report/${year}/print`);
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    for (const text of [`تقرير الاستدامة السنوي ${year}`, 'كلمة افتتاحية تجريبية', 'لم يُعتمد معامل الأثر', 'نسبة تحقيق العدد المستهدف', 'إنجاز تجريبي &lt;b&gt;']) expect(page.text, text).toContain(text);
    expect(page.text).not.toContain('إنجاز تجريبي <b>');
    expect((await api(fx.t.omar).get(`/sustainability/annual-report/${year}`)).status).toBe(403);
    expect((await api(fx.t.sara).get('/sustainability/annual-report/abc')).status).toBe(400);
    expect(await AuditLog.exists({ resource: 'sustainability.reports', action: 'export', resourceId: `annual:${year}` })).toBeTruthy();
    // The landing page: all six options are open.
    expect((await api(fx.t.sara).get('/sustainability/home')).body.options.every((o: { available: boolean }) => o.available)).toBe(true);
  });
});
