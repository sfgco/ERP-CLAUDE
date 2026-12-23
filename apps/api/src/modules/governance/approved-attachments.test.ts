import { describe, expect, it } from 'vitest';
import { AuditLog } from '../../core/audit/model';
import { DocumentRecord } from '../../core/documents/model';
import { Department } from '../../core/org/model';
import { loginAs, makeDepartment, makeUser } from '../../test/helpers';
import { bdApi as api, bdFile, bdSetup, english, messagesOf } from '../../test/bdFixtures';
import { GovApprovedAttachment, GovApprovedAttachmentEvent } from './attachments.model';
import { codesOf, getCode } from '../../core/coding';
import { CodingClassification } from '../../core/coding/model';

/**
 * «المرفقات الإدارية المعتمدة» — the reviewer's note د of 2026-12-20 on Business Development [DECISIONS §35 «BD-r part 2»]:
 * one place in Governance's module, written from Governance's and Business Development's desks; five fixed categories;
 * each attachment read only by the employees of the departments it names, or by every department; every version kept;
 * every upload, version, audience change, download and archive logged in the place's history and the audit log. Every
 * name and text here is invented.
 *
 * People (bdSetup): Business Development — nawaf (manager), raghad and fahad (staff); Governance — ziad (staff) and bassam
 * (manager, added here); Sales — sultan (manager), reem and majed; Operations — rashed; Finance — hessa (manager); ceo
 * (executive, no department); admin (system admin, no department).
 */
async function setup() {
  const fx = await bdSetup();
  const bassam = await makeUser(
    'bassam@eayni.local',
    [{ role: 'employee' }, { role: 'department_manager', departmentId: String(fx.dept.governance._id) }],
    { departmentId: fx.dept.governance._id, displayNameAr: 'بسام' },
  );
  return { ...fx, u: { ...fx.u, bassam }, t: { ...fx.t, bassam: await loginAs(bassam.email) } };
}
type Fx = Awaited<ReturnType<typeof setup>>;
const input = (fileId: string, extra: Record<string, unknown> = {}) => ({
  title: 'لائحة العمل الداخلية',
  category: 'regulations',
  audience: 'all',
  departmentIds: [],
  fileId,
  ...extra,
});
async function upload(
  fx: Fx,
  who: 'ziad' | 'raghad' | 'bassam' | 'nawaf' = 'ziad',
  extra: Record<string, unknown> = {},
) {
  const path = who === 'raghad' || who === 'nawaf' ? '/bd/attachments' : '/governance/attachments';
  const res = await api(fx.t[who]).post(path, input(await bdFile(fx.u[who], 'لائحة.pdf'), extra));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as {
    _id: string;
    version: number;
    versions: { version: number; uploadedByName: string }[];
  };
}
const ids = (b: { items: { _id: string }[] }) => b.items.map((i) => i._id);

describe('BD-r د — who uploads [DECISIONS §35 «BD-r part 2»]', () => {
  it('a member of Governance uploads from its page and a member of Business Development from its own; everyone else is refused before the body is read', async () => {
    const fx = await setup();
    const gov = await upload(fx, 'ziad');
    const bd = await upload(fx, 'raghad', { title: 'سياسة الخصوصية', category: 'policies' });
    expect(gov.version).toBe(1);
    expect(bd.version).toBe(1);
    // One store, never two copies: both records sit in Governance's collection.
    expect(await GovApprovedAttachment.countDocuments()).toBe(2);
    expect((await GovApprovedAttachment.findById(bd._id).lean())!.createdDesk).toBe('business_development');
    for (const who of ['reem', 'sultan', 'hessa', 'rashed', 'ceo', 'admin'] as const) {
      expect((await api(fx.t[who]).post('/governance/attachments', {})).status, who).toBe(403);
      expect((await api(fx.t[who]).post('/bd/attachments', {})).status, who).toBe(403);
    }
    // Each from its own desk: BD on Governance's page and Governance on BD's are told where to go.
    const wrongDesk = await api(fx.t.raghad).post('/governance/attachments', {});
    expect(wrongDesk.status).toBe(403);
    expect(wrongDesk.body.error.message).toContain('من صفحة تطوير الأعمال');
    expect((await api(fx.t.ziad).post('/bd/attachments', {})).status).toBe(403);
    const exec = await api(fx.t.ceo).post('/governance/attachments', {});
    expect(exec.body.error.message).toBe(
      'الإدارة التنفيذية تطّلع على المرفقات الإدارية المعتمدة ولا تعدّلها',
    );
  });

  it("every missing field is named in Arabic; a department must be chosen unless «جميع الأقسام»; the file must be the uploader's own", async () => {
    const fx = await setup();
    const empty = await api(fx.t.ziad).post('/governance/attachments', {});
    expect(empty.status).toBe(400);
    const msgs = messagesOf(empty.body);
    for (const m of [
      'اسم المرفق مطلوب',
      'اختر التصنيف: اللوائح أو السياسات أو اللائحة الأساسية للجمعية أو القوائم المالية أو الاستبيانات أو الإجراءات أو الأدلة',
      'اختر الأقسام: قسم أو أكثر، أو جميع الأقسام',
      'أرفق الملف',
    ])
      expect(msgs).toContain(m);
    expect(msgs.filter(english)).toEqual([]);
    const file = await bdFile(fx.u.ziad);
    const noDept = await api(fx.t.ziad).post(
      '/governance/attachments',
      input(file, { audience: 'departments', departmentIds: [] }),
    );
    expect(noDept.body.error.message).toBe('اختر قسمًا واحدًا على الأقل أو «جميع الأقسام»');
    const badCategory = await api(fx.t.ziad).post(
      '/governance/attachments',
      input(file, { category: 'contracts' }),
    );
    expect(badCategory.status).toBe(400);
    const ghost = await api(fx.t.ziad).post(
      '/governance/attachments',
      input(file, { audience: 'departments', departmentIds: ['0123456789abcdef01234567'] }),
    );
    expect(ghost.body.error.message).toBe('أحد الأقسام غير موجود أو غير نشط');
    const notMine = await api(fx.t.ziad).post('/governance/attachments', input(await bdFile(fx.u.raghad)));
    expect(notMine.status).toBe(400);
    expect(notMine.body.error.message).toBe('الملف غير صالح: ارفعه من جديد');
    expect(await GovApprovedAttachment.countDocuments()).toBe(0);
  });
});

describe('BD-r د — who reads: the departments chosen, or «جميع الأقسام» [DECISIONS §35 «BD-r part 2»]', () => {
  it('an attachment for Sales is read by Sales only — on the list, the record and the file; Governance, BD and the executive read it too', async () => {
    const fx = await setup();
    const a = await upload(fx, 'ziad', {
      audience: 'departments',
      departmentIds: [String(fx.dept.sales._id)],
    });
    for (const who of ['reem', 'sultan', 'ziad', 'bassam', 'ceo'] as const) {
      expect(ids((await api(fx.t[who]).get('/governance/attachments')).body), who).toEqual([a._id]);
      expect((await api(fx.t[who]).get(`/governance/attachments/${a._id}`)).status, who).toBe(200);
      expect((await api(fx.t[who]).get(`/governance/attachments/${a._id}/versions/1/url`)).status, who).toBe(
        200,
      );
    }
    for (const who of ['raghad', 'nawaf', 'ceo'] as const)
      expect(ids((await api(fx.t[who]).get('/bd/attachments')).body), who).toEqual([a._id]);
    // Another department, and an account with no department, see nothing and open nothing.
    for (const who of ['rashed', 'hessa', 'admin'] as const) {
      const list = (await api(fx.t[who]).get('/governance/attachments')).body;
      expect(list.items, who).toEqual([]);
      expect(list.total, who).toBe(0);
      expect((await api(fx.t[who]).get(`/governance/attachments/${a._id}`)).status, who).toBe(404);
      expect((await api(fx.t[who]).get(`/governance/attachments/${a._id}/versions/1/url`)).status, who).toBe(
        404,
      );
    }
    // BD's page is BD's and the executive's: an employee reads through Governance's door only.
    expect((await api(fx.t.reem).get('/bd/attachments')).status).toBe(403);
    expect((await api(fx.t.reem).get(`/bd/attachments/${a._id}`)).status).toBe(403);
    // A reader is never offered a write.
    expect((await api(fx.t.reem).get('/governance/attachments')).body).toMatchObject({
      canManage: false,
      canArchive: false,
      keeper: false,
    });
    expect((await api(fx.t.reem).get(`/governance/attachments/${a._id}`)).body.history).toEqual([]);
  });

  it('«جميع الأقسام» is read by every employee of every department; an account with no department still reads nothing', async () => {
    const fx = await setup();
    const a = await upload(fx, 'raghad', { audience: 'all' });
    for (const who of ['reem', 'rashed', 'hessa', 'majed'] as const) {
      expect(ids((await api(fx.t[who]).get('/governance/attachments')).body), who).toEqual([a._id]);
      expect((await api(fx.t[who]).get(`/governance/attachments/${a._id}/versions/1/url`)).status, who).toBe(
        200,
      );
    }
    expect((await api(fx.t.admin).get('/governance/attachments')).body.items).toEqual([]);
    expect((await api(fx.t.reem).get(`/governance/attachments/${a._id}`)).body.audienceAr).toBe(
      'جميع الأقسام',
    );
  });

  it("the platform's generic file and documents doors stay closed: every download goes through the place", async () => {
    const fx = await setup();
    const a = await upload(fx, 'ziad', { audience: 'all' });
    const v = await DocumentRecord.findOne({ ownerType: 'gov_approved_attachment', ownerId: a._id }).lean();
    expect((await api(fx.t.reem).get(`/files/${v!.attachmentId}/url`)).status).toBe(403);
    expect(
      (await api(fx.t.reem).get(`/documents?ownerType=gov_approved_attachment&ownerId=${a._id}`)).status,
    ).toBe(403);
    expect((await api(fx.t.ziad).del(`/files/${v!.attachmentId}`)).status).not.toBe(204);
  });

  it('the menu entry: Governance and the executive always; an employee once something is shared with their department; BD in its own menu', async () => {
    const fx = await setup();
    expect((await api(fx.t.reem).get('/governance/meta')).body.attachments).toBe(false);
    await upload(fx, 'ziad', { audience: 'departments', departmentIds: [String(fx.dept.sales._id)] });
    expect((await api(fx.t.reem).get('/governance/meta')).body.attachments).toBe(true);
    expect((await api(fx.t.rashed).get('/governance/meta')).body.attachments).toBe(false);
    expect((await api(fx.t.ziad).get('/governance/meta')).body.attachments).toBe(true);
    expect((await api(fx.t.ceo).get('/governance/meta')).body.attachments).toBe(true);
    expect((await api(fx.t.raghad).get('/governance/meta')).body.attachments).toBe(false);
  });
});

describe('BD-r د — the category filter [DECISIONS §35 «BD-r part 2»]', () => {
  it('the list takes one category (the page opens on it), with the count of each; an unknown category is refused in Arabic', async () => {
    const fx = await setup();
    const reg = await upload(fx, 'ziad', { category: 'regulations' });
    const pol = await upload(fx, 'ziad', { title: 'سياسة السفر', category: 'policies' });
    const fs = await upload(fx, 'raghad', {
      title: 'القوائم المالية للسنة',
      category: 'financial_statements',
    });
    expect(ids((await api(fx.t.reem).get('/governance/attachments?category=policies')).body)).toEqual([
      pol._id,
    ]);
    expect(ids((await api(fx.t.reem).get('/governance/attachments?category=regulations')).body)).toEqual([
      reg._id,
    ]);
    expect(ids((await api(fx.t.raghad).get('/bd/attachments?category=financial_statements')).body)).toEqual([
      fs._id,
    ]);
    expect((await api(fx.t.reem).get('/governance/attachments?category=surveys')).body.items).toEqual([]);
    const all = (await api(fx.t.reem).get('/governance/attachments')).body;
    expect(all.total).toBe(3);
    expect(all.counts).toEqual({
      regulations: 1,
      policies: 1,
      bylaws: 0,
      financial_statements: 1,
      surveys: 0,
      procedures: 0,
      manuals: 0,
    });
    expect(all.items.find((i: { _id: string }) => i._id === pol._id)).toMatchObject({
      category: 'policies',
      categoryAr: 'السياسات',
      version: 1,
      fileName: 'لائحة.pdf',
      uploadedByName: 'زياد',
    });
    const bad = await api(fx.t.reem).get('/governance/attachments?category=contracts');
    expect(bad.status).toBe(400);
    expect(messagesOf(bad.body).filter(english)).toEqual([]);
    // A word search on the name, after Arabic normalisation.
    expect(
      ids((await api(fx.t.reem).get(`/governance/attachments?q=${encodeURIComponent('السفر')}`)).body),
    ).toEqual([pol._id]);
  });
});

describe('BD-r د — versions kept, the audience changed, the archive [DECISIONS §35 «BD-r part 2»]', () => {
  it('a new version is added, never replacing the old one; each keeps its uploader and time and opens on its own', async () => {
    const fx = await setup();
    const a = await upload(fx, 'ziad', { audience: 'all' });
    expect((await api(fx.t.reem).post(`/governance/attachments/${a._id}/versions`, {})).status).toBe(403);
    expect((await api(fx.t.ceo).post(`/bd/attachments/${a._id}/versions`, {})).status).toBe(403);
    const empty = await api(fx.t.raghad).post(`/bd/attachments/${a._id}/versions`, {});
    expect(empty.status).toBe(400);
    expect(messagesOf(empty.body)).toContain('أرفق الملف');
    const v2 = await api(fx.t.raghad).post(`/bd/attachments/${a._id}/versions`, {
      fileId: await bdFile(fx.u.raghad, 'لائحة-معدلة.pdf'),
      note: 'تعديل المادة الخامسة',
    });
    expect(v2.status, JSON.stringify(v2.body)).toBe(201);
    expect(v2.body.version).toBe(2);
    expect(
      v2.body.versions.map(
        (v: { version: number; uploadedByName: string; fileName: string; note: string }) => [
          v.version,
          v.uploadedByName,
          v.fileName,
          v.note,
        ],
      ),
    ).toEqual([
      [2, 'رغد', 'لائحة-معدلة.pdf', 'تعديل المادة الخامسة'],
      [1, 'زياد', 'لائحة.pdf', ''],
    ]);
    expect(v2.body.versions.every((v: { at: string | null }) => !!v.at)).toBe(true);
    expect(
      await DocumentRecord.countDocuments({
        ownerType: 'gov_approved_attachment',
        ownerId: a._id,
        deletedAt: null,
      }),
    ).toBe(2);
    // The reader sees the current version on the list, and still opens the older one.
    expect((await api(fx.t.reem).get('/governance/attachments')).body.items[0]).toMatchObject({
      version: 2,
      fileName: 'لائحة-معدلة.pdf',
      uploadedByName: 'رغد',
    });
    expect((await api(fx.t.reem).get(`/governance/attachments/${a._id}/versions/1/url`)).status).toBe(200);
    expect((await api(fx.t.reem).get(`/governance/attachments/${a._id}/versions/3/url`)).status).toBe(404);
    expect(
      await AuditLog.countDocuments({ resource: 'bd.attachments', action: 'update', resourceId: a._id }),
    ).toBe(1);
  });

  it('who reads it changes from one department to another, with the before and after kept; an unchanged list is refused', async () => {
    const fx = await setup();
    const a = await upload(fx, 'ziad', {
      audience: 'departments',
      departmentIds: [String(fx.dept.sales._id)],
    });
    expect((await api(fx.t.sultan).put(`/governance/attachments/${a._id}/audience`, {})).status).toBe(403);
    const same = await api(fx.t.ziad).put(`/governance/attachments/${a._id}/audience`, {
      audience: 'departments',
      departmentIds: [String(fx.dept.sales._id)],
    });
    expect(same.body.error.message).toBe('لم تتغير الأقسام');
    const moved = await api(fx.t.ziad).put(`/governance/attachments/${a._id}/audience`, {
      audience: 'departments',
      departmentIds: [String(fx.dept.ops._id)],
      note: 'خاصة بالتشغيل',
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect((await api(fx.t.reem).get(`/governance/attachments/${a._id}`)).status).toBe(404);
    expect((await api(fx.t.rashed).get(`/governance/attachments/${a._id}`)).status).toBe(200);
    const audit = await AuditLog.findOne({
      resource: 'governance.attachments',
      action: 'update',
      resourceId: a._id,
    }).lean();
    expect(audit!.before).toMatchObject({
      audience: 'departments',
      departmentIds: [String(fx.dept.sales._id)],
    });
    expect(audit!.after).toMatchObject({ audience: 'departments', departmentIds: [String(fx.dept.ops._id)] });
    const change = moved.body.history.find((h: { type: string }) => h.type === 'audience_changed');
    expect(change.note).toBe('من «المبيعات» إلى «التشغيل» — خاصة بالتشغيل');
  });

  it('only the managers of Governance and Business Development archive, with a reason; the readers lose it, the keepers still open it', async () => {
    const fx = await setup();
    const a = await upload(fx, 'ziad', { audience: 'all' });
    for (const who of ['ziad', 'reem', 'sultan', 'ceo'] as const)
      expect((await api(fx.t[who]).post(`/governance/attachments/${a._id}/archive`, {})).status, who).toBe(
        403,
      );
    expect((await api(fx.t.raghad).post(`/bd/attachments/${a._id}/archive`, {})).status).toBe(403);
    expect((await api(fx.t.nawaf).post(`/governance/attachments/${a._id}/archive`, {})).status).toBe(403);
    const noReason = await api(fx.t.bassam).post(`/governance/attachments/${a._id}/archive`, {});
    expect(noReason.status).toBe(400);
    expect(messagesOf(noReason.body)).toContain('سبب الأرشفة مطلوب');
    const done = await api(fx.t.bassam).post(`/governance/attachments/${a._id}/archive`, {
      reason: 'استُبدلت بلائحة جديدة',
    });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({
      archived: true,
      archiveReason: 'استُبدلت بلائحة جديدة',
      canManage: false,
      canArchive: false,
    });
    expect((await api(fx.t.reem).get('/governance/attachments')).body.items).toEqual([]);
    expect((await api(fx.t.reem).get(`/governance/attachments/${a._id}`)).status).toBe(404);
    expect(ids((await api(fx.t.ziad).get('/governance/attachments?archived=true')).body)).toEqual([a._id]);
    expect((await api(fx.t.ziad).get('/governance/attachments')).body.items).toEqual([]);
    // A soft delete: the card and its versions stay.
    expect(await GovApprovedAttachment.countDocuments({ _id: a._id })).toBe(1);
    expect(
      await DocumentRecord.countDocuments({
        ownerType: 'gov_approved_attachment',
        ownerId: a._id,
        deletedAt: null,
      }),
    ).toBe(1);
    expect(
      await AuditLog.countDocuments({
        resource: 'governance.attachments',
        action: 'delete',
        resourceId: a._id,
      }),
    ).toBe(1);
    // An archived attachment takes no new version.
    expect(
      (
        await api(fx.t.ziad).post(`/governance/attachments/${a._id}/versions`, {
          fileId: await bdFile(fx.u.ziad),
        })
      ).status,
    ).toBe(404);
    // The BD manager archives from BD's page.
    const b = await upload(fx, 'raghad', {
      audience: 'all',
      title: 'استبيان رضا الموظفين',
      category: 'surveys',
    });
    expect(
      (await api(fx.t.nawaf).post(`/bd/attachments/${b._id}/archive`, { reason: 'انتهت مدة الاستبيان' }))
        .status,
    ).toBe(200);
  });
});

describe('BD-r د — every upload and download is logged [DECISIONS §35 «BD-r part 2»]', () => {
  it("the upload, the version and each download are in the audit log and the place's history, with the desk and the person", async () => {
    const fx = await setup();
    const a = await upload(fx, 'ziad', { audience: 'all' });
    expect(
      await AuditLog.countDocuments({
        resource: 'governance.attachments',
        action: 'create',
        resourceId: a._id,
      }),
    ).toBe(1);
    await api(fx.t.reem).get(`/governance/attachments/${a._id}/versions/1/url`);
    await api(fx.t.rashed).get(`/governance/attachments/${a._id}/versions/1/url`);
    await api(fx.t.raghad).get(`/bd/attachments/${a._id}/versions/1/url`);
    expect(
      await AuditLog.countDocuments({
        resource: 'governance.attachments',
        action: 'download',
        resourceId: a._id,
      }),
    ).toBe(2);
    expect(
      await AuditLog.countDocuments({ resource: 'bd.attachments', action: 'download', resourceId: a._id }),
    ).toBe(1);
    const reemDownload = await AuditLog.findOne({
      resource: 'governance.attachments',
      action: 'download',
      actorUserId: String(fx.u.reem._id),
    }).lean();
    expect(reemDownload!.meta).toMatchObject({ version: 1, category: 'regulations' });
    expect(await GovApprovedAttachmentEvent.countDocuments({ attachmentId: a._id, type: 'downloaded' })).toBe(
      3,
    );
    const one = (await api(fx.t.ziad).get(`/governance/attachments/${a._id}`)).body;
    const steps = one.history.map((h: { typeAr: string; byName: string; deskAr: string }) => [
      h.typeAr,
      h.byName,
      h.deskAr,
    ]);
    expect(steps).toHaveLength(4);
    expect(steps).toEqual(
      expect.arrayContaining([
        ['رفع المرفق', 'زياد', 'الحوكمة والرقابة'],
        ['تنزيل', 'ريم', 'الحوكمة والرقابة'],
        ['تنزيل', 'راشد', 'الحوكمة والرقابة'],
        ['تنزيل', 'رغد', 'تطوير الأعمال'],
      ]),
    );
    // A refused download is not a download: a Sales-only attachment opened by Operations is neither logged nor audited.
    const b = await upload(fx, 'ziad', {
      title: 'سياسة العمولات',
      category: 'policies',
      audience: 'departments',
      departmentIds: [String(fx.dept.sales._id)],
    });
    expect((await api(fx.t.rashed).get(`/governance/attachments/${b._id}/versions/1/url`)).status).toBe(404);
    expect(await GovApprovedAttachmentEvent.countDocuments({ attachmentId: b._id, type: 'downloaded' })).toBe(
      0,
    );
    expect(await AuditLog.countDocuments({ action: 'download', resourceId: b._id })).toBe(0);
  });

  it('«سجل المرفقات» across the place is for Governance, BD and the executive; it filters by category', async () => {
    const fx = await setup();
    const a = await upload(fx, 'ziad', { audience: 'all' });
    await upload(fx, 'raghad', { audience: 'all', title: 'سياسة التوظيف', category: 'policies' });
    for (const who of ['reem', 'sultan', 'admin'] as const)
      expect((await api(fx.t[who]).get('/governance/attachments/log')).status, who).toBe(403);
    const log = (await api(fx.t.ceo).get('/governance/attachments/log')).body;
    expect(log.total).toBe(2);
    const regs = (await api(fx.t.raghad).get('/bd/attachments/log?category=regulations')).body;
    expect(
      regs.items.map((e: { attachmentId: string; typeAr: string }) => [e.attachmentId, e.typeAr]),
    ).toEqual([[a._id, 'رفع المرفق']]);
  });
});

describe('BD-r د — an inactive department is not offered', () => {
  it('a department switched off in the org chart cannot be chosen', async () => {
    const fx = await setup();
    const old = await makeDepartment('old_unit', 'وحدة سابقة');
    await Department.updateOne({ _id: old._id }, { $set: { active: false } });
    const res = await api(fx.t.ziad).post(
      '/governance/attachments',
      input(await bdFile(fx.u.ziad), { audience: 'departments', departmentIds: [String(old._id)] }),
    );
    expect(res.body.error.message).toBe('أحد الأقسام غير موجود أو غير نشط');
  });
});

describe('POL-ADM-001 — the approved attachments take their codes [DECISIONS §47 NUM2 G6–G8]', () => {
  const YEAR = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Riyadh', year: 'numeric' }).format(new Date()));
  const code = (cls: string, n: number) => `${cls}-${YEAR}-${String(n).padStart(3, '0')}`;
  type Card = { _id: string; code: string | null; history?: { type: string; note: string }[] };

  it('each coded category takes its classification at the upload, from either desk; the two outside the policy take none', async () => {
    const fx = await setup();
    const reg = (await upload(fx, 'ziad')) as unknown as Card;
    const bylaw = (await upload(fx, 'ziad', { title: 'اللائحة الأساسية', category: 'bylaws' })) as unknown as Card;
    const pol = (await upload(fx, 'raghad', { title: 'سياسة السفر', category: 'policies' })) as unknown as Card;
    const pro = (await upload(fx, 'ziad', { title: 'إجراء الاستلام', category: 'procedures' })) as unknown as Card;
    const man = (await upload(fx, 'raghad', { title: 'دليل الموظف', category: 'manuals' })) as unknown as Card;
    const fs = (await upload(fx, 'ziad', { title: 'القوائم المالية', category: 'financial_statements' })) as unknown as Card;
    const sv = (await upload(fx, 'raghad', { title: 'استبيان الرضا', category: 'surveys' })) as unknown as Card;
    expect([reg.code, bylaw.code, pol.code, pro.code, man.code]).toEqual([
      code('REG-DOC', 1),
      code('REG-DOC', 2),
      code('POL-DOC', 1),
      code('PRO-DOC', 1),
      code('MAN-DOC', 1),
    ]);
    expect([fs.code, sv.code]).toEqual([null, null]);
    // «سجل الترميز»: the desk's department is responsible; the link opens the desk's own page.
    expect(await getCode(reg.code!)).toMatchObject({
      documentType: 'gov.approvedAttachment',
      documentId: reg._id,
      departmentId: String(fx.dept.governance._id),
      link: `/governance/attachments/${reg._id}`,
      state: 'approved',
    });
    expect(await getCode(pol.code!)).toMatchObject({
      departmentId: String(fx.dept.bd._id),
      link: `/bd/attachments/${pol._id}`,
    });
    // A reader finds it by its code.
    expect(ids((await api(fx.t.reem).get(`/governance/attachments?q=${pol.code}`)).body)).toEqual([pol._id]);
    expect((await api(fx.t.reem).get(`/governance/attachments/${pol._id}`)).body.code).toBe(pol.code);
    // The same file submitted twice: the second is refused whole — no second card, no code without a file (S4).
    const fileId = await bdFile(fx.u.ziad, 'سياسة-مكررة.pdf');
    const once = await api(fx.t.ziad).post('/governance/attachments', input(fileId, { title: 'سياسة مكررة', category: 'policies' }));
    expect(once.status).toBe(201);
    const twice = await api(fx.t.ziad).post('/governance/attachments', input(fileId, { title: 'سياسة مكررة', category: 'policies' }));
    expect(twice.status).toBe(400);
    expect(await GovApprovedAttachment.countDocuments({ title: 'سياسة مكررة' })).toBe(1);
    expect((await codesOf('gov.approvedAttachment', once.body._id)).map((c) => c.code)).toEqual([code('POL-DOC', 2)]);
    expect(await getCode(code('POL-DOC', 3))).toBeNull();
  });

  it('a correction keeps the number; «تعديل جوهري» needs its reason and takes a new number linked to the old; none outside the policy', async () => {
    const fx = await setup();
    const a = (await upload(fx, 'ziad')) as unknown as Card;
    const fix = await api(fx.t.ziad).post(`/governance/attachments/${a._id}/versions`, {
      fileId: await bdFile(fx.u.ziad, 'لائحة-تصحيح.pdf'),
      note: 'تصحيح إملائي',
    });
    expect(fix.status, JSON.stringify(fix.body)).toBe(201);
    expect(fix.body.code).toBe(code('REG-DOC', 1));
    const noReason = await api(fx.t.ziad).post(`/governance/attachments/${a._id}/versions`, {
      fileId: await bdFile(fx.u.ziad, 'لائحة-ج.pdf'),
      substantive: true,
    });
    expect(noReason.status).toBe(400);
    expect(messagesOf(noReason.body)).toContain('اذكر سبب التعديل الجوهري في الملاحظة');
    const amended = await api(fx.t.ziad).post(`/governance/attachments/${a._id}/versions`, {
      fileId: await bdFile(fx.u.ziad, 'لائحة-معدلة.pdf'),
      note: 'تعديل جوهري في الباب الثاني',
      substantive: true,
    });
    expect(amended.status, JSON.stringify(amended.body)).toBe(201);
    expect(amended.body).toMatchObject({ code: code('REG-DOC', 2), version: 3 });
    expect(await getCode(code('REG-DOC', 1))).toMatchObject({ state: 'superseded', amendedBy: code('REG-DOC', 2) });
    expect(await getCode(code('REG-DOC', 2))).toMatchObject({
      state: 'approved',
      amendsCode: code('REG-DOC', 1),
      amendmentReason: 'تعديل جوهري في الباب الثاني',
    });
    expect((await codesOf('gov.approvedAttachment', a._id)).map((c) => c.code)).toEqual([
      code('REG-DOC', 2),
      code('REG-DOC', 1),
    ]);
    expect((amended.body as Card).history!.find((h) => h.type === 'amended')!.note).toContain(code('REG-DOC', 2));
    // The version's note is its reason, on the versions list too.
    expect((amended.body as { versions: { version: number; note: string }[] }).versions[0]).toMatchObject({
      version: 3,
      note: 'تعديل جوهري في الباب الثاني',
    });
    // From Business Development's desk the amended number stays Governance's, with Governance's page (S6).
    const fromBd = await api(fx.t.raghad).post(`/bd/attachments/${a._id}/versions`, {
      fileId: await bdFile(fx.u.raghad, 'لائحة-ثالثة.pdf'),
      note: 'تعديل جوهري ثان',
      substantive: true,
    });
    expect(fromBd.status, JSON.stringify(fromBd.body)).toBe(201);
    expect(await getCode(code('REG-DOC', 3))).toMatchObject({
      departmentId: String(fx.dept.governance._id),
      link: `/governance/attachments/${a._id}`,
      amendsCode: code('REG-DOC', 2),
    });
    // A refused code adds no version: the classification stopped, the file stays unclaimed, the card unchanged.
    await CodingClassification.updateOne({ code: 'REG-DOC' }, { $set: { active: false } });
    const before = await DocumentRecord.countDocuments({ ownerType: 'gov_approved_attachment', ownerId: a._id });
    const stopped = await api(fx.t.ziad).post(`/governance/attachments/${a._id}/versions`, {
      fileId: await bdFile(fx.u.ziad, 'لائحة-رابعة.pdf'),
      note: 'تعديل جوهري ثالث',
      substantive: true,
    });
    expect(stopped.status).toBe(400);
    expect(await DocumentRecord.countDocuments({ ownerType: 'gov_approved_attachment', ownerId: a._id })).toBe(before);
    expect((await GovApprovedAttachment.findById(a._id).lean())!).toMatchObject({ version: 4, code: code('REG-DOC', 3) });
    await CodingClassification.updateOne({ code: 'REG-DOC' }, { $set: { active: true } });
    // Outside the policy a version can not be «جوهري».
    const fs = (await upload(fx, 'ziad', { title: 'القوائم المالية', category: 'financial_statements' })) as unknown as Card;
    const refused = await api(fx.t.ziad).post(`/governance/attachments/${fs._id}/versions`, {
      fileId: await bdFile(fx.u.ziad, 'قوائم.pdf'),
      note: 'سبب تجريبي',
      substantive: true,
    });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toContain('خارج سياسة الترميز');
  });

  it('an attachment uploaded before the policy takes its first code with its next version; the archive cancels the code with its reason', async () => {
    const fx = await setup();
    // A policy uploaded before the policy existed: no code on it, none in the register.
    const a = (await upload(fx, 'ziad', { category: 'financial_statements', title: 'سياسة قديمة' })) as unknown as Card;
    await GovApprovedAttachment.updateOne({ _id: a._id }, { $set: { category: 'policies' } });
    expect(a.code).toBeNull();
    const v2 = await api(fx.t.ziad).post(`/governance/attachments/${a._id}/versions`, {
      fileId: await bdFile(fx.u.ziad, 'سياسة.pdf'),
    });
    expect(v2.status, JSON.stringify(v2.body)).toBe(201);
    expect(v2.body.code).toBe(code('POL-DOC', 1));
    const archived = await api(fx.t.bassam).post(`/governance/attachments/${a._id}/archive`, {
      reason: 'استُبدلت بسياسة أحدث',
    });
    expect(archived.status, JSON.stringify(archived.body)).toBe(200);
    expect(await getCode(code('POL-DOC', 1))).toMatchObject({ state: 'cancelled', cancelReason: 'استُبدلت بسياسة أحدث' });
    expect(await AuditLog.countDocuments({ resource: 'coding.code', resourceId: code('POL-DOC', 1) })).toBe(2);
    // The archive happens once: a second one finds nothing live.
    expect((await api(fx.t.bassam).post(`/governance/attachments/${a._id}/archive`, { reason: 'مرة أخرى' })).status).toBe(404);
  });
});
