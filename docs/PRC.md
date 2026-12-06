# Procurement [PRC] — demo walk

Slices (docs/PRC_PLAN.md §9, approved in DECISIONS §31): **P1** الأدوار، طلب الشراء من الأقسام، وارد المشتريات الواحد (استلام مراحل المبيعات والتسويق) · **P2** الموردون وطلبات عروض الأسعار والعروض والمقارنة والتوصية والتحويل للمالية · **P3** أوامر الشراء ومتابعة التوريد والاستلام والإرجاع · **P4** فواتير الموردين إلى المالية والمطابقة وتقييم الموردين · **P5** لوحة التحكم والمؤشرات والتقارير. Built on the stacked branches `procurement-p1` → `procurement-p5`; **not merged before the owner's walk**.

**Checked by the owner, not by automation:** the owner asked that his browser is not driven; the steps below were built on the API tests, an API walk with the sample logins, the web build and the source tests. He walks them himself.

## Run it
```bash
cd ../erp-1-procurement
pnpm install && pnpm seed && pnpm dev      # API http://localhost:4600 · web http://localhost:5260 · DB eayni_procurement
```
A database seeded before `procurement-p1` has no purchase requests: `pnpm seed` again adds them (it never touches what is already there).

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
