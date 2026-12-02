# Finance [FIN], phase 1 — demo walk

Slices (docs/FINANCE_PLAN.md §9, approved in DECISIONS §29): **F1** الطلب المالي من الأقسام، الكشوف المجمعة، المفوضون، سجل الجهات، إعدادات المالية · **F2** مراجعة المالية والاعتماد واستلام المراحل المؤقتة · **F3** المصروفات والمدفوعات والعهد · **F4** الأرشيف ولوحة التحكم والتقارير وملف التصدير. Built on the stacked branches `finance-f1` → `finance-f2` → `finance-f3` → `finance-f4`; nothing is merged into `main`.

**Not checked in a browser:** the owner asked that his browser is not driven; every step below rests on the API tests, an API walk with the sample logins, the web build and the source tests until he walks it. Phone width (375 px) is part of his walk.

## Run it
```bash
cd ../erp-1-finance
pnpm install && pnpm seed && pnpm dev      # API http://localhost:4300 · web http://localhost:5230 · DB eayni_finance
```
A database seeded before `finance-f1` has no Finance requests: `pnpm seed` again adds them (it never touches what is already there).

Sample logins (password `Sample12345!`, sample data only; **every supplier, commercial registration, VAT number, IBAN, invoice number and amount in the sample is invented**):

| Login | Who | Role | What to look at |
|---|---|---|---|
| `khalid@eayni.local` | مدير التشغيل | department manager | raises, sends and withdraws Operations' requests; names the delegate |
| `fahad@eayni.local` | مشرف موقع | «الموظف المفوض» of Operations (named in the seed) | prepares drafts and statements; has no «إرسال للمالية» |
| `hind@eayni.local` | مدير التسويق | department manager | Marketing's requests and its sent monthly statement |
| `abdulaziz@eayni.local` | مدير المالية | `finance_manager` (+ manager of the Finance department) | everything sent; lists in «إعدادات المالية»; approves bank-data changes |
| `shahad@eayni.local` | محاسب | `finance_staff` | everything sent; adds suppliers; proposes bank-data changes |
| `abdullah@eayni.local` | الإدارة التنفيذية | `executive` | reads everything sent; alone edits the authority matrix and the limits; sees no bank data |
| `admin@eayni.local` | مسؤول النظام | `system_admin` | has no «المالية» group and cannot change a Finance setting |

**The Finance users (abdulaziz, shahad) must enrol two-factor authentication on their first login** (their roles require it — DECISIONS §2): after the password the page «التحقق الثنائي» shows a QR code and, under «أو أدخل المفتاح يدويًا», a key; scan the code with an authenticator app (or type the key into it) and enter the six digits it shows. From then on each login asks for the six digits. Enrol once per user; if the app is lost, admin resets it from «المستخدمون» → «إعادة تعيين المصادقة». `jawaher@eayni.local` is a member of the Finance department without a Finance role: no «المالية» group — the roles are granted, never implied by membership.

## Walk — F1 (about 15 minutes)

1. **Menu** — khalid → group «المالية»: «الطلبات المالية», «كشوف الفواتير المجمعة», «الموظفون المفوضون». abdulaziz sees the same group with «الموردون والعملاء», «إعدادات المالية» and the Finance pages that used to sit in other groups («الفواتير والتحصيل», «مصروفات التسويق الواردة», «إيرادات مبادرات التنمية المستدامة», «العمليات التشغيلية المنفذة», «مسيرات الرواتب (المالية)», «المخالصات النهائية»). An employee who is neither a manager nor a delegate has no «المالية» group. [FIN §12, §14]
2. **The list** — khalid → «الطلبات المالية» `/financial-requests`: Operations' requests only, each with its number `FRQ-…`, type, supplier or employee, total, due date and state — «مرسل للمالية», «مسودة», «ملغي». Search by request number, invoice number or supplier; filter by state, type and priority. [FIN §5, §13]
3. **«طلب مالي جديد»** — khalid → «طلب مالي جديد»: type (the six of the spec), priority, description; the supplier is picked from the register by name (two letters) or typed as «مورد غير مسجل»; invoice number and date, due date; «المبلغ قبل الضريبة», «نسبة الضريبة», «قيمة الضريبة» and «الإجمالي» in riyals (VAT and total follow the amount and the rate and can be corrected to match the invoice); «المشروع أو العقد» by the record's number; «مركز التكلفة»; attachments by kind. No accounting field is asked for. «حفظ كمسودة» gives the number at once. [FIN §3, §15]
4. **Send** — on the draft's page «إرسال للمالية». An incomplete draft names every missing field (supplier, invoice number, invoice date, the invoice file, due date, description, total). A complete one becomes «مرسل للمالية»; abdulaziz and shahad get «وصول طلب مالي جديد إلى المالية»; the page shows «سجل الإجراءات والتعديلات» (who created, edited, sent, and when). After sending the department cannot edit or delete. [FIN §3 steps 5–6, §5]
5. **The same invoice twice** — raise another request on «شركة الوقود التجريبية» with invoice number `tst 1001` (the seeded one is `TST-1001`): «إرسال» is refused — the number is already on `FRQ-…`, however it is typed. [FIN §4 «يمنع النظام تكرار رقم الفاتورة للمورد نفسه»]
6. **The same supplier and amount** — hind → the seeded `TST-4102` shows «طلبات بالمورد نفسه والمبلغ نفسه» with last month's request and «توضيح المرسل». Raising a third one with the same total opens «تحذير: المورد نفسه والمبلغ نفسه» and asks why it is not a duplicate; the reason is kept on the request. [FIN §13]
7. **Withdraw** — khalid → a request «مرسل للمالية» → «سحب الطلب» with a reason → «ملغي»; Finance is told; the invoice number is free to be raised again. The seeded `TST-2041` shows the result. [DECISIONS §29 Q23]
8. **«عهدة»** — khalid → the seeded custody request: the payee is an employee of the department («الموظف المستفيد»), there is no supplier and no invoice number. Creating one offers only Operations' own employees. [FIN §3 «نوع الطلب»; Q13]
9. **The delegate** — khalid → «الموظفون المفوضون»: fahad is named; add another employee of the department with an optional end date, or «إنهاء التفويض». fahad → «الطلبات المالية»: only what he prepared (the draft `TST-1002`); he can edit it but has no «إرسال للمالية» — the page says the manager sends. khalid opens the same draft, reviews it and sends it. [FIN §12 «الموظف المفوض»; Q5]
10. **A statement** — fahad → «كشوف الفواتير المجمعة»: the weekly draft for Operations with «عدد الفواتير» and «إجمالي المبالغ» computed from the invoices dated in the week (Sunday to Saturday), and the note that its draft is sent with it. khalid → the same statement → «إرسال الكشف للمالية»: the draft invoice goes with it, in one step; Finance is told once. hind's monthly statement is already «مرسل». An empty period is sent only by ticking «لا فواتير لهذه الفترة». [FIN §4 ب]
11. **Finance reads** — shahad (after two-factor) → «الطلبات المالية»: everything the departments sent, no drafts; filter by department; «مورد غير مسجل» marks the Marketing request on a supplier nobody registered. Opening a request shows its files («فتح») and log; there is no edit and no decision yet — review and approval are slice F2. abdullah sees the same list read-only. [FIN §5, §12]
12. **Suppliers** — shahad → «الموردون والعملاء» → «جهة جديدة»: name, type (عميل / مورد / شريك), commercial registration, unified number, VAT number, national address, email, phone. A registration or VAT number already on another party is refused and names it; the same name asks «جهة أخرى — أضفها». abdulaziz → «إيقاف الجهة» with a reason; a stopped supplier no longer appears in a department's search. [FIN §8]
13. **Bank data** — shahad → «مؤسسة الصيانة التجريبية»: «سجل تغييرات البيانات البنكية» shows her proposal «بانتظار الاعتماد» with a masked IBAN and no approve button (she proposed it). abdulaziz → the same party → «اعتماد» (or «رفض» with a reason); the party now shows the bank, the account name and the masked IBAN; «إظهار الآيبان كاملاً» writes an audit entry. abdullah and admin open the party and see no bank block at all. [FIN §8, §13; Q9]
14. **Documents** — shahad → a party → «إضافة مستند»: السجل التجاري / شهادة الضريبة / شهادة الآيبان / مستند آخر with an expiry date. abdullah sees «شهادة الآيبان» listed with «الملف للمالية فقط». [FIN §8 «المستندات»]
15. **Settings** — abdulaziz → «إعدادات المالية»: he edits «أنواع الطلبات المالية», «أنواع المصروفات» (the external account code is empty — Q1), «الفئات الضريبية» (four, «مؤقت حتى اعتماد المالك»), «حسابات السداد» (labels only — Q8), statement periods per department, the cut-off day, alert days, review target, duplicate window and retention years — **all empty until the owner gives them**. «مصفوفة الصلاحيات المالية», «الفصل بين المهام», the custody ceiling and deadline are read-only for him: abdullah alone edits them, and abdulaziz is told when he does. admin → «الإعدادات» in «الإدارة»: saving a Finance setting is refused. «مراكز التكلفة»: one per department («مزامنة مع الأقسام»), more added by the Finance manager. [FIN §12; Q3, Q7]
16. **From a ticket** — khalid → «رفع تذكرة»: the department list offers «المالية — نموذج «طلب مالي جديد»»; choosing it opens the form, not a ticket. [EP §9.1; DECISIONS §8]

## What F1 does not do yet
- Finance cannot review, ask for completion, approve, reject or pay here — F2 and F3. Until then the Sales, Marketing and HR thin Finance stages work exactly as before on their own pages.
- No dashboard, archive, reports or export file — F4.
- The cut-off day and the statement periods are stored but nothing is flagged late on them yet (the flag is part of the review queue in F2), and they are empty anyway.

## Shared files touched by F1 (outside `modules/finance` and `pages/finance`)

| File | Why |
|---|---|
| `packages/shared/src/schemas/finance.ts` (new), `index.ts` | the Finance schemas, lists and helpers shared by the API and the web |
| `packages/shared/src/settings.ts` | the `finance` settings group (15 settings, owner values empty) and the reworded label of `tickets.hiddenTargets` |
| `packages/shared/src/notifications.ts`, `numbering.ts` | six notification types; prefixes `FST` (statements) and `PMT` (payments, used from F3) |
| `packages/shared/src/schemas/tickets.ts` | `TICKET_FORM_TARGETS`: «المالية» opens the financial request form (DECISIONS §8) |
| `apps/api/src/core/parties/model.ts`, `routes.ts`, `finance.service.ts` (new) | the party master's write side: Finance adds and edits; `Party.bank` and `PartyBankChange` (FIN §8, Q9). `GET /parties` answers the same fields through one view that never carries bank data outside Finance |
| `apps/api/src/core/documents/service.ts` | a party's «شهادة الآيبان» is always a sensitive document |
| `apps/api/src/core/settings/routes.ts` | the admin settings page refuses the `finance` group (FIN §12: no financial right for the system admin) |
| `apps/api/src/modules/tickets/service.ts`, `routes.ts` | `/tickets/targets` returns `forms`; a ticket to «المالية» is refused with a pointer to the form |
| `apps/api/src/modules/hr/financePort.ts` (new) | read port: the employees of a department as payees of a «عهدة» / «تعويض» — no HR model is imported by Finance |
| `apps/api/src/bootstrap.ts`, `app.ts` | Finance grants, the `fin_request` workflow, the `/finance` router |
| `apps/api/src/seed.ts`, `seedFinance.ts` (new) | Finance sample data |
| `apps/api/src/departments.smoke.test.ts`, `apps/web/src/test/departments.test.ts` | the Finance row extended with the F1 routes, navigation and permissions |
| `apps/web/src/router.tsx`, `shared/layout/AppShell.tsx` | the F1 routes; one «المالية» group — the Finance pages that sat in the Sales, Marketing, Sustainability, Operations and HR groups moved into it (for Sales users «الفواتير والتحصيل» stays in «المبيعات») |
| `apps/web/src/pages/tickets/NewTicketDialog.tsx`, `_data.ts` | the form target in the ticket dialog |
| `apps/web/src/pages/NotificationsPage.tsx` | the «المالية» filter group |
| `apps/web/src/locales/ar/common.json` | `fin.*`, the navigation labels, notification labels, `tickets.formTarget`, `admin.settings.groups.finance` |

No sample user's role changed in F1; the other departments' walk documents are unchanged except that their Finance steps now start from the «المالية» group in the menu.
