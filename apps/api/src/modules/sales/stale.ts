import {
  FINAL_STATES,
  SALES_REQUEST_STATE_AR,
  SALES_SERVICE_TYPE_AR,
  type SalesServiceType,
} from '@eayni/shared';
import { registerStaleSource, staleDocs } from '../../core/insights/stale';
import { SalesRequest } from './requests.model';
import { visibilityFilter } from './requests.service';

/**
 * Sales' records in «الطلبات الواقفة» [DECISIONS §45 Q7, Q8, Q27; INSIGHTS_PLAN §3.5]: the service requests, dated by
 * the workflow's `stateEnteredAt`, inside the requests list's own visibility. A request held by Procurement, Finance or
 * Operations is that department's to count, and shows in Sales' list marked «عند <القسم>» (Q8); its responsible person is
 * the Sales owner while Sales holds it, otherwise the holder's queue («غير مسند — <القسم>», Q27).
 */
export function registerSalesStaleSources(): void {
  registerStaleSource({
    key: 'sales_request',
    async find(req, q) {
      const visibility = q.all ? {} : await visibilityFilter(req);
      if (!visibility) return null;
      const docs = await staleDocs(SalesRequest, {
        cutoff: q.cutoff,
        finalStates: FINAL_STATES,
        visibility:
          q.department && q.department !== 'sales'
            ? { $and: [visibility, { holder: q.department }] }
            : visibility,
      });
      return docs.map((r) => ({
        id: String(r._id),
        number: r.number,
        typeAr: SALES_SERVICE_TYPE_AR[r.type as SalesServiceType] ?? r.type,
        stateAr: SALES_REQUEST_STATE_AR[r.state] ?? r.state,
        enteredAt: new Date(r.stateEnteredAt as Date),
        responsibleUserId: r.holder === 'sales' && r.ownerUserId ? String(r.ownerUserId) : null,
        holder: r.holder ?? 'sales',
        owner: 'sales',
        link: `/sales/requests/${String(r._id)}`,
      }));
    },
  });
}
