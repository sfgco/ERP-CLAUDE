import { randomUUID } from 'node:crypto';
import { Types, type ClientSession, type FilterQuery, type HydratedDocument } from 'mongoose';
import {
  PRICE_UNIT_AR,
  QUOTE_STATE_AR,
  SALES_CODING_DOCUMENT_TYPES,
  VAT_RATE_BP,
  CONTAINER_SPEC_KEYS,
  isPrcUnit,
  type CreateQuoteInput,
  type DirectSaleInput,
  type PrcPriceKind,
  type QuoteApprovalLevel,
  type QuoteLineInput,
} from '@eayni/shared';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { nextNumber } from '../../core/numbering/service';
import { notify } from '../../core/notifications/service';
import { publish } from '../../core/outbox/service';
import { getSetting } from '../../core/settings/service';
import { claimAttachments } from '../../core/files/service';
import { Attachment } from '../../core/files/model';
import { storage } from '../../core/files/storage';
import { escapeHtml, htmlDocument } from '../../core/templates/render';
import { BRAND_LOCKUP } from '../../core/templates/brandLogo';
import { sellerForDocuments, type SellerForDocuments } from '../finance/reads';
import { composeAndSend } from '../../core/email/service';
import { User } from '../../core/auth/model';
import { withTransaction } from '../../db';
import { riyadhDayEndOf, riyadhDayRange, riyadhDayStartOf } from '../../core/dates/businessDays';
import {
  canAccessCustomer,
  andAlso,
  asId,
  customerLabels,
  permissionOn,
  salesDepartmentId,
  salesManagerUserIds,
  userNames,
} from '../crm/service';
import { Opportunity, OpportunityEvent } from './model';
import { sellablePrices, type SellablePrice } from '../procurement/prices.sales';
import { effectivePrices } from './pricing.service';
import { Quote, QuoteEvent, SalesOrder, type QuoteDoc } from './quotes.model';
import { SalesRequest } from './requests.model';
import { transitionRequest } from './requests.service';
import { requestBilling } from './billing';
import { cancelDocumentCode, issueQuoteCode } from './coding';

type QuoteHydrated = HydratedDocument<QuoteDoc>;
const isManagerScope = (s: string) => s === 'department' || s === 'all';
const roundHalfUp = (n: number) => Math.floor(n + 0.5);

// ------------------------------------------------------------------------------------------------
// Lines, totals and the discount matrix [SAL §7.1, §7.2]
// ------------------------------------------------------------------------------------------------
export interface ComputedLine {
  itemId?: string;
  /** A container, a delivery or a crane of Procurement's list (DECISIONS §51). */
  prcItemId?: string;
  /** Its kind there, so an item stopped since is still opened as what it was. */
  prcKind?: PrcPriceKind;
  itemNameAr: string;
  descriptionAr: string;
  unit: string;
  quantity: number;
  listPriceHalalas: number;
  marketPriceHalalas?: number;
  discountPercentBp: number;
  discountHalalas: number;
  netUnitPriceHalalas: number;
  lineTotalHalalas: number;
  vatRateBp: number;
  vatHalalas: number;
  taxCategory: string;
}
/** The two sources of a line [DECISIONS §51]: Procurement's list serves the container sale, and its containers come only from there. */
const NEEDS_CONTAINER_SALE =
  'أصناف قائمة المشتريات لعروض بيع الحاويات؛ أنشئ العرض من طلب بيع الحاويات';
const CONTAINER_FROM_PRC =
  'في بيع الحاويات تُختار الحاوية والتوصيل والرافعة من قائمة المشتريات بأقل سعر بيع، لا من قائمة أسعار المبيعات';
const misfit = (line: { prc: boolean; unit: string }, containerSale: boolean): string | null =>
  line.prc
    ? containerSale
      ? null
      : NEEDS_CONTAINER_SALE
    : containerSale && isPrcUnit(line.unit)
      ? CONTAINER_FROM_PRC
      : null;
/** Why an item of Procurement's list cannot be sold at this price; null when it can. */
function priceRefusal(p: SellablePrice | undefined, unitPriceHalalas?: number): string | null {
  if (!p) return 'الصنف غير موجود في قائمة المشتريات';
  if (!p.active) return `«${p.nameAr}» موقوف في قائمة المشتريات`;
  if (p.minHalalas === null) return `«${p.nameAr}» بلا سعر، ولا يُباع حتى تُدخل المشتريات سعره`;
  if (unitPriceHalalas !== undefined && unitPriceHalalas < p.minHalalas)
    return `أقل سعر بيع لـ«${p.nameAr}» هو ${sar(p.minHalalas)} قبل الضريبة، والسعر في البند ${sar(unitPriceHalalas)}`;
  return null;
}
async function isContainerSale(requestId: unknown): Promise<boolean> {
  if (!requestId) return false;
  const r = await SalesRequest.findOne({ _id: requestId, deletedAt: null }).select('type').lean();
  return r?.type === 'containerSale';
}

/** `requestId`: the request the quote serves; on a container sale the lines may come from Procurement's list. */
export async function computeLines(lines: QuoteLineInput[], requestId?: unknown) {
  const ofPrc = lines.flatMap((l) => (l.prcItemId ? [l.prcItemId] : []));
  const [prices, sellable, containerSale] = await Promise.all([
    effectivePrices(lines.flatMap((l) => (l.itemId ? [l.itemId] : []))),
    sellablePrices(ofPrc),
    isContainerSale(requestId),
  ]);
  const out: ComputedLine[] = [];
  const issues: { path: string; message: string }[] = [];
  // Said as the answer's headline: a representative reads why the price was refused, not «البنود غير صالحة».
  let headline: string | undefined;
  const refuse = (path: string, message: string) => {
    headline ??= message;
    issues.push({ path, message });
  };
  lines.forEach((l, i) => {
    if (l.prcItemId) {
      const item = sellable.get(l.prcItemId);
      const wrong = misfit({ prc: true, unit: item?.unit ?? '' }, containerSale);
      if (wrong) return refuse(`lines.${i}.prcItemId`, wrong);
      const refused = priceRefusal(item, l.unitPriceHalalas);
      if (refused)
        return refuse(`lines.${i}.${l.unitPriceHalalas === undefined ? 'prcItemId' : 'unitPriceHalalas'}`, refused);
      const min = item!.minHalalas!;
      // «بند الحاوية يجي بأقل سعر بيع تلقائياً، والمندوب يقدر يرفعه بس» (the owner, 2026-12-20).
      const net = l.unitPriceHalalas ?? min;
      const lineTotal = net * l.quantity;
      out.push({
        prcItemId: l.prcItemId,
        prcKind: item!.kind,
        itemNameAr: item!.nameAr,
        descriptionAr: l.descriptionAr ?? item!.nameAr,
        unit: item!.unit,
        quantity: l.quantity,
        listPriceHalalas: min,
        discountPercentBp: 0,
        discountHalalas: 0,
        netUnitPriceHalalas: net,
        lineTotalHalalas: lineTotal,
        vatRateBp: VAT_RATE_BP,
        vatHalalas: roundHalfUp((lineTotal * VAT_RATE_BP) / 10_000),
        taxCategory: 'S',
      });
      return;
    }
    const p = prices.get(l.itemId!);
    if (!p) return issues.push({ path: `lines.${i}.itemId`, message: 'المادة غير موجودة في قائمة الأسعار' });
    if (p.priceHalalas === null)
      return issues.push({ path: `lines.${i}.itemId`, message: `لا يوجد سعر ساري لـ ${p.nameAr}` });
    const wrong = misfit({ prc: false, unit: p.unit }, containerSale);
    if (wrong) return refuse(`lines.${i}.itemId`, wrong);
    if (l.discountPercentBp !== undefined && l.discountHalalas !== undefined)
      return issues.push({
        path: `lines.${i}.discountHalalas`,
        message: 'اختر خصمًا نسبيًا أو مبلغًا، لا كليهما',
      });
    const list = p.priceHalalas;
    let discountHalalas =
      l.discountHalalas ?? (l.discountPercentBp ? roundHalfUp((list * l.discountPercentBp) / 10_000) : 0);
    if (discountHalalas > list)
      return issues.push({ path: `lines.${i}.discountHalalas`, message: 'الخصم يتجاوز سعر القائمة' });
    discountHalalas = Math.max(0, discountHalalas);
    const discountPercentBp =
      l.discountPercentBp ?? (list ? roundHalfUp((discountHalalas * 10_000) / list) : 0);
    const net = list - discountHalalas;
    const lineTotal = net * l.quantity;
    const vat = roundHalfUp((lineTotal * VAT_RATE_BP) / 10_000);
    out.push({
      itemId: l.itemId,
      itemNameAr: p.nameAr,
      descriptionAr: l.descriptionAr ?? p.nameAr,
      unit: p.unit,
      quantity: l.quantity,
      listPriceHalalas: list,
      marketPriceHalalas: p.marketPriceHalalas ?? undefined,
      discountPercentBp,
      discountHalalas,
      netUnitPriceHalalas: net,
      lineTotalHalalas: lineTotal,
      vatRateBp: VAT_RATE_BP,
      vatHalalas: vat,
      taxCategory: 'S',
    });
  });
  if (issues.length) throw badRequest(headline ?? 'بنود العرض غير صالحة', issues);
  const subtotal = out.reduce((s, l) => s + l.lineTotalHalalas, 0);
  const discountTotal = out.reduce((s, l) => s + l.discountHalalas * l.quantity, 0);
  const vatTotal = out.reduce((s, l) => s + l.vatHalalas, 0);
  return {
    lines: out,
    subtotalHalalas: subtotal,
    discountTotalHalalas: discountTotal,
    vatTotalHalalas: vatTotal,
    totalHalalas: subtotal + vatTotal,
    maxDiscountBp: Math.max(0, ...out.map((l) => l.discountPercentBp)),
  };
}

/**
 * «السيرفر يرفض أي سعر تحت الحد» [DECISIONS §51]: the lines of Procurement's list against the lowest price in force now —
 * asked again when the quote is submitted and when it goes to the customer, because a draft may be older than the price.
 */
async function assertPrcPrices(q: Pick<QuoteDoc, 'lines' | 'requestId'>, whatToDo: string) {
  const ids = q.lines.flatMap((l) => (l.prcItemId ? [String(l.prcItemId)] : []));
  if (!ids.length) return;
  const sellable = await sellablePrices(ids);
  const issues = q.lines.flatMap((l, i) => {
    const message = l.prcItemId
      ? priceRefusal(sellable.get(String(l.prcItemId)), l.netUnitPriceHalalas)
      : null;
    return message ? [{ path: `lines.${i}`, message }] : [];
  });
  // Its own code: the web shows a plain `conflict` as «someone else changed the record», and this message is the answer.
  if (issues.length)
    throw new AppError(409, 'price_not_in_force', `${issues[0]!.message}. ${whatToDo}`, issues);
}
/** The stored lines against the request the quote serves (or is being linked to). */
async function assertLinesFit(lines: Pick<ComputedLine, 'unit'>[] | QuoteDoc['lines'], requestId: unknown) {
  const containerSale = await isContainerSale(requestId);
  const issues = (lines as { unit: string; prcItemId?: unknown }[]).flatMap((l, i) => {
    const message = misfit({ prc: !!l.prcItemId, unit: l.unit }, containerSale);
    return message ? [{ path: `lines.${i}`, message }] : [];
  });
  if (issues.length) throw badRequest(issues[0]!.message, issues);
}

/**
 * مصفوفة صلاحيات الخصم والاعتماد [SAL §7.2; DECISIONS §20 Q1/Q2/change 7]: limits come from `sales.discountLimitBp`;
 * while either limit is unset every discount needs the executive and the quote carries «حدود الخصم غير محددة».
 */
export async function approvalLevelFor(
  maxDiscountBp: number,
): Promise<{ level: QuoteApprovalLevel; limitsUnset: boolean }> {
  const [limits, mode] = await Promise.all([
    getSetting('sales.discountLimitBp'),
    getSetting('sales.quoteApprovalMode'),
  ]);
  const limitsUnset = limits.rep === null || limits.manager === null;
  if (maxDiscountBp === 0) return { level: mode === 'always' ? 'manager' : 'none', limitsUnset };
  if (limitsUnset) return { level: 'executive', limitsUnset: true };
  if (maxDiscountBp <= limits.rep!)
    return { level: mode === 'always' ? 'manager' : 'none', limitsUnset: false };
  if (maxDiscountBp <= limits.manager!) return { level: 'manager', limitsUnset: false };
  return { level: 'executive', limitsUnset: false };
}

// ------------------------------------------------------------------------------------------------
// Access
// ------------------------------------------------------------------------------------------------
function scopeFilter(
  req: AuthedRequest,
  eff: { scope: string; departmentIds: string[] },
): FilterQuery<unknown> {
  if (eff.scope === 'all') return {};
  if (eff.scope === 'department')
    return {
      $or: [
        { departmentId: { $in: eff.departmentIds.map((d) => new Types.ObjectId(d)) } },
        { ownerUserId: req.auth.user._id },
      ],
    };
  return { ownerUserId: req.auth.user._id };
}
async function loadFor(
  req: AuthedRequest,
  id: string,
  action: 'view' | 'edit' = 'view',
): Promise<{ q: QuoteHydrated; eff: { scope: string; departmentIds: string[] } }> {
  const eff = await permissionOn(req, 'sales.quotes', action);
  if (!eff) throw forbidden();
  const q = await Quote.findOne({ _id: id, deletedAt: null, ...scopeFilter(req, eff) });
  if (!q) throw notFound();
  return { q, eff };
}
/** The quotes (and their orders, which carry the same keys) the caller may see or edit, as a filter; null when none. */
export async function quoteScopeFilter(
  req: AuthedRequest,
  action: 'view' | 'edit' = 'view',
): Promise<FilterQuery<unknown> | null> {
  const eff = await permissionOn(req, 'sales.quotes', action);
  return eff ? { deletedAt: null, ...scopeFilter(req, eff) } : null;
}
export async function canAccessQuote(req: AuthedRequest, id: string): Promise<boolean> {
  const eff = await permissionOn(req, 'sales.quotes', 'view');
  return !!eff && !!(await Quote.exists({ _id: id, deletedAt: null, ...scopeFilter(req, eff) }));
}
/** Internal pricing fields are for the quote's owner, Sales management, Finance and the executive [SAL §16]. */
function seesInternal(req: AuthedRequest, q: QuoteDoc, eff: { scope: string }): boolean {
  const codes = req.auth.roleCodes;
  return (
    String(q.ownerUserId) === String(req.auth.user._id) ||
    isManagerScope(eff.scope) ||
    codes.includes('finance_staff') ||
    codes.includes('finance_manager') ||
    codes.includes('executive')
  );
}
const INTERNAL_KEYS = ['discountTotalHalalas', 'maxDiscountBp', 'approval', 'internalNotes'] as const;
function serialize(
  req: AuthedRequest,
  q: QuoteDoc & { _id: unknown },
  eff: { scope: string },
  extra: Record<string, unknown> = {},
) {
  const o: Record<string, unknown> = {
    ...(q as unknown as Record<string, unknown>),
    ...extra,
    stateAr: QUOTE_STATE_AR[q.state],
  };
  if (seesInternal(req, q, eff)) return o;
  for (const k of INTERNAL_KEYS) delete o[k];
  o.lines = q.lines.map((l) => ({
    itemNameAr: l.itemNameAr,
    descriptionAr: l.descriptionAr,
    unit: l.unit,
    quantity: l.quantity,
    netUnitPriceHalalas: l.netUnitPriceHalalas,
    lineTotalHalalas: l.lineTotalHalalas,
    vatRateBp: l.vatRateBp,
    vatHalalas: l.vatHalalas,
  }));
  delete o.events;
  return o;
}

// ------------------------------------------------------------------------------------------------
// Create / update / list / get
// ------------------------------------------------------------------------------------------------
async function validateLinks(
  req: AuthedRequest,
  customerId: string,
  opportunityId?: string,
  requestId?: string,
) {
  if (!(await canAccessCustomer(req, customerId))) throw notFound('العميل غير موجود');
  if (opportunityId) {
    const o = await Opportunity.findOne({ _id: opportunityId, deletedAt: null }).select('customerId').lean();
    if (!o || String(o.customerId) !== customerId)
      throw badRequest('الفرصة البيعية لعميل آخر', [
        { path: 'opportunityId', message: 'يجب أن تكون للعميل نفسه' },
      ]);
  }
  if (requestId) {
    const r = await SalesRequest.findOne({ _id: requestId, deletedAt: null }).select('customerId').lean();
    if (!r || String(r.customerId) !== customerId)
      throw badRequest('الطلب لعميل آخر', [{ path: 'requestId', message: 'يجب أن يكون للعميل نفسه' }]);
  }
}

/** «مواصفات الحاوية» of the container sale a quote serves, live from the request (R4, Q52); null for any other quote. */
export interface ContainerSpec {
  containerType?: string;
  size?: string;
  dimensions?: string;
  color?: string;
  containerMaterial?: string;
  count?: number;
}
async function liveContainerSpec(requestId: unknown): Promise<ContainerSpec | null> {
  if (!requestId) return null;
  const r = await SalesRequest.findById(requestId).select('type details').lean();
  if (r?.type !== 'containerSale') return null;
  const d = (r.details ?? {}) as Record<string, unknown>;
  const spec: ContainerSpec = {};
  for (const k of CONTAINER_SPEC_KEYS)
    if (d[k] !== undefined && d[k] !== null && d[k] !== '') (spec as Record<string, unknown>)[k] = d[k];
  return spec;
}
/** The specification a quote shows: its own copy once sent, the request's until then. */
async function specOf(q: Pick<QuoteDoc, 'requestId' | 'containerSpec' | 'sentAt'>): Promise<ContainerSpec | null> {
  if (q.containerSpec) return q.containerSpec as ContainerSpec;
  return liveContainerSpec(q.requestId);
}

export async function createQuote(
  req: AuthedRequest,
  input: CreateQuoteInput,
  opts: { previousQuoteId?: string; version?: number; directSale?: boolean } = {},
) {
  await validateLinks(req, input.customerId, input.opportunityId, input.requestId);
  const computed = await computeLines(input.lines, input.requestId);
  const { level, limitsUnset } = await approvalLevelFor(computed.maxDiscountBp);
  const validityDays = input.validityDays ?? (await getSetting('sales.quoteValidityDays'));
  const actor = actorFrom(req);
  const departmentId = req.auth.user.departmentId ?? (await salesDepartmentId());
  const q = await withTransaction(async (session) => {
    const [doc] = await Quote.create(
      [
        {
          number: await nextNumber('quote', session),
          version: opts.version ?? 1,
          previousQuoteId: opts.previousQuoteId,
          customerId: input.customerId,
          contactId: input.contactId,
          opportunityId: input.opportunityId,
          requestId: input.requestId,
          ownerUserId: req.auth.user._id,
          departmentId,
          createdByUserId: req.auth.user._id,
          ...computed,
          approval: { requiredLevel: level, limitsUnset },
          validityDays,
          ...(opts.directSale ? { directSale: true } : {}),
          notesForCustomer: input.notesForCustomer,
          internalNotes: input.internalNotes,
          attachmentIds: input.attachmentIds,
        },
      ],
      { session, ordered: true },
    );
    if (input.attachmentIds.length)
      await claimAttachments(input.attachmentIds, 'quote', String(doc._id), req.auth.user._id, session);
    await QuoteEvent.create(
      [
        {
          quoteId: doc._id,
          type: 'created',
          toState: 'draft',
          byUserId: actor.userId,
          byEmail: actor.email,
          data: { maxDiscountBp: computed.maxDiscountBp, level },
        },
      ],
      { session, ordered: true },
    );
    await recordAudit(
      actor,
      {
        action: 'create',
        resource: 'sales.quotes',
        resourceId: String(doc._id),
        after: { number: doc.number, total: doc.totalHalalas, maxDiscountBp: computed.maxDiscountBp },
      },
      session,
    );
    return doc;
  });
  return getQuote(req, String(q._id));
}

export async function updateQuote(req: AuthedRequest, id: string, input: Partial<CreateQuoteInput>) {
  const { q } = await loadFor(req, id, 'edit');
  if (q.state !== 'draft') throw conflict('يُعدَّل العرض وهو مسودة فقط؛ أنشئ نسخة جديدة بعد الإرسال');
  // A direct sale has no request (DECISIONS §42 Q17): linked to a container sale it would sell Procurement's items
  // without the checks of the submit and the send (DECISIONS §51).
  if (q.directSale && input.requestId)
    throw badRequest('البيع المباشر لا يُربط بطلب؛ أنشئ العرض من الطلب نفسه', [
      { path: 'requestId', message: 'لا يُربط البيع المباشر بطلب' },
    ]);
  const set: Record<string, unknown> = {};
  if (input.opportunityId !== undefined || input.requestId !== undefined) {
    await validateLinks(
      req,
      String(q.customerId),
      input.opportunityId ?? undefined,
      input.requestId ?? undefined,
    );
    if (input.opportunityId !== undefined) set.opportunityId = input.opportunityId;
    if (input.requestId !== undefined) set.requestId = input.requestId;
  }
  if (!input.lines && input.requestId !== undefined) await assertLinesFit(q.lines, input.requestId);
  if (input.lines) {
    const computed = await computeLines(input.lines, input.requestId ?? q.requestId);
    const { level, limitsUnset } = await approvalLevelFor(computed.maxDiscountBp);
    Object.assign(set, computed, { 'approval.requiredLevel': level, 'approval.limitsUnset': limitsUnset });
    delete set.lines;
    set.lines = computed.lines;
  }
  for (const k of [
    'validityDays',
    'notesForCustomer',
    'internalNotes',
    'contactId',
    'attachmentIds',
  ] as const)
    if (input[k] !== undefined) set[k] = input[k];
  const actor = actorFrom(req);
  await withTransaction(async (session) => {
    if (input.attachmentIds?.length)
      await claimAttachments(input.attachmentIds, 'quote', id, req.auth.user._id, session);
    const r = await Quote.updateOne({ _id: id, state: 'draft' }, { $set: set }, { session });
    if (!r.matchedCount) throw conflict('تغيّرت حالة العرض، حدّث الصفحة');
    await QuoteEvent.create(
      [
        {
          quoteId: q._id,
          type: 'edited',
          byUserId: actor.userId,
          byEmail: actor.email,
          data: { maxDiscountBp: set.maxDiscountBp },
        },
      ],
      { session, ordered: true },
    );
    await recordAudit(
      actor,
      {
        action: 'update',
        resource: 'sales.quotes',
        resourceId: id,
        before: { total: q.totalHalalas, maxDiscountBp: q.maxDiscountBp },
        after: { total: set.totalHalalas, maxDiscountBp: set.maxDiscountBp },
      },
      session,
    );
  });
  return getQuote(req, id);
}

export interface ListQuotesQuery {
  page: number;
  limit: number;
  state?: string;
  customerId?: string;
  opportunityId?: string;
  requestId?: string;
  ownerUserId?: string;
  awaitingMyApproval?: boolean;
  q?: string;
  sentFrom?: string;
  sentTo?: string;
  /** Only the newest version of each offer (no later revision). */
  latest?: boolean;
}
/** The quote list filter, shared by the list and the KPI board / dashboard (SAL §11.2, §13). */
export function quoteListFilter(
  req: AuthedRequest,
  eff: { scope: string; departmentIds: string[] },
  query: Partial<ListQuotesQuery>,
): FilterQuery<unknown> {
  const filter: FilterQuery<unknown> = { deletedAt: null, ...scopeFilter(req, eff) };
  for (const k of ['state', 'customerId', 'opportunityId', 'requestId'] as const)
    if (query[k]) filter[k] = query[k];
  // Beside the scope, never over it: the scope of a representative is this same key [SAL §15].
  if (query.ownerUserId) andAlso(filter, { ownerUserId: asId(query.ownerUserId) });
  const sent = riyadhDayRange(query.sentFrom, query.sentTo);
  if (sent) filter.sentAt = sent;
  if (query.latest) filter.supersededById = null;
  return filter;
}

export async function listQuotes(req: AuthedRequest, query: ListQuotesQuery) {
  const eff = await permissionOn(req, 'sales.quotes', 'view');
  if (!eff) throw forbidden();
  const filter = quoteListFilter(req, eff, query);
  if (query.awaitingMyApproval) {
    filter.state = 'pending_approval';
    const levels: string[] = [];
    if (req.auth.roleCodes.includes('sales_manager')) levels.push('manager');
    if (req.auth.roleCodes.includes('executive')) levels.push('executive');
    filter['approval.requiredLevel'] = { $in: levels.length ? levels : ['__none__'] };
  }
  if (query.q) {
    const qq = query.q.toUpperCase();
    filter.$and = [...((filter.$and as FilterQuery<unknown>[] | undefined) ?? []), { $or: [{ number: qq }, { code: qq }] }];
  }
  const [rows, total] = await Promise.all([
    Quote.find(filter)
      .sort({ updatedAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Quote.countDocuments(filter),
  ]);
  const [names, customers] = await Promise.all([
    userNames(rows.map((r) => r.ownerUserId)),
    customerLabels(rows.map((r) => r.customerId)),
  ]);
  return {
    items: rows.map((r) =>
      serialize(req, r as never, eff, {
        ownerName: names.get(String(r.ownerUserId)) ?? '',
        customerName: customers.get(String(r.customerId))?.nameAr ?? '',
        customerNumber: customers.get(String(r.customerId))?.number,
      }),
    ),
    total,
    page: query.page,
    limit: query.limit,
  };
}

export async function getQuote(req: AuthedRequest, id: string) {
  const { q, eff } = await loadFor(req, id);
  const [events, names, customer, order, files] = await Promise.all([
    QuoteEvent.find({ quoteId: q._id }).sort({ at: 1 }).lean(),
    userNames([q.ownerUserId, q.approval?.approvedByUserId]),
    customerLabels([q.customerId]),
    q.salesOrderId ? SalesOrder.findById(q.salesOrderId).lean() : null,
    Attachment.find({
      _id: { $in: [...q.attachmentIds, ...(q.documentAttachmentId ? [q.documentAttachmentId] : [])] },
    })
      .select('originalName mimeType')
      .lean(),
  ]);
  const eventNames = await userNames(events.map((e) => e.byUserId));
  const codes = req.auth.roleCodes;
  const myLevels = [
    ...(codes.includes('sales_manager') ? ['manager'] : []),
    ...(codes.includes('executive') ? ['executive'] : []),
  ];
  const canApprove =
    q.state === 'pending_approval' &&
    (myLevels.includes(q.approval?.requiredLevel ?? 'none') || codes.includes('executive')) &&
    String(q.ownerUserId) !== String(req.auth.user._id) &&
    String(q.createdByUserId ?? '') !== String(req.auth.user._id);
  // The actions below are writes: they follow the `edit` permission the API checks on each, not who may read the quote.
  const editEff = await permissionOn(req, 'sales.quotes', 'edit');
  const mayEdit =
    !!editEff && !!(await Quote.exists({ _id: q._id, deletedAt: null, ...scopeFilter(req, editEff) }));
  const rejectionReasons = await getSetting('sales.quoteRejectionReasons');
  return serialize(req, q.toObject() as never, eff, {
    ownerName: names.get(String(q.ownerUserId)) ?? '',
    customerName: customer.get(String(q.customerId))?.nameAr,
    customerNumber: customer.get(String(q.customerId))?.number,
    events: events.map((e) => ({
      ...e,
      byName: e.byUserId ? eventNames.get(String(e.byUserId)) : undefined,
    })),
    salesOrder: order
      ? {
          _id: order._id,
          number: order.number,
          state: order.state,
          invoiceIds: order.invoiceIds,
          // «طلب فوترة» [FIN §7; DECISIONS §30 Q3]: the owner may tell Finance the order is ready to invoice.
          billingRequest: order.billingRequest?.at ? order.billingRequest : null,
          canRequestBilling: mayEdit && ['open', 'partially_invoiced'].includes(order.state),
        }
      : null,
    files,
    canEdit: mayEdit && q.state === 'draft',
    canSubmit: mayEdit && q.state === 'draft',
    canApprove,
    canSend: mayEdit && !q.directSale && q.state === 'approved',
    canRespond: mayEdit && (q.state === 'sent' || q.state === 'negotiating'),
    canRevise: mayEdit && !q.directSale && ['sent', 'negotiating', 'rejected'].includes(q.state),
    // A direct sale whose discount needed approval is completed by its owner once approved (Q17).
    canCompleteDirectSale: mayEdit && !!q.directSale && q.state === 'approved',
    // R4 (Q52): the container sale's specification above the lines — the request's until sent, the quote's own after.
    containerSpec: await specOf(q),
    rejectionReasons,
    // R6 (Q14): what Finance has not entered yet of the seller's lines; the page names them above the document.
    sellerMissing: (await sellerForDocuments()).missing,
  });
}

// ------------------------------------------------------------------------------------------------
// Approval [SAL §3 م2, §7.2]
// ------------------------------------------------------------------------------------------------
async function logAndAudit(
  q: QuoteHydrated,
  type: string,
  from: string,
  to: string,
  req: AuthedRequest,
  note?: string,
  data?: Record<string, unknown>,
  session?: ClientSession | null,
) {
  const actor = actorFrom(req);
  await QuoteEvent.create(
    [{ quoteId: q._id, type, fromState: from, toState: to, byUserId: actor.userId, byEmail: actor.email, note, data }],
    { session: session ?? undefined, ordered: true },
  );
  await recordAudit(
    actor,
    {
      action: 'transition',
      resource: 'sales.quotes',
      resourceId: String(q._id),
      before: { state: from },
      after: { state: to },
      meta: { type, ...(data ?? {}) },
    },
    session ?? undefined,
  );
}
async function moveState(
  q: QuoteHydrated,
  from: string,
  to: string,
  set: Record<string, unknown> = {},
  unset: string[] = [],
  session?: ClientSession | null,
) {
  const r = await Quote.updateOne(
    { _id: q._id, state: from },
    {
      $set: { state: to, ...set },
      ...(unset.length ? { $unset: Object.fromEntries(unset.map((k) => [k, 1])) } : {}),
    },
    { session: session ?? undefined },
  );
  if (!r.matchedCount) throw conflict('تغيّرت حالة العرض من مستخدم آخر، حدّث الصفحة');
}

/**
 * The approval and the quote's official code in one transaction [POL-ADM-001 «متى يصدر»; DECISIONS §47 NUM2]: the
 * quote becomes «معتمد» and takes `QTN-GEN-…` — or, as a new version of a quote that has its code, «إصدار معدّل» of it.
 */
async function approveWithCode(
  q: QuoteHydrated,
  req: AuthedRequest,
  from: 'draft' | 'pending_approval',
  set: Record<string, unknown>,
  unset: string[],
  log: { type: 'approved' | 'auto_approved'; note?: string; data: Record<string, unknown> },
): Promise<string> {
  const customer = (await customerLabels([q.customerId])).get(String(q.customerId));
  const actor = actorFrom(req);
  return withTransaction(async (session) => {
    const code = await issueQuoteCode(
      {
        id: String(q._id),
        departmentId: q.departmentId,
        title: `عرض سعر — ${customer?.nameAr ?? ''}${(q.version ?? 1) > 1 ? ` (النسخة ${q.version})` : ''}`,
        previousQuoteId: q.previousQuoteId,
        version: q.version,
      },
      actor,
      session,
    );
    await moveState(q, from, 'approved', { ...set, code }, unset, session);
    // The approval's event and audit are in the same transaction as its code: all or nothing.
    await logAndAudit(q, log.type, from, 'approved', req, log.note, { ...log.data, code }, session);
    return code;
  });
}
async function approversFor(level: QuoteApprovalLevel, q: QuoteDoc): Promise<string[]> {
  if (level === 'manager') return salesManagerUserIds(String(q.departmentId));
  if (level === 'executive')
    return (
      await User.find({ status: 'active', deletedAt: null, 'roles.role': 'executive' }).select('_id').lean()
    ).map((u) => String(u._id));
  return [];
}

export async function submitQuote(req: AuthedRequest, id: string) {
  const { q } = await loadFor(req, id, 'edit');
  if (q.state !== 'draft') throw conflict('العرض ليس مسودة');
  await assertLinesFit(q.lines, q.requestId);
  await assertPrcPrices(q, 'عدّل بنود العرض ثم أرسله');
  const matrix = await approvalLevelFor(q.maxDiscountBp ?? 0);
  const { limitsUnset } = matrix;
  let level = matrix.level;
  const escalationUnset = ['approval.escalatedFrom', 'approval.escalationReason', 'approval.approvedLevel'];
  if (level === 'none') {
    await approveWithCode(
      q,
      req,
      'draft',
      {
        'approval.requiredLevel': 'none',
        'approval.limitsUnset': limitsUnset,
        'approval.approvedAt': new Date(),
      },
      escalationUnset,
      { type: 'auto_approved', data: { level } },
    );
    return getQuote(req, id);
  }
  // S3 fix 3: when the only holder of the required level is the quote's author (e.g. the Sales manager's own quote),
  // nobody could approve it — escalate to the executive at submit time and record why.
  const excluded = new Set([
    String(q.ownerUserId),
    String(q.createdByUserId ?? ''),
    String(req.auth.user._id),
  ]);
  let escalatedFrom: QuoteApprovalLevel | undefined;
  if (level === 'manager' && !(await approversFor('manager', q)).some((u) => !excluded.has(u))) {
    escalatedFrom = 'manager';
    level = 'executive';
  }
  await moveState(
    q,
    'draft',
    'pending_approval',
    {
      'approval.requiredLevel': level,
      'approval.limitsUnset': limitsUnset,
      'approval.requestedAt': new Date(),
      ...(escalatedFrom
        ? { 'approval.escalatedFrom': escalatedFrom, 'approval.escalationReason': 'author_is_only_approver' }
        : {}),
    },
    escalatedFrom ? ['approval.approvedLevel'] : escalationUnset,
  );
  await logAndAudit(q, 'approval_requested', 'draft', 'pending_approval', req, undefined, {
    level,
    limitsUnset,
    maxDiscountBp: q.maxDiscountBp,
    ...(escalatedFrom ? { escalatedFrom, escalationReason: 'author_is_only_approver' } : {}),
  });
  const approvers = (await approversFor(level, q)).filter((u) => !excluded.has(u));
  await notify({
    userIds: approvers,
    type: 'sales.quote.approval_requested',
    bodyAr: `${q.number} — خصم ${((q.maxDiscountBp ?? 0) / 100).toFixed(1)}%${limitsUnset ? ' (حدود الخصم غير محددة)' : ''}${escalatedFrom ? ' — مُصعَّد إليك لأن مُعِدّ العرض هو المعتمد الوحيد في مستواه' : ''}`,
    link: `/sales/quotes/${q._id}`,
    data: { quoteId: id },
  });
  return getQuote(req, id);
}

/**
 * Approve or refuse: the level's holder (the executive, as the higher authority, may decide any level), never the
 * quote's author or creator; the approver's name and the level they acted at are kept [SAL §7.2; S3 fix 3].
 */
export async function decideQuote(
  req: AuthedRequest,
  id: string,
  decision: 'approve' | 'reject',
  note?: string,
) {
  const eff = await permissionOn(req, 'sales.quotes', 'approve');
  if (!eff) throw forbidden();
  const q = await Quote.findOne({ _id: id, deletedAt: null });
  if (!q) throw notFound();
  if (q.state !== 'pending_approval') throw conflict('العرض ليس بانتظار الاعتماد');
  const level = q.approval?.requiredLevel ?? 'none';
  const codes = req.auth.roleCodes;
  const asManager =
    level === 'manager' &&
    codes.includes('sales_manager') &&
    (eff.scope === 'all' || eff.departmentIds.includes(String(q.departmentId)));
  const asExecutive = codes.includes('executive');
  if (!asManager && !asExecutive) throw forbidden('اعتماد هذا الخصم ليس من صلاحياتك');
  const approvedLevel: QuoteApprovalLevel = asManager ? 'manager' : 'executive';
  if (
    String(q.ownerUserId) === String(req.auth.user._id) ||
    String(q.createdByUserId ?? '') === String(req.auth.user._id)
  )
    throw forbidden('لا يجوز لمن أعدّ العرض اعتماده');
  if (decision === 'reject' && !note?.trim()) throw badRequest('سبب الرفض مطلوب');
  if (decision === 'approve')
    await assertPrcPrices(q, 'ارفض الاعتماد مع السبب ليعدّل المندوب البنود بالسعر الجديد');
  if (decision === 'approve')
    await approveWithCode(
      q,
      req,
      'pending_approval',
      {
        'approval.approvedByUserId': req.auth.user._id,
        'approval.approvedByName': req.auth.user.displayNameAr,
        'approval.approvedAt': new Date(),
        'approval.approvedLevel': approvedLevel,
        'approval.note': note,
      },
      [],
      { type: 'approved', note, data: { level, approvedLevel } },
    );
  else {
    await moveState(q, 'pending_approval', 'draft', { 'approval.note': note });
    await logAndAudit(q, 'approval_rejected', 'pending_approval', 'draft', req, note, { level, approvedLevel });
  }
  await notify({
    userIds: [String(q.ownerUserId)].filter((u) => u !== String(req.auth.user._id)),
    type: 'sales.quote.decided',
    bodyAr: `${q.number}: ${decision === 'approve' ? 'تم اعتماد العرض' : 'رُفض اعتماد العرض'}${note ? ` — ${note}` : ''}`,
    link: `/sales/quotes/${q._id}`,
    data: { quoteId: id },
  });
  return getQuote(req, id);
}

/**
 * «حفظ سجل جميع الخصومات والاعتمادات» [SAL §7.2, §18 (8)]: the approval events of the quotes the caller may see —
 * requested, approved, rejected and auto-approved — with the discount, the required level and who decided.
 */
export async function approvalsLog(
  req: AuthedRequest,
  query: { from?: string; to?: string; limit?: number },
) {
  const eff = await permissionOn(req, 'sales.quotes', 'view');
  if (!eff) throw forbidden();
  const quotes = await Quote.find(quoteListFilter(req, eff, {}))
    .select('number customerId ownerUserId maxDiscountBp totalHalalas approval state')
    .lean();
  const byId = new Map(quotes.map((q) => [String(q._id), q]));
  const at: Record<string, Date> = {};
  if (query.from) at.$gte = riyadhDayStartOf(query.from);
  if (query.to) at.$lte = riyadhDayEndOf(query.to);
  const events = await QuoteEvent.find({
    quoteId: { $in: [...byId.keys()] },
    type: { $in: ['approval_requested', 'approved', 'approval_rejected', 'auto_approved'] },
    ...(Object.keys(at).length ? { at } : {}),
  })
    .sort({ at: -1 })
    .limit(Math.min(query.limit ?? 200, 500))
    .lean();
  const [names, customers] = await Promise.all([
    userNames(events.map((e) => e.byUserId)),
    customerLabels(quotes.map((q) => q.customerId)),
  ]);
  return {
    items: events.map((e) => {
      const q = byId.get(String(e.quoteId))!;
      const data = (e.data ?? {}) as { level?: string; approvedLevel?: string };
      return {
        _id: String(e._id),
        at: e.at,
        type: e.type,
        quoteId: String(q._id),
        quoteNumber: q.number,
        customer: customers.get(String(q.customerId))?.nameAr ?? '',
        maxDiscountBp: q.maxDiscountBp ?? 0,
        totalHalalas: q.totalHalalas,
        requiredLevel: data.level ?? q.approval?.requiredLevel ?? 'none',
        approvedLevel: data.approvedLevel ?? null,
        byName: names.get(String(e.byUserId)) ?? e.byEmail ?? '',
        note: e.note ?? '',
      };
    }),
  };
}

// ------------------------------------------------------------------------------------------------
// Customer-facing document [SAL §7.3 «متطلب مهم»]: net prices only
// ------------------------------------------------------------------------------------------------
export interface CustomerQuoteDto {
  number: string;
  /** NUM2: the official code `QTN-GEN-…` once the quote is approved — the customer's «رقم العرض». */
  code?: string;
  /** Before the approval: the copy says it is a draft with an internal reference, not an official number. */
  draft?: boolean;
  version: number;
  issuedAt: string;
  validUntil?: string;
  customer: { nameAr: string; number?: string };
  lines: {
    /** The price-list item's name; absent on lines made before R3, whose one text is `descriptionAr`. */
    itemNameAr?: string;
    descriptionAr: string;
    unit: string;
    quantity: number;
    unitPriceHalalas: number;
    lineTotalHalalas: number;
    vatRateBp: number;
    vatHalalas: number;
  }[];
  subtotalHalalas: number;
  vatTotalHalalas: number;
  totalHalalas: number;
  notes?: string;
  /** «مواصفات الحاوية» of a container sale (R4, Q52): printed above the lines; no price in it. */
  containerSpec?: ContainerSpec | null;
}
export function toCustomerQuoteDto(
  q: QuoteDoc,
  customer: { nameAr: string; number?: string },
  issuedAt = new Date(),
  containerSpec: ContainerSpec | null = null,
): CustomerQuoteDto {
  const validUntil = q.validUntil ?? new Date(issuedAt.getTime() + q.validityDays * 86_400_000);
  return {
    number: q.number,
    ...(q.code ? { code: q.code } : {}),
    ...(['draft', 'pending_approval'].includes(q.state) ? { draft: true } : {}),
    version: q.version,
    issuedAt: issuedAt.toISOString(),
    validUntil: validUntil.toISOString(),
    customer,
    lines: q.lines.map((l) => ({
      itemNameAr: l.itemNameAr ?? undefined,
      descriptionAr: l.descriptionAr,
      unit: PRICE_UNIT_AR[l.unit as keyof typeof PRICE_UNIT_AR] ?? l.unit,
      quantity: l.quantity,
      // The net unit price only: no list price, no discount, no previous price [SAL §7.3; DECISIONS §42 Q48].
      unitPriceHalalas: l.netUnitPriceHalalas,
      lineTotalHalalas: l.lineTotalHalalas,
      vatRateBp: l.vatRateBp ?? VAT_RATE_BP,
      vatHalalas: l.vatHalalas,
    })),
    subtotalHalalas: q.subtotalHalalas,
    vatTotalHalalas: q.vatTotalHalalas,
    totalHalalas: q.totalHalalas,
    notes: q.notesForCustomer ?? undefined,
    containerSpec,
  };
}
const sar = (h: number) => `${(h / 100).toLocaleString('ar-SA-u-nu-latn', { minimumFractionDigits: 2 })} ر.س`;
const fmtDate = (d: string) =>
  new Intl.DateTimeFormat('ar-SA-u-nu-latn', { timeZone: 'Asia/Riyadh', dateStyle: 'medium' }).format(
    new Date(d),
  );
const pct = (bp: number) => `${(bp / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;
/** A heading in Arabic with its English under it, as the previous program's quotation has it (Q14). */
const bi = (ar: string, en: string) =>
  `${ar}<br><span style="font-size:11px;font-weight:normal;color:#555" dir="ltr">${en}</span>`;
/** «مواصفات الحاوية» (R4, Q52): the type, size, dimensions, colour, material and count the customer approves. */
const SPEC_LABELS: [keyof ContainerSpec, string, string][] = [
  ['containerType', 'نوع الحاوية', 'Type'],
  ['size', 'الحجم', 'Size'],
  ['dimensions', 'المقاسات', 'Dimensions'],
  ['color', 'اللون', 'Colour'],
  ['containerMaterial', 'المادة', 'Material'],
  ['count', 'العدد', 'Count'],
];
function specBlock(spec: ContainerSpec | null | undefined): string {
  if (!spec) return '';
  const cells = SPEC_LABELS.filter(([k]) => spec[k] !== undefined && spec[k] !== null && spec[k] !== '')
    .map(([k, ar, en]) => `<tr><th>${bi(ar, en)}</th><td>${escapeHtml(spec[k])}</td></tr>`)
    .join('');
  return cells
    ? `<section style="margin-bottom:16px"><div style="font-weight:bold;margin-bottom:4px">${bi('مواصفات الحاوية', 'Container specification')}</div><table style="width:auto"><tbody>${cells}</tbody></table></section>`
    : '';
}
/**
 * The customer's copy of a quote, in the order of the previous program's «عرض سعر» (DECISIONS §42 Q14): the head
 * («عرض سعر / Quotation», the seller, the logo opposite); under a rule the customer on one side and «المرجع»,
 * «تاريخ الإصدار», «تاريخ الانتهاء» on the other; the lines with bilingual headings; the three totals; «الوصف».
 * Renders ONLY the DTO: there is no list price, discount or previous price to leak (Q48). The seller is read from
 * Finance's «البيانات الرسمية للجمعية» (`sellerForDocuments`, R6): its name — «اسم الجهة» while the legal name is empty —
 * its national address, mobile and «الرقم الضريبي», each line left out while it is empty (no placeholder), and the logo
 * the profile holds, else the committed lockup (DECISIONS §39). Without `seller`, the name and the lockup only.
 */
export function renderCustomerQuoteHtml(
  dto: CustomerQuoteDto,
  orgName: string,
  seller?: Pick<SellerForDocuments, 'nameAr' | 'nationalAddress' | 'phone' | 'vatNumber' | 'logo'>,
): string {
  const money = (h: number) => `<span style="white-space:nowrap">${sar(h)}</span>`;
  const sellerLines = seller
    ? [
        seller.nationalAddress && `<div>${escapeHtml(seller.nationalAddress)}</div>`,
        seller.phone && `<div>الجوال: <span dir="ltr">${escapeHtml(seller.phone)}</span></div>`,
        seller.vatNumber && `<div>الرقم الضريبي: <span dir="ltr">${escapeHtml(seller.vatNumber)}</span></div>`,
      ]
        .filter(Boolean)
        .join('')
    : '';
  const logo = seller?.logo ?? {
    dataUri: BRAND_LOCKUP.dataUri,
    altAr: BRAND_LOCKUP.altAr,
    width: BRAND_LOCKUP.width,
    height: BRAND_LOCKUP.height,
  };
  const logoSize = logo.width ? ` width="${logo.width}" height="${logo.height}"` : '';
  const rows = dto.lines
    .map((l, i) => {
      const name = l.itemNameAr ?? l.descriptionAr;
      const desc =
        l.itemNameAr && l.descriptionAr && l.descriptionAr !== l.itemNameAr
          ? `<div style="font-size:12px;color:#555">${escapeHtml(l.descriptionAr)}</div>`
          : '';
      return `<tr><td>${i + 1}</td><td><strong>${escapeHtml(name)}</strong>${desc}</td><td>${l.quantity.toLocaleString('en-US')} ${escapeHtml(l.unit)}</td><td>${money(l.unitPriceHalalas)}</td><td>${money(l.lineTotalHalalas)}</td><td>${pct(l.vatRateBp)}</td><td>${money(l.vatHalalas)}</td><td>${money(l.lineTotalHalalas + l.vatHalalas)}</td></tr>`;
    })
    .join('');
  const meta = (k: string, v: string) =>
    `<tr><th style="border:0;padding:2px 8px;color:#555;font-weight:normal">${k}</th><td style="border:0;padding:2px 8px"><strong>${v}</strong></td></tr>`;
  const body = `<header style="display:flex;justify-content:space-between;align-items:flex-start;gap:24px">
<div><div style="font-size:26px;font-weight:bold">عرض سعر</div><div style="font-size:14px;color:#555" dir="ltr">Quotation</div><div style="margin-top:10px;font-weight:bold">${escapeHtml(seller?.nameAr || orgName)}</div>${sellerLines ? `<div style="font-size:13px;color:#333">${sellerLines}</div>` : ''}</div>
<img src="${logo.dataUri}" alt="${escapeHtml(logo.altAr)}"${logoSize} style="height:56px;width:auto">
</header>
<hr style="border:0;border-top:2px solid #0f766e;margin:16px 0">
<section style="display:flex;justify-content:space-between;align-items:flex-start;gap:24px;margin-bottom:16px">
<div><div style="color:#555">تفاصيل بيانات العميل</div><div style="font-size:18px"><strong>${escapeHtml(dto.customer.nameAr)}</strong></div></div>
<table style="width:auto">${dto.code ? meta('رقم العرض', `<span dir="ltr">${escapeHtml(dto.code)}</span>`) : ''}${meta('المرجع', `${escapeHtml(dto.number)} · النسخة ${dto.version}`)}${dto.draft && !dto.code ? meta('الحالة', 'مسودة — مرجع داخلي غير رسمي') : ''}${meta('تاريخ الإصدار', fmtDate(dto.issuedAt))}${dto.validUntil ? meta('تاريخ الانتهاء', fmtDate(dto.validUntil)) : ''}</table>
</section>
${specBlock(dto.containerSpec)}<table><thead><tr><th>#</th><th>${bi('المنتج', 'Products')}</th><th>${bi('الكمية', 'Qty')}</th><th>${bi('سعر الوحدة', 'Unit Price')}</th><th>${bi('الإجمالي قبل الضريبة', 'Total Before VAT')}</th><th>${bi('الضريبة %', 'VAT%')}</th><th>${bi('الضريبة', 'VAT')}</th><th>${bi('الإجمالي', 'Amount')}</th></tr></thead><tbody>${rows}</tbody></table>
<table style="width:auto;margin-top:12px;margin-inline-start:auto"><tbody>
<tr><th>الإجمالي قبل الضريبة</th><td>${money(dto.subtotalHalalas)}</td></tr>
<tr><th>إجمالي الضريبة</th><td>${money(dto.vatTotalHalalas)}</td></tr>
<tr><th>المجموع</th><td><strong>${money(dto.totalHalalas)}</strong></td></tr>
</tbody></table>
${dto.notes ? `<section style="margin-top:16px"><div style="color:#555">الوصف</div><p style="white-space:pre-wrap;margin:4px 0">${escapeHtml(dto.notes)}</p></section>` : ''}`;
  return htmlDocument(body, dto.code ?? dto.number);
}

/** Send to the customer: the document is generated and stored, the message goes through the mailbox adapter [SAL §3 م3, §7.3, §10.1]. */
export async function sendQuote(
  req: AuthedRequest,
  id: string,
  input: { to: string[]; cc: string[]; subject?: string; body?: string; attachmentIds: string[] },
) {
  const { q } = await loadFor(req, id, 'edit');
  if (q.state !== 'approved') throw conflict('يُرسل العرض بعد اعتماده');
  await assertPrcPrices(q, 'ألغِ هذا العرض وأنشئ عرضاً جديداً بالسعر الساري');
  const customer = (await customerLabels([q.customerId])).get(String(q.customerId)) ?? {
    nameAr: '',
    number: '',
  };
  // R6 [DECISIONS §42 Q14]: the seller read from Finance as it is that day; the stored copy keeps it, Sales keeps none.
  const seller = await sellerForDocuments();
  const orgName = seller.nameAr;
  const now = new Date();
  // R4 (Q52): the container's specification is copied onto the quote as it is sent — what the customer accepts.
  const containerSpec = await liveContainerSpec(q.requestId);
  const dto = toCustomerQuoteDto(q, customer, now, containerSpec);
  const html = renderCustomerQuoteHtml(dto, orgName, seller);
  const docNumber = q.code ?? q.number;
  const key = `quotes/${now.getUTCFullYear()}/${docNumber}-v${q.version}-${randomUUID().slice(0, 8)}.html`;
  await storage().putObject(key, Buffer.from(html, 'utf8'), 'text/html; charset=utf-8');
  const [att] = await Attachment.create([
    {
      key,
      originalName: `${docNumber}.html`,
      mimeType: 'text/html',
      size: Buffer.byteLength(html),
      status: 'uploaded',
      uploadedAt: now,
      uploadedBy: req.auth.user._id,
      ownerType: 'quote',
      ownerId: String(q._id),
      sensitive: false,
    },
  ]);
  const subject = input.subject ?? `عرض سعر ${docNumber} — ${orgName}`;
  const bodyText =
    input.body ??
    `السادة ${customer.nameAr}،\nنرفق لكم عرض السعر رقم ${docNumber} بقيمة إجمالية ${sar(q.totalHalalas)} شاملة الضريبة، ساري حتى ${fmtDate(dto.validUntil!)}.\nمع التحية،\n${req.auth.user.displayNameAr}`;
  const msg = await composeAndSend(
    { recordType: 'quote', recordId: String(q._id), customerId: q.customerId },
    {
      from: {
        userId: String(req.auth.user._id),
        email: req.auth.user.email,
        name: req.auth.user.displayNameAr,
        mailbox: 'user',
      },
      to: input.to,
      cc: input.cc,
      subject,
      bodyText,
      attachmentIds: [String(att._id), ...input.attachmentIds],
    },
  );
  await moveState(q, 'approved', 'sent', {
    sentAt: now,
    sentVia: msg.state === 'sent' ? 'system' : 'external',
    validUntil: new Date(dto.validUntil!),
    documentAttachmentId: att._id,
    emailMessageId: msg._id,
    ...(containerSpec ? { containerSpec } : {}),
  });
  await logAndAudit(q, 'sent', 'approved', 'sent', req, undefined, { to: input.to, via: msg.state });
  // The opportunity moves to «عرض سعر مرسل» [SAL §3, §4.1]; the linked request too when it is at the quoting stage.
  if (q.opportunityId) {
    const o = await Opportunity.findOneAndUpdate(
      {
        _id: q.opportunityId,
        stage: { $in: ['new', 'in_progress', 'contacted', 'meeting_scheduled', 'negotiating'] },
      },
      { $set: { stage: 'quote_sent', lastContactAt: now } },
      { new: false },
    );
    if (o)
      await OpportunityEvent.create({
        opportunityId: o._id,
        type: 'stage_changed',
        from: o.stage,
        to: 'quote_sent',
        byUserId: String(req.auth.user._id),
        byEmail: req.auth.user.email,
        note: q.number,
      });
  }
  if (q.requestId) {
    const r = await SalesRequest.findById(q.requestId).select('state').lean();
    if (r && ['new', 'quoting', 'negotiating'].includes(r.state)) {
      try {
        if (r.state === 'new')
          await transitionRequest(req, String(q.requestId), {
            transition: 'start_quote',
            payload: {},
            attachmentIds: [],
          });
        await transitionRequest(req, String(q.requestId), {
          transition: 'send_quote',
          payload: {},
          attachmentIds: [],
          note: q.number,
        });
      } catch {
        /* the request's workflow may not allow it from here; the quote is sent regardless */
      }
    }
  }
  await notify({
    userIds: (await salesManagerUserIds(String(q.departmentId))).filter(
      (u) => u !== String(req.auth.user._id),
    ),
    type: 'sales.quote.status',
    bodyAr: `${q.number}: ${QUOTE_STATE_AR.sent}`,
    link: `/sales/quotes/${q._id}`,
    data: { quoteId: id },
  });
  await publish({
    type: 'sales.quote.sent',
    aggregateType: 'quote',
    aggregateId: id,
    payload: { number: q.number, customerId: String(q.customerId) },
    actorUserId: String(req.auth.user._id),
  });
  return { ...(await getQuote(req, id)), mailto: msg.mailto, emailState: msg.state };
}

/** The customer's reply [SAL §3 م3]: accepted → sales order (and contract draft when asked); rejected needs a reason; negotiating. */
export async function respondQuote(
  req: AuthedRequest,
  id: string,
  input: {
    response: 'accepted' | 'rejected' | 'negotiating';
    reason?: string;
    note?: string;
    signedFileAttachmentId?: string;
    createContract?: boolean;
  },
) {
  const { q } = await loadFor(req, id, 'edit');
  if (!['sent', 'negotiating'].includes(q.state)) throw conflict('لا يمكن تسجيل رد العميل في هذه الحالة');
  const now = new Date();
  if (input.response === 'rejected') {
    const reasons = await getSetting('sales.quoteRejectionReasons');
    if (!reasons.includes(input.reason!))
      throw badRequest('سبب الرفض غير معرّف في القائمة', [
        { path: 'reason', message: 'اختر سببًا من القائمة' },
      ]);
    if (input.reason!.startsWith('أخرى') && !input.note)
      throw badRequest('وضّح السبب', [{ path: 'note', message: 'التوضيح مطلوب مع «أخرى»' }]);
  }
  const response = {
    state: input.response,
    reason: input.reason,
    note: input.note,
    at: now,
    byUserId: req.auth.user._id,
  };
  let orderId: unknown;
  if (input.response === 'accepted') {
    const customer = (await customerLabels([q.customerId])).get(String(q.customerId));
    await withTransaction(async (session) => {
      if (input.signedFileAttachmentId)
        await claimAttachments([input.signedFileAttachmentId], 'quote', id, req.auth.user._id, session);
      const [order] = await SalesOrder.create(
        [
          {
            number: await nextNumber('salesOrder', session),
            quoteId: q._id,
            customerId: q.customerId,
            requestId: q.requestId,
            opportunityId: q.opportunityId,
            ownerUserId: q.ownerUserId,
            departmentId: q.departmentId,
            lines: q.lines.map((l) => ({
              itemId: l.itemId ?? undefined,
              ...(l.prcItemId ? { prcItemId: l.prcItemId } : {}),
              descriptionAr: l.descriptionAr,
              unit: l.unit,
              quantity: l.quantity,
              unitPriceHalalas: l.netUnitPriceHalalas,
              lineTotalHalalas: l.lineTotalHalalas,
              vatRateBp: l.vatRateBp,
              vatHalalas: l.vatHalalas,
              taxCategory: l.taxCategory,
            })),
            subtotalHalalas: q.subtotalHalalas,
            vatTotalHalalas: q.vatTotalHalalas,
            totalHalalas: q.totalHalalas,
            signedFileAttachmentId: input.signedFileAttachmentId,
            createdByUserId: req.auth.user._id,
          },
        ],
        { session, ordered: true },
      );
      orderId = order._id;
      const r = await Quote.updateOne(
        { _id: q._id, state: q.state },
        { $set: { state: 'accepted', customerResponse: response, salesOrderId: order._id } },
        { session },
      );
      if (!r.matchedCount) throw conflict('تغيّرت حالة العرض، حدّث الصفحة');
      if (q.requestId)
        await SalesRequest.updateOne(
          { _id: q.requestId },
          { $set: { quoteId: q._id, salesOrderId: order._id, lastActivityAt: now } },
          { session },
        );
      await recordAudit(
        actorFrom(req),
        {
          action: 'create',
          resource: 'sales.orders',
          resourceId: String(order._id),
          after: {
            number: order.number,
            quote: q.number,
            total: order.totalHalalas,
            customer: customer?.number,
          },
        },
        session,
      );
      await publish(
        {
          type: 'sales.order.created',
          aggregateType: 'sales_order',
          aggregateId: String(order._id),
          payload: {
            number: order.number,
            quoteId: id,
            customerId: String(q.customerId),
            totalHalalas: order.totalHalalas,
          },
          actorUserId: String(req.auth.user._id),
        },
        session,
      );
    });
    await logAndAudit(q, 'accepted', q.state, 'accepted', req, input.note, { salesOrderId: String(orderId) });
    if (q.requestId) {
      try {
        await transitionRequest(req, String(q.requestId), {
          transition: 'customer_approve',
          payload: {},
          attachmentIds: input.signedFileAttachmentId ? [input.signedFileAttachmentId] : [],
          note: q.number,
        });
      } catch {
        /* not every route has this step from the current state */
      }
    }
  } else {
    await moveState(q, q.state, input.response, { customerResponse: response });
    await logAndAudit(q, input.response, q.state, input.response, req, input.reason ?? input.note, {
      reason: input.reason,
    });
    if (input.response === 'negotiating' && q.opportunityId) {
      const o = await Opportunity.findOneAndUpdate(
        { _id: q.opportunityId, stage: { $nin: ['won', 'lost'] } },
        { $set: { stage: 'negotiating', lastContactAt: now } },
        { new: false },
      );
      if (o && o.stage !== 'negotiating')
        await OpportunityEvent.create({
          opportunityId: o._id,
          type: 'stage_changed',
          from: o.stage,
          to: 'negotiating',
          byUserId: String(req.auth.user._id),
          byEmail: req.auth.user.email,
          note: q.number,
        });
    }
  }
  await notify({
    userIds: (await salesManagerUserIds(String(q.departmentId))).filter(
      (u) => u !== String(req.auth.user._id),
    ),
    type: 'sales.quote.status',
    bodyAr: `${q.number}: ${QUOTE_STATE_AR[input.response]}${input.reason ? ` — ${input.reason}` : ''}`,
    link: `/sales/quotes/${q._id}`,
    data: { quoteId: id },
  });
  return getQuote(req, id);
}

/** A new version after negotiation or rejection: same customer and links, lines copied as a draft [SAL §3 م3]. */
export async function reviseQuote(req: AuthedRequest, id: string) {
  const { q } = await loadFor(req, id, 'edit');
  if (!['sent', 'negotiating', 'rejected'].includes(q.state))
    throw conflict('تُنشأ نسخة جديدة بعد الإرسال أو التفاوض أو الرفض');
  if (q.supersededById) throw conflict('لهذا العرض نسخة أحدث');
  const sellable = await sellablePrices(q.lines.flatMap((l) => (l.prcItemId ? [String(l.prcItemId)] : [])));
  /** A price the representative raised is kept while it is above the lowest price in force; otherwise that price is taken. */
  const raised = (l: QuoteDoc['lines'][number]) =>
    l.netUnitPriceHalalas > l.listPriceHalalas &&
    l.netUnitPriceHalalas > (sellable.get(String(l.prcItemId))?.minHalalas ?? 0)
      ? { unitPriceHalalas: l.netUnitPriceHalalas }
      : {};
  /** A description of its own is kept; the item's name is read again, because Procurement may have corrected it. */
  const described = (l: QuoteDoc['lines'][number]) =>
    l.descriptionAr && l.descriptionAr !== l.itemNameAr ? { descriptionAr: l.descriptionAr } : {};
  const created = await createQuote(
    req,
    {
      customerId: String(q.customerId),
      opportunityId: q.opportunityId ? String(q.opportunityId) : undefined,
      requestId: q.requestId ? String(q.requestId) : undefined,
      contactId: q.contactId ? String(q.contactId) : undefined,
      validityDays: q.validityDays,
      notesForCustomer: q.notesForCustomer ?? undefined,
      internalNotes: q.internalNotes ?? undefined,
      attachmentIds: [],
      lines: q.lines.map((l) =>
        l.prcItemId
          ? {
              prcItemId: String(l.prcItemId),
              ...described(l),
              quantity: l.quantity,
              ...raised(l),
            }
          : {
              itemId: String(l.itemId),
              descriptionAr: l.descriptionAr,
              quantity: l.quantity,
              discountPercentBp: l.discountPercentBp || undefined,
            },
      ),
    },
    { previousQuoteId: String(q._id), version: (q.version ?? 1) + 1 },
  );
  // One offer per chain for «نسبة تحويل العروض» [SAL §11]: the previous version is marked superseded (set once).
  await Quote.updateOne(
    { _id: q._id, supersededById: null },
    { $set: { supersededById: (created as { _id: unknown })._id } },
  );
  return created;
}

export async function cancelQuote(req: AuthedRequest, id: string, reason: string) {
  const { q } = await loadFor(req, id, 'edit');
  if (['accepted', 'cancelled'].includes(q.state)) throw conflict('لا يمكن إلغاء هذا العرض');
  // NUM2 [POL-ADM-001 control 5]: a quote with its live code keeps it, «ملغي» with the reason.
  const actor = actorFrom(req);
  const cancelled = await withTransaction(async (session) => {
    await moveState(q, q.state, 'cancelled', {}, [], session);
    return q.code
      ? cancelDocumentCode(SALES_CODING_DOCUMENT_TYPES.quote, id, reason, actor, session)
      : null;
  });
  await logAndAudit(q, 'cancelled', q.state, 'cancelled', req, reason, cancelled ? { codeCancelled: cancelled } : undefined);
  return getQuote(req, id);
}

// ------------------------------------------------------------------------------------------------
// «بيع مباشر» from «طلب فوترة» on the customer file [DECISIONS §42 Q17; FIN §7]
// ------------------------------------------------------------------------------------------------
/**
 * Items and quantities from the price list; the quote is made and submitted as any quote, so the discount matrix
 * applies unchanged (SAL §7.2). With no approval to wait for, the customer's acceptance, the order and the billing
 * request follow in the same step; otherwise the quote waits for its approver and its owner completes it after.
 */
export async function directSale(req: AuthedRequest, customerId: string, input: DirectSaleInput) {
  const created = (await createQuote(
    req,
    { customerId, lines: input.lines, notesForCustomer: input.notesForCustomer, attachmentIds: [] },
    { directSale: true },
  )) as { _id: unknown };
  const id = String(created._id);
  const submitted = (await submitQuote(req, id)) as { state: string };
  if (submitted.state !== 'approved') return { completed: false, quote: submitted };
  return completeDirectSale(req, id, { note: input.note });
}
/**
 * The rest of a direct sale: recorded «مرسل» with no document and no send date — nothing went to the customer, so the
 * conversion of quotes does not count it — then accepted (the order), then «طلب فوترة» to Finance (FIN §7: the
 * invoice comes from an approved order, nothing re-typed; Finance issues it).
 */
export async function completeDirectSale(req: AuthedRequest, id: string, input: { note?: string } = {}) {
  const { q } = await loadFor(req, id, 'edit');
  if (!q.directSale) throw conflict('هذا العرض ليس بيعاً مباشراً');
  if (q.state !== 'approved') throw conflict('يُتمّ البيع المباشر بعد اعتماد العرض');
  await assertPrcPrices(q, 'ألغِ هذا العرض وأنشئ عرضاً من طلب بيع الحاويات');
  const validUntil = q.validUntil ?? new Date(Date.now() + q.validityDays * 86_400_000);
  await moveState(q, 'approved', 'sent', { sentVia: 'direct', validUntil });
  await logAndAudit(q, 'direct_sale', 'approved', 'sent', req, input.note);
  const accepted = (await respondQuote(req, id, { response: 'accepted', note: 'بيع مباشر' })) as {
    salesOrder?: { _id: unknown } | null;
  };
  const orderId = String(accepted.salesOrder!._id);
  await requestBilling(req, 'order', orderId, input.note ?? 'بيع مباشر');
  return { completed: true, quote: await getQuote(req, id), salesOrderId: orderId };
}

/** Customer-facing HTML of a quote (owner / Sales / Finance), generated on demand before sending. */
export async function customerDocument(req: AuthedRequest, id: string): Promise<string> {
  const { q } = await loadFor(req, id);
  const customer = (await customerLabels([q.customerId])).get(String(q.customerId)) ?? {
    nameAr: '',
    number: '',
  };
  await recordAudit(actorFrom(req), {
    action: 'view',
    resource: 'sales.quotes',
    resourceId: id,
    meta: { customerDocument: true },
  });
  const seller = await sellerForDocuments();
  return renderCustomerQuoteHtml(
    toCustomerQuoteDto(q, customer, q.sentAt ?? new Date(), await specOf(q)),
    seller.nameAr,
    seller,
  );
}

export async function getSalesOrder(req: AuthedRequest, id: string) {
  const o = await SalesOrder.findOne({ _id: id, deletedAt: null }).lean();
  if (!o) throw notFound();
  if (!(await canAccessQuote(req, String(o.quoteId)))) {
    const codes = req.auth.roleCodes;
    if (!codes.includes('finance_staff') && !codes.includes('finance_manager')) throw notFound();
  }
  const customer = (await customerLabels([o.customerId])).get(String(o.customerId));
  return { ...o, customerName: customer?.nameAr, customerNumber: customer?.number };
}
