import { describe, expect, it } from 'vitest';
import { Notification } from '../../core/notifications/model';
import { CalendarEvent } from '../../core/calendar/model';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { SalesRequest } from '../sales/requests.model';
import { SalesContract } from '../sales/contracts.model';
import { ScrapAssessment } from '../sales/requests.model';
import { SusInitiative } from '../sustainability/model';
import { upload } from '../../test/salesFixtures';
import { initiativeAtOps, opsApi as api, opsSetup, rentalAtOps, scrapAtOps, transferToOps, type OpsFx } from '../../test/opsFixtures';
import { rebuildJobs } from './jobs.service';
import { migrateLegacyVisits, runVisitLateAlerts, runVisitReminders } from './visits.service';
import { OpsVisit } from './model';
import { WeightReceipt } from './weights/model';

const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
const newVisit = (fx: OpsFx, type: string, id: string, body: Record<string, unknown>, token = fx.t.turki) => api(token).post(`/ops/requests/${type}/${id}/visits`, body);
const act = (token: string, id: string, body: Record<string, unknown>) => api(token).post(`/ops/visits/${id}/actions`, body);
const here = { lat: 24.71, lng: 46.67, accuracyM: 12 };

describe('Operations O2 — field visits, the field screen, weights, scrap, calendar [OPS §2.2, §2.4, §3; DECISIONS §28 Q1, Q6, Q7, Q8, Q13, Q17]', () => {
  it('a visit schedules the request on its source, is the one calendar item, and is told to the people assigned', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    await rebuildJobs();
    // Only the desk creates visits; someone must be responsible; people from Operations only.
    expect((await newVisit(fx, 'sales_request', rental.id, { type: 'deliver', scheduledStart: inHours(26), assigneeUserIds: [String(fx.u.fahad._id)] }, fx.t.fahad)).status).toBe(403);
    expect((await newVisit(fx, 'sales_request', rental.id, { type: 'deliver', scheduledStart: inHours(26) })).status).toBe(400);
    expect((await newVisit(fx, 'sales_request', rental.id, { type: 'deliver', scheduledStart: inHours(26), assigneeUserIds: [String(fx.u.sami._id)] })).status).toBe(400);
    const v = await newVisit(fx, 'sales_request', rental.id, { type: 'deliver', scheduledStart: inHours(26), assigneeUserIds: [String(fx.u.fahad._id)], final: true });
    expect(v.status, JSON.stringify(v.body)).toBe(201);
    expect(v.body).toMatchObject({ number: expect.stringMatching(/^VST-\d{4}-\d{5}$/), typeAr: 'تسليم', stateAr: 'مجدولة', sourceNumber: rental.number, departmentAr: 'المبيعات', final: true });
    expect((await SalesRequest.findById(rental.id).lean())!.state).toBe('ops_scheduled');
    // The visit is the calendar item: Sales created no second event (plan §11 item 4).
    expect(await CalendarEvent.countDocuments({ 'link.id': rental.id })).toBe(0);
    const from = new Date(Date.now()).toISOString();
    const to = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const cal = await api(fx.t.fahad).get(`/calendar/events?from=${from}&to=${to}`);
    expect(JSON.stringify(cal.body)).toContain(v.body.number);
    // QA-c OPS-3 [OPS §3]: the assignee's item opens the visit; the Sales owner follows it on his calendar and opens his
    // request — never the visit page, which answers him 404.
    const item = (r: { body: { items: { _id: string; link?: { type: string; id: string } }[] } }) => r.body.items.find((i) => i._id === `visit-${v.body._id}`);
    expect(item(cal)?.link).toMatchObject({ type: 'ops_visit', id: v.body._id });
    const followed = await api(fx.t.sami).get(`/calendar/events?from=${from}&to=${to}`);
    expect(followed.status, JSON.stringify(followed.body)).toBe(200);
    expect(item(followed)?.link).toMatchObject({ type: 'sales_request', id: rental.id });
    expect((await api(fx.t.sami).get(`/ops/visits/${v.body._id}`)).status).toBe(404);
    expect((await api(fx.t.sami).get(`/sales/requests/${rental.id}`)).status).toBe(200);
    expect(await Notification.exists({ userId: fx.u.fahad._id, type: 'ops.visit.assigned' })).toBeTruthy();
    // «مهامي» lists it without a task row.
    const related = await api(fx.t.fahad).get('/tasks/related');
    expect(related.body.items.map((i: { number: string }) => i.number)).toContain(v.body.number);
    // Another field employee does not reach it.
    expect((await api(fx.t.yousef).get(`/ops/visits/${v.body._id}`)).status).toBe(404);
  });

  it('the field employee confirms, starts with the location, documents and finishes; the final visit completes the source; the referring side is told', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    await rebuildJobs();
    const v = (await newVisit(fx, 'sales_request', rental.id, { type: 'deliver', scheduledStart: inHours(1), assigneeUserIds: [String(fx.u.fahad._id)], final: true })).body;
    expect((await act(fx.t.fahad, v._id, { action: 'confirm' })).body.stateAr).toBe('تم تأكيدها');
    const started = await act(fx.t.fahad, v._id, { action: 'start', location: here });
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    expect(started.body).toMatchObject({ stateAr: 'قيد التنفيذ', startLocation: { lat: 24.71, lng: 46.67 } });
    expect((await SalesRequest.findById(rental.id).lean())!.state).toBe('ops_in_progress');
    // تسليم needs photos and a proof of receipt (Q17).
    expect((await act(fx.t.fahad, v._id, { action: 'finish', location: here })).status).toBe(400);
    const photo = await upload(fx.t.fahad, 'before.jpg', 'image/jpeg');
    expect((await api(fx.t.fahad).patch(`/ops/visits/${v._id}`, { photosBefore: [photo], notes: 'الموقع جاهز' })).status).toBe(200);
    const proof = await upload(fx.t.fahad, 'receipt.pdf');
    // Field staff may not postpone or cancel — the desk does.
    expect((await act(fx.t.fahad, v._id, { action: 'postpone', reason: 'x' })).status).toBe(403);
    const done = await act(fx.t.fahad, v._id, { action: 'finish', location: { denied: true }, proofAttachmentId: proof, recommendations: 'تثبيت الحاوية على أرض مستوية' });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body).toMatchObject({ stateAr: 'تمت', finishLocation: { denied: true }, sourceNotice: '' });
    expect((await SalesRequest.findById(rental.id).lean())!.state).toBe('ops_completed');
    // «تحديث نتيجة الزيارة وإشعار القسم صاحب الطلب».
    expect(await Notification.exists({ userId: fx.u.sami._id, type: 'ops.visit.completed' })).toBeTruthy();
    // QA-c OPS-3 [OPS §2.4]: the referring side's notice opens the request it follows; the desk's opens the visit.
    expect((await Notification.findOne({ userId: fx.u.sami._id, type: 'ops.visit.completed' }).lean())?.link).toBe(`/sales/requests/${rental.id}`);
    expect((await Notification.findOne({ userId: fx.u.turki._id, type: 'ops.visit.completed' }).lean())?.link).toBe(`/ops/visits/${v._id}`);
    expect(done.body.events.map((e: { type: string }) => e.type)).toEqual(['created', 'confirm', 'start', 'photos', 'notes', 'finish']);
  });

  it('not done needs a reason; the desk postpones (the source too), reschedules and cancels', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    await rebuildJobs();
    const v = (await newVisit(fx, 'sales_request', rental.id, { type: 'deliver', scheduledStart: inHours(5), assigneeUserIds: [String(fx.u.fahad._id)] })).body;
    expect((await act(fx.t.fahad, v._id, { action: 'not_done' })).status).toBe(400);
    expect((await act(fx.t.turki, v._id, { action: 'postpone' })).status).toBe(400);
    const p = await act(fx.t.turki, v._id, { action: 'postpone', reason: 'تعذر الوصول للموقع' });
    expect(p.body.stateAr).toBe('مؤجلة');
    expect((await SalesRequest.findById(rental.id).lean())!.state).toBe('ops_postponed');
    const r = await act(fx.t.turki, v._id, { action: 'reschedule', scheduledStart: inHours(48) });
    expect(r.body.stateAr).toBe('مجدولة');
    expect((await SalesRequest.findById(rental.id).lean())!.state).toBe('ops_scheduled');
    expect(await Notification.exists({ userId: fx.u.fahad._id, type: 'ops.visit.rescheduled' })).toBeTruthy();
    const nd = await act(fx.t.fahad, v._id, { action: 'not_done', reason: 'الجهة مغلقة' });
    expect(nd.body).toMatchObject({ stateAr: 'لم تتم', reason: 'الجهة مغلقة' });
    expect(await Notification.exists({ userId: fx.u.sami._id, type: 'ops.visit.not_done' })).toBeTruthy();
    expect((await Notification.findOne({ userId: fx.u.sami._id, type: 'ops.visit.not_done' }).lean())?.link).toBe(`/sales/requests/${rental.id}`);
    expect((await act(fx.t.turki, v._id, { action: 'cancel' })).status).toBe(400);
  });

  it('QA-e SUS-2 [OPS §2.4]: the visit log keeps the appointment as dates — «إنشاء» its start, «إعادة جدولة» the start before and after — never as text', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    await rebuildJobs();
    const v = (await newVisit(fx, 'sales_request', rental.id, { type: 'deliver', scheduledStart: inHours(5), assigneeUserIds: [String(fx.u.fahad._id)] })).body;
    expect((await act(fx.t.turki, v._id, { action: 'postpone', reason: 'تعذر الوصول للموقع' })).body.stateAr).toBe('مؤجلة');
    const later = inHours(48);
    const r = await act(fx.t.turki, v._id, { action: 'reschedule', scheduledStart: later, reason: 'طلب الجهة' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const row = (type: string) => r.body.events.find((e: { type: string }) => e.type === type);
    expect(row('created')).toMatchObject({ to: null, previousStart: null, scheduledStart: v.scheduledStart });
    expect(row('reschedule')).toMatchObject({ from: 'مؤجلة', to: 'مجدولة', note: 'طلب الجهة', previousStart: v.scheduledStart, scheduledStart: later });
    expect(JSON.stringify(r.body.events.map((e: { to: string | null; note: string }) => [e.to, e.note]))).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
  });

  it('QA-c OPS-3 [OPS §2.4, §3]: a Customer Service follower reads the visit on her calendar and in her notice opening the transfer, never the visit page', async () => {
    const fx = await opsSetup();
    const trf = await transferToOps(fx);
    await rebuildJobs();
    const v = await newVisit(fx, 'cs_transfer', trf.id, { type: 'collect', scheduledStart: inHours(5), assigneeUserIds: [String(fx.u.fahad._id)] });
    expect(v.status, JSON.stringify(v.body)).toBe(201);
    const from = new Date(Date.now()).toISOString();
    const to = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const cal = await api(fx.t.arwa).get(`/calendar/events?from=${from}&to=${to}`);
    expect(cal.status, JSON.stringify(cal.body)).toBe(200);
    const item = (cal.body.items as { _id: string; link?: { type: string; id: string } }[]).find((i) => i._id === `visit-${v.body._id}`);
    expect(item?.link).toMatchObject({ type: 'cs_transfer', id: trf.id });
    expect((await api(fx.t.arwa).get(`/ops/visits/${v.body._id}`)).status).toBe(404);
    expect((await api(fx.t.arwa).get(`/cs/transfers/${trf.id}`)).status).toBe(200);
    const nd = await act(fx.t.fahad, v.body._id, { action: 'not_done', reason: 'الجهة مغلقة' });
    expect(nd.status, JSON.stringify(nd.body)).toBe(200);
    expect((await Notification.findOne({ userId: fx.u.arwa._id, type: 'ops.visit.not_done' }).lean())?.link).toBe(`/cs/transfers/${trf.id}`);
    expect((await Notification.findOne({ userId: fx.u.turki._id, type: 'ops.visit.not_done' }).lean())?.link).toBe(`/ops/visits/${v.body._id}`);
  });

  it('scrap on visits [OPS §2.2]: inspection, Sales\' price, pickup with the actual weight in the one store and the receipt report', async () => {
    const fx = await opsSetup();
    const scrap = await scrapAtOps(fx);
    await rebuildJobs();
    const inspect = (await newVisit(fx, 'sales_request', scrap.id, { type: 'inspect', scheduledStart: inHours(1), assigneeUserIds: [String(fx.u.fahad._id)], final: true })).body;
    expect((await SalesRequest.findById(scrap.id).lean())!.state).toBe('ops_scheduled');
    await act(fx.t.fahad, inspect._id, { action: 'start', location: here });
    expect((await act(fx.t.fahad, inspect._id, { action: 'finish' })).status).toBe(400); // findings and a photo
    const photo = await upload(fx.t.fahad, 'scrap.jpg', 'image/jpeg');
    await api(fx.t.fahad).patch(`/ops/visits/${inspect._id}`, { photosAfter: [photo], findings: { materialType: 'حديد', estimatedWeightKg: 2800, result: 'حديد نظيف قابل للبيع' } });
    expect((await act(fx.t.fahad, inspect._id, { action: 'finish' })).body.stateAr).toBe('تمت');
    const s1 = (await SalesRequest.findById(scrap.id).lean())!;
    expect(s1.state).toBe('assessed');
    expect(s1.operations?.estimatedWeightKg).toBe(2800);
    expect((await api(fx.t.sami).post(`/sales/requests/${scrap.id}/transition`, { transition: 'agree_price', payload: { agreedPriceHalalas: 70_000_00, direction: 'sell' } })).status).toBe(200);
    const pickup = (await newVisit(fx, 'sales_request', scrap.id, { type: 'collect', scheduledStart: inHours(2), assigneeUserIds: [String(fx.u.fahad._id)], final: true })).body;
    expect((await SalesRequest.findById(scrap.id).lean())!.state).toBe('pickup_scheduled');
    await act(fx.t.fahad, pickup._id, { action: 'start' });
    const w = await api(fx.t.fahad).post(`/ops/visits/${pickup._id}/weights`, { receivedAt: today(), lines: [{ materialCode: 'clothes', weightKg: 2650 }], idempotencyKey: 'scrap-weights-0001' });
    expect(w.status, JSON.stringify(w.body)).toBe(200);
    // A resend after a dropped connection records once (Q7).
    await api(fx.t.fahad).post(`/ops/visits/${pickup._id}/weights`, { receivedAt: today(), lines: [{ materialCode: 'clothes', weightKg: 2650 }], idempotencyKey: 'scrap-weights-0001' });
    expect(await WeightReceipt.countDocuments({ visitId: pickup._id })).toBe(1);
    const report = await upload(fx.t.fahad, 'mahdar.pdf');
    const fin = await act(fx.t.fahad, pickup._id, { action: 'finish', receiptReportAttachmentId: report });
    expect(fin.body).toMatchObject({ stateAr: 'تمت', sourceNotice: '', totalKg: 2650 });
    const s2 = (await SalesRequest.findById(scrap.id).lean())!;
    expect(s2.state).toBe('collected');
    expect(s2.scrap?.actualWeightKg).toBe(2650);
    expect(await WeightReceipt.findOne({ visitId: pickup._id }).lean()).toMatchObject({ sourceType: 'sales_request', origin: 'ops_module', totalKg: 2650 });
  });

  it('an «معاينة» that is not the last visit still records the assessment and takes the source\'s assessment step; a refusal is the notice [OPS §2.2, SAL §5.6]', async () => {
    const fx = await opsSetup();
    const scrap = await scrapAtOps(fx);
    await rebuildJobs();
    const inspect = (await newVisit(fx, 'sales_request', scrap.id, { type: 'inspect', scheduledStart: inHours(1), assigneeUserIds: [String(fx.u.fahad._id)] })).body;
    expect(inspect.final).toBe(false);
    await act(fx.t.fahad, inspect._id, { action: 'start', location: here });
    const photo = await upload(fx.t.fahad, 'scrap.jpg', 'image/jpeg');
    await api(fx.t.fahad).patch(`/ops/visits/${inspect._id}`, { photosAfter: [photo], findings: { materialType: 'حديد', estimatedWeightKg: 2800, result: 'حديد نظيف قابل للبيع' } });
    expect((await api(fx.t.fahad).get(`/ops/visits/${inspect._id}`)).body.finishRuleAr).not.toBe(''); // while it can be finished
    const fin = await act(fx.t.fahad, inspect._id, { action: 'finish' });
    expect(fin.body).toMatchObject({ stateAr: 'تمت', sourceNotice: '', finishRuleAr: '' }); // «تمت»: no finishing requirement
    const s1 = (await SalesRequest.findById(scrap.id).lean())!;
    expect(s1.state).toBe('assessed');
    expect(s1.operations?.estimatedWeightKg).toBe(2800);
    expect(await ScrapAssessment.countDocuments({ requestId: scrap.id })).toBe(1);
    expect((await ScrapAssessment.findOne({ requestId: scrap.id }).lean())!.result).toContain(inspect.number);
    // A second inspection after the request left the assessment step: the source refuses the step, the visit says so.
    const again = (await newVisit(fx, 'sales_request', scrap.id, { type: 'inspect', scheduledStart: inHours(2), assigneeUserIds: [String(fx.u.fahad._id)] })).body;
    await act(fx.t.fahad, again._id, { action: 'start' });
    await api(fx.t.fahad).patch(`/ops/visits/${again._id}`, { photosAfter: [await upload(fx.t.fahad, 'scrap2.jpg', 'image/jpeg')], findings: { estimatedWeightKg: 2900, result: 'معاينة ثانية' } });
    const fin2 = await act(fx.t.fahad, again._id, { action: 'finish' });
    expect(fin2.body.stateAr).toBe('تمت');
    expect(fin2.body.sourceNotice).not.toBe('');
    expect((await SalesRequest.findById(scrap.id).lean())!.state).toBe('assessed');
    // A non-final visit of another type reports nothing to its source.
    const rental = await rentalAtOps(fx);
    await rebuildJobs();
    const look = (await newVisit(fx, 'sales_request', rental.id, { type: 'deliver', scheduledStart: inHours(3), assigneeUserIds: [String(fx.u.fahad._id)] })).body;
    await act(fx.t.fahad, look._id, { action: 'start' });
    await api(fx.t.fahad).patch(`/ops/visits/${look._id}`, { photosAfter: [await upload(fx.t.fahad, 'd.jpg', 'image/jpeg')] });
    const fin3 = await act(fx.t.fahad, look._id, { action: 'finish', proofAttachmentId: await upload(fx.t.fahad, 'proof.pdf') });
    expect(fin3.body).toMatchObject({ stateAr: 'تمت', sourceNotice: '' });
    expect((await SalesRequest.findById(rental.id).lean())!.state).toBe('ops_in_progress');
  });

  it('an initiative is completed on the weights its visit recorded — one row in the store, Sustainability sees it without re-entry', async () => {
    const fx = await opsSetup();
    const ini = await initiativeAtOps(fx);
    await rebuildJobs();
    const v = (await newVisit(fx, 'sus_initiative', ini.id, { type: 'collect', scheduledStart: inHours(1), assigneeUserIds: [String(fx.u.fahad._id)], final: true })).body;
    expect((await SusInitiative.findById(ini.id).lean())!).toMatchObject({ state: 'ops_scheduled' });
    await act(fx.t.fahad, v._id, { action: 'start', location: here });
    expect((await act(fx.t.fahad, v._id, { action: 'finish' })).status).toBe(400); // collect needs weights
    const photo = await upload(fx.t.fahad, 'bags.jpg', 'image/jpeg');
    expect((await api(fx.t.fahad).post(`/ops/visits/${v._id}/weights`, { receivedAt: today(), lines: [{ materialCode: 'clothes', weightKg: 340 }], photoAttachmentIds: [photo] })).status).toBe(200);
    const fin = await act(fx.t.fahad, v._id, { action: 'finish', location: here });
    expect(fin.body.sourceNotice).toBe('');
    const after = (await SusInitiative.findById(ini.id).lean())!;
    expect(after).toMatchObject({ state: 'done', receivedKg: 340 });
    expect(await WeightReceipt.countDocuments({ sourceId: ini.id })).toBe(1);
    // Sustainability reads it on its own record and report; its photo opens for Sustainability.
    const page = await api(fx.t.reem).get(`/sustainability/initiatives/${ini.id}`);
    expect(page.body.receipts).toHaveLength(1);
    expect((await api(fx.t.reem).get('/sustainability/receipts')).body.totalKg).toBe(340);
  });

  it('the one store: Sustainability\'s report counts its own sources; Operations sees every source; only the Operations manager corrects', async () => {
    const fx = await opsSetup();
    const scrap = await scrapAtOps(fx);
    await rebuildJobs();
    const v = (await newVisit(fx, 'sales_request', scrap.id, { type: 'collect', scheduledStart: inHours(1), assigneeUserIds: [String(fx.u.fahad._id)] })).body;
    await act(fx.t.fahad, v._id, { action: 'start' });
    await api(fx.t.fahad).post(`/ops/visits/${v._id}/weights`, { receivedAt: today(), lines: [{ materialCode: 'paper', weightKg: 500 }] });
    expect((await api(fx.t.reem).get('/sustainability/receipts')).body.total).toBe(0);
    const ops = await api(fx.t.turki).get('/ops/weights');
    expect(ops.body).toMatchObject({ total: 1, totalKg: 500, can: { add: true, correct: false } });
    const row = ops.body.items[0];
    expect((await api(fx.t.turki).post(`/ops/weights/${row._id}/correct`, { receivedAt: today(), lines: [{ materialCode: 'paper', weightKg: 450 }], reason: 'خطأ في الميزان' })).status).toBe(403);
    expect((await api(fx.t.khalid).post(`/ops/weights/${row._id}/correct`, { receivedAt: today(), lines: [{ materialCode: 'paper', weightKg: 450 }], reason: 'خطأ في الميزان' })).status).toBe(201);
    expect((await api(fx.t.turki).get('/ops/weights')).body.totalKg).toBe(450);
    expect(await WeightReceipt.countDocuments({})).toBe(2); // the corrected row stays
    // One materials list: the Operations manager edits it too.
    const m = await api(fx.t.khalid).get('/ops/materials');
    expect(m.body).toMatchObject({ canEdit: true });
    const items = m.body.items.map((x: { code: string; nameAr: string; active: boolean }) => ({ code: x.code, nameAr: x.nameAr, active: x.active }));
    expect((await api(fx.t.turki).put('/ops/materials', { items })).status).toBe(403);
    expect((await api(fx.t.khalid).put('/ops/materials', { items: [...items, { code: 'iron', nameAr: 'حديد', active: true }] })).status).toBe(200);
  });

  it('periodic contracts (Q13): a visit for a planned date marks it «تم» when finished', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    await rebuildJobs();
    const c = await SalesContract.create({ number: 'CNT-2026-09001', customerId: rental.customerId, requestId: rental.id, ownerUserId: fx.u.sami._id, departmentId: fx.dept.sales._id, startDate: new Date(), endDate: new Date(Date.now() + 365 * 86_400_000), schedule: [{ plannedAt: new Date(), kind: 'pickup', status: 'planned' }] });
    const entryId = String(c.schedule[0]._id);
    const sch = await api(fx.t.turki).get(`/ops/requests/sales_request/${rental.id}/schedule`);
    expect(sch.body.contracts[0].schedule[0]).toMatchObject({ entryId, status: 'planned', hasVisit: false });
    const v = (await newVisit(fx, 'sales_request', rental.id, { type: 'collect', scheduledStart: inHours(1), assigneeUserIds: [String(fx.u.fahad._id)], contractId: String(c._id), scheduleEntryId: entryId })).body;
    expect((await newVisit(fx, 'sales_request', rental.id, { type: 'collect', scheduledStart: inHours(2), assigneeUserIds: [String(fx.u.fahad._id)], contractId: String(c._id), scheduleEntryId: entryId })).status).toBe(409);
    await act(fx.t.fahad, v._id, { action: 'start' });
    await api(fx.t.fahad).post(`/ops/visits/${v._id}/weights`, { receivedAt: today(), lines: [{ materialCode: 'paper', weightKg: 120 }] });
    await act(fx.t.fahad, v._id, { action: 'finish' });
    const entry = (await SalesContract.findById(c._id).lean())!.schedule[0] as unknown as { status: string; note: string };
    expect(entry.status).toBe('done');
    expect(entry.note).toContain(v.number);
  });

  it('the takeover: appointments set by the thin stages become one visit each; the Sales event is not shown twice; idempotent', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    // The old path: scheduled on the Sales page, which wrote a calendar event.
    expect((await api(fx.t.turki).post(`/sales/requests/${rental.id}/transition`, { transition: 'ops_schedule', payload: { scheduledVisitAt: inHours(30) } })).status).toBe(200);
    expect(await CalendarEvent.countDocuments({ 'link.id': rental.id, deletedAt: null })).toBe(1);
    await rebuildJobs();
    expect((await migrateLegacyVisits()).created).toBe(1);
    expect((await migrateLegacyVisits()).created).toBe(0);
    expect(await OpsVisit.findOne({ sourceId: rental.id }).lean()).toMatchObject({ state: 'scheduled', migratedFrom: { calendarEventId: expect.anything() } });
    expect(await CalendarEvent.countDocuments({ 'link.id': rental.id, deletedAt: null })).toBe(0);
  });

  it('reminders once per offset; late only when the grace is set (Q10); the field screen lists today\'s visits', async () => {
    const fx = await opsSetup();
    const rental = await rentalAtOps(fx);
    await rebuildJobs();
    const soon = (await newVisit(fx, 'sales_request', rental.id, { type: 'deliver', scheduledStart: new Date(Date.now() + 30 * 60_000).toISOString(), assigneeUserIds: [String(fx.u.fahad._id)] })).body;
    expect((await runVisitReminders()).sent).toBe(1);
    expect((await runVisitReminders()).sent).toBe(0);
    expect(await Notification.exists({ userId: fx.u.fahad._id, type: 'ops.visit.reminder' })).toBeTruthy();
    const later = new Date(Date.now() + 3 * 86_400_000);
    expect((await runVisitLateAlerts(later)).notified).toBe(0); // empty rule
    await setSetting('ops.lateGraceHours', 0, SYSTEM_ACTOR);
    expect((await runVisitLateAlerts(later)).notified).toBe(1);
    expect((await runVisitLateAlerts(later)).notified).toBe(0);
    // The field screen of the visit's own Riyadh day: 30 minutes from now is tomorrow after 23:30 Riyadh.
    const visitDay = new Date(new Date(soon.scheduledStart).getTime() + 3 * 3600_000).toISOString().slice(0, 10);
    const day = await api(fx.t.fahad).get(`/ops/visits/day?day=${visitDay}`);
    expect(day.body.items.map((i: { number: string }) => i.number)).toContain(soon.number);
  });
});
