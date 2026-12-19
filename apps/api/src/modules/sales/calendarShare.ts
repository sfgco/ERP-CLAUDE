import { STATE_HOLDER, type SalesServiceType } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { getWorkflow } from '../../core/workflow/engine';
import { SalesRequest } from './requests.model';
import { SalesContract } from './contracts.model';
import { canAccessRequest } from './requests.service';
import { canAccessContract } from './contracts.service';
import { SALES_WORKFLOW_BY_TYPE, workflowTypeFor } from './workflows';

/**
 * Sales' read functions for «التقويم المشترك» [EP §13; SAL §6, §6.3, §9; DECISIONS §40 Q23]: which conditions hold for a
 * Sales record linked to an event, and who reads that record there. The rules themselves are the setting
 * `calendar.sharedRules`; these only answer for Sales' own records. Conditions:
 * - a request: `service:<type>`; `procurement_stage` / `operations_stage` when its service's route (the workflow
 *   definition, editable configuration) passes through Procurement / Operations [SAL §6];
 * - a contract: `signed` once its signed file is uploaded and it is out of draft [SAL §6.3]; `service:<type>` and
 *   `signed:<type>` for the service of the request it came from.
 */

const isId = (id: string) => /^[0-9a-f]{24}$/i.test(id);

/** The departments a service's route passes through, read from its workflow definition. */
async function routeHolders(type: SalesServiceType): Promise<Set<string>> {
  let states: string[];
  try {
    states = Object.keys((await getWorkflow(workflowTypeFor(type))).states);
  } catch {
    states = Object.keys(SALES_WORKFLOW_BY_TYPE[type]?.states ?? {});
  }
  return new Set(states.map((s) => STATE_HOLDER[s]).filter(Boolean));
}

export async function salesRequestCalendarConditions(id: string): Promise<string[] | null> {
  if (!isId(id)) return null;
  const r = await SalesRequest.findOne({ _id: id, deletedAt: null }).select('type').lean();
  if (!r) return null;
  const type = r.type as SalesServiceType;
  const holders = await routeHolders(type);
  return [
    `service:${type}`,
    ...(holders.has('procurement') ? ['procurement_stage'] : []),
    ...(holders.has('ops') ? ['operations_stage'] : []),
  ];
}

export async function salesContractCalendarConditions(id: string): Promise<string[] | null> {
  if (!isId(id)) return null;
  const c = await SalesContract.findOne({ _id: id, deletedAt: null })
    .select('state signedFileAttachmentId requestId')
    .lean();
  if (!c) return null;
  const signed = !!c.signedFileAttachmentId && c.state !== 'draft';
  const request = c.requestId
    ? await SalesRequest.findOne({ _id: c.requestId, deletedAt: null }).select('type').lean()
    : null;
  const type = request?.type;
  return [
    ...(signed ? ['signed'] : []),
    ...(type ? [`service:${type}`] : []),
    ...(signed && type ? [`signed:${type}`] : []),
  ];
}

/**
 * Who reads a contract's event in the shared calendar: whoever reads the contract, or the request it came from — so the
 * Operations desk sees the meetings of a contract whose request reached it, without reading the contract itself.
 */
export async function mayReadContractInCalendar(req: AuthedRequest, id: string): Promise<boolean> {
  if (!isId(id)) return false;
  if (await canAccessContract(req, id)) return true;
  const c = await SalesContract.findOne({ _id: id, deletedAt: null }).select('requestId').lean();
  return !!c?.requestId && (await canAccessRequest(req, String(c.requestId)));
}
