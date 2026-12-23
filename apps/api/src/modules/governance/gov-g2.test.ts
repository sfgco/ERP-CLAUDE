import { describe, expect, it } from 'vitest';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { News } from '../news/model';
import { GovNotice } from './model';
import { getCode, liveCodeOf } from '../../core/coding';
import { english, govApi as api, govFile, govSetup, messagesOf, type GovFx } from '../../test/govFixtures';

/**
 * Governance g2 [GOV §1.7, §2 «إرسال الإشعارات», §4; DECISIONS §34 Q10–Q13]: recipients (an employee, a department, every
 * employee), the four types, attachments, the read status and the read time from each recipient's notification, the
 * circular in News, never edited. Every name and text here is invented.
 */
const notice = (fx: GovFx, extra: Record<string, unknown> = {}) => ({
  recipientKind: 'employee',
  recipientUserIds: [String(fx.u.reem._id)],
  title: 'تذكير بتحديث البيانات',
  body: 'نرجو تحديث بيانات العملاء قبل نهاية الأسبوع',
  type: 'reminder',
  ...extra,
});

describe('GOV g2 — who may send [GOV §1.7, §2; Q1, Q21]', () => {
  it('every member of Governance sends; another department, the executive and the system admin are refused before the body is read', async () => {
    const fx = await govSetup();
    expect((await api(fx.t.ziad).post('/governance/notices', notice(fx))).status).toBe(201);
    expect((await api(fx.t.bassam).post('/governance/notices', notice(fx))).status).toBe(201);
    for (const who of ['reem', 'sultan', 'ceo', 'admin'] as const) {
      const res = await api(fx.t[who]).post('/governance/notices', {});
      expect(res.status, who).toBe(403);
    }
    expect(await GovNotice.countDocuments()).toBe(2);
    expect(await AuditLog.countDocuments({ resource: 'governance.notices', action: 'create' })).toBe(2);
  });
});

describe('GOV g2 — «خانات إرسال الإشعارات» [GOV §4]', () => {
  it('every missing field is named in Arabic; recipients by kind', async () => {
    const fx = await govSetup();
    const empty = await api(fx.t.ziad).post('/governance/notices', {});
    expect(empty.status).toBe(400);
    const msgs = messagesOf(empty.body);
    for (const m of ['اختر المستلم: موظف أو إدارة أو جميع الموظفين', 'عنوان الإشعار مطلوب', 'محتوى الإشعار مطلوب', 'اختر نوع الإشعار: تنبيه أو تعميم أو تذكير أو ملاحظة']) expect(msgs).toContain(m);
    expect(msgs.filter(english)).toEqual([]);
    const noPerson = await api(fx.t.ziad).post('/governance/notices', notice(fx, { recipientUserIds: [] }));
    expect(noPerson.body.error.message).toBe('اختر موظفًا واحدًا على الأقل');
    const noDept = await api(fx.t.ziad).post('/governance/notices', notice(fx, { recipientKind: 'department' }));
    expect(noDept.body.error.message).toBe('اختر إدارة واحدة على الأقل');
    const self = await api(fx.t.ziad).post('/governance/notices', notice(fx, { recipientUserIds: [String(fx.u.ziad._id)] }));
    expect(self.body.error.message).toBe('لا ترسل الإشعار إلى نفسك');
  });

  it('an employee, a department, every employee: each recipient gets one notification; the sender never his own', async () => {
    const fx = await govSetup();
    const one = await api(fx.t.ziad).post('/governance/notices', notice(fx, { recipientUserIds: [String(fx.u.reem._id), String(fx.u.rashed._id)], type: 'alert' }));
    expect(one.status, JSON.stringify(one.body)).toBe(201);
    expect(one.body).toMatchObject({ recipientCount: 2, readCount: 0, typeAr: 'تنبيه', recipientKindAr: 'موظف' });
    expect(one.body.number).toMatch(/^GNT-\d{4}-\d{5}$/);
    const dept = await api(fx.t.ziad).post('/governance/notices', notice(fx, { recipientKind: 'department', recipientDepartmentIds: [String(fx.dept.sales._id)], type: 'note' }));
    expect(dept.body).toMatchObject({ recipientCount: 3, recipientDepartmentsAr: ['المبيعات'] });
    const all = await api(fx.t.ziad).post('/governance/notices', notice(fx, { recipientKind: 'all', type: 'reminder' }));
    // Every active account but the sender: bassam, hamad, sultan, reem, majed, rashed, ceo, admin.
    expect(all.body.recipientCount).toBe(8);
    expect(await Notification.countDocuments({ type: 'gov.notice', userId: fx.u.reem._id })).toBe(3);
    expect(await Notification.countDocuments({ type: 'gov.notice', userId: fx.u.ziad._id })).toBe(0);
    // A notice that is not a circular never becomes news.
    expect(await News.countDocuments()).toBe(0);
  });

  it('attachments are optional and read by the recipients only', async () => {
    const fx = await govSetup();
    const file = await govFile(fx.u.ziad, 'تعميم.pdf');
    const res = await api(fx.t.ziad).post('/governance/notices', notice(fx, { attachmentIds: [file] }));
    expect(res.status).toBe(201);
    expect(res.body.files.map((f: { fileName: string }) => f.fileName)).toEqual(['تعميم.pdf']);
    expect((await api(fx.t.reem).get(`/files/${file}/url`)).status).toBe(200);
    expect((await api(fx.t.ceo).get(`/files/${file}/url`)).status).toBe(200);
    expect((await api(fx.t.majed).get(`/files/${file}/url`)).status).toBe(403);
  });
});

describe('GOV g2 — «حالة القراءة» and «تاريخ ووقت القراءة» [GOV §4; Q11]', () => {
  it('opening the notice marks it read with its time; the register counts it; «تحديد الكل كمقروء» counts too', async () => {
    const fx = await govSetup();
    const sent = (await api(fx.t.ziad).post('/governance/notices', notice(fx, { recipientKind: 'department', recipientDepartmentIds: [String(fx.dept.sales._id)] }))).body;
    const mine = (await api(fx.t.reem).get('/governance/my-notices')).body.items;
    expect(mine[0]).toMatchObject({ _id: sent._id, read: false, readAr: 'غير مقروء' });
    const opened = await api(fx.t.reem).get(`/governance/my-notices/${sent._id}`);
    expect(opened.status).toBe(200);
    expect(opened.body.readAt).toBeTruthy();
    await api(fx.t.majed).post('/notifications/read-all');
    const view = (await api(fx.t.ziad).get(`/governance/notices/${sent._id}`)).body;
    expect(view.readCount).toBe(2);
    const byName = Object.fromEntries(view.recipients.map((r: { nameAr: string; readAr: string; readAt: string | null }) => [r.nameAr, r]));
    expect(byName['ريم']).toMatchObject({ readAr: 'مقروء' });
    expect(byName['ماجد']).toMatchObject({ readAr: 'مقروء' });
    expect(byName['سلطان']).toMatchObject({ readAr: 'غير مقروء', readAt: null });
    // One record: the read time is the notification's, never a second copy.
    const n = await Notification.findOne({ userId: fx.u.reem._id, type: 'gov.notice' }).lean();
    expect(new Date(byName['ريم'].readAt).getTime()).toBe(n!.readAt!.getTime());
  });

  it('a notice is read only by its recipients, Governance and the executive; it is never edited (Q13)', async () => {
    const fx = await govSetup();
    const sent = (await api(fx.t.ziad).post('/governance/notices', notice(fx))).body;
    expect((await api(fx.t.majed).get(`/governance/my-notices/${sent._id}`)).status).toBe(404);
    expect((await api(fx.t.reem).get(`/governance/notices/${sent._id}`)).status).toBe(403);
    expect((await api(fx.t.ceo).get(`/governance/notices/${sent._id}`)).status).toBe(200);
    expect((await api(fx.t.ceo).post('/governance/notices', {})).status).toBe(403);
    expect((await api(fx.t.ziad).put(`/governance/notices/${sent._id}`, { title: 'عنوان آخر' })).status).toBe(404);
    expect((await api(fx.t.ziad).patch(`/governance/notices/${sent._id}`, { title: 'عنوان آخر' })).status).toBe(404);
  });
});

describe('GOV g2 — circulars in News [GOV §1.7; Q12; EP6 — DECISIONS §40 Q8 (a)]', () => {
  it('a «تعميم» reaches its recipients with its read state and is no longer published in News: Governance is not top management', async () => {
    const fx = await govSetup();
    const sent = (await api(fx.t.ziad).post('/governance/notices', notice(fx, { recipientKind: 'all', type: 'circular', title: 'تعميم بشأن ساعات العمل' }))).body;
    expect(sent.newsId).toBeNull();
    expect(await News.countDocuments({})).toBe(0);
    expect(await Notification.countDocuments({ type: 'news.published' })).toBe(0);
    expect(await Notification.countDocuments({ type: 'gov.notice', userId: fx.u.reem._id })).toBe(1);
    // To a department and to named employees alike: a notice only.
    const dept = (await api(fx.t.ziad).post('/governance/notices', notice(fx, { recipientKind: 'department', recipientDepartmentIds: [String(fx.dept.ops._id)], type: 'circular' }))).body;
    expect(dept.newsId).toBeNull();
    const named = (await api(fx.t.ziad).post('/governance/notices', notice(fx, { type: 'circular' }))).body;
    expect(named.newsId).toBeNull();
    expect(await News.countDocuments({})).toBe(0);
  });
});

describe('GOV g2 — a circular takes «CIR-ADM» when it is sent [POL-ADM-001; DECISIONS §47 NUM2 G5]', () => {
  it('sending a «تعميم» issues its code in order, kept with the notice; the notice number stays its reference; other types take none', async () => {
    const fx = await govSetup();
    const year = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Riyadh', year: 'numeric' }).format(new Date()));
    const first = (await api(fx.t.ziad).post('/governance/notices', notice(fx, { recipientKind: 'all', type: 'circular', title: 'تعميم تجريبي أول' }))).body;
    expect(first.code).toBe(`CIR-ADM-${year}-001`);
    expect(first.number).toMatch(/^GNT-\d{4}-\d{5}$/);
    const second = (await api(fx.t.bassam).post('/governance/notices', notice(fx, { type: 'circular', title: 'تعميم تجريبي ثان' }))).body;
    expect(second.code).toBe(`CIR-ADM-${year}-002`);
    const reminder = (await api(fx.t.ziad).post('/governance/notices', notice(fx))).body;
    expect(reminder.code).toBeNull();
    expect(await liveCodeOf('gov.notice', reminder._id)).toBeNull();
    // «سجل الترميز»: the circular, its department (the sender's), its page, who issued it.
    expect(await getCode(first.code)).toMatchObject({
      classification: 'CIR-ADM',
      documentType: 'gov.notice',
      documentId: first._id,
      title: 'تعميم تجريبي أول',
      departmentId: String(fx.dept.governance._id),
      link: `/governance/notices/${first._id}`,
      state: 'approved',
    });
    expect(await AuditLog.countDocuments({ resource: 'coding.code', resourceId: first.code })).toBe(1);
    // The recipient reads it under its code; the register finds it by the code.
    const mine = (await api(fx.t.reem).get('/governance/my-notices')).body.items as { _id: string; code: string | null }[];
    expect(mine.find((n) => n._id === first._id)?.code).toBe(first.code);
    expect((await api(fx.t.ziad).get(`/governance/notices?q=${first.code}`)).body.total).toBe(1);
    expect((await GovNotice.findById(first._id).lean())!.code).toBe(first.code);
  });
});

describe('GOV g2 — the register [GOV §1.11]', () => {
  it('filters by type, recipient kind and text; Governance and the executive only', async () => {
    const fx = await govSetup();
    await api(fx.t.ziad).post('/governance/notices', notice(fx, { type: 'alert', title: 'تنبيه أول' }));
    await api(fx.t.ziad).post('/governance/notices', notice(fx, { type: 'note', title: 'ملاحظة ثانية' }));
    expect((await api(fx.t.ziad).get('/governance/notices?type=alert')).body.total).toBe(1);
    expect((await api(fx.t.ziad).get(`/governance/notices?q=${encodeURIComponent('ملاحظه')}`)).body.total).toBe(1);
    expect((await api(fx.t.ceo).get('/governance/notices')).body.total).toBe(2);
    expect((await api(fx.t.reem).get('/governance/notices')).status).toBe(403);
    const bad = await api(fx.t.ziad).get('/governance/notices?type=x');
    expect(bad.status).toBe(400);
    expect(messagesOf(bad.body).filter(english)).toEqual([]);
  });
});
