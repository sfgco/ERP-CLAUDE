import { describe, expect, it } from 'vitest';
import { DEFAULT_OPS_VISIT_PHOTO_FIELDS, opsVisitPhotoFieldsSchema } from '@eayni/shared';
import { upload } from '../../test/salesFixtures';
import { initiativeAtOps, opsApi as api, opsSetup, type OpsFx } from '../../test/opsFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { rebuildJobs } from './jobs.service';
import { OpsVisit } from './model';

/**
 * OR10 — photos [OPS §2.3, §2.4; DECISIONS §44 N11, Q43, Q44 (b), O7]: a visit's photos under its type's name in the
 * named fields of `ops.visitPhotoFields` (today's two, both optional, until the owner says which are required); the
 * desk adds a container's photos and nothing else; «بلا صورة»; a movement's photos belong to one container. Photos are
 * added, never replaced. Every name, place and weight here is invented.
 */
const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
const here = { lat: 24.71, lng: 46.67, accuracyM: 12 };
const CLOTHES = 'حاويات عيني للملابس';

async function collectVisit(fx: OpsFx) {
  const ini = await initiativeAtOps(fx);
  await rebuildJobs();
  const v = await api(fx.t.turki).post(`/ops/requests/sus_initiative/${ini.id}/visits`, {
    type: 'collect',
    scheduledStart: inHours(1),
    assigneeUserIds: [String(fx.u.fahad._id)],
    final: true,
  });
  expect(v.status, JSON.stringify(v.body)).toBe(201);
  return v.body as { _id: string };
}
const patchVisit = (token: string, id: string, body: Record<string, unknown>) =>
  api(token).patch(`/ops/visits/${id}`, body);
const act = (token: string, id: string, body: Record<string, unknown>) =>
  api(token).post(`/ops/visits/${id}/actions`, body);

describe("OR10 — the visit's photo fields [DECISIONS §44 N11, Q43]", () => {
  it("ships with today's two fields, both optional, under the type's name; a field the type does not have is refused; «بعد التنفيذ» waits for the start", async () => {
    const fx = await opsSetup();
    const v = await collectVisit(fx);
    const got = await api(fx.t.fahad).get(`/ops/visits/${v._id}`);
    expect(got.status).toBe(200);
    expect(got.body.photoTitleAr).toBe('صور الجمع');
    expect(got.body.photoFields).toEqual([
      { key: 'before', labelAr: 'قبل التنفيذ', required: false, attachmentIds: [] },
      { key: 'after', labelAr: 'بعد التنفيذ', required: false, attachmentIds: [] },
    ]);
    const a = await upload(fx.t.fahad, 'gate.jpg', 'image/jpeg');
    const added = await patchVisit(fx.t.fahad, v._id, { photos: [{ field: 'before', attachmentIds: [a] }] });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect(added.body.photoFields[0].attachmentIds).toEqual([a]);
    expect(added.body.photosBefore).toEqual([a]);
    const b = await upload(fx.t.fahad, 'roof.jpg', 'image/jpeg');
    expect(
      (await patchVisit(fx.t.fahad, v._id, { photos: [{ field: 'roof', attachmentIds: [b] }] })).status,
    ).toBe(400);
    expect(
      (await patchVisit(fx.t.fahad, v._id, { photos: [{ field: 'after', attachmentIds: [b] }] })).status,
    ).toBe(400);
    // Every visit type keeps today's two fields in the setting.
    expect(
      Object.values(DEFAULT_OPS_VISIT_PHOTO_FIELDS).every(
        (l) => l.map((f) => f.key).join() === 'before,after' && l.every((f) => !f.required),
      ),
    ).toBe(true);
    expect(
      opsVisitPhotoFieldsSchema.safeParse({
        ...DEFAULT_OPS_VISIT_PHOTO_FIELDS,
        collect: [{ key: 'site', labelAr: 'صورة الموقع', required: true }],
      }).success,
    ).toBe(false);
  });

  it('a field the owner marks required refuses finishing by its name until it has a photo; each photo keeps who added it and when', async () => {
    const fx = await opsSetup();
    await setSetting(
      'ops.visitPhotoFields',
      {
        ...DEFAULT_OPS_VISIT_PHOTO_FIELDS,
        collect: [
          ...DEFAULT_OPS_VISIT_PHOTO_FIELDS.collect,
          { key: 'site', labelAr: 'صورة الموقع', required: true },
        ],
      },
      SYSTEM_ACTOR,
    );
    const v = await collectVisit(fx);
    expect((await act(fx.t.fahad, v._id, { action: 'start', location: here })).status).toBe(200);
    const w = await api(fx.t.fahad).post(`/ops/visits/${v._id}/weights`, {
      receivedAt: today(),
      lines: [{ materialCode: 'clothes', weightKg: 120 }],
    });
    expect(w.status, JSON.stringify(w.body)).toBe(200);
    const refused = await act(fx.t.fahad, v._id, { action: 'finish', location: here });
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toContain('«صورة الموقع»');
    const p = await upload(fx.t.fahad, 'site.jpg', 'image/jpeg');
    const added = await patchVisit(fx.t.fahad, v._id, { photos: [{ field: 'site', attachmentIds: [p] }] });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect(added.body.photoFields.find((f: { key: string }) => f.key === 'site')).toMatchObject({
      labelAr: 'صورة الموقع',
      required: true,
      attachmentIds: [p],
    });
    const row = await OpsVisit.findById(v._id).lean();
    expect(row!.fieldPhotos).toHaveLength(1);
    expect(String(row!.fieldPhotos[0].by)).toBe(String(fx.u.fahad._id));
    expect(row!.fieldPhotos[0].at).toBeTruthy();
    const done = await act(fx.t.fahad, v._id, { action: 'finish', location: here });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
  });
});

describe("OR10 — a container's photos [DECISIONS §44 N11, Q44 (b), O7]", () => {
  it("the desk adds photos and nothing else; field staff may not; «بلا صورة» finds those without; a movement's photos belong to one container", async () => {
    const fx = await opsSetup();
    const add = (body: Record<string, unknown>) =>
      api(fx.t.khalid).post('/ops/containers', { typeLabel: CLOTHES, region: 'الرياض', ...body });
    const c1 = await add({});
    const c2 = await add({});
    expect(c1.status, JSON.stringify(c1.body)).toBe(201);
    const noPhoto = async () =>
      (await api(fx.t.turki).get('/ops/containers?noPhoto=true')).body.items.map(
        (c: { _id: string }) => c._id,
      );
    expect(await noPhoto()).toEqual(expect.arrayContaining([c1.body._id, c2.body._id]));
    const photo = await upload(fx.t.turki, 'container.jpg', 'image/jpeg');
    expect(
      (await api(fx.t.fahad).post(`/ops/containers/${c1.body._id}/photos`, { attachmentIds: [photo] }))
        .status,
    ).toBe(403);
    const ok = await api(fx.t.turki).post(`/ops/containers/${c1.body._id}/photos`, {
      attachmentIds: [photo],
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.photoIds).toEqual([photo]);
    expect(ok.body.can.photos).toBe(true);
    expect(await noPhoto()).not.toContain(c1.body._id);
    expect(await noPhoto()).toContain(c2.body._id);
    // The employee changes nothing else on a container.
    expect(
      (await api(fx.t.turki).patch(`/ops/containers/${c1.body._id}`, { conditionNote: 'جيدة' })).status,
    ).toBe(403);
    // A second photo is added beside the first, never in its place.
    const second = await upload(fx.t.khalid, 'container-2.jpg', 'image/jpeg');
    expect(
      (await api(fx.t.khalid).post(`/ops/containers/${c1.body._id}/photos`, { attachmentIds: [second] })).body
        .photoIds,
    ).toEqual([photo, second]);
    // The finding of §3.11: one movement's photos are never filed under the first of several containers.
    const m = await upload(fx.t.turki, 'move.jpg', 'image/jpeg');
    const moved = await api(fx.t.turki).post('/ops/containers/move', {
      kind: 'to_maintenance',
      containerIds: [c1.body._id, c2.body._id],
      reason: 'غطاء مكسور',
      photoIds: [m],
    });
    expect(moved.status).toBe(400);
  });
});
