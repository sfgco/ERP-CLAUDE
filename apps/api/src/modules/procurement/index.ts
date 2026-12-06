import { registerRecordAccess } from '../../core/access/registry';
import { registerRecordResolver } from '../../core/records/resolvers';
import { canAccessPrcRequest, prcRequestLabel } from './requests.service';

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
}
