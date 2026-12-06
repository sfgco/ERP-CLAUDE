import { registerRecordAccess } from '../../core/access/registry';
import { registerRecordResolver } from '../../core/records/resolvers';
import { registerJob } from '../../core/jobs/registry';
import { runSupplyAlerts } from './orders.service';
import { canAccessPrcRequest, prcRequestLabel } from './requests.service';
import { SUPPLIER_REQUEST_OWNER, canAccessSupplierRequest } from './suppliers.service';

export { PROCUREMENT_DEPARTMENT_MANAGER_GRANTS, PROCUREMENT_EXECUTIVE_GRANTS, PROCUREMENT_ROLES } from './roles';
export { PROCUREMENT_WORKFLOWS } from './workflows';

let registered = false;
/** Wire the Procurement module into the platform (record access for files, labels). Idempotent. */
export function registerProcurementModule(): void {
  if (registered) return;
  registered = true;
  // P1 [PRC §2]: files on a purchase request follow the request's reach; its number resolves for links.
  registerRecordAccess('prc_request', (req, id) => canAccessPrcRequest(req, id));
  registerRecordResolver('prc_request', prcRequestLabel);
  // P2 [DECISIONS §31 Q8]: the files of «طلب إضافة مورد» (CR, VAT certificate) open for Procurement and Finance.
  registerRecordAccess(SUPPLIER_REQUEST_OWNER, (req) => canAccessSupplierRequest(req));
  // P3 [PRC §5; plan §7.8, §7.12; Q17]: «متأخر» once per order; due-soon and quote-expiry only once their settings have values.
  registerJob('procurement.supply.alerts', (now) => runSupplyAlerts(now), 'daily');
}
