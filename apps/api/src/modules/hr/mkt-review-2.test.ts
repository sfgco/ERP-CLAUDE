import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { activateAccount, auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../../core/settings/service';
import { SYSTEM_ACTOR } from '../../core/http/context';
import { Notification } from '../../core/notifications/model';
import { AuditLog } from '../../core/audit/model';
import { User } from '../../core/auth/model';
import { Attachment } from '../../core/files/model';
import { EmployeeReport } from './reports.model';

/**
 * MKT-r ب (DECISIONS §25 — «مؤقت حتى تمشيها المراجِعة على رابط التجربة») [EP §14]: the personal report «حضور مؤتمر أو
 * فعالية» — the event's name, date and place, many photos shown as thumbnails, read by the direct manager and by no
 * one the report itself does not reach.
 */
const app = () => testApp();

async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const mkt = await makeDepartment('marketing', 'التسويق');
  await makeUser('hr@eayni.local', [{ role: 'employee' }, { role: 'hr_officer' }]);
  const hr = await loginAs('hr@eayni.local');
  let n = 0;
  const mk = async (email: string, first: string, directManagerId?: string) => {
    const r = await request(app())
      .post('/api/v1/hr/employees')
      .set(auth(hr))
      .send({
        firstNameAr: first,
        lastNameAr: 'العتيبي',
        gender: 'male',
        nationality: 'سعودي',
        workEmail: email,
        identity: { type: 'national_id', number: `10${String(61000000 + ++n).padStart(8, '0')}` },
        hireDate: '2024-01-10',
        departmentId: String(mkt._id),
        directManagerId,
      });
    expect(r.status).toBe(201);
    return {
      employeeId: r.body._id as string,
      userId: r.body.userId as string,
      token: await activateAccount(email, r.body.temporaryPassword),
    };
  };
  const mgr = await mk('mktmgr@eayni.local', 'سلمان');
  const a = await mk('mkta@eayni.local', 'عبدالله', mgr.employeeId);
  const b = await mk('mktb@eayni.local', 'بندر', mgr.employeeId);
  return { hr, mgr, a, b };
}

async function upload(token: string, fileName = 'stand.jpg', mimeType = 'image/jpeg') {
  const pre = await request(app())
    .post('/api/v1/files/presign')
    .set(auth(token))
    .send({ fileName, mimeType, size: 4 });
  expect(pre.status).toBe(201);
  const u = new URL(pre.body.upload.url);
  await request(app())
    .put(u.pathname + u.search)
    .set('Content-Type', mimeType)
    .send(Buffer.from('\xff\xd8\xff\xe0', 'binary'));
  await request(app()).post(`/api/v1/files/${pre.body.attachmentId}/complete`).set(auth(token));
  return pre.body.attachmentId as string;
}

const event = { name: 'مؤتمر الاستدامة السعودي', date: '2026-12-10', place: 'مركز الرياض الدولي للمؤتمرات' };
const submit = (token: string, body: Record<string, unknown> = {}) =>
  request(app())
    .post('/api/v1/hr/employee-reports')
    .set(auth(token))
    .send({
      type: 'event_attendance',
      title: 'حضور مؤتمر الاستدامة',
      body: 'حضرنا الجلسات ووزعنا مواد الجمعية',
      event,
      ...body,
    });
const paths = (r: request.Response) =>
  (r.body.error?.details ?? []).map((d: { path: string }) => d.path) as string[];

describe('MKT-r ب — «حضور مؤتمر أو فعالية» [EP §14; DECISIONS §25 MKT-r (b)]', () => {
  it('is offered with the other types, also where the stored list of types predates it', async () => {
    const { a } = await setup();
    const types = await request(app()).get('/api/v1/hr/employee-reports/types').set(auth(a.token));
    expect(types.body.items).toContainEqual({ code: 'event_attendance', labelAr: 'حضور مؤتمر أو فعالية' });
    // A list saved before MKT-r (no event type in it) still offers it, and nothing is written to the setting.
    await setSetting(
      'hr.reportTypes',
      [
        { code: 'weekly', labelAr: 'تقرير أسبوعي' },
        { code: 'other', labelAr: 'أخرى' },
      ],
      SYSTEM_ACTOR,
    );
    const again = await request(app()).get('/api/v1/hr/employee-reports/types').set(auth(a.token));
    expect(again.body.items.map((t: { code: string }) => t.code)).toEqual([
      'weekly',
      'event_attendance',
      'other',
    ]);
    expect((await submit(a.token)).status).toBe(201);
  });

  it('refuses a missing name, date or place by field, photos on another type, a file that is not an image and someone else’s upload', async () => {
    const { a, b } = await setup();
    const none = await submit(a.token, { event: undefined });
    expect(none.status).toBe(400);
    expect(paths(none)).toEqual(expect.arrayContaining(['event.name', 'event.date', 'event.place']));
    const noPlace = await submit(a.token, { event: { ...event, place: '' } });
    expect(noPlace.status).toBe(400);
    expect(paths(noPlace)).toEqual(['event.place']);
    const photo = await upload(a.token);
    const weekly = await submit(a.token, { type: 'weekly', event: undefined, photoIds: [photo] });
    expect(weekly.status).toBe(400);
    expect(paths(weekly)).toEqual(['photoIds']);
    const weeklyEvent = await submit(a.token, { type: 'weekly' });
    expect(weeklyEvent.status).toBe(400);
    expect(paths(weeklyEvent)).toEqual(['event']);
    const pdf = await upload(a.token, 'agenda.pdf', 'application/pdf');
    const notImage = await submit(a.token, { photoIds: [photo, pdf] });
    expect(notImage.status).toBe(400);
    expect(paths(notImage)).toEqual(['photoIds']);
    const theirs = await upload(b.token, 'b.jpg');
    expect((await submit(a.token, { photoIds: [theirs] })).status).toBe(400);
    expect(await EmployeeReport.countDocuments({})).toBe(0);
    // Nothing was claimed by the refused attempts.
    expect(await Attachment.countDocuments({ ownerType: 'employee_report' })).toBe(0);
  });

  it('keeps the event and many photos; the author, the direct manager and HR read them, a colleague reads neither', async () => {
    const { a, b, mgr, hr } = await setup();
    const photos = [
      await upload(a.token, '1.jpg'),
      await upload(a.token, '2.png', 'image/png'),
      await upload(a.token, '3.webp', 'image/webp'),
    ];
    const r = await submit(a.token, { photoIds: photos });
    expect(r.status).toBe(201);
    expect(r.body.event).toMatchObject({ name: event.name, place: event.place });
    expect(new Date(r.body.event.date).toISOString()).toBe('2026-12-10T00:00:00.000Z');
    expect(r.body.photoIds).toEqual(photos);
    expect(r.body.managerUserId).toBe(mgr.userId);
    expect(await Notification.countDocuments({ userId: mgr.userId, titleAr: 'تقرير جديد من موظفك' })).toBe(1);
    expect(
      await Attachment.countDocuments({
        _id: { $in: photos },
        ownerType: 'employee_report',
        ownerId: r.body._id,
      }),
    ).toBe(3);
    const audit = await AuditLog.findOne({
      resource: 'hr.reports',
      action: 'create',
      resourceId: r.body._id,
    }).lean();
    expect(audit?.after).toMatchObject({ type: 'event_attendance', photos: 3 });

    const mgrToken = await loginAs('mktmgr@eayni.local');
    for (const token of [a.token, mgrToken, hr]) {
      const got = await request(app()).get(`/api/v1/hr/employee-reports/${r.body._id}`).set(auth(token));
      expect(got.status).toBe(200);
      expect(got.body.event.name).toBe(event.name);
      expect(got.body.photoIds).toEqual(photos);
      for (const p of photos)
        expect((await request(app()).get(`/api/v1/files/${p}/url`).set(auth(token))).status).toBe(200);
    }
    // The colleague in the same department is neither the author nor his manager: the report and its photos are closed.
    expect(
      (await request(app()).get(`/api/v1/hr/employee-reports/${r.body._id}`).set(auth(b.token))).status,
    ).toBe(404);
    for (const p of photos)
      expect((await request(app()).get(`/api/v1/files/${p}/url`).set(auth(b.token))).status).toBe(403);
    const list = await request(app()).get('/api/v1/hr/employee-reports?view=team').set(auth(mgrToken));
    expect(list.body.items[0]).toMatchObject({ type: 'event_attendance', photoIds: photos });
    expect(list.body.items[0].event.place).toBe(event.place);
  });

  it('a department manager without a direct line reads it through his department; the printable report and Excel carry the event', async () => {
    const { a } = await setup();
    await makeUser('dm@eayni.local', [{ role: 'employee' }]);
    const mkt = (await User.findOne({ email: 'mktmgr@eayni.local' }).lean())!.departmentId;
    await User.updateOne(
      { email: 'dm@eayni.local' },
      { $set: { departmentId: mkt }, $push: { roles: { role: 'department_manager', departmentId: mkt } } },
    );
    const dm = await loginAs('dm@eayni.local');
    const photo = await upload(a.token);
    const r = await submit(a.token, { photoIds: [photo] });
    expect((await request(app()).get(`/api/v1/hr/employee-reports/${r.body._id}`).set(auth(dm))).status).toBe(
      200,
    );
    expect((await request(app()).get(`/api/v1/files/${photo}/url`).set(auth(dm))).status).toBe(200);
    const html = await request(app())
      .get(`/api/v1/hr/employee-reports/${r.body._id}/export`)
      .set(auth(a.token));
    expect(html.status).toBe(200);
    expect(html.text).toContain('حضور مؤتمر أو فعالية');
    expect(html.text).toContain(event.name);
    expect(html.text).toContain(event.place);
    expect(html.text).toContain('عدد الصور');
    const xlsx = await request(app())
      .get(`/api/v1/hr/employee-reports/${r.body._id}/export?format=xlsx`)
      .set(auth(a.token))
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(xlsx.status).toBe(200);
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.body as never);
    const values = wb.worksheets[0].getColumn(2).values.map(String);
    expect(values).toEqual(expect.arrayContaining([event.name, event.place, '1']));
  });
});
