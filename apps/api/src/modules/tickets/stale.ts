import { TICKET_TYPE_AR, type RoleAssignment, type TicketType } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { effectivePermission } from '../../core/rbac/service';
import { registerStaleSource, staleDocs, workflowStateLabels } from '../../core/insights/stale';
import { Ticket } from './model';
import { visibilityFilter } from './service';

/**
 * Employee tickets (and IT's, the same record) in «الطلبات الواقفة» [DECISIONS §45 Q7, Q27; INSIGHTS_PLAN §3.5]: dated by
 * the workflow's `stateEnteredAt`, inside the tickets list's own visibility; held and owned by the target department;
 * the assignee by name, or the department's queue. Only «مغلقة» is final — waiting on the requester counts (Q7).
 */
export function registerTicketStaleSource(): void {
  registerStaleSource({
    key: 'ticket',
    async find(req, q) {
      const visibility = q.all ? {} : await listVisibility(req);
      if (!visibility) return null;
      const docs = await staleDocs(Ticket, {
        cutoff: q.cutoff,
        finalStates: ['closed'],
        visibility: q.department ? { $and: [visibility, { departmentCode: q.department }] } : visibility,
      });
      const label = await workflowStateLabels(docs.map((t) => t.workflowType ?? 'ticket'));
      return docs.map((t) => ({
        id: String(t._id),
        number: t.number,
        typeAr: `تذكرة — ${TICKET_TYPE_AR[t.type as TicketType] ?? ''}`,
        stateAr: label(t.workflowType ?? 'ticket', t.state),
        enteredAt: new Date(t.stateEnteredAt),
        responsibleUserId: t.assigneeId ? String(t.assigneeId) : null,
        holder: t.departmentCode,
        owner: t.departmentCode,
        link: `/tickets/${String(t._id)}`,
      }));
    },
  });
}

/** The list's own visibility for the caller, or null when he may not read the list. */
async function listVisibility(req: AuthedRequest) {
  const user = req.auth.user;
  const eff = await effectivePermission(
    user.roles as RoleAssignment[],
    user.departmentId ? String(user.departmentId) : undefined,
    'tickets',
    'view',
    String(user._id),
  );
  if (!eff) return null;
  return visibilityFilter(user, { resource: 'tickets', action: 'view', ...eff });
}
