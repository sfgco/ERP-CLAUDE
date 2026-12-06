# Procurement [PRC] — demo walk

Slices (docs/PRC_PLAN.md §9, approved in DECISIONS §31): **P1** الأدوار، طلب الشراء من الأقسام، وارد المشتريات الواحد (استلام مراحل المبيعات والتسويق) · **P2** الموردون وطلبات عروض الأسعار والعروض والمقارنة والتوصية والتحويل للمالية · **P3** أوامر الشراء ومتابعة التوريد والاستلام والإرجاع · **P4** فواتير الموردين إلى المالية والمطابقة وتقييم الموردين · **P5** لوحة التحكم والمؤشرات والتقارير. Built on the stacked branches `procurement-p1` → `procurement-p5`; **not merged before the owner's walk**.

**Checked by the owner, not by automation:** the owner asked that his browser is not driven; the steps below were built on the API tests, an API walk with the sample logins, the web build and the source tests. He walks them himself.

## Run it
```bash
cd ../erp-1-procurement
pnpm install && pnpm seed && pnpm dev      # API http://localhost:4600 · web http://localhost:5260 · DB eayni_procurement
```
A database seeded before `procurement-p1` has no purchase requests: `pnpm seed` again adds them (it never touches what is already there). The same holds for each later slice: a database seeded with P1 gains the P2 samples on the next `pnpm seed`.

Sample logins (password `Sample12345!`, sample data only; **every item, need, supplier and amount in the sample is invented**):

| Login | Who | Role | What to look at |
|---|---|---|---|
| `khalid@eayni.local` | مدير التشغيل | department manager | raises, sends and withdraws Operations' purchase requests; answers Procurement's completion request |
| `fahad@eayni.local` | مشرف موقع | «الموظف المفوض» of Operations (the Finance list — Q2) | prepares drafts and answers completion requests; has no «إرسال إلى المشتريات» |
| `sultan@eayni.local` | مدير المبيعات | department manager | Sales' own purchase requests (one under review, one withdrawn) |
| `hind@eayni.local` | مدير التسويق | department manager | a draft and a request refused by Procurement |
| `nasser@eayni.local` | مدير المشتريات | department manager of «المشتريات» → «مدير المشتريات» by implication (Q4) | the inbox, assignment, refusal, «إعدادات المشتريات» |
| `talal@eayni.local` | أخصائي مشتريات | member of «المشتريات» → «موظف المشتريات» | the inbox; takes, asks for completion, acts on Sales' and Marketing's records |
| `abdullah@eayni.local` | الإدارة التنفيذية | `executive` | reads the inbox and every file; no step |
| `omar@eayni.local` | موظف تشغيل | employee | no «المشتريات» group; «رفع تذكرة» offers no Procurement target |
| `abdulaziz@eayni.local` | مدير المالية | `finance_manager` | P2: approves or rejects purchase requests in «وارد المالية»; adds supplier parties |
| `shahad@eayni.local` | محاسب | `finance_staff` | P2: returns a purchase request to Procurement; marks «طلب إضافة مورد» as added |

P3 adds no login: `fahad@eayni.local` (Operations' desk — `ops_staff`) receives the ordered containers in «سجل الحاويات»; khalid and sultan confirm their receipts; abdulaziz and shahad read every order and are told of each receipt and return.

## Walk — P1 (about 15 minutes)

The seed leaves Operations, Sales and Marketing requests in every P1 state: two «مسودة» (fahad's air conditioner waiting for khalid; hind's exhibition stands), two «جديد» (khalid's urgent tool kits; his sorting bags, past their need date), one «قيد المراجعة» (sultan's printer supplies, taken by talal), one «يحتاج استكمال بيانات» (khalid's forklift repair — Procurement asks for the fault report), one «مرفوض» (hind's camera — nasser's reason) and one «ملغي» (sultan's carpet cleaning, withdrawn). The Sales container sale and the Marketing tickets the earlier seeds sent to Procurement are in the same inbox under their own numbers.

1. **Menu** — khalid → group «المشتريات»: «طلبات الشراء». nasser and talal see «وارد المشتريات», «طلبات الشراء» and «إعدادات المشتريات». abdullah sees the same three. omar has no «المشتريات» group. [PRC §9]
2. **«طلب شراء جديد»** — khalid → «طلبات الشراء» → «طلب شراء جديد»: نوع الطلب (the six of PRC §2), تاريخ الحاجة, الأولوية (عاجل / متوسط / منخفض), then one line per item — وصف الاحتياج, الكمية, الوحدة (a list, or type another), المواصفات — «إضافة سطر» for more; الميزانية التقديرية (optional), «مرتبط بـ» a project or contract by its number (optional), المرفقات, ملاحظات. No supplier and no price is asked — that is Procurement's work. «حفظ المسودة» gives the number `PRQ-…` at once (one series with Marketing's tickets). [PRC §2; Q1]
3. **Send** — on the draft «إرسال إلى المشتريات». An incomplete draft names what is missing (type, at least one line, need date, priority; a need date already past is refused). Sent: «جديد»; nasser and talal are told «وصول طلب شراء جديد إلى المشتريات»; «سجل الطلب» shows who created, edited and sent it. After sending the department cannot edit it. [PRC §2; plan §4.1]
4. **The delegate** — fahad → «طلبات الشراء»: only the air-conditioner draft he prepared; he edits it and the page says the manager sends it. khalid opens the same draft and sends it. [FIN §12 «الموظف المفوض»; Q2]
5. **From a ticket** — khalid → «رفع تذكرة»: the list offers «المشتريات — نموذج «طلب شراء جديد»»; choosing it opens the form, not a ticket. omar's list has neither Finance nor Procurement. [EP §9.1; DECISIONS §8; Q3]
6. **The inbox** — talal → «وارد المشتريات» `/procurement/requests`: one list over **three sources** — the departments' requests `PRQ-…`, the Sales request `CSR-…` «لدى المشتريات» and Marketing's tickets `PRQ-…` — each under its own number and **its own state name**, with the department, the need, the type, the need date, the buyer and «متأخر» on khalid's sorting bags («تجاوز تاريخ الحاجة»). Filters: source, phase, department, priority, buyer, «المفتوحة فقط», «المتأخرة», «غير المسندة», «المسندة إليّ»; search by number, need or type. [PRC §10.1; Q1]
7. **Take a request** — talal → khalid's tool kits → «استلام الطلب للمراجعة»: «قيد المراجعة», and «موظف المشتريات» is talal. The file shows the request's lines, files and log (left), Procurement's own file — buyer and notes — and «سجل المشتريات» (right). [PRC §3; plan §4.1]
8. **Ask for completion** — talal → «طلب استكمال بيانات من القسم» with a reason: «يحتاج استكمال بيانات»; khalid and fahad are told. fahad → the request: the amber box shows the question; «استكمال البيانات» edits the lines; «الرد على طلب الاستكمال» with a note or a file sends it back «قيد المراجعة» and talal is told. The seeded forklift repair is already waiting for this answer. [PRC §4 «يحتاج استكمال بيانات»; plan §4.1]
9. **Refuse** — nasser → a request «جديد» or «قيد المراجعة» → «رفض الطلب» with a reason: «مرفوض», the department is told and sees the reason. talal has no «رفض الطلب». hind's camera shows the result. [plan §4.1 «رفض المشتريات»]
10. **Withdraw** — khalid → a request not yet decided by Finance → «سحب الطلب» with a reason: «ملغي»; the buyer (or all of Procurement) is told. fahad has no «سحب الطلب». sultan's carpet cleaning shows the result. [plan §4.1 «سحب القسم»]
11. **Assignment** — nasser → any file → «تعديل» in «ملف المشتريات»: picks the buyer among Procurement's people (told «أُسند إليك طلب شراء»); changing a buyer asks for a reason; notes are Procurement's own. talal can only take a file nobody holds («أتولى هذا الطلب»). [plan §5.3]
12. **Nobody works his own request** — nasser raises a request for «المشتريات» itself: in the inbox he has no step on it and cannot be named its buyer; talal takes it. [plan §5.3 rule 1]
13. **Sales' request** — talal → the `CSR-…` container sale: Sales' data (customer, rep, quantity), its log, and Procurement's step of the Sales workflow «تحويل إلى المالية للاعتماد» with the supplier's name, the quote files and Procurement's notes. Done here or on Sales' own page, it is the same transition: Sales' state becomes «بانتظار اعتماد المالية», Sales' stage log and Sales' notifications are written, and «فتح الطلب في قسمه» opens the same record. [SAL §6.1 المرحلة الثانية; Q1]
14. **Marketing's ticket** — talal → a Marketing ticket «قيد المراجعة»: its quotes are listed (added on Marketing's page in this slice); «تحويل إلى المالية» asks for the recommended quote when there is more than one; «رفض الطلب» needs a reason. Marketing's page shows the same state and notes. [MKT §10.2]
15. **The executive** — abdullah → «وارد المشتريات»: every file, no button. khalid and shahad (Finance) have no inbox. [PRC §9]
16. **Settings** — nasser → «إعدادات المشتريات»: «أنواع طلبات الشراء» (add one; a type already used is deactivated, not removed), «الوحدات», «المدة المستهدفة لكل مرحلة» — **empty and «مؤقت حتى اعتماد المالك»**: nothing is late on a stage without a target. talal and abdullah read them only. [PRC §8; Q17]

## Walk — P2 (about 15 minutes)

The seed adds (once, on a database seeded with P1): three invented suppliers added by Finance (`10100008xx`), two with Procurement's profile; khalid's safety helmets «قيد المراجعة» with a request for quotations `…/1` sent by e-mail and WhatsApp and three quotes (one corrected); sultan's notebooks recommended and ready to send; khalid's tyre pump «بانتظار اعتماد المالية» (the faster quote recommended); sultan's label printer returned by Finance to Procurement; khalid's truck-scale maintenance approved by abdulaziz; sultan's exhibition boards rejected by Finance with its reason; khalid's sorting bags recommended on a supplier not in the register, with «طلب إضافة مورد» waiting at Finance.

17. **Quotes on a file** — talal → «وارد المشتريات» → khalid's safety helmets: the card «عروض الأسعار والموردين» shows the quotes side by side — المورد, القيمة قبل الضريبة, الضريبة, الإجمالي, مدة التوريد, صلاحية العرض, the files — with «الأقل سعراً», «الأسرع توريداً», «منتهي الصلاحية» and «مورد غير مسجل» marks, and the replaced quote under «عروض صُحّحت». The rule line reads **«قاعدة عدد العروض غير محددة»** (empty, «مؤقت حتى اعتماد المالك») and the count of quotes. [PRC §3 البيانات; Q5]
18. **Add a quote** — «إضافة عرض سعر»: the supplier from the register (search by name or number) or a proposed name with its CR or VAT number; contact; net, VAT rate (15% by default), VAT and total (the total must equal net + VAT); delivery days; validity (not in the past); the quote file (required) and more files; the RFQ it answers. Saved quotes are never edited or deleted: «تصحيح» adds a new quote that replaces it. khalid, abdullah and Finance have no button. [PRC §3; plan §3.3]
19. **Request quotations** — «طلب عروض أسعار»: the invited suppliers, the specification, the reply date, files → `PRQ-…/1`. «تسجيل الإرسال» records each send — channel (البريد الإلكتروني، واتساب، الهاتف، تسليم باليد، أخرى), to whom — as **«أُرسلت خارج النظام»**: the system sends nothing to suppliers. [PRC §3 المهام; Q10]
20. **Recommend** — «التوصية بالعرض الأنسب»: the quote and the reason; the cost centre from Finance's list (optional). A quote without an amount, replaced or expired cannot be recommended. With the owner's rule set (nasser → «إعدادات المشتريات» → «عدد عروض الأسعار المطلوبة حسب القيمة»), fewer quotes than it asks need **«مبرر الاستثناء»**, which Finance sees; under «سقف الشراء المباشر» one quote is enough. [PRC §3 «تحديد العرض الأنسب»; Q5, Q6]
21. **«تحويل الطلبات للمالية»** — talal → `/procurement/to-finance`: «جاهز للتحويل» (sultan's notebooks), «بانتظار اعتماد المالية», «أعادته المالية», «قرار المالية» — each request once, with its recommended supplier and total. [PRC §10.3]
22. **Send to Finance** — nasser → sultan's notebooks → «تحويل إلى المالية للاعتماد»: the form shows what Finance will read — رقم طلب الشراء, اسم المورد, قيمة الشراء, عرض السعر المعتمد, القسم المستفيد, مركز التكلفة إن وجد — and asks for files and «ملاحظات المشتريات». talal prepares but does not send (Q7). Without a recommendation it is refused. abdulaziz and shahad are told. [PRC §4]
23. **Finance's file** — abdulaziz → «وارد المالية» → «طلب شراء» khalid's tyre pump: one file under the request's own number, «اعتماد فقط» (nothing is paid against a purchase request — P4 pays the supplier's invoice); the facts carry the lines, the recommended quote and its reason, the count against the rule, the exception and every quote. [FIN §11; PRC §4]
24. **Approve, reject, return** — abdulaziz «اعتماد المالية» (the recommended quote, or another with «سبب اعتماد عرض غير الموصى به»): «معتمد»; khalid, the buyer and Procurement are told; the department's page shows the decision and the comparison (read-only). shahad may only return it: «طلب استكمال من المشتريات» goes **to Procurement, not the department** — sultan's label printer shows it, with «إعادة الإرسال إلى المالية» for nasser. A rejection needs a reason (sultan's exhibition boards). No Procurement user approves anywhere; with `finance.authorityMatrix` set, an amount above the ceiling goes to abdullah; whoever added a quote or recommended never decides (فصل المهام). [PRC §4 حالات الطلب; FIN §12; Q7]
25. **A supplier not in the register** — khalid's sorting bags at Finance carry «مورد مقترح»: approval is refused until the supplier is a party. talal → «الموردون» → «طلبات إضافة الموردين» shows the pending request; shahad adds the party in «الأطراف» (FIN §8) and marks the request «أُضيف إلى السجل» with it; the quotes on that name link to the party by themselves (nothing on them is edited) and abdulaziz approves. [DECISIONS §31 Q8]
26. **Suppliers** — talal → «الموردون»: the supplier parties with what they supply, contacts and quotes count; a supplier's page shows its identity (never bank data), Procurement's profile (what it supplies, contacts, delivery and payment notes — talal edits, abdullah and Finance read) and its quotes on every file. [PRC §3 البيانات; plan §3.8]
27. **Marketing and Sales on the same store** — a Marketing ticket: its old quotes are adopted once with their own ids; a quote added on Procurement's page is listed on Marketing's page too, and «تحويل إلى المالية» sends the recommended one. The Sales request: its quote files from before become quotes «بلا قيمة»; once a quote with its value is recommended, «تحويل إلى المالية للاعتماد» fills the supplier and its file on the Sales record and Finance reads the amount. [Q23; MKT §10.2; SAL §6.1]

## Walk — P3 (about 15 minutes)

The seed adds (once, while no purchase order exists), each approved by abdulaziz and ordered by nasser: khalid's sorting bags «بانتظار التوريد» (the order sent by e-mail); sultan's hand trolleys «قيد التوريد»; khalid's load straps «قيد التوريد» past their day («متأخر»); khalid's work gloves «استلام جزئي» (30 of 50, two refused at the door, confirmed by khalid); sultan's A4 paper «تم الاستلام» and confirmed; khalid's screwdrivers received and three returned as defective (back to «استلام جزئي»); sultan's toner amended to a second version; khalid's humidity meter cancelled by nasser before anything arrived; khalid's containers and locks — the locks received, the containers waiting for Operations. P2's truck-scale maintenance stays «معتمد», ready for an order.

28. **Issue an order** — nasser → «وارد المشتريات» → khalid's truck-scale maintenance: «أمر الشراء» → «إصدار أمر الشراء». The form starts from Finance's approval: the supplier party, «المبلغ المعتمد من المالية» and the request's lines; nasser prices the lines, the VAT rate (15%), «تاريخ التوريد المتوقع», «مكان التسليم», «شروط الدفع». Above the approved figure it is refused; talal, khalid, Finance and abdullah have no button; an unregistered supplier gets no order (Q8). The order opens: `PO-YYYY-#####`, «النسخة 1», the request's number as «مرجع الطلب». khalid is told. [PRC §5; Q9]
29. **The document and the send** — «مستند أمر الشراء» opens the printable order (no bank data). talal → «تسجيل إرسال الأمر» (channel, to whom): logged per version as **«أُرسلت خارج النظام»**. [Q10]
30. **«متابعة التوريد والاستلام»** — talal → `/procurement/supply`: «مفتوحة», «بانتظار التوريد», «قيد التوريد», «استلام جزئي», **«متأخر»** (khalid's load straps — computed from the expected day, the state shown under it), «تم الاستلام», «ملغي», with counts, the supplier, total, expected day and the received percentage. khalid has no such page: he follows his order on his request. [PRC §10.4; §5 حالات التوريد]
31. **Receive** — talal → khalid's work gloves → «تسجيل استلام»: per line «الكمية المستلمة» and «منها مرفوض» (refused at the door), «تاريخ الاستلام الفعلي» (not in the future), «محضر الاستلام أو فاتورة المورد» (required), photos, «ملاحظات أو نواقص». More than the order asks is refused (the tolerance is empty). The order and the request become «تم الاستلام» when every line is in; abdulaziz, shahad and khalid are told. Rows are never edited or deleted. [PRC §5 البيانات; Q11]
32. **Confirm** — khalid → his request → the order → «تأكيد الاستلام» on talal's receipt. talal (who recorded it) cannot; once confirmed it is not confirmed again. fahad, khalid's delegate, may confirm too. [Q11; plan §5.3 rule 4]
33. **Return** — talal → sultan's A4 paper → «إرجاع إلى المورد»: the reason (معيب، غير مطابق، زائد، أخرى with its note), the quantities (not more than accepted), «مستند الإرجاع». The order goes back to «استلام جزئي» and Finance is told (khalid's screwdrivers show the result). [Q12]
34. **Amend** — nasser → sultan's toner shows «النسخة 2» with its reason under «نسخ الأمر». On another open order, «تعديل أمر الشراء»: a quantity below what arrived, removing a line that received something, or a total above Finance's figure («يلزم اعتماد جديد من المالية») are refused; lowering to what arrived finishes the order. [Q9]
35. **Cancel** — nasser → «وارد المشتريات» → an ordered request before anything arrived → «إلغاء الطلب» with its reason: the request and its order «ملغي»; khalid is told. After a receipt it is refused. khalid's humidity meter shows the result.
36. **Containers into the Operations registry** — fahad → «سجل الحاويات» → «استلام من مورد» → «أمر الشراء»: khalid's containers line (the supplier is the order's, the type the line's). More than remains is refused and nothing is written; the right count creates the containers and their movements with the order's number and records the receipt «سجّلته التشغيل» on the order — one transaction. talal is told. Without an order the desk still receives as before (O3). Sales' container sale never orders into the registry: its containers go to the customer. [OPS §2.1, §4; Q18]
37. **Sales and Marketing follow the order** — a Sales container sale approved by Finance («بدأ التنفيذ»): «قيد التوريد» makes it «قيد المعالجة», the full receipt «تم الإنجاز» with the receipt document as «نموذج الاستلام» and its day as «تاريخ التسليم». A Marketing ticket: the order «قيد التنفيذ», supply «قيد المعالجة», the full receipt «تم التسليم لقسم التسويق»; hind confirms on her ticket, as today. [SAL §6.1 المرحلة الرابعة; MKT §10.2]
38. **Settings** — nasser → «إعدادات المشتريات» → «التوريد والاستلام»: «أيام التنبيه قبل موعد التوريد», «أيام التنبيه قبل انتهاء صلاحية العرض», «هامش الاستلام الزائد %» — empty, «مؤقت حتى اعتماد المالك»; «يسجل المشتري استلام أمره» on («مؤقت»): turned off, talal cannot record the receipt of an order on a file he buys, salem can. «متأخر» needs no value. [Q17, Q19]

## Shared files touched by P1 (and why)

| File | Why |
|---|---|
| `packages/shared/src/schemas/procurement.ts` (new), `index.ts` | the module's enums, states, phases, inputs; exported once |
| `packages/shared/src/permissions.ts` | membership of «المشتريات» implies «موظف المشتريات», its department manager «مدير المشتريات» (Q4) |
| `packages/shared/src/notifications.ts` | the six Procurement notification types |
| `packages/shared/src/settings.ts` | `procurement.requestTypes`, `procurement.units`, `procurement.stageTargetDays` (empty, provisional); the label of `tickets.hiddenTargets` names the new form |
| `packages/shared/src/schemas/tickets.ts` | `TICKET_FORM_TARGETS.procurement` → `/purchase-requests/new`, and each form's name (Q3) |
| `apps/api/src/modules/tickets/service.ts` | a ticket to «المشتريات» is refused with the form's name (Finance keeps its message) |
| `apps/api/src/modules/sales/requests.service.ts`, `sales/prcPort.ts` (new) | Procurement's relation on Sales requests comes from the roles, not from the department manager row; the port that reads and moves a Sales request from the inbox |
| `apps/api/src/modules/marketing/requests.service.ts`, `marketing/prcPort.ts` (new) | the same for Marketing's tickets; Procurement role holders are told of incoming tickets |
| `apps/api/src/app.ts`, `bootstrap.ts` | mount `/procurement`; register the module, its roles, grants and workflow |
| `apps/api/src/seed.ts`, `seed.test.ts` | call `seedProcurement` after Finance; the fresh-database test checks every P1 state and the three sources |
| `apps/api/src/departments.smoke.test.ts`, `apps/web/src/test/departments.test.ts` | the Procurement rows |
| `apps/web/src/router.tsx`, `shared/layout/AppShell.tsx`, `pages/NotificationsPage.tsx`, `locales/ar/common.json` | the routes, the «المشتريات» menu group and notification group, the Arabic labels |
| `apps/web/src/pages/tickets/NewTicketDialog.tsx` | the form target shows its own form's name |
| `scripts/wt.mjs`, `docs/WORKTREES.md` | `seedProcurement.ts` and `test/prcFixtures.ts` belong to Procurement |

## Shared files touched by P2 (and why)

| File | Why |
|---|---|
| `packages/shared/src/schemas/procurementQuotes.ts` (new), `index.ts` | quotes, RFQs, the recommendation, suppliers, «طلب إضافة مورد», the to-Finance queues |
| `packages/shared/src/schemas/procurement.ts` | the P2 event labels; the `select` field kind and the hand-over summary on an action |
| `packages/shared/src/settings.ts` | `procurement.quoteRules` (empty) and `procurement.directPurchaseCeilingHalalas` (empty), both «مؤقت حتى اعتماد المالك» (Q5, Q6) |
| `packages/shared/src/notifications.ts` | five types: sent to Finance, Finance decided, Finance returned, supplier requested, supplier decided |
| `packages/shared/src/schemas/finance.ts` | `prc_request` joins `FIN_SOURCE_TYPES` — «طلب شراء» in Finance's inbox and authority matrix (Q20, DECISIONS §29) |
| `apps/api/src/modules/finance/sources.ts`, `payments.service.ts`, `finance-notifications.test.ts` | Finance's switch resolves the purchase-request port; the payment lists leave out an approval-only source; the guard test names `procurement/requests.service.ts` |
| `apps/api/src/modules/marketing/requests.service.ts`, `model.ts`, `prcPort.ts` | Marketing's «إضافة عرض سعر» writes through Procurement's store (same id); the ticket's copy names the quote a correction replaces; Finance's step refuses whoever recommended on Procurement's page; the port adopts old quotes and sends the recommended one |
| `apps/api/src/modules/sales/requests.service.ts`, `financePort.ts`, `prcPort.ts` | the recommended quote's total is the amount Finance reads and the matrix uses; a file the request already holds is not claimed again; the hand-over fills the supplier and its file from the recommendation; old quote files are adopted without an amount |
| `apps/api/src/seed.test.ts` | the P2 states on a fresh database, idempotent |
| `apps/web/src/router.tsx`, `shared/layout/AppShell.tsx`, `pages/NotificationsPage.tsx`, `locales/ar/common.json` | the P2 routes, the menu items (suppliers also for Finance), the new notification types, the Arabic labels (with «طلب شراء» among Finance's source types) |

## Shared files touched by P3 (and why)

| File | Why |
|---|---|
| `packages/shared/src/schemas/procurementOrders.ts` (new), `index.ts` | the order, receipt and return inputs, supply states and views, return reasons, the Operations order reference |
| `packages/shared/src/schemas/procurement.ts` | the P3 event labels on the Procurement log |
| `packages/shared/src/numbering.ts` | `purchaseOrder` → `PO-YYYY-#####` |
| `packages/shared/src/notifications.ts` | eight types: request cancelled, order issued, delivery due soon, delivery late, receipt recorded, receipt confirmed, goods returned, quote expiring |
| `packages/shared/src/settings.ts` | `procurement.deliveryAlertDays`, `procurement.quoteExpiryAlertDays`, `procurement.receiptTolerancePercent` (empty) and `procurement.buyerMayReceive` (on) — all «مؤقت حتى اعتماد المالك» (Q17, Q19) |
| `packages/shared/src/schemas/ops.ts`, `apps/api/src/modules/ops/model.ts`, `containers.service.ts`, `routes.ts` | «استلام من مورد» may name a purchase-order line: the containers' movements carry the order, Procurement's receipt is written in the same transaction, and the desk lists the open container lines (Q18) |
| `apps/api/src/modules/finance/share.ts` | `approvedFigure` — the amount Finance approved on a source, read by the Sales hooks |
| `apps/api/src/modules/sales/prcPort.ts` | the supply hooks: «قيد المعالجة» and «تم الإنجاز» with the receipt document and day, through Sales' own transitions |
| `apps/api/src/modules/marketing/prcPort.ts` | the supply hooks: «قيد التنفيذ», «قيد المعالجة», «تم التسليم» through Marketing's own actions |
| `apps/api/src/seed.test.ts` | the P3 states on a fresh database, idempotent |
| `apps/web/src/router.tsx`, `shared/layout/AppShell.tsx`, `pages/NotificationsPage.tsx`, `locales/ar/common.json` | `/procurement/supply`, `/procurement/orders/:id`, the menu item, the new notification types, the Arabic labels |
| `apps/web/src/pages/ops/ContainersPages.tsx` | the desk's «استلام من مورد» offers the order's container lines |
