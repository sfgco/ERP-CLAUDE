import { Types, type QueryFilter, type HydratedDocument } from 'mongoose';
import {
  CLOSING_TRANSITIONS,
  CONTAINER_SPEC_KEYS,
  DETAILS_SCHEMAS,
  FINAL_STATES,
  FINANCE_OPTION_TYPES,
  isOpsStageState,
  REQUEST_HOLDER_AR,
  OPS_MATERIAL_NONE,
  REQUEST_ROUTE_QUESTIONS,
  RESULT_PHOTO_IMAGES_ONLY_AR,
  RESULT_PHOTO_REQUIRED_AR,
  SALES_REQUEST_STATE_AR,
  SALES_SERVICE_TYPE_AR,
  STATE_HOLDER,
  arabicSearchRegex,
  assetReturnPayloadSchema,
  financePayloadSchema,
  operationsPayloadSchema,
  procurementPayloadSchema,
  scrapPayloadSchema,
  type CreateSalesRequestInput,
  type RequestHolder,
  type RentalInspectionInput,
  type SalesRequestTransitionInput,
  type SalesServiceType,
  type ScrapAssessmentInput,
  type ScrapTaskInput,
  opsStageRelations,
  zodIssues,
} from '@eayni/shared';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { PriceItem } from './pricing.model';
import { effectivePrices } from './pricing.service';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { nextNumber } from '../../core/numbering/service';
import { notify } from '../../core/notifications/service';
import { publish } from '../../core/outbox/service';
import { getSetting } from '../../core/settings/service';
import { claimAttachments } from '../../core/files/service';
import { Attachment } from '../../core/files/model';
import { canonicalTags } from '../../core/tags/service';
import {
  applyTransition,
  availableTransitions,
  getWorkflow,
  initWorkflow,
  stageHistory,
} from '../../core/workflow/engine';
import { StageDelayReason, StageLog } from '../../core/workflow/model';
import { CalendarEvent } from '../../core/calendar/model';
import { createTask } from '../../core/tasks/service';
import { Task } from '../../core/tasks/model';
import { departmentManagerUserIds } from '../../core/tasks/jobs';
import { Department } from '../../core/org/model';
import { User, type UserDoc } from '../../core/auth/model';
import { isPresent, withTransaction, type Id } from '../../db';
import { assertFinanceStep } from '../finance/authority';
import { quotePeopleOf, recommendationOf } from '../procurement/share';
import { cancelOrderOf } from '../procurement/supply.share';
import {
  assertSalesTarget,
  canAccessCustomer,
  customerContact,
  customerLabels,
  departmentIdByCode,
  permissionOn,
  salesDepartmentId,
  salesManagerUserIds,
  userNames,
  TAG_SCOPE,
} from '../crm/service';
import {
  RentalInspection,
  SalesRequest,
  SalesRequestAction,
  ScrapAssessment,
  ScrapTask,
  type SalesRequestDoc,
} from './requests.model';
import { workflowTypeFor } from './workflows';
import { planRoute } from './route';
import { Opportunity } from './model';
import { canAccessOpportunity } from './service';
import { opsDeskUserIds } from '../ops/people';
import { inspectionPhotosOf, visitPlanOf } from '../ops/reads';
import { containerByNumber } from '../ops/share';
import { assertMaterials, materialNames } from '../ops/weights/materials';

const isManagerScope = (scope: string) => scope === 'department' || scope === 'all';
const HOLDER_CODE: Record<RequestHolder, string> = {
  sales: 'sales',
  procurement: 'procurement',
  finance: 'finance',
  ops: 'ops',
};

// ------------------------------------------------------------------------------------------------
// Who is who: relations for the engine, visibility for the queues
// ------------------------------------------------------------------------------------------------
async function departmentCodeOf(user: UserDoc): Promise<string | undefined> {
  if (!user.departmentId) return undefined;
  return (await Department.findById(user.departmentId).select('code').lean())?.code;
}
/** Department roles of a user: `<holder>_staff` / `<holder>_manager` for Procurement, Finance and Operations (Q12: both act). */
async function departmentRelations(req: AuthedRequest): Promise<string[]> {
  const rel: string[] = [];
  const code = await departmentCodeOf(req.auth.user);
  const codes = req.auth.roleCodes;
  // P1 [PRC §9; DECISIONS §31, plan §5.1]: the Procurement seat is the role — implied for every member of the
  // department `procurement` and, as «مدير المشتريات», for its manager — the same people as before.
  if (codes.includes('procurement_staff') || codes.includes('procurement_manager')) rel.push('procurement_staff');
  if (codes.includes('procurement_manager')) rel.push('procurement_manager');
  // O1 [OPS §7, DECISIONS §28 Q11]: the Operations desk (`ops_staff`, «مدير التشغيل») acts on the stage, not field staff.
  rel.push(...opsStageRelations(codes));
  if (code === 'finance' || codes.includes('finance_staff') || codes.includes('finance_manager'))
    rel.push('finance_staff');
  if (codes.includes('finance_manager')) rel.push('finance_manager');
  const transferRoles = await getSetting('sales.scrapTransferRoles');
  if (codes.some((c) => transferRoles.includes(c))) rel.push('scrap_transfer');
  return rel;
}
export async function relationsFor(req: AuthedRequest, r: SalesRequestDoc): Promise<string[]> {
  const rel = new Set<string>(await departmentRelations(req));
  if (String(r.ownerUserId) === String(req.auth.user._id)) rel.add('owner');
  const eff = await permissionOn(req, 'sales.requests', 'edit');
  if (
    eff &&
    isManagerScope(eff.scope) &&
    (eff.scope === 'all' || eff.departmentIds.includes(String(r.departmentId)))
  )
    rel.add('sales_manager');
  for (const c of req.auth.roleCodes) rel.add(c);
  return [...rel];
}

/** Departments whose queue «الطلبات الواردة من المبيعات» the caller may see (members of Procurement / Finance / Operations). */
export async function incomingHoldersFor(req: AuthedRequest): Promise<RequestHolder[]> {
  const rel = await departmentRelations(req);
  const out = new Set<RequestHolder>();
  if (rel.includes('procurement_staff')) out.add('procurement');
  if (rel.includes('finance_staff')) out.add('finance');
  if (rel.includes('ops_staff')) out.add('ops');
  return [...out];
}

/** Sales scope (own / department / all) OR a receiving department's queue (current or past holder). */
export async function visibilityFilter(req: AuthedRequest): Promise<QueryFilter<unknown> | null> {
  const or: Record<string, unknown>[] = [];
  const eff = await permissionOn(req, 'sales.requests', 'view');
  if (eff) {
    if (eff.scope === 'all') return {};
    if (eff.scope === 'department')
      or.push({ departmentId: { $in: eff.departmentIds.map((d) => new Types.ObjectId(d)) } });
    or.push({ ownerUserId: req.auth.user._id });
  }
  const holders = await incomingHoldersFor(req);
  if (holders.length) or.push({ holdersInvolved: { $in: holders } });
  // Scrap is visible to Sales and Operations at every state [SAL §5.6 «ظهور جميع طلبات السكراب لدى المبيعات والمشاريع»].
  if (holders.includes('ops')) or.push({ type: { $in: SOLD_BY_WEIGHT } });
  return or.length ? { $or: or } : null;
}
export async function canAccessRequest(req: AuthedRequest, id: string): Promise<boolean> {
  const f = await visibilityFilter(req);
  return !!f && !!(await SalesRequest.exists({ _id: id, deletedAt: null, ...f }));
}
type RequestDoc = HydratedDocument<SalesRequestDoc>;
async function loadFor(req: AuthedRequest, id: string): Promise<RequestDoc> {
  const f = await visibilityFilter(req);
  if (!f) throw forbidden();
  const r = await SalesRequest.findOne({ _id: id, deletedAt: null, ...f });
  if (!r) throw notFound();
  return r;
}

// ------------------------------------------------------------------------------------------------
// Create / update (Sales)
// ------------------------------------------------------------------------------------------------
function parseDetails(type: SalesServiceType, details: unknown) {
  const parsed = DETAILS_SCHEMAS[type].safeParse(details ?? {});
  if (!parsed.success)
    throw badRequest(
      'بيانات الخدمة غير مكتملة',
      zodIssues(parsed.error.issues).map((i) => ({ path: `details.${i.path.join('.')}`, message: i.message })),
    );
  return parsed.data as Record<string, unknown>;
}
const defaultTitle = (type: SalesServiceType, customer: string) =>
  `${SALES_SERVICE_TYPE_AR[type]} — ${customer}`;

/** «المواد» by name, «لا يوجد» for the none choice (R4). */
async function materialsAr(codes: unknown): Promise<string[]> {
  if (!Array.isArray(codes) || !codes.length) return [];
  const names = await materialNames();
  return (codes as string[]).map((c) => (c === OPS_MATERIAL_NONE ? 'لا يوجد' : (names.get(c) ?? c)));
}
/** The steps that hand a request to Operations (R4, DECISIONS §44 O1). */
const TO_OPERATIONS = ['send_to_operations', 'send_for_estimate', 'request_visit'];
/**
 * R4 [SAL §5.1, §6.1; OPS §2.1; DECISIONS §42 Q51–Q53, §44 O1]: what a request must carry before it moves on.
 * - Every service that reaches Operations carries «عدد الزيارات» and «المواد» (the one materials list, or «لا يوجد»).
 * - A container sale carries them, and «موعد التسليم للعميل», before «رفع طلب إلى المشتريات», so the automatic hand-over
 *   after Procurement's receipt always has them; and it reaches Operations only through that receipt — «إحالة إلى
 *   التشغيل» from «تمت موافقة العميل» stays only for a sale recorded with no supply before Q51 (nothing back-filled).
 */
function assertOpsFactsFor(r: Pick<SalesRequestDoc, 'type' | 'state' | 'details' | 'needsProcurement'>, code: string) {
  const d = (r.details ?? {}) as Record<string, unknown>;
  const container = r.type === 'containerSale';
  if (container && code === 'send_to_operations' && r.state === 'customer_approved' && r.needsProcurement !== false)
    throw conflict('طلب بيع الحاويات يُحال إلى التشغيل تلقائياً عند استلام المشتريات للحاويات كاملة');
  // SAL-c: a material sale reaches Operations when its price is agreed.
  const toOps = TO_OPERATIONS.includes(code) || (r.type === 'materialSale' && code === 'agree_price');
  if (!toOps && !(container && code === 'send_to_procurement')) return;
  const missing: { path: string; message: string }[] = [];
  if (typeof d.visitCount !== 'number') missing.push({ path: 'details.visitCount', message: 'عدد الزيارات مطلوب' });
  if (!Array.isArray(d.materialCodes) || !d.materialCodes.length)
    missing.push({ path: 'details.materialCodes', message: 'اختر المواد، أو «لا يوجد»' });
  if (container && code === 'send_to_procurement' && !d.requestedDeliveryDate)
    missing.push({ path: 'details.requestedDeliveryDate', message: 'موعد التسليم للعميل مطلوب قبل الرفع إلى المشتريات' });
  if (missing.length) throw badRequest('أكمل بيانات الطلب قبل إحالته', missing);
}
/**
 * FLW-1 [SAL §5.2, §5.3 «استكمال الاعتمادات المالية والمشتريات عند الحاجة», §6.1; golden rule 1]: a sorting or cleaning
 * contract recorded as needing Finance's approval (`needsFinanceApproval`) reaches Operations only once Finance approved
 * it. The answer was stored and never read; with it unset or "no" nothing changes. «إعادة إلى المبيعات للتعديل» clears
 * the decision, so a change goes back through Finance. The answer belongs to the two contracts — the types whose
 * «تحويل إلى المالية» is optional before Operations (shared `FINANCE_OPTION_TYPES`); any other type refuses it
 * (`assertRouteAnswers`). The rule is read only where «إحالة إلى التشغيل» is a step of the current state, so any other
 * state keeps the workflow's own answer.
 * FLW-1b (owner, 2026-12-24): the answer is the option «تحويل للمالية» of the form and the page; «تحويل إلى المالية»
 * records it as chosen, and only the Sales manager takes it off a recorded request (`assertFinanceOptionChange`).
 */
export const FINANCE_ANSWER_TYPES = FINANCE_OPTION_TYPES;
export const waitsForFinance = (
  def: { transitions: { code: string; from: string[] }[] },
  r: Pick<SalesRequestDoc, 'type' | 'state' | 'needsFinanceApproval' | 'finance'>,
  code: string,
) =>
  code === 'send_to_operations' &&
  FINANCE_ANSWER_TYPES.includes(r.type as SalesServiceType) &&
  r.needsFinanceApproval === true &&
  r.finance?.decision !== 'approved' &&
  def.transitions.some((t) => t.code === code && t.from.includes(r.state));
/** «جُدول 1 من 4» (R5) [SAL §5.1]: a container sale's visits scheduled against its count, from Operations' read. */
async function opsVisitPlan(r: Pick<SalesRequestDoc, 'type' | 'details'> & { _id: unknown }) {
  const count = (r.details as Record<string, unknown> | undefined)?.visitCount;
  if (r.type !== 'containerSale' || typeof count !== 'number') return null;
  const plan = await visitPlanOf('sales_request', String(r._id));
  return { count, scheduled: plan.scheduled, done: plan.done };
}
/** «المواد» from the one list, or «لا يوجد» alone; «جهة الاتصال في الموقع» from the customer file (R4). */
async function assertDetailsRefs(customerId: Id, details: Record<string, unknown>) {
  const codes = details.materialCodes as string[] | undefined;
  if (codes?.length) {
    if (codes.includes(OPS_MATERIAL_NONE)) {
      if (codes.length > 1)
        throw badRequest('«لا يوجد» لا تُختار مع مواد أخرى', [{ path: 'details.materialCodes', message: 'إما مواد أو «لا يوجد»' }]);
    } else await assertMaterials(codes, 'details.materialCodes');
  }
  if (details.priceItemId !== undefined) {
    // SAL-c [SAL §7.1]: a material of the price list, priced by the ton.
    const item = await PriceItem.findOne({ _id: details.priceItemId, deletedAt: null, active: true }).select('kind unit').lean();
    if (!item || item.kind !== 'material' || item.unit !== 'ton')
      throw badRequest('اختر مادة من قائمة الأسعار تُسعَّر بالطن', [{ path: 'details.priceItemId', message: 'مادة بالطن من قائمة الأسعار' }]);
  }
  if (details.siteContactId) {
    if (!(await customerContact(customerId, details.siteContactId)))
      throw badRequest('جهة الاتصال ليست من ملف العميل', [{ path: 'details.siteContactId', message: 'اختر من جهات اتصال العميل' }]);
  }
}

/**
 * Q51 [DECISIONS §42; SAL §5.1, §6.1]: a container sale always passes through Procurement — «يحتاج توريداً» is fixed
 * «نعم» for the type, shown and not asked, and "no" is refused on a new or an edited request. A request already
 * recorded with no supply keeps its path; nothing is back-filled.
 */
function assertRouteAnswers(type: SalesServiceType, input: { needsProcurement?: unknown; needsFinanceApproval?: unknown }) {
  // FLW-1: «يحتاج اعتماد المالية قبل التشغيل» is a question of the sorting and cleaning contracts only.
  if (input.needsFinanceApproval === true && !FINANCE_ANSWER_TYPES.includes(type))
    throw badRequest('سؤال اعتماد المالية قبل التشغيل لعقود الفرز والنظافة فقط', [
      { path: 'needsFinanceApproval', message: 'لا يُختار «نعم» لهذا النوع' },
    ]);
  if (REQUEST_ROUTE_QUESTIONS[type].procurement === 'always' && input.needsProcurement === false)
    throw badRequest('طلب بيع الحاويات يمر بالمشتريات دائماً', [
      { path: 'needsProcurement', message: 'يمر بالمشتريات — لا يُختار «لا» لهذا النوع' },
    ]);
}

/**
 * FLW-1b [SAL §5.2, §5.3; DECISIONS §50; «مؤقت حتى اعتماد المالك»]: «تحويل للمالية» is chosen freely on the form, and
 * turned on later by whoever may edit the request; once the request is recorded, only the Sales manager takes it off.
 * And not after Finance acted on it (asked for completion or refused it): its workflow then goes back to Finance or
 * closes, so the option stays true to the route. While Finance holds it, or after it approved, every structural edit is
 * already refused (`EDIT_LOCKED`); «إعادة إلى المبيعات للتعديل» clears the decision, and the manager may take the
 * option off from there.
 * Once the contract was referred to Operations — at Operations' stage, or back with Sales from it («مكتمل», «ملغي»,
 * «مرفوض») — the option changes no more, either way (review note 1): «إعادة الإحالة إلى التشغيل» would otherwise take
 * it to Operations past a Finance step chosen after the referral. A request taken back by «إعادة إلى المبيعات
 * للتعديل» leaves those states, and its option is open again.
 */
function assertFinanceOptionChange(
  r: Pick<SalesRequestDoc, 'needsFinanceApproval' | 'finance' | 'state'>,
  rel: string[],
  input: { needsFinanceApproval?: unknown },
) {
  if (input.needsFinanceApproval === undefined) return;
  const changes = (input.needsFinanceApproval === true) !== (r.needsFinanceApproval === true);
  if (changes && isOpsStageState(r.state))
    throw conflict('أُحيل الطلب إلى التشغيل؛ لا يتغير «تحويل للمالية» بعد الإحالة', {
      code: 'finance_option_after_operations',
    });
  if (input.needsFinanceApproval !== false || r.needsFinanceApproval !== true) return;
  if (!rel.includes('sales_manager'))
    throw forbidden('إلغاء «تحويل للمالية» بعد تسجيل الطلب من صلاحيات مدير المبيعات');
  if (r.finance?.decision)
    throw conflict('نظرت المالية في الطلب؛ يبقى «تحويل للمالية» ويُعاد الطلب إليها أو يُغلق', {
      code: 'finance_option_locked',
    });
}

/** «مسار الطلب» of each request [DECISIONS §42 Q16]: computed from its workflow, its answers and its log. */
export async function routesOf(
  rows: (Pick<
    SalesRequestDoc,
    | 'type'
    | 'state'
    | 'holder'
    | 'needsProcurement'
    | 'needsFinanceApproval'
    | 'needsOperations'
    | 'workflowType'
    | 'scrap'
    | 'finance'
  > & { _id: Types.ObjectId })[],
) {
  if (!rows.length) return new Map<string, ReturnType<typeof planRoute>>();
  const [log, defs] = await Promise.all([
    SalesRequestAction.find({ requestId: { $in: rows.map((r) => r._id) } })
      .sort({ at: 1 })
      .select('requestId holderTo')
      .lean(),
    Promise.all([...new Set(rows.map((r) => r.workflowType))].map(async (w) => [w, await getWorkflow(w)] as const)),
  ]);
  const byType = new Map(defs);
  const holders = new Map<string, (string | null | undefined)[]>();
  for (const a of log) {
    const k = String(a.requestId);
    holders.set(k, [...(holders.get(k) ?? []), a.holderTo]);
  }
  return new Map(
    rows.map((r) => [
      String(r._id),
      planRoute(byType.get(r.workflowType)!, r as never, holders.get(String(r._id)) ?? []),
    ]),
  );
}

export async function createRequest(req: AuthedRequest, input: CreateSalesRequestInput) {
  assertRouteAnswers(input.type, input);
  if (!(await canAccessCustomer(req, input.customerId))) throw notFound('العميل غير موجود');
  const authz = req.authz!;
  let owner: UserDoc = req.auth.user;
  if (input.ownerUserId && input.ownerUserId !== String(req.auth.user._id)) {
    if (!isManagerScope(authz.scope)) throw forbidden('تعيين الموظف المسؤول من صلاحيات مدير القسم');
    owner = await assertSalesTarget(authz, input.ownerUserId);
  }
  const details = parseDetails(input.type, input.details);
  await assertDetailsRefs(input.customerId, details);
  const tags = await canonicalTags(TAG_SCOPE, input.tags);
  const def = await getWorkflow(workflowTypeFor(input.type));
  const wf = await initWorkflow(def);
  const customer = (await customerLabels([input.customerId])).get(input.customerId);
  const actor = actorFrom(req);
  const doc = await withTransaction(async (session) => {
    const [r] = await SalesRequest.create(
      [
        {
          number: await nextNumber(input.type, session),
          type: input.type,
          workflowType: def.type,
          customerId: input.customerId,
          opportunityId: input.opportunityId,
          title: input.title ?? defaultTitle(input.type, customer?.nameAr ?? ''),
          details,
          ownerUserId: owner._id,
          departmentId: owner.departmentId ?? (await salesDepartmentId()),
          createdByUserId: req.auth.user._id,
          attachmentIds: input.attachmentIds,
          photoIds: input.photoIds,
          tags,
          ...wf,
          holder: STATE_HOLDER[wf.state] ?? 'sales',
          holdersInvolved: ['sales'],
          needsProcurement: input.needsProcurement ?? input.type === 'containerSale',
          needsFinanceApproval: input.needsFinanceApproval ?? false,
          needsOperations: input.needsOperations ?? input.type !== 'assetReturn',
          // SAL-c: the cooperative sells — the money follows the scrap sale's «بيع» path (invoice, then a receipt).
          ...(input.type === 'materialSale' ? { scrap: { direction: 'sell' }, materialSale: { priceItemId: details.priceItemId as Id | undefined } } : {}),
          assetReturn:
            input.type === 'assetReturn' && details.nextConversationAt
              ? { nextConversationAt: new Date(details.nextConversationAt as string) }
              : undefined,
          lastActivityAt: new Date(),
        },
      ],
      { session, ordered: true },
    );
    const files = [...input.attachmentIds, ...input.photoIds];
    if (files.length)
      await claimAttachments(files, 'sales_request', String(r._id), req.auth.user._id, session);
    await SalesRequestAction.create(
      [
        {
          requestId: r._id,
          action: 'created',
          toState: r.state,
          holderTo: r.holder,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          actorRelations: ['owner'],
        },
      ],
      { session, ordered: true },
    );
    await recordAudit(
      actor,
      {
        action: 'create',
        resource: 'sales.requests',
        resourceId: String(r._id),
        after: { number: r.number, type: r.type, customerId: input.customerId },
      },
      session,
    );
    await publish(
      {
        type: 'sales.request.created',
        aggregateType: 'sales_request',
        aggregateId: String(r._id),
        payload: { number: r.number, type: r.type },
        actorUserId: actor.userId,
      },
      session,
    );
    return r;
  });
  if (String(owner._id) !== String(req.auth.user._id))
    await notify({
      userIds: [String(owner._id)],
      type: 'crm.customer.assigned',
      bodyAr: `${doc.number} — ${doc.title}`,
      link: `/sales/requests/${doc._id}`,
      data: { requestId: String(doc._id) },
    });
  return doc;
}

export const EDIT_LOCKED =
  'لا يمكن تعديل الطلب إلا وهو لدى المبيعات وقبل اعتماده ماليًا — استخدم «إعادة إلى المبيعات للتعديل»';

/**
 * Edits to the service data and the route flags (S2 approval fix 1): only while Sales holds the record and before
 * Finance approved it; afterwards the owner fires «إعادة إلى المبيعات للتعديل», which clears the decision. The write is
 * conditional on the loaded state (409 on a race with a transition).
 */
export async function updateRequest(req: AuthedRequest, id: string, input: Record<string, unknown>) {
  const r = await loadFor(req, id);
  const rel = await relationsFor(req, r);
  if (!rel.includes('owner') && !rel.includes('sales_manager'))
    throw forbidden('تعديل بيانات الطلب من صلاحيات المبيعات');
  if ((FINAL_STATES as readonly string[]).includes(r.state)) throw conflict('الطلب مغلق');
  const structural = ['details', 'needsProcurement', 'needsFinanceApproval', 'needsOperations'].some(
    (k) => input[k] !== undefined,
  );
  if (structural && (r.holder !== 'sales' || r.finance?.decision === 'approved'))
    throw conflict(EDIT_LOCKED, { code: 'edit_locked' });
  assertRouteAnswers(r.type as SalesServiceType, input);
  assertFinanceOptionChange(r, rel, input);
  const set: Record<string, unknown> = { lastActivityAt: new Date() };
  if (input.details !== undefined) {
    set.details = parseDetails(r.type as SalesServiceType, {
      ...(r.details as Record<string, unknown>),
      ...(input.details as Record<string, unknown>),
    });
    await assertDetailsRefs(r.customerId, set.details as Record<string, unknown>);
    // Q52: what the customer accepted is what Procurement orders — the container's specification is read-only once
    // the customer approved (the lock of S2 approval fix 1 starts one step earlier for this type).
    if (r.type === 'containerSale' && !['new', 'quoting', 'quote_sent', 'negotiating'].includes(r.state)) {
      const before = (r.details ?? {}) as Record<string, unknown>;
      const after = set.details as Record<string, unknown>;
      const changed = CONTAINER_SPEC_KEYS.filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null));
      // «إعادة إلى المبيعات للتعديل» (its reason required) reopens the specification: the change then goes back through
      // Procurement and Finance again, as every change after the record left Sales does.
      const lastStep = changed.length
        ? await SalesRequestAction.findOne({ requestId: r._id, toState: { $exists: true } })
            .sort({ at: -1 })
            .select('action')
            .lean()
        : null;
      if (changed.length && lastStep?.action !== 'return_to_sales')
        throw conflict('مواصفات الحاوية اعتمدها العميل ولا تُعدَّل بعد موافقته', {
          code: 'spec_locked',
          fields: changed,
        });
    }
  }
  if (input.title !== undefined) set.title = input.title;
  if (input.tags !== undefined) set.tags = await canonicalTags(TAG_SCOPE, input.tags as string[]);
  for (const k of [
    'needsProcurement',
    'needsFinanceApproval',
    'needsOperations',
    'attachmentIds',
    'photoIds',
  ])
    if (input[k] !== undefined) set[k] = input[k];
  if (input.opportunityId !== undefined) {
    // S2 approval fix 4: only an opportunity the caller may see, and of the same customer.
    if (input.opportunityId !== null) {
      const oid = String(input.opportunityId);
      if (!(await canAccessOpportunity(req, oid)))
        throw badRequest('الفرصة البيعية غير موجودة', [{ path: 'opportunityId', message: 'غير موجودة' }]);
      const opp = await Opportunity.findById(oid).select('customerId').lean();
      if (!opp || String(opp.customerId) !== String(r.customerId))
        throw badRequest('الفرصة البيعية لعميل آخر', [
          { path: 'opportunityId', message: 'يجب أن تكون للعميل نفسه' },
        ]);
    }
    set.opportunityId = input.opportunityId;
  }
  if (r.type === 'assetReturn' && (set.details as Record<string, unknown> | undefined)?.nextConversationAt)
    set['assetReturn.nextConversationAt'] = new Date(
      (set.details as Record<string, string>).nextConversationAt,
    );
  const actor = actorFrom(req);
  await withTransaction(async (session) => {
    const files = [...((input.attachmentIds as string[]) ?? []), ...((input.photoIds as string[]) ?? [])];
    if (files.length) await claimAttachments(files, 'sales_request', id, req.auth.user._id, session);
    // FLW-1b review note 2: a change of «تحويل للمالية» is written only over the value it was decided on, so two edits
    // at once (the rep turning it on, the manager taking it off) do not overwrite each other unseen.
    const written = await SalesRequest.updateOne(
      {
        _id: id,
        state: r.state,
        deletedAt: null,
        ...(input.needsFinanceApproval !== undefined
          ? { needsFinanceApproval: r.needsFinanceApproval === true ? true : { $ne: true } }
          : {}),
      },
      { $set: set },
      { session },
    );
    if (!written.matchedCount) throw conflict('تغيّرت حالة الطلب أثناء التعديل، حدّث الصفحة وأعد المحاولة');
    await SalesRequestAction.create(
      [
        {
          requestId: r._id,
          action: 'updated',
          actorUserId: actor.userId,
          actorEmail: actor.email,
          actorRelations: rel,
          note: Object.keys(input).join(', '),
        },
      ],
      { session, ordered: true },
    );
    await recordAudit(
      actor,
      {
        action: 'update',
        resource: 'sales.requests',
        resourceId: id,
        // The route answers too, so an edit of one keeps its old value in the log (FLW-1).
        before: {
          details: r.details,
          title: r.title,
          needsProcurement: r.needsProcurement,
          needsFinanceApproval: r.needsFinanceApproval,
          needsOperations: r.needsOperations,
        },
        after: set,
      },
      session,
    );
  });
  return getRequest(req, id);
}

// ------------------------------------------------------------------------------------------------
// Read
// ------------------------------------------------------------------------------------------------
export interface ListQuery {
  page: number;
  limit: number;
  type?: string;
  state?: string;
  holder?: string;
  open?: boolean;
  overdue?: boolean;
  customerId?: string;
  ownerUserId?: string;
  tag?: string;
  q?: string;
  view?: 'mine' | 'department' | 'incoming';
  includeHistory?: boolean;
}
export async function listRequests(req: AuthedRequest, q: ListQuery) {
  const base = await visibilityFilter(req);
  if (!base) throw forbidden();
  const filter: QueryFilter<unknown> = { deletedAt: null, ...base };
  if (q.view === 'mine') filter.ownerUserId = req.auth.user._id;
  if (q.view === 'incoming') {
    const holders = await incomingHoldersFor(req);
    if (!holders.length) throw forbidden('لا تنتمي إلى قسم يستلم طلبات المبيعات');
    const mine = q.holder && holders.includes(q.holder as RequestHolder) ? [q.holder] : holders;
    Object.assign(filter, q.includeHistory ? { holdersInvolved: { $in: mine } } : { holder: { $in: mine } });
  } else if (q.holder) filter.holder = q.holder;
  if (q.type) filter.type = q.type;
  if (q.state) filter.state = q.state;
  if (q.open) filter.state = { $nin: [...FINAL_STATES] };
  if (q.overdue) {
    filter.dueAt = { $lt: new Date() };
    filter.state = { $nin: [...FINAL_STATES] };
  }
  if (q.customerId) filter.customerId = q.customerId;
  if (q.ownerUserId) filter.ownerUserId = q.ownerUserId;
  if (q.tag) filter.tags = q.tag;
  if (q.q) filter.$and = [{ $or: [{ title: arabicSearchRegex(q.q) }, { number: q.q.toUpperCase() }] }];
  const [rows, total] = await Promise.all([
    SalesRequest.find(filter)
      .sort({ lastActivityAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    SalesRequest.countDocuments(filter),
  ]);
  const [names, customers] = await Promise.all([
    userNames(rows.map((r) => r.ownerUserId)),
    customerLabels(rows.map((r) => r.customerId)),
  ]);
  return {
    items: rows.map((r) => ({
      ...r,
      stateAr: SALES_REQUEST_STATE_AR[r.state] ?? r.state,
      ownerName: names.get(String(r.ownerUserId)) ?? '',
      customerName: customers.get(String(r.customerId))?.nameAr ?? '',
      customerNumber: customers.get(String(r.customerId))?.number ?? '',
      overdue: !!r.dueAt && r.dueAt < new Date() && !(FINAL_STATES as readonly string[]).includes(r.state),
    })),
    total,
    page: q.page,
    limit: q.limit,
  };
}

export async function getRequest(req: AuthedRequest, id: string) {
  const r = await loadFor(req, id);
  const def = await getWorkflow(r.workflowType);
  const rel = await relationsFor(req, r);
  const [actions, stages, delayRows, inspections, assessments, scrapTasks, customer, names] =
    await Promise.all([
      SalesRequestAction.find({ requestId: r._id }).sort({ at: 1 }).lean(),
      stageHistory('sales_request', String(r._id)),
      StageDelayReason.find({ recordType: 'sales_request', recordId: String(r._id) })
        .sort({ at: 1 })
        .lean(),
      r.type === 'containerRental' ? RentalInspection.find({ requestId: r._id }).sort({ at: 1 }).lean() : [],
      r.type === 'scrap' || r.type === 'assetReturn' ? ScrapAssessment.find({ requestId: r._id }).sort({ at: 1 }).lean() : [],
      r.type === 'scrap' ? ScrapTask.find({ requestId: r._id }).sort({ createdAt: 1 }).lean() : [],
      customerLabels([r.customerId]),
      userNames([r.ownerUserId, r.createdByUserId]),
    ]);
  const taskDocs = scrapTasks.length
    ? await Task.find({ _id: { $in: scrapTasks.map((t) => t.taskId) } })
        .select('number status title')
        .lean()
    : [];
  const taskById = new Map(taskDocs.map((t) => [String(t._id), t]));
  const fileIds = [
    ...r.attachmentIds,
    ...r.photoIds,
    ...(r.procurement?.supplierQuoteAttachmentIds ?? []),
    ...(r.finance?.purchaseDocumentAttachmentIds ?? []),
    ...(r.operations?.receiptReportAttachmentIds ?? []),
    ...(r.operations?.deliveryReportAttachmentIds ?? []),
    ...(r.scrap?.receiptReportAttachmentIds ?? []),
  ];
  const files = await Attachment.find({ _id: { $in: fileIds } })
    .select('originalName mimeType')
    .lean();
  const assigneeNames = await userNames([
    ...scrapTasks.map((t) => t.assigneeUserId),
    ...actions.map((a) => a.actorUserId),
  ]);
  // F7 [Q8]: with a direction the money moves through Finance's ledgers — no manual transfer, and only a purchase goes
  // to Finance's approval stage (a sale is invoiced from «جاهز للفوترة»).
  const scrapDir = r.type === 'scrap' ? r.scrap?.direction : undefined;
  const available = availableTransitions(def, r.state, rel)
    .filter((t) => !(scrapDir && t.code === 'record_transfer') && !(r.type === 'scrap' && t.code === 'send_to_finance' && scrapDir !== 'buy'))
    // R4 (Q51): a container sale reaches Operations through Procurement's receipt, not from «تمت موافقة العميل».
    .filter((t) => !(r.type === 'containerSale' && t.code === 'send_to_operations' && r.state === 'customer_approved' && r.needsProcurement !== false))
    // FLW-1: the page hides what the API refuses — Operations waits for Finance's approval when it was asked for.
    .filter((t) => !waitsForFinance(def, r, t.code))
    .map((t) => ({
    code: t.code,
    labelAr: t.labelAr,
    to: t.to,
    requireReason: t.requireReason,
    requiredFields: t.requiredFields,
  }));
  return {
    ...r.toObject(),
    stateAr: SALES_REQUEST_STATE_AR[r.state] ?? r.state,
    typeAr: SALES_SERVICE_TYPE_AR[r.type as SalesServiceType],
    ownerName: names.get(String(r.ownerUserId)) ?? '',
    createdByName: r.createdByUserId ? names.get(String(r.createdByUserId)) : undefined,
    customerName: customer.get(String(r.customerId))?.nameAr,
    customerNumber: customer.get(String(r.customerId))?.number,
    relations: rel,
    actions: available,
    canEdit:
      (rel.includes('owner') || rel.includes('sales_manager')) &&
      !(FINAL_STATES as readonly string[]).includes(r.state),
    history: actions.map((a) => ({
      ...a,
      actorName: a.actorUserId ? assigneeNames.get(String(a.actorUserId)) : undefined,
    })),
    stageLog: stages.map((st) => {
      const mine = delayRows.filter((d) => String(d.stageLogId) === String(st._id));
      const latest = mine.at(-1);
      return {
        ...st,
        delayReason: latest?.reason,
        responsibleDepartment: latest?.responsibleCode,
        delayReasons: mine.map((d) => ({
          _id: d._id,
          reason: d.reason,
          responsibleDepartment: d.responsibleCode,
          byEmail: d.byEmail,
          at: d.at,
        })),
      };
    }),
    inspections,
    assessments,
    scrapTasks: scrapTasks.map((t) => ({
      ...t,
      assigneeName: assigneeNames.get(String(t.assigneeUserId)),
      task: taskById.get(String(t.taskId)) ?? null,
      taskStatus: taskById.get(String(t.taskId))?.status === 'done' ? 'done' : 'not_done',
    })),
    files,
    overdue: !!r.dueAt && r.dueAt < new Date() && !(FINAL_STATES as readonly string[]).includes(r.state),
    states: def.states,
    // «مسار الطلب» and the two questions of its form [DECISIONS §42 Q16, Q51].
    route: planRoute(def, r, actions.map((a) => a.holderTo)),
    // R4: the site contact read from the customer file, and the materials by name.
    siteContact: await customerContact(r.customerId, (r.details as Record<string, unknown> | undefined)?.siteContactId),
    materialsAr: await materialsAr((r.details as Record<string, unknown> | undefined)?.materialCodes),
    // «جُدول 1 من 4» (R5): the container sale's visits against «عدد الزيارات», read from Operations.
    opsVisitPlan: await opsVisitPlan(r),
    routeQuestions: REQUEST_ROUTE_QUESTIONS[r.type as SalesServiceType],
  };
}

// ------------------------------------------------------------------------------------------------
// Transitions: one path for every department, same record and number [SAL §6.1, §19]
// ------------------------------------------------------------------------------------------------
async function departmentMemberIds(holder: RequestHolder): Promise<string[]> {
  // O1 [DECISIONS §28 Q11]: referral notices go to the Operations desk, not to every field employee.
  if (holder === 'ops') return opsDeskUserIds();
  const deptId = await departmentIdByCode(HOLDER_CODE[holder]);
  if (!deptId) return [];
  const members = await User.find({ departmentId: deptId, status: 'active', deletedAt: null })
    .select('_id')
    .lean();
  const extra =
    holder === 'finance'
      ? await User.find({
          status: 'active',
          deletedAt: null,
          'roles.role': { $in: ['finance_staff', 'finance_manager'] },
        })
          .select('_id')
          .lean()
      : [];
  return [
    ...new Set([
      ...(await departmentManagerUserIds(deptId)),
      ...members.map((u) => String(u._id)),
      ...extra.map((u) => String(u._id)),
    ]),
  ];
}
async function salesSide(r: SalesRequestDoc): Promise<string[]> {
  return [...new Set([String(r.ownerUserId), ...(await salesManagerUserIds(String(r.departmentId)))])];
}

/** The Sales types sold by weight whose money follows the «بيع» path: invoiced by Finance, then a receipt. */
const SOLD_BY_WEIGHT: readonly SalesServiceType[] = ['scrap', 'materialSale'];
/**
 * «بيع مواد» (SAL-c) [DECISIONS §44 Q40 (a), O6; SAL §7.1]: what a step writes on a material sale.
 * - «اعتماد سعر الطن»: the effective price of the price-list item, read at that moment and kept on the request; no
 *   price → refused (409). Sales never types it.
 * - «تسجيل الوزن الخارج ومحضر التسليم»: the weight above zero and the delivery note are required; the amount Finance
 *   starts its invoice from is the weight × the agreed price per ton (Finance alone issues and collects it).
 */
async function materialSaleStep(
  r: Pick<SalesRequestDoc, 'details' | 'materialSale'>,
  code: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  if (code === 'agree_price') {
    if (payload.agreedPriceHalalas !== undefined || payload.proposedPriceHalalas !== undefined)
      throw badRequest('سعر الطن يُقرأ من قائمة الأسعار ولا يُكتب في الطلب', [{ path: 'agreedPriceHalalas', message: 'من قائمة الأسعار' }]);
    const itemId = String((r.details as Record<string, unknown>)?.priceItemId ?? '');
    const price = Types.ObjectId.isValid(itemId) ? (await effectivePrices([itemId])).get(itemId) : undefined;
    if (!price || price.unit !== 'ton') throw badRequest('المادة ليست من قائمة الأسعار بالطن', [{ path: 'details.priceItemId', message: 'اختر مادة بالطن' }]);
    if (!price.priceHalalas) throw conflict('لا يوجد سعر ساري لهذه المادة في قائمة الأسعار؛ يضيفه مسؤول الأسعار أولاً');
    return {
      'materialSale.priceItemId': new Types.ObjectId(itemId),
      'materialSale.priceItemNameAr': price.nameAr,
      'materialSale.pricePerTonHalalas': price.priceHalalas,
      'materialSale.priceValidFrom': price.validFrom,
      'materialSale.priceAgreedAt': new Date(),
    };
  }
  if (code === 'record_collection') {
    const kg = payload.actualWeightKg;
    if (typeof kg !== 'number' || kg <= 0) throw badRequest('الوزن الخارج مطلوب', [{ path: 'actualWeightKg', message: 'أكبر من صفر' }]);
    if (!Array.isArray(payload.deliveryReportAttachmentIds) || !payload.deliveryReportAttachmentIds.length)
      throw badRequest('محضر التسليم مطلوب', [{ path: 'deliveryReportAttachmentIds', message: 'أرفق محضر التسليم' }]);
    const perTon = r.materialSale?.pricePerTonHalalas;
    return typeof perTon === 'number' ? { 'scrap.agreedPriceHalalas': Math.round((perTon * kg) / 1000) } : {};
  }
  return null;
}

function validatePayload(code: string, payload: Record<string, unknown>) {
  const pick = (schema: {
    safeParse: (v: unknown) => {
      success: boolean;
      data?: unknown;
      error?: { issues: { path: PropertyKey[]; message: string }[] };
    };
  }) => {
    const p = schema.safeParse(payload);
    if (!p.success)
      throw badRequest(
        'بيانات المرحلة غير صالحة',
        zodIssues(p.error!.issues).map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    return p.data as Record<string, unknown>;
  };
  if (code.startsWith('execution_') || code === 'procurement_to_finance')
    return pick(procurementPayloadSchema);
  if (code.startsWith('finance_')) return pick(financePayloadSchema);
  if (code.startsWith('ops_') || code === 'estimate_done') return pick(operationsPayloadSchema);
  if (
    ['record_assessment', 'agree_price', 'schedule_pickup', 'record_collection', 'record_transfer'].includes(
      code,
    )
  )
    return pick({
      safeParse: (v: unknown) => scrapPayloadSchema.merge(operationsPayloadSchema).safeParse(v),
    });
  if (['negotiate', 'back_to_study', 'cooperate', 'decline'].includes(code))
    return pick(assetReturnPayloadSchema);
  return payload;
}

/**
 * «السعر المقترح والسعر المتفق عليه» are Sales' [SAL §5.6 ثالثاً, §7; OPS §2.2 step 5; DECISIONS §28 Q2]: Operations reads
 * the price, it never types it (golden rule 5).
 */
const PRICE_FIELDS = ['proposedPriceHalalas', 'agreedPriceHalalas'] as const;
function assertPriceBySales(rel: string[], data: Record<string, unknown>): void {
  if (PRICE_FIELDS.some((k) => data[k] !== undefined) && !rel.some((x) => x === 'owner' || x === 'sales_manager'))
    throw forbidden('السعر المقترح والمتفق عليه يسجله قسم المبيعات؛ يطّلع عليه التشغيل فقط');
}

export async function transitionRequest(req: AuthedRequest, id: string, input: SalesRequestTransitionInput) {
  const r = await loadFor(req, id);
  const def = await getWorkflow(r.workflowType);
  const rel = await relationsFor(req, r);
  const code = input.transition;
  const defs = def.transitions.filter((t) => t.code === code);
  if (!defs.length) throw badRequest('إجراء غير معروف');
  // F2 [FIN §12; DECISIONS §29 Q3, Q4]: every Finance step passes the authority matrix and the segregation rules of
  // the Finance module, whichever page asked. Where the matrix names the executive, she decides in the manager's seat.
  const finStep = code === 'finance_approve' ? 'approve' : code === 'finance_reject' ? 'reject' : code === 'finance_request_info' ? 'review' : null;
  const creators = [r.ownerUserId, r.createdByUserId];
  // Whoever sits in a Finance seat here — by role or, in this stage, by membership of the department — passes the guard.
  // P2 [PRC §4; plan §5.3 rule 3]: the recommended quote's total is the amount the matrix reads, and whoever entered
  // quotes or the recommendation on Procurement's page does not decide it.
  if (finStep && rel.some((x) => ['finance_staff', 'finance_manager', 'executive'].includes(x)) && !creators.some((c) => String(c ?? '') === String(req.auth.user._id))) {
    const buysScrap = r.type === 'scrap' && r.scrap?.direction === 'buy';
    const rec = buysScrap ? null : await recommendationOf('sales_request', String(r._id));
    rel.push(
      ...(
        await assertFinanceStep(req.auth.user, {
          sourceType: 'sales_request',
          sourceId: String(r._id),
          step: finStep,
          ...(typeof rec?.totalHalalas === 'number' ? { amountHalalas: rec.totalHalalas } : {}),
          creatorUserIds: [...creators, ...(await quotePeopleOf('sales_request', String(r._id)))],
        })
      ).grant,
    );
  }
  // Who before when (review E8).
  if (!defs.some((t) => t.allow.includes('*') || t.allow.some((a) => rel.includes(a))))
    throw forbidden(`ليست لديك صلاحية تنفيذ "${defs[0].labelAr}"`);
  // Segregation: the Finance decision is never taken by the request's owner or creator (FIN §12, DECISIONS §20 Q3).
  if (
    code.startsWith('finance_') &&
    code !== 'finance_resubmit' &&
    (rel.includes('owner') || String(r.createdByUserId ?? '') === String(req.auth.user._id))
  )
    throw forbidden('لا يجوز لمقدم الطلب اعتماده أو رفضه');
  const payload = validatePayload(code, input.payload);
  assertPriceBySales(rel, payload);
  // DECISIONS §52 و: «تسجيل نتيجة التقييم» and «تسجيل التقدير» carry their photos; other steps take none.
  const resultStep = (RESULT_STEPS as readonly string[]).includes(code);
  const visitPhotoIds = resultStep ? await resultPhotos(id, Array.isArray(payload.photoIds) ? payload.photoIds : [], payload.opsVisitNumber) : [];
  if (!resultStep) delete payload.photoIds;
  const resultPhotoIds = resultStep && Array.isArray(payload.photoIds) ? [...new Set((payload.photoIds as string[]).map(String))] : [];
  // The audit names the result's photos: its own, and those of the Operations visit that recorded it (§52 و).
  const resultAudit = resultStep
    ? { photoIds: resultPhotoIds, visitPhotoIds, opsVisitNumber: typeof payload.opsVisitNumber === 'string' ? payload.opsVisitNumber : null }
    : {};
  // F7 [DECISIONS §30 Q8]: scrap money goes both ways, and only Finance types it.
  if (r.type === 'scrap') {
    if (code === 'agree_price' && !payload.direction && !r.scrap?.direction)
      throw badRequest('حدّد اتجاه السكراب: شراء من العميل أو بيع له', [{ path: 'direction', message: 'الاتجاه مطلوب' }]);
    if (code === 'send_to_finance' && r.scrap?.direction !== 'buy')
      throw badRequest('يُحال إلى المالية للاعتماد والسداد ما تشتريه الجمعية فقط؛ السكراب المُباع يُفوتر من «جاهز للفوترة»');
    if (code === 'record_transfer' && r.scrap?.direction)
      throw forbidden('يُسجَّل التحويل تلقائياً من دفتر المدفوعات (شراء) أو من سندات القبض (بيع) — لا يُكتب المبلغ يدوياً');
  }
  assertOpsFactsFor(r, code);
  if (waitsForFinance(def, r, code)) throw conflict('هذا الطلب يحتاج اعتماد المالية قبل إحالته إلى التشغيل؛ حوّله إلى المالية أولاً');
  const sale = r.type === 'materialSale' ? await materialSaleStep(r, code, payload) : null;
  const now = new Date();
  const actor = actorFrom(req);
  const set: Record<string, unknown> = { lastActivityAt: now };
  const push: Record<string, unknown> = {};
  const fromState = r.state;
  // Stage data per department, kept on the same record.
  if (code === 'send_to_procurement' || code === 'resubmit_after_execution_reject')
    set.needsProcurement = true;
  // FLW-1b: sending a sorting or cleaning contract to Finance is choosing «تحويل للمالية» — «مسار الطلب» and the wait
  // before Operations follow it, as the supply answer follows «رفع طلب إلى المشتريات».
  if (code === 'send_to_finance' && FINANCE_OPTION_TYPES.includes(r.type as SalesServiceType))
    set.needsFinanceApproval = true;
  if (code === 'procurement_to_finance' || code.startsWith('execution_')) {
    for (const k of ['supplierPartyId', 'supplierName', 'receiptFormAttachmentId', 'notes'] as const)
      if (payload[k] !== undefined) set[`procurement.${k}`] = payload[k];
    if (payload.deliveryDate) set['procurement.deliveryDate'] = new Date(payload.deliveryDate as string);
    if (Array.isArray(payload.supplierQuoteAttachmentIds) && payload.supplierQuoteAttachmentIds.length)
      push['procurement.supplierQuoteAttachmentIds'] = { $each: payload.supplierQuoteAttachmentIds };
  }
  if (code === 'finance_approve' || code === 'finance_reject' || code === 'finance_request_info') {
    set['finance.decision'] =
      code === 'finance_approve' ? 'approved' : code === 'finance_reject' ? 'rejected' : 'needs_info';
    set['finance.decidedByUserId'] = req.auth.user._id;
    set['finance.decidedAt'] = now;
    if (payload.notes) set['finance.notes'] = payload.notes;
    if (code === 'finance_reject') set['finance.rejectionReason'] = input.reason;
    if (code === 'finance_request_info') set['finance.infoRequest'] = input.reason;
    if (Array.isArray(payload.purchaseDocumentAttachmentIds) && payload.purchaseDocumentAttachmentIds.length)
      push['finance.purchaseDocumentAttachmentIds'] = { $each: payload.purchaseDocumentAttachmentIds };
  }
  let scheduledEvent: { startAt: Date; durationMin: number } | null = null;
  if (code === 'ops_schedule' || code === 'schedule_pickup') {
    if (!payload.scheduledVisitAt)
      throw badRequest('حدّد موعد الزيارة', [{ path: 'scheduledVisitAt', message: 'مطلوب' }]);
    set['operations.scheduledVisitAt'] = new Date(payload.scheduledVisitAt as string);
    // An Operations visit is the calendar item of the appointment (DECISIONS §28 Q1, plan §11 item 4): no second event.
    if (!payload.opsVisitNumber) scheduledEvent = {
      startAt: new Date(payload.scheduledVisitAt as string),
      durationMin: (payload.visitDurationMinutes as number) ?? 60,
    };
  }
  if (code.startsWith('ops_') || code === 'estimate_done' || code === 'record_collection') {
    for (const k of ['estimatedWeightKg', 'estimatedQuantity', 'quantitiesKg', 'weightsKg', 'notes'] as const)
      if (payload[k] !== undefined) set[`operations.${k}`] = payload[k];
    if (payload.postponedTo) set['operations.postponedTo'] = new Date(payload.postponedTo as string);
    for (const k of ['receiptReportAttachmentIds', 'deliveryReportAttachmentIds'] as const)
      if (Array.isArray(payload[k]) && (payload[k] as string[]).length)
        push[`operations.${k}`] = { $each: payload[k] };
    if (code === 'ops_complete') set['operations.completedAt'] = now;
  }
  if (
    code === 'record_assessment' ||
    code === 'agree_price' ||
    code === 'record_collection' ||
    code === 'record_transfer'
  ) {
    for (const k of ['proposedPriceHalalas', 'agreedPriceHalalas', 'actualWeightKg'] as const)
      if (payload[k] !== undefined) set[`scrap.${k}`] = payload[k];
    if (
      Array.isArray(payload.receiptReportAttachmentIds) &&
      (payload.receiptReportAttachmentIds as string[]).length
    )
      push['scrap.receiptReportAttachmentIds'] = { $each: payload.receiptReportAttachmentIds };
    if (code === 'agree_price' && payload.agreedPriceHalalas !== undefined) set['details.agreedPriceHalalas'] = payload.agreedPriceHalalas;
    if (code === 'agree_price' && payload.direction) set['scrap.direction'] = payload.direction;
    if (code === 'record_transfer') {
      if (!payload.transferProofAttachmentId)
        throw badRequest('إثبات التحويل مطلوب', [{ path: 'transferProofAttachmentId', message: 'مطلوب' }]);
      Object.assign(set, {
        'scrap.transferStatus': 'transferred',
        'scrap.transferProofAttachmentId': payload.transferProofAttachmentId,
        'scrap.transferredHalalas': payload.transferredHalalas ?? r.scrap?.agreedPriceHalalas,
        'scrap.transferredAt': now,
        'scrap.transferredByUserId': req.auth.user._id,
      });
    }
  }
  if (sale) Object.assign(set, sale);
  if (r.type === 'assetReturn') {
    if (payload.nextConversationAt) {
      set['assetReturn.nextConversationAt'] = new Date(payload.nextConversationAt as string);
      set['details.nextConversationAt'] = payload.nextConversationAt;
      set['assetReturn.reminderSentFor'] = null;
    }
    set['details.lastContactAt'] = now.toISOString();
    if (code === 'decline') set['assetReturn.nonCooperationReason'] = input.reason;
  }
  const unsetFinance = code === 'return_to_sales';
  if (code in CLOSING_TRANSITIONS) {
    set.closingOutcome = CLOSING_TRANSITIONS[code];
    set.closingNote = input.reason ?? input.note;
  }
  // requiredFields are checked by the engine against record + payload; an empty attachment list counts as missing.
  const engineRecord = {
    ...(r.toObject() as Record<string, unknown>),
    ...payload,
    receiptReportAttachmentIds: (payload.receiptReportAttachmentIds as unknown[] | undefined)?.length
      ? payload.receiptReportAttachmentIds
      : undefined,
  } as never;
  const ATTACHMENT_LISTS = [
    'supplierQuoteAttachmentIds',
    'receiptReportAttachmentIds',
    'deliveryReportAttachmentIds',
    'purchaseDocumentAttachmentIds',
  ] as const;
  const files = [
    ...input.attachmentIds,
    ...ATTACHMENT_LISTS.flatMap((k) => (Array.isArray(payload[k]) ? (payload[k] as string[]) : [])),
    ...resultPhotoIds,
  ];
  // The result's photos join the request's photos («صور المواد»), each once; the step's log row names them.
  const newPhotos = resultPhotoIds.filter((p, i, all) => all.indexOf(p) === i && !r.photoIds.some((x) => String(x) === p));
  if (newPhotos.length) push.photoIds = { $each: newPhotos };
  let toState = fromState;
  let holderTo: RequestHolder = r.holder as RequestHolder;
  // P2 [PRC §4]: the recommended quote's file was attached to this request on Procurement's page, perhaps by another
  // Procurement employee — a file this request already holds is carried as it is, not claimed again.
  const held = new Set(
    files.length ? (await Attachment.find({ _id: { $in: files }, ownerType: 'sales_request', ownerId: id }).select('_id').lean()).map((a) => String(a._id)) : [],
  );
  const toClaim = files.filter((f) => !held.has(String(f)));
  const updated = await withTransaction(async (session) => {
    if (toClaim.length) await claimAttachments(toClaim, 'sales_request', id, req.auth.user._id, session);
    for (const k of ['transferProofAttachmentId', 'receiptFormAttachmentId'] as const)
      if (typeof payload[k] === 'string')
        await claimAttachments([payload[k] as string], 'sales_request', id, req.auth.user._id, session);
    // P3 [PRC §5]: «تم الإلغاء» or «تم الرفض» cancels Procurement's purchase order with it — refused once anything arrived.
    if (code === 'execution_cancel' || code === 'execution_reject') await cancelOrderOf(req, 'sales_request', id, input.reason?.trim() ?? '', session);
    if (input.attachmentIds.length) push.attachmentIds = { $each: input.attachmentIds };
    let doc: RequestDoc | null = null;
    const result = await applyTransition({
      def,
      record: engineRecord,
      recordType: 'sales_request',
      transition: code,
      actor,
      actorRelations: rel,
      payload,
      reason: input.reason,
      departmentId: await departmentIdByCode(HOLDER_CODE[r.holder as RequestHolder]).then(
        (d) => d ?? undefined,
      ),
      now,
      session,
      persist: async (fields) => {
        holderTo = STATE_HOLDER[fields.state] ?? 'sales';
        const $set = { ...fields, ...set, holder: holderTo, overdueNotifiedFor: null };
        const update: Record<string, unknown> = { $set, $addToSet: { holdersInvolved: holderTo } };
        if (Object.keys(push).length) update.$push = push;
        // Back to Sales for a change: the Finance decision no longer stands (S2 approval fix 1).
        if (unsetFinance)
          update.$unset = { 'finance.decision': 1, 'finance.decidedAt': 1, 'finance.decidedByUserId': 1 };
        doc = await SalesRequest.findOneAndUpdate({ _id: r._id, state: fromState, deletedAt: null }, update, {
          returnDocument: 'after',
          session,
        });
        return !!doc;
      },
    });
    toState = result.to;
    const d = doc!;
    if (scheduledEvent) {
      // Operations schedules the visit on the shared calendar [OPS §3, SAL §9]; the Sales owner is a participant.
      const [ev] = await CalendarEvent.create(
        [
          {
            number: await nextNumber('event', session),
            title: `${code === 'schedule_pickup' ? 'سحب سكراب' : 'زيارة'} — ${d.number}`,
            type: 'visit',
            startAt: scheduledEvent.startAt,
            endAt: new Date(scheduledEvent.startAt.getTime() + scheduledEvent.durationMin * 60_000),
            ownerId: req.auth.user._id,
            participantIds: [d.ownerUserId],
            departmentIds: [req.auth.user.departmentId, d.departmentId].filter(isPresent),
            link: { type: 'sales_request', id: String(d._id), label: d.number },
          },
        ],
        { session, ordered: true },
      );
      await SalesRequest.updateOne(
        { _id: d._id },
        { $push: { 'operations.scheduledVisitEventIds': ev._id } },
        { session },
      );
    }
    await SalesRequestAction.create(
      [
        {
          requestId: d._id,
          action: code,
          fromState,
          toState,
          holderFrom: r.holder,
          holderTo,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          actorRelations: rel,
          note: input.reason ?? input.note,
          data: payload,
        },
      ],
      { session, ordered: true },
    );
    await recordAudit(
      actor,
      {
        action: 'transition',
        resource: 'sales.requests',
        resourceId: id,
        // A route answer the step records (FLW-1b) keeps its old value in the log too.
        before: {
          state: fromState,
          holder: r.holder,
          ...(set.needsFinanceApproval !== undefined && r.needsFinanceApproval !== true
            ? { needsFinanceApproval: r.needsFinanceApproval ?? null }
            : {}),
        },
        after: {
          state: toState,
          holder: holderTo,
          ...(set.needsFinanceApproval !== undefined && r.needsFinanceApproval !== true
            ? { needsFinanceApproval: true }
            : {}),
          ...resultAudit,
        },
        meta: { transition: code },
      },
      session,
    );
    const events = handoffEvents(r.holder as RequestHolder, holderTo, code, toState);
    for (const type of events)
      await publish(
        {
          type,
          aggregateType: 'sales_request',
          aggregateId: id,
          payload: { number: d.number, type: d.type, from: fromState, to: toState, transition: code },
          actorUserId: actor.userId,
        },
        session,
      );
    return d;
  });
  await notifyAfterTransition(updated, r.holder as RequestHolder, holderTo, code, toState, input.reason, req);
  // Q28 (R4) [SAL §5.1, §6.1; DECISIONS §42]: a container sale goes to Operations by itself when Procurement records the
  // full receipt of the containers — the one trigger, since it always passes through Procurement. The same record and
  // number, the usual notice to Operations; «إحالة إلى التشغيل» stays for a re-send.
  if (r.type === 'containerSale' && code === 'execution_done' && toState === 'execution_done' && r.needsOperations !== false) {
    try {
      return await transitionRequest(req, id, {
        transition: 'send_to_operations',
        payload: {},
        attachmentIds: [],
        note: 'إحالة تلقائية بعد استلام الحاويات كاملة',
      });
    } catch {
      // A sale recorded before R4 may lack the visit count or the materials: it stays at «تم الإنجاز», and Sales
      // completes it and presses «إحالة إلى التشغيل» — the receipt itself is never undone by it.
    }
  }
  return getRequest(req, id);
}

/** Outbox events at every hand-off (plan §4), so PRC / FIN / OPS modules can subscribe later. */
function handoffEvents(from: RequestHolder, to: RequestHolder, code: string, toState: string): string[] {
  const out: string[] = [];
  if (to === 'procurement' && from !== 'procurement') out.push('sales.request.sent_to_procurement');
  if (to === 'finance' && from !== 'finance') out.push('sales.request.sent_to_finance');
  if (from === 'finance' && code.startsWith('finance_') && code !== 'finance_resubmit')
    out.push('sales.request.finance_decided');
  if (from === 'procurement' && code.startsWith('execution_')) out.push('sales.request.procurement_updated');
  if (to === 'ops' && from !== 'ops') out.push('sales.request.sent_to_operations');
  if (code === 'ops_complete' || code === 'estimate_done' || code === 'record_collection')
    out.push('sales.request.operations_completed');
  if (toState === 'closed_success') out.push('sales.request.closed_success');
  if (['closed_incomplete', 'suspended', 'cancelled'].includes(toState)) out.push('sales.request.closed');
  if (code === 'record_transfer') out.push('sales.scrap.transferred');
  return out;
}

/** Notifications 7–10 [SAL §14], hand-off visibility [SAL §3 ملاحظة, §19] and the OPS §2.2 Finance notice for scrap. */
async function notifyAfterTransition(
  r: SalesRequestDoc & { _id: Types.ObjectId },
  from: RequestHolder,
  to: RequestHolder,
  code: string,
  toState: string,
  reason: string | undefined,
  req: AuthedRequest,
) {
  const link = `/sales/requests/${r._id}`;
  const label = `${r.number} — ${r.title}`;
  const sales = await salesSide(r);
  const me = String(req.auth.user._id);
  const notSelf = (ids: string[]) => ids.filter((u) => u !== me);
  if (to !== from) {
    if (to === 'procurement')
      await notify({
        userIds: notSelf(await departmentMemberIds('procurement')),
        type: 'sales.request.to_procurement',
        bodyAr: label,
        link,
        data: { requestId: String(r._id) },
      });
    if (to === 'finance')
      await notify({
        userIds: notSelf(await departmentMemberIds('finance')),
        type: 'sales.request.to_finance',
        bodyAr: label,
        link,
        data: { requestId: String(r._id) },
      });
    if (to === 'ops')
      await notify({
        userIds: notSelf(await departmentMemberIds('ops')),
        type: 'sales.request.to_operations',
        bodyAr: label,
        link,
        data: { requestId: String(r._id) },
      });
  }
  if (code.startsWith('finance_') && code !== 'finance_resubmit') {
    const recipients = [...sales, ...(r.needsProcurement ? await departmentMemberIds('procurement') : [])];
    await notify({
      userIds: notSelf([...new Set(recipients)]),
      type: 'sales.request.finance_decided',
      bodyAr: `${label}: ${SALES_REQUEST_STATE_AR[toState]}${reason ? ` — ${reason}` : ''}`,
      link,
      data: { requestId: String(r._id) },
    });
  } else if (from === 'procurement' && code.startsWith('execution_')) {
    await notify({
      userIds: notSelf(sales),
      type: 'sales.request.procurement_updated',
      bodyAr: `${label}: ${SALES_REQUEST_STATE_AR[toState]}`,
      link,
      data: { requestId: String(r._id) },
    });
  } else if (code === 'ops_complete' || code === 'estimate_done' || code === 'record_collection') {
    const extra = code === 'record_collection' ? await departmentMemberIds('finance') : [];
    await notify({
      userIds: notSelf([...new Set([...sales, ...extra])]),
      type: 'sales.request.operations_completed',
      bodyAr: label,
      link,
      data: { requestId: String(r._id) },
    });
  } else if (from === 'ops' && to === 'sales') {
    await notify({
      userIds: notSelf(sales),
      type: 'sales.request.updated',
      bodyAr: `${label}: ${SALES_REQUEST_STATE_AR[toState]}${reason ? ` — ${reason}` : ''}`,
      link,
      data: { requestId: String(r._id) },
    });
  } else if (from === 'ops' || (r.type === 'scrap' && to === 'ops')) {
    // Scrap: the other department is told on every status change [SAL §5.6].
    const other = from === 'ops' ? sales : await departmentMemberIds('ops');
    await notify({
      userIds: notSelf(other),
      type: 'sales.request.updated',
      bodyAr: `${label}: ${SALES_REQUEST_STATE_AR[toState]}`,
      link,
      data: { requestId: String(r._id) },
    });
  }
  if (code === 'record_transfer')
    await notify({
      userIds: notSelf([...new Set([...sales, ...(await departmentMemberIds('finance'))])]),
      type: 'sales.scrap.transfer',
      bodyAr: label,
      link,
      data: { requestId: String(r._id) },
    });
  if (toState === 'closed_success') {
    // «في حال الإغلاق بنجاح، يتم إرسال إشعار تلقائي إلى قسم التشغيل» [SAL §6.2]
    await notify({
      userIds: notSelf(await departmentMemberIds('ops')),
      type: 'sales.request.closed',
      bodyAr: `${label}: ${SALES_REQUEST_STATE_AR.closed_success}`,
      link,
      data: { requestId: String(r._id) },
    });
  }
}

/** Delay reason with the responsible department on an overdue stage-log row [SAL §19]. */
export async function setDelayReason(
  req: AuthedRequest,
  id: string,
  entryId: string,
  input: { delayReason: string; responsibleDepartment: RequestHolder },
) {
  const r = await loadFor(req, id);
  const rel = await relationsFor(req, r);
  if (!rel.includes('owner') && !rel.includes('sales_manager') && !rel.some((x) => x.endsWith('_manager')))
    throw forbidden();
  const row = await StageLog.findOne({
    _id: entryId,
    recordType: 'sales_request',
    recordId: String(r._id),
  }).lean();
  if (!row) throw notFound();
  if (!row.overdue) throw badRequest('هذه المرحلة لم تتجاوز مهلتها');
  // Append-only (S2 approval fix 2): a new row per reason; the stage-log entry is never rewritten.
  const deptId = await departmentIdByCode(HOLDER_CODE[input.responsibleDepartment]);
  const doc = await StageDelayReason.create({
    recordType: 'sales_request',
    recordId: String(r._id),
    stageLogId: row._id,
    reason: input.delayReason,
    responsibleDepartmentId: deptId ?? undefined,
    responsibleCode: input.responsibleDepartment,
    byUserId: String(req.auth.user._id),
    byEmail: req.auth.user.email,
  });
  await recordAudit(actorFrom(req), {
    action: 'create',
    resource: 'sales.requests.delay_reasons',
    resourceId: String(doc._id),
    after: {
      requestId: id,
      stageLogId: entryId,
      reason: input.delayReason,
      responsibleDepartment: input.responsibleDepartment,
    },
  });
  return getRequest(req, id);
}

// ------------------------------------------------------------------------------------------------
// DECISIONS §52 و («قرار المالك»): the photos of an assessment's or an inspection's result
// ------------------------------------------------------------------------------------------------
/** The steps that record an assessment's result on the request [SAL §5.4, §5.6 ثالثاً; OPS §2.2 steps 3–4]. */
const RESULT_STEPS = ['record_assessment', 'estimate_done'] as const;
/**
 * The result is recorded with one photo at least: its own photos — every one an uploaded image file — or, when an
 * Operations «معاينة» visit of this request records it, that visit's image photos (read from Operations by the visit's
 * number and left on the visit; returned to be referenced). Refused (400) with none. Rows recorded before the rule stay.
 */
async function resultPhotos(requestId: string, own: readonly unknown[], opsVisitNumber?: unknown): Promise<string[]> {
  const ids = [...new Set(own.map(String))];
  if (ids.length) {
    const images = await Attachment.countDocuments({ _id: { $in: ids }, status: 'uploaded', deletedAt: null, mimeType: /^image\// });
    if (images !== ids.length) throw badRequest(RESULT_PHOTO_IMAGES_ONLY_AR, [{ path: 'photoIds', message: RESULT_PHOTO_IMAGES_ONLY_AR }]);
  }
  const carried = typeof opsVisitNumber === 'string' && opsVisitNumber.trim() ? await inspectionPhotosOf('sales_request', requestId, opsVisitNumber) : [];
  if (!ids.length && !carried.length) throw badRequest(RESULT_PHOTO_REQUIRED_AR, [{ path: 'photoIds', message: RESULT_PHOTO_REQUIRED_AR }]);
  return carried;
}

// ------------------------------------------------------------------------------------------------
// Rental inspections, scrap assessments and tasks
// ------------------------------------------------------------------------------------------------
export async function addInspection(req: AuthedRequest, id: string, input: RentalInspectionInput) {
  const r = await loadFor(req, id);
  if (r.type !== 'containerRental') throw badRequest('النماذج خاصة بطلبات تأجير الحاويات');
  const rel = await relationsFor(req, r);
  if (!rel.some((x) => ['ops_staff', 'ops_manager', 'owner', 'sales_manager'].includes(x))) throw forbidden();
  await resultPhotos(id, input.photoIds); // DECISIONS §52 و
  const actor = actorFrom(req);
  return withTransaction(async (session) => {
    const files = [
      ...input.photoIds,
      ...(input.signatureAttachmentId ? [input.signatureAttachmentId] : []),
      ...(input.receiptProofAttachmentId ? [input.receiptProofAttachmentId] : []),
    ];
    await claimAttachments(files, 'sales_request', id, req.auth.user._id, session);
    // O3 [DECISIONS §28 plan §11 item 6]: the container number resolves to the Operations registry when it is registered.
    const registered = input.containerNumber ? await containerByNumber(input.containerNumber) : null;
    const [doc] = await RentalInspection.create(
      [
        {
          ...input,
          ...(registered ? { containerNumber: registered.number, containerId: registered.id } : {}),
          requestId: r._id,
          byUserId: req.auth.user._id,
          byName: req.auth.user.displayNameAr,
          at: new Date(),
        },
      ],
      { session, ordered: true },
    );
    if (input.containerNumber)
      await SalesRequest.updateOne(
        { _id: r._id },
        {
          $addToSet: { 'details.containerNumbers': input.containerNumber },
          $set: { lastActivityAt: new Date() },
        },
        { session },
      );
    await SalesRequestAction.create(
      [
        {
          requestId: r._id,
          action: `inspection_${input.phase}`,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          actorRelations: rel,
          note: input.containerCondition,
        },
      ],
      { session, ordered: true },
    );
    await recordAudit(
      actor,
      {
        action: 'create',
        resource: 'sales.requests.inspections',
        resourceId: String(doc._id),
        after: { requestId: id, phase: input.phase, photoIds: [...new Set(input.photoIds.map(String))] }, // §52 و
      },
      session,
    );
    return doc;
  });
}

/**
 * «تسجيل نتيجة التقييم» on a scrap request [SAL §5.6 ثالثاً; OPS §2.2] and «نتيجة المعاينة» on an asset-return
 * opportunity [SAL §5.7; DECISIONS §52 و, «مؤقت حتى اعتماد المالك»: no price and no weight there]. One photo at least
 * (§52 و): the row's own, or those of the Operations «معاينة» visit that records it (`opsVisitNumber`, from the port).
 */
export async function addAssessment(req: AuthedRequest, id: string, input: ScrapAssessmentInput, opts: { opsVisitNumber?: string } = {}) {
  const r = await loadFor(req, id);
  if (r.type !== 'scrap' && r.type !== 'assetReturn') throw badRequest('نتيجة التقييم أو المعاينة خاصة بطلبات السكراب وفرص رجيع الأصول');
  const rel = await relationsFor(req, r);
  if (!rel.some((x) => ['ops_staff', 'ops_manager', 'owner', 'sales_manager'].includes(x))) throw forbidden();
  assertPriceBySales(rel, input as Record<string, unknown>);
  const scrap = r.type === 'scrap';
  if (!scrap && [...PRICE_FIELDS, 'estimatedWeightKg', 'quantitiesKg'].some((k) => (input as Record<string, unknown>)[k] !== undefined))
    throw badRequest('معاينة رجيع الأصول لا تحمل سعراً ولا وزناً', [{ path: 'proposedPriceHalalas', message: 'غير متاح لرجيع الأصول' }]);
  const visitPhotoIds = await resultPhotos(id, input.photoIds, opts.opsVisitNumber);
  const actor = actorFrom(req);
  const doc = await withTransaction(async (session) => {
    const files = [
      ...input.photoIds,
      ...(input.inspectionReportAttachmentId ? [input.inspectionReportAttachmentId] : []),
    ];
    if (files.length) await claimAttachments(files, 'sales_request', id, req.auth.user._id, session);
    const [a] = await ScrapAssessment.create(
      [
        {
          ...input,
          visitAt: input.visitAt ? new Date(input.visitAt) : undefined,
          visitPhotoIds,
          requestId: r._id,
          byUserId: req.auth.user._id,
          byName: req.auth.user.displayNameAr,
        },
      ],
      { session, ordered: true },
    );
    const set: Record<string, unknown> = { lastActivityAt: new Date() };
    if (scrap && input.proposedPriceHalalas !== undefined)
      set['scrap.proposedPriceHalalas'] = input.proposedPriceHalalas;
    if (scrap && input.agreedPriceHalalas !== undefined) set['scrap.agreedPriceHalalas'] = input.agreedPriceHalalas;
    if (scrap && input.estimatedWeightKg !== undefined) set['operations.estimatedWeightKg'] = input.estimatedWeightKg;
    await SalesRequest.updateOne({ _id: r._id }, { $set: set }, { session });
    await SalesRequestAction.create(
      [
        {
          requestId: r._id,
          action: 'assessment',
          actorUserId: actor.userId,
          actorEmail: actor.email,
          actorRelations: rel,
          note: input.result,
        },
      ],
      { session, ordered: true },
    );
    await recordAudit(
      actor,
      {
        action: 'create',
        resource: 'sales.requests.assessments',
        resourceId: String(a._id),
        // §52 و: which photos — the row's own and the Operations visit's — and the visit that recorded it.
        after: {
          requestId: id,
          photoIds: [...new Set(input.photoIds.map(String))],
          visitPhotoIds,
          opsVisitNumber: opts.opsVisitNumber ?? null,
        },
      },
      session,
    );
    return a;
  });
  // The other department hears about it [SAL §5.6]; an asset return stays with Sales.
  const isOps = rel.includes('ops_staff');
  const recipients = isOps || !scrap ? await salesSide(r) : await departmentMemberIds('ops');
  await notify({
    userIds: recipients.filter((u) => u !== String(req.auth.user._id)),
    type: 'sales.request.updated',
    bodyAr: `${r.number} — ${scrap ? 'تقييم جديد' : 'نتيجة معاينة جديدة'}`,
    link: `/sales/requests/${id}`,
    data: { requestId: id },
  });
  return doc;
}

/** «رفع مهمة» [SAL §5.6 ثانياً]: a core task (department queue rules apply) plus the scrap payload. */
export async function addScrapTask(req: AuthedRequest, id: string, input: ScrapTaskInput) {
  const r = await loadFor(req, id);
  if (r.type !== 'scrap') throw badRequest('المهام خاصة بطلبات السكراب');
  const rel = await relationsFor(req, r);
  if (!rel.some((x) => ['ops_staff', 'ops_manager', 'owner', 'sales_manager'].includes(x))) throw forbidden();
  // «السعر المتفق عليه» on a task is Sales' price (DECISIONS §28 Q2): Operations may only repeat it, never set another.
  const salesSide = rel.some((x) => x === 'owner' || x === 'sales_manager');
  const agreed = r.scrap?.agreedPriceHalalas ?? (r.details as { agreedPriceHalalas?: number } | undefined)?.agreedPriceHalalas;
  if (!salesSide) {
    if (input.agreedPriceHalalas !== undefined && input.agreedPriceHalalas !== agreed) throw forbidden('السعر المتفق عليه يسجله قسم المبيعات؛ يطّلع عليه التشغيل فقط');
    if (agreed !== undefined && agreed !== null) input = { ...input, agreedPriceHalalas: agreed };
  }
  // The core assignee rules (EP §16) need the actor's `tasks` scope; this route has no authorize() middleware.
  const taskEff = await permissionOn(req, 'tasks', 'create');
  const taskReq = {
    ...req,
    auth: req.auth,
    authz: taskEff ? { resource: 'tasks', action: 'create', ...taskEff } : undefined,
  } as AuthedRequest;
  const task = await createTask(taskReq, {
    title: `${input.taskType} — ${r.number}`,
    description: input.notes,
    assigneeId: input.assigneeUserId,
    priority: 'medium',
    startAt: input.assignedAt ? new Date(input.assignedAt) : undefined,
    dueAt: input.visitAt ? new Date(input.visitAt) : undefined,
    source: { type: 'sales_request', id: String(r._id) },
    attachmentIds: input.attachmentIds,
  });
  const doc = await ScrapTask.create({
    ...input,
    requestId: r._id,
    taskId: task._id,
    assignedAt: input.assignedAt ? new Date(input.assignedAt) : new Date(),
    visitAt: input.visitAt ? new Date(input.visitAt) : undefined,
    createdByUserId: req.auth.user._id,
  });
  await SalesRequestAction.create({
    requestId: r._id,
    action: 'task_created',
    actorUserId: String(req.auth.user._id),
    actorEmail: req.auth.user.email,
    actorRelations: rel,
    note: `${input.taskType} → ${task.number}`,
  });
  await recordAudit(actorFrom(req), {
    action: 'create',
    resource: 'sales.requests.tasks',
    resourceId: String(doc._id),
    after: { requestId: id, taskId: String(task._id) },
  });
  return { ...doc.toObject(), task: { number: task.number, status: task.status } };
}

export async function updateScrapTask(
  req: AuthedRequest,
  id: string,
  scrapTaskId: string,
  input: {
    transferStatus?: string;
    transferProofAttachmentId?: string;
    notes?: string;
    taskStatus?: 'done' | 'not_done';
  },
) {
  const r = await loadFor(req, id);
  const rel = await relationsFor(req, r);
  const st = await ScrapTask.findOne({ _id: scrapTaskId, requestId: r._id });
  if (!st) throw notFound();
  const isAssignee = String(st.assigneeUserId) === String(req.auth.user._id);
  if (!isAssignee && !rel.some((x) => ['ops_manager', 'sales_manager', 'owner'].includes(x)))
    throw forbidden();
  const set: Record<string, unknown> = {};
  if (input.transferStatus) {
    if (!rel.includes('scrap_transfer'))
      throw forbidden('تسجيل حالة تحويل المبلغ من صلاحيات الأدوار المخوّلة (إعداد sales.scrapTransferRoles)');
    if (
      input.transferStatus === 'transferred' &&
      !input.transferProofAttachmentId &&
      !st.transferProofAttachmentId
    )
      throw badRequest('إثبات التحويل مطلوب');
    set.transferStatus = input.transferStatus;
    if (input.transferProofAttachmentId) set.transferProofAttachmentId = input.transferProofAttachmentId;
  }
  if (input.notes !== undefined) set.notes = input.notes;
  if (input.transferProofAttachmentId)
    await claimAttachments([input.transferProofAttachmentId], 'sales_request', id, req.auth.user._id);
  if (Object.keys(set).length) await ScrapTask.updateOne({ _id: st._id }, { $set: set });
  if (input.taskStatus) {
    // «حالة المهمة (تمت / لم تتم)» maps onto the core task status; the assignee or a manager marks it.
    await Task.updateOne(
      { _id: st.taskId },
      {
        $set:
          input.taskStatus === 'done'
            ? { status: 'done', completedAt: new Date(), progressPercent: 100 }
            : { status: 'in_progress', completedAt: null },
      },
    );
  }
  await recordAudit(actorFrom(req), {
    action: 'update',
    resource: 'sales.requests.tasks',
    resourceId: scrapTaskId,
    after: { ...set, taskStatus: input.taskStatus },
  });
  if (input.transferStatus === 'transferred')
    await notify({
      userIds: [...new Set([...(await salesSide(r)), ...(await departmentMemberIds('finance'))])].filter(
        (u) => u !== String(req.auth.user._id),
      ),
      type: 'sales.scrap.transfer',
      bodyAr: `${r.number} — مهمة ${st.taskType}`,
      link: `/sales/requests/${id}`,
      data: { requestId: id },
    });
  return getRequest(req, id);
}

// ------------------------------------------------------------------------------------------------
// Jobs
// ------------------------------------------------------------------------------------------------
/** A stage past its SLA notifies the holding department's managers and the Sales side once per state entry [SAL §19]. */
export async function runRequestOverdueAlerts(now = new Date()): Promise<{ notified: number }> {
  const due = await SalesRequest.find({
    deletedAt: null,
    dueAt: { $lt: now },
    state: { $nin: [...FINAL_STATES] },
    $or: [{ overdueNotifiedFor: null }, { $expr: { $ne: ['$overdueNotifiedFor', '$stateEnteredAt'] } }],
  }).limit(200);
  let notified = 0;
  for (const r of due) {
    const claimed = await SalesRequest.updateOne(
      {
        _id: r._id,
        stateEnteredAt: r.stateEnteredAt,
        $or: [{ overdueNotifiedFor: null }, { overdueNotifiedFor: { $ne: r.stateEnteredAt } }],
      },
      { $set: { overdueNotifiedFor: r.stateEnteredAt } },
    );
    if (!claimed.modifiedCount) continue;
    const holder = r.holder as RequestHolder;
    const holderIds =
      holder === 'sales'
        ? []
        : await departmentManagerUserIds((await departmentIdByCode(HOLDER_CODE[holder])) ?? '');
    await notify({
      userIds: [...new Set([...(await salesSide(r)), ...holderIds])],
      type: 'sales.request.overdue',
      bodyAr: `${r.number} — ${r.title}: ${SALES_REQUEST_STATE_AR[r.state]} (${REQUEST_HOLDER_AR[holder]})`,
      link: `/sales/requests/${r._id}`,
      data: { requestId: String(r._id), state: r.state },
    });
    notified++;
  }
  return { notified };
}

/** Asset-return «موعد المحادثة أو المتابعة القادمة» reminder to the owner, once per date [SAL §5.7]. */
export async function runAssetReturnReminders(now = new Date()): Promise<{ notified: number }> {
  const hours = await getSetting('sales.followUpReminderHours');
  const until = new Date(now.getTime() + hours * 3_600_000);
  const due = await SalesRequest.find({
    deletedAt: null,
    type: 'assetReturn',
    state: { $nin: [...FINAL_STATES] },
    'assetReturn.nextConversationAt': { $ne: null, $lte: until },
    $or: [
      { 'assetReturn.reminderSentFor': null },
      { $expr: { $ne: ['$assetReturn.reminderSentFor', '$assetReturn.nextConversationAt'] } },
    ],
  }).limit(200);
  let notified = 0;
  for (const r of due) {
    const at = r.assetReturn!.nextConversationAt!;
    const claimed = await SalesRequest.updateOne(
      {
        _id: r._id,
        'assetReturn.nextConversationAt': at,
        $or: [{ 'assetReturn.reminderSentFor': null }, { 'assetReturn.reminderSentFor': { $ne: at } }],
      },
      { $set: { 'assetReturn.reminderSentFor': at } },
    );
    if (!claimed.modifiedCount) continue;
    await notify({
      userIds: [String(r.ownerUserId)],
      type: 'sales.assetreturn.reminder',
      bodyAr: `${r.number} — ${r.title}`,
      link: `/sales/requests/${r._id}`,
      data: { requestId: String(r._id) },
    });
    notified++;
  }
  return { notified };
}
