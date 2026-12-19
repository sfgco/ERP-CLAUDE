# Sales [SAL] — the reviewer's notes of 2026-12-15 — plan and open questions

Written 2026-12-15 on `sales-review-plan` in the worktree `erp-1-sales` (the Sales row of `docs/WORKTREES.md` owns `apps/web/src/pages/sales/`, `apps/api/src/modules/{sales,crm}/`, `packages/shared/src/schemas/sales*.ts` and `docs/SALES*.md`). Sources: the reviewer's two sets of notes of 2026-12-15, the first written while signed in as the Sales department manager and the second as a sales representative (§0, both verbatim); the owner's two briefs for this plan; the reviewer's nine replies of 2026-12-15 to the questions sent to her and the owner's rulings on them, and her two further replies of 2026-12-16 with his rulings (§5, her replies verbatim); the owner's description of the «عرض سعر» document of the previous program, whose image is not in this repository (§3.5); two images the owner attached — today's Sales home page, and the reviewer's monthly sales report template, of which **only the structure is used: none of its names or numbers is written in this repository**; the `# SAL — المبيعات` chapter of `docs/SPECS.md` (§3–§19) and the parts it touches of FIN (§7, §10–§13), PRC (§1–§3), OPS (§2.1–§2.4), CS (§6.7, §6.8), HR (§3.1, §9), GOV and BD (§1–§2); `CLAUDE.md`; `docs/WORKTREES.md`; `docs/SALES_COVERAGE.md`; `docs/STAGING_TESTING.md`; `docs/EP_REDESIGN_PLAN.md`; `docs/DECISIONS.md` (§20, §27, §28 Q1, Q10 and Q13, §29 Q5, §30 Q1, Q3, Q4, Q10 and Q11, §31 Q1–Q4, §34 Q3, Q4, Q6, Q9, Q11, Q14 and Q16, §35, §36, §39, §40, §41); and the code on `main`, first at `676f15d` and, since the sync of 2026-12-15, at `c7615be`, which carries DECISIONS §41.

**Status: the reviewer answered on 2026-12-15 and the owner ruled on her answers the same day. Both are in §5, and `docs/DECISIONS.md` §42 records what is settled.** **R1 and R10 are built, were walked and approved by the owner on 2026-12-16, and are on `main`** — `sales-rep-view` at `6f395f7`, merged fast-forward the same day; what he noted on the walk is in §3.17 (Q55 and Q56, both approved by him on 2026-12-17: (a)). Building R10 found a list filter that replaced a representative's scope, fixed in Sales' lists, and in Finance's invoices list by one commit on Finance's own branch `finance-invoice-list-scope` — the owner's ruling on Q54, 2026-12-16 — merged into `main` on 2026-12-17 on his approval, at `d13c250` (§3.10). **R2 is built on `sales-r2` since 2026-12-17, by the owner's word; he walked it the same day — «تمام» — added «كل الوسوم» on the tags filter, and approved its fast-forward merge once CI is green. R3 does not start before he says so.** Ready to build when the owner says so: R3, R4, R6, R7, R11 and R12; R5 follows R4, R8 follows EP1 and R9 follows EP2 (§8). **Q33 was ruled by the owner on 2026-12-16: (a), the responsible employee — SAL §15 stands — so R12 no longer waits.** The same day he ruled that a container sale always passes through Procurement; the reviewer's two replies of that day and his rulings are in §5, and what they add to R3, R4, R5 and R12 is in §3.9 and §3.10. Q45 and Q46 — what «مقروء» on a Governance note or task settles and who receives it — were answered by the owner the same day, (a) on both, so R13, which is Governance's, is ready too. Q48 is open with a provisional answer and holds nothing; Q47 no longer arises for a container sale; Q50–Q53, opened by the rulings of 2026-12-16, were approved by the owner the same day, every recommendation as written. **The build started on 2026-12-15 by the owner's word: R1, then R10 stacked on it, in `erp-1-sales`; R2 started on 2026-12-17 by his word, and nothing merges into `main` without his approval.** This document is the plan; each slice's code is on its own branch (§8). Every value the notes don't give stays empty and is asked for; nothing invents a limit, a list, a price or a status.

**How today's screens were read.** From the code on `main` and from the owner's screenshot of the Sales home page. No browser was driven. The two screens the reviewer attached to her fourth reply and the previous program's quotation were described by the owner; neither image is in this repository, and no name or number of them is written here unless the seed already holds it. Where a behaviour could only be confirmed by walking the screen, the plan says "to verify in the slice" or asks.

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

On staging the Sales department manager is `sultan@eayni.local`; the two representatives are `reem@eayni.local` and `majed@eayni.local`. The menu entries below are the ones `AppShell.tsx` shows to that manager today: the Sales group, the Governance and BD groups, the delegates entry of the Finance group and the org chart entry. Since the sync of 2026-12-15 `main` carries DECISIONS §41.2, which gave two Sales pages a menu link they did not have: «مصفوفة الخصومات والاعتمادات» for every reader of the price list, and «كشف حساب عميل» for Sales readers of invoices. Both are in the table; this plan changes neither.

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
| «مصفوفة الخصومات والاعتمادات» | `/sales/discount-matrix` | `sales.pricelist:view` since DECISIONS §41.2 (before it: `sales.quotes:approve`); the API narrows the approvals log to the reader's own | `modules/sales/pricing.*` | N4 (Q21) | exists |
| «العقود الدورية» | `/sales/contracts` | Sales roles | `modules/sales/contracts.*` | N4 (Q21), N3 | exists |
| «الفواتير والتحصيل» | `/sales/invoices` | `finance.invoices:view`, not a Finance role | Finance's `GET /finance/invoices`, `GET /finance/invoices/:id`, `GET /finance/invoices/:id/document` | N4, N3 | exists; the issued invoice gains actions for Sales (§3.5) |
| «كشف حساب عميل» | `/finance/statement` | `finance.invoices:view`, not a Finance role and not the executive (DECISIONS §41.2) | Finance's statement endpoint, narrowed to the reader's customers | not mentioned | exists |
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
| «مصفوفة الخصومات والاعتمادات» | `/sales/discount-matrix` | `sales.pricelist:view`; he reads the matrix and the approvals of his own quotes (DECISIONS §41.2) | not mentioned | exists |
| «الفواتير والتحصيل» | `/sales/invoices` | `finance.invoices:view`, own | P5 ✓ | exists |
| «كشف حساب عميل» | `/finance/statement` | `finance.invoices:view`, own: his own customers' statements (DECISIONS §41.2) | not mentioned | exists |
| «مؤشرات الأداء» | `/sales/kpi` | `sales.kpi:view`, own | P3 | change (it receives the merge) |
| «المستهدفات» | `/sales/targets` | `sales.targets:view`, own | P7 × | remove from the menu |
| «المهام والزيارات» | `/sales/tasks` | `sales.dashboard:view` | not mentioned | exists |
| «الإجراءات والتعليمات» | `/sales/library` | `sales.library:view`, the department's | not mentioned | exists |
| «الوارد من خدمة العملاء» | `/incoming/cs` | every member of a department that receives transfers | P6 | change |
| «الملاحظات الرقابية», «مهامي من الحوكمة», «إشعاراتي من الحوكمة» | `/governance/notes`, `/governance/my-tasks`, `/governance/my-notices` | every employee | P7 × | remove from the menu (Q25; EP1) |
| «إشعاراتي من تطوير الأعمال» | `/bd/my-notices` | every employee | P7 × | remove from the menu (EP1) |

Not shown to a representative today, and unchanged: «التقارير», «طلبات الشراء», «الطلبات المالية», «الموظفون المفوضون», «الهيكل التنظيمي».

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
| The portal locale, key `dashboard.phaseNote` | «يُفعَّل في شريحة لاحقة من المرحلة الأولى» | remove — no page used the key (searched again in R1), so it is deleted | shared locale — R1 |
| Marketing's locale, lines 5198–5199 and 5247–5248 | sentences that name «المرحلة الثانية» and «المرحلة الثالثة» | **Reported, not changed here**: Marketing owns them | Marketing — a `marketing-*` branch when the owner asks |

R1 also searches the whole `ar` locale and the Sales pages for «المرحلة», «الشريحة», «S1…S5» and similar words, and lists what it finds in its report. A phase name in a code comment or a commit message is not user-visible and stays.

**The search, done in R1 (2026-12-15).** Removed, all three Sales' or unused: the card with its two keys, and `dashboard.phaseNote`. A test in `apps/web/src/pages/sales/review-wording.test.ts` keeps any sentence that names a build phase or slice out of the Sales locale and the Sales pages. «المرحلة» as the stage of a request or an opportunity («مهلة المرحلة», «كل المراحل») is the workflow's word and stays. Found outside Sales and **not changed here** — each is its owner's:

| Where | Text | Owner |
|---|---|---|
| `dashboard.soon`, on the portal's home page | «قريبًا» | the portal — EP2 rebuilds that page (DECISIONS §40) |
| `hr.endOfServiceWarning`, on the employee file | «… إجراءات إنهاء الخدمة الكاملة … تأتي في مرحلة لاحقة» — end of service has been built since (DECISIONS §22) | HR |
| `mkt.kpi.pending.M2`, `.M3`; `mkt.reports.later.M1`–`.M3` | «(المرحلة الثانية)», «(المرحلة الثالثة)», «قريبًا» | Marketing |
| `sus.home.soon`, `sus.dashboard.status.later` | «قريباً» | Sustainability |

**Ordinals on two other Sales screens**, which the note does not name: the five group titles of «التقارير» («أولاً: تقارير المبيعات» … «خامساً: التقارير المالية», SAL §12's own headings) and the two section titles of the customer form («أولاً: معلومات الجهة», «ثانياً: الأشخاص المسؤولون في الجهة», SAL §4.1's). R1 leaves them as they are and asks (Q49).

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
| Service line | The service types of SAL §5 that have a target or revenue in the period; invoices with no service type in one row «غير محدد» (Q8, approved) | new (the report), existing data |
| Target | The one target store (DECISIONS §34 a; SAL §11): the department's cell for the service and the period, read through `revenueTarget()`. **No value is shipped**: a cell the owner hasn't entered shows «—» | exists (store), new (report) |
| Actual revenue | Finance's revenue by `serviceType`: issued invoices less credit notes plus debit notes, the amount before VAT, by issue date in the period (DECISIONS §30 Q4) — the definition the dashboard already uses (DECISIONS §20), read through the one function of §3.16. Nobody types it (golden rule 5) | exists (data), new (report) |
| % achieved | Computed: actual ÷ target; «—» when there is no target | new |
| «موقع الشاهد» | Automatic: the link to the list of invoices behind the number (the report's own drill-down), and in Excel the filter that reproduces it. A typed reference beside it is Q9 | new |
| «ملاحظات» | Typed by the Sales manager per row and period; each save is a new version with its author and time (append-only), so the note the executive read is never rewritten | new |
| Total block | The sum of the rows' actuals; the department's total target when entered, otherwise the sum of the rows' targets (Q7) | new |

**The rows (Q8, approved by the owner 2026-12-15).** The template's one line with no service type here is «البصمة الكربونية», and the reviewer says it is a project cancelled for now (§5, her ninth reply). The report has no such row and no service type is added for it. The rows are the SAL §5 types with a target or revenue in the period, plus «غير محدد»; «تأجير حاويات» and «رجيع أصول», which the template does not list, appear when they have a target or revenue.

**Periods.** «شهر» (the current one), «شهر محدد» (any month), «ربع» and «سنة». A quarter or a year is the sum of its months for both the target and the actual — the targets stay monthly as SAL §11 asks; no quarterly or yearly target is added. What a quarter and a year are (calendar or fiscal) is Q5; a period in which only some months have a target is Q7.

**Where it lives.** Inside «التقارير» as a fourteenth report, `sales.report.performance`, on the existing export builder — preview, Excel, printable page — and behind the button on the dashboard. No new menu entry. Whether a month's report must also be frozen as a numbered document is Q12.

> **S3 — «تقرير أداء القسم»** · inside `/sales/reports`, and from the button on `/sales/dashboard` · slice R2 · open: Q5, Q7–Q12
>
> **قبل:** لا يوجد تقرير بهذا الشكل. الأقرب «الإيرادات حسب الخدمة» بلا مستهدف ولا نسبة إنجاز، وصفحة «المستهدفات» لا تُخرج تقريراً بخطوط الخدمة.
>
> **بعد:** تقرير واحد بفترة تختارينها (شهر، ربع، سنة، أو من شهر إلى شهر): رأس التقرير، ثم جدول بأعمدة «خط الخدمة»، «المستهدف»، «الإيراد الفعلي»، «نسبة الإنجاز»، «موقع الشاهد»، «ملاحظات»، ثم الإجمالي. يظهر على الشاشة مباشرة، ثم Excel أو طباعة.
>
> **ما تتحقق منه المراجِعة:**
>
> 1. sultan ← «التقارير» ← «تقرير أداء القسم» ← شهر: الأعمدة الستة بهذا الترتيب، وسطر لكل خدمة، ثم الإجمالي.
> 2. اضغطي «موقع الشاهد» في سطر: تفتح قائمة الفواتير الصادرة لتلك الخدمة في الفترة ومعها إشعاراتها الدائنة والمدينة، وصافيها قبل الضريبة يساوي «الإيراد الفعلي» في السطر.
> 3. خدمة ليس لها مستهدف مُدخل: «المستهدف» و«نسبة الإنجاز» يعرضان «—»، لا صفراً.
> 4. لا توجد خانة تكتبين فيها الإيراد أو المستهدف داخل التقرير. الذي يُكتب «ملاحظات» ومرجع بجانب «موقع الشاهد» فقط، وكل حفظ نسخة جديدة تبقى ظاهرة باسمك ووقته.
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
2. **«عرض سعر» on the customer file** (Q16, answered by the reviewer: (a)): the existing builder opens with the customer already chosen and the price list in front of the user. No line and no price is typed — which is what «لا يوجد خانات بناء» meant. Then, as today: «احتساب», approval when the matrix asks for it, «طباعة / حفظ PDF», «إرسال للعميل». The form and the document follow the previous program's order (below).
3. **«طلب فوترة» on the customer file, one press**: it lists the customer's orders and contracts that are ready and sends the same request the order page sends today. When nothing is ready, it opens the price list (Q17): the user picks items and quantities, the quote and the customer's acceptance are recorded in one step, and the request goes to Finance. Its lines and totals are in the quote's order. FIN §7 stays true: the invoice comes from an approved order, with nothing re-typed.
4. **After Finance has issued the invoice**, the customer's Sales owner and the Sales manager can print it, download the program's PDF and send it to the customer; each send is written in the invoice's own send log, where Finance sees it (Q18).
5. **The previous program** is «ERB القديم» in the reviewer's words — most likely the ERPNext of DECISIONS §36, from which nothing is migrated. Its «عرض سعر» document gives the order of the quote form, the quote's document and the billing request (Q14, approved; below).
6. **The request shows its route** — the reviewer's addition to Q16 (below).

**The route of the request (the reviewer's addition to Q16).** Her words are in §5: from the customer file she issues a quote or an invoice, the request says whether it must pass Procurement or goes straight to Finance, and after the approval it reaches Operations when a visit is to be scheduled. Read with Q15 and Q17, both approved: «فاتورة» there is «طلب فوترة» to Finance, and Finance issues. The route she describes is SAL §6.1's, which the sales request already walks with one number (DECISIONS §28 Q1; golden rule 6):

| What she asks | Today | Mark |
|---|---|---|
| A quote or a billing request from the customer file | Each has its own page; neither starts from the file | new: the two doors of items 2 and 3 |
| The request says whether it needs Procurement, and whether there is a visit | The sales request stores three answers — `needsProcurement` (true by default for a container sale), `needsFinanceApproval`, and `needsOperations` (true by default for every type except «رجيع أصول») — but **the form neither asks nor shows them**, and no transition reads them | change: the form asks «يحتاج توريداً من المشتريات؟» and «يحتاج زيارة من التشغيل؟», and the request's page shows the answers. For a container sale the first answer is fixed «نعم» and is shown, not asked (owner, 2026-12-16; Q51) |
| Procurement first when it needs supply | «رفع طلب إلى المشتريات» moves the same record to Procurement, then «تحويل إلى المالية للاعتماد», then Procurement's execution states (SAL §6.1, stages two to four) | exists |
| Otherwise straight to Finance | A sorting or a cleaning contract: «تحويل إلى المالية» from «التعاقد». A container sale with no supply has no Finance approval stage; Finance receives the billing request of its order | exists for the contracts. A container sale always passes through Procurement (owner, 2026-12-16), so it has no such path: C18, Q47, Q51 |
| After the approval, Operations when there is a visit | «إحالة إلى التشغيل», pressed by hand; automatic by Q28 (§3.9) | change (R4) |
| The route is shown | The request's page shows «سجل المراحل»: what has already happened. Nothing shows what comes next | new: a strip «مسار الطلب» on the request's page and beside the request in the customer file's «العقود والمستندات» — the stages this request will pass, in order, with the current one marked |

The strip is computed when the page is read, from the type's workflow in `modules/sales/workflows.ts` and the request's two answers. It stores nothing and adds no state, no number and no second record. The door on the customer file opens the service's own request form (`/sales/requests/new/:type`) with the customer chosen; a sale of price-list items with no supply and no visit is the direct sale of Q17, whose only stop is Finance. A quote keeps its link to its request (`requestId`), as today. To verify in the slice: that each of the seven types' workflows yields its strip without a table of routes written by hand.

**The layout of the quote (Q14, approved by the owner 2026-12-15).** The owner described the previous program's «عرض سعر» document; the image is not in this repository, and no name or number of it is written here. The quote form, the quote's document and the billing request of R3 follow its order:

| Part | The previous program's order | Here | Today |
|---|---|---|---|
| 1. The head | «عرض سعر» with «Quotation» under it; then the seller — name, address (district, city, region, postal code, country), mobile, «الرقم الضريبي»; the logo on the opposite side | The same order. The seller is the cooperative only (below) | The organisation's name, «عرض سعر», and one line with the number, the version, the date and the validity. No logo, tax number, address or phone |
| 2. Under a rule | On one side «تفاصيل بيانات العميل» and the customer's name; on the other «المرجع» (the quote's number), «تاريخ الإصدار», «تاريخ الانتهاء» | The same. «المرجع» is the quote's number with its version; «تاريخ الانتهاء» is the quote's `validUntil` | The customer is a salutation line |
| 3. The lines, every heading in Arabic with the English under it | # · المنتج Products (the item's name, its code under it, a description line under that) · الكمية Qty (with the unit) · سعر الوحدة Unit Price · الخصم Discount (percent and amount) · الإجمالي قبل الضريبة Total Before VAT · الضريبة % VAT% · الضريبة VAT · الإجمالي Amount | The same order, with two differences set out below: «الخصم» is on the internal form and not on the customer's copy (C19), and the price list has no item code | البند · الوحدة · الكمية · سعر الوحدة · الإجمالي · الضريبة (15%) |
| 4. The totals | «الإجمالي قبل الضريبة», «إجمالي الضريبة», «المجموع» | The same three, as a block | One sentence |
| 5. The foot | «الوصف», free text | The quote's note for the customer (`notesForCustomer`), under the label «الوصف» | The note, with no label |
| Amounts | With the riyal sign | The same | «ر.س»; that the riyal sign prints in the document's font is verified in the slice |

- **One order on three surfaces.** The builder's lines and totals, the customer's document, and the lines and totals of the billing request from the customer file (the price list picked for a direct sale — Q17) are listed in this order. Nothing is typed that is not typed today: a line is an item of the price list.
- **The seller is Eayni only** (the owner, 2026-12-15): «جمعية عيني لإعادة التدوير التعاونية», its tax number, its national address, its mobile and its logo (DECISIONS §39). Nothing of the other company or of the customer on that image is used anywhere.
- **Where the seller's data comes from.** Finance's «البيانات الرسمية للجمعية» — the setting `finance.sellerProfile` (DECISIONS §30 Q10): the legal name in Arabic and English, the tax number, the CR, the national address, the phone and the email. The Finance manager types them in «إعدادات المالية» (`/finance/settings`); they are never in the code and never in the seed. **No tax number, phone or address is committed to this repository**, and tests use made-up values that match no real registration. Sales reads them through a read Finance exports (`sellerSnapshot()` is used inside Finance only today; R6 exports it) and keeps no copy: the document sent to the customer is stored as a file when it is sent, as today, and that file is the record of what the seller's data was that day.
- **The logo** is the lockup of DECISIONS §39, already committed with the web app; it is the cooperative's public mark, not account data. The seller profile's schema has a logo field (`logoAttachmentId`) that no screen uploads yet, and §39 says the invoice's logo comes from that profile: R6 adds the upload, and a document prints the uploaded logo when there is one and the committed lockup otherwise. To verify in the slice: how the server-rendered document carries the image.
- **When the seller profile is empty or incomplete** — it is empty on every stage until the Finance manager fills it. The document prints the name from the setting «اسم الجهة» (`general.organizationNameAr`, as the quote does today) and the logo, and **leaves out the line of each missing field: no placeholder, no sample value, nothing from another company.** Whoever prepares the quote sees one notice above it, naming what is missing: «البيانات الرسمية للجمعية غير مكتملة: (الرقم الضريبي، العنوان الوطني، الجوال) — يُدخلها مدير المالية من «إعدادات المالية»». Sending is not blocked: a quotation is not a tax invoice, and a block would stop Sales on a value only Finance can type. This is provisional; the owner can ask for a block instead.
- **«الخصم» and the customer's copy.** SAL §7.3 forbids showing the customer the internal discount. The column keeps its place on the form and on the billing request, which are internal; the customer's document shows the net unit price and has no discount column (C19, Q48).
- **Prices before VAT.** On the previous program's document the unit prices had been typed VAT-inclusive (an inclusive 115 prints there as 100 before VAT). Here the price list holds prices before VAT and the VAT is added on each line (`computeLines`). The rule is not changed: «سعر الوحدة» is before VAT, and a price copied from an old document is entered without its VAT.
- **Two things the previous layout has and this system does not.** The price list has no item code (`PriceItem` has a name, a kind, a category and a unit): the document prints the item's name and the line's description and no code line, until the owner asks for codes on the price list — a new field the Sales manager would maintain. And a line stores one text (`descriptionAr`, the item's name unless the user changed it): R3 keeps the item's name on new lines, so the name and the description print as two lines; older quotes print their one text.
- The tax rate is read from each line (`vatRateBp`), not written into the heading as today's «الضريبة (15%)».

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

> **S5 — «عرض سعر» من ملف العميل، ومستند العرض** · the existing builder, opened from `/sales/customers/:id`; the document `GET /sales/quotes/:id/document` · slice R3 (the seller's read and the logo upload: R6) · open: Q14, Q16, Q19, Q20, Q48
>
> **قبل:** عرض السعر يُنشأ من «عروض الأسعار» ← «عرض سعر جديد» فقط، ثم يُختار العميل. مستند العرض فيه اسم الجمعية وجدول بالأعمدة «البند، الوحدة، الكمية، سعر الوحدة، الإجمالي، الضريبة (15%)»، بلا شعار ولا رقم ضريبي ولا عنوان.
>
> **بعد:** زر «عرض سعر» في ملف العميل يفتح قائمة الأسعار مباشرةً والعميل محدد. تختارين البنود والكميات فقط، ثم «احتساب»، ثم «طباعة / حفظ PDF» و«إرسال للعميل». المستند بترتيب البرنامج السابق: «عرض سعر / Quotation» وبيانات الجمعية وشعارها، ثم «تفاصيل بيانات العميل» و«المرجع» و«تاريخ الإصدار» و«تاريخ الانتهاء»، ثم جدول البنود بالعربية والإنجليزية، ثم المجاميع الثلاثة، ثم «الوصف».
>
> **ما تتحقق منه المراجِعة:**
>
> 1. reem ← ملف عميل ← «عرض سعر»: العميل محدد مسبقاً، والبنود تُختار من قائمة الأسعار؛ لا توجد خانة لكتابة بند أو سعر.
> 2. أضيفي «كرتون» ×10 ثم «احتساب»: الأعمدة بالترتيب «#، المنتج، الكمية، سعر الوحدة، الخصم، الإجمالي قبل الضريبة، الضريبة %، الضريبة، الإجمالي»، وتحتها «الإجمالي قبل الضريبة»، «إجمالي الضريبة»، «المجموع».
> 3. أضيفي خصماً: يظهر «الاعتماد المطلوب» كما في «عروض الأسعار» اليوم، ولا يُرسل العرض قبل الاعتماد.
> 4. «طباعة / حفظ PDF»: في نسخة العميل «سعر الوحدة» هو السعر الصافي، ولا يوجد عمود «الخصم» ولا سعر سابق. في الرأس اسم الجمعية وشعارها؛ وإذا لم تُدخل المالية «البيانات الرسمية للجمعية» بعد، يظهر لكِ تنبيه بذلك فوق المستند، ولا يُطبع مكانها أي نص بديل.
> 5. العرض نفسه يظهر برقمه في تبويب «العقود والمستندات» وفي «عروض الأسعار»: سجل واحد، لا نسختان.


> **S6 — «طلب فوترة» من ملف العميل ومسار الطلب، ثم الفاتورة بعد صدورها** · `/sales/customers/:id`, `/sales/requests/:id`, Finance's invoice page · slices R3 (the request and the route) and R6 (print, download, send) · open: Q14–Q18, Q47
>
> **قبل:** «طلب فوترة» موجود في صفحة أمر البيع وصفحة العقد فقط. صفحة الطلب البيعي تعرض «سجل المراحل» لما مضى، ولا تبيّن إلى أين يذهب الطلب بعدها. الفاتورة تصدرها المالية. المبيعات تفتح الفاتورة الصادرة وتطبع «نسخة داخلية»، ولا تستطيع إرسالها للعميل.
>
> **بعد:** «طلب فوترة» بضغطة من ملف العميل، وتظهر قائمة الأسعار إن لم يكن هناك أمر جاهز، ببنود ومجاميع بترتيب عرض السعر. نموذج الطلب يسأل: «يحتاج توريداً من المشتريات؟» و«يحتاج زيارة من التشغيل؟»، وصفحته تعرض «مسار الطلب»: المشتريات أولاً ثم المالية إن كان هناك توريد، وإلا المالية مباشرة، ثم التشغيل إن كانت هناك زيارة — بالرقم نفسه. الإصدار يبقى للمالية. بعد الإصدار يظهر لصاحب العميل ولمدير المبيعات: «طباعة»، «تنزيل PDF»، «إرسال للعميل».
>
> **ما تتحقق منه المراجِعة:**
>
> 1. reem ← ملف عميل له أمر بيع معتمد ← «طلب فوترة»: تظهر رسالة التأكيد، وبحساب shahad (المالية) يظهر الأمر في «جاهز للفوترة» مع إشعار «طلب فوترة من المبيعات».
> 2. طلب يحتاج توريداً: «مسار الطلب» يعرض «المشتريات ← المالية ← المشتريات ← التشغيل»، ويظهر الطلب بحساب nasser (المشتريات) بالرقم نفسه. طلب بلا توريد ولا زيارة: المسار «المالية» فقط، ولا يظهر في وارد المشتريات ولا التشغيل.
> 3. في شاشات المبيعات لا يوجد زر «إصدار فاتورة» ولا خانة لكتابة مبلغ الفاتورة.
> 4. بعد أن تصدر shahad الفاتورة وترفق ملفها: تفتحها reem من ملف العميل فتجد «طباعة» و«تنزيل PDF» و«إرسال للعميل»؛ والإرسال يُسجَّل بتاريخه وعنوانه في سجل الفاتورة، وتراه shahad في الصفحة نفسها.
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

The reading of «طلب للتعاون مع موردين فقط» — Sales asks Procurement to bring in a supplier for a service Sales sells, and no longer asks for general purchases through this door — is Q22. How Sales then asks for an ordinary purchase was Q23; the owner's answer («خدمات» only) opened Q44, which he answered (a): Sales raises nothing else through Procurement, and a device is asked from IT by a portal ticket, as every employee does today. The module is Procurement's: the slice is built in `erp-1-procurement` (§8, R7).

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

**N6 — Governance and BD.** DECISIONS §40 Q27 already decides this for every department, and EP1 builds it: Governance's tasks reach «مهامي» through their work source (DECISIONS §34 Q9; `gov_tasks` and `gov_actions` are registered in `modules/governance/index.ts`), Governance's and BD's notices to me show in the home page's «الإشعارات» as «إشعارات رسمية» with their read state, and the groups' own entries stay for the groups' members. BD's tasks are platform tasks and are in «مهامي» already (DECISIONS §35). **This plan adds nothing to build for those three entries.** The two points that were open are answered: «التطوير» is «تطوير الأعمال», and «الملاحظات الرقابية» (`/governance/notes`), which today shows to every employee and which Q27 does not name, is hidden outside Governance for every department (Q25, approved).

**The reviewer's answer to Q42 (2026-12-15), and what it meets.** «الملاحظات الرقابية» and «مهامي من الحوكمة» are not menu entries; they appear to the department's manager only, as notifications; and the manager presses «مقروء» — he has seen it — which counts as his signature.

| Her answer | Q25 and DECISIONS §40 Q27 | DECISIONS §34 and the code | Result |
|---|---|---|---|
| Not menu entries | The notes entry is hidden outside Governance (Q25); no personal Governance entry, tasks in «مهامي» (§40 Q27) | — | Agrees. The menu part of R8 no longer waits for Q42 |
| A note reaches the department's manager only | A note reaches the department's manager as a notification (Q25) | `registerNote` notifies the managers of the note's department (`gov.note.registered`); outside Governance a note is read by those managers and by the employee an action names (`notes.service.ts`) | Agrees for the note. A corrective action names a responsible employee, who may be a representative, is told and must reply (§34 Q14) — Q46, answered (a): he still replies, and the manager is told too |
| A task reaches the department's manager only | The task is in the responsible employee's «مهامي» (§40 Q27) | A task `GTK-…` names one or more responsible employees of the chosen department (§34 Q3, Q4). Only they, Governance and the executive read it: **the department's manager is not told of, and cannot open, a task given to his employee** (`tasks.service.ts`) | **Differs.** Today the manager is exactly the one who is not told — Q46, answered (a): the manager is added |
| As notifications, not sections | «مهامي» lists the task until it is answered | A task is answered with a text and at least one proof file, and Governance approves or returns it (§34 Q6, Q7); an action is answered with a reply | A notification alone cannot carry the reply — Q45, answered (a): the reply stays, and «مقروء» is the receipt |
| «مقروء» counts as a signature | Notices show their read state (§40 Q27) | Read state is the notification's `readAt`: opening the notice marks it, and «تحديد الكل كمقروء» counts as read (§34 Q11) | **New.** An explicit acknowledgment, written once with the name and the time in an append-only log that Governance reads. Opening a page, or «تحديد الكل كمقروء», signs nothing |

**Taken as settled** (the owner, 2026-12-15): neither entry is in the menu; a note or a task addressed to a department reaches its manager as a notification; the button «مقروء — تم الاطلاع» on the note and on the task records who pressed it and when, append-only, and Governance sees «اطّلع (الاسم) في (التاريخ والوقت)». It cannot be undone and is not the notification's read mark.

**Answered by the owner (2026-12-15): Q45 = (a) and Q46 = (a).** «مقروء» is the receipt only: a task or a corrective action stays open until the employee Governance named answers it — a task with its proof file — as DECISIONS §34 has it, and Governance sees both the acknowledgment and the reply (Q45). The department's managers are added beside the named employee, for every department: every task, note and corrective action addressed to their department notifies them, they may open it, and it asks for their «مقروء»; the named employee still finds his task in «مهامي» and answers it, so DECISIONS §34 Q3, Q4 and Q9 and §40 Q27 stand (Q46). What is new for a task is that the department's manager is told of it and may open it; he does not reply in the employee's place. The acknowledgment is Governance's: it is built in `modules/governance` and `pages/governance` on a Governance branch (R13, §8), and nothing of it is written in Sales' folders. `docs/EP_REDESIGN_PLAN.md` is not edited from this branch, and nothing in it changes: what reaches «مهامي» is as §40 Q27 has it.

**N7 — «المفوضون».** The entry is «الموظفون المفوضون» (`/financial-requests/delegates`), in the Finance group, shown to a department manager. It is where a department manager names the «الموظف المفوض» of FIN §12 — the employee who prepares drafts, uploads documents and answers completion requests while only the manager sends (DECISIONS §29 Q5); the same delegates prepare purchase-request drafts (DECISIONS §31 Q2). The plan recommends taking the entry out of the menu and keeping the role where the spec needs it: the page stays, reached from a link inside «الطلبات المالية». What «عن طريق الايميل» means is not clear and is asked, not guessed (Q26).

**N8 — «الهيكل».** The entry is «الهيكل التنظيمي» (`/hr/org-chart`, `GET /hr/org-chart`), shown to HR, department managers and the executive. The plan recommends hiding the entry and keeping the data: departments, units, positions and the `directManager` field are what approvals, «لوحة تحكم الفريق», the team scope of every permission and the reports to the direct manager run on (HR §3.1; golden rule 2). Removing the data would break them. For whom the entry is hidden is Q27.

| Menu entry | Mark | After | Built by |
|---|---|---|---|
| «مهامي من الحوكمة», «إشعاراتي من الحوكمة», «إشعاراتي من تطوير الأعمال» | change | As DECISIONS §40 Q27: tasks in «مهامي», notices in «الإشعارات»; the entries only for the groups' members | EP1 (`hr-ep1`), not this plan |
| «الملاحظات الرقابية» for someone outside Governance | remove from the menu (Q25, Q42) | A note addressed to my department reaches its manager as a notification, with «مقروء — تم الاطلاع» on its page (R13). The page stays reachable by the notification's link | R8 (the menu), R13 (the acknowledgment, Governance's) |
| «الموظفون المفوضون» | remove from the menu (Q26) | A link «المفوضون عن القسم» inside «الطلبات المالية»; the delegates already named stay | R6 (the link), R8 (the menu) |
| «الهيكل التنظيمي» | remove from the menu (Q27) | Hidden for the people Q27 names; the route, the API and every org record stay | R8 |

Read in the code, no longer "to verify": a Governance note addressed to a department notifies that department's managers (`gov.note.registered` in `registerNote`, `modules/governance/notes.service.ts`), with a link to the note's page.

> **S8 — القائمة الجانبية لمدير المبيعات، و«مقروء» على ملاحظات الحوكمة** · the menu; `/governance/notes/:id` · slices R8 (the menu, after EP1) and R13 (the acknowledgment, Governance's) · open: Q25–Q27, Q42, Q45, Q46
>
> **قبل:** يرى مدير المبيعات في قائمته: «الموظفون المفوضون»، «الهيكل التنظيمي»، «الملاحظات الرقابية»، «مهامي من الحوكمة»، «إشعاراتي من الحوكمة»، «إشعاراتي من تطوير الأعمال». الملاحظة الرقابية تُعدّ مقروءة بمجرد فتح إشعارها، ولا يُسجَّل اطلاع صريح.
>
> **بعد:** لا يظهر أي من هذه البنود في قائمته. ملاحظات الحوكمة ومهامها تصله إشعاراً، وفي صفحة الملاحظة وصفحة المهمة زر «مقروء — تم الاطلاع» يُسجَّل باسمه ووقته ويُعدّ توقيعاً؛ والرد على المهمة يبقى على الموظف الذي سمّته الحوكمة. إشعارات تطوير الأعمال في «الإشعارات» باسم «إشعارات رسمية». التفويض من داخل «الطلبات المالية». بيانات الهيكل باقية ولا تُحذف.
>
> **ما تتحقق منه المراجِعة:**
>
> 1. sultan: البنود الستة غير موجودة في القائمة.
> 2. bassam (الحوكمة) يسجّل ملاحظة رقابية على قسم المبيعات: يصل sultan إشعار بها دون صفحة باسم الحوكمة في قائمته. يفتحها ويضغط «مقروء — تم الاطلاع»: يظهر لـbassam اسم sultan ووقت اطلاعه، ولا يمكن التراجع عنه. فتح الصفحة وحده لا يسجّل اطلاعاً.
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
| …after the service, the follow-up and the purchase | The hand-over is a **button**, «إحالة إلى التشغيل», pressed by the request's owner, the Sales manager or Procurement, from «تم الإنجاز» or from «تمت موافقة العميل». Nothing moves or reminds by itself | change | (1) An automatic hand-over once Procurement has received the containers (Q28, answered: (a)) |
| Operations receives the request | Yes: it appears in Operations' intake over the source record (`/ops/requests`, `salesOpsPort`), with no second number | exists | — |
| …and contacts the customer | Operations' row is built by `modules/sales/opsPort.ts`: the customer's name and file, and a contact only from `details.contactPersonName`, `contactPhone` or `mobile`. **The container-sale form has none of these fields**, so Operations gets no name and no number to call. No step records that the customer was contacted | new | (2) The contact on the request; (3) a logged «تم التواصل مع العميل» step |
| …to set the visit time | «جدولة الزيارة» needs one date, `scheduledVisitAt`; Operations has 3 business days to reach «مجدول» (SAL §6.1; DECISIONS §28 Q10, provisional) | exists | — |
| Sales sets the number of visits | `containerSaleDetailsSchema` (region, type, size, count, colour, dimensions, request date, agreed price, notes) has **no visit count**. The only «عدد الزيارات» is on the cleaning contract, and the facts the port shows Operations do not include it | new | (4) The field on the request; (5) the count shown to Operations |
| Operations schedules them | A request can hold several visits, and the last one completes the Operations stage. Nothing compares the visits scheduled with a number Sales set | new | (6) "Scheduled 2 of 4" on both sides, and the stage complete only when the count is met or Operations gives a reason |
| Contracts | For a periodic contract it is **Sales** that enters the dates today (`salesContracts.schedule[]`); Operations opens a visit against a planned date, and a finished visit marks it «تم» (DECISIONS §28 Q13; SAL §7.4) | conflict C6 | (7) Whether contracts follow the same rule — Q31 |

**What the plan recommends.**

- **On the sales request (Sales, R4):** two additions to the container-sale form — «عدد الزيارات» and «جهة الاتصال في الموقع», chosen from the customer's contacts in the customer file (SAL §4.1; no second copy of a phone number). The port passes both to Operations.
- **The moment of the hand-over (Q28, answered by the reviewer: (a) — «عند انتهاء المشتريات من استلام الحاويات»).** The request goes to Operations by itself when Procurement records the full receipt of the containers. That receipt already moves the sales request to «تم الإنجاز»: Procurement's «تم الاستلام» fires the request's `execution_done` with the receipt form and the delivery day (`modules/sales/prcPort.ts`), so the hand-over is one automatic transition after it. A partial receipt leaves the request at «قيد المعالجة» and hands nothing over. **2026-12-16:** a container sale always passes through Procurement (the owner's ruling), so this receipt is the one trigger; the hand-over at «تمت موافقة العميل», written here for a request with no purchase, is not used for it (Q47, Q51). The button stays for a re-send after Operations rejects.
- **In Operations (Operations, R5):** the request shows the contact and the count; a logged entry «تم التواصل مع العميل» (who, when, the outcome) before or with the first date; visits are scheduled up to the count, and both departments see «جُدول 1 من 4». Operations cannot change the count; Sales cannot change a visit's date. A change to the count after the hand-over goes back through the existing "change after the record left Sales" transition, with its reason.
- **No new state and no second record.** The request keeps its number, its states and its log (golden rule 6; DECISIONS §28 Q1).

**The reviewer's four steps of the service (2026-12-16) and the owner's rulings.** Her words are verbatim in §5. Against today's flow, numbered on from the table above:

| Her step | Today | Mark | What is missing |
|---|---|---|---|
| 1. A quote to the customer, in which he approves the sizes, the colours, the type and the materials | The request holds «نوع الحاوية», «الحجم», «العدد», «اللون» and «المقاسات» — SAL §5.1's list, all free text but the count (`containerSaleDetailsSchema`) — and **no «المواد»**. A quote can be linked to the request (`requestId`), but a quote line is an item of the price list, a quantity and a discount, with an optional description of 300 characters (`quoteLineSchema`), and **the customer's document prints the lines and the totals and nothing of the request**. The customer accepts a price; the specification he agreed to is on a record he never sees | new | (8) «المواد» on the request (Q52); (9) the quote of a container sale prints «مواصفات الحاوية»; (10) the specification is closed by the customer's acceptance |
| 2. After his approval the request moves to Procurement, which starts the work with the supplier who designs the container | «رفع طلب إلى المشتريات» from «تمت موافقة العميل». `needsProcurement` is true by default for the type and may be sent false, and the workflow lets a container sale go from «تمت موافقة العميل» to Operations with no purchase | change | (11) **A container sale always passes through Procurement** (owner, 2026-12-16): the answer is fixed and that path closes for the type (Q47, Q51) |
| 3. When the work is finished and delivered, a request is raised to receive the container from the supplier | Read as Procurement's receipt: «تم الاستلام» with the receipt form and the delivery day, on the same record (SAL §5.1 «إرفاق نموذج الاستلام وتاريخ التسليم»; PRC §5; `prcPort.ts`), which also registers the containers in Operations' registry (DECISIONS §31) | exists, as read | Nothing, unless she means a second request — a vehicle sent to collect the container from the supplier — which would be new and Operations' (Q53) |
| 4. After all of it, a request to Operations: this customer has a container to be delivered on the set date, and Operations contacts him to arrange the visits | The automatic hand-over of Q28, with the contact and the visit count of items (2)–(6). **No delivery date reaches Operations**: a container sale has «تاريخ الطلب» only, which is what Operations' row shows as the requested date; the day Procurement received the containers is stored on the request (`procurement.deliveryDate`) and is not passed | new | (12) «موعد التسليم للعميل» on the request, passed to Procurement and to Operations (Q53) |

**What the rulings add to the slices** — the plan's recommendations, approved by the owner on 2026-12-16 (Q51–Q53). Nothing of it is built yet.

- **«يحتاج توريداً» is not a question for a container sale (R3 the form, R4 the hand-over; Q51).** The form R3 builds asks it for the types whose route has an optional Procurement stage — the sorting and the cleaning contracts — and shows «يمر بالمشتريات» as a fact on a container sale. The API refuses `needsProcurement: false` on a new or an edited container sale. The automatic hand-over to Operations has one trigger, Procurement's full receipt, and «إحالة إلى التشغيل» is no longer offered from «تمت موافقة العميل» for the type. A container sale already recorded with no supply keeps the path it is on; nothing is back-filled. Every container sale therefore meets Finance's approval inside Procurement's stage (SAL §6.1, stage three), which is what Q47 asked about.
- **«المواد» (R4; Q52).** One more field on the container-sale form, read as what the container is made of, free text like the type, the size and the colour: no list is invented.
- **«مواصفات الحاوية» on the quote (R4, on the document R3 lays out; Q52).** When a quote is linked to a container-sale request, the quote form shows the request's specification — type, size, dimensions, colour, material, count — read-only above the lines, and the customer's document prints it as a block above the lines. The values are copied onto the quote when it is sent, as an issued document keeps its own copy (golden rule 2), so a later edit of the request does not change what the customer accepted. It adds no price, no discount and no previous price to his copy (SAL §7.3). From «تمت موافقة العميل» the specification fields of the request are read-only: the lock DECISIONS §20 already applies once the request leaves Sales starts one step earlier for this type, so what the customer accepted is what Procurement orders.
- **«موعد التسليم للعميل» (R4; R5 shows it; Q53).** A date on the container-sale form under the key the rental already uses, `requestedDeliveryDate`, which both ports already read: Procurement sees it as «تاريخ التسليم المطلوب», its need date, and Operations' row takes it as the requested date in place of «تاريخ الطلب». It may be empty when the request is opened and is required before «رفع طلب إلى المشتريات», so it is always there when the hand-over fires. Sales changes it; after the hand-over a change goes through the existing "change after the record left Sales" transition with its reason, and Operations is told. Operations is also shown the day Procurement received the containers. Operations edits neither.

> **S9 — طلب «بيع حاويات» وإحالته إلى التشغيل** · `/sales/requests/new/containerSale`, `/sales/requests/:id`, and in Operations `/ops/requests`, `/ops/requests/:type/:id` · slices R4 (Sales' side) and R5 (Operations' side) · open: Q28–Q32, Q47, Q51–Q53 (Q51–Q53 approved by the owner, 2026-12-16)
>
> **قبل:** نموذج «بيع حاويات» ليس فيه «عدد الزيارات» ولا جهة اتصال. الإحالة إلى التشغيل بزر يدوي. يصل التشغيل إشعار ويجدول موعداً واحداً، ولا يرى رقماً يتواصل به ولا عدد الزيارات، ولا يسجل أنه تواصل مع العميل. وليس في النموذج «المواد» ولا «موعد التسليم للعميل»، وعرض السعر لا يطبع مواصفات الحاوية، ويمكن تسجيل الطلب بلا توريد.
>
> **بعد:** المبيعات تحدد «عدد الزيارات» و«جهة الاتصال في الموقع» و«المواد» و«موعد التسليم للعميل». عرض سعر بيع الحاويات يطبع «مواصفات الحاوية» (النوع، الحجم، المقاسات، اللون، المواد، العدد) ليعتمدها العميل مع السعر. الطلب يمر دائماً بالمشتريات، ولا يُسأل «يحتاج توريداً من المشتريات؟». عند تسجيل المشتريات استلام الحاويات كاملة يُحال الطلب إلى التشغيل تلقائياً مع إشعار. التشغيل يرى العميل ورقم التواصل وعدد الزيارات وموعد التسليم، يسجل «تم التواصل مع العميل»، ثم يجدول الزيارات حتى العدد المحدد. الطرفان يريان «جُدول 1 من 4».
>
> **ما تتحقق منه المراجِعة:**
>
> 1. reem ← «الخدمات» ← «بيع حاويات»: الخانتان «عدد الزيارات» و«جهة الاتصال في الموقع» موجودتان وتُحفظان مع الطلب.
> 2. nasser (المشتريات) يسجّل استلام الحاويات كاملاً: ينتقل الطلب إلى التشغيل دون ضغط زر، ويصل khalid (مدير التشغيل) إشعار بالطلب. الاستلام الجزئي لا يحيله.
> 3. khalid يفتح الطلب من وارد التشغيل: يظهر اسم العميل ورقم التواصل وعدد الزيارات.
> 4. fahad يسجل «تم التواصل مع العميل» ثم يجدول الزيارة الأولى: يصل reem إشعار بالموعد، وصفحة الطلب في المبيعات تعرض «جُدول 1 من 4».
> 5. بحساب fahad لا يمكن تعديل عدد الزيارات، وبحساب reem لا يمكن تعديل موعد زيارة.
> 6. reem ← نموذج «بيع حاويات»: الخانتان «المواد» و«موعد التسليم للعميل» موجودتان، ولا يوجد سؤال «يحتاج توريداً من المشتريات؟»، وصفحة الطلب تعرض «يمر بالمشتريات». لا يُرفع الطلب إلى المشتريات قبل إدخال موعد التسليم.
> 7. reem ← عرض سعر مرتبط بطلب بيع حاويات ← «مستند العميل»: يظهر جدول «مواصفات الحاوية» فوق البنود، بلا خصم ولا سعر سابق. بعد «تمت موافقة العميل» لا تُعدَّل المواصفات في الطلب.
> 8. nasser يرى «تاريخ التسليم المطلوب» في الطلب لدى المشتريات، وkhalid يرى «موعد التسليم للعميل» في وارد التشغيل بعد الإحالة، ولا يستطيع أي منهما تعديله.

### 3.10 P1 — the representative sees his own data; a repeated customer names the employee (screen S10)

**Reading of «البيانات التي أدخلها».** The system's rule is the responsible employee — «الموظف المسؤول», `ownerUserId` — and not the person who typed the record: SAL §15 gives the representative «متابعة العملاء المسندين إليه», and SAL §8.1 lets the manager distribute and move customers. The two rules differ in two cases: a customer the manager registered and gave to the representative (he sees it though he did not enter it), and a customer he entered that the manager moved to a colleague (he no longer sees it). The plan keeps the responsible-employee rule and asks (Q33).

**The reviewer's answer (2026-12-15) was (b)** — the records he typed himself — against SAL §15 and the plan's recommendation; C17 sets out what it would do. Asked again, **she described on 2026-12-16 how customers are assigned** (verbatim in §5): from Customer Service to the Sales manager, from him to the representative, who sees «عميل جديد مسند من مديره المباشر»; and a customer moved from one representative to another. That is the manager's assignment of SAL §8.1 and SAL §15's «العملاء المسندين إليه», not "typed by him". **The owner ruled the same day: Q33 = (a), «الموظف المسؤول»; SAL §15 stands, and her (b) was a misunderstanding. R12 no longer waits**: the scope test, the sentence of a duplicate, and two additions taken from her description (below). The rest of the representative's view (§3.11–§3.13, §3.16) is R10.

**The scope today.** §2.2: enforced on the server on every Sales list, file and counter that was read. One gap was found, the Customer Service queue (§3.14).

**A second gap, found while building R10 (2026-12-16).** A list's filter was built by spreading the caller's scope and then assigning, on the same object, the filter the address asked for. For a representative the scope's key is `ownerUserId` (`assigneeUserId` on a lead), so `?ownerUserId=` with a colleague's id typed in the address replaced his scope: he read her customers, opportunities and quotes, and with `assigneeUserId` her leads. The reading of §2.2 missed it: it read each list under its own scope and never with a second person's id in the address, which is the case R12's test names.

- **Fixed in R10**, in the lists of Sales and of the customer file: a condition the caller asks for is added beside his scope and never replaces its key. The scope functions are unchanged. The pipeline's employee filter, which matched no one — an aggregation does not cast the id — now works for the manager. Requests and contracts were not affected. R10's test asks, as one representative, for the other by id on the five lists and gets nothing of hers; the manager's same filter returns her rows.
- **In Finance's module, fixed on Finance's own branch:** `GET /finance/invoices?ownerUserId=` replaced a representative's scope the same way (`invoiceListFilter`), so a representative read a colleague's invoices. Checked on 2026-12-16 with a throw-away test that was not committed. Sales' own figures were not affected: «مؤشرات الأداء», the dashboard and «مستندات المبيعات المحققة» force the employee to the caller. It is not changed from this worktree: it is Finance's file. **The owner ruled Q54 (a) on 2026-12-16**: one commit with its test on `finance-invoice-list-scope`, opened inside `erp-1-finance` from the latest `main`. The employee filter and the search are conditions under `$and`, beside the scope; the three reads Sales takes through the same filter — `invoiceFacts`, `revenueFacts`, `collectedInvoiceFacts` — are in the test, and the Sales manager, Finance and the executive still filter by employee. It merges alone, on the owner's approval.
- The other lists that take a person's id in the address were read on the same day — sales requests, tickets, tasks, the audit log: their scope is an `$or` or another key, so the filter narrows and cannot replace it.

**The duplicate today** (`checkDuplicate` and `createCustomer` in `modules/crm/service.ts`; DECISIONS §20 «Duplicates»). The check runs while the user types and again on save, on the normalised Arabic name, the normalised phone, and the party's CR, unified and VAT numbers — the one party master of FIN §8. The same official number always blocks. The same name or phone blocks a representative with one sentence only, «هذه الجهة مسجلة لدى موظف آخر — راجع مدير القسم», and the code says why: a representative never learns who holds the other file. A match among his own customers shows its file number. A manager sees the match and may confirm a genuinely different organisation.

| Piece | Mark | Today | Change |
|---|---|---|---|
| The scope | exists | Enforced on the server (§2.2) | One test that proves it everywhere (below) |
| The sentence of a duplicate | change | No name | The responsible employee's name, and nothing else of that file (C12, Q34) |
| The block on the same official number; the manager's view | exists | DECISIONS §20 | unchanged |

**The sentence.** «هذه الجهة مسجّلة لدى الموظف (الاسم) — راجع مدير القسم». The answer carries the employee's display name only: no file number, no phone, no status, no contact, no link, and not which field matched. When the matching file has no Sales employee responsible for it — a file Customer Service opened, for example — the sentence stays today's (Q34).

**The proof on the server (R12).** One API test walks, as representative A against representative B's records: every list (customers, leads, opportunities, requests, quotes, contracts, invoices, tasks, discussions); every file by its id; every search box with the name of B's customer; every home and dashboard link with `ownerUserId=B` put in by hand; the KPI and target endpoints with `userId=B`; the reports and the export builder. Expected each time: an empty list, "not found", A's own numbers, or 403 — never B's data. The same walk as the manager expects the department's data. The test is written for the rule the owner approved on 2026-12-16: the responsible employee.

**The newly assigned customer (owner, 2026-12-16; R12).** Her four points against today:

| Her point | Today | Mark | Change |
|---|---|---|---|
| 1, 2. From Customer Service to the Sales manager, and from him to the representative | The lead's route (CS §6.8; SAL §3): the Sales managers are told of the referral, the manager assigns, and the representative is told (`crm.customer.assigned`). Transferred requests `TRF-…` follow the same route in R11 (Q39, Q40) | exists | — |
| 3. The representative sees that he has a new customer assigned by his manager, in a different colour that goes once he deals with it, «او اي طريقة تنبيه مناسبة» | He is notified in the three cases — the manager assigns him a lead, registers a customer in his name, or moves a customer to him. **Nothing on the list or on the file marks the record**: once the notification is read, an assignment nobody touched looks like any old customer | new | The badge «جديد» and a tinted row until his first action (Q50) |
| 4. A customer taken from one representative and given to another: an internal notification is enough | `transferCustomers` tells both — the new one «إسناد عميل إلى موظف», the previous one that the customer moved — one notification per batch per person, with the reason (SAL §14 item 16) | exists | Nothing is built; R12's test asserts both notifications |

**«أول تعامل» — the recommendation (Q50).** The mark is on a customer, or a lead, whose responsible employee was set by someone else: the manager's assignment of a lead, a customer registered in the representative's name, a transfer. It stays until **the first action that employee records on it after the assignment** — an entry in the communication log, a follow-up date, an opportunity, a quote or a service request for it, an edit of the file; for a lead, a change of its state or its registration as a customer. Opening the file does not clear it: a look is not «تعامل», and a mark that goes at a look tells the manager nothing. The mark belongs to the record, not to the reader, so the manager sees the same badge on his list — that is how he knows an assignment was not picked up. A record the representative registered himself never shows it. It is read from two dates written on the record, at the assignment and at the first action; assignments made before the slice carry neither and show no mark, and nothing is back-filled. The badge and the tint go together, because a colour alone is not readable by everyone. The other reading, (b), clears the mark when he opens the file, like an unread message; it is simpler and is taken if the owner prefers it.

> **S10 — «العملاء» للمندوب: النطاق، ورسالة التكرار، وشارة «جديد»** · `/sales/customers`, `/sales/leads`, the dialog «عميل جديد / فرصة بيعية جديدة» · slice R12 · open: Q34, Q50 (Q33 ruled by the owner: (a); Q50 approved by him, 2026-12-16)
>
> **قبل:** المندوب يرى العملاء الذين هو الموظف المسؤول عنهم فقط. وإذا أدخل جهة مسجلة لدى زميله تظهر: «هذه الجهة مسجلة لدى موظف آخر — راجع مدير القسم»، بلا اسم. والعميل الذي يسنده إليه المدير يصله عنه إشعار فقط، ولا يميّزه شيء في القائمة.
>
> **بعد:** النطاق كما هو، ومثبت باختبار على الخادم لكل قائمة وبحث وبطاقة. رسالة التكرار تذكر اسم الموظف فقط: «هذه الجهة مسجّلة لدى الموظف (الاسم) — راجع مدير القسم»، بلا رقم الملف ولا أي بيانات أخرى. العميل أو العميل المحتمل الذي أسنده المدير حديثاً يظهر بشارة «جديد» وصف مظلل حتى أول إجراء يسجله المندوب عليه.
>
> **ما تتحقق منه المراجِعة:**
>
> 1. reem ← «العملاء»: لا يظهر أي عميل مسؤوله majed، والبحث باسم أحد عملائه لا يعطي نتيجة.
> 2. reem ← «عميل جديد / فرصة بيعية جديدة» ← اكتبي «مصنع الشرق للحديد» (مسجل لدى موظف آخر في العينات): تظهر الرسالة وفيها اسم الموظف، ولا يظهر رقم الملف ولا الهاتف ولا الحالة، ولا يُحفظ ملف جديد.
> 3. اكتبي «شركة الخليج» (من عملاء reem): يظهر التحذير ومعه رقم ملفها هي، كما اليوم.
> 4. انسخي رابط ملف عميل من حساب majed وافتحيه بحساب reem: «غير موجود».
> 5. بحساب sultan: يرى الملفين، وعند التكرار يرى الملف المطابق كما اليوم.
> 6. sultan ينقل عميلاً من majed إلى reem مع السبب: يصل reem إشعار «إسناد عميل إلى موظف» ويصل majed إشعار بالنقل. في قائمة reem يظهر العميل بشارة «جديد» وصف مظلل، ولم يعد يظهر في قائمة majed.
> 7. reem تفتح الملف فقط: الشارة باقية. تسجل تواصلاً في «سجل التواصل» (أو موعد متابعة أو فرصة أو عرض سعر): تختفي الشارة عندها وعند sultan.
> 8. sultan يسند إلى reem عميلاً محتملاً وارداً من خدمة العملاء: يظهر لها في «العملاء المحتملون» بشارة «جديد» حتى تغيّر حالته أو تسجله عميلاً. العميل الذي تسجله reem بنفسها لا تظهر عليه الشارة.

### 3.11 P2 — no total revenue and no expenses for the representative (screen S11)

**Where a revenue or an expense figure can reach a representative today.**

| Place | What he gets today | Mark |
|---|---|---|
| The dashboard's block «الإيرادات والمصروفات والميزانية» | The page draws it for every caller. For a representative the server sends his own sales under the label «إيرادات القسم», and nothing for «المبالغ المصروفة» — the department's spending is already withheld from him in `salesDashboard` | remove for the representative, on the screen and in the API's answer |
| The card «إجمالي الإيرادات» on the dashboard, and the same cell on the «مؤشرات الأداء» board | His own invoiced sales (the figure is computed with him as owner), under a label that says "total" | change: the label |
| «مؤشرات الأداء»: the revenue KPI against his target | His own | exists |
| «الفواتير والتحصيل», and the collection cards on his dashboard | The invoices of his own customers and their amounts | exists (P5 ✓) |
| The customer file's link to Finance's statement, and the menu entry «كشف حساب عميل» | His own customers' statements: `finance.invoices:view` is own for a representative, and the server's scope was checked when the entry was added (DECISIONS §41.2) | exists; still walked by the test of §3.10 |
| «التقارير», the export builder, Finance's revenue reports | Refused on the server: he holds none of the three grants | exists |
| The department's spending, budgets, the performance report of §3.4 | Not served to him | exists |

So the department's totals and its spending are **not** sent to a representative today. What the reviewer saw is a block and two labels that read as if they were. The plan fixes both sides:

1. **The API** stops sending the `budget` object to a caller whose scope is own, and the page draws the block only when it is there. Nothing depends on the screen hiding it.
2. **The labels.** For a representative no number is labelled «إجمالي» or «القسم» — the reviewer's reply to Q36 says the same of «مؤشرات الأداء»: «لا تظهر الإجمالي للقسم». His own invoiced sales appear once, as «المبيعات المحققة», beside his target (Q35, re-read after Q36; provisional), and it is the one figure of §3.16.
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
> 3. اضغطي رقم «المبيعات المحققة»: تفتح فواتير عملائها هي فقط ومعها إشعاراتها الدائنة والمدينة، وصافيها قبل الضريبة يساوي الرقم.
> 4. reem لا يظهر لها «التقارير» في القائمة، وفتح رابطه مباشرةً يُرفض.
> 5. بحساب sultan: اللوحة كاملة، وفيها القسم المالي للقراءة فقط.

### 3.12 P3 — «مؤشرات الموظف» merged into «مؤشرات الأداء» (screen S12)

**The reviewer's answer (2026-12-15): (c)** — the screen she means is «مؤشرات الأداء» itself, and she attached it: these indicators are the representative's only, no department total shows, and the single representative's target shows on the same page («هذه المؤشرات للمندوب فقط لا تظهر الإجمالي للقسم، مستهدف المندوب الواحد تظهر في نفس صفحة مؤشرات الاداء»). So «مؤشرات الأداء» is the representative's one place, and what is wrong on it today is what reads as a department figure.

A representative meets the same figures of his own in three places today:

| Place | What it shows him |
|---|---|
| «مؤشرات الأداء» (the page's title is «مؤشرات الأداء الرئيسية») | The five KPIs of SAL §11 with their targets — the first card is titled «إجمالي الإيرادات», though for him it is his own sales — and a board with «المستهدف الشهري», «المبيعات المحققة», «نسبة الإنجاز», «المتبقي لتحقيق المستهدف». His sales are on the page twice, once under a title that reads as the department's total |
| «لوحة تحكم المبيعات», the group «مؤشرات الموظفين» | One row — himself: the monthly target, the achieved sales, % achieved, open tasks, scheduled visits and meetings |
| «المستهدفات» | His target cells, each with the achieved amount and % — and the achieved amount there is computed another way, so it can differ from the first page (§3.16) |

| Piece | Mark | Change |
|---|---|---|
| «مؤشرات الأداء» for the representative | change | No card titled «إجمالي الإيرادات» is drawn for him. His sales appear once, on the board, as «المبيعات المحققة» beside «المستهدف الشهري», «نسبة الإنجاز» and «المتبقي لتحقيق المستهدف» (Q35). The page gains the date and the reason of his target's last change, and the two numbers only his dashboard row had — «المهام المفتوحة» and «الزيارات والاجتماعات المجدولة». It stays his own figures only: the server forces the employee to the caller. The other four KPIs stay as they are |
| His target against his actual | exists | On the same page, as the reviewer asks and as SAL §15 gives him («متابعة المهام والمستهدفات الخاصة به») |
| The group «مؤشرات الموظفين» on a representative's dashboard | remove for the representative | Not drawn, and not sent, for a caller whose scope is own: it repeats «مؤشرات الأداء». The manager keeps it — for him it compares the team (SAL §13). Both pages stay for the representative (Q37, re-read after Q36; provisional) |
| «المستهدفات» in the representative's menu | remove from his menu | Provisional recommendation after Q36: it does not stay. His target is on «مؤشرات الأداء», and two pages for one target is how the reviewer met two different achieved amounts. The owner approved the same on Q43; the address keeps answering him (§3.15) |
| The achieved amount | change | One figure on every page (§3.16) |


> **S12 — «مؤشرات الأداء» للمندوب** · `/sales/kpi` · slice R10 · open: Q35–Q37, Q43
>
> **قبل:** في «مؤشرات الأداء» بطاقة باسم «إجمالي الإيرادات» — وهي مبيعات المندوب نفسه — وتحتها اللوحة وفيها «المبيعات المحققة»: الرقم نفسه مرتين، مرة باسم يوحي بأنه إجمالي القسم. وأرقامه تتكرر في سطر «مؤشرات الموظفين» داخل «لوحة تحكم المبيعات» وفي صفحة «المستهدفات»، و«المحقق» في «المستهدفات» يُحسب بطريقة أخرى فيختلف.
>
> **بعد:** «مؤشرات الأداء» هي المكان الواحد لأرقام المندوب. لا بطاقة باسم «إجمالي الإيرادات»؛ مبيعاته تظهر مرة واحدة باسم «المبيعات المحققة» بجانب «المستهدف الشهري» و«نسبة الإنجاز» و«المتبقي لتحقيق المستهدف»، ومعها تاريخ آخر تعديل للمستهدف وسببه، و«المهام المفتوحة» و«الزيارات والاجتماعات المجدولة». لا رقم للقسم ولا قائمة لاختيار موظف آخر.
>
> **ما تتحقق منه المراجِعة:**
>
> 1. reem ← «مؤشرات الأداء»: يظهر مستهدفها الشهري والمحقق ونسبة الإنجاز والمتبقي، ورقما «المهام المفتوحة» و«الزيارات والاجتماعات المجدولة».
> 2. لا توجد بطاقة باسم «إجمالي الإيرادات»، ولا قائمة لاختيار موظف، ولا أي رقم للقسم أو لـmajed. وفي «لوحة تحكم المبيعات» لا توجد مجموعة «مؤشرات الموظفين».
> 3. «المبيعات المحققة» هنا هي الرقم نفسه الذي يراه sultan لـreem في «المستهدفات» للشهر نفسه (S16).
> 4. شهر ليس لها فيه مستهدف: يظهر «—»، لا صفر.
> 5. sultan يعدّل مستهدف reem ويكتب السبب: يصلها إشعار، والضغط عليه يفتح «مؤشرات الأداء» وفيها المستهدف الجديد وتاريخ تعديله وسببه.


### 3.13 P4 — filtering the customers by opportunities, leads and status (screen S13)

**Today** (`CustomersPage.tsx`, `listCustomersQuerySchema`). The list filters by «حالة العميل» (the five of SAL §4.2: عميل نشط / عميل محتمل / عميل غير مهتم / عميل متعاون / عميل متوقف عن التعامل), by source, by classification, by tag, by follow-up due, and by «محالون من خدمة العملاء»; the manager also filters by employee. It has no filter that reads the customer's opportunities.

| Filter | Mark | Today | Change |
|---|---|---|---|
| «حالة العميل» | exists | A select with the five statuses | none |
| «الفرص البيعية» | new | none | «له فرصة مفتوحة», and the opportunity's stage (the eight of SAL §4.2), read from the opportunities themselves |
| «العملاء المحتملون» | change (Q38: (a), provisional) | «محالون من خدمة العملاء» shows the customers that came from a Customer Service lead | The filter is named «العملاء المحتملون» and selects the customers that were registered from a lead. The page «العملاء المحتملون» stays for the leads not yet registered |
| «متبقي التفاصيل الداخلية» | exists | The other columns, filters and the file's tabs | Unchanged: nothing is removed from the list or the file |

**The reviewer's answer (2026-12-15):** «جمعها في صفحة واحدة», followed by the note's own sentence again. The owner reads it: the one page is «العملاء», with the three filters.

- **The plan's reading of «مع مراعاة الاحتفاظ بمتبقي التفاصيل الداخلية»:** the three filters are added and nothing is taken away. The list keeps its other columns and filters; the file keeps its tabs; «الفرص البيعية» and «العملاء المحتملون» stay as pages, each with what only it holds — the stages board, the expected value and the lost reason of an opportunity; the assignment and the 24 hours of a lead. «في صفحة واحدة» is read as "I filter the three from one place", not as "the two other pages go": removing them would take out entries the first set names under «العملاء» (N3), and the board SAL §4.2 asks for.
- **Which option «العملاء المحتملون» is: (a)** — the customers that came from a lead. (c), the status «عميل محتمل», would repeat the status filter that stands beside it. (b) would put a second kind of record in the list: a lead that is not yet a customer has no file, no status and no opportunities to filter by.
- **Provisional**, because her reply does not choose between the three in words. No new question is opened: (a) builds what the plan already had. If she meant the leads themselves inside the page, the build changes, and it is asked then.


The filters combine, run on the server inside the caller's scope, and are the same control for the representative and the manager — the scope is what differs.

**As built (R10, 2026-12-16).** «الفرص البيعية» is one control: «الكل», «له فرصة مفتوحة», then the eight stages. It answers with the customers of the opportunities the caller sees in «الفرص البيعية», each once: a customer with two open opportunities is one row, so the number is of customers, not of opportunities. A caller who cannot read opportunities is refused. «العملاء المحتملون» keeps its address (`referredFromCs`), so the dashboard's card that opens it still does; the card's own label is not changed by this slice.

> **S13 — قائمة «العملاء»: الفرز** · `/sales/customers` · slice R10 · open: Q38
>
> **قبل:** التصفية بحالة العميل والمصدر والتصنيف والوسم والمتابعة المستحقة و«محالون من خدمة العملاء». لا توجد تصفية بالفرص البيعية.
>
> **بعد:** صفحة واحدة هي «العملاء»، وفيها ثلاث تصفيات متجاورة: «الفرص البيعية» (له فرصة مفتوحة، ومرحلة الفرصة)، «العملاء المحتملون» (من سُجّل من عميل محتمل)، «حالة العميل». بقية الأعمدة والتفاصيل كما هي، وصفحتا «الفرص البيعية» و«العملاء المحتملون» باقيتان بتفاصيلهما.
>
> **ما تتحقق منه المراجِعة:**
>
> 1. reem ← «العملاء» ← «الفرص البيعية» ← «له فرصة مفتوحة»: القائمة هي عملاء الفرص المفتوحة الظاهرة لها في «الفرص البيعية». العميل الذي له فرصتان مفتوحتان يظهر مرة واحدة، فالعدد عدد العملاء لا عدد الفرص.
> 2. «العملاء المحتملون»: تظهر العملاء الذين سُجّلوا من عميل محتمل. ومن لم يُسجَّل بعد ما زال في صفحة «العملاء المحتملون» كما اليوم.
> 3. «حالة العميل» ← «عميل محتمل»: الحالات الخمس كما هي والعدد يطابق. اجمعي تصفيتين (فرصة مفتوحة + عميل نشط): النتيجة تحقق الشرطين معاً.
> 4. الأعمدة والتبويبات التي كانت في القائمة والملف قبل التغيير ما زالت كلها، و«الفرص البيعية» بلوحة مراحلها كما هي.
> 5. كل النتائج من عملاء reem فقط؛ وبحساب sultan التصفيات نفسها على عملاء القسم.


### 3.14 P6 — what comes from Customer Service: Customer Service → the Sales manager → the representative (screen S14)

Two different records come from Customer Service to Sales, and today they follow two different routes. **Q39, answered by the reviewer (2026-12-15): (c)** — both follow the one route of the note. With Q40 and Q41 approved by the owner, R11 has every answer.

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

The five marks. The reviewer confirmed the reading of the first two (Q42): «الرقابة» is «الملاحظات الرقابية» and «الحوكمة» is «مهامي من الحوكمة»; neither is a menu entry for anyone outside Governance, and what they carry goes to the department's manager (§3.8).

| The reviewer's word | The entry | Mark | After | Built by |
|---|---|---|---|---|
| «الرقابة» | «الملاحظات الرقابية» `/governance/notes` | remove from the menu | As §3.8: hidden outside Governance (Q25, Q42); a note reaches the department's manager, not the representative | R8 |
| «الحوكمة» | «مهامي من الحوكمة» `/governance/my-tasks` | remove from the menu | No entry (DECISIONS §40 Q27; Q42). A task Governance gives a representative by name still reaches his «مهامي», and his manager is told of it too (Q46, answered: (a)) | EP1 |
| «إشعار الحوكمة» | «إشعاراتي من الحوكمة» `/governance/my-notices` | remove from the menu | In «الإشعارات» as «إشعارات رسمية» (DECISIONS §40 Q27) | EP1 |
| «تطوير الأعمال» | «إشعاراتي من تطوير الأعمال» `/bd/my-notices` | remove from the menu | The same (DECISIONS §40 Q27) | EP1 |
| «المستهدفات» | «المستهدفات» `/sales/targets` | remove from the representative's menu | His own target stays visible inside «مؤشرات الأداء» (§3.12) | R8 (the menu), R10 (the target inside «مؤشرات الأداء») |

**Does the representative still see his own target?** Yes: inside «مؤشرات الأداء», with the achieved sales, %, the remainder, and the date and reason of the last change. The entry leaves his menu; his right does not (SAL §15). The address `/sales/targets` keeps answering him with his own targets and sends him to «مؤشرات الأداء» for the same month, so the notifications already stored keep working; new notices of a changed target link to «مؤشرات الأداء». The manager keeps «المستهدفات» as it is.

> **S15 — القائمة الجانبية للمندوب** · the menu · slice R8, after EP1 · open: Q42, Q43, Q46
>
> **قبل:** يرى المندوب في قائمته: «الملاحظات الرقابية»، «مهامي من الحوكمة»، «إشعاراتي من الحوكمة»، «إشعاراتي من تطوير الأعمال»، «المستهدفات».
>
> **بعد:** لا يظهر أي من الخمسة. مستهدفه داخل «مؤشرات الأداء». ملاحظات الحوكمة تصل مدير القسم لا المندوب، وإشعارات الحوكمة وتطوير الأعمال في «الإشعارات».
>
> **ما تتحقق منه المراجِعة:**
>
> 1. reem: البنود الخمسة غير موجودة في القائمة.
> 2. reem ← «مؤشرات الأداء»: مستهدفها الشهري ونسبة إنجازها ظاهران.
> 3. فتح العنوان القديم لصفحة «المستهدفات» بحساب reem ينقلها إلى «مؤشرات الأداء» للشهر نفسه، لا إلى صفحة خطأ.
> 4. bassam (الحوكمة) يسجّل ملاحظة رقابية على قسم المبيعات: لا يصل reem إشعار بها ولا تفتحها؛ تصل sultan فقط.
> 5. بحساب sultan: «المستهدفات» ما زالت في قائمته ويعدّلها.


### 3.16 One figure for «المحقق»: the two pages the reviewer compared (screen S16)

With her reply to Q36 the reviewer attached two screens of one representative for the same month and the same target — in the seed, reem's revenue target of 250,000 for the current month, version 2 — and the achieved amount differed between them. The cause was read in the code; nothing was run.

| Where | Function | What it sums |
|---|---|---|
| «مؤشرات الأداء»: the card «إجمالي الإيرادات» and the board's «المبيعات المحققة»; the same cards on «لوحة تحكم المبيعات» | `salesKpis` → Finance's `revenueFacts` | Issued invoices **less credit notes plus debit notes**, before VAT, by issue date — DECISIONS §30 Q4: one function for the Finance dashboard, the reports and the Sales KPIs |
| «المستهدفات»: «المحقق» and «الإنجاز» | `listTargets` → `periodFacts` → Finance's `invoiceFacts` → `achievedFrom` | Issued invoices only: the list's filter leaves credit and debit notes out |
| The manager's dashboard, the table «مؤشرات الموظفين» | `achievedFrom` | Invoices only |
| Sales' actual as Governance and the other readers of the one target store get it | `salesCellActual` → `achievedFrom` | Invoices only |
| Sales' revenue reports (`modules/sales/reports.ts`) | `invoiceFacts` | Invoices only |

In the seed the difference is two documents of her customers, both issued in the current month: the credit note `PRG-SEED-CN01`, which returns in full the invoice `PRG-SEED-0008` (one ton of cardboard, 60,000 before VAT), and the debit note `PRG-SEED-DN01` of 1,200 on `PRG-SEED-0009`. The first page shows the invoices less 60,000 plus 1,200; the second shows the invoices alone. Each page is right by its own function. They are two definitions of one word, where DECISIONS §20 (item 6: «متوسط سعر الطن» divides "two figures of one source") and §30 Q4 allow one source.

**The fix: one source.** Finance's rule is the definition — invoices less credit notes plus debit notes, before VAT, by issue date (DECISIONS §30 Q4; Q10, approved: the dashboard's number). Every revenue «المحقق» in Sales reads it:

1. For a revenue target, `achievedFrom` no longer adds up invoice rows: the revenue of a cell — the department or one employee, one service or all — is asked of Finance's `revenueFacts` with the same owner, service and period. `listTargets`, the table «مؤشرات الموظفين» and `salesCellActual` then return the figure «مؤشرات الأداء» shows.
2. Sales' revenue reports and the new «تقرير أداء القسم» (R2) read the same function. Their drill-down lists the credit and debit notes with the invoices, so the list's net equals the number on the card.
3. One API test fixes it: for a representative and a month that hold an issued credit note and an issued debit note, the achieved amount is identical in `GET /sales/kpi`, `GET /sales/targets`, `GET /sales/dashboard` (the cards and the employees row), `salesCellActual` and the revenue reports.

**Not changed**, and said so that nobody "fixes" it later:

- **Tons.** «الكمية المباعة» and the material targets come from invoice lines on both pages and already agree. Whether a credit note's returned weight reduces the tons sold is decided nowhere; it is asked only if the owner wants it.
- **Revenue by material.** A target for one material needs the note's lines to name the item, and the seeded partial note's line names none. To verify in the slice: a note that names no item is counted in the total and in its service, and listed under the material figure as not placed.
- **Collection**, the collected amounts and the collection days are untouched.

**Who it touches.** `modules/sales/management.service.ts` and `modules/sales/reports.ts`, both Sales'. Finance's function is read, not changed. Governance reads Sales' actual through `salesCellActual`, so its figure for Sales' revenue moves by the notes: if an expected value in `modules/governance/gov-*.test.ts` changes, that file is listed in the slice report as a shared file, with this reason. No stored value changes — targets, invoices and notes stay as they are; the figure is computed when it is read.

**Slice: R10, as its first commit**, before the screens: S12 is where the two numbers meet, and R2's report must not be built on the invoices-only figure.

> **S16 — «المستهدفات» و«مؤشرات الموظفين»: «المحقق» رقم واحد** · `/sales/targets`, `/sales/dashboard`, `/sales/kpi` · slice R10
>
> **قبل:** «المحقق» في «المستهدفات» وفي جدول «مؤشرات الموظفين» يجمع الفواتير الصادرة فقط، و«المبيعات المحققة» في «مؤشرات الأداء» تطرح الإشعارات الدائنة وتضيف المدينة. فيظهر للشخص نفسه والشهر نفسه والمستهدف نفسه رقمان مختلفان.
>
> **بعد:** رقم واحد في كل الصفحات، بتعريف المالية: الفواتير الصادرة ناقص الإشعارات الدائنة زائد الإشعارات المدينة، قبل الضريبة، حسب تاريخ الإصدار.
>
> **ما تتحقق منه المراجِعة:**
>
> 1. sultan ← «المستهدفات» ← الشهر الحالي ← سطر reem «إجمالي · المبيعات (ريال)»: «المحقق» يساوي «المبيعات المحققة» التي تراها reem في «مؤشرات الأداء» للشهر نفسه.
> 2. sultan ← «لوحة تحكم المبيعات» ← جدول «مؤشرات الموظفين» ← سطر reem: الرقم نفسه.
> 3. اضغطي الرقم: تفتح فواتير الشهر ومعها الإشعار الدائن `PRG-SEED-CN01` والإشعار المدين `PRG-SEED-DN01`، وصافيها قبل الضريبة يساوي الرقم.
> 4. «نسبة الإنجاز» واحدة في الصفحتين، لأنها من الرقم نفسه والمستهدف نفسه.
> 5. «الكمية المباعة» بالطن لم تتغير في أي صفحة.


### 3.17 What the owner noted on his walk of R1 and R10 (2026-12-16)

The owner walked R1 and R10 on the Sales worktree's servers on 2026-12-16. The nine steps of R10's report were as written; he approved both slices, and `sales-rep-view` at `6f395f7` was merged into `main` the same day, fast-forward. He noted three things. **None of them is built.** The first two go to the next slice that already touches the screen.

| # | What he saw | What the code does today | What changes | Slice |
|---|---|---|---|---|
| 1a | «العملاء»: two lists both read «كل التصنيفات» | The first option of the tags filter is `sales.tags.all`, «كل التصنيفات», and the first option of the classification filter is `sales.customers.allClassifications`, also «كل التصنيفات». One word names two things: a tag (SAL §10.4 «نظام التصنيفات (Hashtags)») and «تصنيف العميل» (استراتيجي / منتظم / عرضي) | The first option of the tags filter reads **«كل الوسوم»** (the owner's word). Whether the tags' own name follows it elsewhere — the column «التصنيفات», «إدارة التصنيفات», «تصنيف جديد» — is Q56 | The first option: done on `sales-r2` on 2026-12-17, by the owner's word after his walk of R2. The rest: R12 |
| 1b | «الفرص البيعية: الكل» is cut | The option's text is wider than its cell of the filter grid (`CustomersPage.tsx`) | The control gets the width its longest option needs, checked at desktop and phone widths; the wording stays unless a shorter one is needed | R12 |
| 1c | The checkboxes have no name one can read | The manager's selection box on each row — what «نقل العملاء» acts on — has only an `aria-label` holding the customer's name: no column heading and no visible text says what ticking it does. The two filter boxes have their text beside them. **Read as the row boxes**; that is the plan's reading, confirmed with him before it is built | A heading on the selection column and a line that says what the selection is for | R12 |
| 2 | The manager's «مؤشرات التحصيل» do not add up: «إجمالي الفواتير» 2, «الفواتير المسددة» 1, «الفواتير غير المسددة» 2 (136,160.00) | Two scopes sit in one group (`salesDashboard`, `collectionGroup`). «إجمالي الفواتير» and «الفواتير المسددة» count the invoices **issued in the chosen month**. «الفواتير غير المسددة» and «المبالغ المتأخرة» count **every invoice with a remainder, whatever its month**. «متوسط مدة التحصيل» is of the invoices whose last payment fell in the month. On his walk the second unpaid invoice was October's. Each card equals the list it opens, and the cards are not parts of one total. «الفواتير غير المحصلة» on «مؤشرات الأداء» is the same figure of every month. A representative's group is computed the same way | The scope is written on the cards, or the group is given one scope (Q55) | R2 |
| 3 | He changed reem's target of November and set it back to 250,000.00 | Two more versions of that target, in the local Sales database only (`eayni_sales`); the seed's two versions are under them. Nothing reached `main` or any other database | Nothing to build. On that database «آخر تعديل للمستهدف» now shows his last edit and not the seed's reason «إضافة عقد شركة الخليج للتغليف»: a later walk there reads his, and a fresh seed gives the seed's again | — |


## 4. Conflicts with SPECS and DECISIONS, and a recommendation for each

| # | The note | What it meets | Recommendation |
|---|---|---|---|
| C1 | N3: issue an invoice from the customer page, print it, download it, email it, the previous program's way | **FIN §7** and **SAL §7.3**: the invoice is issued from the approved order or contract, by Finance, after the approvals. **Golden rule 5**: financial figures outside Finance are read-only. **Golden rule 6**: a financial request keeps its identity and Finance never re-creates it. **Golden rule 8**: no hand-rolled e-invoice. **DECISIONS §30 Q1**: the accounting program, already linked to Fatoora, is the issuer of tax invoices; this system prepares, Finance issues there and records the number and the PDF here. **§30 Q10**: the customer receives the program's PDF; this system's print is an internal copy. **§30 Q11** and **§20 Q5**: sending is a draft until the mail integration | Sales does not issue. Sales gets, on the customer file: (a) a quick quote from the price list, with no typed lines, that Sales prints, saves as PDF and emails; (b) a one-press «طلب فوترة» to Finance; (c) once Finance has issued the invoice, print, download of the program's PDF and send to the customer, logged on the invoice. The quote, its document and the billing request follow the order of the previous program's «عرض سعر» as the owner described it (Q14, approved; §3.5), and the request shows its route (Q16; C18). An invoice issued by Sales in this system would be a second, non-compliant invoice beside the program's |
| C2 | N7: there are no «المفوضون»; it is done by email | **FIN §12** names «الموظف المفوض» who uploads documents and answers completion requests. **DECISIONS §29 Q5**: the department manager names delegates, who prepare and only the manager sends. **§31 Q2**: the same delegates prepare purchase-request drafts | Remove the entry from the department manager's menu and keep the role where the spec needs it: the page stays, behind a link inside «الطلبات المالية»; the delegates already named keep working. What «عن طريق الايميل» means is asked (Q26); if the owner wants delegates named by Finance after an email, that changes §29 Q5 and is decided there |
| C3 | N8: remove «الهيكل»; it stays on the official website | **HR §3.1**: the system creates and manages the organisational structure and links employees to departments, branches and their direct manager. **HR §9 item 2** lists «واجهة الهيكل التنظيمي» as a deliverable. **BD §2** reads «الهيكل التنظيمي» from HR. The direct-manager chain drives approvals, the team scope of permissions and «لوحة تحكم الفريق» (DECISIONS §4, §15, §18) | Hide the menu entry; keep every org record, the route and the API. Recommended: hidden for department managers and the executive, kept for HR, who maintains the structure (Q27). The public website can show the structure; it cannot replace the data the approvals run on |
| C4 | N5: the purchase request becomes a request to cooperate with suppliers only, by Sales' services | **PRC §2**: any department raises a purchase request with six types. **EP §9.1**: the Procurement door is shown to department managers. **SAL §6.1**: a sales request has its own Procurement stage. **DECISIONS §31 Q1–Q4**: one Procurement file per source; department managers raise; the six types, editable | Keep one purchase request and one number. For the Sales department only: the label «طلب تعاون مع موردين», a required Sales service, an optional link to the sales request, and the types limited by a per-department setting whose empty value means "all six, as today". The types Sales keeps are the owner's value (Q23). No other department changes |
| C5 | N6: Governance and BD by notification only, no page named after the department | **DECISIONS §40 Q27** (approved the same day): tasks in «مهامي», notices in «الإشعارات» as «إشعارات رسمية», the groups' entries for their members only. **§34 Q9**: the work source | Aligned; EP1 builds it and this plan builds nothing for it. One addition is asked: the entry «الملاحظات الرقابية», which Q27 does not name and which every employee sees today (Q25) |
| C6 | N9: Sales sets the number of visits, Operations sets the dates | **SAL §6.1** stage five: after the request is completed, Operations is notified and schedules the visits with the customer within 3 business days — the note agrees with the spec. **SAL §7.4** and **DECISIONS §28 Q13**: for a periodic contract, the schedule dates are entered on the contract (by Sales today) and become Operations' visits. **§28 Q10**: the 3-day rule is provisional | For the container sale: build the note as written (§3.9); nothing in the specs is against it. For periodic contracts the note is silent: recommended to leave §28 Q13 as it is until the owner says the same rule applies there (Q31), because changing who enters the dates touches every running contract |
| C7 | N2: remove the numbering on the dashboard | **SAL §13** itself titles the five groups «أولاً» … «خامساً» | A wording change only: the ordinals go, the five groups and their content stay exactly as SAL §13 lists them (Q4) |
| C8 | N2, O2: a report by month, quarter and year; the template is filled by hand | **SAL §11**: targets are monthly, per employee and department, with versions. **Golden rule 5**: the actual comes from Finance. **DECISIONS §34 a**: one target store | Quarter and year are sums of months; no new target period is added. The actual and the target are computed and never typed in the report; only «ملاحظات» (and, if Q9 says so, «موقع الشاهد») is typed. A period with no target shows «—» |
| C9 | N3: «تنزيل PDF», «ارسالها على الايميل مباشرة» | The platform's PDF function (CLAUDE.md «Stack») is not built: documents are printable pages. The mail integration is Microsoft 365, not connected (**DECISIONS §36**); until then sends are drafts (**§20 Q5**, **§30 Q11**). Staging sends no mail (`docs/STAGING_TESTING.md`) | Say it plainly on the screen: «طباعة / حفظ PDF» for a quote; the program's PDF file for an invoice; «إرسال» prepares a draft until the link exists. The PDF function and the mail link are platform work with their own slices and decisions (Q19, Q20) |
| C10 | N1: the manager's and the team's data merged | **SAL §15**: a representative sees his own customers only | The merge and the filter are for the manager (and the executive's read). A representative's page and API answer stay his own |
| C11 | P1: the representative sees only «البيانات التي أدخلها» | **SAL §15**: the representative follows «العملاء المسندين إليه» — assigned to him, not typed by him. **SAL §8.1**: the manager moves a customer from one employee to another and distributes customers and opportunities. **Golden rule 2**: one customer file | Keep the rule the code has: the scope is the responsible employee «الموظف المسؤول». A customer the manager gives him is his; a customer moved away is no longer his, and its history moves with it. Who typed a record stays in the audit log. "Entered by" as the scope would hide from a representative the customers his manager assigned to him (Q33). The reviewer first answered (b) — C17 — and the owner ruled (a) on 2026-12-16 |
| C12 | P1: a repeated customer shows «مسجلة من قبل الموظف (…)» | **DECISIONS §20 «Duplicates»**: a representative gets one sentence and never learns who holds the other file. **FIN §8**: the party master blocks duplicates. **SAL §19**: one unified file | The note asks for the opposite of §20 on one point, and the plan follows the note: the sentence names the responsible employee, and only his name. Everything else of §20 stands — the three matching keys, the block on the same official number, the manager's view and his confirmation. §20 gets a dated note (Q34) |
| C13 | P2: no total revenue and no expenses for the representative | **SAL §15**: «الاطلاع على الإيرادات والتقارير» is the manager's; the representative has «بياناته وتقاريره». **SAL §13**: the dashboard's content differs by the user's permission. **SAL §8.3**: the budget figures are the manager's, read-only. **SAL §11.1**: targets per employee | The note agrees with the specs, and the server already holds the department's totals and spending back. What is wrong is a block and two labels on his screen (§3.11): fixed on the server's answer and on the page. His own invoiced sales against his own target stay, because SAL §15 gives him his targets (Q35) |
| C14 | P7: «المستهدفات ×» | **SAL §15**: the representative follows «المهام والمستهدفات الخاصة به». **SAL §11**: targets per employee, each edit a version with its reason. The first set (N4) lists «المستهدفات» among the manager's items that are fine. **DECISIONS §34 a**: one target store | The entry leaves the representative's menu; his right to his own target does not. He reads it inside «مؤشرات الأداء» with the achieved amount, %, the remainder and the last change's date and reason. The manager keeps «المستهدفات» (Q43) |
| C15 | P6: Customer Service → the Sales manager directs → the representative | **SAL §8.1**: the manager receives the leads from Customer Service and distributes customers to the department's employees. **CS §6.8**, **SAL §3**, **DECISIONS §20 Q13**: the lead and its 24 hours. **CS §6.7** and **DECISIONS §27**: in the receiving department a member takes a transfer nobody holds or the manager assigns, and its members see the transfer | Leads: the note is today's route; nothing changes. Transfers: the note agrees with SAL §8.1 and narrows §27 for Sales — the manager routes, a representative sees only what is assigned to him. Built as a setting of the receiving department in Customer Service's module, so the other five departments keep §27 until the owner says otherwise (Q39–Q41) |
| C16 | P7: «الرقابة», «الحوكمة», «إشعار الحوكمة», «تطوير الأعمال» × | **DECISIONS §40 Q27**: Governance's tasks in «مهامي», Governance's and BD's notices in «الإشعارات», the groups' entries for their members only | Aligned for three of the four: EP1 removes them for every employee. «الرقابة» is read as «الملاحظات الرقابية», which Q27 does not name: it is Q25 of the first set, and the same answer serves both (Q42). The reviewer's answer adds the manager's «مقروء»: C20 |

| C17 | The reviewer's answer to Q33: **(b)** — the representative sees the records he entered himself | **SAL §15**: the representative follows «العملاء المسندين إليه». **SAL §8.1**: the manager's «نقل العميل من موظف إلى موظف آخر», «إعادة توزيع العملاء والفرص البيعية», «توجيه العملاء وتوزيعهم على موظفي القسم», and he receives the leads from Customer Service. **SAL §3**: a referred lead is registered within 24 hours by the representative it is given to. **SAL §11**: targets and actuals per employee. **DECISIONS §27 Q9**: a lead is converted onto the file Customer Service opened. **Golden rule 2**: one customer file. The plan's recommendation (C11) | **What (b) does, exactly.** (1) A customer the manager assigns to him, and that he did not enter: **he does not see it.** (2) A customer he entered, and that the manager moved to another representative: **it stays visible to him, and the new representative does not see it.** From the same rule: (3) a lead Customer Service registered and the manager gave him is not his entry — he cannot open it, and the 24 hours of SAL §3 run on a record he cannot see; (4) a file Customer Service or the manager opened is visible to no representative, whoever is responsible for it; (5) the manager's transfer of SAL §8.1 changes the name on the file and nothing a representative sees, and a leaver's customers moved to a colleague stay invisible to that colleague; (6) targets, «المبيعات المحققة» and invoices follow the responsible employee (`ownerUserId`, `salesOwnerUserId`), so he would be measured on customers he cannot open and would open customers whose sales count for someone else; (7) `createdByUserId` is on the customer but is not required, so an older file with none would belong to no representative. **Recommendation: (a) stays** — the responsible employee, as SAL §15 writes it. Who typed a file stays in the audit log, and an assignment already notifies the representative, so he is not surprised by a customer he did not bring. **Ruled by the owner on 2026-12-16: (a).** Her explanation of that day (§5, fourth round) describes the manager's assignment — SAL §8.1 — and her (b) was a misunderstanding. The scope test and the sentence of a duplicate (R12) no longer wait, and R12 takes the mark of a new assignment from her description (§3.10; Q50) |
| C18 | The reviewer's addition to Q16: from the customer file, a quote or an «invoice»; Procurement first when the request needs it, «او فقط تحويل الفاتورة مباشرة الى المالية»; after the approval, Operations when a visit is to be scheduled | **Q15 and Q17 (approved)**: Finance issues; Sales sends «طلب فوترة». **SAL §6.1**: stage three, Finance, reviews the price, the cost and the documents of the request Procurement transferred; stage five, Operations, follows. **`modules/sales/workflows.ts`**: a sorting or a cleaning contract can go from Sales to Finance directly; a container sale reaches Finance's approval only through Procurement, and with no supply goes from «تمت موافقة العميل» to Operations. **Q28 (a), her own answer**: the hand-over at «تمت موافقة العميل» when no purchase is needed. **DECISIONS §30 Q3**: the billing request is a mark on the order that Finance reads, not a stage of the request | Three points, none against the specs. (1) «فاتورة» in her sentence is «طلب فوترة»; nothing in Sales issues an invoice (C1). (2) The route she describes is SAL §6.1's, on the same record and the same number. What is missing is that the form asks and the page shows it; R3 builds that with no new state (§3.5). (3) For a container sale with no supply, «المالية مباشرة» is the billing request of its order: Finance prepares the invoice while Operations schedules, and neither waits for the other — which is what her answer to Q28 says. A Finance **approval** stage before Operations on that path would be a new transition and a new wait in front of the customer; it is not built unless the owner asks for it (Q47). **2026-12-16:** the owner ruled that a container sale always passes through Procurement, so point (3) describes a path that is not used for it: every container sale meets Finance's approval inside Procurement's stage (Q47, Q51) |
| C19 | Q14: the previous program's quotation has a column «الخصم Discount», percent and amount, on the document the customer receives | **SAL §7.3**: «يجب ألا تظهر للعميل تفاصيل الخصم الداخلية أو السعر السابق قبل التعديل أو الفرق بين السعر السابق والسعر الحالي», with the record of discounts kept internally. Today's document renders the customer's DTO only, which holds no list price and no discount (`renderCustomerQuoteHtml`) | The order is kept and the column is split by who reads it. **On the quote form and on the billing request — both internal — «الخصم» sits where the previous program had it**, between «سعر الوحدة» and «الإجمالي قبل الضريبة», as a percent and an amount; it is what the discount matrix reads. **On the customer's document the column is absent**: «سعر الوحدة» is the net price after the discount, and the columns after it close up. SAL §7.3 is written about the invoice; the plan applies it to the quote too, as DECISIONS §20 and the code do today. If the owner wants the customer to see a discount he was given, that changes SAL §7.3 and is his decision (Q48); nothing shows it until then |
| C20 | The reviewer's answer to Q42: «الملاحظات الرقابية» and «مهامي من الحوكمة» appear to the department's manager only, as notifications and not as sections; the manager presses «مقروء», which counts as a signature | **Q25 (approved)** and **DECISIONS §40 Q27**: no personal Governance entry in the menu; tasks in «مهامي», notices in «الإشعارات». **§34 Q3, Q4, Q6, Q7, Q9**: a task names one or more responsible employees of the department — not necessarily its manager — and each answers with a text and a proof file; Governance approves or returns. **§34 Q14**: a note's corrective action names a responsible employee, who replies. **§34 Q11**: read state is the notification's `readAt`; opening marks it and «تحديد الكل كمقروء» counts | **Agrees** on the menu — both entries leave it, and R8 no longer waits for Q42 — and on the note reaching the department's manager, which the code already does. **New, and taken as decided by the owner:** an explicit acknowledgment, the button «مقروء — تم الاطلاع» on the note and on the task, recorded with the name and the time in an append-only log Governance reads; opening the page or «تحديد الكل كمقروء» signs nothing. **Differs, and asked:** a task or an action must still be answered by the employee Governance named, and today he is the only one told — the manager is not (Q45: what «مقروء» settles; Q46: who receives it, and for which departments). **Answered by the owner (2026-12-15): (a) on both** — the reply stays required of the named employee and «مقروء» is the receipt; the department's managers are added beside him, for every department. Built in Governance's module (R13), not on this branch; the EP plan is not edited from here |
| C21 | The reviewer's four steps of a container sale (2026-12-16): the customer approves the sizes, the colours, the type and the materials on the quote; the request always moves to Procurement; the delivery date reaches Operations with the request | **SAL §5.1**: the request's data are the region, the type, the size, the count, the colour, the dimensions, the request date, the agreed price — no «المواد» and no delivery date; «تاريخ التسليم» is attached by Procurement with the receipt form. Its mechanism raises the request to Procurement with no condition. **SAL §6.1**: stage two, Procurement, is «عند الحاجة». **DECISIONS §20 «Routes per type»**: container sale → Procurement by default. **SAL §7.3**: what the customer's document may show | None contradicts the specs. SAL §5.1's own mechanism always raises a container sale to Procurement, so fixing the answer narrows §20's "by default", not the spec (Q51). «المواد» and «موعد التسليم للعميل» are two fields the department asks for beyond SAL §5.1's list (Q52, Q53). The specification on the customer's quote is not a price detail, so SAL §7.3 is kept. Golden rule 2 is kept: the quote carries a copy taken when it is sent, as issued documents do |

## 5. Questions, recommendations and the answers

Each question has a recommendation the build would follow if the owner writes only "approved". "Who" says whose words settle it: the owner, or the reviewer through the owner.

**The owner's answers, 2026-12-15 (first round):**

- Every question whose «Who» includes the owner: the recommendation is approved. On **Q23 Sales keeps the type «خدمات» only** for «طلب تعاون مع موردين», «مؤقت حتى اعتماد المالك». Q8 and Q14 waited then; both are answered below.
- **Q16, Q28, Q33, Q36, Q38, Q39 and Q42 were sent to the reviewer**, with the previous program's name (Q14) and the template's unmatched line (Q8). Every other reviewer question takes its recommendation, provisionally.

**The reviewer's replies, received 2026-12-15** — in the order the questions were sent to her: Q16, Q28, Q33, Q36, Q38, Q39, Q42, then the previous program's name (Q14), then the template's line (Q8). Verbatim:

```text
1- أ ( عند إضافة عميل جديد واستكمال البيانات نرغب من هذه الصفحة اصدار عرض سعر او فاتورة ، مع ملاحظة اذا كان الطلب يجب مراجعة قسم المشتريات او فقط تحويل الفاتورة مباشرة الى المالية وبعد الاعتماد بحسب القسم المحال إلية ، بعد ذلك قسم التشغيل في حالة طلب جدولة زيارة )
2- أ ( عند انتهاء المشتريات من استلام الحاويات )
3- ب
4- هذه المؤشرات للمندوب فقط لا تظهر الإجمالي للقسم، مستهدف المندوب الواحد تظهر في نفس صفحة مؤشرات الاداء.
5- جمعها في صفحة واحدة. * من قسم العملاء: يمكن فرز( الفرص البيعية + العملاء المحتملين + حالة العميل ) مع مراعاة الاحتفاظ بمتبقي التفاصيل الداخلية.
6- ج
7- «الرقابة ×» و«الحوكمة ×»«الملاحظات الرقابية» و«مهامي من الحوكمة» فقط تظهر لمدير القسم وعلى شكل اشعارات وليست اقسام ..و المدير يضغط مقروء بانه تم الاطلاع ويعتبر توقيع..
8- ERB القديم
9- البصمة الكربونية مشروع ملغي حاليا..
```

With her fourth reply she attached two screens of one representative's account, «مؤشرات الأداء» and «المستهدفات», whose achieved amounts differ. They are not in this repository; §3.16 gives the cause and the fix.

**The owner's rulings on her replies, 2026-12-15 (second round):**

- **Q16 = (a)**, with her addition read with Q15 and Q17: «فاتورة» is «طلب فوترة», Finance issues; from the customer file a quote or a billing request, and the request shows its route — Procurement first when it needs supply, otherwise Finance directly, then Operations when there is a visit — on SAL §6's existing route, with the same number (§3.5; C18).
- **Q28 = (a)**: the hand-over when Procurement has received the containers (§3.9).
- **Q33 = (b) is not approved.** It contradicts SAL §15 and the recommendation; C17 writes what it does. Q33 waits for the owner, and the scope rule is not built before he answers. *(Ruled in the fourth round, below: (a).)*
- **Q36 = (c)**: the screen is «مؤشرات الأداء» itself; the representative sees his own figures only, no department total, his target on the same page. Q35 and Q37 are re-read in its light (§3.12).
- **Q38**: one page — «العملاء» — with the three filters (§3.13).
- **Q39 = (c)**.
- **Q42**: «الملاحظات الرقابية» and «مهامي من الحوكمة» are not menu entries. They reach the department's manager only, as notifications, and «مقروء» is an acknowledgment recorded as a signature — who and when, in an append-only log (§3.8; C20; Q45, Q46).
- **Q14, approved**: the program is «ERB القديم», most likely ERPNext (DECISIONS §36). The quote form and the quote's document of R3 follow the order of its «عرض سعر» document, and the billing request the same order of lines and totals; the seller on the document is Eayni only, read from Finance's seller profile (§3.5; C19).
- **Q8 = (a), approved, without the unmatched line**: it is «البصمة الكربونية», a cancelled project.
- **Q44 = (a), approved.**

**The owner's answers, 2026-12-15 (third round), after this plan was merged into `main`:**

- **Q45 = (a)**: «مقروء — تم الاطلاع» is the receipt only; the task or the corrective action stays open until it is answered, and Governance sees both.
- **Q46 = (a)**: the department's managers are added beside the named employee, for every department; the named employee still answers.
- **The build starts**: R1, then R10 stacked on it, in `erp-1-sales`, each on its own branch with its check, its push and its CI; R2 does not start before the owner says so, and nothing merges into `main` before his approval.

**The reviewer's further replies, received 2026-12-16.** «3-ب» is her earlier answer to Q33, which she explains; «سؤال 2» is the second question sent to her that day, Q47. Verbatim:

```text
3-ب : ألية اسناد العملاء تبدأ من
1. عميل من خدمة العملاء موجه الى مدير المبيعات.
2. من مدير المبيعات يتم توجيه الى المندوب
3. المندوب يظهر له انه لديه عميل جديد مسند من مديره المباشر يتميز بلون مختلف بمجرد التعامل معاه يختفي هذا اللون او اي طريقة تنبيه مناسبة.
4. في حال سحب عميل من مندوب الى مندوب اخر يكتفي المدير فقط بالاشعار الداخلي وليس بالضرورة عن طريق الموقع.

سؤال 2 : من خدمات جمعية عيني بيع الحاويات ألية العمل فيها:
1. عرض سعر على العميل.( يكون فيه اعتماد للمقاسات و الاوان و النوع و المواد)
2. بعد موافقة العميل ينتقل الطلب الى المشتريات ( لبدء التنفيذ مع المورد اللذي سيصمم الحاوية )
3. بعد الانتهاء و تسليم المواد ينرفع طلب لاستلام الحاوية من المورد .
4. عند الانتهاء من الخطوات جميعها السابقة ( ينرفع طلب لقسم التشغيل بإن هذا العميل لديه حاوية موعد تسليمها في التاريخ المحدد يبدأ دور التشغيل في التواصل مع العميل لتنسيق موعد الزيارات )
```

**The owner's rulings on them, 2026-12-16 (fourth round):**

- **Q33 = (a)**: «الموظف المسؤول», and SAL §15 stands. Her explanation describes the manager's assignment, and her answer (b) was a misunderstanding. Two additions: a newly assigned customer shows to the representative marked — a colour or a badge «جديد» — until his first action on it, with an internal notification of the assignment; and when a customer is moved from one representative to another, an internal notification to the two representatives is enough. «أول تعامل» is defined by a recommendation (Q50). **R12 no longer waits** and takes both (§3.10).
- **Q47**: a container sale always passes through Procurement, so the "no supply" path is not used for it. Its effect on Q47 and on the default of «يحتاج توريداً» is written with a recommendation (§3.9; Q51).
- **The quote of a container sale**: the customer approves in it the sizes, the colours, the type and the materials. What is missing — compared with the request's fields and the quote's lines of today — is written in §3.9 and goes to R4 (Q52).
- **Step 4**: «موعد التسليم» reaches Operations with the request. R4 as planned did not carry it; it does now, and R5 shows it (§3.9; Q53).
- **Nothing new is built because of this round.** It is recorded in a documents-only commit on `sales-rep-view`, the branch of R10, which was being built that day.

**The owner's answers after R10's report, 2026-12-16 (fifth round):**

- **Q50, Q51, Q52 and Q53: approved, every recommendation as written.** R12 is built on Q50, R3 on Q51, R4 on Q51–Q53; none of the three slices starts before he says so.
- **Q54 = (a)**: the leak in Finance's invoices list is fixed now, in one commit with its test, on its own branch inside `erp-1-finance` from the latest `main` — `finance-invoice-list-scope`. The folder existed: the branch was opened inside it and nothing was removed; `finance-f8` stays as it was. Nothing merges before his approval.
- Recorded in a second documents-only commit on `sales-rep-view`, above R10, while the owner walks R1 and R10.

**The owner's walk of R1 and R10, 2026-12-16 (sixth round):**

- **Both slices approved**: «مشيت R1 وR10 كاملة: الخطوات التسع صحيحة». `sales-rep-view` at `6f395f7` — the commit CI passed on — was merged into `main`, fast-forward, the same day. The two documents-only commits above it stay on the branch until he says.
- **Three notes for a coming slice**, written in §3.17: the customers page (the two «كل التصنيفات», the cut «الفرص البيعية: الكل», the checkboxes) goes to R12; «مؤشرات التحصيل» that do not add up goes to R2 (Q55); his trial edit of reem's November target stays in the local database only.

**The owner's answers before R2, 2026-12-17 (seventh round):**

- **Q55 = (a), Q56 = (a)**: «موافق: Q55 = أ، Q56 = أ». The two scopes of «مؤشرات التحصيل» stay and are written on the cards (R2); «الوسوم» names a tag wherever one is meant, and «التصنيف» is left to «تصنيف العميل» (R12).
- **R2 starts**, in `erp-1-sales` on `sales-r2` from the latest `main`. Nothing merges before his approval.
- **One fix is added to R2**, found by the insights plan (its item C14; that plan is on its own branch): «متابعات مستحقة» on the Sales home counted to the end of the UTC day, so between midnight and 03:00 in Riyadh it missed follow-ups due later that Riyadh day. It counts to the end of the Riyadh day, with a test at the day's edge [SAL §10.2, §18].
- **On `main` since 2026-12-17, on his approval**, each after CI passed on its own commit: the fix of Q54 in Finance's invoices list (`d13c250`), then this plan's two documents-only commits (`0885b04`).

**R2 as built, 2026-12-17** (on `sales-r2`; walked by the owner the same day; `docs/DECISIONS.md` §42 «R2 as built» has the same list):

- **Periods**: the one control is on «لوحة تحكم المبيعات», «مؤشرات الأداء», «مستندات المبيعات المحققة» and the report, and lives in the address; at most 24 months. A longer period's target is the sum of the months entered, marked «مستهدف 2 من 3 أشهر» when months are missing.
- **The report** opens on its own screen inside «التقارير» (`/sales/reports?report=performance`) and from the dashboard's button with the dashboard's period: the head (period from–to, «المسؤول», «الشهر / السنة»), the six columns, the total. «موقع الشاهد» opens «مستندات المبيعات المحققة» for the row and the period; a typed reference beside it and «ملاحظات» are saved as versions by the Sales manager only (`sales.report_notes`).
- **Left to the build, and seen on the owner's walk**: the row «غير محدد», the total's target (the department's, else the rows' sum, said on the screen), a note's period being its first and last month, the sheet for whole months without employee or service filter, and the caption «فواتير الفترة» on a period longer than a month.
- **Tests**: `sales-r2.test.ts` and `sales-home.test.ts` in the API, `sales-r2.test.ts` in the web tests.
- **The owner's walk, 2026-12-17**: «تمام» on the periods, the fourth quarter, the report and the captions of «مؤشرات التحصيل». He added «كل الوسوم» as the first option of the tags filter (Q56's part that did not wait; the one label serves the customers page and «مسار الفرص»), and approved the fast-forward merge once CI is green on the pushed commit. R3 waits for his word.

In the Answer column: **Approved** is the owner's answer. **Answered by the reviewer** is her reply, taken by the owner in the second round. **Provisional** is the plan's recommendation, in force until the owner or the reviewer says otherwise. **Waiting for the owner** has no answer, and what depends on it is not built. **Open** has no answer and holds nothing. Q26, Q34 and Q43 are «reviewer, then owner»: the owner's approval covers them. The «open:» line on each screen card of §3 names the questions that shaped the card; their state is here.

**What still waits, and what it holds:**

| Waiting | On | Holds |
|---|---|---|
| Q49 | the reviewer, through the owner — new, opened by R1's search | Nothing: the ordinals on «التقارير» and on the customer form stay until it is answered |
| The fix of Q54 | nothing any more: merged into `main` on 2026-12-17 on the owner's approval (`d13c250`), after CI passed on that commit | Nothing in Sales. A representative who types a colleague's id in the address of Finance's invoices list now gets an empty list |
| Q48 | the owner — new, opened by the layout of Q14; provisional (a) | Nothing: R3 builds the customer's copy without the discount column |
| EP1, EP2 | the EP slices on `main` (DECISIONS §40) | R8 (the menu), R9 (the Sales home) |

Every question of R1 to R13 is answered — approved, answered by the reviewer, or provisional; Q33 was the last one waiting, and Q47 no longer arises for a container sale. Q50–Q53 were approved by the owner on 2026-12-16, every recommendation as written, and Q54 was ruled (a) the same day. Q55 and Q56, opened by his walk, were approved by him on 2026-12-17: (a) on both. R5 follows R4. R8 waits for EP1 and R9 for EP2 (§8). No image of the previous program is awaited any more: the owner described its quotation, and that is what R3 follows.


| Q | About | Options | Recommendation | Who | Answer |
|---|---|---|---|---|---|
| Q1 | N1: what «المهام» is in the filter | (a) two controls in one bar: whose data (الكل / مدير القسم / أعضاء الفريق فقط / موظف واحد) and «المهام فقط»; (b) one control with «المهام» as a fourth value that replaces the cards with the department's task list | **(a)**; it contains (b) | reviewer | **Provisional**, until the reviewer answers: (a) — two controls in one bar |
| Q2 | N1: the filter's values and the default | «الكل» = the manager and the team together; «أعضاء الفريق فقط» = the team without the manager; default «الكل», the last choice kept in the browser | As written | reviewer | **Provisional**, until the reviewer answers: as written — «الكل» by default, the last choice kept |
| Q3 | N1: where the cards live, and who else gets the filter | (a) the split of §3.1 — personal cards on EP2's home, Sales' records on the Sales home, task counts read once; the filter component shared, used by Sales now and by another department when it asks; (b) the same filter on every department's home now | **(a)** | owner | **Approved** (owner): (a) |
| Q4 | N2: «الترقيم» | (a) the ordinals «أولاً … خامساً» in the five group titles; (b) something else on the page | **(a)** — it is the only numbering on the page | reviewer | **Provisional**, until the reviewer answers: (a) — the ordinals «أولاً … خامساً» |
| Q5 | N2: what a quarter and a year are | (a) calendar quarters and the Gregorian year; (b) a fiscal year the owner names; also: a free range «من شهر – إلى شهر», as the template's header has | **(a)**, plus the free range — the targets endpoint already takes `from` and `to` | owner | **Approved** (owner): (a) calendar quarters and the Gregorian year, plus the free range «من شهر – إلى شهر» |
| Q6 | N2: which screens get the period choice | (a) the performance report only; (b) the report, the dashboard and «مؤشرات الأداء», with one shared control | **(b)**, so the manager never reads two different periods side by side | owner | **Approved** (owner): (b) — one shared period control on the report, the dashboard and «مؤشرات الأداء» |
| Q7 | A period where targets are missing, and the total | For a quarter or a year: (a) the sum of the months entered, marked «مستهدف 2 من 3 أشهر»; (b) «—» unless every month has a target. For the total row: the department's total target when entered, otherwise the sum of the rows, with a mark when the two differ | **(a)**, and the total as written | owner | **Approved** (owner): (a) the sum of the months entered, with its mark; the total as written |
| Q8 | O2: the report's rows | The template has six service lines; SAL §5 has seven service types. Five lines match a type (سكراب، عقد فرز، عقد نظافة، بيع حاويات، إتلاف); one line of the template has no service type here; «تأجير حاويات» and «رجيع أصول» have no line in the template. (a) rows = the SAL §5 types with a target or revenue in the period, plus «غير محدد»; (b) exactly the template's six lines | **(a)**, and the owner says what the unmatched line is — a material sale would be read from the material targets and invoices, not invented as a new type | owner | **Approved** (owner, 2026-12-15): (a), without the unmatched line. That line is «البصمة الكربونية», which the reviewer says is a project cancelled for now: no row and no service type for it |
| Q9 | O2: «موقع الشاهد» | (a) automatic only: the link to the invoices behind the number; (b) automatic, plus a reference the manager types (a file, a folder, a letter number) saved with its author and time | **(b)** | reviewer | **Provisional**, until the reviewer answers: (b) |
| Q10 | O2: what "actual revenue" is | (a) issued invoices before VAT by issue date — the dashboard's definition; (b) collected amounts | **(a)**, so the report and the dashboard show the same number. How credit notes count in that number today is checked in R2 and written under the table | owner | **Approved** (owner): (a) issued invoices before VAT, by issue date. Read in the code since: the dashboard's number is Finance's revenue — invoices less credit notes plus debit notes (DECISIONS §30 Q4) — and every «المحقق» reads it (§3.16) |
| Q11 | O2: who reads the report | (a) the Sales manager and the executive; (b) also each representative for his own targets | **(a)**; a representative follows his own target in «مؤشرات الأداء» (§3.12), and the report carries the department's totals he may not see (P2) | owner | **Approved** (owner): (a) the Sales manager and the executive |
| Q12 | O2: live or issued | (a) computed live for any period, exported when needed; (b) also issued each month as a numbered, frozen copy sent to the executive | **(a)** now; (b) is a new document type and gets its own question if the owner wants it | owner | **Approved** (owner): (a) computed live, exported when needed; no issued monthly copy |
| Q13 | N3: «حالة العقد وجميع المعلومات» | The tab «العقود والمستندات» with contracts, quotes, requests and orders, invoices; the contract state as a column and a filter in the customers list. Also on the opportunity page? | The customer file and the list, as written; the opportunity page links to the file and does not repeat it | reviewer | **Provisional**, until the reviewer answers: the customer file and the list, as written |
| Q14 | N3: «البرنامج السابق» | Which program it is, and a screenshot of its invoice screen | The owner sends the name and the screenshot; R3's forms follow its order of fields. Nothing is migrated from it (DECISIONS §36) | owner | **Approved** (owner, 2026-12-15): the program is «ERB القديم» in the reviewer's words — most likely ERPNext (DECISIONS §36); nothing is migrated. The quote form and the quote's document of R3 follow the order of its «عرض سعر» document as the owner described it, and the billing request the same order of lines and totals. The seller is Eayni only, read from Finance's seller profile. Provisional inside it: no item-code line until the price list has codes; sending is not blocked by an incomplete seller profile (§3.5) |
| Q15 | C1: who issues | (a) Finance issues, Sales requests and then prints, downloads and sends; (b) Sales issues invoices in this system | **(a)** — (b) contradicts FIN §7, golden rules 5, 6 and 8 and DECISIONS §30 Q1 | owner | **Approved** (owner): (a) Finance issues; Sales requests, then prints, downloads and sends |
| Q16 | N3: «إمكانية اصدار عرض سعر لا يوجد خانات بناء» | (a) "a quote with no fields to build": items are picked from the price list, nothing typed — how the builder already works, so what is missing is the door from the customer file; (b) "I found no fields to build a quote": something is missing on the screen she used | **(a)**. If (b), the reviewer says on which screen, and it becomes a fix in R3 | reviewer | **Answered by the reviewer: (a)**, with an addition: from the customer file a quote or a billing request, and the request shows its route — Procurement first when it needs supply, otherwise Finance directly, then Operations when there is a visit. Taken by the owner, on SAL §6's existing route and number (§3.5; C18) |
| Q17 | N3: the price list appears as soon as she wants an invoice | (a) a direct sale: from «طلب فوترة» on the customer file, pick items and quantities; the quote, the customer's acceptance and the order are recorded in one step, the quote's existing approval rule applies unchanged, then the request goes to Finance; (b) a billing request only from an order or a contract that already exists, as today | **(a)** | owner | **Approved** (owner): (a) the direct sale from «طلب فوترة» on the customer file |
| Q18 | N3: Sales sends the issued invoice | (a) the customer's Sales owner and the Sales manager may send an issued invoice that has the program's PDF; every send in the invoice's send log; (b) Sales presses «طلب إرسال» and Finance sends | **(a)** — SAL §7.3 «مشاركة الفاتورة من البريد الإلكتروني الخاص بالموظف إلى بريد العميل مباشرة». It is Finance's module: the Finance manager is told before R6 | owner | **Approved** (owner): (a) the customer's Sales owner and the Sales manager send an issued invoice that has its PDF; the Finance manager is told before R6 |
| Q19 | N3: «تنزيل PDF» for a quote | (a) «طباعة / حفظ PDF» through the browser, as today; (b) build the platform's PDF function now, so the quote is a file and can be attached | **(a)** now; (b) is shared platform work that also serves certificates and letters, scheduled by the owner | owner | **Approved** (owner): (a) «طباعة / حفظ PDF» through the browser; the platform's PDF function is not scheduled by this answer |
| Q20 | N3: «ارسالها على الايميل مباشرة» | Until Microsoft 365 is linked: the draft opens in the user's own mailbox and the user confirms «أُرسلت خارج النظام» | Accept the interim; no second mail path is built | owner | **Approved** (owner): the interim is accepted; no second mail path |
| Q21 | N4: «مصفوفة العقود», and the entries not mentioned | Read as «مصفوفة الخصومات والاعتمادات» and «العقود الدورية»; the unmentioned entries stay | As written | reviewer | **Provisional**, until the reviewer answers: as read |
| Q22 | N5: what «طلب للتعاون مع موردين» is | (a) Sales asks Procurement to bring in a supplier for a service Sales sells — the same `PRQ-…` request with the service and the sales request on it; (b) a new kind of record (a supplier-cooperation agreement) beside the purchase request | **(a)** | reviewer | **Provisional**, until the reviewer answers: (a) the same `PRQ-…` request |
| Q23 | N5: the types Sales keeps, and ordinary purchases | Which of the six PRC §2 types remain for Sales (the owner's value; empty = all six). How Sales asks for a device or a tool afterwards: (a) the same door with an allowed type; (b) a portal ticket to Procurement (EP §9.1) | The owner names the types; **(a)** for whatever he leaves allowed | owner | **Approved** (owner), «مؤقت حتى اعتماد المالك»: Sales keeps the type «خدمات» only. What that leaves without a door was Q44, approved: (a) |
| Q24 | N5: Sales only? | (a) the rule is a setting per department, set for Sales only; (b) every department's purchase request is tied to its own services | **(a)** | owner | **Approved** (owner): (a) a setting per department, set for Sales only |
| Q25 | N6: «التطوير», and «الملاحظات الرقابية» | Confirm «التطوير» = «تطوير الأعمال». For the notes entry: (a) hidden from everyone outside Governance; a note reaches the department's manager as a notification and its actions are in «مهامي»; (b) it stays | Confirm; **(a)**, for every department | owner | **Approved** (owner): «التطوير» is «تطوير الأعمال»; (a) «الملاحظات الرقابية» hidden outside Governance, for every department |
| Q26 | N7: «المفوضون» | Confirm it is «الموظفون المفوضون». What «عن طريق الايميل» means: (a) the manager keeps naming his delegate in the system, from inside «الطلبات المالية», and the entry leaves the menu; (b) the manager emails Finance and Finance records the delegate; (c) no delegates at all — documents reach Finance by email. For Sales only, or every department? | **(a)**, for every department. (b) changes DECISIONS §29 Q5; (c) contradicts FIN §12 and loses the log of who uploaded what | reviewer, then owner | **Approved** (owner): (a), for every department. DECISIONS §29 Q5 stands |
| Q27 | N8: «الهيكل» | Hidden for: (a) department managers and the executive, kept for HR; (b) everyone, HR included. For Sales only, or every department? | **(a)**, for every department; the data, the route and the API stay in both cases | owner | **Approved** (owner): (a) hidden for department managers and the executive, kept for HR, for every department |
| Q28 | N9: the moment of the hand-over | «شراء الحاويات» reads two ways: the customer bought (the sale is agreed), or Procurement bought and received the containers. (a) automatic when Procurement marks «تم الإنجاز», or at «تمت موافقة العميل» when the request needs no purchase; (b) automatic at «تمت موافقة العميل» always, as an early notice, the formal stage later; (c) the button stays, with a reminder to the owner | **(a)** | reviewer | **Answered by the reviewer: (a)** — «عند انتهاء المشتريات من استلام الحاويات»: automatic at Procurement's full receipt, which already moves the request to «تم الإنجاز»; at «تمت موافقة العميل» when no purchase is needed (§3.9) |
| Q29 | N9: «عدد الزيارات» | Required on the container sale only, or on every service with visits? What a visit is for a container sale (the delivery, or follow-up visits after it)? | Required on the container sale now; shown to Operations for the cleaning contract too, where the field exists already. The reviewer says what the visits are | reviewer | **Provisional**, until the reviewer answers: required on the container sale, shown to Operations for the cleaning contract too. What a visit is stays hers to say; the field is a count either way |
| Q30 | N9: the contact and the contact step | The contact chosen from the customer file's contacts. «تم التواصل مع العميل»: (a) a logged step Operations must record before the first date; (b) optional | **(a)** | reviewer | **Provisional**, until the reviewer answers: the contact from the customer file's contacts; (a) a logged step |
| Q31 | N9: periodic contracts | (a) leave DECISIONS §28 Q13: Sales enters the contract's dates; (b) the same rule as the container sale: Sales enters the count, Operations the dates, written back to the contract's schedule through Sales' port | **(a)** until the owner says otherwise — (b) touches every running contract | owner | **Approved** (owner): (a) DECISIONS §28 Q13 stays |
| Q32 | N9: the 3 business days | Counted to the first scheduled visit, as today, or to the customer contact? | To the first scheduled visit (SAL §6.1); the value stays provisional (DECISIONS §28 Q10) | owner | **Approved** (owner): to the first scheduled visit; the value stays provisional (DECISIONS §28 Q10) |
| Q33 | P1: «البيانات التي أدخلها» | (a) the records he is responsible for — «الموظف المسؤول», as today: what the manager assigns to him is his, what the manager moves away is not; (b) the records he typed himself, whoever is responsible for them now | **(a)** — SAL §15 «العملاء المسندين إليه», SAL §8.1. With (b) he would not see a customer his manager gave him | reviewer | **Approved** (owner, 2026-12-16): **(a)** — the responsible employee, «الموظف المسؤول»; SAL §15 stands. The reviewer first answered (b); her explanation of 2026-12-16 describes the manager's assignment, and (b) was a misunderstanding. R12 is ready, with the mark of a new assignment (Q50) and the transfer's notifications (§3.10) |
| Q34 | P1: the sentence of a repeated customer | The wording: «هذه الجهة مسجّلة لدى الموظف (الاسم) — راجع مدير القسم». What it may show: (a) the employee's name only; (b) the name and the file's number. When the matching file has no Sales employee responsible (a file Customer Service opened): (a) today's sentence, no name; (b) «مسجّلة لدى خدمة العملاء». A button «اطلب من المدير» that sends the manager a notice with the typed name: yes or no | The wording as written; **(a)** the name only; **(a)** today's sentence; no button now — the manager already sees both files | reviewer, then owner (it changes DECISIONS §20) | **Approved** (owner): the wording as written; the name only; today's sentence when no Sales employee is responsible; no button |
| Q35 | P2: the representative's own sales figure | (a) he sees his own invoiced sales in riyals against his target, labelled «المبيعات المحققة»; (b) he sees % achieved only, no amount. In both: no department total, no spending, no budget | **(a)** — the invoices of his own customers already show him their amounts (P5 ✓), and SAL §15 gives him his targets | reviewer | **Provisional**, re-read after Q36: (a) — his own sales in riyals, once, as «المبيعات المحققة» beside his target on «مؤشرات الأداء»; no card titled «إجمالي الإيرادات» for him. Her reply to Q36 gives the rule («لا تظهر الإجمالي للقسم») and does not say amount or percent, so it stays provisional |
| Q36 | P3: which screen «مؤشرات الموظف» is | No entry has that name. (a) the group «مؤشرات الموظفين» on «لوحة تحكم المبيعات», which for a representative is one row about himself; (b) the portal's «أدائي وتدريبي» (HR's appraisal, a different record); (c) another screen — she names it | **(a)**. If (b): the two are different records owned by two departments and are not merged; the answer goes to the EP plan | reviewer | **Answered by the reviewer: (c)** — the screen is «مؤشرات الأداء» itself: the representative's own figures only, no department total, and his target on the same page (§3.12) |
| Q37 | P3: how far the merge goes for the representative | (a) the group «مؤشرات الموظفين» leaves his dashboard and «مؤشرات الأداء» gains its two numbers; both pages stay; (b) one page for the representative: «لوحة تحكم المبيعات» and «مؤشرات الأداء» become a single entry | **(a)** now. (b) removes an entry SAL §13 lists, and is taken only if the reviewer still sees repetition after (a) | reviewer | **Provisional**, re-read after Q36: (a) — both pages stay; the one-row group «مؤشرات الموظفين» leaves his dashboard because it repeats «مؤشرات الأداء». It no longer depends on Q36 being (a) |
| Q38 | P4: the filters | «الفرص البيعية»: «له فرصة مفتوحة» and the opportunity's stage — enough? «العملاء المحتملون»: (a) the customers that came from a lead («محالون من خدمة العملاء» today, to be worded as she prefers); (b) a tab that shows the leads list beside the customers; (c) the status «عميل محتمل», which the status filter already gives. Do the same three filters also go on «الفرص البيعية» and «العملاء المحتملون»? | The two opportunity filters as written; **(a)**; the same control on the customers list only, for now | reviewer | **Answered by the reviewer**: one page — «العملاء» — with the three filters, as the owner reads it. **Provisional** inside it: (a) for «العملاء المحتملون», and the two other pages stay with their own details (§3.13) |
| Q39 | P6: «الطلبات الواردة من خدمة العملاء» | (a) leads only — today's route, nothing to build; (b) transferred requests `TRF-…` only; (c) both | **(c)** — one route for everything that comes from Customer Service | reviewer | **Answered by the reviewer: (c)** — both |
| Q40 | P6: the manager routes the transfers | For: (a) Sales only, as a setting of the receiving department; (b) every receiving department. While the Sales manager is away: (a) the transfer waits, and Customer Service's overdue notice reaches him and the Customer Service managers as today; (b) the executive may assign | **(a)** and **(a)** — the other departments did not ask, and Operations' and IT's staff take their own transfers today. It is Customer Service's module: its manager is told before R11 | owner | **Approved** (owner): (a) Sales only, as a setting; (a) the transfer waits while the manager is away. The Customer Service manager is told before R11. Q39 is answered, so R11 has every answer |
| Q41 | P6: the 24 hours of a lead | Counted from: (a) the referral by Customer Service, as today — the manager's delay in assigning uses the representative's time, and the breach notice goes to both; (b) the manager's assignment to the representative | **(a)** — SAL §3 counts from the referral, and the customer's wait starts there. The value is the setting `crm.leadRegistrationHours` | owner | **Approved** (owner): (a) from the referral |
| Q42 | P7: «الرقابة» and «الحوكمة» | Read as «الملاحظات الرقابية» and «مهامي من الحوكمة». If «الرقابة» is something else, she names the entry | As read; «الملاحظات الرقابية» follows Q25 | reviewer | **Answered by the reviewer**, taken by the owner: the reading is right, and neither is a menu entry; they reach the department's manager only, as notifications, and «مقروء» is an acknowledgment recorded as a signature (who, when, append-only). What it left open was Q45 and Q46, both approved since: (a) (§3.8; C20) |
| Q43 | P7: «المستهدفات» for the representative | (a) the entry leaves his menu; his own target is inside «مؤشرات الأداء» with the achieved amount, %, the remainder and the last change's date and reason; the old address sends him there; (b) as (a), without the change's date and reason; (c) he does not see his target at all | **(a)**. (c) contradicts SAL §15 «المستهدفات الخاصة به» and SAL §11, and a representative who cannot see his target cannot follow it | reviewer, then owner | **Approved** (owner): (a). Re-read after Q36 (c), the provisional recommendation is the same: «المستهدفات» does not stay in the representative's menu — his target is on «مؤشرات الأداء» |
| Q44 | Opened by the answer to Q23 (added 2026-12-15): Sales and the other five types | With «خدمات» only, the Sales department has no door for a device, a tool, operating materials, maintenance or «أخرى»: the portal's «المشتريات» target opens this same form and there is no plain ticket to Procurement (DECISIONS §31 Q3), so option (b) of Q23 named a door that does not exist. (a) accepted as it is: Sales raises nothing else through Procurement; a device is asked from IT by a portal ticket, as every employee does today; (b) the Sales manager keeps a second entry, the ordinary «طلبات الشراء», for the other types, with no Sales service on it; (c) the owner names who raises those purchases for Sales | **(a)** — it is what the note's «فقط» and the owner's answer say, and it needs no build. The setting is one value: it is widened the day Sales needs a tool or materials | owner | **Approved** (owner, 2026-12-15): (a) |
| Q45 | Opened by the answer to Q42: what «مقروء» settles | A Governance task asks for a reply with a proof file, and a note's corrective action asks for a reply (DECISIONS §34 Q6, Q14). (a) «مقروء — تم الاطلاع» is the receipt only: the task or the action stays open until it is answered, as §34 has it, and Governance sees both the acknowledgment and the reply; (b) «مقروء» is all that is asked of the department: no reply and no proof after it. In both: the signature is the button — opening the page or «تحديد الكل كمقروء» signs nothing | **(a)**. (b) removes the proof §34 Q6 requires and leaves Governance with a signature and no result | owner | **Approved** (owner, 2026-12-15): (a) — «مقروء» is the receipt only; the reply, and a task's proof, stay required of the named employee |
| Q46 | Opened by the answer to Q42: who receives, and where | Today a task is told to, and read by, the employees Governance named — who may be representatives — and **not** their manager; a note is told to the department's managers; an action to the employee it names. (a) the manager is added: every task, note and action addressed to his department notifies him and asks for his «مقروء», and the named employee still finds his task in «مهامي» and answers it (§34 Q3–Q4, Q9 and §40 Q27 stand); (b) the manager only: Governance names nobody below the manager, who passes the work on himself — this changes §34 Q3–Q4 and what EP1 puts in «مهامي». For the Sales department only, or for every department | **(a)**, for every department: the acknowledgment is Governance's and the menu is EP1's, and neither has a per-department branch. Built in `erp-1-governance` (R13); if (b), the EP plan gets its note from the EP branch, not from here | owner | **Approved** (owner, 2026-12-15): (a), for every department — the department's managers are told, may open and acknowledge; the named employee still answers |
| Q47 | Opened by the addition to Q16: a container sale that needs no supply | (a) as built, and as her answer to Q28 says: no Finance approval stage; Finance gets the billing request of the order, Operations gets the request at «تمت موافقة العميل», and neither waits for the other; (b) a Finance approval before Operations on that path too: one new transition, and Operations waits for Finance | **(a)** — SAL §6.1's Finance stage reviews the supplier's price and cost, which this path does not have; the sale's own price is approved on the quote by the discount matrix (SAL §7.2) (C18) | owner | **Ruled by the owner (2026-12-16)**: a container sale always passes through Procurement, so the path this question is about is not used for it, and every container sale meets Finance's approval inside Procurement's stage (SAL §6.1). The question no longer arises; what the ruling changes on the form and in the route is Q51 |
| Q48 | Opened by the layout of Q14: «الخصم» on the customer's quotation | (a) the column on the internal form and on the billing request only; the customer's document shows the net unit price (SAL §7.3); (b) the customer's document also shows the discount he was given | **(a)** (C19) | owner | **Provisional**: (a), in force until the owner says otherwise. Holds nothing |
| Q49 | Opened by R1's search (2026-12-15): the ordinals on «التقارير» and on the customer form | The note asks to remove the numbering on «لوحة تحكم المبيعات» only. The same ordinals stand on the five group titles of «التقارير» and on the two section titles of the customer form. (a) remove them there too — a wording change, the groups and sections stay in the specs' order; (b) keep them | **(a)** — one rule for the department's screens; it is two lines of the locale and a line of the wording test | reviewer, through the owner | **Open** — nothing waits for it: R1 changed the dashboard only |
| Q50 | Opened by the ruling on Q33 (2026-12-16): «أول تعامل» with a newly assigned customer | What clears the mark: (a) the first action the responsible employee records after the assignment — a communication-log entry, a follow-up date, an opportunity, a quote or a request for the customer, an edit of the file; for a lead, a change of its state or its registration as a customer — and opening the file does not clear it; (b) opening the file clears it, like an unread message. Who sees it: (a) the representative and his manager, the same badge; (b) the representative only. The look: the badge «جديد» and a tinted row | **(a)** and **(a)**; the badge and the tint together. Customers and leads both; a record he registered himself never shows it; no back-fill (§3.10) | owner | **Approved** (owner, 2026-12-16): (a) and (a), the badge and the tint together. R12's mark is built on it |
| Q51 | Opened by the ruling on Q47 (2026-12-16): «يحتاج توريداً» on a container sale | Today `needsProcurement` is true by default for a container sale and may be answered no, and the workflow lets the request go from «تمت موافقة العميل» to Operations. (a) fixed: the form does not ask it for a container sale and shows «يمر بالمشتريات»; the API refuses "no" on a new or an edited container sale; the hand-over to Operations has one trigger, Procurement's full receipt; a request already recorded with no supply keeps its path, nothing back-filled; (b) the question stays, with «نعم» as its default — for a container sold from stock | **(a)** — it is the ruling, and SAL §5.1's own mechanism raises every container sale to Procurement; (b) keeps a path the department says it does not use. DECISIONS §20 «Routes per type» then reads "always" where it reads "by default" (C21) | owner | **Approved** (owner, 2026-12-16): (a). R3's form and R4's hand-over are built on it |
| Q52 | Opened by step 1 of the reviewer's description (2026-12-16): what the customer approves on the quote of a container sale | «المواد» is not a field of the request (SAL §5.1). Its reading: (a) what the container is made of; (b) the materials it will collect. Its form: free text, like the type, the size and the colour, or a list the Sales manager keeps. The quote: (a) the quote of a container sale prints «مواصفات الحاوية» — type, size, dimensions, colour, material, count — copied from its request when the quote is sent, and the request's specification is read-only from the customer's acceptance; (b) the specification is typed in each line's description, as today | **(a)**, free text — no list is invented; **(a)** for the quote: the customer's acceptance then covers the specification Procurement receives, and nothing is typed twice (§3.9; C21) | reviewer, through the owner, for the reading; owner | **Approved** (owner, 2026-12-16): (a), free text, and (a) for the quote; R4 |
| Q53 | Opened by steps 3 and 4 (2026-12-16): the delivery date, and the receipt from the supplier | «موعد التسليم»: (a) the date agreed with the customer, typed by Sales on the request — required before «رفع طلب إلى المشتريات», shown to Procurement as its need date and to Operations with the hand-over; a change after the hand-over goes through the existing transition with its reason; (b) the day Procurement records the containers received, with nothing typed by Sales. Step 3, «طلب لاستلام الحاوية من المورد»: (a) Procurement's receipt on the same record, as built (PRC §5); (b) a separate request to Operations to collect the container from the supplier | **(a)** and **(a)**. Operations is shown both dates: the one agreed with the customer, and the day the containers were received (§3.9) | reviewer, through the owner, for the two readings; owner | **Approved** (owner, 2026-12-16): (a) and (a); R4, and R5 shows the date |
| Q54 | Opened by R10's test (2026-12-16): Finance's invoices list | `GET /finance/invoices?ownerUserId=` replaces a representative's own scope (§3.10): he reads a colleague's invoices. The file is Finance's (`modules/finance/invoices.service.ts`), so it is not changed from the Sales worktree. (a) one commit on its own branch in `erp-1-finance`, from the latest `main` — the filter added beside the scope, with a test — walked and merged alone, before R6; (b) inside R6, Finance's slice of this plan; (c) from the Sales worktree, on R10's branch, listed as a file outside Sales' folders | **(a)** — it is a leak, not a change of behaviour, and it should not wait for a slice that has other work in it | owner | **Ruled by the owner (2026-12-16)**: (a) — one commit with its test on `finance-invoice-list-scope`, opened inside `erp-1-finance` from the latest `main`. It waits for his approval to merge |
| Q55 | Opened by the owner's walk (2026-12-16): the scope of «مؤشرات التحصيل» (§3.17) | The group mixes the month's invoices («إجمالي الفواتير», «المسددة») with every unpaid invoice of any month («غير المسددة», «المتأخرة»), so its cards do not add up. (a) the two scopes stay and are written on the cards: «فواتير الشهر» over the first two, «كل ما لم يُسدَّد حتى اليوم» over the other two; (b) one scope, the month: «غير المسددة» and «المتأخرة» count the month's invoices only, and an invoice left unpaid from an earlier month leaves the dashboard when the month changes | **(a)** — a receivable is followed until it is collected, whatever month it was issued in; SAL §13 lists the cards and names no period for them; (b) would have hidden October's unpaid invoice from November's dashboard. The same caption goes on «الفواتير غير المحصلة» in «مؤشرات الأداء» | owner | **Approved** (owner, 2026-12-17): (a). His words on the walk were «وضّح النطاق أو وحّده» |
| Q56 | Opened by the owner's walk (2026-12-16): the word for a tag (§3.17) | The owner's «كل الوسوم» for the tags filter. The screens call tags «التصنيفات» — the column, «إدارة التصنيفات», «تصنيف جديد» — as SAL §10.4 does, beside «تصنيف العميل». (a) «الوسوم» wherever a tag is meant, so «التصنيف» is left to «تصنيف العميل» alone; (b) the first option of the filter only | **(a)** — the two lists were confused because one word names two things, and changing one option leaves the column «التصنيفات» beside «تصنيف العميل». It is a label on the screens; SAL §10.4's own heading is not edited | owner | **Approved** (owner, 2026-12-17): (a) — «الوسوم» wherever a tag is meant; R12 |

## 6. Permissions

Every rule below is enforced in the API; the screen only hides what the API refuses.

| Rule | Who | Where it is enforced |
|---|---|---|
| The home filter | A representative: own data only, whatever the request asks. The Sales manager: himself, his department's members, one of them, or all. The executive: read, as on the dashboard | `GET /sales/home` computes the allowed scope from the caller's permission scope and the org chart; a `userId` outside it is refused |
| The performance report | The Sales manager and the executive (Q11) | An export resource `sales.report.performance`, granted like the other thirteen |
| The report's typed notes | The Sales manager writes; the executive reads | Append-only versions; no edit, no delete |
| «العقود والمستندات» | Each list by its own permission: a representative sees his own customers' rows; invoices need `finance.invoices:view` in the caller's scope, as today | The existing list endpoints with `customerId`; no new read path |
| «طلب فوترة» from the customer file | Whoever may press it on the order or the contract today | The existing billing-request rule in `modules/sales/billing.ts` |
| The request's two answers and «مسار الطلب» | Sales writes «يحتاج توريداً من المشتريات؟» and «يحتاج زيارة من التشغيل؟» until the hand-over; whoever may open the request reads the strip | The sales request's existing fields `needsProcurement` and `needsOperations`; the strip is computed on read and stores nothing |
| The seller's data on a quote | Read by whoever may open the quote's document. Written by the Finance manager only, in «إعدادات المالية» | Finance's setting `finance.sellerProfile`, through a read Finance exports; Sales has no write path and keeps no copy |
| «الخصم» on a quote | The form and the billing request: Sales, the approver and Finance. The customer's document: never (SAL §7.3; Q48) | The customer's DTO holds no list price and no discount, as today |
| Sending an issued invoice (Q18) | Finance, as today; plus the invoice's Sales owner and the Sales manager of its department, for an issued invoice that has its PDF | Finance's service; no figure, line or state becomes editable for Sales |
| «عدد الزيارات» and the contact | Sales, until the hand-over; afterwards through the existing change transition with a reason | The sales request's workflow |
| «تم التواصل مع العميل», the visit dates | Operations' roles | Operations' module; the entry is append-only |
| «طلب تعاون مع موردين» | The Sales department's manager and delegates, as for a purchase request today | Procurement's service reads the per-department setting; a type outside it is refused |
| Hidden menu entries | Not a permission change: the API of the org chart, the delegates and the Governance notes answers exactly as today | — |
| «مقروء — تم الاطلاع» on a Governance note or task | The managers of the department the note, the task or the action is addressed to (Q46: (a)); once per person, never undone. The reply stays the named employee's (Q45: (a)) | Governance's module: the department's manager gains the read of a task addressed to his department, and nothing else; an append-only log that Governance and the executive read |
| The representative's scope | Own records only — the responsible employee — on every list, file, search, counter and card (Q33: (a), owner 2026-12-16; SAL §15) | The scope filters of §2.2; R12 adds the one test of §3.10 that walks them all as one representative against another |
| The sentence of a duplicate (R12) | A representative: the responsible employee's display name and nothing else of that file. The manager: the match, as today | `checkDuplicate` and `createCustomer` in `modules/crm/service.ts`; the hidden matches still return no id, number, phone or status |
| The mark of a new assignment (R12; Q50) | Read by the responsible employee and by whoever reads the record in a manager's scope. Nobody sets or clears it by hand | Two dates on the record, written by the assignment and by the first action; no endpoint writes either directly |
| «يحتاج توريداً» on a container sale (Q51) | Nobody answers it: it is «نعم» | Creating and editing a request refuse `needsProcurement: false` for the type |
| «موعد التسليم للعميل» and the specification of a container sale (Q52, Q53) | Sales types them, until the customer's acceptance for the specification; Procurement and Operations read them and edit neither | The request's own update rules; the two ports read the same record |
| Revenue, spending, budget | The Sales manager and the executive, read-only from Finance. A representative: none of the three; his own invoiced sales against his own target only | `salesDashboard` sends no `budget` object and no employees group to a caller whose scope is own; the reports, the export builder and Finance's revenue reports keep refusing him |
| «مؤشرات الأداء» and the target | A representative: his own KPIs and his own target, whatever `userId` the request carries; no card titled «إجمالي الإيرادات». The manager: the department's or one employee's | `salesKpis` and `listTargets`; the two task and meeting counts are added inside the same own filter; the achieved amount is Finance's revenue on every page (§3.16) |
| Customer filters | Everyone who sees the list, inside his own scope | `listCustomersQuerySchema` gains the opportunity filters; the query joins the caller's own opportunities only |
| Customer Service transfers in Sales | The Sales manager: the department's queue, and he assigns. A representative: the transfers assigned to him; he cannot take an unassigned one | `visibility` and `assignTransfer` in `modules/cs/transfers.service.ts` read the receiving department's setting (Q40); a hidden transfer answers "not found" |
| «المستهدفات» | The manager: reads and edits, as today. A representative: reads his own (the grant stays), with no menu entry | `listTargets`, unchanged |

## 7. History and data

- **Nothing is deleted.** No collection loses a field or a row. The routes `/hr/org-chart`, `/financial-requests/delegates`, `/governance/notes`, `/governance/my-tasks`, `/governance/my-notices` and `/bd/my-notices` keep answering, because notifications and the audit log link to them.
- **The org data stays whole**: departments, units, positions, `directManager`, job history.
- **The delegates already named stay** and keep their rights.
- **New fields are written on new rows only**: the visit count and the contact on a container sale, the Sales service and the linked request on a purchase request, the item's name on a quote line; and, since the rulings of 2026-12-16, the material and the customer's delivery date on a container sale, the specification copied onto its quote, and the two dates of a new assignment on a customer and on a lead. Older rows show «—» or no mark; nothing is back-filled. A container sale already recorded with no supply keeps its path. The request's two answers (`needsProcurement`, `needsOperations`) are existing fields with their existing defaults.
- **Append-only stays append-only**: the report's notes are versions; the contact step is a log entry; target versions, stage logs, send logs and price entries are untouched.
- **Removed from the code, not from the data**: the «المراحل التالية» card and its two locale keys.
- **The department smoke tests** (`apps/api/src/departments.smoke.test.ts`, `apps/web/src/test/departments.test.ts`) keep every route. Where an entry leaves the menu, its row changes from "navigation entry" to "route", in the same slice and listed in its report.
- **Audit**: every new write (a note on the report, a billing request from the customer file, a send by Sales, the contact step, a change of the visit count) produces an audit entry, and each hand-over keeps its notification.
- **The representative's changes remove no data and no grant.** `/sales/targets` keeps answering him with his own targets and sends him to «مؤشرات الأداء» for the same month, so the notifications of a changed target already stored (their link is `/sales/targets?period=`) keep working; new ones link to `/sales/kpi`. His grant `sales.targets:view` (own) stays.
- **Transfers already taken stay with whoever took them.** The new rule of §3.14 applies to transfers not yet assigned on the day it ships; no assignee is changed, no transfer is returned, and the stage log is untouched.
- **The duplicate check stores nothing new**: the employee's name is read at the moment of the check and written nowhere. A refused duplicate creates no file, as today.
- **The one «المحقق» figure changes a number on the screen, not a stored value** (§3.16): targets, their versions, invoices and notes are untouched; the figure is computed when it is read. A report exported before the change keeps the number it was exported with.
- **The seller's data is not copied into Sales.** The quote's document reads Finance's seller profile when it is drawn; the file stored when the quote is sent is the record of what was sent, as today.
- **The acknowledgment is a new append-only log** in Governance's module — the note or the task, the person, the time. The notification's read mark stays what it is, and no existing note, task or reply is rewritten.

## 8. Slices, their order, and the menu entries after EP1

**Timing.** The owner answered §5 on 2026-12-15, ruled on the reviewer's replies the same day, approved this plan's merge into `main`, and started the build with R1 and then R10; every further slice starts when he says so. DECISIONS §42 records the answers. The slices that touch neither the menu nor the home page (R1–R7, R10–R13) do not wait for EP1 or EP2. **The menu changes wait for EP1** (the menu config `shared/layout/portalNav.ts`, DECISIONS §40), so they are written once against the new config and never against the `AppShell.tsx` lines EP1 replaces. **The Sales home waits for EP2** (the new «الصفحة الرئيسية»), so its cards and its task counts are built once (§3.1).

**Who builds where** (`docs/WORKTREES.md` rule 3: a department branch changes only its own folders). Sales' slices are stacked branches in `erp-1-sales`. The parts that belong to Operations, Finance, Procurement, Customer Service and Governance are built in their own worktrees on their own branches. The branch names below are proposals.

**Order.** The slice numbers follow the order the notes arrived in, not the build order. Recommended order: in `erp-1-sales`, R1 → **R10** → R12 → R2 → R3 → R4, then R8 after EP1 and R9 after EP2 — R12 is ready since the owner's ruling of 2026-12-16 on Q33 and is stacked on R10, so it is recommended right after it, when the owner says so; in the other worktrees, **R11 first**, R6 early (R3's document reads its seller data, and R8 needs its delegates link), R7 at any time, R5 after R4, R13 at any time (Q45 and Q46 are answered). R10 and R11 come early because they are about what a representative must not see, and R10's first commit is the one «المحقق» figure that R2's report reads.

| Slice | Worktree · branch | Delivers | API and data | Shared or other files, listed again in the slice report | State on 2026-12-15 |
|---|---|---|---|---|---|
| **R1 — wording** | `erp-1-sales` · `sales-r1` | S1 (the «المراحل التالية» card removed), S2 (the ordinals removed), the search of §3.2 | none | `locales/ar/common.json` | **On `main`** since 2026-12-16 (`750a180`, inside `6f395f7`), after the owner's walk and approval. Q4 provisional; Q49 opened |
| **R2 — periods and the performance report** | `erp-1-sales` · `sales-r2` | S2 (the period choice), S3 | `period` as a month, a quarter, a year or `from`/`to` on `GET /sales/dashboard` and `GET /sales/kpi`; the report `sales.report.performance`, its actual read from Finance's revenue function (§3.16); the report's notes (append-only) | `packages/shared/src/schemas/salesManagement.ts`, the `ar` locale | **Built** on 2026-12-17 on `sales-r2`, from `main` at `5371d53`; walked by the owner the same day and approved to merge once CI is green (what the build settled is under «R2 as built» in §5). Q5–Q8 and Q10–Q12 approved, Q9 provisional. It also takes the scope of «مؤشرات التحصيل» from the owner's walk (§3.17; Q55 approved: (a)), and one fix the owner added: «متابعات مستحقة» on the Sales home counts to the end of the Riyadh day |
| **R3 — the customer file** | `erp-1-sales` · `sales-r3` | S4, S5, S6 (the request and the route) | A read for the customer's documents over the existing lists; the contract state on the customers list; the billing request from the customer file through `modules/sales/billing.ts`; the direct sale (Q17); the request forms ask the two answers — the first is fixed and shown, not asked, on a container sale (Q51) — and the page shows «مسار الطلب», computed; the quote form and the quote's document in the order of Q14, the customer's copy without «الخصم», the item's name on new quote lines | `packages/shared/src/schemas/{crm,salesPricing,salesRequests}.ts`, the `ar` locale | **Built** on 2026-12-19 on `sales-r3`, under the owner's written advance approval while he is away (not walked by him); what the build settled is «R3 as built» in DECISIONS §42, every point «مؤقت حتى اعتماد المالك». Q13 provisional; Q14, Q15, Q17 approved; Q16 answered; Q48 provisional; Q51 approved (2026-12-16), in place of Q47. The document's full head needs R6's seller read on `main`; until then it prints the name and the logo |
| **R4 — container sale, Sales' side** | `erp-1-sales` · `sales-r4` | S9 (the form, the automatic hand-over, the facts passed to Operations; and, since 2026-12-16, the specification on the quote and the delivery date) | `containerSaleDetailsSchema` gains the visit count, the contact, «المواد» and «موعد التسليم للعميل» (`requestedDeliveryDate`, the key the rental uses and both ports read), required before «رفع طلب إلى المشتريات»; `needsProcurement` is fixed for the type and refused as "no" (Q51); one automatic transition in `workflows.ts` after `execution_done`, the one trigger, and no hand-over from «تمت موافقة العميل» for the type; `opsPort.ts` passes the count, the contact and the two dates; the quote of a container sale shows and prints «مواصفات الحاوية», copied from its request when the quote is sent, and the request's specification is read-only from the customer's acceptance (Q52) | `packages/shared/src/schemas/{salesRequests,salesPricing}.ts`, `packages/shared/src/notifications.ts` if a notice is added, the `ar` locale | **Built** on 2026-12-19 on `sales-r4`, under the owner's written advance approval while he is away (not walked by him); with «عدد الزيارات» and «المواد», required with «لا يوجد», on every type that reaches Operations (DECISIONS §44 O1). What the build settled is «R4 as built» in DECISIONS §42, every point «مؤقت حتى اعتماد المالك». «بيع مواد» is the Operations plan's slice SAL-c. Q28 answered; Q29, Q30 provisional; Q32 approved; Q51–Q53 approved (2026-12-16) |
| **R5 — container sale, Operations' side** | `erp-1-ops` · `ops-sales-handoff` | S9 (the contact and «موعد التسليم للعميل» shown, «تم التواصل مع العميل», visits against the count) | `modules/ops/*`, `pages/ops/*` | `packages/shared/src/schemas/ops*.ts`; Sales' port line `modules/sales/opsPort.ts` (the count as a number) and its request page (the read of the plan); the `ar` locale | **Built** on 2026-12-19 on `ops-sales-handoff`, under the owner's written advance approval while he is away (not walked by him); «R5 as built» in DECISIONS §42, every point «مؤقت حتى اعتماد المالك». Q29, Q30 provisional; Q31 approved |
| **R6 — Finance's side** | `erp-1-finance` · `finance-sales-review` (built 2026-12-19 — DECISIONS §42 «R6 as built») | S6 (print, download, send for Sales), S8 (the link «المفوضون عن القسم» inside «الطلبات المالية»), S5 (the seller's data for the quote) | `modules/finance/invoices.{routes,service}.ts`: the send rule of Q18; a read of the seller profile exported for Sales; the logo upload on «البيانات الرسمية للجمعية»; Finance's invoice page, requests page and settings page | the `ar` locale | **Ready.** Q18–Q20, Q26 approved. The Finance manager is told before it starts |
| **R7 — «طلب تعاون مع موردين»** | `erp-1-procurement` · `procurement-sales-review` (built 2026-12-19 — DECISIONS §42 «R7 as built») | S7 (the form and the rule) | The per-department setting of allowed types, set to «خدمات» for Sales; the Sales service and the linked sales request on the purchase request | `packages/shared/src/schemas/procurement*.ts`, `packages/shared/src/settings.ts` | **Ready.** Q22 provisional; Q23, Q24, Q44 approved |
| — | — | **EP1 is on `main`; `pnpm wt:sync sales`** | — | — | — |
| **R8 — the menu** | `erp-1-sales` · `sales-r5`, built as `sales-r8` (built 2026-12-19 — DECISIONS §42 «R8 as built») | S8, S15, and S7's label (Q25–Q27 shipped for every department with the Sustainability plan's S9 on 2026-12-19 — DECISIONS §43 «Built»; R8 keeps Q43 and the label) | No data. `/sales/targets` sends a representative to «مؤشرات الأداء» for the same month (the notices of a changed target link there since R10) | The menu config EP1 creates, `apps/web/src/test/departments.test.ts`, the `ar` locale — all shared, each listed with its reason | **Waits for EP1**, and for R6 and R10 on `main` (the delegates link must exist before its entry is hidden; the target must be on «مؤشرات الأداء» before «المستهدفات» is hidden). Q25–Q27, Q43 approved; Q42 answered |
| — | — | **EP2 is on `main`; `pnpm wt:sync sales`** | — | — | — |
| **R9 — the Sales home** | `erp-1-sales` · `sales-r6` (built as `sales-r9`) | S1 (the merged cards and the filter) | `GET /sales/home?scope=&userId=`; the task counts through EP2's read in `core/tasks` | The shared filter component under `apps/web/src/shared/`, the `ar` locale | **Built** on 2026-12-19 on `sales-r9`, under the owner's written advance approval while he is away (not walked by him); «R9 as built» in DECISIONS §42, every point «مؤقت حتى اعتماد المالك» — the task counts are the department's tasks, the set «المهام والزيارات» lists. Q1, Q2 provisional; Q3 approved |
| **R10 — the representative's view** | `erp-1-sales` · `sales-rep-view`, stacked on `sales-r1` | S16 first, then S11, S12, S13 | The revenue «المحقق» read from Finance's `revenueFacts` in `achievedFrom`, `salesCellActual` and `reports.ts` (§3.16); `salesDashboard` sends no `budget` and no employees group to a caller whose scope is own; `salesKpis` gains the two counts and the target's last change, and draws no «إجمالي الإيرادات» card for him; `listCustomersQuerySchema` gains the opportunity filters. No new collection and no new grant. The scope functions are unchanged; a filter the caller asks for is now added beside his scope and no longer replaces its key (§3.10). Also built: the page «مستندات المبيعات المحققة» (`/sales/achieved`), which every «المحقق» in riyals opens — invoices, credit notes and debit notes, net before VAT; the notice of a changed target opens «مؤشرات الأداء» (S12, check 5) | `packages/shared/src/schemas/crm.ts` (Sales' own); outside Sales' folders: `apps/web/src/router.tsx` (the route of «مستندات المبيعات المحققة»), the `ar` locale, `docs/DECISIONS.md`. No Governance test moved | **On `main`** since 2026-12-16 (`6f395f7`), after the owner's walk and approval. Q35, Q37 provisional; Q36, Q38 answered; Q43 approved. Q54 opened and ruled. His notes on the walk are in §3.17. S10 moved to R12 |
| **R11 — Customer Service transfers routed by the Sales manager** | `erp-1-cs` · `cs-sales-routing` (built 2026-12-19 — DECISIONS §42 «R11 as built») | S14 | A setting beside `cs.transferDepartments` that names the receiving departments whose manager routes; `visibility`, `assignTransfer` and the recipients of the transfer notices in `modules/cs/transfers.service.ts`; `pages/cs/TransfersPages.tsx` | `packages/shared/src/settings.ts`, the `ar` locale | **Ready.** Q39 answered; Q40, Q41 approved. The Customer Service manager is told before it starts |
| **R12 — the representative's scope and the sentence of a duplicate** | `erp-1-sales` · `sales-rep-scope`, after R10 | S10: the scope test of §3.10, the sentence of a duplicate, the mark of a new assignment | `checkDuplicate` and `createCustomer` name the responsible employee for a hidden match; one API test over every list, file, search, counter, card and export; two dates on the customer and on the lead for the mark, the badge on the customers list, the leads list and the file (Q50); the transfer's two notifications are asserted, not changed | `packages/shared/src/schemas/crm.ts`, the `ar` locale | **Ready** since the owner's ruling of 2026-12-16: Q33 = (a). Q34 approved; Q50 approved (2026-12-16). It also takes the customers page's notes from the owner's walk — «كل الوسوم», the cut «الفرص البيعية: الكل», the selection boxes (§3.17; Q56 approved: (a)) |
| **R13 — «مقروء — تم الاطلاع» on a Governance note and task** | `erp-1-governance` · `gov-acknowledge` (built 2026-12-19 — DECISIONS §42 «R13 as built») | S8, check 2 | An append-only acknowledgments log; the button on the note's and the task's page; the department's managers told of, and able to open, every task, note and action addressed to their department (Q46: (a)); the named employee's reply and its proof unchanged (Q45: (a)); what Governance reads of it | `packages/shared/src/schemas/governance.ts`, `packages/shared/src/notifications.ts`, the `ar` locale | **Ready.** Q45, Q46 approved: (a). The Governance manager is told before it starts |

**The menu entries this plan changes** — all in R8, after EP1, in the config EP1 creates:

| Entry | Change |
|---|---|
| «الموظفون المفوضون» | Leaves the department manager's menu; reached from «الطلبات المالية» (Q26) |
| «الهيكل التنظيمي» | Hidden for the people Q27 names |
| «الملاحظات الرقابية» | Hidden outside Governance (Q25, Q42) |
| «طلبات الشراء» | For the Sales department's manager and delegates the label is «طلب تعاون مع موردين» |
| «مهامي من الحوكمة», «إشعاراتي من الحوكمة», «إشعاراتي من تطوير الأعمال» | No change by this plan: EP1 does it (DECISIONS §40 Q27) |
| «المستهدفات» | Leaves the menu of a user whose scope is own (the representative); the manager keeps it. His target is inside «مؤشرات الأداء» (Q43) |
| «الوارد من خدمة العملاء» | The entry stays for the representative; what it lists changes (R11), not the menu |

No entry is added: the performance report is inside «التقارير», and the new tab is inside the customer file. Two entries arrived with the sync of 2026-12-15 and are not changed by this plan: «مصفوفة الخصومات والاعتمادات» now shows to every reader of the price list, and «كشف حساب عميل» to Sales readers of invoices (DECISIONS §41.2).

**Each slice ships alone** and is walked by the owner on its worktree's servers, then merged fast-forward only, after `wt:sync`, `wt:check`, CI green and the owner's approval (`docs/WORKTREES.md`). The reviewer's checks of §3 are walked on staging once that slice is on `main` and staging has been updated from it.

**Definition of done for every slice** (CLAUDE.md): typecheck, lint and tests; an API test for each rule with an allowed and a forbidden role; all copy in `ar`, checked right-to-left at desktop and phone widths; an audit entry for every write; a notification for every hand-over; `[SAL §x]` (and `[FIN §x]`, `[PRC §x]`, `[OPS §x]` where they apply) in the commit messages.

## 9. Who owns what

| Part | Owner | Folder |
|---|---|---|
| The Sales home, the dashboard, the reports, the customer file, quotes, the sales request and its workflow, Sales' port to Operations | Sales | `apps/web/src/pages/sales/`, `apps/api/src/modules/{sales,crm}/`, `packages/shared/src/schemas/{sales*,crm}.ts` |
| The invoice's send rule, the invoice page, the delegates page and «الطلبات المالية»; the seller profile «البيانات الرسمية للجمعية», its screen, its logo and its read | Finance | `apps/api/src/modules/finance/`, `apps/web/src/pages/finance/` |
| The purchase request, its form and its settings | Procurement | `apps/api/src/modules/procurement/`, `apps/web/src/pages/procurement/` |
| The intake, the visits and the contact step | Operations | `apps/api/src/modules/ops/`, `apps/web/src/pages/ops/` |
| The receiving queue of transfers, who may take or assign, the transfer notices, the setting | Customer Service | `apps/api/src/modules/cs/`, `apps/web/src/pages/cs/` |
| Notes, tasks and the acknowledgment «مقروء — تم الاطلاع» | Governance | `apps/api/src/modules/governance/`, `apps/web/src/pages/governance/` |
| The customer duplicate check, the customers list and its filters, leads | Sales (the shared CRM module is in Sales' folders) | `apps/api/src/modules/crm/`, `packages/shared/src/schemas/crm.ts` |
| The targets | the one target store | `apps/api/src/core/targets/` — read only by this plan |
| The menu config, the router, the `ar` locale, the smoke tests, the shared filter component, `core/tasks` | shared | listed in every slice report with the reason |
| «الصفحة الرئيسية», «مهامي», «لوحة تحكم الفريق», the Governance and BD personal entries | the EP slices (`hr-ep1` → `hr-ep8`) | not touched here |
| Phase wording in Marketing's locale | Marketing | reported in §3.2, not changed here |

## 10. DECISIONS entry — written as §42

The entry is `docs/DECISIONS.md` **§42 «Sales: the reviewer's notes of 2026-12-15 — plan approval»**, written on 2026-12-15 once the reviewer had answered and `main` carried §41 (the QA findings of 2026-12-14). It records what is settled, what is provisional, and what waits for the owner: Q33. Q45 and Q46, which it first listed as waiting, were answered the same day and are recorded in it. **Nothing is built by it.**

Where this plan and §42 differ, §42 wins (CLAUDE.md); this plan is the detail behind it — the notes verbatim, the map, the cards with their checks, the conflicts, the questions with their options.

The earlier entries that §42 changes carry a dated note pointing to it: §20 «Duplicates» and «Routes per type», §27 «Who does what on a transfer», §29 Q5, §30 Q3, Q10 and Q11, §31 Q3, and §40 «The menu». §28 Q13 is unchanged (Q31). §34 Q3, Q11 and Q14 carry theirs since the owner answered Q45 and Q46.


## 11. What the reviewer walks on staging

The link and the sample accounts are in `docs/STAGING_TESTING.md`; the owner hands each tester the password. Sample data only. A screen is walked after its slice has merged into `main` and staging has been updated. If another tester already used a sample record, a new one is made from the same screen.

| Screen | The checks | Slice | Accounts |
|---|---|---|---|
| S1 «الواجهة الرئيسية للمبيعات» | §3.1 | R1, R9 | sultan, reem, majed |
| S2 «لوحة تحكم المبيعات» | §3.3 | R1, R2 | sultan, abdullah |
| S3 «تقرير أداء القسم» | §3.4 | R2 | sultan, reem, abdullah |
| S4 «ملف العميل» and the customers list | §3.5 | R3 | reem, majed |
| S5 «عرض سعر» from the customer file, and the quote's document | §3.5 | R3, R6 | reem, abdullah (approval), shahad |
| S6 «طلب فوترة», the request's route, and the issued invoice | §3.5 | R3, R6 | reem, majed, shahad, nasser |
| S7 «طلب تعاون مع موردين» | §3.7 | R7, R8 | sultan, reem, nasser, khalid |
| S8 the Sales manager's menu, and «مقروء» on a Governance note | §3.8 | R6, R8 (and EP1), R13 | sultan, bassam, nawaf, reem |
| S9 container sale to Operations | §3.9 | R4, R5 | reem, nasser, khalid, fahad |
| S10 «العملاء» للمندوب: the scope, the sentence of a duplicate and the badge «جديد» | §3.10 | R12 | reem, majed, sultan |
| S11 «لوحة تحكم المبيعات» as the representative sees it | §3.11 | R10 | reem, sultan |
| S12 «مؤشرات الأداء» for the representative | §3.12 | R10 | reem, sultan |
| S13 the customers list's filters | §3.13 | R10 | reem, sultan |
| S14 «الوارد من خدمة العملاء» and the leads | §3.14 | R11 | arwa, sultan, reem, majed, khalid |
| S15 the representative's menu | §3.15 | R8 (and EP1) | reem, sultan, bassam |
| S16 «المحقق»: one figure in «المستهدفات», «مؤشرات الموظفين» and «مؤشرات الأداء» | §3.16 | R10 | sultan, reem |

**Not verified in a browser.** This plan was written from the code, one screenshot, and the owner's descriptions of three images that are not in the repository. Since the first version, three points were settled by reading: a Governance note does notify its department's managers (§3.8); credit and debit notes are in the dashboard's revenue and not in the targets' (§3.16); a representative's statement link shows his own customers (DECISIONS §41.2). The points still marked "to verify in the slice" are: the unused locale key of §3.2; the download button a Sales reader sees on an issued invoice (§3.5); that each service type's workflow yields its «مسار الطلب» (§3.5); how the server-rendered quote carries the logo, and that the riyal sign prints in its font (§3.5); a revenue target by material when a note's line names no item (§3.16); the scope of the shared tasks endpoint and of discussions, calendar, comments and documents for a representative (§2.2 "to prove" — the test of §3.10 settles them in R12).

**What the server already refuses.** Two of the representative's notes (P1's scope and P2's totals) describe things the API does not send him today, with the one exception of §3.14. They are still work in this plan: the labels that read as department figures are corrected (§3.11), and the scope is proved by one test over every surface (§3.10).
