# Operations: plan for the reviewer's notes

Written 2026-12-15 on `ops-review-plan` in the worktree `erp-1-ops`, from `origin/main` at `c7615be`, and synced to `afbfc8e` before the push. Sources: the reviewer's notes on the Operations department, written as the Operations manager on staging (§0); the owner's brief that came with them and the owner's two corrections of the same day; `docs/SPECS.md` (OPS whole; SAL §5, §6 and §10.3; SUS §6 and §9–§11; CS §6.2 and §6.4–§6.8); `docs/DECISIONS.md`; `docs/OPS_PLAN.md` and `docs/OPS_COVERAGE.md`; `docs/SALES_REVIEW_PLAN.md`, approved in DECISIONS §42 and merged into `main` while this plan was being written; `docs/EP_REDESIGN_PLAN.md` on `origin/hr-ep-plan` (DECISIONS §40); `docs/APP_PLAN.md` on `origin/cs-app-plan` (a draft, not approved); the code on `main`.

**Status.** A plan only. This branch changes no product code, no setting, no seed and no DECISIONS entry; its only file is this one. **The owner's questions were answered on 2026-12-16** (§5): every recommendation is approved, the values stay empty until the owner gives them, and the regions of the monthly table are the list written in the template. The owner also said: no merge and no build. The reviewer's seventeen questions are ready to send (§5). No slice starts before the owner says so.

**The two images did not reach this session, twice.** The brief says two images are attached: (1) the monthly table the reviewer keeps today in Excel, (2) the page «التقرير اليومي لعمليات الاستلام والأوزان» on staging. Neither arrived with the brief on 2026-12-15, and neither arrived when the owner sent them again with the answers on 2026-12-16: both messages reached the session as text only. So §3.5 is **not yet checked against the template**, and the template's list of regions is not written here. Image (2) is replaced by reading the page's code. Image (1) is known only from the owner's written description of its parts (§0); its exact rows and columns are asked in Q16, and no name and no figure from it appears anywhere in this plan.

**How today's screens were read.** From the code on `main`: the menu (`apps/web/src/shared/layout/AppShell.tsx`), the pages under `apps/web/src/pages/ops/`, the routes, services and roles under `apps/api/src/modules/ops/`, the ports Sales, Sustainability and Customer Service export to Operations, the shared pieces (`core/discussions`, `core/comments`, `core/tasks`, `core/export`, `core/targets`), and the `ar` locale for every label quoted here. No browser was driven and the staging link was not opened (the owner's instruction); the local seed was not used. A point only a screen or a test can settle is marked "to verify in the slice".

**What was read of DECISIONS.** §26, §27, §28 and §36–§42 in full; §8, §15, §17, §18, §20, §29–§31, §34 and §35 by their relevant answers; §1–§7, §9–§14, §16, §19, §21–§25, §32 and §33 by keyword search only (Operations, discussions, targets, export, ratings, tasks, regions, the shared calendar). The search found nothing that touches the notes beyond §1 item 11 (the platform has no PDF renderer yet) and §7 (the thin Operations stage on the Sales record).

**Conventions.** Each part of a note is marked:

- **exists** — on `main` today; the plan only says where.
- **change** — exists and is altered.
- **new** — does not exist.
- **remove** — leaves a menu or a screen; nothing is deleted from the data.

**Four rules run through the plan.**

1. **One record per real thing.** An incoming request is the source department's record; Operations adds its own fields beside it and never a second number or state (DECISIONS §28 Q1). One weights store, one target store (DECISIONS §34 a), one customer file.
2. **The server is the source of truth.** Every rule below is enforced in the API; a screen only hides what the API refuses.
3. **Financial figures outside Finance are read-only** (golden rule 5). Revenue in an Operations table is read from Finance, or shown as «—».
4. **Nothing is deleted from history.** A weight is corrected by a new row; notes, targets and typed figures are versions.

**Screens.** Six cards, S1–S6, one per note in §3. Each is «قبل / بعد / ما تتحقق منه المراجِعة» in Arabic and uses the sample accounts of `docs/STAGING_TESTING.md`.

## 0. The notes, verbatim

Written by the reviewer while signed in as the Operations manager on staging:

```text
قسم التشغيل مدير التشغيل ➖
مراجعة الجدول اللذي يستقبل الاشعارات من قسم التنمية و المبيعات و خدمة العملاء ( للأفراد).
في اي خانة يمكن مناقشة الاقسام مع بعض ( مساحة التعاون )؟
خانة مهامي اليوم :كيف يمكنني إضافتها او المقصود فيها متابعة العمل؟
في الطلبات الواردة لازم استقبل من المبيعات عدد الزيارات المطلوبة ونوع العقد وذكر المواد لو كانت مواد محددة.
إرفاق الجدول للمتابعة للأوزان المحصلة من الاقسام مثل التنمية و المبيعات و التطبيق و السكراب و الورق .
التقرير اليومي للعمليات و الستلام ( مراجعة تصدير الوزن )
```

**The two images, as the brief describes them** (neither was seen — see above):

- **Image (1), the monthly table — the structure only.** The template is titled «قسم إدارة المشاريع» and is kept by month. The brief names these parts: «رضا العملاء»; execution on time for each source, each with its target; «الأخطاء التشغيلية»; sales of scrap and of paper by region, by weight and by revenue; «موقع الشاهد»; notes; a column «التطبيق» holding monthly request counts; target values; a list of regions. No person's name and no figure from the template is written in this plan.
- **Image (2)** is the page «التقرير اليومي لعمليات الاستلام والأوزان» (`/ops/weights`), read here from its code (§3.6).

## 1. Reading of the notes

The first line names the seat: the Operations manager («مدير التشغيل», sample account `khalid`). The six lines after it are the notes.

| # | The note | Read as | Where |
|---|---|---|---|
| N1 | «مراجعة الجدول الذي يستقبل الإشعارات من قسم التنمية والمبيعات وخدمة العملاء (للأفراد)» | The intake table of Operations. «خدمة العملاء (للأفراد)» is the requests of the customer app's users (the owner's correction): the app exists and is integrated through `/api/portal` (DECISIONS §36); only the integration plan is deferred until the system is approved | §3.1, S1 |
| N2 | «في أي خانة يمكن مناقشة الأقسام مع بعض (مساحة التعاون)؟» | Where departments talk to each other. «مساحة التعاون» is the name DECISIONS §40 gives the discussions section | §3.2, S2 |
| N3 | «خانة مهامي اليوم: كيف يمكنني إضافتها أو المقصود فيها متابعة العمل؟» | What the entry «مهامي اليوم» is for, how a task reaches it, and what a manager should find there | §3.3, S3 |
| N4 | «في الطلبات الواردة لازم أستقبل من المبيعات عدد الزيارات المطلوبة ونوع العقد وذكر المواد لو كانت مواد محددة» | Three facts Sales must send with a request: the number of visits, the contract type, the named materials | §3.4, S4 |
| N5 | «إرفاق الجدول للمتابعة للأوزان المحصلة من الأقسام مثل التنمية والمبيعات والتطبيق والسكراب والورق» | The monthly table of image (1): the system should produce it | §3.5, S5 |
| N6 | «التقرير اليومي للعمليات والاستلام (مراجعة تصدير الوزن)» | The daily report page of image (2): its export, and the weights in the export | §3.6, S6 |

## 2. Today's map on `main`

### 2.1 Who is who

| Role | How it is held | Sample account |
|---|---|---|
| «مدير التشغيل» (`ops_manager`) | implied for the department manager of «التشغيل» | `khalid` — also the direct manager of the other four |
| «موظف التشغيل» (`ops_staff`) | granted by the system admin | `fahad` («مشرف الموقع»; also Operations' Finance delegate) |
| «الموظف الميداني» (`ops_field`) | implied for every member of the department | `rashed` (driver, leader of the sample team), `omar`, `yousef` |
| The executive | read of everything in Operations, and export of its reports | `abdullah` |

"The desk" below means the manager and the Operations employee together (`ops_staff` or `ops_manager`); "a reader" is the desk or anyone with an all-scope view (the executive).

### 2.2 The Operations group of the menu

| Menu entry | Route | Manager | Staff | Field | What it shows | Mark |
|---|---|---|---|---|---|---|
| «الصفحة الرئيسية للتشغيل» | `/ops` | yes | yes | yes | Six counters and the list «الطلبات المسندة إليّ»; field staff see only «مسندة إليّ» | exists |
| «لوحة تحكم التشغيل» | `/ops/dashboard` | yes | no | no | §2.4 | exists |
| «مهامي اليوم» | `/ops/field` | yes | yes | yes | Today's visits assigned to the caller or the caller's team | **change** (§3.3) |
| «الطلبات الواردة» | `/ops/requests` | yes | yes | no | The intake table — the table of N1 | **change** (§3.1) |
| «الزيارات الميدانية» | `/ops/visits` | yes | yes | no | Every visit, with filters | exists |
| «التقويم التشغيلي» | `/ops/calendar` | yes | yes | yes | Tasks, visits, deliveries and pickups; «يومي» for the day | exists |
| «خدمة بيع السكراب» | `/ops/scrap` | yes | yes | no | Scrap requests and their steps | exists |
| «توصيل الحاويات» | `/ops/deliveries` | yes | yes | no | Deliveries and returns | exists |
| «مخزون الحاويات» | `/ops/containers` | yes | yes | no | The container registry | exists |
| «السيارات» | `/ops/vehicles` | yes | yes | no | Vehicles and bookings | exists |
| «التوفر حسب المنطقة» | `/ops/availability` | yes | yes | no | Availability search | exists |
| «مسح رمز حاوية» | `/ops/scan` | yes | yes | yes | QR scan | exists |
| «التقارير التشغيلية» | `/ops/reports` | yes | no | no | The seven OPS §6 reports on the export builder | **change** (§3.6) |
| «نموذج أوزان الجمعيات والمبادرات» | `/ops/weights/new` | yes | yes | no | The weights form (SUS §10) | exists |
| «التقرير اليومي للأوزان» | `/ops/weights` | yes | yes | no | Page title «التقرير اليومي لعمليات الاستلام والأوزان» — the page of N6 | **change** (§3.6) |
| «إعدادات التشغيل والفرق» | `/ops/settings` | yes | yes | no | Teams, lists and settings; the manager edits | exists |
| «المتابعة الشهرية» (name proposed) | — | — | — | — | The monthly table of N5 | **new** (§3.5) |

### 2.3 Other entries the Operations manager sees that the notes touch

| Menu entry | Group | Route | Shown to | Note | Mark |
|---|---|---|---|---|---|
| «الطلبات الواردة من المبيعات» | «المبيعات» | `/incoming` | the desk (Sales lists Operations as a holder of its stage) | The thin Sales stage of before Operations was built. Shows the same Sales requests as the intake, without Operations' fields | **remove** from the desk's menu (§3.1) |
| «الوارد من خدمة العملاء» | «خدمة العملاء» | `/incoming/cs` | the desk (a receiving department of transfers) | The same transfers as the intake, in Customer Service's columns | **remove** from the desk's menu (§3.1) |
| «النقاشات بين الأقسام» | main | `/discussions` | every employee | The discussions between departments — «مساحة التعاون» of N2 | exists; label changes with EP1 (§3.2) |
| «مهامي» | main | `/tasks` | every employee | Tasks from every module, with «أعمال مسندة إليّ من الأقسام», where Operations visits already appear | exists |
| «لوحة مهام القسم» | main | `/tasks/board` | the desk | The department's task board | exists |
| «التقويم» | main | `/calendar` | every employee | The platform calendar | exists |
| «الإشعارات» | main | `/notifications` | every employee | The notification centre: the referral notices land here | exists |
| «المستهدفات» | «الحوكمة والرقابة» | `/governance/targets` | department managers | The one target store, as a department manager reads it. Operations has no measure in it today (§3.5) | exists |

DECISIONS §42 (Q25–Q27, Q42) decided for every department that «الملاحظات الرقابية» and «مهامي من الحوكمة» are not menu entries of a department and reach its manager as notifications, that «الموظفون المفوضون» is reached from «الطلبات المالية», and that «الهيكل التنظيمي» is hidden for department managers. They leave the Operations manager's menu with the slices of that decision (R8 after EP1, R13); this plan does not repeat them.

«التقويم المشترك» is not shown to Operations today: the sharing departments are Marketing, Sales and Sustainability. DECISIONS §40 adds the rule «المبيعات + التشغيل» for a signed contract whose services need Operations (slice EP7, provisional).

### 2.4 The numbers the manager sees

- **`/ops`** — counters «مسندة إليّ», «طلبات جديدة», «الطلبات المعلقة», «متأخرة عن الجدولة», «بلا موظف مسؤول», «مكتملة». Each opens the intake with its filter.
- **`/ops/dashboard`** — fifteen cards: «إجمالي الطلبات الواردة», «الطلبات الجديدة», «الطلبات المعلقة», «بانتظار القسم المحيل», «الطلبات المتأخرة», «الطلبات المكتملة», «الزيارات المجدولة», «الزيارات المنفذة», «عمليات الجمع», «عمليات الاستلام», «الحاويات المتاحة», «الحاويات المستخدمة», «الحاويات تحت الصيانة», «السيارات المتاحة», «السيارات المشغولة». Three panels: «إجمالي الأوزان المستلمة حسب نوع المادة» (opens the daily report for the period), «توزيع الطلبات والموارد حسب المنطقة والمدينة», and «أداء الموظفين والفرق الميدانية» — assigned, done, not done, postponed, done on its day, hours to scheduling, hours to completion, kilograms recorded, still open after its day; counts and times only, no score, ranking or target (DECISIONS §28 Q15).
- **A finding, since the reviewer will compare numbers:** the card «الزيارات المجدولة» leaves cancelled visits out, and the list it opens does not. To fix in the first Operations slice.
- **What the dashboard does not hold today**, and the monthly table asks for: execution on time for each source department, customer satisfaction, an errors figure, revenue, any target (§3.5).

### 2.5 What the Operations employee and the field employee see

- **The Operations employee (`fahad`)** sees every entry of §2.2 except «لوحة تحكم التشغيل» and «التقارير التشغيلية», plus both entries of §2.3 that leave. The role holds no report and no export right: on the daily report page it reads, and nothing more.
- **The field employee (`rashed`, `omar`, `yousef`)** sees four Operations entries: «الصفحة الرئيسية للتشغيل» (the one counter «مسندة إليّ»), «مهامي اليوم», «التقويم التشغيلي», «مسح رمز حاوية»; and the personal entries of the main menu. No intake, no report, no weights page: weights are entered from the visit.

### 2.6 Server scope

- The intake, the visits list and the weights report answer a reader only. A field employee asking for them is refused; a visit opens for its assignees and their team.
- Referral notices («وصول طلب من المبيعات إلى التشغيل», and the Sustainability and Customer Service ones) go to the desk only. The late notice goes to the Operations managers and the request's assignee.
- `GET /ops/visits/day`, behind «مهامي اليوم», has no role check: it returns the caller's own visits and the caller's teams', whoever calls.
- Only the Operations manager assigns a request; the assignee of a Customer Service transfer must be on the desk.

## 3. Note by note

### 3.1 N1 — the table that receives the notices

**What the note asks.** To review the table that receives the notices from Sustainability, Sales and Customer Service, the last one for individuals.

**Today.** The table is «الطلبات الواردة» (`/ops/requests`, `pages/ops/IntakePages.tsx`). Its subtitle is the spec's own sentence: «استقبال الطلبات والإشعارات من الأقسام المرتبطة — رقم الطلب وحالته من سجل القسم المحيل نفسه» (OPS §2.1, §8.1).

- **It is one table already.** Four source types land in it: «طلب خدمة من المبيعات», «مبادرة», «طلب إتلاف مواد مجاناً», «طلب محال من خدمة العملاء». Procurement is not a source: its deliveries reach the container registry (OPS §4).
- **Columns:** «رقم الطلب», «القسم المحيل», «الجهة المستفيدة», «نوع الخدمة», «المنطقة» (region and city), «تاريخ الإحالة», «الموظف المسؤول عن التنفيذ», «حالة الطلب» (the source's own state, and a badge «متأخر»).
- **Filters on the screen:** search, «مصدر الطلب», «الوضع لدى التشغيل» (جديد / قيد العمل / بانتظار القسم المحيل / مكتمل / مغلق), region, city, assignee, and four boxes: «المعلقة فقط», «المتأخرة فقط», «بلا موظف مسؤول», «المسندة إليّ». The period (from, to) and the service type are accepted by the API and have no control on the screen.
- **The same records appear in two older pages** the desk still has in its menu (§2.3). DECISIONS §28 said of them: "The old pages (`/incoming`, `/ops/sustainability`, `/incoming/cs`) keep working for the desk; they move in O2." Only the Sustainability one moved (it redirects to the intake). `docs/STAGING_TESTING.md` still sends the tester to «الوارد من خدمة العملاء» for the Customer Service walk.
- **The table does not say whether the customer is an individual or an organization.**
- DECISIONS §42 changed who routes a transferred request inside Sales only (the manager assigns). The other receiving departments, Operations among them, are unchanged: in Operations the manager assigns already.

**What reaches Operations from Customer Service today, and what waits for the app.**

| | Today | With the app integration |
|---|---|---|
| What arrives | A transferred request `TRF-…` only (CS §6.7): an agent hands a conversation's matter to Operations. The topics are the provisional list of DECISIONS §27 («تأخر الجمع، الزيارات، الحاويات، استلام المواد») | «طلب جمع من التطبيق» made by an app user (CS §6.2; OPS §2.1 «طلبات الجمع») |
| What Operations sees | «العميل» (name and file number), «نوع الطلب», «مستوى الأهمية», «الوصف», «الموظف المسؤول عن المتابعة», «الموعد المستهدف للمعالجة», and the question and answer between the two departments. **The address arrives empty and there is no phone** | The customer, the material, the estimated quantity, the preferred time and the address from the app |
| What Operations does | Takes it, starts, asks Customer Service, opens a visit, records the result, or returns it as not Operations'. Only Customer Service closes it; a visit never completes a transfer by itself | Schedules a collection visit; the weights land in the one store and go back to the app |
| Individuals | A transfer may concern an individual or an organization; nothing marks which | Every app request is an individual's |
| Where it is planned | built (DECISIONS §27, §28 Q14) | `docs/APP_PLAN.md` on `origin/cs-app-plan`, slice A3: the request is a Customer Service record that enters this same table as a fifth source. A draft: not approved, and deferred until the system is approved (the owner, 2026-12-15) |

Nothing of the app exists in the code today: `/api/portal` is a comment in `apps/api/src/app.ts`, and Customer Service has a channel label «تطبيق» typed by hand.

| The note | Today | Mark | What is missing |
|---|---|---|---|
| A table that receives the notices of Sustainability, Sales and Customer Service | «الطلبات الواردة», one table, four source types | exists | — |
| One table for every source | The intake is one; two older pages repeat it for the desk | **remove** | The two entries leave the desk's menu; their links open the intake |
| «خدمة العملاء (للأفراد)» | Transfers only; the customer's kind is not shown; address and phone are empty | **change** | The kind as a column and a filter; phone and address from the customer file |
| The app's requests | not in the system | **new**, not in this plan | The fifth source, with the app integration (A3) |
| Narrowing the table | Period and service filter only by link | **change** | Two controls on the screen |
| The notice itself | Sent to the desk on every referral | exists | — |

**What the plan recommends.**

- «الطلبات الواردة» stays the one table. The reviewer confirms it is the table meant and says what the review found wrong in it (Q1).
- A column and a filter for the customer's kind, read from the one customer file by the request's customer; a Sustainability entity shows «—» (Q3). The period and the service type get controls.
- A transferred request shows the customer's phone and address, read through Customer Service's port within its share policy (DECISIONS §27); built in Customer Service's folder (Q4).
- The two older entries leave the desk's menu (Q2). The routes stay; for a member of the desk they open the intake filtered to that source. Other receiving departments keep «الوارد من خدمة العملاء» unchanged. To verify in the slice, before the entries leave: every action the older pages give the desk exists on the Operations request page.
- For a transfer, the assignee picker lists the desk only: the server already refuses a field employee there, and the dialog still offers them.
- Nothing is built for the app here, and no request is copied by hand into Operations meanwhile (Q5). The Operations side of A3 is one more source in this table.

> **S1 — «الطلبات الواردة»** · `/ops/requests` · slices OR1, and OR7 for the menu · open: Q1–Q5
>
> **قبل:** جدول واحد يجمع طلبات المبيعات والمبادرات وطلبات الإتلاف المجاني والطلبات المحالة من خدمة العملاء، بأعمدة: رقم الطلب، القسم المحيل، الجهة المستفيدة، نوع الخدمة، المنطقة، تاريخ الإحالة، الموظف المسؤول عن التنفيذ، حالة الطلب. لا يظهر هل العميل فرد أو منشأة، ولا يوجد فلتر ظاهر للفترة ولا لنوع الخدمة. الطلب المحال من خدمة العملاء يصل بلا جوال وبلا عنوان. وفي القائمة صفحتان أقدم تعرضان السجلات نفسها: «الطلبات الواردة من المبيعات» و«الوارد من خدمة العملاء».
>
> **بعد:** الجدول نفسه، ومعه عمود وفلتر لنوع العميل، وفلتر للفترة ولنوع الخدمة. الطلب المحال من خدمة العملاء يعرض جوال العميل وعنوانه من ملف العميل. تخرج الصفحتان الأقدم من قائمة التشغيل، ورابط كل واحدة يفتح «الطلبات الواردة» على مصدرها. طلبات عملاء التطبيق تدخل الجدول نفسه مصدراً خامساً عند ربط التطبيق، وليست ضمن هذه الخطة.
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب khalid: «الطلبات الواردة» تعرض طلباً من المبيعات ومبادرة وطلب إتلاف مجاني وطلباً محالاً من خدمة العملاء في جدول واحد، وكل طلب برقمه وحالته من قسمه.
> 2. فلتر نوع العميل يعرض طلبات الأفراد وحدها، وفلتر الفترة يعرض ما أُحيل فيها فقط.
> 3. بحساب arwa (خدمة العملاء): تحويل طلب عميل إلى التشغيل، ثم بحساب khalid يظهر الطلب في الجدول ومعه جوال العميل وعنوانه.
> 4. قائمة khalid وقائمة fahad لا تعرضان «الطلبات الواردة من المبيعات» ولا «الوارد من خدمة العملاء»، وكل ما كان يُعمل فيهما يُعمل من صفحة الطلب في التشغيل.
> 5. بحساب rashed (ميداني): الجدول لا يظهر في القائمة، ورابطه المباشر يُرفض.

### 3.2 N2 — «مساحة التعاون»

**What the note asks.** In which entry departments discuss with each other.

**Today.**

- **The entry exists:** «النقاشات بين الأقسام» in the main menu (`/discussions`), shown to every employee. A discussion is tied to a record, addressed to a department, numbered `DSC-…`, with the states جديدة / قيد المعالجة / بانتظار الرد / تم الحل / مغلقة (SAL §10.3). The target department's members and managers are notified when it opens, on every reply and on every change of state; only the requester closes it.
- **A thread can be opened from two pages only:** the customer file and the Sales request page. **No Operations page has a discussions panel**, although the API is ready for it: the record types of every source the intake shows are registered (`sales_request`, `sustainability_initiative`, `sustainability_destruction`, `cs_transfer`), and so are `ops_job` and `ops_visit`. `docs/OPS_PLAN.md` intended discussions on Operations records; the panel was not built.
- **So today the Operations manager can discuss a Sales request only by leaving Operations:** the request page has «فتح الطلب في صفحة القسم المحيل», and the panel is on that Sales page. For an initiative or a destruction request there is no door at all.
- **Comments** (`core/comments`) work in the API on any record; the web shows a thread only on the internal ticket page.
- **Other channels between Operations and a department today:** the question and answer on a Customer Service transfer («استفسار القسم», «رد خدمة العملاء»), the required reason on a postponement, a cancellation or a rejection, the notices of a visit's result to the source's followers, and internal tickets. «ملاحظات التشغيل» is internal to Operations.

**Against DECISIONS §40.** §40 renames the section «النقاشات (مساحة التعاون)», makes it the seventh basic section of the menu for every role (slice EP1 in `erp-1-hr`), and adds a general thread, «موضوع عام», addressed to a department without a record, with the same states, log and numbers (Q25 there, slice EP8). So the name the reviewer uses and the general discussion are decided already and are built by the portal's slices. What §40 does not cover is the door from an Operations record.

| The note | Today | Mark | What is missing |
|---|---|---|---|
| An entry where departments discuss | «النقاشات بين الأقسام», main menu | exists | — |
| The name «مساحة التعاون» | not on the screen | **change**, by EP1 | Nothing in this plan |
| A discussion without a record | not possible | **new**, by EP8 | Nothing in this plan |
| A discussion from an Operations request or visit | not possible from Operations' pages | **new** | A panel on the request page and on the visit page |

**What the plan recommends.**

- A discussions panel on the Operations request page, **tied to the source record**, not to Operations' own file: a thread opened by Operations on a Sales request is the same thread Sales sees on its page. One request, one list of threads (Q7).
- The panel on a Sales request, an initiative and a free destruction request. A Customer Service transfer keeps its own question and answer, which is the same thing under another name; no second channel is added there (Q7).
- A panel on the visit page, tied to the visit, for matters of that visit.
- No comments thread is added to Operations records: discussions are the one place to talk (Q8).
- A panel on the initiative page or the destruction request page of Sustainability is Sustainability's to add, in its folder. Until then Sustainability finds the thread in «النقاشات» and through its notice.
- To verify in the slice: that the desk may open and read a thread on each source record in every state the intake shows it.

> **S2 — «النقاشات» على طلب التشغيل** · `/ops/requests/:type/:id`, `/ops/visits/:id` · slice OR2 · open: Q6–Q8
>
> **قبل:** «النقاشات بين الأقسام» موجودة في القائمة الرئيسية، لكن لا يمكن فتح نقاش من صفحات التشغيل. لمناقشة طلب مبيعات يخرج مدير التشغيل إلى صفحة الطلب في المبيعات، ولا يوجد باب لمناقشة مبادرة أو طلب إتلاف مجاني.
>
> **بعد:** في صفحة الطلب في التشغيل قسم «النقاشات» يعرض نقاشات الطلب نفسه ويفتح نقاشاً جديداً مع القسم المحيل أو أي قسم آخر. النقاش الذي يفتحه التشغيل على طلب مبيعات تراه المبيعات في صفحة الطلب عندها، والعكس؛ وبقية الأقسام تجده في «النقاشات» ويصلها إشعاره. وصفحة الزيارة فيها القسم نفسه. اسم القسم في القائمة «النقاشات (مساحة التعاون)» والموضوع العام بلا سجل يأتيان مع البوابة الجديدة.
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب khalid: فتح طلب مبيعات من «الطلبات الواردة»، ثم «نقاش جديد» موجَّه إلى المبيعات. يظهر النقاش برقمه وحالته «جديدة».
> 2. بحساب sultan (مدير المبيعات): يصله إشعار، ويجد النقاش نفسه في صفحة الطلب في المبيعات وفي «النقاشات»، ويرد عليه.
> 3. بحساب khalid: يصله إشعار الرد، ويغلق النقاش. لا يستطيع غيره إغلاقه.
> 4. بحساب khalid: نقاش على مبادرة موجَّه إلى التنمية. بحساب dana يصلها إشعار وتجد النقاش في «النقاشات» وترد عليه.
> 5. طلب محال من خدمة العملاء: لا يظهر قسم النقاشات، ويبقى «استفسار القسم» و«رد خدمة العملاء».

### 3.3 N3 — «مهامي اليوم»

**What the note asks.** How to add to «مهامي اليوم», or whether the entry is for following the work.

**Today.** `/ops/field` (`pages/ops/VisitsPages.tsx`, `GET /ops/visits/day`).

- **Whom it was built for:** the field employee. OPS §7: «الموظف الميداني: عرض المهام المسندة إليه وتسجيل الزيارات والصور والأوزان والموقع». Its subtitle: «زياراتي وزيارات فريقي لهذا اليوم بالترتيب — اتصال، خرائط، بدء، صور، أوزان، إنهاء». It lists **visits**, not tasks: today's visits assigned to the caller or to a team the caller belongs to, with the phone, «فتح في الخرائط» and «فتح الزيارة», and a card «زيارات سابقة لم تُغلق».
- **Why the manager sees it:** the menu shows it to every member of Operations, the desk included. A manager is rarely the assignee of a visit, so the page answers «لا توجد زيارات مسندة إليك في هذا اليوم». That empty page with the word «مهامي» is what the note describes.
- **Why there is no "add":** nothing is added from this page. A visit reaches it when the desk creates it from a request: the request page → «زيارات الطلب» → «زيارة جديدة», choosing the employees or a team (teams are set by the manager in «إعدادات التشغيل والفرق»). Assigning the *request* to an employee is another thing: it shows on «الصفحة الرئيسية للتشغيل», not here.
- **The assignees of a visit cannot be changed after it is created.**
- **Where the manager follows the day today:** «التقويم التشغيلي» → «يومي»; «الزيارات الميدانية» with today's date in both ends of the period; «لوحة تحكم التشغيل» for today. Three places, none of them named for it.

**Against DECISIONS §40.** §40 makes «مهامي» a basic section for every role, holding the caller's tasks from every module. Operations visits already reach it, under «أعمال مسندة إليّ من الأقسام». The portal plan keeps `/ops/field` in the Operations group as the field employee's day. So after EP1 a manager has «مهامي» (own tasks, every module) and, lower down, «مهامي اليوم» (own visits today): two entries with nearly the same name, the second one empty for a manager.

| The note | Today | Mark | What is missing |
|---|---|---|---|
| A page of the day's field work | «مهامي اليوم», for the caller's own visits | exists | — |
| "How can I add to it?" | Not from the page; a visit is created from its request | **change** | The page says so and links to where a visit is created |
| "Or is it for following the work?" | For the field employee's own work; the manager's view is empty | **change** | The team's day for the desk |
| Moving a visit to another employee | not possible | **new** | Reassigning before the visit starts |

**What the plan recommends.**

- The field employee's page stays as it is.
- For the desk the page opens on the team's day: every visit of the department for the chosen day, grouped by employee and team, each with its state, and the earlier visits still open. A switch brings back the caller's own visits. The server gives the team's day to the desk only (today the endpoint checks no role) (Q9).
- One line under the title says where a visit comes from, with a link to «الطلبات الواردة», where it is created. No second door for creating a visit is added.
- The manager may move a visit that has not started to another employee or team, with a reason, logged, and both sides told (Q11).
- The name is asked (Q10). The recommendation keeps «مهامي اليوم» for field staff and shows the desk the same page titled by what it holds.

> **S3 — «مهامي اليوم»** · `/ops/field` · slice OR3, and OR7 for the name in the menu · open: Q9–Q11
>
> **قبل:** الصفحة تعرض زيارات اليوم المسندة إلى صاحب الحساب أو إلى فريقه. مدير التشغيل يجدها فارغة: «لا توجد زيارات مسندة إليك في هذا اليوم». لا يوجد زر إضافة، لأن الزيارة تُنشأ من صفحة الطلب («زيارات الطلب» ← «زيارة جديدة»). ومن أُسندت إليه زيارة لا يمكن تغييره بعد إنشائها.
>
> **بعد:** الموظف الميداني يرى الصفحة كما هي. مدير التشغيل وموظف التشغيل يريان زيارات القسم كلها لليوم المختار، مرتبة حسب الموظف والفريق وبحالة كل زيارة، ومعها الزيارات السابقة التي لم تُغلق، مع زر يعيد زياراتهما هما. تحت العنوان سطر يوضح أن الزيارة تُنشأ من الطلب، ورابط إلى «الطلبات الواردة». ولمدير التشغيل نقل زيارة لم تبدأ إلى موظف أو فريق آخر مع ذكر السبب.
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب khalid: الصفحة تعرض زيارات اليوم لكل من rashed وomar وyousef، كل زيارة بحالتها، وتغيير التاريخ يعرض يوماً آخر.
> 2. بحساب khalid: من طلب وارد، «زيارة جديدة» لليوم مسندة إلى omar، فتظهر في الصفحة تحت اسمه.
> 3. بحساب omar: يرى زياراته وزيارات فريقه فقط، ولا يرى زر عرض زيارات القسم. وطلب زيارات القسم بالرابط يُرفض.
> 4. بحساب khalid: نقل زيارة لم تبدأ من omar إلى yousef مع سبب، فتختفي من صفحة omar وتظهر عند yousef، ويصل كلاً منهما إشعار. زيارة بدأت لا تُنقل.
> 5. بحساب fahad: يرى زيارات القسم لليوم، ولا يستطيع النقل.

### 3.4 N4 — what Sales must send with a request

**What the note asks.** With an incoming Sales request, Operations must receive the number of visits required, the contract type, and the materials when they are named ones.

**Today.** These are fields of the Sales record (`packages/shared/src/schemas/salesRequests.ts`). Operations types none of them: it shows what Sales' port passes (`apps/api/src/modules/sales/opsPort.ts`). The table says, for each service type of SAL §5, whether the field exists on the Sales request and whether it reaches Operations.

| Type (SAL §5) | «عدد الزيارات» | «نوع العقد» | Named materials | What reaches Operations today |
|---|---|---|---|---|
| «بيع حاويات» `CSR` (§5.1) | no field — **new** in the Sales plan (R4) | no field | no field | region, container type, size and count, notes |
| «عقد فرز» `SRT` (§5.2) | no field; a free text «مواعيد الاستلام» reaches | the field exists, **not passed** | «أنواع المواد» exists and reaches | materials, estimated quantity, location, pickup times; not the contract type, not the duration |
| «عقد نظافة» `CLN` (§5.3) | the field exists, **not passed** | no field of that name; the service type, the mode and the waste type exist, **none passed** | the waste type exists, **not passed** | the container count and the location only |
| «إتلاف» `DST` (§5.4) | no field | no field | «نوع المادة» exists and reaches | material, estimated quantity, the contact, location |
| «تأجير حاويات» `RNT` (§5.5) | no field | no field | no field | size and count, delivery zone, rental days, address |
| «سكراب» `SCR` (§5.6) | no field | no field | «نوع المادة» and «وصف المواد» exist and reach | material, description, estimated quantity, region, address, the contact; the agreed price read-only |
| «رجيع أصول / مناقصات» `ARO` (§5.7) | — | — | — | never reaches Operations |

- **A periodic contract** (`sales/contracts.model.ts`) holds its type, its items with quantities, its dates and a schedule of planned dates. Operations reads the schedule only, and only inside the «زيارة جديدة» dialog as «موعد من العقد الدوري»; a finished visit marks its date «تم» (DECISIONS §28 Q13). The contract's type, items and dates are not shown to Operations.
- **The lists** behind these fields (contract types, material types) are Sales' own lists, empty today, so the fields are free text (DECISIONS §20).

**Against the Sales review plan** (`docs/SALES_REVIEW_PLAN.md`, approved in DECISIONS §42). The same reviewer asked for «عدد الزيارات» from the Sales side, for the container sale. That plan already holds the work and this plan does not repeat it:

- **R4** (`erp-1-sales` · `sales-r4`, ready): the container-sale form gains «عدد الزيارات» and «جهة الاتصال في الموقع»; the request goes to Operations by itself when Procurement records the full receipt of the containers, or at «تمت موافقة العميل» when no purchase is needed (its Q28, answered by the reviewer); the port passes both facts.
- **R5** (`erp-1-ops` · `ops-sales-handoff`, after R4): Operations shows the contact and the count, records «تم التواصل مع العميل», and schedules visits against the count («جُدول 1 من 4»). Operations does not change the count, and Sales does not change a visit's date.
- The Sales request's form asks «يحتاج زيارة من التشغيل؟» and its page shows «مسار الطلب» (its Q16). Nothing of that is Operations' to build.
- **Its Q29** asks whether the count is required on the container sale only or on every service with visits. The provisional answer: required on the container sale, and shown to Operations for the cleaning contract, where the field exists. **Q12 here is Operations' side of the same question**; one answer serves both plans.
- **Its Q31** keeps DECISIONS §28 Q13 for periodic contracts (approved): Sales enters the contract's dates.

| The note | Today | Mark | What is missing |
|---|---|---|---|
| «عدد الزيارات المطلوبة» | On the cleaning contract only, and not passed | **change** (pass it) and **new** (container sale, in R4) | The port line; other types by Q12 |
| «نوع العقد» | On the sorting contract and on the periodic contract; not passed | **change** | The port line; what the words mean for the other types (Q13) |
| «ذكر المواد لو كانت مواد محددة» | Reaches for sorting, destruction and scrap; the cleaning contract's waste type does not; the contract's items do not | **change** | The port lines; one row on the Operations page |
| Where Operations reads them | scattered rows under the request's facts | **change** | One block on the request page |

**What the plan recommends.**

- The three facts stay fields of the Sales record. Operations displays them and never types them (rule 1: only the owning module writes its record).
- Sales' port passes what exists and is not passed: the cleaning contract's visit count, service type, mode, waste type, duration and dates; the sorting contract's type and duration; and, for a request under a periodic contract, the contract's type, items and dates beside its schedule. This is a change in Sales' folder and belongs in R4, so the port changes once (Q15).
- The Operations request page shows one block with the three facts in fixed places: the visits required and how many are scheduled and done (R5's counter), the contract type, the named materials. A fact Sales did not record shows «—»; older requests are not back-filled.
- Which types need a count at all is Q12. The recommendation: the container sale (R4), the cleaning contract (exists) and the sorting contract (new, optional); for destruction, rental and scrap the visits follow from the service itself and no count is typed.
- No list is shipped. The values of «نوع العقد» and of the materials are Sales' lists, given by the owner; until then the fields stay free text.

> **S4 — «بيانات المبيعات» في طلب التشغيل** · `/ops/requests/sales_request/:id` · slices R4 (Sales) and OR4 · open: Q12–Q15, and Q29–Q30 of the Sales plan (provisional)
>
> **قبل:** طلب المبيعات يصل إلى التشغيل ببعض حقوله فقط. عقد النظافة فيه «عدد الزيارات» عند المبيعات ولا يصل إلى التشغيل. عقد الفرز فيه «نوع العقد» ولا يصل. «نوع النفايات» في عقد النظافة لا يصل. بيع الحاويات لا يحمل عدد زيارات أصلاً. وبيانات العقد الدوري (نوعه وبنوده ومدته) لا تظهر في التشغيل، ويظهر منه جدول المواعيد فقط عند إنشاء زيارة.
>
> **بعد:** في صفحة الطلب في التشغيل قسم واحد يعرض ما سجلته المبيعات: «عدد الزيارات المطلوبة» ومعه ما جُدول وما نُفذ، و«نوع العقد» ومدته، و«المواد المحددة». ما لم تسجله المبيعات يظهر «—». التشغيل يقرأ هذه الحقول ولا يعدلها، وتعديلها من المبيعات يظهر في التشغيل مباشرة.
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب reem (المبيعات): طلب «عقد نظافة» بعدد زيارات ونوع نفايات، ثم إحالته إلى التشغيل. بحساب khalid يظهر العدد ونوع النفايات في صفحة الطلب.
> 2. بحساب reem: طلب «عقد فرز» بنوع العقد وأنواع المواد. بحساب khalid يظهر نوع العقد والمواد في القسم نفسه.
> 3. بحساب khalid: لا يوجد في صفحة الطلب حقل لتعديل العدد أو نوع العقد أو المواد، ومحاولة تعديلها ترفضها الخدمة.
> 4. بحساب reem: تغيير عدد الزيارات في طلب محال. بحساب khalid يظهر العدد الجديد، وعدّاد «جُدول … من …» يتبعه.
> 5. طلب قديم بلا عدد زيارات يعرض «—» ولا يمنع الجدولة.

### 3.5 N5 — the monthly follow-up table

**What the note asks.** The table the reviewer keeps for following the weights collected from the departments — Sustainability, Sales, the app, scrap, paper — produced by the system. Image (1) is that table; its structure is in §0.

**Today.** No page produces it. Its figures are in several places, and some exist nowhere. The reviewer's five headings are of three different kinds, which the plan keeps apart: «التنمية», «المبيعات» and «التطبيق» are **sources**; «السكراب» is a Sales **service**; «الورق» is a **material**.

| Part of the template | Its source in the system | Who owns the figure | Today | Mark |
|---|---|---|---|---|
| Weights, «التنمية» | The one weights store: receipts whose source is «مبادرة», «طلب إتلاف مجاني» or «جهة / جمعية» | Operations records; Sustainability reads (SUS §10) | On the daily report, by the source filter; no monthly total by source | **change** |
| Weights, «المبيعات» | Receipts whose source is «طلب من المبيعات», for services other than scrap | Operations records | The same | **change** |
| Weights, «السكراب» | Receipts of Sales requests of the type «سكراب» (SAL §5.6). Scrap is a service, not a material | Operations records | The report «تقرير عمليات بيع السكراب», without price and without city | **change** |
| Weights, «الورق» | The material «ورق», across every source | Operations records | A card on the daily report. As a column beside the sources it counts the same kilograms twice (Q19) | **change** |
| «التطبيق»: weights and monthly request counts | Nothing today. With the integration: the fifth source, and its visits and weights (APP_PLAN A3) | Customer Service owns the request; Operations the visit and the weight | Not in the system | **new**, waits for the app |
| «رضا العملاء» | The rating on a Customer Service conversation, 1–5, recorded by the agent at closing; the measure «نسبة رضا العملاء»; the level that counts as satisfied is provisional (DECISIONS §27 Q7) | **Customer Service** | Exists for Customer Service only. No rating is tied to an Operations request or visit | Q23 |
| Execution on time, per source, with a target | «متأخر» on a request: a live flag while it waits for a date, gone once scheduled. «تمت في يومها»: per employee and team only | Operations owns the actual; the target store owns the target | Not computed per source; nothing stores that a request was scheduled on time | **new** |
| «الأخطاء التشغيلية» | No such record. One definition exists, for Business Development's alert (DECISIONS §35 Q8, provisional): visits «لم تتم», requests late past their schedule, rejected requests, and Customer Service transfers to Operations of type «شكوى» | — | Counted for the alert only; its threshold is empty, so it never fires | Q24 |
| Sales of scrap and paper by region: weight | Weight sold: Finance's invoice lines (the Sales measure of tons sold). Weight collected: the weights store, which has the region | Finance; Operations | Invoices carry no region | Q25 |
| Sales of scrap and paper by region: revenue | Finance's one revenue function (DECISIONS §42: issued invoices less credit notes plus debit notes, before VAT, by issue date); split by service type only | **Finance** (golden rule 5) | No split by region, none by material | **new**, in Finance's folder |
| The regions | The thirteen administrative regions, one list shared by Sustainability, Operations and the customer file; the cities list is empty (DECISIONS §28 Q5) | the owner | exists | Q27 |
| «موقع الشاهد» | No such field in Operations. DECISIONS §42 reads the same column of Sales' «تقرير أداء القسم» as the records behind the number | — | Every dashboard card already opens its records | **new** |
| Notes | None on an Operations figure | — | — | **new** |
| Targets | The one target store (DECISIONS §34 a): year, region, department, classification, minimum and maximum, by month, quarter or year; the actual is read from the owning module, never typed. **Operations has no measure in it** | Governance creates a target; a department manager may change the department's own, with a reason | Nothing for Operations | **new** |

**What the «التطبيق» column means for the customer-app decision.** The app exists and the cooperative's team runs it (DECISIONS §36); the template shows that Operations already follows its requests month by month, by hand. Until the integration is built, the system has no source for that column: the figure lives in the app. Two things follow. First, how the monthly figure is recorded meanwhile is a decision (Q29, Q30); the platform's rule for every integration is that manual entry works first and the integration later fills the same fields. Second, the template is a reason to put the pickups slice (A3) early among the app's slices once the system is approved, because it closes a table Operations fills every month.

**The template's title, «قسم إدارة المشاريع».** The evidence says this is Operations under an older name: the spec's PDF is named «قسم التشغيل - المشاريع», and the Sales spec writes «المشاريع (التشغيل)» (SAL §5.6, §6.1). It is still asked (Q17), because a different unit would change who reads the table.

**What the plan recommends.**

- A page in Operations, «المتابعة الشهرية» (name proposed), for the Operations manager and the executive: a month, and one section for each part of the template. Every figure is computed from the records and opens them; that link is «موقع الشاهد», as DECISIONS §42 decided for Sales' «تقرير أداء القسم» (Q28). The period control is the one that decision gave Sales' report, opening on a month; targets stay monthly. Nothing is typed except a note on a row, kept as versions, and — only if Q30 says so — the app's monthly figure, typed with its source and time and marked as typed.
- **Weights by source** in one section: rows for Sustainability (its three sources), Sales, scrap, Customer Service transfers and the app; columns for the materials, so «الورق» is a column and no kilogram is counted twice (Q19).
- **Execution on time** per source department, as two figures until Q21 picks one: scheduled within the rule's days of the referral, and done on the scheduled day. The fact "scheduled on time" is stored when the first visit is scheduled, on new requests only; older ones show «—». The rule's values are the owner's (Q22): three business days, provisional, and an empty grace, so nothing is late on an empty rule.
- **Targets** come from the one target store and nowhere else. Operations registers its department measures there; Governance creates the targets and the Operations manager may change them with a reason, as for every department. A measure with no target shows the actual and «—»; no rating of achieved or below is shown without a target (Q20). No value is shipped.
- **Satisfaction** is read from Customer Service, its owner; Operations opens no rating of its own (Q23).
- **Errors** use one definition for Operations' table and Business Development's alert (Q24).
- **Revenue** is read from Finance through a new read, by region and by material, built in Finance's folder on the one revenue function of DECISIONS §42, so the figure equals Sales' and Finance's; until it exists the column shows «—». No revenue is typed in Operations (Q26).
- **Regions** of this table are the list written in the template, as it is, provisional (the owner, Q27); every other screen keeps the one list of the thirteen regions. The list is not written here until the template is read.
- The page exports through the shared export builder, with the page's filters.

> **S5 — «المتابعة الشهرية»** · new page in the Operations group · slices OR6, with the Governance, Finance and Customer Service parts of §8 · open: Q16–Q30
>
> **قبل:** لا توجد صفحة. الجدول الشهري يُعدّ في Excel خارج النظام. الأوزان في «التقرير اليومي» بلا مجموع شهري لكل مصدر. «متأخر» حالة لحظية ولا تُحسب نسبة التنفيذ في الوقت لكل قسم. لا يوجد مستهدف للتشغيل، ولا رقم للأخطاء التشغيلية، ولا تقييم عميل مرتبط بالتشغيل، ولا إيراد حسب المنطقة.
>
> **بعد:** صفحة واحدة بالشهر، فيها: الأوزان المحصّلة لكل مصدر (التنمية، المبيعات، السكراب، خدمة العملاء، التطبيق) موزعة على المواد؛ التنفيذ في الوقت لكل قسم محيل مع مستهدفه؛ رضا العملاء من خدمة العملاء؛ الأخطاء التشغيلية بتعريف واحد؛ مبيعات السكراب والورق حسب المنطقة وزناً، والإيراد من المالية للقراءة فقط. كل رقم يُحسب من السجلات ويفتحها عند الضغط عليه، وهذا «موقع الشاهد». لا يُكتب في الصفحة إلا ملاحظة على السطر. المستهدف الذي لم يحدده المالك يظهر «—». عمود «التطبيق» يعرض «بانتظار ربط التطبيق» حتى يُربط.
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب khalid: مجموع أوزان كل مصدر في الشهر يساوي مجموع «التقرير اليومي» للفترة نفسها والمصدر نفسه، ومجموع «الورق» يساوي بطاقة الورق هناك.
> 2. الضغط على أي رقم يفتح قائمة السجلات التي حُسب منها، وعددها يساوي الرقم.
> 3. مؤشر بلا مستهدف يعرض الفعلي و«—»، بلا عبارة «أقل من المستهدف». بحساب ziad (الحوكمة): إدخال مستهدف للتنفيذ في الوقت للتشغيل، فيظهر في الصفحة ومعه حالة التحقق.
> 4. عمود الإيراد يعرض رقم المالية أو «—»، ولا يوجد حقل لكتابته. بحساب shahad (المالية): الرقم نفسه في تقرير الإيرادات.
> 5. ملاحظة على سطر تُحفظ باسم كاتبها ووقتها، وتعديلها يبقي النسخة السابقة ظاهرة في السجل. والتصدير إلى Excel يحمل الأرقام نفسها.

### 3.6 N6 — the daily report and the weight export

**What the note asks.** To review the weight export of the daily report of operations and receipts. Image (2) is that page.

**Today.** `/ops/weights` (`pages/ops/WeightsPages.tsx`, `GET /ops/weights`).

- **The page:** title «التقرير اليومي لعمليات الاستلام والأوزان»; subtitle «ما سجّله التشغيل من استلامات وأوزان؛ السجلات لا تُعدّل وإنما تُصحَّح بسجل جديد». Read by the desk, the executive and whoever reads Sustainability's receipts. All five receipt sources: «مبادرة», «طلب إتلاف مجاني», «جهة / جمعية», «طلب من المبيعات», «طلب محال من خدمة العملاء».
- **Filters:** from and to (today by default), «مصدر الاستلام», region, material, and the box «إظهار السجلات التي صُحّحت».
- **Columns:** «تاريخ الاستلام», «رقم سجل الوزن», «مصدر الاستلام», «اسم الجهة», «المنطقة», «الأوزان المستلمة» (each material and its kilograms), «الإجمالي», «سجّله», and «تصحيح» for the manager.
- **Totals:** a card «إجمالي المستلم» with «عدد الاستلامات», and a card for each material. No subtotal by source or by region.
- **The unit** is the kilogram everywhere: whole kilograms are stored, and the page prints them with «كجم».
- **The page has no export and no print.** Its only action is «تسجيل أوزان».
- **The exports that exist are elsewhere.** «تقرير الأوزان والمواد المستلمة» under «التقارير التشغيلية», for the manager and the executive: one row for each material of each receipt, live rows only, no totals row, no filter by material, and its column «المصدر» prints the internal code (such as `sales_request`) in place of the Arabic name. Sustainability has an export with the same Arabic title as this page that covers its own three sources only.

**The weights, reviewed.** Reading the code for what an export would carry found these; each is fixed in the slice, not by this plan:

1. **Totals can fall short without a sign.** The list is cut at 1000 receipts before the totals are added up, so a long period shows totals of the first 1000 only.
2. **The count and the kilograms disagree** when «إظهار السجلات التي صُحّحت» is on: the count includes the corrected rows, the kilograms do not.
3. **With a material chosen,** the material's card counts that material only, while each row's «الإجمالي» is the whole receipt.
4. **A correction does not reach a scrap request.** After a weight is corrected, the copy kept on the Sales scrap request stays at the old figure; initiatives and destruction requests are updated. The copy is in Sales' folder.
5. **Corrected rows** are left out of every total and are shown, faded and marked «صُحّح بسجل أحدث», only when asked. That is right and is kept in the export (Q34).
6. **Two reports carry one name:** this page (five sources) and Sustainability's export (three). The reviewer may have opened either (Q31).

| The note | Today | Mark | What is missing |
|---|---|---|---|
| The daily report | The page, with filters and totals | exists | — |
| Exporting it | Not on the page | **new** | Excel and a printable page, through the shared export builder, with the page's filters |
| The weights in the export | In another report: internal codes, no totals | **change** | Arabic source names, numeric kilograms, a totals line, the corrected rows marked |
| Totals by source | none | **new** | A subtotal for each source, the same figures the monthly table uses |
| Totals that can be trusted | findings 1–3 | **change** | Totals over the whole filter; one rule for the count |

**What the plan recommends.**

- The export goes through the shared export builder (`core/export`), as the owner said, with the filters the page has at that moment: Excel, and the printable page the builder calls «PDF (طباعة)». The platform has no PDF renderer (DECISIONS §1 item 11), and DECISIONS §42 (Q19 of the Sales plan) already settled printing through the browser until the owner schedules one.
- One row for each receipt, as on the page, a column for each material and the receipt's total, and a totals line; numbers are numeric cells headed «(كجم)», so they add up in Excel (Q32, Q33). This needs two small abilities in the builder — columns taken from the materials list, and a totals line — a shared change, listed in §8.
- Corrected rows are exported only when the box is on, in a column that says so, and never added to a total (Q34).
- The export follows the right that exists: the Operations manager and the executive (Q35). The Operations employee and Sustainability's readers keep reading the page.
- Findings 1–3 are fixed with the export, because the file must equal the page. Finding 4 is fixed in Sales' folder. The existing report prints Arabic source names.

> **S6 — «التقرير اليومي لعمليات الاستلام والأوزان»** · `/ops/weights` · slice OR5 · open: Q31–Q35
>
> **قبل:** الصفحة تعرض الاستلامات والأوزان بفلاتر الفترة والمصدر والمنطقة والمادة، ومجموعاً لكل مادة، بالكيلوجرام. لا يوجد فيها تصدير ولا طباعة. تصدير الأوزان الموجود في «التقارير التشغيلية» يطبع رمز المصدر بالإنجليزية وبلا سطر مجموع. والمجموع في الصفحة يقف عند أول ألف استلام دون تنبيه.
>
> **بعد:** في الصفحة زرّان: «Excel» و«PDF (طباعة)»، يصدّران ما تعرضه الصفحة بالفلاتر نفسها. في الملف سطر لكل استلام، وعمود لكل مادة بالكيلوجرام كرقم يُجمع، وإجمالي الاستلام، وسطر مجموع في الأسفل، ومجموع لكل مصدر. السجلات المصحّحة لا تدخل في أي مجموع، وتظهر في الملف فقط إذا طُلب عرضها، وبعمود يبيّن أنها صُحّحت. والمجموع يُحسب على الفترة كلها مهما طالت.
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب khalid: اختيار فترة ومصدر، ثم «Excel». عدد السطور في الملف يساوي «عدد الاستلامات» في الصفحة، وسطر المجموع يساوي «إجمالي المستلم»، ومجموع كل مادة يساوي بطاقتها.
> 2. عمود المصدر في الملف بالعربية («طلب من المبيعات»…)، والأوزان أرقام تُجمع في Excel ورأس العمود «(كجم)».
> 3. تصحيح وزن استلام (بحساب khalid)، ثم التصدير: السجل القديم خارج المجموع. ومع «إظهار السجلات التي صُحّحت» يظهر في الملف وعليه أنه صُحّح، والمجموع لا يتغير.
> 4. فترة فيها أكثر من ألف استلام: المجموع في الصفحة وفي الملف واحد، ويساوي مجموع الشهر في «المتابعة الشهرية».
> 5. بحساب fahad: يقرأ الصفحة ولا يرى زرّي التصدير، وطلب التصدير بالرابط يُرفض. بحساب abdullah: يصدّر.

## 4. Conflicts with SPECS and DECISIONS, and a recommendation for each

| # | The note | What it meets | Recommendation |
|---|---|---|---|
| C1 | N1: one table, reviewed | **DECISIONS §28** (slice O1): the older pages `/incoming`, `/ops/sustainability` and `/incoming/cs` "keep working for the desk; they move in O2". Only the Sustainability page moved; the desk still has two entries that repeat the intake, and `docs/STAGING_TESTING.md` walks one of them | Finish what §28 said: the two entries leave the desk's menu, their links open the intake on that source, and the staging walk is corrected in the same slice (Q2) |
| C2 | N1: «خدمة العملاء (للأفراد)» | **OPS §2.1** lists «طلبات الجمع» among what Customer Service sends. **CS §6.2** puts the individual's collection request in the app. **DECISIONS §36**: the app exists; a pickup made in it goes to Operations, through `/api/portal`. **DECISIONS §27 Q4**: the app's part of Customer Service waits. `docs/APP_PLAN.md` is a draft, deferred by the owner until the system is approved | Today the table shows transfers, and this plan says so on the card. The app's requests enter the same table as a fifth source, by the app's own slices. Nothing is built ahead of them and no request is retyped by hand (Q5) |
| C3 | N2: «مساحة التعاون» | **DECISIONS §40**: the label «النقاشات (مساحة التعاون)», a basic section for every role (EP1), and general threads (EP8). **SAL §10.3** defines the discussions. `docs/OPS_PLAN.md` intended them on Operations records; no Operations page has the panel | This plan adds only the door from an Operations record (S2). The label and the general thread stay with EP1 and EP8; nothing is built twice |
| C4 | N2: a discussion on an incoming request | **DECISIONS §28 Q1**: the request is the source's record and Operations keeps no second one. A thread tied to Operations' own file would make a second list for one request | Tie the thread to the source record; a Customer Service transfer keeps its own question and answer (Q7) |
| C5 | N3: «مهامي اليوم» | **OPS §7** gives the field employee «عرض المهام المسندة إليه». **DECISIONS §40** makes «مهامي» the one place for a person's tasks; the portal plan keeps `/ops/field` in the Operations group. A manager then has two entries with nearly one name, the second empty | Keep the field employee's page. Give the desk the team's day there, which is what a manager follows (Q9), and settle the name (Q10). A manager's own tasks stay in «مهامي» |
| C6 | N4: the number of visits, the contract type, the materials | **SAL §5** puts these fields on the Sales request, type by type; §5.1 has no visit count for a container sale. **DECISIONS §42** adds it (R4) and shows it in Operations (R5): Operations does not change the count, Sales does not change a visit's date; Q29 of the Sales plan is provisional. **DECISIONS §28 Q13** and the Sales plan's Q31: Sales enters a periodic contract's dates | One port change, in Sales' folder, inside R4 (Q15). Operations displays and never types. Q12 here and Q29 there get one answer |
| C7 | N5: targets for Operations | **The OPS chapter has no KPI section.** **DECISIONS §28 Q15**: performance per employee and team is counts and times, "no score, ranking or target". **DECISIONS §34 a**: one target store, fed by the owning modules; Operations is not among its sources | Department measures for Operations in the one store, with targets created by Governance as for every department. §28 Q15 stays as it is for employees and teams. No value is shipped (Q20, Q22) |
| C8 | N5: revenue of scrap and paper by region | **Golden rule 5**, **FIN §7**, **SAL §8.3**: revenue is Finance's and read-only elsewhere. **DECISIONS §42**: every revenue figure reads Finance's one revenue function. It splits by service type, not by region or material; invoices carry no region | A read built by Finance, in Finance's folder, returning totals only. Until it exists the column shows «—». Nothing is typed (Q26) |
| C9 | N5: «الأخطاء التشغيلية» | **DECISIONS §35 Q8** defines them for Business Development's alert, provisionally; no record of that name exists | One definition for both. If the reviewer counts something else today, the definition changes in §35 too, not beside it (Q24) |
| C10 | N5: «رضا العملاء» | **CS §6.4–§6.5** and **DECISIONS §27 Q7**: the customer's rating is recorded by Customer Service on a conversation; the level that counts as satisfied is provisional. The app's rating is in the app plan (A5) | Customer Service stays the owner; Operations reads. No rating store in Operations (Q23) |
| C11 | N5: the template's regions | **DECISIONS §28 Q5**: one list of the thirteen administrative regions, shared; cities empty until the owner gives them. **DECISIONS §3**: branches and operating sites are open | The owner, 2026-12-16: the monthly table uses the list of regions written in the template, as it is, provisionally. The one list of the thirteen regions stays for every other screen. The template's list is written, and matched to the regions and cities of the records, once the template is read (Q27) |
| C12 | N5: the «التطبيق» column | **DECISIONS §36**: the app exists; the integration plan is deferred. The platform's rule for integrations: manual entry first, the integration fills the same fields later | The column is shown and marked as waiting. Whether its figure is typed meanwhile is the owner's (Q30) |
| C13 | N6: export to PDF | **OPS §6**: «التصدير بصيغتي Excel وPDF». **DECISIONS §1 item 11**: the platform has no PDF renderer. **DECISIONS §42** (Q19 of the Sales plan): print through the browser until the owner schedules the renderer | Excel and the printable page «PDF (طباعة)», as every report today. The renderer is not scheduled by this plan |
| C14 | N6: who exports | **DECISIONS §28 Q15**: reports are for the Operations manager and the executive. The Operations employee reads the page and holds no export right | Keep the right as it is (Q35) |

## 5. Questions, recommendations and the answers

Each question has a recommendation the build would follow if the owner writes only "approved". "Who" says whose words settle it: the owner, or the reviewer through the owner.

**The owner's answers, 2026-12-16:**

- Every question whose «Who» includes the owner: the recommendation is approved, Q9, Q20, Q26 and Q30 among them. Every value stays empty until the owner gives it.
- **Q27:** the regions are the list written in the template, as it is — «مؤقت حتى اعتماد المالك».
- **Q16:** the owner sent the template and the page's image with these answers. Neither reached the session (see the top of this plan), so two things are still owed: matching §3.5 to the template, and writing the template's list of regions. The questions the template may settle by itself — Q17, Q19, Q21, Q25, Q28 — stay with the reviewer until it is read.
- The reviewer's questions are not answered yet. Seventeen go to the reviewer in one message; the table after the questions maps the message's numbers to the plan's.
- No DECISIONS entry is written yet (§10). No merge and no build.

| Q | About | Options | Recommendation | Who | Answer |
|---|---|---|---|---|---|
| Q1 | N1: which table, and what the review found | (a) «الطلبات الواردة» in the Operations group; (b) «الإشعارات», the notification centre; (c) one of the two older pages | **(a)**; the reviewer says what is wrong or missing in it: a column, an order, a source that did not arrive | reviewer | Waiting for the reviewer |
| Q2 | N1: one table for every source | (a) the two older entries leave the desk's menu and their links open the intake; (b) all three stay; (c) they stay, marked as older | **(a)** — it completes DECISIONS §28 | owner | **Approved** (owner): (a) |
| Q3 | N1: the customer's kind in the table | (a) a column and a filter, read from the customer file; (b) a filter only; (c) neither | **(a)** | owner | **Approved** (owner): (a) |
| Q4 | N1: the phone and the address on a transferred request | (a) read from the customer file through Customer Service's port, within its share policy; (b) the agent types them on the transfer; (c) as today: Operations asks Customer Service | **(a)** | owner | **Approved** (owner): (a) |
| Q5 | N1: individuals' collection requests until the app is linked | (a) nothing new: transfers as today, and the app's requests arrive with A3 as a fifth source in the same table; (b) Customer Service retypes each app request as a transfer; (c) a hand-typed collection request in Operations | **(a)**; (b) and (c) make a second record of what the app already holds | owner | **Approved** (owner): (a) |
| Q6 | N2: what is to be discussed | (a) a specific request or visit; (b) general matters with no record; (c) both | **(c)**: (a) by S2, (b) by the portal's EP8 | reviewer | Waiting for the reviewer |
| Q7 | N2: the panel on Operations' pages | (a) on the request page, tied to the source record, and on the visit page; none on a transfer; (b) the same, and on a transfer too; (c) tied to Operations' own file | **(a)** | owner | **Approved** (owner): (a) |
| Q8 | N2: comments on Operations records | (a) none: discussions are the one place; (b) a comments thread too | **(a)**; «ملاحظات التشغيل» already serves notes inside Operations | owner | **Approved** (owner): (a) |
| Q9 | N3: «مهامي اليوم» for the manager and the Operations employee, read with «مهامي» of DECISIONS §40 | (a) the team's day, own visits one press away; (b) hidden from whoever has no visit assigned; (c) as today | **(a)** | owner | **Approved** (owner): (a) — the team's day for the desk |
| Q10 | N3: the name of the entry | (a) «مهامي اليوم» stays for field staff, and the desk's page is titled «زيارات اليوم»; (b) «زيارات اليوم» for everyone; (c) as today | **(a)** | reviewer | Waiting for the reviewer |
| Q11 | N3: moving a visit to another employee | (a) the Operations manager, before the visit starts, with a reason, logged; (b) the Operations employee too; (c) no: cancel and create again, as today | **(a)** | owner | **Approved** (owner): (a) |
| Q12 | N4: «عدد الزيارات» — on which services. Operations' side of Q29 in the Sales plan | (a) the container sale, the cleaning contract and the sorting contract; (b) every service, destruction, rental and scrap included; (c) the container sale only | **(a)**; the reviewer also says what a visit is for each | reviewer | Waiting for the reviewer |
| Q13 | N4: what «نوع العقد» means | (a) the contract's type as Sales records it, with its duration and dates; (b) the service, which Operations already sees as «نوع الخدمة»; (c) one-off or periodic | **(a)**; the reviewer names the types expected, so the owner can give Sales its list | reviewer | Waiting for the reviewer |
| Q14 | N4: the named materials | (a) show what Sales recorded, for every type that has it, «—» otherwise; (b) a required materials field on every Sales request | **(a)** | reviewer | Waiting for the reviewer |
| Q15 | N4: where Sales' port changes | (a) inside R4 of the Sales plan, once; (b) a separate Sales slice after R4 | **(a)**; **(b)** if R4, which is ready, has started before this plan is answered. The three lists of materials — Sales' price items, Sales' material types, the weights store's materials — are not merged by this plan | owner | **Approved** (owner): (a), or (b) if R4 has started |
| Q16 | N5: the template itself — the image did not arrive | (a) the owner sends it again and §3.5 is checked against it before the slice starts; (b) the reviewer confirms the structure of §0 in words | **(a)** | owner, reviewer | **Owner: (a)** — sent on 2026-12-16; it did not reach the session, so §3.5 is not yet checked against it. The question is not sent to the reviewer: the owner holds the template |
| Q17 | N5: the title «قسم إدارة المشاريع» | (a) it is Operations, under an older name; (b) a unit inside Operations; (c) another department | **(a)** | reviewer | Waiting for the reviewer |
| Q18 | N5: where the table lives | (a) a page in Operations, computed from the records; (b) it stays in Excel and the system only exports; (c) inside Governance's performance dashboard | **(a)**; Governance's dashboard reads the same measures | owner | **Approved** (owner): (a) |
| Q19 | N5: «الورق» beside the sources | (a) sources as rows and materials as columns, so paper is a column; (b) paper is a stream of its own, counted apart — then what marks a receipt as that stream; (c) as the template has it | **(a)** | reviewer | Waiting for the reviewer |
| Q20 | N5: targets for Operations | (a) Operations' department measures in the one target store; DECISIONS §28 Q15 stays for employees and teams; (b) no targets: actuals only; (c) targets typed in the Operations page | **(a)**; (c) is a second target store, against DECISIONS §34 a | owner | **Approved** (owner): (a); no target value is shipped |
| Q21 | N5: what "on time" counts | (a) the first visit scheduled within the rule's business days of the referral; (b) the visit done on its scheduled day; (c) both, as two figures | **(c)**, until the reviewer says which one the template holds | reviewer | Waiting for the reviewer |
| Q22 | N5: the values — each measure's target, the scheduling rule's days per source, the grace after a visit's day | (a) the owner gives them before the slice; (b) shipped empty and entered later in «المستهدفات» and «إعدادات التشغيل والفرق» | **(b)**: an empty target shows «—», and nothing is late on an empty rule | owner | **Approved** (owner): (b) — shipped empty |
| Q23 | N5: which rating is «رضا العملاء» | (a) Customer Service's rating of the conversations transferred to Operations; (b) Customer Service's overall measure; (c) a rating asked after an Operations visit, recorded by Customer Service or sent by the app (A5) | **(a)** now, and (c) through the app when A5 ships. The reviewer says what the template counts today | reviewer, owner | **Approved** (owner): (a) now, and (c) through the app with A5. The reviewer still says what the template counts today |
| Q24 | N5: what «الأخطاء التشغيلية» are | (a) the definition of DECISIONS §35 Q8; (b) a record the manager enters, with a type from a list the owner gives; (c) (a) and the corrected weights | **(a)**, one definition; the reviewer says what is counted today | reviewer, owner | **Approved** (owner): (a), one definition. The reviewer still says what is counted today; a different answer goes back to the owner |
| Q25 | N5: the weight in «مبيعات السكراب والورق» | (a) the weight sold, from Finance's invoices; (b) the weight collected, from the weights store; (c) both, side by side | **(c)** | reviewer | Waiting for the reviewer |
| Q26 | N5: revenue by region and by material | (a) a new read in Finance, the region taken from the invoice's source request; «—» until it exists; (b) no revenue in the table, a link to Finance's report | **(a)** | owner | **Approved** (owner): (a) |
| Q27 | N5: the regions | (a) the thirteen administrative regions, as today; (b) operating areas of Operations' own, a setting the owner fills, each mapped to regions; (c) cities | The owner sends the template's list first. **(a)** if it is the same list; **(b)**, empty until filled, if it is not | owner | **Answered** (owner): the list of regions written in the template, as it is — «مؤقت حتى اعتماد المالك». Not written here yet: the template has not reached the session. How a request's region and city fall under each of the template's regions is settled when the list is read |
| Q28 | N5: «موقع الشاهد», and the notes | (a) the evidence of the figure: the link to its records, automatic, with a typed reference beside it as in Sales' report (Q9 of the Sales plan, provisional); a note on each row each month, kept as versions; (b) a site on the ground | **(a)**, the reading DECISIONS §42 took for the same column of Sales' report | reviewer | Waiting for the reviewer |
| Q29 | N5: where the app's monthly figures come from today | (a) the app's own panel; (b) a report the app's team sends; (c) counted by hand | A fact, not a choice: the reviewer says which | reviewer | Waiting for the reviewer |
| Q30 | N5: the app's figures until the app is linked | (a) the column shows «بانتظار ربط التطبيق» and nothing is typed; (b) typed each month by the Operations manager, with its source and time, marked as typed, replaced by the computed figure when A3 ships; (c) as (b), typed by Customer Service | **(b)** | owner | **Approved** (owner): (b) |
| Q31 | N6: which export was reviewed, and what was wrong | (a) none: the page has no export and one is wanted; (b) «تقرير الأوزان والمواد المستلمة» under «التقارير التشغيلية»; (c) Sustainability's export of the same name | The plan fixes (a) and (b). The reviewer names what was wrong: the unit, a total, a column, missing rows | reviewer | Waiting for the reviewer |
| Q32 | N6: the file's layout | (a) a row for each receipt, a column for each material, a totals line; (b) a row for each material of each receipt; (c) both, as two sheets | **(a)** | reviewer | Waiting for the reviewer |
| Q33 | N6: the unit | (a) kilograms only; (b) kilograms, and tons in the totals; (c) tons | **(a)**, as stored | reviewer | Waiting for the reviewer |
| Q34 | N6: corrected rows in the file | (a) only when the box is on, marked, out of every total; (b) never; (c) always, on a second sheet | **(a)** | owner | **Approved** (owner): (a) |
| Q35 | N6: who exports | (a) the Operations manager and the executive, as the reports today; (b) the Operations employee too; (c) Sustainability's readers too | **(a)**; Sustainability keeps its own export | owner | **Approved** (owner): (a) |

**The reviewer's message of 2026-12-16.** Seventeen questions, numbered 1–17 in the message. Q16 is not among them. A later message, after the template is read, gets its own table.

| In the message | In this plan | In the message | In this plan | In the message | In this plan |
|---|---|---|---|---|---|
| 1 | Q1 | 7 | Q17 | 13 | Q28 |
| 2 | Q6 | 8 | Q19 | 14 | Q29 |
| 3 | Q10 | 9 | Q21 | 15 | Q31 |
| 4 | Q12 | 10 | Q23 | 16 | Q32 |
| 5 | Q13 | 11 | Q24 | 17 | Q33 |
| 6 | Q14 | 12 | Q25 | | |

## 6. Permissions

Every rule below is enforced in the API; the screen only hides what the API refuses. No role gains a grant in this plan except where a row says so.

| Rule | Who | Where it is enforced |
|---|---|---|
| The intake, with the new filter and column | The desk and the executive, as today. A field employee is refused | `GET /ops/requests`; the customer's kind is filtered on the server |
| A transfer's phone and address | The desk, for transfers addressed to Operations, and only the fields Customer Service's share policy allows | Customer Service's port to Operations |
| Opening and reading a discussion on a source record | Whoever may open that record: for the records in the intake, the desk. Closing stays with the requester | `core/discussions`, by the record's own access check — unchanged |
| The team's day | The desk. A field employee gets own visits and own teams' only, whatever the request asks | `GET /ops/visits/day`: the team scope is refused outside the desk |
| Moving a visit | The Operations manager, and only a visit that has not started (Q11) | The visits service |
| The number of visits, the contract type, the materials | Written by Sales on its record. Read-only in Operations: no route of Operations writes them | Sales' service and port |
| «المتابعة الشهرية» | The Operations manager and the executive, by the report right they hold today | A new read under `ops.reports:view` |
| A note on a row of the monthly table | Written by the Operations manager; read by whoever reads the page | Append-only |
| The targets of Operations' measures | Created by Governance; changed by the Operations manager for the department, with a reason; read by the executive | The one target store — the rule that exists for every department |
| Revenue in the monthly table | Read from Finance; totals only, no invoice and no customer | Finance's read function |
| Satisfaction in the monthly table | Read from Customer Service; a rate and a count, no conversation text | Customer Service's read function |
| The app's typed figure, if Q30 is (b) | Typed by whoever Q30 names; read with the page | Append-only, with source, time and author |
| Exporting the daily report | The Operations manager and the executive (Q35) | `POST /export`, by `ops.reports:export` and `exports:create`, audited |

## 7. History and data

- **Nothing is deleted.** No collection loses a field or a row. The routes `/incoming` and `/incoming/cs` keep answering: notifications and the audit log link to them, and other receiving departments use the second.
- **The request stays the source's record.** The number of visits, the contract type and the materials are read through Sales' port when the page opens; Operations stores no copy of them.
- **New facts are written on new rows only:** that a request was scheduled on time; who a visit was moved from and to, and why. Older rows show «—»; nothing is back-filled.
- **The weights store is untouched.** Receipts stay append-only and are corrected by a new row with a reason, as today. The fixes of §3.6 change how totals are read, not what is stored.
- **Append-only stays append-only:** a note on the monthly table and a typed figure are versions with author and time; target versions, stage logs and the visit log are as they are.
- **One thread per matter.** A discussion opened from Operations is stored in the same store, with the same `DSC-…` numbers, on the source record.
- **Audit and notices.** Each new write is audited: moving a visit, a note, a typed figure. The export is audited by the builder already. Moving a visit tells the employee it left and the one it reached.
- **No value is shipped.** No target, no region, no threshold, no list of contract types or materials. An empty target shows «—»; nothing is late or flagged on an empty rule.
- **The department smoke tests** (`apps/api/src/departments.smoke.test.ts`, `apps/web/src/test/departments.test.ts`) keep every route. Where an entry leaves the menu, its row changes from a navigation entry to a route, in the same slice.

## 8. Slices, their order, and who owns each

**Timing.** No slice starts before the owner says so. The menu changes wait for EP1 (the menu config `shared/layout/portalNav.ts`, DECISIONS §40), so they are written once against the new config and never against the `AppShell.tsx` lines EP1 replaces. The other slices do not wait for the portal.

**Who builds where** (`docs/WORKTREES.md` rule 3: a department branch changes only its own folders). Operations' slices are branches in `erp-1-ops`. A part that sits in another department's module is built in that department's worktree, on its own branch. The branch names are proposals.

| Slice | Worktree · branch | Delivers | API and data | Shared or other files | Waits for |
|---|---|---|---|---|---|
| **OR5 — the daily report** | `erp-1-ops` · `ops-or5` | S6: the export with the page's filters, totals by source, findings 1–3, Arabic source names in the existing weights report | `modules/ops/weights/service.ts`, `modules/ops/reports.ts`, `pages/ops/WeightsPages.tsx` | `core/export/`: columns taken from a list, and a totals line — so the file equals the page | Q31–Q35 |
| **OR1 — the intake** | `erp-1-ops` · `ops-or1` | S1 without the menu: the customer's kind, the period and service controls, the transfer's assignee picker, the dashboard card of §2.4 | `modules/ops/jobs.service.ts`, `pages/ops/IntakePages.tsx` | `packages/shared/src/schemas/ops.ts`, the `ar` locale | Q1, Q3 |
| **CS-a — a transfer's phone and address** | `erp-1-cs` · `cs-ops-facts` | The two facts on a transfer | `modules/cs/opsPort.ts`, within the share policy | — | Q4 |
| **OR2 — discussions on Operations records** | `erp-1-ops` · `ops-or2` | S2 | No API change expected: the record types are registered | The discussions panel the customer page and the Sales request page use; if it sits in Sales' pages it moves to `src/shared/` | Q6–Q8 |
| **OR3 — the day** | `erp-1-ops` · `ops-or3` | S3: the team's day for the desk, the role check, moving a visit | `modules/ops/visits.service.ts`, `pages/ops/VisitsPages.tsx` | `packages/shared/src/schemas/ops.ts`, `packages/shared/src/notifications.ts` for the notice of a move | Q9–Q11 |
| **R4 of the Sales plan, extended** | `erp-1-sales` · `sales-r4` | The port lines of §3.4, with R4's own container-sale fields; the visit count on the sorting contract if Q12 says so | `modules/sales/opsPort.ts`, the contract read Operations uses | `packages/shared/src/schemas/salesRequests.ts` | Q12–Q15. R4 itself is ready (DECISIONS §42); if it starts first, these lines are a small Sales slice after it |
| **Sales — the scrap weight after a correction** | `erp-1-sales` · with R4 | Finding 4 of §3.6 | Sales' side of the weights port | — | — |
| **OR4 — Sales' facts shown** | `erp-1-ops` · `ops-sales-handoff` (the Sales plan's R5; one branch for both) | S4, with R5's contact step and counter | `pages/ops/JobPage.tsx`, the request read | `packages/shared/src/schemas/ops.ts` | R4 on `main` |
| **GOV-a — Operations in the target store** | `erp-1-governance` · `gov-ops-measures` | Operations accepted as a source of measures by the store and by Governance's dashboards | `core/targets/modules.ts`, `modules/governance/actuals.ts` | `core/targets/` is shared | Q20 |
| **FIN-a — revenue by region and material** | `erp-1-finance` · `finance-revenue-by-region` | A read function: totals by region and by material or service, for a period | `modules/finance/` reads | — | Q25–Q27 |
| **CS-b — satisfaction for Operations** | `erp-1-cs` · `cs-ops-facts` | A read of the ratings Q23 names | `modules/cs/reads.ts` | — | Q23 |
| **OR6 — the monthly table** | `erp-1-ops` · `ops-or6` | S5: Operations' measures, the on-time fact, the page, the notes, the export | `modules/ops/`: the measures, a monthly read, an append-only notes collection; the typed figure if Q30 is (b) | The router, the `ar` locale, the smoke tests' row for the new page | GOV-a, FIN-a, CS-b; Q16–Q30 |
| **OR7 — the menu** | `erp-1-ops` · `ops-or7` | The two older entries leave the desk's menu and their links open the intake; the name of Q10; the new entry | — | `shared/layout/portalNav.ts`, the router, `docs/STAGING_TESTING.md`, the smoke tests' rows | EP1 on `main`; Q2, Q10 |

**Not in this plan, and linked from it:**

- **The app** — `docs/APP_PLAN.md`, slices A3 (pickups into the intake, the fifth source) and A5 (the customer's view and the rating), in `erp-1-cs`. Deferred by the owner until the system is approved. They touch Operations' source registry; that part is built in `erp-1-ops` when they start.
- **The Sales review plan** — DECISIONS §42: R8 (the menu entries that decision removes for every department, after EP1) and R13 (Governance's acknowledgment of a note or a task).
- **The portal** — `docs/EP_REDESIGN_PLAN.md`, slices EP1 (the menu and the label «النقاشات (مساحة التعاون)»), EP7 (the shared calendar rule for Sales and Operations) and EP8 (general threads), in `erp-1-hr`.

**What each slice still waits for, after the owner's answers of 2026-12-16.** The owner's word to start, for all of them, and:

- OR5 — the reviewer's Q31–Q33.
- OR1 — Q1. CS-a — nothing.
- OR2 — Q6. OR3 — Q10 for the name only.
- The port lines in Sales' folder — Q12–Q14. OR4 — R4 on `main`.
- GOV-a — nothing. FIN-a — Q25, and the template's regions (Q27). CS-b — the reviewer's part of Q23.
- OR6 — the template itself (Q16), then Q17, Q19, Q21, Q23–Q25, Q28, Q29.
- OR7 — EP1 on `main`, and Q10.

**Order.** OR5 first: it is inside Operations, it is the most concrete of the notes, and it waits for nothing but its answers. Then OR1 with CS-a, OR2 and OR3, in any order. R4 before OR4. GOV-a, FIN-a and CS-b before OR6. OR7 after EP1.

## 9. Who owns what

| Part | Owner | Folder |
|---|---|---|
| The intake, the request page, the visits and the day, the weights report and its export resource, the monthly table and Operations' measures | Operations | `apps/api/src/modules/ops/`, `apps/web/src/pages/ops/`, `packages/shared/src/schemas/ops*.ts` |
| The Sales request, its fields, its lists and its port to Operations; the scrap request's weight | Sales | `apps/api/src/modules/sales/`, `packages/shared/src/schemas/sales*.ts` |
| The transfer, its facts, the customer's rating, the app's requests | Customer Service | `apps/api/src/modules/cs/` |
| Revenue, and any split of it | Finance | `apps/api/src/modules/finance/` |
| The targets and their versions | the one target store; Governance creates | `apps/api/src/core/targets/`, `apps/api/src/modules/governance/` |
| Initiatives and destruction requests, and a discussions panel on their pages | Sustainability | `apps/api/src/modules/sustainability/`, `apps/web/src/pages/sustainability/` |
| The customer file and the customer's kind | the shared CRM module (in Sales' folders) | `apps/api/src/modules/crm/` — read only by this plan |
| Discussions, the export builder, the menu config, the router, the `ar` locale, the smoke tests | shared | listed in every slice report with the reason |
| «مهامي», «النقاشات (مساحة التعاون)», the general thread, the shared calendar | the portal slices (`hr-ep1` → `hr-ep8`) | not touched here |

## 10. DECISIONS entry — DRAFT, not approved

> **Draft.** This text is not in `docs/DECISIONS.md` and decides nothing. The owner's questions were answered on 2026-12-16 (§5); the entry is written once the reviewer's have been answered and the template has been read, from the Answer column, and takes the next free number then. `main` ends at §42, the Sales review plan's approval. The app plan holds a draft of its own that is numbered at its own approval.

**(number not assigned — draft). Operations: the reviewer's notes of 2026-12-15 — plan approval**

[OPS §2.1, §2.4, §5, §6, §7, §8; SAL §5, §6.1, §10.3; SUS §10; CS §6.2, §6.7; FIN §7.] The reviewer's notes on the Operations department, written as the Operations manager, are planned in `docs/OPS_REVIEW_PLAN.md`: the notes verbatim in its §0, today's map in §2, each note marked exists / change / new / remove in §3, the conflicts in §4, the questions in §5. **Nothing is built by this section**; the slices follow §8.

What would be decided, each line standing only once its question is answered:

- **One intake table.** «الطلبات الواردة» is the one table for every source; the two older entries leave the desk's menu (Q2). Completes §28 «Screens» of slice O1. The table shows the customer's kind (Q3), and a transferred request carries the customer's phone and address through Customer Service's port (Q4; adds to §27).
- **Individuals' collection requests** reach the same table with the app integration, as a fifth source; nothing is retyped meanwhile (Q5; §36).
- **Discussions from Operations.** A thread opened on an incoming request is tied to the source record; a transfer keeps its question and answer; no comments thread (Q7, Q8). Adds to §40 «النقاشات (مساحة التعاون)».
- **«مهامي اليوم»** stays the field employee's page and shows the desk the team's day (Q9); the manager may move a visit that has not started (Q11). Adds to §28 on visits.
- **Sales' facts on a request** — the number of visits, the contract type, the named materials — stay on the Sales record and are shown read-only in Operations; the port changes once, in the Sales plan's R4 (Q12–Q15). Adds to §42 «Container sale to Operations».
- **«المتابعة الشهرية».** A page computed from the records (Q18): weights by source and material (Q19), execution on time per source (Q21), satisfaction read from Customer Service (Q23), errors by one definition (Q24; §35 Q8), scrap and paper by region with revenue read from Finance (Q25, Q26), the evidence as a link and notes as versions (Q28).
- **Targets for Operations** live in the one target store as department measures; §28 Q15 stands for employees and teams (Q20). Adds to §34 a.
- **The daily report exports** through the shared export builder with the page's filters; one layout (Q32), kilograms (Q33), corrected rows marked and out of every total (Q34), the manager and the executive (Q35).

**«مؤقت حتى اعتماد المالك» — the owner's values, empty until given:** every target of Operations' measures; the scheduling rule's days per source and the grace after a visit's day (§28 Q10); the regions of the monthly table, which are the template's list as it is (Q27); Sales' lists of contract types and materials (§20).

**Open after approval:** the template, which has not reached the session, and with it the list of regions (Q16, Q27); the app integration and where its figures come from until then (Q29, Q30; §36); the platform's PDF function (§1 item 11).

**Earlier entries that would carry a dated note pointing here:** §27 (what a transfer carries to the receiving department), §28 (the older incoming pages; Q15 beside the department measures; moving a visit), §34 a (Operations as a source of the target store), §35 Q8 (only if Q24 changes the definition), §40 (the door to a discussion from an Operations record), §42 (the port lines added to R4; «موقع الشاهد» read the same way in Operations' table).

## 11. What the reviewer walks on staging

The link and the sample accounts are in `docs/STAGING_TESTING.md`; the owner hands each tester the password. Sample data only. A screen is walked after its slice has merged into `main` and staging has been updated. If another tester already used a sample record, a new one is made from the same screen.

| Screen | The checks | Slice | Accounts |
|---|---|---|---|
| S1 «الطلبات الواردة» | §3.1 | OR1, CS-a, OR7 | khalid, fahad, rashed, arwa |
| S2 «النقاشات» on an Operations request | §3.2 | OR2 | khalid, sultan, dana |
| S3 «مهامي اليوم» | §3.3 | OR3, OR7 | khalid, fahad, omar, yousef |
| S4 Sales' facts on the request | §3.4 | R4, OR4 | reem, khalid |
| S5 «المتابعة الشهرية» | §3.5 | OR6, GOV-a, FIN-a, CS-b | khalid, abdullah, ziad, shahad |
| S6 «التقرير اليومي لعمليات الاستلام والأوزان» | §3.6 | OR5 | khalid, fahad, abdullah |

**What the reviewer can open today, before any slice,** to answer the questions: «الطلبات الواردة» for Q1; «النقاشات بين الأقسام» in the main menu for Q6; «التقويم التشغيلي» → «يومي» for what Q9 would put in «مهامي اليوم»; «التقارير التشغيلية» → «تقرير الأوزان والمواد المستلمة» for Q31.

**Not verified in a browser.** This plan was written from the code; no screen was opened and neither image was seen, on 2026-12-15 or on 2026-12-16. The points marked "to verify in the slice" are: that every action of the two older pages exists on the Operations request page before their entries leave (§3.1); that the desk may open and read a thread on each source record in every state the intake shows (§3.2); where the discussions panel component sits (§8); whether the on-time fact can be derived for requests older than the slice (§3.5); whether the export builder can take its columns from the materials list as it is (§3.6); how the corrected weight reaches the scrap request (§3.6 finding 4).

