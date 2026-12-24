import { Types, type ClientSession } from 'mongoose';
import {
  PRC_RETURN_REASON_AR,
  PRC_SEND_CHANNEL_AR,
  PRC_SUPPLY_OPEN_STATES,
  PRC_SUPPLY_STATE_AR,
  PRC_SUPPLY_VIEWS,
  arabicSearchRegex,
  type OpsOrderRef,
  type PrcOrderAmendInput,
  type PrcOrderInput,
  type PrcOrderLineInput,
  type PrcOrderNoteInput,
  type PrcOrderSendInput,
  type PrcReceiptInput,
  type PrcReturnInput,
  type PrcReturnReason,
  type PrcSourceType,
  type PrcSupplyListQuery,
  type PrcSupplyState,
  type PrcSupplyView,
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
import { riyadhDate } from '../../core/dates/businessDays';
import { escapeHtml, htmlDocument } from '../../core/templates/render';
import { User } from '../../core/auth/model';
import { Party } from '../../core/parties/model';
import { withTransaction, type Id } from '../../db';
import { opsDeskUserIds } from '../ops/people';
import { OID, logPrcEvent, prcReach, procurementUserIds, type PrcReach } from './access';
import { PrcCase } from './model';
import { PrcQuote } from './quotes.model';
import { activeQuotes } from './share';
import { Notification } from '../../core/notifications/model';
import { PrcOrder, PrcOrderVersion, PrcReceipt } from './orders.model';
import { cardOf, isOpen, round2, rowsOf, stateOf, sumsOf, today, type Doc, type Line, type Row } from './supply.share';
import { syncOne } from './cases.service';
import { loadFile } from './quotes.service';
import { portOf } from './sources';
import type { PrcSupplyHooks } from './ports';
import { refuse } from './errors';

/**
 * «أمر الشراء» and «متابعة التوريد والاستلام» [PRC §5, §10.4; docs/PRC_PLAN.md §3.5, §3.6, §7.3, §7.4, §7.7, §7.8;
 * DECISIONS §31 Q9–Q12, Q17–Q19]. The order is issued by the Procurement manager from what Finance approved, to a
 * supplier that is a party, and never for more; supply moves the source through its own workflow (the module's request,
 * Sales «بدأ التنفيذ / قيد المعالجة / تم الإنجاز», Marketing «قيد التنفيذ / قيد المعالجة / تم التسليم»). Receipts and
 * returns are append-only rows; the quantities are always summed from them.
 */

const FIN_ROLES = ['finance_staff', 'finance_manager'];
const sar = (h: number) => `${(h / 100).toLocaleString('ar-SA-u-nu-latn', { minimumFractionDigits: 2 })} ر.س`;
const orderLink = (id: unknown) => `/procurement/orders/${String(id)}`;

function hooksOf(type: PrcSourceType): PrcSupplyHooks {
  const h = portOf(type).supply;
  if (!h) throw badRequest('لا يصدر أمر شراء لهذا المصدر');
  return h;
}

async function tolerance(): Promise<number> {
  return (await getSetting('procurement.receiptTolerancePercent')) ?? 0;
}

function totalsOf(input: { lines: PrcOrderLineInput[]; vatRatePercent: number }) {
  const lines = input.lines.map((l) => ({ ...l, netHalalas: Math.round(l.quantity * l.unitPriceHalalas) }));
  const net = lines.reduce((s, l) => s + l.netHalalas, 0);
  const vat = Math.round((net * input.vatRatePercent) / 100);
  return { lines, netHalalas: net, vatHalalas: vat, totalHalalas: net + vat };
}
async function assertRegistryLines(lines: PrcOrderLineInput[], allowed: boolean) {
  const registry = lines.map((l, i) => ({ l, i })).filter((x) => x.l.registryType);
  if (!registry.length) return;
  if (!allowed) throw refuse(registry.map((x) => ({ path: `lines.${x.i}.registryType`, message: 'لا تدخل بنود هذا الطلب سجل التشغيل: حاويات بيع المبيعات تذهب للعميل' })));
  const types = await getSetting('ops.containerTypes');
  const bad = registry.filter((x) => !types.includes(x.l.registryType!));
  if (bad.length) throw refuse(bad.map((x) => ({ path: `lines.${x.i}.registryType`, message: 'نوع الحاوية غير معروف: اختر من أنواع الحاويات في إعدادات التشغيل' })));
}

// ---- Who may read and act ---------------------------------------------------------------------------------------
interface Reach {
  r: PrcReach;
  o: Doc;
  /** The caller raised, prepared or sent the source — no Procurement step on its order (plan §5.3 rule 1). */
  own: boolean;
  /** The requesting side: they follow the order and confirm receipts. */
  side: boolean;
  buyerUserId: string | null;
}
async function sideOf(r: PrcReach, o: Pick<Doc, 'sourceType' | 'sourceId' | 'departmentId'>) {
  const c = await PrcCase.findOne({ sourceType: o.sourceType, sourceId: o.sourceId }).select('requesterUserIds followerUserIds buyerUserId').lean();
  const people = [...(c?.requesterUserIds ?? []), ...(c?.followerUserIds ?? [])].map(String);
  const dept = o.departmentId ? String(o.departmentId) : '';
  const side = people.includes(r.userId) || (!!dept && (r.managed.includes(dept) || (o.sourceType === 'prc_request' && r.delegated.includes(dept))));
  return { own: (c?.requesterUserIds ?? []).map(String).includes(r.userId), side, buyerUserId: c?.buyerUserId ? String(c.buyerUserId) : null };
}
export async function reachOrder(req: AuthedRequest, id: string): Promise<Reach> {
  if (!OID.test(id)) throw notFound();
  const r = await prcReach(req);
  const o = (await PrcOrder.findById(id).lean()) as unknown as Doc | null;
  if (!o) throw notFound();
  const s = await sideOf(r, o);
  const registry = (o.lines as Line[]).some((l) => l.registryType);
  const finance = r.financeStaff || r.financeManager;
  if (!r.reader && !finance && !s.side && !(registry && (await opsDeskUserIds()).includes(r.userId))) throw notFound();
  return { r, o, ...s };
}
function assertWorker(x: Reach) {
  if (!x.r.staff) throw forbidden('متابعة التوريد والاستلام لقسم المشتريات');
  if (x.own) throw forbidden('لا يتولى موظف المشتريات طلباً رفعه أو أرسله');
}

// ---- Views ------------------------------------------------------------------------------------------------------
export async function listSupply(req: AuthedRequest, q: PrcSupplyListQuery) {
  const r = await prcReach(req);
  if (!r.reader) throw forbidden('صفحة متابعة التوريد لقسم المشتريات والإدارة التنفيذية');
  const day = today();
  const filter = (v: PrcSupplyView): Record<string, unknown> => {
    if (v === 'open') return { supplyState: { $in: PRC_SUPPLY_OPEN_STATES } };
    if (v === 'late') return { supplyState: { $in: PRC_SUPPLY_OPEN_STATES }, expectedDeliveryDate: { $lt: day } };
    if (v === 'all') return { supplyState: { $ne: 'cancelled' } };
    return { supplyState: v };
  };
  const f: Record<string, unknown> = { ...filter(q.view) };
  if (q.q?.trim()) {
    const rx = arabicSearchRegex(q.q.trim());
    f.$or = [{ number: { $regex: q.q.trim().toUpperCase() } }, { sourceNumber: { $regex: q.q.trim().toUpperCase() } }, { 'supplier.legalNameAr': rx }, { title: rx }];
  }
  const [docs, total, counts] = await Promise.all([
    PrcOrder.find(f)
      .sort({ expectedDeliveryDate: 1, issuedAt: 1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    PrcOrder.countDocuments(f),
    Promise.all(PRC_SUPPLY_VIEWS.map(async (v) => [v, await PrcOrder.countDocuments(filter(v))] as const)),
  ]);
  const ds = docs as unknown as Doc[];
  const [rows, cases] = await Promise.all([
    PrcReceipt.find({ orderId: { $in: ds.map((d) => d._id) } }).lean(),
    ds.length ? PrcCase.find({ $or: ds.map((d) => ({ sourceType: d.sourceType, sourceId: d.sourceId })) }).select('sourceType sourceId buyerUserId').lean() : [],
  ]);
  const buyers = new Map(cases.map((c) => [`${c.sourceType}:${String(c.sourceId)}`, c.buyerUserId ? String(c.buyerUserId) : '']));
  const names = new Map((await User.find({ _id: { $in: [...buyers.values()].filter(Boolean) } }).select('displayNameAr').lean()).map((u) => [String(u._id), u.displayNameAr]));
  return {
    items: ds.map((o) => cardOf(o, (rows as unknown as Row[]).filter((x) => String(x.orderId) === String(o._id)), names.get(buyers.get(`${o.sourceType}:${String(o.sourceId)}`) ?? '') ?? '')),
    total,
    page: q.page,
    limit: q.limit,
    counts: Object.fromEntries(counts),
  };
}

export async function getOrder(req: AuthedRequest, id: string) {
  const x = await reachOrder(req, id);
  const { r, o } = x;
  const [rows, versions, mayReceive] = await Promise.all([rowsOf(o._id), PrcOrderVersion.find({ orderId: o._id }).sort({ version: 1 }).lean(), getSetting('procurement.buyerMayReceive')]);
  const sums = sumsOf(o, rows);
  const hooks = hooksOf(o.sourceType as PrcSourceType);
  const open = isOpen(o.supplyState);
  const worker = r.staff && !x.own;
  const receiveBlocked = !mayReceive && x.buyerUserId === r.userId;
  const procurementLines = (o.lines as Line[]).filter((l) => !l.registryType);
  const names = new Map((await User.find({ _id: { $in: x.buyerUserId ? [x.buyerUserId] : [] } }).select('displayNameAr').lean()).map((u) => [String(u._id), u.displayNameAr]));
  const lineOf = new Map((o.lines as Line[]).map((l) => [String(l._id), l]));
  return {
    ...cardOf(o, rows, x.buyerUserId ? (names.get(x.buyerUserId) ?? '') : ''),
    supplier: { partyId: String(o.partyId), legalNameAr: o.supplier?.legalNameAr ?? '', crNumber: o.supplier?.crNumber ?? '', vatNumber: o.supplier?.vatNumber ?? '', nationalAddress: o.supplier?.nationalAddress ?? '' },
    approvedHalalas: o.approvedHalalas,
    vatRatePercent: o.vatRatePercent,
    netHalalas: o.netHalalas,
    vatHalalas: o.vatHalalas,
    deliveryPlace: o.deliveryPlace,
    paymentTerms: o.paymentTerms ?? '',
    notes: o.notes ?? '',
    issuedByName: o.issuedByName ?? '',
    cancelReason: o.cancelReason ?? null,
    lines: (o.lines as Line[]).map((l) => ({ _id: String(l._id), description: l.description, quantity: l.quantity, unit: l.unit, unitPriceHalalas: l.unitPriceHalalas, netHalalas: l.netHalalas, registryType: l.registryType ?? null, ...sums.get(String(l._id))! })),
    receipts: rows.map((x2) => ({
      _id: String(x2._id),
      kind: x2.kind as 'receipt' | 'return',
      seq: x2.seq,
      day: x2.day,
      via: x2.via as 'procurement' | 'operations',
      reasonAr: x2.reason ? PRC_RETURN_REASON_AR[x2.reason as PrcReturnReason] : '',
      reasonNote: x2.reasonNote ?? '',
      lines: (x2.lines ?? []).map((l) => ({ lineId: String(l.lineId), description: lineOf.get(String(l.lineId))?.description ?? '', unit: lineOf.get(String(l.lineId))?.unit ?? '', received: l.received ?? 0, accepted: l.accepted ?? 0, rejected: l.rejected ?? 0, returned: l.returned ?? 0 })),
      documentAttachmentIds: (x2.documentAttachmentIds ?? []).map(String),
      photoIds: (x2.photoIds ?? []).map(String),
      notes: x2.notes ?? '',
      recordedByName: x2.recordedByName ?? '',
      at: x2.at,
      confirmation: x2.confirmation?.at ? { byName: x2.confirmation.byName ?? '', note: x2.confirmation.note ?? '', at: x2.confirmation.at } : null,
      canConfirm: x2.kind === 'receipt' && !x2.confirmation?.at && x.side && String(x2.recordedByUserId) !== r.userId && !hooks.confirmsOnSource,
    })),
    versions: versions.map((v) => ({ version: v.version, totalHalalas: v.totalHalalas, expectedDeliveryDate: v.expectedDeliveryDate, reason: v.reason ?? '', byName: v.byName ?? '', at: v.at })),
    sends: (o.sends ?? []).map((s) => ({ version: s.version ?? 1, channelAr: PRC_SEND_CHANNEL_AR[s.channel as keyof typeof PRC_SEND_CHANNEL_AR] ?? s.channel ?? '', to: s.to ?? '', note: s.note ?? '', byName: s.byName ?? '', at: s.at })),
    confirmsOnSource: hooks.confirmsOnSource,
    sourceLink: r.reader ? `/procurement/requests/${o.sourceType}/${String(o.sourceId)}` : portOfLink(o),
    can: {
      send: worker && o.supplyState !== 'cancelled' && o.supplyState !== 'received',
      start: worker && o.supplyState === 'awaiting_supply',
      receive: worker && open && !receiveBlocked && procurementLines.some((l) => sums.get(String(l._id))!.remaining > 0),
      receiveBlockedReason: worker && open && receiveBlocked ? 'لا يسجل المشتري استلام أمره (الفصل بين المهام)' : null,
      returnGoods: worker && o.supplyState !== 'cancelled' && [...sums.values()].some((s) => s.net > 0),
      amend: r.manager && !x.own && open,
    },
  };
}
function portOfLink(o: Pick<Doc, 'sourceType' | 'sourceId'>) {
  if (o.sourceType === 'prc_request') return `/purchase-requests/${String(o.sourceId)}`;
  if (o.sourceType === 'sales_request') return `/sales/requests/${String(o.sourceId)}`;
  return `/marketing/procurement/${String(o.sourceId)}`;
}

/** The order as a document (Q9, Q10): the snapshot as issued, the source's number as «مرجع الطلب»; never bank data. */
export async function orderDocument(req: AuthedRequest, id: string): Promise<string> {
  const { o } = await reachOrder(req, id);
  const org = await getSetting('general.organizationNameAr');
  const rows = (o.lines as Line[])
    .map((l, i) => `<tr><td>${i + 1}</td><td>${escapeHtml(l.description)}</td><td>${l.quantity}</td><td>${escapeHtml(l.unit)}</td><td>${sar(l.unitPriceHalalas)}</td><td>${sar(l.netHalalas)}</td></tr>`)
    .join('');
  const s = o.supplier ?? { legalNameAr: '' };
  const body = `<div style="text-align:center"><h2>${escapeHtml(org)}</h2><h3>أمر شراء</h3><p>رقم: ${escapeHtml(o.number)} · النسخة ${o.version} · التاريخ: ${escapeHtml(riyadhDate(o.issuedAt ?? new Date()))} · مرجع الطلب: ${escapeHtml(o.sourceNumber)}</p></div>
<p>المورد: <strong>${escapeHtml(s.legalNameAr)}</strong>${s.crNumber ? ` · السجل التجاري: ${escapeHtml(s.crNumber)}` : ''}${s.vatNumber ? ` · الرقم الضريبي: ${escapeHtml(s.vatNumber)}` : ''}${s.nationalAddress ? `<br>العنوان: ${escapeHtml(s.nationalAddress)}` : ''}</p>
<table><thead><tr><th>#</th><th>البند</th><th>الكمية</th><th>الوحدة</th><th>سعر الوحدة قبل الضريبة</th><th>الإجمالي قبل الضريبة</th></tr></thead><tbody>${rows}</tbody></table>
<p>الإجمالي قبل الضريبة: <strong>${sar(o.netHalalas)}</strong> · ضريبة القيمة المضافة (${o.vatRatePercent}%): <strong>${sar(o.vatHalalas)}</strong> · الإجمالي: <strong>${sar(o.totalHalalas)}</strong></p>
<p>تاريخ التوريد المتوقع: ${escapeHtml(o.expectedDeliveryDate)} · مكان التسليم: ${escapeHtml(o.deliveryPlace)}</p>
${o.paymentTerms ? `<p>شروط الدفع: ${escapeHtml(o.paymentTerms)}</p>` : ''}${o.notes ? `<p>${escapeHtml(o.notes)}</p>` : ''}<p style="margin-top:48px">قسم المشتريات</p>`;
  return htmlDocument(body, o.number);
}

// ---- Issue, amend, send, start ---------------------------------------------------------------------------------
/** What the issue form starts from: Finance's approval, the supplier, the amount and the request's lines. */
export async function orderDraft(req: AuthedRequest, sourceType: string, sourceId: string) {
  const f = await loadFile(req, sourceType, sourceId);
  const hooks = hooksOf(f.type);
  const a = await hooks.approval(sourceId);
  const existing = await PrcOrder.findOne({ sourceType: f.type, sourceId }).select('_id number').lean();
  return {
    approved: a.approved,
    partyId: a.partyId,
    supplierName: a.supplierName,
    amountHalalas: a.amountHalalas,
    registryAllowed: hooks.registryAllowed,
    containerTypes: hooks.registryAllowed ? await getSetting('ops.containerTypes') : [],
    lines: f.detail.items.map((l) => ({ description: l.description, quantity: l.quantity ?? 1, unit: l.unit || 'قطعة' })),
    order: existing ? { _id: String(existing._id), number: existing.number } : null,
    can: f.r.manager && !f.own && a.approved && !!a.partyId && a.amountHalalas !== null && !existing,
  };
}

export async function issueOrder(req: AuthedRequest, sourceType: string, sourceId: string, input: PrcOrderInput) {
  const f = await loadFile(req, sourceType, sourceId);
  if (!f.r.manager) throw forbidden('يُصدر أمر الشراء مدير المشتريات');
  if (f.own) throw forbidden('لا يتولى موظف المشتريات طلباً رفعه أو أرسله');
  const hooks = hooksOf(f.type);
  if (await PrcOrder.exists({ sourceType: f.type, sourceId })) throw badRequest('صدر أمر شراء لهذا الطلب؛ عدّله بنسخة جديدة');
  const a = await hooks.approval(sourceId);
  if (!a.approved) throw badRequest('لا يصدر أمر شراء قبل اعتماد المالية');
  if (!a.partyId) throw badRequest('لا يصدر أمر شراء لمورد غير مسجل في سجل الأطراف — اطلب إضافته إلى المالية');
  if (a.amountHalalas === null) throw badRequest('لا يوجد مبلغ معتمد من المالية لهذا الطلب');
  // Checked above; kept in names the transaction below reads narrowed (DECISIONS §48).
  const { partyId, amountHalalas: approvedHalalas } = a;
  await assertRegistryLines(input.lines, hooks.registryAllowed);
  const t = totalsOf(input);
  if (t.totalHalalas > a.amountHalalas) throw badRequest(`قيمة الأمر ${sar(t.totalHalalas)} تتجاوز ما اعتمدته المالية ${sar(a.amountHalalas)}`, [{ path: 'lines', message: 'قيمة الأمر تتجاوز المبلغ المعتمد' }]);
  const party = await Party.findOne({ _id: a.partyId, deletedAt: null }).select('legalNameAr crNumber vatNumber nationalAddress status').lean();
  if (!party) throw badRequest('المورد غير موجود في سجل الأطراف');
  if (party.status !== 'active') throw badRequest('المورد غير نشط في سجل الأطراف');
  const terms = { lines: t.lines.map(({ lineId: _x, ...l }) => ({ ...l, registryType: l.registryType || null })), vatRatePercent: input.vatRatePercent, netHalalas: t.netHalalas, vatHalalas: t.vatHalalas, totalHalalas: t.totalHalalas, expectedDeliveryDate: input.expectedDeliveryDate, deliveryPlace: input.deliveryPlace, paymentTerms: input.paymentTerms ?? '', notes: input.notes ?? '' };
  const me = { byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr };
  const row = f.detail.row;
  const o = await withTransaction(async (session) => {
    const number = await nextNumber('purchaseOrder', session);
    const [doc] = await PrcOrder.create(
      [
        {
          number,
          version: 1,
          sourceType: f.type,
          sourceId,
          sourceNumber: row.number,
          departmentId: row.departmentId,
          title: row.title,
          partyId,
          supplier: { legalNameAr: party.legalNameAr, crNumber: party.crNumber, vatNumber: party.vatNumber, nationalAddress: party.nationalAddress },
          quoteId: a.quoteId,
          approvedHalalas,
          ...terms,
          issuedByUserId: me.byUserId,
          issuedByName: me.byName,
        },
      ],
      { session },
    );
    await PrcOrderVersion.create([{ orderId: doc._id, version: 1, ...terms, reason: '', ...me }], { session });
    await logPrcEvent(req, { sourceType: f.type, sourceId, type: 'order_issued', to: number, note: sar(t.totalHalalas) }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'procurement.orders', resourceId: String(doc._id), after: { number, sourceType: f.type, sourceId, partyId: a.partyId, totalHalalas: t.totalHalalas } }, session);
    await publish({ type: 'procurement.order.issued', aggregateType: 'prc_order', aggregateId: String(doc._id), actorUserId: String(me.byUserId), payload: { orderId: String(doc._id), number, sourceType: f.type, sourceId, partyId: a.partyId, totalHalalas: t.totalHalalas, expectedDeliveryDate: input.expectedDeliveryDate, registryLines: terms.lines.filter((l) => l.registryType).length } }, session);
    // The source moves through its own workflow (the module's request «بانتظار التوريد» in this transaction; Sales and
    // Marketing, whose transitions open their own, right after it commits).
    if (!hooks.afterCommit) await hooks.orderIssued(req, sourceId, session);
    return doc;
  });
  if (hooks.afterCommit) await runLater(req, { sourceType: f.type, sourceId }, [() => hooks.orderIssued(req, sourceId)]);
  await syncOne(f.type, sourceId);
  const body = `${o.number} — ${row.number} — ${party.legalNameAr}`;
  await notify({ userIds: [...row.requesterUserIds, ...row.followerUserIds].filter((u) => u !== f.r.userId), type: 'procurement.order.issued', bodyAr: body, link: portOfLink(o) });
  if (terms.lines.some((l) => l.registryType)) await notify({ userIds: await opsDeskUserIds(), type: 'procurement.order.issued', bodyAr: `${body} — حاويات تُستلم في سجل التشغيل`, link: '/ops/containers' });
  return getOrder(req, String(o._id));
}

export async function amendOrder(req: AuthedRequest, id: string, input: PrcOrderAmendInput) {
  const x = await reachOrder(req, id);
  if (!x.r.manager) throw forbidden('يعدّل أمر الشراء مدير المشتريات');
  if (x.own) throw forbidden('لا يتولى موظف المشتريات طلباً رفعه أو أرسله');
  const o = x.o;
  if (!isOpen(o.supplyState)) throw badRequest('لا يُعدّل أمر شراء مستلم بالكامل أو ملغي');
  const hooks = hooksOf(o.sourceType as PrcSourceType);
  const rows = await rowsOf(o._id);
  const sums = sumsOf(o, rows);
  const current = new Map((o.lines as Line[]).map((l) => [String(l._id), l]));
  const errors: { path: string; message: string }[] = [];
  input.lines.forEach((l, i) => {
    if (!l.lineId) return;
    const was = current.get(l.lineId);
    if (!was) return errors.push({ path: `lines.${i}.lineId`, message: 'البند ليس في أمر الشراء' });
    const s = sums.get(l.lineId)!;
    if (l.quantity < s.net) errors.push({ path: `lines.${i}.quantity`, message: `لا تقل الكمية عن المستلم (${s.net})` });
    if ((was.registryType ?? null) !== (l.registryType || null) && s.received > 0) errors.push({ path: `lines.${i}.registryType`, message: 'لا يتغير سجل البند بعد استلامه' });
  });
  const kept = new Set(input.lines.map((l) => l.lineId).filter(Boolean) as string[]);
  for (const [lid, l] of current) if (!kept.has(lid) && sums.get(lid)!.received > 0) errors.push({ path: 'lines', message: `لا يُحذف بند استُلم منه شيء: ${l.description}` });
  if (errors.length) throw refuse(errors, 'تعديل غير صالح');
  await assertRegistryLines(input.lines.filter((l) => !l.lineId || (current.get(l.lineId)?.registryType ?? null) !== (l.registryType || null)), hooks.registryAllowed);
  const t = totalsOf(input);
  if (t.totalHalalas > o.approvedHalalas) throw badRequest(`قيمة الأمر ${sar(t.totalHalalas)} تتجاوز ما اعتمدته المالية ${sar(o.approvedHalalas)} — يلزم اعتماد جديد من المالية`, [{ path: 'lines', message: 'قيمة الأمر تتجاوز المبلغ المعتمد' }]);
  const lines = t.lines.map(({ lineId, ...l }) => ({ ...(lineId ? { _id: new Types.ObjectId(lineId) } : {}), ...l, registryType: l.registryType || null }));
  const terms = { lines, vatRatePercent: input.vatRatePercent, netHalalas: t.netHalalas, vatHalalas: t.vatHalalas, totalHalalas: t.totalHalalas, expectedDeliveryDate: input.expectedDeliveryDate, deliveryPlace: input.deliveryPlace, paymentTerms: input.paymentTerms ?? '', notes: input.notes ?? '' };
  const version = o.version + 1;
  const me = { byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr };
  const later: Later = [];
  await withTransaction(async (session) => {
    later.length = 0;
    const res = await PrcOrder.updateOne(
      { _id: o._id, version: o.version },
      { $set: { ...terms, version, ...(input.expectedDeliveryDate !== o.expectedDeliveryDate ? { lateNotifiedAt: null, dueSoonNotifiedAt: null } : {}) } },
      { session },
    );
    if (res.modifiedCount !== 1) throw badRequest('تغيّر أمر الشراء؛ أعد فتحه');
    const fresh = (await PrcOrder.findById(o._id).session(session ?? null).lean()) as unknown as Doc;
    const [v] = await PrcOrderVersion.create([{ orderId: o._id, version, ...terms, reason: input.reason, ...me }], { session });
    await logPrcEvent(req, { sourceType: o.sourceType as PrcSourceType, sourceId: o.sourceId, type: 'order_amended', to: `${o.number} — النسخة ${version}`, note: input.reason }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'procurement.orders', resourceId: String(o._id), before: { version: o.version, totalHalalas: o.totalHalalas, expectedDeliveryDate: o.expectedDeliveryDate }, after: { version, totalHalalas: t.totalHalalas, expectedDeliveryDate: input.expectedDeliveryDate, reason: input.reason, versionId: String(v._id) } }, session);
    await publish({ type: 'procurement.order.amended', aggregateType: 'prc_order', aggregateId: String(o._id), actorUserId: String(me.byUserId), payload: { orderId: String(o._id), number: o.number, version, totalHalalas: t.totalHalalas } }, session);
    // Lowering a quantity to what was received finishes the order.
    await moveSupply(req, fresh, rows, session, {}, later);
  });
  await runLater(req, o, later);
  await syncOne(o.sourceType as PrcSourceType, String(o.sourceId));
  return getOrder(req, id);
}

export async function recordOrderSend(req: AuthedRequest, id: string, input: PrcOrderSendInput) {
  const x = await reachOrder(req, id);
  assertWorker(x);
  if (x.o.supplyState === 'cancelled' || x.o.supplyState === 'received') throw badRequest('لا يُرسل أمر شراء مستلم أو ملغي');
  const send = { version: x.o.version, channel: input.channel, to: input.to ?? '', note: input.note ?? '', byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date() };
  await PrcOrder.updateOne({ _id: x.o._id }, { $push: { sends: send } });
  await logPrcEvent(req, { sourceType: x.o.sourceType as PrcSourceType, sourceId: x.o.sourceId, type: 'order_sent', to: x.o.number, note: [PRC_SEND_CHANNEL_AR[input.channel], input.to].filter(Boolean).join(' — ') });
  await recordAudit(actorFrom(req), { action: 'send', resource: 'procurement.orders', resourceId: id, after: { channel: input.channel, version: x.o.version } });
  return getOrder(req, id);
}

export async function startSupply(req: AuthedRequest, id: string, input: PrcOrderNoteInput) {
  const x = await reachOrder(req, id);
  assertWorker(x);
  if (x.o.supplyState !== 'awaiting_supply') throw badRequest('الأمر ليس «بانتظار التوريد»');
  const hooks = hooksOf(x.o.sourceType as PrcSourceType);
  await withTransaction(async (session) => {
    const res = await PrcOrder.updateOne({ _id: x.o._id, supplyState: 'awaiting_supply' }, { $set: { supplyState: 'in_supply', stateAt: new Date(), inSupplyAt: new Date() } }, { session });
    if (res.modifiedCount !== 1) throw badRequest('تغيّر أمر الشراء؛ أعد فتحه');
    await logPrcEvent(req, { sourceType: x.o.sourceType as PrcSourceType, sourceId: x.o.sourceId, type: 'supply_started', from: PRC_SUPPLY_STATE_AR.awaiting_supply, to: PRC_SUPPLY_STATE_AR.in_supply, note: input.note }, session);
    await recordAudit(actorFrom(req), { action: 'transition', resource: 'procurement.orders', resourceId: id, before: { supplyState: 'awaiting_supply' }, after: { supplyState: 'in_supply' } }, session);
    if (!hooks.afterCommit) await hooks.supplyStarted(req, String(x.o.sourceId), session);
  });
  if (hooks.afterCommit) await runLater(req, x.o, [() => hooks.supplyStarted(req, String(x.o.sourceId))]);
  await syncOne(x.o.sourceType as PrcSourceType, String(x.o.sourceId));
  return getOrder(req, id);
}

/** The order follows its receipt rows; the source follows the order (its own workflow, through the port). */
/** Steps a source takes after the order's transaction commits (Sales and Marketing transitions open their own). */
type Later = (() => Promise<void>)[];
async function runLater(req: AuthedRequest, o: { sourceType: string; sourceId: Id }, later: Later) {
  for (const f of later) {
    try {
      await f();
    } catch (err) {
      // The order's step is committed: the source keeps its state, the file says why, and the inbox still offers the step.
      await logPrcEvent(req, { sourceType: o.sourceType as PrcSourceType, sourceId: o.sourceId, type: 'source_not_updated', note: (err as Error).message });
    }
  }
}
async function moveSupply(req: AuthedRequest, o: Doc, rows: Row[], session: ClientSession | undefined, doc: { documentAttachmentId?: string; day?: string }, later: Later) {
  const from = o.supplyState as PrcSupplyState;
  const to = stateOf(o, rows);
  if (to === from) return to;
  await PrcOrder.updateOne({ _id: o._id }, { $set: { supplyState: to, stateAt: new Date(), receivedAt: to === 'received' ? new Date() : null } }, { session });
  await logPrcEvent(req, { sourceType: o.sourceType as PrcSourceType, sourceId: o.sourceId, type: 'supply_state', from: PRC_SUPPLY_STATE_AR[from], to: PRC_SUPPLY_STATE_AR[to] }, session);
  const hooks = hooksOf(o.sourceType as PrcSourceType);
  if (hooks.afterCommit) later.push(() => hooks.supplyChanged(req, String(o.sourceId), { from, to, ...doc }));
  else await hooks.supplyChanged(req, String(o.sourceId), { from, to, ...doc }, session);
  return to;
}

// ---- Receipts and returns --------------------------------------------------------------------------------------
async function financeUserIds(): Promise<string[]> {
  return (await User.find({ status: 'active', deletedAt: null, 'roles.role': { $in: FIN_ROLES } }).select('_id').lean()).map((u) => String(u._id));
}
function assertDay(day: string, path: string) {
  if (day > today()) throw badRequest('التاريخ لا يكون في المستقبل', [{ path, message: 'التاريخ لا يكون في المستقبل' }]);
}
async function recipientsOf(o: Doc, exclude: string) {
  const c = await PrcCase.findOne({ sourceType: o.sourceType, sourceId: o.sourceId }).select('requesterUserIds followerUserIds buyerUserId').lean();
  const side = [...(c?.requesterUserIds ?? []), ...(c?.followerUserIds ?? [])].map(String).filter((u) => u !== exclude);
  const buyer = c?.buyerUserId ? [String(c.buyerUserId)] : await procurementUserIds(true);
  return { side: [...new Set(side)], buyer: buyer.filter((u) => u !== exclude) };
}

/** «محضر الاستلام» recorded by Procurement (Q11): what came, what was refused at the door, with the document. */
export async function recordReceipt(req: AuthedRequest, id: string, input: PrcReceiptInput) {
  const x = await reachOrder(req, id);
  assertWorker(x);
  const o = x.o;
  if (!isOpen(o.supplyState)) throw badRequest('أمر الشراء ليس بانتظار توريد');
  if (!(await getSetting('procurement.buyerMayReceive')) && x.buyerUserId === x.r.userId) throw forbidden('لا يسجل المشتري استلام أمره (الفصل بين المهام)');
  assertDay(input.receivedAt, 'receivedAt');
  const lines = new Map((o.lines as Line[]).map((l) => [String(l._id), l]));
  const rows = await rowsOf(o._id);
  const sums = sumsOf(o, rows);
  const tol = await tolerance();
  const errors: { path: string; message: string }[] = [];
  input.lines.forEach((l, i) => {
    const line = lines.get(l.lineId);
    if (!line) return errors.push({ path: `lines.${i}.lineId`, message: 'البند ليس في أمر الشراء' });
    if (line.registryType && l.received > 0) return errors.push({ path: `lines.${i}.lineId`, message: 'الحاويات يستلمها التشغيل من شاشة استلام الحاويات' });
    const accepted = round2(l.received - l.rejected);
    const max = line.quantity * (1 + tol / 100);
    if (sums.get(l.lineId)!.net + accepted > max + 1e-9) errors.push({ path: `lines.${i}.received`, message: `الكمية المقبولة تتجاوز المطلوب في أمر الشراء (المتبقي ${sums.get(l.lineId)!.remaining})` });
  });
  if (errors.length) throw refuse(errors, 'الاستلام غير صالح');
  const port = portOf(o.sourceType as PrcSourceType);
  const files = [...input.documentAttachmentIds, ...(input.photoIds ?? [])];
  const later: Later = [];
  const row = await withTransaction(async (session) => {
    later.length = 0;
    await claimAttachments(files, port.attachmentOwnerType, String(o.sourceId), req.auth.user._id, session);
    const seq = (await PrcReceipt.countDocuments({ orderId: o._id }).session(session ?? null)) + 1;
    const [doc] = await PrcReceipt.create(
      [
        {
          orderId: o._id,
          sourceType: o.sourceType,
          sourceId: o.sourceId,
          kind: 'receipt',
          seq,
          day: input.receivedAt,
          lines: input.lines.filter((l) => l.received > 0).map((l) => ({ lineId: l.lineId, received: l.received, rejected: l.rejected, accepted: round2(l.received - l.rejected), returned: 0 })),
          documentAttachmentIds: input.documentAttachmentIds,
          photoIds: input.photoIds ?? [],
          notes: input.notes ?? '',
          via: 'procurement',
          recordedByUserId: req.auth.user._id,
          recordedByName: req.auth.user.displayNameAr,
        },
      ],
      { session },
    );
    await afterRow(req, o, doc as unknown as Row, session, { documentAttachmentId: input.documentAttachmentIds[0], day: input.receivedAt }, later);
    return doc;
  });
  await runLater(req, o, later);
  await syncOne(o.sourceType as PrcSourceType, String(o.sourceId));
  await noticeOfRow(req, o, row as unknown as Row);
  return getOrder(req, id);
}

async function afterRow(req: AuthedRequest, o: Doc, row: Row, session: ClientSession | undefined, doc: { documentAttachmentId?: string; day?: string }, later: Later) {
  const rows = await rowsOf(o._id, session);
  const to = await moveSupply(req, o, rows, session, doc, later);
  const kind = row.kind === 'return' ? 'return_recorded' : 'receipt_recorded';
  await logPrcEvent(req, { sourceType: o.sourceType as PrcSourceType, sourceId: o.sourceId, type: kind, to: `${o.number} — ${row.kind === 'return' ? 'إرجاع' : 'استلام'} ${row.seq}`, note: row.notes || row.reasonNote || undefined }, session);
  await recordAudit(actorFrom(req), { action: 'create', resource: 'procurement.receipts', resourceId: String(row._id), after: { orderId: String(o._id), kind: row.kind, seq: row.seq, lines: row.lines, via: row.via } }, session);
  await publish(
    {
      type: row.kind === 'return' ? 'procurement.receipt.returned' : 'procurement.receipt.recorded',
      aggregateType: 'prc_order',
      aggregateId: String(o._id),
      actorUserId: String(req.auth.user._id),
      payload: { orderId: String(o._id), number: o.number, receiptId: String(row._id), kind: row.kind, day: row.day, supplyState: to, lines: row.lines.map((l) => ({ lineId: String(l.lineId), received: l.received, accepted: l.accepted, returned: l.returned })), documentAttachmentIds: row.documentAttachmentIds.map(String) },
    },
    session,
  );
}
async function noticeOfRow(req: AuthedRequest, o: Doc, row: Row) {
  const me = String(req.auth.user._id);
  const { side, buyer } = await recipientsOf(o, me);
  const hooks = hooksOf(o.sourceType as PrcSourceType);
  const body = `${o.number} — ${o.sourceNumber} — ${row.kind === 'return' ? `إرجاع ${row.seq}: ${row.reason ? PRC_RETURN_REASON_AR[row.reason as PrcReturnReason] : ''}` : `استلام ${row.seq}`}`;
  const finance = (await financeUserIds()).filter((u) => u !== me);
  if (row.kind === 'return') {
    // Money already paid for returned goods is Finance's to recover (plan §7.4, §8): Finance is told.
    await notify({ userIds: [...new Set([...side, ...finance])], type: 'procurement.receipt.returned', bodyAr: body, link: orderLink(o._id) });
    return;
  }
  await notify({ userIds: finance, type: 'procurement.receipt.recorded', bodyAr: body, link: orderLink(o._id) });
  // The requesting department confirms (Q11) — Marketing on its own ticket, as today.
  if (!hooks.confirmsOnSource) await notify({ userIds: side, type: 'procurement.receipt.recorded', titleAr: 'استلام بانتظار تأكيد القسم', bodyAr: body, link: orderLink(o._id) });
  if (row.via === 'operations') await notify({ userIds: buyer, type: 'procurement.receipt.recorded', bodyAr: `${body} — سجّلته التشغيل`, link: orderLink(o._id) });
}

/** A return to the supplier (Q12): lowers what the cooperative holds; Finance is told. */
export async function recordReturn(req: AuthedRequest, id: string, input: PrcReturnInput) {
  const x = await reachOrder(req, id);
  assertWorker(x);
  const o = x.o;
  if (o.supplyState === 'cancelled') throw badRequest('أمر الشراء ملغي');
  assertDay(input.returnedAt, 'returnedAt');
  const rows = await rowsOf(o._id);
  const sums = sumsOf(o, rows);
  const errors: { path: string; message: string }[] = [];
  input.lines.forEach((l, i) => {
    const s = sums.get(l.lineId);
    if (!s) return errors.push({ path: `lines.${i}.lineId`, message: 'البند ليس في أمر الشراء' });
    if (l.quantity > s.net) errors.push({ path: `lines.${i}.quantity`, message: `لا يُرجع أكثر من المستلم المقبول (${s.net})` });
  });
  if (errors.length) throw refuse(errors, 'الإرجاع غير صالح');
  const port = portOf(o.sourceType as PrcSourceType);
  const later: Later = [];
  const row = await withTransaction(async (session) => {
    later.length = 0;
    await claimAttachments([...input.documentAttachmentIds, ...(input.photoIds ?? [])], port.attachmentOwnerType, String(o.sourceId), req.auth.user._id, session);
    const seq = (await PrcReceipt.countDocuments({ orderId: o._id }).session(session ?? null)) + 1;
    const [doc] = await PrcReceipt.create(
      [
        {
          orderId: o._id,
          sourceType: o.sourceType,
          sourceId: o.sourceId,
          kind: 'return',
          seq,
          day: input.returnedAt,
          lines: input.lines.map((l) => ({ lineId: l.lineId, received: 0, accepted: 0, rejected: 0, returned: l.quantity })),
          reason: input.reason,
          reasonNote: input.reasonNote ?? '',
          documentAttachmentIds: input.documentAttachmentIds,
          photoIds: input.photoIds ?? [],
          notes: input.notes ?? '',
          recordedByUserId: req.auth.user._id,
          recordedByName: req.auth.user.displayNameAr,
        },
      ],
      { session },
    );
    await afterRow(req, o, doc as unknown as Row, session, {}, later);
    return doc;
  });
  await runLater(req, o, later);
  await syncOne(o.sourceType as PrcSourceType, String(o.sourceId));
  await noticeOfRow(req, o, row as unknown as Row);
  return getOrder(req, id);
}

/** The requesting department confirms a receipt — never whoever recorded it (plan §5.3 rule 4). */
export async function confirmReceipt(req: AuthedRequest, id: string, receiptId: string, input: PrcOrderNoteInput) {
  const x = await reachOrder(req, id);
  if (!OID.test(receiptId)) throw notFound();
  const row = (await PrcReceipt.findOne({ _id: receiptId, orderId: x.o._id }).lean()) as unknown as Row | null;
  if (!row) throw notFound();
  if (hooksOf(x.o.sourceType as PrcSourceType).confirmsOnSource) throw badRequest('يؤكد قسم التسويق الاستلام من صفحة التذكرة');
  if (!x.side) throw forbidden('يؤكد الاستلام القسم مقدم الطلب');
  if (row.kind !== 'receipt') throw badRequest('الإرجاع لا يُؤكَّد');
  if (String(row.recordedByUserId) === x.r.userId) throw forbidden('لا يؤكد الاستلام من سجّله');
  const at = new Date();
  const res = await PrcReceipt.updateOne({ _id: row._id, confirmation: null }, { $set: { confirmation: { byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, note: input.note ?? '', at } } });
  if (res.modifiedCount !== 1) throw badRequest('أُكّد هذا الاستلام من قبل');
  await logPrcEvent(req, { sourceType: x.o.sourceType as PrcSourceType, sourceId: x.o.sourceId, type: 'receipt_confirmed', to: `${x.o.number} — استلام ${row.seq}`, note: input.note });
  await recordAudit(actorFrom(req), { action: 'approve', resource: 'procurement.receipts', resourceId: receiptId, after: { confirmed: true, note: input.note } });
  await publish({ type: 'procurement.receipt.confirmed', aggregateType: 'prc_order', aggregateId: id, actorUserId: x.r.userId, payload: { orderId: id, receiptId, number: x.o.number } });
  const { buyer } = await recipientsOf(x.o, x.r.userId);
  await notify({ userIds: [...new Set([...buyer, String(row.recordedByUserId)])].filter((u) => u !== x.r.userId), type: 'procurement.receipt.confirmed', bodyAr: `${x.o.number} — استلام ${row.seq}`, link: orderLink(x.o._id) });
  return getOrder(req, id);
}

// ---- Registry containers through the Operations desk (Q18) ------------------------------------------------------
/** Open orders with container lines still to receive — the order picker of Operations' «استلام من مورد». */
export async function openRegistryOrders() {
  const docs = (await PrcOrder.find({ supplyState: { $in: PRC_SUPPLY_OPEN_STATES }, lines: { $elemMatch: { registryType: { $nin: [null, ''] } } } }).sort({ expectedDeliveryDate: 1 }).lean()) as unknown as Doc[];
  const rows = (await PrcReceipt.find({ orderId: { $in: docs.map((d) => d._id) } }).lean()) as unknown as Row[];
  return docs
    .map((o) => {
      const sums = sumsOf(o, rows.filter((x) => String(x.orderId) === String(o._id)));
      return {
        orderId: String(o._id),
        number: o.number,
        sourceNumber: o.sourceNumber,
        supplierName: o.supplier?.legalNameAr ?? '',
        expectedDeliveryDate: o.expectedDeliveryDate,
        lines: (o.lines as Line[])
          .filter((l) => l.registryType)
          .map((l) => ({ lineId: String(l._id), description: l.description, registryType: l.registryType as string, quantity: l.quantity, remaining: sums.get(String(l._id))!.remaining }))
          .filter((l) => l.remaining > 0),
      };
    })
    .filter((o) => o.lines.length);
}
/** What Operations needs before it writes its containers: the line, its type, what remains and the supplier. */
export async function registryLine(ref: OpsOrderRef, session?: ClientSession) {
  const o = (await PrcOrder.findById(ref.orderId).session(session ?? null).lean()) as unknown as Doc | null;
  if (!o) throw badRequest('أمر الشراء غير موجود', [{ path: 'order.orderId', message: 'اختر أمر شراء مفتوحاً' }]);
  if (!isOpen(o.supplyState)) throw badRequest('أمر الشراء ليس بانتظار توريد', [{ path: 'order.orderId', message: 'اختر أمر شراء مفتوحاً' }]);
  const line = (o.lines as Line[]).find((l) => String(l._id) === ref.lineId);
  if (!line?.registryType) throw badRequest('البند ليس حاويات تدخل سجل التشغيل', [{ path: 'order.lineId', message: 'اختر بند حاويات' }]);
  const sums = sumsOf(o, await rowsOf(o._id, session));
  return { order: o, line, remaining: sums.get(String(line._id))!.remaining };
}
/** Written by Operations' service in the same transaction as its containers and movements — they roll back together. */
export async function recordRegistryReceipt(req: AuthedRequest, ref: OpsOrderRef, x: { count: number; receivedAt: string; documentAttachmentId: string; containerIds: Id[]; notes?: string }, session: ClientSession | undefined) {
  const { order: o, remaining } = await registryLine(ref, session);
  const tol = await tolerance();
  const line = (o.lines as Line[]).find((l) => String(l._id) === ref.lineId)!;
  if (x.count > remaining + (line.quantity * tol) / 100 + 1e-9) throw badRequest(`العدد يتجاوز المتبقي من أمر الشراء (${remaining})`, [{ path: 'count', message: `المتبقي ${remaining}` }]);
  const seq = (await PrcReceipt.countDocuments({ orderId: o._id }).session(session ?? null)) + 1;
  const [doc] = await PrcReceipt.create(
    [
      {
        orderId: o._id,
        sourceType: o.sourceType,
        sourceId: o.sourceId,
        kind: 'receipt',
        seq,
        day: x.receivedAt,
        lines: [{ lineId: line._id, received: x.count, accepted: x.count, rejected: 0, returned: 0 }],
        documentAttachmentIds: [x.documentAttachmentId],
        notes: x.notes ?? '',
        via: 'operations',
        opsContainerIds: x.containerIds,
        recordedByUserId: req.auth.user._id,
        recordedByName: req.auth.user.displayNameAr,
      },
    ],
    { session },
  );
  const later: Later = [];
  await afterRow(req, o, doc as unknown as Row, session, { documentAttachmentId: x.documentAttachmentId, day: x.receivedAt }, later);
  return { order: o, row: doc as unknown as Row, later };
}
/** After Operations committed: the source's later steps, the file's read copies and the notices. */
export async function afterRegistryReceipt(req: AuthedRequest, o: Doc, row: Row, later: Later = []) {
  await runLater(req, o, later);
  await syncOne(o.sourceType as PrcSourceType, String(o.sourceId));
  await noticeOfRow(req, o, row);
}

// ---- The daily job (plan §7.8, §7.12; Q17) ---------------------------------------------------------------------
/**
 * «متأخر»: one notice per order once «تاريخ التوريد المتوقع» has passed with something remaining — no value needed.
 * «قرب موعد التوريد» and quotes about to expire only once their settings have values (empty today).
 */
export async function runSupplyAlerts(now = new Date()) {
  const day = riyadhDate(now);
  let late = 0;
  let soon = 0;
  const lateOrders = (await PrcOrder.find({ supplyState: { $in: PRC_SUPPLY_OPEN_STATES }, expectedDeliveryDate: { $lt: day }, lateNotifiedAt: null }).lean()) as unknown as Doc[];
  const managers = await procurementUserIds(true);
  for (const o of lateOrders) {
    const res = await PrcOrder.updateOne({ _id: o._id, lateNotifiedAt: null }, { $set: { lateNotifiedAt: now } });
    if (res.modifiedCount !== 1) continue;
    const { side, buyer } = await recipientsOf(o, '');
    await notify({ userIds: [...new Set([...buyer, ...managers, ...side])], type: 'procurement.delivery.late', bodyAr: `${o.number} — ${o.supplier?.legalNameAr ?? ''} — كان متوقعاً ${o.expectedDeliveryDate}`, link: orderLink(o._id) });
    late++;
  }
  const alertDays = await getSetting('procurement.deliveryAlertDays');
  if (alertDays) {
    const until = riyadhDate(new Date(now.getTime() + alertDays * 86_400_000));
    const due = (await PrcOrder.find({ supplyState: { $in: PRC_SUPPLY_OPEN_STATES }, expectedDeliveryDate: { $gte: day, $lte: until }, dueSoonNotifiedAt: null }).lean()) as unknown as Doc[];
    for (const o of due) {
      const res = await PrcOrder.updateOne({ _id: o._id, dueSoonNotifiedAt: null }, { $set: { dueSoonNotifiedAt: now } });
      if (res.modifiedCount !== 1) continue;
      const { buyer } = await recipientsOf(o, '');
      await notify({ userIds: buyer, type: 'procurement.delivery.due_soon', bodyAr: `${o.number} — ${o.supplier?.legalNameAr ?? ''} — ${o.expectedDeliveryDate}`, link: orderLink(o._id) });
      soon++;
    }
  }
  // Quotes about to expire on files still being sourced or decided — once per quote.
  const expiryDays = await getSetting('procurement.quoteExpiryAlertDays');
  let expiring = 0;
  if (expiryDays) {
    const until = riyadhDate(new Date(now.getTime() + expiryDays * 86_400_000));
    const files = await PrcCase.find({ phase: { $in: ['review', 'needs_info', 'at_finance'] } }).select('sourceType sourceId buyerUserId number').lean();
    for (const c of files) {
      const quotes = activeQuotes((await PrcQuote.find({ sourceType: c.sourceType, sourceId: c.sourceId }).lean()) as unknown as { _id: unknown; supersedesId?: unknown; validUntil?: string | null; supplierName: string }[]).filter(
        (q) => !!q.validUntil && q.validUntil >= day && q.validUntil <= until,
      );
      for (const q of quotes) {
        if (await Notification.exists({ type: 'procurement.quote.expiring', 'data.quoteId': String(q._id) })) continue;
        const to = c.buyerUserId ? [String(c.buyerUserId)] : managers;
        await notify({ userIds: to, type: 'procurement.quote.expiring', bodyAr: `${c.number} — ${q.supplierName} — صالح حتى ${q.validUntil}`, link: `/procurement/requests/${c.sourceType}/${String(c.sourceId)}`, data: { quoteId: String(q._id) } });
        expiring++;
      }
    }
  }
  return { late, soon, expiring };
}
