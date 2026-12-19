import { PRC_REQUEST_STATE_AR, type PrcRequestState } from '@eayni/shared';
import { departmentCodesById, registerStaleSource, staleDocs } from '../../core/insights/stale';
import { prcReach } from './access';
import { PrcRequest } from './model';
import { listScope } from './requests.service';

/**
 * Purchase requests in «الطلبات الواقفة» [PRC §2–§5; DECISIONS §45 Q7, Q8, Q27; INSIGHTS_PLAN §3.5]: dated by
 * `stateEnteredAt`, inside the purchase requests list's own scope. «يحتاج استكمال بيانات» waits on the requesting
 * department, «بانتظار اعتماد المالية» on Finance's queue, every other open state on Procurement's. A draft is not a
 * request yet.
 */
export function registerProcurementStaleSource(): void {
  registerStaleSource({
    key: 'prc_request',
    async find(req, q) {
      const scope = q.all ? {} : listScope(await prcReach(req));
      if (!scope) return null;
      const [docs, codes] = await Promise.all([
        staleDocs(PrcRequest, {
          cutoff: q.cutoff,
          finalStates: ['draft', 'rejected', 'received', 'cancelled'],
          visibility: scope,
        }),
        departmentCodesById(),
      ]);
      return docs.map((d) => {
        const holder =
          d.state === 'needs_info'
            ? (codes.get(String(d.departmentId)) ?? 'procurement')
            : d.state === 'at_finance'
              ? 'finance'
              : 'procurement';
        return {
          id: String(d._id),
          number: d.number,
          typeAr: 'طلب شراء',
          stateAr: PRC_REQUEST_STATE_AR[d.state as PrcRequestState] ?? d.state,
          enteredAt: new Date(d.stateEnteredAt),
          responsibleUserId: d.state === 'needs_info' && d.requesterUserId ? String(d.requesterUserId) : null,
          holder,
          // The requesting department follows its own request wherever it waits (Q8).
          owner: codes.get(String(d.departmentId)) ?? 'procurement',
          link: `/purchase-requests/${String(d._id)}`,
        };
      });
    },
  });
}
