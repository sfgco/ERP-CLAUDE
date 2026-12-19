import { FIN_REQUEST_STATE_AR, type FinRequestState } from '@eayni/shared';
import { departmentCodesById, registerStaleSource, staleDocs } from '../../core/insights/stale';
import { finReach } from './access';
import { FinRequest } from './requests.model';
import { listScope } from './requests.service';

/**
 * Department financial requests in «الطلبات الواقفة» [FIN §5; DECISIONS §45 Q7, Q8, Q27; INSIGHTS_PLAN §3.5]: dated by
 * `stateEnteredAt`, inside «الطلبات المالية»'s own scope. A draft is not a request yet; «يحتاج استكمال» waits on the
 * department that sent it; every other open state is Finance's queue. Finance owns them all.
 */
export function registerFinanceStaleSource(): void {
  registerStaleSource({
    key: 'fin_request',
    async find(req, q) {
      const scope = q.all ? {} : listScope(await finReach(req));
      if (!scope) return null;
      const [docs, codes] = await Promise.all([
        staleDocs(FinRequest, {
          cutoff: q.cutoff,
          finalStates: ['draft', 'rejected', 'closed', 'cancelled'],
          visibility: scope,
        }),
        departmentCodesById(),
      ]);
      return docs.map((d) => {
        const back = d.state === 'needs_completion';
        return {
          id: String(d._id),
          number: d.number,
          typeAr: 'طلب مالي',
          stateAr: FIN_REQUEST_STATE_AR[d.state as FinRequestState] ?? d.state,
          enteredAt: new Date(d.stateEnteredAt),
          responsibleUserId: back && d.requesterUserId ? String(d.requesterUserId) : null,
          holder: back ? (codes.get(String(d.departmentId)) ?? 'finance') : 'finance',
          // The requesting department follows its own request wherever it waits (Q8).
          owner: codes.get(String(d.departmentId)) ?? 'finance',
          link: `/financial-requests/${String(d._id)}`,
        };
      });
    },
  });
}
