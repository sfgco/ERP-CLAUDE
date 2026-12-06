import type { Types } from 'mongoose';
import type { PrcEvaluationInput, PrcSourceType } from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, conflict, forbidden } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { publish } from '../../core/outbox/service';
import { getSetting } from '../../core/settings/service';
import { User } from '../../core/auth/model';
import { withTransaction } from '../../db';
import { logPrcEvent } from './access';
import { PrcSupplierEvaluation } from './evaluations.model';
import { PrcOrder, PrcReceipt } from './orders.model';
import { reachOrder } from './orders.service';
import { PrcQuote } from './quotes.model';
import { isLate, type Doc } from './supply.share';

/**
 * «تقييم الموردين» [PRC §3; docs/PRC_PLAN.md §7.6; DECISIONS §31 Q16]: facts computed from the orders and receipts —
 * orders, on time, late, returns, rejected quantities, quoted against actual delivery days — and an optional rating per
 * finished order by the Procurement manager. No overall score, ranking or block until the owner gives a policy;
 * «توصية بإيقاف التعامل» tells the Finance manager, who owns the party's status.
 */
type Reach = Awaited<ReturnType<typeof reachOrder>>;
const criteriaList = async () => ((await getSetting('procurement.evaluationCriteria')) as string[]) ?? [];

/** What the order page shows: the evaluation if any, the criteria, and whether the caller may evaluate now. */
export async function evaluationOf(_req: AuthedRequest, o: Doc, x: Reach) {
  const [e, criteria] = await Promise.all([PrcSupplierEvaluation.findOne({ orderId: o._id }).lean(), criteriaList()]);
  return {
    criteria,
    done: e ? { ratings: e.ratings.map((r) => ({ criterion: r.criterion, score: r.score })), note: e.note ?? '', recommendStop: !!e.recommendStop, stopReason: e.stopReason ?? '', byName: e.byName ?? '', at: e.at } : null,
    can: !e && x.r.manager && !x.own && o.supplyState === 'received' && criteria.length > 0,
  };
}

export async function evaluateOrder(req: AuthedRequest, orderId: string, input: PrcEvaluationInput) {
  const x = await reachOrder(req, orderId);
  if (!x.r.manager) throw forbidden('يقيّم الموردَ مديرُ المشتريات');
  if (x.own) throw forbidden('لا يتولى موظف المشتريات طلباً رفعه أو أرسله');
  const { o } = x;
  if (o.supplyState !== 'received') throw badRequest('يُقيَّم المورد بعد اكتمال استلام أمر الشراء');
  const criteria = await criteriaList();
  const seen = new Set<string>();
  input.ratings.forEach((r, i) => {
    if (!criteria.includes(r.criterion)) throw badRequest('معيار غير موجود في معايير التقييم', [{ path: `ratings.${i}.criterion`, message: 'اختر من معايير التقييم' }]);
    if (seen.has(r.criterion)) throw badRequest('معيار مكرر', [{ path: `ratings.${i}.criterion`, message: 'معيار مكرر' }]);
    seen.add(r.criterion);
  });
  const me = req.auth.user;
  try {
    await withTransaction(async (session) => {
      const [e] = await PrcSupplierEvaluation.create(
        [{ partyId: o.partyId, orderId: o._id, orderNumber: o.number, ratings: input.ratings, note: input.note ?? '', recommendStop: input.recommendStop, stopReason: input.recommendStop ? (input.stopReason?.trim() ?? '') : '', byUserId: me._id, byName: me.displayNameAr }],
        { session },
      );
      await logPrcEvent(req, { sourceType: o.sourceType as PrcSourceType, sourceId: o.sourceId, type: 'supplier_evaluated', to: o.supplier?.legalNameAr ?? '', note: input.recommendStop ? `توصية بإيقاف التعامل: ${input.stopReason}` : (input.note ?? '') }, session);
      await recordAudit(actorFrom(req), { action: 'create', resource: 'procurement.evaluations', resourceId: String(e._id), after: { order: o.number, partyId: String(o.partyId), ratings: input.ratings, recommendStop: input.recommendStop } }, session);
      if (input.recommendStop)
        await publish({ type: 'procurement.supplier.stop_recommended', aggregateType: 'party', aggregateId: String(o.partyId), actorUserId: String(me._id), payload: { partyId: String(o.partyId), orderNumber: o.number, reason: input.stopReason } }, session);
    });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) throw conflict('قُيّم المورد على هذا الأمر من قبل؛ التقييم لا يُعدّل');
    throw err;
  }
  if (input.recommendStop) {
    const managers = (await User.find({ status: 'active', deletedAt: null, 'roles.role': 'finance_manager' }).select('_id').lean()).map((u) => String(u._id));
    await notify({ userIds: managers.filter((u) => u !== String(me._id)), type: 'procurement.supplier.stop_recommended', bodyAr: `${o.supplier?.legalNameAr ?? ''} — ${o.number}: ${input.stopReason}`, link: `/finance/parties/${String(o.partyId)}`, data: { partyId: String(o.partyId), orderNumber: o.number } });
  }
  return evaluationOf(req, (await PrcOrder.findById(o._id).lean()) as unknown as Doc, x);
}

const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((s, v) => s + v, 0) / xs.length) * 10) / 10 : null);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const riyadhDay = (d: Date) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);

/** The supplier's computed facts and its evaluations — no score, ranking or block (Q16). */
export async function supplierFacts(partyId: string | Types.ObjectId) {
  const orders = (await PrcOrder.find({ partyId }).select('number supplyState expectedDeliveryDate issuedAt quoteId').lean()) as unknown as Doc[];
  const live = orders.filter((o) => o.supplyState !== 'cancelled');
  const rows = await PrcReceipt.find({ orderId: { $in: live.map((o) => o._id) } })
    .select('orderId kind day lines')
    .lean();
  const lastDay = new Map<string, string>();
  for (const r of rows) if (r.kind === 'receipt' && (lastDay.get(String(r.orderId)) ?? '') < r.day) lastDay.set(String(r.orderId), r.day);
  const received = live.filter((o) => o.supplyState === 'received');
  const onTime = received.filter((o) => (lastDay.get(String(o._id)) ?? '9999') <= o.expectedDeliveryDate).length;
  const quotes = await PrcQuote.find({ _id: { $in: received.map((o) => o.quoteId).filter(Boolean) } })
    .select('deliveryDays')
    .lean();
  const quoted = new Map(quotes.map((q) => [String(q._id), q.deliveryDays]));
  const pairs = received.filter((o) => o.quoteId && typeof quoted.get(String(o.quoteId)) === 'number' && lastDay.has(String(o._id)));
  const evaluations = await PrcSupplierEvaluation.find({ partyId }).sort({ at: -1 }).limit(100).lean();
  return {
    facts: {
      orders: live.length,
      received: received.length,
      onTime,
      lateReceived: received.length - onTime,
      lateOpen: live.filter((o) => isLate(o)).length,
      withReturns: new Set(rows.filter((r) => r.kind === 'return').map((r) => String(r.orderId))).size,
      withRejections: new Set(rows.filter((r) => (r.lines ?? []).some((l) => (l.rejected ?? 0) > 0)).map((r) => String(r.orderId))).size,
      avgQuotedDays: mean(pairs.map((o) => quoted.get(String(o.quoteId)) as number)),
      avgActualDays: mean(pairs.map((o) => daysBetween(riyadhDay(o.issuedAt as Date), lastDay.get(String(o._id))!))),
      evaluated: evaluations.length,
      stopRecommendations: evaluations.filter((e) => e.recommendStop).length,
    },
    evaluations: evaluations.map((e) => ({ orderId: String(e.orderId), orderNumber: e.orderNumber, ratings: e.ratings.map((r) => ({ criterion: r.criterion, score: r.score })), note: e.note ?? '', recommendStop: !!e.recommendStop, stopReason: e.stopReason ?? '', byName: e.byName ?? '', at: e.at })),
  };
}
