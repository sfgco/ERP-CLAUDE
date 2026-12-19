import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { SETTING_DEFINITIONS } from '@eayni/shared';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Notification } from '../../core/notifications/model';
import { News } from './model';
import { publishCircular } from './service';

/**
 * EP6 — news and circulars [EP §12; DECISIONS §40 Q6 (a), Q7 (a), Q8 (a), Q30 (a)]: «يمكن نشر الاخبار فقط. التعاميم فقط من
 * الإدارة العليا - لا حاجة للاعتمادات». Every department publishes its own news without approval (a setting, off by default,
 * «مؤقت حتى اعتماد المالك»); a circular is the executive's alone; Governance's and BD's circulars stay notices. Names are
 * invented.
 */
const app = () => testApp();
const as = (token: string) => ({
  get: (p: string) => request(app()).get(`/api/v1${p}`).set(auth(token)),
  post: (p: string, b?: object) =>
    request(app())
      .post(`/api/v1${p}`)
      .set(auth(token))
      .send(b ?? {}),
  patch: (p: string, b?: object) =>
    request(app())
      .patch(`/api/v1${p}`)
      .set(auth(token))
      .send(b ?? {}),
});

async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const [ops, hr, exec] = await Promise.all([
    makeDepartment('ops', 'التشغيل'),
    makeDepartment('hr', 'الموارد البشرية'),
    makeDepartment('executive', 'الإدارة التنفيذية'),
  ]);
  const users = {
    opsmgr: await makeUser(
      'opsmgr@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(ops._id) }],
      { departmentId: ops._id },
    ),
    ops1: await makeUser('ops1@eayni.local', [{ role: 'employee' }], { departmentId: ops._id }),
    hr: await makeUser('hr@eayni.local', [{ role: 'employee' }, { role: 'hr_officer' }], {
      departmentId: hr._id,
    }),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }], {
      departmentId: exec._id,
    }),
  };
  const t = {} as Record<keyof typeof users, string>;
  for (const k of Object.keys(users) as (keyof typeof users)[]) t[k] = await loginAs(users[k].email);
  return { ops, users, t };
}
const item = (extra: Record<string, unknown> = {}) => ({
  title: 'خبر تجريبي',
  body: 'نص الخبر التجريبي',
  audienceAll: true,
  ...extra,
});

describe('EP6 — news without approval, circulars from the executive only', () => {
  it('the setting: approval off by default, provisional', () => {
    expect(SETTING_DEFINITIONS['news.approvalRequired']).toMatchObject({ default: false, provisional: true });
  });

  it('a department publishes on «إرسال للنشر»; the author edits their own published item; the manager pins and archives', async () => {
    const { users, t } = await setup();
    const made = await as(t.ops1).post('/news', item());
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.kind).toBe('news');
    const sent = await as(t.ops1).post(`/news/${made.body._id}/submit`);
    expect(sent.body.state).toBe('published');
    expect(await Notification.countDocuments({ type: 'news.published', userId: users.ceo._id })).toBe(1);
    expect((await as(t.ops1).patch(`/news/${made.body._id}`, { body: 'نص مصحح' })).status).toBe(200);
    expect((await as(t.ops1).post(`/news/${made.body._id}/pin`, { pinned: true })).status).toBe(403);
    expect((await as(t.opsmgr).post(`/news/${made.body._id}/pin`, { pinned: true })).body.pinned).toBe(true);
    expect((await as(t.opsmgr).post(`/news/${made.body._id}/archive`)).body.state).toBe('archived');
    const log = (await as(t.opsmgr).get(`/news/${made.body._id}`)).body.history.map(
      (h: { action: string }) => h.action,
    );
    expect(log).toEqual(
      expect.arrayContaining(['created', 'direct_publish', 'updated', 'pinned', 'archived']),
    );
  });

  it('a circular is the executive’s alone: refused to a department manager and to HR, on create and on edit; the home page reads it apart', async () => {
    const { t } = await setup();
    for (const tok of [t.opsmgr, t.hr, t.ops1])
      expect((await as(tok).post('/news', item({ kind: 'circular' }))).status).toBe(403);
    expect((await as(t.opsmgr).get('/news/departments')).body.canCircular).toBe(false);
    expect((await as(t.ceo).get('/news/departments')).body.canCircular).toBe(true);
    const circ = await as(t.ceo).post(
      '/news',
      item({ kind: 'circular', title: 'تعميم تجريبي', departmentCode: 'executive' }),
    );
    expect(circ.status, JSON.stringify(circ.body)).toBe(201);
    expect((await as(t.ceo).post(`/news/${circ.body._id}/submit`)).body).toMatchObject({
      state: 'published',
      kind: 'circular',
    });
    // HR edits any department's news, but not the executive's circular, nor turns its own news into one.
    expect((await as(t.hr).patch(`/news/${circ.body._id}`, { body: 'تعديل' })).status).toBe(403);
    expect((await as(t.hr).post(`/news/${circ.body._id}/archive`)).status).toBe(403);
    expect((await as(t.hr).get(`/news/${circ.body._id}`)).body).toMatchObject({
      canEdit: false,
      canApprove: false,
    });
    const hrNews = (await as(t.hr).post('/news', item({ departmentCode: 'hr' }))).body;
    expect((await as(t.hr).patch(`/news/${hrNews._id}`, { kind: 'circular' })).status).toBe(403);
    await as(t.hr).post(`/news/${hrNews._id}/submit`);
    // An older item with no kind reads as «خبر».
    await News.create({
      number: 'NEWS-2026-99999',
      title: 'خبر قديم',
      body: 'نص',
      departmentId: (await News.findById(hrNews._id))!.departmentId,
      departmentCode: 'hr',
      authorUserId: (await News.findById(hrNews._id))!.authorUserId,
      state: 'published',
      publishFrom: new Date(Date.now() - 60_000),
      publishedAt: new Date(),
    });
    const titles = async (kind: string) =>
      ((await as(t.ops1).get(`/news?view=feed&kind=${kind}`)).body.items as { title: string }[])
        .map((i) => i.title)
        .sort();
    expect(await titles('circular')).toEqual(['تعميم تجريبي']);
    expect(await titles('news')).toEqual(['خبر تجريبي', 'خبر قديم'].sort());
  });

  it('with approval on, a staff item waits for the manager; turning it off leaves what waits for the manager (Q30)', async () => {
    const { t } = await setup();
    await setSetting('news.approvalRequired', true, SYSTEM_ACTOR);
    const made = (await as(t.ops1).post('/news', item())).body;
    expect((await as(t.ops1).post(`/news/${made._id}/submit`)).body.state).toBe('pending_approval');
    await setSetting('news.approvalRequired', false, SYSTEM_ACTOR);
    expect((await as(t.ops1).get(`/news/${made._id}`)).body.state).toBe('pending_approval');
    expect((await as(t.opsmgr).post(`/news/${made._id}/decide`, { approve: true })).body.state).toBe(
      'published',
    );
  });

  it('Governance’s and BD’s circular port publishes nothing unless its sender is the executive (Q8)', async () => {
    const { ops, users } = await setup();
    const base = {
      title: 'تعميم',
      body: 'نص',
      departmentId: String(ops._id),
      departmentCode: 'ops',
      audienceAll: true,
      audienceDepartmentIds: [],
      attachmentIds: [],
    };
    const actor = (u: { _id: unknown; email: string }) =>
      ({ userId: String(u._id), email: u.email }) as never;
    expect(
      await publishCircular({
        ...base,
        authorUserId: String(users.opsmgr._id),
        authorName: 'مدير',
        actor: actor(users.opsmgr),
      }),
    ).toBeNull();
    const id = await publishCircular({
      ...base,
      authorUserId: String(users.ceo._id),
      authorName: 'الرئيس',
      actor: actor(users.ceo),
    });
    expect(await News.findById(id).lean()).toMatchObject({ kind: 'circular', state: 'published' });
  });
});
