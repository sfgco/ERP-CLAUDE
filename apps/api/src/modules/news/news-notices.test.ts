import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { Types } from 'mongoose';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Notification } from '../../core/notifications/model';
import { News, NewsView } from './model';
import { runNewsWindows } from './jobs';

/**
 * DECISIONS §52 ب — «قرار المالك» on news [EP §12.3.5, §12.3.9, §15.9]: one item for several departments (multiple
 * choice) or for everyone; the items an employee has not seen come with the page's periodic notifications request
 * (`/notifications?with=news`) — the first-entry list and the top notice that hides after `news.toastSeconds` (60, the
 * owner's value). The server decides what is unseen for each viewer: audience, window, not archived, not deleted.
 */
const app = () => testApp();

async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const ops = await makeDepartment('ops', 'التشغيل');
  const sales = await makeDepartment('sales', 'المبيعات');
  const itDept = await makeDepartment('it', 'التقنية');
  const hrDept = await makeDepartment('hr', 'الموارد البشرية');
  const users = {
    opsmgr: await makeUser(
      'n52-opsmgr@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(ops._id) }],
      { departmentId: ops._id },
    ),
    ops1: await makeUser('n52-ops1@eayni.local', [{ role: 'employee' }], { departmentId: ops._id }),
    sales1: await makeUser('n52-sales1@eayni.local', [{ role: 'employee' }], { departmentId: sales._id }),
    it1: await makeUser('n52-it1@eayni.local', [{ role: 'employee' }], { departmentId: itDept._id }),
    hr: await makeUser('n52-hr@eayni.local', [{ role: 'employee' }, { role: 'hr_officer' }], {
      departmentId: hrDept._id,
    }),
    // No role and no department (a department would imply its members' role): no news right at all.
    norole: await makeUser('n52-none@eayni.local', []),
  };
  const t = {
    opsmgr: await loginAs('n52-opsmgr@eayni.local'),
    ops1: await loginAs('n52-ops1@eayni.local'),
    sales1: await loginAs('n52-sales1@eayni.local'),
    it1: await loginAs('n52-it1@eayni.local'),
    hr: await loginAs('n52-hr@eayni.local'),
    norole: await loginAs('n52-none@eayni.local'),
  };
  return { ops, sales, itDept, users, t };
}

/** Create and publish (approval is off by default — EP6), returning the item's id. */
async function publishAs(token: string, body: Record<string, unknown>): Promise<string> {
  const made = await request(app()).post('/api/v1/news').set(auth(token)).send(body);
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const pub = await request(app()).post(`/api/v1/news/${made.body._id}/submit`).set(auth(token));
  expect(pub.body.state).toBe('published');
  return made.body._id as string;
}

interface Poll {
  unread: number;
  news?: {
    items: { _id: string; title: string; departmentName?: string }[];
    total: number;
    toastSeconds: number;
    asOf: string;
  };
}
/** The page's periodic request (AppShell), with the news part asked for. */
const poll = async (token: string, query = '&with=news'): Promise<Poll> =>
  (await request(app()).get(`/api/v1/notifications?limit=1${query}`).set(auth(token))).body as Poll;
const ids = (p: Poll) => (p.news?.items ?? []).map((i) => i._id).sort();
const feedIds = async (token: string) =>
  ((await request(app()).get('/api/v1/news?view=feed').set(auth(token))).body.items as { _id: string }[]).map(
    (i) => i._id,
  );
const seen = (token: string, body: Record<string, unknown>) =>
  request(app()).post('/api/v1/news/seen').set(auth(token)).send(body);

describe('news for several departments or everyone [EP §12.2, §12.3.9; DECISIONS §52 ب]', () => {
  it('one item for several departments: a member of each sees it and is told; a member of another department does not', async () => {
    const { ops, sales, itDept, users, t } = await setup();
    // The list names at least one department, each a real one.
    const base = { title: 'جدول صيانة الحاويات', body: 'نص الخبر', audienceAll: false };
    expect(
      (
        await request(app())
          .post('/api/v1/news')
          .set(auth(t.hr))
          .send({ ...base, audienceDepartmentIds: [] })
      ).status,
    ).toBe(400);
    const ghost = await request(app())
      .post('/api/v1/news')
      .set(auth(t.hr))
      .send({ ...base, audienceDepartmentIds: [String(ops._id), String(new Types.ObjectId())] });
    expect(ghost.status).toBe(400);
    expect(await News.countDocuments()).toBe(0);

    // Two departments chosen (one of them twice): stored once each.
    const id = await publishAs(t.hr, {
      ...base,
      audienceDepartmentIds: [String(ops._id), String(sales._id), String(ops._id)],
    });
    const stored = await News.findById(id).lean();
    expect(stored!.audienceDepartmentIds.map(String).sort()).toEqual(
      [String(ops._id), String(sales._id)].sort(),
    );

    for (const token of [t.ops1, t.opsmgr, t.sales1]) {
      expect(await feedIds(token)).toEqual([id]);
      expect((await request(app()).get(`/api/v1/news/${id}`).set(auth(token))).status).toBe(200);
    }
    expect(await feedIds(t.it1)).toEqual([]);
    expect((await request(app()).get(`/api/v1/news/${id}`).set(auth(t.it1))).status).toBe(404);

    // Told: the members of both departments, never the third.
    const told = (await Notification.find({ type: 'news.published' }).distinct('userId')).map(String);
    expect(told).toEqual(
      expect.arrayContaining([String(users.ops1._id), String(users.opsmgr._id), String(users.sales1._id)]),
    );
    expect(told).not.toContain(String(users.it1._id));

    // The item names its departments.
    const detail = await request(app()).get(`/api/v1/news/${id}`).set(auth(t.hr));
    expect([...detail.body.audienceDepartmentNames].sort()).toEqual(['التشغيل', 'المبيعات'].sort());

    // Editing: emptying the list is refused; adding a third department reaches it.
    expect(
      (await request(app()).patch(`/api/v1/news/${id}`).set(auth(t.hr)).send({ audienceDepartmentIds: [] }))
        .status,
    ).toBe(400);
    const widened = await request(app())
      .patch(`/api/v1/news/${id}`)
      .set(auth(t.hr))
      .send({ audienceDepartmentIds: [String(ops._id), String(sales._id), String(itDept._id)] });
    expect(widened.status).toBe(200);
    expect(await feedIds(t.it1)).toEqual([id]);
  });

  it('an item for everyone reaches every department and keeps no department list', async () => {
    const { ops, t } = await setup();
    const id = await publishAs(t.opsmgr, {
      title: 'تعميم عام',
      body: 'نص',
      audienceAll: true,
      audienceDepartmentIds: [String(ops._id)],
    });
    expect((await News.findById(id).lean())!.audienceDepartmentIds).toEqual([]);
    for (const token of [t.ops1, t.sales1, t.it1, t.hr]) expect(await feedIds(token)).toEqual([id]);
  });
});

describe('unseen news on the notifications poll [EP §15.9; DECISIONS §52 ب]', () => {
  it('the poll carries each viewer’s unseen items only; marking seen removes them for him alone; opening an item counts', async () => {
    const { ops, users, t } = await setup();
    const opsOnly = await publishAs(t.hr, {
      title: 'خبر التشغيل',
      body: 'نص',
      audienceAll: false,
      audienceDepartmentIds: [String(ops._id)],
    });
    const everyone = await publishAs(t.hr, { title: 'خبر للجميع', body: 'نص' });

    // Without `with=news` the answer is the notifications' own; an unknown part is ignored.
    expect((await poll(t.ops1, '')).news).toBeUndefined();
    expect((await poll(t.ops1, '&with=nothing')).news).toBeUndefined();

    const first = await poll(t.ops1);
    expect(first.unread).toBeGreaterThan(0);
    expect(first.news!.toastSeconds).toBe(60);
    expect(first.news!.total).toBe(2);
    expect(ids(first)).toEqual([opsOnly, everyone].sort());
    expect(first.news!.items.find((i) => i._id === opsOnly)).toMatchObject({
      title: 'خبر التشغيل',
      departmentName: 'الموارد البشرية',
    });
    expect(first.news!.items[0]).not.toHaveProperty('body');
    // Another department's member: the everyone item only. The author: neither (he wrote them).
    expect(ids(await poll(t.it1))).toEqual([everyone]);
    expect((await poll(t.hr)).news).toMatchObject({ items: [], total: 0, toastSeconds: 60 });

    // The top notice showed `opsOnly` to ops1: seen for him, still unseen for his manager.
    expect((await seen(t.ops1, { ids: [opsOnly] })).body).toEqual({ marked: 1 });
    expect(ids(await poll(t.ops1))).toEqual([everyone]);
    expect((await poll(t.opsmgr)).news!.total).toBe(2);
    // Once per viewer and item; an item outside his audience writes nothing.
    expect((await seen(t.ops1, { ids: [opsOnly] })).body).toEqual({ marked: 0 });
    expect((await seen(t.it1, { ids: [opsOnly] })).body).toEqual({ marked: 0 });
    expect(await NewsView.countDocuments({ userId: users.ops1._id })).toBe(1);
    expect(await NewsView.countDocuments({ userId: users.it1._id })).toBe(0);

    // Closing the first-entry list: every item still unseen for him.
    expect((await seen(t.opsmgr, { all: true })).body).toEqual({ marked: 2 });
    expect((await poll(t.opsmgr)).news).toMatchObject({ items: [], total: 0, toastSeconds: 60 });
    expect(await NewsView.find({ userId: users.opsmgr._id }).distinct('via')).toEqual(['list']);

    // Opening an item is seeing it.
    expect((await request(app()).get(`/api/v1/news/${everyone}`).set(auth(t.it1))).status).toBe(200);
    expect((await poll(t.it1)).news!.total).toBe(0);
    expect(await NewsView.findOne({ userId: users.it1._id, newsId: everyone }).lean()).toMatchObject({
      via: 'open',
    });
    // Opening it again: the page opens, the record keeps its one row.
    expect((await request(app()).get(`/api/v1/news/${everyone}`).set(auth(t.it1))).status).toBe(200);
    expect(await NewsView.countDocuments({ userId: users.it1._id, newsId: everyone })).toBe(1);

    // The owner's 60 seconds is a setting an admin may change.
    await setSetting('news.toastSeconds', 30, SYSTEM_ACTOR);
    expect((await poll(t.it1)).news!.toastSeconds).toBe(30);
  });

  it('closing the list marks only what was live at the answer it came from (asOf); a later item stays unseen', async () => {
    const { users, t } = await setup();
    const shown = await publishAs(t.hr, { title: 'خبر في القائمة', body: 'نص' });
    const answer = (await poll(t.ops1)).news!;
    expect(answer.items.map((i) => i._id)).toEqual([shown]);
    const asOf = answer.asOf;
    expect(new Date(asOf).toISOString()).toBe(asOf);
    // Published after that answer, before the list is closed: never shown.
    await new Promise((r) => setTimeout(r, 10));
    const later = await publishAs(t.hr, { title: 'خبر بعد آخر طلب', body: 'نص' });
    expect((await seen(t.ops1, { all: true, asOf })).body).toEqual({ marked: 1 });
    expect(ids(await poll(t.ops1))).toEqual([later]);
    expect(await NewsView.countDocuments({ userId: users.ops1._id, newsId: later })).toBe(0);
    // An `asOf` in the future is bounded by the server's clock; a malformed one is refused.
    expect((await seen(t.opsmgr, { all: true, asOf: 'yesterday' })).status).toBe(400);
    const future = new Date(Date.now() + 86_400_000).toISOString();
    expect((await seen(t.opsmgr, { all: true, asOf: future })).body).toEqual({ marked: 2 });
  });

  it('an item published while the employee is inside appears on his next poll, for its audience only', async () => {
    const { sales, t } = await setup();
    expect((await poll(t.sales1)).news!.total).toBe(0);
    expect((await poll(t.ops1)).news!.total).toBe(0);
    const id = await publishAs(t.hr, {
      title: 'عرض المبيعات الجديد',
      body: 'نص',
      audienceAll: false,
      audienceDepartmentIds: [String(sales._id)],
    });
    expect((await poll(t.sales1)).news!.items.map((i) => i.title)).toEqual(['عرض المبيعات الجديد']);
    expect(ids(await poll(t.ops1))).toEqual([]);
    expect(ids(await poll(t.it1))).toEqual([]);
    expect((await seen(t.sales1, { ids: [id] })).body).toEqual({ marked: 1 });
    expect(ids(await poll(t.sales1))).toEqual([]);
  });

  it('a scheduled item is not unseen before its window opens; an ended, archived or deleted item never is', async () => {
    const { t } = await setup();
    const later = new Date(Date.now() + 2 * 86_400_000);
    const sched = await publishAs(t.hr, {
      title: 'إعلان مجدول',
      body: 'نص',
      publishFrom: later.toISOString(),
    });
    expect((await poll(t.ops1)).news!.total).toBe(0);
    // Marking it before its window writes nothing.
    expect((await seen(t.ops1, { ids: [sched] })).body).toEqual({ marked: 0 });
    // The window opens.
    await News.updateOne({ _id: sched }, { $set: { publishFrom: new Date(Date.now() - 60_000) } });
    await runNewsWindows();
    expect(ids(await poll(t.ops1))).toEqual([sched]);
    // The window ends: gone at once, before the job archives it, and after.
    await News.updateOne({ _id: sched }, { $set: { publishTo: new Date(Date.now() - 1000) } });
    expect((await poll(t.ops1)).news!.total).toBe(0);
    await runNewsWindows();
    expect((await News.findById(sched).lean())!.state).toBe('archived');
    expect((await poll(t.ops1)).news!.total).toBe(0);
    // Archived by hand, or deleted: never unseen.
    const archived = await publishAs(t.hr, { title: 'خبر يؤرشف', body: 'نص' });
    expect((await request(app()).post(`/api/v1/news/${archived}/archive`).set(auth(t.hr))).status).toBe(200);
    const deleted = await publishAs(t.hr, { title: 'خبر محذوف', body: 'نص' });
    await News.updateOne({ _id: deleted }, { $set: { deletedAt: new Date() } });
    expect((await poll(t.ops1)).news!.total).toBe(0);
  });

  it('roles: the seen mark needs a session and the news view right; without the right the poll part is empty', async () => {
    const { t } = await setup();
    await publishAs(t.hr, { title: 'خبر للجميع', body: 'نص' });
    expect((await request(app()).post('/api/v1/news/seen').send({ all: true })).status).toBe(401);
    expect((await seen(t.norole, { all: true })).status).toBe(403);
    expect((await poll(t.norole)).news).toMatchObject({ items: [], total: 0, toastSeconds: 60 });
    // Allowed: every employee marks his own.
    expect((await seen(t.it1, { all: true })).status).toBe(200);
    // The body names the items or `all`.
    expect((await seen(t.ops1, {})).status).toBe(400);
    expect((await seen(t.ops1, { ids: ['not-an-id'] })).status).toBe(400);
    expect((await seen(t.ops1, { ids: [] })).status).toBe(400);
  });

  it('the seen record is append-only (golden rule 3)', async () => {
    const { users, t } = await setup();
    await publishAs(t.hr, { title: 'خبر للجميع', body: 'نص' });
    expect((await seen(t.ops1, { all: true })).body).toEqual({ marked: 1 });
    await expect(NewsView.updateOne({ userId: users.ops1._id }, { $set: { via: 'open' } })).rejects.toThrow();
    await expect(NewsView.deleteMany({ userId: users.ops1._id })).rejects.toThrow();
    const row = await NewsView.findOne({ userId: users.ops1._id });
    row!.via = 'open';
    await expect(row!.save()).rejects.toThrow();
    expect(await NewsView.countDocuments({ userId: users.ops1._id, via: 'list' })).toBe(1);
  });
});
