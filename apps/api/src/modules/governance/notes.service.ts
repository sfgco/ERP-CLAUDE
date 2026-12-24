import {
  GOV_ACTION_STATE_AR,
  GOV_NOTE_EVENT_AR,
  GOV_NOTE_KIND_AR,
  GOV_NOTE_STATE_AR,
  normalizeArabic,
  type GovActionInput,
  type GovActionState,
  type GovNoteInput,
  type GovNoteKind,
  type GovNoteListQuery,
  type GovNoteState,
} from '@eayni/shared';
import type { QueryFilter } from 'mongoose';
import { withTransaction } from '../../db';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { claimAttachments } from '../../core/files/service';
import { Attachment } from '../../core/files/model';
import { nextNumber } from '../../core/numbering/service';
import { notify } from '../../core/notifications/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { departmentManagerUserIds } from '../../core/tasks/jobs';
import { acknowledgmentsOf, managesDepartment } from './acknowledgments.service';
import { User } from '../../core/auth/model';
import { Department } from '../../core/org/model';
import type { WorkItem } from '../../core/tasks/service';
import { GovEvent, GovNote, type GovNoteDoc } from './model';
import { OID, departmentNames, govReach, logEvent, requireMember, type GovReach } from './access';
import { refuse } from './errors';

/**
 * Oversight notes and corrective actions [GOV §1.10, §2 «تسجيل الملاحظات» «طلب إجراء تصحيحي»; docs/GOV_PLAN.md §7;
 * DECISIONS §34 Q14, Q15]. A Governance member registers a note on a department; its manager is told. Governance
 * requests corrective actions — the responsible (an employee of that department), the action and the deadline; the
 * responsible replies with what was done and proof; Governance closes the action or returns it with a reason. Once every
 * action is closed, Governance closes the note by hand («إغلاق الملاحظة», an optional closing note) — it never closes by
 * itself (owner 2026-12-09, DECISIONS §34). Nothing is deleted; every step is an event.
 */
const today = (now = new Date()) => riyadhDate(now);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function fileRows(ids: unknown[]) {
  const uniq = [...new Set((ids ?? []).map(String))];
  if (!uniq.length) return [];
  const rows = await Attachment.find({ _id: { $in: uniq } }).select('originalName size mimeType').lean();
  const byId = new Map(rows.map((a) => [String(a._id), a]));
  return uniq.map((id) => ({ attachmentId: id, fileName: byId.get(id)?.originalName ?? '', size: byId.get(id)?.size ?? 0, mimeType: byId.get(id)?.mimeType ?? '' }));
}

// ---- Who reads a note -------------------------------------------------------------------------------------------
/** Governance and the executive read every note; the managers of its department and its responsible employees read it. */
function circleFilter(r: GovReach): QueryFilter<unknown> | null {
  if (r.member || r.executive) return null;
  return { $or: [{ departmentId: { $in: r.managedDepartmentIds } }, { 'actions.responsibleUserId': r.userId }] };
}
async function loadVisible(req: AuthedRequest, id: string) {
  if (!OID.test(id)) throw notFound('الملاحظة غير موجودة');
  const r = govReach(req);
  const circle = circleFilter(r);
  const n = (await GovNote.findOne({ _id: id, ...(circle ?? {}) }).lean()) as unknown as GovNoteDoc | null;
  if (!n) throw notFound('الملاحظة غير موجودة');
  return { n, r };
}

const actionLate = (a: { state: string; deadline: string }, now = new Date()) => a.state !== 'closed' && a.deadline < today(now);

function rowOf(n: GovNoteDoc, names: Map<string, string>, now = new Date()) {
  const open = n.actions.filter((a) => a.state !== 'closed');
  return {
    _id: String(n._id),
    number: n.number,
    title: n.title,
    kind: n.kind,
    kindAr: GOV_NOTE_KIND_AR[n.kind as GovNoteKind],
    departmentId: String(n.departmentId),
    departmentNameAr: names.get(String(n.departmentId)) ?? '',
    state: n.state,
    stateAr: GOV_NOTE_STATE_AR[n.state as GovNoteState],
    actionCount: n.actions.length,
    openActions: open.length,
    lateActions: n.actions.filter((a) => actionLate(a, now)).length,
    createdAt: n.createdAt ?? null,
    createdByName: n.createdByName,
    closedAt: n.closedAt ?? null,
  };
}

async function noteView(n: GovNoteDoc, r: GovReach) {
  const names = await departmentNames([n.departmentId]);
  const governance = r.member || r.executive;
  const now = new Date();
  const events = await GovEvent.find({ recordType: 'note', recordId: n._id }).sort({ at: 1 }).lean();
  // R13: the managers' «مقروء — تم الاطلاع» on the note and on each action, read by Governance, the executive and them.
  const manager = managesDepartment(r, n.departmentId);
  const acks = governance || manager ? await acknowledgmentsOf('note', n._id) : [];
  const acksOf = (seq: number | null) => acks.filter((a) => a.actionSeq === seq).map((a) => ({ userId: a.userId, nameAr: a.nameAr, at: a.at }));
  const signed = (seq: number | null) => acks.some((a) => a.actionSeq === seq && a.userId === r.userId);
  return {
    acknowledgments: acksOf(null),
    ...rowOf(n, names, now),
    description: n.description,
    employeeName: n.employeeName ?? null,
    files: await fileRows(n.attachmentIds ?? []),
    closingNote: n.closingNote ?? null,
    closedByName: n.closedByName ?? null,
    actions: await Promise.all(
      n.actions.map(async (a) => {
        const mine = String(a.responsibleUserId) === r.userId;
        return {
          seq: a.seq,
          responsibleUserId: String(a.responsibleUserId),
          responsibleName: a.responsibleName,
          required: a.required,
          deadline: a.deadline,
          late: actionLate(a, now),
          state: a.state,
          stateAr: GOV_ACTION_STATE_AR[a.state as GovActionState],
          reply: a.reply?.at ? { text: a.reply.text ?? '', at: a.reply.at, files: await fileRows(a.reply.attachmentIds ?? []) } : null,
          returnReason: a.returnReason ?? null,
          closedByName: a.closedByName ?? null,
          closedAt: a.closedAt ?? null,
          canReply: mine && ['requested', 'returned'].includes(a.state) && n.state === 'open',
          canClose: r.member && a.state === 'replied' && !mine,
          acknowledgments: acksOf(a.seq),
          canAcknowledge: manager && !signed(a.seq),
        };
      }),
    ),
    events: events.map((e) => ({ type: e.type, typeAr: GOV_NOTE_EVENT_AR[e.type] ?? e.type, actionSeq: e.actionSeq ?? null, note: e.note ?? '', byName: e.byName ?? '', at: e.at })),
    can: { addAction: r.member && n.state === 'open', close: r.member && n.state === 'open' && n.actions.every((a) => a.state === 'closed'), governance, acknowledge: manager && !signed(null) },
  };
}

// ---- «تسجيل الملاحظات» [GOV §1.10, §2] ----------------------------------------------------------------------------
export async function createNote(req: AuthedRequest, input: GovNoteInput) {
  const r = requireMember(req, 'تسجيل الملاحظات الرقابية');
  const dept = await Department.findOne({ _id: input.departmentId, deletedAt: null }).select('nameAr').lean();
  if (!dept) throw refuse([{ path: 'departmentId', message: 'الإدارة غير موجودة' }]);
  let employeeName: string | undefined;
  if (input.employeeUserId) {
    const u = await User.findOne({ _id: input.employeeUserId, deletedAt: null }).select('displayNameAr departmentId').lean();
    if (!u) throw refuse([{ path: 'employeeUserId', message: 'الموظف المعني غير موجود' }]);
    if (String(u.departmentId) !== input.departmentId) throw refuse([{ path: 'employeeUserId', message: `${u.displayNameAr} ليس من موظفي ${dept.nameAr}` }]);
    employeeName = u.displayNameAr;
  }
  const attachmentIds = [...new Set(input.attachmentIds)];
  const doc = await withTransaction(async (session) => {
    const number = await nextNumber('govNote', session ?? undefined);
    const [created] = await GovNote.create(
      [
        {
          number,
          departmentId: input.departmentId,
          kind: input.kind,
          title: input.title,
          description: input.description,
          employeeUserId: input.employeeUserId ?? null,
          employeeName,
          attachmentIds,
          state: 'open',
          createdBy: r.userId,
          createdByName: r.nameAr,
          searchText: normalizeArabic([number, input.title, input.description, employeeName].filter(Boolean).join(' ')).toLowerCase(),
        },
      ],
      session ? { session } : {},
    );
    await claimAttachments(attachmentIds, 'gov_note', String(created._id), r.userId, session ?? undefined);
    await logEvent({ recordType: 'note', recordId: created._id, type: 'registered', byUserId: r.userId, byName: r.nameAr }, session ?? undefined);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'governance.notes', resourceId: String(created._id), after: { number, departmentId: input.departmentId, kind: input.kind } }, session ?? undefined);
    return created;
  });
  await notify({ userIds: await departmentManagerUserIds(input.departmentId), type: 'gov.note.registered', bodyAr: `${doc.number} — ${GOV_NOTE_KIND_AR[input.kind]}: ${doc.title}`, link: `/governance/notes/${doc._id}`, data: { noteId: String(doc._id) } });
  return noteView(doc.toObject() as never, r);
}

// ---- «طلب إجراء تصحيحي — تحديد المسؤول والمدة المطلوبة للمعالجة» [GOV §2] ------------------------------------------
export async function requestAction(req: AuthedRequest, id: string, input: GovActionInput) {
  const r = requireMember(req, 'طلب إجراء تصحيحي');
  const { n } = await loadVisible(req, id);
  if (n.state === 'closed') throw conflict('الملاحظة مغلقة');
  const u = await User.findOne({ _id: input.responsibleUserId, status: 'active', deletedAt: null }).select('displayNameAr departmentId').lean();
  const problems: { path: string; message: string }[] = [];
  if (!u) problems.push({ path: 'responsibleUserId', message: 'المسؤول غير موجود أو حسابه غير نشط' });
  else if (String(u.departmentId) !== String(n.departmentId) && !(await departmentManagerUserIds(String(n.departmentId))).includes(String(u._id))) {
    const names = await departmentNames([n.departmentId]);
    problems.push({ path: 'responsibleUserId', message: `${u.displayNameAr} ليس من موظفي ${names.get(String(n.departmentId)) ?? 'الإدارة'}` });
  }
  if (input.deadline < today()) problems.push({ path: 'deadline', message: 'موعد المعالجة لا يسبق اليوم' });
  if (problems.length) throw refuse(problems);
  const seq = (n.actions.reduce((m, a) => Math.max(m, a.seq), 0) ?? 0) + 1;
  const res = await GovNote.findOneAndUpdate(
    { _id: n._id, state: 'open', 'actions.seq': { $ne: seq } },
    { $push: { actions: { seq, responsibleUserId: u!._id, responsibleName: u!.displayNameAr, required: input.required, deadline: input.deadline, state: 'requested', requestedBy: r.userId, requestedAt: new Date() } } },
    { returnDocument: 'after' },
  );
  if (!res) throw conflict('تغيّرت الملاحظة، أعد فتحها');
  await logEvent({ recordType: 'note', recordId: n._id, type: 'action_requested', actionSeq: seq, note: input.required, byUserId: r.userId, byName: r.nameAr });
  await recordAudit(actorFrom(req), { action: 'update', resource: 'governance.notes', resourceId: String(n._id), after: { number: n.number, action: seq, responsible: input.responsibleUserId, deadline: input.deadline } });
  await notify({ userIds: [String(u!._id)], type: 'gov.action.requested', bodyAr: `${n.number} — ${input.required}`, link: `/governance/notes/${n._id}`, data: { noteId: String(n._id), seq } });
  // R13 (Q46): the department's managers are told of the action too, for their «مقروء» (not the responsible himself).
  const managers = (await departmentManagerUserIds(String(n.departmentId))).filter((m) => m !== String(u!._id) && m !== r.userId);
  await notify({ userIds: managers, type: 'gov.action.department', bodyAr: `${n.number} — ${input.required}`, link: `/governance/notes/${n._id}`, data: { noteId: String(n._id), seq } });
  return noteView(res.toObject() as never, r);
}

/** The responsible gate (403 before 400). */
export async function requireResponsible(req: AuthedRequest, id: string, seq: number) {
  const { n, r } = await loadVisible(req, id);
  const a = n.actions.find((x) => x.seq === seq);
  if (!a) throw notFound('الإجراء غير موجود');
  if (String(a.responsibleUserId) !== r.userId) throw forbidden('الرد على الإجراء التصحيحي للمسؤول عنه فقط');
  return { n, r, a };
}
export async function replyAction(req: AuthedRequest, id: string, seq: number, input: { text: string; attachmentIds: string[] }) {
  const { n, r, a } = await requireResponsible(req, id, seq);
  if (n.state === 'closed') throw conflict('الملاحظة مغلقة');
  if (a.state === 'replied') throw conflict('ردك بانتظار إغلاق قسم الحوكمة والرقابة');
  if (a.state === 'closed') throw conflict('أُغلق هذا الإجراء');
  const attachmentIds = [...new Set(input.attachmentIds)];
  const res = await withTransaction(async (session) => {
    await claimAttachments(attachmentIds, 'gov_note', String(n._id), r.userId, session ?? undefined);
    const out = await GovNote.findOneAndUpdate(
      { _id: n._id, actions: { $elemMatch: { seq, state: { $in: ['requested', 'returned'] } } } },
      { $set: { 'actions.$[a].state': 'replied', 'actions.$[a].reply': { text: input.text, attachmentIds, at: new Date() } } },
      { returnDocument: 'after', arrayFilters: [{ 'a.seq': seq }], ...(session ? { session } : {}) },
    );
    if (!out) throw conflict('تغيّرت حالة الإجراء، أعد فتح الملاحظة');
    await logEvent({ recordType: 'note', recordId: n._id, type: 'action_replied', actionSeq: seq, note: input.text, attachmentIds, byUserId: r.userId, byName: r.nameAr }, session ?? undefined);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'governance.notes', resourceId: String(n._id), after: { number: n.number, action: seq, replied: true } }, session ?? undefined);
    return out;
  });
  await notify({ userIds: [String(n.createdBy)], type: 'gov.action.replied', bodyAr: `${n.number} — ${r.nameAr}`, link: `/governance/notes/${n._id}`, data: { noteId: String(n._id), seq } });
  return noteView(res.toObject() as never, r);
}

// ---- Closing and returning an action, closing the note -------------------------------------------------------------
async function decisionTarget(req: AuthedRequest, id: string, seq: number, step: string) {
  const r = requireMember(req, step);
  const { n } = await loadVisible(req, id);
  const a = n.actions.find((x) => x.seq === seq);
  if (!a) throw notFound('الإجراء غير موجود');
  if (String(a.responsibleUserId) === r.userId) throw forbidden('لا تغلق إجراءً أنت المسؤول عنه: يغلقه عضو آخر في قسم الحوكمة والرقابة');
  return { r, n, a };
}
export async function requireActionDecider(req: AuthedRequest, id: string, seq: number) {
  await decisionTarget(req, id, seq, 'إغلاق الإجراء التصحيحي');
}
export async function closeAction(req: AuthedRequest, id: string, seq: number) {
  const { r, n, a } = await decisionTarget(req, id, seq, 'إغلاق الإجراء التصحيحي');
  if (a.state !== 'replied') throw conflict(a.state === 'closed' ? 'أُغلق هذا الإجراء من قبل' : 'لا يُغلق الإجراء قبل رد المسؤول عنه');
  const res = await GovNote.findOneAndUpdate(
    { _id: n._id, actions: { $elemMatch: { seq, state: 'replied' } } },
    { $set: { 'actions.$[a].state': 'closed', 'actions.$[a].closedBy': r.userId, 'actions.$[a].closedByName': r.nameAr, 'actions.$[a].closedAt': new Date() } },
    { returnDocument: 'after', arrayFilters: [{ 'a.seq': seq }] },
  );
  if (!res) throw conflict('تغيّرت حالة الإجراء، أعد فتح الملاحظة');
  await logEvent({ recordType: 'note', recordId: n._id, type: 'action_closed', actionSeq: seq, byUserId: r.userId, byName: r.nameAr });
  await recordAudit(actorFrom(req), { action: 'approve', resource: 'governance.notes', resourceId: String(n._id), after: { number: n.number, action: seq, closed: true } });
  await notify({ userIds: [String(a.responsibleUserId)], type: 'gov.action.closed', bodyAr: `${n.number} — ${a.required}`, link: `/governance/notes/${n._id}`, data: { noteId: String(n._id), seq } });
  return noteView(res.toObject() as never, r);
}
export async function returnAction(req: AuthedRequest, id: string, seq: number, reason: string) {
  const { r, n, a } = await decisionTarget(req, id, seq, 'إعادة الإجراء التصحيحي');
  if (a.state !== 'replied') throw conflict('لا يوجد رد بانتظار الإغلاق على هذا الإجراء');
  const res = await GovNote.findOneAndUpdate(
    { _id: n._id, actions: { $elemMatch: { seq, state: 'replied' } } },
    { $set: { 'actions.$[a].state': 'returned', 'actions.$[a].returnReason': reason } },
    { returnDocument: 'after', arrayFilters: [{ 'a.seq': seq }] },
  );
  if (!res) throw conflict('تغيّرت حالة الإجراء، أعد فتح الملاحظة');
  await logEvent({ recordType: 'note', recordId: n._id, type: 'action_returned', actionSeq: seq, note: reason, byUserId: r.userId, byName: r.nameAr });
  await recordAudit(actorFrom(req), { action: 'update', resource: 'governance.notes', resourceId: String(n._id), after: { number: n.number, action: seq, returned: true } });
  await notify({ userIds: [String(a.responsibleUserId)], type: 'gov.action.returned', bodyAr: `${n.number} — ${reason}`, link: `/governance/notes/${n._id}`, data: { noteId: String(n._id), seq } });
  return noteView(res.toObject() as never, r);
}
export async function closeNote(req: AuthedRequest, id: string, closingNote?: string) {
  const r = requireMember(req, 'إغلاق الملاحظة الرقابية');
  const { n } = await loadVisible(req, id);
  if (n.state === 'closed') throw conflict('أُغلقت الملاحظة من قبل');
  if (n.actions.some((a) => a.state !== 'closed')) throw conflict('تُغلق الملاحظة بعد إغلاق كل إجراءاتها التصحيحية');
  if (!n.actions.length && !closingNote?.trim()) throw refuse([{ path: 'note', message: 'اكتب ملاحظة الإغلاق: لم يُطلب إجراء تصحيحي على هذه الملاحظة' }]);
  const res = await GovNote.findOneAndUpdate({ _id: n._id, state: 'open' }, { $set: { state: 'closed', closedAt: new Date(), closedBy: r.userId, closedByName: r.nameAr, closingNote: closingNote?.trim() || undefined } }, { returnDocument: 'after' });
  if (!res) throw conflict('تغيّرت الملاحظة، أعد فتحها');
  await logEvent({ recordType: 'note', recordId: n._id, type: 'closed', note: closingNote, byUserId: r.userId, byName: r.nameAr });
  await recordAudit(actorFrom(req), { action: 'update', resource: 'governance.notes', resourceId: String(n._id), after: { number: n.number, state: 'closed' } });
  return noteView(res.toObject() as never, r);
}

// ---- Lists [GOV §1.10 «ومتابعة إغلاقها», §1.11] --------------------------------------------------------------------
export async function listNotes(req: AuthedRequest, q: GovNoteListQuery) {
  const r = govReach(req);
  const circle = circleFilter(r);
  const filter: QueryFilter<unknown> = { ...(circle ?? {}) };
  if (q.state) filter.state = q.state;
  if (q.kind) filter.kind = q.kind;
  if (q.departmentId) filter.departmentId = q.departmentId;
  if (q.overdue) filter.actions = { $elemMatch: { state: { $ne: 'closed' }, deadline: { $lt: today() } } };
  if (q.q) filter.searchText = { $regex: esc(normalizeArabic(q.q).toLowerCase()) };
  const [rows, total] = await Promise.all([GovNote.find(filter).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(), GovNote.countDocuments(filter)]);
  const names = await departmentNames(rows.map((n) => n.departmentId));
  return { items: rows.map((n) => rowOf(n as never, names)), total, page: q.page, limit: q.limit };
}
export async function getNote(req: AuthedRequest, id: string) {
  const { n, r } = await loadVisible(req, id);
  return noteView(n, r);
}

/** «مهامي»: the corrective actions waiting for the signed-in responsible. */
export async function govActionWorkItems(req: AuthedRequest): Promise<WorkItem[]> {
  const me = String(req.auth.user._id);
  const rows = await GovNote.find({ state: 'open', actions: { $elemMatch: { responsibleUserId: me, state: { $in: ['requested', 'returned'] } } } }).limit(100).lean();
  const now = new Date();
  return rows.flatMap((n) =>
    n.actions
      .filter((a) => String(a.responsibleUserId) === me && ['requested', 'returned'].includes(a.state))
      .map((a) => ({
        id: `${n._id}:${a.seq}`,
        source: 'gov_action',
        number: n.number,
        titleAr: a.required,
        kindAr: 'إجراء تصحيحي من الحوكمة والرقابة',
        dueAt: new Date(`${a.deadline}T23:59:59.999+03:00`),
        stateAr: actionLate(a, now) ? 'متأخر' : GOV_ACTION_STATE_AR[a.state as GovActionState],
        link: `/governance/notes/${n._id}`,
        late: actionLate(a, now),
      })),
  );
}

export async function canReadNoteFiles(req: AuthedRequest, id: string): Promise<boolean> {
  if (!OID.test(id)) return false;
  const circle = circleFilter(govReach(req));
  return !!(await GovNote.exists({ _id: id, ...(circle ?? {}) }));
}
