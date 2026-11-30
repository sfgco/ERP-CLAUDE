import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { upload } from '../../test/salesFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Notification } from '../../core/notifications/model';
import { riyadhPeriod } from '../../core/kpi/service';
import { Lead } from '../crm/model';
import { marketingIntegrations } from './adapters';
import { MktTrackingResult } from './model';

const app = () => testApp();
const api = (token: string) => ({
  get: (path: string) => request(app()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) => request(app()).post(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  del: (path: string) => request(app()).delete(`/api/v1${path}`).set(auth(token)),
});
const period = riyadhPeriod();

/** Marketing (manager hind, staff lama on the project, noura not on it), Sales (manager sami, rep reem), an executive, HR. */
async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const marketing = await makeDepartment('marketing', 'التسويق');
  const sales = await makeDepartment('sales', 'المبيعات');
  const hr = await makeDepartment('hr', 'الموارد البشرية');
  const mk = { departmentId: marketing._id };
  const u = {
    hind: await makeUser('hind@eayni.local', [{ role: 'employee' }, { role: 'department_manager', departmentId: String(marketing._id) }], mk),
    lama: await makeUser('lama@eayni.local', [{ role: 'employee' }], mk),
    noura: await makeUser('noura@eayni.local', [{ role: 'employee' }], mk),
    sami: await makeUser('sami@eayni.local', [{ role: 'employee' }, { role: 'department_manager', departmentId: String(sales._id) }], { departmentId: sales._id }),
    reem: await makeUser('reem@eayni.local', [{ role: 'employee' }], { departmentId: sales._id }),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
    omar: await makeUser('omar@eayni.local', [{ role: 'employee' }], { departmentId: hr._id }),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  const project = await api(t.hind).post('/marketing/projects', { nameAr: 'تطبيق عيني', platforms: ['Instagram', 'TikTok'], segments: ['families'], ownerUserId: String(u.lama._id), startDate: '2026-01-01' });
  expect(project.status, JSON.stringify(project.body)).toBe(201);
  const campaign = await api(t.lama).post('/marketing/campaigns', { projectId: project.body._id, nameAr: 'حمّل التطبيق', kind: 'رقمية', platforms: ['Instagram'], startDate: `${period}-01`, endDate: `${period}-28`, ownerUserId: String(u.lama._id) });
  expect(campaign.status, JSON.stringify(campaign.body)).toBe(201);
  return { u, t, projectId: project.body._id as string, campaignId: campaign.body._id as string };
}
type Fx = Awaited<ReturnType<typeof setup>>;
const utm = (extra: Record<string, unknown> = {}) => ({ kind: 'utm', label: 'رابط ستوري', platform: 'Instagram', baseUrl: 'https://example.com/app?ref=1', utmSource: 'instagram', utmMedium: 'social', utmCampaign: 'app-install', utmContent: 'story', ...extra });

describe('Marketing M3 — tracking links and promo codes [MKT §2.4, MKT-01]', () => {
  it('a campaign gets UTM links and promo codes; the link is built from its parts; a promo code is unique across campaigns', async () => {
    const fx = await setup();
    const link = await api(fx.t.lama).post(`/marketing/campaigns/${fx.campaignId}/tracking`, utm());
    expect(link.status, JSON.stringify(link.body)).toBe(201);
    expect(link.body.url).toBe('https://example.com/app?ref=1&utm_source=instagram&utm_medium=social&utm_campaign=app-install&utm_content=story');
    // A UTM link needs its parts; a promo entry needs its code; UTM parts are plain Latin tokens.
    expect((await api(fx.t.lama).post(`/marketing/campaigns/${fx.campaignId}/tracking`, { kind: 'utm', label: 'ناقص', baseUrl: 'https://example.com' })).status).toBe(400);
    expect((await api(fx.t.lama).post(`/marketing/campaigns/${fx.campaignId}/tracking`, utm({ utmSource: 'انستقرام' }))).status).toBe(400);
    expect((await api(fx.t.lama).post(`/marketing/campaigns/${fx.campaignId}/tracking`, { kind: 'promo', label: 'بلا رمز' })).status).toBe(400);
    const promo = await api(fx.t.lama).post(`/marketing/campaigns/${fx.campaignId}/tracking`, { kind: 'promo', label: 'رمز أول طلب', promoCode: 'first10' });
    expect(promo.body.promoCode).toBe('FIRST10');
    // The same code on another campaign (any letter case) is refused.
    const other = await api(fx.t.hind).post('/marketing/campaigns', { projectId: fx.projectId, nameAr: 'حملة ثانية', kind: 'رقمية', startDate: `${period}-01`, endDate: `${period}-28`, ownerUserId: String(fx.u.lama._id) });
    expect((await api(fx.t.hind).post(`/marketing/campaigns/${other.body._id}/tracking`, { kind: 'promo', label: 'مكرر', promoCode: 'First10' })).status).toBe(409);
    // Reach: a member who is not on the project, another department.
    expect((await api(fx.t.noura).post(`/marketing/campaigns/${fx.campaignId}/tracking`, utm())).status).toBe(404);
    expect((await api(fx.t.noura).get(`/marketing/campaigns/${fx.campaignId}/tracking`)).status).toBe(404);
    expect((await api(fx.t.omar).get(`/marketing/campaigns/${fx.campaignId}/tracking`)).status).toBe(403);
    const list = await api(fx.t.ceo).get(`/marketing/campaigns/${fx.campaignId}/tracking`);
    expect(list.body.items.map((x: { kindAr: string }) => x.kindAr)).toEqual(['رابط تتبع', 'رمز ترويجي']);
    expect(list.body.can).toEqual({ create: false, manage: false });
    // Deactivate, never delete: staff cannot, the manager can.
    expect((await api(fx.t.lama).post(`/marketing/tracking/${promo.body._id}/active`, { active: false })).status).toBe(403);
    expect((await api(fx.t.hind).post(`/marketing/tracking/${promo.body._id}/active`, { active: false })).body).toMatchObject({ active: false });
    // Nothing is connected: the screen says the figures are typed or imported (Q2).
    expect(list.body.integrations).toMatchObject([{ code: 'app_attribution', connected: false }]);
    expect(marketingIntegrations().map((i) => [i.spec, i.connected])).toEqual([['MKT-06', false], ['MKT-01', false], ['MKT-02', false], ['MKT-05', false]]);
  });

  it('results per link: typed and imported are never added, the import names its source, the campaign figure is the sum of its links and feeds the cards', async () => {
    const fx = await setup();
    const base = `/marketing/campaigns/${fx.campaignId}/tracking`;
    const a = (await api(fx.t.lama).post(base, utm())).body._id as string;
    const b = (await api(fx.t.lama).post(base, { kind: 'promo', label: 'رمز', promoCode: 'GO5' })).body._id as string;
    expect((await api(fx.t.lama).post(`/marketing/tracking/${a}/results`, { period, metricCode: 'downloads', value: 100 })).status).toBe(201);
    // A correction is a new entry; the latest typed value counts once.
    await api(fx.t.lama).post(`/marketing/tracking/${a}/results`, { period, metricCode: 'downloads', value: 120 });
    await api(fx.t.lama).post(`/marketing/tracking/${b}/results`, { period, metricCode: 'downloads', value: 30 });
    await api(fx.t.lama).post(`/marketing/tracking/${b}/results`, { period, metricCode: 'orders', value: 12 });
    expect((await api(fx.t.lama).post(`/marketing/tracking/${a}/results`, { period: '2099-01', metricCode: 'downloads', value: 1 })).status).toBe(400);
    expect((await api(fx.t.lama).post(`/marketing/tracking/${a}/results`, { period, metricCode: 'views', value: 1 })).status).toBe(400);
    let view = await api(fx.t.lama).get(`${base}?period=${period}`);
    expect(view.body.totals).toMatchObject({ downloads: 150, orders: 12, signups: 0 });
    // Import: the source is required, rows match by promo code / utm value / label, an unknown row saves nothing.
    expect((await api(fx.t.lama).post(`${base}/import`, { period, rows: [{ code: 'GO5', metricCode: 'downloads', value: 44 }] })).status).toBe(400);
    const bad = await api(fx.t.lama).post(`${base}/import`, { period, sourceDetail: 'ملف المتجر', rows: [{ code: 'GO5', metricCode: 'downloads', value: 44 }, { code: 'NOPE', metricCode: 'downloads', value: 1 }] });
    expect(bad.status).toBe(400);
    expect(await MktTrackingResult.countDocuments({ source: 'imported' })).toBe(0);
    const ok = await api(fx.t.lama).post(`${base}/import`, { period, sourceDetail: 'ملف تصدير المتجر — نوفمبر', rows: [{ code: 'go5', metricCode: 'downloads', value: 44 }, { code: 'story', metricCode: 'signups', value: 70 }] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    view = await api(fx.t.lama).get(`${base}?period=${period}`);
    // GO5 downloads: imported 44 replaces typed 30 (not 74); the typed figure stays visible beside it.
    const go5 = view.body.items.find((x: { promoCode: string | null }) => x.promoCode === 'GO5');
    expect(go5.results.downloads).toMatchObject({ value: 44, source: 'imported', sourceDetail: 'ملف تصدير المتجر — نوفمبر' });
    expect(go5.results.downloads.all.map((x: { source: string; value: number }) => [x.source, x.value])).toEqual([['imported', 44], ['manual', 30]]);
    expect(view.body.totals).toMatchObject({ downloads: 164, signups: 70, orders: 12 });
    // The dashboard card of downloads shows the same total, as «محسوب من النظام»; a typed campaign figure gives way,
    // an imported campaign figure wins.
    await api(fx.t.lama).post('/marketing/actuals', { projectId: fx.projectId, campaignId: fx.campaignId, period, metricCode: 'downloads', value: 999 });
    const card = async () => (await api(fx.t.hind).get(`/marketing/dashboard?period=${period}`)).body.cards.find((c: { code: string }) => c.code === 'downloads');
    expect(await card()).toMatchObject({ actual: 164, sources: ['computed'] });
    await api(fx.t.lama).post('/marketing/actuals/import', { projectId: fx.projectId, period, sourceDetail: 'تقرير المتجر الشهري', rows: [{ metricCode: 'downloads', campaignId: fx.campaignId, value: 180 }] });
    expect(await card()).toMatchObject({ actual: 180, sources: ['imported'] });
    // «تقرير التحميلات والعملاء الجدد والطلبات الناتجة عن الحملات» [MKT §5]
    const report = await api(fx.t.hind).post('/export', { resource: 'marketing.report.campaign_results', fields: ['period', 'campaign', 'downloads', 'signups', 'orders', 'links'], filters: { from: period, to: period }, format: 'preview' });
    expect(report.status, JSON.stringify(report.body)).toBe(200);
    expect(report.body.rows).toEqual([[period, expect.stringContaining('حمّل التطبيق'), 180, 70, 12, 2]]);
  });
});

describe('Marketing M3 — leads referred to Sales [MKT §4, §5, §14; Q7]', () => {
  it('Marketing refers a lead straight to Sales with the campaign on it; the Sales managers are told; it counts in the KPI and the report; Sales reports the outcome back', async () => {
    const fx = await setup();
    const body = { campaignId: fx.campaignId, customerName: 'مصنع الورق', contactName: 'مدير المرافق', phone: '+966500000001', interest: 'عقد فرز' };
    const made = await api(fx.t.lama).post('/marketing/leads', body);
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const lead = await Lead.findById(made.body._id).lean();
    expect(lead).toMatchObject({ targetDepartment: 'sales', state: 'new', customerName: 'مصنع الورق' });
    expect(String(lead!.marketingCampaignId)).toBe(fx.campaignId);
    expect(String(lead!.marketingProjectId)).toBe(fx.projectId);
    expect(lead!.channel).toContain('التسويق');
    expect(await Notification.exists({ userId: fx.u.sami._id, type: 'crm.lead.referred' })).toBeTruthy();
    // Validation and reach.
    expect((await api(fx.t.lama).post('/marketing/leads', { customerName: 'بلا ربط', interest: 'x-y' })).status).toBe(400);
    expect((await api(fx.t.lama).post('/marketing/leads', { ...body, phone: 'abc' })).status).toBe(400);
    expect((await api(fx.t.noura).post('/marketing/leads', body)).status).toBe(404);
    expect((await api(fx.t.omar).post('/marketing/leads', body)).status).toBe(403);
    expect((await api(fx.t.reem).get('/marketing/leads')).status).toBe(403);
    await api(fx.t.hind).post('/marketing/leads', { projectId: fx.projectId, customerName: 'مجمع سكني', interest: 'حاويات فرز' });
    // The public CRM route does not accept the Marketing origin, and Marketing has no CRM grant.
    expect((await api(fx.t.lama).post('/crm/leads', { customerName: 'التفاف', interest: 'x-y', targetDepartment: 'sales' })).status).toBe(403);
    // Sales sees them in its own inbox and moves them; Marketing reads the state and the outcome.
    const inbox = await api(fx.t.sami).get('/crm/leads?page=1&limit=50');
    expect(inbox.body.items.map((l: { customerName: string }) => l.customerName).sort()).toEqual(['مجمع سكني', 'مصنع الورق']);
    // «سجل الإحالة» in the Sales screen names the referrer, not the login.
    const history = (await api(fx.t.sami).get(`/crm/leads/${made.body._id}`)).body.events as { type: string; byName?: string }[];
    expect(history.find((e) => e.type === 'referred')).toMatchObject({ byName: fx.u.lama.displayNameAr });
    const moved = await api(fx.t.sami).post(`/crm/leads/${made.body._id}/state`, { state: 'not_interested', outcome: 'لديهم متعهد حالي' });
    expect(moved.status, JSON.stringify(moved.body)).toBeLessThan(300);
    const mine = await api(fx.t.lama).get(`/marketing/leads?period=${period}`);
    expect(mine.body).toMatchObject({ total: 2, toSales: 2, canRefer: true });
    expect(mine.body.items.find((l: { customerName: string }) => l.customerName === 'مصنع الورق')).toMatchObject({ state: 'not_interested', outcome: 'لديهم متعهد حالي', marketingCampaignId: fx.campaignId });
    expect((await api(fx.t.noura).get('/marketing/leads')).body.total).toBe(0);
    expect((await api(fx.t.lama).get(`/marketing/leads?campaignId=${fx.campaignId}`)).body.total).toBe(1);
    // KPI «العملاء المحتملون من الشركات» = the same count; the card opens the same list.
    const metrics = (await api(fx.t.hind).get('/marketing/metrics')).body.items as { code: string; pendingSlice: string | null }[];
    expect(metrics.find((m) => m.code === 'b2b_leads')).toMatchObject({ pendingSlice: null });
    const kpis = (await api(fx.t.hind).get(`/marketing/kpi?period=${period}`)).body.kpis as { code: string; actual: number | null; link: string | null }[];
    const card = kpis.find((c) => c.code === 'b2b_leads');
    expect(card).toMatchObject({ actual: 2, link: `/marketing/leads?period=${period}` });
    const report = await api(fx.t.hind).post('/export', { resource: 'marketing.report.leads_to_sales', fields: ['customerName', 'origin', 'state', 'outcome'], filters: { from: period, to: period }, format: 'preview' });
    expect(report.status, JSON.stringify(report.body)).toBe(200);
    expect(report.body.rows).toHaveLength(2);
    expect(report.body.rows).toEqual(expect.arrayContaining([['مصنع الورق', expect.stringContaining('حمّل التطبيق'), 'غير مهتم', 'لديهم متعهد حالي']]));
  });
});

describe('Marketing M3 — approval before publishing, content analysis [MKT §2.7, §16; Q11]', () => {
  const content = (fx: Fx, extra: Record<string, unknown> = {}) => ({ projectId: fx.projectId, campaignId: fx.campaignId, platform: 'Instagram', contentType: 'reel', title: 'ريلز: كيف تطلب الجمع', attachmentIds: [], ...extra });

  it('draft → awaiting approval → approved or rejected with a reason → published; unapproved content cannot be marked published', async () => {
    const fx = await setup();
    const id = (await api(fx.t.lama).post('/marketing/content', content(fx))).body._id as string;
    // Not approved: nobody publishes it, not even the manager (it is not his own).
    expect((await api(fx.t.hind).post(`/marketing/content/${id}/publish`, {})).status).toBe(400);
    expect((await api(fx.t.noura).post(`/marketing/content/${id}/submit`)).status).toBe(404);
    expect((await api(fx.t.lama).post(`/marketing/content/${id}/submit`)).body).toMatchObject({ state: 'awaiting_approval' });
    expect(await Notification.exists({ userId: fx.u.hind._id, type: 'marketing.content.awaiting_approval' })).toBeTruthy();
    expect((await api(fx.t.lama).post(`/marketing/content/${id}/submit`)).status).toBe(400);
    expect((await api(fx.t.hind).post(`/marketing/content/${id}/publish`, {})).status).toBe(400);
    // Staff do not decide; a rejection needs its reason and goes back to the author.
    expect((await api(fx.t.lama).post(`/marketing/content/${id}/decision`, { approve: true })).status).toBe(403);
    expect((await api(fx.t.hind).post(`/marketing/content/${id}/decision`, { approve: false })).status).toBe(400);
    expect((await api(fx.t.hind).post(`/marketing/content/${id}/decision`, { approve: false, reason: 'الشعار ليس بنسخته المعتمدة' })).body).toMatchObject({ state: 'rejected' });
    expect(await Notification.exists({ userId: fx.u.lama._id, type: 'marketing.content.decided', titleAr: 'رُفضت المادة التسويقية' })).toBeTruthy();
    expect((await api(fx.t.hind).post(`/marketing/content/${id}/publish`, {})).status).toBe(400);
    const listed = await api(fx.t.lama).get(`/marketing/content?projectId=${fx.projectId}&state=rejected`);
    expect(listed.body.items[0]).toMatchObject({ state: 'rejected', decisionReason: 'الشعار ليس بنسخته المعتمدة' });
    // Fixed and sent again → approved → published by the manager only.
    await api(fx.t.lama).post(`/marketing/content/${id}/submit`);
    expect((await api(fx.t.hind).post(`/marketing/content/${id}/decision`, { approve: true })).body).toMatchObject({ state: 'approved' });
    expect((await api(fx.t.lama).post(`/marketing/content/${id}/publish`, {})).status).toBe(403);
    expect((await api(fx.t.hind).post(`/marketing/content/${id}/publish`, { publishedUrl: 'https://example.com/p/1' })).body).toMatchObject({ state: 'published' });
    // Q11: the manager's own material needs no second approver.
    const own = (await api(fx.t.hind).post('/marketing/content', content(fx, { title: 'منشور المدير', contentType: 'post' }))).body._id as string;
    expect((await api(fx.t.hind).post(`/marketing/content/${own}/publish`, {})).status).toBe(200);
    // Analysis by type and platform.
    await api(fx.t.lama).post('/marketing/content', content(fx, { title: 'صورة', contentType: 'photo', platform: 'TikTok' }));
    const analysis = await api(fx.t.hind).get(`/marketing/content/analysis?from=${period}&to=${period}`);
    expect(analysis.status, JSON.stringify(analysis.body)).toBe(200);
    expect(analysis.body.totals).toMatchObject({ published: 2 });
    const byType = Object.fromEntries((analysis.body.byType as { key: string; published: number; created: number; shareBp: number | null }[]).map((l) => [l.key, l]));
    expect(byType.reel).toMatchObject({ published: 1, created: 1, shareBp: 5000 });
    expect(byType.photo).toMatchObject({ published: 0, created: 1 });
    expect((analysis.body.byPlatform as { key: string; published: number }[]).find((l) => l.key === 'Instagram')).toMatchObject({ published: 2 });
    expect((await api(fx.t.noura).get('/marketing/content/analysis')).body.totals.published).toBe(0);
  });
});

describe('Marketing M3 — brand guide and asset library, video files [MKT-03, §15.6; Q18]', () => {
  it('staff uploads wait for the manager; only approved material is offered; a new version replaces the old one when approved; the brand guide is the manager’s', async () => {
    const fx = await setup();
    const guide = await api(fx.t.hind).post('/marketing/assets', { kind: 'brand_guide', title: 'دليل الهوية البصرية', attachmentId: await upload(fx.t.hind, 'guide.pdf') });
    expect(guide.status, JSON.stringify(guide.body)).toBe(201);
    expect(guide.body).toMatchObject({ state: 'approved', version: 1 });
    expect((await api(fx.t.lama).post('/marketing/assets', { kind: 'brand_guide', title: 'دليل آخر', attachmentId: await upload(fx.t.lama, 'g.pdf') })).status).toBe(403);
    const file = await upload(fx.t.lama, 'photos.pdf');
    const mine = await api(fx.t.lama).post('/marketing/assets', { kind: 'image', title: 'صور الحملة', tags: ['حملة'], attachmentId: file, projectId: fx.projectId });
    expect(mine.body).toMatchObject({ state: 'pending' });
    expect(await Notification.exists({ userId: fx.u.hind._id, type: 'marketing.asset.awaiting_approval' })).toBeTruthy();
    // Pending material: its uploader and the manager see it; other members and the executive do not, nor its file.
    expect((await api(fx.t.noura).get('/marketing/assets')).body.items.map((a: { title: string }) => a.title)).toEqual(['دليل الهوية البصرية']);
    expect((await api(fx.t.noura).get('/marketing/assets')).body.brandGuide).toMatchObject({ title: 'دليل الهوية البصرية' });
    expect((await api(fx.t.lama).get('/marketing/assets')).body.items).toHaveLength(2);
    expect((await api(fx.t.hind).get('/marketing/assets')).body).toMatchObject({ pending: 1, can: { approve: true } });
    expect((await api(fx.t.noura).get(`/files/${file}/url`)).status).toBeGreaterThanOrEqual(403);
    expect((await api(fx.t.omar).get('/marketing/assets')).status).toBe(403);
    // Decision: the manager only; a rejection needs a reason.
    expect((await api(fx.t.lama).post(`/marketing/assets/${mine.body._id}/decision`, { approve: true })).status).toBe(403);
    expect((await api(fx.t.hind).post(`/marketing/assets/${mine.body._id}/decision`, { approve: false })).status).toBe(400);
    expect((await api(fx.t.hind).post(`/marketing/assets/${mine.body._id}/decision`, { approve: true })).body).toMatchObject({ state: 'approved' });
    expect(await Notification.exists({ userId: fx.u.lama._id, type: 'marketing.asset.decided' })).toBeTruthy();
    expect((await api(fx.t.noura).get(`/files/${file}/url`)).status).toBe(200);
    expect((await api(fx.t.noura).get('/marketing/assets?q=حملة')).body.items).toHaveLength(1);
    // A new version by staff: the approved one stays in the library until the new one is approved.
    const v2 = await api(fx.t.lama).post('/marketing/assets', { kind: 'image', title: 'صور الحملة — محدثة', attachmentId: await upload(fx.t.lama, 'photos2.pdf'), replacesId: mine.body._id });
    expect(v2.body).toMatchObject({ state: 'pending', version: 2 });
    expect((await api(fx.t.noura).get('/marketing/assets?kind=image')).body.items.map((a: { version: number }) => a.version)).toEqual([1]);
    await api(fx.t.hind).post(`/marketing/assets/${v2.body._id}/decision`, { approve: true });
    expect((await api(fx.t.noura).get('/marketing/assets?kind=image')).body.items.map((a: { version: number }) => a.version)).toEqual([2]);
    expect((await api(fx.t.noura).get('/marketing/assets?kind=image&includeOld=true')).body.items).toHaveLength(2);
    // Removal is the manager's; the uploader may withdraw only a pending upload.
    expect((await api(fx.t.lama).del(`/marketing/assets/${v2.body._id}`)).status).toBe(403);
    expect((await api(fx.t.hind).del(`/marketing/assets/${v2.body._id}`)).status).toBe(204);
  });

  it('video is accepted for Marketing material up to the limit in settings, and from nobody else', async () => {
    const fx = await setup();
    const presign = (token: string, size: number, mimeType = 'video/mp4') => api(token).post('/files/presign', { fileName: 'reel.mp4', mimeType, size });
    expect((await presign(fx.t.lama, 150 * 1024 * 1024)).status).toBe(201);
    // Default limit 200 MB (provisional); the manager of the setting may change it.
    expect((await presign(fx.t.lama, 201 * 1024 * 1024)).status).toBe(400);
    await setSetting('marketing.maxVideoMb', 50, SYSTEM_ACTOR);
    expect((await presign(fx.t.lama, 150 * 1024 * 1024)).status).toBe(400);
    expect((await presign(fx.t.lama, 40 * 1024 * 1024, 'video/quicktime')).status).toBe(201);
    // Other departments cannot upload video; other file types keep the 25 MB limit for everyone.
    expect((await presign(fx.t.omar, 5 * 1024 * 1024)).status).toBe(403);
    expect((await presign(fx.t.reem, 5 * 1024 * 1024)).status).toBe(403);
    expect((await presign(fx.t.lama, 26 * 1024 * 1024, 'application/pdf')).status).toBe(400);
    expect((await presign(fx.t.lama, 5 * 1024 * 1024, 'video/x-msvideo')).status).toBe(400);
  });
});
