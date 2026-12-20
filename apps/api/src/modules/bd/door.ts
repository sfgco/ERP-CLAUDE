import { BD_PAY_KEYS, BD_READ_MAP, BD_READ_RESOURCES, bdPayResource, type BdEmployeesQuery, type GovHubReportInput } from '@eayni/shared';
import type { AuthedRequest } from '../../core/http/context';
import { excludedReport, hubDepartment, hubDepartments, hubEmployees, hubReports, personalField, runHubReport, type HubReader } from '../governance/hub.service';
import { requireDoor } from './access';

/**
 * BD's door to the other departments [BD §1, §1.1, §2; answers b, c, f; plan §11; port P2]. One door, Governance's: the
 * same masking code and report runner, with BD's reader profile —
 *  - only what §2 lists (`BD_READ_MAP`, Q2): a resource off the map is never listed or run;
 *  - Governance's personal-data rule (customers' and employees' phone, email, address, identity, bank, …) **plus** every
 *    pay column and every payroll resource (answer c, Q3) — stricter than Governance, which sees salaries (GOV Q22);
 *  - Legal's reports never (answer b: BD's own legal requests are in Legal's own screens), the accounts register never;
 *  - every read audited as `bd.hub` / `bd.employees`.
 * BD's roles hold no grant on another module, so the module screens keep answering 403 to BD.
 */
const flat = (key: string) => key.toLowerCase().replace(/[^a-z]/g, '');
export const bdPayField = (key: string) => BD_PAY_KEYS.some((p) => flat(key).includes(p));

export const BD_HUB_READER: HubReader = {
  gate: (req, what) => requireDoor(req, what),
  auditResource: 'bd.hub',
  employeesAuditResource: 'bd.employees',
  excluded: (resource) => excludedReport(resource) || bdPayResource(resource) || !BD_READ_RESOURCES.has(resource),
  personal: (resource, key) => personalField(resource, key) || bdPayField(key),
  // «أداء الموظفين» keeps HR's attendance counts for BD; the warnings count is Governance's alone (GOV-r (b), DECISIONS §34).
  attendance: true,
  warnings: false,
  excludedAr: 'هذا التقرير خارج ما يطّلع عليه تطوير الأعمال: تُعرض بيانات «صلاحية الاطلاع على الإدارات» فقط، دون الرواتب وطلبات الشؤون القانونية',
  maskedFieldAr: (labelAr) => `هذا الحقل من البيانات المحجوبة عن تطوير الأعمال: ${labelAr}`,
  printNoteAr: 'قراءة تطوير الأعمال — للاطلاع فقط، دون البيانات الشخصية والرواتب',
  legalNoticeAr: 'طلبات الشؤون القانونية تُرسل وتُتابع من صفحات الشؤون القانونية، ولا يرى تطوير الأعمال إلا طلباته (قرار المالك ب)؛ والعقود من سجل العقود في المبيعات',
};

const dataOf = (code: string) => BD_READ_MAP.find((r) => r.departmentCode === code)?.dataAr ?? null;

/** «الاطلاع على الإدارات»: every department with its facts, what §2 lets BD read of it, and those reports. */
export async function doorDepartments(req: AuthedRequest) {
  const out = await hubDepartments(req, BD_HUB_READER);
  return { items: out.items.map((d) => ({ ...d, dataAr: dataOf(d.code ?? '') })) };
}
export async function doorDepartment(req: AuthedRequest, code: string) {
  const out = await hubDepartment(req, code, BD_HUB_READER);
  return { ...out, dataAr: dataOf(out.code ?? '') };
}
/** «الهيكل التنظيمي، أداء الموظفين»: name, department, position, status, tasks and attendance counts — no salary, no contact. */
export const doorEmployees = (req: AuthedRequest, q: BdEmployeesQuery) => hubEmployees(req, q, BD_HUB_READER);
export const doorReports = (req: AuthedRequest, department?: string) => hubReports(req, department, BD_HUB_READER);
export const runDoorReport = (req: AuthedRequest, resource: string, input: GovHubReportInput) => runHubReport(req, resource, input, BD_HUB_READER);
