# IT [IT] — demo walk

Slices (docs/IT_PLAN.md §10, approved in advance in DECISIONS §32, every answer «مؤقت حتى اعتماد المالك»): **it1** roles, IT's inbox over the employees' tickets, Customer Service transfers and the end-of-service step (the takeover), IT's words, empty target times · **it2** the asset register, custody through HR, maintenance, devices received through Procurement, subscriptions with their budget on each device · **it3** vendors and contracts on the supplier parties, systems and updates, networks and infrastructure per branch and site, outages · **it4** projects · **it5** security and access, the dashboard, the sixteen KPIs, the ten reports. Built on the stacked branches `it-it1` → `it-it5`; **not merged before the owner's walk**.

**Checked by the owner, not by automation:** the owner asked that his browser is not driven. The steps below were built on the API tests, an API walk with the sample logins on this folder's servers (§ «What the API check covered» at the end), the web build and the source tests. He walks the screens himself.

## Run it
```bash
cd ../erp-1-it
git switch it-it5                       # the last slice holds all five
pnpm install && pnpm seed && pnpm dev   # API http://localhost:4900 · web http://localhost:5290 · DB eayni_it
```
`pnpm seed` never touches what is already there; on a database seeded before a slice it adds that slice's samples. The database `eayni_it` is already seeded with all five slices. The API check left a few extra records in it, all invented: tickets «الشاشة لا تعمل» from omar, laptops whose serial starts with `WALK-`, and a closed vulnerability «كلمة مرور افتراضية على طابعة الشبكة».

Sample logins (password `Sample12345!`, sample data only; **every device, serial number, vendor, contract, system, amount and incident in the sample is invented**, and no real account, access or network detail is stored anywhere):

| Login | Who | Role | What to look at |
|---|---|---|---|
| `faisal@eayni.local` | مدير التقنية | IT department manager → «مدير التقنية» by implication (Q28, plan §12) | everything in «التقنية»; assigns, retires devices, contracts, creates projects, targets, access reviews, account facts |
| `mohammed@eayni.local` | موظف تقنية | `it_staff` | the inbox, devices, maintenance, subscriptions, systems, outages, the security register, backups; project manager of «تطوير نظام ERP» |
| `turki@eayni.local` | موظف تقنية | `it_staff` | the stalled ticket, the CS transfer he started, the network devices and the internet line |
| `omar@eayni.local` | موظف تشغيل | employee | raises an IT ticket, closes it with his rating; is told when a laptop is handed to him |
| `khalid@eayni.local` | مدير التشغيل | another department's manager | no «التقنية» group; is told of the desktop handed to him |
| `abdullah@eayni.local` | الإدارة التنفيذية | `executive` | reads every IT screen; approves or returns project deliverables; no other step |
| `shahad@eayni.local` | محاسب | `finance_staff` | Finance: IT expenses arrive as Finance requests linked to a contract, a subscription or a project; no IT screen |
| `abdulaziz@eayni.local` | مدير المالية | `finance_manager` | approves the IT device order and the IT-linked Finance requests; no IT screen |
| `fahad@eayni.local` | مشرف موقع | employee in end of service | his end of service waits for IT to close his accounts; a laptop still with him |
| `arwa@eayni.local` | موظفة خدمة العملاء | CS agent | the two transfers to «التقنية» |
| the seed's admin account (`SEED_ADMIN_EMAIL` in `.env`) | مدير النظام | `system_admin` | «لوحة التقنية» shows the security panel only; «الأمن والصلاحيات»: account facts and access reviews, no register writing, no financial step |

**The Finance users (abdulaziz, shahad) enrol two-factor authentication on their first login** (their roles require it — DECISIONS §2, the same as `docs/FINANCE.md`): after the password the page «التحقق الثنائي» shows a QR code and a key; scan or type it into an authenticator app and enter the six digits. The API check did not enrol them, so their first login is still the enrolment.

## Walk — it1: the inbox and the takeover (about 15 minutes)

The seed leaves IT tickets in every state (from `seedTickets`): «صلاحية الدخول إلى مجلد المبيعات المشترك» (صلاحية, منخفض), «جهاز الطباعة في مستودع الدمام لا يعمل» (جهاز, مرتفع), «تعذر فتح البريد على الجوال» (برنامج), «انقطاع الشبكة في قاعة الاجتماعات» (شبكة, عاجل, reopened by its requester) and «برنامج الوزن لا يتزامن مع الميزان» (عطل, مرتفع, **«متعثر»** — turki: «بانتظار قطعة غيار من المورد»). Two Customer Service transfers to «التقنية»: «رمز التحقق لا يصل» (new) and «دمج حسابين للعميل» (taken and started by turki). fahad's approved end of service waits for IT, with «البريد الإلكتروني» and «حساب النظام» already ticked.

1. **Menu** — faisal and mohammed → group «التقنية»: «لوحة التقنية», «طلبات الدعم الفني», «الأجهزة والأصول», «الاشتراكات التقنية», «المشاريع التقنية», «الأنظمة والمنصات», «الأعطال والانقطاعات», «الشبكات والبنية التحتية», «الموردون والعقود», «الأمن والصلاحيات», «التقارير ومؤشرات الأداء», «إعدادات التقنية». abdullah sees the same and reads them. omar, khalid and the Finance users have no «التقنية» group. [IT §7.5; Q28]
2. **One request, one number** — omar → «رفع تذكرة» → department «التقنية», نوع التذكرة (عطل / صلاحية / جهاز / شبكة / برنامج), the priority in IT's four words (عاجل / مرتفع / متوسط / منخفض), وصف المشكلة. The number is the ticket's own `TKT-…`; there is no second IT number. [IT §7.1; EP §9; Q1]
3. **The inbox** — mohammed → «طلبات الدعم الفني» `/it/support`: one list over three sources — the employees' tickets, the CS transfers and the end-of-service steps — each under its own number, with رقم الطلب, مقدم الطلب, القسم, نوع الطلب, الأولوية, تاريخ الطلب, وقت بدء المعالجة and «حالة الطلب» in IT's four words (جديد / قيد التنفيذ / مكتمل / متعثر) beside the source's own state. Filters: source, type, priority, assignee, «المفتوحة فقط», «المسندة إليّ», «غير مسندة»; search by number, title or requester. **No row says «متأخر»**: the target times per priority are empty (Q3). [IT §7.1; Q2, Q3]
4. **Take and assign** — mohammed → omar's ticket → «استلام» (then «بدء المعالجة»): «قيد التنفيذ», and «وقت بدء المعالجة» is written once. faisal → another ticket → «إسناد» to turki (turki is told). mohammed has no «إسناد». An IT member's own ticket is worked by another member. [Q4]
5. **«متعثر»** — on a ticket in progress, «تعليق (متعثر)» asks for the reason (refused without it); the stalled weighing-software ticket shows turki's reason. «استئناف المعالجة» moves it back to «قيد التنفيذ». [IT §7.1; Q2]
6. **Resolve, then only the requester closes** — mohammed → «تم الحل» asks for «ملخص الحل» (refused without it). IT has no close: the ticket waits for omar. omar → «تذاكري» → the ticket → close with «تقييم الخدمة» (1–5) or reopen. The IT file then shows «مكتمل» and the rating. A ticket nobody confirms closes after the portal's days, and IT's file says it closed automatically. [IT §7.1 «تقييم الخدمة»; EP §9; Q6]
7. **IT's file** — on any request, «ملف التقنية»: ملاحظات التقنية, «الأجهزة المرتبطة» (pick the device or devices the request is about — it2), «الأنظمة المرتبطة», «العطل المرتبط» (it3), and «سجل التقنية». «فتح السجل الأصلي» opens the same record in its module. [plan §2.2]
8. **Customer Service transfers** — turki → «طلبات الدعم الفني» → source «إحالة من خدمة العملاء»: «رمز التحقق لا يصل» → «استلام الطلب», then «استفسار القسم» (arwa answers in CS) or «نتيجة المعالجة». The result goes back to Customer Service; **CS closes and tells the customer**, IT does not. arwa sees the same state and result on her transfer. [CS §6.7; DECISIONS §27]
9. **End of service** — faisal → «إغلاق حسابات المنتهية خدمتهم» (or the inbox, source «إنهاء خدمة») → fahad: «قائمة إغلاق الحسابات» (البريد الإلكتروني، حساب النظام، الشبكة والطابعات، الأنظمة الأخرى), «الأجهزة التقنية لدى الموظف» (his laptop) and «أُرجعت الأجهزة» — **computed**, not ticked: it says no while the laptop is still with him. «تأكيد إغلاق الحسابات والصلاحيات» asks for a note on any item left unticked. HR's end-of-service page shows the same step done. [HR §3.10; DECISIONS §22; Q31]
10. **Settings** — faisal → «إعدادات التقنية»: «المدة المستهدفة لكل أولوية» (empty — «مؤقت حتى اعتماد المالك»), the asset types, the system kinds, «قائمة إغلاق الحسابات», «الكاميرات وأنظمة المراقبة ضمن مسؤولية التقنية» (on), the warranty, preventive, renewal, backup and review days — **all empty**: nothing is late, due or missed on an empty rule. mohammed and abdullah read them. [Q3, Q16, Q18, Q26, Q27]

## Walk — it2: devices, custody, subscriptions (about 15 minutes)

The seed adds eleven invented devices: three laptops (one handed to omar «للعمل الميداني», one to fahad), a desktop handed to khalid, a printer «يحتاج صيانة» («تسحب الورق مائلاً», with a corrective maintenance line), a screen «تالف», a router and a ceiling Wi-Fi point in the branches, an old desktop imported with its tag `OLD-0007` and retired, and two laptops registered from a Procurement receipt (with a third still waiting). One subscription «ترخيص حزمة البرامج المكتبية (تجريبي)» covers three laptops.

11. **The register** — mohammed → «الأجهزة والأصول» `/it/assets`: رقم الأصل `ITA-#####`, نوع الجهاز, الرقم التسلسلي, الموظف المستلم / المستخدم الحالي, الموقع, تاريخ الاستلام, الضمان, الحالة in the spec's three words (يعمل / يحتاج صيانة / تالف). Counts on top; filters by type, branch, holder, warranty, «المستبعدة فقط». abdullah reads; omar gets «not allowed». [IT §7.3; Q11, Q12]
12. **Register a device** — «تسجيل جهاز»: the serial is unique per type (spaces and dashes ignored — a second one is refused and names the device that has it); «التكلفة المسجلة» is typed by the IT manager only, labelled as information that is never spending. abdullah has no button. [Q11, Q15]
13. **Moves, never edits** — on a device: «تسليم لموظف», «استرداد من الموظف», «نقل إلى موقع», «تغيير الحالة» (needs «السبب»), «استبعاد» (faisal only, with a reason; the device stays read-only and leaves the counts). The data form says status, holder and location change only by a move. Nobody hands a device to himself. [Q12, Q14]
14. **Custody is HR's record** — handing over writes the row in HR's custody register with the device's number, and the employee is told («الإشعارات»: the device's number and serial). noura (HR) → «دليل الموظفين» → omar → «العهد» shows the laptop as his custody; returning a device there writes IT's return move. The employee's own custody list is served by HR's API (`/hr/employees/:id/custody`); the portal profile has no custody tab of its own — that screen belongs to HR / the portal, not to this module. [HR §3.3; DECISIONS §11.8; Q14]
15. **Maintenance** — on the printer: «سجل الصيانة السابقة» (append-only; a correction is a new line that replaces an earlier one), «تسجيل صيانة» with نوع الصيانة (وقائية / تصحيحية), ما الذي تم, المنفذ, النتيجة, the invoice cost as information. «الصيانة الوقائية» says «لا مدة محددة لهذا النوع» until the IT manager sets days per type. [IT §7.3; Q16]
16. **From Procurement** — mohammed → «الأجهزة والأصول» → «أجهزة مستلمة بانتظار التسجيل»: the IT laptop order received through Procurement (request, quotes, Finance's approval, order, receipt — all Procurement's own steps), one unit left. «تسجيل في السجل» asks one serial per line and never more than the accepted quantity; the device shows «من أمر الشراء …» and the order line's cost. «ليس جهازاً تقنياً» takes a line that is not an IT device out of the list, with its reason. [PRC §5; DECISIONS §31; Q13]
17. **Subscriptions** — «الاشتراكات التقنية» `/it/subscriptions`: `ITS-#####`, the cost per period split equally over the devices (to the halala) or a figure per device that must add up to the cost; each laptop's page lists «الاشتراكات والميزانية على الجهاز». Finance's approved and paid amounts on requests linked to the subscription are read from Finance, never typed here. [IT closing note; Q21]

## Walk — it3: vendors, systems, networks, outages (about 15 minutes)

The seed adds four invented supplier parties (added by Finance), five contracts — the branch internet line, the website and app hosting, a printer-maintenance contract that ended and was **renewed** as a new linked contract, and the app development contract marked «يحتاج تجديد» by faisal — ratings, five systems (two internet lines, the website, the customer app — critical — and the weighing system at the sorting site), an internet outage last week ended with its cause, and the customer app **down now** with an IT ticket linked to it.

18. **Contracts** — faisal → «الموردون والعقود» `/it/contracts`: `ITC-YYYY-#####`, المورد (a supplier from the one party master — there is no vendor list in IT), نوع الخدمة (استضافة / تطوير / صيانة / إنترنت), جهة التواصل, القيمة, البداية والنهاية, مدة الاستجابة, and الحالة **computed**: «ساري», «منتهي» after the end date, «يحتاج تجديد» when marked by the IT manager (with a reason) — the renewal-alert days are empty. mohammed reads only. [IT §7.4; Q17, Q18]
19. **Renewal and rating** — on the ended maintenance contract: «تجديد العقد» creates a new contract linked to the old one; the old one stays. «تقييم المورد»: «جودة الخدمة» and «الالتزام» 1–5 with a note, append-only; no score or ranking. Finance's approved and paid amounts on requests linked to the contract are shown read-only. [Q18, Q20; FIN §11]
20. **Systems** — «الأنظمة والمنصات»: each system with its kind, IT owner, contract, hosting, version, «حرج», and «يعمل / متوقف» computed from its open outages; the customer app shows «متوقف». «التحديثات» is an append-only log. [IT §7.5; Q22]
21. **Networks** — «الشبكات والبنية التحتية»: one card per branch and per operating site from the org structure — the internet line, routers, Wi-Fi points, cameras (shown while the setting says IT owns them), servers and hosting, the site's systems, its open outages and its internet and maintenance contracts — all read from where they are recorded, nothing typed twice. [IT §7.6; Q23]
22. **Outages** — «الأعطال والانقطاعات»: `OUT-YYYY-#####`; the past internet cut shows start, end, cause, the follow-up log, and the vendor's answer time against the agreed four hours. The customer-app outage is open; «إنهاء العطل» asks for the cause (refused without it). IT is told when an outage starts and ends. The linked ticket keeps its own number. [IT §7.6; Q19, Q24]

## Walk — it4: projects (about 10 minutes)

The seed adds «تطوير نظام ERP» (in progress, managed by mohammed, with tasks — one late — a blocker, a risk, a missing requirement, three deliverables, one **submitted for approval**), «تحديث شبكة الفرع الرئيسي» (planned, managed by turki) and «نظام حجز قاعات الاجتماعات» (completed: tested, delivered and approved).

23. **The list** — «المشاريع التقنية» `/it/projects`: `ITP-YYYY-#####`, the state (مخطط / قيد التنفيذ / متوقف / مكتمل / ملغي), the five §7.2 questions on each card («هل المشروع يسير حسب الجدول الزمني؟» … «هل تم تسليم المشروع واعتماده؟»). Only faisal has «مشروع جديد» (the project manager is chosen from IT and told). [IT §7.2; Q10]
24. **Progress** — on the ERP project: «نسبة الإنجاز» computed from its tasks (done ÷ not cancelled), with «إدخال نسبة الإنجاز يدوياً» and its reason shown beside it when they differ. Tasks are added from the project page into the one tasks store and appear in «مهامي». [Q8; EP §10]
25. **Blockers, risks, requirements, tests** — each added, then closed with what was done; tests recorded with their result. [IT §7.2]
26. **Deliverables** — mohammed «تسليم للاعتماد» (the executives are told); abdullah → «اعتماد أو إعادة»: approving, or returning **with a reason** (refused without it). mohammed has no decision on his own deliverable. faisal → «نقل إلى «مكتمل»» is refused while a deliverable is not approved. [IT §7.2 «قبول الإدارة للمخرجات»; Q7, Q10]
27. **Budget** — «الميزانية والصرف»: the budget typed by faisal, beside Finance's approved and paid amounts on requests linked to the project, and the remainder. Spending goes only through Finance requests. [Q9; golden rule 5]

## Walk — it5: security, dashboard, KPIs, reports (about 15 minutes)

The seed adds three security items — «إصدار قديم من مكتبة تسجيل الدخول في الموقع» (ثغرة, مرتفعة, قيد المعالجة), «منفذ إدارة مفتوح على جهاز الشبكة في الفرع» (ثغرة, متوسطة, مغلقة) and «رسالة تصيّد وصلت إلى عدة موظفين» (حادثة, مغلقة) — backup runs for the critical systems (one failure with its reason, then a success), and one access review of every account by faisal.

28. **«لوحة التقنية»** — faisal → `/it`: six figures — الطلبات المفتوحة, الطلبات المتأخرة («تحتاج مدد المالك» while the times are empty), الأعطال القائمة, مشاريع قيد التنفيذ, أجهزة تحتاج صيانة, ثغرات وحوادث مفتوحة — then the eight §7.5 panels: الدعم الفني, الأصول, الأنظمة, المشاريع, الشبكات, الأمن والصلاحيات, الموردون والعقود, التقارير ومؤشرات الأداء. **Each figure opens its list, and the list's total equals the figure.** mohammed sees the same, without account facts. abdullah sees all of it. khalid and omar: «لوحة التقنية لقسم التقنية والإدارة التنفيذية ومدير النظام». The system admin sees the security panel only. [IT §7.5]
29. **The security register** — mohammed → «الأمن والصلاحيات» → «الثغرات والحوادث»: «تسجيل ثغرة أو حادثة» with النوع, الخطورة, تاريخ الاكتشاف, كيف اكتُشفت, المسؤول من التقنية; `SEC-YYYY-#####`. «بدء المعالجة», «إضافة ملاحظة», «إغلاق» (refused without what was done: «اكتب ما الذي تم لمعالجتها قبل الإغلاق»), «إعادة فتح» (needs a reason). The trail only grows. A **critical** item tells faisal and the system admins. abdullah reads and has no button: «الإدارة التنفيذية تطّلع على سجل الأمن ولا تكتب فيه». [IT §7.5; Q25]
30. **Backups** — «النسخ الاحتياطي»: one row per run per system (كامل / تزايدي, the result, the restore test); a failure needs its reason. Nothing says «فائت» until faisal gives each system its days in «إعدادات التقنية». [Q26]
31. **Access reviews** — faisal → «مراجعات الصلاحيات»: scope (كل الحسابات / دور / قسم / نظام), findings and actions; «كل الحسابات» leaves the reviewer out and says so. Reviewing «قسم: التقنية» himself is refused: «لا يراجع المراجع صلاحيات نفسه: حسابك من هذا النطاق؛ يراجعه شخص آخر» — the system admin reviews IT. mohammed has no tab; abdullah reads only. The review cycle days are empty, so no review is «مستحقة». [Q27]
32. **Platform accounts** — faisal → «حسابات المنصة»: failed sign-ins, locked accounts, active sessions, accounts without the required second factor, role changes from the audit, security alerts, stuck platform events, and **employees whose service ended with an active account** — read from where the platform keeps them, never copied. Rows (with addresses) for faisal and the system admin; abdullah sees counts only; mohammed is refused: «حقائق الحسابات (الدخول والجلسات والصلاحيات) لمدير التقنية ومدير النظام». [Q27; plan §12]
33. **KPIs** — abdullah → «التقارير ومؤشرات الأداء»: the sixteen KPIs for the month (choose the month): average resolution hours, top faults, late rate, closed after confirmation, closure rate, repeat faults, project completion, availability, vulnerability closure, satisfaction, preventive maintenance, and the five project questions. **«نسبة الطلبات المتأخرة» and «الصيانة الوقائية» stay empty** — they need the owner's times and intervals. **No target is set**: faisal sets a month's target («مستهدف شهر …»); changing it asks «سبب التعديل»; every version is kept. abdullah cannot set one: «الإدارة التنفيذية تطّلع على المؤشرات؛ المستهدفات لمدير التقنية». [IT §7.1, §7.2, §7.4; Q29]
34. **Reports** — the same page, «التقارير»: ten reports (support, assets, maintenance, custody, subscriptions, contracts, systems, outages, projects, security) with «من», «إلى», «الفرع», then «معاينة», «تنزيل Excel», «صفحة للطباعة». faisal and abdullah export; mohammed sees «تصدير تقارير التقنية لمدير التقنية والإدارة التنفيذية.» [Q30]

## Refusals to try

| Who | Where | What happens |
|---|---|---|
| omar | `/it/support`, `/it`, `/it/assets` | no menu; the API answers 403 |
| khalid | `/it/kpi`, `/it` | 403 — IT's screens are IT's, the executive's (and the admin's for security) |
| mohammed | «إسناد» on a ticket | not offered; the API refuses (the IT manager assigns) |
| mohammed | «تعليق (متعثر)» or «تم الحل» without the reason or the resolution | refused, naming the missing field |
| faisal or mohammed | closing a ticket | not offered — only the requester closes (EP §9) |
| abdullah | any step on a ticket, a device, a contract or the security register | no button; the API answers 403 with the reason |
| mohammed | «تغيير الحالة» without a reason; a second device with the same serial | refused with the reason / the device that holds the serial |
| mohammed | «استبعاد»; a new contract; a new project | the IT manager's |
| abdullah / mohammed | deciding a deliverable he submitted (mohammed) · returning without a reason (abdullah) | 403 · 400 «سبب الإعادة مطلوب» |
| faisal | «مكتمل» on a project with an unapproved deliverable | refused |
| mohammed | closing a security item without what was done · a failed backup without its reason | refused with the message |
| faisal | reviewing «قسم: التقنية» | «لا يراجع المراجع صلاحيات نفسه…» |
| mohammed | «حسابات المنصة», «مراجعات الصلاحيات» | 403 with the reason |
| abdullah | setting a KPI target | 403 «…المستهدفات لمدير التقنية» |
| mohammed, shahad | exporting an IT report | 403 |
| the system admin | any IT step other than reading security and reviewing access; any financial approval | not offered (FIN §12) |

## What the API check covered (2026-12-06, API 4900, DB `eayni_it`)

Logged in as faisal, mohammed, turki, omar, khalid, abdullah (the Finance users need their first-login enrolment, so they were not used — their refusals are covered by `it-it5.test.ts`): the menus and reach; omar raises an IT ticket that appears in the inbox under its own number as «جديد»; IT staff cannot assign and the executive has no step; faisal assigns; «متعثر» and «تم الحل» refused without their reason/resolution; IT cannot close; omar closes with a rating and IT sees «مكتمل» and 5; mohammed registers a laptop (`ITA-…`), a status move is refused without its reason and accepted with it; the Procurement queue lists the receipt; contracts in their states; systems and branch cards; projects — the executive and IT staff cannot create, the ERP deliverable waits for the executive, the project manager cannot decide, a return needs a reason, «مكتمل» refused; the dashboard figures equal the lists they open for faisal, mohammed and abdullah, and 403 for omar and khalid; account rows for faisal, counts only for abdullah, 403 for mohammed; the security register, closing without what was done refused; backups with nothing missed; the self-review refused; sixteen KPIs with K3 and K11 empty and no target; targets refused to the executive and KPIs to khalid; the ten reports previewed by the executive; export refused to IT staff. All passed.
