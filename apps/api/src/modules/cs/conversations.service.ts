import type { ClientSession } from 'mongoose';
import {
  CS_CHANNEL_AR,
  CS_CONVERSATION_STATE_AR,
  CS_CONVERSATION_TYPE_AR,
  CS_OPEN_CONVERSATION_STATES,
  CS_PRIORITY_AR,
  arabicSearchRegex,
  createTaskSchema,
  type AddCsMessageInput,
  type CreateCsConversationInput,
  type CsChannel,
  type CsConversationActionInput,
  type CsConversationState,
  type CsConversationType,
  type CsPriority,
  type ListCsConversationsQuery,
  type UpdateCsConversationInput,
} from '@eayni/shared';
import { badRequest, forbidden, notFound } from '../../core/http/errors';
import { SYSTEM_ACTOR, actorFrom, type Actor, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { claimAttachments } from '../../core/files/service';
import { nextNumber } from '../../core/numbering/service';
import { publish } from '../../core/outbox/service';
import { getSetting } from '../../core/settings/service';
import { createTask, lookupAssignee } from '../../core/tasks/service';
import { applyTransition, availableTransitions, getWorkflow } from '../../core/workflow/engine';
import { withTransaction } from '../../db';
import { csCustomerBase, csCustomerCards, csCustomersByPhone, csPhoneDigits, csSearchCustomers } from '../crm/service';
import { OID, csAgents, csDepartmentId, csManagerUserIds, dayEnd, dayStart, eventsOf, logEvent, perm, isWide, userNames } from './access';
import { addWorkingMinutes, deadlines, loadClock, workingMinutesBetween } from './clock';
import { CsConversation, CsMessage, CsTransfer } from './model';
import { CS_CONVERSATION_WORKFLOW } from './workflows';

/**
 * Conversations, requests and inquiries [CS §6.4, §6.5, §6.9]. Until a channel is connected every conversation is
 * registered by hand (DECISIONS §27 Q1); a channel adapter later fills the same record through `ingest`.
 * Rules decided here, in the API (golden rule 1):
 *  - every agent sees the department inbox and may add a message or a call to any open conversation (Q11);
 *  - the state, the data and the resolution are changed by the agent who holds the conversation or by the manager; a
 *    conversation nobody holds is taken by whoever acts on it first; only the manager reassigns;
 *  - messages are append-only; a closed conversation is read-only;
 *  - nothing is marked late while the owner has not set the target for that priority (Q6).
 */
const RESOURCE = 'cs.conversations';
const RECORD = 'cs_conversation';
const PATH = '/cs/conversations';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;

interface Reach {
  view: boolean;
  agent: boolean;
  manager: boolean;
}
export async function reach(req: AuthedRequest): Promise<Reach> {
  const dept = await csDepartmentId();
  const [v, e, a] = await Promise.all([perm(req, RESOURCE, 'view'), perm(req, RESOURCE, 'edit'), perm(req, RESOURCE, 'approve')]);
  return { view: isWide(v, dept), agent: isWide(e, dept), manager: isWide(a, dept) };
}
export async function canReadConversation(req: AuthedRequest, id: string): Promise<boolean> {
  return OID.test(id) && (await reach(req)).view && !!(await CsConversation.exists({ _id: id, deletedAt: null }));
}
export async function conversationLabel(idOrNumber: string) {
  const c = await CsConversation.findOne({ deletedAt: null, $or: [...(OID.test(idOrNumber) ? [{ _id: idOrNumber }] : []), { number: idOrNumber.toUpperCase() }] })
    .select('number subject')
    .lean();
  return c ? { id: String(c._id), label: `${c.number} — ${c.subject}` } : null;
}
async function load(req: AuthedRequest, id: string): Promise<{ c: Row; r: Reach }> {
  const r = await reach(req);
  // Outside Customer Service a conversation looks like a missing one.
  const c = r.view && OID.test(id) ? await CsConversation.findOne({ _id: id, deletedAt: null }) : null;
  if (!c) throw notFound();
  return { c, r };
}
const mine = (req: AuthedRequest, c: Row) => !!c.assigneeUserId && String(c.assigneeUserId) === String(req.auth.user._id);
/** May the caller change this conversation's state and data? */
const holds = (req: AuthedRequest, c: Row, r: Reach) => r.manager || (r.agent && (!c.assigneeUserId || mine(req, c)));
function relations(req: AuthedRequest, c: Row, r: Reach): string[] {
  return [...(r.manager ? ['cs_manager'] : []), ...(holds(req, c, r) ? ['cs_agent'] : [])];
}

// ------------------------------------------------------------------------------------------------
// Cards and lists
// ------------------------------------------------------------------------------------------------
export function overdueFlags(c: Row, now = new Date()) {
  const open = CS_OPEN_CONVERSATION_STATES.includes(c.state);
  return {
    responseOverdue: open && !c.firstResponseAt && !!c.responseDueAt && new Date(c.responseDueAt) < now,
    resolutionOverdue: open && !!c.resolveDueAt && new Date(c.resolveDueAt) < now,
  };
}
async function cards(rows: Row[]) {
  const [customers, people] = await Promise.all([csCustomerCards(rows.map((c) => c.customerId)), userNames(rows.map((c) => c.assigneeUserId))]);
  const now = new Date();
  return rows.map((c) => {
    const customer = c.customerId ? customers.get(String(c.customerId)) : undefined;
    const state = c.state as CsConversationState;
    return {
      _id: String(c._id),
      number: c.number as string,
      customerId: c.customerId ? String(c.customerId) : null,
      customerNumber: customer?.number ?? null,
      customerName: customer?.nameAr ?? c.contact?.name ?? '',
      phone: customer?.phone ?? c.contact?.phone ?? null,
      organizationName: customer && customer.kind === 'organization' ? customer.nameAr : (c.contact?.organizationName ?? null),
      linked: !!customer,
      channel: c.channel as CsChannel,
      channelAr: CS_CHANNEL_AR[c.channel as CsChannel],
      platform: (c.platform ?? null) as string | null,
      type: c.type as CsConversationType,
      typeAr: CS_CONVERSATION_TYPE_AR[c.type as CsConversationType],
      subject: c.subject as string,
      assigneeUserId: c.assigneeUserId ? String(c.assigneeUserId) : null,
      assigneeName: c.assigneeUserId ? (people.get(String(c.assigneeUserId)) ?? '') : '',
      priority: c.priority as CsPriority,
      priorityAr: CS_PRIORITY_AR[c.priority as CsPriority],
      state,
      stateAr: CS_CONVERSATION_STATE_AR[state],
      open: CS_OPEN_CONVERSATION_STATES.includes(state),
      transferredToCode: (c.transferredToCode ?? null) as string | null,
      repeatedComplaint: !!c.repeatedComplaint,
      receivedAt: c.receivedAt as Date,
      firstResponseAt: (c.firstResponseAt ?? null) as Date | null,
      responseDueAt: (c.responseDueAt ?? null) as Date | null,
      resolveDueAt: (c.resolveDueAt ?? null) as Date | null,
      completedAt: (c.completedAt ?? null) as Date | null,
      closedAt: (c.closedAt ?? null) as Date | null,
      ratingScore: (c.rating?.score ?? null) as number | null,
      ...overdueFlags(c, now),
    };
  });
}
export type ConversationCard = Awaited<ReturnType<typeof cards>>[number];

/** The one filter builder of the inbox; the dashboard cards count with it so a card always equals its list (C4). */
export function conversationFilter(q: Partial<ListCsConversationsQuery>, userId: string, now = new Date()): Record<string, unknown> {
  const f: Record<string, unknown> = { deletedAt: null };
  const and: Record<string, unknown>[] = [];
  if (q.channel) f.channel = q.channel;
  if (q.type) f.type = q.type;
  if (q.priority) f.priority = q.priority;
  if (q.state) f.state = q.state;
  else if (q.open === 'true') f.state = { $in: CS_OPEN_CONVERSATION_STATES };
  else if (q.open === 'false') f.state = { $nin: CS_OPEN_CONVERSATION_STATES };
  if (q.assignee === 'me') f.assigneeUserId = userId;
  else if (q.assignee === 'none') f.assigneeUserId = null;
  else if (q.assignee && OID.test(q.assignee)) f.assigneeUserId = q.assignee;
  if (q.customerId) f.customerId = q.customerId;
  if (q.repeated) f.repeatedComplaint = true;
  if (q.rated) f['rating.score'] = { $gte: 1 };
  if (q.from || q.to) f.receivedAt = { ...(q.from ? { $gte: dayStart(q.from) } : {}), ...(q.to ? { $lt: dayEnd(q.to) } : {}) };
  if (q.overdue) {
    const response = { firstResponseAt: null, responseDueAt: { $lt: now } };
    const resolution = { resolveDueAt: { $lt: now } };
    and.push({ state: { $in: CS_OPEN_CONVERSATION_STATES } }, q.overdue === 'response' ? response : q.overdue === 'resolution' ? resolution : { $or: [response, resolution] });
  }
  if (q.q) {
    const rx = arabicSearchRegex(q.q);
    const d = csPhoneDigits(q.q);
    and.push({ $or: [{ number: q.q.toUpperCase() }, { subject: rx }, { 'contact.name': rx }, { 'contact.organizationName': rx }, ...(d && d.length >= 4 ? [{ 'contact.phoneDigits': new RegExp(d.replace(/^0/, '')) }] : [])] });
  }
  if (and.length) f.$and = and;
  return f;
}

export async function listConversations(req: AuthedRequest, q: ListCsConversationsQuery) {
  if (!(await reach(req)).view) throw forbidden('صندوق المحادثات لقسم خدمة العملاء');
  const filter = conversationFilter(q, String(req.auth.user._id));
  // A search also finds conversations through the linked customer's name, number or phone [CS §6.12 «دعم البحث عن العميل»].
  if (q.q) {
    const ids = (await csSearchCustomers(q.q)).map((c) => c._id);
    if (ids.length) {
      const and = filter.$and as Record<string, unknown>[];
      const search = and[and.length - 1] as { $or: Record<string, unknown>[] };
      search.$or.push({ customerId: { $in: ids } });
    }
  }
  const [rows, total] = await Promise.all([
    CsConversation.find(filter).sort({ receivedAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    CsConversation.countDocuments(filter),
  ]);
  return { items: await cards(rows), total, page: q.page, limit: q.limit };
}

// ------------------------------------------------------------------------------------------------
// Registering a conversation [CS §6.4, §6.5]
// ------------------------------------------------------------------------------------------------
async function assertPlatform(channel: string, platform: string | undefined) {
  if (platform === undefined) return;
  if (channel !== 'social') throw badRequest('المنصة للقناة «منصة اجتماعية» فقط', [{ path: 'platform', message: 'اختر القناة «منصة اجتماعية»' }]);
  if (!((await getSetting('cs.platforms')) as string[]).includes(platform)) throw badRequest('المنصة ليست من القائمة', [{ path: 'platform', message: 'اختر من القائمة' }]);
}
/** A complaint that points at an earlier complaint of the same customer is «شكوى متكررة» [CS §6.11; Q14]. */
async function previousOf(id: string | null | undefined, type: string, customerId: unknown, selfId?: unknown) {
  if (!id) return { previous: null, repeated: false };
  const prev = OID.test(id) ? await CsConversation.findOne({ _id: id, deletedAt: null }).select('type customerId number').lean() : null;
  if (!prev || String(prev._id) === String(selfId ?? '')) throw badRequest('المحادثة السابقة غير موجودة', [{ path: 'previousConversationId', message: 'اختر محادثة سابقة' }]);
  const sameCustomer = !!customerId && !!prev.customerId && String(prev.customerId) === String(customerId);
  return { previous: prev, repeated: type === 'complaint' && prev.type === 'complaint' && sameCustomer };
}

interface NewConversation {
  input: CreateCsConversationInput;
  actor: Actor;
  byUserId?: unknown;
  byName: string;
  assigneeUserId?: unknown;
  external?: { adapter: string; threadId: string };
}
async function insertConversation(n: NewConversation, session?: ClientSession) {
  const { input } = n;
  const now = new Date();
  const receivedAt = input.receivedAt ? new Date(input.receivedAt) : now;
  if (receivedAt.getTime() > now.getTime() + 60_000) throw badRequest('وقت وصول الطلب في المستقبل', [{ path: 'receivedAt', message: 'وقت الوصول لا يكون بعد الآن' }]);
  const due = deadlines(await loadClock(), input.priority, receivedAt);
  const { repeated } = await previousOf(input.previousConversationId, input.type, input.customerId);
  // A phone call is answered when it is received: the first response is the call itself.
  const answered = input.channel === 'call' && !n.external;
  const [c] = await CsConversation.create(
    [
      {
        number: await nextNumber('csConversation', session),
        departmentId: await csDepartmentId(),
        customerId: input.customerId,
        contact: input.customerId ? undefined : { ...input.contact, phoneDigits: csPhoneDigits(input.contact?.phone) },
        channel: input.channel,
        platform: input.platform,
        type: input.type,
        subject: input.subject,
        details: input.details,
        attachmentIds: input.attachmentIds,
        assigneeUserId: n.assigneeUserId,
        priority: input.priority,
        state: 'new',
        stateEnteredAt: now,
        previousConversationId: input.previousConversationId,
        repeatedComplaint: repeated,
        receivedAt,
        firstResponseAt: answered ? receivedAt : undefined,
        ...due,
        external: n.external,
        createdByUserId: n.byUserId,
      },
    ],
    { session },
  );
  await CsMessage.create(
    [{ conversationId: c._id, kind: answered ? 'call' : 'inbound', channel: input.channel, body: input.details, attachmentIds: [], authorUserId: n.byUserId, authorName: n.byName, occurredAt: receivedAt, source: n.external ? 'adapter' : 'manual', ...(answered ? { call: { direction: 'incoming' } } : {}) }],
    { session },
  );
  await recordAudit(n.actor, { action: 'create', resource: RESOURCE, resourceId: String(c._id), after: { number: c.number, channel: c.channel, type: c.type, priority: c.priority, customerId: input.customerId } }, session);
  await publish({ type: 'cs.conversation.created', aggregateType: RECORD, aggregateId: String(c._id), actorUserId: n.actor.userId, payload: { id: String(c._id), number: c.number, channel: c.channel, type: c.type, customerId: input.customerId ?? null } }, session);
  return c;
}

export async function createConversation(req: AuthedRequest, input: CreateCsConversationInput) {
  const r = await reach(req);
  if (!r.agent) throw forbidden('تسجيل المحادثات لموظفي خدمة العملاء');
  if (input.customerId && !(await csCustomerBase(input.customerId))) throw badRequest('ملف العميل غير موجود', [{ path: 'customerId', message: 'اختر ملف العميل' }]);
  await assertPlatform(input.channel, input.platform);
  const c = await withTransaction(async (session) => {
    // The agent who registers a conversation is the one talking to the customer: it starts in his name.
    const doc = await insertConversation({ input, actor: actorFrom(req), byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, assigneeUserId: req.auth.user._id }, session);
    if (input.attachmentIds.length) await claimAttachments(input.attachmentIds, RECORD, String(doc._id), req.auth.user._id, session);
    await logEvent(req, { recordType: 'conversation', recordId: doc._id, type: 'created', to: CS_CONVERSATION_STATE_AR.new }, session);
    return doc;
  });
  return getConversation(req, String(c._id));
}

// ------------------------------------------------------------------------------------------------
// Reading
// ------------------------------------------------------------------------------------------------
export async function messagesOf(conversationId: unknown) {
  const rows = await CsMessage.find({ conversationId }).sort({ occurredAt: 1, at: 1 }).lean();
  return rows.map((m) => ({
    _id: String(m._id),
    kind: m.kind,
    channel: m.channel,
    body: m.body,
    attachmentIds: (m.attachmentIds ?? []).map(String),
    authorName: m.authorName ?? '',
    occurredAt: m.occurredAt,
    at: m.at,
    source: m.source,
    call: m.call?.direction ? { direction: m.call.direction, outcome: m.call.outcome ?? '', followUpTaskId: m.call.followUpTaskId ? String(m.call.followUpTaskId) : null, followUpTaskNumber: m.call.followUpTaskNumber ?? null } : null,
    delivery: m.delivery?.state ?? null,
  }));
}

export async function getConversation(req: AuthedRequest, id: string) {
  const { c, r } = await load(req, id);
  const def = await getWorkflow(CS_CONVERSATION_WORKFLOW);
  const [card] = await cards([c.toObject()]);
  const rel = relations(req, c, r);
  const open = card.open || card.state === 'completed';
  const customer = c.customerId ? await csCustomerBase(String(c.customerId)) : null;
  const previous = c.previousConversationId ? await CsConversation.findById(c.previousConversationId).select('number subject type state').lean() : null;
  // «دعم البحث عن العميل وربط المحادثات السابقة» [CS §6.12]: files with the same phone, and the same caller's earlier conversations.
  const phoneDigits = c.contact?.phoneDigits as string | undefined;
  const [suggestedCustomers, earlier] = await Promise.all([
    customer ? [] : csCustomersByPhone(c.contact?.phone),
    CsConversation.find({ deletedAt: null, _id: { $ne: c._id }, ...(c.customerId ? { customerId: c.customerId } : phoneDigits ? { 'contact.phoneDigits': phoneDigits } : { _id: null }) })
      .sort({ receivedAt: -1 })
      .limit(20)
      .lean(),
  ]);
  const actions = availableTransitions(def, card.state, rel)
    .filter((t) => !['transfer', 'transfer_result'].includes(t.code))
    .filter((t) => t.code !== 'dismiss' || c.type === 'unclassified')
    .map((t) => ({ code: t.code, labelAr: t.labelAr, requireReason: t.requireReason }));
  return {
    ...card,
    details: c.details as string,
    contact: c.customerId ? null : { name: c.contact?.name ?? '', phone: c.contact?.phone ?? null, organizationName: c.contact?.organizationName ?? null, email: c.contact?.email ?? null },
    customer,
    attachmentIds: (c.attachmentIds ?? []).map(String),
    resolution: (c.resolution ?? '') as string,
    rating: c.rating?.score ? { score: c.rating.score as number, comment: (c.rating.comment ?? '') as string, at: c.rating.at as Date, source: c.rating.source as string } : null,
    previous: previous ? { _id: String(previous._id), number: previous.number, subject: previous.subject, typeAr: CS_CONVERSATION_TYPE_AR[previous.type as CsConversationType], stateAr: CS_CONVERSATION_STATE_AR[previous.state as CsConversationState] } : null,
    waitedMinutes: Math.round(((c.waitedMs ?? 0) + (c.waitingSince ? Date.now() - new Date(c.waitingSince).getTime() : 0)) / 60_000),
    targetsSet: { response: !!c.responseDueAt || !!c.firstResponseAt, resolution: !!c.hadResolveTarget },
    messages: await messagesOf(c._id),
    suggestedCustomers,
    earlier: (await cards(earlier)).map((e) => ({ _id: e._id, number: e.number, subject: e.subject, type: e.type, typeAr: e.typeAr, stateAr: e.stateAr, receivedAt: e.receivedAt })),
    actions,
    can: {
      message: r.agent && open,
      edit: holds(req, c, r) && open,
      take: r.agent && card.open && !c.assigneeUserId,
      assign: r.manager && open,
      link: holds(req, c, r) && open && !c.customerId,
      rate: holds(req, c, r) && (card.state === 'completed' || card.state === 'closed') && !c.rating?.score,
      transfer: holds(req, c, r) && ['new', 'in_progress', 'awaiting_reply'].includes(card.state),
      lead: holds(req, c, r) && card.state !== 'closed' && !c.leadId,
    },
    log: await eventsOf('conversation', c._id),
    ...(await linked(c)),
  };
}
/** What other records hang on the conversation; registered by the services that own them (C2). */
type Linked = (c: Row) => Promise<Record<string, unknown>>;
let linked: Linked = async () => ({});
export function setConversationLinks(fn: Linked): void {
  linked = fn;
}

// ------------------------------------------------------------------------------------------------
// Editing, linking, assigning
// ------------------------------------------------------------------------------------------------
function assertOpen(c: Row) {
  if (c.state === 'closed') throw badRequest('المحادثة مغلقة ولا تقبل التعديل');
}
/** Whoever acts on a conversation nobody holds takes it. */
const takeIfFree = (req: AuthedRequest, c: Row) => (c.assigneeUserId ? {} : { assigneeUserId: req.auth.user._id });

export async function updateConversation(req: AuthedRequest, id: string, input: UpdateCsConversationInput) {
  const { c, r } = await load(req, id);
  if (!holds(req, c, r)) throw forbidden('المحادثة لدى موظف آخر؛ التعديل له أو لمدير القسم');
  assertOpen(c);
  const { addAttachmentIds, contact, ...fields } = input;
  if (contact && c.customerId) throw badRequest('بيانات المتصل تؤخذ من ملف العميل المرتبط');
  if (fields.platform !== undefined) await assertPlatform(c.channel, fields.platform);
  const set: Record<string, unknown> = { ...fields };
  if (contact) set.contact = { ...contact, phoneDigits: csPhoneDigits(contact.phone) };
  const type = fields.type ?? c.type;
  if (fields.previousConversationId !== undefined || fields.type) {
    const prevId = fields.previousConversationId === undefined ? (c.previousConversationId ? String(c.previousConversationId) : null) : fields.previousConversationId;
    set.repeatedComplaint = (await previousOf(prevId, type, c.customerId, c._id)).repeated;
  }
  if (fields.priority && fields.priority !== c.priority) {
    // The targets of the new priority apply from the time the request arrived; time spent waiting on the customer stays out.
    const clock = await loadClock();
    const due = deadlines(clock, fields.priority, new Date(c.receivedAt));
    const shifted = due.resolveDueAt ? new Date(due.resolveDueAt.getTime() + (c.waitedMs ?? 0)) : null;
    set.responseDueAt = c.firstResponseAt ? c.responseDueAt : due.responseDueAt;
    set.hadResolveTarget = due.hadResolveTarget;
    if (c.state === 'awaiting_reply') set.resolveRemainingMinutes = shifted ? workingMinutesBetween(new Date(c.waitingSince ?? Date.now()), shifted, clock.hours) : null;
    else set.resolveDueAt = shifted;
    set.responseOverdueNotifiedAt = null;
    set.resolutionOverdueNotifiedAt = null;
  }
  const changed = [...Object.keys(fields), ...(contact ? ['contact'] : []), ...(addAttachmentIds?.length ? ['attachments'] : [])];
  if (!changed.length) return getConversation(req, id);
  const before = Object.fromEntries(Object.keys(fields).map((k) => [k, c[k]]));
  await withTransaction(async (session) => {
    if (addAttachmentIds?.length) await claimAttachments(addAttachmentIds, RECORD, String(c._id), req.auth.user._id, session);
    await CsConversation.updateOne({ _id: c._id }, { $set: { ...set, ...takeIfFree(req, c) }, ...(addAttachmentIds?.length ? { $addToSet: { attachmentIds: { $each: addAttachmentIds } } } : {}) }, { session });
    await logEvent(req, { recordType: 'conversation', recordId: c._id, type: 'edited', fields: changed, ...(fields.priority && fields.priority !== c.priority ? { from: CS_PRIORITY_AR[c.priority as CsPriority], to: CS_PRIORITY_AR[fields.priority] } : {}) }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: RESOURCE, resourceId: id, before, after: fields }, session);
  });
  return getConversation(req, id);
}

/** «ربط المحادثة بملف العميل عند توفر بياناته» [CS §6.4]. */
export async function linkCustomer(req: AuthedRequest, id: string, customerId: string) {
  const { c, r } = await load(req, id);
  if (!holds(req, c, r)) throw forbidden('المحادثة لدى موظف آخر؛ الربط له أو لمدير القسم');
  assertOpen(c);
  const customer = await csCustomerBase(customerId);
  if (!customer) throw badRequest('ملف العميل غير موجود', [{ path: 'customerId', message: 'اختر ملف العميل' }]);
  // QA owner FLW-15 review [CS §6.6, §6.7]: the conversation's transfers made before the file was known join it too, so
  // Operations' visits and weights on them reach the customer file and the inactivity rule. A transfer that already
  // names a customer keeps it.
  const orphans = await CsTransfer.find({ conversationId: c._id, deletedAt: null, customerId: null }).select('_id').lean();
  await withTransaction(async (session) => {
    await CsConversation.updateOne({ _id: c._id }, { $set: { customerId, ...takeIfFree(req, c) } }, { session });
    await logEvent(req, { recordType: 'conversation', recordId: c._id, type: 'customer_linked', to: `${customer.number} — ${customer.nameAr}` }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: RESOURCE, resourceId: id, before: { customerId: c.customerId ? String(c.customerId) : null }, after: { customerId } }, session);
    for (const t of orphans) {
      const upd = await CsTransfer.updateOne({ _id: t._id, customerId: null }, { $set: { customerId } }, { session });
      if (upd.modifiedCount !== 1) continue;
      await logEvent(req, { recordType: 'transfer', recordId: t._id, type: 'customer_linked', to: `${customer.number} — ${customer.nameAr}` }, session);
      await recordAudit(actorFrom(req), { action: 'update', resource: 'cs.transfers', resourceId: String(t._id), before: { customerId: null }, after: { customerId, conversationId: id } }, session);
    }
  });
  return getConversation(req, id);
}

/** «توزيع المحادثات على موظفي خدمة العملاء» [CS §6.4]: the manager assigns; an agent takes one that nobody holds. */
export async function assignConversation(req: AuthedRequest, id: string, input: { assigneeUserId: string; reason?: string }) {
  const { c, r } = await load(req, id);
  assertOpen(c);
  const me = String(req.auth.user._id);
  const self = input.assigneeUserId === me;
  if (!r.manager && !(r.agent && self && !c.assigneeUserId)) throw forbidden('توزيع المحادثات لمدير خدمة العملاء');
  if (!(await csAgents()).some((a) => a.userId === input.assigneeUserId)) throw badRequest('الموظف ليس من قسم خدمة العملاء', [{ path: 'assigneeUserId', message: 'اختر من موظفي خدمة العملاء' }]);
  const previous = c.assigneeUserId ? String(c.assigneeUserId) : null;
  if (previous === input.assigneeUserId) return getConversation(req, id);
  if (previous && !input.reason?.trim()) throw badRequest('سبب إعادة الإسناد مطلوب', [{ path: 'reason', message: 'اكتب سبب إعادة الإسناد' }]);
  const names = await userNames([previous, input.assigneeUserId]);
  await withTransaction(async (session) => {
    const upd = await CsConversation.updateOne({ _id: c._id, assigneeUserId: c.assigneeUserId ?? null }, { $set: { assigneeUserId: input.assigneeUserId } }, { session });
    if (upd.modifiedCount !== 1) throw badRequest('تغيّر الموظف المسؤول أثناء العمل، حدّث الصفحة');
    await logEvent(req, { recordType: 'conversation', recordId: c._id, type: previous ? 'reassigned' : self ? 'taken' : 'assigned', from: previous ? names.get(previous) : undefined, to: names.get(input.assigneeUserId), note: input.reason?.trim() || undefined }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: RESOURCE, resourceId: id, before: { assigneeUserId: previous }, after: { assigneeUserId: input.assigneeUserId, reason: input.reason } }, session);
  });
  await notify({ userIds: [input.assigneeUserId].filter((u) => u !== me), type: 'cs.conversation.assigned', bodyAr: `${c.number} — ${c.subject}`, link: `${PATH}/${c._id}`, data: { id: String(c._id) } });
  // The agent who had it is told it moved, and to whom — not that it was assigned to him.
  if (previous && previous !== me)
    await notify({ userIds: [previous], type: 'cs.conversation.reassigned_away', bodyAr: `${c.number} — ${c.subject} ← ${names.get(input.assigneeUserId) ?? ''}`, link: `${PATH}/${c._id}`, data: { id: String(c._id), to: input.assigneeUserId } });
  return getConversation(req, id);
}

// ------------------------------------------------------------------------------------------------
// State changes
// ------------------------------------------------------------------------------------------------
/** What the clock keeps when a state changes: waiting on the customer stops the resolution clock (Q6). */
async function clockFields(c: Row, to: CsConversationState, now: Date): Promise<Record<string, unknown>> {
  const set: Record<string, unknown> = {};
  const hours = (await loadClock()).hours;
  if (to === 'awaiting_reply') {
    set.waitingSince = now;
    if (c.resolveDueAt) {
      set.resolveRemainingMinutes = workingMinutesBetween(now, new Date(c.resolveDueAt), hours);
      set.resolveDueAt = null;
    }
  } else if (c.state === 'awaiting_reply') {
    set.waitedMs = (c.waitedMs ?? 0) + (c.waitingSince ? now.getTime() - new Date(c.waitingSince).getTime() : 0);
    set.waitingSince = null;
    if (c.resolveRemainingMinutes !== null && c.resolveRemainingMinutes !== undefined) {
      set.resolveDueAt = addWorkingMinutes(now, c.resolveRemainingMinutes, hours);
      set.resolveRemainingMinutes = null;
      set.resolutionOverdueNotifiedAt = null;
    }
  }
  if (to === 'completed') set.completedAt = now;
  if (to === 'in_progress' && c.state === 'completed') set.completedAt = null;
  return set;
}

interface Move {
  code: string;
  actor: Actor;
  relations: string[];
  reason?: string;
  payload?: Record<string, unknown>;
  set?: Record<string, unknown>;
  req: AuthedRequest | null;
  note?: string;
}
/** One transition inside the caller's transaction: conditional update, stage log, event, audit, outbox. */
export async function moveConversation(c: Row, m: Move, session?: ClientSession): Promise<CsConversationState> {
  const def = await getWorkflow(CS_CONVERSATION_WORKFLOW);
  const from = c.state as CsConversationState;
  const now = new Date();
  const target = def.transitions.find((t) => t.code === m.code)?.to as CsConversationState | undefined;
  const clock = target ? await clockFields(c, target, now) : {};
  const out = await applyTransition({
    def,
    record: { _id: c._id, number: c.number, state: c.state, stateEnteredAt: c.stateEnteredAt, dueAt: null, closedAt: c.closedAt ?? null },
    recordType: RECORD,
    transition: m.code,
    actor: m.actor,
    actorRelations: m.relations,
    payload: m.payload,
    reason: m.reason,
    departmentId: String(c.departmentId),
    now,
    session,
    persist: async (fields, s) => (await CsConversation.updateOne({ _id: c._id, state: from }, { $set: { ...fields, ...clock, ...(m.set ?? {}) } }, { session: s })).modifiedCount === 1,
  });
  const to = out.to as CsConversationState;
  await logEvent(m.req, { recordType: 'conversation', recordId: c._id, type: m.code, from: CS_CONVERSATION_STATE_AR[from], to: CS_CONVERSATION_STATE_AR[to], note: [m.reason?.trim(), m.note].filter(Boolean).join(' — ') || undefined }, session);
  await recordAudit(m.actor, { action: 'transition', resource: RESOURCE, resourceId: String(c._id), before: { state: from }, after: { state: to, reason: m.reason, ...(m.payload ?? {}) } }, session);
  await publish({ type: to === 'closed' ? 'cs.conversation.closed' : 'cs.conversation.state_changed', aggregateType: RECORD, aggregateId: String(c._id), actorUserId: m.actor.userId, payload: { id: String(c._id), number: c.number, state: to, transition: m.code } }, session);
  return to;
}

export async function conversationAction(req: AuthedRequest, id: string, input: CsConversationActionInput) {
  const { c, r } = await load(req, id);
  const code = input.action;
  if (['transfer', 'transfer_result'].includes(code)) throw badRequest('التحويل إلى الأقسام من شاشة التحويل');
  if (!holds(req, c, r)) throw forbidden('المحادثة لدى موظف آخر؛ الإجراء له أو لمدير القسم');
  if (code === 'dismiss' && c.type !== 'unclassified') throw badRequest('الإغلاق المباشر للتواصل غير المصنف فقط؛ سجّل نتيجة المعالجة أولاً');
  if (input.rating && code !== 'close') throw badRequest('التقييم يُسجل عند الإغلاق');
  if (input.resolution !== undefined && code !== 'complete') throw badRequest('نتيجة المعالجة تُسجل عند الإكمال');
  const set: Record<string, unknown> = { ...takeIfFree(req, c) };
  if (code === 'complete') {
    // «نتيجة المعالجة: الحل أو الإجراء المتخذ» [CS §6.5] — required whatever the workflow configuration says.
    if (!input.resolution?.trim()) throw badRequest('نتيجة المعالجة مطلوبة', [{ path: 'resolution', message: 'اكتب الحل أو الإجراء المتخذ' }]);
    set.resolution = input.resolution.trim();
  }
  if (code === 'dismiss') set.resolution = input.reason?.trim();
  if (code === 'close' && input.rating) set.rating = ratingValue(req, input.rating);
  await withTransaction((session) => moveConversation(c, { code, actor: actorFrom(req), relations: relations(req, c, r), reason: input.reason, payload: { resolution: input.resolution?.trim() }, set, req, note: input.rating ? `التقييم: ${input.rating.score} من 5` : undefined }, session));
  return getConversation(req, id);
}

/** «تقييم الخدمة: تقييم العميل بعد إغلاق الطلب» — recorded by the agent until a channel can ask the customer (Q7). */
const ratingValue = (req: AuthedRequest, rating: { score: number; comment?: string }) => ({ score: rating.score, comment: rating.comment, at: new Date(), recordedByUserId: req.auth.user._id, source: 'recorded_by_agent' });
export async function rateConversation(req: AuthedRequest, id: string, rating: { score: number; comment?: string }) {
  const { c, r } = await load(req, id);
  if (!holds(req, c, r)) throw forbidden('المحادثة لدى موظف آخر؛ التقييم يسجله هو أو مدير القسم');
  if (!['completed', 'closed'].includes(c.state)) throw badRequest('التقييم بعد اكتمال المعالجة');
  // A rating is the customer's word: it is recorded once and never rewritten.
  const upd = await CsConversation.updateOne({ _id: c._id, 'rating.score': { $exists: false } }, { $set: { rating: ratingValue(req, rating) } });
  if (upd.modifiedCount !== 1) throw badRequest('سُجل تقييم لهذه المحادثة من قبل');
  await logEvent(req, { recordType: 'conversation', recordId: c._id, type: 'rated', note: `${rating.score} من 5` });
  await recordAudit(actorFrom(req), { action: 'update', resource: RESOURCE, resourceId: id, after: { rating: rating.score } });
  return getConversation(req, id);
}

// ------------------------------------------------------------------------------------------------
// Messages, replies and calls [CS §6.4, §6.9]
// ------------------------------------------------------------------------------------------------
export async function addMessage(req: AuthedRequest, id: string, input: AddCsMessageInput) {
  const { c, r } = await load(req, id);
  if (!r.agent) throw forbidden('الرد على العملاء لموظفي خدمة العملاء');
  assertOpen(c);
  const now = new Date();
  const occurredAt = input.occurredAt ? new Date(input.occurredAt) : now;
  if (occurredAt.getTime() > now.getTime() + 60_000) throw badRequest('وقت الرسالة في المستقبل', [{ path: 'occurredAt', message: 'الوقت لا يكون بعد الآن' }]);
  // The tasks store gives work only to an employee on duty: checked before anything is written.
  if (input.call?.followUp && !(await lookupAssignee(String(req.auth.user._id)))?.active) throw badRequest('لا يمكن إنشاء طلب متابعة: لا يوجد لك ملف موظف على رأس العمل', [{ path: 'call.followUp', message: 'راجع الموارد البشرية' }]);
  // A reply or a call is the response the customer was waiting for; a note between colleagues is not.
  const responds = input.kind === 'outbound' || input.kind === 'call';
  const message = await withTransaction(async (session) => {
    const [m] = await CsMessage.create(
      [
        {
          conversationId: c._id,
          kind: input.kind,
          channel: input.kind === 'call' ? 'call' : c.channel,
          body: input.body,
          attachmentIds: input.attachmentIds,
          authorUserId: req.auth.user._id,
          authorName: req.auth.user.displayNameAr,
          occurredAt,
          source: 'manual',
          ...(input.call ? { call: { direction: input.call.direction, outcome: input.call.outcome } } : {}),
          // Nothing is connected yet: the reply is typed here and sent from the channel's own tool (Q1).
          ...(input.kind === 'outbound' ? { delivery: { state: 'recorded' } } : {}),
        },
      ],
      { session },
    );
    if (input.attachmentIds.length) await claimAttachments(input.attachmentIds, RECORD, String(c._id), req.auth.user._id, session);
    const set: Record<string, unknown> = {};
    if (responds && !c.firstResponseAt) set.firstResponseAt = occurredAt;
    if (responds && c.state === 'new') await moveConversation(c, { code: 'start', actor: actorFrom(req), relations: ['cs_system'], set: { ...set, ...takeIfFree(req, c) }, req }, session);
    else if (input.kind === 'inbound' && c.state === 'awaiting_reply') await moveConversation(c, { code: 'resume', actor: actorFrom(req), relations: ['cs_system'], req, note: 'وصل رد العميل' }, session);
    else if (Object.keys(set).length) await CsConversation.updateOne({ _id: c._id }, { $set: set }, { session });
    await logEvent(req, { recordType: 'conversation', recordId: c._id, type: `message_${input.kind}` }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'cs.messages', resourceId: String(m._id), after: { conversationId: String(c._id), kind: input.kind } }, session);
    return m;
  });
  // «إنشاء طلب متابعة من المكالمة» [CS §6.9]: a task in the agent's own name, linked to the conversation.
  if (input.call?.followUp) {
    const body = createTaskSchema.parse({ title: input.call.followUp.title, dueAt: input.call.followUp.dueAt, assigneeId: String(req.auth.user._id), source: { type: 'cs_conversation', id: String(c._id) }, description: `${c.number} — ${c.subject}` });
    const task = (await createTask(req, body)) as { _id: unknown; number: string };
    await CsMessage.updateOne({ _id: message._id }, { $set: { 'call.followUpTaskId': task._id, 'call.followUpTaskNumber': task.number } });
  }
  return getConversation(req, id);
}

// ------------------------------------------------------------------------------------------------
// Channel adapters fill the same record [CS §6.4; DECISIONS §27 Q1]
// ------------------------------------------------------------------------------------------------
export interface InboundMessage {
  adapter: string;
  channel: CsChannel;
  platform?: string;
  threadId: string;
  messageId: string;
  from: { name: string; phone?: string; email?: string };
  body: string;
  at: Date;
}
/** Idempotent on the provider's message id: a webhook delivered twice adds one message. */
export async function ingest(msg: InboundMessage): Promise<{ conversationId: string; created: boolean; duplicate: boolean }> {
  const externalId = `${msg.adapter}:${msg.messageId}`;
  const seen = await CsMessage.findOne({ externalId }).select('conversationId').lean();
  if (seen) return { conversationId: String(seen.conversationId), created: false, duplicate: true };
  const open = await CsConversation.findOne({ deletedAt: null, 'external.adapter': msg.adapter, 'external.threadId': msg.threadId, state: { $ne: 'closed' } });
  try {
    return await withTransaction(async (session) => {
      if (open) {
        await CsMessage.create([{ conversationId: open._id, kind: 'inbound', channel: msg.channel, body: msg.body, authorName: msg.from.name, occurredAt: msg.at, source: 'adapter', externalId }], { session });
        if (open.state === 'awaiting_reply') await moveConversation(open, { code: 'resume', actor: SYSTEM_ACTOR, relations: ['cs_system'], req: null, note: 'وصل رد العميل' }, session);
        else await logEvent(null, { recordType: 'conversation', recordId: open._id, type: 'message_inbound' }, session);
        return { conversationId: String(open._id), created: false, duplicate: false };
      }
      const matches = await csCustomersByPhone(msg.from.phone);
      const c = await insertConversation(
        {
          input: { customerId: matches.length === 1 ? matches[0]._id : undefined, contact: { name: msg.from.name, phone: msg.from.phone, email: msg.from.email }, channel: msg.channel, platform: msg.platform, type: 'unclassified', subject: msg.body.slice(0, 80), details: msg.body, priority: 'medium', receivedAt: msg.at.toISOString(), attachmentIds: [] },
          actor: SYSTEM_ACTOR,
          byName: msg.from.name,
          external: { adapter: msg.adapter, threadId: msg.threadId },
        },
        session,
      );
      await CsMessage.updateOne({ conversationId: c._id }, { $set: { externalId } }, { session });
      await logEvent(null, { recordType: 'conversation', recordId: c._id, type: 'created', to: CS_CONVERSATION_STATE_AR.new, note: msg.adapter }, session);
      return { conversationId: String(c._id), created: true, duplicate: false };
    });
  } catch (e) {
    // Two deliveries of the same message raced: the unique index kept one.
    if ((e as { code?: number }).code === 11000) {
      const kept = await CsMessage.findOne({ externalId }).select('conversationId').lean();
      if (kept) return { conversationId: String(kept.conversationId), created: false, duplicate: true };
    }
    throw e;
  }
}

// ------------------------------------------------------------------------------------------------
// Late conversations [CS §6.10 «الطلبات المتأخرة», §6.12 «إشعارات … عند التأخير»]
// ------------------------------------------------------------------------------------------------
export async function runOverdueJob(now = new Date()): Promise<{ response: number; resolution: number }> {
  const managers = await csManagerUserIds().catch(() => [] as string[]);
  const out = { response: 0, resolution: 0 };
  const kinds = [
    { key: 'response' as const, filter: { firstResponseAt: null, responseDueAt: { $lt: now }, responseOverdueNotifiedAt: null }, flag: 'responseOverdueNotifiedAt', type: 'cs.conversation.response_overdue' as const },
    { key: 'resolution' as const, filter: { resolveDueAt: { $lt: now }, resolutionOverdueNotifiedAt: null }, flag: 'resolutionOverdueNotifiedAt', type: 'cs.conversation.resolution_overdue' as const },
  ];
  for (const k of kinds) {
    const rows = await CsConversation.find({ deletedAt: null, state: { $in: CS_OPEN_CONVERSATION_STATES }, ...k.filter }).select('number subject assigneeUserId').limit(500).lean();
    for (const c of rows) {
      // Claimed with a conditional update, so two runs never tell the same people twice.
      const claim = await CsConversation.updateOne({ _id: c._id, [k.flag]: null }, { $set: { [k.flag]: now } });
      if (claim.modifiedCount !== 1) continue;
      out[k.key] += 1;
      await logEvent(null, { recordType: 'conversation', recordId: c._id, type: `${k.key}_overdue` });
      await notify({ userIds: [...new Set([...(c.assigneeUserId ? [String(c.assigneeUserId)] : []), ...managers])], type: k.type, bodyAr: `${c.number} — ${c.subject}`, link: `${PATH}/${c._id}`, data: { id: String(c._id) } });
    }
  }
  return out;
}
