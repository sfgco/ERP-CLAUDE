import { registerRecordAccess } from '../../core/access/registry';
import { registerProcurementStaleSource } from './stale';
import { registerRecordResolver } from '../../core/records/resolvers';
import { registerNumberLookup, singleHit } from '../../core/records/numberSearch';
import { prcReach } from './access';
import { PrcCase } from './model';
import { registerJob } from '../../core/jobs/registry';
import { subscribe } from '../../core/outbox/service';
import { notifyReview } from './prices.service';
import { registerKpiDefinitions } from '../../core/kpi/registry';
import { registerSummarySource } from '../../core/insights/weeklySummary';
import { weeklyFigures } from './dashboard.service';
import { PRC_KPIS } from '@eayni/shared';
import { registerPrcReports } from './reports';
import { reachOrder, runSupplyAlerts } from './orders.service';
import { PrcOrder } from './orders.model';
import { canAccessPrcRequest, prcRequestLabel } from './requests.service';
import { SUPPLIER_REQUEST_OWNER, canAccessSupplierRequest } from './suppliers.service';

export { PROCUREMENT_DEPARTMENT_MANAGER_GRANTS, PROCUREMENT_EXECUTIVE_GRANTS, PROCUREMENT_ROLES } from './roles';
export { withPriceListGrants } from './prices.roles';
export { PROCUREMENT_WORKFLOWS } from './workflows';

let registered = false;
/** Wire the Procurement module into the platform (record access for files, labels). Idempotent. */
export function registerProcurementModule(): void {
  // «الطلبات الواقفة» [DECISIONS §45 Q7, Q8; INSIGHTS_PLAN §3.5].
  registerProcurementStaleSource();
  if (registered) return;
  registered = true;
  // P1 [PRC §2]: files on a purchase request follow the request's reach; its number resolves for links.
  registerRecordAccess('prc_request', (req, id) => canAccessPrcRequest(req, id));
  registerRecordResolver('prc_request', prcRequestLabel);
  // The search by number [DECISIONS §45 Q15–Q19; INSIGHTS_PLAN §4.2]: the purchase request itself, and Procurement's
  // file over a Sales request or a Marketing ticket (opened on the source's key). Procurement's own request is found as
  // itself, not twice.
  registerNumberLookup('prc_request', 'procurement', singleHit(prcRequestLabel));
  registerRecordAccess('prc_case', async (req) => (await prcReach(req)).reader);
  // I2: a purchase order opens on its page for whoever `reachOrder` lets in (Procurement, Finance, the requesting side,
  // the desk for containers and equipment it receives).
  registerRecordAccess('prc_order', async (req, id) => {
    try {
      await reachOrder(req, id);
      return true;
    } catch {
      return false;
    }
  });
  registerNumberLookup('prc_order', 'procurement', async (n) => {
    const o = await PrcOrder.findOne({ number: n }).select('number').lean();
    return o ? [{ id: String(o._id), label: o.number }] : [];
  });
  registerNumberLookup('prc_case', 'procurement', async (n) => {
    const cases = await PrcCase.find({ number: n, sourceType: { $ne: 'prc_request' } }).select('number title sourceType sourceId').lean();
    return cases.map((c) => ({ id: String(c._id), linkId: String(c.sourceId), sub: c.sourceType, label: `${c.number} — ${c.title ?? ''}` }));
  });
  // P2 [DECISIONS §31 Q8]: the files of «طلب إضافة مورد» (CR, VAT certificate) open for Procurement and Finance.
  registerRecordAccess(SUPPLIER_REQUEST_OWNER, (req) => canAccessSupplierRequest(req));
  // P3 [PRC §5; plan §7.8, §7.12; Q17]: «متأخر» once per order; due-soon and quote-expiry only once their settings have values.
  registerJob('procurement.supply.alerts', (now) => runSupplyAlerts(now), 'daily');
  // P5 [PRC §8, §10.6; Q21, Q22]: the six KPIs in the core registry and the seven short reports.
  registerKpiDefinitions(PRC_KPIS.map((k) => ({ code: k.code, nameAr: k.nameAr, unit: k.unit, direction: k.direction, module: 'procurement' })));
  registerPrcReports();
  // I9 part 2 [INSIGHTS_PLAN §3.6; DECISIONS §45 Q30]: «الملخص الأسبوعي» reads the five KPIs of «مؤشرات الأداء» that
  // happened in the week; the dashboard counts now and has no period card (I4).
  registerSummarySource({ department: 'procurement', figures: (week) => weeklyFigures(week) });
}

/** Outbox subscribers of Procurement (called once from `subscribers.ts`). */
export function registerProcurementSubscribers(): void {
  // The price list [DECISIONS §51]: Operations' review note reaches everyone in Procurement.
  subscribe(
    'procurement.prices.review_noted',
    (e) => notifyReview(String((e.payload as { reviewId?: string }).reviewId ?? '')),
    'procurement.prices.review_noted',
  );
}
