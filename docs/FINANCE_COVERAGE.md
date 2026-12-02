# FIN coverage — every bullet of `docs/SPECS.md` `# FIN — المالية` → where it lives → the test that proves it

Rule: nothing is dropped silently. A row that is not built yet names its slice, its phase or what it waits for. Spec text is verbatim; the words before « — » are the spec's own sub-heading for that list, and a table row is written «الخانة: التوضيح». Slices of phase 1 (`docs/FINANCE_PLAN.md` §9): F1 the department request, statements and the supplier side of the party master · F2 review, approval and the takeover of the thin Finance stages · F3 expenses, payments and dues · F4 archive, dashboard, reports and feeds. Phase 2 (revenue, collection, issuing customer invoices) and phase 3 (ZATCA) follow FIN §16. Questions Q1–Q23 are in `docs/FINANCE_PLAN.md` §10.

Status legend: ✅ built · 🟡 built in part, the row says what is missing · 🔜 planned slice or phase · ⏸ waits for an owner answer or another module.

**Skeleton written 2026-12-02 before any code: all 228 rows are 🔜.** The Implementation column names where the plan puts the row; it and the Test column are filled by the slice that builds the row, and the slice named in the Status column changes with the owner's answers. Several rows are already served in part by what exists today — the phase-0 invoice register, the thin Finance stages of Sales, Marketing, HR and Sustainability, the party master (plan §2); they stay 🔜 until Finance takes them over and tests them.

**Status after F1 (2026-12-02, branch `finance-f1`):** 61 rows ✅ and 16 rows 🟡 (built in part; each says what is left). Built: «طلب مالي جديد» with drafts, sending, withdrawal («ملغي») and the duplicate rules; «الموظف المفوض»; «كشف فواتير مجمع» weekly and monthly; cost centres and the Finance settings (lists by the Finance manager, the authority matrix and limits by the executive, nothing for the system admin); the party master's Finance side with encrypted bank data and a two-person change. Everything the owner has not decided is empty (DECISIONS §29). Nothing was checked visually — tests and an API walk only; the owner walks the screens.

**Status after F2 (2026-12-02, branch `finance-f2`):** 85 rows ✅, 18 rows 🟡, 125 rows 🔜, 0 rows ⏸. Built: «صفحة استقبال ومراجعة الفواتير» over every source (the departments' requests and the Finance stage of Sales, Marketing and HR records, each under its own number and state); the review file with Finance's own figures, tax category and cost centre per line; «طلب استكمال» and the department's answer; approval, rejection and return by the role the authority matrix names, with the Finance manager's recommendation above his ceiling; the segregation of duties enforced inside every source service; statement states and the who-sent overview; the monthly cut-off and the review target, both silent while empty. Not built yet: payments, the expense register, custody and dues (F3); the archive, the dashboard, the reports and the period export (F4).

## §1 الهدف من القسم

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §1 | إنشاء نظام مالي موحد يتيح لقسم المالية إدارة الإيرادات والمصروفات والفواتير والمدفوعات والمستحقات، واستقبال المطالبات المالية من جميع الأقسام، ومراجعتها واعتمادها وأرشفتها إلكترونياً. | `modules/finance` + `pages/finance`: requests, statements, parties, settings (F1 built) | `finance-f1.test.ts` | 🟡 F1, F2 built — payments F3, archive and reports F4 |
| §1 | ويهدف القسم إلى — تنظيم استقبال الفواتير والمطالبات المالية من مدراء الأقسام. | `modules/finance/requests.service.ts` + `statements.service.ts`; `/financial-requests`, `/financial-requests/statements` | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-f1.test.ts` «a statement gathers the invoices of its period» | ✅ F1 |
| §1 | ويهدف القسم إلى — متابعة المصروفات والإيرادات والمبالغ المستحقة. | expense register and dues (plan §3.3); revenue from the phase-0 register, managed in phase 2 | — | 🔜 F3 — revenue phase 2 |
| §1 | ويهدف القسم إلى — إصدار الفواتير للعملاء وتصديرها. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §1 | ويهدف القسم إلى — تنظيم المستندات المالية حسب القسم والأسبوع والشهر. | statements by department and period (`FinStatement`, filters on `/financial-requests/statements`) | `finance-f1.test.ts` «a statement gathers the invoices of its period» | 🟡 F1 built — the archive by year / month / week is F4 |
| §1 | ويهدف القسم إلى — متابعة الاعتمادات والمدفوعات والتحصيل. | authority matrix and approvals (plan §7.3); payments ledger (plan §3.3); collection in the phase-0 register | `finance-f2.test.ts` «the authority matrix: the first row that covers the total names the approver…» | 🟡 F2 built: the authority matrix and approvals — payments F3, collection phase 2 |
| §1 | ويهدف القسم إلى — تجهيز النظام للربط مستقبلاً مع هيئة الزكاة والضريبة والجمارك. | ZATCA fields stored on invoices since phase 0; integration per the official guides | — | 🔜 phase 3 |

## §2 الصفحة الرئيسية – لوحة التحكم المالية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §2 | تظهر لمدير المالية ملخصاً لحظياً عن الوضع المالي للجمعية. | `/finance` dashboard cards, each opening its list (plan §7.7) | — | 🔜 F4 |
| §2 | الفواتير الواردة: جميع الفواتير المستلمة من الأقسام والموردين | `/finance` dashboard cards, each opening its list (plan §7.7) | — | 🔜 F4 |
| §2 | بانتظار المراجعة: الفواتير التي لم يراجعها قسم المالية | `/finance` dashboard cards, each opening its list (plan §7.7) | — | 🔜 F4 |
| §2 | الفواتير الناقصة: الفواتير التي تحتاج إلى استكمال مستندات أو بيانات | `/finance` dashboard cards, each opening its list (plan §7.7) | — | 🔜 F4 |
| §2 | الفواتير المعتمدة: الفواتير التي اجتازت المراجعة والاعتماد | `/finance` dashboard cards, each opening its list (plan §7.7) | — | 🔜 F4 |
| §2 | بانتظار السداد: الفواتير المعتمدة التي لم يتم دفعها | `/finance` dashboard cards, each opening its list (plan §7.7) | — | 🔜 F4 |
| §2 | الفواتير المدفوعة: الفواتير التي تم تسجيل سدادها | `/finance` dashboard cards, each opening its list (plan §7.7) | — | 🔜 F4 |
| §2 | إجمالي الإيرادات: إجمالي المبالغ المسجلة من المبيعات والخدمات | card read from the phase-0 invoice register and marked as such (plan §7.7) | — | 🔜 F4 — managed in phase 2 |
| §2 | إجمالي المصروفات: المصروفات المسجلة حسب الفترة والقسم | `/finance` dashboard cards, each opening its list (plan §7.7) | — | 🔜 F4 |
| §2 | المستحقات: المبالغ المستحقة على العملاء أو للموردين | للموردين from the dues of `finCases`; على العملاء from the phase-0 register (plan §7.7) | — | 🔜 F4 |
| §2 | التقارير: تقارير أسبوعية وشهرية وسنوية قابلة للتصدير | `/finance` dashboard cards, each opening its list (plan §7.7) | — | 🔜 F4 |

## §3 استقبال الفواتير والمطالبات من الأقسام

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §3 | تُنشأ واجهة موحدة لجميع الأقسام لرفع الفواتير والمطالبات المالية إلى قسم المالية. | `pages/finance/RequestFormPage.tsx`, `RequestPage.tsx`; `requests.service.ts` `createRequest` / `updateRequest` / `sendInSession` — one form for every department, also reached from the «المالية» ticket target | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-f1.test.ts` «the المالية ticket target opens the same form» | ✅ F1 |
| §3 | آلية العمل — 1. يدخل مدير القسم إلى النظام. | department managers (`department_manager`) and named delegates reach `/financial-requests`; `access.ts` `finReach` | `finance-f1.test.ts` «each side sees only what is its own»; `finance-f1.test.ts` «the meta tells each role what it is» | ✅ F1 |
| §3 | آلية العمل — 2. يختار «طلب مالي جديد». | `/financial-requests/new` («طلب مالي جديد») | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it» | ✅ F1 |
| §3 | آلية العمل — 3. يحدد نوع الطلب ويدخل البيانات الأساسية. | `pages/finance/RequestFormPage.tsx`, `RequestPage.tsx`; `requests.service.ts` `createRequest` / `updateRequest` / `sendInSession` | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-f1.test.ts` «every field of the form is checked against its master record» | ✅ F1 |
| §3 | آلية العمل — 4. يرفق الفاتورة والمستندات المؤيدة. | attachments by kind (`finAttachmentSchema`), claimed through `core/files` | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-f1.test.ts` «every field of the form is checked against its master record» | ✅ F1 |
| §3 | آلية العمل — 5. يرسل الطلب إلى قسم المالية. | `POST /finance/requests/:id/actions` `send` — the manager's step; `sendProblems` names what is missing | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-f1.test.ts` «الموظف المفوض (Q5)» | ✅ F1 |
| §3 | آلية العمل — 6. يستقبل قسم المالية إشعاراً بالطلب. | `tellFinanceReceived` → `finance.request.received` to every Finance user | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-notifications.test.ts` | ✅ F1 |
| §3 | آلية العمل — 7. يراجع الموظف المالي البيانات والمرفقات. | `/finance/inbox` → `/finance/review/:sourceType/:id` (`cases.service`, `review.service`): «بدء المراجعة», Finance's figures and classification, «طلب استكمال», «تحويل للاعتماد» | `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval» | ✅ F2 |
| §3 | آلية العمل — 8. يعاد الطلب للقسم عند وجود نقص، أو يحول للاعتماد. | `/finance/inbox` → `/finance/review/:sourceType/:id` (`cases.service`, `review.service`): «بدء المراجعة», Finance's figures and classification, «طلب استكمال», «تحويل للاعتماد» | `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval»; `finance-f2.test.ts` «يحتاج استكمال: Finance asks, the department (manager or delegate) corrects its own data and answers» | ✅ F2 |
| §3 | آلية العمل — 9. بعد الاعتماد يسجل ضمن المصروفات أو المستحقات. | the approved case is the expense / due — no second record (plan §3.2, Q15) | `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval» | 🟡 F2 built: the approved file is the due (`finCases.approvedHalalas`, queue «المعتمدة») — the expense register and payments F3 |
| §3 | آلية العمل — 10. عند السداد يسجل تاريخ الدفع ورقم العملية ويرفق إثبات التحويل. | payments ledger `finPayments`: date, reference, proof (plan §3.3, Q8) | — | 🔜 F3 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — رقم الطلب: رقم تلقائي يصدره النظام | `nextNumber('financialRequest')` → `FRQ-YYYY-#####`, given when the draft is first saved | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it» | ✅ F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — القسم: القسم الذي رفع الطلب | `FinRequest.departmentId` — the manager's or delegate's own department only | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-f1.test.ts` «every field of the form is checked against its master record» | ✅ F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — مقدم الطلب: اسم الموظف أو مدير القسم | `requesterUserId` (who prepared it) and `sentByUserId` (the manager who sent it) | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-f1.test.ts` «الموظف المفوض (Q5)» | ✅ F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — نوع الطلب: فاتورة مورد، مصروف تشغيلي، عهدة، تعويض، اشتراك، أخرى | setting `finance.requestTypes` (the six of the spec, editable by the Finance manager) | `finance-f1.test.ts` «the meta tells each role what it is»; `finance-f1.test.ts` «Finance settings: lists by the Finance manager, the matrix by the executive»; `finance-notifications.test.ts` | ✅ F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — اسم المورد: الجهة التي أصدرت الفاتورة | `supplier.partyId` (a supplier of the party master) or `supplier.proposed` flagged `supplier_proposed`; picker `GET /finance/requests/suppliers` | `finance-f1.test.ts` «every field of the form is checked against its master record»; `finance-f1.test.ts` «a proposed supplier is matched to the party master» | ✅ F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — رقم الفاتورة: الرقم الموجود في الفاتورة | `supplierInvoiceNumber` + `invoiceNumberNorm` | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-f1.test.ts` «يمنع النظام تكرار رقم الفاتورة للمورد نفسه» | ✅ F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — تاريخ الفاتورة: تاريخ إصدار الفاتورة | `invoiceDate` (a Riyadh day) | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-f1.test.ts` «every field of the form is checked against its master record» | ✅ F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — تاريخ الاستحقاق: آخر موعد مطلوب للسداد | `dueDate`, not before the invoice date | `finance-f1.test.ts` «every field of the form is checked against its master record» | ✅ F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — وصف المصروف: سبب الفاتورة أو الخدمة أو المشتريات | `description` | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it» | ✅ F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — المبلغ قبل الضريبة: قيمة الفاتورة قبل الضريبة | `claimed.netHalalas` «حسب الفاتورة» | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-f1.test.ts` «every field of the form is checked against its master record»; `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval» | ✅ F1 — Finance's verified figure on its own lines F2 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — نسبة الضريبة: حسب الفاتورة والتصنيف الضريبي | `claimed.vatRateBp` «حسب الفاتورة»; tax categories in `finance.taxCategories` (provisional) | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-notifications.test.ts`; `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval» | ✅ F1 — Finance's tax category per line F2 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — قيمة الضريبة: مبلغ الضريبة | `claimed.vatHalalas` «حسب الفاتورة» | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-f1.test.ts` «every field of the form is checked against its master record»; `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval» | ✅ F1 — Finance's verified figure on its own lines F2 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — الإجمالي: المبلغ النهائي المطلوب | `claimed.totalHalalas`; net + VAT = total checked when sending | `finance-f1.test.ts` «every field of the form is checked against its master record»; `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval» | ✅ F1 — Finance's verified figure on its own lines F2 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — المشروع أو العقد: المشروع المرتبط بالمصروف إن وجد | `projectRef {type, id, label}` resolved through `core/records/resolvers` with the sender's own access | `finance-f1.test.ts` «المشروع أو العقد is a link»; `finance-f1.test.ts` «every field of the form is checked against its master record» | ✅ F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — مركز التكلفة: القسم أو المشروع الذي يتحمل المصروف إن وجد | `FinCostCentre` (one per department + Finance's own), picked from the active ones | `finance-f1.test.ts` «cost centres»; `finance-f1.test.ts` «every field of the form is checked against its master record» | ✅ F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — المرفقات: الفاتورة، عرض السعر، أمر الشراء، محضر الاستلام أو أي مستند مؤيد | `attachments[{attachmentId, kind}]` — الفاتورة / عرض السعر / أمر الشراء / محضر الاستلام / مستند آخر | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-f1.test.ts` «every field of the form is checked against its master record»; `finance-notifications.test.ts` | ✅ F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — الأولوية: عادي، عاجل، عاجل جداً | `priority` normal / urgent / very_urgent | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-notifications.test.ts` | ✅ F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — ملاحظات: أي توضيحات إضافية | `notes` | `finance-f1.test.ts` «each side sees only what is its own» | ✅ F1 |
| §3 | **ملاحظة:** لا يُطلب من مدير القسم إدخال بيانات محاسبية تفصيلية؛ يكفي تحديد طبيعة الطلب ورفع المستندات والبيانات الأساسية، ويكمل قسم المالية التصنيف المحاسبي. | the form asks for no accounting field: no expense type, no tax category, no paying account | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval» | ✅ F1 — Finance's classification on its file F2 |

## §4 تنظيم استقبال الفواتير أسبوعياً وشهرياً

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §4 | أ. رفع فاتورة منفردة — يستخدم عند وجود فاتورة أو مصروف جديد، بحيث يتم رفع كل فاتورة بشكل مستقل. | one request per invoice | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it» | ✅ F1 |
| §4 | ب. إرسال كشف فواتير مجمع — يستخدم لرفع مجموعة فواتير خلال الأسبوع أو الشهر. | `statements.service.ts`, model `FinStatement`; `pages/finance/StatementsPages.tsx` | `finance-f1.test.ts` «a statement gathers the invoices of its period» | ✅ F1 |
| §4 | ب. إرسال كشف فواتير مجمع — فترة التقرير: أسبوعي أو شهري | `periodType` weekly / monthly | `finance-f1.test.ts` «a statement gathers the invoices of its period»; `finance-f1.test.ts` «a weekly statement runs Sunday to Saturday» | ✅ F1 |
| §4 | ب. إرسال كشف فواتير مجمع — من تاريخ: بداية الفترة | `from` computed by `finPeriodOf` (week Sunday–Saturday, calendar month) | `finance-f1.test.ts` «a weekly statement runs Sunday to Saturday»; `finance-notifications.test.ts` | ✅ F1 |
| §4 | ب. إرسال كشف فواتير مجمع — إلى تاريخ: نهاية الفترة | `to` computed by `finPeriodOf` | `finance-f1.test.ts` «a weekly statement runs Sunday to Saturday»; `finance-notifications.test.ts` | ✅ F1 |
| §4 | ب. إرسال كشف فواتير مجمع — القسم: القسم صاحب المصروفات | `departmentId` | `finance-f1.test.ts` «a statement gathers the invoices of its period» | ✅ F1 |
| §4 | ب. إرسال كشف فواتير مجمع — مسؤول الرفع: مدير القسم أو الموظف المفوض | `uploaderUserId` — the manager or the delegate; only the manager sends | `finance-f1.test.ts` «a weekly statement runs Sunday to Saturday» | ✅ F1 |
| §4 | ب. إرسال كشف فواتير مجمع — عدد الفواتير: يحسب تلقائياً | `totals()` over the statement's requests — never typed | `finance-f1.test.ts` «a statement gathers the invoices of its period» | ✅ F1 |
| §4 | ب. إرسال كشف فواتير مجمع — إجمالي المبالغ: يحسب تلقائياً من الفواتير | `totals()` over the statement's requests — never typed | `finance-f1.test.ts` «a statement gathers the invoices of its period» | ✅ F1 |
| §4 | ب. إرسال كشف فواتير مجمع — ملف الكشف: Excel أو PDF عند الحاجة | `fileAttachmentId`, readable by the department and Finance only | `finance-f1.test.ts` «a statement gathers the invoices of its period» | ✅ F1 |
| §4 | ب. إرسال كشف فواتير مجمع — حالة الإرسال: مسودة، مرسل، تحت المراجعة، مكتمل | `FinStatement.state` verbatim; «مسودة» and «مرسل» built | `finance-f1.test.ts` «a statement gathers the invoices of its period»; `finance-notifications.test.ts`; `finance-f2.test.ts` «statements move to «تحت المراجعة» and «مكتمل» with their invoices; the overview shows who sent and who did not» | ✅ F1 — «تحت المراجعة» / «مكتمل» follow the review F2 |
| §4 | آلية المتابعة — يرفع مدير القسم الفواتير أولاً بأول، ويمكنه إرسال كشف أسبوعي أو شهري مجمع. | single requests any time; `POST /finance/statements` + `/send` sends the period's drafts with it in one transaction | `finance-f1.test.ts` «a statement gathers the invoices of its period»; `finance-f1.test.ts` «a weekly statement runs Sunday to Saturday» | ✅ F1 |
| §4 | آلية المتابعة — يمنع النظام تكرار رقم الفاتورة للمورد نفسه عند اكتشاف التطابق. | unique partial index `dupKey` = supplier + normalised invoice number → 409 `duplicate_invoice`; freed by «ملغي» | `finance-f1.test.ts` «يمنع النظام تكرار رقم الفاتورة للمورد نفسه»; `finance-f1.test.ts` «a proposed supplier is matched to the party master» | ✅ F1 |
| §4 | آلية المتابعة — تظهر للمالية قائمة بالفواتير حسب القسم والفترة. | `/finance/inbox` filtered by department, source and period of arrival; `/financial-requests/statements` by department and period | `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval»; `finance-f2.test.ts` «statements move to «تحت المراجعة» and «مكتمل» with their invoices; the overview shows who sent and who did not» | ✅ F2 |
| §4 | آلية المتابعة — يستطيع مدير المالية معرفة الأقسام التي رفعت فواتيرها والأقسام التي لم ترسل كشفها. | `GET /finance/statements/overview?month=` — the card «الأقسام التي أرسلت كشوفها والتي لم ترسل» on the statements page | `finance-f2.test.ts` «statements move to «تحت المراجعة» and «مكتمل» with their invoices; the overview shows who sent and who did not» | ✅ F2 — which departments owe a statement is the owner's (Q11): nobody is «لم يرسل» while `finance.statementPeriods` is empty |
| §4 | آلية المتابعة — يمكن تحديد موعد إغلاق شهري لاستقبال مستندات الفترة وفق السياسة المالية المعتمدة. | setting `finance.monthlyCutoffDay`; a document of a closed month is sent with «سبب التأخر عن موعد الإغلاق» and flagged «بعد موعد الإغلاق» | `finance-f2.test.ts` «the monthly cut-off and the review target count only once the owner gives them» | ✅ F2 — the day is the owner's (Q12): empty, nothing is late |

## §5 دورة مراجعة الفواتير والاعتماد

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §5 | مسودة: لم يتم إرسال الطلب | workflow `fin_request` state `draft`; soft-deleted when dropped | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-f1.test.ts` «ملغي: only the department manager withdraws» | ✅ F1 |
| §5 | مرسل للمالية: وصل الطلب إلى قسم المالية | transition `send` → `sent`; stage log row | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it» | ✅ F1 |
| §5 | تحت المراجعة: موظف المالية يراجع البيانات | workflow `fin_request` v2 (`review.service.financeStep`); every thin stage shows the same FIN §5 name through its port (`finState`) | `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval»; `finance-f2.test.ts` «a Sales request at its Finance stage: one file, the Sales number and state»; `finance-f2.test.ts` «a Marketing expense and a procurement ticket: Marketing's records and numbers»; `finance-f2.test.ts` «payroll runs and salary advances: HR's records and totals; payroll is for the Finance roles only; Customer Service transfers follow the Finance roles» | ✅ F2 |
| §5 | يحتاج استكمال: توجد بيانات أو مستندات ناقصة | workflow `fin_request` v2 (`review.service.financeStep`); every thin stage shows the same FIN §5 name through its port (`finState`) | `finance-f2.test.ts` «يحتاج استكمال: Finance asks, the department (manager or delegate) corrects its own data and answers»; `finance-f2.test.ts` «a Sales request at its Finance stage: one file, the Sales number and state»; `finance-f2.test.ts` «a Marketing expense and a procurement ticket: Marketing's records and numbers» | ✅ F2 |
| §5 | بانتظار الاعتماد: تمت المراجعة وينتظر موافقة صاحب الصلاحية | workflow `fin_request` v2 (`review.service.financeStep`); every thin stage shows the same FIN §5 name through its port (`finState`) | `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval»; `finance-f2.test.ts` «the authority matrix: the first row that covers the total names the approver…»; `finance-f2.test.ts` «payroll runs and salary advances: HR's records and totals; payroll is for the Finance roles only; Customer Service transfers follow the Finance roles» | ✅ F2 |
| §5 | معتمد: تمت الموافقة على الطلب | workflow `fin_request` v2 (`review.service.financeStep`); every thin stage shows the same FIN §5 name through its port (`finState`) | `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval»; `finance-f2.test.ts` «the authority matrix: the first row that covers the total names the approver…»; `finance-f2.test.ts` «a Sales request at its Finance stage: one file, the Sales number and state»; `finance-f2.test.ts` «a Marketing expense and a procurement ticket: Marketing's records and numbers» | ✅ F2 |
| §5 | مرفوض: تم رفض الطلب مع ذكر السبب | workflow `fin_request` v2 (`review.service.financeStep`); every thin stage shows the same FIN §5 name through its port (`finState`) | `finance-f2.test.ts` «a rejection needs a reason and frees the invoice number; a proposed supplier must be registered and linked»; `finance-f2.test.ts` «payroll runs and salary advances: HR's records and totals; payroll is for the Finance roles only; Customer Service transfers follow the Finance roles» | ✅ F2 |
| §5 | بانتظار السداد: معتمد ولم يتم دفعه | workflow `fin_request`; payment state from the ledger; closing locks the files (plan §4.1, §7.6) | — | 🔜 F3 |
| §5 | مدفوع: تم تسجيل عملية السداد | workflow `fin_request`; payment state from the ledger; closing locks the files (plan §4.1, §7.6) | — | 🔜 F3 |
| §5 | مغلق: اكتملت المعاملة وأُرشفت | workflow `fin_request`; payment state from the ledger; closing locks the files (plan §4.1, §7.6) | — | 🔜 F3 |
| §5 | يجب أن يسجل النظام اسم من قام بكل إجراء وتاريخه وملاحظاته، مع الاحتفاظ بسجل التعديلات. | stage log (actor, time, reason) + `FinRequestEvent` (created / edited with the fields touched) + core audit | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval» | 🟡 F1, F2 built: the department's and Finance's steps, figures and corrections — payment steps F3 |

## §6 إدارة المصروفات والمدفوعات

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6 | أ. سجل المصروفات — رقم المصروف: رقم تلقائي | the expense carries its request's number (Q15) | — | 🔜 F3 |
| §6 | أ. سجل المصروفات — تاريخ المصروف: تاريخ تسجيل العملية | the expense register — a view over approved `finCases` and their payments (plan §3.3) | — | 🔜 F3 |
| §6 | أ. سجل المصروفات — نوع المصروف: تشغيلي، إداري، تسويقي، صيانة، رواتب، أخرى | list `finance.expenseTypes`, set by Finance on the case lines (Q7) | — | 🔜 F3 — classified in F2 |
| §6 | أ. سجل المصروفات — القسم: القسم المستفيد | the expense register — a view over approved `finCases` and their payments (plan §3.3) | — | 🔜 F3 |
| §6 | أ. سجل المصروفات — المورد: الجهة المستفيدة من المبلغ | the expense register — a view over approved `finCases` and their payments (plan §3.3) | — | 🔜 F3 |
| §6 | أ. سجل المصروفات — المشروع: المشروع المرتبط بالمصروف إن وجد | the expense register — a view over approved `finCases` and their payments (plan §3.3) | — | 🔜 F3 |
| §6 | أ. سجل المصروفات — المبلغ: قيمة المصروف | the expense register — a view over approved `finCases` and their payments (plan §3.3) | — | 🔜 F3 |
| §6 | أ. سجل المصروفات — طريقة الدفع: تحويل بنكي، بطاقة، نقدي، أخرى | the platform's `PAYMENT_METHODS` on each payment (Q8) | — | 🔜 F3 |
| §6 | أ. سجل المصروفات — حالة الدفع: غير مدفوع، مدفوع جزئياً، مدفوع | the expense register — a view over approved `finCases` and their payments (plan §3.3) | — | 🔜 F3 |
| §6 | أ. سجل المصروفات — إثبات الدفع: إرفاق إيصال التحويل أو سند الصرف | the expense register — a view over approved `finCases` and their payments (plan §3.3) | — | 🔜 F3 |
| §6 | ب. متابعة المدفوعات — تسجيل المبلغ المطلوب والمبلغ المدفوع والمتبقي. | `finPayments` append-only; paid and remaining as read copies on the case (plan §3.3) | — | 🔜 F3 |
| §6 | ب. متابعة المدفوعات — تحديد تاريخ السداد الفعلي. | `finPayments` append-only; paid and remaining as read copies on the case (plan §3.3) | — | 🔜 F3 |
| §6 | ب. متابعة المدفوعات — إرفاق إثبات التحويل. | `finPayments` append-only; paid and remaining as read copies on the case (plan §3.3) | — | 🔜 F3 |
| §6 | ب. متابعة المدفوعات — إظهار الفواتير المتأخرة عن موعد السداد. | `/finance/payables` overdue list; daily alert job (plan §7.4) | — | 🔜 F3 |
| §6 | ب. متابعة المدفوعات — إمكانية البحث باسم المورد أو رقم الفاتورة أو القسم. | search on `/finance/expenses`, `/finance/payables`, `/finance/payments` | — | 🔜 F3 |
| §6 | ب. متابعة المدفوعات — ربط كل عملية دفع بالفاتورة الأصلية حتى لا تتكرر المصروفات. | `finPayments.caseId`; conditional insert on the remaining amount → no double payment (plan §3.3) | — | 🔜 F3 |

## §7 إدارة الإيرادات والفواتير الصادرة

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §7 | تكون هذه الصفحة مسؤولة عن متابعة الأموال المستحقة للجمعية من العملاء والعقود والخدمات. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — رقم العملية: رقم تلقائي | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — العميل: اسم العميل أو الجهة | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — رقم العميل: الرقم التعريفي في النظام | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — العقد أو المشروع: العقد المرتبط بالإيراد | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — الخدمة: بيع مواد، عقد نظافة، فرز، إتلاف، تأجير حاويات، أو غيرها | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — تاريخ الفاتورة: تاريخ إصدارها | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — المبلغ قبل الضريبة: قيمة الخدمة قبل الضريبة | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — الضريبة: قيمة ضريبة القيمة المضافة وفق المعاملة | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — الإجمالي: إجمالي الفاتورة | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — تاريخ الاستحقاق: الموعد المتوقع للتحصيل | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — المبلغ المحصل: ما تم استلامه فعلياً | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — المتبقي: المبلغ غير المحصل | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — حالة التحصيل: مستحق، محصل جزئياً، محصل بالكامل، متأخر | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | يكون إصدار الفاتورة من داخل النظام، ويفضل ربطه بالمبيعات والعقود حتى لا يعيد الموظف إدخال البيانات. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — شعار الجمعية وبياناتها الرسمية. | issuing from inside the system (plan §12 reference layout) | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — الاسم القانوني والرقم الضريبي والعنوان الوطني وفق البيانات المعتمدة. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — رقم الفاتورة وتاريخ الإصدار. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — بيانات العميل ورقمه الضريبي إذا كان مسجلاً. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — وصف الخدمة أو المنتج. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — الكمية وسعر الوحدة. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — المبلغ قبل الضريبة. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — قيمة الضريبة ونسبتها. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — الإجمالي شامل الضريبة. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — بيانات السداد والاستحقاق. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — رمز QR والبيانات التقنية المطلوبة حسب نوع الفاتورة ومتطلبات الفوترة الإلكترونية. | issuing from inside the system (plan §12 reference layout) | — | 🔜 phase 2 — QR phase 3 |
| §7 | خيارات التصدير والإرسال — PDF لإرسال الفاتورة للعميل. | issuing from inside the system (plan §12 reference layout) | — | 🔜 phase 2 |
| §7 | خيارات التصدير والإرسال — طباعة الفاتورة. | issuing from inside the system (plan §12 reference layout) | — | 🔜 phase 2 |
| §7 | خيارات التصدير والإرسال — Excel لتصدير سجل الفواتير. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | خيارات التصدير والإرسال — إرسال الفاتورة إلى البريد الإلكتروني للعميل. | issuing from inside the system (plan §12 reference layout) | — | 🔜 phase 2 |
| §7 | خيارات التصدير والإرسال — إصدار إشعار دائن أو مدين عند الحاجة وفق الصلاحيات والمتطلبات النظامية. | issuing from inside the system (plan §12 reference layout) | — | 🔜 phase 2 |
| §7 | خيارات التصدير والإرسال — الاحتفاظ بنسخة إلكترونية من الفاتورة وسجل إصدارها. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |

## §8 إدارة الموردين والعملاء والبيانات المالية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §8 | يحتوي النظام على سجل موحد للجهات التي تتعامل معها الجمعية. | `core/parties/finance.service.ts` (create, edit, status), `core/parties/routes.ts`; `pages/finance/PartiesPages.tsx` | `finance-f1.test.ts` «only Finance adds and edits parties» | ✅ F1 |
| §8 | اسم الجهة: الاسم الرسمي | `legalNameAr` (+ `legalNameEn`) | `finance-f1.test.ts` «only Finance adds and edits parties» | ✅ F1 |
| §8 | نوع الجهة: عميل أو مورد أو كليهما | `roles` customer / supplier / partner — «كليهما» is both; a role another department gave is never removed here | `finance-f1.test.ts` «only Finance adds and edits parties» | ✅ F1 |
| §8 | الرقم الموحد أو السجل التجاري: حسب نوع الجهة | `unifiedNumber`, `crNumber` — unique | `finance-f1.test.ts` «only Finance adds and edits parties» | ✅ F1 |
| §8 | الرقم الضريبي: رقم التسجيل في ضريبة القيمة المضافة إن وجد | `vatNumber` — unique | `finance-f1.test.ts` «only Finance adds and edits parties» | ✅ F1 |
| §8 | العنوان: العنوان الوطني أو عنوان المنشأة | `nationalAddress` | `finance-f1.test.ts` «only Finance adds and edits parties» | ✅ F1 |
| §8 | البريد الإلكتروني: البريد المالي أو الرسمي | `email` | `finance-f1.test.ts` «only Finance adds and edits parties» | ✅ F1 |
| §8 | رقم التواصل: رقم مسؤول الجهة | `phone` | `finance-f1.test.ts` «only Finance adds and edits parties» | ✅ F1 |
| §8 | بيانات الحساب البنكي: عند الحاجة للصرف أو التحصيل | `Party.bank` (IBAN encrypted, last four digits in clear) + `PartyBankChange`: proposed by one Finance user, approved by another; audited reveal | `finance-f1.test.ts` «bank data: proposed by one Finance user and approved by another» | ✅ F1 |
| §8 | المستندات: السجل التجاري، شهادة الضريبة، الآيبان وغيرها | `core/documents` owner type `party` (cr / vat_certificate / iban_letter / other) with expiry; the IBAN letter is always sensitive | `finance-f1.test.ts` «party documents» | ✅ F1 |
| §8 | حالة الجهة: نشطة أو غير نشطة | `status` active / inactive — switched by the Finance manager with a reason; an inactive supplier cannot be picked | `finance-f1.test.ts` «only Finance adds and edits parties»; `finance-f1.test.ts` «every field of the form is checked against its master record» | ✅ F1 |
| §8 | تُربط بيانات الجهة بالفواتير والعقود والمدفوعات، مع منع تكرار إنشاء المورد أو العميل إذا كان مسجلاً مسبقاً. | requests name the party by id; unique official numbers → 409 `duplicate_number`; same name → 409 `same_name` unless confirmed | `finance-f1.test.ts` «only Finance adds and edits parties»; `finance-f1.test.ts` «a proposed supplier is matched to the party master» | ✅ F1 |

## §9 التقارير المالية والتصدير

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §9 | تكون التقارير قابلة للفلترة حسب التاريخ والقسم والمشروع والمورد والعميل، مع إمكانية تصديرها إلى Excel وPDF. | export resource `finance.report.*` on the core export builder: filters, preview, Excel, printable HTML (plan §7.7) | — | 🔜 F4 |
| §9 | تقرير الإيرادات: معرفة الإيرادات حسب الفترة والخدمة | Sales already reports them from the phase-0 register (`sales.report.*`); Finance's own report | — | 🔜 phase 2 |
| §9 | تقرير المصروفات: متابعة المصروفات حسب القسم والتصنيف | export resource `finance.report.*` on the core export builder: filters, preview, Excel, printable HTML (plan §7.7) | — | 🔜 F4 |
| §9 | تقرير الفواتير الواردة: جميع فواتير الموردين والأقسام | export resource `finance.report.*` on the core export builder: filters, preview, Excel, printable HTML (plan §7.7) | — | 🔜 F4 |
| §9 | تقرير الفواتير الصادرة: جميع الفواتير التي أصدرتها الجمعية | Sales already reports them from the phase-0 register (`sales.report.*`); Finance's own report | — | 🔜 phase 2 |
| §9 | تقرير المدفوعات: ما تم دفعه والمتبقي | export resource `finance.report.*` on the core export builder: filters, preview, Excel, printable HTML (plan §7.7) | — | 🔜 F4 |
| §9 | تقرير التحصيل: المبالغ المحصلة والمتأخرة | Sales already reports them from the phase-0 register (`sales.report.*`); Finance's own report | — | 🔜 phase 2 |
| §9 | تقرير ضريبة القيمة المضافة: ملخص المبالغ الخاضعة للضريبة والضريبة حسب التصنيف | input side from the case lines by tax category (Q6); output side from the register | — | 🔜 F4 — output side phase 2 |
| §9 | تقرير الموردين: إجمالي التعاملات والمبالغ المستحقة لكل مورد | export resource `finance.report.*` on the core export builder: filters, preview, Excel, printable HTML (plan §7.7) | — | 🔜 F4 |
| §9 | تقرير الأقسام: مصروفات كل قسم خلال الفترة | export resource `finance.report.*` on the core export builder: filters, preview, Excel, printable HTML (plan §7.7) | — | 🔜 F4 |
| §9 | تقرير المشاريع: الإيرادات والمصروفات لكل مشروع | expenses per linked record (`projectRef`); revenue per project | — | 🔜 F4 — revenue side phase 2 |
| §9 | التقرير الشهري: ملخص مالي شامل للشهر | expense side from the register, with the revenue lines of the phase-0 register (plan §7.7) | — | 🔜 F4 |
| §9 | التقرير السنوي: ملخص مالي شامل للسنة | expense side from the register, with the revenue lines of the phase-0 register (plan §7.7) | — | 🔜 F4 |

## §10 الإعداد للربط مع هيئة الزكاة والضريبة والجمارك

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §10 | يجب أن يُبنى النظام بحيث يدعم متطلبات الفوترة الإلكترونية من البداية، ويكون قابلاً للربط مستقبلاً مع منصة «فاتورة» التابعة للهيئة. | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — الاسم القانوني للمنشأة: مطابق للبيانات الرسمية | the seller snapshot on each invoice from one settings record (plan §12) | — | 🔜 phase 2 — sent in phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — الرقم الضريبي: تعريف المنشأة ضريبياً | the seller snapshot on each invoice from one settings record (plan §12) | — | 🔜 phase 2 — sent in phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — العنوان الوطني: بيانات المنشأة في الفواتير | the seller snapshot on each invoice from one settings record (plan §12) | — | 🔜 phase 2 — sent in phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — نوع الفاتورة: ضريبية أو ضريبية مبسطة بحسب العملية | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — بيانات العميل: الاسم والرقم الضريبي عند انطباق المتطلبات | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — تفاصيل المنتجات والخدمات: الوصف والكمية وسعر الوحدة | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — التصنيف الضريبي: نسبة الضريبة أو المعاملة المناسبة لكل بند | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — تاريخ ووقت الإصدار: توثيق وقت إصدار الفاتورة | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — رقم الفاتورة المتسلسل: تتبع الفواتير ومنع التكرار | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — المعرّف الفريد UUID: معرف تقني للفواتير | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — رمز QR: وفق متطلبات نوع الفاتورة ومرحلة التكامل | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — ملف XML: الصيغة المنظمة المطلوبة للفوترة الإلكترونية | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — حالة الربط: بانتظار الإرسال، تم الإرسال، مقبول، مرفوض | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — رد الهيئة: حفظ نتيجة الإرسال ورسالة الخطأ عند وجودها | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | آلية الربط المستقبلية — 1. يصدر النظام الفاتورة من بيانات العملية. | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |
| §10 | آلية الربط المستقبلية — 2. يتحقق من اكتمال الحقول وصحة البيانات. | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |
| §10 | آلية الربط المستقبلية — 3. ينشئ بيانات الفاتورة بالصيغة الفنية المطلوبة. | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |
| §10 | آلية الربط المستقبلية — 4. يرسلها إلى منصة فاتورة عبر واجهات الربط API بعد استكمال متطلبات التسجيل والتهيئة. | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |
| §10 | آلية الربط المستقبلية — 5. يستقبل نتيجة المعالجة ويحفظها. | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |
| §10 | آلية الربط المستقبلية — 6. يعرض حالة الفاتورة في النظام، ويتيح معالجة الأخطاء وفق ضوابط الهيئة. | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |
| §10 | آلية الربط المستقبلية — 7. يحتفظ بنسخة الفاتورة وبياناتها وسجل الإرسال. | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |
| §10 | **ملاحظة:** تختلف متطلبات الإرسال بين الفاتورة الضريبية وفاتورة الضريبة المبسطة، كما يحدد تطبيق مرحلة الربط وفق موجات الهيئة ومدى انطباق المتطلبات على الجمعية. يجب الرجوع إلى الأدلة الفنية الرسمية عند التنفيذ. | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |
| §10 | المراجع الرسمية — https://www.zatca.gov.sa/en/E-Invoicing/Pages/default.aspx | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |
| §10 | المراجع الرسمية — https://www.zatca.gov.sa/en/E-Invoicing/SystemsDevelopers/Pages/Simplified-technical-guide.aspx | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |

## §11 الربط مع بقية أقسام ERP

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §11 | المبيعات: أوامر البيع، العقود، الفواتير الصادرة، التحصيل | Sales Finance stage through `modules/sales/financePort.ts`; invoices and collection in the phase-0 register | `finance-f2.test.ts` «a Sales request at its Finance stage: one file, the Sales number and state» | 🟡 F2 built: the Finance stage of a Sales request in the inbox — orders, contracts, invoices, collection phase 2 |
| §11 | المشتريات: طلبات الشراء المعتمدة، عروض الأسعار، فواتير الموردين، محاضر الاستلام | Marketing's `PRQ` tickets and the Sales purchase stage through ports; supplier invoices as FIN §3 requests until the Procurement module (Q20) | `finance-f2.test.ts` «a Sales request at its Finance stage: one file, the Sales number and state»; `finance-f2.test.ts` «a Marketing expense and a procurement ticket: Marketing's records and numbers» | 🟡 F2 built: Marketing's `PRQ` tickets and the Sales purchase stage — Procurement's own records wait for its module |
| §11 | الموارد البشرية: مسيرات الرواتب، البدلات، السلف، المستحقات، ومطالبات الموظفين | `modules/hr/financeStagePort.ts` (payroll run, final settlement, salary advance); employee claims as «تعويض» requests | `finance-f2.test.ts` «payroll runs and salary advances: HR's records and totals; payroll is for the Finance roles only; Customer Service transfers follow the Finance roles» | 🟡 F2 built: payroll and advance decisions, settlements read in the inbox — payments F3 |
| §11 | التشغيل: مصروفات التشغيل، الصيانة، الوقود، والمشتريات التشغيلية | «طلب مالي جديد» raised by the Operations manager | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it» | ✅ F1 |
| §11 | التسويق: ميزانيات الحملات، فواتير الإعلانات، المؤثرين، ومصاريف المشاريع | Marketing expenses `FRQ` through `modules/marketing/financePort.ts`; spent figures back through `share.ts` | `finance-f2.test.ts` «a Marketing expense and a procurement ticket: Marketing's records and numbers» | 🟡 F2 built: decisions on expenses and tickets — payments F3, spent figures F4 |
| §11 | التنمية والشراكات: مصروفات المبادرات، المنح، التبرعات والإيرادات المرتبطة بها حسب طبيعتها | «طلب مالي جديد» raised by the Sustainability manager | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it» | 🟡 F1 built — initiative revenue phase 2 |
| §11 | التقنية: اشتراكات الأنظمة، الأجهزة، الصيانة، وعقود الموردين | «طلب مالي جديد» raised by the department manager (type «اشتراك» and the others) | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-f1.test.ts` «the meta tells each role what it is» | ✅ F1 |
| §11 | **قاعدة أساسية:** أي طلب مالي ينتقل بين الأقسام بنفس رقم الطلب والمرفقات وسجل الموافقات، ولا يُنشأ له سجل جديد عند انتقاله إلى المالية. | `finCases`: one file per source record, no number and no state of its own; ports `sales/financePort`, `marketing/financePort`, `hr/financeStagePort`, `finance/requests.port` | `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval»; `finance-f2.test.ts` «a Sales request at its Finance stage: one file, the Sales number and state»; `finance-f2.test.ts` «a Marketing expense and a procurement ticket: Marketing's records and numbers» | ✅ F2 |

## §12 الصلاحيات والمسؤوليات

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §12 | مدير القسم: رفع الفواتير والمطالبات ومتابعة طلبات قسمه | `finReach().managed` — raise, send, withdraw and read the department's own requests | `finance-f1.test.ts` «each side sees only what is its own»; `finance-f1.test.ts` «ملغي: only the department manager withdraws» | ✅ F1 |
| §12 | الموظف المفوض: رفع المستندات والرد على طلبات الاستكمال | `FinDelegate` named and ended by the department manager; prepares drafts and statements, never sends | `finance-f1.test.ts` «الموظف المفوض (Q5)»; `finance-f1.test.ts` «a weekly statement runs Sunday to Saturday»; `finance-f2.test.ts` «يحتاج استكمال: Finance asks, the department (manager or delegate) corrects its own data and answers» | ✅ F1 — answering «يحتاج استكمال» F2 |
| §12 | موظف المالية: مراجعة الفواتير وتسجيل المصروفات والإيرادات | review, approval and reading rights per the matrix (plan §5, Q3) | `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval»; `finance-f2.test.ts` «يحتاج استكمال: Finance asks, the department (manager or delegate) corrects its own data and answers» | 🟡 F2 built: review of every source — the expense register F3, revenue phase 2 |
| §12 | مدير المالية: اعتماد العمليات ضمن حدود صلاحياته ومراجعة التقارير | review, approval and reading rights per the matrix (plan §5, Q3) | `finance-f2.test.ts` «segregation of duties: nobody decides their own request…»; `finance-f2.test.ts` «the authority matrix: the first row that covers the total names the approver…» | 🟡 F2 built: approval within the matrix, recommendation above it — reports F4 |
| §12 | الإدارة التنفيذية: الاطلاع والاعتماد حسب الصلاحيات المعتمدة | review, approval and reading rights per the matrix (plan §5, Q3) | `finance-f2.test.ts` «segregation of duties: nobody decides their own request…»; `finance-f2.test.ts` «the authority matrix: the first row that covers the total names the approver…» | ✅ F2 — the limits themselves are the owner's (Q3) |
| §12 | مسؤول النظام: إدارة الإعدادات والمستخدمين والربط التقني دون صلاحية اعتماد مالي تلقائية | `core/settings/routes.ts` refuses the `finance` group; `/finance/*` gives the system admin nothing | `finance-f1.test.ts` «Finance settings: lists by the Finance manager, the matrix by the executive»; `finance-f1.test.ts` «each side sees only what is its own» | ✅ F1 |
| §12 | يجب فصل صلاحية إنشاء الطلب عن مراجعته واعتماده وصرفه، وتحديد حدود الاعتماد وفق مصفوفة الصلاحيات المالية المعتمدة. | segregation rules and `finance.authorityMatrix` in `modules/finance/authority.ts` (plan §5, §7.3, Q3, Q4) | `finance-f2.test.ts` «segregation of duties: nobody decides their own request…»; `finance-f2.test.ts` «the authority matrix: the first row that covers the total names the approver…»; `finance-f2.test.ts` «a Sales request at its Finance stage: one file, the Sales number and state»; `finance-f2.test.ts` «a Marketing expense and a procurement ticket: Marketing's records and numbers» | 🟡 F2 built: creating, reviewing and approving are separated on every route (`authority.assertFinanceStep`) — paying F3; limits from the owner |

## §13 متطلبات إضافية مهمة

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §13 | إشعارات تلقائية عند وصول فاتورة جديدة أو طلب استكمال. | `finance.request.received`, `finance.statement.received` | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-notifications.test.ts`; `finance-f2.test.ts` «يحتاج استكمال: Finance asks, the department (manager or delegate) corrects its own data and answers» | ✅ F1 — «طلب استكمال» F2 |
| §13 | تنبيه قبل موعد استحقاق الفواتير وبعد تجاوز موعد السداد. | daily job; offsets `finance.dueAlertDaysBefore` empty until the owner's value (plan §7.4, Q17) | — | 🔜 F3 — values from the owner |
| §13 | بحث برقم الفاتورة أو المورد أو العميل أو القسم. | search on the inbox, the register, the ledger and the archive | `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval» | 🟡 F2 built: search on the inbox and the lists — the registers and reports F3–F4 |
| §13 | رفع عدة مرفقات لكل طلب، مثل PDF وExcel والصور. | `attachments[]` through `core/files` (PDF, Excel, images) | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-f1.test.ts` «every field of the form is checked against its master record» | ✅ F1 |
| §13 | معاينة المستند داخل النظام قبل تنزيله. | `core/files` signed URL opened in the browser from the request page («فتح») | `finance-f1.test.ts` «each side sees only what is its own» | ✅ F1 |
| §13 | منع تكرار الفواتير قدر الإمكان من خلال التحقق من المورد ورقم الفاتورة والقيمة. | block on supplier + invoice number; warning on supplier + total answered with a reason (`duplicateConfirmReason`); window `finance.duplicateWarnDays` (empty = all live requests) | `finance-f1.test.ts` «يمنع النظام تكرار رقم الفاتورة للمورد نفسه» | ✅ F1 |
| §13 | سجل تدقيق يحفظ كل تعديل أو اعتماد أو رفض. | core audit on every write of F1 (requests, statements, delegates, settings, parties, bank changes) | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; `finance-f1.test.ts` «bank data: proposed by one Finance user and approved by another»; `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval» | 🟡 F1, F2 built: edits, approvals and rejections — payments F3 |
| §13 | صلاحيات تمنع الموظفين غير المخولين من الاطلاع على الرواتب والحسابات البنكية. | party bank data: `parties:edit` holders only, masked, audited reveal; the executive and the system admin read no bank block | `finance-f1.test.ts` «bank data: proposed by one Finance user and approved by another»; `finance-f1.test.ts` «party documents» | ✅ F1 |
| §13 | نسخ احتياطي وأرشفة إلكترونية للمستندات. | `/finance/archive` (plan §7.6); backups with the deployment (DECISIONS §1) | — | 🔜 F4 — backups wait for the deployment decisions |
| §13 | دعم اللغة العربية واتجاه الكتابة من اليمين إلى اليسار، وإمكانية الاستخدام من الجوال والكمبيوتر. | Arabic copy in `locales/ar/common.json` (`fin.*`), RTL, phone-first cards and forms; not checked visually — the owner walks the screens | web `source-hygiene.test.ts` (C19, H8) | 🟡 F1, F2 screens built — F3–F4 screens; visual walk by the owner |

## §14 المخرجات المطلوبة من قسم التقنية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §14 | 1. لوحة تحكم مالية. | `/finance` (plan §6, §7.7) | — | 🔜 F4 — the queue cards of the inbox are built (F2) |
| §14 | 2. نموذج رفع طلب مالي من الأقسام. | `/financial-requests`, `/financial-requests/new`, `/financial-requests/:id`, `/financial-requests/statements` | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it»; web `departments.test.ts` | ✅ F1 |
| §14 | 3. صفحة استقبال ومراجعة الفواتير. | `/finance/inbox` (queues, filters, flags) and `/finance/review/:sourceType/:id` | `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval» | ✅ F2 |
| §14 | 4. سجل موحد للموردين والعملاء. | `/finance/parties`, `/finance/parties/:id` — supplier side; the customer file stays the CRM's | `finance-f1.test.ts` «only Finance adds and edits parties»; web `departments.test.ts` | ✅ F1 |
| §14 | 5. إدارة المصروفات والمدفوعات. | `/finance/expenses`, `/finance/payables`, `/finance/payments` (plan §6) | — | 🔜 F3 |
| §14 | 6. إدارة الإيرادات والتحصيل. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §14 | 7. إصدار وتصدير الفواتير. | issuing from inside the system (plan §12) | — | 🔜 phase 2 |
| §14 | 8. التقارير المالية الأسبوعية والشهرية والسنوية. | `/finance/reports` — expense side (plan §7.7) | — | 🔜 F4 — revenue side phase 2 |
| §14 | 9. أرشيف إلكتروني للمستندات. | `/finance/archive` (plan §7.6) | — | 🔜 F4 |
| §14 | 10. نظام إشعارات وموافقات. | notification types of F1 (six) in the centre under «المالية» | `finance-notifications.test.ts`; `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval»; `finance-f2.test.ts` «the authority matrix: the first row that covers the total names the approver…» | 🟡 F1, F2 built: eleven notification types, approvals by the matrix — payment alerts F3 |
| §14 | 11. تجهيز تقني للفوترة الإلكترونية والربط مع هيئة الزكاة والضريبة والجمارك. | ZATCA fields stored on invoices since phase 0 | — | 🔜 phase 3 |

## §15 رحلة الفاتورة داخل النظام

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §15 | 1. **مدير القسم:** يرفع الفاتورة ويحدد القسم والمورد والمبلغ وسبب الصرف. | `pages/finance/RequestFormPage.tsx`, `RequestPage.tsx`; `requests.service.ts` `createRequest` / `updateRequest` / `sendInSession` | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it» | ✅ F1 |
| §15 | 2. **النظام:** يعطيها رقماً تلقائياً ويرسل إشعاراً للمالية. | `FRQ` number + `finance.request.received` | `finance-f1.test.ts` «a department manager saves a draft, completes it and sends it» | ✅ F1 |
| §15 | 3. **موظف المالية:** يراجع المستندات والقيم والضريبة والتصنيف المالي. | the review file: documents, the department's values, Finance's lines (expense type, tax category, recoverable VAT, cost centre) | `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval»; `finance-f2.test.ts` «a rejection needs a reason and frees the invoice number; a proposed supplier must be registered and linked» | ✅ F2 |
| §15 | 4. **صاحب الصلاحية:** يعتمد أو يرفض أو يعيد الطلب للاستكمال. | «اعتماد», «رفض» (reason), «طلب استكمال», «إعادة إلى المراجعة» by the role the matrix names | `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval»; `finance-f2.test.ts` «يحتاج استكمال: Finance asks, the department (manager or delegate) corrects its own data and answers»; `finance-f2.test.ts` «a rejection needs a reason and frees the invoice number; a proposed supplier must be registered and linked» | ✅ F2 |
| §15 | 5. **المالية:** تسجل الفاتورة وتتابع السداد وترفق إثبات الدفع. | the register, dues and the payments ledger with proof (plan §3.3) | — | 🔜 F3 |
| §15 | 6. **الإغلاق والتقارير:** تحفظ الفاتورة وتظهر في تقرير القسم والتقرير المالي للفترة. | closing, the archive, the department and period reports | — | 🔜 F3, F4 |

## §16 التوصية في مراحل التنفيذ

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §16 | المرحلة الأولى — نموذج رفع الطلب المالي من الأقسام. | slice F1 | `finance-f1.test.ts` (18 tests) | ✅ F1 |
| §16 | المرحلة الأولى — صفحة مراجعة واعتماد الفواتير. | slice F2 | `finance-f2.test.ts` «the inbox, review, Finance figures, sending to the approver and the approval» | ✅ F2 |
| §16 | المرحلة الأولى — سجل المصروفات والمدفوعات. | slice F3 | — | 🔜 F3 |
| §16 | المرحلة الأولى — أرشفة المستندات. | slice F4 | — | 🔜 F4 |
| §16 | المرحلة الأولى — التقارير الأساسية. | slice F4 | — | 🔜 F4 |
| §16 | المرحلة الثانية — إدارة الإيرادات والتحصيل. | Finance phase 2 (plan §1, §12) | — | 🔜 phase 2 |
| §16 | المرحلة الثانية — إصدار الفواتير للعملاء. | Finance phase 2 (plan §1, §12) | — | 🔜 phase 2 |
| §16 | المرحلة الثانية — ربط الفواتير بالمبيعات والعقود والمشتريات. | Finance phase 2 (plan §1, §12) | — | 🔜 phase 2 |
| §16 | المرحلة الثانية — التقارير المالية المتقدمة. | Finance phase 2 (plan §1, §12) | — | 🔜 phase 2 |
| §16 | المرحلة الثالثة — تجهيز التكامل الفني مع هيئة الزكاة والضريبة والجمارك. | Finance phase 3 (plan §1) | — | 🔜 phase 3 |
| §16 | المرحلة الثالثة — تطبيق الفوترة الإلكترونية حسب المتطلبات المنطبقة. | Finance phase 3 (plan §1) | — | 🔜 phase 3 |
| §16 | المرحلة الثالثة — أتمتة التحقق من الفواتير ومتابعة حالات الإرسال والقبول والرفض. | Finance phase 3 (plan §1) | — | 🔜 phase 3 |
| §16 | **التوصية النهائية:** ابدؤوا بثلاث واجهات أساسية: رفع الطلب المالي من الأقسام، مراجعة المالية، والتقارير المالية. ثم أضيفوا إصدار الفواتير والربط الضريبي بعد ضبط البيانات والصلاحيات. بهذه الطريقة يكون النظام سهلاً على مدراء الأقسام ولا يتحول إلى عبء إدخال بيانات على المالية. | screen one — the department request — built | `finance-f1.test.ts` | 🟡 F1, F2 built: the department request and the Finance review — reports F4 |
