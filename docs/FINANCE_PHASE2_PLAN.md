# Finance module [FIN], phase 2 — plan, data model, takeover and open questions

Written 2026-12-02 on `finance-f5` (at `origin/main` `209c17b`, Finance phase 1 merged — DECISIONS §29) from the `# FIN — المالية` chapter of `docs/SPECS.md` (the parts phase 2 builds: §2 revenue cards, §7, §8 customer side, §9 revenue reports, §11–§13, §15, §16 «المرحلة الثانية»), the parts of SAL (§5.6, §7.3, §7.4, §11, §13, §14), SUS (§6.2, §2.2), OPS and CS that send money in or read it, `CLAUDE.md`, `docs/DECISIONS.md` (§1–§29), `docs/FINANCE_PLAN.md` (phase 1, especially §12 — the owner's two invoices) and the code where revenue and collection already live (§2). **No phase-2 code is written until the owner approves this plan and answers (or defers) the questions in §10.**

**The owner moved Finance phase 2 ahead of Procurement on 2026-12-02** (CLAUDE.md build order: Phase 4 Procurement, Phase 5 Finance phase 2). It is recorded in `CLAUDE.md` and in **DECISIONS §30** when this plan is approved, not before (Q17).

Written outside the Mac session, from the merged `main`: before F5 starts, Claude Code re-reads the code named in §2 and reports anything this plan misread, in the F5 report.

Conventions (as phase 1): Arabic labels in «…» are verbatim from the spec and go into the `ar` locale unchanged. Money is integer halalas, VAT rates are basis points. Everything the spec leaves open is a setting or a Finance-managed list, never a constant, and **stays empty until the owner gives a value**; nothing is flagged, late or alerted on an empty rule. The decisions taken on this plan will be **DECISIONS §30**.

Public repository rule: no real customer, supplier, VAT number, commercial registration, IBAN, phone, email or account data is committed. Seed data uses invented names («عميل تجريبي ١»), visibly fake numbers and dummy files marked «تجريبي». The cooperative's accounting program and its ZATCA access are described in general terms only. Nothing from the owner's two invoices is in the repository beyond the layout already described in `docs/FINANCE_PLAN.md` §12.

---

## 0. Read first — who issues the tax invoice (the ZATCA question)

FIN §7 ب asks for «إصدار الفاتورة من داخل النظام». Today the cooperative issues its invoices in its current accounting program and Finance **records** them here (DECISIONS §20 Q4 option A — the phase-0 register). Whether phase 2 changes that is not a design choice only; it is a legal one, and it is the owner's.

**What ZATCA has published (official announcements, checked 2026-12-02):**
- **Phase one («الإصدار والحفظ»), since 4 December 2021:** no handwritten invoices and no invoices made in text editors or spreadsheets; a compliant e-invoicing solution generates and stores the invoices with the required fields, including the QR code. ([ZATCA, wave 25 announcement](https://zatca.gov.sa/en/MediaCenter/News/Pages/Wave25-E-invoicing.aspx))
- **Phase two («الربط والتكامل»)** connects the taxpayer's e-invoicing solution to the Fatoora platform, in waves. **Wave 24:** taxable revenue above SAR 375,000 in 2022, 2023 or 2024 — integrated by 30 June 2026. **Wave 25:** taxable revenue above SAR 187,500 in any of 2022–2025 — integrated **by 1 February 2027**. ZATCA notifies each targeted taxpayer directly. ([ZATCA, wave 24](https://zatca.gov.sa/en/Pages/news-1426.aspx), [ZATCA, wave 25](https://zatca.gov.sa/en/MediaCenter/News/Pages/Wave25-E-invoicing.aspx))

**What follows for this plan:** the owner's sample is a tax invoice with a QR code, so the cooperative is VAT-registered and its current program already meets phase one. If the cooperative is in wave 24 or 25, then **from its integration date every tax invoice must come from a solution integrated with Fatoora** (in ZATCA's design, a standard tax invoice is cleared before it reaches a business customer and a simplified one is reported shortly after issue — the official guides decide the details in phase 3). This system is not integrated and, by golden rule 8, signs nothing and builds no XML before the route is decided. **So this system cannot become the issuer of tax invoices in phase 2** unless phase 3 comes first. The options are Q1; the recommendation is to keep the current program as the issuer through phase 2 and build everything around the invoice here, on a record that phase 3 can turn into the issuer without a second record.

**I need from the owner (general terms only, nothing written in the repository):** (1) the current program's name; (2) whether it is already integrated with Fatoora, or whether the cooperative received ZATCA's wave notification and for which date; (3) whether Finance wants to stop issuing from that program at all — the only reason to move issuing here.

---

## 1. Scope

**Phase 2 (FIN §16 «المرحلة الثانية»), built in four slices (§9), under Q1 option (a):**
- «إدارة الإيرادات والتحصيل» — the revenue register of FIN §7 أ over every source of money coming in; a receipts ledger (سندات القبض) with proof, partial collection and reversal; the customer statement of account; ageing of receivables; due-soon and overdue alerts (FIN §13); collection follow-up shared with Sales.
- «إصدار الفواتير للعملاء» — everything around the invoice: the «جاهز للفوترة» queue built from the sources, the invoice prepared on its own record before it is issued, the issued invoice recorded with the program's number and file (exists since phase 0), its documents and export (PDF of the program, internal print, Excel of the register), sending to the customer, and **credit and debit notes** as the only way to correct or cancel (FIN §7 ب).
- «ربط الفواتير بالمبيعات والعقود والمشتريات» — orders and periodic contracts (exist), the operations jobs completed with their weights (OPS notices), scrap money, initiative revenue, grants and donations; Procurement as a seam (Q14).
- «التقارير المالية المتقدمة» — revenue, outgoing invoices, collection, the output side of the VAT report, the revenue side of the projects report, customers, ageing, and the monthly and annual summaries with both sides; the revenue cards of the dashboard; the revenue sheets of the period export file.

**Waits for phase 3 — not built now:** QR, XML, signing, Fatoora submission (clearance / reporting), the counter and hash chain, the states «تم الإرسال / مقبول / مرفوض» and the authority's response, and making this system the issuer (Q1). The `zatca` block and a new `issuer` field are stored so phase 3 starts from the same records.

**Not built here at all:** a general ledger (DECISIONS §29 Q1 — the period export file feeds the program); the Procurement module (its own worktree, after this phase — Q17); bank integration (receipts are recorded, not fetched); write-off of bad debts (not in the spec — say if Finance needs it); budgets (DECISIONS §29 Q19); the PDF renderer (DECISIONS §1 item 11 — printable HTML meanwhile).

---

## 2. Where revenue and collection already live (taken over or reused, not rebuilt)

Everything below is merged into `main`. «Finance» means the role codes `finance_staff` and `finance_manager`.

| # | Place | What exists | Code | What phase 2 does with it |
|---|---|---|---|---|
| 1 | **Invoice register — phase 0** (SAL §7.3, FIN §7, §10; DECISIONS §20 Q4 option A, Q14, S3 fixes) | Finance records the invoice issued in the current program against an order (several per order, sum ≤ order total) or a periodic contract (per period / per completed schedule entries): `INV-YYYY-#####` + the program's number (unique), prefill from the source, actual figures with a difference reason, customer legal snapshot, lines with unit and tax category, `zatca {uuid, sequence, state}`, the program's PDF (`pdfAttachmentId`), `sendLog`, notification 11 (issued) and 12 (overdue, once) | `modules/finance/invoices.model.ts`, `invoices.service.ts`, `invoices.routes.ts`; page `/sales/invoices` in the Sales folder | **the one record of an outgoing invoice** in phase 2 and phase 3 — extended (§3.1), never copied. The page moves to the Finance folder (phase-1 Q21 said phase 2), the old path redirects, Sales keeps its read access |
| 2 | **Collections inside the invoice** | `payments[]` embedded in the invoice; proof **optional**; **no reversal**; the same Finance user who recorded the invoice records its collection (no segregation); `collectionState` derived, and once an overdue invoice is partly collected the state reads «محصل جزئياً» and the lateness is no longer visible | `invoices.service.ts` `recordPayment`, `collectionState`, `runInvoiceOverdueAlerts` | replaced by the receipts ledger (§3.3); the embedded rows are **adopted once** as receipts (Q18) and the old route becomes a door to the ledger; the state rule is fixed (Q12) |
| 3 | **Orders and contracts** | `invoicedHalalas` with a conditional write; order «مفوتر جزئياً» → «مفوتر» → «مغلق» when every invoice on it is collected; contract schedule entries invoiced once (`schedule[].invoiceId`) | `sales/orders.service.ts`, `sales/contracts.*`, `sales/financePort.ts` | reused unchanged through the Sales port; «مغلق» now follows the receipts ledger |
| 4 | **What Sales and CS read** | `invoiceFacts`, `collectedInvoiceFacts`, `anyInvoices` (Sales KPIs, dashboard, reports); `lastInvoiceForShare`, `invoiceFileForShare`, `invoiceActivity` (CS) | `finance/invoices.service.ts`, `finance/share.ts` | unchanged signatures; they read net of credit notes and the receipts ledger. **Revenue basis inconsistency:** Sales KPIs sum the amount before VAT, the Finance card «إجمالي الإيرادات» sums totals with VAT (Q4) |
| 5 | **Scrap «حالة تحويل المبلغ»** (SAL §5.6; DECISIONS §20 Q16) | a status with a required proof on the scrap request and on scrap tasks; `scrap.transferredHalalas` defaults to the agreed price **or is typed by whoever holds a role in `sales.scrapTransferRoles` — default includes `sales_manager`**; Finance is notified | `sales/requests.service.ts` `record_transfer`, `requests.model.ts` `scrap.transfer*`, `ScrapTask.transferStatus` | taken over through the Sales port (Q8): the money becomes a Finance record (receipt or ledger payment, by direction), Sales keeps the status as a read copy; the amount is typed by Finance only (golden rule 5) |
| 6 | **Initiative revenue** (SUS §6.2, §13; DECISIONS §26 Q5) | `SusRevenue`: Finance staff enter amount, basis and a free-text invoice number; the Finance manager approves, never the one who entered it; append-only | `sustainability/outcomes.service.ts`, `model.ts`; `/finance/sustainability-revenue` | stays Sustainability's record of the figure (Q9); its approved entry is a revenue row; the free-text number becomes a link to the invoice record when one is issued; the money is a receipt |
| 7 | **Grants** (SUS §2.2; DECISIONS §26) | `SusGrant` with the awarded amount from the award letter — «collected money is Finance's»: **nothing records it today** | `sustainability/model.ts` `SusGrant` | receipts against the grant record (Q9) |
| 8 | **Operations notices** (OPS §4; DECISIONS §28 Q9) | «العمليات التشغيلية المنفذة» with weights and documents, no amount; event `ops.request.completed` | `ops/finance.service.ts`, `ops/share.ts` | feeds the «جاهز للفوترة» queue (Q3): the weights become the quantities of per-weight lines on the source's invoice |
| 9 | **Finance dashboard and reports (F4)** | «إجمالي الإيرادات» and «المستحقات — على العملاء» read the phase-0 register, marked «المرحلة 0»; nine expense-side reports; VAT input side; projects expense side; period export file `FLX` with two sheets (approved lines, ledger rows) | `finance/dashboard.service.ts`, `reports.ts`, `ledgerExport.service.ts` | the revenue cards read the phase-2 registers; the reports of §7.6 are added; the export file gains the revenue sheets (Q15) |
| 10 | **Payments ledger and the FIN §12 guard (F2–F3)** | `finPayments` `PMT-…` (outgoing, append-only, reversal rows); `authority.ts` `assertFinanceStep`; the authority matrix (empty); paying accounts by label | `finance/payments.*`, `authority.ts`, `finance.payingAccounts` | reused: a customer refund after a credit note is an outgoing ledger payment; the same guard decides credit-note approval and receipt reversal (Q6); the paying-account labels double as receiving accounts (Q5) |
| 11 | **Party master and customer file** | customers as Sales / CRM built them, with a legal snapshot on each invoice; the customer's email in the customer file | `core/parties`, `sales` customer model | reused; the statement of account opens from the customer file (Q13) |
| 12 | **Email** (DECISIONS §20 Q5) | the mailbox adapter is **disabled**: a message composed in the system is kept as «مسوّدة لم تُرسل» with a `mailto:` link, «أُرسلت خارج النظام» once confirmed | `core/email/service.ts` (draft + `mailto:`), invoice `sendLog` | reused for sending invoices and statements (Q11) |

Reused core as it is: `core/workflow`, `core/files` (with `registerRecordLock`), `core/numbering`, `core/export`, `core/notifications`, `core/audit`, `core/outbox`, `core/dates` (Riyadh days), `core/settings` (with «مؤقت»), the department smoke tests.

### 2.1 Corrections after re-reading the code (2026-12-03, on the Mac, before F5)

The plan was written from `main` outside the Mac session (DECISIONS §30, last paragraph). Re-reading the code named above found six things the table misread or left out; none changes a decision of §30, each changes how a slice is built.

| # | Row | What the plan said | What the code has | Effect |
|---|---|---|---|---|
| 1 | 1, 12, §7.3 | the invoice has a `sendLog` and sending is reused | the field exists on `Invoice` but **nothing writes it**: there is no send route and no send button for invoices. The pattern exists on the cooperation certificate (`sales/contracts.service.ts` `sendCertificate` → `core/email/service.ts` `composeAndSend`, «مسوّدة لم تُرسل» + `mailto:`) | F5 **builds** «إرسال للعميل» on that pattern (Q11), it does not reuse an invoice send |
| 2 | 8, §3.2 | «an operations job completed (with weights) on an order or contract» | an `OpsJob` is never on an order or a contract: its sources are `sales_request`, `sus_initiative`, `sus_destruction`, `cs_transfer` (`OPS_SOURCE_TYPES`). An order or contract reaches the job through its own `requestId` (the Sales request). Weights are `WeightReceipt.lines {materialCode, weightKg}`, and a material reaches a price-list item only through `Material.salesPriceItemId`, which may be empty | the queue row joins **order / contract → `requestId` → completed job → live weight receipts → material → price item**; a weighed material with no price item linked is shown on the row as «وزن بلا بند في قائمة الأسعار» and Finance types that line — nothing is guessed |
| 3 | 4 | Sales and CS read through `invoiceFacts` … in `invoices.service.ts`, `share.ts` | `invoiceFacts`, `collectedInvoiceFacts` and `anyInvoices` are in `invoices.service.ts`; `share.ts` holds the CS functions and `spentFacts`. `collectedInvoiceFacts` and the list's `daysToCollect` read the embedded `payments[].paidAt`; `runInvoiceOverdueAlerts` itself writes `partially_collected` on a late, partly paid invoice | F6 moves all three readers to the receipts ledger, and the Q12 fix covers the job as well as `collectionState()` |
| 4 | 5 | scrap «حالة تحويل المبلغ» with an amount, on the request and on scrap tasks | the amount (`scrap.transferredHalalas`) is only on the request's workflow action `record_transfer`; a scrap **task** carries a status and a proof, no amount. A scrap request has **no direction field** today | F7 adds the direction on the request (Q8) and takes over `record_transfer`; the task status stays Sales' and Operations' |
| 5 | 1 | a draft has no number (Q2) | `Invoice.number`, `externalNumber`, `issuedByUserId`, `zatca.uuid` and `zatca.sequence` are **required**, and `number` and `externalNumber` carry plain (not partial) unique indexes, so two drafts without numbers would collide | F5 makes them optional for a draft, enforces them on issue in the service, and replaces the two indexes with partial unique indexes on issued records (`pnpm seed` rebuilds the database's indexes) |
| 6 | — | — | the Sales tests (S3–S5), the CS tests (C3, C4), `seedSales.ts` and the Sales fixture `soldAndInvoiced` register an invoice in one call (`POST /finance/invoices`) and record a collection with `POST /finance/invoices/:id/payments` **without a proof** | F5 keeps the one-call registration (it creates the record already issued — prepared and issued by the same Finance user, as today); F6's required proof changes the Sales fixture, `seedSales.ts` and those tests' payment calls — listed as shared files in F6 |

Smaller points, as the code has them: the order line's `unit` is a free string while the contract item's and the price item's are `PRICE_UNITS` (F5 validates the invoice line's unit against `PRICE_UNITS`); `zatca.sequence` today is the `INV` counter's number, so it is given at issue with the number and stays gap-free; the Sales dashboards link to `/sales/invoices`, which keeps working as a redirect after the page moves (F5 changes only Finance's own links and the notification links).

---

## 3. Data model

Owner in brackets. Every collection has `createdAt / updatedAt` and an audit row on every write; ledgers are append-only (golden rule 3).

### 3.1 The outgoing invoice [finance] — the existing `invoices` collection, extended (FIN §7 ب, §10)
Added fields, nothing renamed:
- `status`: `draft` («مسودة فاتورة» — prepared from the source, not yet issued) → `issued`. A draft carries **no `INV` number and no ZATCA sequence**; both are given at issue, so issued numbers have no gaps (Q2). A draft may be discarded with a reason; an issued invoice is never edited or deleted.
- `issuer`: `external_program` (today, Q1 option a) or `this_system` (phase 3). `externalNumber` is required while the issuer is the program.
- `docType`: `invoice` / `credit_note` / `debit_note`; a note carries `originalInvoiceId`, `reasonCode` and `reasonAr`, its own lines and totals (Q7).
- `source` extended from `order | contract` to `order | contract | scrap | initiative | other` with `sourceRef {type, id, number}`; `other` needs a reason and the Finance manager's approval (Q3).
- `supplyDate` (the owner's layout), `seller` snapshot frozen at issue from the settings record «البيانات الرسمية للجمعية» (§3.6), the customer's phone in the snapshot.
- On each line: `unit` **required** (from `PRICE_UNITS`; `kg` or `ton` for anything sold by weight — the gap of FINANCE_PLAN §12), `productCode` from the price-list item; `opsJobRef` when the quantity comes from an operations weight.
- `collectedHalalas`, `remainingHalalas` and `collectionState` become **mirrors of the receipts ledger**, written only in the same transaction as a receipt row (as `finCases` mirrors `finPayments` in phase 1). A credit note reduces `remainingHalalas` of its original; what is already collected beyond the new total is a customer credit (Q7).

### 3.2 «جاهز للفوترة» — a computed queue, not a record (Q3)
Rows built on read from the sources' own data: an approved order with an un-invoiced remainder; contract schedule entries marked «تم» and not invoiced; an operations job completed (with weights) on an order or contract whose per-weight lines are not invoiced; a scrap sale with a received weight; an approved initiative revenue entry with no invoice. Each row opens a draft invoice prefilled from its source (`prefillInvoice`, extended). Sales may press «طلب فوترة» on its own order or contract: a notification to Finance and a mark on the row — not a record.

### 3.3 Receipts ledger «سندات القبض» [finance] — `finReceipts`, `RCT-YYYY-#####` (Q5)
`amountHalalas`, `receivedAt`, `method` (the platform's `PAYMENT_METHODS`), `reference` («رقم العملية»), `proofAttachmentId` (**required** while `finance.receiptProofRequired` is on — default on), `accountCode` (a receiving account **by label only**, from the paying-accounts list), `payer` (party or customer), `allocations[] {targetType: invoice | debit_note | grant | donation | initiative, targetId, amountHalalas}`, `recordedByUserId`; reversal rows `{reversesId, reasonAr}` never edit a row. Every target's collected amount is the sum of its allocations less reversals; an allocation above a target's remaining amount is refused (409 on a race, conditional write as in F3). **No unallocated balance** unless the owner says otherwise (Q5).

### 3.4 Customer statement of account «كشف حساب عميل» — a view (Q13)
Per customer and period: opening balance, invoices and debit notes, credit notes, receipts, running balance, closing balance; printable, Excel, sendable (Q11). No record of its own.

### 3.5 Ageing «أعمار الذمم» — a view (Q13)
Remaining amounts by days past due in buckets from the setting `finance.ageingBucketsDays` (proposed 30 / 60 / 90 / more, **«مؤقت»**), per customer, per Sales owner, per service.

### 3.6 Settings and lists [finance]
`finance.sellerProfile` «البيانات الرسمية للجمعية» (legal name, VAT number, CR / unified number, national address, phone, logo file) — **entered on screen by the Finance manager, never in the repository, empty until then**; used by the internal document now and by issuing in phase 3. `finance.creditNoteReasons` (editable list, proposed below — «مؤقت»), `finance.receivableAlertDays` (empty — «مؤقت»), `finance.ageingBucketsDays` («مؤقت»), `finance.sod.issuerMayCollect` (Q6, «مؤقت»), `finance.receiptProofRequired` (on). Numbers: `RCT`, `CRN`, `DBN` added to `packages/shared/src/numbering.ts` (Q16).

### 3.7 Shared and other-module changes (listed again per slice in §9)
`packages/shared` (schemas, labels, numbering, settings); `modules/sales` (the invoice page moves out of `pages/sales`; the port gains the scrap transfer and «طلب فوترة»; `record_transfer` stops taking an amount from non-Finance roles); `modules/sustainability` (revenue entry links to the invoice; grant shows its receipts read from Finance); `modules/ops` (its finance notices link to the queue row); navigation, locale, `seed.ts`, smoke tests.

---

## 4. Workflows and hand-offs

- **Invoice:** `draft` → `issued` (recorded with the program's number, issue date-time and PDF) — one conditional write that also claims the order's remainder or the contract entries (S3 fix 2, unchanged). Discarding a draft needs a reason.
- **Credit / debit note:** `draft` → `awaiting_approval` → `approved` → `issued` (recorded with the program's number) or `rejected`. The approver is never the preparer (Q6, Q7). An approved credit note that has not been recorded within the review target shows in the Finance inbox.
- **Receipt:** recorded → (optional) reversed by another Finance user. No state machine beyond that.
- **Collection state** (FIN §7 أ, verbatim labels): «محصل بالكامل» when nothing remains; else «متأخر» when the due date has passed; else «محصل جزئياً» when something was collected; else «مستحق». The collected amount is always shown beside the state (Q12).
- **Events:** `finance.invoice.issued` (exists), `finance.invoice.receipt`, `finance.invoice.collected`, `finance.credit_note.approved`, `finance.receipt.reversed` — Sales closes the order on `collected`, Sustainability and CS read through `share.ts`.

## 5. Permissions [FIN §12] and segregation of duties

| Who | Can |
|---|---|
| `finance_staff` | prepare and discard drafts, record issued invoices and notes, prepare credit / debit notes, record receipts, send invoices and statements, read everything in revenue |
| `finance_manager` | the same, plus approve or reject credit / debit notes and `other`-source invoices (within the matrix once it has rows of these kinds), reverse a receipt someone else recorded, edit the seller profile and the lists |
| Executive | read everything; approves notes above the Finance manager's ceiling once the matrix has values |
| Sales | read own / department invoices, notes, receipts (amount, date, method — not the proof) and the statement of their customers; press «طلب فوترة»; never type an amount |
| Sustainability | read the receipts of its grants and initiatives |
| Customer Service | unchanged — last invoice and its state (DECISIONS §27 Q3) |
| System admin | nothing |

Rules (one guard, `authority.ts`): the preparer of a note never approves it; whoever recorded a receipt never reverses it; with `finance.sod.issuerMayCollect` on, the one who recorded an invoice may record its receipts (Q6). Two-factor login stays mandatory for both Finance roles.

## 6. Screens and menu («المالية»)

«الإيرادات» (`/finance/revenue`, FIN §7 أ columns) · «الفواتير الصادرة» (`/finance/invoices`, moved from `/sales/invoices`, with tabs: الفواتير / الإشعارات الدائنة والمدينة / المسودات) · «جاهز للفوترة» · the invoice file (lines with units, documents, receipts, notes, send log, history) · «سندات القبض» and «سند قبض جديد» (allocate across the customer's open invoices) · «كشف حساب عميل» (also from the customer file) · «أعمار الذمم» under «المستحقات» · the reports of §7.6 · settings: «البيانات الرسمية للجمعية», reasons, alert days, ageing buckets.

## 7. Cross-cutting designs

### 7.1 Revenue (Q4)
One function, `revenueFacts`, used by the Finance dashboard, the reports, Sales KPIs and `share.ts`: **invoiced revenue = invoices less credit notes plus debit notes, amount before VAT, by issue date (Riyadh)**; other revenue (approved initiative entries with no invoice, grants and donations received) shown as its own lines, not mixed with invoiced revenue. Collected money is reported apart («المحصل»).

### 7.2 The invoice document (Q10)
While the program is the issuer, the customer's invoice is **the program's PDF**, attached when the invoice is recorded. This system's printable document is an internal record copy marked «نسخة داخلية — الفاتورة الأصلية صادرة من البرنامج المحاسبي», with the units printed beside the quantities, the tax rate per line (not a hard-coded «15%» header, as today) and the Arabic / English labels proofread once. The owner's full layout (FINANCE_PLAN §12) becomes the issued document in phase 3.

### 7.3 Sending (Q11)
«إرسال للعميل» composes a message to the customer's email in the customer file with the program's PDF (and, for a statement, its Excel / PDF), kept as «مسوّدة لم تُرسل» with a `mailto:` link until the employee confirms «أُرسلت خارج النظام» — the DECISIONS §20 Q5 rule. Every send is in `sendLog`.

### 7.4 Due dates and alerts (Q12)
The due date is typed per invoice (prefilled from `finance.defaultPaymentTermsDays` if the owner gives one — empty). Due-soon notices only while `finance.receivableAlertDays` has values; the overdue notice once per invoice (exists), to Finance and the Sales owner.

### 7.5 VAT (Q15)
Output VAT per tax category from invoices and notes by issue date; the report shows output VAT, recoverable input VAT (phase 1) and the difference **as an indication only** — the VAT return is filed by Finance in ZATCA's portal, not here.

### 7.6 Reports (FIN §9, Q15)
New `fin.report.*` resources on the core export builder: «تقرير الإيرادات» (by period, service, customer, project), «تقرير الفواتير الصادرة» (invoices and notes), «تقرير التحصيل» (collected, late, by customer and Sales owner, with the average collection days of SAL §11), «تقرير ضريبة القيمة المضافة» output side, «تقرير المشاريع» revenue side, customers (total invoiced, collected, remaining per customer), ageing, and the monthly and annual summaries with revenue, expenses and collection. Scope from the user, as in F4.

### 7.7 Jobs
Daily: overdue notices (exists), due-soon notices (once a value exists). No other job.

## 8. External integrations and seams

| Need | Now | Later | Blocked by |
|---|---|---|---|
| Issuing tax invoices | the program issues, Finance records here (number, PDF) | this system issues and submits | Q1, phase 3, the ZATCA route |
| ZATCA Fatoora | fields stored; nothing sent | adapter per the official guides | phase 3 |
| Accounting program | the period export file gains «الإيرادات» and «سندات القبض» sheets | API adapter | DECISIONS §29 Q1 |
| Procurement (FIN §11, §16) | supplier invoices stay FIN §3 requests; an outgoing invoice for a container bought through Procurement links to its order, which links to the Sales Procurement stage | Procurement's own records (PO, receipt report) linked by its port | the Procurement module (Q14) |
| Bank | receipts are recorded with reference and proof | statement import or bank feed | not in the spec |

## 9. Slices (proposed)

Each slice ends with commits citing `[FIN §x]`, API tests for every validation, transition and role (allowed and forbidden), seed data for every state, `docs/FINANCE_COVERAGE.md` rows, a demo walk in `docs/FINANCE.md` (phase 2 part), the shared files touched and why, a green CI run, then a stop for approval.

| Slice | Builds | Key tests | Shared files touched |
|---|---|---|---|
| **F5** the invoice register in Finance | page move and redirect; `status` draft / issued, `issuer`, `docType`, extended `source`; «جاهز للفوترة» from orders, contracts, operations jobs, scrap sales and initiative revenue; units required; seller profile setting; internal document fixed (units, per-line rate, labels); Excel of the register; `revenueFacts` and the dashboard card on it (Q4) | a draft has no number and issuing gives the next one; a discarded draft keeps no number; two drafts on the same remainder → the second issue is 409; a per-weight line takes the job's weight; a line without a unit is refused; the revenue card equals the register before VAT; Sales still reads its own | `modules/sales` (pages, port), `modules/ops` (link), `modules/sustainability` (link), `packages/shared`, router, navigation, locale, seed |
| **F6** collection | the receipts ledger `RCT` with allocation, proof, reversal by another user; adoption of the embedded payments (Q18); mirrors on the invoice; the order closes on full collection (unchanged rule); collection state fixed (Q12); statement of account; ageing; due-soon and overdue notices; Sales and CS read copies | allocation never exceeds what remains (409 on a race); the recorder gets 403 on reversal; a reversal never edits a row; the statement's closing balance = invoices − notes − receipts; ageing totals = remaining totals; the adopted rows equal the old `payments[]` sums | `modules/sales` (order closing reads the ledger), `modules/cs` (no change expected — verified), `packages/shared` |
| **F7** notes and the other money | credit and debit notes with approval and the program's number; refunds as outgoing ledger payments; scrap money through the port by direction (Q8); initiative revenue linked to invoices; receipts on grants and donations; the revenue register «الإيرادات» (FIN §7 أ) over all of it | a note's preparer gets 403 on approval; a credit note above the remaining amount produces a customer credit, never a negative remaining; a Sales manager can no longer type a scrap amount; a grant's received total = its receipts | `modules/sales` (scrap), `modules/sustainability` (revenue, grants), `packages/shared` |
| **F8** reports, dashboard, export | the reports of §7.6; the revenue cards; the VAT output side and the indicative net; the export file's revenue and receipts sheets (each line exported once); `share.ts` revenue figures for Sales and Sustainability; API notes | each card = its list for the role that looks; an exported receipt is never exported twice; a department manager sees no customer revenue unless they are Sales | `modules/sales`, `modules/sustainability` (cards read `share.ts`), navigation |

## 10. Questions for the owner — options and my recommendation

| # | Question | Options | Recommendation (used if you say "go with the recommendations") | Blocks |
|---|---|---|---|---|
| 1 | **Who issues the tax invoice in phase 2** (§0) | (a) **the current program stays the issuer**; this system prepares the invoice from the source, Finance issues it in the program and records it here with its number and PDF; everything else of phase 2 is built here. (b) as (a), plus this system prints a **pro-forma** («فاتورة مبدئية — ليست فاتورة ضريبية») for the customer before issue. (c) bring phase 3 forward: decide the ZATCA route (direct or a certified provider) and build issuing with the integration first | **(a)** — it is the only option that cannot put the cooperative outside the ZATCA rules, and nothing built in phase 2 is thrown away: the same invoice record becomes the issued one in phase 3 (`issuer`). (b) only if Finance asks for pro-formas. (c) if the owner wants to leave the current program — then phase 3 comes before F5 and needs the route decided. **I need:** the program's name, whether it is integrated with Fatoora or the wave date ZATCA notified, and whether Finance wants to leave it | F5 |
| 2 | **The prepared invoice — same record or a separate request?** | (a) **one record**: a draft on the `invoices` collection becomes the issued invoice; no number until issue. (b) a separate «طلب إصدار فاتورة» record that points at the invoice later | **(a)** — one record per real thing (golden rule 6); numbers without gaps for phase 3 | F5 |
| 3 | **Which sources are invoiced, and how Finance learns an invoice is due** | sources: orders, contract schedule entries «تم», operations jobs completed with weights, scrap sales, initiative revenue, and «أخرى» with a reason approved by the Finance manager. Trigger: (a) **a computed queue «جاهز للفوترة»** plus an optional «طلب فوترة» button for Sales (a notification, not a record). (b) Sales must request every invoice | **(a)** — FIN §7 «يفضل ربطه بالمبيعات والعقود حتى لا يعيد الموظف إدخال البيانات»; nothing waits on a click | F5 |
| 4 | **What «الإيرادات» means in numbers** (DECISIONS §20 left it «to confirm») | (a) **invoices less credit notes plus debit notes, before VAT, by issue date (Riyadh)**; collected money shown apart; grants, donations and initiative revenue without invoice on their own lines. (b) totals with VAT. (c) by collection date (cash) | **(a)** — VAT is collected for ZATCA, not earned. It also fixes today's mismatch: the Finance card «إجمالي الإيرادات» adds totals **with** VAT while the Sales KPIs add amounts **before** VAT; both will read one function | F5, F8 |
| 5 | **Receipts (سند القبض)** | ledger: (a) **its own ledger `RCT`** beside the payments ledger; (b) the payments ledger with a direction. Proof: (a) **required** (transfer receipt, cheque copy, signed cash voucher); (b) transfers only. Receiving account: the paying-account labels, **no IBAN stored**. One receipt across several invoices of the same customer: yes. Money not matched to an invoice (advance payment): (a) **refused** — an advance needs an invoice issued for it in the program first (VAT may already be due when an advance is received — Finance confirms); (b) kept as an unallocated customer balance | ledger **(a)**, proof **(a)**, advance **(a)**, **«مؤقت» until Finance confirms how it treats advances today**. Partial receipts are separate rows; a reversal is a row, never an edit | F6 |
| 6 | **Segregation of duties on the revenue side (FIN §12)** | (a) the preparer of a credit / debit note never approves it; whoever recorded a receipt never reverses it; **the one who recorded an invoice may record its receipts** (`finance.sod.issuerMayCollect` on); (b) the issuer never records receipts (needs a second Finance user every time money arrives) | **(a)**, «مؤقت» with the same open answer as phase-1 Q4: **how many people work in Finance?** With one person, every note and reversal would go to the executive | F6, F7 |
| 7 | **Credit and debit notes** | only way to correct or cancel an issued invoice (FIN §7 ب «وفق الصلاحيات والمتطلبات النظامية»): (a) prepared here from the original (lines prefilled), approved by the Finance manager, **issued in the program** and recorded with its number; a credit note reduces what remains; if the customer already paid more than the new total, the difference is a customer credit refunded through the payments ledger or set against the next invoice — Finance chooses per case. Reasons list (proposed, «مؤقت»): «إرجاع مواد»، «تصحيح سعر»، «تصحيح كمية»، «إلغاء الفاتورة»، «خصم بعد البيع». (b) notes only recorded, no approval | **(a)** — a credit note reduces revenue, so it gets the same maker-checker as an expense. Confirm the reasons list | F7 |
| 8 | **Scrap money (SAL §5.6) — which way does it go?** | the spec says «شراء أو بيع المواد الخردة». (a) **per request, by direction**: the cooperative pays the customer for scrap it buys → an outgoing payment in the phase-1 ledger on the scrap request (Finance types the amount, proof required, approver ≠ payer); the cooperative sells scrap → an invoice and a receipt. (b) keep it a status only | **(a)**, and in both cases **only Finance types the amount** — today a Sales manager can type it (`sales.scrapTransferRoles` includes `sales_manager`); Sales keeps the status as a read copy. **Tell me which direction(s) happen in practice** | F7 |
| 9 | **Initiative revenue, grants and donations** | (a) initiative revenue stays Sustainability's record of the figure (entered and approved by Finance, as today), linked to the invoice when one is issued; the money is a receipt. Grants: receipts against the grant record (awarded vs received). Donations: a receipt with target «تبرع» (donor party or «متبرع غير مسمى»), purpose, optional initiative; tax category «خارج النطاق». (b) leave grants and donations out of phase 2 | **(a)**, with the tax category of grants and donations **«مؤقت» until Finance confirms**. Tell me whether the cooperative receives cash donations and needs a printed «سند قبض» for donors | F7 |
| 10 | **The invoice document** | (a) **while the program issues: the customer receives the program's PDF**; this system's print is an internal copy marked as such, with units, per-line rates and proofread labels; the owner's full layout (FINANCE_PLAN §12: seller block, supply date, product code, signatures, bank footer) is the issued document of phase 3. (b) build the full layout now as the customer document | **(a)** — two documents for one invoice would confuse customers and auditors. The internal copy fixes both gaps the owner saw: **the unit of measure on weighed materials** (required on every line, kg or ton) and **the spelling of the English labels**. The customer-document discount columns: SAL §7.3 forbids showing internal discounts — confirm whether the program prints a discount column today | F5 |
| 11 | **Sending invoices and statements** | (a) **the DECISIONS §20 Q5 rule**: composed here, kept as «مسوّدة لم تُرسل» with `mailto:`, the program's PDF attached, «أُرسلت خارج النظام» once confirmed; every send logged. (b) wait for an email provider | **(a)** — it works now; a provider (CLAUDE.md open decisions) switches it to real sending later | F5, F6 |
| 12 | **Due dates, alerts and the state of a late, partly paid invoice** | due date typed per invoice; default terms `finance.defaultPaymentTermsDays` **empty**; due-soon days `finance.receivableAlertDays` **empty**; overdue notice once (exists). State: (a) **«متأخر» wins over «محصل جزئياً»** when the due date passed and something remains, with the collected amount shown beside it; (b) today's behaviour (partly collected hides lateness) | **(a)** — FIN §13 asks for the alert after the due date, and today a late invoice disappears from «متأخر» the moment a first payment arrives. Values for the alert days and default terms are yours, «مؤقت» | F6 |
| 13 | **Statement of account and ageing — who sees them** | statement and ageing: Finance and the executive all customers; **Sales their own / department customers, read-only**, from the customer file; CS unchanged (last invoice only). Ageing buckets `finance.ageingBucketsDays` proposed 30 / 60 / 90 / more | as listed, buckets **«مؤقت»** | F6 |
| 14 | **«ربط الفواتير بالمشتريات» while Procurement does not exist** | (a) **a seam**: supplier invoices stay FIN §3 requests (phase 1); an outgoing invoice for goods bought through the Sales Procurement stage links to its order, which already links to that stage; Procurement's own records are linked by its port when that module is built. (b) wait for Procurement before phase 2 | **(a)** — and it is why the order change (Q17) costs nothing | — |
| 15 | **Advanced reports — the list and the VAT report** | the §7.6 list: revenue, outgoing invoices, collection (with average collection days), VAT output side with the indicative net, projects revenue side, customers, ageing, monthly and annual summaries with both sides; the period export file gains «الإيرادات» and «سندات القبض» sheets | as listed — say if Finance needs another report, or a different period for the summaries | F8 |
| 16 | **Numbers** | invoice `INV-…` (exists, given at issue); receipt `RCT-YYYY-#####`; credit note `CRN-YYYY-#####`; debit note `DBN-YYYY-#####`; the program's own number kept beside each | as listed — say if Finance numbers receipts another way today | F5–F7 |
| 17 | **Order of work** | (a) **Finance phase 2 (F5–F8) now, Procurement after it**, recorded in CLAUDE.md and DECISIONS §30 at approval; (b) back to Procurement first | **(a)** — your instruction of 2026-12-02 | — |
| 18 | **The collections already recorded inside invoices (phase 0)** | (a) **adopted once** as receipts with their date, method and reference; a row without proof is marked «سُجِّل قبل دفتر القبض — بلا إثبات» (no proof is invented); (b) left inside the invoices and only new collections go to the ledger | **(a)** — one ledger for every riyal collected; the same method F3 used for payments recorded before the payments ledger | F6 |

## 11. Things that need your eye

1. **The revenue card counts VAT.** Finance's «إجمالي الإيرادات» adds totals with VAT; Sales' revenue KPI adds amounts before VAT. F5 makes both read one function (Q4).
2. **Phase-0 collections have no proof rule, no reversal and no segregation**, and a late invoice stops showing «متأخر» once partly paid (Q5, Q6, Q12).
3. **A Sales manager can type the scrap amount today** (default `sales.scrapTransferRoles`), against golden rule 5 (Q8).
4. **Grant money received is recorded nowhere**, although the grant record says it is Finance's (Q9).
5. **The internal invoice print hard-codes «(15%)»** in its header and prints no unit; F5 fixes both.
6. **The invoice page lives in the Sales folder** (phase-1 Q21 said it moves in phase 2); F5 moves it and keeps the old link working.
7. **No ZATCA work in phase 2.** If the owner's answers to Q1 show the cooperative is in a wave and the program is *not* integrated, that is urgent and outside this plan: the program's vendor (or a certified provider) is the fastest route before the wave date — phase 3 here would come too late for 1 February 2027.
8. **Shared files:** F5–F8 touch the Sales, Sustainability and Operations folders (port, links, read copies) and `packages/shared`; each slice report lists them with the reason, and their own tests must stay green.
9. **Walk users:** the Finance sample users need two-factor enrolment again before the owner's walk (as in phase 1).

## 12. Acceptance

`docs/FINANCE_COVERAGE.md` keeps one row per bullet of FIN §1–§16; every row that said «phase 2» now names its slice (F5–F8), and the rows of phase 3 stay «phase 3». The SAL rows about invoices and collection (`docs/SALES_COVERAGE.md`) are updated by the slice that changes them. Nothing is dropped silently, nothing is deployed (DECISIONS §1).
