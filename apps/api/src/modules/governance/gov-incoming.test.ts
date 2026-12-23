import { describe, expect, it } from 'vitest';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { Attachment } from '../../core/files/model';
import { loginAs, makeUser } from '../../test/helpers';
import {
  dayFromToday,
  english,
  govApi as api,
  govFile,
  govSetup,
  messagesOf,
  type GovFx,
} from '../../test/govFixtures';
import { codesOf, getCode } from '../../core/coding';
import { DocumentCode } from '../../core/coding/model';
import { GovIncoming, GovIncomingEvent } from './incoming.model';

/**
 * NUM2 G9 «الخطابات والمستندات الواردة» [POL-ADM-001 controls 5, 8; GOV §1.11; DECISIONS §47 C7, «§47 NUM2 — الوارد»
 * I1–I10]: a registration takes `NTC-REC-YYYY-NNN` from the coding service in its own transaction and keeps the sender's
 * name and original number; nothing a caller sends can name the number; a cancel keeps it; a department manager reads
 * what is referred to his department; each role's doors; the audit and the append-only log. Every name is invented.
 */
const YEAR = Number(
  new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Riyadh', year: 'numeric' }).format(new Date()),
);
const NTC = (n: number) => `NTC-REC-${YEAR}-${String(n).padStart(3, '0')}`;
const DOC = {
  senderName: 'جمعية الأثر التجريبية',
  originalNumber: 'T-0099',
  originalDate: dayFromToday(-3),
  receivedDate: dayFromToday(-1),
  subject: 'طلب تعاون تجريبي',
};
const NO_NUMBER = 'لا يُقبل رقم القيد ولا حقل غير معروف: رقم القيد يصدره النظام عند القيد';

type Body = {
  _id: string;
  code: string;
  state: string;
  stateAr: string;
  senderName: string;
  originalNumber: string;
  subject: string;
  summary: string;
  notes: string;
  referredDepartmentId: string | null;
  cancelReason: string | null;
  codeStateAr: string;
  files: { attachmentId: string; fileName: string }[];
  events: { type: string; note: string; departmentNameAr: string }[];
  can: Record<string, boolean>;
};
type Row = { _id: string; code: string };

async function register(token: string, extra: Record<string, unknown> = {}) {
  const res = await api(token).post('/governance/incoming', { ...DOC, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Body;
}
const codesIn = (b: { items: Row[] }) => b.items.map((i) => i.code);
/** Another department's manager: Operations'. */
async function opsManager(fx: GovFx) {
  const omar = await makeUser(
    'omar@eayni.local',
    [{ role: 'employee' }, { role: 'department_manager', departmentId: String(fx.dept.ops._id) }],
    { departmentId: fx.dept.ops._id, displayNameAr: 'عمر' },
  );
  return { omar, token: await loginAs(omar.email) };
}

describe('NUM2 G9 — the registration number NTC-REC [POL-ADM-001 control 8; DECISIONS §47 C7, I2]', () => {
  it('a registration takes NTC-REC-YYYY-NNN with the sender and its original number kept, here and in «سجل الترميز»', async () => {
    const fx = await govSetup();
    const d = await register(fx.t.ziad);
    expect(d).toMatchObject({
      code: NTC(1),
      state: 'registered',
      stateAr: 'مقيّد',
      senderName: DOC.senderName,
      originalNumber: DOC.originalNumber,
      subject: DOC.subject,
      codeStateAr: 'معتمد',
      can: { edit: true, refer: true, cancel: true },
    });
    expect(d.events.map((e) => e.type)).toEqual(['registered']);
    expect(await getCode(NTC(1))).toMatchObject({
      classification: 'NTC-REC',
      documentType: 'gov.incoming',
      documentId: d._id,
      title: DOC.subject,
      // I1: the registering desk is the department responsible for the number, not the one it is referred to.
      departmentId: String(fx.dept.governance._id),
      link: `/governance/incoming/${d._id}`,
      state: 'approved',
      incoming: { originalNumber: DOC.originalNumber, senderName: DOC.senderName },
    });
    // The Governance manager registers too; the next number follows.
    expect((await register(fx.t.bassam, { originalNumber: 'T-0100' })).code).toBe(NTC(2));
    expect(await DocumentCode.countDocuments({ classification: 'NTC-REC' })).toBe(2);
  });

  it('a code, a number, a serial or a state in the body is refused; nothing is registered and no number is issued', async () => {
    const fx = await govSetup();
    for (const extra of [
      { code: NTC(7) },
      { number: '7' },
      { seq: 7 },
      { year: YEAR },
      { state: 'cancelled' },
    ]) {
      const res = await api(fx.t.ziad).post('/governance/incoming', { ...DOC, ...extra });
      expect(res.status, JSON.stringify(extra)).toBe(400);
      expect(messagesOf(res.body)).toContain(NO_NUMBER);
    }
    expect(await GovIncoming.countDocuments()).toBe(0);
    expect(await DocumentCode.countDocuments({ classification: 'NTC-REC' })).toBe(0);
    // The first registration still takes 001: a refused one took nothing.
    expect((await register(fx.t.ziad)).code).toBe(NTC(1));
  });

  it('the fields say what is missing in Arabic; the dates are checked; the sender and the original number are required', async () => {
    const fx = await govSetup();
    const empty = await api(fx.t.ziad).post('/governance/incoming', {});
    expect(empty.status).toBe(400);
    const msgs = messagesOf(empty.body);
    expect(msgs).toEqual(
      expect.arrayContaining([
        'اسم الجهة المرسلة مطلوب',
        'رقم المستند لدى الجهة المرسلة مطلوب',
        'تاريخ الاستلام مطلوب',
        'موضوع المستند مطلوب',
      ]),
    );
    expect(msgs.filter(english)).toEqual([]);
    const future = await api(fx.t.ziad).post('/governance/incoming', {
      ...DOC,
      receivedDate: dayFromToday(2),
    });
    expect(future.status).toBe(400);
    expect(future.body.error.message).toBe('تاريخ الاستلام لا يكون في المستقبل');
    const after = await api(fx.t.ziad).post('/governance/incoming', {
      ...DOC,
      originalDate: dayFromToday(0),
      receivedDate: dayFromToday(-1),
    });
    expect(after.status).toBe(400);
    expect(after.body.error.message).toBe('تاريخ المستند الأصلي لا يأتي بعد تاريخ الاستلام');
    const nowhere = await api(fx.t.ziad).post('/governance/incoming', {
      ...DOC,
      referredDepartmentId: '0123456789abcdef01234567',
    });
    expect(nowhere.status).toBe(400);
    expect(nowhere.body.error.message).toBe('الإدارة المحال إليها غير موجودة');
    expect(await DocumentCode.countDocuments({ classification: 'NTC-REC' })).toBe(0);
  });

  it('registrations at the same moment take different numbers, none twice', async () => {
    const fx = await govSetup();
    expect((await register(fx.t.ziad)).code).toBe(NTC(1));
    const results = await Promise.all(
      [1, 2, 3].map((i) =>
        api(i === 2 ? fx.t.bassam : fx.t.ziad).post('/governance/incoming', {
          ...DOC,
          originalNumber: `T-10${i}`,
        }),
      ),
    );
    expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(results.map((r) => r.body.code as string).sort()).toEqual([NTC(2), NTC(3), NTC(4)]);
    expect(await GovIncoming.countDocuments()).toBe(4);
    expect(await DocumentCode.countDocuments({ classification: 'NTC-REC' })).toBe(4);
    const rows = await GovIncoming.find().lean();
    for (const row of rows)
      expect((await codesOf('gov.incoming', String(row._id))).map((c) => c.code)).toEqual([row.code]);
  });

  it('a registration refused inside its transaction takes no number: the code, the record and the log roll back together', async () => {
    const fx = await govSetup();
    // A file another user uploaded: claimed after the number was issued, in the same transaction — and refused.
    const theirs = await govFile(fx.u.reem, 'ملف-غيري.pdf');
    const res = await api(fx.t.ziad).post('/governance/incoming', { ...DOC, attachmentIds: [theirs] });
    expect(res.status, JSON.stringify(res.body)).toBe(400);
    expect(res.body.error.message).toBe('أحد المرفقات غير صالح أو لا يخصك');
    expect(await DocumentCode.countDocuments({ classification: 'NTC-REC' })).toBe(0);
    expect(await GovIncoming.countDocuments()).toBe(0);
    expect(await GovIncomingEvent.countDocuments()).toBe(0);
    expect(await AuditLog.countDocuments({ resource: { $in: ['governance.incoming', 'coding.code'] } })).toBe(
      0,
    );
    expect((await Attachment.findById(theirs).lean())?.ownerType ?? null).toBeNull();
    // The series did not move: the next registration takes 001.
    expect((await register(fx.t.ziad)).code).toBe(NTC(1));
  });
});

describe('NUM2 G9 — the cancel keeps the number [POL-ADM-001 control 5; DECISIONS §47 C6, I5]', () => {
  it('a reason is required; the record and its number stay «ملغي»; nothing changes after; the number is never given again', async () => {
    const fx = await govSetup();
    const d = await register(fx.t.ziad);
    const none = await api(fx.t.ziad).post(`/governance/incoming/${d._id}/cancel`, {});
    expect(none.status).toBe(400);
    expect(messagesOf(none.body)).toContain('سبب الإلغاء مطلوب');
    expect((await getCode(NTC(1)))!.state).toBe('approved');
    const ok = await api(fx.t.ziad).post(`/governance/incoming/${d._id}/cancel`, { reason: 'قُيّد بالخطأ' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({
      code: NTC(1),
      state: 'cancelled',
      stateAr: 'ملغي',
      cancelReason: 'قُيّد بالخطأ',
      codeStateAr: 'ملغي',
      can: { edit: false, refer: false, cancel: false },
    });
    expect(await getCode(NTC(1))).toMatchObject({
      state: 'cancelled',
      cancelReason: 'قُيّد بالخطأ',
      documentId: d._id,
      incoming: { originalNumber: DOC.originalNumber, senderName: DOC.senderName },
    });
    expect(
      (await api(fx.t.ziad).post(`/governance/incoming/${d._id}/cancel`, { reason: 'مرة ثانية' })).status,
    ).toBe(409);
    expect((await api(fx.t.ziad).put(`/governance/incoming/${d._id}`, { notes: 'ملاحظة' })).status).toBe(409);
    expect(
      (
        await api(fx.t.ziad).post(`/governance/incoming/${d._id}/refer`, {
          departmentId: String(fx.dept.sales._id),
        })
      ).status,
    ).toBe(409);
    // The record is still there with its number, and the next registration takes 002.
    expect((await api(fx.t.ziad).get(`/governance/incoming/${d._id}`)).body.code).toBe(NTC(1));
    expect((await register(fx.t.ziad)).code).toBe(NTC(2));
    expect(await GovIncoming.countDocuments()).toBe(2);
  });
});

describe('NUM2 G9 — after registration [DECISIONS §47 I4]', () => {
  it('only the summary, the notes and added files change; the sender, the original number, the dates, the subject and the code never do', async () => {
    const fx = await govSetup();
    const d = await register(fx.t.ziad, { summary: 'ملخص أول' });
    for (const field of [
      { senderName: 'جهة أخرى' },
      { originalNumber: 'X-1' },
      { code: NTC(9) },
      { subject: 'موضوع آخر' },
      { receivedDate: dayFromToday(-2) },
      { originalDate: dayFromToday(-4) },
    ]) {
      const res = await api(fx.t.ziad).put(`/governance/incoming/${d._id}`, field);
      expect(res.status, JSON.stringify(field)).toBe(400);
      expect(res.body.error.message).toMatch(/^لا تتغير الجهة المرسلة ولا رقمها الأصلي/);
    }
    const file = await govFile(fx.u.ziad, 'خطاب-وارد.pdf');
    const ok = await api(fx.t.ziad).put(`/governance/incoming/${d._id}`, {
      summary: 'ملخص معدّل',
      notes: 'ملاحظة داخلية',
      attachmentIds: [file],
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({
      code: NTC(1),
      summary: 'ملخص معدّل',
      notes: 'ملاحظة داخلية',
      senderName: DOC.senderName,
      originalNumber: DOC.originalNumber,
      subject: DOC.subject,
    });
    expect((ok.body as Body).files.map((f) => f.fileName)).toEqual(['خطاب-وارد.pdf']);
    expect((ok.body as Body).events.map((e) => e.type)).toEqual(['registered', 'edited', 'files_added']);
    expect((await Attachment.findById(file).lean())?.ownerType).toBe('gov_incoming');
    // The same values again change nothing and log nothing.
    const same = await api(fx.t.ziad).put(`/governance/incoming/${d._id}`, {
      summary: 'ملخص معدّل',
      attachmentIds: [file],
    });
    expect((same.body as Body).events).toHaveLength(3);
    expect((await getCode(NTC(1)))!.incoming).toEqual({
      originalNumber: DOC.originalNumber,
      senderName: DOC.senderName,
    });
  });
});

describe('NUM2 G9 — at most 20 files on a record [DECISIONS §47 I3]', () => {
  it('the cap counts the files the record holds, not only those of one request; a file already there is not counted twice', async () => {
    const fx = await govSetup();
    const files: string[] = [];
    for (let i = 0; i < 19; i++) files.push(await govFile(fx.u.ziad, `مرفق-${i + 1}.pdf`));
    const d = await register(fx.t.ziad, { attachmentIds: files });
    expect(d.files).toHaveLength(19);
    const [a, b] = [await govFile(fx.u.ziad, 'إضافي-1.pdf'), await govFile(fx.u.ziad, 'إضافي-2.pdf')];
    const over = await api(fx.t.ziad).put(`/governance/incoming/${d._id}`, { attachmentIds: [a, b] });
    expect(over.status).toBe(400);
    expect(over.body.error.message).toBe('المرفقات لا تتجاوز 20 ملفاً');
    expect(over.body.error.details).toEqual([
      { path: 'attachmentIds', message: 'المرفقات لا تتجاوز 20 ملفاً' },
    ]);
    expect((await Attachment.findById(a).lean())?.ownerType ?? null).toBeNull();
    // One more reaches 20; a file already on the record (in capitals too) adds nothing and is not refused.
    const twenty = await api(fx.t.ziad).put(`/governance/incoming/${d._id}`, {
      attachmentIds: [files[0]!.toUpperCase(), a],
    });
    expect(twenty.status, JSON.stringify(twenty.body)).toBe(200);
    expect((twenty.body as Body).files).toHaveLength(20);
    expect((twenty.body as Body).events.map((e) => [e.type, e.note])).toEqual([
      ['registered', NTC(1)],
      ['files_added', 'عدد الملفات: 1'],
    ]);
    const more = await api(fx.t.ziad).put(`/governance/incoming/${d._id}`, { attachmentIds: [b] });
    expect(more.status).toBe(400);
    expect(more.body.error.message).toBe('المرفقات لا تتجاوز 20 ملفاً');
    expect((await GovIncoming.findById(d._id).lean())!.attachmentIds).toHaveLength(20);
  });
});

describe('NUM2 G9 — the referral and who reads [DECISIONS §47 I6, I8]', () => {
  it('the referred department’s manager reads only what is referred to his department, is told of it, and loses it when it moves', async () => {
    const fx = await govSetup();
    const { omar, token: tOmar } = await opsManager(fx);
    const toSales = await register(fx.t.ziad, { referredDepartmentId: String(fx.dept.sales._id) });
    const toOps = await register(fx.t.ziad, {
      originalNumber: 'T-0200',
      referredDepartmentId: String(fx.dept.ops._id),
    });
    const none = await register(fx.t.ziad, { originalNumber: 'T-0300' });
    expect(toSales.events.map((e) => [e.type, e.departmentNameAr])).toEqual([
      ['registered', ''],
      ['referred', 'المبيعات'],
    ]);

    const sales = await api(fx.t.sultan).get('/governance/incoming');
    expect(sales.status).toBe(200);
    expect(codesIn(sales.body)).toEqual([toSales.code]);
    const opened = await api(fx.t.sultan).get(`/governance/incoming/${toSales._id}`);
    expect(opened.status).toBe(200);
    expect(opened.body.can).toEqual({ edit: false, refer: false, cancel: false });
    expect((await api(fx.t.sultan).get(`/governance/incoming/${toOps._id}`)).status).toBe(404);
    expect((await api(fx.t.sultan).get(`/governance/incoming/${none._id}`)).status).toBe(404);
    expect(codesIn((await api(tOmar).get('/governance/incoming')).body)).toEqual([toOps.code]);
    // Governance and the executive read all three.
    expect(codesIn((await api(fx.t.ziad).get('/governance/incoming')).body).sort()).toEqual(
      [toSales.code, toOps.code, none.code].sort(),
    );
    expect((await api(fx.t.ceo).get('/governance/incoming')).body.total).toBe(3);
    // I6: each referral tells the department's managers, in the platform.
    expect(
      await Notification.countDocuments({ type: 'gov.incoming.referred', userId: fx.u.sultan._id }),
    ).toBe(1);
    expect(await Notification.countDocuments({ type: 'gov.incoming.referred', userId: omar._id })).toBe(1);
    expect(await Notification.countDocuments({ type: 'gov.incoming.referred', userId: fx.u.reem._id })).toBe(
      0,
    );
    const n = await Notification.findOne({ type: 'gov.incoming.referred', userId: fx.u.sultan._id }).lean();
    expect(n?.link).toBe(`/governance/incoming/${toSales._id}`);

    // The referral moves to Operations: Sales loses it, Operations reads it and is told; the log keeps both.
    const moved = await api(fx.t.ziad).post(`/governance/incoming/${toSales._id}/refer`, {
      departmentId: String(fx.dept.ops._id),
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect((moved.body as Body).events.map((e) => [e.type, e.departmentNameAr])).toEqual([
      ['registered', ''],
      ['referred', 'المبيعات'],
      ['referred', 'التشغيل'],
    ]);
    expect((await api(fx.t.sultan).get(`/governance/incoming/${toSales._id}`)).status).toBe(404);
    expect(codesIn((await api(tOmar).get('/governance/incoming')).body).sort()).toEqual(
      [toSales.code, toOps.code].sort(),
    );
    expect(await Notification.countDocuments({ type: 'gov.incoming.referred', userId: omar._id })).toBe(2);
    const again = await api(fx.t.ziad).post(`/governance/incoming/${toSales._id}/refer`, {
      departmentId: String(fx.dept.ops._id),
    });
    expect(again.status).toBe(409);
    // The same department written in capitals is the same department.
    const upper = await api(fx.t.ziad).post(`/governance/incoming/${toSales._id}/refer`, {
      departmentId: String(fx.dept.ops._id).toUpperCase(),
    });
    expect(upper.status).toBe(409);
    expect(upper.body.error.message).toBe('المستند محال إلى هذه الإدارة');
    // Filters: the referred department, the state, the received period, the search.
    expect(
      codesIn(
        (await api(fx.t.ziad).get(`/governance/incoming?referredDepartmentId=${fx.dept.ops._id}`)).body,
      ).sort(),
    ).toEqual([toSales.code, toOps.code].sort());
    expect(
      (await api(fx.t.ziad).get(`/governance/incoming?q=${encodeURIComponent('T-0300')}`)).body.items,
    ).toHaveLength(1);
    expect(
      (await api(fx.t.ziad).get(`/governance/incoming?q=${encodeURIComponent(none.code.toLowerCase())}`)).body
        .items,
    ).toHaveLength(1);
    expect(
      (await api(fx.t.ziad).get(`/governance/incoming?q=${encodeURIComponent('الاثر')}`)).body.total,
    ).toBe(3);
    expect((await api(fx.t.ziad).get(`/governance/incoming?state=cancelled`)).body.total).toBe(0);
    expect((await api(fx.t.ziad).get(`/governance/incoming?from=${dayFromToday(0)}`)).body.total).toBe(0);
    expect(
      (await api(fx.t.ziad).get(`/governance/incoming?from=${dayFromToday(-1)}&to=${dayFromToday(-1)}`)).body
        .total,
    ).toBe(3);
  });

  it('the files open for the readers only', async () => {
    const fx = await govSetup();
    const { token: tOmar } = await opsManager(fx);
    const file = await govFile(fx.u.ziad, 'مرفق-وارد.pdf');
    await register(fx.t.ziad, { referredDepartmentId: String(fx.dept.sales._id), attachmentIds: [file] });
    expect((await api(fx.t.sultan).get(`/files/${file}/url`)).status).toBe(200);
    expect((await api(fx.t.ceo).get(`/files/${file}/url`)).status).toBe(200);
    expect((await api(fx.t.hamad).get(`/files/${file}/url`)).status).toBe(200);
    expect((await api(tOmar).get(`/files/${file}/url`)).status).toBe(403);
    expect((await api(fx.t.reem).get(`/files/${file}/url`)).status).toBe(403);
    expect((await api(fx.t.admin).get(`/files/${file}/url`)).status).toBe(403);
    // I4: no file of the record is ever deleted, not even by its uploader.
    expect([403, 409]).toContain((await api(fx.t.ziad).del(`/files/${file}`)).status);
    expect((await Attachment.findById(file).lean())?.deletedAt ?? null).toBeNull();
  });
});

describe('NUM2 G9 — each role’s doors [DECISIONS §47 I7, I8]', () => {
  it('Governance writes; the executive and department managers read; employees and the system admin are refused (403 before 400)', async () => {
    const fx = await govSetup();
    const { token: tOmar } = await opsManager(fx);
    const d = await register(fx.t.ziad, { referredDepartmentId: String(fx.dept.sales._id) });
    await register(fx.t.hamad, { originalNumber: 'T-0400' });
    const writes: [keyof GovFx['t'] | 'omar', RegExp][] = [
      ['ceo', /الإدارة التنفيذية تطّلع على الوارد ولا تقيّده/],
      ['sultan', /لقسم الحوكمة والرقابة فقط/],
      ['omar', /لقسم الحوكمة والرقابة فقط/],
      ['reem', /لقسم الحوكمة والرقابة فقط/],
      ['rashed', /لقسم الحوكمة والرقابة فقط/],
      ['admin', /لقسم الحوكمة والرقابة فقط/],
    ];
    for (const [who, msg] of writes) {
      const t = who === 'omar' ? tOmar : fx.t[who];
      for (const [method, path] of [
        ['post', '/governance/incoming'],
        ['put', `/governance/incoming/${d._id}`],
        ['post', `/governance/incoming/${d._id}/refer`],
        ['post', `/governance/incoming/${d._id}/cancel`],
      ] as const) {
        const res = await api(t)[method](path, {});
        expect(res.status, `${who} ${method} ${path}`).toBe(403);
        expect(res.body.error.message, who).toMatch(msg);
      }
    }
    // Reading: everyone outside Governance, the executive and the department managers is refused, the admin included.
    for (const who of ['reem', 'rashed', 'admin'] as const) {
      expect((await api(fx.t[who]).get('/governance/incoming')).status, who).toBe(403);
      expect((await api(fx.t[who]).get(`/governance/incoming/${d._id}`)).status, who).toBe(403);
    }
    for (const who of ['ziad', 'hamad', 'bassam', 'ceo'] as const)
      expect((await api(fx.t[who]).get('/governance/incoming')).body.total, who).toBe(2);
    expect((await api(fx.t.sultan).get('/governance/incoming')).body.total).toBe(1);
    expect((await api(tOmar).get('/governance/incoming')).body.total).toBe(0);
    // The menu entry and the page's own meta.
    for (const [who, show] of [
      ['ziad', true],
      ['ceo', true],
      ['sultan', true],
      ['reem', false],
      ['admin', false],
    ] as const)
      expect((await api(fx.t[who]).get('/governance/meta')).body.incoming, who).toBe(show);
    expect((await api(fx.t.ziad).get('/governance/incoming/meta')).body).toMatchObject({
      reader: true,
      writer: true,
      scope: 'all',
    });
    expect((await api(fx.t.ceo).get('/governance/incoming/meta')).body).toMatchObject({
      reader: true,
      writer: false,
      scope: 'all',
    });
    const mgr = (await api(fx.t.sultan).get('/governance/incoming/meta')).body;
    expect(mgr).toMatchObject({ reader: true, writer: false, scope: 'department' });
    expect(mgr.departments).toEqual([{ id: String(fx.dept.sales._id), nameAr: 'المبيعات' }]);
    expect((await api(fx.t.admin).get('/governance/incoming/meta')).body).toMatchObject({
      reader: false,
      writer: false,
      scope: null,
      departments: [],
    });
    // Nothing changed by the refused calls.
    expect(await GovIncoming.countDocuments()).toBe(2);
    expect(await DocumentCode.countDocuments({ classification: 'NTC-REC' })).toBe(2);
  });
});

describe('NUM2 G9 — the audit and the append-only log [DECISIONS §47 C12, I4]', () => {
  it('every write is audited, with the number’s own entries; the log and what identifies a record refuse every change at the model', async () => {
    const fx = await govSetup();
    const d = await register(fx.t.ziad, { referredDepartmentId: String(fx.dept.sales._id) });
    expect((await api(fx.t.ziad).put(`/governance/incoming/${d._id}`, { notes: 'ملاحظة' })).status).toBe(200);
    expect(
      (
        await api(fx.t.ziad).post(`/governance/incoming/${d._id}/refer`, {
          departmentId: String(fx.dept.ops._id),
        })
      ).status,
    ).toBe(200);
    expect(
      (await api(fx.t.ziad).post(`/governance/incoming/${d._id}/cancel`, { reason: 'قُيّد بالخطأ' })).status,
    ).toBe(200);
    const audits = await AuditLog.find({ resource: 'governance.incoming', resourceId: d._id })
      .sort({ _id: 1 })
      .lean();
    expect(audits.map((a) => a.action)).toEqual(['create', 'update', 'update', 'transition']);
    expect(audits[0]!.after).toMatchObject({
      code: NTC(1),
      originalNumber: DOC.originalNumber,
      senderName: DOC.senderName,
    });
    expect(
      (
        await AuditLog.find({ resource: 'coding.code', resourceId: NTC(1) })
          .sort({ _id: 1 })
          .lean()
      ).map((a) => a.action),
    ).toEqual(['create', 'transition']);
    expect(
      (await GovIncomingEvent.find({ incomingId: d._id }).sort({ at: 1, _id: 1 }).lean()).map((e) => e.type),
    ).toEqual(['registered', 'referred', 'edited', 'referred', 'cancelled']);
    const ev = (await GovIncomingEvent.findOne({ incomingId: d._id }).lean())!;
    await expect(
      GovIncomingEvent.updateOne({ _id: ev._id }, { $set: { note: 'نص آخر' } }).exec(),
    ).rejects.toThrow(/لا يُعدَّل/);
    await expect(GovIncomingEvent.deleteOne({ _id: ev._id }).exec()).rejects.toThrow(/لا يُحذف/);
    await expect(GovIncomingEvent.deleteMany({}).exec()).rejects.toThrow(/لا يُحذف/);
    await expect(
      GovIncoming.updateOne({ _id: d._id }, { $set: { originalNumber: 'X-1' } }).exec(),
    ).rejects.toThrow(/لا يُعدَّل/);
    await expect(GovIncoming.updateOne({ _id: d._id }, { $set: { code: NTC(9) } }).exec()).rejects.toThrow(
      /لا يُعدَّل/,
    );
    await expect(
      GovIncoming.updateOne({ _id: d._id }, { $set: { senderName: 'جهة أخرى' } }).exec(),
    ).rejects.toThrow(/لا يُعدَّل/);
    await expect(GovIncoming.deleteOne({ _id: d._id }).exec()).rejects.toThrow(/لا يُحذف/);
    expect(await GovIncomingEvent.countDocuments({ incomingId: d._id })).toBe(5);
    // The record's life at the model (review 2026-12-23): no un-cancel, no rewritten cancel, files only added.
    await expect(
      GovIncoming.updateOne({ _id: d._id }, { $set: { state: 'registered' } }).exec(),
    ).rejects.toThrow(/لا تتغير حالة القيد إلا إلى «ملغي»/);
    await expect(GovIncoming.updateOne({ _id: d._id }, { $unset: { state: 1 } }).exec()).rejects.toThrow(
      /لا تتغير حالة القيد/,
    );
    await expect(
      GovIncoming.updateOne({ _id: d._id }, { $set: { state: 'cancelled', cancelReason: 'سبب آخر' } }).exec(),
    ).rejects.toThrow(/يُلغى القيد المقيّد فقط/);
    await expect(
      GovIncoming.updateOne({ _id: d._id }, { $set: { cancelReason: 'سبب آخر' } }).exec(),
    ).rejects.toThrow(/بيانات الإلغاء تُكتب مع الإلغاء نفسه فقط/);
    await expect(
      GovIncoming.updateOne({ _id: d._id }, { $set: { attachmentIds: [] } }).exec(),
    ).rejects.toThrow(/المرفقات تُضاف فقط/);
    await expect(
      GovIncoming.updateOne({ _id: d._id }, { $pull: { attachmentIds: d._id } }).exec(),
    ).rejects.toThrow(/المرفقات تُضاف فقط/);
    await expect(
      GovIncoming.updateOne({ _id: d._id }, { originalNumber: 'X-1', $set: { notes: 'ملاحظة' } }).exec(),
    ).rejects.toThrow(/لا يُعدَّل/);
    const doc = (await GovIncoming.findById(d._id))!;
    doc.state = 'registered';
    await expect(doc.save()).rejects.toThrow(/لا يُعاد القيد الملغى/);
    expect(await GovIncoming.findById(d._id).lean()).toMatchObject({
      state: 'cancelled',
      cancelReason: 'قُيّد بالخطأ',
    });
    expect(await GovIncoming.findById(d._id).lean()).toMatchObject({
      code: NTC(1),
      originalNumber: DOC.originalNumber,
      state: 'cancelled',
    });
  });
});
