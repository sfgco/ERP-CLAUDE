import type { RoleDefinition } from '@eayni/shared';
import { registerFinanceStaleSource } from './stale';
import { registerSummarySource } from '../../core/insights/weeklySummary';
import { weeklyFigures } from './dashboard.service';
import { registerRecordAccess, registerRecordLock, registerSensitiveOwnerType, registerSensitiveViewer } from '../../core/access/registry';
import { registerExpiryRecipients } from '../../core/documents/service';
import { registerJob } from '../../core/jobs/registry';
import { PARTY_BANK_OWNER, canAccessBankChange, mayEditParties } from '../../core/parties/finance.service';
import { registerRecordResolver } from '../../core/records/resolvers';
import { registerNumberLookup, singleHit } from '../../core/records/numberSearch';
import { finReach, financeUserIds, hasRole } from './access';
import { SELLER_LOGO_OWNER } from './seller';
import { canAccessCase, runReviewLateAlerts } from './cases.service';
import { FinCase } from './cases.model';
import { FinReceipt } from './receipts.model';
import { canAccessCustodyFiles, runCustodyAlerts } from './custody.service';
import { canAccessPaymentFiles, runDueAlerts } from './payments.service';
import { Invoice } from './invoices.model';
import { canAccessInvoice, runInvoiceOverdueAlerts } from './invoices.service';
import { registerFinanceReports } from './reports';
import { registerRevenueReports } from './revenueReports';
import { canAccessFinRequest, finRequestLabel } from './requests.service';
import { FinRequest, FinStatement } from './requests.model';
import { canAccessFinStatement } from './statements.service';

export { financeRelations } from './access';
export { FINANCE_WORKFLOWS } from './workflows';
export { ensureDepartmentCostCentres } from './lists.service';

/**
 * Finance [FIN]. Phase 0 (DECISIONS §20 Q14) was the invoice register; phase 1 (DECISIONS §29) adds the department
 * financial request, statements, delegates, the Finance side of the party master, the inbox over every source with
 * review and approval (F2), the payments ledger with the expense register, the dues and custody (F3), and the
 * dashboard, the reports, the archive and the export file for the accounting program (F4).
 */
let registered = false;
export function registerFinanceModule(): void {
  // «الطلبات الواقفة» [DECISIONS §45 Q7, Q8; INSIGHTS_PLAN §3.5].
  registerFinanceStaleSource();
  if (registered) return;
  registered = true;
  // I9 part 3a [INSIGHTS_PLAN §3.6; DECISIONS §45 Q30]: «الملخص الأسبوعي» reads the dashboard's period cards in the
  // executive's view; «مدير المالية» reads it as the department's manager.
  registerSummarySource({ department: 'finance', figures: (week) => weeklyFigures(week), managerRoles: ['finance_manager'] });
  registerRecordAccess('invoice', (req, id) => canAccessInvoice(req, id));
  registerSensitiveOwnerType('invoice');
  const resolveInvoice = async (idOrNumber: string) => {
    const i = await Invoice.findOne({
      deletedAt: null,
      $or: [
        ...(/^[0-9a-f]{24}$/i.test(idOrNumber) ? [{ _id: idOrNumber }] : []),
        { number: idOrNumber.toUpperCase() },
        { externalNumber: idOrNumber },
      ],
    })
      .select('number externalNumber')
      .lean();
    return i ? { id: String(i._id), label: i.number ? `${i.number} (${i.externalNumber})` : 'مسودة فاتورة' } : null;
  };
  registerRecordResolver('invoice', resolveInvoice);
  // The search by number [DECISIONS §45 Q15–Q19]: the system's own number only (the program's number stays in
  // Finance's own search — Q15), so a draft without a number is never found.
  registerNumberLookup('invoice', 'finance', async (n) => {
    const i = await Invoice.findOne({ deletedAt: null, number: n }).select('number externalNumber').lean();
    return i ? [{ id: String(i._id), label: `${i.number} (${i.externalNumber ?? ''})` }] : [];
  });
  registerJob('finance.invoices.overdue', (now) => runInvoiceOverdueAlerts(now), 'daily');

  // F1 [FIN §3, §4, §8]: files and comments on a request or a statement follow whoever may read it.
  registerRecordAccess('fin_request', (req, id) => canAccessFinRequest(req, id));
  registerRecordAccess('fin_statement', (req, id) => canAccessFinStatement(req, id));
  registerRecordResolver('fin_request', finRequestLabel);
  registerNumberLookup('fin_request', 'finance', singleHit(finRequestLabel));
  registerNumberLookup('fin_statement', 'finance', async (n) => {
    const st = await FinStatement.findOne({ deletedAt: null, number: n }).select('number').lean();
    return st ? [{ id: String(st._id), label: st.number }] : [];
  });
  // Finance's file over another department's record carries the source's number (INSIGHTS_PLAN §4.2): a Finance user
  // searching that number opens Finance's review page. Finance's own request is found as itself, not twice.
  registerRecordAccess('fin_case', (req) => canAccessCase(req));
  registerNumberLookup('fin_case', 'finance', async (n) => {
    const cases = await FinCase.find({ number: n, sourceType: { $ne: 'fin_request' } }).select('number title sourceType sourceId').lean();
    return cases.map((c) => ({ id: String(c._id), linkId: String(c.sourceId), sub: c.sourceType, label: `${c.number} — ${c.title ?? ''}` }));
  });
  // Party documents [FIN §8 «المستندات»]: the Finance roles; the executive reads. The IBAN letter and the proof of a
  // bank change are sensitive — Finance only, every download audited (FIN §13 «الحسابات البنكية»).
  registerRecordAccess('party', async (req) => (await mayEditParties(req)) || (req.method === 'GET' && hasRole(req.auth.user, 'executive')));
  registerSensitiveViewer('party', (req) => mayEditParties(req));
  registerRecordAccess(PARTY_BANK_OWNER, (req) => canAccessBankChange(req));
  registerSensitiveOwnerType(PARTY_BANK_OWNER);
  registerExpiryRecipients('party', () => financeUserIds());
  // F2 [Q17]: the review target, told once per file — silent while the setting is empty.
  registerJob('finance.review.late', (now) => runReviewLateAlerts(now), 'frequent');
  // F3 [FIN §6 ب, §13; Q8, Q13, Q17]: a payment's proof and a custody's return proof are for the Finance roles and
  // the executive — a transfer receipt shows bank details; every download is audited.
  registerRecordAccess('fin_payment', (req) => canAccessPaymentFiles(req));
  registerSensitiveOwnerType('fin_payment');
  registerRecordAccess('fin_custody', (req) => canAccessCustodyFiles(req));
  registerSensitiveOwnerType('fin_custody');
  // F6 [FIN §7 أ; DECISIONS §30 Q5]: a receipt's proof is for the Finance roles and the executive, and is never deleted.
  registerRecordAccess('fin_receipt', async (req) => req.auth.roleCodes.some((c) => ['finance_staff', 'finance_manager', 'executive'].includes(c)));
  // I2 [DECISIONS §45 Q15–Q19]: a receipt («سند قبض») opens on its page, for the Finance roles and the executive.
  registerNumberLookup('fin_receipt', 'finance', async (n) => {
    const r = await FinReceipt.findOne({ number: n }).select('number').lean();
    return r ? [{ id: String(r._id), label: r.number }] : [];
  });
  registerSensitiveOwnerType('fin_receipt');
  registerRecordLock('fin_receipt', async () => true);
  // R6 [DECISIONS §39, §42 Q14]: the logo of «البيانات الرسمية للجمعية» is read by whoever reads Finance's settings; the
  // documents carry it inline. A logo once used is kept, like what was sent with it.
  registerRecordAccess(SELLER_LOGO_OWNER, async (req) => (await finReach(req)).reader);
  registerRecordLock(SELLER_LOGO_OWNER, async () => true);
  // «تنبيهات … قبل موعد الاستحقاق وبعد تجاوز موعد الاستحقاق» [FIN §13]; the custody deadline (silent while empty).
  registerJob('finance.payables.due', (now) => runDueAlerts(now), 'daily');
  registerJob('finance.custody.overdue', (now) => runCustodyAlerts(now), 'daily');
  // F4 [FIN §9]: the reports, on the core export builder.
  registerFinanceReports();
  // F4 [FIN §13 «أرشيف إلكتروني للمستندات»; Q16]: what is archived keeps its files — a closed request, a complete
  // statement, and every proof of the append-only payments ledger. Nothing is deleted, by its uploader or anyone.
  const oid = /^[0-9a-f]{24}$/i;
  registerRecordLock('fin_request', async (id) => oid.test(id) && !!(await FinRequest.exists({ _id: id, state: 'closed' })));
  registerRecordLock('fin_statement', async (id) => oid.test(id) && !!(await FinStatement.exists({ _id: id, state: 'completed' })));
  registerRecordLock('fin_payment', async () => true);
  // Phase 2, F5 [FIN §7 ب; DECISIONS §30]: the register of issued invoices on the export builder. An issued invoice's
  // files (the program's PDF) are kept: nothing is removed once the invoice is recorded.
  registerRevenueReports();
  registerRecordLock('invoice', async (id) => oid.test(id) && !!(await Invoice.exists({ _id: id, status: { $nin: ['draft', 'discarded'] } })));
}

/** Grants the Finance roles need for the register; merged into the core Finance role definitions by the baseline. */
export const FINANCE_INVOICE_GRANTS: RoleDefinition['grants'] = [
  { resource: 'finance.invoices', actions: ['view', 'create', 'edit', 'export'], scope: 'all' },
  { resource: 'sales.quotes', actions: ['view'], scope: 'all' },
  { resource: 'sales.contracts', actions: ['view'], scope: 'all' },
  { resource: 'sales.pricelist', actions: ['view'], scope: 'all' },
];

/**
 * Phase-1 grants [FIN §12]. They describe the roles on the roles page and gate the navigation; the services enforce
 * the rules themselves on role codes and user ids (segregation of duties never depends on an editable grant).
 */
export const FINANCE_GRANTS = (roleCode: string): RoleDefinition['grants'] => [
  { resource: 'finance.requests', actions: ['view'], scope: 'all' },
  { resource: 'finance.statements', actions: ['view'], scope: 'all' },
  { resource: 'finance.inbox', actions: roleCode === 'finance_manager' ? ['view', 'edit', 'approve'] : ['view', 'edit'], scope: 'all' },
  { resource: 'finance.settings', actions: roleCode === 'finance_manager' ? ['view', 'edit'] : ['view'], scope: 'all' },
  { resource: 'finance.payments', actions: ['view', 'create', 'edit'], scope: 'all' },
  // F4 [FIN §9, §13; Q1]: the reports, the archive and the export file for the accounting program.
  { resource: 'finance.reports', actions: ['view', 'export'], scope: 'all' },
  // F8 [FIN §9; DECISIONS §30 Q15]: the revenue side, read within the caller's own `finance.invoices` reach.
  { resource: 'finance.revenueReports', actions: ['view', 'export'], scope: 'all' },
  { resource: 'finance.archive', actions: ['view'], scope: 'all' },
  { resource: 'finance.ledgerExport', actions: ['view', 'create', 'export'], scope: 'all' },
  // The Finance manager's core role already carries the export builder; the Finance employee gains it here.
  ...(roleCode === 'finance_staff' ? [{ resource: 'exports', actions: ['view', 'create'], scope: 'all' } as RoleDefinition['grants'][number]] : []),
  { resource: 'documents', actions: ['view', 'create', 'edit'], scope: 'all' },
];
/** «مدير القسم: رفع الفواتير والمطالبات ومتابعة طلبات قسمه» [FIN §12]. */
export const FINANCE_DEPARTMENT_MANAGER_GRANTS: RoleDefinition['grants'] = [
  { resource: 'finance.requests', actions: ['view', 'create', 'edit'], scope: 'department' },
  { resource: 'finance.statements', actions: ['view', 'create', 'edit'], scope: 'department' },
  // F4: «تقرير الأقسام» and the archive of their own department only — the report scopes itself to what they manage.
  { resource: 'finance.reports', actions: ['view', 'export'], scope: 'department' },
  { resource: 'finance.archive', actions: ['view'], scope: 'department' },
];
/** «الإدارة التنفيذية: الاطلاع والاعتماد حسب الصلاحيات المعتمدة» [FIN §12]; the matrix and the limits are hers to edit (Q3). */
export const FINANCE_EXECUTIVE_GRANTS: RoleDefinition['grants'] = [
  { resource: 'finance.requests', actions: ['view'], scope: 'all' },
  { resource: 'finance.statements', actions: ['view'], scope: 'all' },
  { resource: 'finance.inbox', actions: ['view', 'approve'], scope: 'all' },
  { resource: 'finance.settings', actions: ['view', 'edit'], scope: 'all' },
  { resource: 'finance.payments', actions: ['view'], scope: 'all' },
  { resource: 'finance.reports', actions: ['view', 'export'], scope: 'all' },
  { resource: 'finance.revenueReports', actions: ['view', 'export'], scope: 'all' },
  { resource: 'finance.archive', actions: ['view'], scope: 'all' },
];
