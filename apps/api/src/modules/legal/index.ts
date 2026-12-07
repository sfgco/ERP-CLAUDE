export { LEGAL_ROLES } from './roles';
export { legalRouter } from './routes';
import { registerRecordAccess, registerRecordLock, registerSensitiveOwnerType } from '../../core/access/registry';
import { canReadRequestFiles } from './access';

let registered = false;
/**
 * Wire Legal Affairs into the platform [LEG; docs/LEGAL_PLAN.md §5.4; DECISIONS §33 d, Q18, Q23]. Idempotent.
 * - The files of a request open only for its circle — Legal, the requester and his department's managers — never for
 *   the executive or the system admin; every download is audited (sensitive), and none is ever deleted (locked).
 */
export function registerLegalModule(): void {
  if (registered) return;
  registered = true;
  registerRecordAccess('legal_request', (req, id) => canReadRequestFiles(req, id));
  registerSensitiveOwnerType('legal_request');
  registerRecordLock('legal_request', async () => true);
}
