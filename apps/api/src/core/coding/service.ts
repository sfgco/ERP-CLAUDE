import type { ClientSession } from 'mongoose';
import type { z } from 'zod';
import {
  CODE_STATE_AR,
  CODING_INCOMING_CLASSIFICATION,
  CODING_SEED,
  amendCodeInputSchema,
  cancelReasonSchema,
  codingCounterKey,
  formatDocumentCode,
  issueCodeInputSchema,
  registerIncomingInputSchema,
  type AmendCodeInput,
  type CodeEventType,
  type CodeState,
  type CodingSeedRow,
  type IssueCodeInput,
  type RegisterIncomingInput,
  zodIssues,
} from '@eayni/shared';
import { nextSequence } from '../numbering/service';
import { recordAudit } from '../audit/service';
import { User } from '../auth/model';
import { Department } from '../org/model';
import type { Actor } from '../http/context';
import { badRequest, conflict, notFound } from '../http/errors';
import { CodingClassification, DocumentCode, DocumentCodeEvent, type DocumentCodeDoc } from './model';

/**
 * The coding service [POL-ADM-001; DECISIONS §47]. `issueCode` is the ONLY way an official number is issued: a module
 * calls it inside the transaction of its document's final approval, so the counter, the register row, its history and
 * the audit entry commit — or roll back — with the approval (no half state, no gap, no duplicate). No HTTP route issues,
 * edits or deletes a number; the owning module's own actions call `cancelCode` and `issueAmendedCode` (NUM2).
 */

/** The Gregorian year in Asia/Riyadh at `now`: the year of the number's series. */
export const riyadhYear = (now: Date) =>
  Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Riyadh', year: 'numeric' }).format(now));

const inSession = (s?: ClientSession | null) => (s ? { session: s } : {});

/** A refused input says why, in the schema's own Arabic words, with every message on its field. */
function parse<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const r = schema.safeParse(raw);
  if (r.success) return r.data as z.output<S>;
  const details = zodIssues(r.error.issues).map((i) => ({ path: i.path.join('.'), message: i.message }));
  throw badRequest(details[0]?.message ?? 'بيانات غير صالحة', details);
}

interface Person {
  userId: string | null;
  nameAr: string;
}
async function personOf(actor: Actor, session?: ClientSession | null): Promise<Person> {
  if (!actor.userId) return { userId: null, nameAr: 'النظام' };
  const u = await User.findById(actor.userId)
    .select('displayNameAr')
    .session(session ?? null)
    .lean();
  return { userId: actor.userId, nameAr: u?.displayNameAr ?? actor.email ?? '' };
}

// ---- The registry ------------------------------------------------------------------------------------------------------
/**
 * The policy's 26 codes, on every start (bootstrap) and by the seed. Idempotent: a code the registry already holds is
 * left as it is — a deactivation stays (DECISIONS §47 C8). Returns how many it added.
 */
export async function ensureCodingRegistry(rows: readonly CodingSeedRow[] = CODING_SEED): Promise<number> {
  const have = new Set(
    (
      await CodingClassification.find({ code: { $in: rows.map((r) => r.code) } })
        .select('code')
        .lean()
    ).map((r) => r.code),
  );
  let created = 0;
  for (const r of rows) {
    if (have.has(r.code)) continue;
    const [type, classification] = r.code.split('-');
    const res = await CodingClassification.updateOne(
      { code: r.code },
      {
        $setOnInsert: {
          code: r.code,
          type,
          classification,
          groupAr: r.groupAr,
          nameAr: r.nameAr,
          nameEn: r.nameEn,
          seeded: true,
          active: true,
          createdByName: 'POL-ADM-001',
        },
      },
      { upsert: true },
    );
    if (res.upsertedCount) created++;
  }
  return created;
}

/** A classification that may issue a number now: known and active. */
async function issuingClassification(code: string, session?: ClientSession | null) {
  const cls = await CodingClassification.findOne({ code })
    .session(session ?? null)
    .lean();
  if (!cls) throw badRequest(`تصنيف غير معروف في سجل الترميز: ${code}`);
  if (!cls.active) throw badRequest(`التصنيف ${code} (${cls.nameAr}) موقوف: لا يصدر عليه رقم جديد`);
  return cls;
}

async function assertDepartment(id: string, session?: ClientSession | null): Promise<void> {
  const d = await Department.findOne({ _id: id, deletedAt: null })
    .select('_id')
    .session(session ?? null)
    .lean();
  if (!d) throw badRequest('القسم المسؤول عن المستند غير موجود');
}

// ---- Issuing ---------------------------------------------------------------------------------------------------------
/**
 * The next serial of a series: one atomic increment in the caller's transaction, the row made by the same upsert at the
 * year's first issue. Two first issues at once meet as a write conflict that the transaction retries (outside a
 * transaction the server retries the duplicate-key upsert itself) — never a duplicate number. A row made outside the
 * transaction first would only make every first issue of a year conflict with its own transaction's older snapshot
 * (review 2026-12-23).
 */
async function nextSerial(
  classification: string,
  year: number,
  session?: ClientSession | null,
): Promise<number> {
  return nextSequence(codingCounterKey(classification, year), session ?? undefined);
}

/**
 * The document's numbers so far. Its live one is returned again for the same classification (a repeated call issues
 * nothing — C4); any other history refuses: a document keeps the number it had (controls 3, 5, 6).
 */
async function priorOf(
  documentType: string,
  documentId: string,
  classification: string,
  session?: ClientSession | null,
) {
  const rows = await DocumentCode.find({ documentType, documentId })
    .sort({ issuedAt: -1 })
    .session(session ?? null)
    .lean();
  if (!rows.length) return null;
  const live = rows.find((r) => r.state === 'approved');
  if (live && live.classification === classification) return live;
  if (live) throw conflict(`للمستند رقم صادر ${live.code} في تصنيف آخر؛ لا يصدر له رقم ثانٍ`);
  const last = rows[0]!;
  throw conflict(
    last.state === 'cancelled'
      ? `المستند ملغى ويحتفظ برقمه ${last.code}؛ لا يصدر له رقم جديد`
      : `للمستند رقم سابق ${last.code}؛ التعديل الجوهري يصدر من «إصدار معدّل» على رقمه الحالي`,
  );
}

async function event(
  e: {
    code: string;
    type: CodeEventType;
    at: Date;
    by: Person;
    reason?: string;
    relatedCode?: string | null;
  },
  session?: ClientSession | null,
): Promise<void> {
  await DocumentCodeEvent.create(
    [{ ...e, reason: e.reason ?? '', relatedCode: e.relatedCode ?? null }],
    inSession(session),
  );
}

interface NewRow {
  classification: string;
  type: string;
  documentType: string;
  documentId: string;
  title: string;
  departmentId: string;
  link: string;
  amendsCode?: string | null;
  amendmentReason?: string;
  incoming?: { originalNumber: string; senderName: string } | null;
}
async function insertRow(row: NewRow, by: Person, session: ClientSession | null | undefined, now: Date) {
  const year = riyadhYear(now);
  const seq = await nextSerial(row.classification, year, session);
  const code = formatDocumentCode(row.classification, year, seq);
  const [doc] = await DocumentCode.create(
    [
      {
        ...row,
        code,
        year,
        seq,
        issuedAt: now,
        issuedBy: by,
        state: 'approved',
        amendsCode: row.amendsCode ?? null,
        amendmentReason: row.amendmentReason ?? '',
        incoming: row.incoming ?? null,
      },
    ],
    inSession(session),
  );
  return doc!.toObject();
}

/**
 * Issues the document's official number at its final approval [POL-ADM-001 «متى يصدر», controls 1–3]. Call it inside the
 * approval's transaction. A known, active classification only; the number is the system's alone (the input refuses
 * any number). A second call for the same document returns its live number (`reused: true`) and issues nothing.
 */
export async function issueCode(
  raw: IssueCodeInput,
  actor: Actor,
  session?: ClientSession | null,
  now: Date = new Date(),
): Promise<IssuedCode> {
  const input = parse(issueCodeInputSchema, raw);
  if (input.classification === CODING_INCOMING_CLASSIFICATION)
    throw badRequest('رقم قيد المستند الوارد يصدر من «تسجيل وارد» مع رقمه الأصلي واسم الجهة المرسلة');
  const cls = await issuingClassification(input.classification, session);
  await assertDepartment(input.departmentId, session);
  const prior = await priorOf(input.documentType, input.documentId, input.classification, session);
  if (prior) return { ...(await viewOf(prior)), reused: true };
  const by = await personOf(actor, session);
  const row = await insertRow({ ...input, type: cls.type }, by, session, now);
  await event({ code: row.code, type: 'issued', at: now, by }, session);
  await recordAudit(
    actor,
    { action: 'create', resource: 'coding.code', resourceId: row.code, after: row },
    session ?? undefined,
  );
  return { ...(await viewOf(row)), reused: false };
}

/**
 * An incoming document's internal registration number `NTC-REC-YYYY-NNN`, with the sender's own number and name kept
 * beside it [POL-ADM-001 control 8; DECISIONS §47 C7]. Same rules as `issueCode`.
 */
export async function registerIncoming(
  raw: RegisterIncomingInput,
  actor: Actor,
  session?: ClientSession | null,
  now: Date = new Date(),
): Promise<IssuedCode> {
  const input = parse(registerIncomingInputSchema, raw);
  const cls = await issuingClassification(CODING_INCOMING_CLASSIFICATION, session);
  await assertDepartment(input.departmentId, session);
  const prior = await priorOf(input.documentType, input.documentId, CODING_INCOMING_CLASSIFICATION, session);
  if (prior) return { ...(await viewOf(prior)), reused: true };
  const by = await personOf(actor, session);
  const { originalNumber, senderName, ...doc } = input;
  const row = await insertRow(
    {
      ...doc,
      classification: CODING_INCOMING_CLASSIFICATION,
      type: cls.type,
      incoming: { originalNumber, senderName },
    },
    by,
    session,
    now,
  );
  await event(
    { code: row.code, type: 'incoming', at: now, by, reason: `${senderName} — ${originalNumber}` },
    session,
  );
  await recordAudit(
    actor,
    { action: 'create', resource: 'coding.code', resourceId: row.code, after: row, meta: { incoming: true } },
    session ?? undefined,
  );
  return { ...(await viewOf(row)), reused: false };
}

/**
 * The number a module acts on, named with its document: a number never leaves its document (C6), so a module can
 * cancel or amend only the number of the document it holds (review 2026-12-23).
 */
export interface CodeRef {
  code: string;
  documentType: string;
  documentId: string;
}

/** A live number to act on: found, the caller's document's, and still its approved number. */
async function liveRow(ref: CodeRef, session?: ClientSession | null) {
  const row = await DocumentCode.findOne({ code: String(ref.code).trim().toUpperCase() })
    .session(session ?? null)
    .lean();
  if (!row) throw notFound('الرقم غير موجود في سجل الترميز');
  if (row.documentType !== ref.documentType || row.documentId !== String(ref.documentId))
    throw conflict(`الرقم ${row.code} لمستند آخر؛ لا يُلغى ولا يُعدَّل من هذا المستند`);
  if (row.state !== 'approved')
    throw conflict(
      `الرقم ${row.code} حالته «${CODE_STATE_AR[row.state as CodeState]}»؛ لا يُلغى ولا يُعدَّل مرة أخرى`,
    );
  return row;
}

/**
 * Control 5: the approved document is cancelled — it keeps its number, its state becomes «ملغي» with the reason. Called by
 * the owning module when it cancels the document (in the same transaction).
 */
export async function cancelCode(
  ref: CodeRef,
  reason: string,
  actor: Actor,
  session?: ClientSession | null,
  now: Date = new Date(),
) {
  const why = parse(cancelReasonSchema, reason);
  const before = await liveRow(ref, session);
  const by = await personOf(actor, session);
  const after = await DocumentCode.findOneAndUpdate(
    { _id: before._id, state: 'approved' },
    { $set: { state: 'cancelled', cancelledAt: now, cancelledBy: by, cancelReason: why } },
    { returnDocument: 'after', ...inSession(session) },
  ).lean();
  if (!after) throw conflict(`الرقم ${before.code} تغيّرت حالته للتو؛ أعد المحاولة`);
  await event({ code: after.code, type: 'cancelled', at: now, by, reason: why }, session);
  await recordAudit(
    actor,
    {
      action: 'transition',
      resource: 'coding.code',
      resourceId: after.code,
      before: { state: before.state },
      after: { state: after.state, cancelReason: why },
      meta: { from: 'approved', to: 'cancelled', reason: why },
    },
    session ?? undefined,
  );
  return viewOf(after);
}

/**
 * Control 6 «إصدار معدّل»: a substantive amendment of an approved document takes a new number in the same classification's
 * series of the year of issue, linked both ways (`amendsCode` on the new one, `amendedBy` on the original); the original
 * becomes «مستبدل بإصدار معدّل» (DECISIONS §47 C5). The document's fields default to the original's.
 */
export async function issueAmendedCode(
  ref: CodeRef,
  raw: AmendCodeInput,
  actor: Actor,
  session?: ClientSession | null,
  now: Date = new Date(),
): Promise<IssuedCode> {
  const input = parse(amendCodeInputSchema, raw);
  const original = await liveRow(ref, session);
  if (original.classification === CODING_INCOMING_CLASSIFICATION)
    throw badRequest('رقم قيد الوارد لا يصدر له إصدار معدّل؛ يُقيَّد المستند الوارد الجديد برقم قيد جديد');
  const cls = await issuingClassification(original.classification, session);
  const doc = {
    documentType: input.documentType ?? original.documentType,
    documentId: input.documentId ?? original.documentId,
    title: input.title ?? original.title,
    departmentId: input.departmentId ?? String(original.departmentId),
    link: input.link ?? original.link,
  };
  await assertDepartment(doc.departmentId, session);
  // Another document (a new record for the amended version) must have no number of its own yet.
  if (doc.documentType !== original.documentType || doc.documentId !== original.documentId) {
    const other = await DocumentCode.findOne({ documentType: doc.documentType, documentId: doc.documentId })
      .session(session ?? null)
      .lean();
    if (other) throw conflict(`للمستند المعدّل رقم سابق ${other.code}`);
  }
  const by = await personOf(actor, session);
  const year = riyadhYear(now);
  const seq = await nextSerial(cls.code, year, session);
  const code = formatDocumentCode(cls.code, year, seq);
  // The original leaves «معتمد» first: a document has one live number (the partial unique index).
  const superseded = await DocumentCode.findOneAndUpdate(
    { _id: original._id, state: 'approved' },
    { $set: { state: 'superseded', amendedBy: code, supersededAt: now } },
    { returnDocument: 'after', ...inSession(session) },
  ).lean();
  if (!superseded) throw conflict(`الرقم ${original.code} تغيّرت حالته للتو؛ أعد المحاولة`);
  const [created] = await DocumentCode.create(
    [
      {
        ...doc,
        code,
        classification: cls.code,
        type: cls.type,
        year,
        seq,
        issuedAt: now,
        issuedBy: by,
        state: 'approved',
        amendsCode: original.code,
        amendmentReason: input.reason,
        incoming: null,
      },
    ],
    inSession(session),
  );
  const row = created!.toObject();
  await event(
    { code, type: 'amendment', at: now, by, reason: input.reason, relatedCode: original.code },
    session,
  );
  await event(
    { code: original.code, type: 'superseded', at: now, by, reason: input.reason, relatedCode: code },
    session,
  );
  await recordAudit(
    actor,
    {
      action: 'create',
      resource: 'coding.code',
      resourceId: code,
      after: row,
      meta: { amends: original.code, reason: input.reason },
    },
    session ?? undefined,
  );
  await recordAudit(
    actor,
    {
      action: 'transition',
      resource: 'coding.code',
      resourceId: original.code,
      before: { state: 'approved' },
      after: { state: 'superseded', amendedBy: code },
      meta: { from: 'approved', to: 'superseded', amendedBy: code, reason: input.reason },
    },
    session ?? undefined,
  );
  return { ...(await viewOf(row)), reused: false };
}

// ---- Reading (for the register and for NUM2's modules) -----------------------------------------------------------------
type LeanRow = DocumentCodeDoc & { _id?: unknown };

/** Rows as the register and the modules read them: the classification's names, the department's, the state's label. */
export async function viewsOf(rows: readonly LeanRow[]) {
  const classes = [...new Set(rows.map((r) => r.classification))];
  const depts = [...new Set(rows.map((r) => String(r.departmentId)))];
  const [clsRows, deptRows] = await Promise.all([
    classes.length
      ? CodingClassification.find({ code: { $in: classes } })
          .select('code groupAr nameAr nameEn')
          .lean()
      : [],
    depts.length
      ? Department.find({ _id: { $in: depts } })
          .select('nameAr')
          .lean()
      : [],
  ]);
  const cls = new Map(clsRows.map((c) => [c.code, c]));
  const dept = new Map(deptRows.map((d) => [String(d._id), d.nameAr]));
  return rows.map((row) => {
    const c = cls.get(row.classification);
    const state = row.state as CodeState;
    return {
      code: row.code,
      classification: row.classification,
      type: row.type,
      year: row.year,
      seq: row.seq,
      /** «نوع المستند»: the policy table's group of the type («العقود»). */
      typeAr: c?.groupAr ?? '',
      classificationAr: c?.nameAr ?? '',
      classificationEn: c?.nameEn ?? '',
      documentType: row.documentType,
      documentId: row.documentId,
      title: row.title,
      departmentId: String(row.departmentId),
      departmentNameAr: dept.get(String(row.departmentId)) ?? '',
      link: row.link,
      issuedAt: row.issuedAt,
      issuedBy: { userId: row.issuedBy?.userId ?? null, nameAr: row.issuedBy?.nameAr ?? '' },
      state,
      stateAr: CODE_STATE_AR[state],
      amendsCode: row.amendsCode ?? null,
      amendmentReason: row.amendmentReason ?? '',
      amendedBy: row.amendedBy ?? null,
      supersededAt: row.supersededAt ?? null,
      cancelledAt: row.cancelledAt ?? null,
      cancelledBy: row.cancelledBy
        ? { userId: row.cancelledBy.userId ?? null, nameAr: row.cancelledBy.nameAr ?? '' }
        : null,
      cancelReason: row.cancelReason ?? '',
      incoming: row.incoming
        ? { originalNumber: row.incoming.originalNumber, senderName: row.incoming.senderName }
        : null,
    };
  });
}
export type CodeView = Awaited<ReturnType<typeof viewsOf>>[number];
export type IssuedCode = CodeView & { reused: boolean };

export async function viewOf(row: LeanRow): Promise<CodeView> {
  return (await viewsOf([row]))[0]!;
}

/** A number by its code, or null. */
export async function getCode(code: string, session?: ClientSession | null): Promise<CodeView | null> {
  const row = await DocumentCode.findOne({ code: String(code).trim().toUpperCase() })
    .session(session ?? null)
    .lean();
  return row ? viewOf(row) : null;
}

/** The document's live (approved) number, or null — what a module shows on its document (NUM2). */
export async function liveCodeOf(
  documentType: string,
  documentId: string,
  session?: ClientSession | null,
): Promise<CodeView | null> {
  const row = await DocumentCode.findOne({ documentType, documentId: String(documentId), state: 'approved' })
    .session(session ?? null)
    .lean();
  return row ? viewOf(row) : null;
}

/** Every number the document had, newest first (a cancelled or superseded one included). */
export async function codesOf(documentType: string, documentId: string): Promise<CodeView[]> {
  const rows = await DocumentCode.find({ documentType, documentId: String(documentId) })
    .sort({ issuedAt: -1 })
    .lean();
  return viewsOf(rows);
}

/**
 * Every number of many documents at once, newest first — `codesOf` for a list (the customer file's «مستندات العميل»,
 * DECISIONS §52 ح). `refs` names the documents by type and ids; at most `limit` numbers come back.
 */
export async function codesOfMany(
  refs: readonly { documentType: string; documentIds: readonly string[] }[],
  limit = 200,
): Promise<CodeView[]> {
  const or = refs
    .filter((r) => r.documentIds.length)
    .map((r) => ({ documentType: r.documentType, documentId: { $in: r.documentIds.map(String) } }));
  if (!or.length) return [];
  const rows = await DocumentCode.find({ $or: or }).sort({ issuedAt: -1, code: -1 }).limit(limit).lean();
  return viewsOf(rows);
}

/** The history of one number, oldest first. */
export async function eventsOf(code: string) {
  const rows = await DocumentCodeEvent.find({ code }).sort({ at: 1, _id: 1 }).lean();
  return rows.map((e) => ({
    type: e.type,
    at: e.at,
    by: e.by,
    reason: e.reason ?? '',
    relatedCode: e.relatedCode ?? null,
  }));
}
