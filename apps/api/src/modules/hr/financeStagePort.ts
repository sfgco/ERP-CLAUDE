import { Types } from 'mongoose';
import { EOS_REASON_AR, HR_REQUEST_STATE_AR, PAYROLL_RUN_STATE_AR, SETTLEMENT_STATE_AR, type FinActionDescriptor, type FinRequestState, type PayrollRunState, type SettlementState } from '@eayni/shared';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { forbidden, notFound } from '../../core/http/errors';
import { recordAudit } from '../../core/audit/service';
import { riyadhDate } from '../../core/dates/businessDays';
import { Attachment } from '../../core/files/model';
import { User } from '../../core/auth/model';
import { getWorkflow } from '../../core/workflow/engine';
import { StageLog } from '../../core/workflow/model';
import type { FinSourceDetail, FinSourcePort, FinSourceRow } from '../finance/ports';
import { Employee } from './model';
import { Offboarding, OffboardingEvent } from './offboarding.model';
import * as eos from './offboarding.service';
import { PayrollRun } from './payroll.model';
import * as payroll from './payroll.service';
import { HrRequest, HrRequestAction } from './requests.model';
import * as requests from './requests.service';

/**
 * The HR side of the Finance takeover [HR §3.6.7, §3.10, §3.5.6, FIN §11 «الموارد البشرية»; DECISIONS §29 Q2, Q3, Q14].
 * A payroll run, a final settlement and a salary advance stay HR's records with their own states, numbers and logs;
 * these ports let the Finance module read each as one row and apply the Finance steps through the HR services, which
 * keep every HR rule. The amounts are HR's own totals — Finance never types them (`figuresFrom: 'source'`). Payroll
 * and settlement data are for the Finance roles only (FIN §13); a salary advance may also be decided by the executive.
 */
const FINANCE_ROLES = ['finance_staff', 'finance_manager'];
const isFinance = (req: AuthedRequest) => req.auth.user.roles.some((r) => FINANCE_ROLES.includes(r.role));
const sar = (h?: number | null) => `${((h ?? 0) / 100).toFixed(2)} ريال`;
const idList = (ids?: string[]) => (ids ? { _id: { $in: ids.filter((i) => Types.ObjectId.isValid(i)) } } : {});
const names = async (ids: unknown[]) => new Map((await User.find({ _id: { $in: [...new Set(ids.filter(Boolean).map(String))].filter((i) => Types.ObjectId.isValid(i)) } }).select('displayNameAr').lean()).map((u) => [String(u._id), u.displayNameAr]));
const strs = (ids: unknown[]) => ids.filter(Boolean).map(String);

// ---- Payroll runs [HR §3.6.7] -----------------------------------------------------------------------------
const RUN_STATES: PayrollRunState[] = ['at_finance', 'finance_returned', 'finance_approved', 'paid', 'closed'];
const RUN_FIN_STATE: Partial<Record<PayrollRunState, FinRequestState>> = { at_finance: 'under_review', finance_returned: 'needs_completion', finance_approved: 'awaiting_payment', paid: 'paid', closed: 'closed' };
const RUN_ACTIONS = ['finance_approve', 'finance_return'];
type Run = InstanceType<typeof PayrollRun>;

function runRow(run: Run | (Record<string, unknown> & { _id: unknown })): FinSourceRow {
  const r = run as unknown as { _id: unknown; number: string; period: string; state: PayrollRunState; preparedBy?: unknown; submittedBy?: unknown; approvedBy?: unknown; approvedAt?: Date; finance?: { decision?: string; by?: unknown; at?: Date; paidAt?: Date; paidBy?: unknown; paymentRef?: string; proofAttachmentId?: unknown }; totals?: { employeeCount?: number; netHalalas?: number }; createdAt: Date; updatedAt: Date };
  const net = r.totals?.netHalalas ?? 0;
  return {
    sourceType: 'hr_payroll_run',
    sourceId: String(r._id),
    number: r.number,
    departmentCode: 'hr',
    title: `مسير رواتب ${r.period}`,
    state: r.state,
    stateAr: PAYROLL_RUN_STATE_AR[r.state],
    finState: RUN_FIN_STATE[r.state] ?? 'under_review',
    kind: 'payable',
    receivedAt: r.approvedAt ?? r.createdAt,
    amountHalalas: net,
    payee: { kind: 'employees', name: `${r.totals?.employeeCount ?? 0} موظف` },
    // The preparer, the HR sender and the HR approver never take a Finance step on their own run [FIN §12].
    creatorUserIds: strs([r.preparedBy, r.submittedBy, r.approvedBy]),
    figuresFrom: 'source',
    decision: r.finance?.decision ? { decision: r.finance.decision, byUserId: r.finance.by ? String(r.finance.by) : null, at: r.finance.at ?? null, approvedHalalas: r.finance.decision === 'approved' ? net : null } : null,
    // What the payroll page recorded as paid before the ledger existed (F3) — adopted once.
    sourcePayment: r.state === 'paid' || r.state === 'closed' ? { amountHalalas: net, paidAt: r.finance?.paidAt ?? null, byUserId: r.finance?.paidBy ? String(r.finance.paidBy) : null, reference: r.finance?.paymentRef ?? '', proofAttachmentId: r.finance?.proofAttachmentId ? String(r.finance.proofAttachmentId) : null } : null,
    updatedAt: r.updatedAt,
  };
}

export const hrPayrollFinancePort: FinSourcePort = {
  sourceType: 'hr_payroll_run',
  async rows({ since, ids, limit = 500 }) {
    const docs = await PayrollRun.find({ deletedAt: null, state: { $in: RUN_STATES }, ...idList(ids), ...(since ? { updatedAt: { $gte: since } } : {}) })
      .sort({ updatedAt: 1 })
      .limit(limit)
      .lean();
    return docs.map((d) => runRow(d as never));
  },
  async detail(req, id): Promise<FinSourceDetail> {
    if (!isFinance(req) || !Types.ObjectId.isValid(id)) throw notFound();
    const run = await PayrollRun.findOne({ _id: id, deletedAt: null, state: { $in: RUN_STATES } });
    if (!run) throw notFound();
    const [def, stages, codes] = await Promise.all([getWorkflow('hr_payroll_run'), StageLog.find({ recordType: 'hr_payroll_run', recordId: id }).sort({ at: 1 }).lean(), payroll.availableActions(req.auth.user, run)]);
    const who = await names(stages.map((s) => s.actorUserId));
    await recordAudit(actorFrom(req), { action: 'view', resource: 'hr.payroll', resourceId: id, sensitive: true, meta: { via: 'finance.inbox' } });
    const t = run.totals;
    const actions: FinActionDescriptor[] = def.transitions
      .filter((x) => RUN_ACTIONS.includes(x.code) && codes.includes(x.code))
      .map((x) => ({ code: x.code, labelAr: x.labelAr, requireReason: !!x.requireReason, kind: x.code === 'finance_approve' ? ('decision' as const) : ('review' as const), step: x.code === 'finance_approve' ? ('approve' as const) : ('review' as const), fields: [] }));
    return {
      row: runRow(run),
      facts: [
        { labelAr: 'الفترة', value: run.period },
        { labelAr: 'عدد الموظفين', value: String(t?.employeeCount ?? 0) },
        { labelAr: 'إجمالي المستحقات', value: sar(t?.grossHalalas) },
        { labelAr: 'إجمالي الاستقطاعات', value: sar(t?.deductionsHalalas) },
        { labelAr: 'صافي المسير', value: sar(t?.netHalalas) },
        { labelAr: 'حصة الموظفين في التأمينات', value: sar(t?.gosiEmployeeHalalas) },
        { labelAr: 'حصة المنشأة في التأمينات', value: sar(t?.gosiEmployerHalalas) },
        ...(run.finance?.note ? [{ labelAr: 'ملاحظة المالية', value: run.finance.note }] : []),
      ],
      attachments: run.finance?.proofAttachmentId ? [{ attachmentId: String(run.finance.proofAttachmentId), labelAr: 'إثبات الصرف' }] : [],
      log: stages.map((s) => ({ at: s.at, byName: who.get(String(s.actorUserId ?? '')) ?? '', labelAr: PAYROLL_RUN_STATE_AR[s.toState as PayrollRunState] ?? s.toState, note: s.reason ?? '' })),
      actions,
      sourceLink: `/finance/payroll/${id}`,
      extra: { period: run.period, flags: run.flags ?? [] },
    };
  },
  async act(req, id, input) {
    if (!RUN_ACTIONS.includes(input.action)) throw forbidden('هذه الخطوة من شاشة الموارد البشرية');
    const run = await PayrollRun.findOne({ _id: Types.ObjectId.isValid(id) ? id : undefined, deletedAt: null });
    if (!run) throw notFound('المسير غير موجود');
    await payroll.transitionRun(run, input.action, { user: req.auth.user, actor: actorFrom(req), reason: input.reason });
  },
  // F3 [HR §3.6.7, FIN §6 ب]: the ledger covers the run's net — the run becomes «تم الصرف» with read copies of the
  // payment; a later correction in the ledger refreshes those copies only.
  async paid(req, id, info) {
    if (info.reversed || !info.full) return;
    const run = await PayrollRun.findOne({ _id: id, deletedAt: null });
    if (!run) return;
    const payment = { paidAt: new Date(`${info.last.paidAt}T12:00:00+03:00`), paymentRef: info.last.reference || undefined, proofAttachmentId: info.last.proofAttachmentId ?? undefined };
    if (run.state === 'finance_approved') await payroll.transitionRun(run, 'record_payment', { user: req.auth.user, actor: actorFrom(req), payment });
    else if (run.state === 'paid') await PayrollRun.updateOne({ _id: run._id }, { $set: { 'finance.paidAt': payment.paidAt, 'finance.paidBy': req.auth.user._id, 'finance.paymentRef': payment.paymentRef, 'finance.proofAttachmentId': payment.proofAttachmentId } });
  },
};

// ---- Final settlements [HR §3.10] -------------------------------------------------------------------------
type Settlement = { state: SettlementState; netHalalas?: number; earningsHalalas?: number; deductionsHalalas?: number; dueAt?: Date; computedBy?: unknown; approvedBy?: unknown; approvedAt?: Date; sentToFinanceAt?: Date; lines?: { labelAr?: string; amountHalalas: number; kind: string }[]; finance?: { paidAt?: Date; paidBy?: unknown; paymentRef?: string; proofAttachmentId?: unknown } };
type Off = { _id: unknown; number: string; employeeId: unknown; lastWorkingDay: string; reason: string; settlement?: Settlement; createdAt: Date; updatedAt: Date };

async function settlementRows(docs: Off[]): Promise<FinSourceRow[]> {
  if (!docs.length) return [];
  const emps = new Map((await Employee.find({ _id: { $in: docs.map((d) => d.employeeId) } }).select('fullNameAr').lean()).map((e) => [String(e._id), e.fullNameAr]));
  return docs.map((o) => {
    const s = o.settlement as Settlement;
    const net = s.netHalalas ?? 0;
    const name = emps.get(String(o.employeeId)) ?? '';
    return {
      sourceType: 'hr_settlement',
      sourceId: String(o._id),
      number: o.number,
      departmentCode: 'hr',
      title: `مخالصة نهائية — ${name}`,
      state: s.state,
      stateAr: SETTLEMENT_STATE_AR[s.state],
      finState: s.state === 'paid' ? 'paid' : 'awaiting_payment',
      kind: 'payable',
      receivedAt: s.sentToFinanceAt ?? o.updatedAt,
      amountHalalas: net,
      payee: { kind: 'employee', employeeId: String(o.employeeId), name },
      dueDate: s.dueAt ? riyadhDate(s.dueAt) : null,
      creatorUserIds: strs([s.computedBy, s.approvedBy]),
      figuresFrom: 'source',
      // The settlement is approved by HR (DECISIONS §22); Finance pays it.
      decision: { decision: 'approved', byUserId: s.approvedBy ? String(s.approvedBy) : null, at: s.approvedAt ?? null, approvedHalalas: net },
      sourcePayment: s.state === 'paid' ? { amountHalalas: net, paidAt: s.finance?.paidAt ?? null, byUserId: s.finance?.paidBy ? String(s.finance.paidBy) : null, reference: s.finance?.paymentRef ?? '', proofAttachmentId: s.finance?.proofAttachmentId ? String(s.finance.proofAttachmentId) : null } : null,
      updatedAt: o.updatedAt,
    };
  });
}

export const hrSettlementFinancePort: FinSourcePort = {
  sourceType: 'hr_settlement',
  async rows({ since, ids, limit = 500 }) {
    const docs = await Offboarding.find({ deletedAt: null, 'settlement.state': { $in: ['at_finance', 'paid'] }, ...idList(ids), ...(since ? { updatedAt: { $gte: since } } : {}) })
      .sort({ updatedAt: 1 })
      .limit(limit)
      .lean();
    return settlementRows(docs as unknown as Off[]);
  },
  async detail(req, id): Promise<FinSourceDetail> {
    if (!isFinance(req) || !Types.ObjectId.isValid(id)) throw notFound();
    const o = (await Offboarding.findOne({ _id: id, deletedAt: null, 'settlement.state': { $in: ['at_finance', 'paid'] } }).lean()) as unknown as Off | null;
    if (!o) throw notFound();
    const [[row], events] = await Promise.all([settlementRows([o]), OffboardingEvent.find({ offboardingId: id, step: 'settlement' }).sort({ at: 1 }).lean()]);
    const who = await names(events.map((e) => e.actorUserId));
    await recordAudit(actorFrom(req), { action: 'view', resource: 'finance.settlements', resourceId: id, sensitive: true, meta: { via: 'finance.inbox' } });
    const s = o.settlement as Settlement;
    return {
      row,
      facts: [
        { labelAr: 'الموظف', value: row.payee.name },
        { labelAr: 'آخر يوم عمل', value: o.lastWorkingDay },
        { labelAr: 'سبب انتهاء الخدمة', value: EOS_REASON_AR[o.reason as keyof typeof EOS_REASON_AR] ?? o.reason },
        ...(s.lines ?? []).map((l) => ({ labelAr: l.kind === 'deduction' ? `استقطاع: ${l.labelAr ?? ''}` : `استحقاق: ${l.labelAr ?? ''}`, value: sar(l.amountHalalas) })),
        { labelAr: 'إجمالي الاستحقاقات', value: sar(s.earningsHalalas) },
        { labelAr: 'إجمالي الاستقطاعات', value: sar(s.deductionsHalalas) },
        { labelAr: 'صافي المخالصة', value: sar(s.netHalalas) },
        ...(s.dueAt ? [{ labelAr: 'موعد السداد النظامي', value: riyadhDate(s.dueAt) }] : []),
        ...(s.finance?.paymentRef ? [{ labelAr: 'مرجع السداد', value: s.finance.paymentRef }] : []),
      ],
      attachments: s.finance?.proofAttachmentId ? [{ attachmentId: String(s.finance.proofAttachmentId), labelAr: 'إثبات السداد' }] : [],
      log: events.map((e) => ({ at: e.at, byName: who.get(String(e.actorUserId ?? '')) ?? '', labelAr: e.type === 'settlement_paid' ? 'تم السداد' : e.type === 'settlement_approved' ? 'اعتماد المخالصة وإرسالها للمالية' : e.type, note: e.note ?? '' })),
      // The settlement reaches Finance already approved; its payment is recorded from the settlements page.
      actions: [],
      sourceLink: '/finance/settlements',
      extra: {},
    };
  },
  async act() {
    throw forbidden('المخالصة معتمدة من الموارد البشرية؛ يُسجَّل سدادها من سجل المدفوعات');
  },
  // The employee and HR read the proof on the offboarding record, as before [HR §3.10].
  proofOwnerType: 'offboarding',
  // F3: the ledger covers the settlement — it becomes «مدفوعة» and the employee is told.
  async paid(req, id, info) {
    if (info.reversed || !info.full) return;
    const o = await Offboarding.findOne({ _id: id, deletedAt: null });
    if (!o || o.settlement?.state !== 'at_finance') return;
    await eos.recordSettlementPayment(o, { paidAt: info.last.paidAt, paymentRef: info.last.reference || undefined, proofAttachmentId: info.last.proofAttachmentId ?? undefined }, req.auth.user, actorFrom(req));
  },
};

// ---- Salary advances [HR §3.5.6; DECISIONS §13, §14] --------------------------------------------------------
type Adv = InstanceType<typeof HrRequest>;
function advanceFinState(r: { state: string; decision?: { outcome?: string | null } | null }): FinRequestState {
  if (r.state === 'awaiting_final') return 'awaiting_approval';
  if (r.state === 'rejected' || r.decision?.outcome === 'rejected') return 'rejected';
  if (r.state === 'approved' || r.decision?.outcome === 'approved') return 'approved';
  if (r.state === 'needs_completion') return 'needs_completion';
  return 'under_review';
}
async function advanceRows(docs: Adv[]): Promise<FinSourceRow[]> {
  if (!docs.length) return [];
  const emps = new Map((await Employee.find({ _id: { $in: docs.map((d) => d.employeeId) } }).select('fullNameAr').lean()).map((e) => [String(e._id), e.fullNameAr]));
  return docs.map((raw) => {
    const r = raw as unknown as { _id: unknown; number: string; state: string; employeeId: unknown; requesterUserId: unknown; departmentId?: unknown; details?: { amountHalalas?: number }; decision?: { by?: unknown; at?: Date; outcome?: string }; handoff?: { since?: Date }; createdAt: Date; updatedAt: Date };
    const amount = r.details?.amountHalalas ?? null;
    const name = emps.get(String(r.employeeId)) ?? '';
    const fin = advanceFinState(r);
    return {
      sourceType: 'hr_advance',
      sourceId: String(r._id),
      number: r.number,
      departmentCode: 'hr',
      departmentId: r.departmentId ? String(r.departmentId) : null,
      title: `سلفة — ${name}`,
      state: r.state,
      stateAr: HR_REQUEST_STATE_AR[r.state] ?? r.state,
      finState: fin,
      kind: 'payable',
      receivedAt: r.handoff?.since ?? r.createdAt,
      amountHalalas: amount,
      payee: { kind: 'employee', employeeId: String(r.employeeId), name },
      creatorUserIds: strs([r.requesterUserId]),
      figuresFrom: 'source',
      decision: fin === 'approved' || fin === 'rejected' ? { decision: fin, byUserId: r.decision?.by ? String(r.decision.by) : null, at: r.decision?.at ?? null, approvedHalalas: fin === 'approved' ? amount : null } : null,
      updatedAt: r.updatedAt,
    };
  });
}
const mayDecideAdvance = (req: AuthedRequest) => req.auth.user.roles.some((r) => [...FINANCE_ROLES, 'executive'].includes(r.role));
async function loadAdvance(req: AuthedRequest, id: string): Promise<Adv> {
  if (!mayDecideAdvance(req) || !Types.ObjectId.isValid(id)) throw notFound();
  const r = await HrRequest.findOne({ _id: id, deletedAt: null, type: 'advance', 'handoff.department': 'finance' });
  if (!r) throw notFound();
  return r;
}

export const hrAdvanceFinancePort: FinSourcePort = {
  sourceType: 'hr_advance',
  async rows({ since, ids, limit = 500 }) {
    const docs = await HrRequest.find({ deletedAt: null, type: 'advance', 'handoff.department': 'finance', ...idList(ids), ...(since ? { updatedAt: { $gte: since } } : {}) })
      .sort({ updatedAt: 1 })
      .limit(limit);
    return advanceRows(docs);
  },
  async detail(req, id): Promise<FinSourceDetail> {
    const r = await loadAdvance(req, id);
    const [[row], history, codes, files] = await Promise.all([
      advanceRows([r]),
      HrRequestAction.find({ requestId: r._id }).sort({ at: 1 }).lean(),
      requests.availableActions(req.auth.user, r),
      Attachment.find({ _id: { $in: r.attachmentIds ?? [] } }).select('originalName').lean(),
    ]);
    const who = await names(history.map((h) => h.actorUserId));
    const d = (r.details ?? {}) as { amountHalalas?: number; reason?: string; instalments?: number; notes?: string };
    const actions: FinActionDescriptor[] = r.state === 'awaiting_final'
      ? [
          ...(codes.includes('approve') ? [{ code: 'approve', labelAr: 'اعتماد نهائي', requireReason: false, kind: 'decision' as const, step: 'approve' as const, fields: [] }] : []),
          ...(codes.includes('reject') ? [{ code: 'reject', labelAr: 'رفض', requireReason: true, kind: 'decision' as const, step: 'reject' as const, fields: [] }] : []),
        ]
      : [];
    await recordAudit(actorFrom(req), { action: 'view', resource: 'hr.requests', resourceId: id, sensitive: true, meta: { via: 'finance.inbox' } });
    return {
      row,
      facts: [
        { labelAr: 'الموظف', value: row.payee.name },
        { labelAr: 'مبلغ السلفة', value: sar(d.amountHalalas) },
        { labelAr: 'السبب', value: d.reason ?? '' },
        { labelAr: 'عدد الأقساط', value: String(d.instalments ?? 1) },
        ...(d.notes ? [{ labelAr: 'ملاحظات', value: d.notes }] : []),
      ],
      attachments: files.map((f) => ({ attachmentId: String(f._id), labelAr: f.originalName })),
      log: history.map((h) => ({ at: h.at as Date, byName: who.get(String(h.actorUserId ?? '')) ?? '', labelAr: HR_REQUEST_STATE_AR[h.toState ?? ''] ?? h.action, note: h.note ?? '' })),
      actions,
      sourceLink: `/hr/requests/${id}`,
      extra: {},
    };
  },
  async act(req, id, input) {
    if (!['approve', 'reject'].includes(input.action)) throw forbidden('هذه الخطوة من شاشة الموارد البشرية');
    const r = await loadAdvance(req, id);
    await requests.transition(r, input.action, { user: req.auth.user, actor: actorFrom(req), relations: await requests.relationsFor(req.auth.user, r), reason: input.reason });
  },
};
