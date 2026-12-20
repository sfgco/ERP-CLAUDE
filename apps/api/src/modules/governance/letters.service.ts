import {
  formatOutgoingNumber,
  GOV_DEPARTMENT_CODE,
  GOV_LETTER_EDITABLE,
  GOV_LETTER_EVENT_AR,
  GOV_LETTER_HOLDER,
  GOV_LETTER_IMAGE_KEYS,
  GOV_LETTER_SETTING_KEYS,
  GOV_LETTER_STATE_AR,
  GOV_LETTER_STATES,
  govLetterTransition,
  normalizeArabic,
  SETTING_DEFINITIONS,
  type GovLetterActor,
  type GovLetterEditInput,
  type GovLetterInput,
  type GovLetterListQuery,
  type GovLetterState,
  type GovLetterTransitionCode,
  type SettingKey,
} from '@eayni/shared';
import type { FilterQuery } from 'mongoose';
import { withTransaction } from '../../db';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { getSetting, getSettingMeta, setSetting } from '../../core/settings/service';
import { Attachment } from '../../core/files/model';
import { claimAttachments } from '../../core/files/service';
import { User } from '../../core/auth/model';
import { Department } from '../../core/org/model';
import { OID, departmentNames, governanceUserIds, govReach, type GovReach } from './access';
import { refuse } from './errors';
import { GovLetter, GovLetterEvent, type GovLetterDoc } from './letters.model';
import { approveNumber, expireHolds, holdNumber, letterEvent, releaseNumber } from './letters.numbers';

/**
 * «الخطابات الصادرة» [GOV; the reviewer's notes of 2026-12-20, GOV-r د; DECISIONS §34 «GOV-r — الخطابات الصادرة»].
 * - A department manager writes for the departments he manages, a member of Governance for Governance (the author);
 *   a staff member who manages nothing, the system admin and the executive do not write letters.
 * - The author edits a draft or a returned letter and submits it; a member of Governance — never on a letter he wrote —
 *   returns it with a reason or forwards it; the executive returns it or approves it. The table is `GOV_LETTER_TRANSITIONS`.
 * - Governance reads every letter, a department manager his departments', the executive every letter forwarded to him.
 *   Anyone else gets 404.
 * - A draft holds the next outgoing number at once (`letters.numbers.ts`); approval needs a live hold — when it ended,
 *   whoever has the letter in hand holds a new number first.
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

type Letter = GovLetterDoc & { _id: unknown };
const isAuthor = (l: Pick<Letter, 'departmentId'>, r: LetterReach) =>
  r.authorDepartmentIds.includes(String(l.departmentId));
const canRead = (l: Letter, r: LetterReach) =>
  r.member || isAuthor(l, r) || String(l.createdBy) === r.userId || (r.executive && !!l.forwardedAt);
/** Whether the caller is the given actor on this letter. */
function actsAs(actor: GovLetterActor, l: Letter, r: LetterReach): boolean {
  if (actor === 'author') return isAuthor(l, r);
  if (actor === 'governance') return r.member && String(l.createdBy) !== r.userId;
  return r.executive;
}
const ACTOR_REFUSAL: Record<GovLetterActor, string> = {
  author: 'هذه الخطوة لكاتب الخطاب من مدراء إدارته',
  governance: 'مراجعة الخطاب لقسم الحوكمة والرقابة، ولا يراجع العضو خطاباً كتبه',
  executive: 'اعتماد الخطاب أو إعادته للإدارة التنفيذية فقط',
};

async function loadVisible(req: AuthedRequest, id: string, now = new Date()) {
  if (!OID.test(id)) throw notFound('الخطاب غير موجود');
  await expireHolds(now);
  const [l, r] = await Promise.all([
    GovLetter.findById(id).lean() as unknown as Promise<Letter | null>,
    letterReach(req),
  ]);
  if (!l || !canRead(l, r)) throw notFound('الخطاب غير موجود');
  return { l, r };
}

/** The gate of a step on a letter: 404 when the letter is out of sight, 403 with the reason when the step is someone else's. */
export async function requireStep(
  req: AuthedRequest,
  id: string,
  step: GovLetterTransitionCode | 'edit' | 'hold' | 'return_any',
) {
  const { l, r } = await loadVisible(req, id);
  let actor: GovLetterActor | null;
  if (step === 'edit') actor = 'author';
  else if (step === 'hold') {
    actor = GOV_LETTER_HOLDER[l.state as GovLetterState];
    if (!actor) throw conflict('لا يُحجز رقم لخطاب معتمد أو ملغى');
  }
  else if (step === 'return_any') actor = l.state === 'with_executive' ? 'executive' : 'governance';
  else actor = govLetterTransition(step)!.by;
  if (!actsAs(actor, l, r)) throw forbidden(ACTOR_REFUSAL[actor]);
  return { l, r };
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

/** The number a letter shows: its final number once approved, its live hold before that, none otherwise. */
export function numberOf(l: Pick<Letter, 'state' | 'hold' | 'outgoing'>, now = new Date()) {
  if (l.state === 'approved' && l.outgoing?.seq)
    return {
      label: l.outgoing.label ?? formatOutgoingNumber(l.outgoing.seq),
      status: 'approved' as const,
      date: l.outgoing.date ?? null,
      heldUntil: null,
    };
  if (l.hold && l.hold.heldUntil > now)
    return {
      label: formatOutgoingNumber(l.hold.seq),
      status: 'held' as const,
      date: l.hold.heldAt,
      heldUntil: l.hold.heldUntil,
    };
  return { label: null, status: 'none' as const, date: null, heldUntil: null };
}

function rowOf(l: Letter, names: Map<string, string>, now = new Date()) {
  const n = numberOf(l, now);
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
    heldUntil: n.heldUntil,
    date: n.date,
    ...(n.date ? letterDates(new Date(n.date)) : { gregorianAr: '', hijriAr: '' }),
    createdByName: l.createdByName,
    createdAt: l.createdAt ?? null,
    approvedAt: l.approvedAt ?? null,
  };
}

async function letterView(l: Letter, r: LetterReach, now = new Date()) {
  const names = await departmentNames([l.departmentId]);
  const events = await GovLetterEvent.find({ letterId: l._id }).sort({ at: 1, _id: 1 }).lean();
  const state = l.state as GovLetterState;
  const step = (code: GovLetterTransitionCode) => {
    const t = govLetterTransition(code)!;
    return t.from.includes(state) && actsAs(t.by, l, r);
  };
  const n = numberOf(l, now);
  const holder = GOV_LETTER_HOLDER[state];
  return {
    ...rowOf(l, names, now),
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
    can: {
      edit: GOV_LETTER_EDITABLE.includes(state) && isAuthor(l, r),
      submit: step('submit'),
      return: step('return') || step('exec_return'),
      forward: step('forward'),
      approve: step('approve'),
      cancel: step('cancel'),
      hold: n.status === 'none' && !!holder && actsAs(holder, l, r),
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
  // Before the transaction: the numbers whose hold ended are free for this draft (see `holdNumber`).
  await expireHolds(now);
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
          searchText: searchTextOf({ ...input, createdByName: r.nameAr }),
        },
      ],
      s ? { session: s } : {},
    );
    await letterEvent(
      { letterId: created._id, type: 'created', byUserId: r.userId, byName: r.nameAr, at: now },
      s,
    );
    // «المسودة تحجز الرقم»: the draft takes its number at once.
    await holdNumber(created._id, { userId: r.userId, name: r.nameAr }, now, ['draft'], s);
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
  const now = new Date();
  await expireHolds(now);
  const r = await letterReach(req);
  const filter: FilterQuery<unknown> = {};
  if (!r.member) {
    const or: FilterQuery<unknown>[] = [{ createdBy: r.userId }];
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
    items: rows.map((l) => rowOf(l as unknown as Letter, names, now)),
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
    holdHours: (await getSetting('governance.letters.holdHours')) as number,
    states: GOV_LETTER_STATES.map((code) => ({ code, labelAr: GOV_LETTER_STATE_AR[code] })),
  };
}

// ---- Edit -------------------------------------------------------------------------------------------------------
export async function editLetter(req: AuthedRequest, id: string, input: GovLetterEditInput) {
  const { l, r } = await requireStep(req, id, 'edit');
  if (!GOV_LETTER_EDITABLE.includes(l.state as GovLetterState))
    throw conflict('يُعدَّل الخطاب وهو مسودة أو معاد للتعديل فقط');
  if (input.letterType !== (l.letterType ?? '')) await checkType(input.letterType);
  const fields = ['subject', 'body', 'attachmentsNote', 'letterType'] as const;
  const changed = fields.filter((k) => (input[k] ?? '') !== ((l as Record<string, unknown>)[k] ?? ''));
  if (!changed.length) return letterView(l, r);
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
      },
      s ? { session: s } : {},
    );
    if (res.matchedCount !== 1) throw conflict('تغيّرت حالة الخطاب، أعد فتحه');
    const labels: Record<(typeof fields)[number], string> = {
      subject: 'الموضوع',
      body: 'نص الخطاب',
      attachmentsNote: 'المرفقات',
      letterType: 'نوع الصادر',
    };
    await letterEvent(
      {
        letterId: l._id,
        type: 'edited',
        note: changed.map((k) => labels[k]).join('، '),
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
        before: Object.fromEntries(changed.map((k) => [k, (l as Record<string, unknown>)[k] ?? ''])),
        after: Object.fromEntries(changed.map((k) => [k, input[k]])),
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
  const { l, r } = await requireStep(req, id, code);
  const t = govLetterTransition(code)!;
  if (!t.from.includes(l.state as GovLetterState))
    throw conflict(`لا يمكن «${t.labelAr}» والخطاب ${GOV_LETTER_STATE_AR[l.state as GovLetterState]}`);
  if (t.reason && !reason?.trim()) throw refuse([{ path: 'reason', message: 'اذكر سبب الإعادة' }]);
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
      // «حجز الرقم»: approval within the hold — the number becomes final atomically, or the approval is refused.
      const num = l.hold ? await approveNumber(l._id, l.hold, now, s) : null;
      if (!num) throw conflict('انتهى حجز رقم الصادر قبل الاعتماد؛ احجز رقماً جديداً للخطاب ثم اعتمده');
      const label = formatOutgoingNumber(num.seq);
      set.outgoing = { year: num.year, seq: num.seq, label, date: l.hold!.heldAt };
      set.approvedAt = now;
      set.approvedBy = r.userId;
      set.approvedByName = r.nameAr;
      const [signature, stamp] = await Promise.all([
        getSetting('governance.letters.signatureAttachmentId'),
        getSetting('governance.letters.stampAttachmentId'),
      ]);
      set.seal = { signatureAttachmentId: signature ?? null, stampAttachmentId: stamp ?? null };
    }
    if (code === 'cancel') {
      await releaseNumber(l._id, l.hold, { userId: r.userId, name: r.nameAr }, now, s);
      set.hold = null;
    }
    const res = await GovLetter.updateOne(
      { _id: l._id, state: l.state },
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
      userIds: (await governanceUserIds()).filter((u) => u !== String(l.createdBy)),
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

/** «حجز رقم»: a new hold for a letter whose hold ended, by whoever has it in hand. */
export async function holdLetterNumber(req: AuthedRequest, id: string) {
  const { l, r } = await requireStep(req, id, 'hold');
  const holderStates = (Object.keys(GOV_LETTER_HOLDER) as GovLetterState[]).filter(
    (k) => GOV_LETTER_HOLDER[k],
  );
  if (!holderStates.includes(l.state as GovLetterState)) throw conflict('لا يُحجز رقم لخطاب معتمد أو ملغى');
  const now = new Date();
  const live = numberOf(l, now);
  if (live.status === 'held')
    throw conflict(
      `للخطاب رقم صادر محجوز حتى ${new Intl.DateTimeFormat('ar-SA-u-nu-latn', { timeZone: 'Asia/Riyadh', hour: '2-digit', minute: '2-digit' }).format(live.heldUntil!)}`,
    );
  const hold = await holdNumber(l._id, { userId: r.userId, name: r.nameAr }, now, [
    l.state as GovLetterState,
  ]);
  await recordAudit(actorFrom(req), {
    action: 'update',
    resource: 'governance.letters',
    resourceId: String(l._id),
    after: { held: formatOutgoingNumber(hold.seq) },
  });
  return getLetter(req, id);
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
      parsed.error.issues.map((i) => ({ path: ['value', ...i.path].join('.'), message: i.message })),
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

/** The frequent job: holds whose time is up end even when nobody opens a letter. */
export async function runLetterHolds(now = new Date()) {
  return { ended: await expireHolds(now) };
}
