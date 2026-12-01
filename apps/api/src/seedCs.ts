import type { AddCsMessageInput, CreateCsConversationInput, RoleAssignment } from '@eayni/shared';
import { User } from './core/auth/model';
import { Department } from './core/org/model';
import { effectivePermission, roleCodesOf } from './core/rbac/service';
import type { AuthedRequest } from './core/http/context';
import { Customer } from './modules/crm/model';
import { addMessage, assignConversation, conversationAction, createConversation } from './modules/cs/conversations.service';
import { CsConversation } from './modules/cs/model';
import { createCustomer } from './modules/cs/service';

/**
 * Sample Customer Service data for local testing [CS §6.4, §6.5, §6.9]: two files opened by the department and
 * conversations in every state, on every kind of channel and of every type, with replies, a call, a repeated complaint
 * and a rating. Idempotent; everything goes through the module's services, so the sample obeys the same rules as real
 * data. **Every name and phone number is invented** (public repository rule): «عميل تجريبي …» and numbers of the
 * 05000000xx range, which is not assigned to anyone.
 * People come from seedHr: the manager and two members of «خدمة العملاء». The block builds on the Sales sample customers
 * and is skipped when they are absent.
 */
export async function seedCs(): Promise<{ conversations: number; customers: number }> {
  const none = { conversations: 0, customers: 0 };
  if (await CsConversation.countDocuments()) return none;
  const cs = await Department.findOne({ code: 'cs' });
  if (!cs || (await Customer.countDocuments()) < 3) return none;
  const users = await User.find({ departmentId: cs._id, status: 'active', deletedAt: null }).sort({ createdAt: 1 });
  const isManager = (u: InstanceType<typeof User>) => String(cs.managerUserId ?? '') === String(u._id) || (u.roles as RoleAssignment[]).some((r) => r.role === 'department_manager');
  const manager = users.find(isManager);
  const [first, second] = users.filter((u) => !isManager(u));
  if (!manager || !first || !second) return none;

  const reqOf = async (u: InstanceType<typeof User>): Promise<AuthedRequest> => {
    const deptId = u.departmentId ? String(u.departmentId) : undefined;
    const eff = await effectivePermission(u.roles as RoleAssignment[], deptId, 'cs.conversations', 'view', String(u._id));
    return {
      auth: { user: u, roleCodes: await roleCodesOf(u.roles as RoleAssignment[], deptId), ip: '', userAgent: 'seed', requestId: 'seed', session: {} as never },
      authz: { resource: 'cs.conversations', action: 'view', scope: eff?.scope ?? 'own', departmentIds: eff?.departmentIds ?? [] },
      ip: '127.0.0.1',
      headers: {},
    } as unknown as AuthedRequest;
  };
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
