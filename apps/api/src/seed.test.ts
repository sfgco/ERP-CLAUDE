import { describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { seed } from './seed';
import { GovNote, GovNotice } from './modules/governance/model';
import { Target } from './core/targets/model';
import { Employee } from './modules/hr/model';
import { HrRequest } from './modules/hr/requests.model';
import { Customer } from './modules/crm/model';
import { Opportunity } from './modules/sales/model';
import { MktCampaign, MktContentItem, MktPlan, MktProject } from './modules/marketing/model';
import { MKT_PROJECT_STATES, PRC_INVOICE_OF_FIN } from '@eayni/shared';
import { OpsContainer, OpsJob, OpsTeam, OpsVehicle, OpsVisit } from './modules/ops/model';
import { Invoice } from './modules/finance/invoices.model';
import { FinReceipt } from './modules/finance/receipts.model';
import { FinCase } from './modules/finance/cases.model';
import { syncCases } from './modules/finance/cases.service';
import { readyQueue } from './modules/finance/invoiceDrafts.service';
import { PrcCase, PrcRequest } from './modules/procurement/model';
import { PrcQuote, PrcRfq, PrcSupplierRequest } from './modules/procurement/quotes.model';
import { PrcOrder, PrcOrderVersion, PrcReceipt } from './modules/procurement/orders.model';
import { PrcSupplierEvaluation } from './modules/procurement/evaluations.model';
import { FinRequest } from './modules/finance/requests.model';
import { FinPayment } from './modules/finance/payments.model';
import { User } from './core/auth/model';
import { roleCodesOf } from './core/rbac/service';
import type { AuthedRequest } from './core/http/context';
import type { RoleAssignment } from '@eayni/shared';

/**
 * The full seed on an empty database (HR prompt §0 "lessons from Sales"): two Sales seed bugs only showed up on a
 * fresh database, and a failing sample block must fail the seed instead of being logged and skipped. The test
 * database is wiped before every test by `test/setup.ts`, so this is exactly the fresh-install path.
 */
describe('seed on an empty database [HR prompt §0, SAL §17 المرحلة الخامسة]', () => {
  it('creates the whole sample set without swallowing an error, and a second run adds nothing', async () => {
    const r = await seed();
    expect(r.sampleEmployees).toBeGreaterThan(20);
    // Governance samples [GOV]: g2 three notices.
    expect(await GovNotice.countDocuments()).toBe(3);
    // POL-ADM-001 [DECISIONS §47 NUM2]: the approved documents carry the policy's codes; a draft and a review none.
    expect((await GovNotice.findOne({ type: 'circular' }).lean())?.code).toMatch(/^CIR-ADM-\d{4}-001$/);
    const { GovLetter } = await import('./modules/governance/letters.model');
    const { GovApprovedAttachment } = await import('./modules/governance/attachments.model');
    expect((await GovLetter.find({ state: 'approved' }).lean()).map((l) => l.outgoing?.label)).toEqual([expect.stringMatching(/^LTR-OUT-\d{4}-001$/)]);
    expect(await GovLetter.countDocuments({ state: { $ne: 'approved' }, outgoing: { $ne: null } })).toBe(0);
    expect((await GovApprovedAttachment.find().sort({ _id: 1 }).lean()).map((a) => a.code?.slice(0, 7) ?? null)).toEqual(['POL-DOC', 'REG-DOC', 'PRO-DOC', null]);
    // NUM2 [DECISIONS §47 NUM2 M4, M10]: two internal meetings' minutes approved through the service take MIN-MTG; the
    // second by its organizer as the department's manager.
    const { MeetingMinutes } = await import('./core/calendar/minutes.model');
    expect((await MeetingMinutes.find({ state: 'approved' }).sort({ code: 1 }).lean()).map((m) => [m.code, m.selfApproved])).toEqual([
      [expect.stringMatching(/^MIN-MTG-\d{4}-001$/), false],
      [expect.stringMatching(/^MIN-MTG-\d{4}-002$/), true],
    ]);
    // NUM2 G9 «الوارد» [DECISIONS §47 «الوارد» I10]: three registrations with their NTC-REC codes, one cancelled keeping its own.
    const { GovIncoming } = await import('./modules/governance/incoming.model');
    expect((await GovIncoming.find().sort({ code: 1 }).lean()).map((d) => [d.code.replace(/-\d{4}-/, '-YYYY-'), d.state])).toEqual([
      ['NTC-REC-YYYY-001', 'registered'],
      ['NTC-REC-YYYY-002', 'registered'],
      ['NTC-REC-YYYY-003', 'cancelled'],
    ]);
    expect(await GovNote.countDocuments()).toBe(2); // g3
    expect(await Target.countDocuments({ source: 'governance' })).toBe(3); // g4
    expect((await Target.findOne({ source: 'governance', measure: 'finance.revenue' }).lean())?.version).toBe(2); // the Sales manager's change
    expect(r.sampleLogins.length).toBeGreaterThan(10);
    const counts = {
      employees: await Employee.countDocuments(),
      requests: await HrRequest.countDocuments(),
      customers: await Customer.countDocuments(),
      opportunities: await Opportunity.countDocuments(),
      collections: (await mongoose.connection.db!.collections()).length,
    };
    expect(counts.employees).toBe(r.sampleEmployees);
    expect(counts.requests).toBeGreaterThan(5);
    // The S5 every-state block (the one that used to be skipped) reaches a customer «غير مهتم».
    expect(await Customer.countDocuments({ status: 'not_interested' })).toBeGreaterThan(0);
    expect(counts.opportunities).toBeGreaterThan(5);
    // Marketing M1: a project in every state, every plan state, published content, a report due and one overdue.
    expect((await MktProject.distinct('state')).sort()).toEqual([...MKT_PROJECT_STATES].sort());
    expect((await MktPlan.distinct('state')).sort()).toEqual(['approved', 'awaiting_executive', 'returned']);
    expect(await MktContentItem.countDocuments({ state: 'published' })).toBeGreaterThan(0);
    expect(await MktCampaign.countDocuments({ reportOverdueNotifiedAt: { $ne: null } })).toBe(1);
    // Operations [DECISIONS §28]: the intake covers Sales, Sustainability and Customer Service; the desk acted.
    expect((await OpsJob.distinct('sourceType')).sort()).toEqual(['cs_transfer', 'sales_request', 'sus_destruction', 'sus_initiative']);
    // O2: every §2.4 visit state, and the appointments of the thin stages taken over as visits.
    expect((await OpsVisit.distinct('state')).sort()).toEqual(['cancelled', 'confirmed', 'done', 'in_progress', 'not_done', 'postponed', 'scheduled']);
    expect(await OpsVisit.countDocuments({ 'migratedFrom.calendarEventId': { $exists: true } })).toBeGreaterThan(0);
    // O3: the registry in every status but «تم تسليمها» (a reservation, maintenance, out of service), two vehicles.
    expect((await OpsContainer.distinct('status')).sort()).toEqual(['available', 'maintenance', 'reserved', 'unfit']);
    expect(await OpsVehicle.countDocuments()).toBe(2);
    const ops = { jobs: await OpsJob.countDocuments(), teams: await OpsTeam.countDocuments(), visits: await OpsVisit.countDocuments(), containers: await OpsContainer.countDocuments() };
    expect(ops.teams).toBe(1);
    const marketing = { projects: await MktProject.countDocuments(), campaigns: await MktCampaign.countDocuments(), plans: await MktPlan.countDocuments() };

    // Finance F5 [DECISIONS §30]: drafts, an issued and sent invoice, a discarded draft, «أخرى» in its three states,
    // and «جاهز للفوترة» with an order (one with «طلب فوترة») and the approved initiative revenue.
    expect((await Invoice.distinct('status')).sort()).toEqual(['discarded', 'draft', 'issued']);
    expect(await Invoice.countDocuments({ externalNumber: 'PRG-SEED-0001', 'sendLog.0': { $exists: true } })).toBe(1);
    expect((await Invoice.find({ source: 'other', status: 'draft' }).lean()).map((i) => i.otherApproval?.decision ?? 'awaiting').sort()).toEqual(['approved', 'awaiting', 'rejected']);
    // Finance F6 [DECISIONS §30 Q5, Q12, Q18]: a receipt over two invoices, a reversal, «متأخر» with part collected, an
    // adopted phase-0 collection without proof; every invoice's collected amount equals its receipts less reversals.
    expect((await FinReceipt.distinct('kind')).sort()).toEqual(['receipt', 'reversal']);
    expect(await FinReceipt.countDocuments({ 'allocations.1': { $exists: true } })).toBeGreaterThanOrEqual(1);
    expect(await FinReceipt.countDocuments({ notes: 'سُجِّل قبل دفتر القبض — بلا إثبات' })).toBeGreaterThanOrEqual(1);
    expect(await Invoice.countDocuments({ collectionState: 'overdue', collectedHalalas: { $gt: 0 } })).toBeGreaterThanOrEqual(1);
    expect((await Invoice.distinct('collectionState', { status: 'issued' })).sort()).toEqual(expect.arrayContaining(['collected', 'due', 'overdue', 'partially_collected']));
    const net = new Map<string, number>();
    for (const r of await FinReceipt.find({}).lean()) for (const a of r.allocations) net.set(String(a.targetId), (net.get(String(a.targetId)) ?? 0) + (r.kind === 'reversal' ? -a.amountHalalas : a.amountHalalas));
    for (const i of await Invoice.find({ status: 'issued' }).lean()) expect(i.collectedHalalas, i.externalNumber).toBe(net.get(String(i._id)) ?? 0);
    const shahad = (await User.findOne({ email: 'shahad@eayni.local' }))!;
    const ready = await readyQueue({ auth: { user: shahad, roleCodes: await roleCodesOf(shahad.roles as RoleAssignment[], String(shahad.departmentId ?? '')) } } as unknown as AuthedRequest, {});
    expect(ready.counts.order).toBeGreaterThanOrEqual(2);
    expect(ready.counts.initiative).toBeGreaterThanOrEqual(1);
    expect(ready.items.some((r) => r.billingRequest && r.draftIds.length === 1)).toBe(true);
    // The owner's walk (point 7): a contract visit done and not invoiced, and a finished job with weights on an order —
    // one material linked to a price item, one not.
    expect(ready.counts.contract).toBeGreaterThanOrEqual(1);
    expect(ready.counts.ops).toBeGreaterThanOrEqual(1);
    const job = ready.items.find((r) => r.kind === 'order' && r.opsJob)!;
    expect(job.opsJob?.materials.map((m) => [m.materialCode, m.kg, !!m.salesPriceItemId]).sort()).toEqual([['cardboard', 1400, true], ['clothes', 250, false]]);
    // Finance F7 [DECISIONS §30 Q6–Q9]: a credit note awaiting approval, an issued one whose excess is the customer's credit
    // (part applied, part asked back), a debit note partly collected, scrap sold (ready) and bought (at Finance), a
    // grant instalment and an unnamed donation; what remains on an invoice is its total less cash less credits.
    expect(await Invoice.countDocuments({ docType: 'credit_note', status: 'draft', 'otherApproval.decision': null })).toBe(1);
    const cn = await Invoice.findOne({ docType: 'credit_note', status: 'issued' }).lean();
    expect(cn).toMatchObject({ creditApplications: [expect.objectContaining({ amountHalalas: 20_000_00 })], refund: expect.objectContaining({ requestedHalalas: 10_000_00 }) });
    expect(cn!.creditAvailableHalalas).toBe(cn!.totalHalalas - 30_000_00);
    expect(await Invoice.countDocuments({ docType: 'debit_note', status: 'issued', collectionState: 'partially_collected' })).toBe(1);
    for (const i of await Invoice.find({ status: 'issued', docType: { $ne: 'credit_note' } }).lean())
      expect(i.remainingHalalas, i.externalNumber).toBe(i.totalHalalas - i.collectedHalalas - (i.adjustments ?? []).reduce((x, a) => x + (a.amountHalalas ?? 0), 0));
    expect(ready.counts.scrap).toBe(1);
    await syncCases();
    expect(await FinCase.countDocuments({ sourceType: 'sales_request', kind: 'payable' })).toBe(1);
    expect(await FinCase.countDocuments({ sourceType: 'customer_refund' })).toBe(1);
    expect((await FinReceipt.distinct('allocations.targetType')).sort()).toEqual(['donation', 'grant', 'invoice']);
    expect(await FinReceipt.countDocuments({ payerName: 'متبرع غير مسمى' })).toBe(1);
    const invoices = await Invoice.countDocuments();
    const receipts = await FinReceipt.countDocuments();
    // Procurement P1 [DECISIONS §31]: a purchase request in every P1 state, one past its need date, a buyer on the one
    // under review; the inbox holds the three sources, one file per source.
    // P2: quotes and an RFQ, one ready to send, one at Finance, one returned by Finance, one approved, one rejected by
    // Finance, and «طلب إضافة مورد» pending — every Finance step taken through Finance's own inbox.
    // P3: orders in every supply state (one «متأخر»), a door refusal, confirmations, a return, an amendment, a
    // cancellation, and a container line waiting for the Operations desk.
    // P4: two more orders received in full; supplier invoices in every PRC §6 state on Finance's own requests, one of them
    // a department's invoice linked to its order, four sent with Procurement's reason for not matching, one paid as
    // «دفعة مقدمة للمورد»; two ratings, one recommending that dealings stop.
    expect((await PrcRequest.distinct('state')).sort()).toEqual(['approved', 'at_finance', 'awaiting_supply', 'cancelled', 'draft', 'in_supply', 'needs_info', 'new', 'partially_received', 'received', 'rejected', 'under_review']);
    expect((await PrcCase.distinct('sourceType')).sort()).toEqual(['mkt_ticket', 'prc_request', 'sales_request']);
    expect(await PrcCase.countDocuments({ sourceType: 'prc_request', phase: 'review', buyerUserId: { $ne: null } })).toBe(3);
    // IT it2 [IT §7.3; PRC §5; DECISIONS §32 Q13]: IT's devices bought through Procurement add one request.
    expect(await PrcCase.countDocuments({ sourceType: 'prc_request' })).toBe(25);
    // The same purchase carries a recommendation, Finance's approval and its Finance case (one more of each).
    expect(await PrcCase.countDocuments({ sourceType: 'prc_request', 'recommendation.quoteId': { $ne: null } })).toBe(18);
    expect(await PrcRequest.countDocuments({ 'finance.decision': 'approved' })).toBe(13);
    expect(await PrcRequest.countDocuments({ 'finance.decision': 'rejected' })).toBe(1);
    expect(await PrcRequest.countDocuments({ state: 'needs_info', 'completion.askedBy': 'finance' })).toBe(1);
    expect(await FinCase.countDocuments({ sourceType: 'prc_request' })).toBe(17);
    expect(await PrcRfq.countDocuments({ 'sends.1': { $exists: true } })).toBe(1);
    expect(await PrcQuote.countDocuments({ supersedesId: { $ne: null } })).toBe(1);
    expect(await PrcSupplierRequest.countDocuments({ state: 'pending' })).toBe(1);
    expect((await PrcOrder.distinct('supplyState')).sort()).toEqual(['awaiting_supply', 'cancelled', 'in_supply', 'partially_received', 'received']);
    expect(await PrcOrder.countDocuments({ supplyState: 'in_supply', expectedDeliveryDate: { $lt: new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10) } })).toBe(1);
    expect(await PrcOrder.countDocuments({ lines: { $elemMatch: { registryType: { $nin: [null, ''] } } }, supplyState: 'partially_received' })).toBe(1);
    expect(await PrcOrder.countDocuments({ 'sends.0': { $exists: true } })).toBe(1);
    expect(await PrcOrderVersion.countDocuments({ version: 2 })).toBe(1);
    expect(await PrcReceipt.countDocuments({ kind: 'return' })).toBe(1);
    expect(await PrcReceipt.countDocuments({ 'confirmation.at': { $ne: null } })).toBe(2);
    expect(await PrcReceipt.countDocuments({ 'lines.rejected': { $gt: 0 } })).toBe(1);
    const prcInvoices = await FinRequest.find({ 'purchaseRef.orderId': { $ne: null }, deletedAt: null }).lean();
    expect(prcInvoices.map((d) => PRC_INVOICE_OF_FIN[d.state]).sort()).toEqual(['approved', 'needs_completion', 'new', 'paid', 'paid', 'rejected', 'under_review']);
    expect(prcInvoices.filter((d) => d.purchaseRef?.raised === false)).toHaveLength(1);
    expect(prcInvoices.filter((d) => d.purchaseRef?.matchedAtSend === false && d.purchaseRef?.unmatchedReason)).toHaveLength(3);
    // The gloves: a partial delivery invoiced exactly — «مطابق للمستلم — أمر الشراء مفتوح», no reason (owner's walk point 1).
    expect(prcInvoices.filter((d) => d.purchaseRef?.matchStateAtSend === 'matched_open' && !d.purchaseRef?.unmatchedReason)).toHaveLength(1);
    expect(await FinPayment.countDocuments({ kind: 'payment', 'advance.reason': { $nin: [null, ''] } })).toBe(1);
    expect(await FinCase.countDocuments({ sourceType: 'fin_request', flags: 'supplier_advance' })).toBe(1);
    expect(await PrcSupplierEvaluation.countDocuments()).toBe(2);
    expect(await PrcSupplierEvaluation.countDocuments({ recommendStop: true })).toBe(1);
    const prc = { requests: await PrcRequest.countDocuments(), cases: await PrcCase.countDocuments(), quotes: await PrcQuote.countDocuments(), rfqs: await PrcRfq.countDocuments(), orders: await PrcOrder.countDocuments(), receipts: await PrcReceipt.countDocuments(), invoices: await FinRequest.countDocuments({ 'purchaseRef.orderId': { $ne: null } }), evaluations: await PrcSupplierEvaluation.countDocuments() };

    // Governance's hub over the whole sample set [GOV §2; owner's walk 2026-12-09, point 2]: every department's report
    // runs for a Governance member — Finance's included, as the executive reads them — and no cell shows a raw code.
    const ziad = (await User.findOne({ email: 'ziad@eayni.local' }).lean())!;
    const asZiad = { auth: { user: ziad, roleCodes: await roleCodesOf(ziad.roles as RoleAssignment[], String(ziad.departmentId ?? '')), ip: '', userAgent: 'test', requestId: 'test', session: {} } } as unknown as AuthedRequest;
    const { hubReports, runHubReport } = await import('./modules/governance/hub.service');
    const coded = /^(?:[a-z][a-z0-9]*(?:[_.][a-z0-9]+)*|[A-Z][A-Z0-9]*_[A-Z0-9_]+)$/;
    const raw = new Set<string>();
    const reports = (await hubReports(asZiad)).items;
    expect(reports.length).toBeGreaterThan(100);
    for (const r of reports) {
      const out = await runHubReport(asZiad, r.resource, { format: 'preview', filters: {}, limit: 500 } as never);
      if (out.kind !== 'json') throw new Error(r.resource);
      for (const row of out.body.rows) row.forEach((v, i) => (typeof v === 'boolean' || (typeof v === 'string' && coded.test(v))) && raw.add(`${r.resource}.${out.body.columns[i].key}=${String(v)}`));
    }
    expect([...raw]).toEqual([]);

    // Idempotent: a second run against the seeded database keeps every count.
    const again = await seed();
    expect(again.sampleEmployees).toBe(0);
    expect(await Employee.countDocuments()).toBe(counts.employees);
    expect(await HrRequest.countDocuments()).toBe(counts.requests);
    expect(await Customer.countDocuments()).toBe(counts.customers);
    expect(await Opportunity.countDocuments()).toBe(counts.opportunities);
    expect(await MeetingMinutes.countDocuments()).toBe(2);
    expect({ projects: await MktProject.countDocuments(), campaigns: await MktCampaign.countDocuments(), plans: await MktPlan.countDocuments() }).toEqual(marketing);
    expect({ jobs: await OpsJob.countDocuments(), teams: await OpsTeam.countDocuments(), visits: await OpsVisit.countDocuments(), containers: await OpsContainer.countDocuments() }).toEqual(ops);
    expect(await Invoice.countDocuments()).toBe(invoices);
    expect(await FinReceipt.countDocuments()).toBe(receipts);
    expect({ requests: await PrcRequest.countDocuments(), cases: await PrcCase.countDocuments(), quotes: await PrcQuote.countDocuments(), rfqs: await PrcRfq.countDocuments(), orders: await PrcOrder.countDocuments(), receipts: await PrcReceipt.countDocuments(), invoices: await FinRequest.countDocuments({ 'purchaseRef.orderId': { $ne: null } }), evaluations: await PrcSupplierEvaluation.countDocuments() }).toEqual(prc);
  }, 300_000);
});
