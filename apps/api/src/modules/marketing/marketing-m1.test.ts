import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { upload } from '../../test/salesFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Notification } from '../../core/notifications/model';
import { AuditLog } from '../../core/audit/model';
import { Task } from '../../core/tasks/model';
import { DocumentRecord } from '../../core/documents/model';
import { StageLog } from '../../core/workflow/model';
import { Employee } from '../hr/model';
import { periodBounds, riyadhPeriod } from '../../core/kpi/service';
import { runPrepReminders } from '../../core/calendar/jobs';
import { buildCards, cardStatus } from './analysis.service';
import { MktActual, MktCampaign, MktContentItem, MktEvent, MktPlan, MktPlatformAccount, MktProject } from './model';
import { TargetVersion } from '../../core/targets/model';
import { runCampaignReportJob } from './service';

const app = () => testApp();
const api = (token: string) => ({
  get: (path: string) => request(app()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) => request(app()).post(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  patch: (path: string, body?: object) => request(app()).patch(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  put: (path: string, body?: object) => request(app()).put(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  del: (path: string) => request(app()).delete(`/api/v1${path}`).set(auth(token)),
});

/**
 * Fixtures: the Marketing department with its manager (hind) and two staff (lama, noura), two executives, a member of
 * Sales, of «التنمية» and of HR, and a user who is both Marketing manager and executive (segregation of duties).
 */
async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const marketing = await makeDepartment('marketing', 'التسويق');
  const sales = await makeDepartment('sales', 'المبيعات');
  const sustainability = await makeDepartment('sustainability', 'التنمية المستدامة والشراكات');
  const hr = await makeDepartment('hr', 'الموارد البشرية');
  const mk = { departmentId: marketing._id };
  const u = {
    hind: await makeUser('hind@eayni.local', [{ role: 'employee' }, { role: 'department_manager', departmentId: String(marketing._id) }], mk),
    lama: await makeUser('lama@eayni.local', [{ role: 'employee' }], mk),
    noura: await makeUser('noura@eayni.local', [{ role: 'employee' }], mk),
    both: await makeUser('both@eayni.local', [{ role: 'employee' }, { role: 'department_manager', departmentId: String(marketing._id) }, { role: 'executive' }], mk),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
    reem: await makeUser('reem@eayni.local', [{ role: 'employee' }], { departmentId: sales._id }),
    dana: await makeUser('dana@eayni.local', [{ role: 'employee' }], { departmentId: sustainability._id }),
    omar: await makeUser('omar@eayni.local', [{ role: 'employee' }], { departmentId: hr._id }),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  return { u, t, depts: { marketing: String(marketing._id), sales: String(sales._id), sustainability: String(sustainability._id), hr: String(hr._id) } };
}
type Fx = Awaited<ReturnType<typeof setup>>;

/** Employee files for the Marketing users: the task assignee directory reads the HR employee record [EP §16]. */
async function employeeFiles(fx: Fx) {
  const people = [fx.u.hind, fx.u.lama, fx.u.noura];
  await Employee.create(
    people.map((user, i) => ({
      employeeNumber: `EMP-2026-9000${i}`,
      userId: user._id,
      firstNameAr: user.displayNameAr,
      lastNameAr: 'التسويق',
      fullNameAr: user.displayNameAr,
      gender: 'female' as const,
      nationality: 'سعودي',
      identity: { type: 'national_id' as const, numberEnc: `enc-${i}`, numberHash: `hash-${i}` },
      workEmail: user.email,
      departmentId: fx.depts.marketing,
      hireDate: new Date('2024-01-10'),
      status: 'active' as const,
    })),
  );
}

async function project(fx: Fx, extra: Record<string, unknown> = {}) {
  const res = await api(fx.t.hind).post('/marketing/projects', {
    nameAr: 'تطبيق عيني',
    strategy: 'زيادة تحميلات التطبيق',
    platforms: ['Instagram', 'X'],
    segments: ['families'],
    ownerUserId: String(fx.u.lama._id),
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    plannedBudgetHalalas: 50_000_00,
    ...extra,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body._id as string;
}
const period = riyadhPeriod();
const inPeriod = (minutes = 1) => new Date(periodBounds(period).from.getTime() + minutes * 60_000);
/**
 * The plan-version tests' «now»: Wednesday 2026-11-18, 10:00 Riyadh. Their items sit in January and in December of the
 * plan's year, and adherence counts the items due by today [MKT §2, §4]; on the real clock they failed every year from
 * 1 to 19 January, before the January items fall due. Only `Date` is faked (timers stay real for the database); it keeps
 * ticking from that instant.
 */
const PLAN_NOW = new Date('2026-11-18T07:00:00Z');
const fixClock = () => {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(PLAN_NOW);
};
afterEach(() => {
  vi.useRealTimers();
});

describe('Marketing M1 — projects, accounts, contracts, documents [MKT §6, §7, §14, §15.11]', () => {
  it('roles are implied by the department: members are staff, the department manager is the Marketing manager, others get nothing', async () => {
    const fx = await setup();
    const me = async (token: string) => new Map<string, { actions: string[]; scope: string }>(((await api(token).get('/auth/me')).body.user.permissions as { resource: string; actions: string[]; scope: string }[]).map((p) => [p.resource, p]));
    const staff = await me(fx.t.lama);
    expect(staff.get('marketing.projects')).toMatchObject({ actions: ['view'], scope: 'department' });
    expect(staff.get('marketing.projects.file')?.scope).toBe('own');
    expect(staff.get('marketing.lists')).toBeUndefined();
    const mgr = await me(fx.t.hind);
    expect(mgr.get('marketing.projects')?.actions).toEqual(expect.arrayContaining(['create', 'edit', 'delete']));
    expect(mgr.get('marketing.plans')?.actions).not.toContain('approve');
    const exec = await me(fx.t.ceo);
    expect(exec.get('marketing.plans')?.actions).toEqual(expect.arrayContaining(['view', 'approve']));
    expect(exec.get('marketing.accounts')).toBeUndefined();
    for (const outsider of [fx.t.reem, fx.t.omar]) {
      expect((await api(outsider).get('/marketing/projects')).status).toBe(403);
      expect((await api(outsider).get('/marketing/dashboard')).status).toBe(403);
    }
  });

  it('only the manager creates a project; owner and members must be Marketing staff; the owner is notified; history and audit are written', async () => {
    const fx = await setup();
    const body = { nameAr: 'مبادرة المدارس', ownerUserId: String(fx.u.lama._id), startDate: '2026-02-01' };
    expect((await api(fx.t.lama).post('/marketing/projects', body)).status).toBe(403);
    expect((await api(fx.t.ceo).post('/marketing/projects', body)).status).toBe(403);
    expect((await api(fx.t.hind).post('/marketing/projects', { ...body, ownerUserId: String(fx.u.reem._id) })).status).toBe(400);
    expect((await api(fx.t.hind).post('/marketing/projects', { ...body, platforms: ['MySpace'] })).status).toBe(400);
    expect((await api(fx.t.hind).post('/marketing/projects', { ...body, endDate: '2026-01-01' })).status).toBe(400);
    const id = await project(fx, { memberUserIds: [String(fx.u.noura._id)] });
    const p = await MktProject.findById(id).lean();
    expect(p!.number).toMatch(/^MKP-\d{4}-\d{5}$/);
    expect(p!.state).toBe('planned');
    expect(await Notification.countDocuments({ type: 'marketing.project.assigned' })).toBe(2);
    expect(await MktEvent.exists({ recordType: 'project', recordId: id, type: 'created' })).toBeTruthy();
    expect(await AuditLog.exists({ resource: 'marketing.projects', resourceId: id, action: 'create' })).toBeTruthy();
  });

  it('Q13: every member sees the basic card of every project; the file opens only for the owner, the members, the manager and the executive', async () => {
    const fx = await setup();
    const id = await project(fx);
    // noura is in Marketing but not on the project.
    const list = await api(fx.t.noura).get('/marketing/projects');
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({ nameAr: 'تطبيق عيني', onProject: false, canOpen: false });
    const card = await api(fx.t.noura).get(`/marketing/projects/${id}`);
    expect(card.status).toBe(200);
    expect(card.body.restricted).toBe(true);
    for (const hiddenKey of ['strategy', 'plannedBudgetHalalas', 'members', 'counts']) expect(card.body).not.toHaveProperty(hiddenKey);
    for (const sub of ['documents', 'accounts', 'contracts', 'history', 'analysis'])
      expect((await api(fx.t.noura).get(`/marketing/projects/${id}/${sub}`)).status, sub).toBe(404);
    // A write on a card she can see but is not on is refused, not hidden.
    expect((await api(fx.t.noura).patch(`/marketing/projects/${id}`, { strategy: 'x y' })).status).toBe(403);
    expect((await api(fx.t.noura).get('/marketing/projects?mine=true')).body.items).toHaveLength(0);
    // The owner opens the file and edits the strategy, but not the team or the budget.
    const own = await api(fx.t.lama).get(`/marketing/projects/${id}`);
    expect(own.body).toMatchObject({ restricted: false, strategy: 'زيادة تحميلات التطبيق', plannedBudgetHalalas: 50_000_00, revenue: { available: false } });
    expect((await api(fx.t.lama).patch(`/marketing/projects/${id}`, { strategy: 'استراتيجية محدثة' })).status).toBe(200);
    expect((await api(fx.t.lama).patch(`/marketing/projects/${id}`, { plannedBudgetHalalas: 1 })).status).toBe(403);
    expect((await api(fx.t.lama).patch(`/marketing/projects/${id}`, { memberUserIds: [String(fx.u.noura._id)] })).status).toBe(403);
    // The manager adds noura: she is told and the file opens for her.
    expect((await api(fx.t.hind).patch(`/marketing/projects/${id}`, { memberUserIds: [String(fx.u.noura._id)] })).status).toBe(200);
    expect(await Notification.exists({ userId: fx.u.noura._id, type: 'marketing.project.assigned' })).toBeTruthy();
    expect((await api(fx.t.noura).get(`/marketing/projects/${id}`)).body.restricted).toBe(false);
    // The executive reads the file but never the platform accounts.
    expect((await api(fx.t.ceo).get(`/marketing/projects/${id}`)).body.restricted).toBe(false);
    expect((await api(fx.t.ceo).get(`/marketing/projects/${id}/contracts`)).status).toBe(200);
    expect((await api(fx.t.ceo).get(`/marketing/projects/${id}/accounts`)).status).toBe(403);
    expect((await api(fx.t.ceo).patch(`/marketing/projects/${id}`, { strategy: 'x y' })).status).toBe(403);
    expect((await api(fx.t.hind).get('/marketing/projects/000000000000000000000000')).status).toBe(404);
  });

  it('project states are the five of MKT §7.1; stopping or cancelling needs a reason; staff cannot change the state', async () => {
    const fx = await setup();
    const id = await project(fx);
    expect((await api(fx.t.lama).post(`/marketing/projects/${id}/state`, { state: 'in_progress' })).status).toBe(403);
    expect((await api(fx.t.hind).post(`/marketing/projects/${id}/state`, { state: 'archived' })).status).toBe(400);
    expect((await api(fx.t.hind).post(`/marketing/projects/${id}/state`, { state: 'in_progress' })).status).toBe(200);
    expect((await api(fx.t.hind).post(`/marketing/projects/${id}/state`, { state: 'in_progress' })).status).toBe(400);
    expect((await api(fx.t.hind).post(`/marketing/projects/${id}/state`, { state: 'paused' })).status).toBe(400);
    expect((await api(fx.t.hind).post(`/marketing/projects/${id}/state`, { state: 'paused', reason: 'بانتظار الميزانية' })).status).toBe(200);
    const history = await api(fx.t.lama).get(`/marketing/projects/${id}/history`);
    expect(history.body.items.filter((e: { type: string }) => e.type === 'state_changed').map((e: { to: string; note?: string }) => [e.to, e.note ?? null])).toEqual([['paused', 'بانتظار الميزانية'], ['in_progress', null]]);
  });

  it('Q1: a platform account never stores a password — the API has no such field, anywhere', async () => {
    const fx = await setup();
    const id = await project(fx);
    const base = { platform: 'Instagram', handle: '@eayni', responsibleUserId: String(fx.u.lama._id), credentialLocation: 'خزنة التسويق في مدير كلمات المرور', twoFactorHolderUserId: String(fx.u.hind._id) };
    for (const key of ['password', 'username', 'passwordHash', 'secret', 'token'])
      expect((await api(fx.t.hind).post(`/marketing/projects/${id}/accounts`, { ...base, [key]: 'S3cret!' })).status, key).toBe(400);
    expect((await api(fx.t.lama).post(`/marketing/projects/${id}/accounts`, base)).status).toBe(403);
    expect((await api(fx.t.hind).post(`/marketing/projects/${id}/accounts`, { ...base, platform: 'MySpace' })).status).toBe(400);
    const created = await api(fx.t.hind).post(`/marketing/projects/${id}/accounts`, base);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    // Nothing that looks like a login exists in the stored document or the model.
    const stored = await MktPlatformAccount.findById(created.body._id).lean();
    expect(Object.keys(stored!).filter((k) => /pass|secret|token|username/i.test(k))).toEqual([]);
    expect(Object.keys(MktPlatformAccount.schema.paths).filter((k) => /pass|secret|token|username/i.test(k))).toEqual([]);
    // The owner of the project sees where the login is kept; every view is audited as sensitive.
    const seen = await api(fx.t.lama).get(`/marketing/projects/${id}/accounts`);
    expect(seen.body).toMatchObject({ passwordsStored: false, canEdit: false });
    expect(seen.body.items[0]).toMatchObject({ handle: '@eayni', credentialLocation: 'خزنة التسويق في مدير كلمات المرور', connection: { state: 'none' } });
    expect(Object.keys(seen.body.items[0]).filter((k) => /pass|secret|token|username/i.test(k))).toEqual([]);
    expect(await AuditLog.exists({ resource: 'marketing.accounts', action: 'view', sensitive: true })).toBeTruthy();
    // Several platforms per project [MKT §7.1 متطلبات إضافية]; an account on a new platform activates it on the project.
    expect((await api(fx.t.hind).post(`/marketing/projects/${id}/accounts`, { ...base, platform: 'TikTok', handle: '@eayni.tt' })).status).toBe(201);
    expect((await MktProject.findById(id).lean())!.platforms).toEqual(['Instagram', 'X', 'TikTok']);
    expect((await api(fx.t.hind).del(`/marketing/projects/${id}/accounts/${created.body._id}`)).status).toBe(204);
    expect((await api(fx.t.lama).get(`/marketing/projects/${id}/accounts`)).body.items).toHaveLength(1);
  });

  it('documents and contracts are kept in the project file with uploader and time; a new upload is a version; several contracts per project', async () => {
    const fx = await setup();
    const id = await project(fx);
    const first = await upload(fx.t.lama, 'profile.pdf');
    const doc = { type: 'profile', titleAr: 'الملف التعريفي للمشروع', attachmentId: first };
    expect((await api(fx.t.noura).post(`/marketing/projects/${id}/documents`, doc)).status).toBe(403);
    expect((await api(fx.t.lama).post(`/marketing/projects/${id}/documents`, { ...doc, type: 'selfie' })).status).toBe(400);
    expect((await api(fx.t.lama).post(`/marketing/projects/${id}/documents`, doc)).status).toBe(201);
    expect((await api(fx.t.lama).post(`/marketing/projects/${id}/documents`, { ...doc, attachmentId: await upload(fx.t.lama, 'profile-v2.pdf') })).status).toBe(201);
    expect((await api(fx.t.lama).post(`/marketing/projects/${id}/documents`, { type: 'event_report', titleAr: 'تقرير معرض البيئة', attachmentId: await upload(fx.t.lama, 'expo.pdf') })).status).toBe(201);
    const docs = await api(fx.t.lama).get(`/marketing/projects/${id}/documents`);
    expect(docs.body.items).toHaveLength(2);
    expect(docs.body.items.find((d: { type: string }) => d.type === 'profile')).toMatchObject({ version: 2, versions: 2, uploadedByName: 'lama' });
    expect((await api(fx.t.lama).get(`/marketing/projects/${id}/documents?includeOld=true`)).body.items).toHaveLength(3);
    // The file itself is reachable by people on the project only.
    expect((await api(fx.t.noura).get(`/files/${first}/url`)).status).toBeGreaterThanOrEqual(403);
    expect((await api(fx.t.lama).get(`/files/${first}/url`)).status).toBe(200);
    // Contracts: kind from the list, several per project, each with its own expiry alert document.
    const contract = (name: string) => ({ kind: 'مؤثر', counterpartyName: name, startDate: '2026-03-01', endDate: '2026-09-01' });
    expect((await api(fx.t.lama).post(`/marketing/projects/${id}/contracts`, { ...contract('أحمد'), kind: 'غير معروف', attachmentId: await upload(fx.t.lama) })).status).toBe(400);
    expect((await api(fx.t.lama).post(`/marketing/projects/${id}/contracts`, { ...contract('أحمد'), attachmentId: await upload(fx.t.lama) })).status).toBe(201);
    expect((await api(fx.t.lama).post(`/marketing/projects/${id}/contracts`, { ...contract('سارة'), attachmentId: await upload(fx.t.lama) })).status).toBe(201);
    const contracts = await api(fx.t.lama).get(`/marketing/projects/${id}/contracts`);
    expect(contracts.body.items.map((c: { counterpartyName: string }) => c.counterpartyName).sort()).toEqual(['أحمد', 'سارة']);
    const expiring = await DocumentRecord.find({ ownerType: 'marketing_project', ownerId: id, type: /^contract:/, expiryDate: { $ne: null } }).lean();
    expect(new Set(expiring.map((d) => d.type)).size).toBe(2);
    // Deleting is the manager's; the delete is soft and logged.
    const cid = contracts.body.items[0]._id;
    expect((await api(fx.t.lama).del(`/marketing/projects/${id}/contracts/${cid}`)).status).toBe(403);
    expect((await api(fx.t.hind).del(`/marketing/projects/${id}/contracts/${cid}`)).status).toBe(204);
    expect((await api(fx.t.hind).get(`/marketing/projects/${id}/contracts`)).body.items).toHaveLength(1);
    expect((await api(fx.t.lama).del(`/marketing/projects/${id}/documents/${docs.body.items[0]._id}`)).status).toBe(403);
  });

  it('the manager edits the Marketing lists; staff cannot; provisional lists are flagged', async () => {
    const fx = await setup();
    const meta = await api(fx.t.lama).get('/marketing/meta');
    expect(meta.body.lists.platforms.values).toEqual(['Instagram', 'X', 'TikTok', 'Snapchat']);
    expect(meta.body.lists.campaignKinds.values).toEqual(['رقمية', 'ميدانية', 'توعوية']);
    expect(meta.body.lists.eventKinds.provisional).toBe(true);
    expect(meta.body.lists.prepStatuses.provisional).toBe(true);
    expect(meta.body.can).toMatchObject({ createProject: false, setTargets: false, approvePlans: false });
    expect((await api(fx.t.lama).put('/marketing/lists/platforms', { values: ['Instagram'] })).status).toBe(403);
    expect((await api(fx.t.hind).put('/marketing/lists/unknown', { values: ['x'] })).status).toBe(404);
    expect((await api(fx.t.hind).put('/marketing/lists/platforms', { values: ['Instagram', 'X', 'TikTok', 'Snapchat', 'LinkedIn'] })).status).toBe(200);
    expect((await api(fx.t.lama).get('/marketing/meta')).body.lists.platforms.values).toContain('LinkedIn');
  });
});

describe('Marketing M1 — campaigns and the 7-day report [MKT §2.3, §2.6]', () => {
  it('a campaign always belongs to a project; staff create on their projects only; kinds come from the list', async () => {
    const fx = await setup();
    const id = await project(fx);
    const base = { projectId: id, nameAr: 'حملة العودة للمدارس', kind: 'رقمية', startDate: '2026-08-01', endDate: '2026-08-20', platforms: ['Instagram'] };
    const { projectId: _omit, ...withoutProject } = base;
    expect((await api(fx.t.hind).post('/marketing/campaigns', withoutProject)).status).toBe(400);
    expect((await api(fx.t.hind).post('/marketing/campaigns', { ...base, kind: 'تلفزيونية' })).status).toBe(400);
    expect((await api(fx.t.hind).post('/marketing/campaigns', { ...base, endDate: '2026-07-01' })).status).toBe(400);
    expect((await api(fx.t.noura).post('/marketing/campaigns', base)).status).toBe(403);
    const created = await api(fx.t.lama).post('/marketing/campaigns', base);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.number).toMatch(/^CMP-\d{4}-\d{5}$/);
    const c = await MktCampaign.findById(created.body._id).lean();
    expect(String(c!.ownerUserId)).toBe(String(fx.u.lama._id));
    // Report deadline = end date + 7 calendar days (setting).
    expect(c!.reportDueAt!.toISOString()).toBe(new Date('2026-08-27T23:59:59.999+03:00').toISOString());
    expect((await api(fx.t.noura).get('/marketing/campaigns')).body.items).toHaveLength(0);
    expect((await api(fx.t.noura).get(`/marketing/campaigns/${created.body._id}`)).status).toBe(404);
    expect((await api(fx.t.ceo).get('/marketing/campaigns')).body.items).toHaveLength(1);
    // States: planned → running → ended; cancel needs a reason; no way back.
    expect((await api(fx.t.lama).post(`/marketing/campaigns/${created.body._id}/state`, { state: 'ended' })).status).toBe(400);
    expect((await api(fx.t.lama).post(`/marketing/campaigns/${created.body._id}/state`, { state: 'cancelled' })).status).toBe(400);
    expect((await api(fx.t.lama).post(`/marketing/campaigns/${created.body._id}/state`, { state: 'running' })).status).toBe(200);
    expect((await api(fx.t.lama).patch(`/marketing/campaigns/${created.body._id}`, { plannedBudgetHalalas: 10_000_00 })).status).toBe(403);
    expect((await api(fx.t.hind).patch(`/marketing/campaigns/${created.body._id}`, { plannedBudgetHalalas: 10_000_00 })).status).toBe(200);
  });

  it('when a campaign ends the owner gets a report task once; after 7 days without a report the owner and the manager are told once; the report closes the task', async () => {
    const fx = await setup();
    const id = await project(fx);
    const created = await api(fx.t.lama).post('/marketing/campaigns', { projectId: id, nameAr: 'حملة اليوم العالمي للبيئة', kind: 'توعوية', startDate: '2026-06-01', endDate: '2026-06-05' });
    const cid = created.body._id as string;
    await api(fx.t.lama).post(`/marketing/campaigns/${cid}/state`, { state: 'running' });
    // A report before the end is refused.
    expect((await MktCampaign.updateOne({ _id: cid }, { $set: { endDate: '2099-01-01' } })).modifiedCount).toBe(1);
    expect((await api(fx.t.lama).post(`/marketing/campaigns/${cid}/report`, { attachmentId: await upload(fx.t.lama) })).status).toBe(400);
    await MktCampaign.updateOne({ _id: cid }, { $set: { endDate: '2026-06-05' } });
    const dayAfter = new Date('2026-06-06T06:00:00+03:00');
    expect(await runCampaignReportJob(dayAfter)).toEqual({ tasks: 1, overdue: 0 });
    expect(await runCampaignReportJob(dayAfter)).toEqual({ tasks: 0, overdue: 0 });
    const task = await Task.findOne({ 'source.type': 'marketing_campaign', 'source.id': cid }).lean();
    expect(task).toMatchObject({ status: 'new', priority: 'high' });
    expect(String(task!.assigneeId)).toBe(String(fx.u.lama._id));
    expect(task!.dueAt!.toISOString()).toBe(new Date('2026-06-12T23:59:59.999+03:00').toISOString());
    expect((await MktCampaign.findById(cid).lean())!.state).toBe('ended');
    expect(await Notification.countDocuments({ type: 'marketing.campaign.report_due', userId: fx.u.lama._id })).toBe(1);
    const list = await api(fx.t.hind).get('/marketing/campaigns?reportDue=true');
    expect(list.body.items).toHaveLength(1);
    // Day 8: overdue, once.
    const late = new Date('2026-06-13T06:00:00+03:00');
    expect((await runCampaignReportJob(late)).overdue).toBe(1);
    expect((await runCampaignReportJob(late)).overdue).toBe(0);
    for (const who of [fx.u.lama, fx.u.hind]) expect(await Notification.countDocuments({ type: 'marketing.campaign.report_overdue', userId: who._id })).toBe(1);
    // The report is kept in the project file and closes the task.
    const done = await api(fx.t.lama).post(`/marketing/campaigns/${cid}/report`, { attachmentId: await upload(fx.t.lama, 'report.pdf'), summary: 'وصول جيد في المدارس' });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.report).toMatchObject({ status: 'submitted', summary: 'وصول جيد في المدارس' });
    expect((await Task.findById(task!._id).lean())!.status).toBe('done');
    expect(await DocumentRecord.exists({ ownerType: 'marketing_project', ownerId: id, type: `campaign_report:${cid}` })).toBeTruthy();
    expect((await api(fx.t.hind).get('/marketing/campaigns?reportDue=true')).body.items).toHaveLength(0);
  });
});

describe('Marketing M1 — plans approved by top management [MKT §2.1, §6.5–6.6, §14]', () => {
  const annual = (fx: Fx, projectId: string) => ({
    kind: 'annual',
    year: 2026,
    title: 'الخطة التسويقية السنوية 2026',
    items: [
      { title: 'حملة العودة للمدارس', date: '2026-08-01', projectId, ownerUserId: String(fx.u.lama._id) },
      { title: 'يوم البيئة العالمي', date: '2026-06-05', projectId },
    ],
  });

  it('the manager prepares and submits; the author never decides; an executive approves or returns with a reason; every step is logged', async () => {
    const fx = await setup();
    const pid = await project(fx);
    expect((await api(fx.t.lama).post('/marketing/plans', annual(fx, pid))).status).toBe(403);
    expect((await api(fx.t.hind).post('/marketing/plans', { ...annual(fx, pid), items: [{ title: 'خارج السنة', date: '2027-01-01' }] })).status).toBe(400);
    const created = await api(fx.t.hind).post('/marketing/plans', annual(fx, pid));
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.number).toMatch(/^MPL-\d{4}-\d{5}$/);
    const id = created.body._id as string;
    expect((await api(fx.t.hind).post('/marketing/plans', annual(fx, pid))).status).toBe(409);
    // Staff read the plan but cannot edit or send it; the executive cannot decide before it is sent.
    expect((await api(fx.t.lama).get(`/marketing/plans/${id}`)).body.state).toBe('draft');
    expect((await api(fx.t.lama).post(`/marketing/plans/${id}/submit`)).status).toBe(403);
    expect((await api(fx.t.ceo).post(`/marketing/plans/${id}/decision`, { approve: true })).status).toBe(400);
    expect((await api(fx.t.hind).post(`/marketing/plans/${id}/submit`)).status).toBe(200);
    expect(await Notification.exists({ userId: fx.u.ceo._id, type: 'marketing.plan.awaiting_approval' })).toBeTruthy();
    expect((await api(fx.t.ceo).get('/marketing/plans?awaitingMe=true')).body.items).toHaveLength(1);
    // The Marketing manager has no approval right; a sent plan is read-only.
    expect((await api(fx.t.hind).post(`/marketing/plans/${id}/decision`, { approve: true })).status).toBe(403);
    expect((await api(fx.t.hind).patch(`/marketing/plans/${id}`, { title: 'عنوان آخر' })).status).toBe(400);
    // Return needs a reason.
    expect((await api(fx.t.ceo).post(`/marketing/plans/${id}/decision`, { approve: false })).status).toBe(400);
    expect((await api(fx.t.ceo).post(`/marketing/plans/${id}/decision`, { approve: false, reason: 'أضيفوا حملة رمضان' })).status).toBe(200);
    expect((await api(fx.t.hind).get(`/marketing/plans/${id}`)).body).toMatchObject({ state: 'returned', decisionReason: 'أضيفوا حملة رمضان', can: { edit: true } });
    expect(await Notification.exists({ userId: fx.u.hind._id, type: 'marketing.plan.decided' })).toBeTruthy();
    const edited = await api(fx.t.hind).patch(`/marketing/plans/${id}`, { items: [...annual(fx, pid).items, { title: 'حملة رمضان', date: '2026-02-20', projectId: pid }] });
    expect(edited.body.items).toHaveLength(3);
    await api(fx.t.hind).post(`/marketing/plans/${id}/submit`);
    expect((await api(fx.t.ceo).post(`/marketing/plans/${id}/decision`, { approve: true })).status).toBe(200);
    const approved = await api(fx.t.lama).get(`/marketing/plans/${id}`);
    expect(approved.body).toMatchObject({ state: 'approved', stateAr: 'معتمدة', decidedByName: 'ceo', current: true, can: { edit: false } });
    expect((await StageLog.find({ recordType: 'marketing_plan', recordId: id }).sort({ at: 1 }).lean()).map((s) => s.transition)).toEqual(['submit', 'return', 'submit', 'approve']);
    expect(await AuditLog.exists({ resource: 'marketing.plans', resourceId: id, action: 'approve' })).toBeTruthy();
  });

  it('segregation of duties: a user who is both Marketing manager and executive cannot approve the plan he prepared or sent', async () => {
    const fx = await setup();
    const pid = await project(fx);
    const mine = await api(fx.t.both).post('/marketing/plans', annual(fx, pid));
    await api(fx.t.both).post(`/marketing/plans/${mine.body._id}/submit`);
    expect((await api(fx.t.both).post(`/marketing/plans/${mine.body._id}/decision`, { approve: true })).status).toBe(403);
    expect((await api(fx.t.both).get(`/marketing/plans/${mine.body._id}`)).body.transitions).toEqual([]);
    expect((await api(fx.t.both).get('/marketing/plans?awaitingMe=true')).body.items).toHaveLength(0);
    expect((await api(fx.t.ceo).post(`/marketing/plans/${mine.body._id}/decision`, { approve: true })).status).toBe(200);
  });

  it('an approved plan changes only through a new version approved again; the old version stays readable; adherence = done ÷ due to date', async () => {
    fixClock();
    const fx = await setup();
    const pid = await project(fx);
    const year = Number(riyadhPeriod().slice(0, 4));
    const op = await api(fx.t.hind).post('/marketing/plans', {
      kind: 'operating',
      year,
      projectId: pid,
      title: 'الخطة التشغيلية للمشروع',
      items: [
        { title: 'تجهيز المحتوى', date: `${year}-01-10`, ownerUserId: String(fx.u.lama._id) },
        { title: 'تصوير الإعلان', date: `${year}-01-20`, ownerUserId: String(fx.u.noura._id) },
        { title: 'مراجعة نهاية السنة', date: `${year}-12-31` },
      ],
    });
    const id = op.body._id as string;
    const item = async () => (await api(fx.t.hind).get(`/marketing/plans/${id}`)).body.items as { _id: string; title: string; canMark: boolean; overdue: boolean }[];
    // Items are followed only once the plan is approved.
    expect((await api(fx.t.lama).post(`/marketing/plans/${id}/items/${(await item())[0]._id}/status`, { status: 'done' })).status).toBe(400);
    await api(fx.t.hind).post(`/marketing/plans/${id}/submit`);
    await api(fx.t.ceo).post(`/marketing/plans/${id}/decision`, { approve: true });
    const items = await item();
    // The item's owner marks it; an employee outside the project cannot even read its plan (Q13), and the executive,
    // who reads it, is not the one who follows its items.
    expect((await api(fx.t.noura).post(`/marketing/plans/${id}/items/${items[0]._id}/status`, { status: 'done' })).status).toBe(404);
    expect((await api(fx.t.ceo).post(`/marketing/plans/${id}/items/${items[0]._id}/status`, { status: 'done' })).status).toBe(403);
    expect((await api(fx.t.lama).post(`/marketing/plans/${id}/items/${items[0]._id}/status`, { status: 'done' })).status).toBe(200);
    expect((await api(fx.t.lama).post(`/marketing/plans/${id}/items/${items[0]._id}/status`, { status: 'done' })).status).toBe(400);
    const after = await api(fx.t.hind).get(`/marketing/plans/${id}`);
    // Two items are due by now (January), one is done → 50%; the December item is not due yet.
    expect(after.body.adherence).toMatchObject({ total: 3, due: 2, done: 1, bp: 5_000 });
    // New version: a draft copy that keeps what was done; a second new version is refused while one is open.
    const v2 = await api(fx.t.hind).post(`/marketing/plans/${id}/versions`);
    expect(v2.status, JSON.stringify(v2.body)).toBe(201);
    expect((await api(fx.t.hind).post(`/marketing/plans/${id}/versions`)).status).toBe(409);
    const draft = await api(fx.t.hind).get(`/marketing/plans/${v2.body._id}`);
    expect(draft.body).toMatchObject({ version: 2, state: 'draft' });
    expect(draft.body.items[0].status).toBe('done');
    // Until v2 is approved, v1 is the plan in force.
    expect((await api(fx.t.lama).get(`/marketing/plans/${id}`)).body.current).toBe(true);
    await api(fx.t.hind).post(`/marketing/plans/${v2.body._id}/submit`);
    await api(fx.t.ceo).post(`/marketing/plans/${v2.body._id}/decision`, { approve: true });
    const old = await api(fx.t.lama).get(`/marketing/plans/${id}`);
    expect(old.body).toMatchObject({ state: 'approved', current: false });
    expect(old.body.versions.map((v: { version: number; current: boolean }) => [v.version, v.current])).toEqual([[2, true], [1, false]]);
    expect((await api(fx.t.lama).post(`/marketing/plans/${id}/items/${items[1]._id}/status`, { status: 'done' })).status).toBe(400);
  });
  it('a new version keeps what was done: editing the draft does not wipe it, and marks made on the version in force meanwhile are carried on approval', async () => {
    fixClock();
    const fx = await setup();
    const year = Number(riyadhPeriod().slice(0, 4));
    const op = await api(fx.t.hind).post('/marketing/plans', {
      kind: 'operating',
      year,
      title: 'الخطة التشغيلية للقسم',
      items: [
        { title: 'البند الأول', date: `${year}-01-05`, ownerUserId: String(fx.u.lama._id) },
        { title: 'البند الثاني', date: `${year}-01-10`, ownerUserId: String(fx.u.lama._id) },
        { title: 'البند الثالث', date: `${year}-01-15` },
      ],
    });
    const v1 = op.body._id as string;
    await api(fx.t.hind).post(`/marketing/plans/${v1}/submit`);
    await api(fx.t.ceo).post(`/marketing/plans/${v1}/decision`, { approve: true });
    type Item = { _id: string; title: string; status: string; date: string };
    const itemsOf = async (id: string) => (await api(fx.t.hind).get(`/marketing/plans/${id}`)).body.items as Item[];
    const [a, b, c] = await itemsOf(v1);
    // Approve v1, mark an item done, create v2.
    expect((await api(fx.t.lama).post(`/marketing/plans/${v1}/items/${a._id}/status`, { status: 'done', note: 'أُنجز' })).status).toBe(200);
    const v2 = (await api(fx.t.hind).post(`/marketing/plans/${v1}/versions`)).body._id as string;
    // Edit v2: rename one item, add one. The done mark copied from v1 survives; the new item starts planned.
    const keep = (i: Item, title = i.title) => ({ _id: i._id, title, date: i.date });
    const edited = await api(fx.t.hind).patch(`/marketing/plans/${v2}`, { items: [keep(a), keep(b), keep(c, 'البند الثالث (معدّل)'), { title: 'بند جديد', date: `${year}-01-20` }] });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect((edited.body.items as Item[]).map((i) => [i.title, i.status])).toEqual([['البند الأول', 'done'], ['البند الثاني', 'planned'], ['البند الثالث (معدّل)', 'planned'], ['بند جديد', 'planned']]);
    const kept = (await MktPlan.findById(v2).lean())!.items[0];
    expect(kept).toMatchObject({ status: 'done', statusNote: 'أُنجز' });
    expect(String(kept.doneByUserId)).toBe(String(fx.u.lama._id));
    expect(kept.doneAt).toBeInstanceOf(Date);
    // Meanwhile a second item is done on v1, still the plan in force.
    expect((await api(fx.t.lama).post(`/marketing/plans/${v1}/items/${b._id}/status`, { status: 'done' })).status).toBe(200);
    const before = (await api(fx.t.hind).get(`/marketing/plans/${v1}`)).body.adherence;
    expect(before).toMatchObject({ done: 2, due: 3 });
    await api(fx.t.hind).post(`/marketing/plans/${v2}/submit`);
    expect((await api(fx.t.ceo).post(`/marketing/plans/${v2}/decision`, { approve: true })).status).toBe(200);
    const after = await api(fx.t.hind).get(`/marketing/plans/${v2}`);
    expect((after.body.items as Item[]).map((i) => i.status)).toEqual(['done', 'done', 'planned', 'planned']);
    // Both items are done in v2; the added item is due too, so 2 of 4 — nothing that was done is lost.
    expect(after.body.adherence).toMatchObject({ done: 2, due: 4 });
    expect(after.body.current).toBe(true);
    // Without the added item the ratio is exactly what v1 showed.
    const v3 = (await api(fx.t.hind).post(`/marketing/plans/${v2}/versions`)).body._id as string;
    const cur = await itemsOf(v3);
    await api(fx.t.hind).patch(`/marketing/plans/${v3}`, { items: cur.slice(0, 3).map((i) => keep(i)) });
    await api(fx.t.hind).post(`/marketing/plans/${v3}/submit`);
    await api(fx.t.ceo).post(`/marketing/plans/${v3}/decision`, { approve: true });
    expect((await api(fx.t.hind).get(`/marketing/plans/${v3}`)).body.adherence).toMatchObject({ done: before.done, due: before.due, bp: before.bp });
    // A status that is further along on the draft is never pulled back by the older version.
    expect((await MktPlan.findById(v1).lean())!.items.map((i) => i.status)).toEqual(['done', 'done', 'planned']);
  });

  it('a plan file is claimed only when it changes: v2 keeps the file of v1 through edits, and a second manager edits a draft whose file he did not upload', async () => {
    const fx = await setup();
    const file = await upload(fx.t.hind, 'plan.pdf');
    const made = await api(fx.t.hind).post('/marketing/plans', { kind: 'operating', year: 2026, title: 'خطة بملف', attachmentId: file, items: [{ title: 'بند', date: '2026-02-01' }] });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const v1 = made.body._id as string;
    // A second manager edits the draft and resends the same file id: no claim, no error.
    const other = await api(fx.t.both).patch(`/marketing/plans/${v1}`, { attachmentId: file, items: [{ title: 'بند معدّل', date: '2026-02-01' }] });
    expect(other.status, JSON.stringify(other.body)).toBe(200);
    expect(other.body.attachmentId).toBe(file);
    await api(fx.t.hind).post(`/marketing/plans/${v1}/submit`);
    await api(fx.t.ceo).post(`/marketing/plans/${v1}/decision`, { approve: true });
    const v2 = (await api(fx.t.both).post(`/marketing/plans/${v1}/versions`)).body._id as string;
    const items = (await api(fx.t.hind).get(`/marketing/plans/${v2}`)).body.items as { _id: string; title: string; date: string }[];
    // Editing the items of v2, with the file id resent (as an older client does) and without it.
    for (const body of [{ attachmentId: file }, {}]) {
      const edit = await api(fx.t.hind).patch(`/marketing/plans/${v2}`, { ...body, items: [{ _id: items[0]._id, title: 'بند v2', date: items[0].date }, { title: 'بند جديد', date: '2026-03-01' }] });
      expect(edit.status, JSON.stringify(edit.body)).toBe(200);
      expect(edit.body.attachmentId).toBe(file);
    }
    expect((await api(fx.t.lama).get(`/files/${file}/url`)).status).toBe(200);
    // A new file on v2 is claimed for v2 as before.
    const fresh = await upload(fx.t.hind, 'plan-v2.pdf');
    const swapped = await api(fx.t.hind).patch(`/marketing/plans/${v2}`, { attachmentId: fresh });
    expect(swapped.status, JSON.stringify(swapped.body)).toBe(200);
    expect(swapped.body.attachmentId).toBe(fresh);
    expect((await api(fx.t.lama).get(`/files/${fresh}/url`)).status).toBe(200);
  });

  it('Q13: the operating plan of a project follows the project file; department plans stay visible to every Marketing member', async () => {
    const fx = await setup();
    const pid = await project(fx); // owner lama; noura is in Marketing but not on the project
    const year = Number(period.slice(0, 4));
    const projectPlan = await api(fx.t.hind).post('/marketing/plans', { kind: 'operating', year, projectId: pid, title: 'خطة المشروع', attachmentId: await upload(fx.t.hind, 'plan.pdf'), items: [{ title: 'بند', date: `${year}-01-10`, ownerUserId: String(fx.u.lama._id) }] });
    const deptPlan = await api(fx.t.hind).post('/marketing/plans', { kind: 'operating', year, title: 'خطة القسم', items: [{ title: 'بند القسم', date: `${year}-01-10` }] });
    const annual = await api(fx.t.hind).post('/marketing/plans', { kind: 'annual', year, title: 'الخطة السنوية', items: [{ title: 'حملة', date: `${year}-03-01`, projectId: pid }] });
    const calendar = await api(fx.t.hind).post('/marketing/plans', { kind: 'content_month', year, month: 1, title: 'تقويم يناير', items: [{ title: 'صورة', date: `${year}-01-03`, platform: 'Instagram', contentType: 'photo', projectId: pid }] });
    for (const r of [projectPlan, deptPlan, annual, calendar]) expect(r.status, JSON.stringify(r.body)).toBe(201);
    const titles = async (token: string, qs = '') => ((await api(token).get(`/marketing/plans${qs}`)).body.items as { title: string }[]).map((p) => p.title).sort();
    const all = ['الخطة السنوية', 'تقويم يناير', 'خطة القسم', 'خطة المشروع'].sort();
    // Outside the project: the project's plan is neither listed nor readable, nor is its file; the department plans are.
    expect(await titles(fx.t.noura)).toEqual(all.filter((x) => x !== 'خطة المشروع'));
    expect(await titles(fx.t.noura, `?projectId=${pid}`)).toEqual([]);
    expect((await api(fx.t.noura).get(`/marketing/plans/${projectPlan.body._id}`)).status).toBe(404);
    const file = (await MktPlan.findById(projectPlan.body._id).lean())!.attachmentId;
    expect((await api(fx.t.noura).get(`/files/${file}/url`)).status).toBeGreaterThanOrEqual(403);
    for (const p of [deptPlan, annual, calendar]) expect((await api(fx.t.noura).get(`/marketing/plans/${p.body._id}`)).status).toBe(200);
    // On the project, managing the department, or the executive: everything.
    for (const token of [fx.t.lama, fx.t.hind, fx.t.ceo]) {
      expect(await titles(token)).toEqual(all);
      expect((await api(token).get(`/marketing/plans/${projectPlan.body._id}`)).status).toBe(200);
    }
    expect((await api(fx.t.lama).get(`/files/${file}/url`)).status).toBe(200);
    // Marking an item of a closed plan is closed too, even for a Marketing member.
    await api(fx.t.hind).post(`/marketing/plans/${projectPlan.body._id}/submit`);
    await api(fx.t.ceo).post(`/marketing/plans/${projectPlan.body._id}/decision`, { approve: true });
    const item = (await api(fx.t.hind).get(`/marketing/plans/${projectPlan.body._id}`)).body.items[0]._id;
    expect((await api(fx.t.noura).post(`/marketing/plans/${projectPlan.body._id}/items/${item}/status`, { status: 'done' })).status).toBe(404);
    expect((await api(fx.t.lama).post(`/marketing/plans/${projectPlan.body._id}/items/${item}/status`, { status: 'done' })).status).toBe(200);
    // Once noura joins the project, its plan opens for her.
    await api(fx.t.hind).patch(`/marketing/projects/${pid}`, { memberUserIds: [String(fx.u.noura._id)] });
    expect(await titles(fx.t.noura)).toEqual(all);
    expect((await api(fx.t.noura).get(`/marketing/plans/${projectPlan.body._id}`)).status).toBe(200);
  });
});

describe('Marketing M1 — content, analysis builder, targets and KPIs [MKT §4, §12, §13]', () => {
  it('staff add content, only the manager marks it published; counts are per platform and type [MKT §4 ملاحظة تقنية]', async () => {
    const fx = await setup();
    const pid = await project(fx);
    const piece = (contentType: string, platform: string, title: string) => ({ projectId: pid, platform, contentType, title });
    expect((await api(fx.t.noura).post('/marketing/content', piece('photo', 'Instagram', 'صورة توعوية'))).status).toBe(403);
    expect((await api(fx.t.lama).post('/marketing/content', piece('gif', 'Instagram', 'نوع غير معرّف'))).status).toBe(400);
    const ids: string[] = [];
    for (const [type, platform] of [['photo', 'Instagram'], ['photo', 'Instagram'], ['video', 'Instagram'], ['reel', 'X'], ['post', 'X']] as const) {
      const r = await api(fx.t.lama).post('/marketing/content', piece(type, platform, `قطعة ${type} على ${platform}`));
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      ids.push(r.body._id);
    }
    expect((await api(fx.t.lama).post(`/marketing/content/${ids[0]}/publish`, {})).status).toBe(403);
    expect((await api(fx.t.hind).post(`/marketing/content/${ids[0]}/publish`, { publishedAt: new Date(Date.now() + 86_400_000).toISOString() })).status).toBe(400);
    // M3: material is approved before it is published [MKT §2.7]; the approval flow itself is tested in marketing-m3.
    expect((await api(fx.t.hind).post(`/marketing/content/${ids[0]}/publish`, {})).status).toBe(400);
    for (const id of ids.slice(0, 4)) {
      expect((await api(fx.t.hind).post(`/marketing/content/${id}/decision`, { approve: true })).status).toBe(200);
      expect((await api(fx.t.hind).post(`/marketing/content/${id}/publish`, {})).status).toBe(200);
    }
    expect((await api(fx.t.hind).post(`/marketing/content/${ids[0]}/publish`, {})).status).toBe(400);
    // A draft is not counted; a published piece cannot be deleted.
    expect((await api(fx.t.lama).del(`/marketing/content/${ids[0]}`)).status).toBe(400);
    const kpi = await api(fx.t.hind).get(`/marketing/kpi?period=${riyadhPeriod()}`);
    expect(kpi.status, JSON.stringify(kpi.body)).toBe(200);
    const byCode = new Map((kpi.body.kpis as { code: string; actual: number | null; sources: string[] }[]).map((k) => [k.code, k]));
    expect([byCode.get('posts')!.actual, byCode.get('photos')!.actual, byCode.get('videos')!.actual, byCode.get('reels')!.actual]).toEqual([4, 2, 1, 1]);
    expect(byCode.get('posts')!.sources).toEqual(['computed']);
    const insta = kpi.body.contentByPlatform.find((p: { platform: string }) => p.platform === 'Instagram');
    expect(insta).toMatchObject({ posts: 3, photos: 2, videos: 1, reels: 0 });
    expect(kpi.body.contentByPlatform.find((p: { platform: string }) => p.platform === 'X')).toMatchObject({ posts: 1, reels: 1 });
    // The card and the list it links to give the same number.
    const list = await api(fx.t.hind).get(`/marketing/content?period=${riyadhPeriod()}`);
    expect(list.body.total).toBe(byCode.get('posts')!.actual);
    expect((await api(fx.t.hind).get(`/marketing/content?period=${riyadhPeriod()}&contentType=photo`)).body.total).toBe(2);
    // The ten KPIs of MKT §4 are all there; the two the spec gives a target for carry it.
    expect([...byCode.keys()]).toEqual(expect.arrayContaining(['cac', 'downloads', 'download_to_first_order', 'engagement_rate', 'b2b_leads', 'posts', 'photos', 'videos', 'reels', 'content_adherence']));
    const rate = (kpi.body.kpis as { code: string; target: number | null; targetFrom: string | null }[]).find((k) => k.code === 'download_to_first_order');
    expect(rate).toMatchObject({ target: 3000, targetFrom: 'spec' });
    expect((kpi.body.kpis as { code: string; target: number | null }[]).find((k) => k.code === 'engagement_rate')!.target).toBe(300);
  });

  it('the example of MKT §13: target 20, 15 published on the 20th → 75%, remaining 5, «قيد التنفيذ»; after the month it is «أقل من المستهدف»', async () => {
    const fx = await setup();
    const pid = await project(fx);
    const set = await api(fx.t.hind).post('/marketing/targets', { metricCode: 'posts', period, scope: 'department', value: 20 });
    expect(set.status, JSON.stringify(set.body)).toBe(201);
    await MktContentItem.create(
      Array.from({ length: 15 }, (_, i) => ({ projectId: pid, departmentId: fx.depts.marketing, platform: 'Instagram', contentType: 'post' as const, title: `منشور ${i + 1}`, state: 'published' as const, publishedAt: inPeriod(i + 1), createdByUserId: fx.u.lama._id })),
    );
    const on20th = new Date(`${period}-20T12:00:00+03:00`);
    const [card] = await buildCards(['posts'], period, { projectIds: null }, on20th);
    expect(card).toMatchObject({ target: 20, actual: 15, achievementBp: 7500, remaining: 5, status: 'in_progress', statusAr: 'قيد التنفيذ' });
    // Pace against the elapsed days: by the 20th about two thirds of 20 are expected, so 15 is on track.
    expect(card.expectedNow).toBeGreaterThanOrEqual(12);
    expect(card.pace).toBe('ahead');
    const afterMonth = new Date(periodBounds(period).to.getTime() + 86_400_000);
    expect((await buildCards(['posts'], period, { projectIds: null }, afterMonth))[0].status).toBe('below');
    expect(cardStatus(20, 20, 'higher', period, on20th)).toBe('achieved');
    expect(cardStatus(23, 20, 'higher', period, on20th)).toBe('exceeded');
    expect(cardStatus(null, 20, 'higher', period, on20th)).toBe('no_data');
    expect(cardStatus(5, null, 'higher', period, on20th)).toBe('no_target');
    // The dashboard shows the same card with the link to the list behind it.
    const dash = await api(fx.t.hind).get(`/marketing/dashboard?period=${period}`);
    const posts = dash.body.cards.find((c: { code: string }) => c.code === 'posts');
    expect(posts).toMatchObject({ target: 20, actual: 15, link: `/marketing/content?period=${period}` });
    expect(dash.body.cards.map((c: { code: string }) => c.code)).toEqual(['operating_plan_adherence', 'content_adherence', 'campaigns_executed', 'posts', 'photos', 'videos', 'reels', 'views', 'interactions', 'leads', 'promo_customers', 'downloads', 'orders', 'download_to_first_order', 'spend', 'cac']);
    // Spend and CAC wait for M2 / M3 and say so instead of showing a zero.
    expect(dash.body.cards.find((c: { code: string }) => c.code === 'spend')).toMatchObject({ actual: 0, pendingSlice: null });
    // Campaigns executed: the card equals the list it links to.
    await api(fx.t.lama).post('/marketing/campaigns', { projectId: pid, nameAr: 'حملة الشهر', kind: 'رقمية', startDate: `${period}-02`, endDate: `${period}-25` });
    const dash2 = await api(fx.t.hind).get(`/marketing/dashboard?period=${period}`);
    const campaigns = dash2.body.cards.find((c: { code: string }) => c.code === 'campaigns_executed');
    expect(campaigns.actual).toBe((await api(fx.t.hind).get(`/marketing/campaigns?period=${period}`)).body.total);
    expect(campaigns.link).toBe(`/marketing/campaigns?period=${period}`);
  });

  it('targets are append-only versions: a change needs a reason and keeps the old value; only the manager sets them', async () => {
    const fx = await setup();
    const pid = await project(fx);
    const base = { metricCode: 'views', period, scope: 'project', scopeId: pid, value: 10_000 };
    expect((await api(fx.t.lama).post('/marketing/targets', base)).status).toBe(403);
    expect((await api(fx.t.ceo).post('/marketing/targets', base)).status).toBe(403);
    expect((await api(fx.t.hind).post('/marketing/targets', { ...base, metricCode: 'nope' })).status).toBe(400);
    expect((await api(fx.t.hind).post('/marketing/targets', { ...base, scopeId: undefined })).status).toBe(400);
    const v1 = await api(fx.t.hind).post('/marketing/targets', base);
    expect(v1.body).toMatchObject({ version: 1, value: 10_000, previousValue: null });
    expect(await Notification.exists({ userId: fx.u.lama._id, type: 'marketing.target.changed' })).toBeTruthy();
    expect((await api(fx.t.hind).post('/marketing/targets', { ...base, value: 12_000 })).status).toBe(400);
    expect((await api(fx.t.hind).post('/marketing/targets', { ...base, reason: 'لا تغيير' })).status).toBe(400);
    const v2 = await api(fx.t.hind).post('/marketing/targets', { ...base, value: 12_000, reason: 'حملة إضافية' });
    expect(v2.body).toMatchObject({ version: 2, value: 12_000, previousValue: 10_000, reason: 'حملة إضافية', byName: 'hind' });
    // One record in the one target store [GOV §1.4; answer a]: v1 and v2 are versions of the same cell.
    const versionsOfCell = async () => TargetVersion.countDocuments({ targetId: (await TargetVersion.findById(v1.body._id).lean())!.targetId });
    expect(await versionsOfCell()).toBe(2);
    const listed = await api(fx.t.lama).get(`/marketing/targets?period=${period}&history=true`);
    expect(listed.body.items).toHaveLength(1);
    expect(listed.body.items[0]).toMatchObject({ value: 12_000, metricNameAr: 'عدد المشاهدات', scopeName: 'تطبيق عيني' });
    expect(listed.body.history).toHaveLength(2);
    const w = await api(fx.t.hind).post(`/marketing/targets/${v2.body._id}/withdraw`, { reason: 'أُلغيت الحملة' });
    expect(w.body).toMatchObject({ version: 3, withdrawn: true, previousValue: 12_000 });
    expect((await api(fx.t.hind).post(`/marketing/targets/${v2.body._id}/withdraw`, { reason: 'مرة ثانية' })).status).toBe(409);
    expect((await api(fx.t.lama).get(`/marketing/targets?period=${period}`)).body.items).toHaveLength(0);
    expect(await versionsOfCell()).toBe(3);
  });

  it('actuals: typed and imported numbers are never mixed, a correction is a new entry, system-computed metrics cannot be typed [MKT §12.2]', async () => {
    const fx = await setup();
    const pid = await project(fx);
    const base = { projectId: pid, period, platform: 'Instagram' };
    expect((await api(fx.t.noura).post('/marketing/actuals', { ...base, metricCode: 'views', value: 1 })).status).toBe(403);
    expect((await api(fx.t.lama).post('/marketing/actuals', { ...base, metricCode: 'engagement_rate', value: 300 })).status).toBe(400);
    expect((await api(fx.t.lama).post('/marketing/actuals', { ...base, metricCode: 'content_adherence', value: 5000 })).status).toBe(400);
    expect((await api(fx.t.lama).post('/marketing/actuals', { ...base, metricCode: 'views', value: 1, source: 'computed' })).status).toBe(400);
    expect((await api(fx.t.lama).post('/marketing/actuals', { ...base, metricCode: 'views', value: 1, source: 'imported' })).status).toBe(400);
    expect((await api(fx.t.lama).post('/marketing/actuals', { ...base, metricCode: 'views', value: 1, period: '2099-01' })).status).toBe(400);
    expect((await api(fx.t.lama).post('/marketing/actuals', { ...base, metricCode: 'views', value: 1, platform: 'MySpace' })).status).toBe(400);
    for (const [metricCode, value] of [['views', 1000], ['likes', 30], ['comments', 10], ['shares', 6], ['saves', 4]] as const)
      expect((await api(fx.t.lama).post('/marketing/actuals', { ...base, metricCode, value })).status).toBe(201);
    // Engagement rate = (30 + 10 + 6 + 4) ÷ 1000 = 5%, derived, never typed.
    let a = await api(fx.t.lama).get(`/marketing/projects/${pid}/analysis?period=${period}`);
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    const card = (code: string) => a.body.cards.find((c: { code: string }) => c.code === code);
    expect(card('engagement_rate')).toMatchObject({ actual: 500, target: 300, status: 'exceeded', sources: ['manual'] });
    expect(card('views')).toMatchObject({ actual: 1000, sources: ['manual'] });
    // A correction of the typed number is a NEW entry; the old one stays.
    await api(fx.t.lama).post('/marketing/actuals', { ...base, metricCode: 'views', value: 1200, note: 'تصحيح' });
    // An import for the same cell does not add to the typed number: the imported figure is shown, the typed one is listed beside it.
    const imp = await api(fx.t.lama).post('/marketing/actuals/import', { projectId: pid, period, sourceDetail: 'Instagram Insights — ملف التصدير', rows: [{ metricCode: 'views', platform: 'Instagram', value: 2500 }, { metricCode: 'likes', platform: 'Instagram', value: 80 }] });
    expect(imp.status, JSON.stringify(imp.body)).toBe(201);
    expect((await api(fx.t.lama).post('/marketing/actuals/import', { projectId: pid, period, sourceDetail: 'x', rows: [{ metricCode: 'views', value: 1 }] })).status).toBe(400);
    a = await api(fx.t.lama).get(`/marketing/projects/${pid}/analysis?period=${period}`);
    expect(card('views')).toMatchObject({ actual: 2500, sources: ['imported'] });
    const cell = a.body.cells.find((c: { metricCode: string; platform: string }) => c.metricCode === 'views' && c.platform === 'Instagram');
    expect(cell.source).toBe('imported');
    expect(cell.all.map((x: { source: string; value: number }) => [x.source, x.value])).toEqual([['imported', 2500], ['manual', 1200]]);
    expect(cell.all[0].sourceDetail).toBe('Instagram Insights — ملف التصدير');
    const entries = await api(fx.t.lama).get(`/marketing/projects/${pid}/analysis/entries?period=${period}&metricCode=views&platform=Instagram`);
    expect(entries.body.items.map((e: { source: string; value: number }) => [e.source, e.value])).toEqual([['imported', 2500], ['manual', 1200], ['manual', 1000]]);
    expect(await MktActual.countDocuments({ metricCode: 'views' })).toBe(3);
    // Per platform and per campaign: another platform is another cell and adds up.
    await api(fx.t.lama).post('/marketing/actuals', { projectId: pid, period, platform: 'X', metricCode: 'views', value: 500 });
    a = await api(fx.t.lama).get(`/marketing/projects/${pid}/analysis?period=${period}`);
    expect(card('views').actual).toBe(3000);
    expect((await api(fx.t.lama).get(`/marketing/projects/${pid}/analysis?period=${period}&platform=X`)).body.cards.find((c: { code: string }) => c.code === 'views').actual).toBe(500);
    // History for the month comparison keeps the months.
    expect(a.body.history.map((h: { period: string }) => h.period).at(-1)).toBe(period);
    // «أبرز المناطق» and «الملاحظات».
    expect((await api(fx.t.lama).post(`/marketing/projects/${pid}/analysis/notes`, { period, topRegions: ['الرياض', 'الدمام'], notes: 'الفيديو القصير أفضل أداءً' })).status).toBe(201);
    expect((await api(fx.t.lama).get(`/marketing/projects/${pid}/analysis?period=${period}`)).body.note).toMatchObject({ topRegions: ['الرياض', 'الدمام'], notes: 'الفيديو القصير أفضل أداءً' });
  });

  it('the manager designs the analysis form per project and adds new metrics without a rebuild [MKT §12.2, §15.9]', async () => {
    const fx = await setup();
    const pid = await project(fx);
    const before = await api(fx.t.lama).get(`/marketing/projects/${pid}/analysis`);
    expect(before.body.form).toMatchObject({ designed: false });
    // All the countable optional fields of §12.1 are offered until the form is designed.
    expect(before.body.form.metricCodes).toEqual(['posts', 'photos', 'videos', 'reels', 'views', 'likes', 'comments', 'shares', 'saves', 'visits', 'additions', 'leads', 'promo_customers']);
    expect((await api(fx.t.lama).put(`/marketing/projects/${pid}/analysis/form`, { metricCodes: ['views'] })).status).toBe(403);
    expect((await api(fx.t.hind).put(`/marketing/projects/${pid}/analysis/form`, { metricCodes: ['views', 'nope'] })).status).toBe(400);
    expect((await api(fx.t.lama).post('/marketing/metrics', { nameAr: 'عدد المتابعين الجدد' })).status).toBe(403);
    const custom = await api(fx.t.hind).post('/marketing/metrics', { nameAr: 'عدد المتابعين الجدد', description: 'نوع الإضافة: متابعون جدد' });
    expect(custom.status, JSON.stringify(custom.body)).toBe(201);
    expect((await api(fx.t.hind).post('/marketing/metrics', { nameAr: 'عدد المتابعين الجدد' })).status).toBe(409);
    expect((await api(fx.t.hind).patch('/marketing/metrics/posts', { nameAr: 'اسم آخر' })).status).toBe(400);
    const saved = await api(fx.t.hind).put(`/marketing/projects/${pid}/analysis/form`, { metricCodes: ['views', 'likes', custom.body.code] });
    expect(saved.body).toMatchObject({ version: 1 });
    expect((await api(fx.t.hind).put(`/marketing/projects/${pid}/analysis/form`, { metricCodes: ['views', custom.body.code] })).body.version).toBe(2);
    // The new metric takes a target and an actual like any other.
    expect((await api(fx.t.hind).post('/marketing/targets', { metricCode: custom.body.code, period, scope: 'project', scopeId: pid, value: 500 })).status).toBe(201);
    expect((await api(fx.t.lama).post('/marketing/actuals', { projectId: pid, period, platform: 'Instagram', metricCode: custom.body.code, value: 650 })).status).toBe(201);
    const after = await api(fx.t.lama).get(`/marketing/projects/${pid}/analysis?period=${period}`);
    expect(after.body.form).toMatchObject({ designed: true, version: 2, metricCodes: ['views', custom.body.code] });
    expect(after.body.cards.find((c: { code: string }) => c.code === custom.body.code)).toMatchObject({ nameAr: 'عدد المتابعين الجدد', actual: 650, target: 500, status: 'exceeded', achievementBp: 13000 });
    expect(after.body.can).toMatchObject({ design: false, record: true, setTargets: false });
    const metrics = await api(fx.t.lama).get('/marketing/metrics');
    expect(metrics.body.items.find((m: { code: string }) => m.code === 'engagement_rate')).toMatchObject({ entry: 'formula', kpi: true });
    expect(metrics.body.items.find((m: { code: string }) => m.code === 'cac')).toMatchObject({ entry: 'computed', pendingSlice: null });
  });

  it('staff see the figures of their own projects only; content-plan adherence = published ÷ planned in the approved calendar', async () => {
    const fx = await setup();
    const mine = await project(fx);
    const other = await project(fx, { nameAr: 'مشروع آخر', ownerUserId: String(fx.u.noura._id) });
    const [year, month] = period.split('-').map(Number);
    const cal = await api(fx.t.hind).post('/marketing/plans', {
      kind: 'content_month',
      year,
      month,
      title: 'تقويم المحتوى',
      items: [
        { title: 'صورة 1', date: `${period}-01`, platform: 'Instagram', contentType: 'photo', projectId: mine },
        { title: 'فيديو 1', date: `${period}-01`, platform: 'Instagram', contentType: 'video', projectId: mine },
        { title: 'ريلز 1', date: `${period}-01`, platform: 'X', contentType: 'reel', projectId: mine },
        { title: 'منشور 1', date: `${period}-01`, platform: 'X', contentType: 'post', projectId: mine },
        { title: 'صورة للمشروع الآخر', date: `${period}-01`, platform: 'X', contentType: 'photo', projectId: other },
      ],
    });
    expect(cal.status, JSON.stringify(cal.body)).toBe(201);
    expect((await api(fx.t.hind).post('/marketing/plans', { kind: 'content_month', year, month: month === 12 ? 11 : month + 1, title: 'ناقص', items: [{ title: 'بلا منصة', date: `${year}-${String(month === 12 ? 11 : month + 1).padStart(2, '0')}-01`, projectId: mine }] })).status).toBe(400);
    await api(fx.t.hind).post(`/marketing/plans/${cal.body._id}/submit`);
    // Not approved yet → no planned content → no data.
    expect((await api(fx.t.hind).get(`/marketing/kpi?period=${period}`)).body.kpis.find((k: { code: string }) => k.code === 'content_adherence').status).toBe('no_data');
    await api(fx.t.ceo).post(`/marketing/plans/${cal.body._id}/decision`, { approve: true });
    const items = (await api(fx.t.hind).get(`/marketing/plans/${cal.body._id}`)).body.items as { _id: string; title: string; status: string }[];
    // One piece published from the calendar marks its item done; another is published outside the calendar.
    const linked = await api(fx.t.lama).post('/marketing/content', { projectId: mine, platform: 'Instagram', contentType: 'photo', title: 'صورة 1', planId: cal.body._id, planItemId: items[0]._id });
    await api(fx.t.hind).post(`/marketing/content/${linked.body._id}/decision`, { approve: true });
    await api(fx.t.hind).post(`/marketing/content/${linked.body._id}/publish`, {});
    expect(((await api(fx.t.hind).get(`/marketing/plans/${cal.body._id}`)).body.items as { status: string }[])[0].status).toBe('done');
    await MktContentItem.create({ projectId: other, departmentId: fx.depts.marketing, platform: 'X', contentType: 'photo', title: 'خارج التقويم', state: 'published', publishedAt: inPeriod(), createdByUserId: fx.u.noura._id });
    const dept = await api(fx.t.hind).get(`/marketing/kpi?period=${period}`);
    // Department: 2 published ÷ 5 planned = 40%.
    expect(dept.body.kpis.find((k: { code: string }) => k.code === 'content_adherence').actual).toBe(4000);
    // lama sees her project only: 1 published ÷ 4 planned = 25%; noura's project is not in her figures.
    const lama = await api(fx.t.lama).get(`/marketing/kpi?period=${period}`);
    expect(lama.body.scopeWide).toBe(false);
    expect(lama.body.kpis.find((k: { code: string }) => k.code === 'content_adherence').actual).toBe(2500);
    expect(lama.body.kpis.find((k: { code: string }) => k.code === 'posts').actual).toBe(1);
    expect((await api(fx.t.lama).get(`/marketing/dashboard?period=${period}&projectId=${other}`)).status).toBe(404);
    expect((await api(fx.t.lama).get(`/marketing/dashboard?period=${period}`)).body.projects.map((p: { nameAr: string }) => p.nameAr)).toEqual(['تطبيق عيني']);
    expect((await api(fx.t.ceo).get(`/marketing/dashboard?period=${period}`)).body.projects).toHaveLength(2);
  });

  it('reports run on the export builder for the manager and the executive, filtered by project, campaign, platform, period and content type [MKT §5]', async () => {
    const fx = await setup();
    const pid = await project(fx);
    await MktContentItem.create([
      { projectId: pid, departmentId: fx.depts.marketing, platform: 'Instagram', contentType: 'photo', title: 'أ', state: 'published', publishedAt: inPeriod(), createdByUserId: fx.u.lama._id },
      { projectId: pid, departmentId: fx.depts.marketing, platform: 'X', contentType: 'video', title: 'ب', state: 'published', publishedAt: inPeriod(), createdByUserId: fx.u.lama._id },
    ]);
    await api(fx.t.lama).post('/marketing/actuals', { projectId: pid, period, platform: 'Instagram', metricCode: 'views', value: 400 });
    await api(fx.t.hind).post('/marketing/targets', { metricCode: 'posts', period, scope: 'project', scopeId: pid, value: 4 });
    const run = (token: string, resource: string, fields: string[], filters: object = {}) => api(token).post('/export', { resource, fields, filters: { from: period, to: period, ...filters }, format: 'preview' });
    expect((await run(fx.t.lama, 'marketing.report.platform', ['platform'])).status).toBe(403);
    const resources = await api(fx.t.hind).get('/export/resources');
    const names = (resources.body.items as { resource: string }[]).map((r) => r.resource);
    for (const r of ['marketing.report.annual_plan', 'marketing.report.content_calendar', 'marketing.report.campaign_monthly', 'marketing.report.platform', 'marketing.report.content_by_type_platform', 'marketing.report.target_vs_actual', 'marketing.projects']) expect(names, r).toContain(r);
    const platform = await run(fx.t.hind, 'marketing.report.platform', ['period', 'platform', 'posts', 'photos', 'videos', 'views', 'sources']);
    expect(platform.status, JSON.stringify(platform.body)).toBe(200);
    expect(platform.body.rows).toEqual(expect.arrayContaining([[period, 'Instagram', 1, 1, '', 400, expect.stringContaining('إدخال يدوي')], [period, 'X', 1, '', 1, '', 'محسوب من النظام']]));
    expect((await run(fx.t.hind, 'marketing.report.platform', ['platform'], { platform: 'X' })).body.rows).toEqual([['X']]);
    const byType = await run(fx.t.ceo, 'marketing.report.content_by_type_platform', ['platform', 'posts', 'photos', 'videos'], { contentType: 'video' });
    expect(byType.body.rows).toEqual([['X', '', '', 1]]);
    const tva = await run(fx.t.hind, 'marketing.report.target_vs_actual', ['metric', 'target', 'actual', 'achievementBp', 'remaining', 'status'], { projectId: pid });
    expect(tva.body.rows).toContainEqual(['عدد المنشورات', 4, 2, 50, 2, 'قيد التنفيذ']);
    const xlsx = await api(fx.t.hind).post('/export', { resource: 'marketing.projects', fields: ['number', 'nameAr', 'state', 'owner'], filters: {}, format: 'xlsx' });
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    expect(await AuditLog.exists({ resource: 'marketing.reports', action: 'export' })).toBeTruthy();
  });
});

describe('Marketing M1 — shared calendar and task calendar [MKT §9, §11]', () => {
  const event = (fx: Fx, extra: Record<string, unknown> = {}) => ({
    title: 'معرض البيئة والاستدامة',
    type: 'event',
    startAt: new Date(Date.now() + 10 * 86_400_000).toISOString(),
    endAt: new Date(Date.now() + 10 * 86_400_000 + 3 * 3_600_000).toISOString(),
    location: 'مركز المعارض',
    description: 'جناح مشترك',
    shared: true,
    eventKind: 'معرض',
    responsibleDepartmentId: fx.depts.marketing,
    participatingDepartmentIds: [fx.depts.sales, fx.depts.sustainability],
    prepRequirements: 'رول أب ومطبوعات وهدايا',
    prepStartAt: new Date(Date.now() - 60_000).toISOString(),
    ...extra,
  });
  const range = `from=${new Date(Date.now() - 86_400_000).toISOString()}&to=${new Date(Date.now() + 30 * 86_400_000).toISOString()}`;

  it('a shared event is visible to the three departments only; any of them may add one; other departments cannot', async () => {
    const fx = await setup();
    const meta = await api(fx.t.reem).get('/calendar/shared/meta');
    expect(meta.body.member).toBe(true);
    expect(meta.body.departments.map((d: { code: string }) => d.code).sort()).toEqual(['marketing', 'sales', 'sustainability']);
    expect((await api(fx.t.omar).get('/calendar/shared/meta')).body.member).toBe(false);
    expect((await api(fx.t.omar).post('/calendar/events', event(fx))).status).toBe(403);
    expect((await api(fx.t.lama).post('/calendar/events', event(fx, { eventKind: 'حفل' }))).status).toBe(400);
    expect((await api(fx.t.lama).post('/calendar/events', event(fx, { participatingDepartmentIds: [fx.depts.hr] }))).status).toBe(400);
    expect((await api(fx.t.lama).post('/calendar/events', event(fx, { shared: false }))).status).toBe(400);
    // A Sales employee adds an event Marketing is responsible for.
    const created = await api(fx.t.reem).post('/calendar/events', event(fx, { participantIds: [String(fx.u.lama._id)] }));
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ shared: true, eventKind: 'معرض', prepStatus: 'لم يبدأ' });
    expect(created.body.departmentIds.sort()).toEqual([fx.depts.marketing, fx.depts.sales, fx.depts.sustainability].sort());
    const id = created.body._id as string;
    for (const token of [fx.t.lama, fx.t.noura, fx.t.hind, fx.t.dana, fx.t.reem]) {
      const list = await api(token).get(`/calendar/events?${range}&shared=true`);
      expect(list.body.items.map((e: { _id: string }) => e._id)).toEqual([id]);
    }
    expect((await api(fx.t.omar).get(`/calendar/events?${range}&shared=true`)).body.items).toEqual([]);
    expect((await api(fx.t.omar).get(`/calendar/events/${id}`)).status).toBe(404);
    // The managers of the participating departments are told once.
    expect(await Notification.exists({ userId: fx.u.hind._id, type: 'calendar.shared_event.created' })).toBeTruthy();
    // An event between Marketing and Sales only is not shown to «التنمية».
    const two = await api(fx.t.lama).post('/calendar/events', event(fx, { title: 'زيارة مشتركة', participatingDepartmentIds: [fx.depts.sales] }));
    expect(two.status).toBe(201);
    expect((await api(fx.t.dana).get(`/calendar/events?${range}&shared=true`)).body.items).toHaveLength(1);
    expect((await api(fx.t.reem).get(`/calendar/events?${range}&shared=true`)).body.items).toHaveLength(2);
  });

  it('preparation belongs to the responsible department; its start date is announced once; tasks and files attach to the event', async () => {
    const fx = await setup();
    await employeeFiles(fx);
    const file = await upload(fx.t.reem, 'layout.pdf');
    const created = await api(fx.t.reem).post('/calendar/events', event(fx, { attachmentIds: [file] }));
    const id = created.body._id as string;
    // The organizer is in Sales: he edits the event but not the preparation; Marketing (responsible) updates it.
    expect((await api(fx.t.reem).patch(`/calendar/events/${id}`, { prepStatus: 'جاهز' })).status).toBe(403);
    expect((await api(fx.t.reem).patch(`/calendar/events/${id}`, { location: 'القاعة 2' })).status).toBe(200);
    expect((await api(fx.t.dana).patch(`/calendar/events/${id}`, { prepStatus: 'جاهز' })).status).toBe(403);
    expect((await api(fx.t.lama).patch(`/calendar/events/${id}`, { prepStatus: 'غير معروف' })).status).toBe(400);
    const prep = await api(fx.t.lama).patch(`/calendar/events/${id}`, { prepStatus: 'قيد التجهيز' });
    expect(prep.status, JSON.stringify(prep.body)).toBe(200);
    expect(prep.body.prepStatus).toBe('قيد التجهيز');
    // The attachment is readable by the sharing departments only.
    expect((await api(fx.t.dana).get(`/files/${file}/url`)).status).toBe(200);
    expect((await api(fx.t.omar).get(`/files/${file}/url`)).status).toBeGreaterThanOrEqual(403);
    // Preparation start: announced once to the responsible department.
    expect(await runPrepReminders()).toBe(1);
    expect(await runPrepReminders()).toBe(0);
    expect(await Notification.countDocuments({ userId: fx.u.hind._id, type: 'calendar.shared_event.prep_due' })).toBe(1);
    expect(await Notification.exists({ userId: fx.u.dana._id, type: 'calendar.shared_event.prep_due' })).toBeFalsy();
    // «إمكانية إرفاق المهام المرتبطة بالمناسبة»: a task linked to the event shows on the event.
    const task = await api(fx.t.hind).post('/tasks', { title: 'طباعة الرول أب', assigneeId: String(fx.u.lama._id), source: { type: 'calendar_event', id }, dueAt: new Date(Date.now() + 5 * 86_400_000).toISOString() });
    expect(task.status, JSON.stringify(task.body)).toBe(201);
    const one = await api(fx.t.dana).get(`/calendar/events/${id}`);
    expect(one.body.tasks.map((x: { title: string }) => x.title)).toEqual(['طباعة الرول أب']);
    // A plain (non-shared) event still cannot be tagged with another department.
    expect((await api(fx.t.lama).post('/calendar/events', { title: 'اجتماع داخلي', startAt: new Date().toISOString(), endAt: new Date(Date.now() + 3_600_000).toISOString(), departmentIds: [fx.depts.sales] })).status).toBe(403);
  });

  it('the status of a shared event is changed by its organizer, a manager of the responsible department or an all-scope user — not by every viewer', async () => {
    const fx = await setup();
    const created = await api(fx.t.lama).post('/calendar/events', event(fx, { participantIds: [String(fx.u.dana._id)] }));
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body._id as string;
    // A Sales member, another Marketing member and even a named participant see it but cannot cancel it.
    for (const token of [fx.t.reem, fx.t.noura, fx.t.dana])
      expect((await api(token).patch(`/calendar/events/${id}`, { status: 'cancelled' })).status).toBe(403);
    expect((await api(fx.t.reem).get(`/calendar/events/${id}`)).body.status).not.toBe('cancelled');
    // The manager of the responsible department and the organizer may.
    expect((await api(fx.t.hind).patch(`/calendar/events/${id}`, { status: 'done' })).status).toBe(200);
    expect((await api(fx.t.lama).patch(`/calendar/events/${id}`, { status: 'cancelled' })).status).toBe(200);
    // A plain event keeps the participant rule of DECISIONS §17.
    const plain = await api(fx.t.lama).post('/calendar/events', { title: 'اجتماع', startAt: new Date(Date.now() + 86_400_000).toISOString(), endAt: new Date(Date.now() + 90_000_000).toISOString(), participantIds: [String(fx.u.noura._id)] });
    expect((await api(fx.t.noura).patch(`/calendar/events/${plain.body._id}`, { status: 'done' })).status).toBe(200);
  });

  it('task calendar: the manager assigns a task to an employee, an employee adds one for himself only, tasks link to a project or a campaign [MKT §11]', async () => {
    const fx = await setup();
    await employeeFiles(fx);
    const pid = await project(fx);
    const campaign = await api(fx.t.lama).post('/marketing/campaigns', { projectId: pid, nameAr: 'حملة', kind: 'رقمية', startDate: '2026-08-01', endDate: '2026-08-20' });
    const due = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const own = await api(fx.t.lama).post('/tasks', { title: 'كتابة نص الإعلان', assigneeId: String(fx.u.lama._id), source: { type: 'marketing_project', id: pid }, startAt: new Date().toISOString(), dueAt: due, priority: 'high' });
    expect(own.status, JSON.stringify(own.body)).toBe(201);
    expect(own.body.source.label).toContain('تطبيق عيني');
    expect((await api(fx.t.lama).post('/tasks', { title: 'مهمة لزميلة', assigneeId: String(fx.u.noura._id) })).status).toBe(403);
    // A project the employee is not on cannot be linked (it resolves like a missing record).
    expect((await api(fx.t.noura).post('/tasks', { title: 'مهمة على مشروع مغلق', assigneeId: String(fx.u.noura._id), source: { type: 'marketing_project', id: pid } })).status).toBe(400);
    const assigned = await api(fx.t.hind).post('/tasks', { title: 'تصميم البوستر', assigneeId: String(fx.u.noura._id), source: { type: 'marketing_campaign', id: campaign.body._id }, dueAt: due });
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(201);
    expect(await Notification.exists({ userId: fx.u.noura._id, type: 'task.assigned' })).toBeTruthy();
    // The manager's calendar shows the department's tasks; an employee sees his own.
    const from = new Date(Date.now() - 86_400_000).toISOString();
    const to = new Date(Date.now() + 7 * 86_400_000).toISOString();
    expect((await api(fx.t.hind).get(`/tasks?departmentId=${fx.depts.marketing}&dueFrom=${from}&dueTo=${to}`)).body.total).toBe(2);
    expect((await api(fx.t.lama).get(`/tasks?departmentId=${fx.depts.marketing}&dueFrom=${from}&dueTo=${to}`)).body.total).toBe(1);
    // The landing page lists my projects, my tasks and the report queue.
    const home = await api(fx.t.lama).get('/marketing/home');
    expect(home.status, JSON.stringify(home.body)).toBe(200);
    expect(home.body.projects.mine.map((p: { nameAr: string }) => p.nameAr)).toEqual(['تطبيق عيني']);
    expect(home.body.tasks.map((x: { title: string }) => x.title)).toEqual(['كتابة نص الإعلان']);
  });
});
