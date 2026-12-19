import { OPEN_TICKET_STATES, TICKET_TYPE_AR, type RoleAssignment, type TicketType } from '@eayni/shared';
import { registerJob } from '../../core/jobs/registry';
import { registerRecordAccess, registerSensitiveOwnerType } from '../../core/access/registry';
import { effectivePermission } from '../../core/rbac/service';
import { registerTaskSourceResolver, registerWorkSource, type WorkItem } from '../../core/tasks/service';
import type { AuthedRequest } from '../../core/http/context';
import { getWorkflow } from '../../core/workflow/engine';
import { registerNumberLookup } from '../../core/records/numberSearch';
import { Ticket } from './model';
import { visibilityFilter } from './service';
import { runTicketFollowUps } from './jobs';
import { registerTicketStaleSource } from './stale';

let registered = false;
/** Wire the tickets module into the platform core (record access, task source, jobs). Idempotent. */
export function registerTicketsModule(): void {
  if (registered) return;
  registered = true;
  registerRecordAccess('ticket', async (req, id) => {
    const eff = await effectivePermission(
      req.auth.user.roles as RoleAssignment[],
      req.auth.user.departmentId ? String(req.auth.user.departmentId) : undefined,
      'tickets',
      'view',
      String(req.auth.user._id),
    );
    if (!eff) return false;
    const filter = await visibilityFilter(req.auth.user, { resource: 'tickets', action: 'view', ...eff });
    return !!(await Ticket.exists({ _id: id, deletedAt: null, ...filter }));
  });
  registerSensitiveOwnerType('ticket');
  // The search by number [DECISIONS §45 Q15–Q19]: the ticket sits with its target department.
  registerNumberLookup('ticket', 'portal', async (n) => {
    const t = await Ticket.findOne({ number: n, deletedAt: null }).select('number subject departmentCode').lean();
    return t ? [{ id: String(t._id), label: `${t.number} — ${t.subject}`, departmentCode: t.departmentCode }] : [];
  });
  registerTaskSourceResolver('ticket', async (idOrNumber) => {
    const t = await Ticket.findOne({
      deletedAt: null,
      $or: [...(/^[0-9a-f]{24}$/i.test(idOrNumber) ? [{ _id: idOrNumber }] : []), { number: idOrNumber }],
    })
      .select('number subject')
      .lean();
    return t ? { id: String(t._id), label: `${t.number} — ${t.subject}` } : null;
  });
  registerJob('tickets.followups', (now) => runTicketFollowUps(now), 'frequent');
  registerWorkSource('tickets', ticketWorkItems);
  // «الطلبات الواقفة» [DECISIONS §45 Q7; INSIGHTS_PLAN §3.5].
  registerTicketStaleSource();
}

/**
 * «مهامي» › «أعمال مسندة إليّ من الأقسام» (EP5) [EP §9, §10]: the open tickets assigned to the caller, read from the
 * ticket itself (no task row is copied). Late = past its due time. The ticket opens on its own page.
 */
export async function ticketWorkItems(req: AuthedRequest): Promise<WorkItem[]> {
  const rows = await Ticket.find({ assigneeId: req.auth.user._id, deletedAt: null, state: { $in: [...OPEN_TICKET_STATES] } })
    .select('number subject type state dueAt workflowType')
    .sort({ dueAt: 1 })
    .limit(100)
    .lean();
  if (!rows.length) return [];
  const labels = new Map<string, Record<string, { labelAr?: string }>>();
  for (const w of new Set(rows.map((r) => r.workflowType ?? 'ticket')))
    labels.set(w, (await getWorkflow(w)).states as Record<string, { labelAr?: string }>);
  const now = Date.now();
  return rows.map((t) => ({
    id: String(t._id),
    source: 'ticket',
    number: t.number,
    titleAr: t.subject,
    kindAr: `تذكرة — ${TICKET_TYPE_AR[t.type as TicketType] ?? ''}`,
    dueAt: t.dueAt ?? null,
    stateAr: labels.get(t.workflowType ?? 'ticket')?.[t.state]?.labelAr ?? t.state,
    link: `/tickets/${t._id}`,
    late: !!t.dueAt && t.dueAt.getTime() < now,
  }));
}

/** Outbox subscribers of the tickets module: none in phase 1 (events are published for other modules). */
export function registerTicketSubscribers(): void {}
