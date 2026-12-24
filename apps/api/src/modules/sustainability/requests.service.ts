import {
  SUS_HOLDER_AR,
  SUS_REQUEST_CLOSED,
  SUS_REQUEST_HOLDER,
  SUS_REQUEST_STATE_AR,
  arabicSearchRegex,
  createLeadSchema,
  LEAD_STATE_AR,
  type CreateSusDestructionInput,
  type CreateSusInitiativeInput,
  type ListSusRequestsQuery,
  type NotificationType,
  type SusContainerRequestInput,
  type SusHolder,
  type SusRequestActionInput,
  type SusRequestKind,
  type SusRequestState,
  type UpdateSusDestructionInput,
  type UpdateSusInitiativeInput,
  zodIssues,
} from '@eayni/shared';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { notify } from '../../core/notifications/service';
import { claimAttachments } from '../../core/files/service';
import { nextNumber } from '../../core/numbering/service';
import { publish } from '../../core/outbox/service';
import { applyTransition, availableTransitions, getWorkflow, initWorkflow } from '../../core/workflow/engine';
import { User } from '../../core/auth/model';
import { withTransaction } from '../../db';
import { objectIdsOf } from '../../core/coding/access';
import { createLead, originLeads } from '../crm/service';
import { OID, canOn, dayEnd, dayStart, departmentIdOf, isWide, operationsUserIds, perm, stageRelations, sustainabilityDepartmentId, sustainabilityManagerUserIds, userNames } from './access';
import { SusDestruction, SusInitiative } from './model';
import { certificateOf, revenueOf } from './outcomes.service';
import { assertReceiptInput, insertReceipt, receiptsOf } from './receipts.service';
import { findReceipts } from '../ops/weights/receipts';
import { visitAssigneesOfSource, visitPhotoCountOfSource } from '../ops/reads';
import { assertListValue, assertMaterials, entityNames, eventsOf, logEvent, materialNames, requireEntity } from './service';
import { SUS_WORKFLOW } from './workflows';

/**
 * Initiatives [SUS §6] and free destruction requests [SUS §9]. Both are Sustainability records that Operations
 * executes in a thin stage: same record, same number, same attachments and log from registration to the last step
 * (golden rule 6; DECISIONS §26 Q1). Who may do what is decided here, in the API (golden rule 1):
 *  - Sustainability registers the request (which sends it to Operations and tells them — §6.2.1–2), corrects it and
 *    may cancel it before execution. It has no write path to visit dates, photos or weights (§13).
 *  - Operations sets the appointment, postpones or rejects with a reason, and completes the receipt with photos and
 *    weights on the record itself (§6.2.3–4). It has no write path to the request's own data.
 *  - An initiative becomes «تم الإنجاز بنجاح» when Operations completes the receipt (Q17).
 */
const RESOURCE: Record<SusRequestKind, string> = { initiative: 'sustainability.initiatives', destruction: 'sustainability.destruction' };
const RECORD: Record<SusRequestKind, string> = { initiative: 'sustainability_initiative', destruction: 'sustainability_destruction' };
const PATH: Record<SusRequestKind, string> = { initiative: '/sustainability/initiatives', destruction: '/sustainability/destruction' };
const NUMBER: Record<SusRequestKind, 'susInitiative' | 'susDestruction'> = { initiative: 'susInitiative', destruction: 'susDestruction' };
const OPEN_FOR_EDIT: SusRequestState[] = ['ops_new', 'ops_review', 'ops_rejected'];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const M = (kind: SusRequestKind): any => (kind === 'initiative' ? SusInitiative : SusDestruction);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;

// ------------------------------------------------------------------------------------------------
// Who is who
// ------------------------------------------------------------------------------------------------
async function relationsFor(req: AuthedRequest, kind: SusRequestKind, r: { requesterUserId: unknown }): Promise<string[]> {
  const rel = new Set(await stageRelations(req));
  const eff = await perm(req, RESOURCE[kind], 'edit');
  if (eff) {
    if (isWide(eff, await sustainabilityDepartmentId())) rel.add('sus_manager');
    else if (String(r.requesterUserId) === String(req.auth.user._id)) rel.add('sus_requester');
  }
  return [...rel];
}
/** What the caller may see: Sustainability's own reach, plus the Operations queue. `null` = nothing. */
async function visibility(req: AuthedRequest, kind: SusRequestKind, view: 'sustainability' | 'incoming' | 'any', queueOnly = false): Promise<Record<string, unknown> | null> {
  const or: Record<string, unknown>[] = [];
  if (view !== 'incoming') {
    const eff = await perm(req, RESOURCE[kind], 'view');
    if (eff) {
      if (isWide(eff, await sustainabilityDepartmentId())) return {};
      or.push({ requesterUserId: req.auth.user._id });
    }
  }
  const rel = view !== 'sustainability' ? await stageRelations(req) : [];
  if (rel.includes('ops_staff')) or.push(queueOnly ? { holder: 'ops' } : { holdersInvolved: 'ops' });
  // SU2: Finance opens a finished initiative to record its revenue (thin Finance stage, Q5) — nothing else.
  if (kind === 'initiative' && view === 'any' && rel.includes('finance_staff')) or.push({ state: 'done' });
  return or.length ? { $or: or } : null;
}
/** What the caller may read of one kind, as one filter (null: none) — for «الطلبات الواقفة» (DECISIONS §45). */
export const staleVisibility = (req: AuthedRequest, kind: SusRequestKind) => visibility(req, kind, 'any');
export async function canReadRequest(req: AuthedRequest, kind: SusRequestKind, id: string): Promise<boolean> {
  if (!OID.test(id)) return false;
  const vis = await visibility(req, kind, 'any');
  return !!vis && !!(await M(kind).exists({ _id: id, deletedAt: null, ...vis }));
}
/** «سجل الترميز» [DECISIONS §52 ز]: of these requests, those the caller opens — `canReadRequest` in one query. */
export async function openableRequestIds(req: AuthedRequest, kind: SusRequestKind, ids: readonly string[]): Promise<Set<string>> {
  const valid = objectIdsOf(ids);
  const vis = valid.length ? await visibility(req, kind, 'any') : null;
  if (!vis) return new Set();
  const rows: { _id: unknown }[] = await M(kind).find({ _id: { $in: valid }, deletedAt: null, ...vis }).select('_id').lean();
  return new Set(rows.map((r) => String(r._id)));
}
export async function requestLabel(kind: SusRequestKind, idOrNumber: string) {
  const r = await M(kind)
    .findOne({ deletedAt: null, $or: [...(OID.test(idOrNumber) ? [{ _id: idOrNumber }] : []), { number: idOrNumber.toUpperCase() }] })
    .select('number nameAr entityId')
    .lean();
  if (!r) return null;
  const label = r.nameAr ?? (await entityNames([r.entityId])).get(String(r.entityId)) ?? '';
  return { id: String(r._id), label: `${r.number} — ${label}` };
}
async function load(req: AuthedRequest, kind: SusRequestKind, id: string): Promise<Row> {
  if (!OID.test(id)) throw notFound();
  const vis = await visibility(req, kind, 'any');
  const r = vis ? await M(kind).findOne({ _id: id, deletedAt: null, ...vis }) : null;
  if (!r) throw notFound();
  return r;
}

// ------------------------------------------------------------------------------------------------
// Cards
// ------------------------------------------------------------------------------------------------
export async function cards(kind: SusRequestKind, rows: Row[]) {
  const [entities, materials, people] = await Promise.all([entityNames(rows.map((r) => r.entityId)), materialNames(), userNames(rows.map((r) => r.ops?.assigneeUserId))]);
  return rows.map((r) => {
    const state = r.state as SusRequestState;
    const closed = SUS_REQUEST_CLOSED.includes(state);
    return {
      _id: String(r._id),
      kind,
      number: r.number as string,
      nameAr: (r.nameAr ?? null) as string | null,
      entityId: String(r.entityId),
      entityName: entities.get(String(r.entityId)) ?? '',
      region: r.region as string,
      location: (r.location ?? '') as string,
      locationUrl: (r.locationUrl ?? '') as string,
      materialCodes: r.materialCodes as string[],
      materialNames: (r.materialCodes as string[]).map((c) => materials.get(c) ?? c),
      requestedDate: (kind === 'initiative' ? r.visitDate : r.requestedPickupDate) as string,
      vehicleRequested: kind === 'initiative' ? !!r.vehicleRequested : undefined,
      estimatedQuantityKg: kind === 'destruction' ? (r.estimatedQuantityKg as number) : undefined,
      scheduledAt: (r.ops?.scheduledAt ?? null) as Date | null,
      assigneeName: r.ops?.assigneeUserId ? (people.get(String(r.ops.assigneeUserId)) ?? '') : '',
      receivedKg: (r.receivedKg ?? 0) as number,
      requesterUserId: String(r.requesterUserId),
      requesterName: (r.requesterName ?? '') as string,
      createdAt: r.createdAt as Date,
      state,
      stateAr: SUS_REQUEST_STATE_AR[kind][state],
      holder: r.holder as SusHolder,
      closed,
      // A closed record (done, cancelled) is with nobody.
      holderAr: closed ? '—' : SUS_HOLDER_AR[r.holder as SusHolder],
      dueAt: (r.dueAt ?? null) as Date | null,
      overdue: !closed && !!r.dueAt && new Date(r.dueAt).getTime() < Date.now(),
    };
  });
}

function narrow(kind: SusRequestKind, q: ListSusRequestsQuery): Record<string, unknown> {
  const f: Record<string, unknown> = {};
  if (q.state) f.state = q.state;
  else if (q.open) f.state = { $nin: SUS_REQUEST_CLOSED };
  if (q.entityId) f.entityId = q.entityId;
  if (q.region) f.region = q.region;
  if (q.materialCode) f.materialCodes = q.materialCode;
  if (q.from || q.to) f.createdAt = { ...(q.from ? { $gte: dayStart(q.from) } : {}), ...(q.to ? { $lt: dayEnd(q.to) } : {}) };
  if (q.q) f.$and = [{ $or: [{ number: q.q.toUpperCase() }, ...(kind === 'initiative' ? [{ nameAr: arabicSearchRegex(q.q) }] : []), { 'contact.name': arabicSearchRegex(q.q) }] }];
  return f;
}

export async function listRequests(req: AuthedRequest, kind: SusRequestKind, q: ListSusRequestsQuery) {
  const vis = await visibility(req, kind, q.view, q.view === 'incoming' && !!q.open);
  if (!vis) throw forbidden(q.view === 'incoming' ? 'هذه القائمة لقسم التشغيل' : undefined);
  const rows = await M(kind).find({ deletedAt: null, ...narrow(kind, q), ...vis }).sort({ createdAt: -1 }).limit(500).lean();
  const items = await cards(kind, rows);
  return { items, total: items.length, totalReceivedKg: items.reduce((s, i) => s + i.receivedKg, 0) };
}

// ------------------------------------------------------------------------------------------------
// Registering (Sustainability) — sends the request to Operations [SUS §6.2.1–2, §9]
// ------------------------------------------------------------------------------------------------
async function tellOperations(kind: SusRequestKind, r: { _id: unknown; number: string }, title: string, skip?: string) {
  await notify({
    userIds: (await operationsUserIds()).filter((u) => u !== skip),
    type: `sustainability.${kind}.to_operations` as NotificationType,
    bodyAr: `${r.number} — ${title}`,
    link: `${PATH[kind]}/${r._id}`,
    data: { id: String(r._id), kind },
  });
}

async function create(req: AuthedRequest, kind: SusRequestKind, input: CreateSusInitiativeInput | CreateSusDestructionInput, own: Record<string, unknown>, title: (entityName: string) => string) {
  const entity = await requireEntity(input.entityId);
  await assertListValue('sustainability.regions', input.region, 'region');
  await assertMaterials(input.materialCodes);
  const def = await getWorkflow(SUS_WORKFLOW[kind]);
  const departmentId = await sustainabilityDepartmentId();
  const doc = await withTransaction(async (session) => {
    const wf = await initWorkflow(def);
    const [d] = await M(kind).create(
      [
        {
          number: await nextNumber(NUMBER[kind], session),
          departmentId,
          entityId: entity._id,
          contact: input.contact,
          location: input.location,
          locationUrl: input.locationUrl,
          region: input.region,
          materialCodes: input.materialCodes,
          notes: input.notes,
          attachmentIds: input.attachmentIds,
          requesterUserId: req.auth.user._id,
          requesterName: req.auth.user.displayNameAr,
          ...own,
          ...wf,
          holder: SUS_REQUEST_HOLDER[wf.state as SusRequestState],
          holdersInvolved: ['sustainability', 'ops'],
        },
      ],
      { session },
    );
    if (input.attachmentIds.length) await claimAttachments(input.attachmentIds, RECORD[kind], String(d._id), req.auth.user._id, session);
    await logEvent(req, { recordType: kind, recordId: d._id, type: 'created', to: SUS_REQUEST_STATE_AR[kind][wf.state as SusRequestState] }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: RESOURCE[kind], resourceId: String(d._id), after: { number: d.number, entityId: String(entity._id), region: input.region } }, session);
    await publish({ type: `sustainability.${kind}.sent_to_operations`, aggregateType: RECORD[kind], aggregateId: String(d._id), actorUserId: String(req.auth.user._id), payload: { id: String(d._id), number: d.number, entityId: String(entity._id), region: input.region, materialCodes: input.materialCodes } }, session);
    return d;
  });
  const name = (await entityNames([entity._id])).get(String(entity._id)) ?? '';
  await tellOperations(kind, doc, title(name), String(req.auth.user._id));
  return getRequest(req, kind, String(doc._id));
}
export const createInitiative = (req: AuthedRequest, input: CreateSusInitiativeInput) =>
  create(req, 'initiative', input, { nameAr: input.nameAr, vehicleRequested: input.vehicleRequested, visitDate: input.visitDate, entityWorkingHours: input.entityWorkingHours }, (e) => `${input.nameAr} (${e})`);
export const createDestruction = (req: AuthedRequest, input: CreateSusDestructionInput) =>
  create(req, 'destruction', input, { estimatedQuantityKg: input.estimatedQuantityKg, requestedPickupDate: input.requestedPickupDate }, (e) => `طلب إتلاف مواد مجاناً — ${e}`);

// ------------------------------------------------------------------------------------------------
// Reading
// ------------------------------------------------------------------------------------------------
export async function getRequest(req: AuthedRequest, kind: SusRequestKind, id: string) {
  const r = await load(req, kind, id);
  const def = await getWorkflow(SUS_WORKFLOW[kind]);
  const rel = await relationsFor(req, kind, r);
  const [card] = await cards(kind, [r.toObject()]);
  const sus = rel.includes('sus_manager') || rel.includes('sus_requester');
  const state = r.state as SusRequestState;
  const names = await userNames([r.ops?.scheduledByUserId, r.ops?.completedByUserId]);
  const lead = kind === 'initiative' && r.containerRequest?.leadId ? (await originLeads(RECORD.initiative, [r._id]))[0] : undefined;
  return {
    ...card,
    contact: { name: r.contact.name, mobile: r.contact.mobile, altPhone: r.contact.altPhone ?? null, jobTitle: r.contact.jobTitle ?? null },
    entityWorkingHours: kind === 'initiative' ? (r.entityWorkingHours ?? '') : undefined,
    notes: r.notes ?? '',
    attachmentIds: (r.attachmentIds ?? []).map(String),
    ops: {
      scheduledAt: r.ops?.scheduledAt ?? null,
      scheduledByName: r.ops?.scheduledByUserId ? (names.get(String(r.ops.scheduledByUserId)) ?? '') : '',
      assigneeUserId: r.ops?.assigneeUserId ? String(r.ops.assigneeUserId) : null,
      assigneeName: card.assigneeName,
      photoAttachmentIds: (r.ops?.photoAttachmentIds ?? []).map(String),
      completedAt: r.ops?.completedAt ?? null,
      completedByName: r.ops?.completedByUserId ? (names.get(String(r.ops.completedByUserId)) ?? '') : '',
      lastReason: r.ops?.lastReason ?? null,
      assessmentNote: kind === 'destruction' ? (r.ops?.assessmentNote ?? '') : undefined,
      pickupMethod: kind === 'destruction' ? (r.ops?.pickupMethod ?? '') : undefined,
    },
    receipts: await receiptsOf(kind, r._id),
    containerRequest:
      kind === 'initiative' && r.containerRequest?.leadId
        ? {
            containerType: r.containerRequest.containerType ?? '',
            count: r.containerRequest.count ?? null,
            note: r.containerRequest.note ?? '',
            at: r.containerRequest.at,
            leadNumber: r.containerRequest.leadNumber,
            // «طلب متابعة إلى قسم المبيعات»: the state and outcome Sales records on the lead come back here.
            leadStateAr: lead ? (LEAD_STATE_AR[lead.state as keyof typeof LEAD_STATE_AR] ?? lead.state) : '',
            leadAssigneeName: lead?.assigneeName ?? '',
            leadOutcome: lead?.outcome ?? '',
          }
        : null,
    // SU2 [SUS §6.2]: the certificate issued for the entity and the revenue Finance approved (read-only here).
    certificate: kind === 'initiative' && (sus || (await perm(req, 'sustainability.certificates', 'view'))) ? await certificateOf(r._id) : undefined,
    revenue: kind === 'initiative' ? await revenueOf(req, r._id) : undefined,
    actions: availableTransitions(def, state, rel).map((t) => ({ code: t.code, labelAr: t.labelAr, requireReason: t.requireReason })),
    can: {
      edit: sus && OPEN_FOR_EDIT.includes(state),
      addNotes: sus && !SUS_REQUEST_CLOSED.includes(state),
      containerRequest: kind === 'initiative' && sus && state !== 'cancelled' && !r.containerRequest?.leadId,
      opsStage: rel.includes('ops_staff'),
    },
    log: await eventsOf(kind, r._id),
  };
}

// ------------------------------------------------------------------------------------------------
// Editing (Sustainability only — the request's own data)
// ------------------------------------------------------------------------------------------------
export async function updateRequest(req: AuthedRequest, kind: SusRequestKind, id: string, input: UpdateSusInitiativeInput | UpdateSusDestructionInput) {
  const r = await load(req, kind, id);
  if (!(await canOn(req, RESOURCE[kind], 'edit', [r.requesterUserId]))) throw forbidden('تعديل بيانات الطلب لقسم التنمية المستدامة');
  const state = r.state as SusRequestState;
  if (SUS_REQUEST_CLOSED.includes(state)) throw badRequest('الطلب مغلق ولا يقبل التعديل');
  const { addAttachmentIds, ...fields } = input;
  const light = Object.keys(fields).every((k) => k === 'notes');
  // Once Operations has set the appointment the request's data is what they planned on: only notes and files are added.
  if (!light && !OPEN_FOR_EDIT.includes(state)) throw badRequest('لا تُعدّل بيانات الطلب بعد تحديد الموعد؛ يمكن إضافة ملاحظات ومرفقات فقط');
  await assertListValue('sustainability.regions', fields.region, 'region');
  if (fields.materialCodes) await assertMaterials(fields.materialCodes);
  const changed = [...Object.keys(fields), ...(addAttachmentIds?.length ? ['attachments'] : [])];
  if (!changed.length) return getRequest(req, kind, id);
  const before = Object.fromEntries(Object.keys(fields).map((k) => [k, r[k]]));
  await withTransaction(async (session) => {
    if (addAttachmentIds?.length) await claimAttachments(addAttachmentIds, RECORD[kind], String(r._id), req.auth.user._id, session);
    await M(kind).updateOne({ _id: r._id }, { ...(Object.keys(fields).length ? { $set: fields } : {}), ...(addAttachmentIds?.length ? { $addToSet: { attachmentIds: { $each: addAttachmentIds } } } : {}) }, { session });
    await logEvent(req, { recordType: kind, recordId: r._id, type: 'edited', fields: changed }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: RESOURCE[kind], resourceId: id, before, after: fields }, session);
    // SR7 [DECISIONS §43 Q22]: a file added once the request has reached Operations is a hand-off of its own.
    if (addAttachmentIds?.length)
      await publish({ type: `sustainability.${kind}.document_added`, aggregateType: RECORD[kind], aggregateId: String(r._id), actorUserId: String(req.auth.user._id), payload: { id: String(r._id), number: r.number, attachmentIds: addAttachmentIds } }, session);
  });
  if (addAttachmentIds?.length) await tellOperationsOfDocument(kind, r, String(req.auth.user._id));
  return getRequest(req, kind, id);
}

/**
 * «مستند جديد على INI-…» (SR7 [DECISIONS §43 Q22]): Operations' desk, on Operations' request page, and the people named on
 * the request's open visits, on their visit. The one who added it is not told.
 */
async function tellOperationsOfDocument(kind: SusRequestKind, r: { _id: unknown; number: string }, me: string) {
  const sourceType = kind === 'initiative' ? 'sus_initiative' : 'sus_destruction';
  const type = `sustainability.${kind}.document_added` as NotificationType;
  const bodyAr = `مستند جديد على ${r.number}`;
  const data = { id: String(r._id), kind };
  const desk = (await operationsUserIds()).filter((u) => u !== me);
  if (desk.length) await notify({ userIds: desk, type, bodyAr, link: `/ops/requests/${sourceType}/${String(r._id)}`, data });
  const told = new Set([...desk, me]);
  for (const v of await visitAssigneesOfSource(sourceType, String(r._id))) {
    const userIds = v.userIds.filter((u) => !told.has(u));
    userIds.forEach((u) => told.add(u));
    if (userIds.length) await notify({ userIds, type, bodyAr, link: `/ops/visits/${v.visitId}`, data: { ...data, visitId: v.visitId } });
  }
}

// ------------------------------------------------------------------------------------------------
// Actions: the Operations stage and Sustainability's resend / cancel
// ------------------------------------------------------------------------------------------------
const OPS_FIELDS = ['scheduledAt', 'assigneeUserId', 'assessmentNote', 'pickupMethod', 'receipt'] as const;

export async function requestAction(req: AuthedRequest, kind: SusRequestKind, id: string, input: SusRequestActionInput) {
  const r = await load(req, kind, id);
  const rel = await relationsFor(req, kind, r);
  const isOps = rel.includes('ops_staff');
  const code = input.action;
  // §13: visit dates, photos and weights are written by Operations only, whatever the workflow configuration says.
  if (!isOps && (code.startsWith('ops_') || OPS_FIELDS.some((f) => input[f] !== undefined))) throw forbidden('مواعيد الزيارات والصور والأوزان من صلاحيات قسم التشغيل');
  if (isOps && !code.startsWith('ops_')) throw forbidden('إعادة الإرسال والإلغاء لقسم التنمية المستدامة');
  if (kind === 'initiative' && (input.assessmentNote !== undefined || input.pickupMethod !== undefined)) throw badRequest('دراسة الكميات وآلية الاستلام لطلبات الإتلاف');
  const def = await getWorkflow(SUS_WORKFLOW[kind]);
  const set: Record<string, unknown> = {};
  const now = new Date();
  if (input.assessmentNote !== undefined) set['ops.assessmentNote'] = input.assessmentNote;
  if (input.pickupMethod !== undefined) set['ops.pickupMethod'] = input.pickupMethod;
  if (code === 'ops_schedule') {
    if (!input.scheduledAt) throw badRequest('حدّد الموعد', [{ path: 'scheduledAt', message: 'حدّد تاريخ ووقت الموعد' }]);
    set['ops.scheduledAt'] = new Date(input.scheduledAt);
    set['ops.scheduledByUserId'] = req.auth.user._id;
    if (input.assigneeUserId) {
      const opsDept = await departmentIdOf('ops');
      if (!(await User.exists({ _id: input.assigneeUserId, departmentId: opsDept, status: 'active', deletedAt: null }))) throw badRequest('الموظف ليس من قسم التشغيل', [{ path: 'assigneeUserId', message: 'اختر من موظفي التشغيل' }]);
      set['ops.assigneeUserId'] = input.assigneeUserId;
    }
  } else if (input.scheduledAt !== undefined || input.assigneeUserId !== undefined) throw badRequest('الموعد والمكلّف يُحددان عند الجدولة');
  if (code === 'ops_complete') {
    // «يرفع التشغيل الصور التوثيقية والأوزان على المبادرة نفسها» [SUS §6.2.4]
    if (input.receiptIds) {
      // O2 [DECISIONS §28 Q8]: the weights were recorded on Operations' visits, in the one store — no second entry.
      if (input.receipt) throw badRequest('أدخل الأوزان أو اختر السجلات المسجلة، لا الاثنين');
      const rows = await findReceipts({ _id: { $in: input.receiptIds }, sourceType: kind, sourceId: r._id, supersededById: null });
      if (rows.length !== input.receiptIds.length) throw badRequest('سجلات الأوزان ليست لهذا الطلب', [{ path: 'receiptIds', message: 'اختر أوزان هذا الطلب' }]);
      // QA-f FLW-11 [SUS §6.2.4; DECISIONS §26 Q17, §43 Q21]: the documentation photo may be on the weights, on the record,
      // or on any of the initiative's own visits (its photos before, after or per field).
      if (kind === 'initiative' && !rows.some((x) => (x.photoAttachmentIds ?? []).length) && !(r.ops?.photoAttachmentIds ?? []).length && !(await visitPhotoCountOfSource('sus_initiative', String(r._id))))
        throw badRequest('أرفق صورة توثيقية واحدة على الأقل', [{ path: 'receipt.photoAttachmentIds', message: 'الصور التوثيقية مطلوبة' }]);
    } else {
      if (!input.receipt) throw badRequest('أدخل الأوزان المستلمة', [{ path: 'receipt', message: 'الأوزان مطلوبة لإتمام الاستلام' }]);
      await assertReceiptInput(input.receipt);
      if (kind === 'initiative' && !input.receipt.photoAttachmentIds.length) throw badRequest('أرفق صورة توثيقية واحدة على الأقل', [{ path: 'receipt.photoAttachmentIds', message: 'الصور التوثيقية مطلوبة' }]);
    }
    set['ops.completedAt'] = now;
    set['ops.completedByUserId'] = req.auth.user._id;
  } else if (input.receipt !== undefined || input.receiptIds !== undefined) throw badRequest('الأوزان تُرفع عند إتمام الاستلام');
  if (['ops_postpone', 'ops_reject', 'cancel'].includes(code)) set['ops.lastReason'] = input.reason?.trim();

  const from = r.state as SusRequestState;
  let receivedKg = 0;
  const res = await withTransaction(async (session) => {
    const out = await applyTransition({
      def,
      record: { _id: r._id, number: r.number, state: r.state, stateEnteredAt: r.stateEnteredAt, dueAt: r.dueAt ?? null, closedAt: r.closedAt ?? null },
      recordType: RECORD[kind],
      transition: code,
      actor: actorFrom(req),
      actorRelations: rel,
      payload: { scheduledAt: input.scheduledAt },
      reason: input.reason,
      departmentId: await sustainabilityDepartmentId(),
      now,
      session,
      persist: async (fields, s) => {
        const holder = SUS_REQUEST_HOLDER[fields.state as SusRequestState];
        const upd = await M(kind).updateOne({ _id: r._id, state: from }, { $set: { ...fields, holder, ...set }, $addToSet: { holdersInvolved: holder } }, { session: s });
        return upd.modifiedCount === 1;
      },
    });
    if (code === 'ops_complete' && input.receipt) {
      const photos = input.receipt.photoAttachmentIds;
      if (photos.length) await claimAttachments(photos, RECORD[kind], String(r._id), req.auth.user._id, session);
      const label = r.nameAr ?? (await entityNames([r.entityId])).get(String(r.entityId)) ?? '';
      const receipt = await insertReceipt(req, { type: kind, id: r._id, number: r.number, label, entityId: r.entityId, region: r.region }, input.receipt, 'ops_stage', session);
      receivedKg = receipt.totalKg;
      await M(kind).updateOne({ _id: r._id }, { $inc: { receivedKg: receipt.totalKg }, $addToSet: { 'ops.photoAttachmentIds': { $each: photos } } }, { session });
      await publish({ type: 'sustainability.receipt.recorded', aggregateType: 'sustainability_receipt', aggregateId: String(receipt._id), actorUserId: String(req.auth.user._id), payload: { id: String(receipt._id), number: receipt.number, sourceType: kind, sourceId: String(r._id), entityId: String(r.entityId), receivedOn: receipt.receivedOn, totalKg: receipt.totalKg, lines: input.receipt.lines } }, session);
    }
    const L = SUS_REQUEST_STATE_AR[kind];
    const note = [input.reason?.trim(), receivedKg ? `الوزن المستلم: ${receivedKg} كجم` : ''].filter(Boolean).join(' — ');
    // The appointment is kept as a date on the row, the page shows it in Riyadh time and the reader's calendar (QA-e SUS-2).
    const scheduledAt = code === 'ops_schedule' && input.scheduledAt ? new Date(input.scheduledAt as string) : undefined;
    await logEvent(req, { recordType: kind, recordId: r._id, type: code, from: L[from], to: L[out.to as SusRequestState], note: note || undefined, scheduledAt }, session);
    await recordAudit(actorFrom(req), { action: 'transition', resource: RESOURCE[kind], resourceId: String(r._id), before: { state: from }, after: { state: out.to, reason: input.reason, scheduledAt: input.scheduledAt, receivedKg: receivedKg || undefined } }, session);
    const event = code === 'ops_schedule' ? 'scheduled' : code === 'ops_complete' ? 'completed' : code === 'ops_reject' ? 'rejected' : code === 'cancel' ? 'cancelled' : code === 'resend' ? 'sent_to_operations' : 'state_changed';
    await publish({ type: `sustainability.${kind}.${event}`, aggregateType: RECORD[kind], aggregateId: String(r._id), actorUserId: String(req.auth.user._id), payload: { id: String(r._id), number: r.number, state: out.to, transition: code, scheduledAt: input.scheduledAt, receivedKg: receivedKg || undefined } }, session);
    return out;
  });

  // §13 «إشعارات تلقائية عند تحويل الطلبات وتحديث حالتها»
  const me = String(req.auth.user._id);
  const to = res.to as SusRequestState;
  const title = r.nameAr ?? 'طلب إتلاف مواد مجاناً';
  const body = `${r.number} — ${title}: ${SUS_REQUEST_STATE_AR[kind][to]}${input.reason ? ` — ${input.reason.trim()}` : ''}`;
  if (isOps) {
    const type = kind === 'initiative' ? (code === 'ops_schedule' ? 'scheduled' : code === 'ops_complete' ? 'completed' : 'state_changed') : 'state_changed';
    await notify({ userIds: [...new Set([String(r.requesterUserId), ...(await sustainabilityManagerUserIds())])].filter((u) => u !== me), type: `sustainability.${kind}.${type}` as NotificationType, bodyAr: body, link: `${PATH[kind]}/${r._id}`, data: { id: String(r._id), kind } });
  } else if (code === 'resend') await tellOperations(kind, r, title, me);
  else await notify({ userIds: (await operationsUserIds()).filter((u) => u !== me), type: `sustainability.${kind}.state_changed` as NotificationType, bodyAr: body, link: `${PATH[kind]}/${r._id}`, data: { id: String(r._id), kind } });
  return getRequest(req, kind, id);
}

// ------------------------------------------------------------------------------------------------
// Container request → Sales follow-up [SUS §6.2 متطلبات إضافية]
// ------------------------------------------------------------------------------------------------
export async function requestContainer(req: AuthedRequest, id: string, input: SusContainerRequestInput) {
  const r = await load(req, 'initiative', id);
  if (!(await canOn(req, RESOURCE.initiative, 'edit', [r.requesterUserId]))) throw forbidden();
  if (r.state === 'cancelled') throw badRequest('المبادرة ملغاة');
  if (r.containerRequest?.leadId) throw conflict('سبق تحويل طلب الحاوية إلى المبيعات');
  const entityName = (await entityNames([r.entityId])).get(String(r.entityId)) ?? '';
  const what = [input.containerType, input.count ? `العدد: ${input.count}` : ''].filter(Boolean).join(' — ');
  // The same validation as any referral; the lead is one shared record in the CRM core (golden rule 2).
  const parsed = createLeadSchema.safeParse({
    customerName: entityName,
    contactName: r.contact.name,
    phone: r.contact.mobile,
    interest: `طلب توفير حاوية للتجميع${what ? ` (${what})` : ''}`.slice(0, 500),
    notes: [input.note, `المبادرة ${r.number} — ${r.nameAr}`, r.location, r.locationUrl].filter(Boolean).join('\n').slice(0, 2000),
    channel: `التنمية المستدامة — ${r.number}`.slice(0, 60),
    targetDepartment: 'sales',
    attachmentIds: [],
  });
  if (!parsed.success) throw badRequest('بيانات طلب الحاوية غير صحيحة', zodIssues(parsed.error.issues).map((i) => ({ path: i.path.join('.'), message: i.message })));
  const lead = await createLead(req, parsed.data, { label: `${r.number} — ${r.nameAr}`, record: { type: RECORD.initiative, id: String(r._id) } });
  await M('initiative').updateOne({ _id: r._id }, { $set: { containerRequest: { ...input, leadId: lead._id, leadNumber: lead.number, byUserId: req.auth.user._id, at: new Date() } } });
  await logEvent(req, { recordType: 'initiative', recordId: r._id, type: 'container_request', note: `${lead.number}${what ? ` — ${what}` : ''}` });
  await recordAudit(actorFrom(req), { action: 'update', resource: RESOURCE.initiative, resourceId: id, after: { containerRequest: input, leadNumber: lead.number } });
  await publish({ type: 'sustainability.container_request.referred', aggregateType: RECORD.initiative, aggregateId: String(r._id), actorUserId: String(req.auth.user._id), payload: { id: String(r._id), number: r.number, leadId: String(lead._id), leadNumber: lead.number } });
  return getRequest(req, 'initiative', id);
}

/** Operations staff, for the «المكلّف» picker of the stage. */
export async function operationsStaff(req: AuthedRequest) {
  if (!(await stageRelations(req)).includes('ops_staff')) throw forbidden();
  const opsDept = await departmentIdOf('ops');
  const rows = opsDept ? await User.find({ departmentId: opsDept, status: 'active', deletedAt: null }).select('displayNameAr').sort({ displayNameAr: 1 }).lean() : [];
  return { items: rows.map((u) => ({ userId: String(u._id), fullNameAr: u.displayNameAr })) };
}

/** Scheduled visits and pickups for the calendar of whoever may open the records [SUS §8]. */
export async function scheduledBetween(req: AuthedRequest, from: Date, to: Date) {
  const out: { _id: string; kind: SusRequestKind; number: string; title: string; scheduledAt: Date; location: string; state: SusRequestState }[] = [];
  for (const kind of ['initiative', 'destruction'] as const) {
    const vis = await visibility(req, kind, 'any');
    if (!vis) continue;
    const rows = await M(kind).find({ deletedAt: null, 'ops.scheduledAt': { $gte: from, $lt: to }, state: { $ne: 'cancelled' }, ...vis }).select('number nameAr entityId ops.scheduledAt location state').limit(300).lean();
    const names = await entityNames(rows.map((r: Row) => r.entityId));
    for (const r of rows) out.push({ _id: String(r._id), kind, number: r.number, title: kind === 'initiative' ? `مبادرة: ${r.nameAr}` : `استلام مواد للإتلاف: ${names.get(String(r.entityId)) ?? ''}`, scheduledAt: r.ops.scheduledAt, location: r.location ?? '', state: r.state });
  }
  return out;
}
