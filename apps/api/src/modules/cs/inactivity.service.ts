import {
  CS_ACTIVITY_KIND_AR,
  CS_REACTIVATION_STATE_AR,
  MKT_SEGMENT_AR,
  type CreateCsReactivationInput,
  type CsActivityKind,
  type ListCsInactiveQuery,
} from '@eayni/shared';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { nextNumber } from '../../core/numbering/service';
import { publish } from '../../core/outbox/service';
import { resolveRecord } from '../../core/records/resolvers';
import { getSetting } from '../../core/settings/service';
import { withTransaction } from '../../db';
import { csCustomerCards, csFollowedCustomers } from '../crm/service';
import { salesActivity } from '../sales/share';
import { invoiceActivity } from '../finance/share';
import { weightsActivity } from '../sustainability/share';
import { transferActivity } from '../ops/share';
import { OID, csManagerUserIds, dayEnd, dayStart, departmentCodeOf, logEvent, membersOf, managersOf, userNames, wide } from './access';
import { CsInactivity, CsReactivation, CsTransfer } from './model';

/**
 * Inactive customers [CS §6.2 «تنبيه آلي بالعملاء غير النشطين لأكثر من 60 يوماً» and step 7 «إرسال حملات لإعادة تنشيطهم
 * بالتنسيق مع التسويق»; DECISIONS §27 Q8, Q18]. Activity is operational or commercial only — a call or a complaint is not.
 * A daily scan opens a spell for a followed customer («عميل نشط» / «عميل متعاون») past `cs.inactiveAfterDays`, tells the
 * Customer Service managers once per run, and closes the spell when activity returns (the «reactivated» count).
 */
const DAY = 86_400_000;

/**
 * QA owner FLW-15 [DECISIONS §50]: the activity Operations recorded on the customers' Customer Service transfers to it —
 * a visit that took place and the weights recorded on the transfer, read from Operations' own read function
 * (`ops/share.ts`) for these customers' transfers only.
 */
async function transferActivityOf(customerIds: readonly string[]): Promise<{ customerId: string; at: Date; kind: 'ops_completed' | 'weights' }[]> {
  if (!customerIds.length) return [];
  const transfers = await CsTransfer.find({ customerId: { $in: customerIds }, toDepartmentCode: 'ops', deletedAt: null }).select('customerId').lean();
  const byTransfer = new Map(transfers.map((t) => [String(t._id), String(t.customerId)]));
  return (await transferActivity([...byTransfer.keys()])).map((r) => ({ customerId: byTransfer.get(r.transferId) as string, at: r.at, kind: r.kind }));
}

/** The latest activity of each followed customer among the kinds in `cs.activityKinds`. */
async function lastActivities(customers: Awaited<ReturnType<typeof csFollowedCustomers>>) {
  const kinds = new Set((await getSetting('cs.activityKinds')) as CsActivityKind[]);
  const ids = customers.map((c) => c._id);
  const byParty = new Map(customers.filter((c) => c.partyId).map((c) => [c.partyId as string, c._id]));
  const [sales, invoices, weights, transfers] = await Promise.all([
    salesActivity(ids),
    kinds.has('invoice') ? invoiceActivity(ids) : [],
    kinds.has('weights') ? weightsActivity([...byParty.keys()]) : [],
    kinds.has('ops_completed') || kinds.has('weights') ? transferActivityOf(ids) : [],
  ]);
  const rows = [...sales.filter((s) => kinds.has(s.kind)), ...invoices, ...weights.map((w) => ({ customerId: byParty.get(w.partyId) as string, at: w.at, kind: 'weights' as const })), ...transfers.filter((s) => kinds.has(s.kind))];
  const latest = new Map<string, { at: Date; kind: CsActivityKind }>();
  for (const r of rows) {
    const cur = latest.get(r.customerId);
    if (!cur || r.at > cur.at) latest.set(r.customerId, { at: r.at, kind: r.kind });
  }
  return latest;
}

export async function runInactivityJob(now = new Date()): Promise<{ opened: number; closed: number }> {
  const days = (await getSetting('cs.inactiveAfterDays')) as number;
  const customers = await csFollowedCustomers();
  const latest = await lastActivities(customers);
  const open = new Map((await CsInactivity.find({ reactivatedAt: null }).lean()).map((s) => [String(s.customerId), s]));
  let opened = 0;
  let closed = 0;
  const flagged: string[] = [];
  for (const c of customers) {
    const act = latest.get(c._id);
    const spell = open.get(c._id);
    if (spell) {
      // Activity after the spell began closes it: the customer is reactivated — only an activity inside the window, so a
      // back-dated one (weights entered today for a day long past) never closes a spell the next run would open again
      // (QA owner FLW-15 review). A reactivation is never dated before the spell was flagged.
      if (act && act.at > spell.lastActivityAt && now.getTime() - act.at.getTime() <= days * DAY) {
        const reactivatedAt = act.at > spell.flaggedAt ? act.at : spell.flaggedAt;
        const upd = await CsInactivity.updateOne({ _id: spell._id, reactivatedAt: null }, { $set: { reactivatedAt, reactivatedBy: act.kind } });
        if (upd.modifiedCount === 1) {
          closed += 1;
          await publish({ type: 'cs.customer.reactivated', aggregateType: 'customer', aggregateId: c._id, payload: { customerId: c._id, kind: act.kind, reactivationRequestId: spell.reactivationRequestId ? String(spell.reactivationRequestId) : null } });
        }
      }
      continue;
    }
    // A customer with no activity at all is measured from the day the file was opened.
    const last = act?.at ?? c.createdAt;
    if (now.getTime() - last.getTime() <= days * DAY) continue;
    try {
      await CsInactivity.create({ customerId: c._id, lastActivityAt: last, lastActivityKind: act?.kind ?? 'none', flaggedAt: now });
      opened += 1;
      flagged.push(c._id);
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e; // another run opened it
    }
  }
  if (flagged.length) {
    await CsInactivity.updateMany({ customerId: { $in: flagged }, reactivatedAt: null, notifiedAt: null }, { $set: { notifiedAt: now } });
    await notify({ userIds: await csManagerUserIds(), type: 'cs.customer.inactive', bodyAr: `${flagged.length} — ${days}`, link: '/cs/inactive', data: { count: flagged.length } });
  }
  return { opened, closed };
}

// ------------------------------------------------------------------------------------------------
// Lists
// ------------------------------------------------------------------------------------------------
export function inactiveFilter(q: Partial<ListCsInactiveQuery>): Record<string, unknown> {
  const f: Record<string, unknown> = {};
  if (q.open === 'false') f.reactivatedAt = { $ne: null };
  else f.reactivatedAt = null;
  if (q.since) f.lastActivityAt = { $lt: dayEnd(q.since) };
  if (q.reactivatedFrom || q.reactivatedTo) f.reactivatedAt = { $ne: null, ...(q.reactivatedFrom ? { $gte: dayStart(q.reactivatedFrom) } : {}), ...(q.reactivatedTo ? { $lt: dayEnd(q.reactivatedTo) } : {}) };
  return f;
}
async function narrowByFile(rows: { customerId: unknown }[], q: { region?: string; segment?: string }) {
  const cards = await csCustomerCards(rows.map((r) => r.customerId));
  const followed = new Map((await csFollowedCustomers()).map((c) => [c._id, c]));
  return { cards, keep: (id: string) => (!q.region || cards.get(id)?.region === q.region) && (!q.segment || followed.get(id)?.segment === q.segment) };
}
export async function listInactive(req: AuthedRequest, q: ListCsInactiveQuery) {
  if (!(await wide(req, 'cs.customers', 'view'))) throw forbidden('العملاء غير النشطين لقسم خدمة العملاء');
  const rows = await CsInactivity.find(inactiveFilter(q)).sort({ lastActivityAt: 1 }).limit(2000).lean();
  const { cards, keep } = await narrowByFile(rows, q);
  const followed = new Map((await csFollowedCustomers()).map((c) => [c._id, c]));
  const kept = rows.filter((r) => keep(String(r.customerId)));
  const page = kept.slice((q.page - 1) * q.limit, q.page * q.limit);
  const requests = new Map((await CsReactivation.find({ _id: { $in: page.map((r) => r.reactivationRequestId).filter(Boolean) } }).select('number state').lean()).map((r) => [String(r._id), r]));
  return {
    items: page.map((r) => {
      const card = cards.get(String(r.customerId));
      const segment = followed.get(String(r.customerId))?.segment ?? null;
      const request = r.reactivationRequestId ? requests.get(String(r.reactivationRequestId)) : undefined;
      return {
        _id: String(r._id),
        customerId: String(r.customerId),
        customerNumber: card?.number ?? '',
        customerName: card?.nameAr ?? '',
        kind: card?.kind ?? '',
        region: card?.region ?? null,
        segmentAr: segment ? (MKT_SEGMENT_AR[segment as keyof typeof MKT_SEGMENT_AR] ?? segment) : null,
        lastActivityAt: r.lastActivityAt,
        lastActivityAr: r.lastActivityKind && r.lastActivityKind !== 'none' ? CS_ACTIVITY_KIND_AR[r.lastActivityKind as CsActivityKind] : '',
        days: Math.floor((Date.now() - new Date(r.lastActivityAt).getTime()) / DAY),
        flaggedAt: r.flaggedAt,
        reactivatedAt: r.reactivatedAt ?? null,
        reactivatedAr: r.reactivatedBy ? (CS_ACTIVITY_KIND_AR[r.reactivatedBy as CsActivityKind] ?? r.reactivatedBy) : '',
        requestNumber: request?.number ?? null,
      };
    }),
    total: kept.length,
    page: q.page,
    limit: q.limit,
    inactiveAfterDays: (await getSetting('cs.inactiveAfterDays')) as number,
  };
}

// ------------------------------------------------------------------------------------------------
// Reactivation request to Marketing [CS §6.2 step 7; DECISIONS §27 Q18]
// ------------------------------------------------------------------------------------------------
async function marketingReach(req: AuthedRequest) {
  return (await departmentCodeOf(req)) === 'marketing';
}
function card(r: Record<string, unknown> & { _id: unknown }, names: Map<string, string>) {
  const m = r.marketing as { campaignLabel?: string; note?: string; byUserId?: unknown; at?: Date } | undefined;
  return {
    _id: String(r._id),
    number: r.number as string,
    filter: r.filter as { region?: string; segment?: string; since?: string },
    count: (r.customerIds as unknown[]).length,
    note: r.note as string,
    requestedByName: names.get(String(r.requestedByUserId)) ?? '',
    createdAt: r.createdAt as Date,
    state: r.state as 'sent' | 'answered',
    stateAr: CS_REACTIVATION_STATE_AR[r.state as 'sent' | 'answered'],
    marketing: m?.at ? { campaignLabel: m.campaignLabel ?? '', note: m.note ?? '', byName: names.get(String(m.byUserId)) ?? '', at: m.at } : null,
  };
}
export async function createReactivation(req: AuthedRequest, input: CreateCsReactivationInput) {
  if (!(await wide(req, 'cs.reactivation', 'create'))) throw forbidden('طلب حملة إعادة التنشيط لمدير خدمة العملاء');
  const open = await CsInactivity.find(inactiveFilter({ open: 'true', since: input.since })).lean();
  const { keep } = await narrowByFile(open, input);
  const selected = open.filter((r) => keep(String(r.customerId)) && !r.reactivationRequestId);
  if (!selected.length) throw badRequest('لا يوجد عملاء غير نشطين مطابقون لم يُطلب لهم حملة بعد');
  const doc = await withTransaction(async (session) => {
    const [d] = await CsReactivation.create([{ number: await nextNumber('csReactivation', session), filter: { region: input.region, segment: input.segment, since: input.since }, customerIds: selected.map((r) => r.customerId), note: input.note, requestedByUserId: req.auth.user._id, state: 'sent' }], { session });
    await CsInactivity.updateMany({ _id: { $in: selected.map((r) => r._id) }, reactivationRequestId: null }, { $set: { reactivationRequestId: d._id } }, { session });
    await logEvent(req, { recordType: 'reactivation', recordId: d._id, type: 'created', note: `${selected.length}` }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'cs.reactivation', resourceId: String(d._id), after: { number: d.number, count: selected.length, filter: input } }, session);
    await publish({ type: 'cs.reactivation.requested', aggregateType: 'cs_reactivation', aggregateId: String(d._id), actorUserId: String(req.auth.user._id), payload: { id: String(d._id), number: d.number, count: selected.length } }, session);
    return d;
  });
  const marketing = [...new Set([...(await membersOf('marketing')), ...(await managersOf('marketing'))])];
  await notify({ userIds: marketing, type: 'cs.reactivation.requested', bodyAr: `${doc.number} — ${selected.length}`, link: `/cs/reactivation/${doc._id}`, data: { id: String(doc._id) } });
  return getReactivation(req, String(doc._id));
}
export async function listReactivations(req: AuthedRequest) {
  const cs = await wide(req, 'cs.reactivation', 'view');
  if (!cs && !(await marketingReach(req))) throw forbidden();
  const rows = await CsReactivation.find({}).sort({ createdAt: -1 }).limit(200).lean();
  const names = await userNames(rows.flatMap((r) => [r.requestedByUserId, r.marketing?.byUserId]));
  return { items: rows.map((r) => card(r as never, names)), canCreate: await wide(req, 'cs.reactivation', 'create'), canAnswer: await marketingReach(req) };
}
/**
 * One request: Customer Service sees its customers with their file numbers; Marketing sees the selection and the
 * customers' names and segments only — no phone or email is copied (Q18). Marketing reaches them through its own channels.
 */
/** I2 [DECISIONS §45 Q15–Q19]: who may open a reactivation request — Customer Service with the right, and Marketing. */
export async function canReadReactivation(req: AuthedRequest, id: string): Promise<boolean> {
  if (!OID.test(id) || !((await wide(req, 'cs.reactivation', 'view')) || (await marketingReach(req)))) return false;
  return !!(await CsReactivation.exists({ _id: id }));
}
export async function reactivationByNumber(number: string): Promise<{ id: string; label: string } | null> {
  const r = await CsReactivation.findOne({ number }).select('number').lean();
  return r ? { id: String(r._id), label: r.number } : null;
}
export async function getReactivation(req: AuthedRequest, id: string) {
  const cs = await wide(req, 'cs.reactivation', 'view');
  const mkt = await marketingReach(req);
  const r = OID.test(id) && (cs || mkt) ? await CsReactivation.findById(id).lean() : null;
  if (!r) throw notFound();
  const names = await userNames([r.requestedByUserId, r.marketing?.byUserId]);
  const cards = await csCustomerCards(r.customerIds);
  const spells = new Map((await CsInactivity.find({ reactivationRequestId: r._id }).lean()).map((s) => [String(s.customerId), s]));
  const followed = new Map((await csFollowedCustomers()).map((c) => [c._id, c]));
  return {
    ...card(r as never, names),
    customers: r.customerIds.map((cid) => {
      const c = cards.get(String(cid));
      const seg = followed.get(String(cid))?.segment;
      const s = spells.get(String(cid));
      return { customerId: cs ? String(cid) : null, number: c?.number ?? '', nameAr: c?.nameAr ?? '', region: c?.region ?? null, segmentAr: seg ? (MKT_SEGMENT_AR[seg as keyof typeof MKT_SEGMENT_AR] ?? seg) : null, reactivatedAt: s?.reactivatedAt ?? null };
    }),
    reactivated: [...spells.values()].filter((s) => s.reactivatedAt).length,
    can: { answer: mkt && r.state === 'sent' },
  };
}
export async function answerReactivation(req: AuthedRequest, id: string, input: { campaignId?: string; note: string }) {
  if (!(await marketingReach(req))) throw forbidden('الرد على طلب إعادة التنشيط لقسم التسويق');
  const r = OID.test(id) ? await CsReactivation.findById(id).lean() : null;
  if (!r) throw notFound();
  let campaign: { id: string; label: string } | null = null;
  if (input.campaignId) {
    campaign = await resolveRecord('marketing_campaign', input.campaignId, req);
    if (!campaign) throw badRequest('الحملة غير موجودة', [{ path: 'campaignId', message: 'رقم حملة تسويقية' }]);
  }
  const upd = await CsReactivation.updateOne({ _id: r._id, state: 'sent' }, { $set: { state: 'answered', marketing: { campaignId: campaign?.id, campaignLabel: campaign?.label, note: input.note, byUserId: req.auth.user._id, at: new Date() } } });
  if (upd.modifiedCount !== 1) throw conflict('سبق الرد على هذا الطلب');
  await logEvent(req, { recordType: 'reactivation', recordId: r._id, type: 'answered', note: campaign?.label ?? input.note });
  await recordAudit(actorFrom(req), { action: 'update', resource: 'cs.reactivation', resourceId: id, after: { state: 'answered', campaignId: campaign?.id } });
  await notify({ userIds: [String(r.requestedByUserId), ...(await csManagerUserIds())], type: 'cs.reactivation.answered', bodyAr: `${r.number}${campaign ? ` — ${campaign.label}` : ''}`, link: `/cs/reactivation/${r._id}`, data: { id } });
  return getReactivation(req, id);
}
