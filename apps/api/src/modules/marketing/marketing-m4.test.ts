import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Notification } from '../../core/notifications/model';
import { AuditLog } from '../../core/audit/model';
import { jobNames } from '../../core/jobs/registry';
import { decrypt } from '../../core/auth/crypto';
import { env } from '../../config';
import { riyadhPeriod } from '../../core/kpi/service';
import { SANDBOX_ADAPTER, marketingIntegrations, registerSocialAdapter, unregisterSocialAdapter, type SocialAdapter } from './adapters';
import { MktActual, MktConnection, MktContentItem } from './model';
import { oauthRedirectUri, runMetricsSync, runPublishJob } from './social.service';

const app = () => testApp();
const api = (token: string) => ({
  get: (path: string) => request(app()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) => request(app()).post(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  del: (path: string) => request(app()).delete(`/api/v1${path}`).set(auth(token)),
});
const REDIRECT = oauthRedirectUri();
const period = riyadhPeriod();

async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  registerSocialAdapter(SANDBOX_ADAPTER);
  const marketing = await makeDepartment('marketing', 'التسويق');
  const mk = { departmentId: marketing._id };
  const u = {
    hind: await makeUser('hind@eayni.local', [{ role: 'employee' }, { role: 'department_manager', departmentId: String(marketing._id) }], mk),
    mona: await makeUser('mona@eayni.local', [{ role: 'employee' }, { role: 'department_manager', departmentId: String(marketing._id) }], mk),
    lama: await makeUser('lama@eayni.local', [{ role: 'employee' }], mk),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  const project = await api(t.hind).post('/marketing/projects', { nameAr: 'تطبيق عيني', platforms: ['Instagram', 'X'], segments: ['families'], ownerUserId: String(u.lama._id), startDate: '2026-01-01' });
  expect(project.status, JSON.stringify(project.body)).toBe(201);
  const projectId = project.body._id as string;
  const account = await api(t.hind).post(`/marketing/projects/${projectId}/accounts`, { platform: 'Instagram', handle: '@eayni_sample', responsibleUserId: String(u.lama._id) });
  expect(account.status, JSON.stringify(account.body)).toBe(201);
  return { u, t, projectId, accountId: account.body._id as string };
}
type Fx = Awaited<ReturnType<typeof setup>>;

async function connect(fx: Fx, token = fx.t.hind) {
  const start = await api(token).post(`/marketing/projects/${fx.projectId}/accounts/${fx.accountId}/connect`, { provider: 'sandbox', redirectUri: REDIRECT });
  expect(start.status, JSON.stringify(start.body)).toBe(200);
  const url = new URL(start.body.authUrl as string);
  return { state: url.searchParams.get('state')!, code: url.searchParams.get('code')!, url };
}
/** An approved piece of content, ready to schedule. */
async function approved(fx: Fx, title = 'ريلز: طريقة الفرز') {
  const made = await api(fx.t.lama).post('/marketing/content', { projectId: fx.projectId, platform: 'Instagram', contentType: 'reel', title, attachmentIds: [] });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  expect((await api(fx.t.hind).post(`/marketing/content/${made.body._id}/decision`, { approve: true })).status).toBe(200);
  return made.body._id as string;
}
const inMinutes = (m: number) => new Date(Date.now() + m * 60_000);
afterEach(() => {
  unregisterSocialAdapter('broken');
  unregisterSocialAdapter('unconfigured');
});

describe('Marketing M4 — platform connections without passwords [MKT §7.1, §15.10, §15.11; Q1]', () => {
  it('the manager links an account by OAuth; tokens are encrypted at rest and never leave the server; disconnect deletes them', async () => {
    const fx = await setup();
    const providers = await api(fx.t.hind).get(`/marketing/projects/${fx.projectId}/providers`);
    expect(providers.body.items).toMatchObject([{ code: 'sandbox', configured: true, sandbox: true, canPublish: true, canFetchMetrics: true }]);
    // Staff cannot link, and the executive has no access to platform accounts at all.
    expect((await api(fx.t.lama).post(`/marketing/projects/${fx.projectId}/accounts/${fx.accountId}/connect`, { provider: 'sandbox', redirectUri: REDIRECT })).status).toBe(403);
    expect((await api(fx.t.ceo).post(`/marketing/projects/${fx.projectId}/accounts/${fx.accountId}/connect`, { provider: 'sandbox', redirectUri: REDIRECT })).status).toBe(403);
    expect((await api(fx.t.hind).post(`/marketing/projects/${fx.projectId}/accounts/${fx.accountId}/connect`, { provider: 'nope', redirectUri: REDIRECT })).status).toBe(400);
    // The callback address is the server's: the configured web origin and a fixed path. A foreign one is refused,
    // and none needs to be sent at all.
    const connectUrl = `/marketing/projects/${fx.projectId}/accounts/${fx.accountId}/connect`;
    for (const redirectUri of ['https://evil.example/marketing/oauth/callback', `${REDIRECT}/../x`, 'http://localhost:1/cb'])
      expect((await api(fx.t.hind).post(connectUrl, { provider: 'sandbox', redirectUri })).status).toBe(400);
    const bare = await api(fx.t.hind).post(connectUrl, { provider: 'sandbox' });
    expect(bare.status, JSON.stringify(bare.body)).toBe(200);
    expect(new URL(bare.body.authUrl as string).origin).toBe(new URL(env().APP_URL).origin);
    const { state, code, url } = await connect(fx);
    expect(url.origin + url.pathname).toBe(REDIRECT);
    expect(url.pathname).toBe('/marketing/oauth/callback');
    expect(JSON.parse(Buffer.from(state.split('.')[0], 'base64url').toString('utf8'))).not.toHaveProperty('redirectUri');
    // The state is signed and bound to the user who started: tampering, another user, a wrong code.
    expect((await api(fx.t.hind).post('/marketing/connections/complete', { state: `${state}x`, code })).status).toBe(400);
    expect((await api(fx.t.mona).post('/marketing/connections/complete', { state, code })).status).toBe(403);
    expect((await api(fx.t.lama).post('/marketing/connections/complete', { state, code })).status).toBe(403);
    expect((await api(fx.t.hind).post('/marketing/connections/complete', { state, code: 'wrong' })).status).toBe(400);
    expect(await MktConnection.countDocuments()).toBe(0);
    const done = await api(fx.t.hind).post('/marketing/connections/complete', { state, code });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.connection).toMatchObject({ state: 'connected', provider: 'sandbox' });
    // At rest: ciphertext that decrypts to the token; nothing readable in the row.
    const conn = (await MktConnection.findOne({ accountId: fx.accountId }).lean())!;
    expect(conn.accessTokenEnc.startsWith('v2:')).toBe(true);
    expect(conn.accessTokenEnc).not.toContain('sandbox-access');
    const token = decrypt(conn.accessTokenEnc);
    const refresh = decrypt(conn.refreshTokenEnc!);
    expect(token.startsWith('sandbox-access-')).toBe(true);
    // No endpoint returns a token: the complete call, the accounts list, the project, the audit log.
    const seen = [
      JSON.stringify(done.body),
      JSON.stringify((await api(fx.t.hind).get(`/marketing/projects/${fx.projectId}/accounts`)).body),
      JSON.stringify((await api(fx.t.lama).get(`/marketing/projects/${fx.projectId}/accounts`)).body),
      JSON.stringify((await api(fx.t.hind).get(`/marketing/projects/${fx.projectId}`)).body),
      JSON.stringify((await api(fx.t.hind).get(`/marketing/projects/${fx.projectId}/history`)).body),
      JSON.stringify(await AuditLog.find({ resource: 'marketing.accounts' }).lean()),
    ].join('\n');
    for (const secret of [token, refresh, conn.accessTokenEnc, 'accessToken', 'refreshToken']) expect(seen).not.toContain(secret);
    const listed = (await api(fx.t.lama).get(`/marketing/projects/${fx.projectId}/accounts`)).body.items[0];
    expect(listed.connection).toMatchObject({ state: 'connected', provider: 'sandbox', providerName: 'ربط تجريبي (للعرض فقط — لا يتصل بأي منصة)' });
    expect(await AuditLog.exists({ resource: 'marketing.accounts', 'after.connection': 'connected' })).toBeTruthy();
    // Still no password field anywhere (M1 rule holds).
    expect(seen).not.toMatch(/"password"/i);
    // Disconnect: the manager only; the tokens are gone.
    expect((await api(fx.t.lama).post(`/marketing/projects/${fx.projectId}/accounts/${fx.accountId}/disconnect`)).status).toBe(403);
    expect((await api(fx.t.hind).post(`/marketing/projects/${fx.projectId}/accounts/${fx.accountId}/disconnect`)).body.connection).toEqual({ state: 'none' });
    expect(await MktConnection.countDocuments()).toBe(0);
    expect((await api(fx.t.hind).get(`/marketing/projects/${fx.projectId}/accounts`)).body.items[0].connection.state).toBe('none');
  });

  it('an adapter that is not configured cannot be used; only real configured adapters count as connected; the jobs are registered', async () => {
    const fx = await setup();
    const unconfigured: SocialAdapter = { ...SANDBOX_ADAPTER, code: 'unconfigured', nameAr: 'منصة بلا تطبيق مطوّر', sandbox: false, configured: () => false };
    registerSocialAdapter(unconfigured);
    expect((await api(fx.t.hind).post(`/marketing/projects/${fx.projectId}/accounts/${fx.accountId}/connect`, { provider: 'unconfigured', redirectUri: REDIRECT })).status).toBe(400);
    // The sandbox never makes the integration read as connected; MKT-02 and MKT-05 stay seams.
    expect(marketingIntegrations().map((i) => [i.spec, i.connected])).toEqual([['MKT-06', false], ['MKT-01', false], ['MKT-02', false], ['MKT-05', false]]);
    testApp();
    expect(jobNames('frequent')).toContain('marketing.content.publish');
    expect(jobNames('daily')).toContain('marketing.metrics.sync');
  });
});

describe('Marketing M4 — scheduling and the publish job [MKT-06, §16]', () => {
  it('only approved material is scheduled, by the manager, for a future time; automatic publishing needs a connected account', async () => {
    const fx = await setup();
    const draft = (await api(fx.t.lama).post('/marketing/content', { projectId: fx.projectId, platform: 'Instagram', contentType: 'post', title: 'مسودة', attachmentIds: [] })).body._id as string;
    expect((await api(fx.t.hind).post(`/marketing/content/${draft}/schedule`, { scheduledAt: inMinutes(60) })).status).toBe(400);
    const id = await approved(fx);
    expect((await api(fx.t.lama).post(`/marketing/content/${id}/schedule`, { scheduledAt: inMinutes(60) })).status).toBe(403);
    expect((await api(fx.t.hind).post(`/marketing/content/${id}/schedule`, { scheduledAt: inMinutes(-5) })).status).toBe(400);
    // No connection yet: automatic is refused, a reminder schedule is accepted.
    expect((await api(fx.t.hind).post(`/marketing/content/${id}/schedule`, { scheduledAt: inMinutes(60), auto: true })).status).toBe(400);
    const when = inMinutes(60);
    const manual = await api(fx.t.hind).post(`/marketing/content/${id}/schedule`, { scheduledAt: when });
    expect(manual.body).toMatchObject({ auto: false });
    // QA-e SUS-2: the project log keeps the publish time as a date (the page formats it); the note is the title only.
    const logged = (await api(fx.t.hind).get(`/marketing/projects/${fx.projectId}/history`)).body.items.find((e: { type: string }) => e.type === 'content_scheduled');
    expect(logged).toMatchObject({ note: 'ريلز: طريقة الفرز', scheduledAt: when.toISOString() });
    const listed = (await api(fx.t.lama).get(`/marketing/content?projectId=${fx.projectId}&state=approved`)).body.items[0];
    expect(listed).toMatchObject({ publishAuto: false, canSchedule: false });
    expect(new Date(listed.scheduledAt).getTime()).toBeGreaterThan(Date.now());
    // Not due yet: the job does nothing. Due: one reminder to the author and the manager, never repeated.
    expect(await runPublishJob()).toEqual({ published: 0, retried: 0, failed: 0, reminded: 0 });
    expect(await runPublishJob(inMinutes(61))).toMatchObject({ reminded: 1 });
    expect(await runPublishJob(inMinutes(70))).toMatchObject({ reminded: 0 });
    for (const who of [fx.u.lama, fx.u.hind]) expect(await Notification.countDocuments({ userId: who._id, type: 'marketing.content.publish_due' })).toBe(1);
    expect((await MktContentItem.findById(id).lean())!.state).toBe('approved');
    // Published by hand afterwards with its link, as before.
    expect((await api(fx.t.hind).post(`/marketing/content/${id}/publish`, { publishedUrl: 'https://example.com/p/9' })).status).toBe(200);
    // A schedule can be cancelled before it runs.
    const other = await approved(fx, 'منشور آخر');
    await api(fx.t.hind).post(`/marketing/content/${other}/schedule`, { scheduledAt: inMinutes(30) });
    expect((await api(fx.t.hind).del(`/marketing/content/${other}/schedule`)).status).toBe(204);
    expect(await runPublishJob(inMinutes(31))).toMatchObject({ reminded: 0 });
  });

  it('a scheduled item on a connected account is published by the job with its link; a failed publish is retried with a growing delay, then reported once', async () => {
    const fx = await setup();
    const { state, code } = await connect(fx);
    await api(fx.t.hind).post('/marketing/connections/complete', { state, code });
    const ok = await approved(fx);
    expect((await api(fx.t.hind).post(`/marketing/content/${ok}/schedule`, { scheduledAt: inMinutes(10), auto: true })).body).toMatchObject({ auto: true });
    expect(await runPublishJob(inMinutes(11))).toMatchObject({ published: 1, failed: 0 });
    const published = (await MktContentItem.findById(ok).lean())!;
    expect(published).toMatchObject({ state: 'published', publishedVia: 'sandbox', publishAttempts: 1 });
    expect(published.publishedUrl).toContain('https://example.com/sandbox/eayni_sample/');
    expect(await Notification.exists({ userId: fx.u.lama._id, type: 'marketing.content.auto_published' })).toBeTruthy();
    // It counts like any published piece.
    expect((await api(fx.t.hind).get(`/marketing/content?projectId=${fx.projectId}&state=published`)).body.total).toBe(1);
    // Failure: three attempts (default) at +0, +5, +15 minutes, then one report and no more tries.
    const bad = await approved(fx, 'ريلز #فشل');
    await api(fx.t.hind).post(`/marketing/content/${bad}/schedule`, { scheduledAt: inMinutes(10), auto: true });
    expect(await runPublishJob(inMinutes(11))).toMatchObject({ retried: 1, failed: 0 });
    expect(await runPublishJob(inMinutes(13))).toMatchObject({ retried: 0, failed: 0 }); // waiting for the retry time
    expect(await runPublishJob(inMinutes(17))).toMatchObject({ retried: 1 });
    expect(await runPublishJob(inMinutes(20))).toMatchObject({ retried: 0, failed: 0 });
    expect(await runPublishJob(inMinutes(33))).toMatchObject({ failed: 1 });
    expect(await runPublishJob(inMinutes(200))).toEqual({ published: 0, retried: 0, failed: 0, reminded: 0 });
    const failed = (await MktContentItem.findById(bad).lean())!;
    expect(failed).toMatchObject({ state: 'approved', publishAttempts: 3 });
    expect(failed.lastPublishError).toContain('محاكاة');
    for (const who of [fx.u.lama, fx.u.hind]) expect(await Notification.countDocuments({ userId: who._id, type: 'marketing.content.publish_failed' })).toBe(1);
    const row = (await api(fx.t.lama).get(`/marketing/content?projectId=${fx.projectId}&state=approved`)).body.items.find((x: { _id: string }) => x._id === bad);
    expect(row).toMatchObject({ publishFailed: true, publishAttempts: 3 });
    expect(row.lastPublishError).toContain('محاكاة');
    // Rescheduling starts clean; disconnecting turns pending automatic items into reminders.
    await api(fx.t.hind).post(`/marketing/content/${bad}/schedule`, { scheduledAt: inMinutes(300), auto: true });
    expect((await MktContentItem.findById(bad).lean())!).toMatchObject({ publishAttempts: 0, publishFailedAt: null, publishAuto: true });
    await api(fx.t.hind).post(`/marketing/projects/${fx.projectId}/accounts/${fx.accountId}/disconnect`);
    expect((await MktContentItem.findById(bad).lean())!).toMatchObject({ publishAuto: false });
    expect(await runPublishJob(inMinutes(301))).toMatchObject({ reminded: 1, failed: 0 });
  });
});

describe('Marketing M4 — figures from connected accounts [MKT §12.2 ملاحظة]', () => {
  it('figures read by an adapter are stored as imported with the adapter and the time as source, and never mixed with typed figures', async () => {
    const fx = await setup();
    await api(fx.t.lama).post('/marketing/actuals', { projectId: fx.projectId, period, metricCode: 'views', platform: 'Instagram', value: 50 });
    expect((await api(fx.t.hind).post(`/marketing/projects/${fx.projectId}/accounts/${fx.accountId}/sync`)).status).toBe(400); // not connected
    const { state, code } = await connect(fx);
    await api(fx.t.hind).post('/marketing/connections/complete', { state, code });
    expect((await api(fx.t.lama).post(`/marketing/projects/${fx.projectId}/accounts/${fx.accountId}/sync`)).status).toBe(403);
    const synced = await api(fx.t.hind).post(`/marketing/projects/${fx.projectId}/accounts/${fx.accountId}/sync`);
    expect(synced.body).toEqual({ rows: 4 });
    const rows = await MktActual.find({ source: 'imported' }).lean();
    expect(rows).toHaveLength(4);
    for (const r of rows) {
      expect(r.platform).toBe('Instagram');
      expect(r.sourceDetail).toMatch(/^ربط آلي: ربط تجريبي .* — \d{4}-\d{2}-\d{2}/);
      expect(r.asOf).toBeInstanceOf(Date);
    }
    // The cell shows the imported figure and lists the typed one beside it — 1200, not 1250.
    const analysis = await api(fx.t.hind).get(`/marketing/projects/${fx.projectId}/analysis?period=${period}`);
    expect(JSON.stringify(analysis.body)).toContain('ربط آلي');
    const card = (await api(fx.t.hind).get(`/marketing/dashboard?period=${period}`)).body.cards.find((c: { code: string }) => c.code === 'views');
    expect(card).toMatchObject({ actual: 1200, sources: ['imported'] });
    // The daily job does the same for every connected account; an adapter that throws is recorded, not fatal.
    expect(await runMetricsSync()).toEqual({ accounts: 1, rows: 4 });
    registerSocialAdapter({ ...SANDBOX_ADAPTER, code: 'broken', fetchMetrics: async () => Promise.reject(new Error('المنصة لا تستجيب')) });
    await MktConnection.updateOne({ accountId: fx.accountId }, { $set: { provider: 'broken' } });
    expect(await runMetricsSync()).toEqual({ accounts: 1, rows: 0 });
    expect((await MktConnection.findOne({ accountId: fx.accountId }).lean())!.lastSyncError).toContain('لا تستجيب');
  });

  it('the referral figure is a typed or imported metric until the app is connected (MKT-05 stays a seam)', async () => {
    const fx = await setup();
    const typed = await api(fx.t.lama).post('/marketing/actuals', { projectId: fx.projectId, period, metricCode: 'referrals', value: 35 });
    expect(typed.status, JSON.stringify(typed.body)).toBe(201);
    const metrics = (await api(fx.t.hind).get('/marketing/metrics')).body.items as { code: string; nameAr: string }[];
    expect(metrics.find((m) => m.code === 'referrals')).toMatchObject({ nameAr: 'الإحالات (ادعُ صديقاً)' });
  });
});
