/** Document number prefixes: `PREFIX-YYYY-#####` from an atomic counter (CLAUDE.md "Numbering"). */
export const NUMBER_PREFIXES = {
  ticket: 'TKT',
  hrRequest: 'HRQ',
  employee: 'EMP',
  task: 'TSK',
  event: 'EVT',
  employeeReport: 'RPT',
  news: 'NWS',
  document: 'DOC',
  purchaseRequest: 'PRQ',
  financialRequest: 'FRQ',
  export: 'EXP',
  contract: 'CNT',
  profileChange: 'PCR',
  certificate: 'CRT',
  // CRM / Sales [SAL §19 «رقم مرجعي تلقائي»]
  customer: 'CUS',
  lead: 'LED',
  opportunity: 'OPP',
  containerSale: 'CSR',
  sortingContract: 'SRT',
  cleaningContract: 'CLN',
  destruction: 'DST',
  containerRental: 'RNT',
  scrap: 'SCR',
  assetReturn: 'ARO',
  // SAL-c [DECISIONS §44 Q40 (a)]: «بيع مواد».
  materialSale: 'MSL',
  quote: 'QUO',
  salesOrder: 'SO',
  invoice: 'INV',
  discussion: 'DSC',
  // HR H3a [HR §3.6, §3.7, §3.8]
  payrollRun: 'PAY',
  disciplinary: 'DIS',
  training: 'TRN',
  // HR H3b [HR §3.2, §3.10]
  requisition: 'REQ',
  offer: 'OFR',
  offboarding: 'EOS',
  // Marketing M1 [MKT §7, §2.1, §2.3]
  mktProject: 'MKP',
  mktCampaign: 'CMP',
  mktPlan: 'MPL',
  // Sustainability [SUS §6, §9, §10, §2.2, §12]
  susInitiative: 'INI',
  susDestruction: 'FDR',
  susReceipt: 'WGT',
  susPartnership: 'PSH',
  susAgreement: 'MOU',
  susGrant: 'GRN',
  susVolunteering: 'VOL',
  // Customer Service [CS §6.5, §6.7, §6.2; DECISIONS §27 Q19] — `CSR` is «بيع حاويات»
  csConversation: 'CNV',
  csTransfer: 'TRF',
  csReactivation: 'RAC',
  // Operations [OPS §2.4 «رقم الزيارة»; DECISIONS §28 Q18]
  opsVisit: 'VST',
  // Finance [FIN §4 ب, §6; DECISIONS §29 Q22] — a department request draws `FRQ` (shared with Marketing's expenses)
  finStatement: 'FST',
  finPayment: 'PMT',
  // The period export file for the accounting program (Q1)
  finLedgerExport: 'FLX',
  // Finance phase 2 [FIN §7 أ; DECISIONS §30 Q16] — «سند قبض»
  finReceipt: 'RCT',
  /** F7 [DECISIONS §30 Q7, Q16]: credit and debit notes, given at issue like `INV`. */
  finCreditNote: 'CRN',
  finDebitNote: 'DBN',
  /** Procurement P3 [PRC §5; DECISIONS §31 Q9]: «أمر الشراء», one series for the three sources. */
  purchaseOrder: 'PO',
  /** IT it3 [IT §7.4, §7.6; DECISIONS §32 Q18, Q24]: «العقود التقنية» and «الأعطال والانقطاعات». */
  itContract: 'ITC',
  itOutage: 'OUT',
  itProject: 'ITP',
  itSecurity: 'SEC',
  /** Legal l1 [LEG §2 «رقم الطلب القانوني: يُنشأ تلقائيًا»; DECISIONS §33 Q8]. */
  legalRequest: 'LEG',
  /** Governance g1 [GOV §3 «رقم المهمة: تلقائي»; DECISIONS §34 Q26]. */
  govTask: 'GTK',
  /** g2 [GOV §4; DECISIONS §34 Q26]. */
  govNotice: 'GNT',
  /** g3 [GOV §1.10; DECISIONS §34 Q26]. */
  govNote: 'GON',
  /** g4 — the one target store [GOV §1.4; DECISIONS §34 Q16, Q26]. */
  target: 'TGT',
  /** Business Development [BD; DECISIONS §35 Q37]: its notices (b3), development projects (b3), operating plans, development
   * opportunities, risks and challenges, recommendations (b4), growth opportunities and documents (b5). */
  bdNotice: 'BDN',
  bdProject: 'BDP',
  bdPlan: 'BOP',
  bdImprovement: 'BDI',
  bdRisk: 'BDR',
  bdRecommendation: 'BDC',
  bdGrowth: 'BDG',
  bdDocument: 'BDD',
} as const;
export type NumberPrefixKey = keyof typeof NUMBER_PREFIXES;
export const NUMBER_PATTERN = /^[A-Z]{2,5}-\d{4}-\d{5,}$/;

// ------------------------------------------------------------------------------------------------
// Search by number [DECISIONS §45 Q15–Q19; INSIGHTS_PLAN §3.1, §4] — I1
// ------------------------------------------------------------------------------------------------

/**
 * The record types a document number may lead to, by prefix (INSIGHTS_PLAN §4.1, §4.2). A prefix listed here is
 * searchable; each type needs a number lookup and a record-access check registered by its owning module, or the search
 * leaves it out (fail closed). The department files that carry their source's number (Operations, Procurement, Finance)
 * are listed beside the source. IT's file over a ticket, a transfer or an end of service has no number field to look
 * up, and each department's «الوارد من خدمة العملاء» is a page per department: their readers find the ticket or the
 * transfer itself (DECISIONS §45 "I2 built").
 */
export const DOC_NUMBER_RECORDS: Readonly<Record<string, readonly string[]>> = {
  TSK: ['task'],
  EVT: ['calendar_event'],
  DSC: ['discussion'],
  TKT: ['ticket'],
  NWS: ['news'],
  EMP: ['employee'],
  HRQ: ['hr_request', 'fin_case'],
  RPT: ['employee_report'],
  CNT: ['sales_contract', 'hr_contract'],
  OFR: ['offer'],
  EOS: ['offboarding', 'fin_case'],
  CUS: ['customer'],
  LED: ['lead'],
  OPP: ['opportunity'],
  CSR: ['sales_request', 'ops_job', 'prc_case', 'fin_case'],
  SRT: ['sales_request', 'ops_job', 'prc_case', 'fin_case'],
  CLN: ['sales_request', 'ops_job', 'prc_case', 'fin_case'],
  DST: ['sales_request', 'ops_job', 'prc_case', 'fin_case'],
  RNT: ['sales_request', 'ops_job', 'prc_case', 'fin_case'],
  SCR: ['sales_request', 'ops_job', 'prc_case', 'fin_case'],
  ARO: ['sales_request', 'ops_job', 'prc_case', 'fin_case'],
  MSL: ['sales_request', 'ops_job', 'fin_case'],
  QUO: ['quote'],
  INV: ['invoice'],
  CRN: ['invoice'],
  DBN: ['invoice'],
  CNV: ['cs_conversation'],
  TRF: ['cs_transfer', 'ops_job'],
  VST: ['ops_visit'],
  PRQ: ['prc_request', 'marketing_ticket', 'prc_case', 'fin_case'],
  FRQ: ['fin_request', 'marketing_expense', 'fin_case'],
  FST: ['fin_statement'],
  MKP: ['marketing_project'],
  CMP: ['marketing_campaign'],
  MPL: ['marketing_plan'],
  INI: ['sustainability_initiative', 'ops_job'],
  FDR: ['sustainability_destruction', 'ops_job'],
  PSH: ['sustainability_partnership'],
  GRN: ['sustainability_grant'],
  VOL: ['sustainability_volunteering'],
  ITC: ['it_contract'],
  ITP: ['it_project'],
  LEG: ['legal_request'],
  GTK: ['gov_task'],
  GNT: ['gov_notice'],
  GON: ['gov_note'],
  BDP: ['bd_project'],
  BOP: ['bd_plan'],
  BDI: ['bd_improvement'],
  BDR: ['bd_risk'],
  BDC: ['bd_recommendation'],
  BDG: ['bd_growth'],
  BDD: ['bd_document'],
  // I2 [INSIGHTS_PLAN §4.1]: a sales order opens on its quote, an agreement on its partnership, a profile change on the
  // list that decides it (one's own on «الملف الشخصي»), a receipt on its page.
  SO: ['quote'],
  MOU: ['sustainability_agreement'],
  RCT: ['fin_receipt'],
  PCR: ['profile_change'],
  // A certificate opens on the record it was issued on: an HR request, an end of service (experience certificate), a
  // sales contract (cooperation certificate), an initiative (thank-you certificate).
  CRT: ['hr_request', 'offboarding', 'sales_contract', 'sustainability_initiative'],
  // HR: a payroll run (HR's page, or Finance's once it reached Finance), a training, a requisition.
  PAY: ['hr_payroll_run'],
  TRN: ['hr_training'],
  REQ: ['hr_requisition'],
  PO: ['prc_order'],
  OUT: ['it_outage'],
  SEC: ['it_security_item'],
  BDN: ['bd_notice'],
  RAC: ['cs_reactivation'],
};

/**
 * Prefixes that are issued but not searchable, with the reason (INSIGHTS_PLAN §4.1; DECISIONS §45 "I2 built"). A guard
 * test keeps every issued prefix either in DOC_NUMBER_RECORDS or here.
 */
export const DOC_NUMBER_NOT_SEARCHABLE: Readonly<Record<string, string>> = {
  TGT: "a target is read through its bounds on Governance's, Business Development's and each module's pages; no one page opens it for every reader",
  DIS: "a disciplinary action's visibility depends on the employee's relation to it and the policy: it needs HR's own check",
  WGT: 'a weights receipt has no page of its own: it is read in the daily weights report',
  PMT: 'a payment has no page of its own: it is read on the record it paid',
  FLX: "the ledger export is a file in Finance's export list, with no page",
  DOC: 'declared, never issued',
  EXP: 'declared, never issued',
};

/** Digits, marks and dashes a number may arrive with (copied from an RTL sentence, typed with Arabic digits). */
const INVISIBLE = /[\u200B-\u200F\u061C\u202A-\u202E\u2066-\u2069\uFEFF]/g;
const DASHES = /[-\u2010-\u2015\u2212\u0640_\s/\\.]+/g;
const ARABIC_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/g;
/**
 * The Arabic keyboard (Arabic 101) letter on each Latin key: a prefix typed while the keyboard was still on Arabic
 * (`ؤسق` for `CSR`) is mapped back key by key (Q16). Only the prefix is mapped. «لا» is the B key.
 */
const ARABIC_KEYS: Record<string, string> = {
  ض: 'Q', ص: 'W', ث: 'E', ق: 'R', ف: 'T', غ: 'Y', ع: 'U', ه: 'I', خ: 'O', ح: 'P',
  ش: 'A', س: 'S', ي: 'D', ب: 'F', ل: 'G', ا: 'H', ت: 'J', ن: 'K', م: 'L',
  ئ: 'Z', ء: 'X', ؤ: 'C', ر: 'V', ى: 'N', ة: 'M',
};
const LAM_ALEF = /\u0644\u0627|[\uFEF5-\uFEFC]/g;

export type DocNumberQuery =
  | { ok: true; prefix: string; year: string | null; seq: string; number: string | null }
  | { ok: false };

/**
 * Normalize what a user typed into a document number (INSIGHTS_PLAN §3.1 step 1, Q16, Q17). `csr-2026-12`,
 * `CSR ٢٠٢٦ ١٢` and a number copied out of an RTL sentence all become `CSR-2026-00012`. A number without a year
 * (`CSR-12`) keeps `year: null` and `number: null`: the search tries every year. Digits alone, or text that is not a
 * number, answer `{ ok: false }`. `normalizeArabic` is a different function: it serves names.
 */
export function normalizeDocNumber(input: string): DocNumberQuery {
  let s = String(input ?? '')
    .replace(INVISIBLE, '')
    .replace(ARABIC_DIGITS, (d) => String((d.charCodeAt(0) & 0xf) % 10))
    .trim();
  // The prefix: Latin letters, or the Arabic letters on the same keys.
  const lead = /^[\u0621-\u063A\u0641-\u064A\uFEF5-\uFEFC]+/.exec(s);
  if (lead) {
    const mapped = lead[0].replace(LAM_ALEF, 'B').replace(/[\u0621-\u064A]/g, (c) => ARABIC_KEYS[c] ?? '?');
    s = mapped + s.slice(lead[0].length);
  }
  s = s.replace(DASHES, '-').replace(/^-+|-+$/g, '').toUpperCase();
  const m = /^([A-Z]{2,5})-?(?:(\d{4})-)?(\d{1,9})$/.exec(s);
  if (!m) return { ok: false };
  const [, prefix, year, digits] = m;
  const n = Number(digits);
  if (!Number.isSafeInteger(n) || n < 1) return { ok: false };
  const seq = String(n).padStart(5, '0');
  return { ok: true, prefix, year: year ?? null, seq, number: year ? `${prefix}-${year}-${seq}` : null };
}
