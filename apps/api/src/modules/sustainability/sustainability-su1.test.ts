import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { upload } from '../../test/salesFixtures';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Notification } from '../../core/notifications/model';
import { AuditLog } from '../../core/audit/model';
import { Outbox as OutboxEvent } from '../../core/outbox/model';
import { StageLog } from '../../core/workflow/model';
import { Party } from '../../core/parties/model';
import { Lead } from '../crm/model';
import { SusEvent, SusInitiative } from './model';
import { WeightReceipt as SusReceipt } from '../ops/weights/model'; // the store is Operations' since O2 (DECISIONS §28 Q8)

const app = () => testApp();
const api = (token: string) => ({
  get: (path: string) => request(app()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body?: object) => request(app()).post(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  patch: (path: string, body?: object) => request(app()).patch(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  put: (path: string, body?: object) => request(app()).put(`/api/v1${path}`).set(auth(token)).send(body ?? {}),
  del: (path: string) => request(app()).delete(`/api/v1${path}`).set(auth(token)),
});

/**
 * Fixtures: Sustainability (manager reem, staff sara and dana), Operations (manager majed, field staff turki), Sales
 * (manager saleh), an executive, a Finance manager and a member of HR. Names of entities are invented.
 */
async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const sus = await makeDepartment('sustainability', 'التنمية المستدامة والشراكات');
  const ops = await makeDepartment('ops', 'التشغيل');
  const sales = await makeDepartment('sales', 'المبيعات');
  const hr = await makeDepartment('hr', 'الموارد البشرية');
  const finance = await makeDepartment('finance', 'المالية');
  const u = {
    reem: await makeUser('reem@eayni.local', [{ role: 'employee' }, { role: 'department_manager', departmentId: String(sus._id) }], { departmentId: sus._id }),
    sara: await makeUser('sara@eayni.local', [{ role: 'employee' }], { departmentId: sus._id }),
    dana: await makeUser('dana@eayni.local', [{ role: 'employee' }], { departmentId: sus._id }),
    majed: await makeUser('majed@eayni.local', [{ role: 'employee' }, { role: 'department_manager', departmentId: String(ops._id) }], { departmentId: ops._id }),
    turki: await makeUser('turki@eayni.local', [{ role: 'employee' }, { role: 'ops_staff' }], { departmentId: ops._id }), // «موظف التشغيل» (DECISIONS §28 Q11)
    saleh: await makeUser('saleh@eayni.local', [{ role: 'employee' }, { role: 'department_manager', departmentId: String(sales._id) }], { departmentId: sales._id }),
    ceo: await makeUser('ceo@eayni.local', [{ role: 'employee' }, { role: 'executive' }]),
    fahad: await makeUser('fahad@eayni.local', [{ role: 'employee' }, { role: 'finance_manager' }], { departmentId: finance._id }),
    omar: await makeUser('omar@eayni.local', [{ role: 'employee' }], { departmentId: hr._id }),
  };
  const t = {} as Record<keyof typeof u, string>;
  for (const k of Object.keys(u) as (keyof typeof u)[]) t[k] = await loginAs(u[k].email);
  const entity = await api(t.sara).post('/sustainability/entities', { legalNameAr: 'جمعية تجريبية للأسر', sector: 'غير ربحي', region: 'الرياض', city: 'الرياض', contacts: [{ name: 'مسؤول تجريبي', mobile: '0500000001' }] });
  expect(entity.status, JSON.stringify(entity.body)).toBe(201);
  return { u, t, entityId: entity.body._id as string };
}
type Fx = Awaited<ReturnType<typeof setup>>;
const initiative = (fx: Fx, extra: Record<string, unknown> = {}) => ({
  nameAr: 'مبادرة جمع الملابس',
  entityId: fx.entityId,
  contact: { name: 'مسؤول تجريبي', mobile: '0500000001', altPhone: '0110000001' },
  location: 'حي تجريبي — مقر الجهة',
  region: 'الرياض',
  materialCodes: ['clothes'],
  vehicleRequested: true,
  visitDate: '2026-12-10',
  entityWorkingHours: '8 ص – 2 م',
  notes: 'ملاحظات',
  ...extra,
});
const destruction = (fx: Fx, extra: Record<string, unknown> = {}) => ({
  entityId: fx.entityId,
  contact: { name: 'مسؤول تجريبي', mobile: '0500000001' },
  materialCodes: ['paper'],
  estimatedQuantityKg: 300,
  locationUrl: 'https://maps.example.com/?q=1',
  region: 'الرياض',
  requestedPickupDate: '2026-12-12',
  ...extra,
});
const act = (token: string, kind: 'initiatives' | 'destruction', id: string, body: Record<string, unknown>) => api(token).post(`/sustainability/${kind}/${id}/actions`, body);
const at = '2026-12-10T07:00:00.000Z';
const receipt = (photos: string[], extra: Record<string, unknown> = {}) => ({ receivedAt: '2026-11-20', lines: [{ materialCode: 'clothes', weightKg: 180 }], photoAttachmentIds: photos, ...extra });

describe('Sustainability SU1 — entities on the party master [SUS §2.2, §6.1; FIN §8]', () => {
  it('one party, one profile: the party gets the partner role; the same name warns; the same numbers reuse the party; a second profile is refused', async () => {
    const fx = await setup();
    const got = await api(fx.t.sara).get(`/sustainability/entities/${fx.entityId}`);
    expect(got.body).toMatchObject({ nameAr: 'جمعية تجريبية للأسر', sector: 'غير ربحي', region: 'الرياض', partyRoles: ['partner'], counts: { initiatives: 0, receivedKg: 0 } });
    expect(await Party.countDocuments({})).toBe(1);
    // Same name without numbers: the user is shown the existing party instead of a silent second record.
    const same = await api(fx.t.sara).post('/sustainability/entities', { legalNameAr: 'جمعيه تجريبيه للاسر', sector: 'غير ربحي', region: 'الرياض' });
    expect(same.status).toBe(409);
    expect(same.body.details ?? same.body.error?.details).toMatchObject({ code: 'same_name' });
    // Linking to that party again: the profile already exists.
    expect((await api(fx.t.sara).post('/sustainability/entities', { partyId: got.body.partyId, sector: 'غير ربحي', region: 'الرياض' })).status).toBe(409);
    // A party Sales already knows by its CR number is reused and gains the role.
    await Party.create({ legalNameAr: 'شركة تجريبية', normalizedName: 'شركه تجريبيه', roles: ['customer'], crNumber: '1010000001' });
    const linked = await api(fx.t.reem).post('/sustainability/entities', { legalNameAr: 'شركة تجريبية المحدودة', crNumber: '1010000001', sector: 'قطاع خاص', region: 'مكة المكرمة' });
    expect(linked.status, JSON.stringify(linked.body)).toBe(201);
    expect(linked.body).toMatchObject({ nameAr: 'شركة تجريبية', partyRoles: ['customer', 'partner'] });
    expect(await Party.countDocuments({})).toBe(2);
    // Lists come from settings; legal data is not editable here.
    expect((await api(fx.t.sara).post('/sustainability/entities', { legalNameAr: 'جهة أخرى', sector: 'قطاع غير معروف', region: 'الرياض' })).status).toBe(400);
    expect((await api(fx.t.sara).patch(`/sustainability/entities/${fx.entityId}`, { legalNameAr: 'اسم آخر' })).status).toBe(400);
    expect((await api(fx.t.sara).patch(`/sustainability/entities/${fx.entityId}`, { city: 'الخرج' })).body.city).toBe('الخرج');
    expect((await api(fx.t.sara).get('/sustainability/entities?q=تجريبيه')).body.total).toBe(2);
    // Who may: staff add and edit, only the manager deletes; other departments have no access; the executive reads.
    expect((await api(fx.t.sara).del(`/sustainability/entities/${linked.body._id}`)).status).toBe(403);
    expect((await api(fx.t.reem).del(`/sustainability/entities/${linked.body._id}`)).status).toBe(204);
    expect((await api(fx.t.omar).get('/sustainability/entities')).status).toBe(403);
    expect((await api(fx.t.turki).post('/sustainability/entities', { legalNameAr: 'جهة', sector: 'حكومي', region: 'الرياض' })).status).toBe(403);
    expect((await api(fx.t.ceo).get('/sustainability/entities')).status).toBe(200);
    expect((await api(fx.t.ceo).post('/sustainability/entities', { legalNameAr: 'جهة', sector: 'حكومي', region: 'الرياض' })).status).toBe(403);
    expect(await AuditLog.exists({ resource: 'sustainability.entities', action: 'create' })).toBeTruthy();
  });
});

describe('Sustainability SU1 — initiatives [SUS §6]', () => {
  it('registering an initiative with the §6.1 data sends it to Operations and tells them; validation; who may', async () => {
    const fx = await setup();
    const file = await upload(fx.t.sara, 'letter.pdf');
    const made = await api(fx.t.sara).post('/sustainability/initiatives', initiative(fx, { attachmentIds: [file] }));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.number).toMatch(/^INI-\d{4}-\d{5}$/);
    expect(made.body).toMatchObject({ nameAr: 'مبادرة جمع الملابس', entityName: 'جمعية تجريبية للأسر', state: 'ops_new', stateAr: 'جديد', holder: 'ops', holderAr: 'التشغيل', vehicleRequested: true, requestedDate: '2026-12-10', entityWorkingHours: '8 ص – 2 م', materialNames: ['ملابس'], contact: { name: 'مسؤول تجريبي', mobile: '0500000001', altPhone: '0110000001' } });
    // §6.2.2: Operations is told, with the initiative's data; the sender is not.
    for (const who of [fx.u.majed, fx.u.turki]) expect(await Notification.exists({ userId: who._id, type: 'sustainability.initiative.to_operations' })).toBeTruthy();
    expect(await Notification.exists({ userId: fx.u.sara._id, type: 'sustainability.initiative.to_operations' })).toBeFalsy();
    expect(await OutboxEvent.exists({ type: 'sustainability.initiative.sent_to_operations' })).toBeTruthy();
    expect(await AuditLog.exists({ resource: 'sustainability.initiatives', action: 'create' })).toBeTruthy();
    expect(await SusEvent.exists({ recordType: 'initiative', type: 'created' })).toBeTruthy();
    // Validation: every §6.1 field.
    for (const bad of [{ nameAr: '' }, { entityId: '0'.repeat(24) }, { contact: { name: 'مسؤول', mobile: 'abc' } }, { region: 'منطقة غير معروفة' }, { materialCodes: [] }, { materialCodes: ['unknown'] }, { visitDate: '10/12/2026' }, { location: undefined }, { serialNumber: '1' }])
      expect((await api(fx.t.sara).post('/sustainability/initiatives', initiative(fx, bad))).status, JSON.stringify(bad)).toBe(400);
    // Who may register: Sustainability only.
    for (const token of [fx.t.turki, fx.t.omar, fx.t.ceo, fx.t.saleh]) expect((await api(token).post('/sustainability/initiatives', initiative(fx))).status).toBe(403);
    // Who sees it: the department, Operations (their queue), the executive; nobody else.
    for (const token of [fx.t.sara, fx.t.dana, fx.t.reem, fx.t.turki, fx.t.majed, fx.t.ceo]) expect((await api(token).get(`/sustainability/initiatives/${made.body._id}`)).status).toBe(200);
    for (const token of [fx.t.omar, fx.t.saleh, fx.t.fahad]) expect((await api(token).get(`/sustainability/initiatives/${made.body._id}`)).status).toBe(404);
    expect((await api(fx.t.omar).get('/sustainability/initiatives')).status).toBe(403);
    expect((await api(fx.t.turki).get('/sustainability/initiatives?view=incoming')).body.items).toHaveLength(1);
    expect((await api(fx.t.sara).get('/sustainability/initiatives?view=incoming')).status).toBe(403);
    // The attachment opens for whoever may open the initiative.
    expect((await api(fx.t.turki).get(`/files/${file}/url`)).status).toBe(200);
    expect((await api(fx.t.omar).get(`/files/${file}/url`)).status).toBeGreaterThanOrEqual(403);
  });

  it('the whole route on one record: Operations reviews, sets the visit date, starts, uploads photos and weights → «تم الإنجاز بنجاح»; every step logged and announced', async () => {
    const fx = await setup();
    const id = (await api(fx.t.sara).post('/sustainability/initiatives', initiative(fx))).body._id as string;
    const number = (await api(fx.t.sara).get(`/sustainability/initiatives/${id}`)).body.number as string;
    // §13: Sustainability has no write path to visit dates, photos or weights.
    const photo = await upload(fx.t.turki, 'photo.jpg', 'image/jpeg');
    for (const token of [fx.t.sara, fx.t.reem, fx.t.ceo]) {
      expect((await act(token, 'initiatives', id, { action: 'ops_schedule', scheduledAt: at })).status).toBe(403);
      expect((await act(token, 'initiatives', id, { action: 'ops_complete', receipt: receipt([photo]) })).status).toBe(403);
    }
    expect((await act(fx.t.reem, 'initiatives', id, { action: 'cancel', reason: 'سبب', scheduledAt: at })).status).toBe(403);
    expect((await act(fx.t.omar, 'initiatives', id, { action: 'ops_review' })).status).toBe(404);
    // Operations: review, then the visit date (required).
    expect((await act(fx.t.turki, 'initiatives', id, { action: 'ops_review' })).body).toMatchObject({ state: 'ops_review', stateAr: 'قيد المراجعة' });
    expect((await act(fx.t.turki, 'initiatives', id, { action: 'ops_schedule' })).status).toBe(400);
    expect((await act(fx.t.turki, 'initiatives', id, { action: 'ops_schedule', scheduledAt: at, assigneeUserId: String(fx.u.sara._id) })).status).toBe(400);
    const scheduled = await act(fx.t.majed, 'initiatives', id, { action: 'ops_schedule', scheduledAt: at, assigneeUserId: String(fx.u.turki._id) });
    expect(scheduled.body).toMatchObject({ state: 'ops_scheduled', stateAr: 'مجدول', scheduledAt: at, assigneeName: fx.u.turki.displayNameAr, ops: { scheduledByName: fx.u.majed.displayNameAr } });
    for (const who of [fx.u.sara, fx.u.reem]) expect(await Notification.exists({ userId: who._id, type: 'sustainability.initiative.scheduled' })).toBeTruthy();
    // After the appointment Sustainability edits notes and files only.
    expect((await api(fx.t.sara).patch(`/sustainability/initiatives/${id}`, { region: 'القصيم' })).status).toBe(400);
    expect((await api(fx.t.sara).patch(`/sustainability/initiatives/${id}`, { notes: 'البوابة الشمالية' })).status).toBe(200);
    // The appointment shows on the calendar of Sustainability and Operations, not of others.
    const cal = (token: string) => api(token).get('/calendar/events?from=2026-12-01&to=2026-12-31');
    expect(JSON.stringify((await cal(fx.t.sara)).body)).toContain(number);
    expect(JSON.stringify((await cal(fx.t.turki)).body)).toContain(number);
    expect(JSON.stringify((await cal(fx.t.omar)).body)).not.toContain(number);
    // Completion needs weights and a photo; materials from the list; no future date.
    expect((await act(fx.t.turki, 'initiatives', id, { action: 'ops_start' })).body.state).toBe('ops_in_progress');
    expect((await act(fx.t.turki, 'initiatives', id, { action: 'ops_complete' })).status).toBe(400);
    expect((await act(fx.t.turki, 'initiatives', id, { action: 'ops_complete', receipt: receipt([]) })).status).toBe(400);
    expect((await act(fx.t.turki, 'initiatives', id, { action: 'ops_complete', receipt: receipt([photo], { lines: [{ materialCode: 'gold', weightKg: 5 }] }) })).status).toBe(400);
    expect((await act(fx.t.turki, 'initiatives', id, { action: 'ops_complete', receipt: receipt([photo], { lines: [{ materialCode: 'clothes', weightKg: 1.5 }] }) })).status).toBe(400);
    expect((await act(fx.t.turki, 'initiatives', id, { action: 'ops_complete', receipt: receipt([photo], { receivedAt: '2999-01-01' }) })).status).toBe(400);
    expect(await SusReceipt.countDocuments({})).toBe(0);
    const done = await act(fx.t.turki, 'initiatives', id, { action: 'ops_complete', receipt: receipt([photo], { lines: [{ materialCode: 'clothes', weightKg: 180 }, { materialCode: 'paper', weightKg: 40 }] }) });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    // §6.2.5–6: quantities show on the same initiative, with the same number; the state is the spec's.
    expect(done.body).toMatchObject({ number, state: 'done', stateAr: 'تم الإنجاز بنجاح', closed: true, holderAr: '—', receivedKg: 220, ops: { completedByName: fx.u.turki.displayNameAr, photoAttachmentIds: [photo] } });
    expect(done.body.receipts).toHaveLength(1);
    expect(done.body.receipts[0]).toMatchObject({ receivedOn: '2026-11-20', totalKg: 220, origin: 'ops_stage', sourceNumber: number });
    expect(done.body.receipts[0].number).toMatch(/^WGT-\d{4}-\d{5}$/);
    expect(done.body.actions).toEqual([]);
    const seen = await api(fx.t.sara).get(`/sustainability/initiatives/${id}`);
    expect(seen.body.receipts[0].lines).toEqual([{ materialCode: 'clothes', materialName: 'ملابس', weightKg: 180 }, { materialCode: 'paper', materialName: 'ورق', weightKg: 40 }]);
    expect((await api(fx.t.sara).get(`/files/${photo}/url`)).status).toBe(200);
    expect((await api(fx.t.sara).get(`/sustainability/entities/${fx.entityId}`)).body.counts).toMatchObject({ initiatives: 1, receipts: 1, receivedKg: 220 });
    for (const who of [fx.u.sara, fx.u.reem]) expect(await Notification.exists({ userId: who._id, type: 'sustainability.initiative.completed' })).toBeTruthy();
    // Log, stage log, audit and hand-off events.
    expect(seen.body.log.map((l: { type: string }) => l.type)).toEqual(['created', 'ops_review', 'ops_schedule', 'edited', 'ops_start', 'ops_complete']);
    // QA-e SUS-2: «تحديد الموعد» keeps the appointment as a date on the row (the page formats it), never as text in a
    // note; Operations reads the same date in the request's history.
    expect(seen.body.log.find((l: { type: string }) => l.type === 'ops_schedule')).toMatchObject({ scheduledAt: at, note: '' });
    expect(JSON.stringify(seen.body.log.map((l: { note: string }) => l.note))).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
    const job = await api(fx.t.majed).get(`/ops/requests/sus_initiative/${id}`);
    expect(job.status, JSON.stringify(job.body)).toBe(200);
    expect(job.body.source.log.filter((l: { scheduledAt?: string | null }) => l.scheduledAt)).toEqual([expect.objectContaining({ labelAr: 'مجدول', scheduledAt: at })]);
    // QA-e: a row without a state («تعديل البيانات») is named by its type there, never by its code («edited»).
    const labels = job.body.source.log.map((l: { labelAr: string }) => l.labelAr);
    expect(labels).toContain('تعديل البيانات');
    expect(labels.filter((l: string) => !/[\u0600-\u06FF]/.test(l))).toEqual([]);
    expect(await StageLog.countDocuments({ recordType: 'sustainability_initiative' })).toBeGreaterThanOrEqual(4);
    expect(await AuditLog.countDocuments({ resource: 'sustainability.initiatives', action: 'transition' })).toBe(4);
    for (const type of ['sustainability.initiative.scheduled', 'sustainability.initiative.completed', 'sustainability.receipt.recorded']) expect(await OutboxEvent.exists({ type }), type).toBeTruthy();
    // A closed initiative accepts nothing more.
    expect((await api(fx.t.sara).patch(`/sustainability/initiatives/${id}`, { notes: 'x' })).status).toBe(400);
    expect((await act(fx.t.reem, 'initiatives', id, { action: 'cancel', reason: 'سبب' })).status).toBe(400);
    expect((await api(fx.t.reem).get('/sustainability/home')).body.counts).toMatchObject({ openInitiatives: 0, entities: 1 });
  });

  it('postpone and reject need a reason; Sustainability corrects and resends, or cancels with a reason; staff act on their own initiatives only', async () => {
    const fx = await setup();
    const id = (await api(fx.t.sara).post('/sustainability/initiatives', initiative(fx))).body._id as string;
    expect((await act(fx.t.turki, 'initiatives', id, { action: 'ops_reject' })).status).toBe(400);
    const rejected = await act(fx.t.turki, 'initiatives', id, { action: 'ops_reject', reason: 'الموقع خارج نطاق الخدمة' });
    expect(rejected.body).toMatchObject({ state: 'ops_rejected', stateAr: 'مرفوض', holder: 'sustainability', ops: { lastReason: 'الموقع خارج نطاق الخدمة' } });
    expect(await Notification.exists({ userId: fx.u.sara._id, type: 'sustainability.initiative.state_changed' })).toBeTruthy();
    // Operations cannot edit the initiative's own data, resend or cancel.
    expect((await api(fx.t.turki).patch(`/sustainability/initiatives/${id}`, { region: 'القصيم' })).status).toBe(403);
    expect((await act(fx.t.turki, 'initiatives', id, { action: 'resend' })).status).toBe(403);
    expect((await act(fx.t.majed, 'initiatives', id, { action: 'cancel', reason: 'سبب' })).status).toBe(403);
    // dana is in the department but did not register it: she reads, cannot edit or resend; the manager can.
    expect((await api(fx.t.dana).patch(`/sustainability/initiatives/${id}`, { region: 'القصيم' })).status).toBe(403);
    expect((await act(fx.t.dana, 'initiatives', id, { action: 'resend' })).status).toBe(403);
    expect((await api(fx.t.sara).patch(`/sustainability/initiatives/${id}`, { region: 'القصيم', location: 'موقع بديل' })).body).toMatchObject({ region: 'القصيم', location: 'موقع بديل' });
    const before = await Notification.countDocuments({ userId: fx.u.turki._id, type: 'sustainability.initiative.to_operations' });
    expect((await act(fx.t.sara, 'initiatives', id, { action: 'resend' })).body).toMatchObject({ state: 'ops_new', holder: 'ops' });
    expect(await Notification.countDocuments({ userId: fx.u.turki._id, type: 'sustainability.initiative.to_operations' })).toBe(before + 1);
    await act(fx.t.turki, 'initiatives', id, { action: 'ops_schedule', scheduledAt: at });
    expect((await act(fx.t.turki, 'initiatives', id, { action: 'ops_postpone' })).status).toBe(400);
    expect((await act(fx.t.turki, 'initiatives', id, { action: 'ops_postpone', reason: 'تعطل السيارة' })).body).toMatchObject({ state: 'ops_postponed', stateAr: 'مؤجل' });
    expect((await act(fx.t.reem, 'initiatives', id, { action: 'cancel' })).status).toBe(400);
    const cancelled = await act(fx.t.reem, 'initiatives', id, { action: 'cancel', reason: 'اعتذرت الجهة' });
    expect(cancelled.body).toMatchObject({ state: 'cancelled', stateAr: 'ملغي', closed: true });
    expect(await Notification.exists({ userId: fx.u.turki._id, type: 'sustainability.initiative.state_changed' })).toBeTruthy();
    expect((await act(fx.t.turki, 'initiatives', id, { action: 'ops_schedule', scheduledAt: at })).status).toBe(400);
    // Execution cannot be cancelled once it started.
    const other = (await api(fx.t.reem).post('/sustainability/initiatives', initiative(fx))).body._id as string;
    await act(fx.t.turki, 'initiatives', other, { action: 'ops_schedule', scheduledAt: at });
    await act(fx.t.turki, 'initiatives', other, { action: 'ops_start' });
    expect((await act(fx.t.reem, 'initiatives', other, { action: 'cancel', reason: 'سبب' })).status).toBe(400);
    // Filters of the list.
    expect((await api(fx.t.reem).get('/sustainability/initiatives?open=true')).body.total).toBe(1);
    expect((await api(fx.t.reem).get('/sustainability/initiatives?state=cancelled&region=القصيم')).body.total).toBe(1);
    expect((await api(fx.t.reem).get('/sustainability/initiatives?materialCode=paper')).body.total).toBe(0);
    expect(await SusInitiative.countDocuments({})).toBe(2);
  });

  it('a container request becomes a follow-up for Sales on the shared lead record, once, and its outcome comes back', async () => {
    const fx = await setup();
    const made = (await api(fx.t.sara).post('/sustainability/initiatives', initiative(fx))).body;
    for (const token of [fx.t.turki, fx.t.dana, fx.t.omar]) expect((await api(token).post(`/sustainability/initiatives/${made._id}/container-request`, { containerType: 'حاوية ملابس', count: 2 })).status).toBe(403);
    const res = await api(fx.t.sara).post(`/sustainability/initiatives/${made._id}/container-request`, { containerType: 'حاوية ملابس', count: 2, note: 'عند المدخل' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.containerRequest).toMatchObject({ containerType: 'حاوية ملابس', count: 2, leadStateAr: 'جديد' });
    expect(res.body.containerRequest.leadNumber).toMatch(/^LED-\d{4}-\d{5}$/);
    const lead = await Lead.findOne({ originType: 'sustainability_initiative' }).lean();
    expect(lead).toMatchObject({ customerName: 'جمعية تجريبية للأسر', targetDepartment: 'sales', phone: '0500000001', originLabel: `${made.number} — مبادرة جمع الملابس` });
    expect(lead!.channel).toContain(made.number);
    expect(await Notification.exists({ userId: fx.u.saleh._id, type: 'crm.lead.referred' })).toBeTruthy();
    expect(await OutboxEvent.exists({ type: 'sustainability.container_request.referred' })).toBeTruthy();
    expect((await api(fx.t.sara).post(`/sustainability/initiatives/${made._id}/container-request`, {})).status).toBe(409);
    // Sales works the lead as any other; Sustainability reads the outcome on the initiative.
    const moved = await api(fx.t.saleh).post(`/crm/leads/${lead!._id}/state`, { state: 'contacted', outcome: 'تم التواصل مع الجهة' });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect((await api(fx.t.sara).get(`/sustainability/initiatives/${made._id}`)).body.containerRequest).toMatchObject({ leadStateAr: 'تم التواصل', leadOutcome: 'تم التواصل مع الجهة' });
  });
});

describe('Sustainability SU1 — free destruction requests [SUS §9]', () => {
  it('the §9 form without a serial-number field goes to Operations, who study the quantities, set the pickup and record the weights; the state shows to Sustainability', async () => {
    const fx = await setup();
    expect((await api(fx.t.sara).post('/sustainability/destruction', destruction(fx, { serialNumber: 'SN-1' }))).status).toBe(400);
    expect((await api(fx.t.sara).post('/sustainability/destruction', destruction(fx, { estimatedQuantityKg: 0 }))).status).toBe(400);
    const made = await api(fx.t.sara).post('/sustainability/destruction', destruction(fx));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.number).toMatch(/^FDR-\d{4}-\d{5}$/);
    expect(made.body).toMatchObject({ state: 'ops_new', stateAr: 'جديد', holder: 'ops', estimatedQuantityKg: 300, requestedDate: '2026-12-12', materialNames: ['ورق'] });
    expect(Object.keys(made.body).some((k) => /serial/i.test(k))).toBe(false);
    expect(await Notification.exists({ userId: fx.u.turki._id, type: 'sustainability.destruction.to_operations' })).toBeTruthy();
    const id = made.body._id as string;
    expect((await act(fx.t.sara, 'destruction', id, { action: 'ops_review', assessmentNote: 'x' })).status).toBe(403);
    const reviewed = await act(fx.t.turki, 'destruction', id, { action: 'ops_review', assessmentNote: 'نحو 300 كجم ورق في صناديق', pickupMethod: 'سيارة نقل متوسطة' });
    expect(reviewed.body).toMatchObject({ state: 'ops_review', ops: { assessmentNote: 'نحو 300 كجم ورق في صناديق', pickupMethod: 'سيارة نقل متوسطة' } });
    expect((await api(fx.t.sara).get(`/sustainability/destruction/${id}`)).body).toMatchObject({ stateAr: 'قيد المراجعة', ops: { pickupMethod: 'سيارة نقل متوسطة' } });
    await act(fx.t.turki, 'destruction', id, { action: 'ops_schedule', scheduledAt: at });
    expect((await act(fx.t.turki, 'destruction', id, { action: 'ops_complete' })).status).toBe(400);
    const done = await act(fx.t.turki, 'destruction', id, { action: 'ops_complete', receipt: { receivedAt: '2026-11-21', lines: [{ materialCode: 'paper', weightKg: 290 }] } });
    expect(done.body).toMatchObject({ state: 'done', stateAr: 'مكتمل', receivedKg: 290 });
    expect(await Notification.exists({ userId: fx.u.sara._id, type: 'sustainability.destruction.state_changed' })).toBeTruthy();
    expect((await api(fx.t.omar).get('/sustainability/destruction')).status).toBe(403);
    expect((await api(fx.t.majed).get('/sustainability/destruction?view=incoming')).body.items).toHaveLength(1);
    expect((await api(fx.t.majed).get('/sustainability/destruction?view=incoming&open=true')).body.items).toHaveLength(0);
    // An initiative-only field is refused on a destruction request and the other way round.
    const ini = (await api(fx.t.sara).post('/sustainability/initiatives', initiative(fx))).body._id as string;
    expect((await act(fx.t.turki, 'initiatives', ini, { action: 'ops_review', pickupMethod: 'x' })).status).toBe(400);
  });
});

describe('Sustainability SU1 — landing page, lists and roles [SUS §5, §13]', () => {
  it('the landing page carries the six options of §5 in the spec order; meta tells each department what it may do', async () => {
    const fx = await setup();
    const home = await api(fx.t.sara).get('/sustainability/home');
    expect(home.status).toBe(200);
    expect(home.body.titleAr).toBe('التنمية المستدامة والشراكات');
    expect(home.body.options.map((o: { labelAr: string }) => o.labelAr)).toEqual(['المبادرات', 'الشراكات والمسؤولية المجتمعية', 'التطوع', 'التقارير ومؤشرات الأداء', 'الخطة التشغيلية والاستراتيجية', 'الشهادات والإيرادات']);
    expect(home.body.options[0].available).toBe(true);
    expect((await api(fx.t.omar).get('/sustainability/home')).status).toBe(403);
    expect((await api(fx.t.sara).get('/sustainability/meta')).body).toMatchObject({ member: true, operations: false, can: { createInitiative: true, editLists: false } });
    expect((await api(fx.t.reem).get('/sustainability/meta')).body.can).toMatchObject({ editLists: true, deleteEntity: true });
    expect((await api(fx.t.turki).get('/sustainability/meta')).body).toMatchObject({ member: false, operations: true, opsManager: false });
    expect((await api(fx.t.majed).get('/sustainability/meta')).body).toMatchObject({ operations: true, opsManager: true });
    expect((await api(fx.t.turki).get('/sustainability/operations/staff')).body.items).toHaveLength(2);
    expect((await api(fx.t.sara).get('/sustainability/operations/staff')).status).toBe(403);
  });

  it('the manager edits the material list; a material with weights is deactivated, never removed', async () => {
    const fx = await setup();
    const items = [{ code: 'clothes', nameAr: 'ملابس' }, { code: 'paper', nameAr: 'ورق' }, { code: 'plastic', nameAr: 'بلاستيك' }];
    expect((await api(fx.t.sara).put('/sustainability/materials', { items })).status).toBe(403);
    expect((await api(fx.t.turki).put('/sustainability/materials', { items })).status).toBe(403);
    expect((await api(fx.t.reem).put('/sustainability/materials', { items })).body.items).toHaveLength(3);
    const id = (await api(fx.t.sara).post('/sustainability/initiatives', initiative(fx, { materialCodes: ['plastic'] }))).body._id as string;
    await act(fx.t.turki, 'initiatives', id, { action: 'ops_schedule', scheduledAt: at });
    const photo = await upload(fx.t.turki, 'p.jpg', 'image/jpeg');
    await act(fx.t.turki, 'initiatives', id, { action: 'ops_complete', receipt: receipt([photo], { lines: [{ materialCode: 'plastic', weightKg: 12 }] }) });
    expect((await api(fx.t.reem).put('/sustainability/materials', { items: items.slice(0, 2) })).status).toBe(400);
    const off = await api(fx.t.reem).put('/sustainability/materials', { items: [...items.slice(0, 2), { code: 'plastic', nameAr: 'بلاستيك', active: false }] });
    expect(off.body.items.find((m: { code: string }) => m.code === 'plastic').active).toBe(false);
    expect((await api(fx.t.sara).post('/sustainability/initiatives', initiative(fx, { materialCodes: ['plastic'] }))).status).toBe(400);
    expect(await AuditLog.exists({ resource: 'sustainability.lists' })).toBeTruthy();
  });
});
