# Sales [SAL] — the reviewer's notes of 2026-12-15 — plan and open questions

Written 2026-12-15 on `sales-review-plan` in the worktree `erp-1-sales` (the Sales row of `docs/WORKTREES.md` owns `apps/web/src/pages/sales/`, `apps/api/src/modules/{sales,crm}/`, `packages/shared/src/schemas/sales*.ts` and `docs/SALES*.md`). Sources: the reviewer's two sets of notes of 2026-12-15, the first written while signed in as the Sales department manager and the second as a sales representative (§0, both verbatim); the owner's two briefs for this plan; two images the owner attached — today's Sales home page, and the reviewer's monthly sales report template, of which **only the structure is used: none of its names or numbers is written in this repository**; the `# SAL — المبيعات` chapter of `docs/SPECS.md` (§3–§19) and the parts it touches of FIN (§7, §10–§13), PRC (§1–§3), OPS (§2.1–§2.4), CS (§6.7, §6.8), HR (§3.1, §9), GOV and BD (§1–§2); `CLAUDE.md`; `docs/WORKTREES.md`; `docs/SALES_COVERAGE.md`; `docs/STAGING_TESTING.md`; `docs/EP_REDESIGN_PLAN.md`; `docs/DECISIONS.md` (§20, §27, §28 Q1, Q10 and Q13, §29 Q5, §30 Q1, Q3, Q10 and Q11, §31 Q1–Q4, §34 Q9 and Q16, §35, §36, §40); and the code on `main` at `676f15d`.

**Status: the owner answered on 2026-12-15; the answers are in §5.** Still waiting: the owner on Q8, Q14 and the new Q44; the reviewer on Q16, Q28, Q33, Q36, Q38, Q39 and Q42, which were sent to her. Every other reviewer question takes the plan's recommendation provisionally until she answers. No slice has started and none starts before the owner says so. No DECISIONS entry is written yet (§10). Plan only: no product code is written on this branch. Every value the notes don't give stays empty and is asked for; nothing invents a limit, a list, a price or a status.

**How today's screens were read.** From the code on `main` and from the owner's screenshot of the Sales home page. No browser was driven. Where a behaviour could only be confirmed by walking the screen, the plan says "to verify in the slice" or asks.

Conventions: labels in «…» are the reviewer's, the owner's or the spec's words and go into the `ar` locale unchanged. The mark on each piece describes the code on `main`:

- **exists**: built, and stays as it is.
- **change**: built; its behaviour, its rule or its place changes.
- **new**: not built yet.
- **remove**: taken out of what the user sees. No record, route or history row is deleted (§7).

Four rules run through the plan:

- **One record per real thing.** The customer file gains views of the contracts, quotes and invoices that already exist; nothing is copied into it (golden rule 2).
- **The server stays the source of truth.** A filter, a card, a button or a menu entry is shown only to people the API already lets do it. Every new rule is enforced in the API and tested with one allowed and one forbidden role.
- **Financial figures outside Finance stay read-only**, and come from Finance's data (golden rule 5). Sales never types revenue, an invoice amount or a collection figure.
- **Nothing is deleted from history.** Hiding a menu entry removes a link, not a page, a record or a log (§7).

**Screens.** Every screen that changes has a card in §3 with: a short Arabic «قبل / بعد», 3–5 checks the reviewer can walk on staging with the sample logins of `docs/STAGING_TESTING.md`, and the slice that delivers it (§8). §11 lists them in one table.

## 0. The reviewer's notes (source, verbatim)

### 0.1 Signed in as the Sales department manager

```text
في قسم المبيعات مدير القسم.
* الواجهة الرئيسية: (تكون البيانات مدمجة لمدير القسم والفريق) وخانة تكون للفرز والتحديد المهام او مدير القسم او اعضاء الفريق فقط او موظف واحد) مع منع التكرار في الخانات.
* لوحة تحكم المبيعات صحيحة فقط إزالة الترقيم. مثال على متابعة أداء القسم المرغوب باستخراجه ام شهري او ربعي او سنوي او إمكانية تحديد الشهر المرغوب.
* العملاء: الفرص البيعية - العملاء المحتملون - العملاء إضافة (حالة العقد وجميع المعلومات + اصدار فاتورة اما طباعتها او تنزيلها PDF وإمكانية ارسالها على الايميل مباشرة، استخدم الطريقة السابقة في اصدار الفواتير الي البرنامج السابق - إمكانية اصدار عرض سعر لا يوجد خانات بناء - بمجرد ان ارغب بإصدار فاتورة تظهر لي قائمة الاسعار)
* (قائمة الاسعار + مصفوفة العقود + الفواتير والتحصيل + مؤشرات الاداء + المستهدفات + الاجراءات + التقارير + الوارد من خدمة العملاء + الأرشيف + دليل الموظفين + سجل الحضور + أرصدة الإجازة + التوظيف) كلها سليمة.
* طلب شراء صحيح ولكن يكون طلب للتعاون مع موردين فقط. بناء على الخدمات اللي يقدمها قسم المبيعات.
استلام المهام او التوجيهات من الحوكمة او التطوير يكون على اشعار فقط وليس صفحة خاصة باسم القسم.
لا يوجد شيء اسمه المفوضون هذا يكون عن طريق الايميل.
إلغاء الهيكل سيتم الاحتفاظ به على الموقع الرسمي.
التأكيد على ان يكون بعد اختيار خدمة من قسم المبيعات والمتابعة مع العميل وشراء الحاويات يتم رفع اشعار الى قسم التشغيل بحيث يكون دور التشغيل يستقبل هذا الطلب ويتواصل مع العميل لتحديد وقت الزيارة والمثبت انه قسم المبيعات يحدد عدد الزيارات من قبله والتشغيل يجدول ذلك عليها.
```

### 0.2 Signed in as a sales representative

```text
مندوب المبيعات
* يطّلع المندوب فقط على البيانات التي أدخلها وليس جميع موظفين القسم - في حال تكرار نفس معلومات العميل تظهر انها مسجلة من قبل الموظف (.............).
* لا يحق له الاطّلاع على إجمالي الإيرادات والمصروفات.
* مؤشرات الموظف هي نفسها مؤشرات الأداء. تُدمج لتفادي التكرار.
* من قسم العملاء: يمكن فرز (الفرص البيعية + العملاء المحتملين + حالة العميل) مع مراعاة الاحتفاظ بمتبقي التفاصيل الداخلية.
الطلبات والفواتير: الطلبات البيعية ✓ - الفواتير ✓
مسار الطلبات الواردة من خدمة العملاء: 1. خدمة العملاء. 2. مدير المبيعات لتوجيه الطلب. 3. مندوب المبيعات.
البنود المعلّمة بعلامة ×: الرقابة × - الحوكمة × - إشعار الحوكمة × - تطوير الأعمال × - المستهدفات ×
```

## 1. Reading of the notes

The notes are numbered here so the rest of the plan can point at them. N1–N9 are the reviewer's; O1 and O2 are the owner's additions in the brief for this plan.

| # | The note, in short | Where in this plan |
|---|---|---|
| N1 | «الواجهة الرئيسية»: the manager's and the team's data merged, one field to filter (tasks, the manager, the team only, one employee), no repeated cards | §3.1 |
| N2 | «لوحة تحكم المبيعات» is right; remove the numbering. The department's performance follow-up by month, quarter, year or a chosen month (the attached template is the example) | §3.3, §3.4 |
| N3 | «العملاء»: add the contract state and all the information; issue an invoice, print it, download it as PDF, email it directly, the way the previous program did; issue a quote («لا يوجد خانات بناء»); the price list appears as soon as she wants an invoice | §3.5 |
| N4 | Thirteen items are fine as they are | §3.6 |
| N5 | «طلب شراء» is right, but it becomes a request to cooperate with suppliers only, built on the services Sales offers | §3.7 |
| N6 | Tasks and directives from Governance or «التطوير» arrive as a notification only, not as a page named after the department | §3.8 |
| N7 | «لا يوجد شيء اسمه المفوضون»: that happens by email | §3.8 |
| N8 | «إلغاء الهيكل»: it will be kept on the official website | §3.8 |
| N9 | After the service is chosen, the customer followed up and the containers bought, Operations is notified, receives the request and contacts the customer to set the visit time; Sales sets the number of visits and Operations schedules them | §3.9 |
| O1 | Remove «المراحل التالية» and any phase numbering a user can see | §3.2 |
| O2 | The performance report on the template's columns: service line, target, actual from Finance's data, % achieved, evidence, notes | §3.4 |

Where the owner's seven points are answered: (1) the map — §2 and §3; (2) the conflicts — §4; (3) the manager's home and EP2 — §3.1; (4) phase wording — §3.2; (5) the performance report — §3.4; (6) container sale to Operations — §3.9; (7) the questions — §5, the slices and the menu items after EP1 — §8, the draft DECISIONS entry — §10.

**The second set**, written as a sales representative (`reem@eayni.local` or `majed@eayni.local` on staging), is P1–P7:

| # | The note, in short | Where in this plan |
|---|---|---|
| P1 | The representative sees only the data he entered, not every employee's; when a customer's information is repeated, the screen says it is registered by the employee (…) | §2.2, §3.10 |
| P2 | He has no right to see the total revenue and the expenses | §3.11 |
| P3 | «مؤشرات الموظف» are the same as «مؤشرات الأداء»; they are merged so nothing shows twice | §3.12 |
| P4 | In the customers section: filtering by opportunities, leads and the customer's status, keeping the rest of the internal details | §3.13 |
| P5 | Requests and invoices: «الطلبات البيعية» ✓, «الفواتير» ✓ | §3.6 — fine, no change |
| P6 | The route of requests coming from Customer Service: 1. Customer Service; 2. the Sales manager, who directs the request; 3. the representative | §3.14 |
| P7 | Marked ×: «الرقابة», «الحوكمة», «إشعار الحوكمة», «تطوير الأعمال», «المستهدفات» | §3.15 |

Where the owner's seven checks for this set are answered: the representative's scope on the server — §2.2 and §3.10; the duplicate customer — §3.10; total revenue and expenses — §3.11; the merge, and his own target against his actual — §3.12; the customer filters — §3.13; leads and requests from Customer Service, and what changes — §3.14; the menu and DECISIONS §40 Q27 — §3.15.

## 2. Today's map: what the Sales department manager sees

On staging the Sales department manager is `sultan@eayni.local`; the two representatives are `reem@eayni.local` and `majed@eayni.local`. The menu entries below are the ones `AppShell.tsx` shows to that manager today (lines 153–223 for the Sales group, 390–428 for Governance and BD, 454 for the delegates, 547–554 for the org chart).

| Menu entry | Route | Shown to (today's rule) | API | Note | Mark |
|---|---|---|---|---|---|
| «الواجهة الرئيسية للمبيعات» | `/sales` | `crm.customers:view` | `GET /sales/home` | N1, O1 | change |
| «لوحة تحكم المبيعات» | `/sales/dashboard` | `sales.dashboard:view` | `GET /sales/dashboard?period=YYYY-MM` | N2 | change |
| «العملاء» | `/sales/customers`, `/sales/customers/:id` | `crm.customers:view` | the CRM customer endpoints (`modules/crm`) | N3 | change |
| «الفرص البيعية» | `/sales/pipeline` | Sales roles | the opportunity endpoints | N3 | exists |
| «العملاء المحتملون» | `/sales/leads` | Sales roles | the lead endpoints | N3 | exists |
| «الطلبات البيعية» | `/sales/requests`, `/sales/requests/new/:type` | Sales roles | `modules/sales/requests.*` | N9 | change (container sale only) |
| «عروض الأسعار» | `/sales/quotes`, `/sales/quotes/:id` | Sales roles | `POST /sales/quotes`, `POST /sales/quotes/preview`, `GET /sales/quotes/:id/document`, send | N3 | exists; gains a door from the customer file |
| «قائمة الأسعار» | `/sales/pricelist` | Sales roles | `modules/sales/pricing.*` | N4 | exists |
| «مصفوفة الخصومات والاعتمادات» | `/sales/discount-matrix` | `sales.quotes:approve` | `modules/sales/pricing.*` | N4 (Q21) | exists |
| «العقود الدورية» | `/sales/contracts` | Sales roles | `modules/sales/contracts.*` | N4 (Q21), N3 | exists |
| «الفواتير والتحصيل» | `/sales/invoices` | `finance.invoices:view`, not a Finance role | Finance's `GET /finance/invoices`, `GET /finance/invoices/:id`, `GET /finance/invoices/:id/document` | N4, N3 | exists; the issued invoice gains actions for Sales (§3.5) |
| «مؤشرات الأداء» | `/sales/kpi` | `sales.kpi:view` | `GET /sales/kpi?period=` | N4 | exists |
| «المستهدفات» | `/sales/targets` | `sales.targets:view` | `GET /sales/targets?period=` or `from`/`to` | N4 | exists |
| «المهام والزيارات» | `/sales/tasks` | Sales roles | the one tasks store | not mentioned | exists |
| «الإجراءات والتعليمات» | `/sales/library` | Sales roles | `modules/sales/management.*` | N4 | exists |
| «التقارير» | `/sales/reports` | Sales manager, executive | the export builder, thirteen `sales.report.*` resources | N4, O2 | exists; one report added |
| «الوارد من خدمة العملاء» | `/incoming/cs` | departments that receive CS transfers | `modules/cs` transfers | N4 | exists |
| «طلبات الشراء» (Procurement group) | `/purchase-requests` | who may raise: department managers and their delegates | `modules/procurement/requests.*` | N5 | change |
| «الطلبات المالية», «كشوف الفواتير المجمعة» (Finance group) | `/financial-requests`, `/financial-requests/statements` | department managers and delegates | `modules/finance` | not mentioned | exists |
| «الموظفون المفوضون» (Finance group) | `/financial-requests/delegates` | who may send a financial request (the department manager) | `modules/finance` delegates | N7 | remove from the menu (Q26) |
| «الأرشيف الإلكتروني» (Finance group) | `/finance/archive` | Finance readers and who may raise | `modules/finance` archive | N4 | exists |
| «دليل الموظفين» | `/hr/employees` | `hr.employees:view` | `modules/hr` | N4 | exists |
| «الهيكل التنظيمي» | `/hr/org-chart` | `hr.employees:view` and (create, or the department-manager or executive role) | `GET /hr/org-chart` | N8 | remove from the menu (Q27) |
| «سجل الحضور», «أرصدة الإجازات», «التوظيف» | `/hr/attendance`, `/hr/leave`, `/hr/recruitment` | as HR built them | `modules/hr` | N4 | exists |
| «الملاحظات الرقابية» (Governance group) | `/governance/notes` | every employee the Governance meta endpoint answers | `modules/governance` | N6 | Q25 |
| «مهامي من الحوكمة», «إشعاراتي من الحوكمة» | `/governance/my-tasks`, `/governance/my-notices` | the same | `modules/governance` | N6 | already decided: DECISIONS §40 Q27, built by EP1 |
| «إشعاراتي من تطوير الأعمال» | `/bd/my-notices` | every employee the BD meta endpoint answers | `modules/bd` | N6 | already decided: DECISIONS §40 Q27, built by EP1 |

### 2.1 What a sales representative sees

The role is `sales_rep` (`modules/sales/roles.ts`): every grant has the scope **own** — records whose «الموظف المسؤول» is the user — except the price list (all) and the procedures library (the department's).

| Menu entry | Route | Why he sees it | Note | Mark |
|---|---|---|---|---|
| «الواجهة الرئيسية للمبيعات» | `/sales` | `crm.customers:view`, own | — | exists (his own counters; the filter of §3.1 is not shown to him) |
| «لوحة تحكم المبيعات» | `/sales/dashboard` | `sales.dashboard:view`, own | P2, P3 | change |
| «العملاء» | `/sales/customers` | `crm.customers:view`, own | P1, P4 | change |
| «الفرص البيعية», «العملاء المحتملون» | `/sales/pipeline`, `/sales/leads` | own; a lead only when it is assigned to him | P4, P6 | exists |
| «الطلبات البيعية» | `/sales/requests` | `sales.requests:view`, own | P5 ✓ | exists |
| «عروض الأسعار», «قائمة الأسعار», «العقود الدورية» | `/sales/quotes`, `/sales/pricelist`, `/sales/contracts` | own; the price list for everyone who quotes | not mentioned | exists |
| «الفواتير والتحصيل» | `/sales/invoices` | `finance.invoices:view`, own | P5 ✓ | exists |
| «مؤشرات الأداء» | `/sales/kpi` | `sales.kpi:view`, own | P3 | change (it receives the merge) |
| «المستهدفات» | `/sales/targets` | `sales.targets:view`, own | P7 × | remove from the menu |
| «المهام والزيارات» | `/sales/tasks` | `sales.dashboard:view` | not mentioned | exists |
| «الإجراءات والتعليمات» | `/sales/library` | `sales.library:view`, the department's | not mentioned | exists |
| «الوارد من خدمة العملاء» | `/incoming/cs` | every member of a department that receives transfers | P6 | change |
| «الملاحظات الرقابية», «مهامي من الحوكمة», «إشعاراتي من الحوكمة» | `/governance/notes`, `/governance/my-tasks`, `/governance/my-notices` | every employee | P7 × | remove from the menu (Q25; EP1) |
| «إشعاراتي من تطوير الأعمال» | `/bd/my-notices` | every employee | P7 × | remove from the menu (EP1) |

Not shown to a representative today, and unchanged: «مصفوفة الخصومات والاعتمادات», «التقارير», «طلبات الشراء», «الطلبات المالية», «الموظفون المفوضون», «الهيكل التنظيمي».

### 2.2 The representative's scope on the server today

The owner asked that the scope be checked on the server and not only in the screen. "Read" means the rule was read in the code on `main`; "to prove" means the grant says own but the filter was not read line by line, so the slice R10 proves it with an API test (§3.10).

| Surface | The server's rule today | Checked |
|---|---|---|
| Customers: list, search, file | `customerScopeFilter`: `ownerUserId` = the caller. The list's search runs inside that filter. Another representative's file answers "not found" (`loadCustomerFor`) | read |
| Leads | `leadScopeFilter`: only leads assigned to the caller; unassigned leads are the manager's | read |
| Opportunities | the caller's own (`opportunityScopeFilter`) | read |
| Sales requests, quotes, contracts | each list's filter ends in `ownerUserId` = the caller for the scope own (`requests.service.ts`, `quotes.service.ts`, `contracts.service.ts`) | read; every list, file and search is still walked by the test of §3.10 |
| Invoices | `scopeFilter` in Finance: `salesOwnerUserId` = the caller; drafts are Finance's | read |
| The Sales home | counters with `ownerUserId` = the caller | read |
| The dashboard | every card counted with the caller as owner; the employees table is the caller's one row; the department's spending is not sent (`spent` is null) | read |
| «مؤشرات الأداء» | `userId` forced to the caller, whatever the request asks | read |
| «المستهدفات» | the caller's own targets | read |
| «التقارير», the export builder, Finance's revenue reports | refused: a representative holds no `sales.reports:export`, no `exports` and no `finance.revenueReports` grant | read |
| The duplicate check | a match outside the caller's scope is returned as a message only — no name, no number, no owner | read |
| «المهام والزيارات» | the page asks the shared tasks endpoint for the caller's tasks; the endpoint applies the platform's scope filter (`core/rbac/scope`), which was not read line by line | to prove |
| Discussions, calendar, comments, documents | grants with the scope own | to prove |
| **«الوارد من خدمة العملاء»** | **Not his own only: every member of the Sales department sees the department's whole queue — each transfer with the customer's name and file number — may take one nobody holds, and receives the notice of every new transfer with the customer's name in it** (`visibility`, `assignTransfer` and `createTransfer` in `modules/cs/transfers.service.ts`). This is what DECISIONS §27 decided for every receiving department; it is a gap only against the reviewer's note and SAL §15 | read — the one gap found (§3.14) |

Two more things reach a representative that the notes object to, both of presentation and not of scope: on his dashboard a block titled «الإيرادات والمصروفات والميزانية» is drawn, and his own sales appear under the label «إجمالي الإيرادات» (§3.11).

## 3. Note by note: what exists, changes, is new or is removed

### 3.1 N1 — the Sales manager's home «الواجهة الرئيسية للمبيعات» (screen S1)

**Today** (`apps/web/src/pages/sales/SalesHomePage.tsx`, `GET /sales/home` → `salesHome()` in `modules/sales/service.ts`). The page shows five cards counted for the signed-in user — «عملائي», «متابعات مستحقة اليوم», «فرصي المفتوحة», «فرص تجاوزت موعد المتابعة», «عملاء محتملون مسندون إليّ» — and, for a manager, two more counted for the department: «عملاء القسم» and «عملاء محتملون بلا موظف». Then the card «المراحل التالية» (§3.2). The API takes no parameter: there is no way to see the team's numbers or one employee's.

| Piece | Mark | Today | Change |
|---|---|---|---|
| The cards | change | Seven cards, two pairs saying nearly the same thing («عملائي» / «عملاء القسم», «عملاء محتملون مسندون إليّ» / «عملاء محتملون بلا موظف») | One card per thing, shown once; its number follows the filter |
| The filter | new | none | One bar at the top: whose data, and tasks (Q1, Q2) |
| The API | change | `GET /sales/home`, no parameter, personal counters plus two department counters | `GET /sales/home?scope=all\|me\|team\|user&userId=…`; the server decides what the caller may ask for |
| Drill-down | exists | Each card opens its list with a filter; the lists already accept `ownerUserId` | The card's link carries the same scope, so the list count equals the card |
| The representative's page | exists | Own customers only (SAL §15) | Unchanged: no filter is shown, and the API refuses another person's scope |

**The filter.** Whose data: «الكل (المدير والفريق)», «مدير القسم», «أعضاء الفريق فقط», «موظف واحد» with a list of the department's Sales employees. The reviewer's fourth word, «المهام», is a kind of data and not a person, so the plan reads it as a second small switch in the same bar — «الكل» / «المهام فقط» — which makes "the tasks of one employee" possible. This reading is Q1.

**The cards after the merge** (each once): «العملاء»; «متابعات مستحقة اليوم»; «الفرص المفتوحة»; «فرص تجاوزت موعد المتابعة»; «العملاء المحتملون» (the unassigned ones are a second number on the same card, in the scope «الكل» only, because an unassigned lead belongs to no employee); and two task counts, «مهام مفتوحة» and «مهام متأخرة».

**How it fits EP2, so it is built once.** DECISIONS §40 gives every employee a new «الصفحة الرئيسية» (EP2, `pages/DashboardPage.tsx`) and gives managers «لوحة تحكم الفريق». The three pages must not repeat each other:

- **«الصفحة الرئيسية» (EP2)** is the person's own day across all departments: «المهام المسندة», «مهامي», the reports, «الإشعارات», «الاجتماعات», the news. Those cards live there only.
- **«لوحة تحكم الفريق» (EP1 shell, EP5 content)** is the manager's people: requests, attendance, appraisal.
- **«الواجهة الرئيسية للمبيعات»** is Sales' records only: customers, follow-ups, opportunities, leads.
- **Tasks are not built a second time.** The two task counts on the Sales home are read from the one tasks store through the read EP2 adds to `core/tasks` (tasks by assignee and by assigner), limited to tasks whose source is a Sales record. Pressing them opens «مهامي» or «المهام والزيارات» already filtered. The Sales home gets no task list of its own.
- **"The team" means the same people everywhere.** The filter's values come from the server by the rule `GET /hr/team` already applies (direct reports, or the department-manager role over the department — DECISIONS §15, §18), the same rule «لوحة تحكم الفريق» uses.
- **One filter component.** The bar is one shared component under `apps/web/src/shared/`, used by the Sales home first; another department's home can adopt it without a second implementation (Q3).
- **Order.** The slice is built after EP2 has merged into `main` (§8, R9), because it reads EP2's tasks read and must not put a card on two pages.

> **S1 — «الواجهة الرئيسية للمبيعات»** · `/sales` · slices R1 (the card removed) and R9 (the merge and the filter) · open: Q1–Q3
>
> **قبل:** يرى مدير القسم سبع بطاقات: خمس بأرقامه هو، واثنتان للقسم، وبعضها مكرر المعنى («عملائي» و«عملاء القسم»). لا توجد خانة لاختيار من تُعرض بياناته، وفي أسفل الصفحة بطاقة «المراحل التالية».
>
> **بعد:** خانة واحدة أعلى الصفحة: «الكل (المدير والفريق)»، «مدير القسم»، «أعضاء الفريق فقط»، «موظف واحد»، ومعها «المهام فقط». كل بطاقة تظهر مرة واحدة ورقمها يتبع الاختيار. بطاقة «المراحل التالية» غير موجودة.
>
> **ما تتحقق منه المراجِعة:**
>
> 1. ادخلي بحساب sultan ← «الواجهة الرئيسية للمبيعات»: لا تظهر بطاقة «المراحل التالية»، ولا توجد بطاقتان بالمعنى نفسه.
> 2. الخانة على «الكل»: اضغطي بطاقة «العملاء»، فعدد القائمة التي تفتح يساوي رقم البطاقة.
> 3. اختاري «موظف واحد» ← reem ودوّني الأرقام، ثم ادخلي بحساب reem: أرقام صفحتها هي نفسها.
> 4. رقم «العملاء» عند «أعضاء الفريق فقط» مضافاً إليه رقم «مدير القسم» يساوي رقم «الكل».
> 5. بحساب reem لا تظهر خانة الاختيار، ولا ترى بيانات زميلها majed.

### 3.2 O1 — «المراحل التالية» and phase wording users can see

| Where | Text | Mark | Owner |
|---|---|---|---|
| `SalesHomePage.tsx`, the last card; locale keys `sales.home.nextSlices` and `sales.home.nextSlicesHint` (`locales/ar/common.json` lines 1868–1869) | «المراحل التالية» and a sentence listing the second to the fifth phases | remove (the card and both keys) | Sales — R1 |
| `SalesDashboardPage.tsx`, the five group titles (locale lines 2644–2650) | «أولاً: مؤشرات المبيعات» … «خامساً: مؤشرات التحصيل» | change — §3.3 | Sales — R1 |
| Locale line 313, key `phaseNote` | «يُفعَّل في شريحة لاحقة من المرحلة الأولى» | No `.tsx` file uses the key (searched). To verify in R1 and delete if unused | shared locale — R1 |
| Marketing's locale, lines 5198–5199 and 5247–5248 | sentences that name «المرحلة الثانية» and «المرحلة الثالثة» | **Reported, not changed here**: Marketing owns them | Marketing — a `marketing-*` branch when the owner asks |

R1 also searches the whole `ar` locale and the Sales pages for «المرحلة», «الشريحة», «S1…S5» and similar words, and lists what it finds in its report. A phase name in a code comment or a commit message is not user-visible and stays.

### 3.3 N2 — «لوحة تحكم المبيعات» (screen S2)

**Today** (`SalesDashboardPage.tsx`, `GET /sales/dashboard?period=YYYY-MM` → `salesDashboard()` in `modules/sales/management.service.ts`). A KPI strip, five groups, the employees table (target, achieved, %, open tasks, meetings), collection and the read-only spending figure. The period is one month, chosen with a month field.

| Piece | Mark | Today | Change |
|---|---|---|---|
| The numbering | remove | The five group titles carry «أولاً:» … «خامساً:», copied from SAL §13's own headings | The ordinals go; the five groups, their names and their order stay (C7, Q4) |
| The content | exists | The reviewer: «صحيحة» | none |
| The period | new (recommended, Q6) | One month | The same period choice as the performance report: «شهر», «ربع», «سنة», «شهر محدد» |
| A door to the report | new | none | A button «تقرير أداء القسم» that opens §3.4 for the period on screen |

> **S2 — «لوحة تحكم المبيعات»** · `/sales/dashboard` · slices R1 (the numbering) and R2 (the period) · open: Q4–Q7
>
> **قبل:** عناوين المجموعات الخمس مرقّمة: «أولاً: مؤشرات المبيعات» إلى «خامساً: مؤشرات التحصيل». واختيار الفترة شهر واحد فقط.
>
> **بعد:** العناوين بلا ترقيم: «مؤشرات المبيعات»، «مؤشرات العملاء»، «مؤشرات الفرص البيعية»، «مؤشرات الموظفين»، «مؤشرات التحصيل». خانة الفترة: «شهر»، «ربع»، «سنة»، «شهر محدد»، وزر «تقرير أداء القسم».
>
> **ما تتحقق منه المراجِعة:**
>
> 1. sultan ← «لوحة تحكم المبيعات»: لا توجد كلمة «أولاً» أو «ثانياً» أو ما بعدها في أي عنوان، والمجموعات الخمس بترتيبها.
> 2. اختاري «ربع»: رقم الإيرادات يساوي مجموع أرقام أشهره الثلاثة عند اختيار كل شهر وحده.
> 3. فترة ليس لها مستهدف مُدخل: خانة المستهدف ونسبة الإنجاز تعرضان «—»، لا صفراً ولا 0%.
> 4. اضغطي بطاقة «العملاء الجدد» في أي فترة: عدد القائمة يساوي رقم البطاقة.
> 5. بحساب abdullah (الإدارة التنفيذية): اللوحة نفسها للقراءة فقط.

### 3.4 N2, O2 — the department's performance report «تقرير أداء القسم» (screen S3)

**The template's structure** (structure only — no name and no number of the template is written here): a header with the report period (from, to), the person responsible, the month and the year; a revenue table with one row per service line and six columns — service line, target, actual revenue, % achieved, where the evidence is, notes; and a total block — the target, the total revenue, % achieved.

**Today.** No report has this shape. The nearest pieces exist: the report «الإيرادات حسب الخدمة» (`sales.report.revenue_by_service` in `modules/sales/reports.ts`: service, invoice count, revenue before VAT, total, collected, share) has no target and no % achieved; «المستهدفات» (`GET /sales/targets`) shows target, achieved and % per target cell but not as a report by service line; the export builder gives a preview, Excel and a printable page.

| Column | Source | Mark |
|---|---|---|
| Service line | The service types of SAL §5 that have a target or revenue in the period; invoices with no service type in one row «غير محدد» (Q8) | new (the report), existing data |
| Target | The one target store (DECISIONS §34 a; SAL §11): the department's cell for the service and the period, read through `revenueTarget()`. **No value is shipped**: a cell the owner hasn't entered shows «—» | exists (store), new (report) |
| Actual revenue | Finance's issued invoices by `serviceType`, the amount before VAT, by issue date in the period — the definition the dashboard already uses (DECISIONS §20), read through Finance's port. Nobody types it (golden rule 5) | exists (data), new (report) |
| % achieved | Computed: actual ÷ target; «—» when there is no target | new |
| «موقع الشاهد» | Automatic: the link to the list of invoices behind the number (the report's own drill-down), and in Excel the filter that reproduces it. A typed reference beside it is Q9 | new |
| «ملاحظات» | Typed by the Sales manager per row and period; each save is a new version with its author and time (append-only), so the note the executive read is never rewritten | new |
| Total block | The sum of the rows' actuals; the department's total target when entered, otherwise the sum of the rows' targets (Q7) | new |

**Periods.** «شهر» (the current one), «شهر محدد» (any month), «ربع» and «سنة». A quarter or a year is the sum of its months for both the target and the actual — the targets stay monthly as SAL §11 asks; no quarterly or yearly target is added. What a quarter and a year are (calendar or fiscal) is Q5; a period in which only some months have a target is Q7.

**Where it lives.** Inside «التقارير» as a fourteenth report, `sales.report.performance`, on the existing export builder — preview, Excel, printable page — and behind the button on the dashboard. No new menu entry. Whether a month's report must also be frozen as a numbered document is Q12.

> **S3 — «تقرير أداء القسم»** · inside `/sales/reports`, and from the button on `/sales/dashboard` · slice R2 · open: Q5, Q7–Q12
>
> **قبل:** لا يوجد تقرير بهذا الشكل. الأقرب «الإيرادات حسب الخدمة» بلا مستهدف ولا نسبة إنجاز، وصفحة «المستهدفات» لا تُخرج تقريراً بخطوط الخدمة.
>
> **بعد:** تقرير واحد بفترة تختارينها (شهر، ربع، سنة، شهر محدد): رأس التقرير، ثم جدول بأعمدة «خط الخدمة»، «المستهدف»، «الإيراد الفعلي»، «نسبة الإنجاز»، «موقع الشاهد»، «ملاحظات»، ثم الإجمالي. معاينة، ثم Excel أو طباعة.
>
> **ما تتحقق منه المراجِعة:**
>
> 1. sultan ← «التقارير» ← «تقرير أداء القسم» ← شهر: الأعمدة الستة بهذا الترتيب، وسطر لكل خدمة، ثم الإجمالي.
> 2. اضغطي «موقع الشاهد» في سطر: تفتح قائمة الفواتير الصادرة لتلك الخدمة في الفترة، ومجموعها قبل الضريبة يساوي «الإيراد الفعلي» في السطر.
> 3. خدمة ليس لها مستهدف مُدخل: «المستهدف» و«نسبة الإنجاز» يعرضان «—»، لا صفراً.
> 4. لا توجد خانة تكتبين فيها الإيراد أو المستهدف داخل التقرير. الذي يُكتب «ملاحظات» فقط، وبعد الحفظ يبقى ظاهراً باسمك ووقته.
> 5. بحساب reem لا يظهر التقرير (كما لا يظهر لها «التقارير» اليوم)، وبحساب abdullah يُقرأ ويُصدَّر.

### 3.5 N3 — «العملاء»: the contract state, the documents, the quote and the invoice (screens S4, S5, S6)

**Today.**

| Piece | Today | Mark |
|---|---|---|
| «الفرص البيعية», «العملاء المحتملون», «العملاء» | Built (SAL §4; coverage rows ✅) | exists |
| The customer file `/sales/customers/:id` (`CustomerPage.tsx`) | Six tabs: «سجل التواصل», «النقاشات», «الأشخاص المسؤولون», «الفرص البيعية», «بيانات الجهة», «السجل»; a link to Finance's statement for readers of invoices | exists |
| The contract state on the customer | Not on the file. Contracts are in «العقود الدورية», with the states مسودة / ساري / قرب الانتهاء / منتهي / مجدَّد / منتهٍ مبكرًا and the 90-day alert (SAL §6.3) | new (a view of the same contracts) |
| «جميع المعلومات» | Requests, quotes, contracts and invoices each have a list that already filters by `customerId`; the file doesn't show them | new (a tab that reads those lists) |
| A quote | `/sales/quotes` → «عرض سعر جديد»: a dialog in which every line is an item of the approved price list with a quantity and a discount — no line or price is typed (`quoteLineSchema`); «احتساب» (`POST /sales/quotes/preview`); approval by the discount matrix; the printable page `GET /sales/quotes/:id/document`; «إرسال» with a mail draft while the mailbox adapter is off (DECISIONS §20 Q5) | exists; a door from the customer file is new |
| «طلب فوترة» | A button on the order (`POST /sales/quotes/orders/:id/billing-request`) and on the contract (`POST /sales/contracts/:id/billing-request`): a mark and a notification to Finance, not a record (DECISIONS §30 Q3) | exists; a door from the customer file is new |
| Issuing the invoice | Finance only: prepared here, issued in the accounting program, recorded here with the program's number and PDF (FIN §7; DECISIONS §30 Q1) | exists; **stays with Finance** (C1) |
| Printing an issued invoice | Sales opens the invoices it may read and prints the page `GET /finance/invoices/:id/document`, which carries the banner «نسخة داخلية — الفاتورة الأصلية صادرة من البرنامج المحاسبي» (DECISIONS §30 Q10) | exists |
| Downloading the PDF | The program's PDF is an attachment of the invoice, and file access follows the invoice (`registerRecordAccess('invoice', canAccessInvoice)`), so a Sales reader of that invoice may open it. Whether the invoice page shows that reader a download button was not walked | exists by the access rule; the button is verified in R6 |
| Emailing the invoice | Finance only: `POST /finance/invoices/:id/send` needs `finance.invoices:edit`, and `can.send` is true for Finance roles only | change (C1, Q18) |
| The price list when she wants an invoice | Not today: a billing request needs an order or a contract that already exists | new (Q17) |

**What the plan recommends** (the conflict and its reasons are C1 in §4):

1. **A tab «العقود والمستندات» on the customer file**: the customer's contracts with their state, period and days left; quotes; requests and orders; invoices with the collection state, read-only from Finance. Every row opens its own page; nothing is copied. The customers list gains the column and the filter «حالة العقد» (Q13).
2. **«عرض سعر» on the customer file**: the existing builder opens with the customer already chosen and the price list in front of the user. No line and no price is typed — which is how the plan reads «لا يوجد خانات بناء» (Q16). Then, as today: «احتساب», approval when the matrix asks for it, «طباعة / حفظ PDF», «إرسال للعميل».
3. **«طلب فوترة» on the customer file, one press**: it lists the customer's orders and contracts that are ready and sends the same request the order page sends today. When nothing is ready, it opens the price list (Q17): the user picks items and quantities, the quote and the customer's acceptance are recorded in one step, and the request goes to Finance. FIN §7 stays true: the invoice comes from an approved order, with nothing re-typed.
4. **After Finance has issued the invoice**, the customer's Sales owner and the Sales manager can print it, download the program's PDF and send it to the customer; each send is written in the invoice's own send log, where Finance sees it (Q18).
5. **The previous program.** The owner sends a screenshot of the invoice screen of «البرنامج السابق» and names the program, so the quick quote and the billing request follow its order of fields (Q14).

Two things this plan cannot give yet, said plainly: a **PDF file** of a quote — the platform has no PDF function yet, so «تنزيل PDF» is the browser's «حفظ كـ PDF» from the print page (Q19); and **mail sent by the system itself** — the Microsoft 365 link is not connected (DECISIONS §36), so «إرسال» prepares a draft the user sends from their own mailbox and then confirms «أُرسلت خارج النظام» (Q20). Staging sends no mail at all.

> **S4 — «ملف العميل» وقائمة «العملاء»** · `/sales/customers/:id`, `/sales/customers` · slice R3 · open: Q13
>
> **قبل:** ملف العميل فيه ستة تبويبات: «سجل التواصل»، «النقاشات»، «الأشخاص المسؤولون»، «الفرص البيعية»، «بيانات الجهة»، «السجل». لا يظهر فيه عقد العميل ولا حالته، ولا عروضه ولا فواتيره.
>
> **بعد:** تبويب جديد «العقود والمستندات»: العقود بحالتها ومدتها والأيام الباقية، وعروض الأسعار، والطلبات، والفواتير بحالة التحصيل للقراءة فقط. وفي قائمة «العملاء» عمود وتصفية «حالة العقد».
>
> **ما تتحقق منه المراجِعة:**
>
> 1. reem ← «العملاء» ← عميل من العينات له عقد ← «العقود والمستندات»: يظهر العقد بحالته وتاريخ نهايته، والضغط عليه يفتح صفحة العقد نفسها في «العقود الدورية».
> 2. الفواتير في التبويب: الرقم والمبلغ وحالة التحصيل، ولا يوجد زر يعدّل أي مبلغ.
> 3. في قائمة «العملاء»: التصفية بحالة العقد «قرب الانتهاء» تعطي العملاء الذين نبّه النظام عن عقودهم.
> 4. عميل ليس له عقد: خانة «حالة العقد» تعرض «—»، لا حالة مخترعة.
> 5. reem لا تفتح ملف عميل يملكه majed، كما اليوم.

> **S5 — «عرض سعر» من ملف العميل** · the existing builder, opened from `/sales/customers/:id` · slice R3 · open: Q16, Q19, Q20
>
> **قبل:** عرض السعر يُنشأ من «عروض الأسعار» ← «عرض سعر جديد» فقط، ثم يُختار العميل.
>
> **بعد:** زر «عرض سعر» في ملف العميل يفتح قائمة الأسعار مباشرةً والعميل محدد. تختارين البنود والكميات فقط، ثم «احتساب»، ثم «طباعة / حفظ PDF» و«إرسال للعميل».
>
> **ما تتحقق منه المراجِعة:**
>
> 1. reem ← ملف عميل ← «عرض سعر»: العميل محدد مسبقاً، والبنود تُختار من قائمة الأسعار؛ لا توجد خانة لكتابة بند أو سعر.
> 2. أضيفي «كرتون» ×10 ثم «احتساب»: الإجمالي والضريبة يظهران قبل الحفظ.
> 3. أضيفي خصماً: يظهر «الاعتماد المطلوب» كما في «عروض الأسعار» اليوم، ولا يُرسل العرض قبل الاعتماد.
> 4. «طباعة / حفظ PDF»: يظهر للعميل السعر الصافي النهائي فقط، بلا خصم داخلي ولا سعر سابق.
> 5. العرض نفسه يظهر برقمه في تبويب «العقود والمستندات» وفي «عروض الأسعار»: سجل واحد، لا نسختان.

> **S6 — «طلب فوترة» من ملف العميل، ثم الفاتورة بعد صدورها** · `/sales/customers/:id`, Finance's invoice page · slices R3 (the request) and R6 (print, download, send) · open: Q14, Q15, Q17, Q18
>
> **قبل:** «طلب فوترة» موجود في صفحة أمر البيع وصفحة العقد فقط. الفاتورة تصدرها المالية. المبيعات تفتح الفاتورة الصادرة وتطبع «نسخة داخلية»، ولا تستطيع إرسالها للعميل.
>
> **بعد:** «طلب فوترة» بضغطة من ملف العميل، وتظهر قائمة الأسعار إن لم يكن هناك أمر جاهز. الإصدار يبقى للمالية. بعد الإصدار يظهر لصاحب العميل ولمدير المبيعات: «طباعة»، «تنزيل PDF»، «إرسال للعميل».
>
> **ما تتحقق منه المراجِعة:**
>
> 1. reem ← ملف عميل له أمر بيع معتمد ← «طلب فوترة»: تظهر رسالة التأكيد، وبحساب shahad (المالية) يظهر الأمر في «جاهز للفوترة» مع إشعار «طلب فوترة من المبيعات».
> 2. في شاشات المبيعات لا يوجد زر «إصدار فاتورة» ولا خانة لكتابة مبلغ الفاتورة.
> 3. بعد أن تصدر shahad الفاتورة وترفق ملفها: تفتحها reem من ملف العميل فتجد «طباعة» و«تنزيل PDF» و«إرسال للعميل».
> 4. reem ← «إرسال للعميل»: يُسجَّل الإرسال بتاريخه وعنوانه في سجل الفاتورة، وتراه shahad في الصفحة نفسها.
> 5. majed (ليس صاحب العميل) لا يفتح الفاتورة ولا يرسلها.

### 3.6 N4 — the items that are fine

All thirteen are marked **exists** and nothing in this plan changes them: «قائمة الأسعار», «الفواتير والتحصيل», «مؤشرات الأداء», «المستهدفات», «الإجراءات والتعليمات» (the reviewer's «الاجراءات»), «التقارير», «الوارد من خدمة العملاء», «الأرشيف الإلكتروني» (her «الأرشيف»), «دليل الموظفين», «سجل الحضور», «أرصدة الإجازات», «التوظيف».

The thirteenth, «مصفوفة العقود», is not a menu label. The plan reads it as «مصفوفة الخصومات والاعتمادات» together with «العقود الدورية»; both exist and both stay (Q21).

The entries the notes do not mention — «الطلبات البيعية», «عروض الأسعار», «المهام والزيارات», «الطلبات المالية», «كشوف الفواتير المجمعة» — also stay as they are. What this plan adds touches three of the fine items without changing what the reviewer approved: «التقارير» gains one report (§3.4), «مؤشرات الأداء» may gain the period choice (Q6), and an issued invoice in «الفواتير والتحصيل» gains the three actions of §3.5.

### 3.7 N5 — «طلب شراء» becomes «طلب تعاون مع موردين» (screen S7)

**Today.** Two doors lead from Sales to Procurement:

- **The Sales request's own Procurement stage** (SAL §6.1 stage two): on a sales request, «رفع طلب إلى المشتريات» moves the same record to Procurement, which opens one file for it (DECISIONS §31 Q1). This is already tied to a Sales service.
- **The stand-alone purchase request** `/purchase-requests` (PRC §2): any department manager, or a delegate preparing a draft, raises a `PRQ-…` request with one of the six PRC §2 types (أجهزة / أدوات / مواد تشغيلية / خدمات / صيانة / أخرى, the setting `procurement.requestTypes`). It has no link to a Sales service and no rule per department.

| Piece | Mark | Today | Change |
|---|---|---|---|
| The label, for Sales | change | «طلبات الشراء» | «طلب تعاون مع موردين» for the Sales department's manager and delegates |
| The form, for Sales | change | The six types, no service | A required «الخدمة البيعية» (one of the seven of SAL §5), an optional link to the sales request it serves, and only the types the owner allows Sales (Q23: «خدمات» only, «مؤقت حتى اعتماد المالك») |
| The rule | new | none | A setting per department listing the types it may request; **empty means all six, as today**, so no other department changes |
| The record and the route | exists | `PRQ-…`, Procurement's stages, quotes, comparison, Finance, receipt | Unchanged (PRC §2–§6) |

The reading of «طلب للتعاون مع موردين فقط» — Sales asks Procurement to bring in a supplier for a service Sales sells, and no longer asks for general purchases through this door — is Q22. How Sales then asks for an ordinary purchase was Q23; with the owner's answer («خدمات» only) it is the open Q44. The module is Procurement's: the slice is built in `erp-1-procurement` (§8, R7).

> **S7 — «طلب تعاون مع موردين»** · `/purchase-requests` as the Sales manager sees it · slices R7 (the form and the rule) and R8 (the menu label) · open: Q22–Q24
>
> **قبل:** مدير المبيعات يرى «طلبات الشراء»، والنموذج فيه الأنواع الستة لكل الأقسام، ولا يسأل عن الخدمة البيعية.
>
> **بعد:** الاسم لمدير المبيعات «طلب تعاون مع موردين». النموذج يطلب «الخدمة البيعية» ويعرض الأنواع المسموحة للمبيعات فقط. رقم الطلب ومساره في المشتريات والمالية كما هما.
>
> **ما تتحقق منه المراجِعة:**
>
> 1. sultan: البند في القائمة اسمه «طلب تعاون مع موردين».
> 2. طلب جديد: لا يُرسل دون اختيار «الخدمة البيعية»، ولا تظهر الأنواع غير المسموحة للمبيعات.
> 3. بعد الإرسال: بحساب nasser (المشتريات) يظهر الطلب في وارد المشتريات بالرقم نفسه ومعه اسم الخدمة.
> 4. بحساب khalid (مدير التشغيل): ما زال البند «طلبات الشراء» بالأنواع الستة.
> 5. بحساب reem (ليست مديرة ولا مفوّضة): لا يظهر البند.

### 3.8 N6, N7, N8 — the menu: Governance and BD, «المفوضون», «الهيكل» (screen S8)

**N6 — Governance and BD.** DECISIONS §40 Q27 already decides this for every department, and EP1 builds it: Governance's tasks reach «مهامي» through their work source (DECISIONS §34 Q9; `gov_tasks` and `gov_actions` are registered in `modules/governance/index.ts`), Governance's and BD's notices to me show in the home page's «الإشعارات» as «إشعارات رسمية» with their read state, and the groups' own entries stay for the groups' members. BD's tasks are platform tasks and are in «مهامي» already (DECISIONS §35). **This plan adds nothing to build for those three entries.** Two points are open, both in Q25: that «التطوير» in the note means «تطوير الأعمال»; and the entry «الملاحظات الرقابية» (`/governance/notes`), which today shows to every employee and which Q27 does not name.

**N7 — «المفوضون».** The entry is «الموظفون المفوضون» (`/financial-requests/delegates`), in the Finance group, shown to a department manager. It is where a department manager names the «الموظف المفوض» of FIN §12 — the employee who prepares drafts, uploads documents and answers completion requests while only the manager sends (DECISIONS §29 Q5); the same delegates prepare purchase-request drafts (DECISIONS §31 Q2). The plan recommends taking the entry out of the menu and keeping the role where the spec needs it: the page stays, reached from a link inside «الطلبات المالية». What «عن طريق الايميل» means is not clear and is asked, not guessed (Q26).

**N8 — «الهيكل».** The entry is «الهيكل التنظيمي» (`/hr/org-chart`, `GET /hr/org-chart`), shown to HR, department managers and the executive. The plan recommends hiding the entry and keeping the data: departments, units, positions and the `directManager` field are what approvals, «لوحة تحكم الفريق», the team scope of every permission and the reports to the direct manager run on (HR §3.1; golden rule 2). Removing the data would break them. For whom the entry is hidden is Q27.

| Menu entry | Mark | After | Built by |
|---|---|---|---|
| «مهامي من الحوكمة», «إشعاراتي من الحوكمة», «إشعاراتي من تطوير الأعمال» | change | As DECISIONS §40 Q27: tasks in «مهامي», notices in «الإشعارات»; the entries only for the groups' members | EP1 (`hr-ep1`), not this plan |
| «الملاحظات الرقابية» for someone outside Governance | remove from the menu (Q25) | A note addressed to my department reaches its manager as a notification, and its corrective actions are in «مهامي» already. The page stays reachable by the notification's link | R8 |
| «الموظفون المفوضون» | remove from the menu (Q26) | A link «المفوضون عن القسم» inside «الطلبات المالية»; the delegates already named stay | R6 (the link), R8 (the menu) |
| «الهيكل التنظيمي» | remove from the menu (Q27) | Hidden for the people Q27 names; the route, the API and every org record stay | R8 |

To verify in R8, not assumed here: that a Governance note addressed to a department does notify that department's manager. If it does not, the notification is added in Governance's module, on a Governance branch.

> **S8 — القائمة الجانبية لمدير المبيعات** · the menu · slice R8, after EP1 · open: Q25–Q27
>
> **قبل:** يرى مدير المبيعات في قائمته: «الموظفون المفوضون»، «الهيكل التنظيمي»، «الملاحظات الرقابية»، «مهامي من الحوكمة»، «إشعاراتي من الحوكمة»، «إشعاراتي من تطوير الأعمال».
>
> **بعد:** لا يظهر أي من هذه البنود في قائمته. مهام الحوكمة وتطوير الأعمال في «مهامي»، وإشعاراتهما في «الإشعارات» باسم «إشعارات رسمية». التفويض من داخل «الطلبات المالية». بيانات الهيكل باقية ولا تُحذف.
>
> **ما تتحقق منه المراجِعة:**
>
> 1. sultan: البنود الستة غير موجودة في القائمة.
> 2. bassam (الحوكمة) يسند مهمة إلى قسم المبيعات: يجدها sultan في «مهامي» ويصله إشعار، دون صفحة باسم الحوكمة في قائمته.
> 3. nawaf (تطوير الأعمال) يرسل إشعاراً إلى المبيعات: يظهر لـsultan في «الإشعارات» باسم «إشعار رسمي»، ويصير مقروءاً بعد فتحه.
> 4. sultan ← «لوحة تحكم الفريق»: reem و majed ما زالا في فريقه، وطلب إجازة ترفعه reem يصل إليه للموافقة.
> 5. sultan ← «الطلبات المالية» ← «المفوضون عن القسم»: المفوّض المسجَّل سابقاً ما زال موجوداً.

### 3.9 N9 — container sale to Operations (screen S9)

**What the note asks.** Once the service is chosen, the customer followed up and the containers bought: Operations is notified, receives the request, and contacts the customer to set the visit time. Fixed: Sales sets the number of visits; Operations schedules them.

**Today's flow of «بيع حاويات»** (`CONTAINER_SALE` in `modules/sales/workflows.ts`; the states are on the sales request, DECISIONS §28 Q1):

```text
المبيعات:   جديد ← إعداد عرض السعر ← عرض سعر مرسل ← (قيد التفاوض) ← تمت موافقة العميل
المشتريات:  «رفع طلب إلى المشتريات» ← لدى المشتريات ← بانتظار اعتماد المالية ← بدأ التنفيذ ← قيد المعالجة ← تم الإنجاز
التشغيل:    «إحالة إلى التشغيل» (زر يدوي) ← جديد ← قيد المراجعة ← «جدولة الزيارة» (موعد واحد) ← قيد التنفيذ ← مكتمل
المبيعات:   الإغلاق (تم بنجاح / غير مكتمل / معلق / ملغي)
```

| The note | Today | Mark | What is missing |
|---|---|---|---|
| Operations is notified | Yes, once the request is handed over: the notification `sales.request.to_operations` to the Operations desk and the outbox event `sales.request.sent_to_operations` (`notifyAfterTransition` in `requests.service.ts`). On «تم بنجاح» a second notice goes to Operations (SAL §6.2) | exists | — |
| …after the service, the follow-up and the purchase | The hand-over is a **button**, «إحالة إلى التشغيل», pressed by the request's owner, the Sales manager or Procurement, from «تم الإنجاز» or from «تمت موافقة العميل». Nothing moves or reminds by itself | change | (1) An automatic hand-over at the agreed moment (Q28) |
| Operations receives the request | Yes: it appears in Operations' intake over the source record (`/ops/requests`, `salesOpsPort`), with no second number | exists | — |
| …and contacts the customer | Operations' row is built by `modules/sales/opsPort.ts`: the customer's name and file, and a contact only from `details.contactPersonName`, `contactPhone` or `mobile`. **The container-sale form has none of these fields**, so Operations gets no name and no number to call. No step records that the customer was contacted | new | (2) The contact on the request; (3) a logged «تم التواصل مع العميل» step |
| …to set the visit time | «جدولة الزيارة» needs one date, `scheduledVisitAt`; Operations has 3 business days to reach «مجدول» (SAL §6.1; DECISIONS §28 Q10, provisional) | exists | — |
| Sales sets the number of visits | `containerSaleDetailsSchema` (region, type, size, count, colour, dimensions, request date, agreed price, notes) has **no visit count**. The only «عدد الزيارات» is on the cleaning contract, and the facts the port shows Operations do not include it | new | (4) The field on the request; (5) the count shown to Operations |
| Operations schedules them | A request can hold several visits, and the last one completes the Operations stage. Nothing compares the visits scheduled with a number Sales set | new | (6) "Scheduled 2 of 4" on both sides, and the stage complete only when the count is met or Operations gives a reason |
| Contracts | For a periodic contract it is **Sales** that enters the dates today (`salesContracts.schedule[]`); Operations opens a visit against a planned date, and a finished visit marks it «تم» (DECISIONS §28 Q13; SAL §7.4) | conflict C6 | (7) Whether contracts follow the same rule — Q31 |

**What the plan recommends.**

- **On the sales request (Sales, R4):** two additions to the container-sale form — «عدد الزيارات» and «جهة الاتصال في الموقع», chosen from the customer's contacts in the customer file (SAL §4.1; no second copy of a phone number). The port passes both to Operations. The hand-over to Operations happens by itself at the moment Q28 settles; the button stays for a re-send after a rejection.
- **In Operations (Operations, R5):** the request shows the contact and the count; a logged entry «تم التواصل مع العميل» (who, when, the outcome) before or with the first date; visits are scheduled up to the count, and both departments see «جُدول 1 من 4». Operations cannot change the count; Sales cannot change a visit's date. A change to the count after the hand-over goes back through the existing "change after the record left Sales" transition, with its reason.
- **No new state and no second record.** The request keeps its number, its states and its log (golden rule 6; DECISIONS §28 Q1).

> **S9 — طلب «بيع حاويات» وإحالته إلى التشغيل** · `/sales/requests/new/containerSale`, `/sales/requests/:id`, and in Operations `/ops/requests`, `/ops/requests/:type/:id` · slices R4 (Sales' side) and R5 (Operations' side) · open: Q28–Q32
>
> **قبل:** نموذج «بيع حاويات» ليس فيه «عدد الزيارات» ولا جهة اتصال. الإحالة إلى التشغيل بزر يدوي. يصل التشغيل إشعار ويجدول موعداً واحداً، ولا يرى رقماً يتواصل به ولا عدد الزيارات، ولا يسجل أنه تواصل مع العميل.
>
> **بعد:** المبيعات تحدد «عدد الزيارات» و«جهة الاتصال في الموقع». عند اكتمال الشرط يُحال الطلب إلى التشغيل تلقائياً مع إشعار. التشغيل يرى العميل ورقم التواصل وعدد الزيارات، يسجل «تم التواصل مع العميل»، ثم يجدول الزيارات حتى العدد المحدد. الطرفان يريان «جُدول 1 من 4».
>
> **ما تتحقق منه المراجِعة:**
>
> 1. reem ← «الخدمات» ← «بيع حاويات»: الخانتان «عدد الزيارات» و«جهة الاتصال في الموقع» موجودتان وتُحفظان مع الطلب.
> 2. بعد اكتمال الشرط المتفق عليه: ينتقل الطلب إلى التشغيل دون ضغط زر، ويصل khalid (مدير التشغيل) إشعار بالطلب.
> 3. khalid يفتح الطلب من وارد التشغيل: يظهر اسم العميل ورقم التواصل وعدد الزيارات.
> 4. fahad يسجل «تم التواصل مع العميل» ثم يجدول الزيارة الأولى: يصل reem إشعار بالموعد، وصفحة الطلب في المبيعات تعرض «جُدول 1 من 4».
> 5. بحساب fahad لا يمكن تعديل عدد الزيارات، وبحساب reem لا يمكن تعديل موعد زيارة.

### 3.10 P1 — the representative sees his own data; a repeated customer names the employee (screen S10)

**Reading of «البيانات التي أدخلها».** The system's rule is the responsible employee — «الموظف المسؤول», `ownerUserId` — and not the person who typed the record: SAL §15 gives the representative «متابعة العملاء المسندين إليه», and SAL §8.1 lets the manager distribute and move customers. The two rules differ in two cases: a customer the manager registered and gave to the representative (he sees it though he did not enter it), and a customer he entered that the manager moved to a colleague (he no longer sees it). The plan keeps the responsible-employee rule and asks (Q33).

**The scope today.** §2.2: enforced on the server on every Sales list, file and counter that was read. One gap was found, the Customer Service queue (§3.14).

**The duplicate today** (`checkDuplicate` and `createCustomer` in `modules/crm/service.ts`; DECISIONS §20 «Duplicates»). The check runs while the user types and again on save, on the normalised Arabic name, the normalised phone, and the party's CR, unified and VAT numbers — the one party master of FIN §8. The same official number always blocks. The same name or phone blocks a representative with one sentence only, «هذه الجهة مسجلة لدى موظف آخر — راجع مدير القسم», and the code says why: a representative never learns who holds the other file. A match among his own customers shows its file number. A manager sees the match and may confirm a genuinely different organisation.

| Piece | Mark | Today | Change |
|---|---|---|---|
| The scope | exists | Enforced on the server (§2.2) | One test that proves it everywhere (below) |
| The sentence of a duplicate | change | No name | The responsible employee's name, and nothing else of that file (C12, Q34) |
| The block on the same official number; the manager's view | exists | DECISIONS §20 | unchanged |

**The sentence.** «هذه الجهة مسجّلة لدى الموظف (الاسم) — راجع مدير القسم». The answer carries the employee's display name only: no file number, no phone, no status, no contact, no link, and not which field matched. When the matching file has no Sales employee responsible for it — a file Customer Service opened, for example — the sentence stays today's (Q34).

**The proof on the server (R10).** One API test walks, as representative A against representative B's records: every list (customers, leads, opportunities, requests, quotes, contracts, invoices, tasks, discussions); every file by its id; every search box with the name of B's customer; every home and dashboard link with `ownerUserId=B` put in by hand; the KPI and target endpoints with `userId=B`; the reports and the export builder. Expected each time: an empty list, "not found", A's own numbers, or 403 — never B's data. The same walk as the manager expects the department's data.

> **S10 — «العملاء» للمندوب: النطاق ورسالة التكرار** · `/sales/customers`, the dialog «عميل جديد / فرصة بيعية جديدة» · slice R10 · open: Q33, Q34
>
> **قبل:** المندوب يرى العملاء الذين هو الموظف المسؤول عنهم فقط. وإذا أدخل جهة مسجلة لدى زميله تظهر: «هذه الجهة مسجلة لدى موظف آخر — راجع مدير القسم»، بلا اسم.
>
> **بعد:** النطاق كما هو، ومثبت باختبار على الخادم لكل قائمة وبحث وبطاقة. رسالة التكرار تذكر اسم الموظف فقط: «هذه الجهة مسجّلة لدى الموظف (الاسم) — راجع مدير القسم»، بلا رقم الملف ولا أي بيانات أخرى.
>
> **ما تتحقق منه المراجِعة:**
>
> 1. reem ← «العملاء»: لا يظهر أي عميل مسؤوله majed، والبحث باسم أحد عملائه لا يعطي نتيجة.
> 2. reem ← «عميل جديد / فرصة بيعية جديدة» ← اكتبي «مصنع الشرق للحديد» (مسجل لدى موظف آخر في العينات): تظهر الرسالة وفيها اسم الموظف، ولا يظهر رقم الملف ولا الهاتف ولا الحالة، ولا يُحفظ ملف جديد.
> 3. اكتبي «شركة الخليج» (من عملاء reem): يظهر التحذير ومعه رقم ملفها هي، كما اليوم.
> 4. انسخي رابط ملف عميل من حساب majed وافتحيه بحساب reem: «غير موجود».
> 5. بحساب sultan: يرى الملفين، وعند التكرار يرى الملف المطابق كما اليوم.

### 3.11 P2 — no total revenue and no expenses for the representative (screen S11)

**Where a revenue or an expense figure can reach a representative today.**

| Place | What he gets today | Mark |
|---|---|---|
| The dashboard's block «الإيرادات والمصروفات والميزانية» | The page draws it for every caller. For a representative the server sends his own sales under the label «إيرادات القسم», and nothing for «المبالغ المصروفة» — the department's spending is already withheld from him in `salesDashboard` | remove for the representative, on the screen and in the API's answer |
| The card «إجمالي الإيرادات» on the dashboard, and the same cell on the «مؤشرات الأداء» board | His own invoiced sales (the figure is computed with him as owner), under a label that says "total" | change: the label |
| «مؤشرات الأداء»: the revenue KPI against his target | His own | exists |
| «الفواتير والتحصيل», and the collection cards on his dashboard | The invoices of his own customers and their amounts | exists (P5 ✓) |
| The customer file's link to Finance's statement | Expected: his own customer's statement, by the invoice scope. Not read line by line | to prove (the test of §3.10) |
| «التقارير», the export builder, Finance's revenue reports | Refused on the server: he holds none of the three grants | exists |
| The department's spending, budgets, the performance report of §3.4 | Not served to him | exists |

So the department's totals and its spending are **not** sent to a representative today. What the reviewer saw is a block and two labels that read as if they were. The plan fixes both sides:

1. **The API** stops sending the `budget` object to a caller whose scope is own, and the page draws the block only when it is there. Nothing depends on the screen hiding it.
2. **The labels.** For a representative no number is labelled «إجمالي» or «القسم». His own invoiced sales appear once, as «المبيعات المحققة», beside his target (Q35).
3. **The test.** As a representative, no answer of `/sales/home`, `/sales/dashboard`, `/sales/kpi` or `/sales/targets` holds a department total or a spending figure; the reports and the export builder answer 403.

The manager's dashboard keeps the block, read-only from Finance (SAL §8.3, §15 «الاطلاع على الإيرادات والتقارير»).

> **S11 — «لوحة تحكم المبيعات» كما يراها المندوب** · `/sales/dashboard` · slice R10 · open: Q35
>
> **قبل:** اللوحة للمندوب بأرقامه هو، لكن فيها بطاقة باسم «إجمالي الإيرادات»، وقسم «الإيرادات والمصروفات والميزانية» وفيه «إيرادات القسم» و«المبالغ المصروفة».
>
> **بعد:** لا يظهر للمندوب قسم «الإيرادات والمصروفات والميزانية»، ولا يرسله الخادم إليه. لا تظهر له عبارة «إجمالي الإيرادات» ولا «إيرادات القسم»: مبيعاته هو تظهر مرة واحدة باسم «المبيعات المحققة» مقابل مستهدفه.
>
> **ما تتحقق منه المراجِعة:**
>
> 1. reem ← «لوحة تحكم المبيعات»: لا يوجد قسم «الإيرادات والمصروفات والميزانية»، ولا كلمة «المصروفة» في الصفحة.
> 2. لا توجد بطاقة باسم «إجمالي الإيرادات» أو «إيرادات القسم».
> 3. اضغطي رقم «المبيعات المحققة»: تفتح فواتير عملائها هي فقط، ومجموعها قبل الضريبة يساوي الرقم.
> 4. reem لا يظهر لها «التقارير» في القائمة، وفتح رابطه مباشرةً يُرفض.
> 5. بحساب sultan: اللوحة كاملة، وفيها القسم المالي للقراءة فقط.

### 3.12 P3 — «مؤشرات الموظف» merged into «مؤشرات الأداء» (screen S12)

**Reading.** No entry is called «مؤشرات الموظف» or «مؤشراتي». A representative meets the same figures of his own in three places:

| Place | What it shows him |
|---|---|
| «لوحة تحكم المبيعات», the group «مؤشرات الموظفين» | One row — himself: the monthly target, the achieved sales, % achieved, open tasks, scheduled visits and meetings |
| «مؤشرات الأداء» | The five KPIs of SAL §11 with their targets, and a board with «المستهدف الشهري», «نسبة الإنجاز», «المتبقي لتحقيق المستهدف» |
| «المستهدفات» | His target cells, each with the achieved amount and % |

The plan reads «مؤشرات الموظف» as the first of these (Q36). The portal's «أدائي وتدريبي» is HR's appraisal page — a different thing, not touched.

| Piece | Mark | Change |
|---|---|---|
| The group «مؤشرات الموظفين» on a representative's dashboard | remove for the representative | Not drawn, and not sent, for a caller whose scope is own. The manager keeps it: for him it compares the team (SAL §13) |
| «مؤشرات الأداء» for the representative | change | Gains the two numbers only the removed row had — «المهام المفتوحة» and «الزيارات والاجتماعات المجدولة» — so nothing is lost. It stays his own figures only: the server forces the employee to the caller |
| His target against his actual | exists | Stays inside «مؤشرات الأداء» (SAL §15 «متابعة المهام والمستهدفات الخاصة به»): the target, the achieved sales, %, the remainder, and the date and reason of the target's last change |
| «المستهدفات» | remove from his menu | §3.15 |

Whether the representative's two pages should become one is Q37.

> **S12 — «مؤشرات الأداء» للمندوب** · `/sales/kpi` · slice R10 · open: Q36, Q37
>
> **قبل:** أرقام المندوب نفسها في ثلاثة أماكن: سطره في «مؤشرات الموظفين» داخل «لوحة تحكم المبيعات»، وصفحة «مؤشرات الأداء»، وصفحة «المستهدفات».
>
> **بعد:** مكان واحد هو «مؤشرات الأداء»: المؤشرات الخمسة، ومستهدفه الشهري والمحقق ونسبة الإنجاز والمتبقي، ومعها «المهام المفتوحة» و«الزيارات والاجتماعات المجدولة». لا توجد قائمة لاختيار موظف آخر.
>
> **ما تتحقق منه المراجِعة:**
>
> 1. reem ← «مؤشرات الأداء»: يظهر مستهدفها الشهري والمحقق ونسبة الإنجاز والمتبقي، ورقما «المهام المفتوحة» و«الزيارات والاجتماعات المجدولة».
> 2. لا توجد قائمة لاختيار موظف، ولا يظهر أي رقم للقسم أو لـmajed.
> 3. reem ← «لوحة تحكم المبيعات»: لا توجد مجموعة «مؤشرات الموظفين».
> 4. شهر ليس لها فيه مستهدف: يظهر «—»، لا صفر.
> 5. sultan يعدّل مستهدف reem ويكتب السبب: يصلها إشعار، والضغط عليه يفتح «مؤشرات الأداء» وفيها المستهدف الجديد وتاريخ تعديله وسببه.

### 3.13 P4 — filtering the customers by opportunities, leads and status (screen S13)

**Today** (`CustomersPage.tsx`, `listCustomersQuerySchema`). The list filters by «حالة العميل» (the five of SAL §4.2: عميل نشط / عميل محتمل / عميل غير مهتم / عميل متعاون / عميل متوقف عن التعامل), by source, by classification, by tag, by follow-up due, and by «محالون من خدمة العملاء»; the manager also filters by employee. It has no filter that reads the customer's opportunities.

| Filter | Mark | Today | Change |
|---|---|---|---|
| «حالة العميل» | exists | A select with the five statuses | none |
| «الفرص البيعية» | new | none | «له فرصة مفتوحة», and the opportunity's stage (the eight of SAL §4.2), read from the opportunities themselves |
| «العملاء المحتملون» | Q38 | «محالون من خدمة العملاء» shows the customers that came from a Customer Service lead | Kept and named so it reads as the leads filter; what else the reviewer means is Q38 |
| «متبقي التفاصيل الداخلية» | exists | The other columns, filters and the file's tabs | Unchanged: nothing is removed from the list or the file |

The filters combine, run on the server inside the caller's scope, and are the same control for the representative and the manager — the scope is what differs.

> **S13 — قائمة «العملاء»: الفرز** · `/sales/customers` · slice R10 · open: Q38
>
> **قبل:** التصفية بحالة العميل والمصدر والتصنيف والوسم والمتابعة المستحقة و«محالون من خدمة العملاء». لا توجد تصفية بالفرص البيعية.
>
> **بعد:** ثلاث تصفيات متجاورة: «الفرص البيعية» (له فرصة مفتوحة، ومرحلة الفرصة)، «العملاء المحتملون»، «حالة العميل». بقية الأعمدة والتفاصيل كما هي.
>
> **ما تتحقق منه المراجِعة:**
>
> 1. reem ← «العملاء» ← «له فرصة مفتوحة»: القائمة هي عملاء الفرص المفتوحة الظاهرة لها في «الفرص البيعية»، والعدد واحد.
> 2. «حالة العميل» ← «عميل محتمل»: الحالات الخمس كما هي، والعدد يطابق.
> 3. اجمعي تصفيتين (فرصة مفتوحة + عميل نشط): النتيجة تحقق الشرطين معاً.
> 4. الأعمدة والتبويبات التي كانت في القائمة والملف قبل التغيير ما زالت كلها.
> 5. كل النتائج من عملاء reem فقط؛ وبحساب sultan التصفيات نفسها على عملاء القسم.

### 3.14 P6 — what comes from Customer Service: Customer Service → the Sales manager → the representative (screen S14)

Two different records come from Customer Service to Sales, and today they follow two different routes.

**A lead** (CS §6.8; SAL §3; DECISIONS §20 Q13 and «Leads»). **Today's route is the note's route**, and nothing changes: Customer Service registers the lead → the Sales managers are notified → the manager assigns it (the lead becomes «محال للقسم المختص» and the representative is notified) → the representative registers or converts it within 24 clock hours of the referral (`crm.leadRegistrationHours`); at the breach the lead is flagged once and the representative and the managers are told. A representative sees only the leads assigned to him; the unassigned ones are the manager's.

**A transferred request `TRF-…`** (CS §6.7; DECISIONS §27 «Who does what on a transfer»). **Today's route is not the note's**: every member of the Sales department sees the department's whole queue in «الوارد من خدمة العملاء» — the transfer's number, the customer's name and file number, the topic and the description — and a member may take a transfer nobody holds; the manager may also assign.

| Step | A lead, today | A transfer, today | After, for both |
|---|---|---|---|
| 1. Customer Service | registers the lead | transfers the request | unchanged |
| 2. The Sales manager | is notified and assigns | may assign; but any member may take it first | is notified, and **he** directs it to a representative |
| 3. The representative | sees it once assigned; 24 hours | sees the whole queue; may take an unassigned one | sees only what is assigned to him; cannot take |
| The result back to Customer Service | the outcome on the lead | «تسجيل نتيجة المعالجة»; only Customer Service closes | unchanged |

**What changes from today — three things, all on the transfer:**

1. In Sales, a member who is not the manager sees in «الوارد من خدمة العملاء» only the transfers assigned to him. This also closes the gap of §2.2.
2. In Sales, a member cannot take an unassigned transfer; the manager assigns.
3. The notice «طلب جديد محال من خدمة العملاء» goes today to every member and manager of the receiving department (`departmentPeople` in `createTransfer`), and its text carries the transfer's number, the topic, the importance and the customer's name. In Sales it goes to the manager only; the representative is told when the transfer is assigned to him («أُسند إليك طلب محال من خدمة العملاء», which exists). The same holds for the later notices of a transfer nobody holds yet.

**Nothing changes** for leads, for the 24-hour rule (it keeps running from the referral — Q41), for what Customer Service sees and closes, or for the other receiving departments.

The rules of the receiving queue belong to Customer Service's module (DECISIONS §27), so the slice is built in `erp-1-cs` (§8, R11): a setting names the receiving departments whose manager routes — Sales now, the others when the owner says (Q40).

> **S14 — «الوارد من خدمة العملاء» و«العملاء المحتملون» للمندوب** · `/incoming/cs`, `/sales/leads` · slice R11 · open: Q39–Q41
>
> **قبل:** العميل المحتمل يصل مدير المبيعات فيسنده، ولا يراه المندوب قبل الإسناد. أما الطلب المحال من خدمة العملاء فيراه كل موظفي المبيعات باسم العميل، ويستطيع أي منهم استلامه بنفسه.
>
> **بعد:** المسار واحد للاثنين: خدمة العملاء ← مدير المبيعات يوجّه الطلب ← المندوب. المندوب يرى في «الوارد من خدمة العملاء» ما أُسند إليه فقط، ولا يوجد له «استلام».
>
> **ما تتحقق منه المراجِعة:**
>
> 1. arwa (خدمة العملاء) تحيل طلباً إلى المبيعات: يظهر لـsultan في «الوارد من خدمة العملاء» مع إشعار، ولا يظهر بحساب reem ولا majed ولا يصلهما إشعار به.
> 2. sultan يسنده إلى reem: يصلها إشعار ويظهر في قائمتها، وما زال لا يظهر لـmajed.
> 3. بحساب reem لا يوجد زر «استلام الطلب»، وفتح رابط طلب غير مسند إليها يعطي «غير موجود».
> 4. arwa تسجل عميلاً محتملاً للمبيعات: يصل sultan «وصول عميل جديد من خدمة العملاء»، فيسنده إلى reem، فيظهر لها في «العملاء المحتملون» ← «المسندون إليّ» مع مهلة التسجيل.
> 5. بحساب khalid (التشغيل): «الوارد من خدمة العملاء» كما هو اليوم.

### 3.15 P7 — the representative's menu (screen S15)

The five marks, as the plan reads them (Q42):

| The reviewer's word | The entry | Mark | After | Built by |
|---|---|---|---|---|
| «الرقابة» | «الملاحظات الرقابية» `/governance/notes` | remove from the menu | As §3.8: hidden outside Governance (Q25) | R8 |
| «الحوكمة» | «مهامي من الحوكمة» `/governance/my-tasks` | remove from the menu | Governance's tasks are in «مهامي» (DECISIONS §40 Q27) | EP1 |
| «إشعار الحوكمة» | «إشعاراتي من الحوكمة» `/governance/my-notices` | remove from the menu | In «الإشعارات» as «إشعارات رسمية» (DECISIONS §40 Q27) | EP1 |
| «تطوير الأعمال» | «إشعاراتي من تطوير الأعمال» `/bd/my-notices` | remove from the menu | The same (DECISIONS §40 Q27) | EP1 |
| «المستهدفات» | «المستهدفات» `/sales/targets` | remove from the representative's menu | His own target stays visible inside «مؤشرات الأداء» (§3.12) | R8 (the menu), R10 (the target inside «مؤشرات الأداء») |

**Does the representative still see his own target?** Yes: inside «مؤشرات الأداء», with the achieved sales, %, the remainder, and the date and reason of the last change. The entry leaves his menu; his right does not (SAL §15). The address `/sales/targets` keeps answering him with his own targets and sends him to «مؤشرات الأداء» for the same month, so the notifications already stored keep working; new notices of a changed target link to «مؤشرات الأداء». The manager keeps «المستهدفات» as it is.

> **S15 — القائمة الجانبية للمندوب** · the menu · slice R8, after EP1 · open: Q42, Q43
>
> **قبل:** يرى المندوب في قائمته: «الملاحظات الرقابية»، «مهامي من الحوكمة»، «إشعاراتي من الحوكمة»، «إشعاراتي من تطوير الأعمال»، «المستهدفات».
>
> **بعد:** لا يظهر أي من الخمسة. مستهدفه داخل «مؤشرات الأداء». مهام الحوكمة وتطوير الأعمال في «مهامي»، وإشعاراتهما في «الإشعارات».
>
> **ما تتحقق منه المراجِعة:**
>
> 1. reem: البنود الخمسة غير موجودة في القائمة.
> 2. reem ← «مؤشرات الأداء»: مستهدفها الشهري ونسبة إنجازها ظاهران.
> 3. فتح العنوان القديم لصفحة «المستهدفات» بحساب reem ينقلها إلى «مؤشرات الأداء» للشهر نفسه، لا إلى صفحة خطأ.
> 4. bassam (الحوكمة) يسند مهمة إلى reem: تجدها في «مهامي» مع إشعار.
> 5. بحساب sultan: «المستهدفات» ما زالت في قائمته ويعدّلها.

## 4. Conflicts with SPECS and DECISIONS, and a recommendation for each

| # | The note | What it meets | Recommendation |
|---|---|---|---|
| C1 | N3: issue an invoice from the customer page, print it, download it, email it, the previous program's way | **FIN §7** and **SAL §7.3**: the invoice is issued from the approved order or contract, by Finance, after the approvals. **Golden rule 5**: financial figures outside Finance are read-only. **Golden rule 6**: a financial request keeps its identity and Finance never re-creates it. **Golden rule 8**: no hand-rolled e-invoice. **DECISIONS §30 Q1**: the accounting program, already linked to Fatoora, is the issuer of tax invoices; this system prepares, Finance issues there and records the number and the PDF here. **§30 Q10**: the customer receives the program's PDF; this system's print is an internal copy. **§30 Q11** and **§20 Q5**: sending is a draft until the mail integration | Sales does not issue. Sales gets, on the customer file: (a) a quick quote from the price list, with no typed lines, that Sales prints, saves as PDF and emails; (b) a one-press «طلب فوترة» to Finance; (c) once Finance has issued the invoice, print, download of the program's PDF and send to the customer, logged on the invoice. The owner sends a screenshot of the previous program's invoice screen so the order of the fields is the one the staff know (Q14–Q20). An invoice issued by Sales in this system would be a second, non-compliant invoice beside the program's |
| C2 | N7: there are no «المفوضون»; it is done by email | **FIN §12** names «الموظف المفوض» who uploads documents and answers completion requests. **DECISIONS §29 Q5**: the department manager names delegates, who prepare and only the manager sends. **§31 Q2**: the same delegates prepare purchase-request drafts | Remove the entry from the department manager's menu and keep the role where the spec needs it: the page stays, behind a link inside «الطلبات المالية»; the delegates already named keep working. What «عن طريق الايميل» means is asked (Q26); if the owner wants delegates named by Finance after an email, that changes §29 Q5 and is decided there |
| C3 | N8: remove «الهيكل»; it stays on the official website | **HR §3.1**: the system creates and manages the organisational structure and links employees to departments, branches and their direct manager. **HR §9 item 2** lists «واجهة الهيكل التنظيمي» as a deliverable. **BD §2** reads «الهيكل التنظيمي» from HR. The direct-manager chain drives approvals, the team scope of permissions and «لوحة تحكم الفريق» (DECISIONS §4, §15, §18) | Hide the menu entry; keep every org record, the route and the API. Recommended: hidden for department managers and the executive, kept for HR, who maintains the structure (Q27). The public website can show the structure; it cannot replace the data the approvals run on |
| C4 | N5: the purchase request becomes a request to cooperate with suppliers only, by Sales' services | **PRC §2**: any department raises a purchase request with six types. **EP §9.1**: the Procurement door is shown to department managers. **SAL §6.1**: a sales request has its own Procurement stage. **DECISIONS §31 Q1–Q4**: one Procurement file per source; department managers raise; the six types, editable | Keep one purchase request and one number. For the Sales department only: the label «طلب تعاون مع موردين», a required Sales service, an optional link to the sales request, and the types limited by a per-department setting whose empty value means "all six, as today". The types Sales keeps are the owner's value (Q23). No other department changes |
| C5 | N6: Governance and BD by notification only, no page named after the department | **DECISIONS §40 Q27** (approved the same day): tasks in «مهامي», notices in «الإشعارات» as «إشعارات رسمية», the groups' entries for their members only. **§34 Q9**: the work source | Aligned; EP1 builds it and this plan builds nothing for it. One addition is asked: the entry «الملاحظات الرقابية», which Q27 does not name and which every employee sees today (Q25) |
| C6 | N9: Sales sets the number of visits, Operations sets the dates | **SAL §6.1** stage five: after the request is completed, Operations is notified and schedules the visits with the customer within 3 business days — the note agrees with the spec. **SAL §7.4** and **DECISIONS §28 Q13**: for a periodic contract, the schedule dates are entered on the contract (by Sales today) and become Operations' visits. **§28 Q10**: the 3-day rule is provisional | For the container sale: build the note as written (§3.9); nothing in the specs is against it. For periodic contracts the note is silent: recommended to leave §28 Q13 as it is until the owner says the same rule applies there (Q31), because changing who enters the dates touches every running contract |
| C7 | N2: remove the numbering on the dashboard | **SAL §13** itself titles the five groups «أولاً» … «خامساً» | A wording change only: the ordinals go, the five groups and their content stay exactly as SAL §13 lists them (Q4) |
| C8 | N2, O2: a report by month, quarter and year; the template is filled by hand | **SAL §11**: targets are monthly, per employee and department, with versions. **Golden rule 5**: the actual comes from Finance. **DECISIONS §34 a**: one target store | Quarter and year are sums of months; no new target period is added. The actual and the target are computed and never typed in the report; only «ملاحظات» (and, if Q9 says so, «موقع الشاهد») is typed. A period with no target shows «—» |
| C9 | N3: «تنزيل PDF», «ارسالها على الايميل مباشرة» | The platform's PDF function (CLAUDE.md «Stack») is not built: documents are printable pages. The mail integration is Microsoft 365, not connected (**DECISIONS §36**); until then sends are drafts (**§20 Q5**, **§30 Q11**). Staging sends no mail (`docs/STAGING_TESTING.md`) | Say it plainly on the screen: «طباعة / حفظ PDF» for a quote; the program's PDF file for an invoice; «إرسال» prepares a draft until the link exists. The PDF function and the mail link are platform work with their own slices and decisions (Q19, Q20) |
| C10 | N1: the manager's and the team's data merged | **SAL §15**: a representative sees his own customers only | The merge and the filter are for the manager (and the executive's read). A representative's page and API answer stay his own |
| C11 | P1: the representative sees only «البيانات التي أدخلها» | **SAL §15**: the representative follows «العملاء المسندين إليه» — assigned to him, not typed by him. **SAL §8.1**: the manager moves a customer from one employee to another and distributes customers and opportunities. **Golden rule 2**: one customer file | Keep the rule the code has: the scope is the responsible employee «الموظف المسؤول». A customer the manager gives him is his; a customer moved away is no longer his, and its history moves with it. Who typed a record stays in the audit log. "Entered by" as the scope would hide from a representative the customers his manager assigned to him (Q33) |
| C12 | P1: a repeated customer shows «مسجلة من قبل الموظف (…)» | **DECISIONS §20 «Duplicates»**: a representative gets one sentence and never learns who holds the other file. **FIN §8**: the party master blocks duplicates. **SAL §19**: one unified file | The note asks for the opposite of §20 on one point, and the plan follows the note: the sentence names the responsible employee, and only his name. Everything else of §20 stands — the three matching keys, the block on the same official number, the manager's view and his confirmation. §20 gets a dated note (Q34) |
| C13 | P2: no total revenue and no expenses for the representative | **SAL §15**: «الاطلاع على الإيرادات والتقارير» is the manager's; the representative has «بياناته وتقاريره». **SAL §13**: the dashboard's content differs by the user's permission. **SAL §8.3**: the budget figures are the manager's, read-only. **SAL §11.1**: targets per employee | The note agrees with the specs, and the server already holds the department's totals and spending back. What is wrong is a block and two labels on his screen (§3.11): fixed on the server's answer and on the page. His own invoiced sales against his own target stay, because SAL §15 gives him his targets (Q35) |
| C14 | P7: «المستهدفات ×» | **SAL §15**: the representative follows «المهام والمستهدفات الخاصة به». **SAL §11**: targets per employee, each edit a version with its reason. The first set (N4) lists «المستهدفات» among the manager's items that are fine. **DECISIONS §34 a**: one target store | The entry leaves the representative's menu; his right to his own target does not. He reads it inside «مؤشرات الأداء» with the achieved amount, %, the remainder and the last change's date and reason. The manager keeps «المستهدفات» (Q43) |
| C15 | P6: Customer Service → the Sales manager directs → the representative | **SAL §8.1**: the manager receives the leads from Customer Service and distributes customers to the department's employees. **CS §6.8**, **SAL §3**, **DECISIONS §20 Q13**: the lead and its 24 hours. **CS §6.7** and **DECISIONS §27**: in the receiving department a member takes a transfer nobody holds or the manager assigns, and its members see the transfer | Leads: the note is today's route; nothing changes. Transfers: the note agrees with SAL §8.1 and narrows §27 for Sales — the manager routes, a representative sees only what is assigned to him. Built as a setting of the receiving department in Customer Service's module, so the other five departments keep §27 until the owner says otherwise (Q39–Q41) |
| C16 | P7: «الرقابة», «الحوكمة», «إشعار الحوكمة», «تطوير الأعمال» × | **DECISIONS §40 Q27**: Governance's tasks in «مهامي», Governance's and BD's notices in «الإشعارات», the groups' entries for their members only | Aligned for three of the four: EP1 removes them for every employee. «الرقابة» is read as «الملاحظات الرقابية», which Q27 does not name: it is Q25 of the first set, and the same answer serves both (Q42) |

## 5. Questions, recommendations and the answers

Each question has a recommendation the build would follow if the owner writes only "approved". "Who" says whose words settle it: the owner, or the reviewer through the owner.

**The owner's answers, 2026-12-15:**

- Every question whose «Who» includes the owner: the recommendation is approved. The exceptions: **Q8 and Q14 wait for the owner** (the template's unmatched line; the previous program's name and the screenshot of its invoice screen), and on **Q23 Sales keeps the type «خدمات» only** for «طلب تعاون مع موردين», «مؤقت حتى اعتماد المالك».
- **Q16, Q28, Q33, Q36, Q38, Q39 and Q42 were sent to the reviewer.** Until she answers, every other reviewer question takes its recommendation, provisionally.
- No DECISIONS entry is written yet: it is written once the reviewer has answered (§10). No slice starts.

In the Answer column: **Approved** is the owner's answer. **Provisional** is the plan's recommendation, in force until the reviewer answers. **Waiting** has no answer, and what depends on it is not built. Q26, Q34 and Q43 are «reviewer, then owner»: the owner's approval covers them, and the reviewer's half was not among the seven questions sent to her. The «open:» line on each screen card of §3 names the questions that shaped the card; their state is here.

**What still waits, and what it holds:**

| Waiting | On | Holds |
|---|---|---|
| Q8 | the owner | The rows of «تقرير أداء القسم» (S3, in R2). The period choice of R2 does not wait |
| Q14 | the owner | The order of the fields in the quote and billing-request forms of R3 (S5, S6) |
| Q44 | the owner — new, opened by the answer to Q23 | Nothing: R7 is built with «خدمات» whatever the answer |
| Q16 | the reviewer | S5 in R3: a door from the customer file, or a fix on the screen she names |
| Q28 | the reviewer | The moment of the automatic hand-over in R4, and R5 after it |
| Q33 | the reviewer | The scope rule of R10 and the test of §3.10 |
| Q36 | the reviewer | S12 in R10, and Q37 with it |
| Q38 | the reviewer | S13 in R10 |
| Q39 | the reviewer | R11 |
| Q42 | the reviewer | «الملاحظات الرقابية» in S15 (R8) |

Every question of R1, R6, R7 and R9 is answered, approved or provisional. R2 lacks Q8, R3 lacks Q14 and Q16, R4 and R5 lack Q28, R8 lacks Q42, R10 lacks Q33, Q36 and Q38, R11 lacks Q39. R8 also waits for EP1 and R9 for EP2 (§8).

| Q | About | Options | Recommendation | Who | Answer |
|---|---|---|---|---|---|
| Q1 | N1: what «المهام» is in the filter | (a) two controls in one bar: whose data (الكل / مدير القسم / أعضاء الفريق فقط / موظف واحد) and «المهام فقط»; (b) one control with «المهام» as a fourth value that replaces the cards with the department's task list | **(a)**; it contains (b) | reviewer | **Provisional**, until the reviewer answers: (a) — two controls in one bar |
| Q2 | N1: the filter's values and the default | «الكل» = the manager and the team together; «أعضاء الفريق فقط» = the team without the manager; default «الكل», the last choice kept in the browser | As written | reviewer | **Provisional**, until the reviewer answers: as written — «الكل» by default, the last choice kept |
| Q3 | N1: where the cards live, and who else gets the filter | (a) the split of §3.1 — personal cards on EP2's home, Sales' records on the Sales home, task counts read once; the filter component shared, used by Sales now and by another department when it asks; (b) the same filter on every department's home now | **(a)** | owner | **Approved** (owner): (a) |
| Q4 | N2: «الترقيم» | (a) the ordinals «أولاً … خامساً» in the five group titles; (b) something else on the page | **(a)** — it is the only numbering on the page | reviewer | **Provisional**, until the reviewer answers: (a) — the ordinals «أولاً … خامساً» |
| Q5 | N2: what a quarter and a year are | (a) calendar quarters and the Gregorian year; (b) a fiscal year the owner names; also: a free range «من شهر – إلى شهر», as the template's header has | **(a)**, plus the free range — the targets endpoint already takes `from` and `to` | owner | **Approved** (owner): (a) calendar quarters and the Gregorian year, plus the free range «من شهر – إلى شهر» |
| Q6 | N2: which screens get the period choice | (a) the performance report only; (b) the report, the dashboard and «مؤشرات الأداء», with one shared control | **(b)**, so the manager never reads two different periods side by side | owner | **Approved** (owner): (b) — one shared period control on the report, the dashboard and «مؤشرات الأداء» |
| Q7 | A period where targets are missing, and the total | For a quarter or a year: (a) the sum of the months entered, marked «مستهدف 2 من 3 أشهر»; (b) «—» unless every month has a target. For the total row: the department's total target when entered, otherwise the sum of the rows, with a mark when the two differ | **(a)**, and the total as written | owner | **Approved** (owner): (a) the sum of the months entered, with its mark; the total as written |
| Q8 | O2: the report's rows | The template has six service lines; SAL §5 has seven service types. Five lines match a type (سكراب، عقد فرز، عقد نظافة، بيع حاويات، إتلاف); one line of the template has no service type here; «تأجير حاويات» and «رجيع أصول» have no line in the template. (a) rows = the SAL §5 types with a target or revenue in the period, plus «غير محدد»; (b) exactly the template's six lines | **(a)**, and the owner says what the unmatched line is — a material sale would be read from the material targets and invoices, not invented as a new type | owner | **Waiting for the owner**: what the template's unmatched line is. Not approved; the report's rows are not built until it is answered |
| Q9 | O2: «موقع الشاهد» | (a) automatic only: the link to the invoices behind the number; (b) automatic, plus a reference the manager types (a file, a folder, a letter number) saved with its author and time | **(b)** | reviewer | **Provisional**, until the reviewer answers: (b) |
| Q10 | O2: what "actual revenue" is | (a) issued invoices before VAT by issue date — the dashboard's definition; (b) collected amounts | **(a)**, so the report and the dashboard show the same number. How credit notes count in that number today is checked in R2 and written under the table | owner | **Approved** (owner): (a) issued invoices before VAT, by issue date |
| Q11 | O2: who reads the report | (a) the Sales manager and the executive; (b) also each representative for his own targets | **(a)**; a representative follows his own target in «مؤشرات الأداء» (§3.12), and the report carries the department's totals he may not see (P2) | owner | **Approved** (owner): (a) the Sales manager and the executive |
| Q12 | O2: live or issued | (a) computed live for any period, exported when needed; (b) also issued each month as a numbered, frozen copy sent to the executive | **(a)** now; (b) is a new document type and gets its own question if the owner wants it | owner | **Approved** (owner): (a) computed live, exported when needed; no issued monthly copy |
| Q13 | N3: «حالة العقد وجميع المعلومات» | The tab «العقود والمستندات» with contracts, quotes, requests and orders, invoices; the contract state as a column and a filter in the customers list. Also on the opportunity page? | The customer file and the list, as written; the opportunity page links to the file and does not repeat it | reviewer | **Provisional**, until the reviewer answers: the customer file and the list, as written |
| Q14 | N3: «البرنامج السابق» | Which program it is, and a screenshot of its invoice screen | The owner sends the name and the screenshot; R3's forms follow its order of fields. Nothing is migrated from it (DECISIONS §36) | owner | **Waiting for the owner**: the previous program's name and the screenshot of its invoice screen. Until then the order of the fields in R3's forms is not fixed |
| Q15 | C1: who issues | (a) Finance issues, Sales requests and then prints, downloads and sends; (b) Sales issues invoices in this system | **(a)** — (b) contradicts FIN §7, golden rules 5, 6 and 8 and DECISIONS §30 Q1 | owner | **Approved** (owner): (a) Finance issues; Sales requests, then prints, downloads and sends |
| Q16 | N3: «إمكانية اصدار عرض سعر لا يوجد خانات بناء» | (a) "a quote with no fields to build": items are picked from the price list, nothing typed — how the builder already works, so what is missing is the door from the customer file; (b) "I found no fields to build a quote": something is missing on the screen she used | **(a)**. If (b), the reviewer says on which screen, and it becomes a fix in R3 | reviewer | **Waiting for the reviewer** — sent to her 2026-12-15 |
| Q17 | N3: the price list appears as soon as she wants an invoice | (a) a direct sale: from «طلب فوترة» on the customer file, pick items and quantities; the quote, the customer's acceptance and the order are recorded in one step, the quote's existing approval rule applies unchanged, then the request goes to Finance; (b) a billing request only from an order or a contract that already exists, as today | **(a)** | owner | **Approved** (owner): (a) the direct sale from «طلب فوترة» on the customer file |
| Q18 | N3: Sales sends the issued invoice | (a) the customer's Sales owner and the Sales manager may send an issued invoice that has the program's PDF; every send in the invoice's send log; (b) Sales presses «طلب إرسال» and Finance sends | **(a)** — SAL §7.3 «مشاركة الفاتورة من البريد الإلكتروني الخاص بالموظف إلى بريد العميل مباشرة». It is Finance's module: the Finance manager is told before R6 | owner | **Approved** (owner): (a) the customer's Sales owner and the Sales manager send an issued invoice that has its PDF; the Finance manager is told before R6 |
| Q19 | N3: «تنزيل PDF» for a quote | (a) «طباعة / حفظ PDF» through the browser, as today; (b) build the platform's PDF function now, so the quote is a file and can be attached | **(a)** now; (b) is shared platform work that also serves certificates and letters, scheduled by the owner | owner | **Approved** (owner): (a) «طباعة / حفظ PDF» through the browser; the platform's PDF function is not scheduled by this answer |
| Q20 | N3: «ارسالها على الايميل مباشرة» | Until Microsoft 365 is linked: the draft opens in the user's own mailbox and the user confirms «أُرسلت خارج النظام» | Accept the interim; no second mail path is built | owner | **Approved** (owner): the interim is accepted; no second mail path |
| Q21 | N4: «مصفوفة العقود», and the entries not mentioned | Read as «مصفوفة الخصومات والاعتمادات» and «العقود الدورية»; the unmentioned entries stay | As written | reviewer | **Provisional**, until the reviewer answers: as read |
| Q22 | N5: what «طلب للتعاون مع موردين» is | (a) Sales asks Procurement to bring in a supplier for a service Sales sells — the same `PRQ-…` request with the service and the sales request on it; (b) a new kind of record (a supplier-cooperation agreement) beside the purchase request | **(a)** | reviewer | **Provisional**, until the reviewer answers: (a) the same `PRQ-…` request |
| Q23 | N5: the types Sales keeps, and ordinary purchases | Which of the six PRC §2 types remain for Sales (the owner's value; empty = all six). How Sales asks for a device or a tool afterwards: (a) the same door with an allowed type; (b) a portal ticket to Procurement (EP §9.1) | The owner names the types; **(a)** for whatever he leaves allowed | owner | **Approved** (owner), «مؤقت حتى اعتماد المالك»: Sales keeps the type «خدمات» only. What that leaves without a door is the new Q44 |
| Q24 | N5: Sales only? | (a) the rule is a setting per department, set for Sales only; (b) every department's purchase request is tied to its own services | **(a)** | owner | **Approved** (owner): (a) a setting per department, set for Sales only |
| Q25 | N6: «التطوير», and «الملاحظات الرقابية» | Confirm «التطوير» = «تطوير الأعمال». For the notes entry: (a) hidden from everyone outside Governance; a note reaches the department's manager as a notification and its actions are in «مهامي»; (b) it stays | Confirm; **(a)**, for every department | owner | **Approved** (owner): «التطوير» is «تطوير الأعمال»; (a) «الملاحظات الرقابية» hidden outside Governance, for every department |
| Q26 | N7: «المفوضون» | Confirm it is «الموظفون المفوضون». What «عن طريق الايميل» means: (a) the manager keeps naming his delegate in the system, from inside «الطلبات المالية», and the entry leaves the menu; (b) the manager emails Finance and Finance records the delegate; (c) no delegates at all — documents reach Finance by email. For Sales only, or every department? | **(a)**, for every department. (b) changes DECISIONS §29 Q5; (c) contradicts FIN §12 and loses the log of who uploaded what | reviewer, then owner | **Approved** (owner): (a), for every department. DECISIONS §29 Q5 stands |
| Q27 | N8: «الهيكل» | Hidden for: (a) department managers and the executive, kept for HR; (b) everyone, HR included. For Sales only, or every department? | **(a)**, for every department; the data, the route and the API stay in both cases | owner | **Approved** (owner): (a) hidden for department managers and the executive, kept for HR, for every department |
| Q28 | N9: the moment of the hand-over | «شراء الحاويات» reads two ways: the customer bought (the sale is agreed), or Procurement bought and received the containers. (a) automatic when Procurement marks «تم الإنجاز», or at «تمت موافقة العميل» when the request needs no purchase; (b) automatic at «تمت موافقة العميل» always, as an early notice, the formal stage later; (c) the button stays, with a reminder to the owner | **(a)** | reviewer | **Waiting for the reviewer** — sent to her 2026-12-15 |
| Q29 | N9: «عدد الزيارات» | Required on the container sale only, or on every service with visits? What a visit is for a container sale (the delivery, or follow-up visits after it)? | Required on the container sale now; shown to Operations for the cleaning contract too, where the field exists already. The reviewer says what the visits are | reviewer | **Provisional**, until the reviewer answers: required on the container sale, shown to Operations for the cleaning contract too. What a visit is stays hers to say; the field is a count either way |
| Q30 | N9: the contact and the contact step | The contact chosen from the customer file's contacts. «تم التواصل مع العميل»: (a) a logged step Operations must record before the first date; (b) optional | **(a)** | reviewer | **Provisional**, until the reviewer answers: the contact from the customer file's contacts; (a) a logged step |
| Q31 | N9: periodic contracts | (a) leave DECISIONS §28 Q13: Sales enters the contract's dates; (b) the same rule as the container sale: Sales enters the count, Operations the dates, written back to the contract's schedule through Sales' port | **(a)** until the owner says otherwise — (b) touches every running contract | owner | **Approved** (owner): (a) DECISIONS §28 Q13 stays |
| Q32 | N9: the 3 business days | Counted to the first scheduled visit, as today, or to the customer contact? | To the first scheduled visit (SAL §6.1); the value stays provisional (DECISIONS §28 Q10) | owner | **Approved** (owner): to the first scheduled visit; the value stays provisional (DECISIONS §28 Q10) |
| Q33 | P1: «البيانات التي أدخلها» | (a) the records he is responsible for — «الموظف المسؤول», as today: what the manager assigns to him is his, what the manager moves away is not; (b) the records he typed himself, whoever is responsible for them now | **(a)** — SAL §15 «العملاء المسندين إليه», SAL §8.1. With (b) he would not see a customer his manager gave him | reviewer | **Waiting for the reviewer** — sent to her 2026-12-15 |
| Q34 | P1: the sentence of a repeated customer | The wording: «هذه الجهة مسجّلة لدى الموظف (الاسم) — راجع مدير القسم». What it may show: (a) the employee's name only; (b) the name and the file's number. When the matching file has no Sales employee responsible (a file Customer Service opened): (a) today's sentence, no name; (b) «مسجّلة لدى خدمة العملاء». A button «اطلب من المدير» that sends the manager a notice with the typed name: yes or no | The wording as written; **(a)** the name only; **(a)** today's sentence; no button now — the manager already sees both files | reviewer, then owner (it changes DECISIONS §20) | **Approved** (owner): the wording as written; the name only; today's sentence when no Sales employee is responsible; no button |
| Q35 | P2: the representative's own sales figure | (a) he sees his own invoiced sales in riyals against his target, labelled «المبيعات المحققة»; (b) he sees % achieved only, no amount. In both: no department total, no spending, no budget | **(a)** — the invoices of his own customers already show him their amounts (P5 ✓), and SAL §15 gives him his targets | reviewer | **Provisional**, until the reviewer answers: (a) his own invoiced sales in riyals, as «المبيعات المحققة» |
| Q36 | P3: which screen «مؤشرات الموظف» is | No entry has that name. (a) the group «مؤشرات الموظفين» on «لوحة تحكم المبيعات», which for a representative is one row about himself; (b) the portal's «أدائي وتدريبي» (HR's appraisal, a different record); (c) another screen — she names it | **(a)**. If (b): the two are different records owned by two departments and are not merged; the answer goes to the EP plan | reviewer | **Waiting for the reviewer** — sent to her 2026-12-15 |
| Q37 | P3: how far the merge goes for the representative | (a) the group «مؤشرات الموظفين» leaves his dashboard and «مؤشرات الأداء» gains its two numbers; both pages stay; (b) one page for the representative: «لوحة تحكم المبيعات» and «مؤشرات الأداء» become a single entry | **(a)** now. (b) removes an entry SAL §13 lists, and is taken only if the reviewer still sees repetition after (a) | reviewer | **Provisional**, until the reviewer answers: (a) both pages stay — it holds only if Q36 is (a) |
| Q38 | P4: the filters | «الفرص البيعية»: «له فرصة مفتوحة» and the opportunity's stage — enough? «العملاء المحتملون»: (a) the customers that came from a lead («محالون من خدمة العملاء» today, to be worded as she prefers); (b) a tab that shows the leads list beside the customers; (c) the status «عميل محتمل», which the status filter already gives. Do the same three filters also go on «الفرص البيعية» and «العملاء المحتملون»? | The two opportunity filters as written; **(a)**; the same control on the customers list only, for now | reviewer | **Waiting for the reviewer** — sent to her 2026-12-15 |
| Q39 | P6: «الطلبات الواردة من خدمة العملاء» | (a) leads only — today's route, nothing to build; (b) transferred requests `TRF-…` only; (c) both | **(c)** — one route for everything that comes from Customer Service | reviewer | **Waiting for the reviewer** — sent to her 2026-12-15 |
| Q40 | P6: the manager routes the transfers | For: (a) Sales only, as a setting of the receiving department; (b) every receiving department. While the Sales manager is away: (a) the transfer waits, and Customer Service's overdue notice reaches him and the Customer Service managers as today; (b) the executive may assign | **(a)** and **(a)** — the other departments did not ask, and Operations' and IT's staff take their own transfers today. It is Customer Service's module: its manager is told before R11 | owner | **Approved** (owner): (a) Sales only, as a setting; (a) the transfer waits while the manager is away. The Customer Service manager is told before R11. R11 still waits for Q39 |
| Q41 | P6: the 24 hours of a lead | Counted from: (a) the referral by Customer Service, as today — the manager's delay in assigning uses the representative's time, and the breach notice goes to both; (b) the manager's assignment to the representative | **(a)** — SAL §3 counts from the referral, and the customer's wait starts there. The value is the setting `crm.leadRegistrationHours` | owner | **Approved** (owner): (a) from the referral |
| Q42 | P7: «الرقابة» and «الحوكمة» | Read as «الملاحظات الرقابية» and «مهامي من الحوكمة». If «الرقابة» is something else, she names the entry | As read; «الملاحظات الرقابية» follows Q25 | reviewer | **Waiting for the reviewer** — sent to her 2026-12-15 |
| Q43 | P7: «المستهدفات» for the representative | (a) the entry leaves his menu; his own target is inside «مؤشرات الأداء» with the achieved amount, %, the remainder and the last change's date and reason; the old address sends him there; (b) as (a), without the change's date and reason; (c) he does not see his target at all | **(a)**. (c) contradicts SAL §15 «المستهدفات الخاصة به» and SAL §11, and a representative who cannot see his target cannot follow it | reviewer, then owner | **Approved** (owner): (a) |
| Q44 | Opened by the answer to Q23 (added 2026-12-15): Sales and the other five types | With «خدمات» only, the Sales department has no door for a device, a tool, operating materials, maintenance or «أخرى»: the portal's «المشتريات» target opens this same form and there is no plain ticket to Procurement (DECISIONS §31 Q3), so option (b) of Q23 named a door that does not exist. (a) accepted as it is: Sales raises nothing else through Procurement; a device is asked from IT by a portal ticket, as every employee does today; (b) the Sales manager keeps a second entry, the ordinary «طلبات الشراء», for the other types, with no Sales service on it; (c) the owner names who raises those purchases for Sales | **(a)** — it is what the note's «فقط» and the owner's answer say, and it needs no build. The setting is one value: it is widened the day Sales needs a tool or materials | owner | **Open** — new, not asked yet |

## 6. Permissions

Every rule below is enforced in the API; the screen only hides what the API refuses.

| Rule | Who | Where it is enforced |
|---|---|---|
| The home filter | A representative: own data only, whatever the request asks. The Sales manager: himself, his department's members, one of them, or all. The executive: read, as on the dashboard | `GET /sales/home` computes the allowed scope from the caller's permission scope and the org chart; a `userId` outside it is refused |
| The performance report | The Sales manager and the executive (Q11) | An export resource `sales.report.performance`, granted like the other thirteen |
| The report's typed notes | The Sales manager writes; the executive reads | Append-only versions; no edit, no delete |
| «العقود والمستندات» | Each list by its own permission: a representative sees his own customers' rows; invoices need `finance.invoices:view` in the caller's scope, as today | The existing list endpoints with `customerId`; no new read path |
| «طلب فوترة» from the customer file | Whoever may press it on the order or the contract today | The existing billing-request rule in `modules/sales/billing.ts` |
| Sending an issued invoice (Q18) | Finance, as today; plus the invoice's Sales owner and the Sales manager of its department, for an issued invoice that has its PDF | Finance's service; no figure, line or state becomes editable for Sales |
| «عدد الزيارات» and the contact | Sales, until the hand-over; afterwards through the existing change transition with a reason | The sales request's workflow |
| «تم التواصل مع العميل», the visit dates | Operations' roles | Operations' module; the entry is append-only |
| «طلب تعاون مع موردين» | The Sales department's manager and delegates, as for a purchase request today | Procurement's service reads the per-department setting; a type outside it is refused |
| Hidden menu entries | Not a permission change: the API of the org chart, the delegates and the Governance notes answers exactly as today | — |
| The representative's scope | Own records only — responsible employee (Q33) — on every list, file, search, counter and card | The scope filters of §2.2, unchanged; R10 adds the one test of §3.10 that walks them all as one representative against another |
| The sentence of a duplicate | A representative: the responsible employee's display name and nothing else of that file. The manager: the match, as today | `checkDuplicate` and `createCustomer` in `modules/crm/service.ts`; the hidden matches still return no id, number, phone or status |
| Revenue, spending, budget | The Sales manager and the executive, read-only from Finance. A representative: none of the three; his own invoiced sales against his own target only | `salesDashboard` sends no `budget` object and no employees group to a caller whose scope is own; the reports, the export builder and Finance's revenue reports keep refusing him |
| «مؤشرات الأداء» and the target | A representative: his own KPIs and his own target, whatever `userId` the request carries. The manager: the department's or one employee's | `salesKpis` and `listTargets`, unchanged; the two task and meeting counts are added inside the same own filter |
| Customer filters | Everyone who sees the list, inside his own scope | `listCustomersQuerySchema` gains the opportunity filters; the query joins the caller's own opportunities only |
| Customer Service transfers in Sales | The Sales manager: the department's queue, and he assigns. A representative: the transfers assigned to him; he cannot take an unassigned one | `visibility` and `assignTransfer` in `modules/cs/transfers.service.ts` read the receiving department's setting (Q40); a hidden transfer answers "not found" |
| «المستهدفات» | The manager: reads and edits, as today. A representative: reads his own (the grant stays), with no menu entry | `listTargets`, unchanged |

## 7. History and data

- **Nothing is deleted.** No collection loses a field or a row. The routes `/hr/org-chart`, `/financial-requests/delegates`, `/governance/notes`, `/governance/my-tasks`, `/governance/my-notices` and `/bd/my-notices` keep answering, because notifications and the audit log link to them.
- **The org data stays whole**: departments, units, positions, `directManager`, job history.
- **The delegates already named stay** and keep their rights.
- **New fields are written on new rows only**: the visit count and the contact on a container sale, the Sales service and the linked request on a purchase request. Older rows show «—»; nothing is back-filled.
- **Append-only stays append-only**: the report's notes are versions; the contact step is a log entry; target versions, stage logs, send logs and price entries are untouched.
- **Removed from the code, not from the data**: the «المراحل التالية» card and its two locale keys.
- **The department smoke tests** (`apps/api/src/departments.smoke.test.ts`, `apps/web/src/test/departments.test.ts`) keep every route. Where an entry leaves the menu, its row changes from "navigation entry" to "route", in the same slice and listed in its report.
- **Audit**: every new write (a note on the report, a billing request from the customer file, a send by Sales, the contact step, a change of the visit count) produces an audit entry, and each hand-over keeps its notification.
- **The representative's changes remove no data and no grant.** `/sales/targets` keeps answering him with his own targets and sends him to «مؤشرات الأداء» for the same month, so the notifications of a changed target already stored (their link is `/sales/targets?period=`) keep working; new ones link to `/sales/kpi`. His grant `sales.targets:view` (own) stays.
- **Transfers already taken stay with whoever took them.** The new rule of §3.14 applies to transfers not yet assigned on the day it ships; no assignee is changed, no transfer is returned, and the stage log is untouched.
- **The duplicate check stores nothing new**: the employee's name is read at the moment of the check and written nowhere. A refused duplicate creates no file, as today.

## 8. Slices, their order, and the menu entries after EP1

**Timing.** The owner answered §5 on 2026-12-15 and said not to start a slice yet: none starts before he says so. The slices that touch neither the menu nor the home page (R1–R7, R10, R11) do not wait for EP1 or EP2; the questions each one still lacks are listed in §5. **The menu changes wait for EP1** (the menu config `shared/layout/portalNav.ts`, DECISIONS §40), so they are written once against the new config and never against the `AppShell.tsx` lines EP1 replaces. **The Sales home waits for EP2** (the new «الصفحة الرئيسية»), so its cards and its task counts are built once (§3.1).

**Who builds where** (`docs/WORKTREES.md` rule 3: a department branch changes only its own folders). Sales' slices are stacked branches in `erp-1-sales`. The parts that belong to Operations, Finance, Procurement and Customer Service are built in their own worktrees on their own branches. The branch names below are proposals.

**Order.** The slice numbers follow the order the notes arrived in, not the build order. Recommended order: in `erp-1-sales`, R1 → **R10** → R2 → R3 → R4, then R8 after EP1 and R9 after EP2; in the other worktrees, **R11 first**, R6 and R7 at any time, R5 after R4. R10 and R11 come early because they are about what a representative must not see; the rest adds or renames.

| Slice | Worktree · branch | Delivers | API and data | Shared or other files, listed again in the slice report | Waits for |
|---|---|---|---|---|---|
| **R1 — wording** | `erp-1-sales` · `sales-r1` | S1 (the «المراحل التالية» card removed), S2 (the ordinals removed), the search of §3.2 | none | `locales/ar/common.json` | Q4 |
| **R2 — periods and the performance report** | `erp-1-sales` · `sales-r2` | S2 (the period choice), S3 | `period` as a month, a quarter, a year or `from`/`to` on `GET /sales/dashboard` and `GET /sales/kpi`; the report `sales.report.performance`; the report's notes (append-only) | `packages/shared/src/schemas/salesManagement.ts`, the `ar` locale | Q5–Q12 |
| **R3 — the customer file** | `erp-1-sales` · `sales-r3` | S4, S5, S6 (the request) | A read for the customer's documents over the existing lists; the contract state on the customers list; the billing request from the customer file through `modules/sales/billing.ts`; the direct sale if Q17 is (a) | `packages/shared/src/schemas/{crm,salesPricing}.ts`, the `ar` locale | Q13–Q17 |
| **R4 — container sale, Sales' side** | `erp-1-sales` · `sales-r4` | S9 (the form, the automatic hand-over, the facts passed to Operations) | `containerSaleDetailsSchema` gains the visit count and the contact; one automatic transition in `workflows.ts`; `opsPort.ts` passes both | `packages/shared/src/schemas/salesRequests.ts`, `packages/shared/src/notifications.ts` if a notice is added | Q28–Q30, Q32 |
| **R5 — container sale, Operations' side** | `erp-1-ops` · `ops-sales-handoff` | S9 (the contact shown, «تم التواصل مع العميل», visits against the count) | `modules/ops/*`, `pages/ops/*` | `packages/shared/src/schemas/ops*.ts` | R4 on `main`; Q29–Q31 |
| **R6 — Finance's side** | `erp-1-finance` · `finance-sales-review` | S6 (print, download, send for Sales), S8 (the link «المفوضون عن القسم» inside «الطلبات المالية») | `modules/finance/invoices.{routes,service}.ts`: the send rule of Q18; Finance's invoice page and requests page | the `ar` locale | Q18–Q20, Q26 |
| **R7 — «طلب تعاون مع موردين»** | `erp-1-procurement` · `procurement-sales-review` | S7 (the form and the rule) | The per-department setting of allowed types; the Sales service and the linked sales request on the purchase request | `packages/shared/src/schemas/procurement*.ts`, `packages/shared/src/settings.ts` | Q22–Q24 |
| — | — | **EP1 is on `main`; `pnpm wt:sync sales`** | — | — | — |
| **R8 — the menu** | `erp-1-sales` · `sales-r5` | S8, S15, and S7's label | No data. `/sales/targets` sends a representative to «مؤشرات الأداء» for the same month; new notices of a changed target link there | The menu config EP1 creates, `apps/web/src/test/departments.test.ts`, the `ar` locale — all shared, each listed with its reason | EP1; R6 on `main` (the delegates link must exist before the entry is hidden); R10 on `main` (the target must be inside «مؤشرات الأداء» before «المستهدفات» is hidden); Q25–Q27, Q42, Q43 |
| — | — | **EP2 is on `main`; `pnpm wt:sync sales`** | — | — | — |
| **R9 — the Sales home** | `erp-1-sales` · `sales-r6` | S1 (the merged cards and the filter) | `GET /sales/home?scope=&userId=`; the task counts through EP2's read in `core/tasks` | The shared filter component under `apps/web/src/shared/`, the `ar` locale | EP2; Q1–Q3 |
| **R10 — the representative's view** | `erp-1-sales` · `sales-rep-view`, stacked on `sales-r1` | S10, S11, S12, S13, and the scope test of §3.10 | `checkDuplicate` and `createCustomer` name the responsible employee for a hidden match; `salesDashboard` sends no `budget` and no employees group to a caller whose scope is own; `salesKpis` gains the two counts and the target's last change; `listCustomersQuerySchema` gains the opportunity filters. No new collection, no new grant | `packages/shared/src/schemas/{crm,salesManagement}.ts`, the `ar` locale | Q33–Q38, Q43 |
| **R11 — Customer Service transfers routed by the Sales manager** | `erp-1-cs` · `cs-sales-routing` | S14 | A setting beside `cs.transferDepartments` that names the receiving departments whose manager routes; `visibility`, `assignTransfer` and the recipients of the transfer notices in `modules/cs/transfers.service.ts`; `pages/cs/TransfersPages.tsx` | `packages/shared/src/settings.ts`, the `ar` locale | Q39–Q41 |

**The menu entries this plan changes** — all in R8, after EP1, in the config EP1 creates:

| Entry | Change |
|---|---|
| «الموظفون المفوضون» | Leaves the department manager's menu; reached from «الطلبات المالية» (Q26) |
| «الهيكل التنظيمي» | Hidden for the people Q27 names |
| «الملاحظات الرقابية» | Hidden outside Governance (Q25) |
| «طلبات الشراء» | For the Sales department's manager and delegates the label is «طلب تعاون مع موردين» |
| «مهامي من الحوكمة», «إشعاراتي من الحوكمة», «إشعاراتي من تطوير الأعمال» | No change by this plan: EP1 does it (DECISIONS §40 Q27) |
| «المستهدفات» | Leaves the menu of a user whose scope is own (the representative); the manager keeps it. His target is inside «مؤشرات الأداء» (Q43) |
| «الوارد من خدمة العملاء» | The entry stays for the representative; what it lists changes (R11), not the menu |

No entry is added: the performance report is inside «التقارير», and the new tab is inside the customer file.

**Each slice ships alone** and is walked by the owner on its worktree's servers, then merged fast-forward only, after `wt:sync`, `wt:check`, CI green and the owner's approval (`docs/WORKTREES.md`). The reviewer's checks of §3 are walked on staging once that slice is on `main` and staging has been updated from it.

**Definition of done for every slice** (CLAUDE.md): typecheck, lint and tests; an API test for each rule with an allowed and a forbidden role; all copy in `ar`, checked right-to-left at desktop and phone widths; an audit entry for every write; a notification for every hand-over; `[SAL §x]` (and `[FIN §x]`, `[PRC §x]`, `[OPS §x]` where they apply) in the commit messages.

## 9. Who owns what

| Part | Owner | Folder |
|---|---|---|
| The Sales home, the dashboard, the reports, the customer file, quotes, the sales request and its workflow, Sales' port to Operations | Sales | `apps/web/src/pages/sales/`, `apps/api/src/modules/{sales,crm}/`, `packages/shared/src/schemas/{sales*,crm}.ts` |
| The invoice's send rule, the invoice page, the delegates page and «الطلبات المالية» | Finance | `apps/api/src/modules/finance/`, `apps/web/src/pages/finance/` |
| The purchase request, its form and its settings | Procurement | `apps/api/src/modules/procurement/`, `apps/web/src/pages/procurement/` |
| The intake, the visits and the contact step | Operations | `apps/api/src/modules/ops/`, `apps/web/src/pages/ops/` |
| The receiving queue of transfers, who may take or assign, the transfer notices, the setting | Customer Service | `apps/api/src/modules/cs/`, `apps/web/src/pages/cs/` |
| The customer duplicate check, the customers list and its filters, leads | Sales (the shared CRM module is in Sales' folders) | `apps/api/src/modules/crm/`, `packages/shared/src/schemas/crm.ts` |
| The targets | the one target store | `apps/api/src/core/targets/` — read only by this plan |
| The menu config, the router, the `ar` locale, the smoke tests, the shared filter component, `core/tasks` | shared | listed in every slice report with the reason |
| «الصفحة الرئيسية», «مهامي», «لوحة تحكم الفريق», the Governance and BD personal entries | the EP slices (`hr-ep1` → `hr-ep8`) | not touched here |
| Phase wording in Marketing's locale | Marketing | reported in §3.2, not changed here |

## 10. DECISIONS entry — DRAFT, not approved

> **Draft.** This text is not in `docs/DECISIONS.md` and decides nothing. The owner answered the plan on 2026-12-15 (§5) and said not to write the entry yet: it is written once the reviewer has answered her seven questions, from the Answer column of §5, and takes the next free number then. `main` ends at §40 and `infra-qa-fixes` takes §41 (the QA findings of 2026-12-14); `cs-app-plan` holds an unapproved draft that is renumbered at its own `wt:sync`. The text below is as it was written before the answers: where it and §5 differ — the types of Q23, the periods of Q5, the departments of Q40 — §5 is right.

**(number not assigned — draft). Sales: the reviewer's notes of 2026-12-15 — plan approval**

[SAL §3, §4, §5.1, §6.1, §7.3, §7.4, §8.1, §11, §13, §15; FIN §7, §8, §12; PRC §2; OPS §2.1; CS §6.7, §6.8; HR §3.1, §9.2.] The reviewer's two sets of notes on the Sales department, written as the Sales department manager and as a sales representative, are planned in `docs/SALES_REVIEW_PLAN.md`: the notes verbatim in its §0, today's map in §2, each note marked exists / change / new / remove in §3, the conflicts in §4, the questions in §5. **Nothing is built by this section**; the slices R1–R11 follow §8, the menu changes after EP1 and the Sales home after EP2 (DECISIONS §40).

What would be decided, each line standing only once its question is answered:

- **Invoices stay with Finance** (FIN §7; §30 Q1). On the customer file Sales gets a quote from the price list, a one-press «طلب فوترة», and — once Finance has issued the invoice — print, download of the program's PDF and send, logged on the invoice (Q15, Q17, Q18). Adds to §30 Q3 (the request's door) and Q11 (who may send).
- **The customer file** shows the customer's contracts with their state, quotes, requests and invoices as views of the same records (Q13).
- **The Sales home**: one set of cards, a filter of whose data and of tasks for the manager, a representative's page unchanged (Q1–Q3); built after EP2 and sharing its tasks read. Changes §20 «S1 home».
- **The dashboard**: the ordinals leave the five group titles (Q4); the period is a month, a quarter, a year or a chosen month (Q5, Q6).
- **«تقرير أداء القسم»**: service line, target from the one target store, actual from Finance's invoices, % achieved, evidence, notes; nothing typed but the notes; a missing target shows «—» (Q7–Q12). No target value is shipped.
- **«طلب تعاون مع موردين»**: the Sales department's purchase request carries the Sales service and only the types the owner allows Sales; the setting is empty for every other department (Q22–Q24). Adds to §31 Q3–Q4.
- **The menu**: «الموظفون المفوضون» leaves the menu and stays behind «الطلبات المالية» (Q26; §29 Q5 stands); «الهيكل التنظيمي» is hidden for the people Q27 names and every org record stays; «الملاحظات الرقابية» is hidden outside Governance (Q25; adds to §40 Q27).
- **Container sale to Operations**: Sales sets the number of visits and the contact; the hand-over is automatic at the moment of Q28; Operations records the customer contact and schedules up to the count (Q28–Q30). Periodic contracts keep §28 Q13 unless Q31 says otherwise.
- **Phase wording**: «المراحل التالية» and any phase name a user can read are removed from the Sales screens.
- **The representative's scope** is the records he is responsible for (SAL §15, §8.1; Q33), proved on the server by one test over every list, file, search, counter, card and export.
- **A repeated customer** names the responsible employee to a representative, and nothing else of that file (Q34). Changes §20 «Duplicates» on that one point; the block on the same official number and the manager's confirmation stand (FIN §8).
- **Revenue and spending**: a representative is sent no department total, no spending and no budget; his own invoiced sales appear once, against his own target (Q35). The manager's figures stay read-only from Finance (SAL §8.3).
- **«مؤشرات الأداء» is the representative's one place** for his KPIs and his target; the group «مؤشرات الموظفين» is the manager's (Q36, Q37). «المستهدفات» leaves the representative's menu and his own target stays readable there (SAL §15; Q43).
- **The customers list** filters by the customer's opportunities as well as by status and by lead origin (Q38).
- **From Customer Service**: leads keep their route and their 24 hours from the referral (§20 Q13; Q41). A transferred request to Sales is routed by the Sales manager; a representative sees and is told of only what is assigned to him (Q39, Q40). Changes §27 «Who does what on a transfer» for the departments the setting names — Sales only, until the owner adds another.
- **The representative's menu**: the Governance and BD personal entries leave with EP1 (§40 Q27); «الملاحظات الرقابية» follows Q25 (Q42).

**«مؤقت حتى اعتماد المالك» — the owner's values, empty until he gives them:** the types Sales may request from Procurement (Q23); what a quarter and a year are (Q5); every target (SAL §11); the receiving departments whose manager routes Customer Service's transfers, beyond Sales (Q40).

**Open after approval:** the previous program's invoice screen (Q14); the platform's PDF function (Q19); the Microsoft 365 mail link (Q20; DECISIONS §36).

**Earlier entries that would carry a dated note pointing here:** §20 (the Sales home, the dashboard, the reports, «Duplicates»), §27 («Who does what on a transfer», «The receiving department sees the transfer only»), §28 Q13 (only if Q31 is (b)), §29 Q5 (where the delegates page is reached), §30 Q3 and Q11, §31 Q3–Q4, §40 Q27.

## 11. What the reviewer walks on staging

The link and the sample accounts are in `docs/STAGING_TESTING.md`; the owner hands each tester the password. Sample data only. A screen is walked after its slice has merged into `main` and staging has been updated. If another tester already used a sample record, a new one is made from the same screen.

| Screen | The checks | Slice | Accounts |
|---|---|---|---|
| S1 «الواجهة الرئيسية للمبيعات» | §3.1 | R1, R9 | sultan, reem, majed |
| S2 «لوحة تحكم المبيعات» | §3.3 | R1, R2 | sultan, abdullah |
| S3 «تقرير أداء القسم» | §3.4 | R2 | sultan, reem, abdullah |
| S4 «ملف العميل» and the customers list | §3.5 | R3 | reem, majed |
| S5 «عرض سعر» from the customer file | §3.5 | R3 | reem, abdullah (approval) |
| S6 «طلب فوترة» and the issued invoice | §3.5 | R3, R6 | reem, majed, shahad |
| S7 «طلب تعاون مع موردين» | §3.7 | R7, R8 | sultan, reem, nasser, khalid |
| S8 the Sales manager's menu | §3.8 | R6, R8 (and EP1) | sultan, bassam, nawaf, reem |
| S9 container sale to Operations | §3.9 | R4, R5 | reem, khalid, fahad |
| S10 «العملاء» للمندوب: the scope and the sentence of a duplicate | §3.10 | R10 | reem, majed, sultan |
| S11 «لوحة تحكم المبيعات» as the representative sees it | §3.11 | R10 | reem, sultan |
| S12 «مؤشرات الأداء» for the representative | §3.12 | R10 | reem, sultan |
| S13 the customers list's filters | §3.13 | R10 | reem, sultan |
| S14 «الوارد من خدمة العملاء» and the leads | §3.14 | R11 | arwa, sultan, reem, majed, khalid |
| S15 the representative's menu | §3.15 | R8 (and EP1) | reem, sultan, bassam |

**Not verified in a browser.** This plan was written from the code and one screenshot. The points marked "to verify in the slice" are: the unused locale key of §3.2; the download button a Sales reader sees on an issued invoice (§3.5); the notification of a Governance note to a department's manager (§3.8); how credit notes count in the revenue figure (Q10); the scope of the shared tasks endpoint and of discussions, calendar, comments and documents for a representative (§2.2 "to prove" — the test of §3.10 settles them, and a failure there is fixed in R10 before anything else); what the customer file's link to Finance's statement shows a representative (§3.11).

**What the server already refuses.** Two of the representative's notes (P1's scope and P2's totals) describe things the API does not send him today, with the one exception of §3.14. They are still work in this plan: the labels that read as department figures are corrected (§3.11), and the scope is proved by one test over every surface (§3.10).
