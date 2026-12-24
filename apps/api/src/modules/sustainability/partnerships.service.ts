import {
  SUS_AGREEMENT_KIND_AR,
  SUS_AGREEMENT_STATE_AR,
  SUS_CODING_DOCUMENT_TYPES,
  SUS_PARTNERSHIP_STATE_AR,
  arabicSearchRegex,
  type CreateSusAgreementInput,
  type CreateSusPartnershipInput,
  type CreateSusReviewInput,
  type ListSusPartnershipsQuery,
  type SusAgreementActionInput,
  type SusAgreementState,
  type SusFeasibilityInput,
  type SusPartnershipState,
  type SusPartnershipStateInput,
  type UpdateSusAgreementInput,
  type UpdateSusPartnershipInput,
} from '@eayni/shared';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { SYSTEM_ACTOR, actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { getSetting } from '../../core/settings/service';
import { claimAttachments } from '../../core/files/service';
import { nextNumber } from '../../core/numbering/service';
import { publish } from '../../core/outbox/service';
import { applyTransition, availableTransitions, getWorkflow, initWorkflow } from '../../core/workflow/engine';
import { Task } from '../../core/tasks/model';
import { createSystemTask } from '../../core/tasks/service';
import { User } from '../../core/auth/model';
import { withTransaction, type FieldsOf } from '../../db';
import { objectIdsOf } from '../../core/coding/access';
import type { ClientSession } from 'mongoose';
import { liveCodeOf } from '../../core/coding';
import { agreementClassificationFor, agreementClassifications, cancelDocumentCode, classificationNames, codeStatesOf, issueAgreementCode, readyCodingRegistry } from './coding';
import { OID, canOn, executiveUserIds, isWide, perm, riyadhDay, sustainabilityDepartmentId, sustainabilityManagerUserIds, userNames } from './access';
import { SusAgreement, SusInitiative, SusPartnership, SusPartnershipReview } from './model';
import { entityNames, eventsOf, logEvent, requireEntity } from './service';
import { SUS_AGREEMENT_WORKFLOW } from './workflows';

/**
 * Partnerships [SUS §2.2]: «تسجيل الجهات والشركاء المحتملين · دراسة جدوى الشراكة والقيمة المضافة · رفع مذكرات التفاهم
 * والاتفاقيات للاعتماد حسب الصلاحيات · تحديد مسؤول متابعة وخطة عمل لكل شراكة · تقييم الشراكات كل 6 أشهر».
 * The partner is an entity on the party master; the action plan is the partnership's tasks (core tasks); reviews are
 * append-only. An agreement is approved by the executive (DECISIONS §26 Q7), never by its author or submitter.
 */
const RES = 'sustainability.partnerships';
const AGR = 'sustainability.agreements';
const L = SUS_PARTNERSHIP_STATE_AR;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;

export async function assertSustainabilityMember(userId: string, path = 'ownerUserId'): Promise<void> {
  const dept = await sustainabilityDepartmentId();
  if (!(await User.exists({ _id: userId, departmentId: dept, status: 'active', deletedAt: null }))) throw badRequest('الموظف ليس من قسم التنمية المستدامة', [{ path, message: 'اختر من موظفي القسم' }]);
}
export async function sustainabilityMembers() {
  const dept = await sustainabilityDepartmentId();
  const rows = await User.find({ departmentId: dept, status: 'active', deletedAt: null }).select('displayNameAr').sort({ displayNameAr: 1 }).lean();
  return rows.map((u) => ({ userId: String(u._id), fullNameAr: u.displayNameAr }));
}
const addMonths = (day: string, months: number): string => {
  const d = new Date(`${day}T12:00:00+03:00`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return riyadhDay(d);
};
const mine = (p: Row) => [p.ownerUserId, p.requesterUserId];

async function cards(rows: Row[]) {
  const [entities, people] = await Promise.all([entityNames(rows.map((r) => r.entityId)), userNames(rows.map((r) => r.ownerUserId))]);
  const today = riyadhDay(new Date());
  return rows.map((p) => ({
    _id: String(p._id),
    number: p.number as string,
    titleAr: p.titleAr as string,
    kind: (p.kind ?? '') as string,
    entityId: String(p.entityId),
    entityName: entities.get(String(p.entityId)) ?? '',
    state: p.state as SusPartnershipState,
    stateAr: L[p.state as SusPartnershipState],
    ownerUserId: String(p.ownerUserId),
    ownerName: people.get(String(p.ownerUserId)) ?? '',
    startDate: (p.startDate ?? null) as string | null,
    endDate: (p.endDate ?? null) as string | null,
    nextReviewOn: (p.nextReviewOn ?? null) as string | null,
    lastReviewOn: (p.lastReviewOn ?? null) as string | null,
    reviewDue: p.state === 'active' && !!p.nextReviewOn && p.nextReviewOn <= today,
    hasFeasibility: !!p.feasibility?.summary,
  }));
}

export async function partnershipsMeta(req: AuthedRequest) {
  return {
    kinds: await getSetting('sustainability.partnershipKinds'),
    recommendations: await getSetting('sustainability.reviewRecommendations'),
    reviewMonths: await getSetting('sustainability.partnershipReviewMonths'),
    members: await sustainabilityMembers(),
    // POL-ADM-001 [DECISIONS §47 NUM2]: the classifications an agreement (`CTR-*`) or an MoU (`MOU-*`) may take.
    codeClassifications: await agreementClassifications(),
    can: { create: !!(await perm(req, RES, 'create')), approveAgreements: !!(await perm(req, AGR, 'approve')), viewGrants: !!(await perm(req, 'sustainability.grants', 'view')), createGrant: !!(await perm(req, 'sustainability.grants', 'create')), viewLeads: !!(await perm(req, 'sustainability.leads', 'view')) },
  };
}

export async function listPartnerships(_req: AuthedRequest, q: ListSusPartnershipsQuery) {
  const f: Record<string, unknown> = { deletedAt: null };
  if (q.state) f.state = q.state;
  if (q.entityId) f.entityId = q.entityId;
  if (q.ownerUserId) f.ownerUserId = q.ownerUserId;
  if (q.reviewDue) Object.assign(f, { state: 'active', nextReviewOn: { $lte: riyadhDay(new Date()) } });
  if (q.q) f.$or = [{ number: q.q.toUpperCase() }, { titleAr: arabicSearchRegex(q.q) }];
  const rows = await SusPartnership.find(f).sort({ createdAt: -1 }).limit(500).lean();
  const items = await cards(rows);
  const byState = Object.fromEntries((await SusPartnership.aggregate<{ _id: string; n: number }>([{ $match: { deletedAt: null } }, { $group: { _id: '$state', n: { $sum: 1 } } }])).map((x) => [x._id, x.n]));
  return { items, total: items.length, byState };
}

/**
 * `origin` is passed by another module only, after its own permission check: Business Development hands a growth
 * opportunity to Sustainability as a prospect with a link back to it [BD §1.7; DECISIONS §35 Q22 — port P8]. The public
 * route never sets it; Sustainability's own rules (a registered entity, an owner of the department) apply unchanged.
 */
export async function createPartnership(req: AuthedRequest, input: CreateSusPartnershipInput, origin?: { type: string; id: string; label: string }) {
  const entity = await requireEntity(input.entityId);
  await assertSustainabilityMember(input.ownerUserId);
  const kinds = await getSetting('sustainability.partnershipKinds');
  if (input.kind && kinds.length && !kinds.includes(input.kind)) throw badRequest('نوع الشراكة ليس من القائمة', [{ path: 'kind', message: 'اختر من القائمة' }]);
  const doc = await withTransaction(async (session) => {
    const [d] = await SusPartnership.create(
      [{ number: await nextNumber('susPartnership', session), departmentId: await sustainabilityDepartmentId(), entityId: entity._id, titleAr: input.titleAr, kind: input.kind, state: 'prospect', ownerUserId: input.ownerUserId, notes: input.notes, attachmentIds: input.attachmentIds, requesterUserId: req.auth.user._id, requesterName: req.auth.user.displayNameAr, ...(origin ? { originType: origin.type, originId: origin.id, originLabel: origin.label } : {}) }],
      { session },
    );
    if (input.attachmentIds.length) await claimAttachments(input.attachmentIds, 'sustainability_partnership', String(d._id), req.auth.user._id, session);
    await logEvent(req, { recordType: 'partnership', recordId: d._id, type: 'created', to: L.prospect }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: RES, resourceId: String(d._id), after: { number: d.number, entityId: String(entity._id), ownerUserId: input.ownerUserId } }, session);
    return d;
  });
  if (input.ownerUserId !== String(req.auth.user._id)) await notify({ userIds: [input.ownerUserId], type: 'sustainability.partnership.assigned', bodyAr: `${doc.number} — ${doc.titleAr}`, link: `/sustainability/partnerships/${doc._id}`, data: { id: String(doc._id) } });
  return getPartnership(req, String(doc._id));
}

/** Prospects raised from another department's records (BD's growth opportunities): their state comes from here. */
export async function originPartnerships(type: string, ids: readonly unknown[]) {
  if (!ids.length) return [];
  const rows = await SusPartnership.find({ deletedAt: null, originType: type, originId: { $in: ids.map(String) } }).sort({ createdAt: -1 }).lean();
  const owners = await userNames(rows.map((r) => r.ownerUserId));
  const entities = await entityNames(rows.map((r) => r.entityId));
  return rows.map((r) => ({ _id: String(r._id), number: r.number, originId: String(r.originId), titleAr: r.titleAr, entityNameAr: entities.get(String(r.entityId)) ?? '', ownerName: owners.get(String(r.ownerUserId)) ?? '', state: r.state as SusPartnershipState, stateAr: L[r.state as SusPartnershipState] ?? r.state }));
}

async function load(id: string) {
  const p = OID.test(id) ? await SusPartnership.findOne({ _id: id, deletedAt: null }) : null;
  if (!p) throw notFound();
  return p;
}
export async function canReadPartnership(req: AuthedRequest, id: string): Promise<boolean> {
  return !!(await perm(req, RES, 'view')) && OID.test(id) && !!(await SusPartnership.exists({ _id: id, deletedAt: null }));
}
export async function partnershipLabel(idOrNumber: string) {
  const p = await SusPartnership.findOne({ deletedAt: null, $or: [...(OID.test(idOrNumber) ? [{ _id: idOrNumber }] : []), { number: idOrNumber.toUpperCase() }] }).select('number titleAr').lean();
  return p ? { id: String(p._id), label: `${p.number} — ${p.titleAr}` } : null;
}

async function agreementCards(req: AuthedRequest, rows: Row[], p?: Row) {
  if (!rows.length) return [];
  const def = await getWorkflow(SUS_AGREEMENT_WORKFLOW);
  const me = String(req.auth.user._id);
  // NUM2: each document's code and its state in «سجل الترميز» (a terminated one «ملغي», a replaced one «مستبدل»).
  const [codes, originals, clsNames] = await Promise.all([
    codeStatesOf(SUS_CODING_DOCUMENT_TYPES.agreement, rows.map((a) => a._id)),
    // A new version of a document that has its live code keeps the original's classification.
    codeStatesOf(SUS_CODING_DOCUMENT_TYPES.agreement, rows.filter((a) => a.supersedesId).map((a) => a.supersedesId)),
    classificationNames(rows.map((a) => a.codeClassification)),
  ]);
  const out = [];
  for (const a of rows) {
    const partnership = p ?? (await SusPartnership.findById(a.partnershipId).select('ownerUserId requesterUserId number titleAr').lean());
    const rel = await agreementRelations(req, partnership);
    const own = String(a.authorUserId) === me || String(a.submittedByUserId ?? '') === me;
    out.push({
      _id: String(a._id),
      number: a.number as string,
      partnershipId: String(a.partnershipId),
      partnershipLabel: partnership ? `${partnership.number} — ${partnership.titleAr}` : '',
      kind: a.kind as 'mou' | 'agreement',
      kindAr: SUS_AGREEMENT_KIND_AR[a.kind as 'mou' | 'agreement'],
      title: a.title as string,
      version: a.version as number,
      /** The official code (none before the executive's approval, nor for a document approved before the policy). */
      code: (a.code ?? null) as string | null,
      codeClassification: (a.codeClassification ?? null) as string | null,
      codeClassificationAr: clsNames.get(a.codeClassification) ?? '',
      codeClassificationFixed: !!a.supersedesId && originals.get(String(a.supersedesId))?.state === 'approved',
      codeState: codes.get(String(a._id))?.state ?? null,
      codeStateAr: codes.get(String(a._id))?.stateAr ?? null,
      state: a.state as SusAgreementState,
      stateAr: SUS_AGREEMENT_STATE_AR[a.state as SusAgreementState],
      fileAttachmentId: String(a.fileAttachmentId),
      signedAttachmentId: a.signedAttachmentId ? String(a.signedAttachmentId) : null,
      startDate: (a.startDate ?? null) as string | null,
      endDate: (a.endDate ?? null) as string | null,
      notes: (a.notes ?? '') as string,
      authorName: (a.authorName ?? '') as string,
      submittedAt: (a.submittedAt ?? null) as Date | null,
      decidedByName: (a.decidedByName ?? '') as string,
      decidedAt: (a.decidedAt ?? null) as Date | null,
      returnReason: (a.returnReason ?? null) as string | null,
      signedAt: (a.signedAt ?? null) as Date | null,
      terminationReason: (a.terminationReason ?? null) as string | null,
      // Buttons: the workflow's transitions for the caller's relations, minus what segregation of duties forbids.
      actions: availableTransitions(def, a.state, rel)
        .filter((t) => !(own && (t.code === 'approve' || t.code === 'return')))
        .map((t) => ({ code: t.code, labelAr: t.labelAr, requireReason: t.requireReason })),
      can: { edit: ['draft', 'returned'].includes(a.state) && (rel.includes('sus_manager') || rel.includes('sus_owner')), revise: ['approved', 'signed'].includes(a.state) && (rel.includes('sus_manager') || rel.includes('sus_owner')) },
    });
  }
  return out;
}

export async function getPartnership(req: AuthedRequest, id: string) {
  const p = await load(id);
  const [card] = await cards([p.toObject()]);
  const [agreements, reviews, tasks, initiatives] = await Promise.all([
    SusAgreement.find({ partnershipId: p._id, deletedAt: null }).sort({ createdAt: -1 }).lean(),
    SusPartnershipReview.find({ partnershipId: p._id }).sort({ at: -1 }).lean(),
    Task.find({ 'source.type': 'sustainability_partnership', 'source.id': String(p._id), deletedAt: null }).sort({ dueAt: 1 }).select('number title status dueAt assigneeId').lean(),
    SusInitiative.countDocuments({ partnershipId: p._id, deletedAt: null }),
  ]);
  const people = await userNames(tasks.map((t) => t.assigneeId));
  const edit = await canOn(req, RES, 'edit', mine(p));
  const manager = isWide(await perm(req, RES, 'edit'), await sustainabilityDepartmentId());
  return {
    ...card,
    notes: p.notes ?? '',
    attachmentIds: (p.attachmentIds ?? []).map(String),
    requesterName: p.requesterName ?? '',
    createdAt: p.createdAt,
    feasibility: p.feasibility?.summary ? { summary: p.feasibility.summary, addedValue: p.feasibility.addedValue ?? '', attachmentIds: (p.feasibility.attachmentIds ?? []).map(String), byName: p.feasibility.byName ?? '', at: p.feasibility.at ?? null } : null,
    agreements: await agreementCards(req, agreements, p),
    reviews: reviews.map((r) => ({ _id: String(r._id), periodFrom: r.periodFrom, periodTo: r.periodTo, summary: r.summary, achievements: r.achievements ?? '', obstacles: r.obstacles ?? '', recommendation: r.recommendation, attachmentIds: (r.attachmentIds ?? []).map(String), byName: r.byName ?? '', at: r.at })),
    // «خطة عمل لكل شراكة»: the partnership's tasks in the one tasks store.
    tasks: tasks.map((t) => ({ _id: String(t._id), number: t.number, title: t.title, status: t.status, dueAt: t.dueAt ?? null, assigneeName: people.get(String(t.assigneeId)) ?? '' })),
    initiatives,
    can: { edit, manage: manager, addAgreement: edit, addReview: edit, setState: edit },
    log: await eventsOf('partnership', p._id),
  };
}

export async function updatePartnership(req: AuthedRequest, id: string, input: UpdateSusPartnershipInput) {
  const p = await load(id);
  if (!(await canOn(req, RES, 'edit', mine(p)))) throw forbidden();
  const { addAttachmentIds, ...fields } = input;
  if (fields.ownerUserId && fields.ownerUserId !== String(p.ownerUserId)) {
    // «تحديد مسؤول متابعة»: assigning the follow-up owner is the manager's.
    if (!isWide(await perm(req, RES, 'edit'), await sustainabilityDepartmentId())) throw forbidden('إسناد مسؤول المتابعة لمدير القسم');
    await assertSustainabilityMember(fields.ownerUserId);
  }
  if (fields.startDate && fields.endDate && fields.startDate > fields.endDate) throw badRequest('تاريخ النهاية قبل البداية', [{ path: 'endDate', message: 'تاريخ النهاية قبل البداية' }]);
  const changed = [...Object.keys(fields), ...(addAttachmentIds?.length ? ['attachments'] : [])];
  if (!changed.length) return getPartnership(req, id);
  const before = Object.fromEntries(Object.keys(fields).map((k) => [k, (p as Row)[k]]));
  await withTransaction(async (session) => {
    if (addAttachmentIds?.length) await claimAttachments(addAttachmentIds, 'sustainability_partnership', id, req.auth.user._id, session);
    await SusPartnership.updateOne({ _id: p._id }, { ...(Object.keys(fields).length ? { $set: fields } : {}), ...(addAttachmentIds?.length ? { $addToSet: { attachmentIds: { $each: addAttachmentIds } } } : {}) }, { session });
    await logEvent(req, { recordType: 'partnership', recordId: p._id, type: 'edited', fields: changed }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: RES, resourceId: id, before, after: fields }, session);
  });
  if (fields.ownerUserId && fields.ownerUserId !== String(p.ownerUserId) && fields.ownerUserId !== String(req.auth.user._id))
    await notify({ userIds: [fields.ownerUserId], type: 'sustainability.partnership.assigned', bodyAr: `${p.number} — ${fields.titleAr ?? p.titleAr}`, link: `/sustainability/partnerships/${id}`, data: { id } });
  return getPartnership(req, id);
}

/** «دراسة جدوى الشراكة والقيمة المضافة»: saving it moves a prospect to «قيد الدراسة». */
export async function saveFeasibility(req: AuthedRequest, id: string, input: SusFeasibilityInput) {
  const p = await load(id);
  if (!(await canOn(req, RES, 'edit', mine(p)))) throw forbidden();
  await withTransaction(async (session) => {
    if (input.attachmentIds.length) await claimAttachments(input.attachmentIds, 'sustainability_partnership', id, req.auth.user._id, session);
    await SusPartnership.updateOne({ _id: p._id }, { $set: { feasibility: { ...input, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date() }, ...(p.state === 'prospect' ? { state: 'study' } : {}) } }, { session });
    await logEvent(req, { recordType: 'partnership', recordId: p._id, type: 'feasibility_saved', ...(p.state === 'prospect' ? { from: L.prospect, to: L.study } : {}) }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: RES, resourceId: id, before: { feasibility: p.feasibility?.summary }, after: { feasibility: input.summary, addedValue: input.addedValue } }, session);
  });
  return getPartnership(req, id);
}

/** State changes by hand. «فعالة» starts the six-month review clock; leaving it stops the count of active partnerships. */
export async function setPartnershipState(req: AuthedRequest, id: string, input: SusPartnershipStateInput) {
  const p = await load(id);
  if (!(await canOn(req, RES, 'edit', mine(p)))) throw forbidden();
  const from = p.state as SusPartnershipState;
  if (from === input.state) throw badRequest('الشراكة في هذه الحالة بالفعل');
  const manager = isWide(await perm(req, RES, 'edit'), await sustainabilityDepartmentId());
  if (input.state === 'active') {
    // A partnership becomes «فعالة» through its signed agreement; without one it is the manager's decision, with a note.
    const signed = await SusAgreement.exists({ partnershipId: p._id, state: 'signed', deletedAt: null });
    if (!signed && !manager) throw forbidden('تفعيل شراكة بلا اتفاقية موقعة لمدير القسم');
    if (!signed && !input.note?.trim()) throw badRequest('اكتب سبب التفعيل بلا اتفاقية موقعة', [{ path: 'note', message: 'السبب مطلوب' }]);
  }
  if (['paused', 'ended'].includes(input.state) && !input.note?.trim()) throw badRequest('اكتب السبب', [{ path: 'note', message: 'السبب مطلوب' }]);
  const today = riyadhDay(new Date());
  const set: Record<string, unknown> = { state: input.state };
  if (input.state === 'active') {
    const start = input.startDate ?? p.startDate ?? today;
    Object.assign(set, { startDate: start, activeFrom: p.activeFrom ?? start, activeTo: null, nextReviewOn: addMonths(p.lastReviewOn ?? start, await getSetting('sustainability.partnershipReviewMonths')) });
  } else if (from === 'active') Object.assign(set, { activeTo: today, ...(input.state === 'ended' ? { endDate: p.endDate ?? today } : {}) });
  await withTransaction(async (session) => {
    await SusPartnership.updateOne({ _id: p._id, state: from }, { $set: set }, { session });
    await logEvent(req, { recordType: 'partnership', recordId: p._id, type: 'state_changed', from: L[from], to: L[input.state], note: input.note?.trim() }, session);
    await recordAudit(actorFrom(req), { action: 'transition', resource: RES, resourceId: id, before: { state: from }, after: { state: input.state, note: input.note } }, session);
  });
  return getPartnership(req, id);
}

// ------------------------------------------------------------------------------------------------
// Agreements
// ------------------------------------------------------------------------------------------------
async function agreementRelations(req: AuthedRequest, p: Row | null): Promise<string[]> {
  const rel: string[] = [];
  const eff = await perm(req, AGR, 'edit');
  if (eff && isWide(eff, await sustainabilityDepartmentId())) rel.push('sus_manager');
  else if (eff && p && mine(p).some((o) => String(o) === String(req.auth.user._id))) rel.push('sus_owner');
  if (await perm(req, AGR, 'approve')) rel.push('executive');
  return rel;
}

export async function createAgreement(req: AuthedRequest, partnershipId: string, input: CreateSusAgreementInput, supersedes?: Row) {
  const p = await load(partnershipId);
  if (!(await canOn(req, AGR, 'create', mine(p)))) throw forbidden();
  const codeClassification = await classificationOfNew(p, input, supersedes);
  const def = await getWorkflow(SUS_AGREEMENT_WORKFLOW);
  const doc = await withTransaction(async (session) => {
    const wf = await initWorkflow<FieldsOf<typeof SusAgreement>['state']>(def);
    const id = new SusAgreement()._id;
    await claimAttachments([input.fileAttachmentId], 'sustainability_agreement', String(id), req.auth.user._id, session);
    const [a] = await SusAgreement.create(
      [{ _id: id, number: supersedes?.number ?? (await nextNumber('susAgreement', session)), partnershipId: p._id, ...input, codeClassification, version: (supersedes?.version ?? 0) + 1, supersedesId: supersedes?._id, authorUserId: req.auth.user._id, authorName: req.auth.user.displayNameAr, ...wf }],
      { session },
    );
    await logEvent(req, { recordType: 'partnership', recordId: p._id, type: supersedes ? 'agreement_revised' : 'agreement_added', note: `${a.number} — ${SUS_AGREEMENT_KIND_AR[input.kind]}: ${input.title}${supersedes ? ` (الإصدار ${a.version})` : ''}` }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: AGR, resourceId: String(a._id), after: { number: a.number, version: a.version, partnership: p.number, kind: input.kind, codeClassification } }, session);
    return a;
  });
  return (await agreementCards(req, [doc.toObject()], p))[0];
}
/**
 * NUM2 [POL-ADM-001; DECISIONS §47]: the classification of a new document — the author's or the default by kind. A new
 * version of a document that has its code stays in the original's classification (its code is «إصدار معدّل» of it).
 */
async function classificationOfNew(p: Row, input: CreateSusAgreementInput, supersedes?: Row): Promise<string> {
  const fixed = supersedes ? (await liveCodeOf(SUS_CODING_DOCUMENT_TYPES.agreement, String(supersedes._id)))?.classification : undefined;
  if (fixed) {
    if (input.codeClassification && input.codeClassification !== fixed) throw badRequest(`الإصدار الجديد يبقى في تصنيف الأصل ${fixed}`, [{ path: 'codeClassification', message: 'تصنيف الأصل' }]);
    return fixed;
  }
  return agreementClassificationFor({ kind: input.kind, codeClassification: input.codeClassification ?? supersedes?.codeClassification, title: input.title, partnershipKind: p.kind });
}

async function loadAgreement(id: string) {
  const a = OID.test(id) ? await SusAgreement.findOne({ _id: id, deletedAt: null }) : null;
  if (!a) throw notFound();
  return { a, p: await load(String(a.partnershipId)) };
}
export async function canReadAgreement(req: AuthedRequest, id: string): Promise<boolean> {
  return !!(await perm(req, AGR, 'view')) && OID.test(id) && !!(await SusAgreement.exists({ _id: id, deletedAt: null }));
}
/**
 * «سجل الترميز» [DECISIONS §52 ز]: of these agreements, those the caller opens on their partnership's page — both checks
 * (`canReadAgreement`, `canReadPartnership`), one query each.
 */
export async function openableAgreementIds(req: AuthedRequest, ids: readonly string[]): Promise<Set<string>> {
  const valid = objectIdsOf(ids);
  if (!valid.length || !(await perm(req, AGR, 'view')) || !(await perm(req, RES, 'view'))) return new Set();
  const agreements = await SusAgreement.find({ _id: { $in: valid }, deletedAt: null }).select('partnershipId').lean();
  const partnerships = await SusPartnership.find({ _id: { $in: agreements.map((a) => a.partnershipId) }, deletedAt: null }).select('_id').lean();
  const live = new Set(partnerships.map((p) => String(p._id)));
  return new Set(agreements.filter((a) => live.has(String(a.partnershipId))).map((a) => String(a._id)));
}
/** A draft (or a returned document) is edited; an approved or signed one is read-only — a change is a new version. */
export async function updateAgreement(req: AuthedRequest, id: string, input: UpdateSusAgreementInput) {
  const { a, p } = await loadAgreement(id);
  if (!(await canOn(req, AGR, 'edit', mine(p)))) throw forbidden();
  if (!['draft', 'returned'].includes(a.state)) throw badRequest('الوثيقة المعتمدة لا تُعدّل؛ أنشئ إصداراً جديداً يمر بالاعتماد');
  const start = input.startDate ?? a.startDate;
  const end = input.endDate ?? a.endDate;
  if (start && end && start > end) throw badRequest('تاريخ النهاية قبل البداية', [{ path: 'endDate', message: 'تاريخ النهاية قبل البداية' }]);
  const set: Record<string, unknown> = { ...input };
  // NUM2 [POL-ADM-001 control 4]: the classification changes only before the code is issued (a draft or a returned document).
  if (input.codeClassification !== undefined && input.codeClassification !== a.codeClassification) {
    if (a.code) throw conflict(`للوثيقة رمز رسمي ${a.code}؛ لا يتغير تصنيفها بعد صدور الرمز`);
    const fixed = a.supersedesId ? (await liveCodeOf(SUS_CODING_DOCUMENT_TYPES.agreement, String(a.supersedesId)))?.classification : undefined;
    if (fixed) throw badRequest(`الإصدار الجديد يبقى في تصنيف الأصل ${fixed}`, [{ path: 'codeClassification', message: 'تصنيف الأصل' }]);
    set.codeClassification = await agreementClassificationFor({ kind: a.kind as 'mou' | 'agreement', codeClassification: input.codeClassification });
  }
  await withTransaction(async (session) => {
    if (input.fileAttachmentId && input.fileAttachmentId !== String(a.fileAttachmentId)) await claimAttachments([input.fileAttachmentId], 'sustainability_agreement', id, req.auth.user._id, session);
    await SusAgreement.updateOne({ _id: a._id }, { $set: set }, { session });
    await logEvent(req, { recordType: 'partnership', recordId: p._id, type: 'agreement_edited', note: a.number, fields: Object.keys(set) }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: AGR, resourceId: id, after: set }, session);
  });
  return (await agreementCards(req, [(await SusAgreement.findById(a._id).lean())!], p))[0];
}
export async function reviseAgreement(req: AuthedRequest, id: string, input: CreateSusAgreementInput) {
  const { a, p } = await loadAgreement(id);
  if (!['approved', 'signed'].includes(a.state)) throw badRequest('الإصدار الجديد يكون لوثيقة معتمدة أو موقعة');
  if (await SusAgreement.exists({ supersedesId: a._id, deletedAt: null, state: { $in: ['draft', 'awaiting_approval', 'returned', 'approved'] } })) throw badRequest('يوجد إصدار جديد قيد الإعداد أو الاعتماد');
  return createAgreement(req, String(p._id), { ...input, kind: a.kind as 'mou' | 'agreement' }, a);
}

/** What a move does to the document's official code, in the move's transaction (NUM2): issue it, or cancel it. */
type CodeStep = (session: ClientSession | undefined) => Promise<{ code: string; note: string } | null>;
async function moveAgreement(a: Row, p: Row, code: string, actor: ReturnType<typeof actorFrom>, rel: string[], extra: { reason?: string; payload?: Record<string, unknown>; set?: Record<string, unknown>; codeStep?: CodeStep }, req: AuthedRequest | null) {
  const def = await getWorkflow(SUS_AGREEMENT_WORKFLOW);
  const from = a.state as SusAgreementState;
  return withTransaction(async (session) => {
    const res = await applyTransition({
      def,
      record: { _id: a._id, number: a.number, state: a.state, stateEnteredAt: a.stateEnteredAt, dueAt: a.dueAt ?? null, closedAt: a.closedAt ?? null },
      recordType: 'sustainability_agreement',
      transition: code,
      actor,
      actorRelations: rel,
      payload: extra.payload,
      reason: extra.reason,
      departmentId: await sustainabilityDepartmentId(),
      session,
      persist: async (fields, s) => (await SusAgreement.updateOne({ _id: a._id, state: from }, { $set: { ...fields, ...(extra.set ?? {}) } }, { session: s })).modifiedCount === 1,
    });
    // After the move itself, in its transaction: a refused move issues nothing, a failed issue undoes the move.
    const coded = extra.codeStep ? await extra.codeStep(session) : null;
    await logEvent(req, { recordType: 'partnership', recordId: p._id, type: `agreement_${code}`, from: SUS_AGREEMENT_STATE_AR[from], to: SUS_AGREEMENT_STATE_AR[res.to as SusAgreementState], note: [a.number, extra.reason?.trim()].filter(Boolean).join(' — ') }, session);
    if (coded) await logEvent(req, { recordType: 'partnership', recordId: p._id, type: code === 'approve' ? 'agreement_code_issued' : 'agreement_code_cancelled', note: coded.note }, session);
    await recordAudit(actor, { action: code === 'approve' ? 'approve' : code === 'return' ? 'reject' : 'transition', resource: AGR, resourceId: String(a._id), before: { state: from }, after: { state: res.to, reason: extra.reason, ...(coded ? { code: coded.code } : {}) } }, session);
    await publish({ type: code === 'submit' ? 'sustainability.agreement.submitted' : code === 'approve' || code === 'return' ? 'sustainability.agreement.decided' : `sustainability.agreement.${code}`, aggregateType: 'sustainability_agreement', aggregateId: String(a._id), actorUserId: actor.userId, payload: { id: String(a._id), number: a.number, state: res.to, partnershipId: String(p._id), ...(coded ? { code: coded.code } : {}) } }, session);
    return res.to as SusAgreementState;
  });
}

export async function agreementAction(req: AuthedRequest, id: string, input: SusAgreementActionInput) {
  const { a, p } = await loadAgreement(id);
  const rel = await agreementRelations(req, p);
  if (!rel.length) throw forbidden();
  const me = String(req.auth.user._id);
  const code = input.action;
  // Q7: never the author or the submitter, even when he also holds the executive role.
  if ((code === 'approve' || code === 'return') && (String(a.authorUserId) === me || String(a.submittedByUserId ?? '') === me)) throw forbidden('لا يعتمد الوثيقة من أعدّها أو رفعها');
  const set: Record<string, unknown> = {};
  const now = new Date();
  if (code === 'submit') Object.assign(set, { submittedByUserId: req.auth.user._id, submittedAt: now, returnReason: null });
  if (code === 'approve' || code === 'return') Object.assign(set, { decidedByUserId: req.auth.user._id, decidedByName: req.auth.user.displayNameAr, decidedAt: now, ...(code === 'return' ? { returnReason: input.reason?.trim() } : {}) });
  if (code === 'sign') {
    if (!input.signedAttachmentId) throw badRequest('أرفق النسخة الموقعة', [{ path: 'signedAttachmentId', message: 'النسخة الموقعة مطلوبة' }]);
    const start = input.startDate ?? a.startDate ?? riyadhDay(now);
    const end = input.endDate ?? a.endDate;
    if (end && start > end) throw badRequest('تاريخ النهاية قبل البداية', [{ path: 'endDate', message: 'تاريخ النهاية قبل البداية' }]);
    Object.assign(set, { signedAttachmentId: input.signedAttachmentId, signedAt: now, startDate: start, ...(end ? { endDate: end } : {}) });
    await claimAttachments([input.signedAttachmentId], 'sustainability_agreement', id, req.auth.user._id);
  }
  if (code === 'terminate') set.terminationReason = input.reason?.trim();
  const actor = actorFrom(req);
  const deptId = await sustainabilityDepartmentId();
  // NUM2 [POL-ADM-001; DECISIONS §47]: the executive's approval is the document's final approval — its code is issued in
  // the approval's transaction; a termination cancels the code (it stays, «ملغي», with the reason).
  let codeStep: CodeStep | undefined;
  const issued: { code: string | null } = { code: null };
  if (code === 'approve') {
    await readyCodingRegistry();
    // A draft made before NUM2 has no classification: the default by kind.
    const classification = (a.codeClassification as string | undefined) ?? (await agreementClassificationFor({ kind: a.kind as 'mou' | 'agreement', title: a.title, partnershipKind: p.kind }));
    codeStep = async (session) => {
      const r = await issueAgreementCode({ id, kind: a.kind as 'mou' | 'agreement', title: a.title, version: a.version, classification, supersedesId: a.supersedesId, partnershipId: String(p._id), departmentId: deptId }, actor, session);
      await SusAgreement.updateOne({ _id: a._id }, { $set: { code: r.code, codeClassification: r.classification } }, { session });
      issued.code = r.code;
      return { code: r.code, note: `${a.number} — ${r.code}` };
    };
  }
  if (code === 'terminate')
    codeStep = async (session) => {
      const cancelled = await cancelDocumentCode(SUS_CODING_DOCUMENT_TYPES.agreement, id, (input.reason ?? '').trim().slice(0, 500), actor, session);
      return cancelled ? { code: cancelled, note: `${cancelled} — ${(input.reason ?? '').trim()}` } : null;
    };
  const to = await moveAgreement(a, p, code, actor, rel, { reason: input.reason, payload: { signedAttachmentId: input.signedAttachmentId }, set, codeStep }, req);

  const body = `${issued.code ?? a.code ?? a.number} — ${SUS_AGREEMENT_KIND_AR[a.kind as 'mou' | 'agreement']}: ${a.title} (${p.titleAr})`;
  const link = `/sustainability/partnerships/${p._id}`;
  if (code === 'submit') {
    await notify({ userIds: (await executiveUserIds()).filter((u) => u !== me), type: 'sustainability.agreement.awaiting_approval', bodyAr: body, link, data: { id } });
    // The partnership waits with its document.
    if (['prospect', 'study'].includes(p.state)) {
      await SusPartnership.updateOne({ _id: p._id }, { $set: { state: 'awaiting_approval' } });
      await logEvent(req, { recordType: 'partnership', recordId: p._id, type: 'state_changed', from: L[p.state as SusPartnershipState], to: L.awaiting_approval, note: a.number });
    }
  }
  if (code === 'approve' || code === 'return')
    await notify({ userIds: [...new Set([String(a.authorUserId), String(a.submittedByUserId ?? ''), String(p.ownerUserId), ...(await sustainabilityManagerUserIds())])].filter((u) => u && u !== me), type: 'sustainability.agreement.decided', bodyAr: `${body}: ${SUS_AGREEMENT_STATE_AR[to]}${input.reason ? ` — ${input.reason.trim()}` : ''}`, link, data: { id } });
  if (code === 'sign') {
    // The signed agreement is what makes the partnership «فعالة»; a version it replaces is closed.
    if (a.supersedesId) {
      const old = await SusAgreement.findById(a.supersedesId);
      if (old && ['signed', 'approved'].includes(old.state)) await moveAgreement(old, p, 'supersede', SYSTEM_ACTOR, ['system'], {}, null);
    }
    if (p.state !== 'active') {
      const start = String(set.startDate);
      await SusPartnership.updateOne({ _id: p._id }, { $set: { state: 'active', startDate: p.startDate ?? start, activeFrom: p.activeFrom ?? start, activeTo: null, nextReviewOn: addMonths(p.lastReviewOn ?? start, await getSetting('sustainability.partnershipReviewMonths')), ...(set.endDate ? { endDate: set.endDate } : {}) } });
      await logEvent(req, { recordType: 'partnership', recordId: p._id, type: 'state_changed', from: L[p.state as SusPartnershipState], to: L.active, note: `${a.number} — توقيع الاتفاقية` });
    }
  }
  return getPartnership(req, String(p._id));
}

/** The executive's queue «اعتماد الاتفاقيات» and the register of agreements. */
export async function listAgreements(req: AuthedRequest, q: { state?: string }) {
  const rows = await SusAgreement.find({ deletedAt: null, ...(q.state ? { state: q.state } : {}) }).sort({ createdAt: -1 }).limit(500).lean();
  const items = await agreementCards(req, rows);
  return { items, total: items.length, awaiting: rows.filter((r) => r.state === 'awaiting_approval').length };
}

// ------------------------------------------------------------------------------------------------
// Six-month reviews [SUS §2.2 «تقييم الشراكات كل 6 أشهر»]
// ------------------------------------------------------------------------------------------------
export async function addReview(req: AuthedRequest, id: string, input: CreateSusReviewInput) {
  const p = await load(id);
  if (!(await canOn(req, RES, 'edit', mine(p)))) throw forbidden();
  if (!(await getSetting('sustainability.reviewRecommendations')).includes(input.recommendation)) throw badRequest('التوصية ليست من القائمة', [{ path: 'recommendation', message: 'اختر من القائمة' }]);
  const today = riyadhDay(new Date());
  if (input.periodTo > today) throw badRequest('نهاية فترة التقييم في المستقبل', [{ path: 'periodTo', message: 'اختر تاريخاً لا يتجاوز اليوم' }]);
  const months = await getSetting('sustainability.partnershipReviewMonths');
  await withTransaction(async (session) => {
    const [r] = await SusPartnershipReview.create([{ partnershipId: p._id, ...input, byUserId: req.auth.user._id, byName: req.auth.user.displayNameAr, at: new Date() }], { session });
    if (input.attachmentIds.length) await claimAttachments(input.attachmentIds, 'sustainability_partnership', id, req.auth.user._id, session);
    await SusPartnership.updateOne({ _id: p._id }, { $set: { lastReviewOn: today, nextReviewOn: p.state === 'active' ? addMonths(today, months) : null } }, { session });
    await logEvent(req, { recordType: 'partnership', recordId: p._id, type: 'review_added', note: `${input.periodFrom} — ${input.periodTo}: ${input.recommendation}` }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'sustainability.reviews', resourceId: String(r._id), after: { partnership: p.number, recommendation: input.recommendation } }, session);
  });
  // The review task of this round is done.
  await Task.updateMany({ 'source.type': 'sustainability_partnership', 'source.id': id, title: /^تقييم الشراكة/, status: { $nin: ['done', 'cancelled'] } }, { $set: { status: 'done', completedAt: new Date() } });
  return getPartnership(req, id);
}

/** Daily: a review that is due raises one task for the owner and one notice; two weeks late, the managers are told once. */
export async function runPartnershipReviewJob(now = new Date()): Promise<{ due: number; overdue: number }> {
  const today = riyadhDay(now);
  const lateDay = riyadhDay(new Date(now.getTime() - 14 * 86_400_000));
  const rows = await SusPartnership.find({ deletedAt: null, state: 'active', nextReviewOn: { $lte: today } });
  let due = 0;
  let overdue = 0;
  for (const p of rows) {
    const round = p.nextReviewOn as string;
    if (p.reviewTaskFor !== round) {
      const claimed = await SusPartnership.updateOne({ _id: p._id, reviewTaskFor: { $ne: round } }, { $set: { reviewTaskFor: round } });
      if (claimed.modifiedCount === 1) {
        const managers = await sustainabilityManagerUserIds();
        await createSystemTask({ title: `تقييم الشراكة نصف السنوي — ${p.titleAr}`, description: `حان موعد تقييم الشراكة ${p.number} (${round}).`, assigneeId: String(p.ownerUserId), assignerId: managers[0] ?? String(p.ownerUserId), departmentId: String(p.departmentId), priority: 'high', dueAt: new Date(now.getTime() + 14 * 86_400_000), source: { type: 'sustainability_partnership', id: String(p._id), label: `${p.number} — ${p.titleAr}` } });
        await notify({ userIds: [String(p.ownerUserId)], type: 'sustainability.partnership.review_due', bodyAr: `${p.number} — ${p.titleAr}`, link: `/sustainability/partnerships/${p._id}`, data: { id: String(p._id) } });
        await publish({ type: 'sustainability.partnership.review_due', aggregateType: 'sustainability_partnership', aggregateId: String(p._id), payload: { id: String(p._id), number: p.number, dueOn: round }, idempotencyKey: `sus-review-${p._id}-${round}` });
        due += 1;
      }
    }
    if (round <= lateDay && p.reviewOverdueFor !== round) {
      const claimed = await SusPartnership.updateOne({ _id: p._id, reviewOverdueFor: { $ne: round } }, { $set: { reviewOverdueFor: round } });
      if (claimed.modifiedCount === 1) {
        await notify({ userIds: await sustainabilityManagerUserIds(), type: 'sustainability.partnership.review_overdue', bodyAr: `${p.number} — ${p.titleAr}`, link: `/sustainability/partnerships/${p._id}`, data: { id: String(p._id) } });
        overdue += 1;
      }
    }
  }
  return { due, overdue };
}

/** Daily: agreements near their end date (the document alert offsets) and those whose term has ended. */
export async function runAgreementExpiryJob(now = new Date()): Promise<{ expiring: number; expired: number }> {
  const today = riyadhDay(now);
  const offsets = [...(await getSetting('documents.expiryAlertOffsetsDays'))].sort((a, b) => a - b);
  const rows = await SusAgreement.find({ deletedAt: null, state: 'signed', endDate: { $ne: null } });
  let expiring = 0;
  let expired = 0;
  for (const a of rows) {
    const p = await SusPartnership.findById(a.partnershipId);
    if (!p) continue;
    const days = Math.round((new Date(`${a.endDate}T00:00:00+03:00`).getTime() - new Date(`${today}T00:00:00+03:00`).getTime()) / 86_400_000);
    if (days < 0) {
      await moveAgreement(a, p, 'expire', SYSTEM_ACTOR, ['system'], {}, null);
      expired += 1;
      continue;
    }
    const offset = offsets.find((o) => days <= o && !(a.expiryNotified ?? []).includes(o));
    if (offset === undefined) continue;
    const claimed = await SusAgreement.updateOne({ _id: a._id, expiryNotified: { $ne: offset } }, { $addToSet: { expiryNotified: { $each: offsets.filter((o) => o >= offset) } } });
    if (claimed.modifiedCount !== 1) continue;
    await notify({ userIds: [...new Set([String(p.ownerUserId), ...(await sustainabilityManagerUserIds())])], type: 'sustainability.agreement.expiring', bodyAr: `${a.number} — ${a.title} (${p.titleAr}): ${a.endDate}`, link: `/sustainability/partnerships/${p._id}`, data: { id: String(a._id) } });
    expiring += 1;
  }
  return { expiring, expired };
}

/** «عدد الشراكات الفعالة» at the end of a period (or today, while the period is open). */
export async function activePartnershipsOn(day: string): Promise<number> {
  return SusPartnership.countDocuments({ deletedAt: null, activeFrom: { $lte: day }, $or: [{ activeTo: null }, { activeTo: { $gt: day } }] });
}
