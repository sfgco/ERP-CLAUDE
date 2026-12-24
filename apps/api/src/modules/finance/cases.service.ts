import type { ClientSession, Types } from 'mongoose';
import {
  FIN_APPROVER_ROLE_AR,
  FIN_CASE_KIND_AR,
  FIN_INBOX_QUEUES,
  FIN_INBOX_QUEUE_STATES,
  FIN_REQUEST_STATE_AR,
  FIN_SOURCE_TYPES,
  FIN_SOURCE_TYPE_AR,
  arabicSearchRegex,
  vatOf,
  type FinActionDescriptor,
  type FinCaseActionInput,
  type FinCaseFiguresInput,
  type FinCaseListQuery,
  type FinExpenseType,
  type FinInboxQueue,
  type FinRequestState,
  type FinSourceType,
  type FinTaxCategory,
} from '@eayni/shared';
import { SYSTEM_ACTOR, actorFrom, type AuthedRequest } from '../../core/http/context';
import { AppError, badRequest, forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { addBusinessDays, loadHolidaySet } from '../../core/dates/businessDays';
import { notify } from '../../core/notifications/service';
import { Department } from '../../core/org/model';
import { Party } from '../../core/parties/model';
import { getSetting } from '../../core/settings/service';
import { withTransaction, type Id } from '../../db';
import { logger } from '../../logger';
import { executiveUserIds, finReach, financeUserIds, hasRole, type FinReach } from './access';
import { assertFinanceStep, requiredApproval, type AuthorityAnswer } from './authority';
import { FinCase, FinCaseEvent, FinCompletion, FinSyncState, type FinCaseDoc } from './cases.model';
import { adoptSourcePayment, ledgerFinState, paidOf, remainingOf } from './ledger';
import { activeCostCentres } from './lists.service';
import type { FinSourceDetail, FinSourceRow } from './ports';
import { FinCostCentre } from './requests.model';
import { linkSupplierInSession } from './requests.service';
import { casePayments } from './payments.service';
import { portOf } from './sources';
import { invoicesAwaitingMyApproval } from './invoiceDrafts.service';

/**
 * Finance's inbox and its file over every source [FIN §5, §11, §12, §15 steps 3–5; DECISIONS §29 Q2–Q4, Q6]. One list
 * over the department requests and the thin stages of Sales, Marketing and HR; the state, number and log stay on the
 * source. Finance's own data — the verified figures, the classification, the approval steps — lives on `finCases`.
 */
type Case = FinCaseDoc & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };
const REVIEW_STATES: FinRequestState[] = ['sent', 'under_review'];
const OPEN_STATES: FinRequestState[] = ['sent', 'under_review', 'needs_completion', 'awaiting_approval'];
/** Flags Finance computes on its own file; the rest are mirrored from the source. */
const OWN_FLAGS = ['figures_differ', 'vat_on_unregistered_supplier'];
const HR_SOURCES: FinSourceType[] = ['hr_payroll_run', 'hr_settlement', 'hr_advance'];

export const isOwnFinance = (c: { sourceType: string; departmentCode?: string | null }) => c.sourceType === 'fin_request' && c.departmentCode === 'finance';
const assertType = (t: string): FinSourceType => {
  if (!(FIN_SOURCE_TYPES as readonly string[]).includes(t)) throw notFound();
  return t as FinSourceType;
};
function assertReader(r: FinReach) {
  if (!r.reader) throw forbidden('وارد المالية لموظفي المالية ومديرها والإدارة التنفيذية');
}

export async function logCaseEvent(req: AuthedRequest | null, caseId: Id, type: string, extra: { note?: string; data?: unknown } = {}, session?: ClientSession): Promise<void> {
  await FinCaseEvent.create([{ caseId, type, byUserId: req?.auth.user._id, byName: req?.auth.user.displayNameAr ?? 'النظام', at: new Date(), note: extra.note ?? '', data: extra.data }], { session });
}

// ------------------------------------------------------------------------------------------------
// The index: every source read as rows (the Operations method, DECISIONS §28 Q1)
// ------------------------------------------------------------------------------------------------
/**
 * FLW-3 [DECISIONS §50 «قرارات المالك 2026-12-24»]: an «اعتماد فقط» file — open at Finance or approved — is «مغلق» once
 * its source closed or completed (the port's `sourceClosed`, mirrored on the file), and stays so while Finance does not
 * read it rejected, cancelled or paid. A payable file keeps the source's own state, as does a file Finance rejected or
 * whose source was cancelled. «مغلق» is written only together with its closing date, log line and audit entry
 * (`closeWithSource`); the ordinary sync keeps the source's state until then.
 */
const CLOSABLE: FinRequestState[] = [...OPEN_STATES, 'approved'];
const APPROVAL_ONLY_SOURCES: FinSourceType[] = ['sales_request', 'prc_request', 'mkt_ticket'];
type Pending = Pick<FinCaseDoc, 'number' | 'sourceType' | 'sourceId' | 'state' | 'stateAr' | 'sourceClosed'> & { _id: Id };

/**
 * The move itself, once per file, in one transaction by the system: «مغلق» and the closing date — when the source
 * entered its closed state, not when Finance read it — «إغلاق تلقائي مع المصدر» in Finance's own log with the reason,
 * the source's transition and event, and the audit with the state Finance read before. A second reader finds the date
 * set and writes nothing.
 */
async function closeWithSource(c: Pending): Promise<boolean> {
  const recordedAt = new Date();
  const at = c.sourceClosed?.at ?? recordedAt;
  return withTransaction(async (session) => {
    const prior = await FinCase.findOneAndUpdate(
      { _id: c._id, kind: 'approval_only', closedAt: null, finState: { $in: CLOSABLE } },
      { $set: { finState: 'closed', closedAt: at, reviewDueAt: null, lateNotifiedAt: null }, $pull: { flags: 'authority_unset' } },
      { session, returnDocument: 'before' },
    )
      .select('finState')
      .lean();
    if (!prior) return false;
    const source = { event: c.sourceClosed?.event ?? null, transition: c.sourceClosed?.transition ?? null, sourceType: c.sourceType, sourceId: c.sourceId, sourceState: c.state ?? '', sourceStateAr: c.stateAr ?? '' };
    const note = `أُغلق ملف المالية تلقائياً لانتهاء مصدره: «${source.sourceStateAr}»`;
    await FinCaseEvent.create([{ caseId: c._id, type: 'closed_with_source', byName: 'النظام', at, note, data: { ...source, sourceClosedAt: at, recordedAt } }], { session });
    await recordAudit(
      SYSTEM_ACTOR,
      { action: 'transition', resource: 'finance.cases', resourceId: String(c._id), before: { finState: prior.finState, closedAt: null }, after: { finState: 'closed', closedAt: at }, meta: { number: c.number, cause: 'source_closed', reason: note, ...source, sourceClosedAt: at } },
      session,
    );
    return true;
  });
}

/**
 * Close the files whose source closed and Finance has not closed yet — a closing that failed is retried here on the next
 * read. A read never fails because of it: the error is logged and the read goes on.
 */
export async function closePending(scope: Record<string, unknown> = {}): Promise<number> {
  let n = 0;
  try {
    const pending = await FinCase.find({ ...scope, kind: 'approval_only', closedAt: null, finState: { $in: CLOSABLE }, 'sourceClosed.at': { $ne: null } })
      .select('_id number sourceType sourceId state stateAr sourceClosed')
      .limit(500)
      .lean();
    for (const c of pending) {
      try {
        if (await closeWithSource(c as unknown as Pending)) n++;
      } catch (err) {
        logger.warn({ err, caseId: String(c._id), number: c.number }, 'finance: closing a file with its source failed; retried on the next read (FLW-3)');
      }
    }
    // A reader that wrote the mirror from a read made before another reader closed the file puts «مغلق» back — only
    // where the closing (date, log line, audit) is already committed.
    await FinCase.updateMany({ ...scope, kind: 'approval_only', closedAt: { $ne: null }, finState: { $in: CLOSABLE } }, { $set: { finState: 'closed', reviewDueAt: null }, $pull: { flags: 'authority_unset' } });
  } catch (err) {
    logger.warn({ err }, 'finance: closing files with their sources failed; retried on the next read (FLW-3)');
  }
  return n;
}

const CATCH_UP = 'catch-up:flw3';
/**
 * FLW-3, once per database: the sources of the approval-only files Finance has not closed are read again, so a source
 * that closed before this rule existed — its watermark long passed — closes its file too. Idempotent; until it completes
 * it is tried again on the next read, and a failure never fails the read.
 */
export async function catchUpClosedSources(): Promise<number> {
  try {
    if (await FinSyncState.exists({ sourceType: CATCH_UP })) return 0;
    let n = 0;
    for (const type of APPROVAL_ONLY_SOURCES) {
      const ids = (await FinCase.find({ sourceType: type, kind: 'approval_only', closedAt: null, finState: { $in: CLOSABLE }, sourceClosed: null }).select('sourceId').lean()).map((c) => c.sourceId);
      for (let i = 0; i < ids.length; i += 200) {
        const chunk = ids.slice(i, i + 200);
        await upsertRows(await portOf(type).rows({ ids: chunk, limit: chunk.length }));
        n += chunk.length;
      }
    }
    await FinSyncState.updateOne({ sourceType: CATCH_UP }, { $set: { at: new Date() } }, { upsert: true });
    return n;
  } catch (err) {
    if ((err as { code?: number }).code !== 11000) logger.warn({ err }, 'finance: the FLW-3 catch-up failed; tried again on the next read');
    return 0;
  }
}

export async function upsertRows(rows: FinSourceRow[]): Promise<void> {
  if (!rows.length) return;
  const [holidays, slaDays] = await Promise.all([loadHolidaySet(), getSetting('finance.reviewSlaBusinessDays') as Promise<number | null>]);
  const closing: FinSourceRow[] = [];
  for (const row of rows) {
    const existing = await FinCase.findOne({ sourceType: row.sourceType, sourceId: row.sourceId }).select('flags figures figuresFrom approvedHalalas paidHalalas lastPaidAt custody closedAt').lean();
    // FLW-3: a file Finance closed with its source stays «مغلق»; its review target and authority flag no longer apply.
    const keptClosed = row.kind === 'approval_only' && !!existing?.closedAt && CLOSABLE.includes(row.finState);
    const stateNow: FinRequestState = keptClosed ? 'closed' : row.finState;
    const amount = row.figuresFrom === 'source' ? row.amountHalalas : (existing?.figures?.totalHalalas ?? row.amountHalalas);
    const authority = await requiredApproval(row.sourceType, amount, isOwnFinance(row));
    const flags = new Set<string>([...(row.flags ?? []), ...(existing?.flags ?? []).filter((f) => OWN_FLAGS.includes(f))]);
    if (authority.unset && OPEN_STATES.includes(stateNow)) flags.add('authority_unset');
    // Nothing is late on an empty rule (Q17): the review target counts only while it has a value.
    const reviewDueAt = slaDays && REVIEW_STATES.includes(stateNow) ? addBusinessDays(row.receivedAt, slaDays, holidays) : null;
    const mirror: Record<string, unknown> = {
      number: row.number,
      departmentCode: row.departmentCode,
      departmentId: row.departmentId ?? null,
      kind: row.kind,
      title: row.title,
      state: row.state,
      stateAr: row.stateAr,
      priority: row.priority ?? 'normal',
      receivedAt: row.receivedAt,
      sourceUpdatedAt: row.updatedAt,
      sourceAmountHalalas: row.amountHalalas,
      payee: { kind: row.payee.kind, partyId: row.payee.partyId ?? null, employeeId: row.payee.employeeId ?? null, name: row.payee.name },
      supplierInvoiceNumber: row.supplierInvoiceNumber ?? '',
      dueDate: row.dueDate ?? null,
      creatorUserIds: row.creatorUserIds,
      figuresFrom: row.figuresFrom,
      projectLabel: row.projectLabel ?? '',
      projectRef: { type: row.projectRef?.type ?? '', id: row.projectRef?.id ?? '' },
      requestTypeCode: row.requestTypeCode ?? '',
      sourceClosed: row.sourceClosed ?? null,
      flags: [...flags],
      reviewDueAt,
      'approval.unset': authority.unset,
      'approval.requiredRole': authority.role ?? '',
    };
    // Figures Finance never types (payroll, settlement, advance, an approved quote) are the source's own totals.
    if (row.figuresFrom === 'source') Object.assign(mirror, { 'figures.netHalalas': row.amountHalalas, 'figures.vatHalalas': 0, 'figures.totalHalalas': row.amountHalalas });
    // A thin stage keeps its own record of the decision; the file reads it so it is the same on every page.
    let approved = existing?.approvedHalalas ?? null;
    if (row.decision !== undefined) {
      const ok = row.decision?.decision === 'approved';
      approved = ok ? (row.decision?.approvedHalalas ?? existing?.figures?.totalHalalas ?? null) : null;
      Object.assign(mirror, { approvedByUserId: ok ? row.decision?.byUserId : null, approvedAt: ok ? row.decision?.at : null, approvedHalalas: approved });
    }
    // F3: once approved, the payments ledger says whether a payable file is «بانتظار السداد» or «مدفوع» [FIN §5, §6 ب].
    mirror.finState = keptClosed ? 'closed' : ledgerFinState(row.finState, row.kind, approved, existing ? paidOf(existing) : 0);
    if (!reviewDueAt) mirror.lateNotifiedAt = null;
    try {
      await FinCase.updateOne({ sourceType: row.sourceType, sourceId: row.sourceId }, { $set: mirror }, { upsert: true });
    } catch (err) {
      // Two readers opening the same file at once: the unique index keeps one; the other retries as an update.
      if ((err as { code?: number }).code !== 11000) throw err;
      await FinCase.updateOne({ sourceType: row.sourceType, sourceId: row.sourceId }, { $set: mirror });
    }
    // A payment the source recorded before the ledger existed is adopted once, as it was (F3).
    // No payment date on the file means no ledger row was ever written for it (a paid amount without one is a read
    // copy from before the ledger): the source's own payment is adopted, and the ledger row becomes the truth.
    if (row.sourcePayment && (!existing?.paidHalalas || !existing?.lastPaidAt)) {
      const paid = await adoptSourcePayment(row);
      if (paid !== null) await FinCase.updateOne({ sourceType: row.sourceType, sourceId: row.sourceId }, { $set: { finState: keptClosed ? 'closed' : ledgerFinState(row.finState, row.kind, approved, paid + (existing?.custody?.settledHalalas ?? 0)) } });
    }
    if (row.kind === 'approval_only' && (row.sourceClosed || existing?.closedAt)) closing.push(row);
  }
  // FLW-3: the files these rows closed, each in its own transaction after its mirror.
  if (closing.length) await closePending({ $or: closing.map((r) => ({ sourceType: r.sourceType, sourceId: r.sourceId })) });
}

/** Read every source changed since its watermark into the index. Cheap when nothing changed. */
export async function syncCases(only?: FinSourceType[]): Promise<number> {
  let n = 0;
  for (const type of only ?? FIN_SOURCE_TYPES) {
    const state = await FinSyncState.findOne({ sourceType: type }).lean();
    let since = state?.since ? new Date(state.since.getTime() - 1000) : undefined;
    for (;;) {
      const rows = await portOf(type).rows({ since, limit: 500 });
      await upsertRows(rows);
      n += rows.length;
      if (!rows.length) break;
      const last = rows.reduce((m, r) => (r.updatedAt > m ? r.updatedAt : m), rows[0].updatedAt);
      await FinSyncState.updateOne({ sourceType: type }, { $set: { since: last, at: new Date() } }, { upsert: true });
      if (rows.length < 500 || (since && last.getTime() <= since.getTime())) break;
      since = last;
    }
  }
  // FLW-3: sources closed before the rule existed (once), and any closing that failed on an earlier read.
  await catchUpClosedSources();
  await closePending();
  return n;
}
/** Rebuild the index from the sources (the F2 takeover, and a repair tool). Finance's own fields are kept. */
export async function rebuildCases(): Promise<number> {
  await FinSyncState.deleteMany({});
  return syncCases();
}
export async function syncOne(type: FinSourceType, id: string): Promise<Case | null> {
  await upsertRows(await portOf(type).rows({ ids: [id] }));
  return (await FinCase.findOne({ sourceType: type, sourceId: id }).lean()) as unknown as Case | null;
}

// ------------------------------------------------------------------------------------------------
// The inbox [FIN §14.3 «صفحة استقبال ومراجعة الفواتير», §2 cards]
// ------------------------------------------------------------------------------------------------
const approverRolesOf = (req: AuthedRequest) => [...(hasRole(req.auth.user, 'finance_manager') ? ['finance_manager'] : []), ...(hasRole(req.auth.user, 'executive') ? ['executive'] : [])];

/** The one filter builder of the inbox: the cards and the list count with it. */
export function caseFilter(req: AuthedRequest, q: Partial<FinCaseListQuery>, now = new Date()): Record<string, unknown> {
  const me = req.auth.user._id;
  const and: Record<string, unknown>[] = [{ finState: { $in: FIN_INBOX_QUEUE_STATES[q.queue ?? 'all'] } }];
  // Payroll runs and final settlements are for the Finance roles (FIN §13); the executive's inbox does not list them.
  if (!hasRole(req.auth.user, 'finance_staff', 'finance_manager')) and.push({ sourceType: { $nin: ['hr_payroll_run', 'hr_settlement'] } });
  if (q.source) and.push({ sourceType: q.source });
  if (q.department) and.push({ departmentCode: q.department });
  if (q.priority) and.push({ priority: q.priority });
  if (q.flag) and.push({ flags: q.flag });
  if (q.late) and.push({ reviewDueAt: { $lt: now }, finState: { $in: REVIEW_STATES } });
  if (q.from) and.push({ receivedAt: { $gte: new Date(`${q.from}T00:00:00+03:00`) } });
  if (q.to) and.push({ receivedAt: { $lte: new Date(`${q.to}T23:59:59.999+03:00`) } });
  if (q.mine) {
    const roles = approverRolesOf(req);
    // Mine: what I review, and what waits for a decision my role gives (a role the matrix named, or the standing rule).
    and.push({ $or: [{ reviewerUserId: me, finState: { $in: OPEN_STATES } }, ...(roles.length ? [{ finState: 'awaiting_approval', $or: [{ 'approval.requiredRole': { $in: roles } }, ...(roles.includes('finance_manager') ? [{ 'approval.requiredRole': '' }] : [])] }] : [])] });
  }
  if (q.q?.trim()) {
    const rx = arabicSearchRegex(q.q.trim());
    and.push({ $or: [{ number: rx }, { title: rx }, { 'payee.name': rx }, { supplierInvoiceNumber: rx }] });
  }
  return { $and: and };
}

async function departmentsByCode(): Promise<Map<string, string>> {
  return new Map((await Department.find({ deletedAt: null }).select('code nameAr').lean()).map((d) => [d.code, d.nameAr]));
}
export async function caseCards(rows: Case[], r: FinReach, now = new Date()) {
  const depts = await departmentsByCode();
  return rows.map((c) => {
    // Payroll, settlement and advance amounts are for Finance (FIN §13); the executive reads the file without them.
    const hide = HR_SOURCES.includes(c.sourceType as FinSourceType) && !r.finance;
    const state = c.finState as FinRequestState;
    return {
      _id: String(c._id),
      sourceType: c.sourceType as FinSourceType,
      sourceTypeAr: FIN_SOURCE_TYPE_AR[c.sourceType as FinSourceType],
      sourceId: c.sourceId,
      number: c.number,
      departmentCode: c.departmentCode ?? '',
      departmentAr: depts.get(c.departmentCode ?? '') ?? '',
      kind: c.kind,
      kindAr: FIN_CASE_KIND_AR[c.kind as keyof typeof FIN_CASE_KIND_AR],
      title: c.title ?? '',
      stateAr: c.stateAr ?? '',
      finState: state,
      finStateAr: FIN_REQUEST_STATE_AR[state],
      priority: c.priority ?? 'normal',
      receivedAt: c.receivedAt,
      sourceAmountHalalas: hide ? null : (c.sourceAmountHalalas ?? null),
      totalHalalas: hide ? null : (c.figures?.totalHalalas ?? null),
      approvedHalalas: hide ? null : (c.approvedHalalas ?? null),
      paidHalalas: hide ? null : paidOf(c),
      remainingHalalas: hide || typeof c.approvedHalalas !== 'number' ? null : remainingOf(c),
      payeeName: c.payee?.name ?? '',
      supplierInvoiceNumber: c.supplierInvoiceNumber ?? '',
      dueDate: c.dueDate ?? null,
      reviewerUserId: c.reviewerUserId ? String(c.reviewerUserId) : null,
      reviewerName: c.reviewerName ?? '',
      requiredRole: c.approval?.requiredRole ?? '',
      requiredRoleAr: c.approval?.requiredRole ? FIN_APPROVER_ROLE_AR[c.approval.requiredRole as keyof typeof FIN_APPROVER_ROLE_AR] : '',
      flags: [...(c.flags ?? []), ...(c.reviewDueAt && c.reviewDueAt < now && REVIEW_STATES.includes(state) ? ['review_late'] : [])],
      reviewDueAt: c.reviewDueAt ?? null,
    };
  });
}

export async function listCases(req: AuthedRequest, q: FinCaseListQuery) {
  const r = await finReach(req);
  assertReader(r);
  await syncCases();
  const f = caseFilter(req, q);
  const [rows, total] = await Promise.all([
    FinCase.find(f)
      .sort({ receivedAt: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean(),
    FinCase.countDocuments(f),
  ]);
  return { items: await caseCards(rows as unknown as Case[], r), total, page: q.page, limit: q.limit };
}

/** The queue cards of the inbox: each number is the total of the list it opens. */
export async function inboxMeta(req: AuthedRequest) {
  const r = await finReach(req);
  assertReader(r);
  await syncCases();
  const queues = FIN_INBOX_QUEUES.filter((x) => x !== 'all');
  const counts = await Promise.all(queues.map((queue) => FinCase.countDocuments(caseFilter(req, { queue }))));
  const [mine, late, sla] = await Promise.all([FinCase.countDocuments(caseFilter(req, { mine: 'true' })), FinCase.countDocuments(caseFilter(req, { late: 'true' })), getSetting('finance.reviewSlaBusinessDays')]);
  return {
    queues: queues.map((queue, i) => ({ queue: queue as FinInboxQueue, count: counts[i] })),
    mine,
    late,
    /** «لم تُحدد القاعدة»: nothing is late while the review target is empty (Q17). */
    reviewTargetSet: !!sla,
    sources: FIN_SOURCE_TYPES.map((s) => ({ code: s, labelAr: FIN_SOURCE_TYPE_AR[s] })),
    departments: [...(await departmentsByCode())].map(([code, nameAr]) => ({ code, nameAr })),
    finance: r.finance,
    financeManager: r.financeManager,
    executive: r.executive,
    /** «بانتظار اعتمادك» (walk point 1): prepared invoices a Finance manager decides, other than their own. */
    invoiceApprovals: await invoicesAwaitingMyApproval(req),
  };
}

// ------------------------------------------------------------------------------------------------
// One file: the source read-only, Finance's own panel, the steps open to the caller
// ------------------------------------------------------------------------------------------------
type ActionView = FinActionDescriptor & { blockedAr?: string };

/** The steps the source offers, each tried against the matrix and the segregation rules without taking it. */
async function actionsFor(req: AuthedRequest, c: Case, detail: FinSourceDetail, authority: AuthorityAnswer): Promise<ActionView[]> {
  const out: ActionView[] = [];
  for (const a of detail.actions) {
    let blockedAr: string | undefined;
    try {
      await assertFinanceStep(req.auth.user, { sourceType: c.sourceType as FinSourceType, sourceId: c.sourceId, step: a.step, creatorUserIds: c.creatorUserIds ?? [], ownFinance: isOwnFinance(c) });
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      blockedAr = err.message;
    }
    out.push({ ...a, ...(blockedAr ? { blockedAr } : {}) });
  }
  // «مدير المالية يوصي والإدارة التنفيذية تعتمد» (Q3): a recommendation is a note on the file, not a decision.
  if (authority.role === 'executive' && c.finState === 'awaiting_approval' && hasRole(req.auth.user, 'finance_manager') && !(c.creatorUserIds ?? []).includes(String(req.auth.user._id)))
    out.push({ code: 'recommend', labelAr: 'توصية للإدارة التنفيذية', requireReason: true, kind: 'review', step: 'review', fields: [] });
  return out;
}

export async function getCase(req: AuthedRequest, sourceType: string, sourceId: string) {
  const type = assertType(sourceType);
  const r = await finReach(req);
  assertReader(r);
  // The source's own access rules decide whether the caller may open the record at all (404 otherwise).
  const detail = await portOf(type).detail(req, sourceId);
  await upsertRows([detail.row]);
  const c = (await FinCase.findOne({ sourceType: type, sourceId }).lean()) as unknown as Case | null;
  if (!c) throw notFound();
  const me = String(req.auth.user._id);
  const creator = (c.creatorUserIds ?? []).includes(me);
  const amount = c.figuresFrom === 'source' ? c.sourceAmountHalalas : (c.figures?.totalHalalas ?? null);
  const [card] = await caseCards([c], r);
  const [events, completions, authority, expenseTypes, taxCategories, costCentres, party] = await Promise.all([
    FinCaseEvent.find({ caseId: c._id }).sort({ at: 1 }).lean(),
    type === 'fin_request' ? FinCompletion.find({ requestId: sourceId }).sort({ at: 1 }).lean() : [],
    requiredApproval(type, amount, isOwnFinance(c)),
    getSetting('finance.expenseTypes') as Promise<FinExpenseType[]>,
    getSetting('finance.taxCategories') as Promise<FinTaxCategory[]>,
    activeCostCentres(),
    c.payee?.partyId ? Party.findById(c.payee.partyId).select('legalNameAr vatNumber status').lean() : null,
  ]);
  const hide = HR_SOURCES.includes(type) && !r.finance;
  const entered = c.figuresFrom === 'entered';
  // FLW-3: the source's state as it was when the file closed with it (the source may have moved since, e.g. a return).
  const closing = events.find((e) => e.type === 'closed_with_source');
  const closingData = (closing?.data ?? {}) as { sourceStateAr?: string; event?: string | null; transition?: string | null };
  return {
    ...card,
    facts: detail.facts,
    attachments: detail.attachments,
    sourceLog: detail.log,
    sourceLink: detail.sourceLink,
    extra: hide ? {} : detail.extra,
    figuresFrom: c.figuresFrom,
    figures: hide || typeof c.figures?.totalHalalas !== 'number' ? null : { netHalalas: c.figures.netHalalas ?? 0, vatHalalas: c.figures.vatHalalas ?? 0, totalHalalas: c.figures.totalHalalas, enteredByName: c.figures.enteredByName ?? '', at: c.figures.at ?? null, differenceReason: c.figures.differenceReason ?? '' },
    lines: hide ? [] : (c.lines ?? []).map((l) => ({ expenseTypeCode: l.expenseTypeCode, costCentreId: l.costCentreId ? String(l.costCentreId) : null, taxCategory: l.taxCategory, vatRecoverable: l.vatRecoverable !== false, netHalalas: l.netHalalas, vatHalalas: l.vatHalalas, description: l.description ?? '' })),
    supplier: party ? { partyId: String(party._id), name: party.legalNameAr, vatRegistered: !!party.vatNumber, active: party.status === 'active' } : null,
    authority: { role: authority.role, roleAr: authority.role ? FIN_APPROVER_ROLE_AR[authority.role] : '', unset: authority.unset, amountMissing: authority.amountMissing },
    approvalSteps: (c.approval?.steps ?? []).map((s) => ({ role: s.role ?? '', byName: s.byName ?? '', at: s.at ?? null, decision: s.decision ?? '', note: s.note ?? '' })),
    approvedAt: c.approvedAt ?? null,
    completions: completions.map((x) => ({ kind: x.kind, text: x.text, byName: x.byName ?? '', at: x.at, attachmentIds: (x.attachmentIds ?? []).map(String) })),
    events: events.map((e) => ({ type: e.type, byName: e.byName ?? '', at: e.at, note: e.note ?? '' })),
    // F3: the payments of this file from the ledger, and whether the caller may record one [FIN §6 ب, §12].
    ledger: await casePayments(req, r, c),
    closedAt: c.closedAt ?? null,
    closedWithSource: closing ? { at: closing.at, sourceStateAr: closingData.sourceStateAr ?? '', event: closingData.event ?? null, transition: closingData.transition ?? null } : null,
    actions: r.finance || r.executive ? await actionsFor(req, c, detail, authority) : [],
    can: {
      take: r.finance && !creator && OPEN_STATES.includes(c.finState as FinRequestState) && String(c.reviewerUserId ?? '') !== me,
      figures: r.finance && !creator && entered && c.finState === 'under_review',
    },
    lists: { expenseTypes: expenseTypes.filter((t) => t.active), taxCategories: taxCategories.filter((t) => t.active), costCentres },
  };
}

async function loadCase(req: AuthedRequest, sourceType: string, sourceId: string): Promise<{ r: FinReach; type: FinSourceType; c: Case; detail: FinSourceDetail }> {
  const type = assertType(sourceType);
  const r = await finReach(req);
  assertReader(r);
  const detail = await portOf(type).detail(req, sourceId);
  await upsertRows([detail.row]);
  const c = (await FinCase.findOne({ sourceType: type, sourceId }).lean()) as unknown as Case | null;
  if (!c) throw notFound();
  return { r, type, c, detail };
}
function assertFinanceHand(r: FinReach, c: Case) {
  if (!r.finance) throw forbidden('هذه الخطوة لموظفي المالية');
  if ((c.creatorUserIds ?? []).includes(r.userId)) throw forbidden('لا يجوز لمن رفع الطلب أو أعدّه أو أرسله أن يراجعه أو يعتمده أو يسدده (فصل المهام)');
}

/** «مراجعة المالية» [FIN §15 step 3]: a Finance employee takes the file; the name shows on the inbox. */
export async function takeCase(req: AuthedRequest, sourceType: string, sourceId: string) {
  const { r, c } = await loadCase(req, sourceType, sourceId);
  assertFinanceHand(r, c);
  if (!OPEN_STATES.includes(c.finState as FinRequestState)) throw badRequest('الملف ليس قيد المراجعة');
  await FinCase.updateOne({ _id: c._id }, { $set: { reviewerUserId: req.auth.user._id, reviewerName: req.auth.user.displayNameAr } });
  await logCaseEvent(req, c._id, 'taken');
  await recordAudit(actorFrom(req), { action: 'update', resource: 'finance.cases', resourceId: String(c._id), after: { reviewerUserId: r.userId, number: c.number } });
  return getCase(req, sourceType, sourceId);
}

/**
 * «أرقام المالية» and the classification [FIN §3 «يكمل قسم المالية التصنيف المحاسبي», §15 step 3; Q6]. Only Finance
 * types them (golden rule 5); the department's own figures are never touched. Net + VAT of the lines is the total.
 */
export async function saveFigures(req: AuthedRequest, sourceType: string, sourceId: string, input: FinCaseFiguresInput) {
  const { r, type, c } = await loadCase(req, sourceType, sourceId);
  assertFinanceHand(r, c);
  if (c.figuresFrom !== 'entered') throw badRequest('أرقام هذا الملف تُقرأ من مصدره ولا تُدخل هنا');
  if (c.finState !== 'under_review') throw badRequest('تُدخل أرقام المالية والطلب «تحت المراجعة»');
  const [expenseTypes, taxCategories] = await Promise.all([getSetting('finance.expenseTypes') as Promise<FinExpenseType[]>, getSetting('finance.taxCategories') as Promise<FinTaxCategory[]>]);
  const problems: { path: string; message: string }[] = [];
  const centreIds = [...new Set(input.lines.map((l) => l.costCentreId).filter(Boolean))] as string[];
  const centres = new Set((await FinCostCentre.find({ _id: { $in: centreIds }, active: true }).select('_id').lean()).map((x) => String(x._id)));
  const lines = input.lines.map((l, i) => {
    const et = expenseTypes.find((t) => t.code === l.expenseTypeCode && t.active);
    const tc = taxCategories.find((t) => t.code === l.taxCategory && t.active);
    if (!et) problems.push({ path: `lines.${i}.expenseTypeCode`, message: 'نوع المصروف غير موجود في القائمة' });
    if (!tc) problems.push({ path: `lines.${i}.taxCategory`, message: 'الفئة الضريبية غير موجودة في القائمة' });
    if (l.costCentreId && !centres.has(l.costCentreId)) problems.push({ path: `lines.${i}.costCentreId`, message: 'مركز التكلفة غير موجود' });
    // VAT of a line is its net at the category's rate, within one halala (the invoice may round differently).
    if (tc && Math.abs(l.vatHalalas - vatOf(l.netHalalas, tc.rateBp)) > 1) problems.push({ path: `lines.${i}.vatHalalas`, message: `قيمة الضريبة لا تطابق نسبة الفئة (${tc.rateBp / 100}%)` });
    return { expenseTypeCode: l.expenseTypeCode, costCentreId: l.costCentreId ?? undefined, taxCategory: l.taxCategory, vatRecoverable: l.vatRecoverable, netHalalas: l.netHalalas, vatHalalas: l.vatHalalas, description: l.description ?? '', externalAccountCode: et?.externalCode ?? '' };
  });
  const net = lines.reduce((s, l) => s + l.netHalalas, 0);
  const vat = lines.reduce((s, l) => s + l.vatHalalas, 0);
  const total = net + vat;
  if (total <= 0) problems.push({ path: 'lines', message: 'الإجمالي مطلوب' });
  const differs = typeof c.sourceAmountHalalas === 'number' && c.sourceAmountHalalas !== total;
  if (differs && !input.differenceReason?.trim()) problems.push({ path: 'differenceReason', message: 'إجمالي المالية يختلف عن إجمالي القسم؛ اذكر السبب' });
  if (input.supplierPartyId && type !== 'fin_request') problems.push({ path: 'supplierPartyId', message: 'ربط المورد للطلبات المالية من الأقسام' });
  if (problems.length) throw badRequest('أرقام المالية غير مكتملة', problems);

  const now = new Date();
  await withTransaction(async (session) => {
    let partyId = c.payee?.partyId ? String(c.payee.partyId) : null;
    // A proposed supplier becomes a party of the master: the request is linked to it and checked for duplicates again (Q9).
    if (input.supplierPartyId && input.supplierPartyId !== partyId) {
      await linkSupplierInSession(req, sourceId, input.supplierPartyId, session);
      partyId = input.supplierPartyId;
    }
    const party = partyId ? await Party.findById(partyId).select('vatNumber legalNameAr').session(session ?? null).lean() : null;
    const flags = new Set((c.flags ?? []).filter((f) => !OWN_FLAGS.includes(f)));
    if (input.supplierPartyId) flags.delete('supplier_proposed');
    if (differs) flags.add('figures_differ');
    // «مورد غير مسجل ضريبياً» with VAT on the invoice: the reviewer is told; it is theirs to judge (Q6).
    if (vat > 0 && c.payee?.kind === 'supplier' && party && !party.vatNumber) flags.add('vat_on_unregistered_supplier');
    await FinCase.updateOne(
      { _id: c._id, finState: 'under_review' },
      {
        $set: {
          lines,
          figures: { netHalalas: net, vatHalalas: vat, totalHalalas: total, enteredByUserId: req.auth.user._id, enteredByName: req.auth.user.displayNameAr, at: now, differenceReason: differs ? input.differenceReason?.trim() : '' },
          flags: [...flags],
          reviewerUserId: c.reviewerUserId ?? req.auth.user._id,
          reviewerName: c.reviewerUserId ? c.reviewerName : req.auth.user.displayNameAr,
          ...(partyId && party ? { 'payee.partyId': partyId, 'payee.name': party.legalNameAr } : {}),
        },
      },
      { session },
    );
    await logCaseEvent(req, c._id, c.figures?.totalHalalas ? 'figures_corrected' : 'figures_entered', { data: { from: c.figures?.totalHalalas ?? null, to: total, lines: lines.length }, note: differs ? input.differenceReason?.trim() : '' }, session);
    await recordAudit(actorFrom(req), { action: 'update', resource: 'finance.cases', resourceId: String(c._id), before: { figures: c.figures ?? null }, after: { number: c.number, netHalalas: net, vatHalalas: vat, totalHalalas: total, lines: lines.length } }, session);
  });
  await syncOne(type, sourceId);
  return getCase(req, sourceType, sourceId);
}

/**
 * One Finance step on any source [FIN §5, §12]. The source applies it through its own workflow and rules; the matrix
 * and the segregation of duties are checked by `assertFinanceStep` inside every source, whichever page asked.
 */
export async function actOnCase(req: AuthedRequest, sourceType: string, sourceId: string, input: FinCaseActionInput) {
  const { r, type, c, detail } = await loadCase(req, sourceType, sourceId);
  if (!(r.finance || r.executive)) throw forbidden();
  const me = req.auth.user;
  if (input.action === 'recommend') {
    const authority = await requiredApproval(type, c.figures?.totalHalalas ?? c.sourceAmountHalalas, isOwnFinance(c));
    if (!hasRole(me, 'finance_manager') || authority.role !== 'executive' || c.finState !== 'awaiting_approval') throw forbidden('التوصية لمدير المالية عندما يكون الاعتماد للإدارة التنفيذية');
    if ((c.creatorUserIds ?? []).includes(String(me._id))) throw forbidden('لا يجوز لمن رفع الطلب أن يوصي باعتماده (فصل المهام)');
    if (!input.reason?.trim()) throw badRequest('اكتب التوصية', [{ path: 'reason', message: 'التوصية مطلوبة' }]);
    await FinCase.updateOne({ _id: c._id }, { $push: { 'approval.steps': { role: 'finance_manager', byUserId: me._id, byName: me.displayNameAr, at: new Date(), decision: 'recommended', note: input.reason.trim() } } });
    await logCaseEvent(req, c._id, 'recommended', { note: input.reason.trim() });
    await recordAudit(actorFrom(req), { action: 'update', resource: 'finance.cases', resourceId: String(c._id), after: { number: c.number, recommended: true } });
    await notify({ userIds: (await executiveUserIds()).filter((u) => u !== String(me._id)), type: 'finance.request.awaiting_approval', bodyAr: `${c.number} — توصية مدير المالية: ${input.reason.trim()}`, link: `/finance/review/${type}/${sourceId}`, data: { number: c.number } });
    return getCase(req, sourceType, sourceId);
  }
  const action = detail.actions.find((a) => a.code === input.action);
  if (!action) throw forbidden('هذا الإجراء غير متاح لك في حالة الطلب الحالية');
  const problems: { path: string; message: string }[] = [];
  if (action.requireReason && !input.reason?.trim()) problems.push({ path: 'reason', message: 'السبب مطلوب' });
  for (const f of action.fields) {
    const v = input.values[f.key];
    if (f.required && (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length))) problems.push({ path: `values.${f.key}`, message: `${f.labelAr} مطلوب` });
  }
  if (problems.length) throw badRequest('أكمل بيانات الإجراء', problems);
  await portOf(type).act(req, sourceId, { action: input.action, reason: input.reason?.trim(), note: input.note?.trim(), values: input.values });
  const after = await syncOne(type, sourceId);
  // The thin stages keep their own decision record; the file adds who decided under which authority, once.
  if (after && type !== 'fin_request') {
    if (action.kind === 'decision')
      await FinCase.updateOne({ _id: c._id }, { $push: { 'approval.steps': { role: c.approval?.requiredRole || (hasRole(me, 'executive') && !hasRole(me, 'finance_manager') ? 'executive' : 'finance_manager'), byUserId: me._id, byName: me.displayNameAr, at: new Date(), decision: action.step === 'approve' ? 'approved' : 'rejected', note: input.reason?.trim() ?? input.note?.trim() ?? '' } } });
    await logCaseEvent(req, c._id, `step:${input.action}`, { note: input.reason?.trim() ?? '' });
  }
  return getCase(req, sourceType, sourceId);
}

// ------------------------------------------------------------------------------------------------
// Review target [Q17]: told once, and only while the setting has a value
// ------------------------------------------------------------------------------------------------
export async function runReviewLateAlerts(now = new Date()): Promise<{ notified: number }> {
  if (!(await getSetting('finance.reviewSlaBusinessDays'))) return { notified: 0 };
  await syncCases();
  const late = await FinCase.find({ reviewDueAt: { $lt: now }, lateNotifiedAt: null, finState: { $in: REVIEW_STATES } }).select('number sourceType sourceId reviewerUserId title').limit(200).lean();
  if (!late.length) return { notified: 0 };
  const managers = await financeUserIds(true);
  for (const c of late) {
    await notify({ userIds: [...new Set([...managers, ...(c.reviewerUserId ? [String(c.reviewerUserId)] : [])])], type: 'finance.review.late', bodyAr: `${c.number} — ${c.title ?? ''}`, link: `/finance/review/${c.sourceType}/${c.sourceId}`, data: { number: c.number } });
    await FinCase.updateOne({ _id: c._id }, { $set: { lateNotifiedAt: now } });
  }
  return { notified: late.length };
}

/** Record access for comments on a Finance file: the Finance roles and the executive. */
export async function canAccessCase(req: AuthedRequest): Promise<boolean> {
  return (await finReach(req)).reader;
}
