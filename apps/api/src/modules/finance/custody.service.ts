import { Types, type ClientSession } from 'mongoose';
import { FIN_CUSTODY_STATE_AR, arabicSearchRegex, type FinCustodyListQuery, type FinCustodyReturnInput, type FinCustodyState } from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { claimAttachments } from '../../core/files/service';
import { notify } from '../../core/notifications/service';
import { getSetting } from '../../core/settings/service';
import { withTransaction, type Id } from '../../db';
import { OID, departmentNames, departmentSideUserIds, finReach, financeUserIds, type FinReach } from './access';
import { FinCustody, FinCustodyEvent, type FinCustodyDoc } from './payments.model';

/**
 * «عهدة» [FIN §3 «نوع الطلب», §11 «مطالبات الموظفين»; DECISIONS §29 Q13]: money handed to an employee is not yet an
 * expense. The custody opens when its request is paid, is reduced by the department's later invoices marked «تُسدَّد من
 * العهدة» when Finance approves them, and by what the employee hands back. The ceiling and the settlement deadline are
 * the owner's values — empty until given, and nothing is refused or late on an empty rule.
 */
export const CUSTODY_TYPE = 'custody';
type Custody = FinCustodyDoc & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };
export const custodyBalance = (c: Pick<Custody, 'amountHalalas' | 'settledHalalas' | 'returnedHalalas'>) => c.amountHalalas - (c.settledHalalas ?? 0) - (c.returnedHalalas ?? 0);
const BALANCE = { $subtract: ['$amountHalalas', { $add: ['$settledHalalas', '$returnedHalalas'] }] };
const who = (req: AuthedRequest | null) => ({ byUserId: req?.auth.user._id, byName: req?.auth.user.displayNameAr ?? 'النظام' });

async function closeIfSettled(custodyId: unknown, session: ClientSession | undefined, now: Date): Promise<void> {
  await FinCustody.updateOne({ _id: custodyId, state: 'open', $expr: { $lte: [BALANCE, 0] } }, { $set: { state: 'settled', settledAt: now } }, { session });
}

/** A payment on a «عهدة» request hands that money to the employee: the custody opens, or grows by a later payment. */
export async function custodyPaidInSession(
  req: AuthedRequest,
  r: { requestId: Id; number: string; departmentId: Id; departmentCode: string; holderEmployeeId?: Id | null; holderName: string; purpose: string },
  p: { number: string; amountHalalas: number; paidAt: string },
  session: ClientSession | undefined,
): Promise<void> {
  const now = new Date();
  const days = (await getSetting('finance.custodySettleWithinDays')) as number | null;
  const existing = await FinCustody.findOne({ requestId: r.requestId }).session(session ?? null).lean();
  if (existing) await FinCustody.updateOne({ _id: existing._id }, { $inc: { amountHalalas: p.amountHalalas }, $set: { state: 'open', settledAt: null } }, { session });
  const custodyId =
    existing?._id ??
    (
      await FinCustody.create(
        [{ requestId: r.requestId, number: r.number, departmentId: r.departmentId, departmentCode: r.departmentCode, holderEmployeeId: r.holderEmployeeId ?? undefined, holderName: r.holderName, purpose: r.purpose, amountHalalas: p.amountHalalas, openedAt: now, dueAt: days ? new Date(now.getTime() + days * 86_400_000) : null }],
        { session },
      )
    )[0]._id;
  await FinCustodyEvent.create([{ custodyId, type: existing ? 'increased' : 'opened', amountHalalas: p.amountHalalas, refNumber: p.number, day: p.paidAt, ...who(req), at: now }], { session });
}

/** The payment that handed the money over was reversed: only what is still in the employee's hand can be taken back. */
export async function custodyReversedInSession(req: AuthedRequest, requestId: Id, p: { number: string; amountHalalas: number }, session: ClientSession | undefined): Promise<void> {
  const c = await FinCustody.findOne({ requestId }).session(session ?? null).lean();
  if (!c) return;
  const res = await FinCustody.updateOne({ _id: c._id, $expr: { $gte: [BALANCE, p.amountHalalas] } }, { $inc: { amountHalalas: -p.amountHalalas } }, { session });
  if (res.modifiedCount !== 1) throw badRequest('صُرف من هذه العهدة أو أُعيد منها؛ لا يُعكس سدادها — سجّل إرجاع المتبقي من صفحة العهدة');
  const now = new Date();
  await FinCustodyEvent.create([{ custodyId: c._id, type: 'decreased', amountHalalas: p.amountHalalas, refNumber: p.number, ...who(req), at: now }], { session });
  await closeIfSettled(c._id, session, now);
}

/**
 * «تُسدَّد من العهدة»: Finance approved an invoice the employee already paid from the custody — the custody's balance
 * goes down by the approved amount and no payment is made. Refused when the balance does not cover it.
 */
export async function settleFromCustodyInSession(req: AuthedRequest, custodyId: unknown, invoice: { requestId: string; number: string; departmentId: unknown }, amountHalalas: number, session: ClientSession | undefined): Promise<{ custodyId: unknown; number: string }> {
  const c = await FinCustody.findOne({ _id: custodyId }).session(session ?? null).lean();
  if (!c || String(c.departmentId) !== String(invoice.departmentId)) throw badRequest('العهدة المذكورة في الطلب غير موجودة لهذا القسم');
  const res = await FinCustody.updateOne({ _id: c._id, state: 'open', $expr: { $gte: [BALANCE, amountHalalas] } }, { $inc: { settledHalalas: amountHalalas } }, { session });
  if (res.modifiedCount !== 1) throw badRequest(`رصيد العهدة ${c.number} لا يغطي المبلغ المعتمد؛ اطلب من القسم فصل الطلب عن العهدة ليُسدَّد من المالية`);
  const now = new Date();
  await FinCustodyEvent.create([{ custodyId: c._id, type: 'settled_by_request', amountHalalas, refNumber: invoice.number, refId: invoice.requestId, ...who(req), at: now }], { session });
  await closeIfSettled(c._id, session, now);
  return { custodyId: c._id, number: c.number };
}

/** The ceiling of what one employee may hold (Q13) — checked only while the setting has a value. */
export async function assertCustodyCeiling(holderEmployeeId: unknown, addHalalas: number): Promise<void> {
  const ceiling = (await getSetting('finance.custodyCeilingHalalas')) as number | null;
  if (!ceiling || !holderEmployeeId) return;
  const open = await FinCustody.find({ holderEmployeeId, state: 'open' }).select('amountHalalas settledHalalas returnedHalalas').lean();
  const held = open.reduce((s, c) => s + custodyBalance(c as unknown as Custody), 0);
  if (held + addHalalas > ceiling) throw badRequest('تتجاوز العهدة سقف العهدة النقدية للموظف المحدد في إعدادات المالية');
}

// ---- Reading -------------------------------------------------------------------------------------------
const canSee = (r: FinReach, c: Pick<Custody, 'departmentId'>) => r.reader || r.raise.includes(String(c.departmentId));

async function shape(rows: Custody[], now = new Date()) {
  const depts = await departmentNames(rows.map((c) => c.departmentId));
  return rows.map((c) => ({
    _id: String(c._id),
    number: c.number,
    requestId: String(c.requestId),
    departmentId: String(c.departmentId),
    departmentAr: depts.get(String(c.departmentId))?.nameAr ?? '',
    holderName: c.holderName ?? '',
    purpose: c.purpose ?? '',
    amountHalalas: c.amountHalalas,
    settledHalalas: c.settledHalalas ?? 0,
    returnedHalalas: c.returnedHalalas ?? 0,
    balanceHalalas: custodyBalance(c),
    state: c.state as FinCustodyState,
    stateAr: FIN_CUSTODY_STATE_AR[c.state as FinCustodyState],
    openedAt: c.openedAt,
    /** «عمر العهدة» in days. */
    ageDays: Math.floor(((c.settledAt ?? now).getTime() - c.openedAt.getTime()) / 86_400_000),
    dueAt: c.dueAt ?? null,
    overdue: c.state === 'open' && !!c.dueAt && c.dueAt < now,
    settledAt: c.settledAt ?? null,
  }));
}

export async function listCustodies(req: AuthedRequest, q: FinCustodyListQuery) {
  const r = await finReach(req);
  if (!r.reader && !r.raise.length) throw forbidden();
  const and: Record<string, unknown>[] = [];
  // An aggregation does not cast: the ids are given as the ids they are.
  if (!r.reader) and.push({ departmentId: { $in: r.raise.map((d) => new Types.ObjectId(d)) } });
  if (q.state) and.push({ state: q.state });
  if (q.department) and.push({ departmentCode: q.department });
  if (q.q?.trim()) {
    const rx = arabicSearchRegex(q.q.trim());
    and.push({ $or: [{ number: rx }, { holderName: rx }, { purpose: rx }] });
  }
  const f = and.length ? { $and: and } : {};
  const [rows, total, sums] = await Promise.all([
    FinCustody.find(f)
      .sort({ state: 1, openedAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    FinCustody.countDocuments(f),
    FinCustody.aggregate<{ amount: number; settled: number; returned: number }>([{ $match: f }, { $group: { _id: null, amount: { $sum: '$amountHalalas' }, settled: { $sum: '$settledHalalas' }, returned: { $sum: '$returnedHalalas' } } }]),
  ]);
  const t = sums[0] ?? { amount: 0, settled: 0, returned: 0 };
  return {
    items: await shape(rows as unknown as Custody[]),
    total,
    page: q.page,
    limit: q.limit,
    totals: { amountHalalas: t.amount, settledHalalas: t.settled, returnedHalalas: t.returned, balanceHalalas: t.amount - t.settled - t.returned },
    /** «لم تُحدد القاعدة» (Q13): no deadline and no ceiling until the owner gives them. */
    deadlineSet: !!(await getSetting('finance.custodySettleWithinDays')),
    ceilingHalalas: ((await getSetting('finance.custodyCeilingHalalas')) as number | null) ?? null,
    finance: r.finance,
  };
}

export async function getCustody(req: AuthedRequest, id: string) {
  const r = await finReach(req);
  if (!OID.test(id)) throw notFound();
  const c = (await FinCustody.findById(id).lean()) as unknown as Custody | null;
  if (!c || !canSee(r, c)) throw notFound();
  const [[dto], events] = await Promise.all([shape([c]), FinCustodyEvent.find({ custodyId: c._id }).sort({ at: 1 }).lean()]);
  return {
    ...dto,
    events: events.map((e) => ({ type: e.type, amountHalalas: e.amountHalalas ?? 0, refNumber: e.refNumber ?? '', refId: e.refId ?? '', day: e.day ?? '', note: e.note ?? '', byName: e.byName ?? '', at: e.at, proofAttachmentId: r.reader && e.proofAttachmentId ? String(e.proofAttachmentId) : null })),
    can: { return: r.finance && c.state === 'open' && custodyBalance(c) > 0 },
    proofRequired: !!(await getSetting('finance.paymentProofRequired')),
  };
}

/**
 * The custodies one employee holds, for «العهدة» in their own profile [FIN §3; DECISIONS §29 Q13, §40 Q14]: read-only,
 * open ones first. The caller passes the employee's own file (HR's `GET /hr/me/custody`); the holder's name and the
 * request behind the custody stay inside Finance.
 */
export async function custodiesHeldBy(employeeId: unknown) {
  if (!employeeId) return [];
  const rows = await FinCustody.find({ holderEmployeeId: employeeId }).sort({ state: 1, openedAt: -1 }).limit(100).lean();
  return (await shape(rows as unknown as Custody[])).map(({ holderName: _holder, requestId: _request, ...c }) => c);
}

/** The open custodies a department may settle an invoice from — for «تُسدَّد من العهدة» on the request form. */
export async function openCustodies(req: AuthedRequest, departmentId: string) {
  const r = await finReach(req);
  if (!OID.test(departmentId) || !(r.reader || r.raise.includes(departmentId))) return [];
  const rows = await FinCustody.find({ departmentId, state: 'open' }).sort({ openedAt: 1 }).lean();
  return rows.map((c) => ({ _id: String(c._id), number: c.number, holderName: c.holderName ?? '', balanceHalalas: custodyBalance(c as unknown as Custody) }));
}

/** The custody a request may name: open, and of the request's own department. */
export async function assertCustodyOf(custodyId: string, departmentId: string): Promise<void> {
  const c = await FinCustody.findOne({ _id: custodyId, departmentId, state: 'open' }).select('_id').lean();
  if (!c) throw badRequest('العهدة غير موجودة أو مسوّاة', [{ path: 'custodyId', message: 'اختر عهدة مفتوحة للقسم' }]);
}

/** «إرجاع المتبقي»: the employee hands back what was not spent; Finance records it with its proof. */
export async function returnCustody(req: AuthedRequest, id: string, input: FinCustodyReturnInput) {
  const r = await finReach(req);
  if (!r.finance) throw forbidden('يسجل إرجاع العهدة موظفو المالية');
  if (!OID.test(id)) throw notFound();
  const c = (await FinCustody.findById(id).lean()) as unknown as Custody | null;
  if (!c) throw notFound();
  if (c.state !== 'open') throw badRequest('العهدة مسوّاة');
  if (input.returnedAt > riyadhDate(new Date())) throw badRequest('تاريخ الإرجاع لا يكون في المستقبل', [{ path: 'returnedAt', message: 'تاريخ في المستقبل' }]);
  if ((await getSetting('finance.paymentProofRequired')) && !input.proofAttachmentId) throw badRequest('إثبات الإرجاع مطلوب', [{ path: 'proofAttachmentId', message: 'أرفق إثبات الإرجاع' }]);
  if (input.amountHalalas > custodyBalance(c)) throw badRequest('المبلغ المُعاد يتجاوز رصيد العهدة', [{ path: 'amountHalalas', message: 'أكبر من الرصيد' }]);
  const now = new Date();
  await withTransaction(async (session) => {
    const res = await FinCustody.updateOne({ _id: c._id, state: 'open', $expr: { $gte: [BALANCE, input.amountHalalas] } }, { $inc: { returnedHalalas: input.amountHalalas } }, { session });
    if (res.modifiedCount !== 1) throw conflict('تغيّر رصيد العهدة؛ حدّث الصفحة وأعد المحاولة');
    const [e] = await FinCustodyEvent.create([{ custodyId: c._id, type: 'returned', amountHalalas: input.amountHalalas, day: input.returnedAt, note: input.note ?? '', proofAttachmentId: input.proofAttachmentId, ...who(req), at: now }], { session });
    if (input.proofAttachmentId) await claimAttachments([input.proofAttachmentId], 'fin_custody', String(c._id), req.auth.user._id, session);
    await closeIfSettled(c._id, session, now);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'finance.custodies', resourceId: String(c._id), before: { returnedHalalas: c.returnedHalalas ?? 0 }, after: { number: c.number, returnedHalalas: (c.returnedHalalas ?? 0) + input.amountHalalas, eventId: String(e._id) } }, session);
  });
  return getCustody(req, id);
}

/** Q13: a custody past its settlement deadline is told once — silent while the deadline is empty. */
export async function runCustodyAlerts(now = new Date()): Promise<{ notified: number }> {
  if (!(await getSetting('finance.custodySettleWithinDays'))) return { notified: 0 };
  const late = await FinCustody.find({ state: 'open', dueAt: { $lt: now }, overdueNotifiedAt: null }).limit(200).lean();
  const finance = await financeUserIds();
  for (const c of late) {
    await notify({ userIds: [...new Set([...finance, ...(await departmentSideUserIds(c.departmentId))])], type: 'finance.custody.overdue', bodyAr: `${c.number} — ${c.holderName ?? ''}`, link: `/finance/custodies/${c._id}`, data: { number: c.number } });
    await FinCustody.updateOne({ _id: c._id }, { $set: { overdueNotifiedAt: now } });
  }
  return { notified: late.length };
}

/** Record access for the proof of a return: the Finance roles and the executive. */
export async function canAccessCustodyFiles(req: AuthedRequest): Promise<boolean> {
  return (await finReach(req)).reader;
}
