import {
  HR_REQUEST_STATE_AR,
  HR_REQUEST_TYPE_AR,
  type HrRequestType,
  type RoleAssignment,
} from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { effectivePermission } from '../../core/rbac/service';
import { departmentCodesById, registerStaleSource, staleDocs } from '../../core/insights/stale';
import { HrRequest } from './requests.model';
import { visibilityFilter } from './requests.service';

/**
 * HR self-service requests in «الطلبات الواقفة» [DECISIONS §45 Q7, Q8, Q27; INSIGHTS_PLAN §3.5]: dated by the workflow's
 * `stateEnteredAt`, inside the requests list's own visibility. Who holds it follows `pendingWith`: the direct manager
 * (by name, in the requester's department), HR or Finance (their queue), or the requester. HR owns every one.
 */
export function registerHrStaleSource(): void {
  registerStaleSource({
    key: 'hr_request',
    async find(req, q) {
      const visibility = q.all ? {} : await listVisibility(req);
      if (!visibility) return null;
      const [docs, codes] = await Promise.all([
        staleDocs(HrRequest, {
          cutoff: q.cutoff,
          finalStates: ['approved', 'rejected', 'closed'],
          visibility,
        }),
        departmentCodesById(),
      ]);
      return docs.map((r) => {
        const own = (r.departmentId && codes.get(String(r.departmentId))) || 'hr';
        const holder = r.pendingWith === 'hr' ? 'hr' : r.pendingWith === 'finance' ? 'finance' : own;
        const responsible =
          r.pendingWith === 'manager'
            ? r.directManagerUserId
            : r.pendingWith === 'requester'
              ? r.requesterUserId
              : null;
        return {
          id: String(r._id),
          number: r.number,
          typeAr: HR_REQUEST_TYPE_AR[r.type as HrRequestType] ?? r.type,
          stateAr: HR_REQUEST_STATE_AR[r.state] ?? r.state,
          enteredAt: new Date(r.stateEnteredAt),
          responsibleUserId: responsible ? String(responsible) : null,
          holder,
          owner: 'hr',
          link: `/me/requests/${String(r._id)}`,
        };
      });
    },
  });
}

/** The list's own visibility for the caller, or null when he may not read the list. */
async function listVisibility(req: AuthedRequest) {
  const user = req.auth.user;
  const eff = await effectivePermission(
    user.roles as RoleAssignment[],
    user.departmentId ? String(user.departmentId) : undefined,
    'hr.requests',
    'view',
    String(user._id),
  );
  if (!eff) return null;
  return visibilityFilter(user, { resource: 'hr.requests', action: 'view', ...eff });
}
