import { LEAD_STATE_AR, SUS_GRANT_STATE_AR, type CreateSusGrantInput, type SusGrantState, type SusGrantStateInput, type SusLeadUpdateInput, type UpdateSusGrantInput } from '@eayni/shared';
import { badRequest, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { claimAttachments } from '../../core/files/service';
import { nextNumber } from '../../core/numbering/service';
import { publish } from '../../core/outbox/service';
import { withTransaction } from '../../db';
import { departmentLeads, updateDepartmentLead } from '../crm/service';
import { OID, canOn, isWide, perm, riyadhDay, sustainabilityDepartmentId, sustainabilityManagerUserIds, userNames } from './access';
import { SusGrant } from './model';
import { assertSustainabilityMember } from './partnerships.service';
import { entityNames, eventsOf, logEvent, requireEntity } from './service';

/**
 * Grants and funding [SUS §2.2 «تسجيل فرص المنح والدعم ومتابعة طلبات التقديم»] and the leads Customer Service refers to
 * the department [CS §6.8]. The awarded amount of a grant is recorded from the award letter (file required) and labelled
 * «حسب خطاب المنحة» (DECISIONS §26 Q11); money actually received is Finance's and has no field here — F7 shows it read-only from the receipts ledger.
 */
const RES = 'sustainability.grants';
const L = SUS_GRANT_STATE_AR;
const NEXT: Record<SusGrantState, SusGrantState[]> = { opportunity: ['preparing', 'submitted', 'rejected'], preparing: ['submitted', 'opportunity', 'rejected'], submitted: ['accepted', 'rejected'], accepted: [], rejected: [] };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
const mine = (g: Row) => [g.ownerUserId, g.requesterUserId];

async function cards(rows: Row[]) {
  const [entities, people] = await Promise.all([entityNames(rows.map((r) => r.funderEntityId)), userNames(rows.map((r) => r.ownerUserId))]);
  const today = riyadhDay(new Date());
  return rows.map((g) => ({
    _id: String(g._id),
    number: g.number as string,
    programName: g.programName as string,
    funderEntityId: String(g.funderEntityId),
    funderName: entities.get(String(g.funderEntityId)) ?? '',
    deadline: (g.deadline ?? null) as string | null,
    deadlinePassed: !!g.deadline && g.deadline < today && ['opportunity', 'preparing'].includes(g.state),
    ownerUserId: String(g.ownerUserId),
    ownerName: people.get(String(g.ownerUserId)) ?? '',
    state: g.state as SusGrantState,
    stateAr: L[g.state as SusGrantState],
    requestedHalalas: (g.requestedHalalas ?? null) as number | null,
    awardedHalalas: (g.awardedHalalas ?? null) as number | null,
    decidedOn: (g.decidedOn ?? null) as string | null,
  }));
}
async function load(id: string) {
  const g = OID.test(id) ? await SusGrant.findOne({ _id: id, deletedAt: null }) : null;
  if (!g) throw notFound();
  return g;
}
export async function canReadGrant(req: AuthedRequest, id: string): Promise<boolean> {
  return !!(await perm(req, RES, 'view')) && OID.test(id) && !!(await SusGrant.exists({ _id: id, deletedAt: null }));
}
export async function grantLabel(idOrNumber: string) {
  const g = await SusGrant.findOne({ deletedAt: null, $or: [...(OID.test(idOrNumber) ? [{ _id: idOrNumber }] : []), { number: idOrNumber.toUpperCase() }] }).select('number programName').lean();
  return g ? { id: String(g._id), label: `${g.number} — ${g.programName}` } : null;
}

export async function listGrants(_req: AuthedRequest, q: { state?: string; funderEntityId?: string; year?: number }) {
  const f: Record<string, unknown> = { deletedAt: null };
  if (q.state) f.state = q.state;
  if (q.funderEntityId) f.funderEntityId = q.funderEntityId;
  if (q.year) f.$or = [{ decidedOn: new RegExp(`^${q.year}`) }, { decidedOn: null, createdAt: { $gte: new Date(`${q.year}-01-01T00:00:00+03:00`), $lt: new Date(`${q.year + 1}-01-01T00:00:00+03:00`) } }];
  const items = await cards(await SusGrant.find(f).sort({ createdAt: -1 }).limit(500).lean());
  return { items, total: items.length, totalAwardedHalalas: items.reduce((s, i) => s + (i.state === 'accepted' ? (i.awardedHalalas ?? 0) : 0), 0), open: items.filter((i) => ['opportunity', 'preparing', 'submitted'].includes(i.state)).length };
}

export async function createGrant(req: AuthedRequest, input: CreateSusGrantInput) {
  const funder = await requireEntity(input.funderEntityId, 'funderEntityId');
  await assertSustainabilityMember(input.ownerUserId);
  const doc = await withTransaction(async (session) => {
    const [g] = await SusGrant.create([{ number: await nextNumber('susGrant', session), funderEntityId: funder._id, programName: input.programName, description: input.description, deadline: input.deadline, ownerUserId: input.ownerUserId, state: 'opportunity', requestedHalalas: input.requestedHalalas, notes: input.notes, attachmentIds: input.attachmentIds, requesterUserId: req.auth.user._id }], { session });
    if (input.attachmentIds.length) await claimAttachments(input.attachmentIds, 'sustainability_grant', String(g._id), req.auth.user._id, session);
    await logEvent(req, { recordType: 'grant', recordId: g._id, type: 'created', to: L.opportunity }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: RES, resourceId: String(g._id), after: { number: g.number, programName: g.programName } }, session);
    return g;
  });
  return getGrant(req, String(doc._id));
}

export async function getGrant(req: AuthedRequest, id: string) {
  const g = await load(id);
  const [card] = await cards([g.toObject()]);
  const edit = await canOn(req, RES, 'edit', mine(g));
  // F7 [FIN §11; DECISIONS §30 Q9]: what arrived is Finance's receipts against this grant — read here, never typed.
  const { receivedOn } = await import('../finance/receipts.service');
  const receivedHalalas = g.state === 'accepted' ? ((await receivedOn('grant', [String(g._id)])).get(String(g._id)) ?? 0) : null;
  return {
    ...card,
    receivedHalalas,
    description: g.description ?? '',
    notes: g.notes ?? '',
    attachmentIds: (g.attachmentIds ?? []).map(String),
    application: { submittedOn: g.application?.submittedOn ?? null, reference: g.application?.reference ?? '', attachmentIds: (g.application?.attachmentIds ?? []).map(String) },
    awardDocumentId: g.awardDocumentId ? String(g.awardDocumentId) : null,
    rejectionNote: g.rejectionNote ?? null,
    nextStates: edit ? NEXT[g.state as SusGrantState].map((s) => ({ state: s, labelAr: L[s] })) : [],
    can: { edit: edit && !['accepted', 'rejected'].includes(g.state) },
    log: await eventsOf('grant', g._id),
  };
}

export async function updateGrant(req: AuthedRequest, id: string, input: UpdateSusGrantInput) {
  const g = await load(id);
  if (!(await canOn(req, RES, 'edit', mine(g)))) throw forbidden();
  if (['accepted', 'rejected'].includes(g.state)) throw badRequest('أُغلق طلب المنحة ولا يقبل التعديل');
  const { addAttachmentIds, ...fields } = input;
  if (fields.ownerUserId && fields.ownerUserId !== String(g.ownerUserId)) {
    if (!isWide(await perm(req, RES, 'edit'), await sustainabilityDepartmentId())) throw forbidden('إسناد المسؤول لمدير القسم');
    await assertSustainabilityMember(fields.ownerUserId);
  }
  const changed = [...Object.keys(fields), ...(addAttachmentIds?.length ? ['attachments'] : [])];
  if (!changed.length) return getGrant(req, id);
  await withTransaction(async (session) => {
    if (addAttachmentIds?.length) await claimAttachments(addAttachmentIds, 'sustainability_grant', id, req.auth.user._id, session);
    await SusGrant.updateOne({ _id: g._id }, { ...(Object.keys(fields).length ? { $set: { ...fields, ...(fields.deadline ? { deadlineNotifiedFor: null } : {}) } } : {}), ...(addAttachmentIds?.length ? { $addToSet: { attachmentIds: { $each: addAttachmentIds } } } : {}) }, { session });
    await logEvent(req, { recordType: 'grant', recordId: g._id, type: 'edited', fields: changed }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: RES, resourceId: id, after: fields }, session);
  });
  return getGrant(req, id);
}

/** «متابعة طلبات التقديم»: opportunity → preparing → submitted → accepted / rejected. */
export async function setGrantState(req: AuthedRequest, id: string, input: SusGrantStateInput) {
  const g = await load(id);
  if (!(await canOn(req, RES, 'edit', mine(g)))) throw forbidden();
  const from = g.state as SusGrantState;
  if (!NEXT[from].includes(input.state)) throw badRequest(`لا ينتقل الطلب من «${L[from]}» إلى «${L[input.state]}»`);
  const today = riyadhDay(new Date());
  const set: Record<string, unknown> = { state: input.state };
  const files: string[] = [];
  if (input.state === 'submitted') {
    const on = input.submittedOn ?? today;
    if (on > today) throw badRequest('تاريخ التقديم في المستقبل', [{ path: 'submittedOn', message: 'اختر تاريخاً لا يتجاوز اليوم' }]);
    set.application = { submittedOn: on, reference: input.applicationReference, attachmentIds: input.applicationAttachmentIds ?? [] };
    files.push(...(input.applicationAttachmentIds ?? []));
  }
  if (input.state === 'accepted') {
    // Q11: the awarded amount is the award letter's — never typed without the letter.
    if (!input.awardedHalalas) throw badRequest('أدخل قيمة المنحة حسب خطاب المنحة', [{ path: 'awardedHalalas', message: 'قيمة المنحة مطلوبة' }]);
    if (!input.awardDocumentId) throw badRequest('أرفق خطاب المنحة', [{ path: 'awardDocumentId', message: 'خطاب المنحة مطلوب' }]);
    Object.assign(set, { awardedHalalas: input.awardedHalalas, awardDocumentId: input.awardDocumentId, decidedOn: input.decidedOn ?? today });
    files.push(input.awardDocumentId);
  } else if (input.awardedHalalas !== undefined || input.awardDocumentId !== undefined) throw badRequest('قيمة المنحة وخطابها يُسجلان عند القبول');
  if (input.state === 'rejected') {
    if (!input.note?.trim()) throw badRequest('اكتب سبب الرفض أو الاعتذار', [{ path: 'note', message: 'السبب مطلوب' }]);
    Object.assign(set, { rejectionNote: input.note.trim(), decidedOn: input.decidedOn ?? today });
  }
  await withTransaction(async (session) => {
    if (files.length) await claimAttachments(files, 'sustainability_grant', id, req.auth.user._id, session);
    const upd = await SusGrant.updateOne({ _id: g._id, state: from }, { $set: set }, { session });
    if (upd.modifiedCount !== 1) throw badRequest('تغيّرت حالة الطلب');
    await logEvent(req, { recordType: 'grant', recordId: g._id, type: 'state_changed', from: L[from], to: L[input.state], note: input.note?.trim() }, session);
    await recordAudit(actorFrom(req), { action: 'transition', resource: RES, resourceId: id, sensitive: input.state === 'accepted', before: { state: from }, after: { state: input.state, awardedHalalas: input.awardedHalalas } }, session);
    if (['accepted', 'rejected'].includes(input.state)) await publish({ type: 'sustainability.grant.decided', aggregateType: 'sustainability_grant', aggregateId: id, actorUserId: String(req.auth.user._id), payload: { id, number: g.number, state: input.state, awardedHalalas: input.awardedHalalas } }, session);
  });
  if (['accepted', 'rejected'].includes(input.state))
    await notify({ userIds: [...new Set([String(g.ownerUserId), ...(await sustainabilityManagerUserIds())])].filter((u) => u !== String(req.auth.user._id)), type: 'sustainability.grant.decided', bodyAr: `${g.number} — ${g.programName}: ${L[input.state]}`, link: `/sustainability/grants/${id}`, data: { id } });
  return getGrant(req, id);
}

/** Daily: a week before the application deadline the owner is told, once per deadline. */
export async function runGrantDeadlineJob(now = new Date()): Promise<{ notified: number }> {
  const today = riyadhDay(now);
  const soon = riyadhDay(new Date(now.getTime() + 7 * 86_400_000));
  const rows = await SusGrant.find({ deletedAt: null, state: { $in: ['opportunity', 'preparing'] }, deadline: { $gte: today, $lte: soon } });
  let notified = 0;
  for (const g of rows) {
    const claimed = await SusGrant.updateOne({ _id: g._id, deadlineNotifiedFor: { $ne: g.deadline } }, { $set: { deadlineNotifiedFor: g.deadline } });
    if (claimed.modifiedCount !== 1) continue;
    await notify({ userIds: [String(g.ownerUserId)], type: 'sustainability.grant.deadline', bodyAr: `${g.number} — ${g.programName}: ${g.deadline}`, link: `/sustainability/grants/${g._id}`, data: { id: String(g._id) } });
    notified += 1;
  }
  return { notified };
}

/** «قيمة المنح والدعم المستقطب» of a year: accepted grants decided in it, by the award letters. */
export async function grantsValue(year: string): Promise<number> {
  return acceptedValue(new RegExp(`^${year}`));
}
/** The same figure over a run of Riyadh days (`YYYY-MM-DD`): the grants accepted on those days — a week for «الملخص الأسبوعي». */
export async function grantsValueBetween(fromDay: string, toDay: string): Promise<number> {
  return acceptedValue({ $gte: fromDay, $lte: toDay });
}
async function acceptedValue(decidedOn: RegExp | Record<string, string>): Promise<number> {
  const rows = await SusGrant.aggregate<{ _id: null; v: number }>([{ $match: { deletedAt: null, state: 'accepted', decidedOn } }, { $group: { _id: null, v: { $sum: '$awardedHalalas' } } }]);
  return rows[0]?.v ?? 0;
}

// ------------------------------------------------------------------------------------------------
// Leads referred by Customer Service to «التنمية» [CS §6.8; SUS §13]
// ------------------------------------------------------------------------------------------------
export async function listLeads(req: AuthedRequest, q: { open?: boolean }) {
  const eff = await perm(req, 'sustainability.leads', 'view');
  if (!eff) throw forbidden();
  const all = isWide(eff, await sustainabilityDepartmentId());
  const rows = await departmentLeads('sustainability', { open: q.open });
  const items = rows.map((r) => ({ ...r, stateAr: LEAD_STATE_AR[r.state as keyof typeof LEAD_STATE_AR] ?? r.state }));
  return { items, total: items.length, open: items.filter((i) => i.open).length, can: { assign: all && !!(await perm(req, 'sustainability.leads', 'approve')), edit: !!(await perm(req, 'sustainability.leads', 'edit')) } };
}
export async function updateLead(req: AuthedRequest, id: string, input: SusLeadUpdateInput) {
  if (input.assigneeUserId) {
    // Distributing leads is the manager's, as in Sales.
    if (!isWide(await perm(req, 'sustainability.leads', 'approve'), await sustainabilityDepartmentId())) throw forbidden('توزيع العملاء المحتملين لمدير القسم');
    await assertSustainabilityMember(input.assigneeUserId, 'assigneeUserId');
  }
  const lead = await updateDepartmentLead(req, 'sustainability', id, input);
  if (input.assigneeUserId && input.assigneeUserId !== String(req.auth.user._id))
    await notify({ userIds: [input.assigneeUserId], type: 'sustainability.lead.assigned', bodyAr: `${lead.number} — ${lead.customerName}`, link: '/sustainability/leads', data: { leadId: id } });
  return { ok: true };
}
