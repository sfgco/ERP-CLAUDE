# Procurement module [PRC] — plan, data model, takeover of the thin stages and open questions

Written 2026-12-03 on `procurement-p1` from the whole `# PRC — المشتريات` chapter of `docs/SPECS.md` (§1–§10), the parts of EP (§9), SAL (§6), MKT (§10), OPS (§2.1, §2.3, §4) and FIN (§3, §4, §5, §6, §8, §11, §12, §13) that name this department, `CLAUDE.md`, `docs/DECISIONS.md` (§3, §4, §8, §20, §25, §28, §29, §30), `docs/WORKTREES.md`, and the code where Procurement's work already happens (listed file by file in §2). **No Procurement code is written until the owner approves this plan and answers (or defers) the questions in §10.**

Conventions: Arabic labels in «…» are verbatim from the specs and go into the `ar` locale unchanged. Money is integer halalas, quantities are numbers with a unit. Everything the spec leaves open (how many quotes, ceilings, alert days, targets, evaluation criteria) is a setting that **ships empty**; nothing is flagged, late or blocked on an empty rule (the standing rule of DECISIONS §28–§30). The department code is `procurement` (DECISIONS §3 seeds it as «المشتريات»). Sample data is invented; no real supplier, number, IBAN, phone or address enters the repository.

Two rules run through the whole plan:
- **Procurement never approves money.** It gathers quotes, recommends, orders after Finance's approval, receives and forwards documents. Every approval of an amount is Finance's, by the authority matrix, with the executive above the ceilings (PRC §9, FIN §12).
- **One record per real thing.** A request that already has a number (a Sales request, a Marketing ticket) keeps it; a supplier is one party; a supplier invoice is one Finance request; a container is one registry row.

## 1. Scope

In scope (PRC §1–§10): the purchase request from every department; suppliers, requests for quotes, quotes, comparison and recommendation; the hand-over to Finance for approval; the purchase order; supply follow-up and receipts (partial, late, returned); forwarding supplier invoices and receipt reports to Finance, with the order–receipt–invoice match; supplier evaluation; dashboard, the six KPIs and short reports; and the takeover of everything in §2.

Out of scope (and where it lives): approving, paying and recording amounts (Finance — built); the party master's tax and bank data (Finance — built); the container registry itself (Operations — built; Procurement feeds it); device and asset registers (IT — not built); budgets (Finance has none yet); warehouse stock of consumables (no spec asks for it); a supplier portal (no spec asks for it).

## 2. Where Procurement's work already happens today — taken over on the same record, never copied

### 2.1 Every place, file by file

**A. The Procurement stage of Sales requests [SAL §6.1 المرحلة الثانية والرابعة; DECISIONS §20]**
- `modules/sales/workflows.ts` — `procurementStates()`: `at_procurement` «لدى المشتريات» (3 business days), `execution_started` «بدأ التنفيذ», `execution_in_progress` «قيد المعالجة», `execution_rejected` «تم الرفض», `execution_cancelled` «تم الإلغاء», `execution_done` «تم الإنجاز»; `procurementTransitions()`: `send_to_procurement`, `procurement_to_finance`, `execution_start / progress / reject / cancel / done`, `resubmit_after_execution_reject`; `send_to_operations` is also open to Procurement. Used by container sale (CSR, by default), sorting (SRT) and cleaning (CLN).
- `modules/sales/requests.model.ts` — the `procurement` sub-document: `supplierPartyId`, `supplierName` (free text), `supplierQuoteAttachmentIds`, `receiptFormAttachmentId`, `deliveryDate`, `notes`; plus `needsProcurement`, `holder`, `holdersInvolved`.
- `modules/sales/requests.service.ts` — who holds the Procurement seat (`departmentRelations`: every member of the department `procurement` is `procurement_staff`, its department manager is `procurement_manager`), the queue `incomingHoldersFor`, the payload `procurementPayloadSchema`, events `sales.request.sent_to_procurement` / `procurement_updated`, notifications `sales.request.to_procurement` / `procurement_updated`, the overdue notice.
- `modules/sales/financePort.ts` — what Finance reads of the stage: «المورد المقترح», «ملاحظات المشتريات», the supplier quote files. The Sales request carries **no amount**: the Finance reviewer types the purchase amount on Finance's file (DECISIONS §29 plan §11 item 4).
- Web: `/incoming` («الطلبات الواردة من المبيعات»), the Procurement panel of `pages/sales/requests/RequestDetailPage.tsx`.

**B. Marketing's procurement tickets [MKT §10; DECISIONS §25 Q4, Q6, Q12 and the M2 notes]**
- `modules/marketing/model.ts` — `MktTicket`, numbered from the **same counter** this module's request uses (`purchaseRequest` → `PRQ-YYYY-#####`), with embedded `quotes[]` (`supplierName` free text, `amountHalalas`, `attachmentId`, `deliveryDays`, `notes`), `procurement.{recommendedQuoteId, notes, rejectionReason}`, `finance.approvedQuoteId`, and Marketing's receipt confirmation.
- `modules/marketing/workflows.ts` — `marketing_procurement` with the nine MKT §10.2 states verbatim; Procurement's transitions `send_to_finance`, `procurement_reject`, `start_execution`, `mark_processing`, `deliver`.
- `modules/marketing/requests.service.ts` — `addTicketQuote` (Procurement only), `ticketAction`, `confirmTicketReceipt`, the seat (member of the department `procurement`), events `marketing.procurement.*`, four notification types.
- `modules/marketing/financePort.ts` — `mktTicketFinancePort`: Finance approves one quote (`approval_only`); the ticket's requester, its sender and whoever of Procurement entered the quotes never decide it.
- Web: `/marketing/procurement`, `/incoming/marketing-procurement`; setting `marketing.procurementTypes`.

**C. Operations' supplier receipts and the container registry [OPS §2.1, §2.3, §4; DECISIONS §28 Q3, Q9]**
- `modules/ops/containers.service.ts` — `receiveFromSupplier`: the Operations desk records supplier (party or free-text name), the receipt document (required), type, count and optional numbers; it creates the containers with `received_supplier` «استلام من مورد» movements and publishes `ops.stock.received`. **Nothing subscribes to that event today.** Schema `opsSupplierReceiptSchema`, route `POST /ops/containers/receive`, screen `pages/ops/ContainersPages.tsx`.
- `opsContainers` and the append-only `opsContainerMovements`; types from `ops.containerTypes`. **Containers sold to a customer are not registered** (Q3) — this matters for Sales container-sale purchases.
- `modules/ops/sources.ts` says «Procurement joins when its module exists».

**D. Portal tickets addressed to Procurement [EP §9.1; DECISIONS §8]**
- `tickets.hiddenTargets` (default `finance`, `procurement`) hides the target; `tickets.managersOnlyTargets` keeps the managers-only rule; `TICKET_FORM_TARGETS` (`packages/shared/src/schemas/tickets.ts`) sends «المالية» to «طلب مالي جديد» — Procurement has no entry yet. `NUMBER_PREFIXES.purchaseRequest = 'PRQ'` is reserved since phase 1.

**E. Suppliers [FIN §8; DECISIONS §29 Q9]**
- `core/parties` — one party per outside organization, roles `customer` / `supplier` / `partner`, unique CR / unified / VAT numbers, status «نشطة / غير نشطة», bank data as a read copy of the last change **proposed by one Finance user and approved by another**, IBAN encrypted and masked. `parties:view` reads identity only; `parties:edit` is the Finance roles'; status is the Finance manager's.
- Finance's supplier side: `searchSuppliers`, the **proposed supplier** on a request (`supplier.proposed`, flag `supplier_proposed`), `linkSupplierInSession`; `pages/finance/PartiesPages.tsx`; the report `fin.report.suppliers`.
- Supplier names typed as free text today in three places: the Sales stage, Marketing's quotes, Operations' receipt.

**F. FIN §3 supplier-invoice requests and their payments [FIN §3–§6, §11; DECISIONS §29 Q20, §30 Q14]**
- `modules/finance/requests.model.ts` — `FinRequest` (`FRQ-…`), type «فاتورة مورد» among six; the block on supplier + invoice number (`dupKey`, a unique index) and the warning on supplier + amount; attachment kinds «الفاتورة / عرض السعر / أمر الشراء / محضر الاستلام / مستند مؤيد».
- `finCases` over every source through `FinSourcePort` (`modules/finance/ports.ts`, `sources.ts`); the one guard `assertFinanceStep` (`authority.ts`); the payments ledger `finPayments` (`PMT-…`); the expense register, statements, archive and the period export file.

**G. People and roles** — no `procurement_*` role exists in `core/rbac`; the seat is department membership inside the Sales and Marketing services. The seed has two sample Procurement employees (a manager and a specialist). The department smoke tests have no Procurement row.

### 2.2 The takeover table

| Real thing | Lives today | After this module | Number |
|---|---|---|---|
| A department's purchase request [PRC §2] | nowhere (the ticket target is hidden) | `prcRequests`, Procurement's own record; the portal target «المشتريات» opens its form for department managers (the Finance method) | `PRQ-…` (new, same counter as Marketing's) |
| A Sales request needing supply | Sales record with a thin stage | **stays the Sales record**; Procurement works on it through a port Sales exports; state, number and stage log stay there | keeps `CSR / SRT / CLN-…` |
| A Marketing procurement ticket | Marketing record with a thin stage | **stays the Marketing record**; same port method | keeps `PRQ-…` |
| Procurement's working file (buyer, RFQs, quotes, recommendation, order, receipts) | scattered fields on the three sources | `prcCases`: **one file per source, no number and no state of its own**, unique on the source (the `opsJobs` / `finCases` method — DECISIONS §28 Q1, §29 Q2) | shows the source's number |
| A supplier quote | embedded on the Marketing ticket; files only on the Sales request | one append-only store `prcQuotes`; existing ones **adopted once, as they are**; the sources keep read copies written through their ports | — |
| A supplier | a party, or free text | the party; a new name is a **proposed supplier** until Finance adds it (Q9 of §29 stands) | — |
| A purchase order | does not exist | `prcOrders`, an issued document with a snapshot | `PO-…` (see §10 Q9) |
| A receipt («محضر الاستلام») | a file on the Sales request; a note on the Marketing ticket; Operations' container receipt | one append-only store `prcReceipts`; a receipt of registry containers writes the Operations movements **in the same transaction** through Operations' own service; past receipts stay as they are | row of its order |
| A supplier invoice [PRC §6] | a FIN §3 request raised by a department | **stays a FIN §3 request** (`FRQ-…`), now raised from the order with the receipt reports and linked to it; existing ones are linked, never re-created (§10 Q14) | keeps `FRQ-…` |
| A payment | Finance's ledger | unchanged; Procurement reads the state | `PMT-…` |

Nothing is moved out of a source and no source loses a row of its history. What the takeover changes in other departments' folders is listed per slice in §9.

## 3. Data model (all in `modules/procurement/`, schemas in `packages/shared/src/schemas/procurement*.ts`)

**3.1 `prcRequests` — «طلب الشراء» [PRC §2].** `number` (`PRQ-…`), `departmentId` («القسم مقدم الطلب»), `requesterUserId` («اسم الموظف مقدم الطلب»: who prepared it), `sentByUserId` / `sentAt`, `typeCode` («نوع الطلب» from the list `procurement.requestTypes`: «أجهزة، أدوات، مواد تشغيلية، خدمات، صيانة، أخرى», editable), `items[]` (at least one: «وصف الاحتياج», «الكمية المطلوبة», unit, specifications — §10 Q4), `neededBy` («تاريخ الحاجة», a Riyadh day), `priority` («عاجل / متوسط / منخفض»), `attachments[]`, `estimatedBudgetHalalas` («الميزانية التقديرية إن وجدت»: the requester's estimate, labelled so and never summed as spending), optional `projectRef` (the link types Finance already uses), `state`, withdrawal reason, `deletedAt`. Drafts through `core/drafts`.

**3.2 `prcCases` — Procurement's file over any source.** Unique on `sourceType` (`prc_request` | `sales_request` | `mkt_ticket`) + `sourceId`. Read copies of the source row (number, department, title, the source's state and its Procurement stage), `buyerUserId` (the assigned employee), the recommendation (`quoteId`, reason, who, when), exception flags and their written justification (fewer quotes than the rule, direct purchase), `costCentreId` («مركز التكلفة إن وجد», picked from Finance's list, Finance may change it on its own file), «ملاحظات المشتريات», a read copy of Finance's decision (approved quote, approved amount, who, when), late flags. No number, no state.

**3.3 `prcRfqs` — «طلب عروض أسعار» [PRC §3 المهام].** The file it belongs to, the invited suppliers (party or proposed name, the contact used), the specification sheet, the reply deadline, how and when it was sent (a send log, append-only). Referenced by the source's number plus a sequence; no new number series.

**3.4 `prcQuotes` — the supplier quote [PRC §3], append-only.** File, optional RFQ, supplier (party, or proposed name with optional official numbers), «بيانات التواصل» as used on this quote, «المنتج أو الخدمة» (lines with quantity and unit price when the quote gives them), «عرض السعر» (the file, required), «قيمة العرض» (net, VAT rate, VAT, total — as the supplier's document states them), «مدة التوريد» (days), «صلاحية العرض» (a day), more attachments, notes, who entered it and when. A correction is a new row that supersedes the old one; nothing is edited or deleted. `adoptedFrom` marks a quote taken over from a Marketing ticket or a Sales request.

**3.5 `prcOrders` — «أمر الشراء».** `number` (`PO-…`), the file and source, the supplier **party** (required — a proposed supplier cannot be ordered from) with a snapshot of its legal name, tax number and address as issued, the approved quote, a snapshot of the lines (description, quantity, unit, unit price, tax), totals, delivery place, «تاريخ التوريد المتوقع», payment terms as text, the supply state (§4.2), the issue (who, when, the PDF) and the send log. An issued order is never edited: an amendment is a new version (`prcOrderVersions`, append-only); an amendment that raises the total above what Finance approved goes back to Finance first.

**3.6 `prcReceipts` — «محضر الاستلام» [PRC §5], append-only.** The order, the kind (`receipt` | `return`), «تاريخ الاستلام الفعلي», per line the quantity received, accepted and rejected, «ملاحظات أو نواقص», the document («محضر الاستلام أو فاتورة المورد» — either is accepted, as the spec says), photos, who recorded it, who of the requesting department confirmed it and when, and the Operations movement ids when the lines are registry containers. «الكمية المطلوبة» and «الكمية المستلمة» are computed from the order and these rows, never typed as totals.

**3.7 The supplier invoice — no new collection.** It is Finance's `FinRequest` with a new optional field `purchaseRef` (`orderId`, `receiptIds`), written through Finance's service. Procurement reads an order's invoices and their payment state through `modules/finance/share.ts`; Finance reads the match through `modules/procurement/share.ts` (§7.5).

**3.8 Suppliers.** `prcSupplierProfiles` — one per party: what it supplies (the request types), contact people (name, role, phone, email — «بيانات التواصل»), delivery and payment notes. It references the party and copies nothing legal, tax or bank. `prcSupplierEvaluations` — append-only, one row per finished order (§7.6).

**3.9 `prcEvents`** — append-only log of Procurement's actions on a file (who, when, what, note), beside the core stage log of the source.

**3.10 Settings (group «المشتريات»).** `procurement.requestTypes` (the six of §2, editable) · `procurement.units` · `procurement.quoteRules` (rows: from amount → minimum number of quotes; **empty**) · `procurement.directPurchaseCeilingHalalas` (**empty**) · `procurement.orderRequiredAboveHalalas` (**empty**) · `procurement.stageTargetDays` (**empty**) · `procurement.deliveryAlertDays` (**empty**) · `procurement.quoteExpiryAlertDays` (**empty**) · `procurement.receiptTolerancePercent` and `procurement.matchTolerance` (**empty** = exact) · `procurement.evaluationCriteria` (provisional list) · `procurement.sod` (switches of §5.3).

**3.11 The port.** `PrcSourcePort` (`rows`, `detail`, `act`, and callbacks that refresh the source's read copies after a quote, an order or a receipt), shaped like `FinSourcePort` and `OpsSourcePort`. Three implementations: the module's own request, `modules/sales/prcPort.ts`, `modules/marketing/prcPort.ts`. Towards Finance the module exports one port for its own request (`prc_request`, kind `approval_only`); Sales requests and Marketing tickets keep reaching Finance through their existing ports.

## 4. Workflow and states

### 4.1 The purchase request — workflow `prc_request` (editable in `/admin/workflows`)

| Code | Label | Where the label comes from | Holder |
|---|---|---|---|
| `draft` | «مسودة» | not in PRC — the saved draft (FIN §5 word) | requesting department |
| `new` | «جديد» | PRC §7 «الطلبات الجديدة» | Procurement |
| `under_review` | «قيد المراجعة» | not in PRC — MKT §10.2's word for the same step (quotes being gathered) | Procurement |
| `needs_info` | «يحتاج استكمال بيانات» | PRC §4 | whoever was asked: the requesting department (asked by Procurement) or Procurement (asked by Finance) |
| `at_finance` | «بانتظار اعتماد المالية» | PRC §4 | Finance |
| `approved` | «معتمد» | PRC §4 | Procurement (order to issue) |
| `rejected` | «مرفوض» — reason required | PRC §4 «مرفوض مع توضيح السبب» | — |
| `awaiting_supply` | «بانتظار التوريد» | PRC §5 | Procurement |
| `in_supply` | «قيد التوريد» | PRC §5 | Procurement |
| `partially_received` | «استلام جزئي» | PRC §5 | Procurement |
| `received` | «تم الاستلام» | PRC §5 | done |
| — | «متأخر» | PRC §5 | **computed**: shown in place of the three supply states once «تاريخ التوريد المتوقع» has passed and something remains, with the received quantity beside it (the rule of DECISIONS §30 Q12) |
| `cancelled` | «ملغي» — reason required | PRC §5 | — |

Transitions: the department manager **sends** (`draft → new`); Procurement **takes it** (`→ under_review`), **returns it** to the department (`→ needs_info`, reason) and the department **answers**; the Procurement manager may **reject** what cannot be supplied (reason) — a refusal of the request, not a decision on money; Procurement **sends to Finance** (`→ at_finance`, needs a recommended quote and the quotes rule of §7.1); Finance **approves** one quote (`→ approved`), **rejects** (reason) or **asks for completion** (back to Procurement, since the quotes are Procurement's — the Marketing rule); Procurement **issues the order** (`→ awaiting_supply`), marks it **in supply**, and receipts move it to «استلام جزئي» or «تم الاستلام»; the requester **withdraws** before Finance decides, the Procurement manager **cancels** after it (both with a reason). The requester's confirmation of receipt is recorded on the receipt, not as a state. The spec has no «مغلق»: the request ends at «تم الاستلام», «مرفوض» or «ملغي» (§10 Q20).

### 4.2 The order's supply state — the six of PRC §5, verbatim
«بانتظار التوريد، قيد التوريد، تم الاستلام، استلام جزئي، متأخر، ملغي». It is the order's state for every source; on the module's own request it is also the request's state (one order per request — §10 Q9).

### 4.3 The supplier invoice — the five of PRC §6 over Finance's states
Procurement's screens show PRC §6's words for Finance's FIN §5 states, in the one mapping table of DECISIONS §25 Q3: «جديدة» = مسودة · «بانتظار المراجعة» = مرسل للمالية / تحت المراجعة / بانتظار الاعتماد · «معتمدة» = معتمد / بانتظار السداد · «مرفوضة» = مرفوض · «تم الصرف» = مدفوع / مغلق. «يحتاج استكمال» has no PRC §6 word and is shown as Finance names it (what Marketing did). Finance keeps seeing FIN §5.

### 4.4 Sales requests and Marketing tickets — their own workflows, driven through the ports

| Procurement step | Sales request (SAL §6.1) | Marketing ticket (MKT §10.2) |
|---|---|---|
| arrives | «لدى المشتريات» | «قيد المراجعة» |
| sent to Finance | «بانتظار اعتماد المالية» | «بانتظار اعتماد المالية» |
| Finance approved | «بدأ التنفيذ» (container sale) | «معتمد» |
| order issued | «بدأ التنفيذ» | «قيد التنفيذ» |
| supply running | «قيد المعالجة» | «قيد المعالجة» |
| received in full | «تم الإنجاز» (with the receipt form and delivery date as read copies) | «تم التسليم» (Marketing then confirms receipt, as today) |
| refused / cancelled | «تم الرفض» / «تم الإلغاء» | «مرفوض» / «ملغي» |

No state or label of either source changes. Their existing pages, queues and tests keep working; the Procurement inbox is a second door to the same transitions.

### 4.5 Hand-off events (outbox) and notifications
Events: `procurement.request.sent`, `.returned`, `.sent_to_finance`, `.finance_decided`, `.cancelled`; `procurement.order.issued`, `.amended`, `.cancelled`; `procurement.receipt.recorded` (lines, quantities, document — for Operations, Finance and, later, IT), `.confirmed`; `procurement.invoice.sent`. The module subscribes to `ops.stock.received` only for receipts recorded without an order (§7.7). Notifications: a new request to Procurement; a return for completion; sent to Finance; Finance's decision to Procurement and the requester; order issued to the requester (and to the Operations desk when it carries registry containers); delivery due soon and overdue; receipt recorded (requester to confirm) and confirmed; invoice sent, decided and paid; «طلب إضافة مورد» to Finance. The Sales and Marketing notifications stay as they are.

## 5. Permissions and segregation of duties [PRC §9, FIN §12]

### 5.1 Roles
`procurement_staff` «موظف المشتريات» — implied for every active member of the department `procurement`; `procurement_manager` «مدير المشتريات» — implied for its department manager (the `DEPARTMENT_*_IMPLIED_ROLES` mechanism of DECISIONS §20). The same people who hold the seat today keep it; Sales and Marketing read the role instead of the department code.

### 5.2 Who does what

| Actor (PRC §9) | May | May not |
|---|---|---|
| «الأقسام» — department manager (and the delegates he already named for Finance, as preparers) | create, send, answer completion, withdraw, follow the status, read the comparison without editing it, confirm receipt | edit quotes, choose the supplier, approve, see supplier bank data |
| Other employees | nothing — «المشتريات» is a managers-only target (EP §9.1) | — |
| «المشتريات» — staff | take requests, RFQs, quotes, comparison, recommendation, prepare the order, follow supply, record receipts and returns, prepare the invoice hand-over | approve any amount, add a party, see IBANs, act on a request they raised |
| «المشتريات» — manager | everything staff do, plus: assign, reject a request, send to Finance, issue / amend / cancel an order, send invoices to Finance, evaluate suppliers, settings, reports | approve any amount; edit the authority matrix |
| «المالية» | review and approve purchase requests by the matrix, add suppliers, review, approve and pay invoices | edit quotes or receipts |
| «الإدارة التنفيذية» | read everything; approve above the ceilings, in Finance's seat (no second approval screen) | edit |
| System admin | settings and users | any approval (FIN §12) |

Checks key on role codes in code, never on grants alone (DECISIONS §20 change 2). A record outside the caller's reach answers 404.

### 5.3 Segregation of duties
1. Whoever raised, prepared or sent a request takes **no Procurement step** on it (quotes, recommendation, order) and no Finance step. A request of the Procurement department itself is sourced by a member who is not its requester.
2. Procurement holds no `approve` right on money. An order cannot be issued without Finance's approval recorded on the source, nor for more than it.
3. Whoever entered the quotes or the recommendation is added to the people `assertFinanceStep` refuses (as on Marketing's tickets).
4. The requesting department confirms the receipt; the one who recorded a receipt does not confirm it. Registry containers are received by the Operations desk.
5. The buyer of an order may record its receipt (`procurement.sod.buyerMayReceive` **on** — «مؤقت» until the owner says how many people work in Procurement; §10 Q19).
6. Finance's rules stand unchanged on the invoice: the sender never reviews, approves or pays; the approver never pays.
7. Bank data stays behind `parties:edit`; Procurement sees identity only.

## 6. Screens [PRC §10 — six outputs] and menu

| # | Output (PRC §10) | Screens |
|---|---|---|
| 1 | «صفحة استقبال طلبات الشراء» | `/procurement/requests` — one inbox over the three sources (source's number and state, the Procurement stage, buyer, need date, priority, late); the file page; **department side:** `/purchase-requests` (my department's requests), `/purchase-requests/new` (also what «رفع تذكرة ← المشتريات» opens), the request page with its status and history |
| 2 | «صفحة عروض الأسعار والموردين» | the quotes and comparison tab of a file (side by side: value, delivery time, validity, files); `/procurement/suppliers` and a supplier's page (profile, contacts, quotes, orders, computed facts, evaluations — no bank data) |
| 3 | «صفحة تحويل الطلبات للمالية» | `/procurement/to-finance` — ready to send, waiting at Finance, returned, decided; the hand-over form with the eight PRC §4 fields |
| 4 | «صفحة متابعة التوريد والاستلام» | `/procurement/supply` — orders by supply state and expected date; the order page (document, versions, receipts, returns, shortages); the receipt form, usable on a phone |
| 5 | «صفحة رفع الفواتير والمستندات للمالية» | `/procurement/invoices` — orders with receipts not yet invoiced, invoices by PRC §6 state, the match box; the hand-over form with the eight PRC §6 fields |
| 6 | «لوحة تحكم وتقارير مختصرة» | `/procurement` (dashboard), `/procurement/reports`, `/procurement/settings` |

Menu group «المشتريات» for the two Procurement roles; «طلبات الشراء» in the department managers' menu. Arabic-first, right-to-left, phone widths for the receipt and the department side. The existing pages `/incoming`, `/marketing/procurement` and Operations' «استلام من مورد» stay.

## 7. Cross-cutting designs

**7.1 How many quotes (§10 Q5).** `procurement.quoteRules` reads the recommended quote's total with VAT and names the minimum number of quotes. **Empty today:** one quote is enough and the file says «قاعدة عدد العروض غير محددة». With rows: fewer quotes than the rule needs a written justification («مبرر الاستثناء»), flagged for Finance, who decides.

**7.2 Urgent and small direct purchases (§10 Q6).** «عاجل» sorts the queue and is reported; it skips no step. A direct purchase is one quote with a written justification, still approved by Finance before the order. Small cash purchases stay where they already are — Finance's custody («عهدة») settled by ordinary requests — and never pass through Procurement. A purchase already made is a FIN §3 request, not a purchase request.

**7.3 The purchase order (§10 Q9).** Issued only from the quote Finance approved, to a supplier that is a party. HTML → PDF through `core/templates` with the cooperative's logo, the snapshot and the source's number as «مرجع الطلب»; sent as a composed draft with the PDF and marked «أُرسلت خارج النظام» until the email adapter is switched on (DECISIONS §20 Q5).

**7.4 Partial receipts and returns (§10 Q11, Q12).** Each delivery is a receipt row; the order's state follows the sums. A quantity above the order is refused (until a tolerance is given); more needs an amended order. A return is a row of kind `return` with its reason (list: «معيب، غير مطابق للمواصفات، زيادة عن المطلوب، أخرى» — provisional), document and photos; it lowers the accepted quantity and the match. Money already paid for returned goods is Finance's to recover — Procurement notifies and shows it (§8).

**7.5 The match before Finance pays (§10 Q13).** For an invoice linked to an order, Procurement computes: ordered vs accepted quantities, and the invoice's amount vs the order's amount for what was accepted. Result «مطابق» or «غير مطابق» with each difference named; exact while the tolerance is empty. It is shown on the order, on the hand-over form and on Finance's review page. An unmatched invoice needs Procurement's written reason to be sent; Finance sees the result when approving and the payment is refused while no accepted receipt exists, unless Finance records the exception with a reason.

**7.6 Supplier evaluation (§10 Q16).** Computed facts per supplier — orders, on-time deliveries, full receipts, returns, quoted vs actual delivery time — plus an optional rating by the Procurement manager when an order ends, on the criteria list. No overall score, ranking or automatic block until the owner gives a policy. «توصية بإيقاف التعامل» is a notice to the Finance manager, who owns the party's status.

**7.7 Containers and equipment into the Operations registry (§10 Q18).** An order line may be marked «حاويات تدخل سجل التشغيل» with a type from `ops.containerTypes`. Its receipt is recorded by the Operations desk on the existing screen, now picking the order instead of typing the supplier: one transaction writes the Procurement receipt and, through Operations' own service, the containers and their «استلام من مورد» movements with the order's reference. Lines of a Sales container sale are not registered (they go to the customer). Receipts recorded before this module stay as they are and are listed read-only. Other equipment has no registry yet (§8).

**7.8 Late rules (§10 Q17).** After «تاريخ التوريد المتوقع» with something remaining: «متأخر», and one notice per order to the buyer, the Procurement manager and the requester — no value needed. «قرب موعد التوريد», stage targets and quote-expiry alerts exist only once their settings have values. A stage past its target takes a delay reason as an append-only row (`stageDelayReasons` of core).

**7.9 Dashboard [PRC §7].** Eight cards under the spec's names, each counted with the filter of the list it opens: «إجمالي طلبات الشراء», «الطلبات الجديدة والمعلقة», «الطلبات بانتظار اعتماد المالية», «الطلبات المعتمدة والمرفوضة», «الطلبات التي لم يتم توريدها», «عمليات الاستلام المكتملة والجزئية», «إجمالي قيمة طلبات الشراء», «الفواتير المرفوعة للمالية». All three sources are counted, each once. A department manager sees his own department's figures; the executive reads all.

**7.10 KPIs [PRC §8]** — six definitions in the core KPI registry, computed, targets empty (§10 Q21):

| KPI | Proposed measure |
|---|---|
| «متوسط مدة معالجة طلب الشراء» | business days from arrival at Procurement to full receipt; the three parts shown beside it |
| «نسبة الطلبات المنفذة في الوقت المحدد» | requests received in full on or before «تاريخ الحاجة» ÷ requests received |
| «نسبة التوريد في الموعد المتفق عليه» | orders received in full on or before «تاريخ التوريد المتوقع» ÷ orders received |
| «عدد الطلبات المتأخرة» | open requests whose order is «متأخر» or whose need date has passed |
| «نسبة الطلبات المستلمة بالكامل» | finished orders received in full with no return ÷ finished orders |
| «متوسط مدة اعتماد الطلبات لدى المالية» | business days from «بانتظار اعتماد المالية» to Finance's decision |

**7.11 Reports («تقارير مختصرة»).** On the core export builder, scope taken from the user: requests by department, type and state · quotes and comparisons · orders and supply · receipts and returns · invoices sent to Finance · suppliers with their computed facts · delays and their reasons.

**7.12 Jobs.** Daily: overdue deliveries, deliveries due soon, need dates passed, quotes about to expire, stage targets — each notice once.

## 8. What waits for other modules or decisions

| Waits for | What |
|---|---|
| Finance — budgets (none yet) | checking a request against a budget; «الميزانية التقديرية» stays information |
| Finance — owner's values | the authority matrix ceilings (empty: the Finance manager approves any amount, the file says «حدود الاعتماد غير محددة») |
| Finance — supplier credit and refunds | money back for goods returned after payment; advance payments to suppliers |
| IT module (not built) | devices received → the asset register and custody (IT §7.3); IT vendor contracts on the same supplier parties (IT §7.4). Until then: the event `procurement.receipt.recorded` |
| Operations | a registry for equipment other than containers and vehicles (none exists; vehicles are added by the Operations manager) |
| Email adapter (off — DECISIONS §9) | sending RFQs and orders from inside the system |
| Accounting program (name unknown — DECISIONS §29 Q1) | exporting commitments (orders); only approved invoices and payments are exported, as today |
| Staging (DECISIONS §1) | the «deployed and checked on staging» line of the definition of done |

## 9. Slices (proposed — the spec has no phases)

Stacked branches `procurement-p1` → `procurement-p5`, each pushed with CI green; nothing merged into `main` before the owner's walk. Each slice reports every shared file it touched and why, and re-runs the Sales, Marketing, Operations and Finance suites.

**P1 — roles, the purchase request, one inbox (the takeover) [PRC §2, §9, §10.1; EP §9.1; SAL §6.1; MKT §10.2]**
Builds: the module, the two roles, `prcRequests` with drafts and manager-only sending, the workflow up to «قيد المراجعة» / completion / refusal / withdrawal, `prcCases` and the inbox over own requests, Sales requests and Marketing tickets (their existing actions through the ports — no behaviour change), assignment to a buyer, the portal target, settings and lists, sample seed, the department smoke rows.
Tests: each field's validation; manager sends, delegate only drafts, employee 403; a department sees only its own, other departments 404; every transition allowed and forbidden per role; a requester takes no Procurement step on his request; a Sales request and a Marketing ticket each appear once under their own number and state, and an inbox action is the source's transition (stage log on the source); a ticket to «المشتريات» is refused and points to the form; `PRQ` numbers never collide with Marketing's; audit rows; notifications.
Shared files: `packages/shared` — `permissions.ts` (implied roles), `notifications.ts`, `settings.ts`, `schemas/tickets.ts` (form target), `index.ts`; `apps/api` — `app.ts`, `bootstrap.ts`, `seed.ts`, `departments.smoke.test.ts`, `modules/tickets/service.ts` (the refusal message); **Sales folder** — new `prcPort.ts`, `requests.service.ts` (seat by role); **Marketing folder** — new `prcPort.ts`, `requests.service.ts` (seat by role); web — `router.tsx`, `AppShell.tsx`, `NotificationsPage.tsx`, `locales/ar`, `test/departments.test.ts`; `scripts/wt.mjs` and `docs/WORKTREES.md` (add `seedProcurement.ts` to the department's files).

**P2 — suppliers, RFQs, quotes, comparison, recommendation, hand-over to Finance [PRC §3, §4, §10.2, §10.3]**
Builds: the supplier list and profile over parties, «طلب إضافة مورد» to Finance, RFQs, the quotes store, the comparison, the recommendation with the quotes rule and its exception, the Finance port `prc_request`, Finance's decision back; adoption of the existing Marketing quotes and Sales quote files; read copies on both sources.
Tests: quote validations; no update or delete route exists; only Procurement adds quotes; the rule with an empty setting and with rows; justification required; no Procurement user can approve (403 on every door); Finance manager approves, executive above a ceiling; requester, sender and quote-enterer refused by `assertFinanceStep`; Finance's return lands at Procurement; a proposed supplier must become a party before approval; adoption runs once and invents no amount; `marketing-m2` and `sales-s2` suites green.
Shared files: `schemas/finance.ts` (`prc_request` source type and label), **Finance folder** `sources.ts` (one case); **Marketing folder** `requests.service.ts` (`addTicketQuote` writes through Procurement's store), `prcPort.ts`; **Sales folder** `prcPort.ts`, `financePort.ts` (the amount of the recommended quote on the row); `notifications.ts`, `settings.ts`, locale, router, menu.

**P3 — purchase orders, supply follow-up, receipts and returns [PRC §5, §10.4; OPS §2.1, §4; SAL §6.1 stage 4; MKT §10.2 steps 4–7]**
Builds: the order (snapshot, PDF, versions, send log), supply states, receipts and returns, the requester's confirmation, late rules and the daily job, registry containers through Operations' service, the Sales and Marketing execution states driven by orders and receipts, the receipt notice to Finance.
Tests: no order without Finance's approval, from a proposed supplier, above the approved amount, or by the requester; an issued order is immutable and an amendment is a new version; each supply state; partial sums; over-receipt refused; a return lowers the accepted quantity; receipts append-only; confirmation only by the requesting department and never by the recorder; a container line creates the containers and movements with the order's reference in one transaction and rolls back together; container-sale lines are not registered; the overdue notice once per order and nothing on empty alert days; Sales «تم الإنجاز» and Marketing «تم التسليم» follow the full receipt; `ops-o3` suite green.
Shared files: `numbering.ts` (`purchaseOrder: 'PO'`), `notifications.ts`, `settings.ts`, `schemas/ops.ts` (the receipt takes an order); **Operations folder** — `containers.service.ts`, `model.ts` (the movement's order reference), `routes.ts`, `pages/ops/ContainersPages.tsx`; **Sales** and **Marketing** `prcPort.ts`; job registration; locale, router.

**P4 — supplier invoices to Finance, the match, supplier evaluation [PRC §6, §10.5; FIN §3, §6, §11, §13]**
Builds: raising the invoice as a FIN §3 request from the order with its receipts, `purchaseRef`, PRC §6 labels, linking an existing request to an order, the match and its place on Finance's review page, the payment state read from the ledger, the evaluation.
Tests: the eight fields' validations; the duplicate block still holds for an invoice raised from an order; match results (exact, short quantity, amount above the order, after a return); unmatched needs a reason; payment refused with no accepted receipt unless Finance records the exception; the Procurement sender cannot review, approve or pay; approver ≠ payer; only the same supplier can be linked, and linking copies no amount; Procurement never sees a payment proof or an IBAN; evaluation only on a finished order and append-only; `finance-f1`…`f3` suites green.
Shared files: `schemas/finance.ts` (`purchaseRef`); **Finance folder** — `requests.model.ts`, `requests.service.ts` (raised by Procurement for a beneficiary department; the link), `share.ts` (invoice and payment state of an order), `review.service.ts` / `payments.service.ts` (ask the match), `pages/finance/ReviewPage.tsx` (the match box); `notifications.ts`, locale.

**P5 — dashboard, KPIs, reports, wrap-up [PRC §7, §8, §10.6]**
Builds: the eight cards with drill-downs, the six KPIs, the reports, the department-side figures, the executive's read, `docs/PRC.md` (demo walk), the coverage file completed.
Tests: each card equals the total of the list it opens, per role; each KPI on fixtures (business days, on-time, full receipt); export scope by role; the executive reads and cannot write; a department manager sees only his department.
Shared files: KPI and export registrations, the executive dashboard's aggregation if it lists departments, locale, router, menu, `CLAUDE.md` build order and `docs/DECISIONS.md` (with the owner's approval).

## 10. Questions for the owner — options and my recommendation

| # | Question | Options | Recommendation |
|---|---|---|---|
| Q1 | How are the Sales stage and Marketing's tickets taken over? | (a) They stay Sales' and Marketing's records with their numbers, states and logs; Procurement owns one file per source and acts through ports. (b) They are converted into Procurement requests. | **(a)** — the method already approved for Operations and Finance; (b) would give a second record or a second number. |
| Q2 | Who may raise a purchase request, and who approves it before Procurement? | (a) Department managers only; a delegate prepares the draft; the manager's sending is the approval. (b) Any employee raises, the manager approves. (c) (a) plus an executive approval before sourcing above an estimated amount. | **(a)** [EP §9.1, CLAUDE.md]. Reuse the delegates the manager already named for Finance, so there is one «الموظف المفوض» list. The money approval comes once, after the quotes, from Finance. (c) is a setting left empty if you want it later. |
| Q3 | What does the portal target «المشتريات» do? | (a) Opens the purchase request form, for department managers only, and stays hidden as a plain ticket (the Finance method). (b) Also accepts plain tickets (inquiry, complaint). | **(a)**; questions go as comments on the request. |
| Q4 | One item or several per request? | (a) Several items, each with description, quantity and unit, all of one «نوع الطلب». (b) Exactly one description and one quantity, as PRC §2 lists them. | **(a)** with one line shown by default — partial receipts need lines. The request types are the six of §2, editable. |
| Q5 | How many quotes, and from what value? | A table of «from amount → minimum quotes». | **Ship it empty** until you give the values; meanwhile one quote is enough and the file says the rule is unset. Fewer than the rule = written justification that Finance sees. Tell me the rows when you have them. |
| Q6 | Urgent and small direct purchases? | (a) «عاجل» only sorts; direct purchase = one quote + justification + Finance approval; small cash purchases stay on Finance's custody; no after-the-fact purchase requests. (b) A ceiling under which Procurement orders without Finance. | **(a)** — (b) would let Procurement commit money. `procurement.directPurchaseCeilingHalalas` (empty) only decides when a comparison is not asked for. |
| Q7 | Who sends the recommendation to Finance, and may Finance approve another quote? | (a) Staff prepare, the Procurement manager sends; Finance approves the recommended quote or another one with a reason. (b) Staff send too. | **(a)** for the module's own requests. The Sales and Marketing stages keep letting any Procurement member act (their rule since S2 / M2) unless you want them tightened too. |
| Q8 | Who adds a supplier? | (a) Unchanged (§29 Q9): Procurement types a proposed supplier and files «طلب إضافة مورد» with the documents; Finance adds the party; quotes link by themselves. (b) The Procurement manager adds identity and contact, Finance keeps tax and bank. | **(a)**. The recommended supplier must be a party before Finance approves; Procurement keeps its own profile (contacts, what it supplies) beside the party. |
| Q9 | The purchase order: document and number? | (a) Its own series `PO-YYYY-#####`, an immutable snapshot with versions, the request's number printed as its reference. (b) No series: printed under the request's number. One order per request, or several? | **(a)** — it is a document issued to an outside party, like a quote or an invoice, and one series serves the three sources. **One order per request**: a need that takes two suppliers is raised as two requests. |
| Q10 | How do RFQs and orders reach suppliers? | (a) Composed here, PDF attached, sent from the employee's mail and marked «أُرسلت خارج النظام»; every send logged. (b) Wait for the email adapter. | **(a)**, as Sales and Finance do. |
| Q11 | Who records and who confirms a receipt? | (a) Procurement records; the requesting department confirms; the Operations desk records registry containers. (b) Procurement alone. (c) The requesting department alone. | **(a)**. Over-receipt refused until you give a tolerance (empty). |
| Q12 | Returns to the supplier? | (a) A return row with reason, document and photos; lowers the accepted quantity and the match; Finance notified. (b) Not now. | **(a)**. Recovering money already paid is Finance's (§8). Reasons list provisional. |
| Q13 | The match of order, receipt and invoice: what does a mismatch stop? | (a) Sending needs Procurement's reason; Finance sees it; payment refused with no accepted receipt unless Finance records the exception. (b) Hard block on any difference. (c) Information only. | **(a)**; tolerance empty = exact. If the cooperative pays suppliers in advance, say so — it becomes Finance's recorded exception. |
| Q14 | How do supplier invoices connect to Finance's existing requests? | (a) The invoice **stays a FIN §3 request** (`FRQ-…`): Procurement raises it from the order with the receipt reports and it carries the order's reference; existing requests are linked to their order (same supplier only), never re-created; departments keep raising «فاتورة مورد» for what did not pass through Procurement. (b) Procurement keeps its own invoice record under the purchase request's number and Finance reads it through a port. | **(a)** — it is DECISIONS §30 Q14, keeps one store and one duplicate block for every supplier invoice, and changes Finance least. The request counts for the beneficiary department («القسم المستفيد») and is marked «مرفوع من المشتريات». |
| Q15 | Does an invoice that matches an approved order need Finance's approval again? | (a) Yes — the first approval is the commitment, the second the payment. (b) Review only when matched and not above the order. | **(a)** until the authority matrix has values; (b) is one rule to add then. |
| Q16 | Supplier evaluation? | (a) Computed facts plus an optional rating per finished order on a criteria list; no score, ranking or block. (b) Facts only. (c) A weighted score. | **(a)**. Criteria «الالتزام بالموعد، الجودة والمطابقة، السعر، التجاوب» are provisional. |
| Q17 | Late-delivery alerts and targets — the values? | Days before the expected date; days a stage may take; days before a quote expires. | **All empty** until you give them. The overdue notice after the expected date needs no value. |
| Q18 | Containers and equipment into the Operations registry? | (a) The Operations desk receives against the order; one transaction writes both sides; container-sale lines are not registered; a receipt with no order stays possible for the Operations manager with a reason. (b) Procurement records and Operations is only told. | **(a)**. Other equipment: an event only, until a registry exists (§8). |
| Q19 | How many people work in Procurement? | It decides `buyerMayReceive` and who sources the department's own requests. | Shipped **on** («مؤقت»), as Finance's `reviewerMayPay` was. |
| Q20 | Labels the spec does not have | «مسودة», «جديد» and «قيد المراجعة» before Finance; no «مغلق»; «متأخر» computed. | Accept the table of §4.1, or give your words. |
| Q21 | KPI definitions | The table of §7.10. | Accept or correct; targets stay empty. |
| Q22 | Reports | The seven of §7.11. | Accept or trim. |
| Q23 | Existing data | Marketing's quotes become store rows as they are; Sales quote files become quotes marked «مُسجَّل قبل وحدة المشتريات — بلا قيمة»; past container receipts stay Operations' rows, listed read-only. | **Adopt once, invent nothing** (the rule of §30 Q18). |
| Q24 | Must a supplier invoice above some amount have an order? | `procurement.orderRequiredAboveHalalas`. | **Empty**; when set, Finance's review flags «بدون أمر شراء». |

## 11. Things that need your eye

1. **Other departments' folders are touched** in P1–P4 (Sales, Marketing, Operations, Finance): new port files and small changes, each listed in §9 and again in its slice report. Their suites are re-run on every slice.
2. **The seat becomes a role.** Members of the department «المشتريات» get `procurement_staff` and its manager `procurement_manager` implicitly — the same people as today.
3. **A Sales request has no amount** for Finance today; from P2 the row carries the recommended quote's total, and Finance still enters its verified figure.
4. **PRC §5 says «محضر الاستلام أو فاتورة المورد»** — either document is accepted on a receipt.
5. **Finance gains one field and one source type** (`purchaseRef`, `prc_request`) and its reach rule lets Procurement raise an invoice for a beneficiary department. No Finance state, label or number changes.
6. **Operations' receipt screen** keeps working without an order (manager, with a reason) so nothing built in O3 breaks.
7. **`docs/WORKTREES.md`** does not list a seed file for Procurement; P1 adds `apps/api/src/seedProcurement.ts` to the department's files there and in `scripts/wt.mjs`.
8. **Screens are not checked in a browser**: they rest on typecheck, lint, the web build and the API tests; the owner walks them at the end.
9. **Public repo:** every supplier, number and amount in seeds and tests is invented.

## 12. Acceptance

The owner approves this plan with an answer (or «مؤقت») on each question of §10. Then P1 starts on this branch. Every slice ends with: lint, typecheck and the full test suite green, CI green on its branch, `docs/PRC_COVERAGE.md` updated row by row, the shared files listed, and a one-line report. Nothing is merged into `main` before the owner's walk and explicit approval.
