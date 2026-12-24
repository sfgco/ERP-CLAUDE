import type { ClientSession, QueryFilter } from 'mongoose';
import {
  DEFAULT_HR_REQUEST_ROUTES,
  HR_REQUEST_DETAIL_SCHEMAS,
  HR_REQUEST_TYPE_AR,
  type CreateHrRequestInput,
  type HrRequestType,
  zodIssues,
} from '@eayni/shared';
import { badRequest, forbidden, notFound } from '../../core/http/errors';
import { SYSTEM_ACTOR, type Actor, type Authz } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { nextNumber } from '../../core/numbering/service';
import { notify } from '../../core/notifications/service';
import { publish } from '../../core/outbox/service';
import { getSetting } from '../../core/settings/service';
import { addBusinessDays, loadHolidaySet } from '../../core/dates/businessDays';
import { applyTransition, availableTransitions, getWorkflow, initWorkflow } from '../../core/workflow/engine';
import { StageLog } from '../../core/workflow/model';
import { User, type UserDoc } from '../../core/auth/model';
import { Employee, type EmployeeDoc } from './model';
import { HrRequest, HrRequestAction, type HrRequestDoc } from './requests.model';
import { employeeOfUser, hrUserIds, registerManagerChangeHandler } from './service';
import { issueCertificate } from './certificates';
import { claimAttachments } from '../../core/files/service';
import { withTransaction } from '../../db';
import { applyApprovedRequest, daysBetween, recomputeDays, validateAttendanceRequest } from './attendance.service';
import { onLeaveApproved, validateLeaveRequest } from './leave.service';
import { advanceInstalmentPlan, onAdvanceApproved } from './payroll.service';
import { assertFinanceStep } from '../finance/authority';

const ATTENDANCE_TYPES = new Set(['attendance_correction', 'geofence_exception', 'overtime']);

const FINANCE_ROLES = ['finance_staff', 'finance_manager'];
const HR_ROLES = ['hr_officer', 'hr_manager'];
const FINAL_ROLES = ['finance_manager', 'executive', 'hr_manager'];

/**
 * One rule for who decides "awaiting_final" (security review A7), used by relationsFor (→ UI actions)
 * and enforced again inside transition(): an advance (hr_then_finance) is decided by the Finance
 * manager or the executive only — never Finance staff or HR [FIN §12, DECISIONS §13].
 */
export function finalDeciderRoles(request: { route?: { finalApprover?: string | null } | null }): string[] {
  return request.route?.finalApprover === 'hr_then_finance' ? ['finance_manager', 'executive'] : FINAL_ROLES;
}
const FINAL_TRANSITIONS = new Set(['final_approve', 'final_reject']);
const REQUESTER_TRANSITIONS = new Set(['submit_to_manager', 'submit_to_hr']);

export function validateDetails(type: HrRequestType, details: unknown) {
  const schema = HR_REQUEST_DETAIL_SCHEMAS[type];
  const r = schema.safeParse(details);
  if (!r.success)
    throw badRequest(
      'بيانات الطلب غير مكتملة',
      zodIssues(r.error.issues).map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  return r.data as Record<string, unknown>;
}

async function routeFor(type: HrRequestType) {
  const routes = await getSetting('hr.requestRoutes');
  return routes[type] ?? DEFAULT_HR_REQUEST_ROUTES[type];
}

async function financeUserIds(): Promise<string[]> {
  const users = await User.find({ 'roles.role': { $in: FINANCE_ROLES }, status: 'active' })
    .select('_id')
    .lean();
  return users.map((u) => String(u._id));
}

/** Who must act in a given state. */
function pendingFor(
  state: string,
  request: { route?: { finalApprover?: string | null } | null },
): string | null {
  switch (state) {
    case 'awaiting_manager':
      return 'manager';
    case 'awaiting_hr':
      return 'hr';
    case 'awaiting_final':
      return request.route?.finalApprover === 'hr_then_finance' ? 'finance' : 'final';
    case 'needs_completion':
    case 'new':
      return 'requester';
    default:
      return null;
  }
}

async function logAction(
  request: HrRequestDoc,
  action: string,
  actor: Actor,
  data: { fromState?: string; toState?: string; note?: string; changes?: unknown; role?: string } = {},
  session?: ClientSession,
) {
  await HrRequestAction.create(
    [
      {
        requestId: request._id,
        action,
        fromState: data.fromState,
        toState: data.toState,
        actorUserId: actor.userId,
        actorEmail: actor.email,
        actorRole: data.role,
        note: data.note,
        changes: data.changes,
      },
    ],
    { session },
  );
}

async function notifyPending(request: HrRequestDoc, employee: EmployeeDoc) {
  const label = `${HR_REQUEST_TYPE_AR[request.type as HrRequestType]} ${request.number} — ${employee.fullNameAr}`;
  const link = `/hr/requests/${request._id}`;
  if (request.pendingWith === 'manager' && request.directManagerUserId) {
    await notify({
      userIds: [String(request.directManagerUserId)],
      type: 'ticket.created',
      titleAr: 'طلب بانتظار موافقتك',
      bodyAr: label,
      link,
    });
  } else if (request.pendingWith === 'hr') {
    await notify({
      userIds: await hrUserIds(),
      type: 'ticket.created',
      titleAr: 'طلب موظف بانتظار الموارد البشرية',
      bodyAr: label,
      link,
    });
  } else if (request.pendingWith === 'finance') {
    await notify({
      userIds: await financeUserIds(),
      type: 'ticket.created',
      titleAr: 'طلب سلفة محوّل إلى المالية',
      bodyAr: label,
      link,
    });
  } else if (request.pendingWith === 'requester') {
    await notify({
      userIds: [String(request.requesterUserId)],
      type: 'request.decided',
      titleAr: 'طلبك يحتاج استكمال',
      bodyAr: `${request.number}: ${request.decision?.reason ?? ''}`,
      link: `/me/requests/${request._id}`,
    });
  }
}

/**
 * The direct manager a request can wait for (user id): the manager on the employee's file, when his account is active —
 * not deleted, not disabled, not awaiting activation. Anyone else could never sign in to decide it, so the request goes
 * to HR instead (QA FLW-24, owner 2026-12-24). One rule for the submission and for a manager change.
 */
async function activeManagerUserIdOf(employee: Pick<EmployeeDoc, 'directManagerId'>): Promise<string | undefined> {
  if (!employee.directManagerId) return undefined;
  const m = await Employee.findById(employee.directManagerId).select('userId').lean();
  if (!m?.userId) return undefined;
  return (await User.exists({ _id: m.userId, status: 'active', deletedAt: null })) ? String(m.userId) : undefined;
}

export async function createRequest(
  user: UserDoc,
  input: CreateHrRequestInput,
  actor: Actor,
): Promise<HrRequestDoc> {
  const employee = await employeeOfUser(String(user._id));
  if (!employee) throw badRequest('لا يوجد ملف موظف مرتبط بحسابك');
  let details = validateDetails(input.type, input.details);
  const route = await routeFor(input.type);
  const def = await getWorkflow('hr_request');
  const wf = await initWorkflow(def);
  const managerUserId = await activeManagerUserIdOf(employee);
  const flags: string[] = [];
  // H2 rules: leave balance and the 2025 event rules [HR §3.5.1, DECISIONS §21 Q7]; attendance request policies (Q3 / Q5 / Q6).
  if (input.type === 'leave')
    flags.push(...(await validateLeaveRequest(details as never, employee, input.attachmentIds.length)));
  if (ATTENDANCE_TYPES.has(input.type)) {
    const v = await validateAttendanceRequest(input.type as never, details, employee);
    flags.push(...v.flags);
    details = v.details;
  }
  if (input.type === 'advance') {
    const limit = await getSetting('hr.advanceLimitHalalas');
    if (limit === null)
      flags.push('advance_limit_unset'); // DECISIONS §5: flag for HR until the limit is decided
    else if ((details.amountHalalas as number) > limit) flags.push('over_limit');
    // Owner decision 2026-11-24: an instalment above 10 % of the wage needs the employee's written consent, else the advance is split.
    const policy = await getSetting('hr.payroll.policy');
    const wage = (employee.basicSalaryHalalas ?? 0) + (employee.allowances ?? []).reduce((s, a) => s + (a.amountHalalas ?? 0), 0);
    const plan = advanceInstalmentPlan(details.amountHalalas as number, Number(details.instalments ?? 1), wage, details.scheduleConsent === true, policy.advanceInstalmentCapBp);
    details = { ...details, instalments: plan.instalments, instalmentHalalas: Math.ceil((details.amountHalalas as number) / plan.instalments), requestedInstalments: Number(details.instalments ?? 1) };
    if (plan.flag) flags.push(plan.flag);
  }
  // Record, attachment claims, action log and audit commit together (review G9).
  const request = await withTransaction(async (session) => {
    const [doc] = await HrRequest.create(
      [
        {
          number: await nextNumber('hrRequest', session),
          type: input.type,
          employeeId: employee._id,
          requesterUserId: user._id,
          departmentId: employee.departmentId,
          directManagerUserId: managerUserId,
          details,
          attachmentIds: input.attachmentIds,
          notes: input.notes,
          route,
          ...wf,
          pendingWith: 'requester',
          flags,
        },
      ],
      { session },
    );
    await claimAttachments(input.attachmentIds, 'hr_request', String(doc._id), user._id, session);
    await logAction(doc, 'created', actor, { toState: 'new' }, session);
    await recordAudit(
      actor,
      {
        action: 'create',
        resource: 'hr.requests',
        resourceId: String(doc._id),
        after: { number: doc.number, type: doc.type },
      },
      session,
    );
    return doc;
  });
  // Submit immediately along the configured route (HR §3.5 stage 1; DECISIONS §5).
  if (route.viaManager && !managerUserId) flags.push('no_direct_manager');
  await transition(request, routedTransition(request, 'submit'), {
    user,
    actor,
    relations: ['requester'],
  });
  if (flags.length) await HrRequest.updateOne({ _id: request._id }, { $set: { flags } });
  // Owner decision 2026-11-25: when the server re-splits an advance, the employee is told the new schedule.
  if (flags.includes('instalments_rescheduled')) {
    const n = Number(details.instalments);
    const per = Number(details.instalmentHalalas);
    await notify({
      userIds: [String(user._id)],
      type: 'request.instalments_rescheduled',
      bodyAr: `سلفتك ${request.number}: القسط المطلوب يتجاوز الحد المسموح من الأجر، فقُسِّم المبلغ إلى ${n} أقساط بقيمة ${(per / 100).toLocaleString('ar-SA-u-nu-latn', { minimumFractionDigits: 2 })} ريال للقسط (طلبت ${details.requestedInstalments} ${Number(details.requestedInstalments) === 1 ? 'قسطاً' : 'أقساط'}). إن أردت قسطاً أعلى فقدّم الطلب من جديد مع الإقرار الخطي`,
      link: `/me/requests/${request._id}`,
    });
  }
  return (await HrRequest.findById(request._id))!;
}

/**
 * The workflow's twin transitions, one of which the request's route allows [HR §3.5; DECISIONS §5, §21 Q16]: the
 * submission goes through the direct manager or straight to HR (`viaManager` and a manager on file), the manager's
 * approval is final or goes on to HR (`finalApprover: 'manager'`), HR's approval is final or goes on to the final
 * approver (`'hr_then_finance'`). The one place the route picks a transition (QA FLW-21).
 */
const ROUTE_PAIRS = {
  submit: ['submit_to_manager', 'submit_to_hr'],
  manager: ['manager_approve', 'manager_final_approve'],
  hr: ['hr_approve', 'hr_forward_final'],
} as const;
type RouteStep = keyof typeof ROUTE_PAIRS;
type Routed = {
  route?: { viaManager?: boolean | null; finalApprover?: string | null } | null;
  directManagerUserId?: unknown;
};

/** The transition the request's route allows for a step. */
function routedTransition(request: Routed, step: RouteStep): string {
  const finalApprover = request.route?.finalApprover;
  if (step === 'submit')
    return request.route?.viaManager && request.directManagerUserId ? 'submit_to_manager' : 'submit_to_hr';
  if (step === 'manager') return finalApprover === 'manager' ? 'manager_final_approve' : 'manager_approve';
  return finalApprover === 'hr_then_finance' ? 'hr_forward_final' : 'hr_approve';
}
const routeStepOf = (code: string) =>
  (Object.keys(ROUTE_PAIRS) as RouteStep[]).find((s) => (ROUTE_PAIRS[s] as readonly string[]).includes(code));

/**
 * The workflow transition a code stands for. The screens' generic codes resolve by the request's state and route:
 * `resubmit` → the route's submission, `approve` / `reject` → the pending stage's decision (the route's approval),
 * `return` → HR's return. Any other code is the workflow's own; a code of a twin pair that the route does not take is
 * refused (403) — never applied, never remapped.
 */
function resolveTransition(request: Routed & { state: string }, code: string): string {
  if (code === 'resubmit') return routedTransition(request, 'submit');
  if (code === 'return') return 'hr_return';
  if (code === 'approve' || code === 'reject') {
    const approve = code === 'approve';
    if (request.state === 'awaiting_manager') return approve ? routedTransition(request, 'manager') : 'manager_reject';
    if (request.state === 'awaiting_hr') return approve ? routedTransition(request, 'hr') : 'hr_reject';
    if (request.state === 'awaiting_final') return approve ? 'final_approve' : 'final_reject';
    throw badRequest('لا يمكن البت في الطلب في حالته الحالية');
  }
  const step = routeStepOf(code);
  if (step && routedTransition(request, step) !== code)
    throw forbidden('مسار اعتماد هذا النوع من الطلبات لا يسمح بهذا الإجراء');
  return code;
}

export interface TransitionOpts {
  user: UserDoc;
  actor: Actor;
  relations: string[];
  reason?: string;
  details?: Record<string, unknown>;
  attachmentIds?: string[];
}

/**
 * Relations of a user to a request, fed to the workflow engine. The requester is only ever the
 * requester: role relations are dropped so nobody decides their own request at any stage
 * (security review A6, DECISIONS §13, FIN §12).
 */
export async function relationsFor(user: UserDoc, request: HrRequestDoc): Promise<string[]> {
  const uid = String(user._id);
  if (String(request.requesterUserId) === uid) return ['requester'];
  const rel = new Set<string>();
  if (request.directManagerUserId && String(request.directManagerUserId) === uid) rel.add('direct_manager');
  for (const r of user.roles.map((x) => x.role)) rel.add(r);
  if (request.state === 'awaiting_final') {
    const deciders = finalDeciderRoles(request);
    if (user.roles.some((x) => deciders.includes(x.role))) rel.add('approver');
  }
  return [...rel];
}

export async function transition(
  request: HrRequestDoc,
  code: string,
  opts: TransitionOpts,
): Promise<HrRequestDoc> {
  const def = await getWorkflow('hr_request');
  const employee = await Employee.findById(request.employeeId);
  if (!employee) throw notFound();
  // Requester edits on resubmission [HR §3.5 stage 3: "إعادته لاستكمال البيانات"].
  const edits: Record<string, unknown> = {};
  if (opts.details || opts.attachmentIds) {
    if (!opts.relations.includes('requester') || request.state !== 'needs_completion')
      throw forbidden('التعديل متاح لمقدّم الطلب عندما يكون الطلب بحاجة إلى استكمال');
    if (opts.details) edits.details = validateDetails(request.type as HrRequestType, opts.details);
    if (opts.attachmentIds) edits.attachmentIds = opts.attachmentIds;
  }
  // Defence in depth for the two rules the UI also applies (security review A6/A7).
  const isRequester = String(request.requesterUserId) === String(opts.user._id);
  if (isRequester && !REQUESTER_TRANSITIONS.has(code) && code !== 'resubmit')
    throw forbidden('لا يمكنك البت في طلبك (فصل المهام)');
  // The route picks the transition (HR §3.5 «تحويله للاعتماد النهائي حسب نوع الطلب»; DECISIONS §5): HR's approval of
  // an advance goes on to Finance with the same number; the manager's approval of overtime is final (§21 Q16).
  const effective = resolveTransition(request, code);
  if (FINAL_TRANSITIONS.has(effective) && !opts.relations.includes('approver'))
    throw forbidden('الاعتماد النهائي لهذا الطلب من صلاحية مدير المالية أو الإدارة التنفيذية فقط');
  // F2 [FIN §12; DECISIONS §29 Q3, Q14]: the final decision on a salary advance is a Finance step — it passes the
  // authority matrix (when it has rows) and the segregation rules of the Finance module, whichever page asked.
  if (FINAL_TRANSITIONS.has(effective) && request.type === 'advance' && request.route?.finalApprover === 'hr_then_finance')
    await assertFinanceStep(opts.user, { sourceType: 'hr_advance', sourceId: String(request._id), step: effective === 'final_approve' ? 'approve' : 'reject', amountHalalas: (request.details as { amountHalalas?: number } | undefined)?.amountHalalas ?? null, creatorUserIds: [request.requesterUserId] });
  const fromState = request.state;
  const now = new Date();
  const toFinance = request.route?.finalApprover === 'hr_then_finance';
  const isCertificate = request.type === 'salary_certificate' || request.type === 'experience_certificate';
  const actorRole = opts.relations.find((r) =>
    [
      'requester',
      'direct_manager',
      'hr_officer',
      'hr_manager',
      'finance_manager',
      'finance_staff',
      'executive',
    ].includes(r),
  );

  // One transaction (review B10): conditional record update → certificate → stage log → action log →
  // audit → outbox. A lost race (review B9) throws 409 before anything is written.
  let recomputeAfter: string[] = [];
  const { doc, to } = await withTransaction(async (session) => {
    if (opts.attachmentIds)
      await claimAttachments(opts.attachmentIds, 'hr_request', String(request._id), opts.user._id, session);
    let updated: HrRequestDoc | null = null;
    const result = await applyTransition({
      def,
      record: { ...request.toObject(), ...edits } as never,
      recordType: 'hr_request',
      transition: effective,
      actor: opts.actor,
      actorRelations: opts.relations,
      reason: opts.reason,
      departmentId: request.departmentId ? String(request.departmentId) : undefined,
      now,
      session,
      persist: async (fields) => {
        const set: Record<string, unknown> = { ...fields, ...edits };
        set.pendingWith = pendingFor(fields.state, request) ?? null;
        if (['approved', 'rejected', 'needs_completion'].includes(fields.state))
          set.decision = { by: opts.user._id, at: now, outcome: fields.state, reason: opts.reason };
        if (fields.state === 'awaiting_final' && toFinance)
          set.handoff = { department: 'finance', since: now, status: 'waiting' }; // FIN §11: same number, same attachments
        else if (fields.state === 'approved' && request.handoff?.department) set['handoff.status'] = 'done';
        updated = await HrRequest.findOneAndUpdate(
          { _id: request._id, state: fromState },
          { $set: set },
          { returnDocument: 'after', session },
        );
        return !!updated;
      },
    });
    const doc = updated! as HrRequestDoc;
    // H2: approved leave writes the ledger row; approved attendance requests write their punch / exception (HR_PLAN §5).
    if (result.to === 'approved') {
      if (doc.type === 'leave') {
        const range = await onLeaveApproved(doc as never, opts.actor, session);
        recomputeAfter = daysBetween(range.from, range.to, 120);
      } else if (ATTENDANCE_TYPES.has(doc.type) || doc.type === 'remote_work') {
        recomputeAfter = await applyApprovedRequest(doc as never, opts.actor, session, now);
      } else if (doc.type === 'advance') {
        await onAdvanceApproved(doc as never, session, now); // the instalment plan payroll deducts from (H3a, Q8)
      }
    }
    // Certificates are generated on approval [HR §3.5.4–3.5.5], only by the transition that won.
    if (result.to === 'approved' && isCertificate) {
      const cert = await issueCertificate(doc, employee, String(opts.user._id), session);
      doc.certificate = {
        number: cert.number,
        attachmentId: cert.attachmentId,
        issuedAt: now,
        issuedBy: opts.user._id,
      } as never;
      await HrRequest.updateOne({ _id: doc._id }, { $set: { certificate: doc.certificate } }, { session });
      await recordAudit(
        opts.actor,
        {
          action: 'create',
          resource: 'hr.certificates',
          resourceId: cert.number,
          meta: { requestId: String(doc._id), employeeId: String(employee._id) },
          sensitive: true,
        },
        session,
      );
    }
    await logAction(
      doc,
      effective,
      opts.actor,
      {
        fromState,
        toState: result.to,
        note: opts.reason,
        changes: opts.details ? { details: opts.details } : undefined,
        role: actorRole,
      },
      session,
    );
    await recordAudit(
      opts.actor,
      {
        action: 'transition',
        resource: 'hr.requests',
        resourceId: String(doc._id),
        before: { state: fromState },
        after: { state: result.to },
        meta: { transition: effective, reason: opts.reason },
      },
      session,
    );
    await publish(
      {
        type: `hr.request.${result.to}`,
        aggregateType: 'hr_request',
        aggregateId: String(doc._id),
        payload: { number: doc.number, type: doc.type, from: fromState },
        actorUserId: opts.actor.userId,
      },
      session,
    );
    if (result.to === 'awaiting_final' && toFinance) {
      await publish(
        {
          type: 'hr.request.handoff.finance',
          aggregateType: 'hr_request',
          aggregateId: String(doc._id),
          payload: {
            number: doc.number,
            amountHalalas: (doc.details as { amountHalalas?: number }).amountHalalas,
          },
          actorUserId: opts.actor.userId,
        },
        session,
      );
    }
    return { doc, to: result.to };
  });

  // The computed days read the committed punches / exceptions / ledger (HR §3.4 رابعاً).
  if (recomputeAfter.length) await recomputeDays(employee._id, recomputeAfter, now);

  // Notifications after commit [HR §3.5 stage 4, EP §15.8].
  if (to === 'approved' || to === 'rejected') {
    const label = HR_REQUEST_TYPE_AR[doc.type as HrRequestType];
    await notify({
      userIds: [String(doc.requesterUserId)],
      type: 'request.decided',
      bodyAr:
        to === 'approved'
          ? `تم اعتماد ${label} (${doc.number})`
          : `تم رفض ${label} (${doc.number}): ${opts.reason ?? ''}`,
      link: `/me/requests/${doc._id}`,
    });
  } else {
    await notifyPending(doc, employee);
  }
  return doc;
}

export async function availableActions(user: UserDoc, request: HrRequestDoc): Promise<string[]> {
  const def = await getWorkflow('hr_request');
  const rel = await relationsFor(user, request);
  const codes = availableTransitions(def, request.state, rel).map((t) => t.code);
  const out = new Set<string>();
  for (const c of codes) {
    if (c === 'submit_to_manager' || c === 'submit_to_hr') out.add('resubmit');
    else if (c.endsWith('_approve') || c === 'hr_forward_final') out.add('approve');
    else if (c.endsWith('_reject')) out.add('reject');
    else if (c === 'hr_return') out.add('return');
    else out.add(c);
  }
  // Same rule as transition(): the final step is for the 'approver' relation only.
  if (request.state === 'awaiting_final' && !rel.includes('approver')) {
    out.delete('approve');
    out.delete('reject');
  }
  return [...out];
}

/** Visibility: own requests, requests waiting for me as direct manager, or role scope (HR/Finance/executive see all). */
export async function visibilityFilter(user: UserDoc, authz: Authz): Promise<QueryFilter<unknown>> {
  if (authz.scope === 'all') return {};
  const own = [{ requesterUserId: user._id }, { directManagerUserId: user._id }];
  if (authz.scope === 'department') return { $or: [...own, { departmentId: { $in: authz.departmentIds } }] };
  if (authz.scope === 'team') {
    const { teamUserIdsOf } = await import('./service');
    return { $or: [...own, { requesterUserId: { $in: await teamUserIdsOf(String(user._id)) } }] };
  }
  return { $or: own };
}

export async function requestHistory(id: string) {
  const [actions, stages] = await Promise.all([
    HrRequestAction.find({ requestId: id }).sort({ at: 1 }).lean(),
    StageLog.find({ recordType: 'hr_request', recordId: id }).sort({ at: 1 }).lean(),
  ]);
  return { actions, stages };
}

/**
 * Why a request waiting for the direct manager moved to HR (QA FLW-24, owner 2026-12-24): the manager was removed from
 * the employee's file, or the new manager has no active account in the system. Written to the stage log and the action
 * log so the request's page says why HR is deciding it.
 */
const MOVED_TO_HR_REASON = {
  manager_removed: 'أُزيل المدير المباشر من ملف الموظف، فانتقل الطلب إلى الموارد البشرية لتبتّ فيه',
  manager_without_account: 'المدير المباشر الجديد ليس له حساب نشط في النظام، فانتقل الطلب إلى الموارد البشرية لتبتّ فيه',
} as const;

/**
 * A request «بانتظار موافقة المدير» whose direct manager is gone moves to «بانتظار الموارد البشرية», and HR decides it
 * from there along the type's route (HR final, or on to the final approver — `routedTransition`, FLW-21). The move is
 * the system's, caused by HR's change to the employee's file: record, stage log, action log, audit and outbox commit
 * together; a decision that got there first wins (conditional update). Returns false when nothing moved.
 */
async function moveToHr(
  r: HrRequestDoc,
  args: { fromManagerUserId?: string; toManagerUserId?: string; actor: Actor; reason: string },
  cause: keyof typeof MOVED_TO_HR_REASON,
): Promise<boolean> {
  const def = await getWorkflow('hr_request');
  const now = new Date();
  const sla = def.states.awaiting_hr?.slaBusinessDays;
  const dueAt = sla ? addBusinessDays(now, sla, await loadHolidaySet()) : null;
  const reason = MOVED_TO_HR_REASON[cause];
  const fromState = 'awaiting_manager';
  const change = { fromManagerUserId: args.fromManagerUserId, toManagerUserId: args.toManagerUserId ?? null };
  return withTransaction(async (session) => {
    const u = await HrRequest.updateOne(
      { _id: r._id, state: fromState, deletedAt: null },
      {
        $set: { state: 'awaiting_hr', stateEnteredAt: now, dueAt, pendingWith: 'hr' },
        $unset: { directManagerUserId: 1 },
        // The same flag a submission with no manager to wait for carries.
        $addToSet: { flags: 'no_direct_manager' },
      },
      { session },
    );
    if (u.modifiedCount !== 1) return false;
    await StageLog.create(
      [
        {
          recordType: 'hr_request',
          recordId: String(r._id),
          recordNumber: r.number,
          fromState,
          toState: 'awaiting_hr',
          transition: 'moved_to_hr',
          actorUserId: args.actor.userId,
          actorEmail: args.actor.email,
          actorRelations: ['system'],
          at: now,
          reason,
          durationMs: now.getTime() - new Date(r.stateEnteredAt).getTime(),
          overdue: !!r.dueAt && new Date(r.dueAt) < now,
          departmentId: r.departmentId ? String(r.departmentId) : undefined,
          meta: { cause, ...change, changeReason: args.reason },
        },
      ],
      { session },
    );
    await logAction(
      r,
      'moved_to_hr',
      args.actor,
      { fromState, toState: 'awaiting_hr', note: reason, changes: { cause, ...change } },
      session,
    );
    await recordAudit(
      args.actor,
      {
        action: 'transition',
        resource: 'hr.requests',
        resourceId: String(r._id),
        before: {
          state: fromState,
          directManagerUserId: r.directManagerUserId ? String(r.directManagerUserId) : null,
        },
        after: { state: 'awaiting_hr', directManagerUserId: null },
        meta: { transition: 'moved_to_hr', cause, reason, changeReason: args.reason },
      },
      session,
    );
    await publish(
      {
        type: 'hr.request.awaiting_hr',
        aggregateType: 'hr_request',
        aggregateId: String(r._id),
        payload: { number: r.number, type: r.type, from: fromState, cause },
        actorUserId: args.actor.userId,
      },
      session,
    );
    return true;
  });
}

/**
 * When the direct manager changes, open requests follow the new manager (DECISIONS §11.4). A request waiting for the
 * manager moves to the new one when they have an active account; when the manager was removed or has no active account
 * nobody could decide it, so it moves to HR (QA FLW-24) and HR is notified. A request a decision moved on first just
 * follows the manager like any other open request. Returns the count moved to the new manager.
 */
async function reassignPending(args: {
  employee: EmployeeDoc;
  fromManagerUserId?: string;
  toManagerUserId?: string;
  actor: Actor;
  reason: string;
}): Promise<number> {
  const open = await HrRequest.find({ employeeId: args.employee._id, closedAt: null, deletedAt: null });
  if (!open.length) return 0;
  // Only a manager who can sign in and decide is a manager the request can wait for (the submission's rule too).
  const target = await activeManagerUserIdOf(args.employee);
  const cause = args.employee.directManagerId ? 'manager_without_account' : 'manager_removed';
  let moved = 0;
  for (const loaded of open) {
    let r = loaded;
    if (r.state === 'awaiting_manager' && !target) {
      if (await moveToHr(r, args, cause)) {
        const doc = await HrRequest.findById(r._id);
        if (doc) await notifyPending(doc, args.employee);
        continue;
      }
      // A decision got there first: the request, as it now is, follows the manager like any other open one.
      const fresh = await HrRequest.findOne({ _id: r._id, closedAt: null, deletedAt: null });
      if (!fresh) continue;
      r = fresh;
    }
    const wasPending = r.state === 'awaiting_manager' && !!target;
    // Request, stage log and action log move together (review G9).
    await withTransaction(async (session) => {
      r.directManagerUserId = (target ?? undefined) as never;
      await r.save({ session });
      if (!wasPending) return;
      await StageLog.create(
        [
          {
            recordType: 'hr_request',
            recordId: String(r._id),
            recordNumber: r.number,
            fromState: r.state,
            toState: r.state,
            transition: 'reassigned_manager',
            actorUserId: args.actor.userId,
            actorEmail: args.actor.email,
            reason: args.reason,
            departmentId: r.departmentId ? String(r.departmentId) : undefined,
            meta: { fromManagerUserId: args.fromManagerUserId, toManagerUserId: args.toManagerUserId },
          },
        ],
        { session },
      );
      await logAction(
        r,
        'reassigned_manager',
        args.actor,
        {
          fromState: r.state,
          toState: r.state,
          note: args.reason,
          changes: { fromManagerUserId: args.fromManagerUserId, toManagerUserId: args.toManagerUserId },
        },
        session,
      );
    });
    if (wasPending) moved++;
  }
  return moved;
}

let registered = false;
export function registerRequestHandlers(): void {
  if (registered) return;
  registered = true;
  registerManagerChangeHandler(reassignPending);
}

/** Overdue stage reminders to whoever must act [HR §3.5 SLA per DECISIONS §5]. Once per stage. */
export async function runRequestOverdueReminders(now = new Date()): Promise<number> {
  const overdue = await HrRequest.find({
    closedAt: null,
    deletedAt: null,
    dueAt: { $ne: null, $lt: now },
    $or: [{ overdueNotifiedAt: null }, { $expr: { $lt: ['$overdueNotifiedAt', '$stateEnteredAt'] } }],
  });
  let sent = 0;
  for (const r of overdue) {
    const employee = await Employee.findById(r.employeeId).select('fullNameAr').lean();
    const label = `${HR_REQUEST_TYPE_AR[r.type as HrRequestType]} ${r.number} — ${employee?.fullNameAr ?? ''} تجاوز مهلة المرحلة`;
    let ids: string[] = [];
    if (r.pendingWith === 'manager' && r.directManagerUserId) ids = [String(r.directManagerUserId)];
    else if (r.pendingWith === 'hr') ids = await hrUserIds();
    else if (r.pendingWith === 'finance') ids = await financeUserIds();
    if (ids.length) {
      await notify({
        userIds: ids,
        type: 'task.overdue',
        titleAr: 'طلب متأخر عن مهلته',
        bodyAr: label,
        link: `/hr/requests/${r._id}`,
      });
      sent++;
    }
    r.overdueNotifiedAt = now;
    await r.save();
  }
  return sent;
}

export { HR_ROLES };

/**
 * «المرحلة الرابعة: إغلاق الطلب … أرشفة الطلب إلكترونياً» [HR §3.5]: a decided request (معتمد / مرفوض) is closed by the
 * system after `hr.requestAutoCloseBusinessDays` business days, through the workflow's `close` transition, so the
 * stage log and the action log record the archive step. HR may still close by hand before that. Daily job.
 */
export async function runRequestAutoClose(now = new Date()): Promise<number> {
  const days = (await getSetting('hr.requestAutoCloseBusinessDays')) ?? 5;
  const { loadHolidaySet, addBusinessDays } = await import('../../core/dates/businessDays');
  const holidays = await loadHolidaySet();
  // A decision already stamps `closedAt` (the request is done); the archive step is the move to «مغلق».
  const candidates = await HrRequest.find({ deletedAt: null, state: { $in: ['approved', 'rejected'] } });
  let closed = 0;
  for (const r of candidates) {
    const decidedAt = r.decision?.at ?? r.stateEnteredAt;
    if (addBusinessDays(decidedAt, days, holidays) > now) continue;
    const def = await getWorkflow('hr_request');
    if (!def.transitions.some((x) => x.code === 'close' && x.from.includes(r.state))) continue;
    const fromState = r.state;
    await withTransaction(async (session) => {
      await applyTransition({
        def,
        record: r.toObject() as never,
        recordType: 'hr_request',
        transition: 'close',
        actor: SYSTEM_ACTOR,
        actorRelations: ['system'],
        reason: 'أُغلق وأُرشف تلقائياً بعد انتهاء مهلة الإغلاق',
        departmentId: r.departmentId ? String(r.departmentId) : undefined,
        now,
        session,
        persist: async (fields) => {
          const u = await HrRequest.updateOne(
            { _id: r._id, state: fromState },
            { $set: { ...fields, closedAt: r.closedAt ?? now, pendingWith: null } },
            { session },
          );
          return u.modifiedCount === 1;
        },
      });
      await HrRequestAction.create(
        [
          {
            requestId: r._id,
            action: 'close',
            fromState,
            toState: 'closed',
            actorRole: 'system',
            note: 'أرشفة تلقائية',
            at: now,
          },
        ],
        { session },
      );
      await recordAudit(
        SYSTEM_ACTOR,
        { action: 'update', resource: 'hr.requests', resourceId: String(r._id), before: { state: fromState }, after: { state: 'closed' } },
        session,
      );
      closed++;
    });
  }
  return closed;
}
