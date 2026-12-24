import {
  arabicSearchRegex,
  GOV_DEPARTMENT_CODE,
  GOV_INCOMING_DOCUMENT_TYPE,
  GOV_INCOMING_EVENT_AR,
  GOV_INCOMING_STATE_AR,
  GOV_INCOMING_STATES,
  type GovIncomingEditInput,
  type GovIncomingInput,
  type GovIncomingListQuery,
  type GovIncomingState,
} from '@eayni/shared';
import { Types, type ClientSession, type QueryFilter } from 'mongoose';
import { withTransaction, type Id } from '../../db';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { claimAttachments } from '../../core/files/service';
import { Attachment } from '../../core/files/model';
import { Department } from '../../core/org/model';
import { riyadhDate } from '../../core/dates/businessDays';
import { departmentManagerUserIds } from '../../core/tasks/jobs';
import { cancelCode, getCode, objectIdsOf, registerIncoming } from '../../core/coding';
import { OID, departmentNames, govReach, type GovReach } from './access';
import { refuse } from './errors';
import { GovIncoming, GovIncomingEvent, type GovIncomingDoc } from './incoming.model';

/**
 * «الخطابات والمستندات الواردة» [POL-ADM-001 controls 5, 8; GOV §1.11; DECISIONS §47 C7, NUM2 G9, «الوارد» I1–I10].
 * - Governance's members register, edit (summary, notes, added files), refer and cancel; nobody else writes (I7).
 * - Registration takes `NTC-REC-YYYY-NNN` from the coding service (`registerIncoming`) in the insert's transaction (I2);
 *   cancelling calls `cancelCode` in its own: the record and its number stay, «ملغي» with the reason (I5).
 * - Governance and the executive read everything; a department manager what is referred to his department now; anyone
 *   else is refused (403), the system admin included; a record out of reach is not found (404) (I8).
 * Every write is audited (`governance.incoming`) and logged in the record's own append-only log.
 */
export const INCOMING_FILE_OWNER = 'gov_incoming';
const RESOURCE = 'governance.incoming';
const linkOf = (id: unknown) => `/governance/incoming/${id}`;
const inSession = (s: ClientSession | null | undefined) => (s ? { session: s } : {});
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** I3: the files a record holds, in all (the shared schema caps one request at the same number). */
const MAX_FILES = 20;

// ---- Who is who ------------------------------------------------------------------------------------------------
export interface IncomingReach extends GovReach {
  /** Registers, edits, refers and cancels: a member of Governance (I7). */
  writer: boolean;
  /** Reads every record: Governance and the executive (I8). */
  all: boolean;
}
export function incomingReach(req: AuthedRequest): IncomingReach {
  const r = govReach(req);
  return { ...r, writer: r.member, all: r.member || r.executive };
}
const isReader = (r: IncomingReach) => r.all || r.managedDepartmentIds.length > 0;

/** The register's door: Governance, the executive and department managers; anyone else 403 (I8). */
export function requireIncomingReader(req: AuthedRequest): IncomingReach {
  const r = incomingReach(req);
  if (!isReader(r))
    throw forbidden('الوارد لقسم الحوكمة والرقابة والإدارة التنفيذية، ولمدير الإدارة فيما يُحال إلى إدارته');
  return r;
}
/** A write (register, edit, refer, cancel): Governance's members only — 403 before the body is read (I7). */
export function requireIncomingWriter(req: AuthedRequest): IncomingReach {
  const r = incomingReach(req);
  if (!r.writer)
    throw forbidden(
      r.executive
        ? 'الإدارة التنفيذية تطّلع على الوارد ولا تقيّده'
        : 'قيد الوارد وتعديله وإحالته وإلغاؤه لقسم الحوكمة والرقابة فقط',
    );
  return r;
}

/** The records the caller reads: all, or those referred to a department he manages. */
function circleOf(r: IncomingReach): QueryFilter<GovIncomingDoc> | null {
  if (r.all) return null;
  return { referredDepartmentId: { $in: r.managedDepartmentIds.map((id) => new Types.ObjectId(id)) } };
}

type Incoming = GovIncomingDoc & { _id: Types.ObjectId };
async function loadVisible(r: IncomingReach, id: string): Promise<Incoming> {
  if (!OID.test(id)) throw notFound('المستند الوارد غير موجود');
  const circle = circleOf(r);
  const doc = (await GovIncoming.findOne({ _id: id, ...(circle ?? {}) }).lean()) as Incoming | null;
  if (!doc) throw notFound('المستند الوارد غير موجود');
  return doc;
}

/** The files of a record open for its readers only (registered with the platform's files door). */
export async function canReadIncomingFiles(req: AuthedRequest, id: string): Promise<boolean> {
  if (!OID.test(id)) return false;
  const r = incomingReach(req);
  if (!isReader(r)) return false;
  const circle = circleOf(r);
  return !!(await GovIncoming.exists({ _id: id, ...(circle ?? {}) }));
}

/** «سجل الترميز» [DECISIONS §52 ز]: of these incoming documents, those the caller reads — `getIncoming`'s check, one query. */
export async function openableIncomingIds(req: AuthedRequest, ids: readonly string[]): Promise<Set<string>> {
  const r = incomingReach(req);
  const valid = objectIdsOf(ids);
  if (!valid.length || !isReader(r)) return new Set();
  const rows = await GovIncoming.find({ _id: { $in: valid }, ...(circleOf(r) ?? {}) })
    .select('_id')
    .lean();
  return new Set(rows.map((d) => String(d._id)));
}

// ---- Views -----------------------------------------------------------------------------------------------------
async function fileRows(ids: unknown[]) {
  const uniq = [...new Set((ids ?? []).map(String))];
  if (!uniq.length) return [];
  const rows = await Attachment.find({ _id: { $in: uniq } })
    .select('originalName size mimeType')
    .lean();
  const byId = new Map(rows.map((a) => [String(a._id), a]));
  return uniq.map((id) => ({
    attachmentId: id,
    fileName: byId.get(id)?.originalName ?? '',
    size: byId.get(id)?.size ?? 0,
    mimeType: byId.get(id)?.mimeType ?? '',
  }));
}

function rowOf(d: Incoming, names: Map<string, string>) {
  const state = d.state as GovIncomingState;
  return {
    _id: String(d._id),
    code: d.code,
    senderName: d.senderName,
    originalNumber: d.originalNumber,
    originalDate: d.originalDate ?? null,
    receivedDate: d.receivedDate,
    subject: d.subject,
    referredDepartmentId: d.referredDepartmentId ? String(d.referredDepartmentId) : null,
    referredDepartmentNameAr: d.referredDepartmentId ? (names.get(String(d.referredDepartmentId)) ?? '') : '',
    state,
    stateAr: GOV_INCOMING_STATE_AR[state],
    createdByName: d.createdByName,
    createdAt: d.createdAt ?? null,
  };
}

async function incomingView(d: Incoming, r: IncomingReach) {
  const events = await GovIncomingEvent.find({ incomingId: d._id }).sort({ at: 1, _id: 1 }).lean();
  const names = await departmentNames([
    d.departmentId,
    d.referredDepartmentId,
    ...events.map((e) => e.departmentId),
  ]);
  // The number as «سجل الترميز» holds it (its state there: «معتمد», or «ملغي» once the record is cancelled).
  const registered = await getCode(d.code);
  const open = d.state === 'registered';
  return {
    ...rowOf(d, names),
    departmentNameAr: names.get(String(d.departmentId)) ?? '',
    summary: d.summary ?? '',
    notes: d.notes ?? '',
    referredAt: d.referredAt ?? null,
    cancelReason: d.state === 'cancelled' ? (d.cancelReason ?? '') : null,
    cancelledAt: d.cancelledAt ?? null,
    cancelledByName: d.cancelledByName || null,
    codeStateAr: registered?.stateAr ?? '',
    files: await fileRows(d.attachmentIds ?? []),
    events: events.map((e) => ({
      type: e.type,
      typeAr: GOV_INCOMING_EVENT_AR[e.type] ?? e.type,
      departmentNameAr: e.departmentId ? (names.get(String(e.departmentId)) ?? '') : '',
      note: e.note ?? '',
      byName: e.byName ?? '',
      at: e.at,
    })),
    can: { edit: r.writer && open, refer: r.writer && open, cancel: r.writer && open },
  };
}

async function incomingEvent(
  e: {
    incomingId: Id;
    type: string;
    departmentId?: Id | null;
    note?: string;
    r: GovReach;
    at: Date;
  },
  session?: ClientSession | null,
): Promise<void> {
  await GovIncomingEvent.create(
    [
      {
        incomingId: e.incomingId,
        type: e.type,
        departmentId: e.departmentId ?? null,
        note: e.note ?? '',
        byUserId: e.r.userId,
        byName: e.r.nameAr,
        at: e.at,
      },
    ],
    inSession(session),
  );
}

async function governanceDepartmentId(): Promise<string> {
  const d = await Department.findOne({ code: GOV_DEPARTMENT_CODE, deletedAt: null }).select('_id').lean();
  if (!d) throw conflict('إدارة «الحوكمة والرقابة» غير موجودة في الهيكل التنظيمي');
  return String(d._id);
}
async function referralTarget(id: string, path = 'departmentId') {
  const d = await Department.findOne({ _id: id, deletedAt: null, active: { $ne: false } })
    .select('nameAr')
    .lean();
  if (!d) throw refuse([{ path, message: 'الإدارة المحال إليها غير موجودة' }]);
  return d;
}

/** «مستند وارد محال إلى إدارتك»: the managers of the department it is referred to (I6). */
async function tellReferred(
  d: Pick<Incoming, '_id' | 'code' | 'senderName' | 'subject'>,
  departmentId: string,
) {
  await notify({
    userIds: await departmentManagerUserIds(departmentId),
    type: 'gov.incoming.referred',
    bodyAr: `${d.code} — ${d.senderName}: ${d.subject}`,
    link: linkOf(d._id),
    data: { incomingId: String(d._id) },
  });
}

// ---- «قيد وارد جديد» ------------------------------------------------------------------------------------------------
export async function createIncoming(req: AuthedRequest, input: GovIncomingInput) {
  const r = requireIncomingWriter(req);
  const now = new Date();
  const today = riyadhDate(now);
  if (input.receivedDate > today)
    throw refuse([{ path: 'receivedDate', message: 'تاريخ الاستلام لا يكون في المستقبل' }]);
  if (input.originalDate && input.originalDate > input.receivedDate)
    throw refuse([{ path: 'originalDate', message: 'تاريخ المستند الأصلي لا يأتي بعد تاريخ الاستلام' }]);
  if (input.referredDepartmentId) await referralTarget(input.referredDepartmentId, 'referredDepartmentId');
  const govDepartmentId = await governanceDepartmentId();
  const attachmentIds = [...new Set(input.attachmentIds.map((x) => x.toLowerCase()))];
  const created = await withTransaction(async (session) => {
    const s = session ?? null;
    const id = new Types.ObjectId();
    // POL-ADM-001 control 8 [DECISIONS §47 C7, I2]: the registration number is issued here, in the insert's transaction —
    // a rolled-back registration takes no number, two at once never share one.
    const issued = await registerIncoming(
      {
        documentType: GOV_INCOMING_DOCUMENT_TYPE,
        documentId: String(id),
        title: input.subject,
        departmentId: govDepartmentId,
        link: linkOf(id),
        originalNumber: input.originalNumber,
        senderName: input.senderName,
      },
      actorFrom(req),
      s,
      now,
    );
    const [doc] = await GovIncoming.create(
      [
        {
          _id: id,
          code: issued.code,
          departmentId: govDepartmentId,
          senderName: input.senderName,
          originalNumber: input.originalNumber,
          originalDate: input.originalDate ?? null,
          receivedDate: input.receivedDate,
          subject: input.subject,
          summary: input.summary,
          notes: input.notes,
          referredDepartmentId: input.referredDepartmentId ?? null,
          referredAt: input.referredDepartmentId ? now : null,
          attachmentIds,
          state: 'registered',
          createdBy: r.userId,
          createdByName: r.nameAr,
        },
      ],
      inSession(s),
    );
    await claimAttachments(attachmentIds, INCOMING_FILE_OWNER, String(id), r.userId, session ?? undefined);
    await incomingEvent({ incomingId: id, type: 'registered', note: issued.code, r, at: now }, s);
    if (input.referredDepartmentId)
      await incomingEvent(
        { incomingId: id, type: 'referred', departmentId: input.referredDepartmentId, r, at: now },
        s,
      );
    await recordAudit(
      actorFrom(req),
      {
        action: 'create',
        resource: RESOURCE,
        resourceId: String(id),
        after: {
          code: issued.code,
          senderName: input.senderName,
          originalNumber: input.originalNumber,
          receivedDate: input.receivedDate,
          referredDepartmentId: input.referredDepartmentId ?? null,
          files: attachmentIds.length,
        },
      },
      session ?? undefined,
    );
    return doc!.toObject() as Incoming;
  });
  if (input.referredDepartmentId) await tellReferred(created, input.referredDepartmentId);
  return incomingView(created, r);
}

// ---- The list and one record ----------------------------------------------------------------------------------------
export async function listIncoming(req: AuthedRequest, q: GovIncomingListQuery) {
  const r = requireIncomingReader(req);
  const and: QueryFilter<GovIncomingDoc>[] = [];
  const circle = circleOf(r);
  if (circle) and.push(circle);
  const text = q.q?.trim();
  if (text) {
    const word = arabicSearchRegex(text);
    and.push({
      $or: [
        { code: { $regex: escape(text.toUpperCase()) } },
        { originalNumber: { $regex: escape(text), $options: 'i' } },
        { senderName: word },
        { subject: word },
      ],
    });
  }
  if (q.state) and.push({ state: q.state });
  if (q.referredDepartmentId) and.push({ referredDepartmentId: new Types.ObjectId(q.referredDepartmentId) });
  if (q.from || q.to)
    and.push({
      receivedDate: { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lte: q.to } : {}) },
    });
  const filter: QueryFilter<GovIncomingDoc> = and.length ? { $and: and } : {};
  const [rows, total] = await Promise.all([
    GovIncoming.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    GovIncoming.countDocuments(filter),
  ]);
  const names = await departmentNames(rows.map((d) => d.referredDepartmentId));
  return {
    items: rows.map((d) => rowOf(d as unknown as Incoming, names)),
    total,
    page: q.page,
    limit: q.limit,
  };
}

export async function getIncoming(req: AuthedRequest, id: string) {
  const r = requireIncomingReader(req);
  return incomingView(await loadVisible(r, id), r);
}

/** What the screens need: who the caller is here, the departments to refer to and to filter by, the states. */
export async function incomingMeta(req: AuthedRequest) {
  const r = incomingReach(req);
  const reader = isReader(r);
  const departments = !reader
    ? []
    : await Department.find({
        deletedAt: null,
        active: { $ne: false },
        ...(r.all ? {} : { _id: { $in: r.managedDepartmentIds } }),
      })
        .select('nameAr')
        .sort({ nameAr: 1 })
        .lean();
  return {
    reader,
    writer: r.writer,
    executive: r.executive,
    scope: r.all ? 'all' : reader ? 'department' : null,
    departments: departments.map((d) => ({ id: String(d._id), nameAr: d.nameAr })),
    states: GOV_INCOMING_STATES.map((code) => ({ code, labelAr: GOV_INCOMING_STATE_AR[code] })),
  };
}

// ---- Writes after registration ------------------------------------------------------------------------------------
async function loadOpen(r: IncomingReach, id: string): Promise<Incoming> {
  const d = await loadVisible(r, id);
  if (d.state !== 'registered') throw conflict('القيد ملغى: لا يُعدَّل ولا يُحال، ويبقى رقمه معه');
  return d;
}

const EDIT_LABELS = { summary: 'الملخص', notes: 'الملاحظات' } as const;

/** «تعديل»: the summary, the notes and added files only (I4). */
export async function editIncoming(req: AuthedRequest, id: string, input: GovIncomingEditInput) {
  const r = requireIncomingWriter(req);
  const d = await loadOpen(r, id);
  const changed = (['summary', 'notes'] as const).filter(
    (k) => input[k] !== undefined && input[k] !== (d[k] ?? ''),
  );
  const have = new Set((d.attachmentIds ?? []).map(String));
  // An id is compared as the database writes it (lower-case hex): the schema accepts either case.
  const added = [...new Set(input.attachmentIds.map((x) => x.toLowerCase()))].filter((x) => !have.has(x));
  // I3: at most 20 files on the record, not only in one request.
  if (have.size + added.length > MAX_FILES)
    throw refuse([{ path: 'attachmentIds', message: `المرفقات لا تتجاوز ${MAX_FILES} ملفاً` }]);
  if (!changed.length && !added.length) return incomingView(d, r);
  const now = new Date();
  await withTransaction(async (session) => {
    const s = session ?? null;
    const set: Record<string, unknown> = {};
    for (const k of changed) set[k] = input[k];
    const res = await GovIncoming.updateOne(
      { _id: d._id, state: 'registered' },
      {
        ...(changed.length ? { $set: set } : {}),
        ...(added.length
          ? { $addToSet: { attachmentIds: { $each: added.map((x) => new Types.ObjectId(x)) } } }
          : {}),
      },
      inSession(s),
    );
    if (res.matchedCount !== 1) throw conflict('تغيّرت حالة القيد، أعد فتحه');
    if (added.length)
      await claimAttachments(added, INCOMING_FILE_OWNER, String(d._id), r.userId, session ?? undefined);
    if (changed.length)
      await incomingEvent(
        {
          incomingId: d._id,
          type: 'edited',
          note: changed.map((k) => EDIT_LABELS[k]).join('، '),
          r,
          at: now,
        },
        s,
      );
    if (added.length)
      await incomingEvent(
        { incomingId: d._id, type: 'files_added', note: `عدد الملفات: ${added.length}`, r, at: now },
        s,
      );
    await recordAudit(
      actorFrom(req),
      {
        action: 'update',
        resource: RESOURCE,
        resourceId: String(d._id),
        before: {
          ...Object.fromEntries(changed.map((k) => [k, d[k] ?? ''])),
          ...(added.length ? { files: have.size } : {}),
        },
        after: {
          ...Object.fromEntries(changed.map((k) => [k, input[k]])),
          ...(added.length ? { files: have.size + added.length } : {}),
        },
        meta: { code: d.code },
      },
      session ?? undefined,
    );
  });
  return getIncoming(req, id);
}

/** «إحالة إلى إدارة»: one department at a time; its managers are told (I6). */
export async function referIncoming(req: AuthedRequest, id: string, departmentId: string) {
  const r = requireIncomingWriter(req);
  const d = await loadOpen(r, id);
  if (d.referredDepartmentId && new Types.ObjectId(departmentId).equals(d.referredDepartmentId))
    throw conflict('المستند محال إلى هذه الإدارة');
  const target = await referralTarget(departmentId);
  const now = new Date();
  await withTransaction(async (session) => {
    const s = session ?? null;
    const res = await GovIncoming.updateOne(
      { _id: d._id, state: 'registered', referredDepartmentId: d.referredDepartmentId ?? null },
      { $set: { referredDepartmentId: new Types.ObjectId(departmentId), referredAt: now } },
      inSession(s),
    );
    if (res.matchedCount !== 1) throw conflict('تغيّرت حالة القيد، أعد فتحه');
    const before = d.referredDepartmentId ? await departmentNames([d.referredDepartmentId]) : null;
    await incomingEvent(
      {
        incomingId: d._id,
        type: 'referred',
        departmentId,
        note: before ? `بدلاً من ${before.get(String(d.referredDepartmentId)) ?? ''}` : '',
        r,
        at: now,
      },
      s,
    );
    await recordAudit(
      actorFrom(req),
      {
        action: 'update',
        resource: RESOURCE,
        resourceId: String(d._id),
        before: { referredDepartmentId: d.referredDepartmentId ? String(d.referredDepartmentId) : null },
        after: { referredDepartmentId: departmentId },
        meta: { code: d.code, departmentNameAr: target.nameAr },
      },
      session ?? undefined,
    );
  });
  await tellReferred(d, departmentId);
  return getIncoming(req, id);
}

/** «إلغاء القيد»: with its reason; the number stays with the record and is never given again (control 5; I5). */
export async function cancelIncoming(req: AuthedRequest, id: string, reason: string) {
  const r = requireIncomingWriter(req);
  const d = await loadVisible(r, id);
  if (d.state === 'cancelled') throw conflict('القيد ملغى من قبل، ويبقى رقمه معه');
  const now = new Date();
  await withTransaction(async (session) => {
    const s = session ?? null;
    await cancelCode(
      { code: d.code, documentType: GOV_INCOMING_DOCUMENT_TYPE, documentId: String(d._id) },
      reason,
      actorFrom(req),
      s,
      now,
    );
    const res = await GovIncoming.updateOne(
      { _id: d._id, state: 'registered' },
      {
        $set: {
          state: 'cancelled',
          cancelReason: reason,
          cancelledAt: now,
          cancelledBy: new Types.ObjectId(r.userId),
          cancelledByName: r.nameAr,
        },
      },
      inSession(s),
    );
    if (res.modifiedCount !== 1) throw conflict('تغيّرت حالة القيد، أعد فتحه');
    await incomingEvent({ incomingId: d._id, type: 'cancelled', note: reason, r, at: now }, s);
    await recordAudit(
      actorFrom(req),
      {
        action: 'transition',
        resource: RESOURCE,
        resourceId: String(d._id),
        before: { state: 'registered' },
        after: { state: 'cancelled', cancelReason: reason },
        meta: { code: d.code, from: 'registered', to: 'cancelled', reason },
      },
      session ?? undefined,
    );
  });
  return getIncoming(req, id);
}
