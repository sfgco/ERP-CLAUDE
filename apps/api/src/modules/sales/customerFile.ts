import { Types } from 'mongoose';
import {
  COLLECTION_STATE_AR,
  QUOTE_STATE_AR,
  SALES_CONTRACT_STATE_AR,
  SALES_REQUEST_STATE_AR,
  SALES_SERVICE_TYPE_AR,
  customerContractState,
  type SalesServiceType,
} from '@eayni/shared';
import { notFound } from '../../core/http/errors';
import { actorFrom, type AuthedRequest } from '../../core/http/context';
import { recordAudit } from '../../core/audit/service';
import { canAccessCustomer, customerPartyId, permissionOn } from '../crm/service';
import { invoiceFacts } from '../finance/invoices.service';
import { certificatesForCustomerFile } from '../sustainability/share';
import { customerDocumentCodes, documentsAwaitingCode } from './coding';
import { CooperationCertificate, SalesContract } from './contracts.model';
import { contractScopeFilter } from './contracts.service';
import { Quote, SalesOrder } from './quotes.model';
import { quoteScopeFilter } from './quotes.service';
import { SalesRequest } from './requests.model';
import { routesOf, visibilityFilter } from './requests.service';
import type { FieldsOf } from '../../db';

/**
 * The customer file's «العقود والمستندات» [SAL §4, §6.3, §7.3; DECISIONS §42 Q13, Q16, Q17]: the customer's contracts
 * with their state, quotes, requests with «مسار الطلب», orders, and invoices with their collection state — each read
 * from its own list under the caller's own scope on that list, each row opening its own page. Nothing is copied into
 * the file, and the invoices are Finance's, read-only (golden rule 5). A list the caller may not see comes back null.
 */
const DAY = 86_400_000;
const LIMIT = 100;

/** «حالة العقد» of each customer, over the contracts the caller may see (Q13); null when he may see none. */
export async function customerContractStates(req: AuthedRequest, customerIds: unknown[]) {
  const base = await contractScopeFilter(req);
  if (!base) return null;
  const ids = customerIds.map((c) => new Types.ObjectId(String(c)));
  const rows = await SalesContract.find({ ...base, customerId: { $in: ids } })
    .select('customerId state')
    .lean();
  const states = new Map<string, string[]>();
  for (const r of rows)
    states.set(String(r.customerId), [...(states.get(String(r.customerId)) ?? []), r.state]);
  const out = new Map<string, string>();
  for (const [k, v] of states) {
    const s = customerContractState(v);
    if (s) out.set(k, s);
  }
  return out;
}
/** The customers whose standing contract state is `state` — or, for `none`, those with a contract (to leave out). */
export async function customersInContractState(req: AuthedRequest, state: string) {
  const base = await contractScopeFilter(req);
  if (!base) return null;
  if (state === 'none') return { ids: await SalesContract.distinct('customerId', base), none: true };
  // `state` is the report filter's text; a state the schema does not list matches no contract.
  const candidates = await SalesContract.distinct('customerId', {
    ...base,
    state: state as FieldsOf<typeof SalesContract>['state'],
  });
  const standing = await customerContractStates(req, candidates);
  return { ids: candidates.filter((c) => standing?.get(String(c)) === state), none: false };
}

export async function customerDocuments(req: AuthedRequest, customerId: string) {
  if (!Types.ObjectId.isValid(customerId) || !(await canAccessCustomer(req, customerId)))
    throw notFound('العميل غير موجود');
  const cid = new Types.ObjectId(customerId);
  const [contractView, contractEdit, quoteView, quoteEdit, requestView, invoiceEff, quoteCreate] =
    await Promise.all([
      contractScopeFilter(req),
      contractScopeFilter(req, 'edit'),
      quoteScopeFilter(req),
      quoteScopeFilter(req, 'edit'),
      visibilityFilter(req),
      permissionOn(req, 'finance.invoices', 'view'),
      permissionOn(req, 'sales.quotes', 'create'),
    ]);
  const now = Date.now();
  const [contracts, quotes, orders, requests, invoices] = await Promise.all([
    contractView
      ? SalesContract.find({ ...contractView, customerId: cid })
          .sort({ endDate: -1 })
          .limit(LIMIT)
          .lean()
      : null,
    quoteView
      ? Quote.find({ ...quoteView, customerId: cid })
          .sort({ createdAt: -1 })
          .limit(LIMIT)
          .lean()
      : null,
    quoteView
      ? SalesOrder.find({ ...quoteView, customerId: cid })
          .sort({ createdAt: -1 })
          .limit(LIMIT)
          .lean()
      : null,
    requestView
      ? SalesRequest.find({ deletedAt: null, ...requestView, customerId: cid })
          .sort({ lastActivityAt: -1 })
          .limit(LIMIT)
          .lean()
      : null,
    invoiceEff ? invoiceFacts(req, invoiceEff, { customerId }) : null,
  ]);
  const routes = requests ? await routesOf(requests) : new Map();
  // «مستندات العميل» [DECISIONS §52 ح]: every code of the customer's documents the caller may see on their own lists
  // (all of them, not only the hundred newest above), read from «سجل الترميز»; Sustainability's certificates to the
  // entity of the customer's party come from its own module, for a reader it lets see them.
  const [codeQuotes, codeContracts, partyId] = await Promise.all([
    quoteView
      ? Quote.find({ ...quoteView, customerId: cid })
          .select('_id number state code version')
          .lean()
      : null,
    contractView
      ? SalesContract.find({ ...contractView, customerId: cid })
          .select('_id number state code')
          .lean()
      : null,
    customerPartyId(customerId),
  ]);
  const [codeCertificates, susCertificates] = await Promise.all([
    codeContracts
      ? CooperationCertificate.find({
          customerId: cid,
          contractId: { $in: codeContracts.map((c) => c._id) },
        })
          .select('_id number contractId')
          .lean()
      : null,
    partyId ? certificatesForCustomerFile(req, partyId) : null,
  ]);
  const quoteRefs =
    codeQuotes?.map((q) => ({
      id: String(q._id),
      number: q.number,
      state: q.state,
      code: q.code ?? null,
      version: q.version,
    })) ?? null;
  const contractRefs =
    codeContracts?.map((c) => ({
      id: String(c._id),
      number: c.number,
      state: c.state,
      code: c.code ?? null,
    })) ?? null;
  const codes = await customerDocumentCodes({
    quotes: quoteRefs,
    contracts: contractRefs,
    certificates:
      codeCertificates?.map((c) => ({
        id: String(c._id),
        number: c.number,
        contractId: String(c.contractId),
      })) ?? null,
    susCertificates,
  });
  const codesPending = documentsAwaitingCode({ quotes: quoteRefs, contracts: contractRefs });
  // «طلب فوترة» from the file (Q17): what the caller may mark ready — an order with a remainder, a contract with
  // schedule entries done and not yet invoiced — read with the same rules the order and contract pages use.
  const editableOrders = new Set(
    quoteEdit && orders
      ? (
          await SalesOrder.find({ ...quoteEdit, _id: { $in: orders.map((o) => o._id) } })
            .select('_id')
            .lean()
        ).map((o) => String(o._id))
      : [],
  );
  const editableContracts = new Set(
    contractEdit && contracts
      ? (
          await SalesContract.find({ ...contractEdit, _id: { $in: contracts.map((c) => c._id) } })
            .select('_id')
            .lean()
        ).map((c) => String(c._id))
      : [],
  );
  const billing = (b?: { at?: Date | null; byName?: string | null; note?: string | null } | null) =>
    b?.at ? { at: b.at, byName: b.byName ?? '', note: b.note ?? '' } : null;
  await recordAudit(actorFrom(req), {
    action: 'view',
    resource: 'crm.customers',
    resourceId: customerId,
    meta: { customerDocuments: true },
  });
  return {
    codes,
    codesPending,
    contractState: contracts ? customerContractState(contracts.map((c) => c.state)) : null,
    contracts:
      contracts?.map((c) => ({
        _id: String(c._id),
        number: c.number,
        code: c.code ?? null, // NUM2 [DECISIONS §47]: the official code, once «ساري»
        contractType: c.contractType ?? null,
        state: c.state,
        stateAr: SALES_CONTRACT_STATE_AR[c.state as keyof typeof SALES_CONTRACT_STATE_AR] ?? c.state,
        startDate: c.startDate,
        endDate: c.endDate,
        daysLeft: Math.ceil((c.endDate.getTime() - now) / DAY),
      })) ?? null,
    quotes:
      quotes?.map((q) => ({
        _id: String(q._id),
        number: q.number,
        code: q.code ?? null, // NUM2: the official code, from the approval on
        version: q.version,
        state: q.state,
        stateAr: QUOTE_STATE_AR[q.state],
        totalHalalas: q.totalHalalas,
        validUntil: q.validUntil ?? null,
        sentAt: q.sentAt ?? null,
        directSale: !!q.directSale,
        requestId: q.requestId ? String(q.requestId) : null,
      })) ?? null,
    requests:
      requests?.map((r) => ({
        _id: String(r._id),
        number: r.number,
        type: r.type,
        typeAr: SALES_SERVICE_TYPE_AR[r.type as SalesServiceType] ?? r.type,
        state: r.state,
        stateAr: SALES_REQUEST_STATE_AR[r.state] ?? r.state,
        holder: r.holder,
        route: routes.get(String(r._id)) ?? null,
      })) ?? null,
    orders:
      orders?.map((o) => ({
        _id: String(o._id),
        number: o.number,
        quoteId: String(o.quoteId),
        state: o.state,
        totalHalalas: o.totalHalalas,
        invoicedHalalas: o.invoicedHalalas ?? 0,
        remainingHalalas: o.totalHalalas - (o.invoicedHalalas ?? 0),
        billingRequest: billing(o.billingRequest),
        canRequestBilling:
          editableOrders.has(String(o._id)) &&
          ['open', 'partially_invoiced'].includes(o.state) &&
          (o.invoicedHalalas ?? 0) < o.totalHalalas,
      })) ?? null,
    contractsToBill:
      contracts
        ?.filter((c) => c.state !== 'draft' && editableContracts.has(String(c._id)))
        .map((c) => ({
          _id: String(c._id),
          number: c.number,
          entries: c.schedule.filter((e) => e.status === 'done' && !e.invoiceId).length,
          billingRequest: billing(c.billingRequest),
        }))
        .filter((c) => c.entries > 0) ?? null,
    invoices:
      invoices?.map((i) => ({
        _id: String(i._id),
        number: i.number ?? null,
        externalNumber: i.externalNumber ?? null,
        issueDateTime: i.issueDateTime ?? null,
        dueDate: i.dueDate ?? null,
        totalHalalas: i.totalHalalas,
        collectedHalalas: i.collectedHalalas ?? 0,
        remainingHalalas: i.remainingHalalas ?? 0,
        collectionState: i.collectionState,
        collectionStateAr: COLLECTION_STATE_AR[i.collectionState as keyof typeof COLLECTION_STATE_AR] ?? '',
      })) ?? null,
    canDirectSale: !!quoteCreate,
  };
}
