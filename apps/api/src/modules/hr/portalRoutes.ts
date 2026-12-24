import { Router } from 'express';
import type { z } from 'zod';
import {
  bankChangeRequestSchema,
  decideChangeRequestSchema,
  secondmentReportSchema,
  updateMyContactSchema,
  updateMyPhotoSchema,
  type UpdateMyContactInput,
} from '@eayni/shared';
import { asyncHandler } from '../../core/http/async';
import { validate } from '../../core/http/validate';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { badRequest, conflict, notFound } from '../../core/http/errors';
import { requireAuth } from '../../core/auth/middleware';
import { authorize } from '../../core/rbac/authorize';
import { recordAudit } from '../../core/audit/service';
import { nextNumber } from '../../core/numbering/service';
import { notify } from '../../core/notifications/service';
import { Attachment } from '../../core/files/model';
import { claimAttachments } from '../../core/files/service';
import { effectivePermission } from '../../core/rbac/service';
import { Task } from '../../core/tasks/model';
import { riyadhDate } from '../../core/dates/businessDays';
import { assignsOrganizationWide, summarizeWorkload } from '../../core/tasks/service';
import { openTicketCounts } from '../tickets/service';
import { custodiesHeldBy } from '../finance/reads';
import { HrRequest } from './requests.model';
import { OPEN_TASK_STATUSES, type RoleAssignment } from '@eayni/shared';
import { isPresent, withTransaction } from '../../db';
import { decrypt, encrypt } from '../../core/auth/crypto';
import { Branch, Department, Position, Site, Unit } from '../../core/org/model';
import { Contract, Custody, Employee } from './model';
import { ProfileChangeRequest } from './profileChanges.model';
import { ON_DUTY_STATUSES, employeeOfUser, hrUserIds, serializeEmployee, updateEmployee } from './service';
import type { Types } from 'mongoose';

export const portalRouter = Router();

async function myEmployee(req: AuthedRequest) {
  const e = await employeeOfUser(String(req.auth.user._id));
  if (!e) throw notFound('لا يوجد ملف موظف مرتبط بحسابك');
  return e;
}

/** Own file with display labels for the portal profile [EP §5–8]. */
portalRouter.get(
  '/me',
  requireAuth(),
  asyncHandler(async (req: AuthedRequest, res) => {
    const e = await myEmployee(req);
    const [dept, unit, pos, branch, site, manager, contract, pendingChanges] = await Promise.all([
      Department.findById(e.departmentId).select('nameAr').lean(),
      e.unitId ? Unit.findById(e.unitId).select('nameAr').lean() : null,
      e.positionId ? Position.findById(e.positionId).select('titleAr grade descriptionAr').lean() : null,
      e.branchId ? Branch.findById(e.branchId).select('nameAr city').lean() : null,
      e.siteId ? Site.findById(e.siteId).select('nameAr').lean() : null,
      e.directManagerId
        ? Employee.findById(e.directManagerId).select('fullNameAr userId workEmail').lean()
        : null,
      Contract.findOne({ employeeId: e._id, status: { $in: ['active', 'renewing'] } })
        .sort({ version: -1 })
        .lean(),
      ProfileChangeRequest.find({ employeeId: e._id, state: 'pending' }).lean(),
    ]);
    const data = serializeEmployee(e, { self: true, hidden: new Set() });
    const probation = contract?.probationEndDate
      ? { endDate: contract.probationEndDate, inProbation: contract.probationEndDate > new Date() }
      : null;
    res.json({
      ...data,
      labels: {
        department: dept?.nameAr,
        unit: unit?.nameAr,
        position: pos?.titleAr,
        jobDescription: pos?.descriptionAr,
        branch: branch?.nameAr,
        site: site?.nameAr,
        directManager: manager?.fullNameAr,
        directManagerUserId: manager?.userId,
      },
      currentContract: contract ? { ...contract, probation } : null,
      pendingChanges: pendingChanges.map((c) => ({
        _id: c._id,
        number: c.number,
        type: c.type,
        state: c.state,
        createdAt: c.createdAt,
      })),
    });
  }),
);

/** Contact info and national address save directly, logged, HR notified (DECISIONS §10) [EP §5.4, §5.5]. */
portalRouter.patch(
  '/me/contact',
  requireAuth(),
  validate(updateMyContactSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const e = await myEmployee(req);
    const body = req.body as UpdateMyContactInput;
    const updated = await updateEmployee(String(e._id), body, actorFrom(req), false);
    const hr = await hrUserIds();
    if (hr.length)
      await notify({
        userIds: hr,
        type: 'employee.data_updated',
        bodyAr: `${e.fullNameAr} حدّث بيانات التواصل: ${Object.keys(body).join('، ')}`,
        link: `/hr/employees/${e._id}`,
      });
    res.json(serializeEmployee(updated, { self: true, hidden: new Set() }));
  }),
);

/** Profile photo [EP §5.1]. */
portalRouter.post(
  '/me/photo',
  requireAuth(),
  validate(updateMyPhotoSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const e = await myEmployee(req);
    const { attachmentId } = req.body as z.infer<typeof updateMyPhotoSchema>;
    const att = await Attachment.findOne({
      _id: attachmentId,
      uploadedBy: req.auth.user._id,
      status: 'uploaded',
      deletedAt: null,
    });
    if (!att || !att.mimeType.startsWith('image/')) throw badRequest('الصورة غير صالحة');
    const before = e.photoAttachmentId;
    await claimAttachments([att._id], 'employee', String(e._id), req.auth.user._id);
    e.photoAttachmentId = att._id;
    await e.save();
    await recordAudit(actorFrom(req), {
      action: 'update',
      resource: 'hr.employees',
      resourceId: String(e._id),
      before: { photoAttachmentId: before },
      after: { photoAttachmentId: att._id },
    });
    res.json({ photoAttachmentId: att._id });
  }),
);

/** Bank account change request → Finance approval with proof [EP §8.1, DECISIONS §10]. */
portalRouter.post(
  '/me/bank-change',
  requireAuth(),
  authorize('hr.profile_changes', 'create'),
  validate(bankChangeRequestSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const e = await myEmployee(req);
    const body = req.body as z.infer<typeof bankChangeRequestSchema>;
    const proof = await Attachment.findOne({
      _id: body.proofAttachmentId,
      uploadedBy: req.auth.user._id,
      status: 'uploaded',
      deletedAt: null,
    });
    if (!proof) throw badRequest('مستند إثبات الحساب مطلوب');
    // One pending request per employee and type is enforced by a unique partial index (review G6).
    const pcr = await ProfileChangeRequest.create({
      number: await nextNumber('profileChange'),
      employeeId: e._id,
      userId: req.auth.user._id,
      type: 'bank',
      payload: {
        bankName: body.bankName,
        ibanEnc: encrypt(body.iban.toUpperCase()),
        ibanLast4: body.iban.slice(-4),
      },
      proofAttachmentId: proof._id,
      notes: body.notes,
    });
    await claimAttachments([proof._id], 'profile_change', String(pcr._id), req.auth.user._id);
    await recordAudit(actorFrom(req), {
      action: 'create',
      resource: 'hr.profile_changes',
      resourceId: String(pcr._id),
      after: { number: pcr.number, type: 'bank' },
      sensitive: true,
    });
    const { User } = await import('../../core/auth/model');
    const finance = await User.find({
      'roles.role': { $in: ['finance_staff', 'finance_manager'] },
      status: 'active',
    })
      .select('_id')
      .lean();
    await notify({
      userIds: finance.map((u) => String(u._id)),
      type: 'generic',
      titleAr: 'طلب تغيير حساب بنكي بانتظار اعتمادكم',
      bodyAr: `${e.fullNameAr} — ${pcr.number}`,
      link: '/hr/profile-changes',
    });
    res.status(201).json({ _id: pcr._id, number: pcr.number, state: pcr.state, createdAt: pcr.createdAt });
  }),
);

portalRouter.get(
  '/me/change-requests',
  requireAuth(),
  asyncHandler(async (req: AuthedRequest, res) => {
    const e = await myEmployee(req);
    const items = await ProfileChangeRequest.find({ employeeId: e._id }).sort({ createdAt: -1 }).lean();
    res.json({
      items: items.map((c) => ({
        _id: c._id,
        number: c.number,
        type: c.type,
        state: c.state,
        bankName: c.payload?.bankName,
        ibanLast4: c.payload?.ibanLast4,
        decidedAt: c.decidedAt,
        decisionReason: c.decisionReason,
        createdAt: c.createdAt,
      })),
    });
  }),
);

portalRouter.post(
  '/me/change-requests/:id/cancel',
  requireAuth(),
  asyncHandler(async (req: AuthedRequest, res) => {
    const e = await myEmployee(req);
    // Conditional from pending (review G6): a request Finance already decided cannot be cancelled.
    const pcr = await ProfileChangeRequest.findOneAndUpdate(
      { _id: req.params.id, employeeId: e._id, state: 'pending' },
      { $set: { state: 'cancelled', decidedAt: new Date() } },
      { returnDocument: 'after' },
    );
    if (!pcr) throw conflict('الطلب غير موجود أو تم البت فيه');
    await recordAudit(actorFrom(req), {
      action: 'update',
      resource: 'hr.profile_changes',
      resourceId: String(pcr._id),
      before: { state: 'pending' },
      after: { state: 'cancelled' },
    });
    res.json({ ok: true });
  }),
);

/** Secondment report upload → direct manager notified [EP §5.3, EP §15.14]. */
portalRouter.post(
  '/me/secondment-report',
  requireAuth(),
  validate(secondmentReportSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const e = await myEmployee(req);
    // Allowed during and after the secondment [EP §5.3: the report follows the mission]; a new upload replaces the old one.
    if (!e.secondment?.destination) throw badRequest('لا يوجد انتداب مسجّل في ملفك');
    const body = req.body as z.infer<typeof secondmentReportSchema>;
    await claimAttachments([body.attachmentId], 'employee', String(e._id), req.auth.user._id);
    e.secondment.reportAttachmentId = body.attachmentId as never;
    e.secondment.reportedAt = new Date();
    e.secondment.reportNotes = body.notes;
    await e.save();
    const { EmployeeEvent } = await import('./model');
    await EmployeeEvent.create({
      employeeId: e._id,
      type: 'secondment_report',
      to: { attachmentId: body.attachmentId, notes: body.notes },
      actorUserId: String(req.auth.user._id),
      actorEmail: req.auth.user.email,
    });
    const manager = e.directManagerId
      ? await Employee.findById(e.directManagerId).select('userId').lean()
      : null;
    if (manager?.userId)
      await notify({
        userIds: [String(manager.userId)],
        type: 'generic',
        titleAr: 'تم رفع تقرير انتداب',
        bodyAr: `${e.fullNameAr} رفع تقرير الانتداب إلى ${e.secondment.destination}`,
        link: '/manager/team', // the direct manager's team page (review C18)
      });
    res.json({ ok: true });
  }),
);

/**
 * «العهدة» in the employee's own profile [HR §3.3; FIN §3; DECISIONS §40 Q14]: the HR custody register (IT devices
 * included — DECISIONS §11.8, §32 Q14), then the Finance custodies the employee holds, read through Finance's read
 * function. Own file only, read-only; the same grant as `GET /hr/employees/:id/custody` at scope `own`.
 */
portalRouter.get(
  '/me/custody',
  requireAuth(),
  authorize('hr.custody', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const e = await myEmployee(req);
    const [items, finance] = await Promise.all([
      Custody.find({ employeeId: e._id })
        .select('itemName assetTag serialNumber issuedAt returnedAt condition notes')
        .sort({ returnedAt: 1, issuedAt: -1 })
        .lean(),
      custodiesHeldBy(e._id),
    ]);
    res.json({ items, finance });
  }),
);

// ---------- «تقارير الانتداب» [EP §5.3, §14; DECISIONS §40 Q19] (EP5) ----------
interface SecondmentFields {
  destination?: string | null;
  startDate?: Date | null;
  endDate?: Date | null;
  reportAttachmentId?: unknown;
  reportedAt?: Date | null;
  reportNotes?: string | null;
  remindersSent?: number[];
}
/**
 * One secondment as «مهامي» and the team dashboard show it: its report state — «رُفع التقرير», «التقرير مستحق» once the
 * mission ended (the Riyadh day after its end), «جارٍ» before — and, for the current one, the reminder stages sent.
 */
function secondmentView(s: SecondmentFields, now: Date, current: boolean) {
  const ended = !!s.endDate && riyadhDate(new Date(s.endDate)) < riyadhDate(now);
  return {
    current,
    destination: s.destination ?? '',
    startDate: s.startDate ?? null,
    endDate: s.endDate ?? null,
    reportAttachmentId: s.reportAttachmentId ? String(s.reportAttachmentId) : null,
    reportedAt: s.reportedAt ?? null,
    reportNotes: s.reportNotes ?? '',
    reportState: s.reportedAt ? ('reported' as const) : ended ? ('due' as const) : ('running' as const),
    remindersSent: current ? (s.remindersSent ?? []) : [],
  };
}
function secondmentsOf(e: { secondment?: SecondmentFields | null; secondmentHistory?: SecondmentFields[] | null }, now: Date) {
  return [
    ...(e.secondment?.destination ? [secondmentView(e.secondment, now, true)] : []),
    ...[...(e.secondmentHistory ?? [])].reverse().map((s) => secondmentView(s, now, false)),
  ];
}

/** «مهامي» › «تقارير الانتداب»: the caller's current and past secondments; the upload stays `POST /me/secondment-report`. */
portalRouter.get(
  '/me/secondments',
  requireAuth(),
  asyncHandler(async (req: AuthedRequest, res) => {
    const e = await Employee.findOne({ userId: req.auth.user._id, deletedAt: null })
      .select('secondment secondmentHistory')
      .lean();
    res.json({ items: e ? secondmentsOf(e, new Date()) : [], canUpload: !!e?.secondment?.destination });
  }),
);

/**
 * «لوحة تحكم الفريق» › «تقارير الانتداب»: the team's secondments — the population of `GET /hr/team` (direct reports;
 * a department manager's department) — each with its report state and the reminders sent. Of an employee's files the
 * direct manager opens only the photo and the secondment report (DECISIONS §19); nothing else is returned here.
 */
portalRouter.get(
  '/team/secondments',
  requireAuth(),
  asyncHandler(async (req: AuthedRequest, res) => {
    const user = req.auth.user;
    const me = await Employee.findOne({ userId: user._id, deletedAt: null }).select('_id').lean();
    const eff = await effectivePermission(
      user.roles as RoleAssignment[],
      user.departmentId ? String(user.departmentId) : undefined,
      'hr.employees',
      'view',
      String(user._id),
    );
    const or: Record<string, unknown>[] = [];
    if (me) or.push({ directManagerId: me._id });
    if (eff?.scope === 'department' && eff.departmentIds.length)
      or.push({ departmentId: { $in: eff.departmentIds } });
    if (!or.length) return res.json({ items: [] });
    const docs = await Employee.find({
      $or: or,
      deletedAt: null,
      _id: { $ne: me?._id },
      $and: [{ $or: [{ 'secondment.destination': { $nin: [null, ''] } }, { 'secondmentHistory.0': { $exists: true } }] }],
    })
      .select('fullNameAr employeeNumber departmentId status secondment secondmentHistory')
      .sort({ fullNameAr: 1 })
      .lean();
    const now = new Date();
    res.json({
      items: docs.map((d) => ({
        employeeId: String(d._id),
        fullNameAr: d.fullNameAr,
        employeeNumber: d.employeeNumber,
        departmentId: d.departmentId ? String(d.departmentId) : null,
        status: d.status,
        secondments: secondmentsOf(d, now),
      })),
    });
  }),
);

/**
 * The population of «فريقي» [HR §6.2, EP §16]: direct reports (org chart) plus, for a department manager, everyone in
 * the departments they manage — never the caller. `null` when the caller has nobody.
 */
async function teamPopulation(req: AuthedRequest) {
  const user = req.auth.user;
  const me = await Employee.findOne({ userId: user._id, deletedAt: null }).select('_id').lean();
  const eff = await effectivePermission(
    user.roles as RoleAssignment[],
    user.departmentId ? String(user.departmentId) : undefined,
    'hr.employees',
    'view',
    String(user._id),
  );
  const or: Record<string, unknown>[] = [];
  if (me) or.push({ directManagerId: me._id });
  if (eff?.scope === 'department' && eff.departmentIds.length)
    or.push({ departmentId: { $in: eff.departmentIds } });
  return { me, scope: eff?.scope ?? 'own', filter: or.length ? { $or: or, deletedAt: null, _id: { $ne: me?._id } } : null };
}

const TEAM_FIELDS =
  'fullNameAr employeeNumber positionId departmentId directManagerId status secondment workEmail mobile userId';
type TeamDoc = {
  _id: Types.ObjectId;
  userId?: Types.ObjectId | null;
  fullNameAr: string;
  employeeNumber: string;
  positionId?: unknown;
  departmentId?: unknown;
  directManagerId?: unknown;
  status: string;
  workEmail?: string | null;
  mobile?: string | null;
  secondment?: {
    destination?: string | null;
    startDate?: Date | null;
    endDate?: Date | null;
    reportedAt?: Date | null;
    reportAttachmentId?: unknown;
  } | null;
};

/**
 * One row per person: open / late tasks and, until when, a leave or a secondment (follow-up 3). `personal` adds what only
 * «فريقي» shows — the work email, the mobile, the pending requests, the open tickets and the secondment's details; the
 * assignee list of a board that assigns across the organisation never carries them [DECISIONS §35 BD-r (a); §34 b].
 */
async function teamRows(reports: TeamDoc[], meId: unknown, personal: boolean) {
  const userIds = reports.map((r) => r.userId).filter(isPresent);
  const now = new Date();
  const [taskDocs, requestDocs] = await Promise.all([
    Task.find({ assigneeId: { $in: userIds }, deletedAt: null, status: { $in: [...OPEN_TASK_STATUSES] } })
      .select('assigneeId status dueAt')
      .lean(),
    personal
      ? HrRequest.find({ requesterUserId: { $in: userIds }, deletedAt: null, closedAt: null })
          .select('requesterUserId')
          .lean()
      : [],
  ]);
  // Away until (follow-up 3): secondment end, or the end of the latest approved leave that is still running.
  const onLeave = reports.filter((r) => r.status === 'on_leave').map((r) => r.userId).filter(isPresent);
  const leaves = onLeave.length
    ? await HrRequest.find({
        requesterUserId: { $in: onLeave },
        type: 'leave',
        state: { $in: ['approved', 'closed'] },
        deletedAt: null,
        'details.endDate': { $gte: new Date(now.getTime() - 2 * 86_400_000) },
      })
        .select('requesterUserId details')
        .lean()
    : [];
  // details.endDate is stored as a Date; compare Riyadh calendar dates (review G10).
  const todayStr = riyadhDate(now);
  const leaveUntil = new Map<string, string>();
  for (const l of leaves) {
    const raw = (l.details as { endDate?: Date | string }).endDate;
    if (!raw) continue;
    const end = raw instanceof Date ? riyadhDate(raw) : String(raw).slice(0, 10);
    if (end < todayStr) continue;
    const k = String(l.requesterUserId);
    if (!leaveUntil.get(k) || leaveUntil.get(k)! < end) leaveUntil.set(k, end);
  }
  const tasksBy = new Map(summarizeWorkload(taskDocs, now).items.map((r) => [r.userId, r]));
  const ticketsBy = personal ? await openTicketCounts(userIds) : new Map<string, number>();
  const reqBy = new Map<string, number>();
  for (const r of requestDocs)
    reqBy.set(String(r.requesterUserId), (reqBy.get(String(r.requesterUserId)) ?? 0) + 1);
  return reports.map((r) => ({
    _id: r._id,
    userId: r.userId,
    fullNameAr: r.fullNameAr,
    employeeNumber: r.employeeNumber,
    positionId: r.positionId,
    departmentId: r.departmentId,
    directReport: !!meId && String(r.directManagerId) === String(meId),
    status: r.status,
    awayKind: r.status === 'seconded' ? 'seconded' : r.status === 'on_leave' ? 'on_leave' : null,
    awayUntil:
      r.status === 'seconded'
        ? (r.secondment?.endDate ?? null)
        : r.status === 'on_leave'
          ? (leaveUntil.get(String(r.userId)) ?? null)
          : null,
    openTasks: tasksBy.get(String(r.userId))?.open ?? 0,
    lateTasks: tasksBy.get(String(r.userId))?.late ?? 0,
    ...(personal
      ? {
          workEmail: r.workEmail,
          mobile: r.mobile,
          pendingRequests: reqBy.get(String(r.userId)) ?? 0,
          openTickets: ticketsBy.get(String(r.userId)) ?? 0,
          secondment: r.secondment?.destination
            ? {
                destination: r.secondment.destination,
                startDate: r.secondment.startDate,
                endDate: r.secondment.endDate,
                reportedAt: r.secondment.reportedAt,
                reportAttachmentId: r.secondment.reportAttachmentId,
              }
            : null,
        }
      : {}),
  }));
}

/**
 * "فريقي" [HR §6.2, EP §16]: direct reports (org chart) plus, for a department manager, everyone in the
 * departments they manage — with open / late tasks and pending requests per person.
 */
portalRouter.get(
  '/team',
  requireAuth(),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { me, scope, filter } = await teamPopulation(req);
    if (!filter) return res.json({ items: [], scope });
    const reports = await Employee.find(filter).select(TEAM_FIELDS).sort({ fullNameAr: 1 }).lean<TeamDoc[]>();
    res.json({ scope, items: await teamRows(reports, me?._id, true) });
  }),
);

/**
 * The people of «لوحة مهام القسم» — its «الموظف» filter and the assignee lists of «إسناد مهمة» and «إعادة الإسناد»
 * [EP §16; DECISIONS §35 BD-r (a)]. For a member of Business Development or Governance and Oversight who may assign
 * tasks (the core's `assignsOrganizationWide`), every active employee of the organisation (`scope: 'organization'`), by
 * name, number, job and department with the open and late counts, nothing personal; for anyone else the population of
 * «فريقي», as before. The API decides the assignment itself (`assertAssignable`).
 */
portalRouter.get(
  '/team/assignees',
  requireAuth(),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (await assignsOrganizationWide(req)) {
      const me = await Employee.findOne({ userId: req.auth.user._id, deletedAt: null }).select('_id').lean();
      const everyone = await Employee.find({
        deletedAt: null,
        status: { $in: [...ON_DUTY_STATUSES] },
        userId: { $ne: null },
        ...(me ? { _id: { $ne: me._id } } : {}),
      })
        .select(TEAM_FIELDS)
        .sort({ fullNameAr: 1 })
        .lean<TeamDoc[]>();
      return res.json({ scope: 'organization', items: await teamRows(everyone, me?._id, false) });
    }
    const { me, scope, filter } = await teamPopulation(req);
    if (!filter) return res.json({ items: [], scope });
    const reports = await Employee.find(filter).select(TEAM_FIELDS).sort({ fullNameAr: 1 }).lean<TeamDoc[]>();
    res.json({ scope, items: await teamRows(reports, me?._id, false) });
  }),
);

// ---------- approvals queue (Finance decides bank changes; HR sees the queue) ----------
export const profileChangesRouter = Router();

profileChangesRouter.get(
  '/',
  requireAuth(),
  authorize('hr.profile_changes', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const state = typeof req.query.state === 'string' ? req.query.state : 'pending';
    const filter: Record<string, unknown> = state === 'all' ? {} : { state };
    if (req.authz!.scope === 'own') filter.userId = req.auth.user._id;
    const items = await ProfileChangeRequest.find(filter).sort({ createdAt: -1 }).limit(200).lean();
    const employees = await Employee.find({ _id: { $in: items.map((i) => i.employeeId) } })
      .select('fullNameAr employeeNumber departmentId')
      .lean();
    const byId = new Map(employees.map((e) => [String(e._id), e]));
    res.json({
      items: items.map((c) => ({
        _id: c._id,
        number: c.number,
        type: c.type,
        state: c.state,
        employee: byId.get(String(c.employeeId)),
        bankName: c.payload?.bankName,
        ibanLast4: c.payload?.ibanLast4,
        proofAttachmentId: c.proofAttachmentId,
        notes: c.notes,
        createdAt: c.createdAt,
        decidedAt: c.decidedAt,
        decisionReason: c.decisionReason,
      })),
    });
  }),
);

async function decide(req: AuthedRequest, approve: boolean) {
  const existing = await ProfileChangeRequest.findById(req.params.id).lean();
  if (!existing) throw notFound('الطلب غير موجود');
  if (String(existing.userId) === String(req.auth.user._id))
    throw badRequest('لا يمكنك اعتماد طلبك (فصل المهام)');
  const { reason } = req.body as z.infer<typeof decideChangeRequestSchema>;
  if (!approve && !reason?.trim()) throw badRequest('سبب الرفض مطلوب');
  const employee = await Employee.findById(existing.employeeId);
  if (!employee) throw notFound();
  // One transaction with a conditional update on the pending state (review B9/B10): the second
  // decider of a race gets 409 and the bank account is written once.
  const pcr = await withTransaction(async (session) => {
    const won = await ProfileChangeRequest.findOneAndUpdate(
      { _id: existing._id, state: 'pending' },
      {
        $set: {
          state: approve ? 'approved' : 'rejected',
          decidedBy: req.auth.user._id,
          decidedAt: new Date(),
          decisionReason: reason,
        },
      },
      { returnDocument: 'after', session },
    );
    if (!won) throw conflict('تم البت في هذا الطلب من مستخدم آخر، حدّث الصفحة');
    if (approve && won.type === 'bank' && won.payload?.ibanEnc) {
      const before = { bankName: employee.bank?.bankName, ibanLast4: employee.bank?.ibanLast4 };
      const bank = {
        bankName: won.payload.bankName,
        ibanEnc: won.payload.ibanEnc,
        ibanLast4: won.payload.ibanLast4,
      };
      await Employee.updateOne({ _id: employee._id }, { $set: { bank } }, { session });
      await recordAudit(
        actorFrom(req),
        {
          action: 'approve',
          resource: 'hr.employees',
          resourceId: String(employee._id),
          before,
          after: { bankName: bank.bankName, ibanLast4: bank.ibanLast4 },
          sensitive: true,
          meta: { profileChange: won.number },
        },
        session,
      );
    }
    await recordAudit(
      actorFrom(req),
      {
        action: approve ? 'approve' : 'reject',
        resource: 'hr.profile_changes',
        resourceId: String(won._id),
        meta: { reason },
      },
      session,
    );
    return won;
  });
  await notify({
    userIds: [String(pcr.userId)],
    type: 'request.decided',
    bodyAr: approve
      ? `تم اعتماد تغيير الحساب البنكي (${pcr.number})`
      : `تم رفض تغيير الحساب البنكي (${pcr.number}): ${reason}`,
    link: '/me/profile',
  });
  return pcr;
}

profileChangesRouter.post(
  '/:id/approve',
  requireAuth(),
  authorize('hr.profile_changes', 'approve'),
  validate(decideChangeRequestSchema),
  asyncHandler(async (req: AuthedRequest, res) => res.json(await decide(req, true))),
);
profileChangesRouter.post(
  '/:id/reject',
  requireAuth(),
  authorize('hr.profile_changes', 'approve'),
  validate(decideChangeRequestSchema),
  asyncHandler(async (req: AuthedRequest, res) => res.json(await decide(req, false))),
);

/** Used by tests/admin to read a decrypted IBAN of an approved request (audited). */
export function decryptIban(enc?: string): string | undefined {
  return enc ? decrypt(enc) : undefined;
}
