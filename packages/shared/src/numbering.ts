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
