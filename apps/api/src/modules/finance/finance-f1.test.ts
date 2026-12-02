import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, testApp } from '../../test/helpers';
import { day, finApi as api, finSetup, invoiceBody, makeEmployee, send, sentInvoice, upload } from '../../test/financeFixtures';
import { AuditLog } from '../../core/audit/model';
import { Notification } from '../../core/notifications/model';
import { Outbox } from '../../core/outbox/model';
import { Party, PartyBankChange } from '../../core/parties/model';
import { StageLog } from '../../core/workflow/model';
import { FinDelegate, FinRequest, FinRequestEvent } from './requests.model';

const paths = (res: { body: { error?: { details?: { path: string }[] } } }) => (res.body.error?.details ?? []).map((d) => d.path).sort();

describe('Finance F1 — «طلب مالي جديد» [FIN §3, §4 أ, §5, §13, §15; DECISIONS §29 Q5, Q6, Q23]', () => {
  it('a department manager saves a draft, completes it and sends it: number, state, log, notification to Finance, audit and event', async () => {
    const fx = await finSetup();
    // Only department managers and delegates raise requests (FIN §12).
    expect((await api(fx.t.turki).post('/finance/requests', { typeCode: 'supplier_invoice' })).status).toBe(403);
    expect((await api(fx.t.shahad).post('/finance/requests', { typeCode: 'supplier_invoice' })).status).toBe(403);
    // A draft needs nothing but the will to start («مسودة: لم يتم إرسال الطلب»).
    const draft = await api(fx.t.khalid).post('/finance/requests', { typeCode: 'supplier_invoice' });
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    expect(draft.body.number).toMatch(/^FRQ-\d{4}-\d{5}$/);
    expect(draft.body).toMatchObject({ state: 'draft', stateAr: 'مسودة', departmentAr: 'التشغيل', requesterName: fx.u.khalid.displayNameAr, typeAr: 'فاتورة مورد', priorityAr: 'عادي', side: 'manager', can: { edit: true, send: true, remove: true } });
    const id = draft.body._id as string;
    // Sending an incomplete draft names every missing field.
    const early = await send(fx.t.khalid, id);
    expect(early.status).toBe(400);
    expect(paths(early)).toEqual(['attachments', 'description', 'dueDate', 'invoiceDate', 'supplier', 'supplierInvoiceNumber', 'totalHalalas']);
    const body = await invoiceBody(fx, fx.t.khalid);
    const edited = await api(fx.t.khalid).patch(`/finance/requests/${id}`, body);
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body).toMatchObject({ supplier: { partyId: String(fx.p.paper._id), name: 'مؤسسة ورق تجريبية' }, supplierInvoiceNumber: 'INV-1001', claimed: { netHalalas: 100_000, vatRateBp: 1500, vatHalalas: 15_000, totalHalalas: 115_000 }, attachmentCount: 1 });
    expect(edited.body.attachments[0]).toMatchObject({ kind: 'invoice', kindAr: 'الفاتورة', fileName: 'invoice.pdf' });
    const sent = await send(fx.t.khalid, id);
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body).toMatchObject({ state: 'sent', stateAr: 'مرسل للمالية', sentByName: fx.u.khalid.displayNameAr, can: { edit: false, send: false, remove: false } });
    expect(sent.body.actions.map((a: { code: string }) => a.code)).toEqual(['withdraw']);
    // «يرسل إشعاراً للمالية»: every Finance user, nobody else.
    for (const who of [fx.u.aziz, fx.u.shahad, fx.u.jawaher]) expect(await Notification.exists({ userId: who._id, type: 'finance.request.received', 'data.requestId': id })).toBeTruthy();
    for (const who of [fx.u.khalid, fx.u.ceo, fx.u.lama]) expect(await Notification.exists({ userId: who._id, type: 'finance.request.received' })).toBeFalsy();
    expect(await Outbox.exists({ type: 'finance.request.submitted', aggregateId: id, 'payload.totalHalalas': 115_000 })).toBeTruthy();
    expect(await StageLog.countDocuments({ recordType: 'fin_request', recordId: id, transition: 'send', fromState: 'draft', toState: 'sent' })).toBe(1);
    expect(await AuditLog.countDocuments({ resource: 'finance.requests', resourceId: id })).toBe(3);
    // «يسجل النظام اسم من قام بكل إجراء وتاريخه … مع الاحتفاظ بسجل التعديلات».
    expect(sent.body.log.map((l: { labelAr: string }) => l.labelAr)).toEqual(['إنشاء المسودة', 'تعديل البيانات', 'إرسال إلى المالية']);
    expect(sent.body.log.every((l: { byName: string }) => l.byName === fx.u.khalid.displayNameAr)).toBe(true);
    // After sending, the department's data is frozen: no edit, no delete.
    expect((await api(fx.t.khalid).patch(`/finance/requests/${id}`, { description: 'تغيير' })).status).toBe(400);
    expect((await api(fx.t.khalid).del(`/finance/requests/${id}`)).status).toBe(400);
    expect(await FinRequestEvent.countDocuments({ requestId: id })).toBe(3);
  });

  it('every field of the form is checked against its master record', async () => {
    const fx = await finSetup();
    const post = (body: Record<string, unknown>) => api(fx.t.khalid).post('/finance/requests', body);
    expect((await post({ typeCode: 'no_such_type' })).status).toBe(400);
    expect((await post({ typeCode: 'supplier_invoice', surprise: 1 })).status).toBe(400);
    // «اسم المورد»: a supplier of the party master — not a customer-only party, not an inactive one, not two at once.
    expect((await post({ supplier: { partyId: String(fx.p.client._id) } })).status).toBe(400);
    await Party.updateOne({ _id: fx.p.fuel._id }, { $set: { status: 'inactive' } });
    expect((await post({ supplier: { partyId: String(fx.p.fuel._id) } })).status).toBe(400);
    expect((await post({ supplier: { partyId: String(fx.p.paper._id), proposed: { name: 'مورد آخر' } } })).status).toBe(400);
    expect((await post({ supplier: { proposed: { name: 'مورد مقترح', vatNumber: '12345' } } })).status).toBe(400);
    expect((await post({ netHalalas: 10.5 })).status).toBe(400);
    expect((await post({ netHalalas: -1 })).status).toBe(400);
    expect((await post({ priority: 'asap' })).status).toBe(400);
    expect((await post({ invoiceDate: '03-12-2026' })).status).toBe(400);
    expect((await post({ costCentreId: '0123456789abcdef01234567' })).status).toBe(400);
    expect((await post({ projectRef: { type: 'marketing_project', id: 'MKP-2026-99999' } })).status).toBe(400);
    expect((await post({ projectRef: { type: 'employee', id: 'EMP-1' } })).status).toBe(400);
    // A file someone else uploaded cannot be attached.
    const foreign = await upload(fx.t.lama);
    expect((await post({ attachments: [{ attachmentId: foreign, kind: 'invoice' }] })).status).toBe(400);
    const mine = await upload(fx.t.khalid);
    expect((await post({ attachments: [{ attachmentId: mine, kind: 'photo' }] })).status).toBe(400);
    expect((await post({ attachments: [{ attachmentId: mine, kind: 'invoice' }, { attachmentId: mine, kind: 'quote' }] })).status).toBe(400);
    // Another department's manager cannot raise for Operations.
    expect((await api(fx.t.lama).post('/finance/requests', { departmentId: String(fx.dept.ops._id) })).status).toBe(403);
    // The arithmetic of the invoice and its dates are checked when sending.
    const wrongTotal = await post(await invoiceBody(fx, fx.t.khalid, { totalHalalas: 115_001 }));
    const r1 = await send(fx.t.khalid, wrongTotal.body._id);
    expect(r1.status).toBe(400);
    expect(paths(r1)).toEqual(['totalHalalas']);
    const wrongDates = await post(await invoiceBody(fx, fx.t.khalid, { dueDate: day(-10) }));
    expect(paths(await send(fx.t.khalid, wrongDates.body._id))).toEqual(['dueDate']);
    // «فاتورة مورد» without the invoice file itself is not complete, whatever else is attached.
    const noInvoiceFile = await post(await invoiceBody(fx, fx.t.khalid, { attachments: [{ attachmentId: mine, kind: 'quote' }] }));
    expect(paths(await send(fx.t.khalid, noInvoiceFile.body._id))).toEqual(['attachments']);
    expect(await FinRequest.countDocuments({ state: 'sent' })).toBe(0);
  });

  it('«يمنع النظام تكرار رقم الفاتورة للمورد نفسه»: blocked whatever the typing; the same amount is a warning the sender answers', async () => {
    const fx = await finSetup();
    const first = await sentInvoice(fx, fx.t.khalid);
    // The same supplier and the same number, typed differently, from another department: blocked.
    const again = await api(fx.t.lama).post('/finance/requests', await invoiceBody(fx, fx.t.lama, { supplierInvoiceNumber: 'inv - ١٠٠١', netHalalas: 50_000, vatHalalas: 7_500, totalHalalas: 57_500 }));
    const blocked = await send(fx.t.lama, again.body._id);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.details).toMatchObject({ kind: 'duplicate_invoice', number: first.number });
    // A confirmation reason never lifts the block.
    expect((await send(fx.t.lama, again.body._id, { duplicateConfirmReason: 'ليست مكررة' })).status).toBe(409);
    // Another number, the same supplier and the same total: a warning that needs a reason [FIN §13].
    const sameAmount = await api(fx.t.khalid).post('/finance/requests', await invoiceBody(fx, fx.t.khalid, { supplierInvoiceNumber: 'INV-1002' }));
    const warned = await send(fx.t.khalid, sameAmount.body._id);
    expect(warned.status).toBe(409);
    expect(warned.body.error.details).toMatchObject({ kind: 'duplicate_amount', matches: [{ number: first.number, supplierInvoiceNumber: 'INV-1001' }] });
    const confirmed = await send(fx.t.khalid, sameAmount.body._id, { duplicateConfirmReason: 'فاتورة الشهر التالي بالمبلغ نفسه' });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    expect(confirmed.body.duplicate.confirmedReason).toBe('فاتورة الشهر التالي بالمبلغ نفسه');
    expect(confirmed.body.duplicateMatches).toEqual([expect.objectContaining({ number: first.number })]);
    // Another supplier with the same number is not a duplicate.
    await Party.updateOne({ _id: fx.p.fuel._id }, { $set: { status: 'active' } });
    const other = await sentInvoice(fx, fx.t.khalid, { supplier: { partyId: String(fx.p.fuel._id) }, netHalalas: 20_000, vatHalalas: 3_000, totalHalalas: 23_000 });
    expect(other.state).toBe('sent');
    // «ملغي» frees the invoice number (Q23): the blocked request can now be sent.
    expect((await api(fx.t.khalid).post(`/finance/requests/${first._id}/actions`, { action: 'withdraw', reason: 'رُفعت بالخطأ' })).status).toBe(200);
    expect((await send(fx.t.lama, again.body._id)).status).toBe(200);
  });

  it('a proposed supplier is matched to the party master by its official number, or by its normalised name', async () => {
    const fx = await finSetup();
    await sentInvoice(fx, fx.t.khalid);
    // The department typed the supplier by hand with the VAT number of a registered party: it is that party.
    const typed = await api(fx.t.lama).post('/finance/requests', await invoiceBody(fx, fx.t.lama, { supplier: { proposed: { name: 'ورق تجريبية', vatNumber: '311111111100003' } }, netHalalas: 1_000, vatHalalas: 150, totalHalalas: 1_150 }));
    expect(typed.status).toBe(201);
    expect((await send(fx.t.lama, typed.body._id)).body.error.details).toMatchObject({ kind: 'duplicate_invoice' });
    // A supplier nobody registered: compared by name, flagged for the reviewer, never added to the master by a department.
    const before = await Party.countDocuments({});
    const a = await sentInvoice(fx, fx.t.khalid, { supplier: { proposed: { name: 'مؤسسة الإمداد التجريبية' } }, supplierInvoiceNumber: 'A-77', netHalalas: 30_000, vatHalalas: 4_500, totalHalalas: 34_500 });
    expect((await api(fx.t.khalid).get(`/finance/requests/${a._id}`)).body).toMatchObject({ flags: ['supplier_proposed'], supplier: { partyId: null, name: 'مؤسسة الإمداد التجريبية', proposed: { name: 'مؤسسة الإمداد التجريبية' } } });
    const b = await api(fx.t.lama).post('/finance/requests', await invoiceBody(fx, fx.t.lama, { supplier: { proposed: { name: 'مؤسسه الامداد التجريبيه' } }, supplierInvoiceNumber: 'a77', netHalalas: 1_000, vatHalalas: 150, totalHalalas: 1_150 }));
    expect((await send(fx.t.lama, b.body._id)).status).toBe(409);
    expect(await Party.countDocuments({})).toBe(before);
  });

  it('each side sees only what is its own: a department its requests, Finance and the executive what was sent, nobody else anything', async () => {
    const fx = await finSetup();
    const opsSent = await sentInvoice(fx, fx.t.khalid);
    const opsDraft = (await api(fx.t.khalid).post('/finance/requests', { typeCode: 'other', description: 'مسودة لم تُرسل' })).body;
    const mktSent = await sentInvoice(fx, fx.t.lama, { supplierInvoiceNumber: 'M-1', netHalalas: 40_000, vatHalalas: 6_000, totalHalalas: 46_000 });
    const numbers = async (token: string, query = '') => (await api(token).get(`/finance/requests${query}`)).body.items.map((i: { number: string }) => i.number).sort();
    expect(await numbers(fx.t.khalid)).toEqual([opsSent.number, opsDraft.number].sort());
    expect(await numbers(fx.t.lama)).toEqual([mktSent.number]);
    expect((await api(fx.t.lama).get(`/finance/requests/${opsSent._id}`)).status).toBe(404);
    // Finance and the executive: everything sent, no draft.
    for (const token of [fx.t.shahad, fx.t.aziz, fx.t.ceo]) {
      expect(await numbers(token)).toEqual([opsSent.number, mktSent.number].sort());
      expect((await api(token).get(`/finance/requests/${opsDraft._id}`)).status).toBe(404);
      const seen = await api(token).get(`/finance/requests/${opsSent._id}`);
      expect(seen.status).toBe(200);
      // Nobody outside the department edits, sends or withdraws its request.
      expect(seen.body).toMatchObject({ can: { edit: false, send: false, remove: false }, actions: [] });
      expect((await api(token).patch(`/finance/requests/${opsSent._id}`, { notes: 'x' })).status).toBe(403);
      expect((await api(token).post(`/finance/requests/${opsSent._id}/actions`, { action: 'withdraw', reason: 'x' })).status).toBe(403);
    }
    expect((await api(fx.t.shahad).get('/finance/requests/0123456789abcdef01234567')).status).toBe(404);
    // Filters and search [FIN §13 «بحث برقم الفاتورة أو المورد … أو القسم»].
    expect(await numbers(fx.t.shahad, `?departmentId=${String(fx.dept.marketing._id)}`)).toEqual([mktSent.number]);
    expect(await numbers(fx.t.shahad, '?q=m1')).toEqual([mktSent.number]);
    expect(await numbers(fx.t.shahad, `?q=${encodeURIComponent('ورق تجريبيه')}`)).toEqual([opsSent.number, mktSent.number].sort());
    expect(await numbers(fx.t.shahad, `?q=${opsSent.number}`)).toEqual([opsSent.number]);
    expect(await numbers(fx.t.shahad, '?state=under_review')).toEqual([]);
    expect(await numbers(fx.t.shahad, `?partyId=${String(fx.p.paper._id)}`)).toEqual([opsSent.number, mktSent.number].sort());
    expect(await numbers(fx.t.khalid, `?partyId=${String(fx.p.paper._id)}`)).toEqual([]);
    // The Finance manager is also the manager of the Finance department: «طلبات قسمي» is its own requests only.
    expect(await numbers(fx.t.aziz, '?view=department')).toEqual([]);
    // The system admin, HR and a plain employee have no Finance reach at all (FIN §12).
    for (const token of [fx.t.admin, fx.t.huda, fx.t.turki]) {
      expect((await api(token).get('/finance/requests')).status).toBe(403);
      expect((await api(token).get(`/finance/requests/${opsSent._id}`)).status).toBe(404);
    }
    // The request's file follows the request: Marketing cannot download an Operations invoice.
    const file = (await api(fx.t.khalid).get(`/finance/requests/${opsSent._id}`)).body.attachments[0].attachmentId;
    expect((await request(testApp()).get(`/api/v1/files/${file}/url`).set(auth(fx.t.lama))).status).toBe(403);
    expect((await request(testApp()).get(`/api/v1/files/${file}/url`).set(auth(fx.t.shahad))).status).toBe(200);
  });

  it('«ملغي»: only the department manager withdraws, with a reason, before the decision', async () => {
    const fx = await finSetup();
    const r = await sentInvoice(fx, fx.t.khalid);
    const act = (token: string, body: Record<string, unknown>) => api(token).post(`/finance/requests/${r._id}/actions`, body);
    expect((await act(fx.t.khalid, { action: 'withdraw' })).status).toBe(400);
    expect((await act(fx.t.khalid, { action: 'approve' })).status).toBe(400);
    expect((await act(fx.t.lama, { action: 'withdraw', reason: 'x' })).status).toBe(404);
    const done = await act(fx.t.khalid, { action: 'withdraw', reason: 'فاتورة خاطئة' });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body).toMatchObject({ state: 'cancelled', stateAr: 'ملغي', withdrawal: { reason: 'فاتورة خاطئة' }, actions: [] });
    expect(await Notification.exists({ userId: fx.u.shahad._id, type: 'finance.request.withdrawn' })).toBeTruthy();
    expect(await Outbox.exists({ type: 'finance.request.withdrawn', aggregateId: r._id })).toBeTruthy();
    expect((await act(fx.t.khalid, { action: 'withdraw', reason: 'مرة ثانية' })).status).toBe(400);
    expect((await act(fx.t.khalid, { action: 'send' })).status).toBe(400);
    expect((await FinRequest.findById(r._id).lean())?.dupKey).toBeUndefined();
    // A draft is deleted, not withdrawn; a deleted draft is gone from the list.
    const draft = (await api(fx.t.khalid).post('/finance/requests', {})).body;
    expect((await api(fx.t.lama).del(`/finance/requests/${draft._id}`)).status).toBe(404);
    expect((await api(fx.t.khalid).del(`/finance/requests/${draft._id}`)).status).toBe(200);
    expect((await api(fx.t.khalid).get(`/finance/requests/${draft._id}`)).status).toBe(404);
  });

  it('«الموظف المفوض» (Q5): named by the manager from the department, prepares and never sends; the delegation ends', async () => {
    const fx = await finSetup();
    const name = (token: string, body: Record<string, unknown>) => api(token).post('/finance/delegates', body);
    expect((await name(fx.t.lama, { userId: String(fx.u.turki._id) })).status).toBe(400); // not her department's employee
    expect((await name(fx.t.lama, { userId: String(fx.u.turki._id), departmentId: String(fx.dept.ops._id) })).status).toBe(403);
    expect((await name(fx.t.turki, { userId: String(fx.u.omar._id), departmentId: String(fx.dept.ops._id) })).status).toBe(403);
    expect((await name(fx.t.shahad, { userId: String(fx.u.jawaher._id), departmentId: String(fx.dept.finance._id) })).status).toBe(403);
    expect((await name(fx.t.khalid, { userId: String(fx.u.khalid._id) })).status).toBe(400);
    expect((await name(fx.t.khalid, { userId: String(fx.u.turki._id), until: day(-1) })).status).toBe(400);
    const named = await name(fx.t.khalid, { userId: String(fx.u.turki._id), until: day(30) });
    expect(named.status, JSON.stringify(named.body)).toBe(201);
    expect(named.body.items).toEqual([expect.objectContaining({ fullNameAr: fx.u.turki.displayNameAr, departmentAr: 'التشغيل', until: day(30), canRevoke: true })]);
    expect(named.body.candidates.map((c: { userId: string }) => c.userId).sort()).toEqual([String(fx.u.turki._id), String(fx.u.omar._id)].sort());
    expect((await name(fx.t.khalid, { userId: String(fx.u.turki._id) })).status).toBe(409);
    expect(await Notification.exists({ userId: fx.u.turki._id, type: 'finance.delegate.named' })).toBeTruthy();
    expect(await AuditLog.exists({ resource: 'finance.delegates', action: 'create' })).toBeTruthy();
    expect((await api(fx.t.turki).get('/finance/meta')).body).toMatchObject({ canRaise: true, canSend: false, finance: false, departments: [{ nameAr: 'التشغيل', manager: false, delegate: true }] });
    // The delegate prepares a complete draft and uploads its files…
    const mine = await api(fx.t.turki).post('/finance/requests', await invoiceBody(fx, fx.t.turki));
    expect(mine.status, JSON.stringify(mine.body)).toBe(201);
    expect(mine.body).toMatchObject({ side: 'delegate', requesterName: fx.u.turki.displayNameAr, can: { edit: true, send: false, remove: true } });
    // …but «يرسل الطلب» stays the manager's step, and so does the withdrawal.
    expect((await send(fx.t.turki, mine.body._id)).status).toBe(403);
    // The delegate does not see the manager's own drafts; the manager sees and may complete the delegate's.
    const managers = (await api(fx.t.khalid).post('/finance/requests', { typeCode: 'other' })).body;
    expect((await api(fx.t.turki).get(`/finance/requests/${managers._id}`)).status).toBe(404);
    expect((await api(fx.t.turki).get('/finance/requests')).body.items.map((i: { number: string }) => i.number)).toEqual([mine.body.number]);
    expect((await api(fx.t.khalid).patch(`/finance/requests/${mine.body._id}`, { notes: 'راجعها المدير' })).status).toBe(200);
    const sent = await send(fx.t.khalid, mine.body._id);
    expect(sent.body).toMatchObject({ state: 'sent', requesterName: fx.u.turki.displayNameAr, sentByName: fx.u.khalid.displayNameAr });
    expect((await api(fx.t.turki).post(`/finance/requests/${mine.body._id}/actions`, { action: 'withdraw', reason: 'x' })).status).toBe(403);
    // Finance reads who is delegated; only the manager ends a delegation.
    const list = await api(fx.t.shahad).get('/finance/delegates');
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].canRevoke).toBe(false);
    const delegateId = list.body.items[0]._id;
    expect((await api(fx.t.shahad).del(`/finance/delegates/${delegateId}`)).status).toBe(403);
    expect((await api(fx.t.lama).del(`/finance/delegates/${delegateId}`)).status).toBe(403);
    expect((await api(fx.t.khalid).del(`/finance/delegates/${delegateId}`)).status).toBe(200);
    expect((await api(fx.t.turki).post('/finance/requests', {})).status).toBe(403);
    expect((await api(fx.t.turki).get('/finance/requests')).status).toBe(403);
    // A delegation past its end date gives nothing either; the row is kept (history).
    await FinDelegate.create({ departmentId: fx.dept.ops._id, userId: fx.u.omar._id, byUserId: fx.u.khalid._id, from: new Date(Date.now() - 10 * 86_400_000), until: day(-1) });
    expect((await api(fx.t.omar).get('/finance/meta')).body.canRaise).toBe(false);
    expect(await FinDelegate.countDocuments({})).toBe(2);
  });

  it('«عهدة» and «تعويض» name an employee of the department as the payee and need no supplier invoice (Q13)', async () => {
    const fx = await finSetup();
    const [own, foreign] = [await makeEmployee(fx.u.turki, fx.dept.ops._id, 1), await makeEmployee(fx.u.dana, fx.dept.marketing._id, 2)];
    const picker = await api(fx.t.khalid).get(`/finance/requests/payee-employees?departmentId=${String(fx.dept.ops._id)}`);
    expect(picker.body.items).toEqual([{ employeeId: String(own._id), fullNameAr: 'موظف تجريبي 1', employeeNumber: 'EMP-T-1' }]);
    expect((await api(fx.t.khalid).get(`/finance/requests/payee-employees?departmentId=${String(fx.dept.marketing._id)}`)).status).toBe(403);
    expect((await api(fx.t.khalid).post('/finance/requests', { typeCode: 'custody', payeeEmployeeId: String(foreign._id) })).status).toBe(400);
    const made = await api(fx.t.khalid).post('/finance/requests', { typeCode: 'custody', dueDate: day(5), description: 'عهدة نقدية لمشتريات الموقع', netHalalas: 200_000, vatHalalas: 0, totalHalalas: 200_000 });
    expect(paths(await send(fx.t.khalid, made.body._id))).toEqual(['payeeEmployeeId']);
    await api(fx.t.khalid).patch(`/finance/requests/${made.body._id}`, { payeeEmployeeId: String(own._id) });
    const sent = await send(fx.t.khalid, made.body._id);
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body).toMatchObject({ state: 'sent', typeAr: 'عهدة', payee: { kind: 'employee', employeeId: String(own._id), name: 'موظف تجريبي 1' }, supplier: { partyId: null, name: '' } });
    expect((await FinRequest.findById(made.body._id).lean())?.dupKey).toBeUndefined();
  });

  it('«المشروع أو العقد» is a link to the other module\'s record by its number — never a copy; a record of another department resolves to nothing (Q7)', async () => {
    const fx = await finSetup();
    const project = await api(fx.t.lama).post('/marketing/projects', { nameAr: 'مشروع تجريبي', strategy: 'خطة تجريبية', platforms: ['Instagram'], segments: ['families'], ownerUserId: String(fx.u.dana._id), startDate: '2026-01-01', endDate: '2026-12-31', plannedBudgetHalalas: 1_000_000 });
    expect(project.status, JSON.stringify(project.body)).toBe(201);
    const made = await api(fx.t.lama).post('/finance/requests', { typeCode: 'other', projectRef: { type: 'marketing_project', id: project.body.number } });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.projectRef).toMatchObject({ type: 'marketing_project', typeAr: 'مشروع تسويقي', id: project.body._id, label: `${project.body.number} — مشروع تجريبي` });
    // Operations cannot open a Marketing project: for it the number does not exist.
    expect((await api(fx.t.khalid).post('/finance/requests', { projectRef: { type: 'marketing_project', id: project.body.number } })).status).toBe(400);
    const cleared = await api(fx.t.lama).patch(`/finance/requests/${made.body._id}`, { projectRef: null });
    expect(cleared.body.projectRef).toBeNull();
  });

  it('the «المالية» ticket target opens the same form and never creates a ticket beside the request [EP §9.1; DECISIONS §8]', async () => {
    const fx = await finSetup();
    const targets = await api(fx.t.khalid).get('/tickets/targets');
    expect(targets.body.forms).toEqual([{ code: 'finance', nameAr: 'المالية', path: '/financial-requests/new' }]);
    expect(targets.body.items.some((x: { code: string }) => x.code === 'finance')).toBe(false);
    expect((await api(fx.t.turki).get('/tickets/targets')).body.forms).toEqual([]);
    const ticket = await api(fx.t.khalid).post('/tickets', { departmentCode: 'finance', type: 'request', subject: 'فاتورة مورد', body: 'أرجو صرف الفاتورة المرفقة', priority: 'medium' });
    expect(ticket.status).toBe(400);
    expect(ticket.body.error.message).toContain('طلب مالي جديد');
  });
});

describe('Finance F1 — lists, settings and the authority matrix [FIN §3, §6, §12; DECISIONS §29 Q3, Q7]', () => {
  it('the meta tells each role what it is; lists are the spec lists', async () => {
    const fx = await finSetup();
    const meta = async (token: string) => (await api(token).get('/finance/meta')).body;
    expect(await meta(fx.t.khalid)).toMatchObject({ finance: false, reader: false, canRaise: true, canSend: true, departments: [{ nameAr: 'التشغيل', manager: true }], allDepartments: [] });
    expect((await meta(fx.t.khalid)).requestTypes.map((x: { nameAr: string }) => x.nameAr)).toEqual(['فاتورة مورد', 'مصروف تشغيلي', 'عهدة', 'تعويض', 'اشتراك', 'أخرى']);
    expect(await meta(fx.t.shahad)).toMatchObject({ finance: true, financeManager: false, reader: true, canRaise: false });
    expect(await meta(fx.t.aziz)).toMatchObject({ finance: true, financeManager: true, canRaise: true, departments: [{ nameAr: 'المالية' }] });
    expect(await meta(fx.t.ceo)).toMatchObject({ finance: false, executive: true, reader: true, canRaise: false });
    expect((await meta(fx.t.ceo)).allDepartments).toHaveLength(4);
    expect(await meta(fx.t.admin)).toMatchObject({ finance: false, reader: false, canRaise: false, costCentres: [] });
  });

  it('Finance settings: lists by the Finance manager, the matrix and limits by the executive alone, never by the system admin', async () => {
    const fx = await finSetup();
    const put = (token: string, key: string, value: unknown) => api(token).put(`/finance/settings/${key}`, { value });
    const matrix = [{ kinds: [], ceilingHalalas: 5_000_000, role: 'finance_manager' }, { kinds: [], ceilingHalalas: null, role: 'executive' }];
    // «مسؤول النظام … دون صلاحية اعتماد مالي»: not through the admin settings page, not through the Finance one.
    expect((await api(fx.t.admin).put('/settings/finance.authorityMatrix', { value: matrix })).status).toBe(403);
    expect((await api(fx.t.admin).post('/settings/finance.sod/confirm')).status).toBe(403);
    expect((await put(fx.t.admin, 'finance.authorityMatrix', matrix)).status).toBe(403);
    expect((await api(fx.t.admin).get('/finance/settings')).status).toBe(403);
    expect((await api(fx.t.khalid).get('/finance/settings')).status).toBe(403);
    // Everything the owner has not decided ships empty (DECISIONS §29).
    const shipped = Object.fromEntries((await api(fx.t.shahad).get('/finance/settings')).body.items.map((i: { key: string; value: unknown }) => [i.key, i.value]));
    expect(shipped).toMatchObject({
      'finance.authorityMatrix': [],
      'finance.statementPeriods': {},
      'finance.monthlyCutoffDay': null,
      'finance.dueAlertDaysBefore': [],
      'finance.reviewSlaBusinessDays': null,
      'finance.duplicateWarnDays': null,
      'finance.archiveRetentionYears': null,
      'finance.custodyCeilingHalalas': null,
      'finance.custodySettleWithinDays': null,
      'finance.payingAccounts': [],
      'finance.sod': { reviewerMayPay: true },
      'finance.paymentProofRequired': true,
    });
    expect(shipped['finance.expenseTypes'].map((x: { nameAr: string; externalCode: string }) => `${x.nameAr}|${x.externalCode}`)).toEqual(['تشغيلي|', 'إداري|', 'تسويقي|', 'صيانة|', 'رواتب|', 'أخرى|']);
    expect(shipped['finance.taxCategories']).toHaveLength(4);
    // The matrix: the executive only; announced to the Finance manager.
    expect((await put(fx.t.aziz, 'finance.authorityMatrix', matrix)).status).toBe(403);
    expect((await put(fx.t.shahad, 'finance.authorityMatrix', matrix)).status).toBe(403);
    expect((await put(fx.t.ceo, 'finance.authorityMatrix', [{ kinds: [], ceilingHalalas: -5, role: 'finance_manager' }])).status).toBe(400);
    expect((await put(fx.t.ceo, 'finance.authorityMatrix', [{ kinds: [], ceilingHalalas: 100, role: 'system_admin' }])).status).toBe(400);
    const saved = await put(fx.t.ceo, 'finance.authorityMatrix', matrix);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(await Notification.exists({ userId: fx.u.aziz._id, type: 'finance.authority.changed' })).toBeTruthy();
    expect(await AuditLog.exists({ resource: 'settings', resourceId: 'finance.authorityMatrix' })).toBeTruthy();
    // The lists: the Finance manager; a code in use is switched off, never dropped; the executive does not edit lists.
    const types = shipped['finance.requestTypes'] as { code: string; active: boolean }[];
    expect((await put(fx.t.shahad, 'finance.requestTypes', types)).status).toBe(403);
    expect((await put(fx.t.ceo, 'finance.requestTypes', types)).status).toBe(403);
    expect((await put(fx.t.aziz, 'finance.requestTypes', types.slice(1))).status).toBe(400);
    const edited = await put(fx.t.aziz, 'finance.requestTypes', [...types.map((x) => (x.code === 'subscription' ? { ...x, active: false } : x)), { code: 'insurance', nameAr: 'تأمين', payeeKind: 'supplier', invoiceRequired: true, active: true }]);
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect((await api(fx.t.khalid).get('/finance/meta')).body.requestTypes.map((x: { code: string }) => x.code)).toEqual(['supplier_invoice', 'operating_expense', 'custody', 'reimbursement', 'other', 'insurance']);
    expect((await api(fx.t.khalid).post('/finance/requests', { typeCode: 'subscription' })).status).toBe(400);
    expect((await put(fx.t.aziz, 'finance.monthlyCutoffDay', 31)).status).toBe(400);
    expect((await put(fx.t.aziz, 'finance.monthlyCutoffDay', 5)).status).toBe(200);
    expect((await put(fx.t.aziz, 'finance.paymentProofRequired', false)).status).toBe(403);
    expect((await put(fx.t.aziz, 'auth.mfaRequiredRoles', [])).status).toBe(404);
  });

  it('cost centres: one per department from the org chart, edited by the Finance manager; the code never changes', async () => {
    const fx = await finSetup();
    expect((await api(fx.t.shahad).post('/finance/cost-centres/sync')).status).toBe(403);
    expect((await api(fx.t.khalid).get('/finance/cost-centres')).status).toBe(403);
    const synced = await api(fx.t.aziz).post('/finance/cost-centres/sync');
    expect(synced.body.items.map((c: { code: string }) => c.code).sort()).toEqual(['FINANCE', 'HR', 'MARKETING', 'OPS']);
    expect((await api(fx.t.aziz).post('/finance/cost-centres/sync')).body.items).toHaveLength(4);
    expect((await api(fx.t.aziz).post('/finance/cost-centres', { code: 'OPS', nameAr: 'مكرر' })).status).toBe(409);
    const made = await api(fx.t.aziz).post('/finance/cost-centres', { code: 'PRJ-1', nameAr: 'مشروع تجريبي' });
    expect(made.status).toBe(201);
    const centre = made.body.items.find((c: { code: string }) => c.code === 'PRJ-1');
    expect((await api(fx.t.aziz).put(`/finance/cost-centres/${centre._id}`, { code: 'PRJ-2', nameAr: 'مشروع تجريبي' })).status).toBe(400);
    expect((await api(fx.t.aziz).put(`/finance/cost-centres/${centre._id}`, { code: 'PRJ-1', nameAr: 'مشروع تجريبي', active: false })).status).toBe(200);
    // The department picks from the active centres only.
    expect((await api(fx.t.khalid).get('/finance/meta')).body.costCentres.map((c: { code: string }) => c.code).sort()).toEqual(['FINANCE', 'HR', 'MARKETING', 'OPS']);
    expect((await api(fx.t.khalid).post('/finance/requests', { costCentreId: centre._id })).status).toBe(400);
    const ops = synced.body.items.find((c: { code: string }) => c.code === 'OPS');
    expect((await api(fx.t.khalid).post('/finance/requests', { costCentreId: ops._id })).body.costCentreAr).toBe('التشغيل');
  });
});

describe('Finance F1 — «كشف فواتير مجمع» [FIN §4 ب; DECISIONS §29 Q11]', () => {
  it('a statement gathers the invoices of its period, counts and totals them itself, sends its drafts with it and tells Finance once', async () => {
    const fx = await finSetup();
    const inPeriod = day(-3);
    const sent = await sentInvoice(fx, fx.t.khalid, { invoiceDate: inPeriod });
    const draft = (await api(fx.t.khalid).post('/finance/requests', await invoiceBody(fx, fx.t.khalid, { invoiceDate: inPeriod, supplierInvoiceNumber: 'INV-2', netHalalas: 20_000, vatHalalas: 3_000, totalHalalas: 23_000 }))).body;
    const old = await sentInvoice(fx, fx.t.khalid, { invoiceDate: day(-70), dueDate: day(1), supplierInvoiceNumber: 'INV-OLD', netHalalas: 7_000, vatHalalas: 1_050, totalHalalas: 8_050 });
    const withdrawn = await sentInvoice(fx, fx.t.khalid, { invoiceDate: inPeriod, supplierInvoiceNumber: 'INV-3', netHalalas: 9_000, vatHalalas: 1_350, totalHalalas: 10_350 });
    await api(fx.t.khalid).post(`/finance/requests/${withdrawn._id}/actions`, { action: 'withdraw', reason: 'خطأ' });
    await sentInvoice(fx, fx.t.lama, { invoiceDate: inPeriod, supplierInvoiceNumber: 'M-9', netHalalas: 1_000, vatHalalas: 150, totalHalalas: 1_150 });
    // Validation and reach.
    expect((await api(fx.t.khalid).post('/finance/statements', { periodType: 'yearly', date: inPeriod })).status).toBe(400);
    expect((await api(fx.t.turki).post('/finance/statements', { periodType: 'monthly', date: inPeriod })).status).toBe(403);
    expect((await api(fx.t.shahad).post('/finance/statements', { periodType: 'monthly', date: inPeriod })).status).toBe(403);
    const file = await upload(fx.t.khalid, 'statement.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const made = await api(fx.t.khalid).post('/finance/statements', { periodType: 'monthly', date: inPeriod, fileAttachmentId: file });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.number).toMatch(/^FST-\d{4}-\d{5}$/);
    expect(made.body).toMatchObject({ state: 'draft', stateAr: 'مسودة', periodAr: 'شهري', from: `${inPeriod.slice(0, 7)}-01`, departmentAr: 'التشغيل', uploaderName: fx.u.khalid.displayNameAr, count: 2, totalHalalas: 138_000, draftCount: 1, file: { fileName: 'statement.xlsx' }, can: { send: true } });
    expect(made.body.members.map((m: { number: string }) => m.number).sort()).toEqual([sent.number, draft.number].sort());
    expect((await api(fx.t.khalid).post('/finance/statements', { periodType: 'monthly', date: inPeriod })).status).toBe(409);
    // A draft is the department's own: Finance does not see it yet.
    expect((await api(fx.t.shahad).get(`/finance/statements/${made.body._id}`)).status).toBe(404);
    expect((await api(fx.t.lama).get(`/finance/statements/${made.body._id}`)).status).toBe(404);
    expect((await api(fx.t.shahad).get('/finance/statements')).body.items).toEqual([]);
    // A draft invoice that is not complete stops the whole statement: nothing is sent.
    await api(fx.t.khalid).patch(`/finance/requests/${draft._id}`, { description: '' });
    const refused = await api(fx.t.khalid).post(`/finance/statements/${made.body._id}/send`, {});
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toContain(draft.number);
    expect((await FinRequest.findById(draft._id).lean())?.state).toBe('draft');
    await api(fx.t.khalid).patch(`/finance/requests/${draft._id}`, { description: 'أحبار طابعات' });
    const done = await api(fx.t.khalid).post(`/finance/statements/${made.body._id}/send`, {});
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body).toMatchObject({ state: 'sent', stateAr: 'مرسل', count: 2, totalHalalas: 138_000, draftCount: 0, sentByName: fx.u.khalid.displayNameAr, can: { edit: false, send: false } });
    expect((await FinRequest.findById(draft._id).lean())?.state).toBe('sent');
    expect(String((await FinRequest.findById(sent._id).lean())?.statementId)).toBe(made.body._id);
    expect((await FinRequest.findById(old._id).lean())?.statementId).toBeUndefined();
    expect(await Notification.countDocuments({ userId: fx.u.shahad._id, type: 'finance.statement.received' })).toBe(1);
    expect(await Outbox.exists({ type: 'finance.statement.sent', 'payload.count': 2, 'payload.totalHalalas': 138_000 })).toBeTruthy();
    // Finance now reads the statement and its invoices; a sent statement is not edited, deleted or sent twice.
    const seen = await api(fx.t.shahad).get(`/finance/statements/${made.body._id}`);
    expect(seen.body).toMatchObject({ count: 2, can: { edit: false, send: false, remove: false } });
    expect((await api(fx.t.shahad).get(`/finance/requests?statementId=${made.body._id}`)).body.total).toBe(2);
    expect((await api(fx.t.khalid).patch(`/finance/statements/${made.body._id}`, { notes: 'x' })).status).toBe(400);
    expect((await api(fx.t.khalid).del(`/finance/statements/${made.body._id}`)).status).toBe(400);
    expect((await api(fx.t.khalid).post(`/finance/statements/${made.body._id}/send`, {})).status).toBe(400);
    // The statement's file follows the statement.
    expect((await request(testApp()).get(`/api/v1/files/${file}/url`).set(auth(fx.t.lama))).status).toBe(403);
    expect((await request(testApp()).get(`/api/v1/files/${file}/url`).set(auth(fx.t.shahad))).status).toBe(200);
  });

  it('a weekly statement runs Sunday to Saturday; an empty period is sent only when said so; a delegate prepares and the manager sends', async () => {
    const fx = await finSetup();
    await api(fx.t.khalid).post('/finance/delegates', { userId: String(fx.u.turki._id) });
    const made = await api(fx.t.turki).post('/finance/statements', { periodType: 'weekly', date: '2026-12-02' });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ from: '2026-11-29', to: '2026-12-05', periodAr: 'أسبوعي', count: 0, totalHalalas: 0, uploaderName: fx.u.turki.displayNameAr, can: { edit: true, send: false } });
    expect((await api(fx.t.turki).post(`/finance/statements/${made.body._id}/send`, { declaredEmpty: true })).status).toBe(403);
    expect((await api(fx.t.khalid).post(`/finance/statements/${made.body._id}/send`, {})).status).toBe(400);
    const done = await api(fx.t.khalid).post(`/finance/statements/${made.body._id}/send`, { declaredEmpty: true });
    expect(done.body).toMatchObject({ state: 'sent', declaredEmpty: true, count: 0 });
    // A draft statement can be dropped and made again.
    const other = await api(fx.t.khalid).post('/finance/statements', { periodType: 'weekly', date: '2026-11-25' });
    expect((await api(fx.t.khalid).del(`/finance/statements/${other.body._id}`)).status).toBe(200);
    expect((await api(fx.t.khalid).post('/finance/statements', { periodType: 'weekly', date: '2026-11-25' })).status).toBe(201);
    expect((await api(fx.t.khalid).get('/finance/statements?state=draft')).body.total).toBe(1);
    expect((await api(fx.t.admin).get('/finance/statements')).status).toBe(403);
  });
});

describe('Finance F1 — the party master, Finance side [FIN §8, §12, §13; DECISIONS §29 Q9]', () => {
  const supplier = { legalNameAr: 'مؤسسة صيانة تجريبية', roles: ['supplier'], crNumber: '1010000009', vatNumber: '322222222200003', nationalAddress: 'الرياض — عنوان تجريبي' };

  it('only Finance adds and edits parties; official numbers are unique and a same-name party is a warning to answer', async () => {
    const fx = await finSetup();
    for (const token of [fx.t.khalid, fx.t.ceo, fx.t.admin, fx.t.huda]) expect((await api(token).post('/parties', supplier)).status).toBe(403);
    expect((await api(fx.t.shahad).post('/parties', { ...supplier, vatNumber: '12' })).status).toBe(400);
    expect((await api(fx.t.shahad).post('/parties', { ...supplier, roles: [] })).status).toBe(400);
    const made = await api(fx.t.shahad).post('/parties', supplier);
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ legalNameAr: 'مؤسسة صيانة تجريبية', roles: ['supplier'], status: 'active', bank: null });
    // «منع تكرار إنشاء المورد أو العميل إذا كان مسجلاً مسبقاً».
    const dupVat = await api(fx.t.shahad).post('/parties', { legalNameAr: 'اسم آخر', roles: ['supplier'], vatNumber: supplier.vatNumber });
    expect(dupVat.status).toBe(409);
    expect(dupVat.body.error.details).toMatchObject({ kind: 'duplicate_number', field: 'vatNumber', partyId: made.body._id });
    const sameName = await api(fx.t.shahad).post('/parties', { legalNameAr: 'مؤسسه صيانه تجريبيه', roles: ['supplier'] });
    expect(sameName.status).toBe(409);
    expect(sameName.body.error.details).toMatchObject({ kind: 'same_name', matches: [{ _id: made.body._id }] });
    expect((await api(fx.t.shahad).post('/parties', { legalNameAr: 'مؤسسه صيانه تجريبيه', roles: ['supplier'], confirmSameName: true })).status).toBe(201);
    // Editing: Finance; a role another department gave stays; a number of another party is refused.
    expect((await api(fx.t.khalid).patch(`/parties/${made.body._id}`, { phone: '0500000099' })).status).toBe(403);
    expect((await api(fx.t.shahad).patch(`/parties/${made.body._id}`, { crNumber: '1010000001' })).status).toBe(409);
    expect((await api(fx.t.shahad).patch(`/parties/${String(fx.p.client._id)}`, { roles: ['supplier'] })).status).toBe(400);
    const both = await api(fx.t.shahad).patch(`/parties/${String(fx.p.client._id)}`, { roles: ['customer', 'supplier'], vatNumber: '333333333300003' });
    expect(both.body).toMatchObject({ roles: ['customer', 'supplier'], vatNumber: '333333333300003' });
    expect(await AuditLog.exists({ resource: 'parties', action: 'update', resourceId: String(fx.p.client._id) })).toBeTruthy();
    // «حالة الجهة»: the Finance manager switches a party off, with a reason; departments then cannot pick it.
    expect((await api(fx.t.shahad).post(`/parties/${made.body._id}/status`, { status: 'inactive', reason: 'x' })).status).toBe(403);
    expect((await api(fx.t.aziz).post(`/parties/${made.body._id}/status`, { status: 'inactive' })).status).toBe(400);
    expect((await api(fx.t.aziz).post(`/parties/${made.body._id}/status`, { status: 'inactive', reason: 'توقف التعامل' })).body.status).toBe('inactive');
    const pick = await api(fx.t.khalid).get(`/finance/requests/suppliers?q=${encodeURIComponent('تجريبية')}`);
    expect(pick.body.items.map((s: { legalNameAr: string }) => s.legalNameAr).sort()).toEqual(['شركة وقود تجريبية', 'مؤسسة ورق تجريبية', 'مؤسسه صيانه تجريبيه'].sort());
    // A customer that Finance also made a supplier can be picked; a customer-only party cannot.
    expect((await api(fx.t.khalid).get(`/finance/requests/suppliers?q=${encodeURIComponent('عميل تجريبي')}`)).body.items).toHaveLength(1);
    // What a department reads of a supplier: its name and whether it is VAT-registered — nothing else.
    expect(Object.keys(pick.body.items[0]).sort()).toEqual(['_id', 'crNumber', 'legalNameAr', 'vatRegistered']);
    expect((await api(fx.t.turki).get('/finance/requests/suppliers?q=')).status).toBe(403);
  });

  it('bank data: proposed by one Finance user and approved by another, encrypted, masked, never shown outside Finance, every look audited', async () => {
    const fx = await finSetup();
    const id = String(fx.p.paper._id);
    const iban = 'SA4420000001234567891234';
    const proposal = async (token: string, extra: Record<string, unknown> = {}) => ({ bankName: 'بنك تجريبي', accountName: 'مؤسسة ورق تجريبية', iban: 'sa44 2000 0001 2345 6789 1234', proofAttachmentId: await upload(token, 'iban.pdf'), ...extra });
    for (const token of [fx.t.khalid, fx.t.ceo, fx.t.admin]) {
      expect((await api(token).post(`/parties/${id}/bank-changes`, await proposal(token))).status).toBe(403);
      expect((await api(token).get(`/parties/${id}/bank-changes`)).status).toBe(403);
      expect((await api(token).get(`/parties/${id}/bank`)).status).toBe(403);
    }
    expect((await api(fx.t.shahad).post(`/parties/${id}/bank-changes`, await proposal(fx.t.shahad, { iban: 'SA12' }))).status).toBe(400);
    expect((await api(fx.t.shahad).post(`/parties/${id}/bank-changes`, { bankName: 'بنك تجريبي', accountName: 'مؤسسة ورق تجريبية', iban })).status).toBe(400);
    const proposed = await api(fx.t.shahad).post(`/parties/${id}/bank-changes`, await proposal(fx.t.shahad));
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    expect(proposed.body.items[0]).toMatchObject({ state: 'pending', stateAr: 'بانتظار الاعتماد', ibanMasked: 'SA••••••••••••••••••1234', proposedByName: fx.u.shahad.displayNameAr, canDecide: false });
    expect(JSON.stringify(proposed.body)).not.toContain('2000000123456789');
    // At rest: encrypted, only the last four digits in clear; the audit row carries no IBAN either.
    const row = await PartyBankChange.findOne({ partyId: id }).lean();
    expect(row?.ibanEnc.startsWith('v2:')).toBe(true);
    expect(row?.ibanEnc).not.toContain('2000000123456789');
    expect(JSON.stringify(await AuditLog.find({ resource: 'parties.bank' }).lean())).not.toContain('2000000123456789');
    expect(await Notification.exists({ userId: fx.u.aziz._id, type: 'finance.party.bank_change' })).toBeTruthy();
    expect(await Notification.exists({ userId: fx.u.shahad._id, type: 'finance.party.bank_change' })).toBeFalsy();
    // Until it is approved the party has no bank data.
    expect((await api(fx.t.shahad).get(`/parties/${id}`)).body.bank).toBeNull();
    expect((await api(fx.t.shahad).post(`/parties/${id}/bank-changes`, await proposal(fx.t.shahad))).status).toBe(409);
    const change = proposed.body.items[0]._id;
    const decide = (token: string, body: Record<string, unknown>, c = change) => api(token).post(`/parties/${id}/bank-changes/${c}/decision`, body);
    // The proposer never approves; two employees without the Finance manager do not either.
    expect((await decide(fx.t.shahad, { decision: 'approve' })).status).toBe(403);
    expect((await decide(fx.t.jawaher, { decision: 'approve' })).status).toBe(403);
    expect((await decide(fx.t.ceo, { decision: 'approve' })).status).toBe(403);
    expect((await decide(fx.t.aziz, { decision: 'reject' })).status).toBe(400);
    const approved = await decide(fx.t.aziz, { decision: 'approve' });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.items[0]).toMatchObject({ state: 'approved', decidedByName: fx.u.aziz.displayNameAr });
    expect((await decide(fx.t.aziz, { decision: 'approve' })).status).toBe(400);
    // Finance sees the masked account; the full IBAN only through the audited reveal.
    expect((await api(fx.t.jawaher).get(`/parties/${id}`)).body.bank).toMatchObject({ bankName: 'بنك تجريبي', ibanMasked: 'SA••••••••••••••••••1234' });
    const before = await AuditLog.countDocuments({ resource: 'parties.bank', action: 'view', sensitive: true, 'meta.reveal': 'iban' });
    expect((await api(fx.t.jawaher).get(`/parties/${id}/bank`)).body).toEqual({ bankName: 'بنك تجريبي', accountName: 'مؤسسة ورق تجريبية', iban });
    expect(await AuditLog.countDocuments({ resource: 'parties.bank', action: 'view', sensitive: true, 'meta.reveal': 'iban' })).toBe(before + 1);
    // Everyone else reads the party without a bank block at all — the list too.
    for (const token of [fx.t.ceo, fx.t.admin]) {
      const seen = await api(token).get(`/parties/${id}`);
      expect(seen.status).toBe(200);
      expect('bank' in seen.body).toBe(false);
      expect(JSON.stringify((await api(token).get('/parties')).body)).not.toMatch(/iban|bank/i);
    }
    // The proof of a bank change is a sensitive file: Finance only.
    const proof = proposed.body.items[0].proofAttachmentId;
    expect((await request(testApp()).get(`/api/v1/files/${proof}/url`).set(auth(fx.t.ceo))).status).toBe(403);
    expect((await request(testApp()).get(`/api/v1/files/${proof}/url`).set(auth(fx.t.aziz))).status).toBe(200);
    // The Finance manager's own proposal is approved by a Finance employee — still two people; a rejection needs a reason.
    const second = await api(fx.t.aziz).post(`/parties/${id}/bank-changes`, await proposal(fx.t.aziz, { iban: 'SA4420000009999999999999' }));
    const c2 = second.body.items[0]._id;
    expect((await decide(fx.t.aziz, { decision: 'approve' }, c2)).status).toBe(403);
    expect((await api(fx.t.shahad).get(`/parties/${id}/bank-changes`)).body.items[0].canDecide).toBe(true);
    expect((await decide(fx.t.shahad, { decision: 'reject', reason: 'الشهادة غير مختومة' }, c2)).body.items[0]).toMatchObject({ state: 'rejected', decisionReason: 'الشهادة غير مختومة' });
    expect((await api(fx.t.shahad).get(`/parties/${id}`)).body.bank.ibanMasked).toBe('SA••••••••••••••••••1234');
    expect(await PartyBankChange.countDocuments({ partyId: id })).toBe(2);
  });

  it('party documents: Finance uploads them with expiry; the IBAN letter is sensitive; the executive reads, a department does not', async () => {
    const fx = await finSetup();
    const id = String(fx.p.paper._id);
    const doc = async (token: string, type: string) => ({ ownerType: 'party', ownerId: id, type, titleAr: 'مستند تجريبي', attachmentId: await upload(token, `${type}.pdf`), expiryDate: '2027-06-30' });
    expect((await api(fx.t.khalid).post('/documents', await doc(fx.t.khalid, 'cr'))).status).toBe(403);
    expect((await api(fx.t.shahad).post('/documents', await doc(fx.t.shahad, 'cr'))).status).toBe(201);
    const letter = await api(fx.t.shahad).post('/documents', await doc(fx.t.shahad, 'iban_letter'));
    expect(letter.body.sensitive).toBe(true);
    const forFinance = await api(fx.t.aziz).get(`/documents?ownerType=party&ownerId=${id}`);
    expect(forFinance.body.items.map((d: { type: string; attachmentId?: string }) => [d.type, !!d.attachmentId])).toEqual([['cr', true], ['iban_letter', true]]);
    const forCeo = await api(fx.t.ceo).get(`/documents?ownerType=party&ownerId=${id}`);
    expect(forCeo.body.items.map((d: { type: string; attachmentId?: string; restricted?: boolean }) => [d.type, !!d.attachmentId, !!d.restricted])).toEqual([['cr', true, false], ['iban_letter', false, true]]);
    expect((await api(fx.t.khalid).get(`/documents?ownerType=party&ownerId=${id}`)).status).toBe(403);
  });
});
