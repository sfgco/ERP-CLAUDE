import {
  CONTRACT_TYPE_AR,
  EMPLOYEE_STATUS_AR,
  EMPLOYMENT_TYPE_AR,
  GENDER_AR,
  IDENTITY_TYPE_AR,
  OPS_BOOKING_STATE_AR,
  OPS_PHASE_AR,
  OPS_RECEIPT_SOURCE_AR,
  OPS_REQUEST_STATE_AR,
  OPS_VEHICLE_STATUS_AR,
  REPORT_STATE_AR,
  withFixedReportTypes,
} from '@eayni/shared';
import { getSetting } from '../../core/settings/service';

/**
 * The Arabic a department's own screens show for the codes its reports carry [GOV §2 «الاطلاع على التقارير»; owner's walk
 * 2026-12-09, point 2]. The hub shows every report — preview, Excel and PDF — with these labels instead of `male`,
 * `full_time` or `closed`. Fixed lists come from the shared vocabulary the screens use (`@eayni/shared`); lists a
 * department edits (recruitment channels and rejection reasons, report types) are read from its current setting. A value
 * with no label (a number, a name, a contract number) is shown as it is. `gov-walk2.test.ts` runs every report on the seed
 * and fails on a raw code, and holds the shared labels equal to the web locale.
 */
type Labels = Record<string, string>;
const FIXED: Record<string, Record<string, Labels>> = {
  employees: { gender: GENDER_AR, employmentType: EMPLOYMENT_TYPE_AR, status: EMPLOYEE_STATUS_AR, contractType: CONTRACT_TYPE_AR, identityType: IDENTITY_TYPE_AR },
  'hr.offers': { contractType: CONTRACT_TYPE_AR },
  // An identity's row is titled by its type; a contract's by its number (left as it is).
  'hr.documents_expiring': { titleAr: { ...IDENTITY_TYPE_AR, identity: 'هوية' } },
  employee_reports: { state: REPORT_STATE_AR },
  'ops.report.weights': { source: OPS_RECEIPT_SOURCE_AR },
  'ops.report.vehicles': { status: OPS_VEHICLE_STATUS_AR, booking: OPS_BOOKING_STATE_AR },
  // A request whose source record has no Arabic state yet shows the Operations phase or state label.
  'ops.report.requests': { state: { ...OPS_PHASE_AR, ...OPS_REQUEST_STATE_AR } },
};
const listed = (list: { code: string; labelAr: string }[] | undefined): Labels => Object.fromEntries((list ?? []).map((x) => [x.code, x.labelAr]));
const FROM_SETTINGS: Record<string, () => Promise<Record<string, Labels>>> = {
  'hr.applicants': async () => {
    const r = await getSetting('hr.recruitment');
    return { source: listed(r.postingChannels), rejectionReason: listed(r.rejectionReasons) };
  },
  employee_reports: async () => ({ type: listed(withFixedReportTypes((await getSetting('hr.reportTypes')) as { code: string; labelAr: string }[])) }),
};

/** The labels for one report's columns, by field key. */
export async function hubLabelsFor(resource: string): Promise<Record<string, Labels>> {
  const live = FROM_SETTINGS[resource] ? await FROM_SETTINGS[resource]() : {};
  return { ...(FIXED[resource] ?? {}), ...live };
}

/** Replaces each coded cell by its label; `columns` are the report's chosen columns in order. */
export function labelCells(data: unknown[][], columns: { key: string }[], labels: Record<string, Labels>): unknown[][] {
  const at = columns.map((c) => labels[c.key]);
  if (!at.some(Boolean)) return data;
  return data.map((row) => row.map((v, i) => (at[i] && typeof v === 'string' && Object.hasOwn(at[i]!, v) ? at[i]![v] : v)));
}
