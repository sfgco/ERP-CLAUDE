import { Types, type ClientSession } from 'mongoose';
import {
  FIN_PROJECT_REF_TYPE_AR,
  PRC_PRIORITY_AR,
  PRC_REQUEST_DEPARTMENT_ACTIONS,
  PRC_REQUEST_STATE_AR,
  PRC_SALES_SERVICE_DEPARTMENT,
  SALES_SERVICE_TYPE_AR,
  type PrcDepartmentRequestTypes,
  type SalesServiceType,
  arabicSearchRegex,
  type PrcCaseActionInput,
  type PrcRequestActionInput,
  type PrcRequestInput,
  type PrcRequestListQuery,
  type PrcRequestState,
  type PrcRequestType,
} from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { actorFrom } from '../../core/http/context';
import { badRequest, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { publish } from '../../core/outbox/service';
import { notify } from '../../core/notifications/service';
import { claimAttachments } from '../../core/files/service';
import { getSetting } from '../../core/settings/service';
import { nextNumber } from '../../core/numbering/service';
import { resolveRecord } from '../../core/records/resolvers';
import { riyadhDate } from '../../core/dates/businessDays';
import { applyTransition, availableTransitions, getWorkflow, initWorkflow } from '../../core/workflow/engine';
import { withTransaction, type FieldsOf } from '../../db';
import { departmentSideUserIds } from '../finance/access';
import { assertFinanceStep, requiredApproval } from '../finance/authority';
import { activeCostCentres } from '../finance/lists.service';
import { User } from '../../core/auth/model';
import { OID, departmentNames, logPrcEvent, prcEventsOf, prcReach, procurementUserIds, userNames, type PrcReach } from './access';
import { PrcCase, PrcRequest, type PrcRequestDoc } from './model';
import { PRC_REQUEST_WORKFLOW } from './workflows';
import { refuse } from './errors';
import { activeQuotes, comparisonOf, quotePeopleOf, recommendationOf } from './share';
import { PrcQuote } from './quotes.model';
import { resolveSuppliers, partyNames } from './resolve';
import { cancelOrderOf, orderSummaryOf } from './supply.share';
import { PrcOrder } from './orders.model';
import { sentPurchaseOrderIds } from '../finance/share';

/**
 * «طلب الشراء» from the department's side [PRC §2, §9; EP §9.1; docs/PRC_PLAN.md §3.1, §4.1, §5; DECISIONS §31 Q2–Q4].
 * The department manager (or a delegate he named for Finance, as a preparer) fills a draft; only the manager sends it.
 * Procurement's steps on the same record (take, completion, refusal) come through the inbox and this module's port.
 */
type Doc = PrcRequestDoc & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };
const STATE_AR = PRC_REQUEST_STATE_AR;
/** Procurement's steps on its own request (the port's actions); the rest are the department's. */
export const PRC_REQUEST_PROCUREMENT_ACTIONS = ['take', 'ask_department', 'procurement_reject', 'send_to_finance', 'resubmit', 'cancel'] as const;
/** P3: the order's steps on the request — taken by the order service, never from the inbox. */
export const PRC_SUPPLY_STEPS = ['issue_order', 'start_supply', 'receive_partial', 'receive_full'] as const;
/** Finance's steps on the request (P2), reached through Finance's inbox and the port `prc_request`. */
export const PRC_FINANCE_ACTIONS = ['finance_return', 'finance_approve', 'finance_reject'] as const;
const EVENT: Record<string, string> = {
  send: 'procurement.request.sent',
  take: 'procurement.request.taken',
  ask_department: 'procurement.request.returned',
  answer: 'procurement.request.answered',
  procurement_reject: 'procurement.request.rejected',
  withdraw: 'procurement.request.withdrawn',
  send_to_finance: 'procurement.request.sent_to_finance',
  resubmit: 'procurement.request.sent_to_finance',
  finance_return: 'procurement.request.finance_returned',
  finance_approve: 'procurement.request.finance_decided',
  finance_reject: 'procurement.request.finance_decided',
};

export async function typesList(): Promise<PrcRequestType[]> {
  return (await getSetting('procurement.requestTypes')) as PrcRequestType[];
}

/**
 * R7 [SAL §5; DECISIONS §42 Q22–Q24]: what one department may ask Procurement for — the types its setting allows (`null`:
 * all, as for every department not listed) — and whether its request names the Sales service it serves: Sales, while its
 * rule stands («طلب تعاون مع موردين»; with no rule it raises an ordinary purchase request again).
 */
export async function departmentRule(departmentId: unknown): Promise<{ allowed: string[] | null; salesService: boolean }> {
  const [code, rules] = await Promise.all([departmentNames([departmentId]).then((m) => m.get(String(departmentId))?.code ?? ''), getSetting('procurement.departmentRequestTypes') as Promise<PrcDepartmentRequestTypes>]);
  const allowed = rules[code]?.length ? rules[code] : null;
  return { allowed, salesService: !!allowed && code === PRC_SALES_SERVICE_DEPARTMENT };
}

// ---- Who is who on one request ----------------------------------------------------------------------------
/**
 * The department side of a request — who takes the department's steps on it: its manager, or a delegate who prepared it
 * or is answering a completion request. FLW-4 widens what a delegate reads (`delegateReads`), never this.
 */
export function side(r: PrcReach, d: Pick<Doc, 'departmentId' | 'requesterUserId' | 'state'> & { answeredByUserIds?: unknown[] | null; completion?: { askedBy?: string | null } | null }): 'manager' | 'delegate' | null {
  const dept = String(d.departmentId);
  if (r.managed.includes(dept)) return 'manager';
  if (
    r.delegated.includes(dept) &&
    (String(d.requesterUserId) === r.userId || (d.state === 'needs_info' && d.completion?.askedBy === 'procurement') || (d.answeredByUserIds ?? []).some((u) => String(u) === r.userId))
  )
    return 'delegate';
  return null;
}
/**
 * FLW-4 [PRC §2, §9; EP §9.1; DECISIONS §50, widening §29 Q5 and §31 Q2]: a delegate the manager named reads every
 * purchase request of the department («كل طلبات الشراء», the drafts too), read only — the department's page, its files
 * and its log, never Procurement's file. What he may do on it is still `side`'s.
 */
const delegateReads = (r: PrcReach, d: Pick<Doc, 'departmentId'>) => r.delegated.includes(String(d.departmentId));
/**
 * Procurement and the executive read every request that has been sent; a draft is the department's alone. P2: the
 * Finance roles read the requests that reached Finance (FIN §11 — the same record, never a copy).
 */
const canRead = (r: PrcReach, d: Parameters<typeof side>[1] & { finance?: { sentAt?: Date | null } | null }) =>
  !!side(r, d) || delegateReads(r, d) || (r.reader && d.state !== 'draft') || ((r.financeStaff || r.financeManager) && !!d.finance?.sentAt);
/** Whoever raised, prepared or sent a request takes no Procurement step on it (plan §5.3 rule 1). */
export const ownRequest = (r: PrcReach, d: Pick<Doc, 'requesterUserId' | 'sentByUserId'>) => String(d.requesterUserId) === r.userId || String(d.sentByUserId ?? '') === r.userId;

export function relationsFor(r: PrcReach, d: Parameters<typeof side>[1] & Pick<Doc, 'sentByUserId'>): string[] {
  const rel: string[] = [];
  const s = side(r, d);
  if (s === 'manager') rel.push('dept_manager');
  if (s === 'delegate' || (s === 'manager' && r.delegated.includes(String(d.departmentId)))) rel.push('dept_delegate');
  if (!ownRequest(r, d)) {
    if (r.staff) rel.push('procurement_staff');
    if (r.manager) rel.push('procurement_manager');
  }
  // P2: the Finance seat comes from the roles; `assertFinanceStep` decides who of them may take the step.
  if (r.financeStaff) rel.push('finance_staff');
  if (r.financeManager) rel.push('finance_manager');
  return rel;
}
/** The list's scope for the caller's reach — also read by «الطلبات الواقفة» (DECISIONS §45). */
export function listScope(r: PrcReach): Record<string, unknown> | null {
  const or: Record<string, unknown>[] = [];
  if (r.reader) or.push({ state: { $ne: 'draft' } });
  if (r.managed.length) or.push({ departmentId: { $in: r.managed.map((x) => new Types.ObjectId(x)) } });
  // FLW-4: every request of a department that named the caller its delegate, as its manager's list (`delegateReads`).
  if (r.delegated.length) or.push({ departmentId: { $in: r.delegated.map((x) => new Types.ObjectId(x)) } });
  return or.length ? { $or: or } : null;
}
export async function loadRequest(req: AuthedRequest, id: string): Promise<{ r: PrcReach; d: Doc }> {
  const r = await prcReach(req);
  if (!OID.test(id)) throw notFound();
  const d = (await PrcRequest.findOne({ _id: id, deletedAt: null }).lean()) as unknown as Doc | null;
  if (!d || !canRead(r, d)) throw notFound();
  return { r, d };
}
export async function canAccessPrcRequest(req: AuthedRequest, id: string): Promise<boolean> {
  try {
    await loadRequest(req, id);
    return true;
  } catch {
    return false;
  }
}
export async function prcRequestLabel(idOrNumber: string) {
  const d = await PrcRequest.findOne({ deletedAt: null, $or: [...(OID.test(idOrNumber) ? [{ _id: idOrNumber }] : []), { number: idOrNumber.toUpperCase() }] })
    .select('number items')
    .lean();
  return d ? { id: String(d._id), label: `${d.number}${d.items?.[0]?.description ? ` — ${d.items[0].description.slice(0, 60)}` : ''}` } : null;
}

// ---- Completeness ------------------------------------------------------------------------------------------
/**
 * What «إرسال» needs [PRC §2]: the type, at least one line, the need date (not past) and the priority — and, R7, a type
 * the department may ask for and, for Sales, «الخدمة البيعية».
 */
async function missingForSend(d: Pick<Doc, 'departmentId' | 'typeCode' | 'items' | 'neededBy' | 'priority' | 'salesServiceType'>): Promise<{ path: string; message: string }[]> {
  const out: { path: string; message: string }[] = [];
  const [types, rule] = await Promise.all([typesList(), departmentRule(d.departmentId)]);
  if (!d.typeCode) out.push({ path: 'typeCode', message: 'اختر نوع الطلب' });
  else if (!types.some((t) => t.code === d.typeCode && t.active)) out.push({ path: 'typeCode', message: 'نوع الطلب غير متاح' });
  else if (rule.allowed && !rule.allowed.includes(d.typeCode)) out.push({ path: 'typeCode', message: 'هذا النوع غير متاح لطلبات قسمك' });
  if (rule.salesService && !d.salesServiceType) out.push({ path: 'salesServiceType', message: 'اختر الخدمة البيعية' });
  if (!d.items?.length) out.push({ path: 'items', message: 'أضف سطراً واحداً على الأقل: وصف الاحتياج والكمية' });
  if (!d.neededBy) out.push({ path: 'neededBy', message: 'حدّد تاريخ الحاجة' });
  else if (d.neededBy < riyadhDate(new Date())) out.push({ path: 'neededBy', message: 'تاريخ الحاجة مضى' });
  if (!d.priority) out.push({ path: 'priority', message: 'حدّد الأولوية' });
  return out;
}

// ---- Shaping -----------------------------------------------------------------------------------------------
async function contextOf(docs: Doc[]) {
  const [types, depts, users, cases, def] = await Promise.all([
    typesList(),
    departmentNames(docs.map((d) => d.departmentId)),
    userNames(docs.flatMap((d) => [d.requesterUserId, d.sentByUserId])),
    PrcCase.find({ sourceType: 'prc_request', sourceId: { $in: docs.map((d) => d._id) } })
      .select('sourceId buyerUserId')
      .lean(),
    getWorkflow(PRC_REQUEST_WORKFLOW),
  ]);
  const buyerOf = new Map(cases.map((c) => [String(c.sourceId), c.buyerUserId ? String(c.buyerUserId) : null]));
  const buyers = await userNames([...buyerOf.values()]);
  return { typeAr: new Map(types.map((t) => [t.code, t.nameAr])), depts, users, buyerOf, buyers, def };
}
type Ctx = Awaited<ReturnType<typeof contextOf>>;

function cardOf(ctx: Ctx, d: Doc) {
  const buyer = ctx.buyerOf.get(String(d._id)) ?? null;
  return {
    _id: String(d._id),
    number: d.number,
    departmentId: String(d.departmentId),
    departmentAr: ctx.depts.get(String(d.departmentId))?.nameAr ?? '',
    requesterUserId: String(d.requesterUserId),
    requesterName: ctx.users.get(String(d.requesterUserId)) ?? d.requesterName ?? '',
    sentByName: d.sentByUserId ? (ctx.users.get(String(d.sentByUserId)) ?? d.sentByName ?? '') : '',
    sentAt: d.sentAt ?? null,
    typeCode: d.typeCode ?? null,
    typeAr: d.typeCode ? (ctx.typeAr.get(d.typeCode) ?? d.typeCode) : '',
    salesServiceType: (d.salesServiceType ?? null) as SalesServiceType | null,
    salesServiceAr: d.salesServiceType ? SALES_SERVICE_TYPE_AR[d.salesServiceType as SalesServiceType] : '',
    title: d.items?.[0]?.description ?? '',
    itemsCount: d.items?.length ?? 0,
    neededBy: d.neededBy ?? null,
    priority: (d.priority ?? null) as keyof typeof PRC_PRIORITY_AR | null,
    priorityAr: d.priority ? PRC_PRIORITY_AR[d.priority as keyof typeof PRC_PRIORITY_AR] : '',
    estimatedBudgetHalalas: d.estimatedBudgetHalalas ?? null,
    state: d.state as PrcRequestState,
    stateAr: STATE_AR[d.state as PrcRequestState],
    buyerName: buyer ? (ctx.buyers.get(buyer) ?? '') : '',
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
}

/**
 * «سجل الطلب» as the department side reads it [PRC §9; DECISIONS §50 FLW-4, its review]: the request's own steps, its
 * completion requests, Finance's decision and the order's life (as its page shows them) — never Procurement's file: its
 * buyer and the reasons for a change, «ملاحظات المشتريات», its files, quotes, RFQs and recommendation, the supplier's
 * invoices and evaluation. A list of what is shown, so a new Procurement event stays Procurement's until named here.
 * Procurement's own words on taking the request and on handing it to Finance stay Procurement's and Finance's.
 */
const DEPARTMENT_LOG = new Set([
  'created', 'updated', 'deleted', 'send', 'take', 'ask_department', 'answer', 'procurement_reject', 'withdraw',
  'send_to_finance', 'resubmit', 'finance_return', 'finance_approve', 'finance_reject', 'cancel',
  'issue_order', 'start_supply', 'receive_partial', 'receive_full',
  'order_issued', 'order_amended', 'order_sent', 'order_cancelled', 'supply_started', 'supply_state', 'receipt_recorded', 'return_recorded', 'receipt_confirmed',
]);
const PROCUREMENT_WORDS = new Set(['take', 'send_to_finance', 'resubmit']);
/** Procurement (and the executive) once sent, Finance once it reached Finance: they read the whole log, as before. */
const readsWholeLog = (r: PrcReach, d: Doc) => (r.reader && d.state !== 'draft') || ((r.financeStaff || r.financeManager) && !!d.finance?.sentAt);
async function logFor(r: PrcReach, d: Doc) {
  const all = await prcEventsOf('prc_request', d._id);
  if (readsWholeLog(r, d)) return all;
  return all.filter((e) => DEPARTMENT_LOG.has(e.type)).map((e) => (PROCUREMENT_WORDS.has(e.type) ? { ...e, note: '' } : e));
}

async function fullOf(ctx: Ctx, r: PrcReach, d: Doc) {
  const s = side(r, d);
  const rel = relationsFor(r, d);
  const actions = availableTransitions(ctx.def, d.state, rel)
    .filter((t) => (PRC_REQUEST_DEPARTMENT_ACTIONS as readonly string[]).includes(t.code))
    .filter((t) => t.code !== 'answer' || d.completion?.askedBy === 'procurement')
    .map((t) => ({ code: t.code, labelAr: t.labelAr, requireReason: t.requireReason }));
  const editable = (d.state === 'draft' && (s === 'manager' || String(d.requesterUserId) === r.userId)) || (d.state === 'needs_info' && d.completion?.askedBy === 'procurement' && !!s);
  return {
    ...cardOf(ctx, d),
    items: (d.items ?? []).map((i) => ({ _id: String((i as { _id?: unknown })._id ?? ''), description: i.description, quantity: i.quantity, unit: i.unit, specifications: i.specifications ?? '' })),
    attachmentIds: (d.attachmentIds ?? []).map(String),
    projectRef: d.projectRef?.id ? { type: d.projectRef.type as string, typeAr: FIN_PROJECT_REF_TYPE_AR[d.projectRef.type as keyof typeof FIN_PROJECT_REF_TYPE_AR] ?? (d.projectRef.type as string), id: d.projectRef.id, label: d.projectRef.label ?? '' } : null,
    notes: d.notes ?? '',
    salesRequest: d.salesRequestRef?.id ? { id: d.salesRequestRef.id, label: d.salesRequestRef.label ?? '' } : null,
    completion: d.completion?.askedBy
      ? { askedBy: d.completion.askedBy, reason: d.completion.reason ?? '', askedByName: d.completion.askedByName ?? '', askedAt: d.completion.askedAt ?? null, answeredAt: d.completion.answeredAt ?? null, answerNote: d.completion.answerNote ?? '' }
      : null,
    rejection: d.rejection?.at ? { reason: d.rejection.reason ?? '', byName: d.rejection.byName ?? '', at: d.rejection.at } : null,
    withdrawal: d.withdrawal?.at ? { reason: d.withdrawal.reason ?? '', byName: d.withdrawal.byName ?? '', at: d.withdrawal.at } : null,
    side: s,
    // FLW-4: the department's delegate reading a request he takes no step on — the page says it is read only.
    departmentReader: !s && delegateReads(r, d),
    // P2 [PRC §4, §9]: the department follows Finance's decision and reads the comparison without editing it.
    finance: d.finance?.sentAt
      ? {
          sentAt: d.finance.sentAt,
          decision: d.finance.decision ?? null,
          supplierName: d.finance.supplierName ?? '',
          approvedHalalas: d.finance.approvedHalalas ?? null,
          decidedByName: d.finance.decidedByName ?? '',
          decidedAt: d.finance.decidedAt ?? null,
          rejectionReason: d.finance.rejectionReason ?? '',
        }
      : null,
    comparison: d.state === 'draft' || d.state === 'new' ? [] : await comparisonOf('prc_request', String(d._id), d.finance?.approvedQuoteId ? String(d.finance.approvedQuoteId) : null),
    // P3 [PRC §5, §9]: the department follows the order and confirms its receipts on the order's page.
    order: await orderSummaryOf('prc_request', String(d._id)),
    missing: d.state === 'draft' ? await missingForSend(d) : [],
    actions,
    can: { edit: editable, delete: d.state === 'draft' && (s === 'manager' || String(d.requesterUserId) === r.userId) },
    log: await logFor(r, d),
  };
}

// ---- Lists and one request ---------------------------------------------------------------------------------
/** The one filter of «طلبات الشراء»; the department's figures on the dashboard count with it (P5). */
export async function requestListFilter(r: PrcReach, q: Partial<PrcRequestListQuery>): Promise<Record<string, unknown>> {
  const scope = listScope(r);
  if (!scope) throw forbidden('طلبات الشراء لمديري الأقسام والمفوضين منهم ولقسم المشتريات');
  const and: Record<string, unknown>[] = [scope, { deletedAt: null }];
  if (q.state) and.push({ state: q.state });
  else if (q.states) and.push({ state: { $in: q.states.split(',') } });
  if (q.decision) and.push({ 'finance.decision': q.decision });
  if (q.invoiced) {
    const orders = await PrcOrder.find({ _id: { $in: (await sentPurchaseOrderIds()).map((x) => new Types.ObjectId(x)) }, sourceType: 'prc_request' }).select('sourceId').lean();
    and.push({ _id: { $in: orders.map((o) => o.sourceId) } });
  }
  if (q.departmentId) and.push({ departmentId: new Types.ObjectId(q.departmentId) });
  if (q.typeCode) and.push({ typeCode: q.typeCode });
  if (q.priority) and.push({ priority: q.priority });
  if (q.q) and.push({ $or: [{ number: q.q.trim().toUpperCase() }, { 'items.description': arabicSearchRegex(q.q) }] });
  return { $and: and };
}

export async function listRequests(req: AuthedRequest, q: PrcRequestListQuery) {
  const f = await requestListFilter(await prcReach(req), q);
  const [rows, total] = await Promise.all([
    PrcRequest.find(f)
      .sort({ updatedAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    PrcRequest.countDocuments(f),
  ]);
  const docs = rows as unknown as Doc[];
  const ctx = await contextOf(docs);
  return { items: docs.map((d) => cardOf(ctx, d)), total, page: q.page, limit: q.limit };
}

export async function getRequest(req: AuthedRequest, id: string) {
  const { r, d } = await loadRequest(req, id);
  return fullOf(await contextOf([d]), r, d);
}

// ---- Draft and edits ---------------------------------------------------------------------------------------
async function resolveFields(req: AuthedRequest, input: PrcRequestInput, departmentId: unknown) {
  const set: Record<string, unknown> = {};
  const unset: string[] = [];
  const rule = await departmentRule(departmentId);
  if (input.typeCode !== undefined) {
    const types = await typesList();
    if (!types.some((t) => t.code === input.typeCode && t.active)) throw badRequest('نوع الطلب غير متاح', [{ path: 'typeCode', message: 'اختر من القائمة' }]);
    if (rule.allowed && !rule.allowed.includes(input.typeCode as string)) throw badRequest('هذا النوع غير متاح لطلبات قسمك', [{ path: 'typeCode', message: 'اختر من الأنواع المسموحة لقسمك' }]);
    set.typeCode = input.typeCode;
  }
  if (input.salesServiceType !== undefined) {
    if (input.salesServiceType && !rule.salesService) throw badRequest('الخدمة البيعية لطلبات قسم المبيعات', [{ path: 'salesServiceType', message: 'غير متاح لهذا القسم' }]);
    if (input.salesServiceType) set.salesServiceType = input.salesServiceType;
    else set.salesServiceType = null;
  }
  if (input.salesRequestNumber !== undefined) {
    if (!input.salesRequestNumber) unset.push('salesRequestRef');
    else {
      if (!rule.salesService) throw badRequest('ربط طلب المبيعات لطلبات قسم المبيعات', [{ path: 'salesRequestNumber', message: 'غير متاح لهذا القسم' }]);
      const found = await resolveRecord('sales_request', input.salesRequestNumber, req);
      if (!found) throw badRequest('طلب المبيعات غير موجود', [{ path: 'salesRequestNumber', message: 'لم يُعثر على طلب بهذا الرقم' }]);
      set.salesRequestRef = { id: found.id, label: found.label };
    }
  }
  if (input.items !== undefined) set.items = input.items;
  if (input.neededBy !== undefined) set.neededBy = input.neededBy;
  if (input.priority !== undefined) set.priority = input.priority;
  if (input.estimatedBudgetHalalas !== undefined) set.estimatedBudgetHalalas = input.estimatedBudgetHalalas;
  if (input.notes !== undefined) set.notes = input.notes;
  if (input.projectRef !== undefined) {
    if (!input.projectRef) unset.push('projectRef');
    else {
      const found = await resolveRecord(input.projectRef.type, input.projectRef.id, req);
      if (!found) throw badRequest('المشروع أو العقد غير موجود', [{ path: 'projectRef', message: 'لم يُعثر على سجل بهذا الرقم' }]);
      set.projectRef = { type: input.projectRef.type, id: found.id, label: found.label };
    }
  }
  return { set, unset };
}

export async function createRequest(req: AuthedRequest, input: PrcRequestInput) {
  const r = await prcReach(req);
  if (!r.raise.length) throw forbidden('يرفع طلب الشراء مديرو الأقسام والموظفون المفوضون منهم');
  const departmentId = input.departmentId ?? (r.raise.length === 1 ? r.raise[0] : undefined);
  if (!departmentId) throw badRequest('اختر القسم مقدم الطلب', [{ path: 'departmentId', message: 'مطلوب' }]);
  if (!r.raise.includes(departmentId)) throw forbidden('لا ترفع طلبات شراء لهذا القسم');
  const { set } = await resolveFields(req, input, departmentId);
  const def = await getWorkflow(PRC_REQUEST_WORKFLOW);
  const now = new Date();
  const doc = await withTransaction(async (session) => {
    const [d] = await PrcRequest.create(
      [
        {
          ...set,
          number: await nextNumber('purchaseRequest', session),
          departmentId,
          requesterUserId: req.auth.user._id,
          requesterName: req.auth.user.displayNameAr,
          attachmentIds: input.attachmentIds ?? [],
          ...(await initWorkflow<FieldsOf<typeof PrcRequest>['state']>(def, now)),
        },
      ],
      { session },
    );
    if (input.attachmentIds?.length) await claimAttachments(input.attachmentIds, 'prc_request', String(d._id), req.auth.user._id, session);
    await logPrcEvent(req, { sourceType: 'prc_request', sourceId: d._id, type: 'created', to: STATE_AR.draft }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'procurement.requests', resourceId: String(d._id), after: d.toObject() }, session);
    return d;
  });
  return getRequest(req, String(doc._id));
}

export async function updateRequest(req: AuthedRequest, id: string, input: PrcRequestInput) {
  const { r, d } = await loadRequest(req, id);
  const s = side(r, d);
  const draftEditor = d.state === 'draft' && (s === 'manager' || String(d.requesterUserId) === r.userId);
  const completing = d.state === 'needs_info' && d.completion?.askedBy === 'procurement' && !!s;
  // FLW-4: a delegate who only reads it (no `side`) is refused 403 in every state, a draft too.
  if (!draftEditor && !completing) throw s ? badRequest('لا يُعدَّل الطلب بعد إرساله إلا عند طلب الاستكمال من المشتريات') : forbidden();
  if (input.departmentId && input.departmentId !== String(d.departmentId)) throw badRequest('لا يتغير القسم مقدم الطلب', [{ path: 'departmentId', message: 'أنشئ طلباً جديداً للقسم الآخر' }]);
  const { set, unset } = await resolveFields(req, input, d.departmentId);
  const touched = [...Object.keys(set), ...unset];
  const add = input.attachmentIds?.filter((a) => !(d.attachmentIds ?? []).some((x) => String(x) === a)) ?? [];
  if (!touched.length && !add.length) return getRequest(req, id);
  await withTransaction(async (session) => {
    if (add.length) await claimAttachments(add, 'prc_request', id, req.auth.user._id, session);
    const upd = await PrcRequest.updateOne(
      { _id: d._id, state: d.state, updatedAt: d.updatedAt },
      { ...(Object.keys(set).length ? { $set: set } : {}), ...(unset.length ? { $unset: Object.fromEntries(unset.map((k) => [k, 1])) } : {}), ...(add.length ? { $addToSet: { attachmentIds: { $each: add } } } : {}) },
      { session },
    );
    if (upd.modifiedCount !== 1) throw badRequest('تغيّر الطلب أثناء العمل، حدّث الصفحة');
    await logPrcEvent(req, { sourceType: 'prc_request', sourceId: d._id, type: 'updated', fields: [...touched, ...(add.length ? ['attachmentIds'] : [])] }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'procurement.requests', resourceId: id, before: Object.fromEntries(touched.map((k) => [k, (d as Record<string, unknown>)[k]])), after: set }, session);
  });
  return getRequest(req, id);
}

/** A draft no one sent may be deleted by who prepared it or the department's manager (soft delete). */
export async function deleteDraft(req: AuthedRequest, id: string) {
  const { r, d } = await loadRequest(req, id);
  // 403 before 400: FLW-4's reading delegate (and any other reader) is refused before the request's own rule.
  if (side(r, d) !== 'manager' && String(d.requesterUserId) !== r.userId) throw forbidden();
  if (d.state !== 'draft') throw badRequest('تُحذف المسودة فقط؛ الطلب المرسل يُسحب بسبب');
  await withTransaction(async (session) => {
    await PrcRequest.updateOne({ _id: d._id, state: 'draft' }, { $set: { deletedAt: new Date() } }, { session });
    await logPrcEvent(req, { sourceType: 'prc_request', sourceId: d._id, type: 'deleted' }, session);
    await recordAudit(actorFrom(req), { action: 'delete', resource: 'procurement.requests', resourceId: id, before: { state: d.state } }, session);
  });
  return { ok: true };
}

// ---- Transitions -------------------------------------------------------------------------------------------
async function move(
  req: AuthedRequest,
  r: PrcReach,
  d: Doc,
  code: string,
  opts: { reason?: string; note?: string; set?: Record<string, unknown>; addToSet?: Record<string, unknown>; attachments?: string[]; grant?: string[]; inTx?: boolean; session?: ClientSession },
) {
  const def = await getWorkflow(PRC_REQUEST_WORKFLOW);
  const rel = [...relationsFor(r, d), ...(opts.grant ?? [])];
  const now = new Date();
  let to = d.state as PrcRequestState;
  // P3: the order's steps run inside the order's own transaction.
  const run = <T>(fn: (s: ClientSession | undefined) => Promise<T>) => (opts.inTx ? fn(opts.session) : withTransaction(fn));
  await run(async (session) => {
    if (opts.attachments?.length) await claimAttachments(opts.attachments, 'prc_request', String(d._id), req.auth.user._id, session);
    const res = await applyTransition({
      def,
      record: { _id: d._id, number: d.number, state: d.state, stateEnteredAt: d.stateEnteredAt ?? d.createdAt, dueAt: d.dueAt ?? null, closedAt: d.closedAt ?? null },
      recordType: 'prc_request',
      transition: code,
      actor: actorFrom(req),
      actorRelations: rel,
      reason: opts.reason,
      departmentId: String(d.departmentId),
      now,
      session,
      persist: async (fields, s) =>
        (await PrcRequest.updateOne({ _id: d._id, state: d.state, deletedAt: null }, { $set: { ...fields, ...(opts.set ?? {}) }, ...(opts.addToSet ? { $addToSet: opts.addToSet } : {}) }, { session: s })).modifiedCount === 1,
    });
    to = res.to as PrcRequestState;
    await logPrcEvent(req, { sourceType: 'prc_request', sourceId: d._id, type: code, from: STATE_AR[d.state as PrcRequestState], to: STATE_AR[to], note: (opts.reason ?? opts.note)?.trim() || undefined }, session);
    await recordAudit(actorFrom(req), { action: code === 'procurement_reject' || code === 'finance_reject' ? 'reject' : code === 'finance_approve' ? 'approve' : 'transition', resource: 'procurement.requests', resourceId: String(d._id), before: { state: d.state }, after: { state: to, reason: opts.reason } }, session);
    await publish({ type: EVENT[code] ?? 'procurement.request.updated', aggregateType: 'prc_request', aggregateId: String(d._id), actorUserId: r.userId, payload: { id: String(d._id), number: d.number, departmentId: String(d.departmentId), state: to, transition: code } }, session);
  });
  return to;
}

const by = (req: AuthedRequest, now: Date) => ({ byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: now });
/**
 * The department side told of a step: the department's managers and every delegate the manager names at the moment of
 * the step — the people who may open it. FLW-2 [PRC §9; DECISIONS §31 Q2] told every delegate only of Procurement's
 * completion request, while the others answered them 404; FLW-4 [DECISIONS §50] lets every delegate read the
 * department's requests, so Finance's decision, a refusal and a cancellation reach them all, once each. Who raised, sent
 * or answered it is one of them while he is still a manager or a delegate; once his delegation ended he no longer opens
 * it, and he is not told (its review).
 */
async function departmentSide(d: Doc): Promise<string[]> {
  return departmentSideUserIds(d.departmentId);
}
async function buyerOrProcurement(d: Doc): Promise<string[]> {
  const c = await PrcCase.findOne({ sourceType: 'prc_request', sourceId: d._id }).select('buyerUserId').lean();
  return c?.buyerUserId ? [String(c.buyerUserId)] : procurementUserIds();
}
const bodyOf = (d: Doc, extra?: string) => `${d.number} — ${d.items?.[0]?.description?.slice(0, 80) ?? ''}${extra ? ` — ${extra}` : ''}`;
const linkOf = (d: Doc) => `/purchase-requests/${d._id}`;
const caseLinkOf = (d: Doc) => `/procurement/requests/prc_request/${d._id}`;

/** The department's steps: «إرسال» (manager), «الرد على طلب الاستكمال» (manager or delegate), «سحب الطلب» (manager). */
export async function requestAction(req: AuthedRequest, id: string, input: PrcRequestActionInput) {
  const { r, d } = await loadRequest(req, id);
  // The department's steps are the department side's; FLW-4's reading delegate and every other reader get 403 first.
  if (!side(r, d)) throw forbidden('إجراءات القسم على طلب الشراء لمدير القسم، وللموظف المفوض على ما أعدّه أو طُلب استكماله');
  const me = r.userId;
  const now = new Date();
  const others = (ids: string[]) => [...new Set(ids)].filter((u) => u !== me);
  switch (input.action) {
    case 'send': {
      if (side(r, d) !== 'manager') throw forbidden('يرسل الطلب مدير القسم؛ الموظف المفوض يعدّ المسودة فقط');
      const missing = await missingForSend(d);
      if (missing.length) throw refuse(missing, 'الطلب غير مكتمل');
      await move(req, r, d, 'send', { note: input.note, set: { sentByUserId: req.auth.user._id, sentByName: req.auth.user.displayNameAr, sentAt: now } });
      await notify({ userIds: others(await procurementUserIds()), type: 'procurement.request.received', bodyAr: bodyOf(d), link: caseLinkOf(d), data: { sourceType: 'prc_request', sourceId: id } });
      break;
    }
    case 'answer': {
      if (d.state !== 'needs_info' || d.completion?.askedBy !== 'procurement') throw badRequest('لا يوجد طلب استكمال من المشتريات بانتظار الرد');
      if (!input.note?.trim() && !input.attachmentIds?.length) throw badRequest('اكتب الرد أو أرفق المستند المطلوب', [{ path: 'note', message: 'مطلوب' }]);
      await move(req, r, d, 'answer', {
        note: input.note,
        set: { 'completion.answeredAt': now, 'completion.answerNote': input.note?.trim() || null },
        addToSet: { answeredByUserIds: req.auth.user._id, ...(input.attachmentIds?.length ? { attachmentIds: { $each: input.attachmentIds } } : {}) },
        attachments: input.attachmentIds,
      });
      await notify({ userIds: others(await buyerOrProcurement(d)), type: 'procurement.request.answered', bodyAr: bodyOf(d, input.note?.trim()), link: caseLinkOf(d), data: { sourceType: 'prc_request', sourceId: id } });
      break;
    }
    case 'withdraw': {
      if (side(r, d) !== 'manager') throw forbidden('يسحب الطلب مدير القسم');
      await move(req, r, d, 'withdraw', { reason: input.reason, set: { withdrawal: { reason: input.reason?.trim(), ...by(req, now) } } });
      await notify({ userIds: others(await buyerOrProcurement(d)), type: 'procurement.request.withdrawn', bodyAr: bodyOf(d, input.reason?.trim()), link: caseLinkOf(d), data: { sourceType: 'prc_request', sourceId: id } });
      break;
    }
  }
  return getRequest(req, id);
}

/**
 * Procurement's steps on its own request, called by the inbox through the port: «استلام الطلب للمراجعة», «طلب استكمال
 * بيانات من القسم» and «رفض الطلب» (the Procurement manager). Nobody takes a step on a request he raised or sent.
 */
export async function procurementStep(req: AuthedRequest, id: string, input: PrcCaseActionInput) {
  const { r, d } = await loadRequest(req, id);
  // Finance's decision is never taken from Procurement's pages, whoever asks (PRC §4; Q7).
  if ((PRC_FINANCE_ACTIONS as readonly string[]).includes(input.action)) throw forbidden('اعتماد طلب الشراء من صلاحيات المالية');
  if (!(PRC_REQUEST_PROCUREMENT_ACTIONS as readonly string[]).includes(input.action)) throw badRequest('إجراء غير معروف');
  if (!r.staff) throw forbidden('هذا الإجراء لقسم المشتريات');
  if (ownRequest(r, d)) throw forbidden('لا يتولى موظف المشتريات طلباً رفعه أو أرسله');
  const now = new Date();
  const me = r.userId;
  const others = (ids: string[]) => [...new Set(ids)].filter((u) => u !== me);
  switch (input.action) {
    case 'take':
      await move(req, r, d, 'take', { note: input.note });
      break;
    case 'ask_department':
      await move(req, r, d, 'ask_department', {
        reason: input.reason,
        set: { completion: { askedBy: 'procurement', reason: input.reason?.trim(), askedByUserId: req.auth.user._id, askedByName: req.auth.user.displayNameAr, askedAt: now } },
      });
      await notify({ userIds: others(await departmentSide(d)), type: 'procurement.request.returned', bodyAr: bodyOf(d, input.reason?.trim()), link: linkOf(d), data: { requestId: id } });
      break;
    case 'procurement_reject':
      await move(req, r, d, 'procurement_reject', { reason: input.reason, set: { rejection: { reason: input.reason?.trim(), ...by(req, now) } } });
      await notify({ userIds: others(await departmentSide(d)), type: 'procurement.request.rejected', bodyAr: bodyOf(d, input.reason?.trim()), link: linkOf(d), data: { requestId: id } });
      break;
    case 'send_to_finance':
    case 'resubmit':
      await handOver(req, r, d, input);
      break;
    // P3: before anything arrives the Procurement manager cancels the request and its order, with a reason.
    case 'cancel':
      await withTransaction(async (session) => {
        await cancelOrderOf(req, 'prc_request', id, input.reason?.trim() ?? '', session);
        await move(req, r, d, 'cancel', { reason: input.reason, session, inTx: true });
      });
      await notify({ userIds: others(await departmentSide(d)), type: 'procurement.request.cancelled', bodyAr: bodyOf(d, input.reason?.trim()), link: linkOf(d), data: { requestId: id } });
      break;
  }
}

/** P3: the order moves the request through the supply states (the order's service checked who may). */
export async function supplyStep(req: AuthedRequest, id: string, code: (typeof PRC_SUPPLY_STEPS)[number], session?: ClientSession) {
  const r = await prcReach(req);
  const d = (await PrcRequest.findOne({ _id: id, deletedAt: null }).session(session ?? null).lean()) as unknown as Doc | null;
  if (!d) throw notFound();
  const def = await getWorkflow(PRC_REQUEST_WORKFLOW);
  if (!def.transitions.some((t) => t.code === code && t.from.includes(d.state))) return;
  await move(req, r, d, code, { grant: ['procurement_staff', 'procurement_manager'], session, inTx: true });
}
/** P3: Finance's approval on the request — the order's supplier, amount and quote. */
export async function requestApproval(id: string) {
  const d = await PrcRequest.findById(id).select('state finance').lean();
  const approved = d?.finance?.decision === 'approved' && ['approved', 'awaiting_supply', 'in_supply', 'partially_received', 'received'].includes(d.state);
  return {
    approved: !!approved,
    partyId: d?.finance?.partyId ? String(d.finance.partyId) : null,
    supplierName: d?.finance?.supplierName ?? '',
    amountHalalas: d?.finance?.approvedHalalas ?? null,
    quoteId: d?.finance?.approvedQuoteId ? String(d.finance.approvedQuoteId) : null,
  };
}

/**
 * «رفع الطلبات إلى المالية» [PRC §4]: the Procurement manager sends the recommended quote with the eight fields — the
 * request's number, the supplier, the value, the quote, the beneficiary department (the request's), the cost centre,
 * the attachments and Procurement's notes. «إعادة الإرسال» answers Finance's completion request the same way.
 */
async function handOver(req: AuthedRequest, r: PrcReach, d: Doc, input: PrcCaseActionInput) {
  const id = String(d._id);
  const now = new Date();
  if (input.action === 'resubmit' && d.completion?.askedBy !== 'finance') throw badRequest('لا يوجد طلب استكمال من المالية بانتظار الرد');
  const rec = await recommendationOf('prc_request', id);
  if (!rec) throw badRequest('حدّد العرض الأنسب أولاً: التوصية مطلوبة قبل التحويل إلى المالية', [{ path: 'recommendation', message: 'التوصية مطلوبة' }]);
  const v = input.values ?? {};
  const costCentreId = typeof v.costCentreId === 'string' && v.costCentreId ? v.costCentreId : rec.costCentreId;
  if (costCentreId && !(await activeCostCentres()).some((c) => c._id === costCentreId)) throw badRequest('مركز التكلفة غير موجود', [{ path: 'values.costCentreId', message: 'اختر من قائمة المالية' }]);
  const files = Array.isArray(v.attachmentIds) ? (v.attachmentIds as unknown[]).filter((x): x is string => typeof x === 'string' && OID.test(x)) : [];
  const notes = (typeof v.notes === 'string' ? v.notes : input.note)?.trim() || '';
  const people = await quotePeopleOf('prc_request', id);
  await move(req, r, d, input.action, {
    note: notes,
    attachments: files,
    set: {
      ...(d.finance?.sentAt ? {} : { 'finance.sentAt': now }),
      'finance.sentByUserId': req.auth.user._id,
      'finance.sentByName': req.auth.user.displayNameAr,
      'finance.notes': notes || null,
      'finance.costCentreId': costCentreId ?? null,
      'finance.quotePeopleIds': people,
      ...(input.action === 'resubmit' ? { 'completion.answeredAt': now, 'completion.answerNote': notes || null } : {}),
    },
    ...(files.length ? { addToSet: { attachmentIds: { $each: files } } } : {}),
  });
  await notify({
    userIds: (await financeUserIds()).filter((u) => u !== r.userId),
    type: 'procurement.request.sent_to_finance',
    bodyAr: bodyOf(d, `${rec.supplierName} — ${((rec.totalHalalas ?? 0) / 100).toFixed(2)} ريال`),
    link: `/finance/review/prc_request/${id}`,
    data: { sourceType: 'prc_request', sourceId: id },
  });
}
async function financeUserIds(): Promise<string[]> {
  const users = await User.find({ status: 'active', deletedAt: null, 'roles.role': { $in: ['finance_staff', 'finance_manager'] } })
    .select('_id')
    .lean();
  return users.map((u) => String(u._id));
}

// ---- Finance's steps (P2) --------------------------------------------------------------------------------------
export const loadRequestForFinance = loadRequest;
const FIN_STEP: Record<(typeof PRC_FINANCE_ACTIONS)[number], 'review' | 'approve' | 'reject'> = { finance_return: 'review', finance_approve: 'approve', finance_reject: 'reject' };

/** The Finance steps the workflow offers the caller now; where the matrix names the executive she sits in the manager's seat. */
export async function financeActionsFor(r: PrcReach, d: Doc) {
  if (!(r.financeStaff || r.financeManager || r.executive)) return [];
  const def = await getWorkflow(PRC_REQUEST_WORKFLOW);
  const rec = await recommendationOf('prc_request', String(d._id));
  const depts = await departmentNames([d.departmentId]);
  const authority = await requiredApproval('prc_request', rec?.totalHalalas ?? null, depts.get(String(d.departmentId))?.code === 'finance');
  const seat = r.executive && !r.financeManager && authority.role === 'executive' ? ['finance_manager'] : [];
  const rel = [...relationsFor(r, d), ...seat];
  return availableTransitions(def, d.state, rel)
    .filter((t) => (PRC_FINANCE_ACTIONS as readonly string[]).includes(t.code))
    .filter((t) => !(r.executive && !r.financeManager && !r.financeStaff && t.code === 'finance_return'))
    .map((t) => ({ code: t.code, labelAr: t.labelAr, requireReason: t.requireReason }));
}

/**
 * «مراجعة واعتماد طلبات الشراء» [PRC §9; FIN §12]: Finance approves one quote (the recommended one, or another with its
 * reason), rejects with a reason, or returns the request to Procurement. Every step passes `assertFinanceStep` with the
 * requester, the sender and whoever entered quotes or the recommendation as the people it refuses. A proposed supplier
 * is never approved: «طلب إضافة مورد» first (Q8).
 */
export async function financeStep(
  req: AuthedRequest,
  id: string,
  input: { action: (typeof PRC_FINANCE_ACTIONS)[number]; reason?: string; note?: string; quoteId?: string; otherQuoteReason?: string },
) {
  const { r, d } = await loadRequest(req, id);
  if (!(PRC_FINANCE_ACTIONS as readonly string[]).includes(input.action)) throw badRequest('إجراء غير معروف');
  if (!(r.financeStaff || r.financeManager || r.executive)) throw forbidden('اعتماد طلبات الشراء للمالية');
  if (d.state !== 'at_finance') throw badRequest('الطلب ليس بانتظار اعتماد المالية');
  const step = FIN_STEP[input.action];
  const rec = await recommendationOf('prc_request', id);
  const now = new Date();
  // The quote being decided: the recommended one unless Finance names another, with its reason.
  let chosen: { quoteId: string; totalHalalas: number | null; partyId: string | null; supplierName: string } | null = rec ? { quoteId: rec.quoteId, totalHalalas: rec.totalHalalas, partyId: rec.partyId, supplierName: rec.supplierName } : null;
  if (step === 'approve' && input.quoteId && input.quoteId !== rec?.quoteId) {
    if (!input.otherQuoteReason?.trim()) throw badRequest('اذكر سبب اعتماد عرض غير الموصى به', [{ path: 'otherQuoteReason', message: 'السبب مطلوب' }]);
    const all = await PrcQuote.find({ sourceType: 'prc_request', sourceId: id }).lean();
    const q = activeQuotes(all).find((x) => String(x._id) === input.quoteId);
    if (!q || typeof q.totalHalalas !== 'number') throw badRequest('عرض السعر ليس من عروض الطلب', [{ path: 'quoteId', message: 'اختر عرضاً بقيمة من عروض الطلب' }]);
    const [partyId] = await resolveSuppliers([q.supplier ?? {}]);
    chosen = { quoteId: String(q._id), totalHalalas: q.totalHalalas, partyId, supplierName: partyId ? ((await partyNames([partyId])).get(partyId) ?? q.supplierName) : q.supplierName };
  }
  const depts = await departmentNames([d.departmentId]);
  const { grant } = await assertFinanceStep(req.auth.user, {
    sourceType: 'prc_request',
    sourceId: id,
    step,
    amountHalalas: step === 'approve' ? (chosen?.totalHalalas ?? null) : undefined,
    creatorUserIds: [d.requesterUserId, d.sentByUserId, d.finance?.sentByUserId, ...(d.finance?.quotePeopleIds ?? []), ...(await quotePeopleOf('prc_request', id))],
    ownFinance: depts.get(String(d.departmentId))?.code === 'finance',
  });
  const set: Record<string, unknown> = {};
  switch (input.action) {
    case 'finance_approve':
      if (!chosen || typeof chosen.totalHalalas !== 'number') throw badRequest('لا يوجد عرض موصى به بقيمة', [{ path: 'quoteId', message: 'اختر عرضاً' }]);
      if (!chosen.partyId) throw badRequest('المورد غير مسجل في سجل الأطراف؛ يُستكمل «طلب إضافة مورد» قبل الاعتماد', [{ path: 'quoteId', message: 'مورد غير مسجل' }]);
      Object.assign(set, {
        'finance.decision': 'approved',
        'finance.approvedQuoteId': chosen.quoteId,
        'finance.approvedHalalas': chosen.totalHalalas,
        'finance.partyId': chosen.partyId,
        'finance.supplierName': chosen.supplierName,
        'finance.otherQuoteReason': input.quoteId && input.quoteId !== rec?.quoteId ? input.otherQuoteReason?.trim() : null,
        'finance.notesFinance': input.note?.trim() || null,
        'finance.decidedByUserId': req.auth.user._id,
        'finance.decidedByName': req.auth.user.displayNameAr,
        'finance.decidedAt': now,
      });
      break;
    case 'finance_reject':
      Object.assign(set, { 'finance.decision': 'rejected', 'finance.rejectionReason': input.reason?.trim(), 'finance.decidedByUserId': req.auth.user._id, 'finance.decidedByName': req.auth.user.displayNameAr, 'finance.decidedAt': now });
      break;
    case 'finance_return':
      Object.assign(set, {
        'finance.completionRequest': input.reason?.trim(),
        completion: { askedBy: 'finance', reason: input.reason?.trim(), askedByUserId: req.auth.user._id, askedByName: req.auth.user.displayNameAr, askedAt: now },
      });
      break;
  }
  await move(req, r, d, input.action, { reason: input.reason, note: input.note, set, grant });
  const me = r.userId;
  const procurementSide = await buyerOrProcurement(d);
  if (input.action === 'finance_return') {
    await notify({ userIds: procurementSide.filter((u) => u !== me), type: 'procurement.request.finance_returned', bodyAr: bodyOf(d, input.reason?.trim()), link: caseLinkOf(d), data: { sourceType: 'prc_request', sourceId: id } });
  } else {
    const note = input.action === 'finance_approve' ? `معتمد — ${chosen?.supplierName} — ${((chosen?.totalHalalas ?? 0) / 100).toFixed(2)} ريال` : `مرفوض — ${input.reason?.trim()}`;
    await notify({ userIds: [...new Set([...procurementSide, ...(await departmentSide(d))])].filter((u) => u !== me), type: 'procurement.request.finance_decided', bodyAr: bodyOf(d, note), link: linkOf(d), data: { requestId: id } });
  }
}

/** The actions of the Procurement relation open to the caller now (the port's descriptors). */
export async function procurementActionsFor(r: PrcReach, d: Doc) {
  if (!r.staff || ownRequest(r, d)) return [];
  const def = await getWorkflow(PRC_REQUEST_WORKFLOW);
  const open = availableTransitions(def, d.state, relationsFor(r, d))
    .filter((t) => (PRC_REQUEST_PROCUREMENT_ACTIONS as readonly string[]).includes(t.code))
    .filter((t) => t.code !== 'resubmit' || d.completion?.askedBy === 'finance');
  const handOverFields = async () => {
    const centres = await activeCostCentres();
    return [
      ...(centres.length ? [{ key: 'costCentreId', kind: 'select' as const, labelAr: 'مركز التكلفة إن وجد', required: false, options: centres.map((c) => ({ value: c._id, labelAr: c.nameAr })) }] : []),
      { key: 'attachmentIds', kind: 'files' as const, labelAr: 'المرفقات', required: false },
      { key: 'notes', kind: 'textarea' as const, labelAr: 'ملاحظات المشتريات', required: false },
    ];
  };
  const out = [];
  for (const t of open) out.push({ code: t.code, labelAr: t.labelAr, requireReason: t.requireReason, fields: t.code === 'send_to_finance' || t.code === 'resubmit' ? await handOverFields() : [] });
  return out;
}
