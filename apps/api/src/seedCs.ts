import { Types } from 'mongoose';
import type { AddCsMessageInput, CreateCsConversationInput, RoleAssignment } from '@eayni/shared';
import { User } from './core/auth/model';
import { Department } from './core/org/model';
import { effectivePermission, roleCodesOf } from './core/rbac/service';
import type { AuthedRequest } from './core/http/context';
import { Customer } from './modules/crm/model';
import { addMessage, assignConversation, conversationAction, createConversation } from './modules/cs/conversations.service';
import { CsConversation, CsTransfer } from './modules/cs/model';
import { assignTransfer, createTransfer, transferAction } from './modules/cs/transfers.service';
import { createLeadFromConversation } from './modules/cs/leads.service';
import { emailFromConversation, setSegment } from './modules/cs/share.service';
import { CsInactivity, CsShareLog } from './modules/cs/model';
import { Attachment } from './core/files/model';
import { storage } from './core/files/storage';
import { SalesContract } from './modules/sales/contracts.model';
import { Invoice } from './modules/finance/invoices.model';
import { createReactivation, runInactivityJob } from './modules/cs/inactivity.service';
import { setTarget } from './modules/cs/kpi.service';
import { createCustomer } from './modules/cs/service';
import type { Id } from './db';

/**
 * Sample Customer Service data for local testing [CS §6.4, §6.5, §6.9]: two files opened by the department and
 * conversations in every state, on every kind of channel and of every type, with replies, a call, a repeated complaint
 * and a rating. Idempotent; everything goes through the module's services, so the sample obeys the same rules as real
 * data. **Every name and phone number is invented** (public repository rule): «عميل تجريبي …» and numbers of the
 * 05000000xx range, which is not assigned to anyone.
 * People come from seedHr: the manager and two members of «خدمة العملاء». The block builds on the Sales sample customers
 * and is skipped when they are absent.
 */
export async function seedCs(): Promise<{ conversations: number; customers: number; transfers: number; leads: number; segments: number; emails: number; inactive: number; reactivation: number; sampleFiles: number; extraInactive: number }> {
  const c1 = await seedC1();
  const c2 = await seedC2();
  const c3 = await seedC3();
  const c4 = await seedC4();
  const walk = await seedWalkFixes();
  return { ...c1, ...c2, ...c3, ...c4, ...walk };
}

async function people(code: string) {
  const dept = await Department.findOne({ code });
  if (!dept) return null;
  const users = await User.find({ departmentId: dept._id, status: 'active', deletedAt: null }).sort({ createdAt: 1 });
  const isManager = (u: InstanceType<typeof User>) => String(dept.managerUserId ?? '') === String(u._id) || (u.roles as RoleAssignment[]).some((r) => r.role === 'department_manager');
  // Operations receives transfers through its desk («موظف التشغيل», DECISIONS §28 Q11): desk members come first.
  const desk = (u: InstanceType<typeof User>) => (u.roles as RoleAssignment[]).some((r) => r.role === 'ops_staff');
  return { manager: users.find(isManager), staff: users.filter((u) => !isManager(u)).sort((a, b) => Number(desk(b)) - Number(desk(a))) };
}
async function reqOf(u: InstanceType<typeof User>): Promise<AuthedRequest> {
  const deptId = u.departmentId ? String(u.departmentId) : undefined;
  const eff = await effectivePermission(u.roles as RoleAssignment[], deptId, 'cs.conversations', 'view', String(u._id));
  return {
    auth: { user: u, roleCodes: await roleCodesOf(u.roles as RoleAssignment[], deptId), ip: '', userAgent: 'seed', requestId: 'seed', session: {} as never },
    authz: { resource: 'cs.conversations', action: 'view', scope: eff?.scope ?? 'own', departmentIds: eff?.departmentIds ?? [] },
    ip: '127.0.0.1',
    headers: {},
  } as unknown as AuthedRequest;
}

/**
 * C2 [CS §6.7, §6.8]: transfers in every state to Operations and Finance (one returned as not theirs), and two leads —
 * to Sales and to «التنمية» — opened from conversations. Builds on the C1 conversations.
 */
async function seedC2(): Promise<{ transfers: number; leads: number }> {
  const none = { transfers: 0, leads: 0 };
  if (await CsTransfer.countDocuments()) return none;
  const [cs, ops, finance] = await Promise.all([people('cs'), people('ops'), people('finance')]);
  if (!cs?.manager || cs.staff.length < 2 || !ops?.manager || !ops.staff.length) return none;
  const [asAgent, asOpsManager, asOps] = await Promise.all([reqOf(cs.staff[0]), reqOf(ops.manager), reqOf(ops.staff[0])]);
  const asFinance = finance?.staff[0] ? await reqOf(finance.staff[0]) : null;
  const ago = (hours: number) => new Date(Date.now() - hours * 3600_000).toISOString();
  const day = (offset: number) => new Date(Date.now() + 3 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);
  const open = (input: Partial<CreateCsConversationInput> & Pick<CreateCsConversationInput, 'channel' | 'type' | 'subject' | 'details'>) =>
    createConversation(asAgent, { priority: 'medium', attachmentIds: [], ...input } as CreateCsConversationInput);
  const customers = await Customer.find({ deletedAt: null, source: 'customer_service' }).sort({ createdAt: 1 }).limit(2).lean();
  const [person, company] = customers.map((c) => String(c._id));

  // جديد — waiting for Operations, with a target date.
  const late = await open({ customerId: person, channel: 'call', type: 'complaint', subject: 'لم يحضر المندوب لاستلام الملابس', details: 'أفاد العميل بأن موعد الجمع فات دون حضور.', priority: 'high', receivedAt: ago(4) });
  await createTransfer(asAgent, late._id, { toDepartment: 'ops', topic: 'تأخر الجمع', priority: 'high', description: 'تأخر الجمع عن الموعد؛ يطلب العميل موعداً جديداً خلال يومين.', targetDate: day(2), attachmentIds: [] });
  // قيد المعالجة with Operations, assigned by its manager; then a question for Customer Service.
  const visit = await open({ customerId: company, channel: 'email', type: 'service_request', subject: 'طلب زيارة لتقييم الكميات', details: 'تطلب الجهة زيارة لتقييم كميات الكرتون في المستودع.', receivedAt: ago(30) });
  const t2 = await createTransfer(asAgent, visit._id, { toDepartment: 'ops', topic: 'الزيارات', priority: 'medium', description: 'زيارة ميدانية لتقييم الكميات قبل تحديد الخدمة المناسبة.', attachmentIds: [] });
  await assignTransfer(asOpsManager, t2._id, String(ops.staff[0]._id));
  await transferAction(asOps, t2._id, { action: 'start' });
  await transferAction(asOps, t2._id, { action: 'ask_cs', reason: 'ما ساعات العمل المناسبة للجهة؟' });
  // مكتمل — Operations recorded the result; Customer Service has not closed yet.
  const container = await open({ contact: { name: 'عميل تجريبي ٥', phone: '0500000025' }, channel: 'whatsapp', type: 'follow_up', subject: 'الحاوية ممتلئة', details: 'يفيد العميل بأن حاوية الحي ممتلئة.', receivedAt: ago(48) });
  const t3 = await createTransfer(asAgent, container._id, { toDepartment: 'ops', topic: 'الحاويات', priority: 'medium', description: 'حاوية ممتلئة في الحي؛ تحتاج تفريغاً.', attachmentIds: [] });
  await transferAction(asOps, t3._id, { action: 'complete', result: 'فُرّغت الحاوية وجُدول تفريغها أسبوعياً.' });
  // معاد إلى خدمة العملاء — Operations says it belongs to Finance; Customer Service re-sends it there.
  const invoice = await open({ customerId: company, channel: 'email', type: 'document_request', subject: 'استفسار عن فاتورة الشهر الماضي', details: 'تسأل الجهة عن بند في الفاتورة.', receivedAt: ago(60) });
  const t4 = await createTransfer(asAgent, invoice._id, { toDepartment: 'ops', topic: 'استلام المواد', priority: 'low', description: 'استفسار عن الكميات المفوترة.', attachmentIds: [] });
  await transferAction(asOpsManager, t4._id, { action: 'return_misrouted', reason: 'الاستفسار يخص الفواتير لدى المالية' });
  const t5 = await createTransfer(asAgent, invoice._id, { toDepartment: 'finance', topic: 'الفواتير', priority: 'low', description: 'استفسار الجهة عن بند في فاتورة الشهر الماضي.', attachmentIds: [] });
  await transferAction(asAgent, t4._id, { action: 'withdraw', reason: 'أُحيل إلى المالية' });
  // مغلق — the whole route, when a Finance member exists in the sample.
  if (asFinance) {
    await transferAction(asFinance, t5._id, { action: 'complete', result: 'البند رسوم تأجير حاوية حسب العقد؛ أُرسل التوضيح.' });
    await transferAction(asAgent, t5._id, { action: 'close' });
  }
  // Leads from conversations [CS §6.8].
  const salesLead = await open({ contact: { name: 'مسؤول تجريبي', phone: '0500000026', organizationName: 'شركة تجريبية للتغليف' }, channel: 'social', platform: 'Instagram', type: 'lead', subject: 'استفسار عن عقد فرز', details: 'شركة تسأل عن عقد فرز دوري.', receivedAt: ago(6) });
  await createLeadFromConversation(asAgent, salesLead._id, { targetDepartment: 'sales', customerName: 'شركة تجريبية للتغليف', contactName: 'مسؤول تجريبي', phone: '0500000026', region: 'الرياض', city: 'الرياض', entityType: 'شركة', interest: 'عقد فرز دوري' });
  const partnerLead = await open({ contact: { name: 'منسق تجريبي', phone: '0500000027', organizationName: 'جمعية تجريبية للحي' }, channel: 'website', type: 'lead', subject: 'جمعية تطلب مبادرة جمع', details: 'جمعية حي تطلب مبادرة لجمع الملابس.', receivedAt: ago(10) });
  await createLeadFromConversation(asAgent, partnerLead._id, { targetDepartment: 'sustainability', customerName: 'جمعية تجريبية للحي', contactName: 'منسق تجريبي', phone: '0500000027', region: 'المنطقة الشرقية', city: 'الخبر', entityType: 'جمعية', interest: 'مبادرة جمع ملابس' });
  return { transfers: await CsTransfer.countDocuments(), leads: 2 };
}

/** A tiny PDF that says it is a sample; nothing real is in it (public repository rule). */
function samplePdf(title: string): Buffer {
  const text = `SAMPLE ONLY - ${title}`;
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

/**
 * Owner walk 2026-12-01: (1) one sample signed contract and one sample invoice get a small dummy PDF marked «تجريبي», so
 * «تنزيل» and «إرسال للعميل» can be shown (docs/CS.md step 21) — the files belong to the Sales and Finance samples, written
 * here as sample data only; (2) one more inactive customer that is in no reactivation request, so step 28 works as written.
 */
async function seedWalkFixes(): Promise<{ sampleFiles: number; extraInactive: number }> {
  let sampleFiles = 0;
  let extraInactive = 0;
  const attach = async (key: string, name: string, title: string, ownerType: string, ownerId: unknown, uploadedBy: Id | undefined) => {
    const body = samplePdf(title);
    await storage().putObject(key, body, 'application/pdf');
    const [a] = await Attachment.create([{ key, originalName: name, mimeType: 'application/pdf', size: body.length, status: 'uploaded', uploadedBy, ownerType, ownerId: String(ownerId), sensitive: true, uploadedAt: new Date() }]);
    return a._id;
  };
  if (!(await Attachment.exists({ key: 'seed/cs-sample-contract.pdf' }))) {
    const contract = await SalesContract.findOne({ deletedAt: null, state: { $in: ['active', 'expiring'] } }).sort({ createdAt: 1 });
    if (contract) {
      const id = await attach('seed/cs-sample-contract.pdf', 'عقد-موقع-تجريبي.pdf', `contract ${contract.number}`, 'sales_contract', contract._id, contract.ownerUserId);
      await SalesContract.updateOne({ _id: contract._id }, { $set: { signedFileAttachmentId: id } });
      sampleFiles += 1;
      const invoice = (await Invoice.findOne({ deletedAt: null, customerId: contract.customerId }).sort({ issueDateTime: -1 })) ?? (await Invoice.findOne({ deletedAt: null }).sort({ issueDateTime: -1 }));
      if (invoice) {
        const inv = await attach('seed/cs-sample-invoice.pdf', 'فاتورة-تجريبية.pdf', `invoice ${invoice.number}`, 'invoice', invoice._id, invoice.issuedByUserId ?? undefined);
        await Invoice.updateOne({ _id: invoice._id }, { $set: { pdfAttachmentId: inv } });
        sampleFiles += 1;
      }
    }
  }
  const cs = await people('cs');
  if (cs?.staff[0] && (await CsInactivity.exists({})) && !(await Customer.exists({ nameAr: 'جهة تجريبية متوقفة عن الطلب' }))) {
    const extra = await createCustomer(await reqOf(cs.staff[0]), { kind: 'organization', nameAr: 'جهة تجريبية متوقفة عن الطلب', phone: '0500000029', region: 'الرياض', city: 'الرياض', confirmDuplicate: true });
    await Customer.collection.updateOne({ _id: new Types.ObjectId(extra._id) }, { $set: { status: 'active', createdAt: new Date(Date.now() - 100 * 86_400_000) } });
    extraInactive = (await runInactivityJob()).opened;
  }
  return { sampleFiles, extraInactive };
}

/**
 * C4 [CS §6.2, §6.11]: one inactivity scan over the sample customers (two followed files are backdated so the list is not
 * empty), a reactivation request to Marketing, and one KPI target as an example of a version. No target value is the
 * owner's: the sample one is marked as sample data in its reason.
 */
async function seedC4(): Promise<{ inactive: number; reactivation: number }> {
  const none = { inactive: 0, reactivation: 0 };
  const cs = await people('cs');
  if (!cs?.manager || (await CsInactivity.countDocuments())) return none;
  const quiet = await Customer.find({ deletedAt: null, source: 'customer_service' }).sort({ createdAt: 1 }).limit(2).lean();
  for (const c of quiet) await Customer.collection.updateOne({ _id: c._id }, { $set: { status: 'active', createdAt: new Date(Date.now() - 95 * 86_400_000) } });
  const scan = await runInactivityJob();
  const asManager = await reqOf(cs.manager);
  let reactivation = 0;
  if (scan.opened) {
    await createReactivation(asManager, { note: 'عملاء لم يُسجل لهم نشاط منذ أكثر من شهرين — حملة تذكير بخدمات الجمع' }).catch(() => null);
    reactivation = 1;
  }
  const period = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 7);
  await setTarget(asManager, { kpiCode: 'cs.leads_referred', period, value: 10, reason: 'بيانات تجريبية' }).catch(() => null);
  return { inactive: scan.opened, reactivation };
}

/** C3 [CS §6.2, §6.9; Q16]: segments on the files Customer Service opened, and an email drafted from a conversation. */
async function seedC3(): Promise<{ segments: number; emails: number }> {
  const none = { segments: 0, emails: 0 };
  const cs = await people('cs');
  if (!cs?.staff[0] || (await Customer.countDocuments({ segment: { $exists: true } })) || (await CsShareLog.countDocuments())) return none;
  const asAgent = await reqOf(cs.staff[0]);
  const files = await Customer.find({ deletedAt: null, source: 'customer_service' }).sort({ createdAt: 1 }).limit(2).lean();
  const segments = ['families', 'companies'];
  for (const [i, f] of files.entries()) await setSegment(asAgent, String(f._id), segments[i]);
  const c = await CsConversation.findOne({ channel: 'email', state: { $in: ['in_progress', 'new'] } }).lean();
  if (c) await emailFromConversation(asAgent, String(c._id), { to: ['customer@example.test'], cc: [], subject: `${c.subject} — رد`, body: 'نشكر تواصلكم، وسنوافيكم بالتقرير بعد مراجعته.', attachmentIds: [] }).catch(() => null);
  return { segments: files.length, emails: c ? 1 : 0 };
}

async function seedC1(): Promise<{ conversations: number; customers: number }> {
  const none = { conversations: 0, customers: 0 };
  if (await CsConversation.countDocuments()) return none;
  const cs = await Department.findOne({ code: 'cs' });
  if (!cs || (await Customer.countDocuments()) < 3) return none;
  const users = await User.find({ departmentId: cs._id, status: 'active', deletedAt: null }).sort({ createdAt: 1 });
  const isManager = (u: InstanceType<typeof User>) => String(cs.managerUserId ?? '') === String(u._id) || (u.roles as RoleAssignment[]).some((r) => r.role === 'department_manager');
  const manager = users.find(isManager);
  const [first, second] = users.filter((u) => !isManager(u));
  if (!manager || !first || !second) return none;

  const [asManager, asFirst, asSecond] = await Promise.all([reqOf(manager), reqOf(first), reqOf(second)]);
  const ago = (hours: number) => new Date(Date.now() - hours * 3600_000).toISOString();
  const open = async (as: AuthedRequest, input: Partial<CreateCsConversationInput> & Pick<CreateCsConversationInput, 'channel' | 'type' | 'subject' | 'details'>) =>
    createConversation(as, { priority: 'medium', attachmentIds: [], ...input } as CreateCsConversationInput);
  const say = (as: AuthedRequest, id: string, input: Partial<AddCsMessageInput> & Pick<AddCsMessageInput, 'kind' | 'body'>) => addMessage(as, id, { attachmentIds: [], ...input } as AddCsMessageInput);
  const act = (as: AuthedRequest, id: string, action: string, extra: Record<string, unknown> = {}) => conversationAction(as, id, { action, ...extra });

  // Two files opened by Customer Service: an individual and an organization (DECISIONS §27 Q9).
  const person = await createCustomer(asFirst, { kind: 'individual', nameAr: 'عميل تجريبي — فرد', phone: '0500000021', region: 'الرياض', city: 'الرياض' });
  const company = await createCustomer(asSecond, { kind: 'organization', nameAr: 'جهة تجريبية للتجزئة', phone: '0500000022', region: 'المنطقة الشرقية', city: 'الدمام' });

  // جديد — just registered, nobody answered yet.
  await open(asFirst, { contact: { name: 'عميل تجريبي ١', phone: '0500000023' }, channel: 'whatsapp', type: 'inquiry', subject: 'استفسار عن أنواع المواد المقبولة', details: 'يسأل العميل عن المواد التي تستلمها الجمعية.', receivedAt: ago(1) });
  await open(asSecond, { contact: { name: 'عميل تجريبي ٢' }, channel: 'social', platform: 'Instagram', type: 'suggestion', subject: 'اقتراح حاوية في الحي', details: 'يقترح العميل وضع حاوية ملابس قرب المسجد.', priority: 'low', receivedAt: ago(5) });
  // قيد المعالجة — replied, still open.
  const progress = await open(asFirst, { customerId: company._id, channel: 'email', type: 'document_request', subject: 'طلب نسخة من تقرير الكميات', details: 'تطلب الجهة تقرير الكميات المجمعة للربع الماضي.', receivedAt: ago(26) });
  await say(asFirst, progress._id, { kind: 'outbound', body: 'استلمنا الطلب وسنرسل التقرير بعد مراجعته مع القسم المختص.' });
  await say(asFirst, progress._id, { kind: 'internal_note', body: 'يُراجع مع التنمية المستدامة قبل الإرسال.' });
  // بانتظار رد — waiting for the customer.
  const waiting = await open(asSecond, { customerId: person._id, channel: 'app', type: 'service_request', subject: 'طلب جمع ملابس', details: 'طلب جمع من المنزل؛ الموعد المفضل مساء الأحد.', receivedAt: ago(30) });
  await say(asSecond, waiting._id, { kind: 'outbound', body: 'نحتاج الموقع الدقيق للمنزل لتحديد أقرب مسار جمع.' });
  await act(asSecond, waiting._id, 'await_reply');
  // شكوى ثم شكوى متكررة للعميل نفسه [CS §6.11].
  const complaint = await open(asFirst, { customerId: person._id, channel: 'call', type: 'complaint', subject: 'تأخر موعد الجمع', details: 'أفاد العميل بأن المندوب لم يحضر في الموعد.', priority: 'high', receivedAt: ago(200) });
  await act(asFirst, complaint._id, 'start');
  await act(asFirst, complaint._id, 'complete', { resolution: 'أُعيدت جدولة الجمع وأُبلغ العميل بالموعد الجديد.' });
  await act(asFirst, complaint._id, 'close', { rating: { score: 3, comment: 'تم الحل بعد تأخير' } });
  const again = await open(asFirst, { customerId: person._id, channel: 'call', type: 'complaint', subject: 'تأخر موعد الجمع مرة أخرى', details: 'تكرر تأخر المندوب عن الموعد.', priority: 'high', previousConversationId: complaint._id, receivedAt: ago(20) });
  await say(asFirst, again._id, { kind: 'call', body: 'اتصلنا بالعميل للاعتذار وأخذ تفاصيل الموعد.', call: { direction: 'outgoing', outcome: 'وافق على موعد بديل' } });
  // مكتمل — the result is recorded, the customer has not been informed yet.
  const done = await open(asSecond, { customerId: company._id, channel: 'call', type: 'inquiry', subject: 'استفسار عن ساعات الاستلام', details: 'تسأل الجهة عن ساعات استلام المواد في المستودع.', receivedAt: ago(50) });
  await act(asSecond, done._id, 'start');
  await act(asSecond, done._id, 'complete', { resolution: 'أُفيدت الجهة بساعات الاستلام المعتمدة.' });
  // مغلق — closed with a rating; and «غير مصنف» closed directly.
  const closed = await open(asSecond, { contact: { name: 'عميل تجريبي ٣', phone: '0500000024' }, channel: 'website', type: 'inquiry', subject: 'استفسار من نموذج الموقع', details: 'يسأل عن طريقة التسجيل في التطبيق.', receivedAt: ago(100) });
  await say(asSecond, closed._id, { kind: 'outbound', body: 'شرحنا خطوات التسجيل وأُرسل رابط التطبيق.' });
  await act(asSecond, closed._id, 'complete', { resolution: 'أُجيب عن الاستفسار.' });
  await act(asSecond, closed._id, 'close', { rating: { score: 5 } });
  const noise = await open(asFirst, { contact: { name: 'رقم غير معروف' }, channel: 'whatsapp', type: 'unclassified', subject: 'رسالة دعائية', details: 'رسالة تسويقية لا علاقة لها بخدمات الجمعية.', priority: 'low', receivedAt: ago(70) });
  await act(asFirst, noise._id, 'dismiss', { reason: 'تواصل عشوائي لا يحتاج معالجة' });
  // The manager moves one conversation to the other agent.
  const moved = await open(asFirst, { customerId: company._id, channel: 'email', type: 'follow_up', subject: 'متابعة طلب التقرير', details: 'تسأل الجهة عن موعد وصول التقرير.', previousConversationId: progress._id, receivedAt: ago(3) });
  await assignConversation(asManager, moved._id, { assigneeUserId: String(second._id), reason: 'توزيع العمل بين الموظفين' });

  return { conversations: await CsConversation.countDocuments(), customers: 2 };
}
