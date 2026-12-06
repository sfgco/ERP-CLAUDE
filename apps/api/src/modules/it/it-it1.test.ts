import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { AuditLog } from '../../core/audit/model';
import { Ticket } from '../tickets/model';
import { CsTransfer } from '../cs/model';
import { Offboarding } from '../hr/offboarding.model';
import { day, itAct, itApi as api, itOffboarding, itSetup, itTicket, itTransfer, support } from '../../test/itFixtures';
import { ItCase, ItEvent } from './model';

type Row = { sourceType: string; number: string; status: string; statusAr: string; stateAr: string; late: boolean; priorityAr: string; typeAr: string; rating: number | null };
const list = async (token: string, query = '') => (await api(token).get(`/it/support${query}`)).body as { items: Row[]; total: number; counts: Record<string, number>; targetsSet: boolean };
const find = async (token: string, number: string) => (await list(token, '?limit=200')).items.find((r) => r.number === number)!;

describe('IT it1 — roles and the inbox over the three sources [IT §7.1; EP §9; CS §6.7; HR §3.10.6; DECISIONS §32 Q1–Q4]', () => {
  it('the meta tells each person what he is: IT by membership, its manager by managing the department, the executive reads, everyone else nothing', async () => {
    const fx = await itSetup();
    const meta = async (token: string) => (await api(token).get('/it/meta')).body;
    expect(await meta(fx.t.faisal)).toMatchObject({ staff: true, manager: true, reader: true, executive: false });
    expect(await meta(fx.t.mohammed)).toMatchObject({ staff: true, manager: false, reader: true });
    expect(await meta(fx.t.ceo)).toMatchObject({ staff: false, manager: false, executive: true, reader: true });
    for (const who of [fx.t.omar, fx.t.khalid, fx.t.shahad, fx.t.admin, fx.t.muneera]) expect(await meta(who)).toMatchObject({ staff: false, manager: false, reader: false, people: [] });
    const m = await meta(fx.t.faisal);
    // «نوع الطلب: عطل، صلاحية، جهاز، شبكة، برنامج» · «الأولوية: عاجل، مرتفع، متوسط، منخفض» · «حالة الطلب: جديد، قيد التنفيذ، مكتمل، متعثر».
    expect(m.types.map((x: { labelAr: string }) => x.labelAr)).toEqual(['عطل', 'صلاحية', 'جهاز', 'شبكة', 'برنامج']);
    expect(m.priorities.map((x: { labelAr: string }) => x.labelAr)).toEqual(['عاجل', 'مرتفع', 'متوسط', 'منخفض']);
    expect(m.statuses.map((x: { labelAr: string }) => x.labelAr)).toEqual(['جديد', 'قيد التنفيذ', 'مكتمل', 'متعثر']);
    expect(m.people.map((p: { fullNameAr: string }) => p.fullNameAr).sort()).toEqual(['faisal', 'mohammed', 'turki']);
  });

  it('one inbox lists each source once, by its own number, with no second record: the ticket, the CS transfer and the end of service', async () => {
    const fx = await itSetup();
    const ticket = await itTicket(fx.t.omar);
    const other = await api(fx.t.omar).post('/tickets', { departmentCode: 'hr', type: 'inquiry', subject: 'رصيد الإجازات', body: 'كم رصيدي من الإجازات؟' });
    expect(other.status).toBe(201);
    const trf = await itTransfer(fx);
    const eos = await itOffboarding(fx);
    const res = await list(fx.t.mohammed);
    expect(res.items.map((r) => r.number).sort()).toEqual([ticket.number, trf.number, eos.number].sort());
    expect(res.items.find((r) => r.number === ticket.number)).toMatchObject({ sourceType: 'ticket', status: 'new', statusAr: 'جديد', stateAr: 'جديدة', priorityAr: 'مرتفع', typeAr: 'جهاز' });
    expect(res.items.find((r) => r.number === trf.number)).toMatchObject({ sourceType: 'cs_transfer', status: 'new', statusAr: 'جديد', priorityAr: 'مرتفع', typeAr: 'الحسابات' });
    expect(res.items.find((r) => r.number === eos.number)).toMatchObject({ sourceType: 'offboarding', status: 'new', stateAr: 'بانتظار إغلاق الحسابات' });
    expect(res.counts).toMatchObject({ new: 3, in_progress: 0, done: 0, stalled: 0 });
    // Reading creates nothing: IT's file appears only when IT writes to it.
    expect(await ItCase.countDocuments()).toBe(0);
    // Filters.
    expect((await list(fx.t.mohammed, '?source=ticket')).items).toHaveLength(1);
    expect((await list(fx.t.mohammed, '?type=device')).items.map((r) => r.number)).toEqual([ticket.number]);
    expect((await list(fx.t.mohammed, `?q=${encodeURIComponent('الطابعة')}`)).items.map((r) => r.number)).toEqual([ticket.number]);
    // The executive reads; nobody else.
    expect((await api(fx.t.ceo).get('/it/support')).status).toBe(200);
    for (const who of [fx.t.omar, fx.t.khalid, fx.t.shahad, fx.t.admin, fx.t.arwa]) {
      const r = await api(who).get('/it/support');
      expect(r.status).toBe(403);
      expect(r.body.error.message).toBe('وارد التقنية لموظفي التقنية ومديرها والإدارة التنفيذية');
    }
    // A record that is not IT's answers 404 in the inbox.
    expect((await support(fx.t.mohammed, 'ticket', other.body._id)).status).toBe(404);
    expect((await support(fx.t.mohammed, 'ticket', 'nope')).status).toBe(404);
    expect((await support(fx.t.mohammed, 'unknown', ticket._id)).status).toBe(404);
  });

  it('a ticket moves through its own workflow from the IT inbox: IT §7.1 words over the ticket states; «متعثر» needs a reason; only the requester closes and rates', async () => {
    const fx = await itSetup();
    const ticket = await itTicket(fx.t.omar);
    // The manager assigns (the ticket's own «إسناد»): «قيد التنفيذ», processing start recorded.
    const d0 = (await support(fx.t.faisal, 'ticket', ticket._id)).body;
    expect(d0.actions.map((a: { code: string }) => a.code)).toContain('assign');
    expect((await itAct(fx.t.faisal, 'ticket', ticket._id, { action: 'assign', values: {} })).body.error.message).toBe('الموظف المكلّف مطلوب');
    const assigned = await itAct(fx.t.faisal, 'ticket', ticket._id, { action: 'assign', values: { assigneeId: String(fx.u.mohammed._id) } });
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
    expect(assigned.body).toMatchObject({ status: 'in_progress', statusAr: 'قيد التنفيذ', stateAr: 'قيد المعالجة', assigneeName: 'mohammed' });
    expect((await Ticket.findById(ticket._id))!.processingStartedAt).toBeTruthy();
    // «متعثر» with its reason, then back.
    const noReason = await itAct(fx.t.mohammed, 'ticket', ticket._id, { action: 'stall' });
    expect(noReason.status).toBe(400);
    expect(noReason.body.error.message).toBe('اذكر السبب لـ«تعليق (متعثر)»');
    const stalled = await itAct(fx.t.mohammed, 'ticket', ticket._id, { action: 'stall', reason: 'بانتظار قطعة غيار من المورد' });
    expect(stalled.status, JSON.stringify(stalled.body)).toBe(200);
    expect(stalled.body).toMatchObject({ status: 'stalled', statusAr: 'متعثر' });
    expect((await list(fx.t.faisal, '?status=stalled')).items.map((r) => r.number)).toEqual([ticket.number]);
    await itAct(fx.t.mohammed, 'ticket', ticket._id, { action: 'resume' });
    // «تم الحل» needs the resolution; IT's word becomes «مكتمل».
    const noResolution = await itAct(fx.t.mohammed, 'ticket', ticket._id, { action: 'resolve', values: {} });
    expect(noResolution.status).toBe(400);
    expect(noResolution.body.error.message).toBe('ملخص الحل مطلوب');
    const resolved = await itAct(fx.t.mohammed, 'ticket', ticket._id, { action: 'resolve', values: { resolution: 'استُبدل خرطوش الحبر' } });
    expect(resolved.status, JSON.stringify(resolved.body)).toBe(200);
    expect(resolved.body).toMatchObject({ status: 'done', statusAr: 'مكتمل', stateAr: 'تم الحل' });
    // IT may not close: the step is not offered, and asking for it is refused with the reason.
    const close = await itAct(fx.t.faisal, 'ticket', ticket._id, { action: 'close' });
    expect(close.status).toBe(403);
    expect(close.body.error.message).toContain('الإجراء غير متاح لك الآن');
    // The requester closes from the portal with his rating; the inbox shows it.
    const closed = await api(fx.t.omar).post(`/tickets/${ticket._id}/transition`, { transition: 'close', rating: { score: 4, comment: 'شكراً' } });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    expect(await find(fx.t.faisal, ticket.number)).toMatchObject({ status: 'done', stateAr: 'مغلقة', rating: 4 });
    // IT's own log has a line per step taken from the inbox; the ticket keeps its own log.
    const log = (await support(fx.t.faisal, 'ticket', ticket._id)).body;
    expect(log.log.map((e: { to: string }) => e.to)).toEqual(['إسناد', 'تعليق (متعثر)', 'استئناف المعالجة', 'تم الحل']);
    expect(log.sourceLog.length).toBeGreaterThanOrEqual(5);
  });

  it('the requester never works his own request, even in IT; the request is not assigned to him', async () => {
    const fx = await itSetup();
    const own = await itTicket(fx.t.mohammed, { subject: 'لا أستطيع الدخول إلى البريد', fields: { itType: 'access' } });
    const d = (await support(fx.t.mohammed, 'ticket', own._id)).body;
    expect(d).toMatchObject({ actions: [], canEdit: false });
    const r = await itAct(fx.t.mohammed, 'ticket', own._id, { action: 'claim' });
    expect(r.status).toBe(403);
    expect(r.body.error.message).toBe('مقدم الطلب لا يعالج طلبه؛ يغلقه بعد التأكد من الحل');
    expect((await api(fx.t.mohammed).patch(`/it/support/ticket/${own._id}`, { notes: 'ملاحظة' })).status).toBe(403);
    const toSelf = await itAct(fx.t.faisal, 'ticket', own._id, { action: 'assign', values: { assigneeId: String(fx.u.mohammed._id) } });
    expect(toSelf.status).toBe(400);
    expect(toSelf.body.error.message).toBe('لا يُسند الطلب إلى من رفعه');
    // A colleague claims it from the department queue.
    const claimed = await itAct(fx.t.turki, 'ticket', own._id, { action: 'claim' });
    expect(claimed.status, JSON.stringify(claimed.body)).toBe(200);
    expect(claimed.body).toMatchObject({ status: 'in_progress', assigneeName: 'turki' });
  });

  it('«متأخر» only on a rule: none while the target hours are empty; the priority\'s target or the source\'s own date once set', async () => {
    const fx = await itSetup();
    const ticket = await itTicket(fx.t.omar);
    await Ticket.collection.updateOne({ _id: new Types.ObjectId(ticket._id) }, { $set: { createdAt: new Date(Date.now() - 5 * 3600_000) } });
    expect((await find(fx.t.faisal, ticket.number)).late).toBe(false);
    expect((await list(fx.t.faisal)).targetsSet).toBe(false);
    // The manager sets «مرتفع» to 4 hours: the ticket five hours old is late; «عاجل» empty changes nothing.
    const set = await api(fx.t.faisal).put('/it/settings/it.support.targetHours', { value: { high: 4, urgent: null } });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(await find(fx.t.faisal, ticket.number)).toMatchObject({ late: true });
    expect((await list(fx.t.faisal, '?late=true')).items.map((r) => r.number)).toEqual([ticket.number]);
    // Done is never late.
    await itAct(fx.t.faisal, 'ticket', ticket._id, { action: 'assign', values: { assigneeId: String(fx.u.turki._id) } });
    await itAct(fx.t.turki, 'ticket', ticket._id, { action: 'resolve', values: { resolution: 'أُعيد تشغيل الطابعة' } });
    expect((await find(fx.t.faisal, ticket.number)).late).toBe(false);
    // The source's own date: a transfer whose target date passed, an end of service past its last working day.
    const trf = await itTransfer(fx, { targetDate: day(1) });
    expect((await find(fx.t.faisal, trf.number)).late).toBe(false);
    await CsTransfer.updateOne({ _id: trf._id }, { $set: { targetDate: day(-2) } });
    expect(await find(fx.t.faisal, trf.number)).toMatchObject({ late: true });
    const eos = await itOffboarding(fx, fx.u.salem, day(-3));
    expect(await find(fx.t.faisal, eos.number)).toMatchObject({ late: true });
    const fresh = await itOffboarding(fx, fx.u.omar, day(5));
    expect(await find(fx.t.faisal, fresh.number)).toMatchObject({ late: false });
  });

  it('a Customer Service transfer is received by IT through CS\'s own steps; only Customer Service closes it', async () => {
    const fx = await itSetup();
    const trf = await itTransfer(fx);
    const d = (await support(fx.t.mohammed, 'cs_transfer', trf._id)).body;
    expect(d.actions.map((a: { code: string }) => a.code)).toContain('take');
    expect(d.facts.map((f: { labelAr: string }) => f.labelAr)).toContain('موضوع الإحالة');
    expect((await itAct(fx.t.mohammed, 'cs_transfer', trf._id, { action: 'take' })).status).toBe(200);
    const started = await itAct(fx.t.mohammed, 'cs_transfer', trf._id, { action: 'start' });
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    expect(started.body).toMatchObject({ status: 'in_progress', assigneeName: 'mohammed' });
    const noResult = await itAct(fx.t.mohammed, 'cs_transfer', trf._id, { action: 'complete', values: {} });
    expect(noResult.status).toBe(400);
    expect(noResult.body.error.message).toBe('نتيجة المعالجة مطلوب');
    const done = await itAct(fx.t.mohammed, 'cs_transfer', trf._id, { action: 'complete', values: { result: 'أُعيد ضبط رقم الجوال في الحساب ووصل الرمز' } });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.status).toBe('done');
    expect((await CsTransfer.findById(trf._id))!.result).toBe('أُعيد ضبط رقم الجوال في الحساب ووصل الرمز');
    // Closing is Customer Service's.
    const close = await itAct(fx.t.faisal, 'cs_transfer', trf._id, { action: 'close' });
    expect(close.status).toBe(403);
  });

  it('the end of service: the accounts on the list are ticked or the note says why, then HR\'s own step is confirmed; the leaving employee never confirms his own', async () => {
    const fx = await itSetup();
    const eos = await itOffboarding(fx);
    const d = (await support(fx.t.mohammed, 'offboarding', eos._id)).body;
    expect(d.checklist.map((c: { labelAr: string }) => c.labelAr)).toEqual(['البريد الإلكتروني', 'حساب النظام', 'الشبكة والطابعات', 'الأنظمة الأخرى']);
    expect(d.actions.map((a: { code: string }) => a.code)).toEqual(['confirm']);
    // Nothing ticked and no note: refused, naming what is open.
    const early = await itAct(fx.t.mohammed, 'offboarding', eos._id, { action: 'confirm', values: { assetsReturned: true } });
    expect(early.status).toBe(400);
    expect(early.body.error.message).toBe('لم تؤشَّر: البريد الإلكتروني، حساب النظام، الشبكة والطابعات، الأنظمة الأخرى — أغلقها في القائمة أو اذكر السبب في الملاحظة');
    // An item not on the list is refused with its name.
    const bad = await api(fx.t.mohammed).patch(`/it/support/offboarding/${eos._id}`, { checklist: [{ code: 'vpn', done: true }] });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toBe('البند «vpn» ليس في قائمة الحسابات (البند 1)');
    const ticked = await api(fx.t.mohammed).patch(`/it/support/offboarding/${eos._id}`, {
      checklist: [
        { code: 'email', done: true },
        { code: 'system_account', done: true },
        { code: 'network_printers', done: true },
      ],
    });
    expect(ticked.status, JSON.stringify(ticked.body)).toBe(200);
    expect(ticked.body.checklist.filter((c: { done: boolean }) => c.done)).toHaveLength(3);
    expect((await itAct(fx.t.mohammed, 'offboarding', eos._id, { action: 'confirm' })).body.error.message).toContain('لم تؤشَّر: الأنظمة الأخرى');
    const ok = await itAct(fx.t.mohammed, 'offboarding', eos._id, { action: 'confirm', note: 'لا أنظمة أخرى لدى الموظف', values: { assetsReturned: true } });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ status: 'done', statusAr: 'مكتمل', actions: [] });
    const o = (await Offboarding.findById(eos._id))!;
    expect(o.steps?.it_closure?.done).toBe(true);
    expect(o.it).toMatchObject({ note: 'لا أنظمة أخرى لدى الموظف', assetsReturned: true });
    // The list does not change after the confirmation.
    expect((await api(fx.t.mohammed).patch(`/it/support/offboarding/${eos._id}`, { checklist: [{ code: 'other_systems', done: true }] })).status).toBe(400);
    // HR's own IT queue still answers and no longer lists it.
    expect((await api(fx.t.mohammed).get('/it/offboarding')).body.items).toHaveLength(0);
    // An IT member who is leaving does not confirm his own closure.
    const own = await itOffboarding(fx, fx.u.turki);
    expect((await support(fx.t.turki, 'offboarding', own._id)).body.actions).toEqual([]);
    const self = await itAct(fx.t.turki, 'offboarding', own._id, { action: 'confirm', note: 'تم' });
    expect(self.status).toBe(403);
    expect(self.body.error.message).toBe('لا يعمل الموظف على طلبه أو إنهاء خدمته بنفسه');
  });

  it('who before what: a caller without the right is refused (403) whatever he sent; the executive reads and never acts', async () => {
    const fx = await itSetup();
    const ticket = await itTicket(fx.t.omar);
    for (const who of [fx.t.omar, fx.t.khalid, fx.t.shahad, fx.t.admin]) {
      expect((await itAct(who, 'ticket', ticket._id, { action: '' })).status).toBe(403);
      expect((await api(who).patch(`/it/support/ticket/${ticket._id}`, { notes: 5 })).status).toBe(403);
      expect((await api(who).put('/it/settings/it.support.targetHours', { value: 'x' })).status).toBe(403);
      expect((await api(who).get('/it/support?page=0')).status).toBe(403);
      expect((await api(who).get('/it/settings')).status).toBe(403);
    }
    // The executive: reads the inbox, the file and the settings; every write is refused with the reason.
    expect((await api(fx.t.ceo).get('/it/settings')).body.canEdit).toBe(false);
    const d = (await support(fx.t.ceo, 'ticket', ticket._id)).body;
    expect(d).toMatchObject({ actions: [], canEdit: false });
    const exec = await itAct(fx.t.ceo, 'ticket', ticket._id, { action: 'assign', values: {} });
    expect(exec.status).toBe(403);
    expect(exec.body.error.message).toBe('الإدارة التنفيذية تطّلع على وارد التقنية ولا تعمل عليه');
    // IT staff: the role passes, then the body is read (400); the settings are the manager's.
    expect((await itAct(fx.t.mohammed, 'ticket', ticket._id, { action: '' })).status).toBe(400);
    expect((await api(fx.t.mohammed).patch(`/it/support/ticket/${ticket._id}`, { notes: 5 })).status).toBe(400);
    expect((await api(fx.t.mohammed).get('/it/support?page=0')).status).toBe(400);
    const staffSet = await api(fx.t.mohammed).put('/it/settings/it.support.targetHours', { value: { high: 4 } });
    expect(staffSet.status).toBe(403);
    expect(staffSet.body.error.message).toBe('إعدادات التقنية لمدير التقنية');
    // The manager's values are checked with a reason.
    const bad = await api(fx.t.faisal).put('/it/settings/it.support.targetHours', { value: { high: 0 } });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toBe('ساعة واحدة على الأقل');
    const dup = await api(fx.t.faisal).put('/it/settings/it.offboarding.checklist', { value: [{ code: 'email', labelAr: 'البريد' }, { code: 'email', labelAr: 'البريد مرة أخرى' }] });
    expect(dup.status).toBe(400);
    expect(dup.body.error.message).toBe('رمز مكرر في القائمة');
    expect((await api(fx.t.faisal).put('/it/settings/general.organizationNameAr', { value: 'x' })).status).toBe(404);
  });

  it('every write is audited and IT\'s log is append-only; the settings ship empty and provisional', async () => {
    const fx = await itSetup();
    const ticket = await itTicket(fx.t.omar);
    const s = (await api(fx.t.faisal).get('/it/settings')).body;
    expect(s.canEdit).toBe(true);
    expect(s.items.find((i: { key: string }) => i.key === 'it.support.targetHours')).toMatchObject({ value: {}, provisional: true });
    expect(s.items.find((i: { key: string }) => i.key === 'it.offboarding.checklist')).toMatchObject({ provisional: true });
    const n = await api(fx.t.mohammed).patch(`/it/support/ticket/${ticket._id}`, { notes: 'الطابعة في الطابق الثاني' });
    expect(n.status, JSON.stringify(n.body)).toBe(200);
    expect(n.body.notes).toBe('الطابعة في الطابق الثاني');
    expect(await AuditLog.exists({ resource: 'it_case', resourceId: `ticket:${ticket._id}`, action: 'create' })).toBeTruthy();
    await api(fx.t.mohammed).patch(`/it/support/ticket/${ticket._id}`, { notes: 'الطابعة في الطابق الثالث' });
    expect(await AuditLog.exists({ resource: 'it_case', resourceId: `ticket:${ticket._id}`, action: 'update' })).toBeTruthy();
    expect(await ItEvent.countDocuments({ sourceId: ticket._id, type: 'notes' })).toBe(2);
    expect(await ItCase.countDocuments()).toBe(1);
    // The same notes again change nothing and log nothing.
    await api(fx.t.mohammed).patch(`/it/support/ticket/${ticket._id}`, { notes: 'الطابعة في الطابق الثالث' });
    expect(await ItEvent.countDocuments({ sourceId: ticket._id, type: 'notes' })).toBe(2);
    // The checklist belongs to an end of service only.
    const wrong = await api(fx.t.mohammed).patch(`/it/support/ticket/${ticket._id}`, { checklist: [{ code: 'email', done: true }] });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.message).toBe('قائمة إغلاق الحسابات لإنهاء الخدمة فقط');
    await api(fx.t.faisal).put('/it/settings/it.support.targetHours', { value: { urgent: 2 } });
    expect(await AuditLog.exists({ resource: 'settings', resourceId: 'it.support.targetHours' })).toBeTruthy();
  });
});
