import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { MKT_CAMPAIGN_FILE_MIME } from '@eayni/shared';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { upload } from '../../test/salesFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { AuditLog } from '../../core/audit/model';
import { DocumentRecord } from '../../core/documents/model';
import { MktTeamFileEvent } from './model';

/**
 * MKT-r2 — Marketing's own files [MKT §6.3, §7.1, §14, §15.11; DECISIONS §25 MKT-r2]: «المؤثرون» and «حسابات السوشيال
 * ميديا» (Excel files, versions kept), «ملفات عامة» (any file of no project, in a folder), the contracts «المؤثرون» reads
 * from the project file, and «مرفقات المشروع» as five folders with their own logged download. Marketing uploads, Marketing
 * and the executive read, every other department is refused; every upload and download is logged.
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
const xlsx = (token: string, name = 'عملاء قسم التسويق.xlsx') => upload(token, name, MKT_CAMPAIGN_FILE_MIME);

/** Marketing (manager hind, staff lama on the project, noura not on it), a Sales rep, an executive, HR. */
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
    logoAttachmentId: await upload(t.hind, 'logo.png', 'image/png'),
  });
  expect(project.status, JSON.stringify(project.body)).toBe(201);
  return { u, t, projectId: project.body._id as string };
}
type Fx = Awaited<ReturnType<typeof setup>>;
type Who = keyof Fx['u'];

async function influencersFile(fx: Fx, who: Who = 'lama') {
  const res = await api(fx.t[who]).post('/marketing/team-files', {
    kind: 'influencers',
    name: 'عملاء قسم التسويق',
    fileId: await xlsx(fx.t[who]),
    note: 'القائمة الأولى',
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

describe('MKT-r2 — who uploads «المؤثرون» and «حسابات السوشيال ميديا» [DECISIONS §25 MKT-r2 (a), (b), (d)]', () => {
  it('every Marketing member uploads an Excel file under its name; the same name again is a new version, not a second file', async () => {
    const fx = await setup();
    const f = await influencersFile(fx, 'noura');
    expect(f).toMatchObject({ name: 'عملاء قسم التسويق', fileName: 'عملاء قسم التسويق.xlsx', version: 1 });
    // The name is compared after folding spaces and Arabic letters.
    const again = await api(fx.t.lama).post('/marketing/team-files', {
      kind: 'influencers',
      name: 'عملاء  قسم   التسويق',
      fileId: await xlsx(fx.t.lama),
    });
    expect(again.status).toBe(409);
    expect(again.body.error.message).toContain('نسخة جديدة');
    // The manager uploads too; the same name on another shelf is another file.
    const social = await api(fx.t.hind).post('/marketing/team-files', {
      kind: 'social_accounts',
      name: 'عملاء قسم التسويق',
      fileId: await xlsx(fx.t.hind, 'السوشيال ميديا.xlsx'),
    });
    expect(social.status, JSON.stringify(social.body)).toBe(201);
    const shelf = await api(fx.t.lama).get('/marketing/team-files?kind=social_accounts');
    expect(shelf.body.items.map((x: { _id: string }) => x._id)).toEqual([social.body._id]);
  });

  it('the two Excel shelves take .xlsx only, and only the caller’s own finished upload', async () => {
    const fx = await setup();
    for (const kind of ['influencers', 'social_accounts']) {
      const pdf = await upload(fx.t.lama, 'accounts.pdf', 'application/pdf');
      const res = await api(fx.t.lama).post('/marketing/team-files', { kind, name: 'الحسابات', fileId: pdf });
      expect(res.status, kind).toBe(400);
      expect(JSON.stringify(res.body)).toContain('Excel');
      const misnamed = await upload(fx.t.lama, 'accounts.csv', MKT_CAMPAIGN_FILE_MIME);
      expect(
        (await api(fx.t.lama).post('/marketing/team-files', { kind, name: 'الحسابات', fileId: misnamed }))
          .status,
      ).toBe(400);
      const hinds = await xlsx(fx.t.hind);
      expect(
        (await api(fx.t.lama).post('/marketing/team-files', { kind, name: 'الحسابات', fileId: hinds }))
          .status,
      ).toBe(400);
    }
    // A folder belongs to the general files only.
    expect(
      (
        await api(fx.t.lama).post('/marketing/team-files', {
          kind: 'influencers',
          name: 'ملف',
          folder: 'reports',
          fileId: await xlsx(fx.t.lama),
        })
      ).status,
    ).toBe(400);
  });

  it('refused: the executive (reads only), Sales and another department upload nothing and add no version', async () => {
    const fx = await setup();
    for (const who of ['ceo', 'reem', 'omar'] as const)
      expect(
        (
          await api(fx.t[who]).post('/marketing/team-files', {
            kind: 'influencers',
            name: `ملف ${who}`,
            fileId: await xlsx(fx.t[who]),
          })
        ).status,
        who,
      ).toBe(403);
    const f = await influencersFile(fx);
    for (const who of ['ceo', 'reem', 'omar'] as const)
      expect(
        (
          await api(fx.t[who]).post(`/marketing/team-files/${f._id}/versions`, {
            fileId: await xlsx(fx.t[who]),
          })
        ).status,
        who,
      ).toBe(403);
  });
});

describe('MKT-r2 — who reads, versions, the general files', () => {
  it('Marketing and the executive read and download; Sales and HR are refused', async () => {
    const fx = await setup();
    const f = await influencersFile(fx);
    for (const who of ['lama', 'noura', 'hind', 'ceo'] as const) {
      const list = await api(fx.t[who]).get('/marketing/team-files?kind=influencers');
      expect(list.status, who).toBe(200);
      expect(
        list.body.items.map((x: { _id: string }) => x._id),
        who,
      ).toEqual([f._id]);
      expect((await api(fx.t[who]).get(`/marketing/team-files/${f._id}`)).status, who).toBe(200);
      expect((await api(fx.t[who]).get(`/marketing/team-files/${f._id}/versions/1/url`)).status, who).toBe(
        200,
      );
    }
    for (const who of ['reem', 'omar'] as const) {
      expect((await api(fx.t[who]).get('/marketing/team-files?kind=influencers')).status, who).toBe(403);
      expect((await api(fx.t[who]).get(`/marketing/team-files/${f._id}`)).status, who).toBe(403);
      expect((await api(fx.t[who]).get(`/marketing/team-files/${f._id}/versions/1/url`)).status, who).toBe(
        403,
      );
    }
    expect((await api(fx.t.lama).get('/marketing/team-files?kind=influencers')).body.can.upload).toBe(true);
    expect((await api(fx.t.ceo).get('/marketing/team-files?kind=influencers')).body.can.upload).toBe(false);
  });

  it('a new version keeps the old one; both download, the current one under the file’s name', async () => {
    const fx = await setup();
    const f = await influencersFile(fx);
    const v2 = await api(fx.t.noura).post(`/marketing/team-files/${f._id}/versions`, {
      fileId: await xlsx(fx.t.noura, 'نسخة محدثة.xlsx'),
      note: 'تحديث',
    });
    expect(v2.status, JSON.stringify(v2.body)).toBe(201);
    expect(v2.body.version).toBe(2);
    expect(v2.body.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
    expect(
      await DocumentRecord.countDocuments({
        ownerType: 'marketing_team_file',
        ownerId: f._id,
        deletedAt: null,
      }),
    ).toBe(2);
    const current = await api(fx.t.ceo).get(`/marketing/team-files/${f._id}/versions/2/url`);
    expect(current.body.fileName).toBe('عملاء قسم التسويق.xlsx');
    const old = await api(fx.t.ceo).get(`/marketing/team-files/${f._id}/versions/1/url`);
    expect(old.status).toBe(200);
    expect(old.body.fileName).toBe('عملاء قسم التسويق - الإصدار 1.xlsx');
    expect((await api(fx.t.ceo).get(`/marketing/team-files/${f._id}/versions/3/url`)).status).toBe(404);
  });

  it('«ملفات عامة»: any accepted file, in one of the five folders; the folder is required and filters the list', async () => {
    const fx = await setup();
    expect(
      (
        await api(fx.t.lama).post('/marketing/team-files', {
          kind: 'general',
          name: 'دليل الهوية',
          fileId: await upload(fx.t.lama, 'guide.pdf'),
        })
      ).status,
    ).toBe(400);
    const guide = await api(fx.t.lama).post('/marketing/team-files', {
      kind: 'general',
      name: 'دليل الهوية',
      folder: 'documents',
      fileId: await upload(fx.t.lama, 'guide.pdf'),
    });
    expect(guide.status, JSON.stringify(guide.body)).toBe(201);
    expect(guide.body).toMatchObject({
      folder: 'documents',
      folderAr: 'المستندات',
      fileName: 'دليل الهوية.pdf',
    });
    // The same name in another folder is another file.
    const report = await api(fx.t.hind).post('/marketing/team-files', {
      kind: 'general',
      name: 'دليل الهوية',
      folder: 'reports',
      fileId: await upload(fx.t.hind, 'r.pdf'),
    });
    expect(report.status).toBe(201);
    const docs = await api(fx.t.ceo).get('/marketing/team-files?kind=general&folder=documents');
    expect(docs.body.items.map((x: { _id: string }) => x._id)).toEqual([guide.body._id]);
    expect((await api(fx.t.ceo).get('/marketing/team-files?kind=general')).body.items).toHaveLength(2);
    expect((await api(fx.t.reem).get('/marketing/team-files?kind=general')).status).toBe(403);
  });
});

describe('MKT-r2 — every upload and download logged; the generic doors closed', () => {
  it('each upload, version and download is in the file history and the audit log; a refused download is neither', async () => {
    const fx = await setup();
    const f = await influencersFile(fx);
    await api(fx.t.ceo).get(`/marketing/team-files/${f._id}/versions/1/url`);
    await api(fx.t.noura).get(`/marketing/team-files/${f._id}/versions/1/url`);
    await api(fx.t.reem).get(`/marketing/team-files/${f._id}/versions/1/url`);
    await api(fx.t.omar).get(`/marketing/team-files/${f._id}/versions/1/url`);
    const events = await MktTeamFileEvent.find({ fileId: f._id }).sort({ at: 1, _id: 1 }).lean();
    expect(events.map((e) => [e.type, String(e.byUserId)])).toEqual([
      ['uploaded', String(fx.u.lama._id)],
      ['downloaded', String(fx.u.ceo._id)],
      ['downloaded', String(fx.u.noura._id)],
    ]);
    const downloads = await AuditLog.find({
      resource: 'marketing.team_files',
      action: 'download',
      resourceId: f._id,
    }).lean();
    expect(downloads).toHaveLength(2);
    expect(downloads.every((a) => a.sensitive)).toBe(true);
    expect(
      await AuditLog.countDocuments({
        resource: 'marketing.team_files',
        action: 'create',
        resourceId: f._id,
      }),
    ).toBe(1);
    // The history is the Marketing manager's and the executive's; the staff see the versions only.
    for (const who of ['hind', 'ceo'] as const) {
      const one = await api(fx.t[who]).get(`/marketing/team-files/${f._id}`);
      expect(one.body.can.history, who).toBe(true);
      expect(
        one.body.history.map((h: { typeAr: string }) => h.typeAr),
        who,
      ).toEqual(['تنزيل', 'تنزيل', 'رفع الملف']);
    }
    const forLama = await api(fx.t.lama).get(`/marketing/team-files/${f._id}`);
    expect(forLama.body.can.history).toBe(false);
    expect(forLama.body.history).toEqual([]);
  });

  it("the platform's generic file and documents doors refuse these files; no version is deleted", async () => {
    const fx = await setup();
    const f = await influencersFile(fx);
    const v = await DocumentRecord.findOne({ ownerType: 'marketing_team_file', ownerId: f._id }).lean();
    expect(v!.sensitive).toBe(true);
    for (const who of ['hind', 'ceo', 'noura'] as const) {
      expect((await api(fx.t[who]).get(`/files/${v!.attachmentId}/url`)).status, who).toBe(403);
      expect(
        (await api(fx.t[who]).get(`/documents?ownerType=marketing_team_file&ownerId=${f._id}`)).status,
        who,
      ).toBe(403);
    }
    expect((await api(fx.t.lama).del(`/files/${v!.attachmentId}`)).status).not.toBe(204);
  });
});

describe('MKT-r2 — «المؤثرون» reads the collaboration contracts; «مرفقات المشروع» as folders [MKT §7.1]', () => {
  async function fill(fx: Fx) {
    for (const [type, titleAr, name] of [
      ['operating_plan', 'الخطة التشغيلية 2026', 'plan.pdf'],
      ['official', 'السجل التجاري', 'cr.pdf'],
      ['profile', 'الملف التعريفي', 'profile.pdf'],
      ['performance_report', 'تقرير الربع الأول', 'q1.pdf'],
    ] as const) {
      const res = await api(fx.t.lama).post(`/marketing/projects/${fx.projectId}/documents`, {
        type,
        titleAr,
        attachmentId: await upload(fx.t.lama, name),
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    const contract = await api(fx.t.lama).post(`/marketing/projects/${fx.projectId}/contracts`, {
      kind: 'مؤثر',
      counterpartyName: 'سارة',
      startDate: '2026-01-01',
      attachmentId: await upload(fx.t.lama, 'contract.pdf'),
    });
    expect(contract.status, JSON.stringify(contract.body)).toBe(201);
    return contract.body._id as string;
  }

  it('the contracts list is the project file’s own: staff on their projects, the manager and the executive on all', async () => {
    const fx = await setup();
    const contractId = await fill(fx);
    for (const who of ['lama', 'hind', 'ceo'] as const) {
      const res = await api(fx.t[who]).get('/marketing/influencer-contracts');
      expect(res.status, who).toBe(200);
      expect(res.body.items, who).toEqual([
        expect.objectContaining({
          _id: contractId,
          kind: 'مؤثر',
          counterpartyName: 'سارة',
          projectId: fx.projectId,
        }),
      ]);
    }
    expect((await api(fx.t.noura).get('/marketing/influencer-contracts')).body.items).toEqual([]);
    for (const who of ['reem', 'omar'] as const)
      expect((await api(fx.t[who]).get('/marketing/influencer-contracts')).status, who).toBe(403);
  });

  it('the five folders show the project’s logo, plan, contracts, documents and reports — nothing stored twice', async () => {
    const fx = await setup();
    await fill(fx);
    const res = await api(fx.t.lama).get(`/marketing/projects/${fx.projectId}/folders`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const by = Object.fromEntries(
      res.body.folders.map((f: { code: string; nameAr: string; items: { titleAr: string }[] }) => [
        f.code,
        [f.nameAr, f.items.map((i) => i.titleAr).sort()],
      ]),
    );
    expect(by).toEqual({
      reports: ['التقارير', ['تقرير الربع الأول']],
      plan: ['الخطة', ['الخطة التشغيلية 2026']],
      logo: ['الشعار', ['تطبيق عيني']],
      contracts: ['العقود', ['مؤثر — سارة']],
      documents: ['المستندات', ['السجل التجاري', 'الملف التعريفي']],
    });
    expect(res.body.can).toMatchObject({ upload: true, addContract: true });
    // The executive reads them; Marketing outside the project and other departments do not.
    expect((await api(fx.t.ceo).get(`/marketing/projects/${fx.projectId}/folders`)).status).toBe(200);
    expect((await api(fx.t.noura).get(`/marketing/projects/${fx.projectId}/folders`)).status).toBe(404);
    for (const who of ['reem', 'omar'] as const)
      expect((await api(fx.t[who]).get(`/marketing/projects/${fx.projectId}/folders`)).status, who).toBe(403);
  });

  it('every download from a folder goes through its door and is audited; a file of another record is not served', async () => {
    const fx = await setup();
    await fill(fx);
    const folders = (await api(fx.t.lama).get(`/marketing/projects/${fx.projectId}/folders`)).body
      .folders as {
      code: string;
      items: { attachmentId: string }[];
    }[];
    const contractFile = folders.find((f) => f.code === 'contracts')!.items[0].attachmentId;
    const logo = folders.find((f) => f.code === 'logo')!.items[0].attachmentId;
    for (const [who, att] of [
      ['lama', contractFile],
      ['ceo', logo],
    ] as const) {
      const res = await api(fx.t[who]).get(`/marketing/projects/${fx.projectId}/folders/files/${att}/url`);
      expect(res.status, who).toBe(200);
    }
    const audits = await AuditLog.find({
      resource: 'marketing.project_files',
      action: 'download',
      resourceId: fx.projectId,
    }).lean();
    expect(audits.map((a) => (a.meta as { folder: string }).folder).sort()).toEqual(['contracts', 'logo']);
    expect(audits.every((a) => a.sensitive)).toBe(true);
    // Outside the project, another department, a file that is not the project's.
    expect(
      (await api(fx.t.noura).get(`/marketing/projects/${fx.projectId}/folders/files/${logo}/url`)).status,
    ).toBe(404);
    expect(
      (await api(fx.t.reem).get(`/marketing/projects/${fx.projectId}/folders/files/${logo}/url`)).status,
    ).toBe(403);
    const stray = await upload(fx.t.lama, 'stray.pdf');
    expect(
      (await api(fx.t.lama).get(`/marketing/projects/${fx.projectId}/folders/files/${stray}/url`)).status,
    ).toBe(404);
    expect(await AuditLog.countDocuments({ resource: 'marketing.project_files', action: 'download' })).toBe(
      2,
    );
  });
});
