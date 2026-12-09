import { normalizeArabic, type BdRegisterQuery, type NumberPrefixKey } from '@eayni/shared';
import type { FilterQuery, Model } from 'mongoose';
import { withTransaction } from '../../db';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { claimAttachments } from '../../core/files/service';
import { nextNumber } from '../../core/numbering/service';
import { Department } from '../../core/org/model';
import { OID, bdReach, type BdReach } from './access';
import { escapeRegex, eventsOf, fileRows, logBdEvent } from './records';

/**
 * The register engine of Business Development's own records [BD §1.4, §1.6, §1.7; plan §5.2–§5.7]: operating plans,
 * development opportunities, risks and challenges, recommendations (b4), growth opportunities and documents (b5). Each
 * kind declares its fields, states and actions; the engine numbers it, checks who may act before anything is read (403
 * before 400), keeps every step in the append-only log with the audit, claims the files and lets nothing be deleted.
 */
export type Who = 'member' | 'manager' | 'worker';
export interface ActionDef {
  labelAr: string;
  from: readonly string[];
  /** The state after the action; omitted when the action keeps it (or the kind's `run` sets it). */
  to?: string;
  who: Who;
  /** A reason is needed: the message when it is missing. */
  noteRequired?: string;
  /** Extra checks and fields to set; may throw a refusal. */
  run?: (doc: Record<string, unknown>, ctx: ActionCtx) => Promise<Record<string, unknown> | void>;
  /** After the change is saved: notifications, a follow-up task. */
  after?: (doc: Record<string, unknown>, ctx: ActionCtx) => Promise<void>;
}
export interface ActionCtx {
  req: AuthedRequest;
  r: BdReach;
  body: Record<string, unknown>;
  note: string;
}
export interface RegisterKind {
  recordType: string;
  /** The task source, record-access and file owner type (`bd_plan`, …). */
  sourceType: string;
  model: Model<Record<string, unknown>>;
  numberKey: NumberPrefixKey;
  resource: string;
  nameAr: string;
  path: string;
  initial: string;
  stateAr: Record<string, string>;
  /** A worker: someone other than a BD member who may act on (and read) this record — its responsible, its owner. */
  isWorker?: (doc: Record<string, unknown>, r: BdReach) => boolean;
  /** Besides BD and the executive, who reads: the worker and the concerned department's manager by default. */
  circle?: (r: BdReach) => FilterQuery<unknown>;
  build: (req: AuthedRequest, r: BdReach, input: Record<string, unknown>) => Promise<Record<string, unknown>>;
  search: (doc: Record<string, unknown>) => string[];
  row: (doc: Record<string, unknown>) => Record<string, unknown>;
  detail?: (doc: Record<string, unknown>, req: AuthedRequest, r: BdReach) => Promise<Record<string, unknown>>;
  listFilter?: (q: BdRegisterQuery) => FilterQuery<unknown>;
  actions: Record<string, ActionDef>;
  onCreated?: (doc: Record<string, unknown>, req: AuthedRequest, r: BdReach, input: Record<string, unknown>) => Promise<void>;
}

const str = (v: unknown) => (v == null ? '' : String(v));

function circleOf(kind: RegisterKind, r: BdReach): FilterQuery<unknown> | null {
  if (r.member || r.executive) return null;
  return kind.circle ? kind.circle(r) : { departmentId: { $in: r.managedDepartmentIds } };
}
async function loadVisible(kind: RegisterKind, req: AuthedRequest, id: string) {
  if (!OID.test(id)) throw notFound(`${kind.nameAr} غير موجود`);
  const r = bdReach(req);
  const c = circleOf(kind, r);
  const doc = (await kind.model.findOne({ _id: id, deletedAt: null, ...(c ?? {}) }).lean()) as Record<string, unknown> | null;
  if (!doc) throw notFound(`${kind.nameAr} غير موجود`);
  return { doc, r };
}
function allowed(kind: RegisterKind, who: Who, doc: Record<string, unknown>, r: BdReach) {
  if (who === 'manager') return r.manager;
  if (who === 'member') return r.member;
  return r.member || !!kind.isWorker?.(doc, r);
}
function refusalFor(who: Who, r: BdReach, step: string) {
  if (r.executive && !r.member) return forbidden(`الإدارة التنفيذية تطّلع على أعمال تطوير الأعمال ولا تنفّذها: ${step}`);
  if (who === 'manager') return forbidden(`هذه الخطوة لمدير تطوير الأعمال فقط: ${step}`);
  if (who === 'worker') return forbidden(`هذه الخطوة لقسم تطوير الأعمال وللمسؤول عن السجل: ${step}`);
  return forbidden(`هذه الخطوة لقسم تطوير الأعمال فقط: ${step}`);
}

/** Gate of an action route (403 before 400): the record is visible and the caller may take this action. */
export async function requireAction(kind: RegisterKind, req: AuthedRequest, id: string, action: string) {
  const def = kind.actions[action];
  if (!def) throw notFound('الإجراء غير معروف');
  const { doc, r } = await loadVisible(kind, req, id);
  if (!allowed(kind, def.who, doc, r)) throw refusalFor(def.who, r, def.labelAr);
  return { doc, r, def };
}

const deptNames = async (ids: unknown[]) => {
  const uniq = [...new Set(ids.filter(Boolean).map(String))];
  const rows = uniq.length ? await Department.find({ _id: { $in: uniq } }).select('nameAr').lean() : [];
  return new Map(rows.map((d) => [String(d._id), d.nameAr]));
};
function baseRow(kind: RegisterKind, doc: Record<string, unknown>, depts: Map<string, string>) {
  return {
    _id: str(doc._id),
    number: str(doc.number),
    state: str(doc.state),
    stateAr: kind.stateAr[str(doc.state)] ?? str(doc.state),
    departmentId: doc.departmentId ? str(doc.departmentId) : null,
    departmentNameAr: doc.departmentId ? (depts.get(str(doc.departmentId)) ?? '') : '',
    createdByName: str(doc.createdByName),
    createdAt: doc.createdAt ?? null,
    ...kind.row(doc),
  };
}

export async function listRecords(kind: RegisterKind, req: AuthedRequest, q: BdRegisterQuery) {
  const r = bdReach(req);
  const c = circleOf(kind, r);
  const filter: FilterQuery<unknown> = { deletedAt: null, ...(c ?? {}), ...(kind.listFilter ? kind.listFilter(q) : {}) };
  if (q.state) filter.state = q.state;
  if (q.departmentId) filter.departmentId = q.departmentId;
  if (q.q) filter.searchText = { $regex: escapeRegex(normalizeArabic(q.q).toLowerCase()) };
  const [rows, total, states] = await Promise.all([
    kind.model.find(filter).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    kind.model.countDocuments(filter),
    kind.model.aggregate<{ _id: string; n: number }>([{ $match: { deletedAt: null, ...(c ?? {}) } }, { $group: { _id: '$state', n: { $sum: 1 } } }]),
  ]);
  const depts = await deptNames(rows.map((d) => (d as Record<string, unknown>).departmentId));
  return {
    items: rows.map((d) => baseRow(kind, d as Record<string, unknown>, depts)),
    total,
    page: q.page,
    limit: q.limit,
    counts: Object.fromEntries(states.map((s) => [s._id, s.n])),
    canCreate: r.member,
  };
}

export async function getRecord(kind: RegisterKind, req: AuthedRequest, id: string) {
  const { doc, r } = await loadVisible(kind, req, id);
  const depts = await deptNames([doc.departmentId]);
  const state = str(doc.state);
  return {
    ...baseRow(kind, doc, depts),
    files: await fileRows((doc.attachmentIds as unknown[]) ?? []),
    events: await eventsOf(kind.recordType, doc._id),
    actions: Object.entries(kind.actions)
      .filter(([, a]) => a.from.includes(state) && allowed(kind, a.who, doc, r))
      .map(([code, a]) => ({ code, labelAr: a.labelAr, noteRequired: !!a.noteRequired })),
    ...(kind.detail ? await kind.detail(doc, req, r) : {}),
  };
}

export async function createRecord(kind: RegisterKind, req: AuthedRequest, input: Record<string, unknown>) {
  const r = bdReach(req);
  if (!r.member) throw refusalFor('member', r, `تسجيل ${kind.nameAr}`);
  const fields = await kind.build(req, r, input);
  const attachmentIds = [...new Set(((input.attachmentIds as string[]) ?? []).map(String))];
  const doc = await withTransaction(async (session) => {
    const number = await nextNumber(kind.numberKey, session ?? undefined);
    const base = { ...fields, number, state: kind.initial, attachmentIds, createdBy: r.userId, createdByName: r.nameAr };
    const [created] = await kind.model.create([{ ...base, searchText: normalizeArabic([number, ...kind.search(base)].join(' ')).toLowerCase() }], session ? { session } : {});
    await claimAttachments(attachmentIds, kind.sourceType, str(created._id), r.userId, session ?? undefined);
    await logBdEvent({ recordType: kind.recordType, recordId: created._id, type: 'created', byUserId: r.userId, byName: r.nameAr }, session ?? undefined);
    await recordAudit(actorFrom(req), { action: 'create', resource: kind.resource, resourceId: str(created._id), after: { number, state: kind.initial } }, session ?? undefined);
    return created.toObject() as Record<string, unknown>;
  });
  if (kind.onCreated) await kind.onCreated(doc, req, r, input);
  return getRecord(kind, req, str(doc._id));
}

export async function runAction(kind: RegisterKind, req: AuthedRequest, id: string, action: string, body: Record<string, unknown>) {
  const { doc, r, def } = await requireAction(kind, req, id, action);
  const state = str(doc.state);
  if (!def.from.includes(state)) throw badRequest(`${def.labelAr}: غير متاح و${kind.nameAr} «${kind.stateAr[state] ?? state}»`);
  const note = str(body.note).trim();
  if (def.noteRequired && note.length < 3) throw badRequest(def.noteRequired, [{ path: 'note', message: def.noteRequired }]);
  const ctx: ActionCtx = { req, r, body, note };
  const extra = (def.run ? await def.run(doc, ctx) : undefined) ?? {};
  const to = (extra.state as string | undefined) ?? def.to ?? state;
  await withTransaction(async (session) => {
    const set = { ...extra, ...(to !== state ? { state: to, stateAt: new Date() } : {}) };
    if (Object.keys(set).length) await kind.model.updateOne({ _id: doc._id }, { $set: set }, session ? { session } : {});
    await logBdEvent({ recordType: kind.recordType, recordId: doc._id, type: action, note, data: { from: state, to }, byUserId: r.userId, byName: r.nameAr }, session ?? undefined);
    await recordAudit(actorFrom(req), { action: to !== state ? 'transition' : 'update', resource: kind.resource, resourceId: id, before: { state }, after: { state: to, action } }, session ?? undefined);
  });
  if (def.after) await def.after({ ...doc, ...extra, state: to }, ctx);
  return getRecord(kind, req, id);
}

/** Files of a record and links to it (tasks, notifications): BD, the executive, and whoever reads it by the kind's circle. */
export async function canReadRecord(kind: RegisterKind, req: AuthedRequest, id: string): Promise<boolean> {
  if (!OID.test(id)) return false;
  const r = bdReach(req);
  const c = circleOf(kind, r);
  return !!(await kind.model.exists({ _id: id, deletedAt: null, ...(c ?? {}) }));
}
export function resolverOf(kind: RegisterKind, label: (doc: Record<string, unknown>) => string) {
  return async (idOrNumber: string) => {
    const doc = (await kind.model
      .findOne({ deletedAt: null, $or: [...(OID.test(idOrNumber) ? [{ _id: idOrNumber }] : []), { number: idOrNumber.toUpperCase() }] })
      .lean()) as Record<string, unknown> | null;
    return doc ? { id: str(doc._id), label: `${str(doc.number)} — ${label(doc)}` } : null;
  };
}
