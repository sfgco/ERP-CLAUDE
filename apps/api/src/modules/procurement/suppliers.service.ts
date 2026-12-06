import { type Types } from 'mongoose';
import {
  PRC_SUPPLIER_REQUEST_STATE_AR,
  arabicSearchRegex,
  normalizeArabic,
  type PrcRequestType,
  type PrcSupplierListQuery,
  type PrcSupplierProfileInput,
  type PrcSupplierRequestDecision,
  type PrcSupplierRequestInput,
  type PrcSupplierRequestState,
} from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { actorFrom } from '../../core/http/context';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { claimAttachments } from '../../core/files/service';
import { notify } from '../../core/notifications/service';
import { getSetting } from '../../core/settings/service';
import { User } from '../../core/auth/model';
import { Party } from '../../core/parties/model';
import { mayEditParties, partyView } from '../../core/parties/finance.service';
import { withTransaction } from '../../db';
import { OID, prcReach, procurementUserIds } from './access';
import { PrcCase } from './model';
import { PrcQuote, PrcSupplierProfile, PrcSupplierRequest } from './quotes.model';
import { resolveSuppliers } from './resolve';
import { supplierFacts } from './evaluations.service';

/**
 * «الموردون» seen from Procurement [PRC §3; docs/PRC_PLAN.md §3.8; DECISIONS §31 Q8, §29 Q9]. A supplier is a party of
 * the register (FIN §8): Procurement keeps its own profile beside it — what the supplier supplies, contact people,
 * delivery and payment notes — and copies nothing legal, tax or bank. A new supplier is asked of Finance with «طلب إضافة
 * مورد»; Finance adds the party and names it on the request, and the quotes carrying that name link by themselves.
 */
export const SUPPLIER_REQUEST_OWNER = 'prc_supplier_request';

async function reach(req: AuthedRequest) {
  const r = await prcReach(req);
  const finance = await mayEditParties(req);
  return { ...r, finance, reads: r.reader || finance };
}
async function supplyNames(): Promise<Map<string, string>> {
  return new Map(((await getSetting('procurement.requestTypes')) as PrcRequestType[]).map((t) => [t.code, t.nameAr]));
}

// ---- The list and one supplier ----------------------------------------------------------------------------
export async function listSuppliers(req: AuthedRequest, q: PrcSupplierListQuery) {
  const r = await reach(req);
  if (!r.reads) throw forbidden('سجل الموردين لقسم المشتريات والمالية والإدارة التنفيذية');
  const filter: Record<string, unknown> = { deletedAt: null, roles: 'supplier' };
  if (q.q?.trim()) filter.$or = [{ legalNameAr: arabicSearchRegex(q.q) }, { normalizedName: arabicSearchRegex(q.q) }, { crNumber: q.q.trim() }, { vatNumber: q.q.trim() }];
  if (q.supplies) filter._id = { $in: (await PrcSupplierProfile.find({ supplies: q.supplies }).select('partyId').lean()).map((p) => p.partyId) };
  const [rows, total] = await Promise.all([
    Party.find(filter)
      .select('legalNameAr crNumber vatNumber status')
      .sort({ legalNameAr: 1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    Party.countDocuments(filter),
  ]);
  const ids = rows.map((p) => p._id);
  const [profiles, quoteStats, names] = await Promise.all([
    PrcSupplierProfile.find({ partyId: { $in: ids } }).lean(),
    PrcQuote.aggregate<{ _id: Types.ObjectId; n: number; last: Date }>([{ $match: { 'supplier.partyId': { $in: ids } } }, { $group: { _id: '$supplier.partyId', n: { $sum: 1 }, last: { $max: '$at' } } }]),
    supplyNames(),
  ]);
  const prof = new Map(profiles.map((p) => [String(p.partyId), p]));
  const stats = new Map(quoteStats.map((s) => [String(s._id), s]));
  return {
    items: rows.map((p) => {
      const pr = prof.get(String(p._id));
      return {
        _id: String(p._id),
        legalNameAr: p.legalNameAr,
        crNumber: p.crNumber ?? null,
        vatRegistered: !!p.vatNumber,
        status: p.status,
        supplies: (pr?.supplies ?? []).map((c) => ({ code: c, nameAr: names.get(c) ?? c })),
        contactsCount: pr?.contacts?.length ?? 0,
        quotesCount: stats.get(String(p._id))?.n ?? 0,
        lastQuoteAt: stats.get(String(p._id))?.last ?? null,
      };
    }),
    total,
    page: q.page,
    limit: q.limit,
  };
}

export async function getSupplier(req: AuthedRequest, partyId: string) {
  const r = await reach(req);
  if (!r.reads) throw forbidden();
  if (!OID.test(partyId)) throw notFound();
  const p = await Party.findOne({ _id: partyId, deletedAt: null, roles: 'supplier' }).lean();
  if (!p) throw notFound();
  const [profile, names] = await Promise.all([PrcSupplierProfile.findOne({ partyId }).lean(), supplyNames()]);
  // Quotes of this supplier on any file: entered under the party, or proposed and resolved to it since.
  const named = await PrcQuote.find({ $or: [{ 'supplier.partyId': p._id }, { 'supplier.partyId': null }] })
    .sort({ at: -1 })
    .limit(500)
    .lean();
  const resolved = await resolveSuppliers(named.map((q) => q.supplier ?? {}));
  const mine = named.filter((_, i) => resolved[i] === partyId).slice(0, 100);
  // An empty `$or` is refused by MongoDB: a supplier with no quote has no file to read.
  const files = mine.length
    ? await PrcCase.find({ $or: mine.map((q) => ({ sourceType: q.sourceType, sourceId: q.sourceId })) })
        .select('sourceType sourceId number title recommendation.quoteId')
        .lean()
    : [];
  const fileOf = new Map(files.map((c) => [`${c.sourceType}:${c.sourceId}`, c]));
  // Identity only — never the bank block (plan §5.3 rule 7), whatever the caller's roles.
  const identity = partyView(p as never, false);
  return {
    party: { _id: identity._id, legalNameAr: identity.legalNameAr, legalNameEn: identity.legalNameEn, crNumber: identity.crNumber, vatNumber: identity.vatNumber, nationalAddress: identity.nationalAddress, status: identity.status },
    profile: {
      supplies: (profile?.supplies ?? []).map((c) => ({ code: c, nameAr: names.get(c) ?? c })),
      contacts: profile?.contacts ?? [],
      deliveryNotes: profile?.deliveryNotes ?? '',
      paymentNotes: profile?.paymentNotes ?? '',
      updatedAt: (profile as unknown as { updatedAt?: Date } | null)?.updatedAt ?? null,
    },
    quotes: mine.map((q) => {
      const c = fileOf.get(`${q.sourceType}:${q.sourceId}`);
      return {
        _id: String(q._id),
        sourceType: q.sourceType,
        sourceId: String(q.sourceId),
        number: c?.number ?? '',
        title: c?.title ?? '',
        totalHalalas: q.totalHalalas ?? null,
        deliveryDays: q.deliveryDays ?? null,
        validUntil: q.validUntil ?? null,
        recommended: !!c?.recommendation?.quoteId && String(c.recommendation.quoteId) === String(q._id),
        at: q.at,
      };
    }),
    // Computed facts (Q16): no score, ranking or block — quotes, then orders, deliveries and returns (P4), and the ratings.
    ...(await (async () => {
      const x = await supplierFacts(p._id);
      return { facts: { quotes: mine.length, recommended: mine.filter((q) => files.some((c) => String(c.recommendation?.quoteId ?? '') === String(q._id))).length, ...x.facts }, evaluations: x.evaluations };
    })()),
    can: { editProfile: r.staff },
  };
}

export async function updateProfile(req: AuthedRequest, partyId: string, input: PrcSupplierProfileInput) {
  const r = await prcReach(req);
  if (!r.staff) throw forbidden('ملف المورد في المشتريات يعدّله قسم المشتريات');
  if (!OID.test(partyId)) throw notFound();
  const p = await Party.findOne({ _id: partyId, deletedAt: null, roles: 'supplier' }).select('_id').lean();
  if (!p) throw notFound();
  if (input.supplies?.length) {
    const codes = new Set((await supplyNames()).keys());
    const bad = input.supplies.find((c) => !codes.has(c));
    if (bad) throw badRequest('نوع غير موجود في أنواع طلبات الشراء', [{ path: 'supplies', message: bad }]);
  }
  const before = await PrcSupplierProfile.findOne({ partyId }).lean();
  const set = { ...input, updatedByUserId: req.auth.user._id };
  await withTransaction(async (session) => {
    await PrcSupplierProfile.updateOne({ partyId }, { $set: set }, { upsert: true, session });
    await recordAudit(actorFrom(req), { action: before ? 'update' : 'create', resource: 'procurement.suppliers', resourceId: partyId, before, after: set }, session);
  });
  return getSupplier(req, partyId);
}

/** Supplier parties for a picker (quote, RFQ): active suppliers only. */
export async function searchSupplierParties(req: AuthedRequest, q: string) {
  const r = await reach(req);
  if (!r.reads) throw forbidden();
  const filter: Record<string, unknown> = { deletedAt: null, roles: 'supplier', status: 'active' };
  if (q.trim()) filter.$or = [{ legalNameAr: arabicSearchRegex(q) }, { normalizedName: arabicSearchRegex(q) }, { crNumber: q.trim() }, { vatNumber: q.trim() }];
  const rows = await Party.find(filter).select('legalNameAr crNumber').sort({ legalNameAr: 1 }).limit(20).lean();
  return { items: rows.map((p) => ({ _id: String(p._id), legalNameAr: p.legalNameAr, crNumber: p.crNumber ?? null })) };
}

// ---- «طلب إضافة مورد» (Q8) ----------------------------------------------------------------------------------
function requestView(x: Record<string, unknown> & { _id: unknown }, partyName?: string) {
  const d = (x.decision ?? {}) as { byName?: string; at?: Date; partyId?: unknown; reason?: string };
  const state = x.state as PrcSupplierRequestState;
  return {
    _id: String(x._id),
    name: x.name as string,
    crNumber: (x.crNumber as string) ?? null,
    vatNumber: (x.vatNumber as string) ?? null,
    nationalAddress: (x.nationalAddress as string) ?? '',
    contact: x.contact ?? null,
    supplies: (x.supplies as string[]) ?? [],
    attachmentIds: ((x.attachmentIds as unknown[]) ?? []).map(String),
    notes: (x.notes as string) ?? '',
    state,
    stateAr: PRC_SUPPLIER_REQUEST_STATE_AR[state],
    requestedByName: (x.requestedByName as string) ?? '',
    createdAt: x.createdAt as Date,
    decision: d.at ? { byName: d.byName ?? '', at: d.at, partyId: d.partyId ? String(d.partyId) : null, partyName: partyName ?? '', reason: d.reason ?? '' } : null,
  };
}

export async function listSupplierRequests(req: AuthedRequest, state?: PrcSupplierRequestState) {
  const r = await reach(req);
  if (!r.reads) throw forbidden('طلبات إضافة الموردين لقسم المشتريات والمالية');
  const rows = await PrcSupplierRequest.find(state ? { state } : {})
    .sort({ createdAt: -1 })
    .limit(200)
    .lean();
  const parties = new Map((await Party.find({ _id: { $in: rows.map((x) => x.decision?.partyId).filter(Boolean) } }).select('legalNameAr').lean()).map((p) => [String(p._id), p.legalNameAr]));
  return {
    items: rows.map((x) => requestView(x as never, x.decision?.partyId ? parties.get(String(x.decision.partyId)) : undefined)),
    can: { create: r.staff, decide: r.finance },
  };
}

export async function canAccessSupplierRequest(req: AuthedRequest): Promise<boolean> {
  return (await reach(req)).reads;
}

async function financeDeciders(): Promise<string[]> {
  const users = await User.find({ status: 'active', deletedAt: null, 'roles.role': { $in: ['finance_staff', 'finance_manager'] } })
    .select('_id')
    .lean();
  return users.map((u) => String(u._id));
}

export async function createSupplierRequest(req: AuthedRequest, input: PrcSupplierRequestInput) {
  const r = await prcReach(req);
  if (!r.staff) throw forbidden('يطلب إضافة المورد قسم المشتريات');
  const or = [...(input.crNumber ? [{ crNumber: input.crNumber }] : []), ...(input.vatNumber ? [{ vatNumber: input.vatNumber }] : [])];
  if (or.length) {
    const p = await Party.findOne({ deletedAt: null, $or: or }).select('legalNameAr roles').lean();
    if (p) throw conflict(`المورد مسجل في سجل الأطراف باسم «${p.legalNameAr}»`, { kind: 'party_exists', partyId: String(p._id), details: [{ path: input.crNumber ? 'crNumber' : 'vatNumber', message: 'مسجل' }] });
  }
  const normalizedName = normalizeArabic(input.name);
  if (await PrcSupplierRequest.exists({ normalizedName, state: 'pending' })) throw conflict('يوجد طلب إضافة لهذا المورد بانتظار المالية');
  const doc = await withTransaction(async (session) => {
    const [x] = await PrcSupplierRequest.create([{ ...input, normalizedName, requestedByUserId: req.auth.user._id, requestedByName: req.auth.user.displayNameAr }], { session });
    if (input.attachmentIds?.length) await claimAttachments(input.attachmentIds, SUPPLIER_REQUEST_OWNER, String(x._id), req.auth.user._id, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'procurement.supplier_requests', resourceId: String(x._id), after: x.toObject() }, session);
    return x;
  });
  await notify({ userIds: await financeDeciders(), type: 'procurement.supplier.requested', bodyAr: input.name, link: '/procurement/supplier-requests', data: { supplierRequestId: String(doc._id) } });
  return requestView(doc.toObject() as never);
}

/** Finance's answer: «أُضيف إلى السجل» with the party it added (or found), or «مرفوض» with a reason. */
export async function decideSupplierRequest(req: AuthedRequest, id: string, input: PrcSupplierRequestDecision) {
  if (!(await mayEditParties(req))) throw forbidden('تضيف المالية الموردين إلى سجل الأطراف');
  if (!OID.test(id)) throw notFound();
  const x = await PrcSupplierRequest.findById(id).lean();
  if (!x) throw notFound();
  if (x.state !== 'pending') throw badRequest('تم البت في الطلب');
  let partyName = '';
  if (input.decision === 'added') {
    const p = await Party.findOne({ _id: input.partyId, deletedAt: null }).select('legalNameAr roles status').lean();
    if (!p || !(p.roles ?? []).includes('supplier')) throw badRequest('الجهة ليست مورداً في سجل الأطراف', [{ path: 'partyId', message: 'أضف المورد في سجل الأطراف بدور «مورد» ثم اختره' }]);
    partyName = p.legalNameAr;
  }
  const decision = { byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date(), ...(input.decision === 'added' ? { partyId: input.partyId } : { reason: input.reason }) };
  await withTransaction(async (session) => {
    const upd = await PrcSupplierRequest.updateOne({ _id: x._id, state: 'pending' }, { $set: { state: input.decision, decision } }, { session });
    if (upd.modifiedCount !== 1) throw conflict('تغيّر الطلب أثناء العمل، حدّث الصفحة');
    await recordAudit(actorFrom(req), { action: input.decision === 'added' ? 'approve' : 'reject', resource: 'procurement.supplier_requests', resourceId: id, before: { state: x.state }, after: { state: input.decision, decision } }, session);
  });
  const to = [...new Set([String(x.requestedByUserId), ...(await procurementUserIds(true))])].filter((u) => u !== String(req.auth.user._id));
  await notify({ userIds: to, type: 'procurement.supplier.decided', bodyAr: `${x.name} — ${input.decision === 'added' ? `أُضيف إلى السجل: ${partyName}` : `مرفوض: ${input.reason}`}`, link: '/procurement/supplier-requests', data: { supplierRequestId: id } });
  return requestView({ ...x, state: input.decision, decision } as never, partyName);
}
