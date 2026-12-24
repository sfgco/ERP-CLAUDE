import type { ClientSession, Types } from 'mongoose';
import {
  FIN_ATTACHMENT_KIND_AR,
  FIN_PAYMENT_METHOD_AR,
  FIN_PRIORITY_AR,
  FIN_PROJECT_REF_TYPE_AR,
  FIN_REQUEST_LIVE_STATES,
  FIN_REQUEST_STATE_AR,
  arabicSearchRegex,
  normalizeArabic,
  normalizeInvoiceNumber,
  finPaymentState,
  type FinPaymentMethod,
  type FinPriority,
  type FinRequestActionInput,
  type FinRequestInput,
  type FinRequestListQuery,
  type FinRequestState,
  type FinRequestType,
} from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, conflict, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { claimAttachments } from '../../core/files/service';
import { Attachment } from '../../core/files/model';
import { notify } from '../../core/notifications/service';
import { nextNumber } from '../../core/numbering/service';
import { publish } from '../../core/outbox/service';
import { Party } from '../../core/parties/model';
import { findPartyByNumbers } from '../../core/parties/service';
import { resolveRecord } from '../../core/records/resolvers';
import { getSetting } from '../../core/settings/service';
import { applyTransition, availableTransitions, getWorkflow, initWorkflow, stageHistory } from '../../core/workflow/engine';
import { withTransaction, type FieldsOf } from '../../db';
import { financeDepartmentEmployees, financeEmployeeCards } from '../hr/financePort';
import { riyadhDate } from '../../core/dates/businessDays';
import { OID, departmentNames, finReach, financeRelations, financeUserIds, logRequestEvent, userNames, type FinReach } from './access';
import { FinCase, FinCompletion } from './cases.model';
import { CUSTODY_TYPE, assertCustodyOf, custodyBalance } from './custody.service';
import { paidOf } from './ledger';
import { FinCustody, FinPayment } from './payments.model';
import { FinCostCentre, FinRequest, FinRequestEvent, FinStatement, type FinRequestDoc } from './requests.model';
import { refreshStatementState } from './statements.service';
import { FIN_REQUEST_WORKFLOW } from './workflows';

/**
 * The department financial request [FIN §3, §4 أ, §5, §13, §15 steps 1–2; DECISIONS §29]. The department side of the
 * journey: a manager (or a delegate) prepares a draft, the manager sends it, the system numbers it and tells Finance.
 * Golden rule 6: this record is the request for good — Finance attaches its own data to it and never re-creates it.
 */
export type Doc = FinRequestDoc & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };
export const RECORD = 'fin_request';
/** The steps taken on the request's own page; the Finance steps go through the Finance inbox (`review.service.ts`). */
const DEPARTMENT_ACTIONS = ['send', 'withdraw'];
/** The department's data is the department's to change: as a draft, and again when Finance asks for completion [FIN §5]. */
const EDITABLE_STATES = ['draft', 'needs_completion'];

const typesList = () => getSetting('finance.requestTypes') as Promise<FinRequestType[]>;
const idOf = (d: { _id: unknown }) => String(d._id);

// ---- Reach ---------------------------------------------------------------------------------------------
/** Manager of the department: everything of it. Delegate: what they prepared or answered, and what waits for completion (Q5). */
export function side(r: FinReach, d: Pick<Doc, 'departmentId' | 'requesterUserId' | 'state'> & { answeredByUserIds?: unknown[] | null; purchaseRef?: { raised?: boolean | null } | null }): 'manager' | 'delegate' | null {
  // Procurement P4 [PRC §6]: a supplier invoice Procurement raised from a purchase order is Procurement's to answer.
  if (d.purchaseRef?.raised) return null;
  const dept = String(d.departmentId);
  if (r.managed.includes(dept)) return 'manager';
  if (r.delegated.includes(dept) && (String(d.requesterUserId) === r.userId || d.state === 'needs_completion' || (d.answeredByUserIds ?? []).some((u) => String(u) === r.userId))) return 'delegate';
  return null;
}
/** Finance and the executive read every request that has been sent; a draft is the department's alone. */
const canRead = (r: FinReach, d: Pick<Doc, 'departmentId' | 'requesterUserId' | 'state'>) => !!side(r, d) || (r.reader && d.state !== 'draft');
export function relationsFor(req: AuthedRequest, r: FinReach, d: Pick<Doc, 'departmentId' | 'requesterUserId' | 'sentByUserId' | 'state'>): string[] {
  const rel: string[] = [];
  const s = side(r, d);
  if (s === 'manager') rel.push('fin_sender');
  if (s === 'delegate') rel.push('fin_delegate');
  // Segregation rule 1 [FIN §12]: nobody holds a Finance relation over a request they prepared or sent.
  const own = String(d.requesterUserId) === r.userId || String(d.sentByUserId ?? '') === r.userId;
  if (!own) rel.push(...financeRelations(req.auth.user));
  return rel;
}
/** The list's scope for the caller's reach — also read by «الطلبات الواقفة» (DECISIONS §45). */
export function listScope(r: FinReach): Record<string, unknown> | null {
  const or: Record<string, unknown>[] = [];
  if (r.reader) or.push({ state: { $ne: 'draft' } });
  if (r.managed.length) or.push({ departmentId: { $in: r.managed }, 'purchaseRef.raised': { $ne: true } });
  if (r.delegated.length) or.push({ departmentId: { $in: r.delegated }, 'purchaseRef.raised': { $ne: true }, $or: [{ requesterUserId: r.userId }, { state: 'needs_completion' }, { answeredByUserIds: r.userId }] });
  return or.length ? { $or: or } : null;
}
export async function load(req: AuthedRequest, id: string): Promise<{ r: FinReach; d: Doc }> {
  const r = await finReach(req);
  if (!OID.test(id)) throw notFound();
  const d = (await FinRequest.findOne({ _id: id, deletedAt: null }).lean()) as unknown as Doc | null;
  if (!d || !canRead(r, d)) throw notFound();
  return { r, d };
}

// ---- Shaping -------------------------------------------------------------------------------------------
async function shape(req: AuthedRequest, r: FinReach, docs: Doc[], full = false) {
  if (!docs.length) return [];
  const [types, depts, users, centres, statements, def] = await Promise.all([
    typesList(),
    departmentNames(docs.map((d) => d.departmentId)),
    userNames(docs.flatMap((d) => [d.requesterUserId, d.sentByUserId])),
    FinCostCentre.find({ _id: { $in: docs.map((d) => d.costCentreId).filter(Boolean) } }).select('nameAr code').lean(),
    FinStatement.find({ _id: { $in: docs.map((d) => d.statementId).filter(Boolean) } }).select('number').lean(),
    getWorkflow(FIN_REQUEST_WORKFLOW),
  ]);
  const typeAr = new Map(types.map((t) => [t.code, t.nameAr]));
  const centre = new Map(centres.map((c) => [String(c._id), c]));
  const statement = new Map(statements.map((s) => [String(s._id), s.number]));
  return docs.map((d) => {
    const s = side(r, d);
    const rel = relationsFor(req, r, d);
    const draft = d.state === 'draft';
    const actions = availableTransitions(def, d.state, rel).filter((t) => DEPARTMENT_ACTIONS.includes(t.code));
    const c = d.claimed ?? {};
    return {
      _id: idOf(d),
      number: d.number,
      departmentId: String(d.departmentId),
      departmentAr: depts.get(String(d.departmentId))?.nameAr ?? '',
      requesterUserId: String(d.requesterUserId),
      requesterName: users.get(String(d.requesterUserId)) ?? '',
      sentByName: d.sentByUserId ? (users.get(String(d.sentByUserId)) ?? '') : '',
      sentAt: d.sentAt ?? null,
      typeCode: d.typeCode ?? null,
      typeAr: d.typeCode ? (typeAr.get(d.typeCode) ?? d.typeCode) : '',
      supplier: { partyId: d.supplier?.partyId ? String(d.supplier.partyId) : null, proposed: d.supplier?.proposed?.name ? { name: d.supplier.proposed.name, vatNumber: d.supplier.proposed.vatNumber ?? null, crNumber: d.supplier.proposed.crNumber ?? null } : null, name: d.supplier?.nameSnapshot ?? '' },
      payee: { kind: d.payee?.kind ?? 'supplier', employeeId: d.payee?.employeeId ? String(d.payee.employeeId) : null, name: d.payee?.nameSnapshot ?? '' },
      supplierInvoiceNumber: d.supplierInvoiceNumber ?? '',
      invoiceDate: d.invoiceDate ?? null,
      dueDate: d.dueDate ?? null,
      description: d.description ?? '',
      claimed: { netHalalas: c.netHalalas ?? null, vatRateBp: c.vatRateBp ?? null, vatHalalas: c.vatHalalas ?? null, totalHalalas: c.totalHalalas ?? null },
      projectRef: d.projectRef?.id ? { type: d.projectRef.type, typeAr: FIN_PROJECT_REF_TYPE_AR[d.projectRef.type as keyof typeof FIN_PROJECT_REF_TYPE_AR] ?? d.projectRef.type, id: d.projectRef.id, label: d.projectRef.label ?? '' } : null,
      costCentreId: d.costCentreId ? String(d.costCentreId) : null,
      costCentreAr: d.costCentreId ? (centre.get(String(d.costCentreId))?.nameAr ?? '') : '',
      custodyId: d.custodyId ? String(d.custodyId) : null,
      priority: d.priority as FinPriority,
      priorityAr: FIN_PRIORITY_AR[d.priority as FinPriority],
      notes: d.notes ?? '',
      statementId: d.statementId ? String(d.statementId) : null,
      statementNumber: d.statementId ? (statement.get(String(d.statementId)) ?? null) : null,
      state: d.state as FinRequestState,
      stateAr: def.states[d.state]?.labelAr ?? FIN_REQUEST_STATE_AR[d.state as FinRequestState],
      flags: d.flags ?? [],
      attachmentCount: d.attachments?.length ?? 0,
      withdrawal: d.withdrawal?.at ? { reason: d.withdrawal.reason ?? '', at: d.withdrawal.at } : null,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      side: s ?? (r.finance ? 'finance' : 'reader'),
      ...(full
        ? {
            duplicate: { confirmedReason: d.duplicate?.confirmedReason ?? '', matchIds: (d.duplicate?.matchIds ?? []).map(String) },
            actions: actions.map((t) => ({ code: t.code, labelAr: t.labelAr, requireReason: t.requireReason })),
            can: { edit: EDITABLE_STATES.includes(d.state) && !!s, remove: draft && (s === 'manager' || String(d.requesterUserId) === r.userId), send: draft && s === 'manager', answer: d.state === 'needs_completion' && !!s },
          }
        : {}),
    };
  });
}

// ---- Reading -------------------------------------------------------------------------------------------
export async function listRequests(req: AuthedRequest, q: FinRequestListQuery) {
  const r = await finReach(req);
  const scope = listScope(r);
  if (!scope) throw forbidden('الطلبات المالية لمديري الأقسام والمفوضين والمالية');
  const and: Record<string, unknown>[] = [{ deletedAt: null }, scope];
  // «طلبات قسمي» for someone who is also Finance: only the departments they raise for.
  if (q.view === 'department' || q.view === 'mine') and.push(r.raise.length ? { departmentId: { $in: r.raise } } : { _id: null });
  if (q.view === 'mine') and.push({ requesterUserId: r.userId });
  if (q.state) and.push({ state: q.state });
  if (q.departmentId) and.push({ departmentId: q.departmentId });
  if (q.typeCode) and.push({ typeCode: q.typeCode });
  if (q.priority) and.push({ priority: q.priority });
  if (q.statementId) and.push({ statementId: q.statementId });
  if (q.partyId) and.push(r.reader ? { 'supplier.partyId': q.partyId } : { _id: null });
  if (q.from || q.to) and.push({ invoiceDate: { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lte: q.to } : {}) } });
  if (q.q) {
    const rx = arabicSearchRegex(q.q);
    const norm = normalizeInvoiceNumber(q.q);
    and.push({ $or: [{ number: q.q.toUpperCase() }, ...(norm ? [{ invoiceNumberNorm: norm }] : []), { 'supplier.nameSnapshot': rx }, { 'payee.nameSnapshot': rx }, { description: rx }] });
  }
  const filter = { $and: and };
  const [docs, total] = await Promise.all([
    FinRequest.find(filter)
      .sort({ createdAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    FinRequest.countDocuments(filter),
  ]);
  return { items: await shape(req, r, docs as unknown as Doc[]), total, page: q.page, limit: q.limit };
}

export async function getRequest(req: AuthedRequest, id: string) {
  const { r, d } = await load(req, id);
  const [[dto], files, stages, events, matches, completions, file0] = await Promise.all([
    shape(req, r, [d], true),
    Attachment.find({ _id: { $in: (d.attachments ?? []).map((a) => a.attachmentId) }, deletedAt: null }).select('originalName mimeType size').lean(),
    stageHistory(RECORD, idOf(d)),
    FinRequestEvent.find({ requestId: d._id }).sort({ at: 1 }).lean(),
    d.duplicate?.matchIds?.length ? FinRequest.find({ _id: { $in: d.duplicate.matchIds } }).select('number supplierInvoiceNumber invoiceDate claimed.totalHalalas state').lean() : [],
    FinCompletion.find({ requestId: d._id }).sort({ at: 1 }).lean(),
    FinCase.findOne({ sourceType: RECORD, sourceId: idOf(d) }).select('figures.totalHalalas approvedHalalas approvedAt paidHalalas custody lastPaidAt reviewerName').lean(),
  ]);
  // F3: the payments of the request, read-only for the department — amounts and dates; the proof stays with Finance.
  const [payments, custodies] = await Promise.all([
    file0 ? FinPayment.find({ caseId: file0._id }).sort({ at: 1 }).select('number kind amountHalalas paidAt method reverses').lean() : [],
    FinCustody.find({ $or: [{ requestId: d._id }, ...(d.custodyId ? [{ _id: d.custodyId }] : [])] }).select('requestId number holderName amountHalalas settledHalalas returnedHalalas state').lean(),
  ]);
  const reversed = new Set(payments.filter((p) => p.kind === 'reversal').map((p) => String(p.reverses?.paymentId)));
  const cardOf = (c?: (typeof custodies)[number]) => (c ? { _id: String(c._id), number: c.number, holderName: c.holderName ?? '', balanceHalalas: custodyBalance(c as never), state: c.state } : null);
  const file = new Map(files.map((f) => [String(f._id), f]));
  const names = await userNames([...stages.map((s) => s.actorUserId), ...(d.attachments ?? []).map((a) => a.addedByUserId)]);
  const def = await getWorkflow(FIN_REQUEST_WORKFLOW);
  // «يسجل النظام اسم من قام بكل إجراء وتاريخه وملاحظاته، مع الاحتفاظ بسجل التعديلات» [FIN §5]: both, in time order.
  const log = [
    ...stages.map((s) => ({ at: s.at, byName: s.actorUserId ? (names.get(String(s.actorUserId)) ?? '') : 'النظام', kind: 'stage' as const, labelAr: def.transitions.find((t) => t.code === s.transition)?.labelAr ?? s.transition, toStateAr: def.states[s.toState]?.labelAr ?? s.toState, note: s.reason ?? '', fields: [] as string[] })),
    ...events.filter((e) => e.type === 'created' || e.type === 'edited').map((e) => ({ at: e.at, byName: e.byName ?? '', kind: 'edit' as const, labelAr: e.type === 'created' ? 'إنشاء المسودة' : 'تعديل البيانات', toStateAr: '', note: e.note ?? '', fields: e.fields ?? [] })),
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  return {
    ...dto,
    attachments: (d.attachments ?? []).map((a) => {
      const f = file.get(String(a.attachmentId));
      return { attachmentId: String(a.attachmentId), kind: a.kind, kindAr: FIN_ATTACHMENT_KIND_AR[a.kind as keyof typeof FIN_ATTACHMENT_KIND_AR], fileName: f?.originalName ?? '', mimeType: f?.mimeType ?? '', size: f?.size ?? 0, addedByName: a.addedByUserId ? (names.get(String(a.addedByUserId)) ?? '') : '', addedAt: a.addedAt ?? null };
    }),
    duplicateMatches: matches.map((m) => ({ _id: String(m._id), number: m.number, supplierInvoiceNumber: m.supplierInvoiceNumber ?? '', invoiceDate: m.invoiceDate ?? null, totalHalalas: m.claimed?.totalHalalas ?? null, stateAr: FIN_REQUEST_STATE_AR[m.state as FinRequestState] })),
    log,
    // «طلب استكمال» and its answers [FIN §15 step 4], oldest first.
    completions: completions.map((c) => ({ kind: c.kind, text: c.text, byName: c.byName ?? '', at: c.at })),
    lateReason: d.lateReason ?? '',
    // Finance's figures, read-only for the department (golden rule 5): shown once Finance has decided.
    finance: {
      reviewerName: file0?.reviewerName ?? '',
      totalHalalas: file0?.approvedAt ? (file0.figures?.totalHalalas ?? null) : null,
      approvedHalalas: file0?.approvedHalalas ?? null,
      approvedAt: file0?.approvedAt ?? null,
      paidHalalas: file0 ? paidOf(file0) : 0,
      lastPaidAt: file0?.lastPaidAt ?? null,
      paymentState: typeof file0?.approvedHalalas === 'number' ? finPaymentState(file0.approvedHalalas, paidOf(file0)) : null,
      payments: payments.map((p) => ({ number: p.number, kind: p.kind, amountHalalas: p.amountHalalas, paidAt: p.paidAt, methodAr: p.method ? (FIN_PAYMENT_METHOD_AR[p.method as FinPaymentMethod] ?? '') : '', reversed: reversed.has(String(p._id)), reversesNumber: p.reverses?.number ?? '' })),
    },
    /** «تُسدَّد من العهدة»: the custody this invoice is settled from; and the custody this «عهدة» request opened (Q13). */
    custody: cardOf(custodies.find((c) => d.custodyId && String(c._id) === String(d.custodyId))),
    openedCustody: cardOf(custodies.find((c) => String(c.requestId) === idOf(d))),
  };
}

/** Suppliers a department may choose [FIN §3 «اسم المورد»; Q9]: name and registration only — never bank data. */
export async function searchSuppliers(req: AuthedRequest, q: string) {
  const r = await finReach(req);
  if (!r.raise.length && !r.reader) throw forbidden();
  const term = q.trim();
  const filter: Record<string, unknown> = { deletedAt: null, roles: 'supplier', status: 'active' };
  if (term) filter.$or = [{ legalNameAr: arabicSearchRegex(term) }, { normalizedName: arabicSearchRegex(term) }, { vatNumber: term }, { crNumber: term }];
  const rows = await Party.find(filter).select('legalNameAr vatNumber crNumber').sort({ legalNameAr: 1 }).limit(20).lean();
  return { items: rows.map((p) => ({ _id: String(p._id), legalNameAr: p.legalNameAr, vatRegistered: !!p.vatNumber, crNumber: p.crNumber ?? null })) };
}
/** The employees a manager may name as the payee of a «عهدة» or a «تعويض» (Q5, Q13): the department's own people. */
export async function payeeEmployees(req: AuthedRequest, departmentId: string) {
  const r = await finReach(req);
  if (!r.raise.includes(departmentId)) throw forbidden();
  return { items: (await financeDepartmentEmployees(departmentId)).map((e) => ({ employeeId: e.employeeId, fullNameAr: e.fullNameAr, employeeNumber: e.employeeNumber })) };
}

// ---- Writing a draft -----------------------------------------------------------------------------------
type Patch = Record<string, unknown>;
/** Turn the form's values into stored fields; everything the form names is checked against its master record. */
async function fieldsFrom(req: AuthedRequest, departmentId: string, input: FinRequestInput, current?: Doc): Promise<{ set: Patch; unset: string[]; touched: string[] }> {
  const set: Patch = {};
  const unset: string[] = [];
  const touched: string[] = [];
  const types = await typesList();
  const typeCode = input.typeCode ?? current?.typeCode ?? undefined;
  const type = types.find((t) => t.code === typeCode);
  if (input.typeCode !== undefined) {
    if (!type || !type.active) throw badRequest('نوع الطلب غير معروف', [{ path: 'typeCode', message: 'اختر نوع الطلب من القائمة' }]);
    set.typeCode = input.typeCode;
    set['payee.kind'] = type.payeeKind;
    touched.push('typeCode');
  }
  if (input.supplier !== undefined) {
    touched.push('supplier');
    if (!input.supplier || (!input.supplier.partyId && !input.supplier.proposed)) {
      unset.push('supplier.partyId', 'supplier.proposed');
      set['supplier.nameSnapshot'] = '';
    }
    else if (input.supplier.partyId) {
      const p = await Party.findOne({ _id: input.supplier.partyId, deletedAt: null }).select('legalNameAr roles status').lean();
      if (!p || !p.roles.includes('supplier')) throw badRequest('المورد غير مسجل', [{ path: 'supplier', message: 'اختر مورداً من السجل أو اكتب مورداً مقترحاً' }]);
      if (p.status !== 'active') throw badRequest('المورد غير نشط في السجل الموحد', [{ path: 'supplier', message: 'المورد غير نشط' }]);
      set['supplier.partyId'] = p._id;
      set['supplier.nameSnapshot'] = p.legalNameAr;
      unset.push('supplier.proposed');
    } else if (input.supplier.proposed) {
      const pr = input.supplier.proposed;
      set['supplier.proposed'] = { name: pr.name, normalizedName: normalizeArabic(pr.name), ...(pr.vatNumber ? { vatNumber: pr.vatNumber } : {}), ...(pr.crNumber ? { crNumber: pr.crNumber } : {}) };
      set['supplier.nameSnapshot'] = pr.name;
      unset.push('supplier.partyId');
    }
  }
  if (input.payeeEmployeeId !== undefined) {
    touched.push('payee');
    if (!input.payeeEmployeeId) {
      unset.push('payee.employeeId');
      set['payee.nameSnapshot'] = '';
    } else {
      const e = (await financeEmployeeCards([input.payeeEmployeeId])).get(input.payeeEmployeeId);
      // «تعويض» for an employee is raised by their own department manager (Q5).
      if (!e || e.departmentId !== departmentId) throw badRequest('الموظف ليس من موظفي القسم', [{ path: 'payeeEmployeeId', message: 'اختر موظفاً من القسم' }]);
      set['payee.employeeId'] = e.employeeId;
      set['payee.nameSnapshot'] = e.fullNameAr;
    }
  }
  if (input.supplierInvoiceNumber !== undefined) {
    set.supplierInvoiceNumber = input.supplierInvoiceNumber;
    set.invoiceNumberNorm = normalizeInvoiceNumber(input.supplierInvoiceNumber);
    touched.push('supplierInvoiceNumber');
  }
  for (const k of ['invoiceDate', 'dueDate'] as const)
    if (input[k] !== undefined) {
      touched.push(k);
      if (input[k]) set[k] = input[k];
      else unset.push(k);
    }
  for (const k of ['description', 'notes', 'priority'] as const)
    if (input[k] !== undefined) {
      set[k] = input[k];
      touched.push(k);
    }
  for (const k of ['netHalalas', 'vatRateBp', 'vatHalalas', 'totalHalalas'] as const)
    if (input[k] !== undefined) {
      touched.push(k);
      if (input[k] === null) unset.push(`claimed.${k}`);
      else set[`claimed.${k}`] = input[k];
    }
  if (input.projectRef !== undefined) {
    touched.push('projectRef');
    if (!input.projectRef) unset.push('projectRef');
    else {
      // A record the sender cannot open resolves to nothing, exactly like a missing one (go-live review E5).
      const found = await resolveRecord(input.projectRef.type, input.projectRef.id, req);
      if (!found) throw badRequest('المشروع أو العقد غير موجود', [{ path: 'projectRef', message: 'لم يُعثر على سجل بهذا الرقم' }]);
      set.projectRef = { type: input.projectRef.type, id: found.id, label: found.label };
    }
  }
  if (input.costCentreId !== undefined) {
    touched.push('costCentreId');
    if (!input.costCentreId) unset.push('costCentreId');
    else {
      if (!(await FinCostCentre.exists({ _id: input.costCentreId, active: true }))) throw badRequest('مركز التكلفة غير موجود', [{ path: 'costCentreId', message: 'اختر مركز التكلفة من القائمة' }]);
      set.costCentreId = input.costCentreId;
    }
  }
  // F3 «تُسدَّد من العهدة» (Q13): an invoice the employee already paid from an open custody of this department.
  if (input.custodyId !== undefined) {
    touched.push('custodyId');
    if (!input.custodyId) unset.push('custodyId');
    else {
      if (typeCode === CUSTODY_TYPE) throw badRequest('طلب العهدة نفسه لا يُسدَّد من عهدة', [{ path: 'custodyId', message: 'غير متاح لنوع «عهدة»' }]);
      await assertCustodyOf(input.custodyId, departmentId);
      set.custodyId = input.custodyId;
    }
  } else if (input.typeCode === CUSTODY_TYPE && current?.custodyId) unset.push('custodyId');
  return { set, unset: unset.filter((u) => !(u in set)), touched };
}
export async function applyAttachments(req: AuthedRequest, d: Doc, next: NonNullable<FinRequestInput['attachments']>, session?: ClientSession) {
  const have = new Map((d.attachments ?? []).map((a) => [String(a.attachmentId), a]));
  const ids = next.map((a) => a.attachmentId);
  if (new Set(ids).size !== ids.length) throw badRequest('مرفق مكرر', [{ path: 'attachments', message: 'مرفق مكرر' }]);
  await claimAttachments(ids.filter((i) => !have.has(i)), RECORD, idOf(d), req.auth.user._id, session);
  return next.map((a) => {
    const old = have.get(a.attachmentId);
    return { attachmentId: a.attachmentId, kind: a.kind, addedByUserId: old?.addedByUserId ?? req.auth.user._id, addedAt: old?.addedAt ?? new Date() };
  });
}

export async function createRequest(req: AuthedRequest, input: FinRequestInput) {
  const r = await finReach(req);
  if (!r.raise.length) throw forbidden('«طلب مالي جديد» لمديري الأقسام والموظفين المفوضين');
  const departmentId = input.departmentId ?? (r.raise.length === 1 ? r.raise[0] : undefined);
  if (!departmentId) throw badRequest('حدد القسم', [{ path: 'departmentId', message: 'القسم مطلوب' }]);
  if (!r.raise.includes(departmentId)) throw forbidden('ترفع الطلبات المالية لقسمك فقط');
  const { set, touched } = await fieldsFrom(req, departmentId, input);
  const def = await getWorkflow(FIN_REQUEST_WORKFLOW);
  const id = await withTransaction(async (session) => {
    const wf = await initWorkflow<FieldsOf<typeof FinRequest>['state']>(def);
    const number = await nextNumber('financialRequest', session);
    // Dotted keys of `set` become nested paths through an update, so the insert carries only the fixed fields.
    const [made] = await FinRequest.create([{ number, departmentId, requesterUserId: req.auth.user._id, ...wf, state: 'draft', priority: 'normal' }], { session });
    const attachments = input.attachments ? await applyAttachments(req, made.toObject() as unknown as Doc, input.attachments, session) : [];
    await FinRequest.updateOne({ _id: made._id }, { $set: { ...set, attachments } }, { session });
    await logRequestEvent(req, { requestId: made._id, type: 'created', fields: touched }, session);
    await recordAudit(actorFrom(req), { action: 'create', resource: 'finance.requests', resourceId: String(made._id), after: { number, departmentId, ...set } }, session);
    return String(made._id);
  });
  return getRequest(req, id);
}

export async function updateRequest(req: AuthedRequest, id: string, input: FinRequestInput) {
  const { r, d } = await load(req, id);
  if (!side(r, d)) throw forbidden('يعدّل الطلبَ القسمُ الذي رفعه');
  // After sending, the department's data changes only while Finance waits for a completion — never silently [FIN §5].
  if (!EDITABLE_STATES.includes(d.state)) throw badRequest('لا يُعدَّل الطلب بعد إرساله؛ اسحبه أو انتظر طلب الاستكمال');
  if (input.departmentId && input.departmentId !== String(d.departmentId)) throw badRequest('لا يتغير قسم الطلب', [{ path: 'departmentId', message: 'لا يتغير القسم' }]);
  const { set, unset, touched } = await fieldsFrom(req, String(d.departmentId), input, d);
  await withTransaction(async (session) => {
    if (input.attachments) {
      set.attachments = await applyAttachments(req, d, input.attachments, session);
      touched.push('attachments');
    }
    if (!touched.length) return;
    const res = await FinRequest.updateOne({ _id: d._id, state: d.state, deletedAt: null }, { $set: set, ...(unset.length ? { $unset: Object.fromEntries(unset.map((u) => [u, ''])) } : {}) }, { session });
    if (!res.modifiedCount && !res.matchedCount) throw conflict('تغيّرت حالة الطلب، حدّث الصفحة وأعد المحاولة');
    await logRequestEvent(req, { requestId: d._id, type: 'edited', fields: touched }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'finance.requests', resourceId: idOf(d), before: Object.fromEntries(touched.map((k) => [k, (d as unknown as Patch)[k]])), after: set }, session);
  });
  return getRequest(req, id);
}

/** A draft that was never sent is removed (soft delete); nothing that reached Finance is ever deleted. */
export async function removeDraft(req: AuthedRequest, id: string) {
  const { r, d } = await load(req, id);
  const s = side(r, d);
  if (d.state !== 'draft') throw badRequest('لا يُحذف طلب بعد إرساله');
  if (!(s === 'manager' || String(d.requesterUserId) === r.userId)) throw forbidden();
  await withTransaction(async (session) => {
    const res = await FinRequest.updateOne({ _id: d._id, state: 'draft', deletedAt: null }, { $set: { deletedAt: new Date() } }, { session });
    if (!res.modifiedCount) throw conflict('تغيّرت حالة الطلب، حدّث الصفحة وأعد المحاولة');
    await recordAudit(actorFrom(req), { action: 'delete', resource: 'finance.requests', resourceId: idOf(d), before: { number: d.number, state: d.state } }, session);
  });
  return { ok: true };
}

// ---- Sending -------------------------------------------------------------------------------------------
/** What «إرسال» needs [FIN §3 «الحقول المطلوبة»]: checked on the server whatever the form did. */
export function sendProblems(d: Doc, type: FinRequestType | undefined): { path: string; message: string }[] {
  const out: { path: string; message: string }[] = [];
  const need = (ok: unknown, path: string, message: string) => {
    if (!ok) out.push({ path, message });
  };
  if (!type || !type.active) return [{ path: 'typeCode', message: 'نوع الطلب مطلوب' }];
  const c = d.claimed ?? {};
  const hasSupplier = !!(d.supplier?.partyId || d.supplier?.proposed?.name);
  need(d.description?.trim(), 'description', 'وصف المصروف مطلوب');
  need(d.dueDate, 'dueDate', 'تاريخ الاستحقاق مطلوب');
  if (type.payeeKind === 'employee') need(d.payee?.employeeId, 'payeeEmployeeId', 'الموظف المستفيد مطلوب');
  if (type.invoiceRequired) {
    need(hasSupplier, 'supplier', 'اسم المورد مطلوب');
    need(d.invoiceNumberNorm, 'supplierInvoiceNumber', 'رقم الفاتورة مطلوب');
    need(d.invoiceDate, 'invoiceDate', 'تاريخ الفاتورة مطلوب');
    need((d.attachments ?? []).some((a) => a.kind === 'invoice'), 'attachments', 'أرفق الفاتورة');
  }
  if (d.invoiceDate && d.dueDate && d.dueDate < d.invoiceDate) out.push({ path: 'dueDate', message: 'تاريخ الاستحقاق قبل تاريخ الفاتورة' });
  const { netHalalas: net, vatHalalas: vat, totalHalalas: total } = c;
  if (typeof total !== 'number' || total <= 0) out.push({ path: 'totalHalalas', message: 'الإجمالي مطلوب' });
  else if (typeof net !== 'number') out.push({ path: 'netHalalas', message: 'المبلغ قبل الضريبة مطلوب' });
  else if (net + (vat ?? 0) !== total) out.push({ path: 'totalHalalas', message: 'الإجمالي لا يساوي المبلغ قبل الضريبة زائد الضريبة' });
  return out;
}

/** The supplier as compared for duplicates: the party when there is one, otherwise the proposed name (Q9, §7.2). */
export const supplierKeyOf = (d: { supplier?: { partyId?: unknown; proposed?: { normalizedName?: string | null } | null } | null }): string | null =>
  d.supplier?.partyId ? `p:${String(d.supplier.partyId)}` : d.supplier?.proposed?.normalizedName ? `n:${d.supplier.proposed.normalizedName}` : null;

type Supplier = { partyId?: unknown; proposed?: { name?: string | null; normalizedName?: string | null; vatNumber?: string | null; crNumber?: string | null } | null };
export interface SendOptions {
  duplicateConfirmReason?: string;
  lateReason?: string;
  note?: string;
  /** P4: Procurement sends the invoices it raised — it holds the sender's relation on them (`purchase.service.ts`). */
  relations?: string[];
}
/**
 * «موعد إغلاق شهري لرفع فواتير الشهر السابق» [FIN §4 ب; Q12]: an invoice dated in an earlier month and sent after the
 * cut-off day of the month that follows it is late. Empty setting → nothing is ever late.
 */
export function afterCutoff(invoiceDate: string | null | undefined, cutoffDay: number | null, today: string): boolean {
  if (!cutoffDay || !invoiceDate) return false;
  const [y, m] = invoiceDate.split('-').map(Number);
  const next = new Date(Date.UTC(y, m, 1));
  const last = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  const deadline = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(cutoffDay, last)).padStart(2, '0')}`;
  return today > deadline;
}
/**
 * Send one draft inside the caller's transaction (a single request, or every draft of a statement). Returns what the
 * caller tells Finance after the commit.
 */
export async function sendInSession(req: AuthedRequest, r: FinReach, d: Doc, opts: SendOptions, session: ClientSession | undefined): Promise<{ id: string; number: string; totalHalalas: number }> {
  const types = await typesList();
  const problems = sendProblems(d, types.find((t) => t.code === d.typeCode));
  if (problems.length) throw badRequest(`بيانات الطلب ${d.number} غير مكتملة`, problems);
  // A proposed supplier that is already in the party master under the same official number is that party (FIN §8).
  let supplier: Supplier = (d.supplier ?? {}) as Supplier;
  if (!supplier.partyId && supplier.proposed && (supplier.proposed.vatNumber || supplier.proposed.crNumber)) {
    const known = await findPartyByNumbers({ legalNameAr: supplier.proposed.name ?? '', vatNumber: supplier.proposed.vatNumber ?? undefined, crNumber: supplier.proposed.crNumber ?? undefined }, session);
    if (known) supplier = { ...supplier, partyId: known._id };
  }
  const key = supplierKeyOf({ supplier });
  const dupKey = key && d.invoiceNumberNorm ? `${key}|${d.invoiceNumberNorm}` : null;
  // «يمنع النظام تكرار رقم الفاتورة للمورد نفسه» [FIN §4]: a friendly answer here, the unique index for the race.
  if (dupKey) {
    const same = await FinRequest.findOne({ dupKey, _id: { $ne: d._id } }).select('number').session(session ?? null).lean();
    if (same) throw conflict(`رقم الفاتورة ${d.supplierInvoiceNumber} مسجل لهذا المورد في الطلب ${same.number}`, { kind: 'duplicate_invoice', number: same.number });
  }
  // «التحقق من المورد ورقم الفاتورة والقيمة» [FIN §13]: same supplier and same total — a warning the sender answers.
  const total = d.claimed?.totalHalalas ?? 0;
  let matchIds: unknown[] = [];
  if (key) {
    const days = await getSetting('finance.duplicateWarnDays');
    const window = days && d.invoiceDate ? { invoiceDate: { $gte: shiftDay(d.invoiceDate, -days), $lte: shiftDay(d.invoiceDate, days) } } : {};
    const matches = await FinRequest.find({ _id: { $ne: d._id }, deletedAt: null, supplierKey: key, 'claimed.totalHalalas': total, state: { $in: FIN_REQUEST_LIVE_STATES }, ...window })
      .select('number supplierInvoiceNumber invoiceDate departmentId')
      .limit(10)
      .session(session ?? null)
      .lean();
    if (matches.length && !opts.duplicateConfirmReason?.trim())
      throw conflict(`يوجد طلب بالمورد نفسه والمبلغ نفسه (${matches.map((m) => m.number).join('، ')})؛ أكّد مع ذكر السبب إن لم يكن تكراراً`, {
        kind: 'duplicate_amount',
        request: d.number,
        matches: matches.map((m) => ({ number: m.number, supplierInvoiceNumber: m.supplierInvoiceNumber ?? '', invoiceDate: m.invoiceDate ?? null })),
      });
    matchIds = matches.map((m) => m._id);
  }
  const late = afterCutoff(d.invoiceDate, (await getSetting('finance.monthlyCutoffDay')) as number | null, riyadhDate(new Date()));
  if (late && !opts.lateReason?.trim()) throw conflict(`فاتورة الطلب ${d.number} بعد موعد الإغلاق الشهري؛ اذكر سبب التأخر`, { kind: 'after_cutoff', request: d.number });
  const def = await getWorkflow(FIN_REQUEST_WORKFLOW);
  const now = new Date();
  try {
    await applyTransition({
      def,
      record: { _id: d._id, number: d.number, state: d.state, stateEnteredAt: d.stateEnteredAt, dueAt: d.dueAt, closedAt: d.closedAt },
      recordType: RECORD,
      transition: 'send',
      actor: actorFrom(req),
      actorRelations: opts.relations ?? relationsFor(req, r, d),
      reason: opts.note,
      departmentId: String(d.departmentId),
      now,
      session,
      persist: async (fields, s) => {
        const res = await FinRequest.updateOne(
          { _id: d._id, state: d.state, deletedAt: null },
          {
            $set: {
              ...fields,
              sentByUserId: req.auth.user._id,
              sentAt: now,
              supplierKey: key,
              ...(dupKey ? { dupKey } : {}),
              ...(supplier.partyId ? { 'supplier.partyId': supplier.partyId } : {}),
              ...(matchIds.length ? { duplicate: { matchIds, confirmedReason: opts.duplicateConfirmReason?.trim() } } : {}),
              // A supplier Finance has not verified yet is a flag for the reviewer, not a block for the department (Q9).
              flags: [...new Set([...(d.flags ?? []), ...(supplier.partyId || !supplier.proposed ? [] : ['supplier_proposed']), ...(matchIds.length ? ['duplicate_amount'] : []), ...(late ? ['after_cutoff'] : [])])],
              ...(late ? { lateReason: opts.lateReason?.trim() } : {}),
            },
          },
          { session: s },
        );
        return res.modifiedCount === 1;
      },
    });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) throw conflict(`رقم الفاتورة ${d.supplierInvoiceNumber} مسجل لهذا المورد في طلب آخر`, { kind: 'duplicate_invoice' });
    throw err;
  }
  await logRequestEvent(req, { requestId: d._id, type: 'sent', note: opts.duplicateConfirmReason }, session);
  await recordAudit(actorFrom(req), { action: 'update', resource: 'finance.requests', resourceId: idOf(d), before: { state: d.state }, after: { state: 'sent', dupKey } }, session);
  await publish({ type: 'finance.request.submitted', aggregateType: RECORD, aggregateId: idOf(d), actorUserId: r.userId, payload: { number: d.number, departmentId: String(d.departmentId), typeCode: d.typeCode, totalHalalas: total, priority: d.priority } }, session);
  return { id: idOf(d), number: d.number, totalHalalas: total };
}
const shiftDay = (day: string, by: number) => new Date(new Date(`${day}T00:00:00Z`).getTime() + by * 86_400_000).toISOString().slice(0, 10);

/** «يرسل إشعاراً للمالية» [FIN §15 step 2, §13]: every Finance user but the sender. */
export async function tellFinanceReceived(senderId: string, sent: { id: string; number: string }[], departmentAr: string) {
  const to = (await financeUserIds()).filter((u) => u !== senderId);
  for (const s of sent) await notify({ userIds: to, type: 'finance.request.received', bodyAr: `${s.number} — ${departmentAr}`, link: `/financial-requests/${s.id}`, data: { requestId: s.id, number: s.number } });
}

export async function actRequest(req: AuthedRequest, id: string, input: FinRequestActionInput) {
  const { r, d } = await load(req, id);
  if (!DEPARTMENT_ACTIONS.includes(input.action)) throw badRequest('إجراء غير معروف');
  const dept = (await departmentNames([d.departmentId])).get(String(d.departmentId))?.nameAr ?? '';
  if (input.action === 'send') {
    // «يرسل الطلب إلى قسم المالية» is the manager's step (Q5): a delegate prepares, the manager sends.
    if (side(r, d) !== 'manager') throw forbidden('يرسل الطلبَ مديرُ القسم');
    const sent = await withTransaction((session) => sendInSession(req, r, d, { duplicateConfirmReason: input.duplicateConfirmReason, lateReason: input.lateReason, note: input.note }, session));
    await tellFinanceReceived(r.userId, [sent], dept);
    return getRequest(req, id);
  }
  // «ملغي» (Q23): the sender withdraws before the decision, with a reason; the invoice number is freed.
  const def = await getWorkflow(FIN_REQUEST_WORKFLOW);
  const now = new Date();
  await withTransaction(async (session) => {
    await applyTransition({
      def,
      record: { _id: d._id, number: d.number, state: d.state, stateEnteredAt: d.stateEnteredAt, dueAt: d.dueAt, closedAt: d.closedAt },
      recordType: RECORD,
      transition: 'withdraw',
      actor: actorFrom(req),
      actorRelations: relationsFor(req, r, d),
      reason: input.reason,
      departmentId: String(d.departmentId),
      now,
      session,
      persist: async (fields, s) =>
        (await FinRequest.updateOne({ _id: d._id, state: d.state, deletedAt: null }, { $set: { ...fields, withdrawal: { reason: input.reason, at: now, byUserId: req.auth.user._id } }, $unset: { dupKey: '' } }, { session: s })).modifiedCount === 1,
    });
    await logRequestEvent(req, { requestId: d._id, type: 'withdrawn', note: input.reason }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'finance.requests', resourceId: idOf(d), before: { state: d.state }, after: { state: 'cancelled', reason: input.reason } }, session);
    await publish({ type: 'finance.request.withdrawn', aggregateType: RECORD, aggregateId: idOf(d), actorUserId: r.userId, payload: { number: d.number, departmentId: String(d.departmentId), fromState: d.state } }, session);
  });
  await refreshStatementState(d.statementId);
  await notify({ userIds: (await financeUserIds()).filter((u) => u !== r.userId), type: 'finance.request.withdrawn', bodyAr: `${d.number} — ${dept}: ${input.reason ?? ''}`, link: `/financial-requests/${id}`, data: { requestId: id, number: d.number } });
  return getRequest(req, id);
}

/**
 * «ربط المورد بسجل الجهات» (Q9): Finance links a request raised on a proposed supplier to a party of the master. The
 * invoice number is checked again under the party — the same invoice may have been raised on it by another department.
 */
export async function linkSupplierInSession(req: AuthedRequest, requestId: string, partyId: string, session: ClientSession | undefined): Promise<void> {
  const d = (await FinRequest.findOne({ _id: requestId, deletedAt: null }).session(session ?? null).lean()) as unknown as Doc | null;
  if (!d) throw notFound();
  if (d.payee?.kind === 'employee') throw badRequest('هذا الطلب يُصرف لموظف لا لمورد', [{ path: 'supplierPartyId', message: 'لا مورد لهذا الطلب' }]);
  const party = await Party.findOne({ _id: partyId, status: 'active', roles: 'supplier' }).select('legalNameAr').session(session ?? null).lean();
  if (!party) throw badRequest('المورد غير موجود في سجل الجهات أو غير نشط', [{ path: 'supplierPartyId', message: 'اختر مورداً نشطاً من السجل' }]);
  const key = `p:${partyId}`;
  const dupKey = d.invoiceNumberNorm ? `${key}|${d.invoiceNumberNorm}` : null;
  if (dupKey) {
    const same = await FinRequest.findOne({ dupKey, _id: { $ne: d._id } }).select('number').session(session ?? null).lean();
    if (same) throw conflict(`رقم الفاتورة ${d.supplierInvoiceNumber} مسجل لهذا المورد في الطلب ${same.number}`, { kind: 'duplicate_invoice', number: same.number });
  }
  try {
    await FinRequest.updateOne(
      { _id: d._id },
      { $set: { 'supplier.partyId': partyId, 'supplier.nameSnapshot': party.legalNameAr, 'payee.nameSnapshot': party.legalNameAr, supplierKey: key, ...(dupKey ? { dupKey } : {}) }, $pull: { flags: 'supplier_proposed' } },
      { session },
    );
  } catch (err) {
    if ((err as { code?: number }).code === 11000) throw conflict(`رقم الفاتورة ${d.supplierInvoiceNumber} مسجل لهذا المورد في طلب آخر`, { kind: 'duplicate_invoice' });
    throw err;
  }
  await logRequestEvent(req, { requestId: d._id, type: 'supplier_linked', note: party.legalNameAr }, session);
  await recordAudit(actorFrom(req), { action: 'update', resource: 'finance.requests', resourceId: idOf(d), before: { supplier: d.supplier ?? null }, after: { supplierPartyId: partyId, legalNameAr: party.legalNameAr } }, session);
}

/** Record access for files, documents and comments hanging on a request: whoever may read the request. */
export async function canAccessFinRequest(req: AuthedRequest, id: string): Promise<boolean> {
  if (!OID.test(id)) return false;
  const d = (await FinRequest.findOne({ _id: id, deletedAt: null }).select('departmentId requesterUserId state answeredByUserIds purchaseRef').lean()) as unknown as Doc | null;
  if (!d) return false;
  // P4: Procurement reads the files of the supplier invoices on its purchase orders.
  const procurement = (req.auth.roleCodes ?? []).some((c) => c === 'procurement_staff' || c === 'procurement_manager');
  if (d.purchaseRef?.orderId && procurement && req.method === 'GET') return true;
  if (!canRead(await finReach(req), d)) return false;
  // «مغلق»: the request is archived — its files and comments are read, never changed [FIN §5, §13 «أرشفة إلكترونية»].
  return d.state !== 'closed' || req.method === 'GET';
}
export async function finRequestLabel(idOrNumber: string) {
  const d = await FinRequest.findOne({ deletedAt: null, $or: [...(OID.test(idOrNumber) ? [{ _id: idOrNumber }] : []), { number: idOrNumber.toUpperCase() }] })
    .select('number description')
    .lean();
  return d ? { id: String(d._id), label: `${d.number} — ${(d.description ?? '').slice(0, 60)}` } : null;
}
