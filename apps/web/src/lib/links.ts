/**
 * One place that knows where a record lives in the app (go-live review H6). Every "linked record"
 * chip, task source, calendar link and notification uses it instead of building paths by hand.
 */
const ROUTES: Record<string, (id: string) => string> = {
  task: (id) => `/tasks/${id}`,
  ticket: (id) => `/tickets/${id}`,
  hr_request: (id) => `/hr/requests/${id}`,
  employee_report: (id) => `/reports/${id}`,
  news: (id) => `/news/${id}`,
  employee: (id) => `/hr/employees/${id}`,
  calendar_event: (id) => `/calendar?event=${id}`,
  customer: (id) => `/sales/customers/${id}`,
  opportunity: (id) => `/sales/pipeline?opportunity=${id}`,
  lead: (id) => `/sales/leads?lead=${id}`,
  sales_request: (id) => `/sales/requests/${id}`,
  quote: (id) => `/sales/quotes/${id}`,
  sales_contract: (id) => `/sales/contracts/${id}`,
  invoice: (id) => `/finance/invoices/${id}`,
  discussion: (id) => `/discussions/${id}`,
  marketing_project: (id) => `/marketing/projects/${id}`,
  marketing_campaign: (id) => `/marketing/campaigns/${id}`,
  marketing_plan: (id) => `/marketing/plans/${id}`,
  it_project: (id) => `/it/projects/${id}`,
  it_contract: (id) => `/it/contracts/${id}`,
  // Business Development [BD; DECISIONS §35]: the records a task, a Finance request or a notification links to.
  bd_project: (id) => `/bd/projects/${id}`,
  bd_plan: (id) => `/bd/plans/${id}`,
  bd_improvement: (id) => `/bd/improvements/${id}`,
  bd_risk: (id) => `/bd/risks/${id}`,
  bd_recommendation: (id) => `/bd/recommendations/${id}`,
  bd_growth: (id) => `/bd/growth/${id}`,
  bd_document: (id) => `/bd/archive/${id}`,
  // The search by number [DECISIONS §45 Q15–Q19; INSIGHTS_PLAN §4.1]: the other searchable records' pages.
  offer: (id) => `/hr/recruitment/offers/${id}`,
  offboarding: (id) => `/hr/offboarding/${id}`,
  cs_conversation: (id) => `/cs/conversations/${id}`,
  cs_transfer: (id) => `/cs/transfers/${id}`,
  ops_visit: (id) => `/ops/visits/${id}`,
  prc_request: (id) => `/purchase-requests/${id}`,
  marketing_ticket: (id) => `/marketing/procurement/${id}`,
  marketing_expense: (id) => `/marketing/expenses/${id}`,
  fin_request: (id) => `/financial-requests/${id}`,
  fin_statement: (id) => `/financial-requests/statements/${id}`,
  sustainability_initiative: (id) => `/sustainability/initiatives/${id}`,
  sustainability_destruction: (id) => `/sustainability/destruction/${id}`,
  sustainability_partnership: (id) => `/sustainability/partnerships/${id}`,
  sustainability_grant: (id) => `/sustainability/grants/${id}`,
  sustainability_volunteering: (id) => `/sustainability/volunteering/${id}`,
  legal_request: (id) => `/legal/requests/${id}`,
  gov_task: (id) => `/governance/tasks/${id}`,
  gov_notice: (id) => `/governance/notices/${id}`,
  gov_note: (id) => `/governance/notes/${id}`,
  // I2: a sales order opens on its quote (the result carries the quote's id), an agreement on its partnership (the
  // partnership's id), a receipt on its page, a profile change on HR's list.
  sustainability_agreement: (id) => `/sustainability/partnerships/${id}`,
  fin_receipt: (id) => `/finance/receipts/${id}`,
  profile_change: () => '/hr/profile-changes',
  hr_contract: (id) => `/hr/employees/${id}`,
  hr_payroll_run: (id) => `/hr/payroll/${id}`,
  hr_training: (id) => `/hr/training/${id}`,
  hr_requisition: (id) => `/hr/recruitment/requisitions/${id}`,
  prc_order: (id) => `/procurement/orders/${id}`,
  it_outage: (id) => `/it/outages/${id}`,
  it_security_item: (id) => `/it/security/items/${id}`,
  bd_notice: (id) => `/bd/notices/${id}`,
  cs_reactivation: (id) => `/cs/reactivation/${id}`,
};

export function recordLink(type: string | undefined, id: string | undefined): string | undefined {
  if (!type || !id) return undefined;
  const fn = ROUTES[type];
  return fn ? fn(encodeURIComponent(id)) : undefined;
}

/** One result of the search by number (`GET /records/by-number`). */
export interface NumberResult {
  type: string;
  id: string;
  /** The page's id when it is not `id`: a department file opens on its source's key. */
  linkId?: string;
  /** The page's second key: a department file's source type, or `mine` for the caller's own view. */
  sub?: string;
  label: string;
  departmentCode: string;
}
export interface NumberSearchResponse {
  number: string | null;
  results: NumberResult[];
}

/** Department files that carry their source's number open on the source's key (INSIGHTS_PLAN §4.2). */
const FILE_ROUTES: Record<string, (sub: string, id: string) => string> = {
  ops_job: (sub, id) => `/ops/requests/${sub}/${id}`,
  prc_case: (sub, id) => `/procurement/requests/${sub}/${id}`,
  fin_case: (sub, id) => `/finance/review/${sub}/${id}`,
};
/** Another department's view of a record (`sub` names it): Finance's page of a payroll run. */
const VIEW_ROUTES: Record<string, Record<string, (id: string) => string>> = {
  hr_payroll_run: { finance: (id) => `/finance/payroll/${id}` },
};
/** The caller's own view of a record (`sub: 'mine'`): one's own HR request, a notice one received. */
const MINE_ROUTES: Record<string, (id: string) => string> = {
  bd_notice: (id) => `/bd/my-notices/${id}`,
  hr_request: (id) => `/me/requests/${id}`,
  profile_change: () => '/me/profile/data',
  gov_notice: (id) => `/governance/my-notices/${id}`,
};

/** Where a search result opens; undefined when the type has no page. */
export function numberResultLink(r: NumberResult): string | undefined {
  const id = encodeURIComponent(r.linkId ?? r.id);
  const file = FILE_ROUTES[r.type];
  if (file) return r.sub ? file(encodeURIComponent(r.sub), id) : undefined;
  const mine = r.sub === 'mine' ? MINE_ROUTES[r.type] : undefined;
  if (mine) return mine(id);
  const view = r.sub ? VIEW_ROUTES[r.type]?.[r.sub] : undefined;
  if (view) return view(id);
  return recordLink(r.type, r.linkId ?? r.id);
}
