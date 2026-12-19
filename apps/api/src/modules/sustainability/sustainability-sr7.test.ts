import { describe, expect, it } from 'vitest';
import { upload } from '../../test/salesFixtures';
import { opsApi as api, opsSetup, type OpsFx } from '../../test/opsFixtures';
import { Notification } from '../../core/notifications/model';
import { Outbox } from '../../core/outbox/model';
import { rebuildJobs } from '../ops/jobs.service';

/**
 * SR7 — the initiative's visits and documents [SUS §6.2, §9; DECISIONS §43 Q21–Q23]: a file Sustainability adds once the
 * request has reached Operations tells Operations' desk and the people on its open visits «مستند جديد على INI-…», and
 * Operations' request page marks it as new with who added it and when. The visits' own files are read from Operations
 * (OPS-s) and never copied. Every name, place and weight here is invented.
 */
const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const TYPE = 'sustainability.initiative.document_added';

async function initiative(fx: OpsFx, attachmentIds: string[]) {
  const entity = await api(fx.t.reem).post('/sustainability/entities', {
    legalNameAr: 'جمعية تجريبية للأسر',
    sector: 'غير ربحي',
    region: 'الرياض',
    city: 'الرياض',
    contacts: [{ name: 'مسؤول تجريبي', mobile: '0500000081' }],
  });
  expect(entity.status, JSON.stringify(entity.body)).toBe(201);
  const ini = await api(fx.t.reem).post('/sustainability/initiatives', {
    nameAr: 'مبادرة جمع الملابس',
    entityId: entity.body._id,
    contact: { name: 'مسؤول تجريبي', mobile: '0500000081' },
    location: 'حي تجريبي — مقر الجهة',
    region: 'الرياض',
    materialCodes: ['clothes'],
    vehicleRequested: false,
    visitDate: '2026-12-20',
    attachmentIds,
  });
  expect(ini.status, JSON.stringify(ini.body)).toBe(201);
  return { id: ini.body._id as string, number: ini.body.number as string };
}

describe('SR7 — a document for Operations [DECISIONS §43 Q22]', () => {
  it("a file added after sending reaches the desk on its request page and the visit's assignee on his visit; the one who added it is not told", async () => {
    const fx = await opsSetup();
    const first = await upload(fx.t.reem, 'خطاب-الجهة.pdf');
    const ini = await initiative(fx, [first]);
    await rebuildJobs();
    const visit = await api(fx.t.turki).post(`/ops/requests/sus_initiative/${ini.id}/visits`, {
      type: 'collect',
      scheduledStart: inHours(30),
      assigneeUserIds: [String(fx.u.fahad._id)],
      final: true,
    });
    expect(visit.status, JSON.stringify(visit.body)).toBe(201);
    // Registering is not a «new document»: the request itself was the notice.
    expect(await Notification.countDocuments({ type: TYPE })).toBe(0);

    const later = await upload(fx.t.reem, 'قائمة-المواد.pdf');
    const added = await api(fx.t.reem).patch(`/sustainability/initiatives/${ini.id}`, {
      addAttachmentIds: [later],
    });
    expect(added.status, JSON.stringify(added.body)).toBe(200);

    const desk = await Notification.findOne({ userId: fx.u.turki._id, type: TYPE }).lean();
    expect(desk).toMatchObject({
      bodyAr: `مستند جديد على ${ini.number}`,
      link: `/ops/requests/sus_initiative/${ini.id}`,
    });
    expect(await Notification.countDocuments({ userId: fx.u.khalid._id, type: TYPE })).toBe(1);
    const field = await Notification.findOne({ userId: fx.u.fahad._id, type: TYPE }).lean();
    expect(field).toMatchObject({
      bodyAr: `مستند جديد على ${ini.number}`,
      link: `/ops/visits/${visit.body._id}`,
    });
    expect(await Notification.countDocuments({ userId: fx.u.reem._id, type: TYPE })).toBe(0);
    // Each person once.
    expect(await Notification.countDocuments({ type: TYPE })).toBe(3);
    // The hand-off is a domain event of its own, written with the change.
    const ev = await Outbox.findOne({ type: TYPE }).lean();
    expect(ev?.payload).toMatchObject({ id: ini.id, number: ini.number, attachmentIds: [later] });
    // A note alone is not a document.
    expect(
      (
        await api(fx.t.reem).patch(`/sustainability/initiatives/${ini.id}`, {
          notes: 'الدخول من البوابة الشمالية',
        })
      ).status,
    ).toBe(200);
    expect(await Notification.countDocuments({ type: TYPE })).toBe(3);
  });

  it("Operations' request page marks the file added after sending, with who added it and when; the files sent with the request are not marked", async () => {
    const fx = await opsSetup();
    const first = await upload(fx.t.reem, 'خطاب-الجهة.pdf');
    const ini = await initiative(fx, [first]);
    await rebuildJobs();
    const later = await upload(fx.t.reem, 'قائمة-المواد.pdf');
    expect(
      (await api(fx.t.reem).patch(`/sustainability/initiatives/${ini.id}`, { addAttachmentIds: [later] }))
        .status,
    ).toBe(200);
    const job = await api(fx.t.turki).get(`/ops/requests/sus_initiative/${ini.id}`);
    expect(job.status, JSON.stringify(job.body)).toBe(200);
    expect(job.body.source.attachmentIds).toEqual(expect.arrayContaining([first, later]));
    const marked = job.body.source.extra.newFiles as {
      attachmentId: string;
      name: string;
      byName: string;
      at: string;
    }[];
    expect(marked.map((f) => f.attachmentId)).toEqual([later]);
    expect(marked[0].name).toBe('قائمة-المواد.pdf');
    expect(marked[0].byName).toBeTruthy();
    expect(marked[0].at).toBeTruthy();
  });

  it('the visits block reads Operations without writing: Sustainability cannot change a visit; another department sees nothing', async () => {
    const fx = await opsSetup();
    const ini = await initiative(fx, []);
    await rebuildJobs();
    const visit = await api(fx.t.turki).post(`/ops/requests/sus_initiative/${ini.id}/visits`, {
      type: 'collect',
      scheduledStart: inHours(30),
      assigneeUserIds: [String(fx.u.fahad._id)],
      final: true,
    });
    expect(visit.status, JSON.stringify(visit.body)).toBe(201);
    const read = await api(fx.t.reem).get(`/ops/sources/sus_initiative/${ini.id}/visits`);
    expect(read.status, JSON.stringify(read.body)).toBe(200);
    expect(read.body.items.map((v: { _id: string }) => v._id)).toEqual([visit.body._id]);
    // Sustainability's manager may not edit or act on Operations' visit.
    expect([403, 404]).toContain(
      (await api(fx.t.reem).patch(`/ops/visits/${visit.body._id}`, { notes: 'x' })).status,
    );
    expect([403, 404]).toContain(
      (await api(fx.t.reem).post(`/ops/visits/${visit.body._id}/actions`, { action: 'cancel', reason: 'x' }))
        .status,
    );
    // A Sales representative with no right on the initiative: nothing.
    expect((await api(fx.t.sami).get(`/ops/sources/sus_initiative/${ini.id}/visits`)).status).toBe(404);
  });
});
