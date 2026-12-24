import { describe, expect, it } from 'vitest';
import { RESULT_PHOTO_IMAGES_ONLY_AR, RESULT_PHOTO_REQUIRED_AR } from '@eayni/shared';
import { AuditLog } from '../../core/audit/model';
import { upload } from '../../test/salesFixtures';
import {
  opsApi as api,
  opsSetup,
  rentalAtOps,
  salesCustomer,
  scrapAtOps,
  type OpsFx,
} from '../../test/opsFixtures';
import { rebuildJobs } from '../ops/jobs.service';
import { ScrapAssessment, SalesRequest } from './requests.model';

/**
 * DECISIONS §52 و («قرار المالك») [SAL §5.4, §5.5, §5.6 ثالثاً, §5.7; OPS §2.2 steps 3–4, §2.4]: the result of an
 * assessment or an inspection on a Sales request is recorded with one photo at least — an uploaded image file — and the
 * server refuses it without one; the role checks stay as they were, and every recording is audited. Every name, place
 * and weight here is invented.
 */
const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const image = (fx: OpsFx, token: string, name = 'photo.jpg') =>
  upload(fx.t[token as keyof OpsFx['t']], name, 'image/jpeg');
const pdf = (fx: OpsFx, token: string, name = 'report.pdf') => upload(fx.t[token as keyof OpsFx['t']], name);
const move = (token: string, id: string, transition: string, payload: Record<string, unknown> = {}) =>
  api(token).post(`/sales/requests/${id}/transition`, { transition, payload });
const opsAct = (token: string, id: string, body: Record<string, unknown>) =>
  api(token).post(`/ops/requests/sales_request/${id}/actions`, body);
const refusedFor = (
  r: { status: number; body: { error?: { message?: string; details?: { path: string }[] } } },
  message: string,
) => {
  expect(r.status, JSON.stringify(r.body)).toBe(400);
  expect(r.body.error?.message).toBe(message);
  expect(r.body.error?.details?.[0]?.path).toBe('photoIds');
};

async function destructionAtOps(fx: OpsFx) {
  const cid = await salesCustomer(fx, 'شركة تجريبية للأرشفة', '0500000072');
  const r = await api(fx.t.sami).post('/sales/requests', {
    type: 'destruction',
    customerId: cid,
    details: {
      materialType: 'أرشيف ورقي',
      estimatedQuantityKg: 400,
      region: 'الرياض',
      address: 'مستودع تجريبي',
      visitCount: 1,
      materialCodes: ['none'],
    },
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  expect((await move(fx.t.sami, r.body._id, 'send_for_estimate')).status).toBe(200);
  return { id: r.body._id as string, number: r.body.number as string, customerId: cid };
}

describe("Sales — the photos of an assessment's or an inspection's result [DECISIONS §52 و]", () => {
  it('scrap «تسجيل تقييم»: refused without a photo and with a non-image file, recorded with one; roles and the audit unchanged', async () => {
    const fx = await opsSetup();
    const scrap = await scrapAtOps(fx);
    const path = `/sales/requests/${scrap.id}/assessments`;
    const body = { result: 'حديد نظيف قابل للبيع', estimatedWeightKg: 2800, categories: ['حديد'] };
    // Who may record it is unchanged: Customer Service does not reach the request, Operations' desk and Sales do.
    expect((await api(fx.t.arwa).post(path, { ...body, photoIds: [await image(fx, 'arwa')] })).status).toBe(
      403,
    );
    refusedFor(await api(fx.t.turki).post(path, { ...body, photoIds: [] }), RESULT_PHOTO_REQUIRED_AR);
    refusedFor(await api(fx.t.turki).post(path, body), RESULT_PHOTO_REQUIRED_AR);
    refusedFor(
      await api(fx.t.turki).post(path, { ...body, photoIds: [await pdf(fx, 'turki')] }),
      RESULT_PHOTO_IMAGES_ONLY_AR,
    );
    expect(await ScrapAssessment.countDocuments({ requestId: scrap.id })).toBe(0);
    const photo = await image(fx, 'turki');
    const ok = await api(fx.t.turki).post(path, { ...body, photoIds: [photo] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.photoIds).toEqual([photo]);
    expect(
      await AuditLog.exists({
        resource: 'sales.requests.assessments',
        resourceId: String(ok.body._id),
        action: 'create',
      }),
    ).toBeTruthy();
    // The Sales manager records one too, with his own photo.
    expect((await api(fx.t.saleh).post(path, { ...body, photoIds: [await image(fx, 'saleh')] })).status).toBe(
      201,
    );
  });

  it("scrap «تسجيل نتيجة التقييم» from Operations' request page and from Sales' page: a photo is required, the field says so", async () => {
    const fx = await opsSetup();
    const scrap = await scrapAtOps(fx);
    await rebuildJobs();
    expect(
      (
        await opsAct(fx.t.turki, scrap.id, {
          action: 'ops_schedule',
          values: { scheduledVisitAt: inHours(24) },
        })
      ).status,
    ).toBe(200);
    const page = await api(fx.t.turki).get(`/ops/requests/sales_request/${scrap.id}`);
    const descriptor = page.body.actions.find((a: { code: string }) => a.code === 'record_assessment');
    expect(descriptor.fields).toContainEqual({
      key: 'photoIds',
      kind: 'photos',
      labelAr: 'صور المعاينة',
      required: true,
    });
    // The field employee is not the desk; a Sales rep's own page refuses a step that is Operations'.
    expect(
      (
        await opsAct(fx.t.fahad, scrap.id, {
          action: 'record_assessment',
          values: { estimatedWeightKg: 2500, photoIds: [await image(fx, 'fahad')] },
        })
      ).status,
    ).toBe(403);
    refusedFor(
      await opsAct(fx.t.turki, scrap.id, {
        action: 'record_assessment',
        values: { estimatedWeightKg: 2500 },
      }),
      RESULT_PHOTO_REQUIRED_AR,
    );
    refusedFor(
      await move(fx.t.turki, scrap.id, 'record_assessment', {
        estimatedWeightKg: 2500,
        photoIds: [await pdf(fx, 'turki')],
      }),
      RESULT_PHOTO_IMAGES_ONLY_AR,
    );
    expect((await SalesRequest.findById(scrap.id).lean())!.state).toBe('ops_scheduled');
    const photo = await image(fx, 'turki');
    const ok = await opsAct(fx.t.turki, scrap.id, {
      action: 'record_assessment',
      values: { estimatedWeightKg: 2500, notes: 'حديد مختلط', photoIds: [photo] },
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const after = (await SalesRequest.findById(scrap.id).lean())!;
    expect(after.state).toBe('assessed');
    // The result's photos join the request's photos, claimed by the request; the step's log row names them.
    expect(after.photoIds.map(String)).toEqual([photo]);
    expect(
      await AuditLog.exists({
        resource: 'sales.requests',
        resourceId: scrap.id,
        action: 'transition',
        'meta.transition': 'record_assessment',
      }),
    ).toBeTruthy();
    const detail = await api(fx.t.sami).get(`/sales/requests/${scrap.id}`);
    expect(
      detail.body.history.find((h: { action: string }) => h.action === 'record_assessment').data.photoIds,
    ).toEqual([photo]);
  });

  it("destruction «تسجيل التقدير»: Operations' estimate needs a photo; Sales cannot record it", async () => {
    const fx = await opsSetup();
    const d = await destructionAtOps(fx);
    expect(
      (
        await move(fx.t.sami, d.id, 'estimate_done', {
          estimatedWeightKg: 380,
          photoIds: [await image(fx, 'sami')],
        })
      ).status,
    ).toBe(403);
    refusedFor(
      await move(fx.t.turki, d.id, 'estimate_done', { estimatedWeightKg: 380 }),
      RESULT_PHOTO_REQUIRED_AR,
    );
    refusedFor(
      await move(fx.t.turki, d.id, 'estimate_done', {
        estimatedWeightKg: 380,
        photoIds: [await pdf(fx, 'turki')],
      }),
      RESULT_PHOTO_IMAGES_ONLY_AR,
    );
    const photo = await image(fx, 'turki');
    const ok = await move(fx.t.turki, d.id, 'estimate_done', { estimatedWeightKg: 380, photoIds: [photo] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.state).toBe('quoting');
    expect(ok.body.photoIds).toEqual([photo]);
    expect(
      await AuditLog.exists({
        resource: 'sales.requests',
        resourceId: d.id,
        action: 'transition',
        'meta.transition': 'estimate_done',
      }),
    ).toBeTruthy();
  });

  it('an Operations «معاينة» visit records the result with its own photos — referenced, never copied; a visit with none does not count', async () => {
    const fx = await opsSetup();
    // Destruction: the desk cannot pass off a visit that has no photo yet.
    const d = await destructionAtOps(fx);
    await rebuildJobs();
    const look = (
      await api(fx.t.turki).post(`/ops/requests/sales_request/${d.id}/visits`, {
        type: 'inspect',
        scheduledStart: inHours(1),
        assigneeUserIds: [String(fx.u.fahad._id)],
      })
    ).body;
    expect(look.number).toMatch(/^VST-/);
    refusedFor(
      await opsAct(fx.t.turki, d.id, {
        action: 'estimate_done',
        values: { estimatedWeightKg: 380, opsVisitNumber: look.number },
      }),
      RESULT_PHOTO_REQUIRED_AR,
    );
    await api(fx.t.fahad).post(`/ops/visits/${look._id}/actions`, {
      action: 'start',
      location: { denied: true },
    });
    const photo = await image(fx, 'fahad', 'archive.jpg');
    await api(fx.t.fahad).patch(`/ops/visits/${look._id}`, {
      photosAfter: [photo],
      findings: { estimatedWeightKg: 380, result: 'صناديق أرشيف مغلقة' },
    });
    const fin = await api(fx.t.fahad).post(`/ops/visits/${look._id}/actions`, {
      action: 'finish',
      location: { denied: true },
    });
    expect(fin.body, JSON.stringify(fin.body)).toMatchObject({ stateAr: 'تمت', sourceNotice: '' });
    const dAfter = (await SalesRequest.findById(d.id).lean())!;
    expect(dAfter.state).toBe('quoting');
    expect(dAfter.photoIds.map(String)).toEqual([]); // the photo stays the visit's
    // Scrap: the assessment row the visit writes references the visit's photos.
    const scrap = await scrapAtOps(fx, d.customerId);
    await rebuildJobs();
    const inspect = (
      await api(fx.t.turki).post(`/ops/requests/sales_request/${scrap.id}/visits`, {
        type: 'inspect',
        scheduledStart: inHours(2),
        assigneeUserIds: [String(fx.u.fahad._id)],
      })
    ).body;
    await api(fx.t.fahad).post(`/ops/visits/${inspect._id}/actions`, {
      action: 'start',
      location: { denied: true },
    });
    const p2 = await image(fx, 'fahad', 'scrap.jpg');
    await api(fx.t.fahad).patch(`/ops/visits/${inspect._id}`, {
      photosBefore: [p2],
      findings: { estimatedWeightKg: 2800, result: 'حديد نظيف' },
    });
    expect(
      (
        await api(fx.t.fahad).post(`/ops/visits/${inspect._id}/actions`, {
          action: 'finish',
          location: { denied: true },
        })
      ).body.sourceNotice,
    ).toBe('');
    const row = (await ScrapAssessment.findOne({ requestId: scrap.id }).lean())!;
    expect(row.photoIds).toEqual([]);
    expect(row.visitPhotoIds.map(String)).toEqual([p2]);
    expect(row.result).toContain(inspect.number);
    expect((await SalesRequest.findById(scrap.id).lean())!.state).toBe('assessed');
  });

  it('rental inspection forms: an image at least; Arabic refusals; a department outside the request is refused first', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    const path = `/sales/requests/${rental.id}/inspections`;
    const form = { phase: 'before_delivery', containerCondition: 'سليمة' };
    expect((await api(fx.t.omar).post(path, { ...form, photoIds: [await image(fx, 'omar')] })).status).toBe(
      403,
    );
    refusedFor(await api(fx.t.turki).post(path, { ...form, photoIds: [] }), RESULT_PHOTO_REQUIRED_AR);
    refusedFor(
      await api(fx.t.turki).post(path, { ...form, photoIds: [await pdf(fx, 'turki')] }),
      RESULT_PHOTO_IMAGES_ONLY_AR,
    );
    const ok = await api(fx.t.turki).post(path, { ...form, photoIds: [await image(fx, 'turki')] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(
      await AuditLog.exists({
        resource: 'sales.requests.inspections',
        resourceId: String(ok.body._id),
        action: 'create',
      }),
    ).toBeTruthy();
  });

  it('asset return «نتيجة المعاينة» («مؤقت»): Sales records it with a photo, no price or weight; Operations does not reach it', async () => {
    const fx = await opsSetup();
    const cid = await salesCustomer(fx, 'جهة تجريبية للمناقصات', '0500000073');
    const r = await api(fx.t.sami).post('/sales/requests', {
      type: 'assetReturn',
      customerId: cid,
      details: { tenderSource: 'منصة تجريبية', assetType: 'أثاث مكتبي' },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const path = `/sales/requests/${r.body._id}/assessments`;
    const body = { result: 'أثاث بحالة جيدة في مستودع الجهة' };
    expect((await api(fx.t.turki).post(path, { ...body, photoIds: [await image(fx, 'turki')] })).status).toBe(
      404,
    );
    refusedFor(await api(fx.t.sami).post(path, body), RESULT_PHOTO_REQUIRED_AR);
    expect(
      (
        await api(fx.t.sami).post(path, {
          ...body,
          photoIds: [await image(fx, 'sami')],
          proposedPriceHalalas: 100,
        })
      ).status,
    ).toBe(400);
    const ok = await api(fx.t.sami).post(path, { ...body, photoIds: [await image(fx, 'sami')] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(
      await AuditLog.exists({ resource: 'sales.requests.assessments', resourceId: String(ok.body._id) }),
    ).toBeTruthy();
    const detail = await api(fx.t.saleh).get(`/sales/requests/${r.body._id}`);
    expect(detail.body.assessments).toHaveLength(1);
    expect(detail.body.state).toBe('under_study'); // the cooperation status is untouched
  });
});
