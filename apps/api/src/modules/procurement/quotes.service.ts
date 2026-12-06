import { Types, type ClientSession } from 'mongoose';
import {
  PRC_SEND_CHANNEL_AR,
  normalizeArabic,
  type PrcQuoteInput,
  type PrcQuoteRule,
  type PrcRecommendInput,
  type PrcRfqInput,
  type PrcRfqSendInput,
  type PrcSourceType,
  type PrcSupplierRef,
} from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { actorFrom } from '../../core/http/context';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { claimAttachments } from '../../core/files/service';
import { getSetting } from '../../core/settings/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { Party } from '../../core/parties/model';
import { withTransaction } from '../../db';
import { activeCostCentres } from '../finance/lists.service';
import { OID, logPrcEvent, prcReach, type PrcReach } from './access';
import { upsertRows } from './cases.service';
import { PrcCase } from './model';
import type { PrcLegacyQuote, PrcSourceDetail } from './ports';
import { PrcQuote, PrcRfq, type PrcQuoteDoc } from './quotes.model';
import { partyNames, resolveSuppliers } from './resolve';
import { activeQuotes } from './share';
import { portOf } from './sources';

/**
 * «صفحة عروض الأسعار والموردين» on one file [PRC §3, §10.2; docs/PRC_PLAN.md §3.3, §3.4, §7.1; DECISIONS §31 Q5, Q7,
 * Q8, Q10, Q23]. Procurement requests quotations, enters each supplier quote (append-only — a correction is a new row
 * naming the one it replaces), compares them and recommends one. Quotes taken over from the Marketing ticket and the
 * Sales request are adopted once, as they were; the sources keep read copies written through their ports.
 */
export const PRC_RULE_UNSET_AR = 'قاعدة عدد العروض غير محددة';

// ---- The file and who may work on it ----------------------------------------------------------------------
export interface PrcFile {
  r: PrcReach;
  type: PrcSourceType;
  id: string;
  detail: PrcSourceDetail;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  file: any;
  /** The caller raised, prepared or sent the source: no Procurement step (plan §5.3 rule 1). */
  own: boolean;
}
const TYPES: readonly string[] = ['prc_request', 'sales_request', 'mkt_ticket'];
export async function loadFile(req: AuthedRequest, sourceType: string, sourceId: string): Promise<PrcFile> {
  if (!TYPES.includes(sourceType) || !OID.test(sourceId)) throw notFound();
  const type = sourceType as PrcSourceType;
  const r = await prcReach(req);
  if (!r.reader) throw forbidden('عروض الأسعار لقسم المشتريات والإدارة التنفيذية');
  // The source decides whether the caller may open its record (404 otherwise).
  const detail = await portOf(type).detail(req, sourceId);
  await upsertRows([detail.row]);
  const file = await PrcCase.findOne({ sourceType: type, sourceId }).lean();
  if (!file) throw notFound();
  return { r, type, id: sourceId, detail, file, own: detail.row.requesterUserIds.includes(r.userId) };
}
/** Quotes are gathered while Procurement holds the file: under review, or returned by Finance to Procurement. */
export function quotesOpen(f: Pick<PrcFile, 'detail' | 'type'>): boolean {
  const phase = f.detail.row.phase;
  return phase === 'review' || (phase === 'needs_info' && f.detail.extra.returnedByFinance === true);
}
function assertWorker(f: PrcFile) {
  if (!f.r.staff) throw forbidden('عروض الأسعار يضيفها قسم المشتريات فقط');
  if (f.own) throw forbidden('لا يتولى موظف المشتريات طلباً رفعه أو أرسله');
}
function assertOpen(f: PrcFile) {
  if (!quotesOpen(f)) throw badRequest('تُجمع عروض الأسعار والطلب لدى المشتريات «قيد المراجعة» أو أعادته المالية إليها');
}

// ---- Suppliers: a party, or a proposed name until Finance adds it (Q8) -------------------------------------
export interface SupplierCell {
  partyId: Types.ObjectId | null;
  proposedName?: string;
  normalizedName?: string;
  crNumber?: string;
  vatNumber?: string;
  name: string;
}
/** Check a reference typed on a form: a party must be an active supplier; numbers that match a party resolve to it. */
export async function supplierCell(ref: PrcSupplierRef, path = 'supplier'): Promise<SupplierCell> {
  if ('partyId' in ref) {
    const p = await Party.findOne({ _id: ref.partyId, deletedAt: null }).select('legalNameAr roles status').lean();
    if (!p || !(p.roles ?? []).includes('supplier')) throw badRequest('المورد غير موجود في سجل الموردين', [{ path, message: 'اختر مورداً من السجل أو اكتب اسم مورد مقترح' }]);
    if (p.status !== 'active') throw badRequest('المورد غير نشط في سجل الأطراف', [{ path, message: 'المورد «غير نشطة» — تواصل مع المالية' }]);
    return { partyId: p._id as Types.ObjectId, name: p.legalNameAr };
  }
  const { name, crNumber, vatNumber } = ref.proposed;
  const or = [...(crNumber ? [{ crNumber }] : []), ...(vatNumber ? [{ vatNumber }] : [])];
  if (or.length) {
    const p = await Party.findOne({ deletedAt: null, $or: or }).select('legalNameAr roles status').lean();
    if (p && (p.roles ?? []).includes('supplier') && p.status === 'active') return { partyId: p._id as Types.ObjectId, name: p.legalNameAr };
  }
  return { partyId: null, proposedName: name.trim(), normalizedName: normalizeArabic(name), crNumber, vatNumber, name: name.trim() };
}

// ---- Adoption of the quotes the sources already hold (Q23) --------------------------------------------------
/**
 * Take over, once, the quotes a source recorded before this module: Marketing's ticket quotes keep their own `_id` and
 * amount; a Sales quote file becomes a quote with no amount. Idempotent — the adopted key is unique.
 */
export async function adoptLegacyQuotes(type: PrcSourceType, sourceId: string): Promise<number> {
  const port = portOf(type);
  if (!port.legacyQuotes) return 0;
  const legacy: PrcLegacyQuote[] = await port.legacyQuotes(sourceId);
  if (!legacy.length) return 0;
  const known = new Set(
    (await PrcQuote.find({ sourceType: type, sourceId, $or: [{ 'adopted.key': { $in: legacy.map((q) => q.key) } }, { _id: { $in: legacy.filter((q) => q._id).map((q) => q._id) } }] }).select('adopted.key').lean()).map(
      (q) => q.adopted?.key ?? '',
    ),
  );
  const ids = new Set((await PrcQuote.find({ _id: { $in: legacy.filter((q) => q._id).map((q) => q._id) } }).select('_id').lean()).map((q) => String(q._id)));
  let n = 0;
  for (const q of legacy) {
    if (known.has(q.key) || (q._id && ids.has(String(q._id)))) continue;
    const cell = q.partyId ? { partyId: new Types.ObjectId(q.partyId) } : { partyId: null, proposedName: q.supplierName, normalizedName: normalizeArabic(q.supplierName || '') };
    try {
      await PrcQuote.create({
        ...(q._id ? { _id: q._id } : {}),
        sourceType: type,
        sourceId,
        supplier: cell,
        supplierName: q.supplierName || 'مورد غير مسمى',
        totalHalalas: q.totalHalalas,
        deliveryDays: q.deliveryDays ?? null,
        attachmentId: q.attachmentId,
        notes: q.notes ?? '',
        adopted: { from: type === 'mkt_ticket' ? 'mkt_ticket' : 'sales_request', key: q.key, at: new Date() },
        noAmount: q.totalHalalas === null,
        addedByUserId: q.addedByUserId ?? null,
        addedByName: q.addedByName ?? '',
        at: q.at ?? new Date(),
      });
      n++;
    } catch (err) {
      // Two readers adopting at once: the unique key keeps one.
      if ((err as { code?: number }).code !== 11000) throw err;
    }
  }
  if (n) await logPrcEvent(null, { sourceType: type, sourceId, type: 'quotes_adopted', note: String(n) });
  return n;
}

// ---- The quotes rule (Q5) ------------------------------------------------------------------------------------
export interface QuoteRuleAnswer {
  /** The owner gave rows (or a direct-purchase ceiling). */
  set: boolean;
  /** Minimum number of quotes for this total; null while the rule is unset (one quote is enough). */
  minQuotes: number | null;
  labelAr: string;
}
export async function quoteRuleFor(totalHalalas: number | null): Promise<QuoteRuleAnswer> {
  const [rows, ceiling] = await Promise.all([getSetting('procurement.quoteRules') as Promise<PrcQuoteRule[]>, getSetting('procurement.directPurchaseCeilingHalalas') as Promise<number | null>]);
  if (!rows.length && ceiling == null) return { set: false, minQuotes: null, labelAr: PRC_RULE_UNSET_AR };
  if (totalHalalas == null) return { set: true, minQuotes: null, labelAr: 'تُحدَّد القاعدة من قيمة العرض الموصى به' };
  // Under the direct-purchase ceiling no comparison is asked for (Q6): one quote.
  if (ceiling != null && totalHalalas <= ceiling) return { set: true, minQuotes: 1, labelAr: 'شراء مباشر: عرض واحد يكفي' };
  const row = [...rows].sort((a, b) => b.fromHalalas - a.fromHalalas).find((x) => totalHalalas >= x.fromHalalas);
  if (!row) return { set: true, minQuotes: 1, labelAr: 'عرض واحد يكفي لهذه القيمة' };
  return { set: true, minQuotes: row.minQuotes, labelAr: `${row.minQuotes} عروض على الأقل لهذه القيمة` };
}

// ---- Reading the quotes of a file ---------------------------------------------------------------------------
type Quote = PrcQuoteDoc & { _id: Types.ObjectId };
export async function quotesOf(type: PrcSourceType, sourceId: string): Promise<Quote[]> {
  return (await PrcQuote.find({ sourceType: type, sourceId }).sort({ at: 1, _id: 1 }).lean()) as unknown as Quote[];
}
/** Distinct suppliers among the active quotes that carry an amount — what the rule counts. */
export function countForRule(quotes: Quote[], resolved: Map<string, string | null>): number {
  const keys = new Set(
    activeQuotes(quotes)
      .filter((q) => typeof q.totalHalalas === 'number')
      .map((q) => resolved.get(String(q._id)) ?? `n:${q.supplier?.normalizedName ?? q.supplierName}`),
  );
  return keys.size;
}

export async function quoteViews(quotes: Quote[], opts: { recommendedId?: string | null; approvedId?: string | null } = {}) {
  const resolvedList = await resolveSuppliers(quotes.map((q) => q.supplier ?? {}));
  const resolved = new Map(quotes.map((q, i) => [String(q._id), resolvedList[i]]));
  const names = await partyNames(resolvedList);
  const active = new Set(activeQuotes(quotes).map((q) => String(q._id)));
  const replacedBy = new Map(quotes.filter((q) => q.supersedesId).map((q) => [String(q.supersedesId), String(q._id)]));
  const priced = quotes.filter((q) => active.has(String(q._id)) && typeof q.totalHalalas === 'number');
  const lowest = priced.length ? Math.min(...priced.map((q) => q.totalHalalas as number)) : null;
  const timed = priced.filter((q) => typeof q.deliveryDays === 'number');
  const fastest = timed.length ? Math.min(...timed.map((q) => q.deliveryDays as number)) : null;
  const today = riyadhDate(new Date());
  const items = quotes.map((q) => {
    const id = String(q._id);
    const partyId = resolved.get(id) ?? null;
    return {
      _id: id,
      supplierName: (partyId && names.get(partyId)) || q.supplierName,
      partyId,
      proposed: !partyId,
      proposedName: q.supplier?.proposedName ?? null,
      contact: q.contact ?? null,
      lines: q.lines ?? [],
      netHalalas: q.netHalalas ?? null,
      vatRateBp: q.vatRateBp ?? null,
      vatHalalas: q.vatHalalas ?? null,
      totalHalalas: q.totalHalalas ?? null,
      deliveryDays: q.deliveryDays ?? null,
      validUntil: q.validUntil ?? null,
      expired: !!q.validUntil && q.validUntil < today,
      attachmentId: String(q.attachmentId),
      attachmentIds: (q.attachmentIds ?? []).map(String),
      notes: q.notes ?? '',
      rfqId: q.rfqId ? String(q.rfqId) : null,
      supersedesId: q.supersedesId ? String(q.supersedesId) : null,
      replacedById: replacedBy.get(id) ?? null,
      active: active.has(id),
      adopted: q.adopted?.from ? { from: q.adopted.from, at: q.adopted.at ?? null } : null,
      noAmount: !!q.noAmount || q.totalHalalas == null,
      lowest: active.has(id) && lowest !== null && q.totalHalalas === lowest,
      fastest: active.has(id) && fastest !== null && q.deliveryDays === fastest,
      recommended: !!opts.recommendedId && opts.recommendedId === id,
      approved: !!opts.approvedId && opts.approvedId === id,
      addedByName: q.addedByName ?? '',
      at: q.at,
    };
  });
  return { items, resolved, count: countForRule(quotes, resolved) };
}
export type QuoteView = Awaited<ReturnType<typeof quoteViews>>['items'][number];

async function rfqViews(type: PrcSourceType, sourceId: string, number: string) {
  const rows = await PrcRfq.find({ sourceType: type, sourceId }).sort({ seq: 1 }).lean();
  const resolved = await resolveSuppliers(rows.flatMap((x) => x.suppliers ?? []));
  const names = await partyNames(resolved);
  let i = 0;
  return rows.map((x) => ({
    _id: String(x._id),
    label: `${number}/${x.seq}`,
    seq: x.seq,
    specification: x.specification,
    replyBy: x.replyBy ?? null,
    attachmentIds: (x.attachmentIds ?? []).map(String),
    createdByName: x.createdByName ?? '',
    createdAt: (x as unknown as { createdAt: Date }).createdAt,
    suppliers: (x.suppliers ?? []).map((s) => {
      const partyId = resolved[i++];
      return { name: (partyId && names.get(partyId)) || s.name || s.proposedName || '', partyId, proposed: !partyId };
    }),
    sends: (x.sends ?? []).map((s) => ({ at: s.at, byName: s.byName ?? '', suppliers: s.suppliers ?? [], channel: s.channel, channelAr: PRC_SEND_CHANNEL_AR[s.channel as keyof typeof PRC_SEND_CHANNEL_AR] ?? s.channel, to: s.to ?? '', note: s.note ?? '' })),
  }));
}

/** The quotes tab of a file: the RFQs, the comparison side by side, the rule and the recommendation. */
export async function getQuotes(req: AuthedRequest, sourceType: string, sourceId: string) {
  let f = await loadFile(req, sourceType, sourceId);
  if (await adoptLegacyQuotes(f.type, sourceId)) f = await loadFile(req, sourceType, sourceId);
  return quotesTab(f);
}
export async function quotesTab(f: PrcFile) {
  const quotes = await quotesOf(f.type, f.id);
  const rec = f.file.recommendation?.quoteId ? String(f.file.recommendation.quoteId) : null;
  const approvedId = (f.detail.extra.approvedQuoteId as string | null | undefined) ?? null;
  const views = await quoteViews(quotes, { recommendedId: rec, approvedId });
  const recQuote = views.items.find((q) => q._id === rec) ?? null;
  const rule = await quoteRuleFor(recQuote?.totalHalalas ?? null);
  const open = quotesOpen(f);
  const worker = f.r.staff && !f.own;
  const centres = f.file.recommendation?.costCentreId ?? f.file.costCentreId ?? null;
  return {
    sourceType: f.type,
    sourceId: f.id,
    number: f.detail.row.number,
    quotes: views.items,
    rfqs: await rfqViews(f.type, f.id, f.detail.row.number),
    rule: { ...rule, count: views.count, short: rule.minQuotes !== null && views.count < rule.minQuotes },
    recommendation: f.file.recommendation?.quoteId
      ? {
          quoteId: String(f.file.recommendation.quoteId),
          supplierName: recQuote?.supplierName ?? '',
          totalHalalas: recQuote?.totalHalalas ?? null,
          proposed: recQuote?.proposed ?? false,
          reason: f.file.recommendation.reason ?? '',
          justification: f.file.recommendation.justification ?? '',
          byName: f.file.recommendation.byName ?? '',
          at: f.file.recommendation.at ?? null,
        }
      : null,
    costCentreId: centres ? String(centres) : null,
    costCentres: f.r.reader ? await activeCostCentres() : [],
    can: { add: worker && open, recommend: worker && open, rfq: worker && open },
  };
}

// ---- Writing -----------------------------------------------------------------------------------------------
async function sameFileQuote(f: PrcFile, id: string | undefined, path: string, session?: ClientSession) {
  if (!id) return null;
  const q = await PrcQuote.findOne({ _id: id, sourceType: f.type, sourceId: f.id }).session(session ?? null).lean();
  if (!q) throw badRequest('عرض السعر ليس من هذا الطلب', [{ path, message: 'اختر عرضاً من عروض الطلب' }]);
  return q as unknown as Quote;
}

/** «إضافة عرض سعر» [PRC §3]: Procurement only, while it holds the file; append-only. */
export async function addQuote(req: AuthedRequest, sourceType: string, sourceId: string, input: PrcQuoteInput) {
  const f = await loadFile(req, sourceType, sourceId);
  assertWorker(f);
  assertOpen(f);
  await adoptLegacyQuotes(f.type, f.id);
  const cell = await supplierCell(input.supplier);
  if (input.rfqId && !(await PrcRfq.exists({ _id: input.rfqId, sourceType: f.type, sourceId: f.id }))) throw badRequest('طلب عروض الأسعار ليس من هذا الطلب', [{ path: 'rfqId', message: 'اختر من طلبات العروض' }]);
  if (input.validUntil && input.validUntil < riyadhDate(new Date())) throw badRequest('صلاحية العرض منتهية', [{ path: 'validUntil', message: 'تاريخ الصلاحية مضى' }]);
  const port = portOf(f.type);
  const _id = new Types.ObjectId();
  await withTransaction(async (session) => {
    if (input.supersedesId) {
      await sameFileQuote(f, input.supersedesId, 'supersedesId', session);
      if (await PrcQuote.exists({ supersedesId: input.supersedesId }).session(session ?? null)) throw conflict('هذا العرض صُحّح من قبل؛ صحّح آخر نسخة منه');
    }
    const files = [input.attachmentId, ...(input.attachmentIds ?? [])];
    await claimAttachments(files, port.attachmentOwnerType, f.id, req.auth.user._id, session);
    const doc = {
      _id,
      sourceType: f.type,
      sourceId: f.id,
      rfqId: input.rfqId ?? null,
      supplier: { partyId: cell.partyId, proposedName: cell.proposedName, normalizedName: cell.normalizedName, crNumber: cell.crNumber, vatNumber: cell.vatNumber },
      supplierName: cell.name,
      contact: input.contact,
      lines: input.lines,
      netHalalas: input.netHalalas,
      vatRateBp: input.vatRateBp,
      vatHalalas: input.vatHalalas,
      totalHalalas: input.totalHalalas,
      deliveryDays: input.deliveryDays ?? null,
      validUntil: input.validUntil ?? null,
      attachmentId: input.attachmentId,
      attachmentIds: input.attachmentIds ?? [],
      notes: input.notes ?? '',
      supersedesId: input.supersedesId ?? null,
      addedByUserId: req.auth.user._id,
      addedByName: req.auth.user.displayNameAr,
      at: new Date(),
    };
    await PrcQuote.create([doc], { session });
    // The source keeps its read copy (Marketing's ticket lists its quotes on its own page and for Finance).
    if (port.quoteAdded) await port.quoteAdded(req, f.id, { _id: String(_id), supplierName: cell.name, partyId: cell.partyId ? String(cell.partyId) : null, totalHalalas: input.totalHalalas, deliveryDays: input.deliveryDays ?? null, attachmentId: input.attachmentId, notes: input.notes ?? '', supersedesId: input.supersedesId ?? null }, session);
    await logPrcEvent(req, { sourceType: f.type, sourceId: f.id, type: input.supersedesId ? 'quote_corrected' : 'quote_added', note: `${cell.name} — ${(input.totalHalalas / 100).toFixed(2)}` }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'procurement.quotes', resourceId: String(_id), after: doc }, session);
  });
  return quotesTab(await loadFile(req, sourceType, sourceId));
}

/**
 * «تحديد العرض الأنسب» [PRC §3 المهام]: the recommendation, with the quotes rule (Q5). Fewer quotes than the rule asks
 * needs «مبرر الاستثناء», which Finance sees. The cost centre is picked from Finance's list (Finance may change it).
 */
export async function recommend(req: AuthedRequest, sourceType: string, sourceId: string, input: PrcRecommendInput) {
  const f = await loadFile(req, sourceType, sourceId);
  assertWorker(f);
  assertOpen(f);
  const quotes = await quotesOf(f.type, f.id);
  const q = quotes.find((x) => String(x._id) === input.quoteId);
  if (!q) throw badRequest('عرض السعر ليس من هذا الطلب', [{ path: 'quoteId', message: 'اختر عرضاً من عروض الطلب' }]);
  if (!activeQuotes(quotes).some((x) => String(x._id) === input.quoteId)) throw badRequest('هذا العرض صُحّح بعرض أحدث', [{ path: 'quoteId', message: 'اختر النسخة الأحدث' }]);
  if (typeof q.totalHalalas !== 'number') throw badRequest('العرض بلا قيمة؛ سجّل العرض بقيمته أولاً', [{ path: 'quoteId', message: 'عرض مُسجَّل قبل وحدة المشتريات — بلا قيمة' }]);
  if (q.validUntil && q.validUntil < riyadhDate(new Date())) throw badRequest('صلاحية العرض منتهية', [{ path: 'quoteId', message: 'اطلب من المورد تمديد العرض أو اختر عرضاً آخر' }]);
  const views = await quoteViews(quotes);
  const rule = await quoteRuleFor(q.totalHalalas);
  const short = rule.minQuotes !== null && views.count < rule.minQuotes;
  if (short && !input.justification?.trim())
    throw badRequest(`عدد العروض ${views.count} أقل مما تطلبه القاعدة (${rule.minQuotes})؛ اكتب مبرر الاستثناء`, [{ path: 'justification', message: 'مبرر الاستثناء مطلوب' }]);
  if (input.costCentreId && !(await activeCostCentres()).some((c) => c._id === input.costCentreId)) throw badRequest('مركز التكلفة غير موجود', [{ path: 'costCentreId', message: 'اختر من قائمة المالية' }]);
  const recommendation = {
    quoteId: q._id,
    reason: input.reason.trim(),
    justification: short ? input.justification!.trim() : (input.justification?.trim() ?? ''),
    minQuotes: rule.minQuotes,
    quotesCount: views.count,
    costCentreId: input.costCentreId ?? null,
    byUserId: req.auth.user._id,
    byName: req.auth.user.displayNameAr,
    at: new Date(),
  };
  await withTransaction(async (session) => {
    const upd = await PrcCase.updateOne({ _id: f.file._id, updatedAt: f.file.updatedAt }, { $set: { recommendation, costCentreId: input.costCentreId ?? f.file.costCentreId ?? null } }, { session });
    if (upd.modifiedCount !== 1) throw conflict('تغيّر الملف أثناء العمل، حدّث الصفحة');
    await logPrcEvent(req, { sourceType: f.type, sourceId: f.id, type: 'recommended', to: q.supplierName, note: [input.reason.trim(), short ? `مبرر الاستثناء: ${input.justification!.trim()}` : ''].filter(Boolean).join(' — ') }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'procurement.cases', resourceId: String(f.file._id), before: { recommendation: f.file.recommendation ?? null }, after: { recommendation } }, session);
  });
  return quotesTab(await loadFile(req, sourceType, sourceId));
}

// ---- RFQs (Q10) ----------------------------------------------------------------------------------------------
export async function createRfq(req: AuthedRequest, sourceType: string, sourceId: string, input: PrcRfqInput) {
  const f = await loadFile(req, sourceType, sourceId);
  assertWorker(f);
  assertOpen(f);
  const suppliers: { name: string; partyId: Types.ObjectId | null; proposedName?: string; normalizedName?: string; crNumber?: string; vatNumber?: string }[] = [];
  for (const [i, s] of input.suppliers.entries()) {
    const c = await supplierCell(s, `suppliers.${i}`);
    suppliers.push({ name: c.name, partyId: c.partyId, proposedName: c.proposedName, normalizedName: c.normalizedName, crNumber: c.crNumber, vatNumber: c.vatNumber });
  }
  const port = portOf(f.type);
  await withTransaction(async (session) => {
    const last = await PrcRfq.findOne({ sourceType: f.type, sourceId: f.id }).sort({ seq: -1 }).select('seq').session(session ?? null).lean();
    if (input.attachmentIds?.length) await claimAttachments(input.attachmentIds, port.attachmentOwnerType, f.id, req.auth.user._id, session);
    const [doc] = await PrcRfq.create(
      [{ sourceType: f.type, sourceId: f.id, seq: (last?.seq ?? 0) + 1, suppliers, specification: input.specification, replyBy: input.replyBy ?? null, attachmentIds: input.attachmentIds ?? [], createdByUserId: req.auth.user._id, createdByName: req.auth.user.displayNameAr }],
      { session },
    );
    await logPrcEvent(req, { sourceType: f.type, sourceId: f.id, type: 'rfq_created', to: `${f.detail.row.number}/${doc.seq}`, note: suppliers.map((s) => s.name).join('، ') }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'procurement.rfqs', resourceId: String(doc._id), after: doc.toObject() }, session);
  });
  return quotesTab(await loadFile(req, sourceType, sourceId));
}

/** «أُرسلت خارج النظام»: the RFQ went from the employee's own mail or phone; each send is a row of its log. */
export async function recordRfqSend(req: AuthedRequest, sourceType: string, sourceId: string, rfqId: string, input: PrcRfqSendInput) {
  const f = await loadFile(req, sourceType, sourceId);
  assertWorker(f);
  if (!OID.test(rfqId)) throw notFound();
  const rfq = await PrcRfq.findOne({ _id: rfqId, sourceType: f.type, sourceId: f.id }).lean();
  if (!rfq) throw notFound();
  const bad = input.suppliers.find((i) => i >= (rfq.suppliers?.length ?? 0));
  if (bad !== undefined) throw badRequest('المورد ليس من المدعوين في طلب العروض', [{ path: 'suppliers', message: 'اختر من المدعوين' }]);
  const row = { at: new Date(), byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, suppliers: input.suppliers, channel: input.channel, to: input.to ?? '', note: input.note ?? '' };
  await withTransaction(async (session) => {
    await PrcRfq.updateOne({ _id: rfq._id }, { $push: { sends: row } }, { session });
    await logPrcEvent(req, { sourceType: f.type, sourceId: f.id, type: 'rfq_sent', to: `${f.detail.row.number}/${rfq.seq}`, note: [PRC_SEND_CHANNEL_AR[input.channel], input.to, input.note].filter(Boolean).join(' — ') }, session);
    await recordAudit(actorFrom(req), { action: 'send', resource: 'procurement.rfqs', resourceId: String(rfq._id), after: row }, session);
  });
  return quotesTab(await loadFile(req, sourceType, sourceId));
}
