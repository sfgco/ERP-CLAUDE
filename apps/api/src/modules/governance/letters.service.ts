import {
  formatOutgoingNumber,
  GOV_DEPARTMENT_CODE,
  GOV_LETTER_EDITABLE,
  GOV_LETTER_EVENT_AR,
  GOV_LETTER_IMAGE_KEYS,
  GOV_LETTER_SETTING_KEYS,
  GOV_LETTER_STATE_AR,
  GOV_LETTER_STATES,
  GOV_LETTER_TEXT_FIELDS,
  govLetterTransition,
  normalizeArabic,
  SETTING_DEFINITIONS,
  type GovLetterActor,
  type GovLetterEditInput,
  type GovLetterInput,
  type GovLetterListQuery,
  type GovLetterNote,
  type GovLetterState,
  type GovLetterTransitionCode,
  type SettingKey,
  zodIssues,
} from '@eayni/shared';
import type { QueryFilter, Types } from 'mongoose';
import { withTransaction } from '../../db';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { getSetting, getSettingMeta, setSetting } from '../../core/settings/service';
import { Attachment } from '../../core/files/model';
import { claimAttachments } from '../../core/files/service';
import { User } from '../../core/auth/model';
import { Department } from '../../core/org/model';
import { OID, departmentNames, govReach, type GovReach } from './access';
import { refuse } from './errors';
import { GovLetter, GovLetterEvent, type GovLetterDoc } from './letters.model';
import { issueCode, objectIdsOf } from '../../core/coding';
import { LETTER_CODE_CLASSIFICATION, LETTER_DOCUMENT_TYPE, letterEvent } from './letters.numbers';

/**
 * «الخطابات الصادرة» [GOV; the reviewer's notes of 2026-12-20, GOV-r د; DECISIONS §34 «GOV-r — الخطابات الصادرة»].
 * - A department manager writes for the departments he manages, a member of Governance for Governance (the author);
 *   a staff member who manages nothing, the system admin and the executive do not write letters.
 * - The author edits a draft or a returned letter and submits it; a member of Governance who never wrote or edited its
 *   text returns it with a reason or forwards it; the executive returns it or approves it; one of its writers or the
 *   Governance manager cancels a draft (DECISIONS §50 FLW-22, the owner's decision of 2026-12-24, amending §34 L7, L9). The table is
 *   `GOV_LETTER_TRANSITIONS`.
 * - Governance reads every letter, a department manager his departments', the executive every letter forwarded to him.
 *   Anyone else gets 404.
 * - No number before approval [POL-ADM-001; DECISIONS §47 NUM2 G1–G2]: the executive's approval issues the letter's code
 *   `LTR-OUT-YYYY-NNN` from the coding service in the approval's transaction; until then the letter is «مسودة».
 * Every write is audited (`governance.letters`) and logged in the letter's own log, prints and downloads too.
 */

export const LETTER_SEAL_OWNER = 'gov_letter_seal';
const IMAGE_MIME_TYPES: readonly string[] = ['image/png', 'image/jpeg'];

export interface LetterReach extends GovReach {
  /** The departments the caller may write letters for. */
  authorDepartmentIds: string[];
}
export async function letterReach(req: AuthedRequest): Promise<LetterReach> {
  const r = govReach(req);
  let gov: string[] = [];
  if (r.member) {
    const d = await Department.findOne({ code: GOV_DEPARTMENT_CODE, deletedAt: null }).select('_id').lean();
    gov = d ? [String(d._id)] : [];
  }
  return { ...r, authorDepartmentIds: [...new Set([...r.managedDepartmentIds, ...gov])] };
}

/** The gate of «خطاب جديد» (403 before 400). */
export async function requireAuthor(req: AuthedRequest): Promise<LetterReach> {
  const r = await letterReach(req);
  if (!r.authorDepartmentIds.length)
    throw forbidden(
      r.executive
        ? 'الإدارة التنفيذية تعتمد الخطابات الصادرة ولا تنشئها'
        : 'إنشاء الخطابات الصادرة لمدراء الإدارات وقسم الحوكمة والرقابة فقط',
    );
  return r;
}

type Letter = GovLetterDoc & { _id: Types.ObjectId };
const isAuthor = (l: Pick<Letter, 'departmentId'>, r: LetterReach) =>
  r.authorDepartmentIds.includes(String(l.departmentId));
const canRead = (l: Letter, r: LetterReach) =>
  r.member || isAuthor(l, r) || String(l.createdBy) === r.userId || (r.executive && !!l.forwardedAt);

/** The labels of the letter's fields, as its log names an edit. */
const FIELD_LABELS: Record<'subject' | 'body' | 'attachmentsNote' | 'letterType', string> = {
  subject: 'الموضوع',
  body: 'نص الخطاب',
  attachmentsNote: 'المرفقات',
  letterType: 'نوع الصادر',
};
const TEXT_LABELS: readonly string[] = GOV_LETTER_TEXT_FIELDS.map((k) => FIELD_LABELS[k]);

/**
 * The letter's writers [DECISIONS §50 FLW-22]: its creator and every author who saved a change to its text. A letter
 * written before FLW-22 carries no `writerIds`: they are read from its append-only log — the edits whose note names the
 * subject or the body (the log has always named the fields an edit changed).
 */
async function writersOf(l: Letter): Promise<Set<string>> {
  const out = new Set<string>([String(l.createdBy)]);
  if (l.writerIds) {
    for (const w of l.writerIds) out.add(String(w));
    return out;
  }
  const edits = await GovLetterEvent.find({ letterId: l._id, type: 'edited' }).select('byUserId note').lean();
  for (const e of edits)
    if (e.byUserId && (e.note ?? '').split('، ').some((x) => TEXT_LABELS.includes(x)))
      out.add(String(e.byUserId));
  return out;
}

/**
 * Who may review a letter [FLW-22]: every active member of Governance — its staff and its manager — who did not write
 * its text. Empty when every member wrote or edited it: then nobody reviews it, and nothing overrides that.
 */
async function reviewersOf(writers: Set<string>): Promise<string[]> {
  const dept = await Department.findOne({ code: GOV_DEPARTMENT_CODE, deletedAt: null }).select('_id').lean();
  const or: QueryFilter<unknown>[] = [{ 'roles.role': { $in: ['gov_staff', 'gov_manager'] } }];
  if (dept)
    or.push(
      { departmentId: dept._id },
      { roles: { $elemMatch: { role: 'department_manager', departmentId: String(dept._id) } } },
    );
  const users = await User.find({ status: 'active', deletedAt: null, $or: or }).select('_id').lean();
  return users.map((u) => String(u._id)).filter((id) => !writers.has(id));
}

/**
 * Whether the caller is the given actor on this letter [DECISIONS §34 L7, L9 as amended by §50 FLW-22]: the review, the
 * raise and the return are a member's of Governance who never wrote or edited the text — the executive's return and
 * approval on the same condition (our ruling, مؤقت حتى اعتماد المالك); a draft or a returned letter is cancelled by any
 * of its writers who still writes for its department, or by the Governance manager (the returned letter and another
 * department's letter: مؤقت حتى اعتماد المالك). Editing stays every author's (L7).
 */
function actsAs(actor: GovLetterActor, l: Letter, r: LetterReach, writers: Set<string>): boolean {
  if (actor === 'author') return isAuthor(l, r);
  if (actor === 'writer') return (writers.has(r.userId) && isAuthor(l, r)) || r.manager;
  if (actor === 'governance') return r.member && !writers.has(r.userId);
  return r.executive && !writers.has(r.userId);
}
const ACTOR_REFUSAL: Record<GovLetterActor, string> = {
  author: 'هذه الخطوة لكاتب الخطاب من مدراء إدارته',
  writer: 'إلغاء الخطاب لمن كتب نصه أو عدّله أو لمدير الحوكمة والرقابة فقط',
  governance: 'مراجعة الخطاب لقسم الحوكمة والرقابة، ولا يراجع العضو خطاباً كتبه',
  executive: 'اعتماد الخطاب أو إعادته للإدارة التنفيذية فقط',
};
/** FLW-22: the caller holds the role of the step but wrote or edited the letter's text. */
const WRITER_REFUSAL: Partial<Record<GovLetterActor, string>> = {
  governance:
    'لا يراجع العضو خطاباً كتبه أو عدّل نصه، ولا يرفعه للإدارة التنفيذية ولا يعيده: يراجعه عضو في الحوكمة والرقابة لم يعدّل نصه',
  executive: 'لا يعتمد الخطاب ولا يعيده من كتب نصه أو عدّله',
};
function refusalOf(actor: GovLetterActor, r: LetterReach, writers: Set<string>) {
  const byRole = (actor === 'governance' && r.member) || (actor === 'executive' && r.executive);
  if (byRole && writers.has(r.userId)) return forbidden(WRITER_REFUSAL[actor]!, 'gov_letter_writer');
  return forbidden(ACTOR_REFUSAL[actor]);
}

async function loadVisible(req: AuthedRequest, id: string) {
  if (!OID.test(id)) throw notFound('الخطاب غير موجود');
  const [l, r] = await Promise.all([
    GovLetter.findById(id).lean() as unknown as Promise<Letter | null>,
    letterReach(req),
  ]);
  if (!l || !canRead(l, r)) throw notFound('الخطاب غير موجود');
  return { l, r };
}

/**
 * «سجل الترميز» [DECISIONS §52 ز]: of these letters, those whose page the caller opens — the page's own check (`canRead`),
 * one query for all the rows.
 */
export async function openableLetterIds(req: AuthedRequest, ids: readonly string[]): Promise<Set<string>> {
  const valid = objectIdsOf(ids);
  if (!valid.length) return new Set();
  const [letters, r] = await Promise.all([
    GovLetter.find({ _id: { $in: valid } })
      .select('departmentId createdBy forwardedAt')
      .lean() as unknown as Promise<Letter[]>,
    letterReach(req),
  ]);
  return new Set(letters.filter((l) => canRead(l, r)).map((l) => String(l._id)));
}

/** The gate of a step on a letter: 404 when the letter is out of sight, 403 with the reason when the step is someone else's. */
export async function requireStep(
  req: AuthedRequest,
  id: string,
  step: GovLetterTransitionCode | 'edit' | 'return_any',
) {
  const { l, r } = await loadVisible(req, id);
  let actor: GovLetterActor;
  if (step === 'edit') actor = 'author';
  else if (step === 'return_any') actor = l.state === 'with_executive' ? 'executive' : 'governance';
  else actor = govLetterTransition(step)!.by;
  const writers = await writersOf(l);
  if (!actsAs(actor, l, r, writers)) throw refusalOf(actor, r, writers);
  return { l, r, writers };
}

// ---- Views -----------------------------------------------------------------------------------------------------
const gregorianFmt = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  timeZone: 'Asia/Riyadh',
  year: 'numeric',
  month: 'long',
  day: 'numeric',
});
const hijriFmt = new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-latn', {
  timeZone: 'Asia/Riyadh',
  year: 'numeric',
  month: 'long',
  day: 'numeric',
});
/** «التاريخ»: Gregorian, with the Hijri beside it. */
export const letterDates = (d: Date) => ({
  gregorianAr: `${gregorianFmt.format(d)}م`,
  hijriAr: hijriFmt.format(d),
});

/**
 * The number a letter shows [DECISIONS §47 NUM2 G1–G3]: its code once approved (a letter approved before the policy keeps
 * its `NNNNN/ع`); «مسودة» — no number — at every step before; none on a cancelled letter.
 */
export function numberOf(l: Pick<Letter, 'state' | 'outgoing'>) {
  if (l.state === 'approved' && l.outgoing?.seq)
    return {
      label: l.outgoing.label ?? formatOutgoingNumber(l.outgoing.seq),
      status: 'approved' as const,
      date: l.outgoing.date ?? null,
    };
  return {
    label: null,
    status: l.state === 'cancelled' ? ('none' as const) : ('draft' as const),
    date: null,
  };
}

function rowOf(l: Letter, names: Map<string, string>) {
  const n = numberOf(l);
  return {
    _id: String(l._id),
    departmentId: String(l.departmentId),
    departmentNameAr: names.get(String(l.departmentId)) ?? '',
    subject: l.subject,
    letterType: l.letterType ?? '',
    state: l.state as GovLetterState,
    stateAr: GOV_LETTER_STATE_AR[l.state as GovLetterState],
    number: n.label,
    numberStatus: n.status,
    date: n.date,
    ...(n.date ? letterDates(new Date(n.date)) : { gregorianAr: '', hijriAr: '' }),
    createdByName: l.createdByName,
    createdAt: l.createdAt ?? null,
    approvedAt: l.approvedAt ?? null,
  };
}

async function letterView(l: Letter, r: LetterReach) {
  const [names, events, writers] = await Promise.all([
    departmentNames([l.departmentId]),
    GovLetterEvent.find({ letterId: l._id }).sort({ at: 1, _id: 1 }).lean(),
    writersOf(l),
  ]);
  const state = l.state as GovLetterState;
  const step = (code: GovLetterTransitionCode) => {
    const t = govLetterTransition(code)!;
    return t.from.includes(state) && actsAs(t.by, l, r, writers);
  };
  // FLW-22: before and during the review, whether anyone may review it at all.
  const open = (['draft', 'returned', 'in_review'] as GovLetterState[]).includes(state);
  const noReviewer = open && !(await reviewersOf(writers)).length;
  const notes: GovLetterNote[] = [];
  if (noReviewer) notes.push('no_reviewer');
  else if (writers.has(r.userId) && ((r.member && open) || (r.executive && state === 'with_executive')))
    notes.push('writer');
  const cancelable = govLetterTransition('cancel')!.from.includes(state);
  if (cancelable && isAuthor(l, r) && !step('cancel')) notes.push('cancel_by_writer');
  // The writers' names, as the log recorded them (the creator first).
  const nameOf = new Map<string, string>([[String(l.createdBy), l.createdByName]]);
  for (const e of events)
    if (e.byUserId && e.byName && !nameOf.has(String(e.byUserId))) nameOf.set(String(e.byUserId), e.byName);
  return {
    ...rowOf(l, names),
    body: l.body,
    attachmentsNote: l.attachmentsNote ?? '',
    approvedByName: l.approvedByName ?? null,
    returnReason: state === 'returned' ? (l.returnReason ?? '') : null,
    /** Whether the signature and stamp were placed on it (after approval only); the images themselves are never sent here. */
    sealed:
      state === 'approved'
        ? { signature: !!l.seal?.signatureAttachmentId, stamp: !!l.seal?.stampAttachmentId }
        : null,
    events: events.map((e) => ({
      type: e.type,
      typeAr: GOV_LETTER_EVENT_AR[e.type] ?? e.type,
      number: e.number ?? '',
      note: e.note ?? '',
      byName: e.byName ?? '',
      at: e.at,
    })),
    /** FLW-22: who wrote the letter's text — its creator, then whoever edited it. */
    writers: [...writers].map((id) => nameOf.get(id) ?? '').filter(Boolean),
    /** Why a step is hidden from the caller (the API refuses it). */
    notes,
    can: {
      edit: GOV_LETTER_EDITABLE.includes(state) && isAuthor(l, r),
      submit: step('submit') && !noReviewer,
      return: step('return') || step('exec_return'),
      forward: step('forward'),
      approve: step('approve'),
      cancel: step('cancel'),
    },
  };
}

// ---- «نوع الصادر» ------------------------------------------------------------------------------------------------
async function checkType(letterType: string) {
  const types = ((await getSetting('governance.letters.types')) ?? []) as string[];
  if (!types.length) {
    if (letterType)
      throw refuse([
        {
          path: 'letterType',
          message: 'قائمة أنواع الصادر فارغة حتى يعبئها مدير الحوكمة والرقابة؛ اترك النوع فارغاً',
        },
      ]);
    return;
  }
  if (!letterType) throw refuse([{ path: 'letterType', message: 'اختر نوع الصادر' }]);
  if (!types.includes(letterType))
    throw refuse([{ path: 'letterType', message: 'نوع الصادر غير موجود في القائمة' }]);
}

const searchTextOf = (l: { subject: string; body: string; letterType?: string; createdByName?: string }) =>
  normalizeArabic(
    [l.subject, l.letterType, l.createdByName, l.body.slice(0, 2000)].filter(Boolean).join(' '),
  ).toLowerCase();

// ---- «خطاب جديد» ---------------------------------------------------------------------------------------------------
export async function createLetter(req: AuthedRequest, input: GovLetterInput) {
  const r = await requireAuthor(req);
  let departmentId = input.departmentId;
  if (departmentId && !r.authorDepartmentIds.includes(departmentId))
    throw refuse([{ path: 'departmentId', message: 'تكتب الخطابات الصادرة لإدارتك فقط' }]);
  if (!departmentId) {
    if (r.authorDepartmentIds.length > 1)
      throw refuse([{ path: 'departmentId', message: 'اختر الإدارة التي يصدر عنها الخطاب' }]);
    departmentId = r.authorDepartmentIds[0];
  }
  await checkType(input.letterType);
  const now = new Date();
  const doc = await withTransaction(async (session) => {
    const s = session ?? null;
    const [created] = await GovLetter.create(
      [
        {
          departmentId,
          subject: input.subject,
          body: input.body,
          attachmentsNote: input.attachmentsNote,
          letterType: input.letterType,
          state: 'draft',
          createdBy: r.userId,
          createdByName: r.nameAr,
          writerIds: [r.userId],
          searchText: searchTextOf({ ...input, createdByName: r.nameAr }),
        },
      ],
      s ? { session: s } : {},
    );
    await letterEvent(
      { letterId: created._id, type: 'created', byUserId: r.userId, byName: r.nameAr, at: now },
      s,
    );
    await recordAudit(
      actorFrom(req),
      {
        action: 'create',
        resource: 'governance.letters',
        resourceId: String(created._id),
        after: { departmentId, subject: input.subject, letterType: input.letterType },
      },
      s ?? undefined,
    );
    return created._id;
  });
  return getLetter(req, String(doc));
}

// ---- Lists and one letter ----------------------------------------------------------------------------------------
export async function listLetters(req: AuthedRequest, q: GovLetterListQuery) {
  const r = await letterReach(req);
  const filter: QueryFilter<unknown> = {};
  if (!r.member) {
    const or: QueryFilter<unknown>[] = [{ createdBy: r.userId }];
    if (r.authorDepartmentIds.length) or.push({ departmentId: { $in: r.authorDepartmentIds } });
    if (r.executive) or.push({ forwardedAt: { $ne: null } });
    filter.$or = or;
  }
  if (q.state) filter.state = q.state;
  if (q.departmentId) filter.departmentId = q.departmentId;
  if (q.q)
    filter.searchText = {
      $regex: normalizeArabic(q.q)
        .toLowerCase()
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    };
  const [rows, total] = await Promise.all([
    GovLetter.find(filter)
      .sort({ createdAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    GovLetter.countDocuments(filter),
  ]);
  const names = await departmentNames(rows.map((l) => l.departmentId));
  return {
    items: rows.map((l) => rowOf(l as unknown as Letter, names)),
    total,
    page: q.page,
    limit: q.limit,
  };
}

export async function getLetter(req: AuthedRequest, id: string) {
  const { l, r } = await loadVisible(req, id);
  return letterView(l, r);
}

/** What the letter screens need: who the caller is here, the departments he writes for, the types list. */
export async function lettersMeta(req: AuthedRequest) {
  const r = await letterReach(req);
  const [names, types] = await Promise.all([
    departmentNames(r.authorDepartmentIds),
    getSetting('governance.letters.types'),
  ]);
  return {
    author: r.authorDepartmentIds.length > 0,
    governance: r.member,
    executive: r.executive,
    reader: r.member || r.executive || r.authorDepartmentIds.length > 0,
    departments: r.authorDepartmentIds.map((id) => ({ id, nameAr: names.get(id) ?? '' })),
    types: (types ?? []) as string[],
    states: GOV_LETTER_STATES.map((code) => ({ code, labelAr: GOV_LETTER_STATE_AR[code] })),
  };
}

// ---- Edit -------------------------------------------------------------------------------------------------------
export async function editLetter(req: AuthedRequest, id: string, input: GovLetterEditInput) {
  const { l, r, writers } = await requireStep(req, id, 'edit');
  if (!GOV_LETTER_EDITABLE.includes(l.state as GovLetterState))
    throw conflict('يُعدَّل الخطاب وهو مسودة أو معاد للتعديل فقط');
  if (input.letterType !== (l.letterType ?? '')) await checkType(input.letterType);
  const fields = ['subject', 'body', 'attachmentsNote', 'letterType'] as const;
  const changed = fields.filter((k) => (input[k] ?? '') !== ((l as Record<string, unknown>)[k] ?? ''));
  if (!changed.length) return letterView(l, r);
  // FLW-22: a change to the subject or the body makes the editor one of the letter's writers, for good. A letter
  // written before FLW-22 takes the writers its log names along with him.
  const wrote = changed.some((k) => (GOV_LETTER_TEXT_FIELDS as readonly string[]).includes(k));
  const all = [...new Set([...writers, r.userId])];
  // The audit records the writers before and after whenever the stored list changes: a new writer, or an older letter
  // whose list this edit creates (even when its log already named the editor).
  const writerIds = wrote && (!l.writerIds || !writers.has(r.userId)) ? all : null;
  const now = new Date();
  await withTransaction(async (session) => {
    const s = session ?? null;
    const res = await GovLetter.updateOne(
      { _id: l._id, state: { $in: GOV_LETTER_EDITABLE } },
      {
        $set: {
          subject: input.subject,
          body: input.body,
          attachmentsNote: input.attachmentsNote,
          letterType: input.letterType,
          searchText: searchTextOf({ ...input, createdByName: l.createdByName }),
        },
        // Added, never set: two first edits of an older letter at once never drop a writer.
        ...(wrote ? { $addToSet: { writerIds: { $each: all } } } : {}),
      },
      s ? { session: s } : {},
    );
    if (res.matchedCount !== 1) throw conflict('تغيّرت حالة الخطاب، أعد فتحه');
    await letterEvent(
      {
        letterId: l._id,
        type: 'edited',
        note: changed.map((k) => FIELD_LABELS[k]).join('، '),
        byUserId: r.userId,
        byName: r.nameAr,
        at: now,
      },
      s,
    );
    await recordAudit(
      actorFrom(req),
      {
        action: 'update',
        resource: 'governance.letters',
        resourceId: String(l._id),
        before: {
          ...Object.fromEntries(changed.map((k) => [k, (l as Record<string, unknown>)[k] ?? ''])),
          // The stored list: none on an older letter (its writers were then read from its log).
          ...(writerIds ? { writerIds: l.writerIds ? l.writerIds.map(String) : null } : {}),
        },
        after: {
          ...Object.fromEntries(changed.map((k) => [k, input[k]])),
          ...(writerIds ? { writerIds } : {}),
        },
      },
      s ?? undefined,
    );
  });
  return getLetter(req, id);
}

// ---- Steps ------------------------------------------------------------------------------------------------------
async function executiveUserIds(): Promise<string[]> {
  const rows = await User.find({ status: 'active', deletedAt: null, 'roles.role': 'executive' })
    .select('_id')
    .lean();
  return rows.map((u) => String(u._id));
}

async function move(req: AuthedRequest, id: string, code: GovLetterTransitionCode, reason?: string) {
  const { l, r, writers } = await requireStep(req, id, code);
  const t = govLetterTransition(code)!;
  if (!t.from.includes(l.state as GovLetterState))
    throw conflict(`لا يمكن «${t.labelAr}» والخطاب ${GOV_LETTER_STATE_AR[l.state as GovLetterState]}`);
  if (t.reason && !reason?.trim()) throw refuse([{ path: 'reason', message: 'اذكر سبب الإعادة' }]);
  // FLW-22: a letter goes to review only when a member of Governance who did not write its text is there to review it;
  // otherwise it stays where its writer or the Governance manager may still cancel it (مؤقت حتى اعتماد المالك).
  const reviewers = code === 'submit' ? await reviewersOf(writers) : [];
  if (code === 'submit' && !reviewers.length)
    throw new AppError(
      409,
      'gov_letter_no_reviewer',
      'كل أعضاء الحوكمة والرقابة كتبوا نص هذا الخطاب أو عدّلوه، ولا يراجع الخطاب من عدّل نصه؛ فلا يُرسل للمراجعة',
    );
  const now = new Date();
  const set: Record<string, unknown> = { state: t.to };
  if (t.reason) set.returnReason = reason;
  if (code === 'forward' && !l.forwardedAt) set.forwardedAt = now;
  const eventType: Record<GovLetterTransitionCode, string> = {
    submit: 'submitted',
    return: 'returned',
    forward: 'forwarded',
    exec_return: 'exec_returned',
    approve: 'approved',
    cancel: 'cancelled',
  };
  await withTransaction(async (session) => {
    const s = session ?? null;
    if (code === 'approve') {
      // POL-ADM-001 «متى يصدر»: the code is issued at the final approval, in its transaction — a rolled-back approval takes
      // no number, and two approvals at once never share one (DECISIONS §47 NUM2 G1).
      const issued = await issueCode(
        {
          classification: LETTER_CODE_CLASSIFICATION,
          documentType: LETTER_DOCUMENT_TYPE,
          documentId: String(l._id),
          title: l.subject,
          departmentId: String(l.departmentId),
          link: `/governance/letters/${l._id}`,
        },
        actorFrom(req),
        s,
        now,
      );
      set.outgoing = { year: issued.year, seq: issued.seq, label: issued.code, date: now };
      set.searchText = `${searchTextOf(l)} ${issued.code.toLowerCase()}`;
      set.approvedAt = now;
      set.approvedBy = r.userId;
      set.approvedByName = r.nameAr;
      const [signature, stamp] = await Promise.all([
        getSetting('governance.letters.signatureAttachmentId'),
        getSetting('governance.letters.stampAttachmentId'),
      ]);
      set.seal = { signatureAttachmentId: signature ?? null, stampAttachmentId: stamp ?? null };
    }
    // A reviewer's or the executive's step holds only while he is still none of its writers (FLW-22).
    const byWriterGuard = t.by === 'governance' || t.by === 'executive';
    const res = await GovLetter.updateOne(
      { _id: l._id, state: l.state, ...(byWriterGuard ? { writerIds: { $ne: r.userId } } : {}) },
      { $set: set },
      s ? { session: s } : {},
    );
    if (res.modifiedCount !== 1) throw conflict('تغيّرت حالة الخطاب، أعد فتحه');
    await letterEvent(
      {
        letterId: l._id,
        type: eventType[code],
        number: code === 'approve' ? (set.outgoing as { label: string }).label : undefined,
        note: reason,
        byUserId: r.userId,
        byName: r.nameAr,
        at: now,
      },
      s,
    );
    await recordAudit(
      actorFrom(req),
      {
        action: code === 'approve' ? 'approve' : 'transition',
        resource: 'governance.letters',
        resourceId: String(l._id),
        before: { state: l.state },
        after: {
          state: t.to,
          ...(code === 'approve' ? { number: (set.outgoing as { label: string }).label } : {}),
        },
        meta: { transition: code },
      },
      s ?? undefined,
    );
  });
  // The hand-offs, each told to whoever acts next.
  const link = `/governance/letters/${l._id}`;
  const bodyAr = l.subject;
  if (code === 'submit')
    await notify({
      // The members who may review it: none of its writers (FLW-22).
      userIds: reviewers,
      type: 'gov.letter.submitted',
      bodyAr,
      link,
      data: { letterId: String(l._id) },
    });
  if (code === 'forward')
    await notify({
      userIds: await executiveUserIds(),
      type: 'gov.letter.forwarded',
      bodyAr,
      link,
      data: { letterId: String(l._id) },
    });
  if (code === 'return' || code === 'exec_return')
    await notify({
      userIds: [String(l.createdBy)],
      type: 'gov.letter.returned',
      bodyAr: `${bodyAr} — ${reason}`,
      link,
      data: { letterId: String(l._id) },
    });
  if (code === 'approve')
    await notify({
      userIds: [String(l.createdBy)],
      type: 'gov.letter.approved',
      bodyAr: `${(set.outgoing as { label: string }).label} — ${bodyAr}`,
      link,
      data: { letterId: String(l._id) },
    });
  return getLetter(req, id);
}
export const submitLetter = (req: AuthedRequest, id: string) => move(req, id, 'submit');
export const forwardLetter = (req: AuthedRequest, id: string) => move(req, id, 'forward');
export const approveLetter = (req: AuthedRequest, id: string) => move(req, id, 'approve');
export const cancelLetter = (req: AuthedRequest, id: string) => move(req, id, 'cancel');
/** «إعادة للتعديل»: Governance's on a letter under review, the executive's on a letter awaiting approval. */
export async function returnLetter(req: AuthedRequest, id: string, reason: string) {
  const { l } = await requireStep(req, id, 'return_any');
  return move(req, id, l.state === 'with_executive' ? 'exec_return' : 'return', reason);
}

/** A print or a download, logged and audited [owner's note: «سجل كامل لكل خطاب … طباعة، تنزيل»]. */
export async function logOutput(req: AuthedRequest, l: Letter, kind: 'printed' | 'downloaded') {
  const r = govReach(req);
  const n = numberOf(l);
  await letterEvent({
    letterId: l._id,
    type: kind,
    number: n.label ?? undefined,
    byUserId: r.userId,
    byName: r.nameAr,
  });
  await recordAudit(actorFrom(req), {
    action: kind === 'printed' ? 'view' : 'download',
    resource: 'governance.letters',
    resourceId: String(l._id),
    meta: { output: kind === 'printed' ? 'print' : 'docx', number: n.label },
  });
}
export async function loadForOutput(req: AuthedRequest, id: string) {
  return (await loadVisible(req, id)).l;
}

// ---- «إعدادات الخطابات الصادرة» — the Governance manager's ---------------------------------------------------------
async function imageRow(id: unknown) {
  if (!id) return null;
  const a = await Attachment.findById(id).select('originalName uploadedAt').lean();
  return a ? { fileName: a.originalName, uploadedAt: a.uploadedAt ?? null } : null;
}
export async function listLetterSettings(req: AuthedRequest) {
  const r = govReach(req);
  if (!r.member && !r.executive)
    throw forbidden('إعدادات الحوكمة والرقابة لقسم الحوكمة والرقابة والإدارة التنفيذية فقط');
  return {
    canEdit: r.manager,
    items: await Promise.all(
      GOV_LETTER_SETTING_KEYS.map(async (key) => {
        const def = SETTING_DEFINITIONS[key as SettingKey];
        const m = await getSettingMeta(key as SettingKey);
        const image = (GOV_LETTER_IMAGE_KEYS as readonly string[]).includes(key);
        // An image is never sent: only whether one is set, its file name and when it was uploaded.
        return {
          key,
          labelAr: def.labelAr,
          descriptionAr: def.descriptionAr ?? '',
          kind: image
            ? 'image'
            : Array.isArray(def.default)
              ? 'list'
              : typeof def.default === 'number'
                ? 'number'
                : 'text',
          value: image ? null : m.value,
          image: image ? await imageRow(m.value) : undefined,
          provisional: !!m.provisional,
        };
      }),
    ),
  };
}
export async function setLetterSetting(req: AuthedRequest, key: string, value: unknown) {
  const r = govReach(req);
  if (!r.manager) throw forbidden('هذه الخطوة لمدير الحوكمة والرقابة فقط: تعديل إعدادات الخطابات الصادرة');
  if (!(GOV_LETTER_SETTING_KEYS as readonly string[]).includes(key)) throw notFound('الإعداد غير موجود');
  if (value === undefined) throw refuse([{ path: 'value', message: 'القيمة مطلوبة' }]);
  const def = SETTING_DEFINITIONS[key as SettingKey];
  const parsed = def.schema.safeParse(value);
  if (!parsed.success)
    throw refuse(
      zodIssues(parsed.error.issues).map((i) => ({ path: ['value', ...i.path].join('.'), message: i.message })),
      'القيمة غير صحيحة',
    );
  if ((GOV_LETTER_IMAGE_KEYS as readonly string[]).includes(key) && parsed.data) {
    const id = parsed.data as string;
    const before = await getSetting(key as SettingKey);
    if (id !== before) {
      const att = await Attachment.findOne({ _id: id, status: 'uploaded', deletedAt: null })
        .select('mimeType')
        .lean();
      if (!att || !IMAGE_MIME_TYPES.includes(att.mimeType))
        throw badRequest('الصورة PNG أو JPEG مرفوعة', [{ path: 'value', message: 'ارفع صورة PNG أو JPEG' }]);
      // A private file of the letters' settings: nobody reads it through the files route but its uploader (the platform's
      // rule); it is never deleted, since approved letters keep it.
      await claimAttachments([id], LETTER_SEAL_OWNER, key, req.auth.user._id);
    }
  }
  await setSetting(key as SettingKey, parsed.data as never, actorFrom(req));
  return listLetterSettings(req);
}
