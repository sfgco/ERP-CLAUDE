import { CS_CHANNEL_AR, createLeadSchema, type CreateCsLeadInput, type CsChannel, type ListCsLeadsQuery, zodIssues } from '@eayni/shared';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { getSetting } from '../../core/settings/service';
import { createLead, csLeadCards, csReferredLeads } from '../crm/service';
import { OID, csDepartmentId, isWide, logEvent, perm } from './access';
import { reach } from './conversations.service';
import { CsConversation } from './model';

/**
 * «إدارة العملاء المحتملين» [CS §6.8]: the lead is the one CRM record Sales and «التنمية» already work (golden rule 2).
 * Customer Service opens it from the conversation it came from — the conversation stays on the lead — and follows its
 * state and outcome. Converting, assigning and the 24-hour rule remain the receiving department's (SAL §3).
 */
export async function createLeadFromConversation(req: AuthedRequest, conversationId: string, input: CreateCsLeadInput) {
  const r = await reach(req);
  if (!r.agent) throw forbidden('تسجيل العملاء المحتملين لموظفي خدمة العملاء');
  const c = OID.test(conversationId) ? await CsConversation.findOne({ _id: conversationId, deletedAt: null }) : null;
  if (!c) throw notFound();
  const me = String(req.auth.user._id);
  if (!r.manager && c.assigneeUserId && String(c.assigneeUserId) !== me) throw forbidden('المحادثة لدى موظف آخر؛ الإحالة له أو لمدير القسم');
  if (c.state === 'closed') throw badRequest('المحادثة مغلقة');
  if (c.leadId) throw conflict('سُجل عميل محتمل من هذه المحادثة من قبل');
  const types = (await getSetting('crm.leadEntityTypes')) as string[];
  if (input.entityType && !types.includes(input.entityType)) throw badRequest('نوع الجهة ليس من القائمة', [{ path: 'entityType', message: 'اختر من القائمة' }]);
  // «تحديد مصدر العميل» [CS §6.8]: the channel the customer came through, as the conversation recorded it.
  const channel = [CS_CHANNEL_AR[c.channel as CsChannel], c.platform].filter(Boolean).join(' — ');
  const parsed = createLeadSchema.safeParse({ ...input, channel, attachmentIds: [], customerId: c.customerId ? String(c.customerId) : undefined, conversationId: String(c._id), conversationNumber: c.number });
  if (!parsed.success) throw badRequest('بيانات العميل المحتمل غير صحيحة', zodIssues(parsed.error.issues).map((i) => ({ path: i.path.join('.'), message: i.message })));
  const lead = await createLead(req, parsed.data);
  await CsConversation.updateOne({ _id: c._id }, { $set: { leadId: lead._id, ...(c.assigneeUserId ? {} : { assigneeUserId: req.auth.user._id }) } });
  await logEvent(req, { recordType: 'conversation', recordId: c._id, type: 'lead_referred', note: `${lead.number} — ${input.targetDepartment === 'sales' ? 'المبيعات' : 'التنمية المستدامة والشراكات'}` });
  await recordAudit(actorFrom(req), { action: 'update', resource: 'cs.conversations', resourceId: String(c._id), after: { leadId: String(lead._id), leadNumber: lead.number } });
  return (await csLeadCards([lead._id]))[0];
}

/** The lead a conversation produced, with what the receiving department did with it [CS §6.8 «متابعة حالة التحويل ومعرفة نتيجة التواصل»]. */
export async function leadOfConversation(leadId: unknown) {
  return leadId ? ((await csLeadCards([leadId]))[0] ?? null) : null;
}

/** Referrals of the department: an agent sees his own, the manager and the executive all of them. */
export async function listCsLeads(req: AuthedRequest, q: ListCsLeadsQuery) {
  const eff = await perm(req, 'cs.leads', 'view');
  if (!eff) throw forbidden('إحالات العملاء المحتملين لقسم خدمة العملاء');
  const departmentId = await csDepartmentId();
  const all = isWide(eff, departmentId);
  const items = await csReferredLeads({ departmentId, userId: all && !q.mine ? undefined : String(req.auth.user._id), target: q.target, open: q.open === undefined ? undefined : q.open === 'true', converted: !!q.converted, from: q.from, to: q.to });
  return { items, total: items.length, types: (await getSetting('crm.leadEntityTypes')) as string[] };
}
