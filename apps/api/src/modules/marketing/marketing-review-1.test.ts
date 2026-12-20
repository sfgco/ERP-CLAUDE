import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { MKT_CAMPAIGN_FILE_MIME } from '@eayni/shared';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { upload } from '../../test/salesFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Notification } from '../../core/notifications/model';
import { AuditLog } from '../../core/audit/model';
import { DocumentRecord } from '../../core/documents/model';
import { riyadhPeriod } from '../../core/kpi/service';
import { MktCampaignFileEvent } from './model';

/**
 * MKT-r (a) «ملفات الحملات للمبيعات» [MKT §4, §14; DECISIONS §25 MKT-r]: on «العملاء المحتملون المحولون إلى المبيعات»
 * Marketing uploads one Excel file of leads per campaign, named after the campaign; a new version keeps the old ones;
 * Marketing (within its reach) and Sales only read and download it; every download is logged; Sales is told of every
 * upload and every new version. Every permission is tested allowed and refused.
 */
const app = () => testApp();
const api = (token: string) => ({
  get: (path: string) => request(app()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) =>
    request(app())
      .post(`/api/v1${path}`)
      .set(auth(token))
      .send(body ?? {}),
  del: (path: string) => request(app()).delete(`/api/v1${path}`).set(auth(token)),
});
const period = riyadhPeriod();
const xlsx = (token: string, name = 'leads.xlsx') => upload(token, name, MKT_CAMPAIGN_FILE_MIME);

/** Marketing (manager hind, staff lama on the project, noura not on it), Sales (manager sami, rep reem), an executive, HR. */
async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const marketing = await makeDepartment('marketing', 'التسويق');
  const sales = await makeDepartment('sales', 'المبيعات');
  const hr = await makeDepartment('hr', 'الموارد البشرية');
  const mk = { departmentId: marketing._id };
  const u = {
    hind: await makeUser(
      'hind@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(marketing._id) }],
      mk,
    ),
    lama: await makeUser('lama@eayni.local', [{ role: 'employee' }], mk),
    noura: await makeUser('noura@eayni.local', [{ role: 'employee' }], mk),
    sami: await makeUser(
      'sami@eayni.local',
      [{ role: 'employee' }, { role: 'department_manager', departmentId: String(sales._id) }],
      { departmentId: sales._id },
    ),
    reem: await makeUser('reem@eayni.local', [{ role: 'employee' }], { departmentId: sales._id }),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
    omar: await makeUser('omar@eayni.local', [{ role: 'employee' }], { departmentId: hr._id }),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  const project = await api(t.hind).post('/marketing/projects', {
    nameAr: 'تطبيق عيني',
    platforms: ['Instagram'],
    segments: ['families'],
    ownerUserId: String(u.lama._id),
    startDate: '2026-01-01',
  });
  expect(project.status, JSON.stringify(project.body)).toBe(201);
  const campaign = await api(t.lama).post('/marketing/campaigns', {
    projectId: project.body._id,
    nameAr: 'حملة الشركات',
    kind: 'رقمية',
    platforms: ['Instagram'],
    startDate: `${period}-01`,
    endDate: `${period}-28`,
    ownerUserId: String(u.lama._id),
  });
  expect(campaign.status, JSON.stringify(campaign.body)).toBe(201);
  return { u, t, projectId: project.body._id as string, campaignId: campaign.body._id as string };
}
type Fx = Awaited<ReturnType<typeof setup>>;
async function firstFile(fx: Fx) {
  const res = await api(fx.t.lama).post('/marketing/campaign-files', {
    campaignId: fx.campaignId,
    fileId: await xlsx(fx.t.lama),
    note: 'دفعة أولى',
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as {
    _id: string;
    name: string;
    version: number;
    fileName: string;
    versions: { version: number }[];
  };
}

describe('MKT-r (a) — «ملفات الحملات للمبيعات»: who uploads [DECISIONS §25 MKT-r]', () => {
  it('a Marketing member on the campaign uploads an Excel file; it is named after the campaign; one file per campaign', async () => {
    const fx = await setup();
    const f = await firstFile(fx);
    expect(f).toMatchObject({ name: 'حملة الشركات', fileName: 'حملة الشركات.xlsx', version: 1 });
    expect(f.versions.map((v) => v.version)).toEqual([1]);
    // A second upload for the same campaign is a new version, not a second file.
    const again = await api(fx.t.hind).post('/marketing/campaign-files', {
      campaignId: fx.campaignId,
      fileId: await xlsx(fx.t.hind),
    });
    expect(again.status).toBe(409);
    expect(again.body.error.message).toContain('نسخة جديدة');
  });

  it('only an Excel (.xlsx) file is accepted', async () => {
    const fx = await setup();
    const pdf = await upload(fx.t.lama, 'leads.pdf', 'application/pdf');
    const res = await api(fx.t.lama).post('/marketing/campaign-files', {
      campaignId: fx.campaignId,
      fileId: pdf,
    });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('Excel');
    // An Excel type under another name is refused too.
    const misnamed = await upload(fx.t.lama, 'leads.csv', MKT_CAMPAIGN_FILE_MIME);
    expect(
      (
        await api(fx.t.lama).post('/marketing/campaign-files', {
          campaignId: fx.campaignId,
          fileId: misnamed,
        })
      ).status,
    ).toBe(400);
    // Someone else's upload is not the caller's to attach.
    const hinds = await xlsx(fx.t.hind);
    expect(
      (await api(fx.t.lama).post('/marketing/campaign-files', { campaignId: fx.campaignId, fileId: hinds }))
        .status,
    ).toBe(400);
  });

  it('refused: Marketing staff outside the campaign, Sales, the executive and another department', async () => {
    const fx = await setup();
    expect(
      (
        await api(fx.t.noura).post('/marketing/campaign-files', {
          campaignId: fx.campaignId,
          fileId: await xlsx(fx.t.noura),
        })
      ).status,
    ).toBe(400);
    for (const who of ['sami', 'reem', 'ceo', 'omar'] as const)
      expect(
        (
          await api(fx.t[who]).post('/marketing/campaign-files', {
            campaignId: fx.campaignId,
            fileId: await xlsx(fx.t[who]),
          })
        ).status,
        who,
      ).toBe(403);
    const f = await firstFile(fx);
    for (const who of ['sami', 'reem', 'ceo', 'omar'] as const)
      expect(
        (
          await api(fx.t[who]).post(`/marketing/campaign-files/${f._id}/versions`, {
            fileId: await xlsx(fx.t[who]),
          })
        ).status,
        who,
      ).toBe(403);
    expect(
      (
        await api(fx.t.noura).post(`/marketing/campaign-files/${f._id}/versions`, {
          fileId: await xlsx(fx.t.noura),
        })
      ).status,
    ).toBe(404);
  });
});

describe('MKT-r (a) — who reads, versions and the notice to Sales', () => {
  it('Marketing (within its reach) and Sales read and download; the executive, HR and Marketing outside the campaign do not', async () => {
    const fx = await setup();
    const f = await firstFile(fx);
    for (const who of ['lama', 'hind', 'sami', 'reem'] as const) {
      const list = await api(fx.t[who]).get('/marketing/campaign-files');
      expect(list.status, who).toBe(200);
      expect(
        list.body.items.map((x: { _id: string }) => x._id),
        who,
      ).toEqual([f._id]);
      expect((await api(fx.t[who]).get(`/marketing/campaign-files/${f._id}`)).status, who).toBe(200);
      expect(
        (await api(fx.t[who]).get(`/marketing/campaign-files/${f._id}/versions/1/url`)).status,
        who,
      ).toBe(200);
    }
    // Marketing staff not on the campaign's project: nothing listed, the file is «not found».
    expect((await api(fx.t.noura).get('/marketing/campaign-files')).body.items).toEqual([]);
    expect((await api(fx.t.noura).get(`/marketing/campaign-files/${f._id}`)).status).toBe(404);
    expect((await api(fx.t.noura).get(`/marketing/campaign-files/${f._id}/versions/1/url`)).status).toBe(404);
    // Neither Marketing nor Sales.
    for (const who of ['ceo', 'omar'] as const) {
      expect((await api(fx.t[who]).get('/marketing/campaign-files')).status, who).toBe(403);
      expect((await api(fx.t[who]).get(`/marketing/campaign-files/${f._id}`)).status, who).toBe(403);
      expect(
        (await api(fx.t[who]).get(`/marketing/campaign-files/${f._id}/versions/1/url`)).status,
        who,
      ).toBe(403);
    }
    // Who may upload: the list says so for Marketing only.
    expect((await api(fx.t.lama).get('/marketing/campaign-files')).body.can.upload).toBe(true);
    expect((await api(fx.t.reem).get('/marketing/campaign-files')).body.can.upload).toBe(false);
  });

  it('a new version keeps the old one; both download, the current one by the campaign name', async () => {
    const fx = await setup();
    const f = await firstFile(fx);
    const v2 = await api(fx.t.lama).post(`/marketing/campaign-files/${f._id}/versions`, {
      fileId: await xlsx(fx.t.lama, 'leads-2.xlsx'),
      note: 'تحديث',
    });
    expect(v2.status, JSON.stringify(v2.body)).toBe(201);
    expect(v2.body.version).toBe(2);
    expect(v2.body.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
    expect(
      await DocumentRecord.countDocuments({
        ownerType: 'marketing_campaign_file',
        ownerId: f._id,
        deletedAt: null,
      }),
    ).toBe(2);
    const current = await api(fx.t.reem).get(`/marketing/campaign-files/${f._id}/versions/2/url`);
    expect(current.body.fileName).toBe('حملة الشركات.xlsx');
    const old = await api(fx.t.reem).get(`/marketing/campaign-files/${f._id}/versions/1/url`);
    expect(old.status).toBe(200);
    expect(old.body.fileName).toBe('حملة الشركات - الإصدار 1.xlsx');
    expect((await api(fx.t.reem).get(`/marketing/campaign-files/${f._id}/versions/3/url`)).status).toBe(404);
    // The Marketing manager adds a version too; the list shows the current one.
    expect(
      (
        await api(fx.t.hind).post(`/marketing/campaign-files/${f._id}/versions`, {
          fileId: await xlsx(fx.t.hind),
        })
      ).status,
    ).toBe(201);
    expect((await api(fx.t.sami).get('/marketing/campaign-files')).body.items[0].version).toBe(3);
  });

  it('every member of Sales is told of every upload and every new version; nobody else', async () => {
    const fx = await setup();
    const f = await firstFile(fx);
    const told = async (who: keyof Fx['u']) =>
      Notification.countDocuments({ userId: fx.u[who]._id, type: 'marketing.campaign_file.shared' });
    expect([await told('sami'), await told('reem')]).toEqual([1, 1]);
    for (const who of ['hind', 'lama', 'noura', 'ceo', 'omar'] as const) expect(await told(who), who).toBe(0);
    await api(fx.t.lama).post(`/marketing/campaign-files/${f._id}/versions`, {
      fileId: await xlsx(fx.t.lama),
    });
    expect([await told('sami'), await told('reem')]).toEqual([2, 2]);
    const n = await Notification.findOne({ userId: fx.u.reem._id, type: 'marketing.campaign_file.shared' })
      .sort({ createdAt: -1 })
      .lean();
    expect(n!.link).toBe(`/sales/leads?campaignFile=${f._id}`);
    expect(n!.bodyAr).toContain('حملة الشركات');
  });
});

describe('MKT-r (a) — every download logged; the generic doors closed', () => {
  it('each upload, version and download is in the file history and the audit log; a refused download is neither', async () => {
    const fx = await setup();
    const f = await firstFile(fx);
    await api(fx.t.reem).get(`/marketing/campaign-files/${f._id}/versions/1/url`);
    await api(fx.t.hind).get(`/marketing/campaign-files/${f._id}/versions/1/url`);
    await api(fx.t.omar).get(`/marketing/campaign-files/${f._id}/versions/1/url`);
    await api(fx.t.noura).get(`/marketing/campaign-files/${f._id}/versions/1/url`);
    const events = await MktCampaignFileEvent.find({ fileId: f._id }).sort({ at: 1, _id: 1 }).lean();
    expect(events.map((e) => [e.type, e.side, String(e.byUserId)])).toEqual([
      ['uploaded', 'marketing', String(fx.u.lama._id)],
      ['downloaded', 'sales', String(fx.u.reem._id)],
      ['downloaded', 'marketing', String(fx.u.hind._id)],
    ]);
    const downloads = await AuditLog.find({
      resource: 'marketing.campaign_files',
      action: 'download',
      resourceId: f._id,
    }).lean();
    expect(downloads).toHaveLength(2);
    expect(downloads.every((a) => a.sensitive)).toBe(true);
    expect(
      await AuditLog.countDocuments({
        resource: 'marketing.campaign_files',
        action: 'create',
        resourceId: f._id,
      }),
    ).toBe(1);
    // The history is the two managers'; the others see the versions only.
    const forSami = await api(fx.t.sami).get(`/marketing/campaign-files/${f._id}`);
    expect(forSami.body.can.history).toBe(true);
    expect(forSami.body.history.map((h: { typeAr: string }) => h.typeAr)).toEqual([
      'تنزيل',
      'تنزيل',
      'رفع الملف',
    ]);
    expect((await api(fx.t.hind).get(`/marketing/campaign-files/${f._id}`)).body.can.history).toBe(true);
    for (const who of ['reem', 'lama'] as const) {
      const one = await api(fx.t[who]).get(`/marketing/campaign-files/${f._id}`);
      expect(one.body.can.history, who).toBe(false);
      expect(one.body.history, who).toEqual([]);
    }
  });

  it("the platform's generic file and documents doors refuse these files; no version is deleted", async () => {
    const fx = await setup();
    const f = await firstFile(fx);
    const v = await DocumentRecord.findOne({ ownerType: 'marketing_campaign_file', ownerId: f._id }).lean();
    expect(v!.sensitive).toBe(true);
    for (const who of ['reem', 'sami', 'hind'] as const) {
      expect((await api(fx.t[who]).get(`/files/${v!.attachmentId}/url`)).status, who).toBe(403);
      expect(
        (await api(fx.t[who]).get(`/documents?ownerType=marketing_campaign_file&ownerId=${f._id}`)).status,
        who,
      ).toBe(403);
    }
    expect((await api(fx.t.lama).del(`/files/${v!.attachmentId}`)).status).not.toBe(204);
  });
});
