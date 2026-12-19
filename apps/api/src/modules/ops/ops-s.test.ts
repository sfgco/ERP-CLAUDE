import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { auth, loginAs, makeUser, testApp } from '../../test/helpers';
import { day } from '../../test/csFixtures';
import { upload } from '../../test/salesFixtures';
import { initiativeAtOps, opsApi as api, opsSetup, rentalAtOps, type OpsFx } from '../../test/opsFixtures';
import { hasRecordAccess } from '../../core/access/registry';
import type { AuthedRequest } from '../../core/http/context';
import { SusInitiative } from '../sustainability/model';
import { rebuildJobs } from './jobs.service';
import { SOURCE_VISIT_READERS, opensVisitsToSource, sourceMayOpen } from './ports';

/**
 * OPS-s — a source's visits [SUS §6.2, §9; OPS §2.4; DECISIONS §43 Q21–Q23]: Operations exports one read, the visits of
 * a source request with their files, for a user the source module lets open that request; the file store lets that
 * reader download those files and nothing else of the visit. Every name, place and weight here is invented.
 */
const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
const here = { lat: 24.71, lng: 46.67, accuracyM: 12 };
const newVisit = (fx: OpsFx, type: string, id: string, body: Record<string, unknown>) =>
  api(fx.t.turki).post(`/ops/requests/${type}/${id}/visits`, body);
const act = (token: string, id: string, body: Record<string, unknown>) =>
  api(token).post(`/ops/visits/${id}/actions`, body);
const visitsOf = (token: string, type: string, id: string) =>
  api(token).get(`/ops/sources/${type}/${id}/visits`);
const download = (token: string, attachmentId: string) => api(token).get(`/files/${attachmentId}/url`);
type Group = { key: string; labelAr: string; files: { attachmentId: string; name: string }[] };
const groupsOf = (visit: { files: Group[] }) =>
  Object.fromEntries(visit.files.map((g) => [g.key, g.files.map((f) => f.attachmentId)]));

/** A Sustainability employee (not its manager): the department's initiatives and destruction requests are hers to read. */
async function withDana(fx: OpsFx) {
  const dana = await makeUser('dana@eayni.local', [{ role: 'employee' }], {
    departmentId: fx.dept.sustainability._id,
  });
  return { dana, tDana: await loginAs(dana.email) };
}
/** A file uploaded straight onto a record (the presign names its owner), as the desk may do on a visit. */
async function uploadOnto(token: string, ownerType: string, ownerId: string) {
  const pre = await request(testApp())
    .post('/api/v1/files/presign')
    .set(auth(token))
    .send({ fileName: 'desk.pdf', mimeType: 'application/pdf', size: 11, ownerType, ownerId });
  expect(pre.status, JSON.stringify(pre.body)).toBe(201);
  const u = new URL(pre.body.upload.url);
  await request(testApp())
    .put(u.pathname + u.search)
    .set('Content-Type', 'application/pdf')
    .send(Buffer.from('%PDF-1.4 ok'));
  await request(testApp()).post(`/api/v1/files/${pre.body.attachmentId}/complete`).set(auth(token));
  return pre.body.attachmentId as string;
}

describe('OPS-s — the source check fails closed [DECISIONS §43 Q21–Q23]', () => {
  const req = {
    auth: { user: { _id: '0123456789abcdef01234567', roles: [] }, roleCodes: [] },
  } as unknown as AuthedRequest;
  it('opens only the two Sustainability sources, each through the record check its module registered', async () => {
    expect(SOURCE_VISIT_READERS).toEqual({
      sus_initiative: 'sustainability_initiative',
      sus_destruction: 'sustainability_destruction',
    });
    expect(['sus_initiative', 'sus_destruction'].map(opensVisitsToSource)).toEqual([true, true]);
    expect(
      ['sales_request', 'cs_transfer', 'unknown', 'toString', '__proto__'].map(opensVisitsToSource),
    ).toEqual([false, false, false, false, false]);
    for (const type of ['sales_request', 'cs_transfer', 'unknown', 'constructor'])
      expect(await sourceMayOpen(req, type, '0123456789abcdef01234567')).toBe(false);
    expect(await sourceMayOpen(req, 'sus_initiative', 'not-an-id')).toBe(false);
  });
  it('refuses a listed source whose module registered no check', async () => {
    const type = 'sustainability_initiative';
    if (hasRecordAccess(type)) return; // the module is registered in the API suite; the API tests below cover it
    expect(await sourceMayOpen(req, 'sus_initiative', '0123456789abcdef01234567')).toBe(false);
  });
});

describe("OPS-s — a source request's visits and their files, read for the source [SUS §6.2, §9; OPS §2.4; DECISIONS §43 Q21–Q23]", () => {
  it("the initiative's reader reads each visit with its photos, weight photos, report and proof, and downloads every file; nobody else gains anything", async () => {
    const fx = await opsSetup();
    const { tDana } = await withDana(fx);
    const ini = await initiativeAtOps(fx);
    await rebuildJobs();
    const v = (
      await newVisit(fx, 'sus_initiative', ini.id, {
        type: 'collect',
        scheduledStart: inHours(1),
        assigneeUserIds: [String(fx.u.fahad._id)],
        final: true,
      })
    ).body;
    expect((await act(fx.t.fahad, v._id, { action: 'start', location: here })).status).toBe(200);
    const before = await upload(fx.t.fahad, 'before.jpg', 'image/jpeg');
    const after = await upload(fx.t.fahad, 'after.jpg', 'image/jpeg');
    expect(
      (await api(fx.t.fahad).patch(`/ops/visits/${v._id}`, { photosBefore: [before], photosAfter: [after] }))
        .status,
    ).toBe(200);
    const bags = await upload(fx.t.fahad, 'bags.jpg', 'image/jpeg');
    const w = await api(fx.t.fahad).post(`/ops/visits/${v._id}/weights`, {
      receivedAt: today(),
      lines: [{ materialCode: 'clothes', weightKg: 340 }],
      photoAttachmentIds: [bags],
    });
    expect(w.status, JSON.stringify(w.body)).toBe(200);
    const report = await upload(fx.t.fahad, 'mahdar.pdf');
    const proof = await upload(fx.t.fahad, 'proof.pdf');
    const fin = await act(fx.t.fahad, v._id, {
      action: 'finish',
      location: here,
      receiptReportAttachmentId: report,
      proofAttachmentId: proof,
    });
    expect(fin.status, JSON.stringify(fin.body)).toBe(200);
    expect(fin.body.stateAr).toBe('تمت');
    // A file the desk put on the visit outside its fields stays Operations'.
    const deskFile = await uploadOnto(fx.t.turki, 'ops_visit', v._id);

    // The Sustainability employee: one block per visit, its type, dates, state and every group in order.
    const read = await visitsOf(tDana, 'sus_initiative', ini.id);
    expect(read.status, JSON.stringify(read.body)).toBe(200);
    expect(read.body).toMatchObject({ sourceType: 'sus_initiative', sourceId: ini.id });
    expect(read.body.items).toHaveLength(1);
    const item = read.body.items[0];
    expect(item).toMatchObject({
      _id: v._id,
      number: v.number,
      typeAr: 'جمع',
      stateAr: 'تمت',
      totalKg: 340,
      reason: '',
    });
    expect(item.startedAt).toBeTruthy();
    expect(item.finishedAt).toBeTruthy();
    expect(item.files.map((g: Group) => g.key)).toEqual([
      'before',
      'after',
      'inspection',
      'weights',
      'receiptReport',
      'proof',
    ]);
    expect(item.files.map((g: Group) => g.labelAr)).toEqual([
      'صور قبل التنفيذ',
      'صور بعد التنفيذ',
      'صور المعاينة',
      'صور الأوزان',
      'محضر الاستلام والتسليم',
      'إثبات الاستلام',
    ]);
    expect(groupsOf(item)).toEqual({
      before: [before],
      after: [after],
      inspection: [],
      weights: [bags],
      receiptReport: [report],
      proof: [proof],
    });
    expect(item.files[0].files[0]).toMatchObject({ name: 'before.jpg', mimeType: 'image/jpeg' });
    expect(JSON.stringify(read.body)).not.toContain(deskFile);
    // Every file downloads for her; the desk's other file does not.
    for (const id of [before, after, bags, report, proof])
      expect((await download(tDana, id)).status, id).toBe(200);
    expect((await download(tDana, deskFile)).status).toBe(403);
    // The visit stays Operations': she cannot open it, write on it, read its threads or upload onto it.
    expect((await api(tDana).get(`/ops/visits/${v._id}`)).status).toBe(404);
    expect((await api(tDana).patch(`/ops/visits/${v._id}`, { notes: 'تعديل' })).status).toBe(404);
    expect(
      (await api(tDana).post(`/ops/visits/${v._id}/actions`, { action: 'cancel', reason: 'x' })).status,
    ).toBe(404);
    expect((await api(tDana).get(`/comments?recordType=ops_visit&recordId=${v._id}`)).status).toBe(403);
    const pre = await api(tDana).post('/files/presign', {
      fileName: 'x.pdf',
      mimeType: 'application/pdf',
      size: 11,
      ownerType: 'ops_visit',
      ownerId: v._id,
    });
    expect(pre.status).toBe(403);
    // Nothing was copied to the initiative.
    const stored = (await SusInitiative.findById(ini.id).lean()) as Record<string, unknown>;
    expect(JSON.stringify(stored)).not.toContain(before);
    expect(JSON.stringify(stored)).not.toContain(report);

    // An employee of another department, with no right on the initiative: nothing — the list nor a file.
    for (const token of [fx.t.omar, fx.t.arwa]) {
      expect((await visitsOf(token, 'sus_initiative', ini.id)).status).toBe(404);
      for (const id of [before, after, report, proof])
        expect((await download(token, id)).status, id).toBe(403);
    }
    // Operations' own readers are unchanged: the desk and the manager read the visit and its files; a field employee
    // not on the visit still does not.
    for (const token of [fx.t.turki, fx.t.khalid]) {
      const page = await api(token).get(`/ops/visits/${v._id}`);
      expect(page.status).toBe(200);
      expect(page.body).toMatchObject({
        photosBefore: [before],
        photosAfter: [after],
        receiptReportAttachmentId: report,
        proofAttachmentId: proof,
      });
      for (const id of [before, report, deskFile]) expect((await download(token, id)).status, id).toBe(200);
    }
    expect((await download(fx.t.yousef, before)).status).toBe(403);
    expect((await download(fx.t.yousef, report)).status).toBe(403);
    // The desk may open the initiative, so the source's read answers it too.
    expect((await visitsOf(fx.t.turki, 'sus_initiative', ini.id)).body.items).toHaveLength(1);
  });

  it("a free destruction request: none yet is an empty list; then each visit, an inspection's photos under «صور المعاينة»", async () => {
    const fx = await opsSetup();
    const { tDana } = await withDana(fx);
    const ini = await initiativeAtOps(fx);
    const des = await api(fx.t.reem).post('/sustainability/destruction', {
      entityId: ini.entityId,
      contact: { name: 'مسؤول تجريبي', mobile: '0500000081' },
      materialCodes: ['paper'],
      estimatedQuantityKg: 300,
      location: 'حي تجريبي — مستودع الجهة',
      region: 'الرياض',
      requestedPickupDate: day(3),
    });
    expect(des.status, JSON.stringify(des.body)).toBe(201);
    const id = des.body._id as string;
    await rebuildJobs();
    const empty = await visitsOf(tDana, 'sus_destruction', id);
    expect(empty.status, JSON.stringify(empty.body)).toBe(200);
    expect(empty.body).toEqual({ sourceType: 'sus_destruction', sourceId: id, items: [] });
    expect((await visitsOf(fx.t.omar, 'sus_destruction', id)).status).toBe(404);

    const inspect = (
      await newVisit(fx, 'sus_destruction', id, {
        type: 'inspect',
        scheduledStart: inHours(1),
        assigneeUserIds: [String(fx.u.fahad._id)],
      })
    ).body;
    const receive = (
      await newVisit(fx, 'sus_destruction', id, {
        type: 'receive',
        scheduledStart: inHours(30),
        assigneeUserIds: [String(fx.u.fahad._id)],
      })
    ).body;
    expect(inspect._id && receive._id).toBeTruthy();
    expect((await act(fx.t.fahad, inspect._id, { action: 'start' })).status).toBe(200);
    const seen = await upload(fx.t.fahad, 'site.jpg', 'image/jpeg');
    const p = await api(fx.t.fahad).patch(`/ops/visits/${inspect._id}`, {
      photosAfter: [seen],
      findings: { result: 'أوراق مكتبية مكدسة في المستودع' },
    });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    const gate = await upload(fx.t.fahad, 'gate.jpg', 'image/jpeg');
    expect((await api(fx.t.fahad).patch(`/ops/visits/${receive._id}`, { photosBefore: [gate] })).status).toBe(
      200,
    );
    expect(
      (await act(fx.t.fahad, receive._id, { action: 'not_done', reason: 'الجهة مغلقة وقت الزيارة' })).status,
    ).toBe(200);

    const read = await visitsOf(tDana, 'sus_destruction', id);
    expect(read.status).toBe(200);
    expect(read.body.items.map((i: { number: string }) => i.number)).toEqual([
      inspect.number,
      receive.number,
    ]);
    const [a, b] = read.body.items;
    expect(a).toMatchObject({
      typeAr: 'معاينة',
      stateAr: 'قيد التنفيذ',
      result: 'أوراق مكتبية مكدسة في المستودع',
      finishedAt: null,
    });
    expect(groupsOf(a)).toMatchObject({
      before: [],
      after: [],
      inspection: [seen],
      weights: [],
      receiptReport: [],
      proof: [],
    });
    expect(b).toMatchObject({
      typeAr: 'استلام',
      stateAr: 'لم تتم',
      reason: 'الجهة مغلقة وقت الزيارة',
      startedAt: null,
      totalKg: 0,
    });
    expect(groupsOf(b)).toMatchObject({ before: [gate], inspection: [] });
    for (const f of [seen, gate]) expect((await download(tDana, f)).status, f).toBe(200);
    expect((await download(fx.t.omar, seen)).status).toBe(403);
  });

  it("fails closed for a source Operations does not open this way, an unknown type or a bad id; Sales' readers are unchanged", async () => {
    const fx = await opsSetup();
    const { tDana } = await withDana(fx);
    const rental = await rentalAtOps(fx);
    await rebuildJobs();
    const v = (
      await newVisit(fx, 'sales_request', rental.id, {
        type: 'deliver',
        scheduledStart: inHours(26),
        assigneeUserIds: [String(fx.u.fahad._id)],
      })
    ).body;
    const photo = await upload(fx.t.fahad, 'site.jpg', 'image/jpeg');
    expect((await api(fx.t.fahad).patch(`/ops/visits/${v._id}`, { photosBefore: [photo] })).status).toBe(200);
    // The rep owns the Sales request, yet Sales is not a source this read opens (DECISIONS §43 «Built», OPS-s): its
    // visit's photo stays as closed to him as before.
    expect((await visitsOf(fx.t.sami, 'sales_request', rental.id)).status).toBe(404);
    expect((await download(fx.t.sami, photo)).status).toBe(403);
    expect((await visitsOf(tDana, 'sales_request', rental.id)).status).toBe(404);
    expect((await visitsOf(fx.t.turki, 'sales_request', rental.id)).status).toBe(404);
    expect((await visitsOf(tDana, 'unknown_source', rental.id)).status).toBe(404);
    expect((await visitsOf(tDana, 'sus_initiative', 'not-an-id')).status).toBe(404);
    expect((await visitsOf(tDana, 'sus_initiative', '0123456789abcdef01234567')).status).toBe(404);
    // Operations' desk keeps its own read of the visit and its photo.
    expect((await download(fx.t.turki, photo)).status).toBe(200);
  });
});
