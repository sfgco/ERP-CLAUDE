import {
  FIN_STATEMENT_PERIOD_AR,
  FIN_STATEMENT_STATE_AR,
  finPeriodOf,
  type FinStatementInput,
  type FinStatementPeriod,
  type FinStatementState,
} from '@eayni/shared';
import type { z } from 'zod';
import type { finStatementListQuerySchema, finStatementPatchSchema, finStatementSendSchema } from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { claimAttachments } from '../../core/files/service';
import { Attachment } from '../../core/files/model';
import { notify } from '../../core/notifications/service';
import { nextNumber } from '../../core/numbering/service';
import { publish } from '../../core/outbox/service';
import { getSetting } from '../../core/settings/service';
import { withTransaction } from '../../db';
import { OID, departmentNames, finReach, financeUserIds, userNames, type FinReach } from './access';
import { FinRequest, FinStatement, type FinRequestDoc, type FinStatementDoc } from './requests.model';
import { sendInSession } from './requests.service';
import type { Types } from 'mongoose';

/**
 * «إرسال كشف فواتير مجمع» [FIN §4 ب; DECISIONS §29 Q11]: a statement gathers the department's invoices dated inside
 * its period — the ones already sent and the drafts, which are sent with it. «عدد الفواتير» and «إجمالي المبالغ» are
 * always computed from the member requests. The manager or a delegate prepares it; only the manager sends it (Q5).
 */
type Doc = FinStatementDoc & { _id: Types.ObjectId; createdAt: Date };
type Member = FinRequestDoc & { _id: Types.ObjectId };
const RECORD = 'fin_statement';
/** A withdrawn or rejected invoice is not part of what the department claims for the period. */
const COUNTED = { $nin: ['cancelled', 'rejected'] as const };

const sideOf = (r: FinReach, departmentId: unknown): 'manager' | 'delegate' | null => (r.managed.includes(String(departmentId)) ? 'manager' : r.delegated.includes(String(departmentId)) ? 'delegate' : null);
const canRead = (r: FinReach, s: Pick<Doc, 'departmentId' | 'state'>) => !!sideOf(r, s.departmentId) || (r.reader && s.state !== 'draft');

/** The requests of a statement: frozen once it is sent; before that, whatever the period holds today. */
async function membersOf(s: Doc): Promise<Member[]> {
  const filter =
    s.state === 'draft'
      ? { departmentId: s.departmentId, deletedAt: null, invoiceDate: { $gte: s.from, $lte: s.to }, state: COUNTED, $or: [{ statementId: null }, { statementId: { $exists: false } }, { statementId: s._id }] }
      : { statementId: s._id, deletedAt: null };
  return (await FinRequest.find(filter).sort({ invoiceDate: 1, number: 1 }).lean()) as unknown as Member[];
}
const totals = (members: Member[]) => {
  const counted = members.filter((m) => m.state !== 'cancelled' && m.state !== 'rejected');
  return { count: counted.length, totalHalalas: counted.reduce((sum, m) => sum + (m.claimed?.totalHalalas ?? 0), 0), draftCount: counted.filter((m) => m.state === 'draft').length };
};

async function shape(r: FinReach, docs: Doc[], withMembers = false) {
  if (!docs.length) return [];
  const [depts, users, files] = await Promise.all([
    departmentNames(docs.map((d) => d.departmentId)),
    userNames(docs.flatMap((d) => [d.uploaderUserId, d.sentByUserId])),
    Attachment.find({ _id: { $in: docs.map((d) => d.fileAttachmentId).filter(Boolean) } }).select('originalName').lean(),
  ]);
  const fileName = new Map(files.map((f) => [String(f._id), f.originalName]));
  return Promise.all(
    docs.map(async (s) => {
      const members = await membersOf(s);
      const side = sideOf(r, s.departmentId);
      const draft = s.state === 'draft';
      return {
        _id: String(s._id),
        number: s.number,
        departmentId: String(s.departmentId),
        departmentAr: depts.get(String(s.departmentId))?.nameAr ?? '',
        periodType: s.periodType as FinStatementPeriod,
        periodAr: FIN_STATEMENT_PERIOD_AR[s.periodType as FinStatementPeriod],
        from: s.from,
        to: s.to,
        uploaderName: users.get(String(s.uploaderUserId)) ?? '',
        ...totals(members),
        file: s.fileAttachmentId ? { attachmentId: String(s.fileAttachmentId), fileName: fileName.get(String(s.fileAttachmentId)) ?? '' } : null,
        notes: s.notes ?? '',
        declaredEmpty: !!s.declaredEmpty,
        state: s.state as FinStatementState,
        stateAr: FIN_STATEMENT_STATE_AR[s.state as FinStatementState],
        sentAt: s.sentAt ?? null,
        sentByName: s.sentByUserId ? (users.get(String(s.sentByUserId)) ?? '') : '',
        createdAt: s.createdAt,
        can: { edit: draft && !!side, remove: draft && !!side, send: draft && side === 'manager' },
        ...(withMembers
          ? {
              members: members.map((m) => ({
                _id: String(m._id),
                number: m.number,
                supplierName: m.supplier?.nameSnapshot || m.payee?.nameSnapshot || '',
                supplierInvoiceNumber: m.supplierInvoiceNumber ?? '',
                invoiceDate: m.invoiceDate ?? null,
                totalHalalas: m.claimed?.totalHalalas ?? null,
                state: m.state,
              })),
            }
          : {}),
      };
    }),
  );
}
async function load(req: AuthedRequest, id: string) {
  const r = await finReach(req);
  if (!OID.test(id)) throw notFound();
  const s = (await FinStatement.findOne({ _id: id, deletedAt: null }).lean()) as Doc | null;
  if (!s || !canRead(r, s)) throw notFound();
  return { r, s };
}

export async function listStatements(req: AuthedRequest, q: z.infer<typeof finStatementListQuerySchema>) {
  const r = await finReach(req);
  const or: Record<string, unknown>[] = [];
  if (r.reader) or.push({ state: { $ne: 'draft' } });
  if (r.raise.length) or.push({ departmentId: { $in: r.raise } });
  if (!or.length) throw forbidden('كشوف الفواتير لمديري الأقسام والمفوضين والمالية');
  const filter: Record<string, unknown> = { deletedAt: null, $or: or };
  if (q.departmentId) filter.departmentId = q.departmentId;
  if (q.state) filter.state = q.state;
  if (q.periodType) filter.periodType = q.periodType;
  const [docs, total] = await Promise.all([
    FinStatement.find(filter)
      .sort({ from: -1, createdAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    FinStatement.countDocuments(filter),
  ]);
  return { items: await shape(r, docs as Doc[]), total, page: q.page, limit: q.limit };
}
export async function getStatement(req: AuthedRequest, id: string) {
  const { r, s } = await load(req, id);
  return (await shape(r, [s], true))[0];
}

export async function createStatement(req: AuthedRequest, input: FinStatementInput) {
  const r = await finReach(req);
  if (!r.raise.length) throw forbidden('كشف الفواتير يجهزه مدير القسم أو الموظف المفوض');
  const departmentId = input.departmentId ?? (r.raise.length === 1 ? r.raise[0] : undefined);
  if (!departmentId) throw badRequest('حدد القسم', [{ path: 'departmentId', message: 'القسم مطلوب' }]);
  if (!r.raise.includes(departmentId)) throw forbidden('تجهز كشف قسمك فقط');
  const period = finPeriodOf(input.periodType, input.date);
  const existing = await FinStatement.findOne({ departmentId, periodType: input.periodType, from: period.from, deletedAt: null }).select('number').lean();
  if (existing) throw conflict(`يوجد كشف لهذه الفترة: ${existing.number}`, { kind: 'statement_exists', id: String(existing._id), number: existing.number });
  try {
    const id = await withTransaction(async (session) => {
      const number = await nextNumber('finStatement', session);
      const [made] = await FinStatement.create([{ number, departmentId, periodType: input.periodType, ...period, uploaderUserId: req.auth.user._id, notes: input.notes ?? '', state: 'draft' }], { session });
      if (input.fileAttachmentId) {
        await claimAttachments([input.fileAttachmentId], RECORD, String(made._id), req.auth.user._id, session);
        await FinStatement.updateOne({ _id: made._id }, { $set: { fileAttachmentId: input.fileAttachmentId } }, { session });
      }
      await recordAudit(actorFrom(req), { action: 'create', resource: 'finance.statements', resourceId: String(made._id), after: { number, departmentId, periodType: input.periodType, ...period } }, session);
      return String(made._id);
    });
    return getStatement(req, id);
  } catch (err) {
    if ((err as { code?: number }).code === 11000) throw conflict('يوجد كشف لهذه الفترة');
    throw err;
  }
}

export async function updateStatement(req: AuthedRequest, id: string, input: z.infer<typeof finStatementPatchSchema>) {
  const { r, s } = await load(req, id);
  if (!sideOf(r, s.departmentId)) throw forbidden();
  if (s.state !== 'draft') throw badRequest('لا يُعدَّل الكشف بعد إرساله');
  await withTransaction(async (session) => {
    const set: Record<string, unknown> = {};
    const unset: Record<string, ''> = {};
    if (input.notes !== undefined) set.notes = input.notes;
    if (input.fileAttachmentId) {
      await claimAttachments([input.fileAttachmentId], RECORD, String(s._id), req.auth.user._id, session);
      set.fileAttachmentId = input.fileAttachmentId;
    } else if (input.fileAttachmentId === null) unset.fileAttachmentId = '';
    const res = await FinStatement.updateOne({ _id: s._id, state: 'draft' }, { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { session });
    if (!res.matchedCount) throw conflict('تغيّرت حالة الكشف، حدّث الصفحة وأعد المحاولة');
    await recordAudit(actorFrom(req), { action: 'update', resource: 'finance.statements', resourceId: String(s._id), before: { notes: s.notes, fileAttachmentId: s.fileAttachmentId }, after: { ...set, ...unset } }, session);
  });
  return getStatement(req, id);
}

export async function removeStatement(req: AuthedRequest, id: string) {
  const { r, s } = await load(req, id);
  if (!sideOf(r, s.departmentId)) throw forbidden();
  if (s.state !== 'draft') throw badRequest('لا يُحذف كشف بعد إرساله');
  await withTransaction(async (session) => {
    const res = await FinStatement.updateOne({ _id: s._id, state: 'draft', deletedAt: null }, { $set: { deletedAt: new Date() } }, { session });
    if (!res.modifiedCount) throw conflict('تغيّرت حالة الكشف، حدّث الصفحة وأعد المحاولة');
    await recordAudit(actorFrom(req), { action: 'delete', resource: 'finance.statements', resourceId: String(s._id), before: { number: s.number } }, session);
  });
  return { ok: true };
}

/** Send the statement: its drafts are sent with it, every member is stamped with it, Finance is told once. */
export async function sendStatement(req: AuthedRequest, id: string, input: z.infer<typeof finStatementSendSchema>) {
  const { r, s } = await load(req, id);
  if (sideOf(r, s.departmentId) !== 'manager') throw forbidden('يرسل الكشفَ مديرُ القسم');
  if (s.state !== 'draft') throw badRequest('أُرسل هذا الكشف من قبل');
  const members = await membersOf(s);
  const { count, totalHalalas } = totals(members);
  // «كشف فارغ» is allowed (Q11) — said out loud, so an empty period is a statement, not a forgotten one.
  if (!count && !input.declaredEmpty) throw badRequest('لا توجد فواتير في هذه الفترة؛ أكّد إرسال كشف فارغ', [{ path: 'declaredEmpty', message: 'أكّد أن الفترة بلا فواتير' }]);
  const now = new Date();
  await withTransaction(async (session) => {
    for (const m of members.filter((x) => x.state === 'draft')) await sendInSession(req, r, m as never, { duplicateConfirmReason: input.duplicateConfirmReason, lateReason: input.lateReason }, session);
    await FinRequest.updateMany({ _id: { $in: members.map((m) => m._id) } }, { $set: { statementId: s._id } }, { session });
    const res = await FinStatement.updateOne({ _id: s._id, state: 'draft', deletedAt: null }, { $set: { state: 'sent', sentAt: now, sentByUserId: req.auth.user._id, declaredEmpty: !count } }, { session });
    if (!res.modifiedCount) throw conflict('تغيّرت حالة الكشف، حدّث الصفحة وأعد المحاولة');
    await recordAudit(actorFrom(req), { action: 'update', resource: 'finance.statements', resourceId: String(s._id), before: { state: 'draft' }, after: { state: 'sent', count, totalHalalas } }, session);
    await publish({ type: 'finance.statement.sent', aggregateType: RECORD, aggregateId: String(s._id), actorUserId: r.userId, payload: { number: s.number, departmentId: String(s.departmentId), periodType: s.periodType, from: s.from, to: s.to, count, totalHalalas } }, session);
  });
  const dept = (await departmentNames([s.departmentId])).get(String(s.departmentId))?.nameAr ?? '';
  await notify({
    userIds: (await financeUserIds()).filter((u) => u !== r.userId),
    type: 'finance.statement.received',
    bodyAr: `${s.number} — ${dept} — ${FIN_STATEMENT_PERIOD_AR[s.periodType as FinStatementPeriod]} ${s.from} إلى ${s.to} — ${count} فاتورة`,
    link: `/financial-requests/statements/${String(s._id)}`,
    data: { statementId: String(s._id), number: s.number },
  });
  return getStatement(req, id);
}

/**
 * «حالة الإرسال: تحت المراجعة / مكتمل» [FIN §4 ب; Q11]: a sent statement is under review once Finance opened one of its
 * invoices, and complete when every invoice in it is decided. Called after each step on a member request.
 */
const DECIDED = ['approved', 'rejected', 'awaiting_payment', 'paid', 'closed', 'cancelled'];
export async function refreshStatementState(statementId: unknown): Promise<void> {
  if (!statementId) return;
  const st = await FinStatement.findOne({ _id: statementId, deletedAt: null }).select('state').lean();
  if (!st || st.state === 'draft') return;
  const members = await FinRequest.find({ statementId, deletedAt: null, state: { $ne: 'draft' } }).select('state').lean();
  if (!members.length) return;
  const next = members.every((m) => DECIDED.includes(m.state)) ? 'completed' : members.some((m) => m.state !== 'sent') ? 'under_review' : 'sent';
  if (next !== st.state) await FinStatement.updateOne({ _id: statementId, state: st.state }, { $set: { state: next, completedAt: next === 'completed' ? new Date() : null } });
}

/**
 * «عرض الفواتير حسب القسم والفترة، مع بيان الأقسام التي أرسلت والتي لم ترسل» [FIN §4 ب]: one row per department for a
 * month. A department is «لم يرسل» only when `finance.statementPeriods` says it owes a statement (Q11) — while that
 * setting is empty nobody is reported missing.
 */
export async function statementOverview(req: AuthedRequest, month: string) {
  const r = await finReach(req);
  if (!r.reader) throw forbidden('عرض الكشوف حسب الأقسام للمالية والإدارة التنفيذية');
  const from = `${month}-01`;
  const [y, m] = month.split('-').map(Number);
  const to = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
  const [depts, owed, sts, reqs] = await Promise.all([
    departmentNames(),
    getSetting('finance.statementPeriods') as Promise<Record<string, FinStatementPeriod>>,
    FinStatement.find({ deletedAt: null, state: { $ne: 'draft' }, from: { $lte: to }, to: { $gte: from } }).select('departmentId number periodType from to state').lean(),
    FinRequest.aggregate<{ _id: unknown; count: number; total: number }>([
      { $match: { deletedAt: null, state: { $nin: ['draft', 'cancelled', 'rejected'] }, invoiceDate: { $gte: from, $lte: to } } },
      { $group: { _id: '$departmentId', count: { $sum: 1 }, total: { $sum: { $ifNull: ['$claimed.totalHalalas', 0] } } } },
    ]),
  ]);
  const byDept = new Map(reqs.map((x) => [String(x._id), x]));
  return {
    month,
    from,
    to,
    /** «لم تُحدد القاعدة»: which departments owe a statement is the owner's to say. */
    ruleSet: Object.keys(owed).length > 0,
    items: [...depts].map(([id, d]) => {
      const mine = sts.filter((x) => String(x.departmentId) === id);
      const owes = owed[d.code] ?? null;
      return {
        departmentId: id,
        departmentAr: d.nameAr,
        owes,
        owesAr: owes ? FIN_STATEMENT_PERIOD_AR[owes] : '',
        statements: mine.map((x) => ({ _id: String(x._id), number: x.number, periodAr: FIN_STATEMENT_PERIOD_AR[x.periodType as FinStatementPeriod], from: x.from, to: x.to, state: x.state, stateAr: FIN_STATEMENT_STATE_AR[x.state as FinStatementState] })),
        invoiceCount: byDept.get(id)?.count ?? 0,
        totalHalalas: byDept.get(id)?.total ?? 0,
        missing: !!owes && !mine.length,
      };
    }),
  };
}

export async function canAccessFinStatement(req: AuthedRequest, id: string): Promise<boolean> {
  if (!OID.test(id)) return false;
  const s = (await FinStatement.findOne({ _id: id, deletedAt: null }).select('departmentId state').lean()) as Doc | null;
  return !!s && canRead(await finReach(req), s);
}
