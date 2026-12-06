import { Types } from 'mongoose';
import { IT_REQUEST_TYPE_AR, TICKET_TYPE_AR, itStatusOfTicket, type ItActionDescriptor, type ItActionField, type ItPriority } from '@eayni/shared';
import { badRequest, forbidden, notFound } from '../../core/http/errors';
import { actorFrom } from '../../core/http/context';
import { getWorkflow } from '../../core/workflow/engine';
import { getSetting } from '../../core/settings/service';
import { User } from '../../core/auth/model';
import { effectivePermission } from '../../core/rbac/service';
import type { RoleAssignment } from '@eayni/shared';
import type { ItSourceDetail, ItSourcePort, ItSourceRow } from '../it/ports';
import { Ticket, TicketAction } from './model';
import { assignByManager, availableActions, relationsFor, transition } from './service';

/**
 * The portal ticket addressed to «التقنية» is the IT request itself [IT §7.1; EP §9; DECISIONS §8, §16, §32 Q1] — no
 * second number, no second state. IT reads it as a row of its inbox and acts through the ticket's own transitions, so
 * «only the requester closes», the rating at close, the reminders and the reopen rule all stay the ticket's.
 */
const OID = /^[0-9a-f]{24}$/i;
const F = (key: string, kind: ItActionField['kind'], labelAr: string, required = false): ItActionField => ({ key, kind, labelAr, required });
const FIELDS: Record<string, ItActionField[]> = {
  assign: [F('assigneeId', 'user', 'الموظف المكلّف', true)],
  resolve: [F('resolution', 'textarea', 'ملخص الحل', true)],
};

async function typeLabels(): Promise<Map<string, string>> {
  const cfg = (await getSetting('tickets.departmentFields')) as Record<string, { fields?: { key: string; options?: { value: string; labelAr: string }[] }[] }>;
  const opts = cfg.it?.fields?.find((f) => f.key === 'itType')?.options ?? [];
  return new Map([...Object.entries(IT_REQUEST_TYPE_AR), ...opts.map((o) => [o.value, o.labelAr] as [string, string])]);
}
async function stateLabels(types: string[]): Promise<Map<string, Record<string, { labelAr: string }>>> {
  const out = new Map<string, Record<string, { labelAr: string }>>();
  for (const t of [...new Set(types)]) out.set(t, (await getWorkflow(t)).states as Record<string, { labelAr: string }>);
  return out;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function toRows(docs: any[]): Promise<ItSourceRow[]> {
  if (!docs.length) return [];
  const [types, states] = await Promise.all([typeLabels(), stateLabels(docs.map((d) => d.workflowType ?? 'ticket'))]);
  return docs.map((d) => {
    const itType = typeof d.fields?.itType === 'string' ? (d.fields.itType as string) : '';
    return {
      sourceType: 'ticket',
      sourceId: String(d._id),
      number: d.number,
      title: d.subject ?? '',
      typeCode: itType,
      typeAr: itType ? (types.get(itType) ?? itType) : '',
      requesterUserId: d.requesterUserId ? String(d.requesterUserId) : null,
      requesterName: d.requester?.fullNameAr ?? '',
      departmentId: d.requester?.departmentId ? String(d.requester.departmentId) : null,
      priority: (d.priority ?? null) as ItPriority | null,
      state: d.state,
      stateAr: states.get(d.workflowType ?? 'ticket')?.[d.state]?.labelAr ?? d.state,
      status: itStatusOfTicket(d.state),
      assigneeUserId: d.assigneeId ? String(d.assigneeId) : null,
      createdAt: d.createdAt,
      processingStartedAt: d.processingStartedAt ?? null,
      resolvedAt: d.resolvedAt ?? null,
      closedAt: d.closedAt ?? null,
      rating: typeof d.rating?.score === 'number' ? d.rating.score : null,
      autoClosed: !!d.autoClosed,
      sourceDueAt: null,
      sourceDueLabelAr: '',
      excludedUserIds: d.requesterUserId ? [String(d.requesterUserId)] : [],
      updatedAt: d.updatedAt,
    } satisfies ItSourceRow;
  });
}

async function load(id: string) {
  const t = OID.test(id) ? await Ticket.findOne({ _id: id, departmentCode: 'it', deletedAt: null }) : null;
  if (!t) throw notFound('الطلب غير موجود في وارد التقنية');
  return t;
}

export const ticketItPort: ItSourcePort = {
  sourceType: 'ticket',
  async rows({ ids, limit = 5000 }) {
    const f: Record<string, unknown> = { departmentCode: 'it', deletedAt: null };
    if (ids) f._id = { $in: ids.filter((i) => Types.ObjectId.isValid(i)) };
    return toRows(await Ticket.find(f).sort({ createdAt: -1 }).limit(limit).lean());
  },
  async detail(req, id): Promise<ItSourceDetail> {
    const t = await load(id);
    const [[row], def, codes, actions] = await Promise.all([
      toRows([t.toObject()]),
      getWorkflow(t.workflowType),
      availableActions(req.auth.user, t),
      TicketAction.find({ ticketId: t._id }).sort({ at: 1 }).lean(),
    ]);
    const users = new Map((await User.find({ _id: { $in: actions.map((a) => a.actorUserId).filter(Boolean) } }).select('displayNameAr').lean()).map((u) => [String(u._id), u.displayNameAr]));
    const label = (code: string) => def.transitions.find((x) => x.code === code)?.labelAr ?? code;
    const descriptors: ItActionDescriptor[] = codes.map((code) => ({
      code,
      labelAr: label(code),
      requireReason: !!def.transitions.find((x) => x.code === code)?.requireReason,
      fields: FIELDS[code] ?? [],
    }));
    const rating = t.rating?.score ? `${t.rating.score} من 5${t.rating.comment ? ` — ${t.rating.comment}` : ''}` : '';
    return {
      row,
      facts: [
        { labelAr: 'نوع التذكرة', value: TICKET_TYPE_AR[t.type as keyof typeof TICKET_TYPE_AR] ?? t.type },
        { labelAr: 'وصف المشكلة', value: t.body },
        { labelAr: 'ملخص الحل', value: t.resolution ?? '' },
        { labelAr: 'تقييم الخدمة', value: rating },
        { labelAr: 'طريقة الإغلاق', value: t.state === 'closed' ? (t.autoClosed ? 'أُغلق تلقائياً بعد مهلة التأكيد' : 'أغلقه مقدم الطلب بعد التأكد') : '' },
      ].filter((x) => x.value),
      attachmentIds: (t.attachmentIds ?? []).map(String),
      log: actions.map((a) => ({ at: a.at, byName: users.get(String(a.actorUserId)) ?? a.actorEmail ?? '', labelAr: label(a.action), note: a.note ?? '' })),
      actions: descriptors,
      sourceLink: `/tickets/${t._id}`,
    };
  },
  async act(req, id, input) {
    const t = await load(id);
    const relations = await relationsFor(req.auth.user, t);
    const v = input.values ?? {};
    if (input.action === 'assign') {
      // Who before what (403 before 400): only the department's manager assigns.
      if (!relations.includes('department_manager')) throw forbidden('يُسند طلب التقنية مدير التقنية');
      const a = typeof v.assigneeId === 'string' ? v.assigneeId : '';
      if (!OID.test(a)) throw badRequest('اختر الموظف المكلّف', [{ path: 'values.assigneeId', message: 'اختر الموظف المكلّف' }]);
      if (t.requesterUserId && String(t.requesterUserId) === a) throw badRequest('لا يُسند الطلب إلى من رفعه', [{ path: 'values.assigneeId', message: 'اختر موظفاً آخر' }]);
      // The ticket route's own scope (`tickets:view`) decides whom the manager may assign — the same rule as the portal.
      const u = req.auth.user;
      const eff = await effectivePermission(u.roles as RoleAssignment[], u.departmentId ? String(u.departmentId) : undefined, 'tickets', 'view', String(u._id));
      const prev = req.authz;
      req.authz = { resource: 'tickets', action: 'view', scope: eff?.scope ?? 'own', departmentIds: eff?.departmentIds ?? [] };
      try {
        await assignByManager(req, t, a, input.note);
      } finally {
        req.authz = prev;
      }
      return;
    }
    await transition(t, input.action, {
      user: req.auth.user,
      actor: actorFrom(req),
      relations,
      input: { reason: input.reason, note: input.note, resolution: typeof v.resolution === 'string' ? v.resolution : undefined },
    });
  },
};
