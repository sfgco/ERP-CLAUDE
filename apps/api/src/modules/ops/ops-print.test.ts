import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AuditLog } from '../../core/audit/model';
import { loginAs, makeUser } from '../../test/helpers';
import {
  initiativeAtOps,
  opsApi as api,
  opsSetup,
  rentalAtOps,
  scrapAtOps,
  type OpsFx,
} from '../../test/opsFixtures';
import { upload } from '../../test/salesFixtures';
import { rebuildJobs } from './jobs.service';
import { OpsVisit } from './model';
import { VISIT_EVENT_AR } from './print';

/**
 * «تنزيل PDF» for Operations' monthly report [OPS §5, §6; DECISIONS §43 Q10, §52 ط]: the same blocks as its Excel
 * file, for its readers — Operations' manager and the executive — and nobody else (field staff, other departments,
 * Finance), as on the report's page; the live month says it is the live draft. Invented data only.
 */
const riyadhDay = (d = new Date()) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
const period = () => riyadhDay().slice(0, 7);

describe('«التقرير الشهري — التشغيل» as a PDF [OPS §6; DECISIONS §52 ط]', () => {
  it('the manager and the executive print the live month; others are refused; a bad period is 404', async () => {
    const fx = await opsSetup();
    for (const who of ['khalid', 'ceo'] as const) {
      const res = await api(fx.t[who]).get(`/print/ops.monthly/${period()}`);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain('التقرير الشهري — التشغيل');
      expect(res.text).toContain('مسودة حية');
      expect(res.text).toContain('<table class="grid">');
    }
    for (const who of ['turki', 'fahad', 'reem', 'shahad'] as const)
      expect((await api(fx.t[who]).get(`/print/ops.monthly/${period()}`)).status, who).toBe(403);
    expect((await api(fx.t.khalid).get('/print/ops.monthly/2026-13')).status).toBe(404);
    expect((await api(fx.t.khalid).get('/print/ops.monthly-issued/000000000000000000000000')).status).toBe(
      404,
    );
  });
});

/**
 * «تقرير الزيارة» and a scrap visit's «محضر الاستلام» as a PDF [OPS §2.2, §2.4; DECISIONS §28 O2, §52 و, §52 ط]: read
 * through the visit page's own read (`getVisit`), so it opens for exactly the readers of `/ops/visits/:id` — the
 * Operations desk and manager, the executive, the visit's people (its assignees, its team) — and answers everyone else
 * the page's own refusal. Invented data only; the price agreed with Sales is never on the visit page, nor on its print.
 */
const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const here = { lat: 24.71, lng: 46.67, accuracyM: 12 };
const newVisit = (fx: OpsFx, type: string, id: string, body: Record<string, unknown>, token = fx.t.turki) =>
  api(token).post(`/ops/requests/${type}/${id}/visits`, body);
const act = (token: string, id: string, body: Record<string, unknown>) =>
  api(token).post(`/ops/visits/${id}/actions`, body);
const printVisit = (token: string, id: string) => api(token).get(`/print/ops.visit/${id}`);
/** One section of a printed page, from its title to its end. */
const section = (html: string, title: string): string => {
  const at = html.indexOf(`<h3>${title}</h3>`);
  return at < 0 ? '' : html.slice(at, html.indexOf('</section>', at));
};

describe('«تقرير الزيارة» as a PDF [OPS §2.4; DECISIONS §52 ط]', () => {
  it('the readers of the visit print it as the page reads it; whoever the page refuses is refused alike; audited, escaped', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    await rebuildJobs();
    const made = await newVisit(fx, 'sales_request', rental.id, {
      type: 'deliver',
      scheduledStart: inHours(26),
      assigneeUserIds: [String(fx.u.fahad._id)],
      notes: 'ملاحظة تجريبية <script>alert(1)</script>',
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const v = made.body;
    for (const who of ['khalid', 'turki', 'fahad', 'ceo'] as const) {
      expect((await api(fx.t[who]).get(`/ops/visits/${v._id}`)).status, who).toBe(200);
      const res = await printVisit(fx.t[who], v._id);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.text).toContain('dir="rtl"');
      expect(res.text).toContain('تقرير الزيارة');
      expect(res.text).toContain(v.number);
      expect(res.text).toContain(rental.number);
      // The request's kind as «فتح الطلب» shows it, for those who may open the request; its number for every reader.
      if (who === 'fahad') expect(res.text).not.toContain('طلب خدمة من المبيعات');
      else expect(res.text).toContain('طلب خدمة من المبيعات');
      expect(res.text).toContain('تسليم');
      expect(res.text).toContain('مجدولة');
      expect(res.text).toContain('fahad'); // the assignee
      expect(res.text).toContain('إنشاء الزيارة'); // the log
      // Not «تمت»: a ribbon with its state.
      expect(res.text).toContain('class="ribbon"');
      expect(res.text).toContain('الزيارة مجدولة — ليس تقريراً نهائياً');
      // Signature lines by role, never a person.
      for (const role of ['الموظف الميداني', 'مندوب الجهة', 'مكتب التشغيل']) expect(res.text).toContain(role);
      // Values are escaped (review E10); the page runs no script.
      expect(res.text).not.toContain('<script>');
      expect(res.text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      // Not a scrap receipt.
      expect(res.text).not.toContain('محضر الاستلام');
    }
    // The request's service only for those who open the request from the page («فتح الطلب»).
    expect((await printVisit(fx.t.khalid, v._id)).text).toContain('نوع الخدمة');
    expect((await printVisit(fx.t.fahad, v._id)).text).not.toContain('نوع الخدمة');
    // Whoever the visit page refuses — another field employee, Sales, Customer Service, Finance, Sustainability — is
    // refused the print with the page's own status, and nothing of the visit is shown.
    for (const who of ['yousef', 'sami', 'saleh', 'arwa', 'shahad', 'reem'] as const) {
      const page = await api(fx.t[who]).get(`/ops/visits/${v._id}`);
      expect(page.status, who).toBe(404);
      const res = await printVisit(fx.t[who], v._id);
      expect(res.status, who).toBe(page.status);
      expect(res.text).toContain('تعذّر فتح المستند');
      expect(res.text).not.toContain(v.number);
    }
    expect((await printVisit(fx.t.khalid, 'not-a-visit')).status).toBe(404);
    expect((await printVisit(fx.t.khalid, '000000000000000000000000')).status).toBe(404);
    // One «download» entry per print, none for a refusal.
    const audits = await AuditLog.find({
      action: 'download',
      resource: 'ops.visits',
      resourceId: v._id,
    }).lean();
    expect(audits).toHaveLength(6);
    expect(audits.every((a) => !a.sensitive && (a.meta as { print?: string })?.print === 'ops.visit')).toBe(
      true,
    );
  });

  it('a team visit opens for the team’s members; a visit that did not take place says why under its ribbon', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    await rebuildJobs();
    const team = await api(fx.t.khalid).post('/ops/teams', {
      nameAr: 'فريق تجريبي للتسليم',
      leaderUserId: String(fx.u.fahad._id),
      memberUserIds: [String(fx.u.yousef._id)],
    });
    expect(team.status, JSON.stringify(team.body)).toBe(201);
    const teamId = team.body.items.find((x: { nameAr: string }) => x.nameAr === 'فريق تجريبي للتسليم')._id;
    const made = await newVisit(fx, 'sales_request', rental.id, {
      type: 'deliver',
      scheduledStart: inHours(5),
      teamId,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const v = made.body;
    const nd = await act(fx.t.yousef, v._id, { action: 'not_done', reason: 'الموقع مغلق وقت الزيارة' });
    expect(nd.status, JSON.stringify(nd.body)).toBe(200);
    for (const who of ['yousef', 'fahad'] as const) {
      expect((await api(fx.t[who]).get(`/ops/visits/${v._id}`)).status, who).toBe(200);
      const res = await printVisit(fx.t[who], v._id);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain('فريق تجريبي للتسليم');
      expect(res.text).toContain('الزيارة لم تتم — ليس تقريراً نهائياً');
      expect(res.text).toContain('سبب عدم التنفيذ');
      expect(res.text).toContain('الموقع مغلق وقت الزيارة');
    }
    // A field employee outside the team is refused as on the page.
    const outsider = await makeUser('ops-print-outsider@eayni.local', [{ role: 'employee' }], {
      departmentId: fx.dept.ops._id,
    });
    const token = await loginAs(outsider.email);
    expect((await api(token).get(`/ops/visits/${v._id}`)).status).toBe(404);
    expect((await printVisit(token, v._id)).status).toBe(404);
  });

  it('a postponed visit prints «سبب التأجيل», a cancelled one «سبب الإلغاء», each under its ribbon', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    await rebuildJobs();
    const v = (
      await newVisit(fx, 'sales_request', rental.id, {
        type: 'deliver',
        scheduledStart: inHours(5),
        assigneeUserIds: [String(fx.u.fahad._id)],
      })
    ).body;
    const p = await act(fx.t.turki, v._id, { action: 'postpone', reason: 'تعذر الوصول للموقع' });
    expect(p.body.stateAr, JSON.stringify(p.body)).toBe('مؤجلة');
    const postponed = await printVisit(fx.t.khalid, v._id);
    expect(postponed.status, postponed.text).toBe(200);
    expect(postponed.text).toContain('الزيارة مؤجلة — ليس تقريراً نهائياً');
    expect(postponed.text).toContain('<th>سبب التأجيل</th><td>تعذر الوصول للموقع</td>');
    expect(postponed.text).toContain('<td>تأجيل</td>'); // the log's row
    const c = await act(fx.t.turki, v._id, { action: 'cancel', reason: 'ألغت الجهة الموعد' });
    expect(c.body.stateAr, JSON.stringify(c.body)).toBe('ملغاة');
    const cancelled = await printVisit(fx.t.fahad, v._id);
    expect(cancelled.status, cancelled.text).toBe(200);
    expect(cancelled.text).toContain('الزيارة ملغاة — ليس تقريراً نهائياً');
    expect(cancelled.text).toContain('<th>سبب الإلغاء</th><td>ألغت الجهة الموعد</td>');
    expect(cancelled.text).not.toContain('سبب التأجيل');
    expect(cancelled.text).toContain('<td>إلغاء</td>'); // the log's row
  });

  it('a delivery prints its vehicle, its photos as counts and «إثبات الاستلام»; done, so no ribbon', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    await rebuildJobs();
    const v = (
      await newVisit(fx, 'sales_request', rental.id, {
        type: 'deliver',
        scheduledStart: inHours(1),
        assigneeUserIds: [String(fx.u.fahad._id)],
        final: true,
      })
    ).body;
    const vehicle = await api(fx.t.khalid).post('/ops/vehicles', {
      plate: 'تجريبي-٧٠٧',
      typeLabel: 'شاحنة تجريبية صغيرة',
    });
    expect(vehicle.status, JSON.stringify(vehicle.body)).toBe(201);
    const booked = await api(fx.t.turki).post('/ops/vehicles/bookings', {
      vehicleId: vehicle.body._id,
      from: inHours(0.5),
      to: inHours(3),
      visitId: v._id,
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    expect((await act(fx.t.fahad, v._id, { action: 'start', location: here })).status).toBe(200);
    const photo = await upload(fx.t.fahad, 'before.jpg', 'image/jpeg');
    expect((await api(fx.t.fahad).patch(`/ops/visits/${v._id}`, { photosBefore: [photo] })).status).toBe(200);
    const proof = await upload(fx.t.fahad, 'receipt.pdf');
    const done = await act(fx.t.fahad, v._id, {
      action: 'finish',
      location: { denied: true },
      proofAttachmentId: proof,
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.stateAr).toBe('تمت');
    for (const who of ['khalid', 'fahad'] as const) {
      const res = await printVisit(fx.t[who], v._id);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain('<th>المركبة</th><td>تجريبي-٧٠٧ — شاحنة تجريبية صغيرة</td>');
      expect(res.text).toContain('<h3>صور التسليم</h3>');
      expect(res.text).toContain('قبل التنفيذ — عدد الصور: 1');
      expect(res.text).toContain('إثبات الاستلام — مرفق في سجل الزيارة');
      expect(res.text).toContain('<th>الموقع عند البدء</th><td>24.71, 46.67</td>');
      expect(res.text).toContain('<th>الموقع عند الإنهاء</th><td>لم يُسمح بتحديد الموقع</td>');
      expect(res.text).not.toContain('class="ribbon"');
      expect(res.text).not.toContain('محضر الاستلام');
    }
  });

  it('a visit that is not scrap prints its weights under «نوع المواد المستلمة ووزنها» with the total, never «محضر الاستلام»', async () => {
    const fx = await opsSetup();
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
    await act(fx.t.fahad, v._id, { action: 'start', location: here });
    const photo = await upload(fx.t.fahad, 'bags.jpg', 'image/jpeg');
    const w = await api(fx.t.fahad).post(`/ops/visits/${v._id}/weights`, {
      receivedAt: riyadhDay(),
      lines: [{ materialCode: 'clothes', weightKg: 340 }],
      photoAttachmentIds: [photo],
    });
    expect(w.status, JSON.stringify(w.body)).toBe(200);
    const receiptNumber = String(w.body.receipts[0].number);
    expect((await act(fx.t.fahad, v._id, { action: 'finish', location: here })).body.stateAr).toBe('تمت');
    for (const who of ['khalid', 'fahad'] as const) {
      const res = await printVisit(fx.t[who], v._id);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain('<h1>تقرير الزيارة</h1>');
      const weights = section(res.text, 'نوع المواد المستلمة ووزنها');
      expect(weights).toContain(receiptNumber);
      expect(weights).toContain('340 كجم');
      expect(weights).toContain(
        '<tr class="total"><td>الإجمالي</td><td></td><td></td><td>340 كجم</td><td></td></tr>',
      );
      expect(res.text).not.toContain('محضر الاستلام');
      expect(res.text).not.toContain('سجلات أوزان صُحّحت');
    }
  });

  it('the log’s labels are the visit page’s own words (`ops.visits.event` of the Arabic locale)', () => {
    const web = JSON.parse(
      readFileSync(
        fileURLToPath(new URL('../../../../web/src/locales/ar/common.json', import.meta.url)),
        'utf8',
      ),
    ) as { ops: { visits: { event: Record<string, string> } } };
    expect(VISIT_EVENT_AR).toEqual(web.ops.visits.event);
  });
});

describe('a scrap visit’s «محضر الاستلام» [OPS §2.2; DECISIONS §28 O2, §52 ط]', () => {
  it('only the pickup with its actual weight carries the receipt; the inspection does not; the agreed price never prints', async () => {
    const fx = await opsSetup();
    const scrap = await scrapAtOps(fx);
    await rebuildJobs();
    const inspect = (
      await newVisit(fx, 'sales_request', scrap.id, {
        type: 'inspect',
        scheduledStart: inHours(1),
        assigneeUserIds: [String(fx.u.fahad._id)],
        final: true,
      })
    ).body;
    await act(fx.t.fahad, inspect._id, { action: 'start', location: here });
    const photo = await upload(fx.t.fahad, 'scrap.jpg', 'image/jpeg');
    await api(fx.t.fahad).patch(`/ops/visits/${inspect._id}`, {
      photosAfter: [photo],
      findings: { materialType: 'حديد', estimatedWeightKg: 2800, result: 'حديد نظيف قابل للبيع' },
    });
    const running = await printVisit(fx.t.khalid, inspect._id);
    expect(running.status, running.text).toBe(200);
    expect(running.text).toContain('الزيارة قيد التنفيذ — ليس تقريراً نهائياً');
    expect((await act(fx.t.fahad, inspect._id, { action: 'finish' })).body.stateAr).toBe('تمت');
    const assessed = await printVisit(fx.t.khalid, inspect._id);
    expect(assessed.status, assessed.text).toBe(200);
    expect(assessed.text).not.toContain('class="ribbon"'); // «تمت»: final
    expect(assessed.text).toContain('معاينة');
    expect(assessed.text).toContain('حديد نظيف قابل للبيع');
    expect(assessed.text).toContain('2,800 كجم');
    expect(assessed.text).toContain('صور المعاينة');
    expect(assessed.text).toContain('بعد التنفيذ — عدد الصور: 1');
    expect(assessed.text).toContain('السكراب');
    expect(assessed.text).not.toContain('محضر الاستلام');
    expect(assessed.text).toContain('<h1>تقرير الزيارة</h1>');

    // Sales agrees the price on its request; the visit page never shows it.
    expect(
      (
        await api(fx.t.sami).post(`/sales/requests/${scrap.id}/transition`, {
          transition: 'agree_price',
          payload: { agreedPriceHalalas: 70_000_00, direction: 'sell' },
        })
      ).status,
    ).toBe(200);
    const pickup = (
      await newVisit(fx, 'sales_request', scrap.id, {
        type: 'collect',
        scheduledStart: inHours(2),
        assigneeUserIds: [String(fx.u.fahad._id)],
        final: true,
      })
    ).body;
    await act(fx.t.fahad, pickup._id, { action: 'start' });
    const before = await printVisit(fx.t.fahad, pickup._id);
    expect(before.text).not.toContain('محضر الاستلام'); // no receipt yet
    const w = await api(fx.t.fahad).post(`/ops/visits/${pickup._id}/weights`, {
      receivedAt: riyadhDay(),
      lines: [{ materialCode: 'clothes', weightKg: 2650 }],
      idempotencyKey: 'print-scrap-weights-0001',
    });
    expect(w.status, JSON.stringify(w.body)).toBe(200);
    const receiptNumber = String(w.body.receipts[0].number);
    const report = await upload(fx.t.fahad, 'mahdar.pdf');
    const fin = await act(fx.t.fahad, pickup._id, { action: 'finish', receiptReportAttachmentId: report });
    expect(fin.body).toMatchObject({ stateAr: 'تمت', totalKg: 2650 });
    for (const who of ['khalid', 'turki', 'fahad', 'ceo'] as const) {
      const res = await printVisit(fx.t[who], pickup._id);
      expect(res.status, `${who}: ${res.text}`).toBe(200);
      expect(res.text).toContain('<h1>تقرير الزيارة ومحضر الاستلام</h1>');
      expect(res.text).toContain('<h3>محضر الاستلام</h3>');
      expect(res.text).toContain(receiptNumber);
      expect(res.text).toContain('2,650 كجم');
      expect(res.text).toContain('مرفق في سجل الزيارة');
      expect(res.text).toContain(scrap.number);
      expect(res.text).not.toContain('class="ribbon"');
      for (const role of ['المستلم — الموظف الميداني', 'المسلِّم — مندوب الجهة', 'مكتب التشغيل'])
        expect(res.text).toContain(role);
      // Nothing the visit page hides: the price agreed with Sales, in any form.
      expect(res.text).not.toContain('70,000');
      expect(res.text).not.toContain('السعر');
    }
    expect((await printVisit(fx.t.fahad, pickup._id)).text).not.toContain('نوع الخدمة');
    expect((await printVisit(fx.t.yousef, pickup._id)).status).toBe(404);
    expect((await printVisit(fx.t.sami, pickup._id)).status).toBe(404);

    // The manager corrects the weight: the receipt to sign lists the current row only and adds up to its total; the
    // corrected row follows in its own list, marked «صُحّح», as the page still shows it.
    const corrected = await api(fx.t.khalid).post(`/ops/weights/${w.body.receipts[0]._id}/correct`, {
      receivedAt: riyadhDay(),
      lines: [{ materialCode: 'clothes', weightKg: 2600 }],
      reason: 'خطأ في الميزان',
    });
    expect(corrected.status, JSON.stringify(corrected.body)).toBe(201);
    const after = (await api(fx.t.khalid).get(`/ops/visits/${pickup._id}`)).body;
    expect(after.totalKg).toBe(2600);
    const currentNumber = String(after.receipts.find((r: { corrected: boolean }) => !r.corrected).number);
    const res = await printVisit(fx.t.khalid, pickup._id);
    expect(res.status, res.text).toBe(200);
    const receiptPart = section(res.text, 'محضر الاستلام');
    expect(receiptPart).toContain(currentNumber);
    expect(receiptPart).toContain('2,600 كجم');
    expect(receiptPart).not.toContain(receiptNumber);
    expect(receiptPart).not.toContain('2,650');
    expect(receiptPart).not.toContain('صُحّح');
    const correctedPart = section(res.text, 'سجلات أوزان صُحّحت (لا تدخل في الإجمالي)');
    expect(correctedPart).toContain(receiptNumber);
    expect(correctedPart).toContain('2,650 كجم');
    expect(correctedPart).toContain('صُحّح');
  });

  it('a scrap visit with only its receipt report (no weights) still carries «محضر الاستلام», with no weights table', async () => {
    const fx = await opsSetup();
    const scrap = await scrapAtOps(fx);
    await rebuildJobs();
    const pickup = (
      await newVisit(fx, 'sales_request', scrap.id, {
        type: 'collect',
        scheduledStart: inHours(2),
        assigneeUserIds: [String(fx.u.fahad._id)],
      })
    ).body;
    await act(fx.t.fahad, pickup._id, { action: 'start' });
    // Only finishing records the report, and a collection does not finish without weights: the record is set here as a
    // report kept on a visit with no weights (an older record, or a weight not yet entered) would be.
    const report = await upload(fx.t.fahad, 'mahdar.pdf');
    await OpsVisit.updateOne({ _id: pickup._id }, { $set: { receiptReportAttachmentId: report } });
    const res = await printVisit(fx.t.fahad, pickup._id);
    expect(res.status, res.text).toBe(200);
    expect(res.text).toContain('<h1>تقرير الزيارة ومحضر الاستلام</h1>');
    const receiptPart = section(res.text, 'محضر الاستلام');
    expect(receiptPart).toContain('محضر الاستلام والتسليم الموقَّع');
    expect(receiptPart).toContain('مرفق في سجل الزيارة');
    expect(receiptPart).toContain(scrap.number);
    expect(receiptPart).not.toContain('الوزن الفعلي الإجمالي');
    expect(receiptPart).not.toContain('<table class="grid">');
    expect(res.text).not.toContain('سجلات أوزان صُحّحت');
    expect(res.text).toContain('الزيارة قيد التنفيذ — ليس تقريراً نهائياً');
  });
});
