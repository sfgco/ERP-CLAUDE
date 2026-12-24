import { registerRecordAccess, registerRecordPageAccess } from '../../core/access/registry';
import { registerJob } from '../../core/jobs/registry';
import { registerRecordResolver } from '../../core/records/resolvers';
import { registerNumberLookup, singleHit } from '../../core/records/numberSearch';
import { registerTagRenamer } from '../../core/tags/service';
import { registerTaskSourceResolver } from '../../core/tasks/service';
import { registerSharedCalendarLink } from '../../core/calendar/sharedRules';
import { objectIdsOf, openOn, registerCodedDocumentAccess } from '../../core/coding';
import { SALES_CODING_DOCUMENT_TYPES } from '@eayni/shared';
import {
  permissionOn,
  registerCustomerContractsReader,
  registerCustomerCreatedHook,
  registerLeadConvertedHook,
  registerOpportunityCustomersReader,
  registerOwnerChangeHook,
} from '../crm/service';
import { Opportunity } from './model';
import { SalesRequest } from './requests.model';
import { canAccessRequest, runAssetReturnReminders, runRequestOverdueAlerts } from './requests.service';
import { canAccessQuote, openableQuoteIds } from './quotes.service';
import { Quote, SalesOrder } from './quotes.model';
import { canAccessContract, openableContractIds, runContractAlerts } from './contracts.service';
import { CooperationCertificate, SalesContract } from './contracts.model';
import { canAccessLibraryDoc, weeklyFigures } from './management.service';
import { registerSummarySource } from '../../core/insights/weeklySummary';
import { registerSalesReports } from './reports';
import { customerContractStates, customersInContractState } from './customerFile';
import { financeMayReadSource } from '../ops/share';
import { registerSalesStaleSources } from './stale';
import { registerReceiptHandler } from '../sustainability/weightsPort';
import { onScrapReceipt } from './scrapOps';
import {
  mayReadContractInCalendar,
  salesContractCalendarConditions,
  salesRequestCalendarConditions,
} from './calendarShare';
import {
  canAccessOpportunity,
  createOpportunityIn,
  followCustomerTransfer,
  opportunityCustomerIds,
  runOpportunityFollowUps,
} from './service';

let registered = false;
/** Wire the Sales module into the platform and the CRM hooks. Idempotent. */
export function registerSalesModule(): void {
  if (registered) return;
  registered = true;
  registerRecordAccess('opportunity', (req, id) => canAccessOpportunity(req, id));
  const resolve = async (idOrNumber: string) => {
    const o = await Opportunity.findOne({
      deletedAt: null,
      $or: [
        ...(/^[0-9a-f]{24}$/i.test(idOrNumber) ? [{ _id: idOrNumber }] : []),
        { number: idOrNumber.toUpperCase() },
      ],
    })
      .select('number title')
      .lean();
    return o ? { id: String(o._id), label: `${o.number} — ${o.title}` } : null;
  };
  registerRecordResolver('opportunity', resolve);
  // The search by number [DECISIONS §45 Q15–Q19]: Sales' records, each behind its own access check.
  registerNumberLookup('opportunity', 'sales', singleHit(resolve));
  registerTaskSourceResolver('opportunity', resolve);
  // «عميل جديد / فرصة بيعية جديدة»: the first opportunity is created with the customer, in the same transaction.
  registerCustomerCreatedHook(async ({ customer, input, req, session }) => {
    if (!input.opportunity) return;
    await createOpportunityIn(
      session,
      req,
      {
        customerId: String(customer._id),
        ...input.opportunity,
        serviceType: input.opportunity.serviceType as never,
        leadId: input.leadId,
      },
      { _id: customer.ownerUserId, departmentId: customer.departmentId },
    );
  });
  registerLeadConvertedHook(async ({ lead, customerId, input, req, session }) => {
    if (!input.createOpportunity) return;
    await createOpportunityIn(
      session,
      req,
      {
        customerId,
        title: input.opportunityTitle ?? lead.interest,
        expectedValueHalalas: input.expectedValueHalalas,
        leadId: String(lead._id),
      },
      { _id: lead.assigneeUserId ?? req.auth.user._id, departmentId: req.auth.user.departmentId },
    );
  });
  registerOwnerChangeHook((args) => followCustomerTransfer(args));
  // «الفرص البيعية» on the customers list: the customers of the opportunities the caller may see [DECISIONS §42 Q38].
  registerOpportunityCustomersReader(async (req, q) => {
    const eff = await permissionOn(req, 'sales.opportunities', 'view');
    return eff
      ? opportunityCustomerIds(req.auth.user, { resource: 'sales.opportunities', action: 'view', ...eff }, q)
      : null;
  });
  // «حالة العقد» on the customers list: over the contracts the caller may see [DECISIONS §42 Q13].
  registerCustomerContractsReader({ states: customerContractStates, customersIn: customersInContractState });
  registerTagRenamer(async (scope, from, to) => {
    if (scope !== 'sales') return;
    if (to)
      await Opportunity.updateMany(
        { tags: from },
        { $set: { 'tags.$[t]': to } },
        { arrayFilters: [{ t: from }] },
      );
    else await Opportunity.updateMany({ tags: from }, { $pull: { tags: from } });
  });
  registerJob('sales.followups', (now) => runOpportunityFollowUps(now), 'frequent');
  // Service requests [SAL §5, §6]: files and comments hang on the request; tasks and calendar events link to it.
  // O4 [OPS §4; DECISIONS §28 Q9]: Finance also opens the files of a request Operations reported to it as executed
  // (the receipt report and proof of the final visit belong to the request).
  registerRecordAccess('sales_request', async (req, id) => (await canAccessRequest(req, id)) || (await financeMayReadSource(req, id)));
  // QA-c SAL-4, OPS-3: the request's page is the request's readers' (`loadFor`), without Finance's door to the files.
  registerRecordPageAccess('sales_request', (req, id) => canAccessRequest(req, id));
  const resolveRequest = async (idOrNumber: string) => {
    const r = await SalesRequest.findOne({
      deletedAt: null,
      $or: [
        ...(/^[0-9a-f]{24}$/i.test(idOrNumber) ? [{ _id: idOrNumber }] : []),
        { number: idOrNumber.toUpperCase() },
      ],
    })
      .select('number title')
      .lean();
    return r ? { id: String(r._id), label: `${r.number} — ${r.title}` } : null;
  };
  registerRecordResolver('sales_request', resolveRequest);
  registerNumberLookup('sales_request', 'sales', singleHit(resolveRequest));
  registerTaskSourceResolver('sales_request', resolveRequest);
  // «الطلبات الواقفة» [DECISIONS §45 Q7, Q8; INSIGHTS_PLAN §3.5].
  registerSalesStaleSources();
  // I9 part 3a [INSIGHTS_PLAN §3.6; DECISIONS §45 Q30]: «الملخص الأسبوعي» reads the dashboard's period cards at the
  // department's reach — the Sales manager's — since the job has no caller.
  registerSummarySource({ department: 'sales', figures: (week, now) => weeklyFigures(week, now) });
  // A corrected weight on a scrap request reaches the weight Sales copied [OPS_REVIEW_PLAN §3.6 finding 4].
  registerReceiptHandler('sales_request', onScrapReceipt);
  registerTagRenamer(async (scope, from, to) => {
    if (scope !== 'sales') return;
    if (to)
      await SalesRequest.updateMany(
        { tags: from },
        { $set: { 'tags.$[t]': to } },
        { arrayFilters: [{ t: from }] },
      );
    else await SalesRequest.updateMany({ tags: from }, { $pull: { tags: from } });
  });
  registerJob('sales.requests.overdue', (now) => runRequestOverdueAlerts(now), 'frequent');
  // Quotes and contracts [SAL §6.3, §7]: files hang on them; contract alerts run daily.
  registerRecordAccess('quote', (req, id) => canAccessQuote(req, id));
  registerRecordAccess('sales_contract', (req, id) => canAccessContract(req, id));
  const resolveQuote = async (idOrNumber: string) => {
    const q = await Quote.findOne({
      deletedAt: null,
      $or: [
        ...(/^[0-9a-f]{24}$/i.test(idOrNumber) ? [{ _id: idOrNumber }] : []),
        { number: idOrNumber.toUpperCase() },
      ],
    })
      .select('number')
      .lean();
    return q ? { id: String(q._id), label: q.number } : null;
  };
  registerRecordResolver('quote', resolveQuote);
  // A sales order (`SO-`) has no page of its own: it opens on its quote, behind the quote's check (I2).
  registerNumberLookup('quote', 'sales', async (n) => {
    if (n.startsWith('SO-')) {
      const o = await SalesOrder.findOne({ number: n }).select('number quoteId').lean();
      return o ? [{ id: String(o.quoteId), label: o.number }] : [];
    }
    const q = await resolveQuote(n);
    return q ? [q] : [];
  });
  const resolveContract = async (idOrNumber: string) => {
    const c = await SalesContract.findOne({
      deletedAt: null,
      $or: [
        ...(/^[0-9a-f]{24}$/i.test(idOrNumber) ? [{ _id: idOrNumber }] : []),
        { number: idOrNumber.toUpperCase() },
      ],
    })
      .select('number')
      .lean();
    return c ? { id: String(c._id), label: c.number } : null;
  };
  registerRecordResolver('sales_contract', resolveContract);
  // I2: a cooperation certificate (`CRT-`) opens on its contract, behind the contract's check.
  registerNumberLookup('sales_contract', 'sales', async (n) => {
    if (n.startsWith('CRT-')) {
      const c = await CooperationCertificate.findOne({ number: n }).select('number contractId').lean();
      return c ? [{ id: String(c.contractId), label: c.number }] : [];
    }
    const c = await resolveContract(n);
    return c ? [c] : [];
  });
  registerJob('sales.contracts.alerts', (now) => runContractAlerts(now), 'daily');
  // «سجل الترميز» [DECISIONS §52 ز]: a number's link opens for whoever opens its document's page — the page's own checks,
  // one query per type. A cooperation certificate opens on its contract's page, behind the contract's check.
  registerCodedDocumentAccess(SALES_CODING_DOCUMENT_TYPES.contract, async (req, ids) =>
    openOn(await openableContractIds(req, ids)),
  );
  registerCodedDocumentAccess(SALES_CODING_DOCUMENT_TYPES.quote, async (req, ids) =>
    openOn(await openableQuoteIds(req, ids)),
  );
  registerCodedDocumentAccess(SALES_CODING_DOCUMENT_TYPES.certificate, async (req, ids) => {
    const certs = await CooperationCertificate.find({ _id: { $in: objectIdsOf(ids) } })
      .select('contractId')
      .lean();
    const open = await openableContractIds(req, certs.map((c) => String(c.contractId)));
    return openOn(certs.filter((c) => open.has(String(c.contractId))).map((c) => String(c._id)));
  });
  // «التقويم المشترك» by the linked request [EP §13; DECISIONS §40 Q23]: what holds for a linked request or contract, and
  // who reads it there; a request's readers are its record access, a contract's add the readers of its request.
  registerSharedCalendarLink('sales_request', { conditions: salesRequestCalendarConditions });
  registerSharedCalendarLink('sales_contract', {
    conditions: salesContractCalendarConditions,
    mayRead: mayReadContractInCalendar,
  });
  // Documents library [SAL §8.2]: the PDF hangs on its library row; old versions stay readable.
  registerRecordAccess('sales_library', (req, id) => canAccessLibraryDoc(req, id));
  // Reports [SAL §12]: the five groups on the core export builder.
  registerSalesReports();
  registerJob('sales.assetreturn.reminders', (now) => runAssetReturnReminders(now), 'frequent');
}
