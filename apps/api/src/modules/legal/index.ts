export { LEGAL_ROLES } from './roles';
export { legalRouter } from './routes';
import { registerRecordAccess, registerRecordLock, registerSensitiveOwnerType } from '../../core/access/registry';
import { registerJob } from '../../core/jobs/registry';
import { registerLegalReports, runLegalNoReplyAlerts } from './reports';
import { canReadRequestFiles } from './access';
import { canReadInboundFiles } from './inbound';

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
  // l2 [answer c]: the files of a mail that reached the port — Legal, and the request's circle once it is attached.
  registerRecordAccess('legal_inbound', (req, id) => canReadInboundFiles(req, id));
  registerSensitiveOwnerType('legal_inbound');
  registerRecordLock('legal_inbound', async () => true);
  // l4 [plan §7.3, §7.4; Q19, Q20]: the two registers (Legal only), and the daily no-reply alert — silent while the
  // legal manager has not set its days.
  registerLegalReports();
  registerJob('legal.noReplyAlerts', (now) => runLegalNoReplyAlerts(now), 'daily');
}
