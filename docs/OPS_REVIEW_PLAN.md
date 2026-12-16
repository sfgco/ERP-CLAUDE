# Operations: plan for the reviewer's notes

Written 2026-12-15 on `ops-review-plan` in the worktree `erp-1-ops`, from `origin/main` at `c7615be`, and synced to `afbfc8e` before the push. Sources: the reviewer's notes on the Operations department, written as the Operations manager on staging (§0); the owner's brief that came with them and the owner's two corrections of the same day; `docs/SPECS.md` (OPS whole; SAL §5, §6 and §10.3; SUS §6 and §9–§11; CS §6.2 and §6.4–§6.8); `docs/DECISIONS.md`; `docs/OPS_PLAN.md` and `docs/OPS_COVERAGE.md`; `docs/SALES_REVIEW_PLAN.md`, approved in DECISIONS §42 and merged into `main` while this plan was being written; `docs/EP_REDESIGN_PLAN.md` on `origin/hr-ep-plan` (DECISIONS §40); `docs/APP_PLAN.md` on `origin/cs-app-plan` (a draft, not approved); the code on `main`. **Added on 2026-12-16:** the reviewer's second group of notes, written under the heading «مشرف التشغيل» (§0.2), read against OPS §2.2–§3 and §8, SAL §5.6, §7.1 and §9, MKT §9, FIN §7, DECISIONS §25, §28 Q8 and Q17, §30 Q8 and §40 «التقويم المشترك», and the portal plan's §3.6 on `origin/hr-ep-plan`. **Added later the same day:** the owner's written description of the two images, which the owner says is the template itself and final (§0.1); §3.5 is matched to it.

**Status.** A plan only. This branch changes no product code, no setting, no seed and no DECISIONS entry; its only file is this one. **The owner's questions were answered on 2026-12-16** (§5): every recommendation is approved, the values stay empty until the owner gives them, and the areas of the monthly report are the ones written in the template. The owner also said: no merge and no build. **The second group** adds N7–N13 (§3.7–§3.13), cards S7–S12, questions Q36–Q47 and §12 «لخطط أخرى». The owner answered its owner questions the same day: Q45 and the owner's parts of Q43 and Q44 are approved on the recommendations; Q40 waits for the reviewer's answer about selling paper. **The template is matched** (§3.5), from the owner's written description: Q16 and Q19 are settled, the questions about the template are reworded, and three are new — Q48, Q49 and Q50. The owner then sent Q48 on to the reviewer, as question 29 of the message. The reviewer's message is twenty-nine questions (§5). No slice starts before the owner says so.

**The two images were never seen; the owner described them in writing.** The brief names two images: (1) the monthly report the reviewer keeps today in Excel, (2) the page «التقرير اليومي لعمليات الاستلام والأوزان» on staging. Neither reached the session, on 2026-12-15 or on 2026-12-16: every message arrived as text only. On 2026-12-16 the owner wrote that the images do not attach, described both in words, asked that they not be looked for, and then said that the description is the template itself and final. That description is in §0.1, and **§3.5 is matched to it**: the template's head, its three sections, their columns and rows, and its eight areas. The description of image (2) says what the page's code says (§3.6). From the template only the structure is taken: no person's name and no figure from it appears anywhere in this plan, and the target percentages written in it are not copied.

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

**Screens.** Twelve cards: S1–S6 for the first group, S7–S12 for the second, one per note in §3 (N13 is carried to other plans in §12). Each is «قبل / بعد / ما تتحقق منه المراجِعة» in Arabic and uses the sample accounts of `docs/STAGING_TESTING.md`.

## 0. The notes, verbatim

### 0.1 The first group — «مدير التشغيل» (2026-12-15)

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

**The two images, as the owner described them in writing on 2026-12-16** (neither was seen — see above). The owner said the description is the template itself and final:

- **Image (1), the monthly template — the structure only.** Its title is «التقرير الشهري لقسم إدارة المشاريع».
  - **The head:** «السنة», «الشهر», «المسؤول», «الفترة الزمنية للتقرير» (from a date to a date).
  - **«رضاء العملاء»**, five columns: «إجمالي مراجعات العملاء», «عدد المراجعات السلبية», «نسبة رضاء العملاء», «عدد المراجعات السلبية المكررة», «نسبة تكرار المراجعات السلبية».
  - **«تنفيذ الطلبات في الوقت»:** three blocks side by side, «التطبيق», «التنمية» and «المبيعات». A target percentage is written at the head of each block. Each block has five columns: «إجمالي الطلبات», «الطلبات المنفذة في الوقت», «نسبة الالتزام بالوقت», «عدد الأخطاء التشغيلية», «معدل الأخطاء». Under the section: «ملاحظات».
  - **«مبيعات السكراب والورق»:** the columns are areas — «الأحساء», «المدينة وينبع», «القصيم», «مكة وجدة», «الرياض», «الخبر», «الدمام», «الجنوب» — then «المجموع», then «موقع الشاهد». The rows are «السكراب», with two lines, «الوزن (كيلو / طن)» and «الإيراد»; then «الكرتون والورق», with the same two lines. Under the section: «ملاحظات».
  - The template has no table of collected weights by source.
- **Image (2)** is the page «التقرير اليومي لعمليات الاستلام والأوزان» (`/ops/weights`), as the code has it today: filters from, to, source, region and material; a card «إجمالي المستلم» and a card for each material; a table with a row for each receipt; the box «إظهار السجلات التي صُحّحت». It has no export button (§3.6).

### 0.2 The second group — «مشرف التشغيل» (2026-12-16)

Sent by the owner on 2026-12-16 as further notes from the reviewer, under the heading «مشرف التشغيل»:

```text
مشرف التشغيل - 
دمج الزيارات الميدانية في التقويم التشغيلي 
بيع السكراب والية المتابعة 
بيع الورق والية المتابعة في جميع موظفين التشغيل 
دمج السيارات + المنطقة .
رفع خانات للتصوير عند الزيارة و صور للحاويات جميعها. 

التقويم المشترك بين الاقسام :-
التشغيل ( التنمية + المبيعات + خدمة العملاء ( الافراد) .
المبيعات ( التسويق + التشغيل + المشتريات)
```

**Who «مشرف التشغيل» is in the seed.** No role and no job title is named «مشرف التشغيل». Operations has three roles (`modules/ops/roles.ts`; OPS §7): «مدير التشغيل» (`ops_manager`), «موظف التشغيل» (`ops_staff`) and «الموظف الميداني» (`ops_field`). The closest seat is the sample account **`fahad`**:

- job title «مشرف موقع» (position `pos_site_supervisor`, `apps/api/src/seedHr.ts`, `seedTasks.ts`);
- role «موظف التشغيل» (`ops_staff`), granted by the system admin; also Operations' Finance delegate;
- listed in `docs/STAGING_TESTING.md` as «موظف التشغيل (مشرف الموقع)». Staging carries the same sample accounts.

This plan reads the second group from that seat. Every Operations page the lines name is in that account's menu: «الزيارات الميدانية», «التقويم التشغيلي», «خدمة بيع السكراب», «السيارات», «التوفر حسب المنطقة», «مخزون الحاويات», and the visit page. «التقويم المشترك» is in no Operations member's menu today. The reading is asked (Q36). If «مشرف التشغيل» means a seat of its own, between the manager and the employee, it is a new role, and the owner names its rights.

## 1. Reading of the notes

The first line names the seat: the Operations manager («مدير التشغيل», sample account `khalid`). The six lines after it are the notes.

| # | The note | Read as | Where |
|---|---|---|---|
| N1 | «مراجعة الجدول الذي يستقبل الإشعارات من قسم التنمية والمبيعات وخدمة العملاء (للأفراد)» | The intake table of Operations. «خدمة العملاء (للأفراد)» is the requests of the customer app's users (the owner's correction): the app exists and is integrated through `/api/portal` (DECISIONS §36); only the integration plan is deferred until the system is approved | §3.1, S1 |
| N2 | «في أي خانة يمكن مناقشة الأقسام مع بعض (مساحة التعاون)؟» | Where departments talk to each other. «مساحة التعاون» is the name DECISIONS §40 gives the discussions section | §3.2, S2 |
| N3 | «خانة مهامي اليوم: كيف يمكنني إضافتها أو المقصود فيها متابعة العمل؟» | What the entry «مهامي اليوم» is for, how a task reaches it, and what a manager should find there | §3.3, S3 |
| N4 | «في الطلبات الواردة لازم أستقبل من المبيعات عدد الزيارات المطلوبة ونوع العقد وذكر المواد لو كانت مواد محددة» | Three facts Sales must send with a request: the number of visits, the contract type, the named materials | §3.4, S4 |
| N5 | «إرفاق الجدول للمتابعة للأوزان المحصلة من الأقسام مثل التنمية والمبيعات والتطبيق والسكراب والورق» | The monthly report of image (1), «التقرير الشهري لقسم إدارة المشاريع»: the system should produce it. The five names are the template's own parts: its three blocks «التنمية», «المبيعات» and «التطبيق», and its two sales rows «السكراب» and «الورق» | §3.5, S5 |
| N6 | «التقرير اليومي للعمليات والاستلام (مراجعة تصدير الوزن)» | The daily report page of image (2): its export, and the weights in the export | §3.6, S6 |

**The second group** (§0.2), read from the seat of `fahad` (Q36). The first line names the seat. Six notes follow, then two more under the heading «التقويم المشترك بين الأقسام».

| # | The note | Read as | Where |
|---|---|---|---|
| N7 | «دمج الزيارات الميدانية في التقويم التشغيلي» | Two menu entries show the same visits: «الزيارات الميدانية» as a list, «التقويم التشغيلي» by day, week and month. One entry for both | §3.7, S7 |
| N8 | «بيع السكراب وآلية المتابعة» | The scrap service in Operations, and how it is followed until the money is settled (SAL §5.6) | §3.8, S8 |
| N9 | «بيع الورق وآلية المتابعة في جميع موظفين التشغيل» | Selling the paper the cooperative collects, and which Operations employee follows each sale | §3.9, S9 |
| N10 | «دمج السيارات + المنطقة» | Two menu entries, «السيارات» and «التوفر حسب المنطقة», as one | §3.10, S10 |
| N11 | «رفع خانات للتصوير عند الزيارة وصور للحاويات جميعها» | Named photo fields on a visit, and photos for every container | §3.11, S11 |
| N12 | «التقويم المشترك: التشغيل (التنمية + المبيعات + خدمة العملاء (الأفراد))» | A calendar Operations shares with the three departments that send it requests | §3.12, S12 |
| N13 | «التقويم المشترك: المبيعات (التسويق + التشغيل + المشتريات)» | Sales' shared calendar: DECISIONS §40 and the portal's slice EP7 | §3.13, §12 |

## 2. Today's map on `main`

### 2.1 Who is who

| Role | How it is held | Sample account |
|---|---|---|
| «مدير التشغيل» (`ops_manager`) | implied for the department manager of «التشغيل» | `khalid` — also the direct manager of the other four |
| «موظف التشغيل» (`ops_staff`) | granted by the system admin | `fahad` («مشرف الموقع»; also Operations' Finance delegate) — the seat of the second group (§0.2, Q36) |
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
| «الزيارات الميدانية» | `/ops/visits` | yes | yes | no | Every visit, with filters | **change** (§3.7) |
| «التقويم التشغيلي» | `/ops/calendar` | yes | yes | yes | Visits of the four types, deliveries and pickups among them; «يومي» for the day | **change** (§3.7) |
| «خدمة بيع السكراب» | `/ops/scrap` | yes | yes | no | Scrap requests and their steps | **change** (§3.8) |
| «توصيل الحاويات» | `/ops/deliveries` | yes | yes | no | Deliveries and returns | exists |
| «مخزون الحاويات» | `/ops/containers` | yes | yes | no | The container registry | **change** (§3.11) |
| «السيارات» | `/ops/vehicles` | yes | yes | no | Vehicles and bookings | **change** (§3.10) |
| «التوفر حسب المنطقة» | `/ops/availability` | yes | yes | no | Availability search | **change** (§3.10) |
| «مسح رمز حاوية» | `/ops/scan` | yes | yes | yes | QR scan | exists |
| «التقارير التشغيلية» | `/ops/reports` | yes | no | no | The seven OPS §6 reports on the export builder | **change** (§3.6) |
| «نموذج أوزان الجمعيات والمبادرات» | `/ops/weights/new` | yes | yes | no | The weights form (SUS §10) | exists |
| «التقرير اليومي للأوزان» | `/ops/weights` | yes | yes | no | Page title «التقرير اليومي لعمليات الاستلام والأوزان» — the page of N6 | **change** (§3.6) |
| «إعدادات التشغيل والفرق» | `/ops/settings` | yes | yes | no | Teams, lists and settings; the manager edits | exists |
| «التقرير الشهري» (name proposed) | — | — | — | — | The monthly report of N5 | **new** (§3.5) |

### 2.3 Other entries the Operations manager sees that the notes touch

| Menu entry | Group | Route | Shown to | Note | Mark |
|---|---|---|---|---|---|
| «الطلبات الواردة من المبيعات» | «المبيعات» | `/incoming` | the desk (Sales lists Operations as a holder of its stage) | The thin Sales stage of before Operations was built. Shows the same Sales requests as the intake, without Operations' fields | **remove** from the desk's menu (§3.1) |
| «الوارد من خدمة العملاء» | «خدمة العملاء» | `/incoming/cs` | the desk (a receiving department of transfers) | The same transfers as the intake, in Customer Service's columns | **remove** from the desk's menu (§3.1) |
| «النقاشات بين الأقسام» | main | `/discussions` | every employee | The discussions between departments — «مساحة التعاون» of N2 | exists; label changes with EP1 (§3.2) |
| «مهامي» | main | `/tasks` | every employee | Tasks from every module, with «أعمال مسندة إليّ من الأقسام», where Operations visits already appear | exists |
| «لوحة مهام القسم» | main | `/tasks/board` | the desk | The department's task board | exists |
| «التقويم» | main | `/calendar` | every employee | The platform calendar: a visit shows here for its assignees, its team and the source's follower | exists |
| «التقويم المشترك» | main | `/calendar/shared` | members of Marketing, Sales and Sustainability (MKT §9); **not Operations** | The shared calendar of N12 and N13 | **change** (§3.12) |
| «الإشعارات» | main | `/notifications` | every employee | The notification centre: the referral notices land here | exists |
| «المستهدفات» | «الحوكمة والرقابة» | `/governance/targets` | department managers | The one target store, as a department manager reads it. Operations has no measure in it today (§3.5) | exists |

DECISIONS §42 (Q25–Q27, Q42) decided for every department that «الملاحظات الرقابية» and «مهامي من الحوكمة» are not menu entries of a department and reach its manager as notifications, that «الموظفون المفوضون» is reached from «الطلبات المالية», and that «الهيكل التنظيمي» is hidden for department managers. They leave the Operations manager's menu with the slices of that decision (R8 after EP1, R13); this plan does not repeat them.

«التقويم المشترك» is not shown to Operations today: the sharing departments are Marketing, Sales and Sustainability. DECISIONS §40 adds the rule «المبيعات + التشغيل» for a signed contract whose services need Operations (slice EP7, provisional). The second group asks for Operations' own shared calendar (§3.12).

### 2.4 The numbers the manager sees

- **`/ops`** — counters «مسندة إليّ», «طلبات جديدة», «الطلبات المعلقة», «متأخرة عن الجدولة», «بلا موظف مسؤول», «مكتملة». Each opens the intake with its filter.
- **`/ops/dashboard`** — fifteen cards: «إجمالي الطلبات الواردة», «الطلبات الجديدة», «الطلبات المعلقة», «بانتظار القسم المحيل», «الطلبات المتأخرة», «الطلبات المكتملة», «الزيارات المجدولة», «الزيارات المنفذة», «عمليات الجمع», «عمليات الاستلام», «الحاويات المتاحة», «الحاويات المستخدمة», «الحاويات تحت الصيانة», «السيارات المتاحة», «السيارات المشغولة». Three panels: «إجمالي الأوزان المستلمة حسب نوع المادة» (opens the daily report for the period), «توزيع الطلبات والموارد حسب المنطقة والمدينة», and «أداء الموظفين والفرق الميدانية» — assigned, done, not done, postponed, done on its day, hours to scheduling, hours to completion, kilograms recorded, still open after its day; counts and times only, no score, ranking or target (DECISIONS §28 Q15).
- **A finding, since the reviewer will compare numbers:** the card «الزيارات المجدولة» leaves cancelled visits out, and the list it opens does not. To fix in the first Operations slice.
- **What the dashboard does not hold today**, and the monthly report asks for: execution on time for each source department, customer satisfaction, an errors figure, revenue, any target (§3.5).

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

### 3.5 N5 — the monthly report

**What the note asks.** The table the reviewer keeps for following the weights collected from the departments — Sustainability, Sales, the app, scrap, paper — produced by the system. Image (1) is that table: «التقرير الشهري لقسم إدارة المشاريع» (§0.1).

**The template against the note.** The five names of the note are the template's own parts. «التطبيق», «التنمية» and «المبيعات» are the three blocks of «تنفيذ الطلبات في الوقت»; «السكراب» and «الورق» are the two rows of «مبيعات السكراب والورق». The only weights in the template are the weights **sold**, of scrap and of cardboard and paper. It has no table of collected weights by source. So the section "weights by source and material" of this plan's earlier draft leaves the page, and Q19 (paper counted twice beside the sources) no longer arises. Collected weights by source stay in the daily report, which gains a subtotal for each source (§3.6); whether that is enough is asked (Q50).

**Today.** No page produces the report. Part by part:

| Part of the template | Its source in the system | Who owns the figure | Today | Mark |
|---|---|---|---|---|
| The head: «السنة», «الشهر», «الفترة الزمنية للتقرير» | The page's own period | — | — | **new** |
| The head: «المسؤول» | The org chart: the Operations manager | HR | exists | Q17 |
| «رضاء العملاء»: «إجمالي مراجعات العملاء», «عدد المراجعات السلبية», «نسبة رضاء العملاء» | Nothing in the system is named a review. The nearest: the customer's rating on a Customer Service conversation, 1–5, recorded once at closing. The measure «نسبة رضا العملاء» is the share at or above a level that is provisional (DECISIONS §27 Q7) | **Customer Service** | For Customer Service only. No rating is tied to an Operations request or visit | **new** read; Q23 |
| «رضاء العملاء»: «عدد المراجعات السلبية المكررة», «نسبة تكرار المراجعات السلبية» | No repeated rating exists. The nearest: Customer Service's «شكوى متكررة», a complaint that points at an earlier complaint of the same customer, with its measure «عدد الشكاوى المتكررة» | **Customer Service** | A complaint, not a rating | Q23 |
| «تنفيذ الطلبات في الوقت»: the block «المبيعات» | The Sales requests routed to Operations, scrap among them | Operations | In the intake, by the source filter; no monthly count | **new**; Q49 |
| The block «التنمية» | Sustainability's initiatives and free destruction requests | Operations | The same | **new**; Q49 |
| The block «التطبيق» | Nothing today. With the integration: the fifth source, and its visits (APP_PLAN A3) | Customer Service owns the request; Operations the visit | Not in the system | **new**, waits for the app; Q29, Q30 |
| Customer Service's transfers to Operations | The fourth source of the intake | Operations | The template has no block for them | Q49 |
| «إجمالي الطلبات» | The requests of the block's source that reached Operations in the period | Operations | Countable from the records | **new** |
| «الطلبات المنفذة في الوقت», «نسبة الالتزام بالوقت» | «متأخر» on a request: a live flag while it waits for a date, gone once scheduled. «تمت في يومها»: per employee and team only | Operations | Not computed per source; nothing stores that a request was on time | **new**; Q21 |
| The target percentage at the head of each block | The one target store (DECISIONS §34 a): year, region, department, classification, minimum and maximum, by month, quarter or year; the actual is read from the owning module, never typed. **Operations has no measure in it** | Governance creates a target; a department manager may change the department's own, with a reason | Nothing for Operations | **new**; Q20, Q22 |
| «عدد الأخطاء التشغيلية», «معدل الأخطاء» | No such record. One definition exists, for Business Development's alert (DECISIONS §35 Q8, provisional): visits «لم تتم», requests late past their schedule, rejected requests, and Customer Service transfers to Operations of type «شكوى» | — | Counted for the alert only, not per source; its threshold is empty, so it never fires | **new**; Q24 |
| «مبيعات السكراب والورق»: the row «السكراب», «الوزن» | The Sales scrap request (SAL §5.6) carries its direction (DECISIONS §30 Q8) and the actual weight Operations recorded | Sales' record; Operations' weight | The report «تقرير عمليات بيع السكراب»: no direction, no price, no city | **new**; Q25 |
| The row «الكرتون والورق», «الوزن» | A material sale is a Sales quote, then an order, then Finance's invoice. The weight sold is on the invoice's lines, by price-list item. Operations records no outgoing weight (§3.9) | Finance | Sales' measure of the quantity sold, by item, not by area | **new**; Q25 |
| «الإيراد», both rows | Finance's one revenue function (DECISIONS §42: issued invoices less credit notes plus debit notes, before VAT, by issue date); split by service type only. A scrap bought from a customer is a payment, not revenue | **Finance** (golden rule 5) | No split by area, none by material | **new**, in Finance's folder; Q26 |
| The eight areas | The system has one list of the thirteen administrative regions, and an empty cities list (DECISIONS §28 Q5). The template's areas are neither: «الأحساء», «الخبر» and «الدمام» lie inside one administrative region, two columns name two cities together, «الجنوب» names a direction, and the northern regions have no column | the owner | Not in the system | **new**; Q27, Q48 |
| «المجموع» | Computed | — | — | **new** |
| «موقع الشاهد» | No such field in Operations. DECISIONS §42 reads the same column of Sales' «تقرير أداء القسم» as the records behind the number | — | Every dashboard card already opens its records | **new**; Q28 |
| «ملاحظات», under two sections | None on an Operations figure | — | — | **new** |

**What the block «التطبيق» means for the customer-app decision.** The app exists and the cooperative's team runs it (DECISIONS §36). The template shows that Operations already follows its requests month by month, by hand, beside Sustainability's and Sales'. Until the integration is built the system has no source for that block: its figures live in the app. Two things follow.

- The owner approved (Q30 (b)) that the Operations manager types the block's three counts each month — «إجمالي الطلبات», «الطلبات المنفذة في الوقت», «عدد الأخطاء التشغيلية» — with their source and time, marked as typed. The two rates are computed from them, and the computed figures replace the typed ones when A3 ships. Where the counts come from today is asked (Q29).
- The template is a reason to put the pickups slice (A3) early among the app's slices once the system is approved, because it closes a block Operations fills every month.

**The template's title, «التقرير الشهري لقسم إدارة المشاريع».** The evidence says «قسم إدارة المشاريع» is Operations under an older name: the spec's PDF is named «قسم التشغيل - المشاريع», and the Sales spec writes «المشاريع (التشغيل)» (SAL §5.6, §6.1). It is still asked (Q17), because a different unit would change who reads the report and who «المسؤول» is.

**What the plan recommends.**

- **A page in Operations, «التقرير الشهري»** (name proposed: the template's own word; the department's name in the title waits for Q17), for the Operations manager and the executive. It keeps the template's three sections, in the template's order, under the template's headings.
- **The head.** «السنة» and «الشهر» are chosen. «الفترة الزمنية للتقرير» is that month's first and last day, shown by the period control DECISIONS §42 gave Sales' report, opening on a month. «المسؤول» is read from the org chart and is not typed.
- **What is typed, and nothing else:** «ملاحظات» under a section; the three counts of the block «التطبيق» until the app is linked (Q30); a reference beside «موقع الشاهد» if Q28 says so. Each is kept as versions, with its author and time. Every other figure is computed from the records and opens them.
- **«رضاء العملاء»** is read from Customer Service, its owner; Operations opens no rating of its own. The owner approved the source (Q23): the ratings Customer Service records on the conversations transferred to Operations, and the app's rating when A5 ships.
  - The first three columns are read as: the ratings recorded in the period; those below the level that counts as satisfied; the share at or above it, as Customer Service's own measure computes it. The level is Customer Service's provisional setting, not a new one.
  - The two repeated figures have no rule in the system. They show «—» until the reviewer says what makes a review repeated (Q23); none is invented.
- **«تنفيذ الطلبات في الوقت».** Three blocks, as the template: «التطبيق», «التنمية», «المبيعات».
  - What each counts is asked (Q49). The plan's reading: every Sales request routed to Operations, scrap among them, for «المبيعات»; initiatives and free destruction requests for «التنمية»; Customer Service's transfers outside the report, where the template leaves them.
  - A request is counted in the month it reached Operations.
  - «الطلبات المنفذة في الوقت» is one figure, as the template has one column. Its rule is asked (Q21). The plan's reading: the request's first visit was scheduled within the rule's days of the referral, and done on its scheduled day. Opening the figure shows which of the two a late request missed.
  - The on-time facts are stored when they happen, on new requests only; older ones show «—». The rule's values are the owner's (Q22): three business days, provisional, and an empty grace, so nothing is late on an empty rule.
  - «نسبة الالتزام بالوقت» and «معدل الأخطاء» are computed: the count over the block's «إجمالي الطلبات».
  - «عدد الأخطاء التشغيلية» uses one definition for this report and for Business Development's alert (Q24), counted on the block's own requests.
- **Targets** come from the one target store and nowhere else. Operations registers its department measures there: the on-time rate of each block, which the percentage at a block's head is read as the target of (Q21), and the error rate, which has no target in the template. Governance creates the targets and the Operations manager may change them with a reason, as for every department. A measure with no target shows the actual and «—»; no rating of achieved or below is shown without a target (Q20). **No value is shipped: the percentages written in the template are not copied.**
- **«مبيعات السكراب والورق».**
  - **The row «السكراب»** is the scrap the cooperative sold: the scrap requests whose direction is «بيع للعميل — يدفع العميل». The weight is the actual weight Operations recorded; the revenue is Finance's, from the invoices of those requests. Scrap the cooperative bought is a payment and stays in «تقرير عمليات بيع السكراب» (Q25).
  - **The row «الكرتون والورق»** is the material sales. Until a sale has an Operations step, its weight is the weight on Finance's invoice lines for the price-list items the row covers. With «بيع مواد» (§3.9, Q40) it becomes the weight Operations recorded when the load left. Which items the row covers is a setting, empty until the owner gives it.
  - **«الوزن (كيلو / طن)»:** kilograms, as stored everywhere, until the reviewer says in which unit the report is read (Q25).
  - **«الإيراد»** is read from Finance through a new read, built in Finance's folder on the one revenue function of DECISIONS §42, so the figure equals Sales' and Finance's. Until it exists the cell shows «—». No revenue is typed in Operations (Q26).
  - **The areas** are the eight written in the template, in its order, as a setting of this report — «مؤقت حتى اعتماد المالك» (Q27). Every other screen keeps the one list of the thirteen regions.
  - **What falls under each area** — which regions and cities — is the owner's value, empty until given (Q48). The owner asked the reviewer which cities are counted under each today, «الجنوب» in particular (question 29 of the message). It needs the cities list, which is also empty (DECISIONS §28 Q5). A sale that falls under no area is shown in a column of its own, «غير محددة» (label proposed), and counted in «المجموع», so the total always equals Finance's.
  - **Which place gives a sale its area** is asked (Q25). A scrap request has a site. A material order has only its customer, so until «بيع مواد» exists its area is the buyer's.
  - **«موقع الشاهد»** is the evidence of the row's figures: the link to the records behind them, automatic, with a typed reference beside it as in Sales' report (Q28).
- **«ملاحظات»** is one note for each of the two sections each month, kept as versions.
- The page exports through the shared export builder, with the page's period.

> **S5 — «التقرير الشهري»** · new page in the Operations group · slices OR6, with the Governance, Finance and Customer Service parts of §8 · open: Q17, Q21, Q23–Q25, Q28, Q29, Q48–Q50
>
> **قبل:** لا توجد صفحة. «التقرير الشهري لقسم إدارة المشاريع» يُعدّ في Excel خارج النظام. «متأخر» حالة لحظية، ولا تُحسب نسبة الالتزام بالوقت لكل قسم محيل. لا يوجد مستهدف للتشغيل، ولا رقم للأخطاء التشغيلية، ولا تقييم عميل مرتبط بالتشغيل، ولا وزن أو إيراد للمبيعات حسب المنطقة.
>
> **بعد:** صفحة «التقرير الشهري» بالسنة والشهر، في رأسها «المسؤول» و«الفترة الزمنية للتقرير»، وفيها أقسام القالب الثلاثة بعناوينها وترتيبها:
>
> - «رضاء العملاء»: إجمالي مراجعات العملاء، عدد المراجعات السلبية، نسبة رضاء العملاء، عدد المراجعات السلبية المكررة، نسبة تكرار المراجعات السلبية. تُقرأ من خدمة العملاء ولا تُكتب.
> - «تنفيذ الطلبات في الوقت»: ثلاث كتل «التطبيق» و«التنمية» و«المبيعات»، في رأس كل كتلة مستهدفها. في كل كتلة: إجمالي الطلبات، الطلبات المنفذة في الوقت، نسبة الالتزام بالوقت، عدد الأخطاء التشغيلية، معدل الأخطاء. وتحتها «ملاحظات». كتلة «التطبيق» يكتب مدير التشغيل أعدادها الثلاثة كل شهر وعليها «إدخال يدوي» حتى يُربط التطبيق.
> - «مبيعات السكراب والورق»: أعمدة المناطق الثماني، ثم «المجموع»، ثم «موقع الشاهد». وصفّان: «السكراب» و«الكرتون والورق»، لكل صف سطر «الوزن» وسطر «الإيراد». وتحتها «ملاحظات». الإيراد من المالية للقراءة فقط.
>
> كل رقم محسوب يفتح سجلاته عند الضغط عليه. والمستهدف الذي لم يُحدَّد يظهر «—».
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب khalid: اختيار السنة والشهر. تظهر الأقسام الثلاثة بعناوين القالب وترتيبه، و«المسؤول» و«الفترة الزمنية للتقرير» في الرأس دون كتابة.
> 2. «إجمالي الطلبات» في كتلة «المبيعات» يساوي عدد طلبات المبيعات في «الطلبات الواردة» للفترة نفسها. والضغط على أي رقم يفتح قائمة سجلاته، وعددها يساوي الرقم.
> 3. كتلة بلا مستهدف تعرض «—» في رأسها، بلا عبارة «أقل من المستهدف». بحساب ziad (الحوكمة): إدخال مستهدف «نسبة الالتزام بالوقت» لكتلة «المبيعات»، فيظهر في رأسها ومعه حالة التحقق.
> 4. بحساب khalid: كتابة أعداد كتلة «التطبيق» الثلاثة للشهر. تُحسب النسبتان، وتظهر «إدخال يدوي» واسم الكاتب والوقت. وتعديلها يبقي النسخة السابقة ظاهرة في السجل.
> 5. «مبيعات السكراب والورق»: مجموع أعمدة المناطق يساوي «المجموع». سطر «الإيراد» يعرض رقم المالية أو «—»، ولا يوجد حقل لكتابته. بحساب shahad (المالية): الرقم نفسه في تقرير الإيرادات.
> 6. بيع في مدينة لا تتبع أي منطقة يظهر في عمود «غير محددة» ويدخل في «المجموع». و«موقع الشاهد» يفتح سجلات الصف.
> 7. «ملاحظات» تحت القسم تُحفظ باسم كاتبها ووقتها، وتعديلها يبقي النسخة السابقة ظاهرة في السجل. والتصدير إلى Excel يحمل الأرقام نفسها.

### 3.6 N6 — the daily report and the weight export

**What the note asks.** To review the weight export of the daily report of operations and receipts. Image (2) is that page; the owner's description of it (§0.1) says what the code says.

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
| Totals by source | none | **new** | A subtotal for each source. With the period set to a month, these are the monthly weights collected from each department that the note N5 names; the template has no table for them (§3.5, Q50) |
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
> 4. فترة شهر كامل فيها أكثر من ألف استلام: المجموع في الصفحة وفي الملف واحد، ومجموع كل مصدر استلام ظاهر في الاثنين.
> 5. بحساب fahad: يقرأ الصفحة ولا يرى زرّي التصدير، وطلب التصدير بالرابط يُرفض. بحساب abdullah: يصدّر.

### 3.7 N7 — the field visits in the operational calendar

**What the note asks.** To merge «الزيارات الميدانية» into «التقويم التشغيلي».

**Today.** Both entries read the same records, the visits (`OpsVisit`), through the same call, `GET /ops/visits`:

- **«الزيارات الميدانية»** (`/ops/visits`, `VisitsPage` in `pages/ops/VisitsPages.tsx`) is a list, subtitled «زيارات الجمع والمعاينة والاستلام والتسليم وحالاتها». Filters: from, to, state, type, region, assignee, and three boxes, «المفتوحة فقط», «المتأخرة فقط», «المسندة إليّ». It is for the desk and the executive only, 100 visits a page.
- **«التقويم التشغيلي»** (`/ops/calendar`, `pages/ops/CalendarPage.tsx`) shows the same visits by day, with «يومي», «أسبوعي» and «شهري». Filters: the referring department, region, employee, team, visit type. Each type has a colour; each visit shows its state, and «متأخر» when it is late. It is shown to every member of Operations, field staff included; a field employee gets their own and their teams' visits.
- **So the visits do appear in the operational calendar today.** Every visit of the four types («جمع», «معاينة», «استلام», «تسليم») is there on its scheduled day. Container deliveries and pickups are visits of the types «تسليم» and «استلام». A visit also appears on the platform's «التقويم» (`/calendar`) for its assignees, its team and the source's follower (§3.12).
- **A finding.** The calendar asks the API for at most 200 visits. A month with more than 200 shows the first 200 and says nothing. To fix in the slice.
- **A second finding.** In «شهري» the two arrows move the chosen day by 31 days, and the page shows the month that day falls in. From 31 January the next press lands in March, so February is skipped. To fix in the slice.
- **What the calendar does not hold: tasks.** OPS §3 says «تقويم موحد يعرض جميع المهام والزيارات والتسليمات والاستلامات». The tasks of Operations people (a scrap task of SAL §5.6, a task from «لوحة مهام القسم») reach «مهامي» and «التقويم», not this calendar.
- **The spec names both pages** among Operations' outputs: OPS §8 item 6 «صفحة الزيارات والمهام الميدانية», item 7 «تقويم تشغيلي موحد».

| The note | Today | Mark | What is missing |
|---|---|---|---|
| Visits in the operational calendar | Every visit, by day, week and month | exists | — |
| One entry for both | Two entries over the same records | **change** | One entry «التقويم التشغيلي», with two views: «التقويم» and «القائمة» |
| The whole month | Cut at 200 without a sign; the arrows can skip a month | **change** | Every visit of the period, and one month at a press |
| Tasks in the calendar | Not shown | exists elsewhere | They stay in «مهامي» and «التقويم» (C15) |

**What the plan recommends.**

- One entry, «التقويم التشغيلي», with two views on one page: «التقويم» (today's page) and «القائمة» (today's «الزيارات الميدانية», with its filters and boxes). The filters are shared by both views and kept in the link (Q37).
- The route `/ops/visits` stays and opens the list view, so stored links and notifications keep working.
- The list view stays for the desk and the executive, as today. A field employee sees the calendar view only, scoped as today, and a direct link to the list opens the calendar view for them. No right changes.
- The day view grouped by employee and team is the same read as the desk's team day of Q9. It is built once, in OR3, and both pages show it.
- The calendar shows every visit of the period, and «شهري» moves one month at a press (the two findings above).
- No task is added to this calendar (C15).

> **S7 — «التقويم التشغيلي» والزيارات في مدخل واحد** · `/ops/calendar`, `/ops/visits` · slice OR8, and OR7 for the menu · open: Q36, Q37
>
> **قبل:** في القائمة مدخلان للسجلات نفسها. «الزيارات الميدانية» قائمة بفلاتر الفترة والحالة والنوع والمنطقة والموظف، ومربعات «المفتوحة فقط» و«المتأخرة فقط» و«المسندة إليّ». و«التقويم التشغيلي» يعرض الزيارات نفسها يومياً وأسبوعياً وشهرياً، بلون لكل نوع. الزيارات تظهر في التقويم اليوم. والعرض الشهري يقف عند 200 زيارة دون تنبيه.
>
> **بعد:** مدخل واحد «التقويم التشغيلي» فيه عرضان: «التقويم» و«القائمة». الفلاتر واحدة للعرضين، والانتقال بينهما يحفظها. رابط «الزيارات الميدانية» القديم يفتح عرض القائمة. الموظف الميداني يرى عرض التقويم بزياراته وزيارات فريقه فقط. والعرض الشهري يعرض كل زيارات الشهر.
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب fahad: في القائمة «التقويم التشغيلي»، ولا يوجد «الزيارات الميدانية» مدخلاً مستقلاً.
> 2. بحساب fahad: اختيار منطقة في عرض التقويم ثم الانتقال إلى «القائمة»: الفلتر نفسه، وعدد الزيارات واحد في العرضين للفترة نفسها.
> 3. بحساب fahad: زيارة جديدة من طلب وارد تظهر في العرضين، بلونها في التقويم وبحالتها في القائمة.
> 4. بحساب rashed (ميداني): يرى عرض التقويم بزياراته وزيارات فريقه، ولا يرى عرض القائمة، ورابط القائمة المباشر يفتح له عرض التقويم.
> 5. عدد زيارات الشهر في العرض الشهري يساوي عددها في القائمة للشهر نفسه. (الشهر الذي فيه أكثر من 200 زيارة يُختبر في الاختبار الآلي، لأن بيانات العيّنة أقل من ذلك.)

### 3.8 N8 — selling scrap and its follow-up

**What the note asks.** The scrap service, and how it is followed.

**Today.** Scrap is one Sales record, `SCR-…` (SAL §5.6), with its Operations stage on the same record (OPS §2.2; DECISIONS §28 Q2).

- **In Operations.** «خدمة بيع السكراب» (`/ops/scrap`, `pages/ops/ScrapPage.tsx`) shows the scrap requests that reached Operations in four columns by step: «زيارة المعاينة», «بانتظار سعر المبيعات», «الجمع والنقل», «تم الاستلام». The request page shows «السعر المتفق عليه (من المبيعات)», read-only, and the actual weight.
- **The eight steps of OPS §2.2 are the record's states** (`modules/sales/workflows.ts`): Sales asks for an assessment visit; Operations reviews, schedules and starts it; «تسجيل نتيجة التقييم» (photos, the report, the estimated weight); Sales «الاتفاق على السعر»; Operations «جدولة السحب»; «تسجيل الوزن الفعلي ومحضر الاستلام»; then the money. Each step notifies the other department.
- **The money** (DECISIONS §30 Q8). Each request carries its direction. «شراء من العميل — تدفع الجمعية»: Finance approves the amount it typed, then pays it from its ledger; the request moves through «بانتظار اعتماد المالية» and «اعتمدت المالية المبلغ — بانتظار السداد» to «تم التحويل». «بيع للعميل — يدفع العميل»: Finance invoices from «جاهز للفوترة» and records the receipt. Only Finance types the amount; Sales keeps a read copy.
- **The follow-up tasks of SAL §5.6 («ثانياً: إدارة المهام») are on the Sales page only.** «رفع مهمة» on the Sales request (`/sales/requests/:id`) holds: the employee assigned, the number of customers to contact, the task type, the assignment date, the visit date, «حالة المهمة (تمت / لم تتم)», «حالة تحويل المبلغ (تم التحويل / لم يتم التحويل)», the agreed price (Sales' only), attachments and notes. The desk may raise one there, and the assignee finds it in «مهامي». **No Operations page shows these tasks.**
- **After «تم الاستلام», the Operations pages do not show where the money stands.** The scrap page has columns for the Operations steps and «تم التحويل». A request in another state has no column: «بانتظار اعتماد المالية», «يحتاج استكمال بيانات», «مرفوض», «اعتمدت المالية المبلغ — بانتظار السداد», «تم الإغلاق بنجاح», «تم الإغلاق دون استكمال». Whether the list returns those requests at all is to verify in the slice.
- **Smaller findings.** The request page prints the actual weight without «كجم». The scrap page lists the first 100 requests only. After a weight correction, the scrap request keeps the old weight (finding 4 of §3.6).
- **Report.** «تقرير عمليات بيع السكراب» under «التقارير التشغيلية», for the manager and the executive.

| The note | Today | Mark | What is missing |
|---|---|---|---|
| Selling scrap in Operations | «خدمة بيع السكراب» in four steps; the Sales record holds the eight steps of OPS §2.2 | exists | — |
| Following the money | On the Sales page and in Finance | **change** | Where the money stands, as a state, on the Operations pages |
| The follow-up tasks (SAL §5.6) | On the Sales page; the desk may raise them there | **change** | The tasks on the Operations request page, raised from there through Sales' service |
| Every state on the page | Requests at Finance and closed ones have no column | **change** | A column for every state |

**What the plan recommends.**

- The scrap page gets a fifth column, «المتابعة المالية», after «تم الاستلام». It holds the requests at Finance, each with the state Sales and Finance give it; then the closed ones (Q38).
- **No amount is shown in Operations**, as today: Sales' agreed price stays the only figure, read-only (golden rule 5; DECISIONS §30 Q8).
- The Operations request page of a scrap request shows the SAL §5.6 tasks (assignee, type, visit date, done or not, transfer state), with «رفع مهمة» for the desk.
- **The task stays Sales' record.** Operations calls Sales' service, as the Sales page does, and the rights stay as they are: the desk raises a task; the assignee or a manager marks it done; only the roles of `sales.scrapTransferRoles` set the transfer state.
- Sales' port passes the money state and the tasks: a change in Sales' folder (§8).
- The smaller findings are fixed in the slice.

> **S8 — «خدمة بيع السكراب» ومتابعتها** · `/ops/scrap`, `/ops/requests/sales_request/:id` · slice OR9, with a Sales part · open: Q38
>
> **قبل:** صفحة «خدمة بيع السكراب» تعرض طلبات السكراب في أربع خانات: «زيارة المعاينة»، «بانتظار سعر المبيعات»، «الجمع والنقل»، «تم الاستلام». بعد الاستلام لا تبيّن أين وصل المبلغ، والطلب الذي عند المالية لا يظهر في أي خانة. مهام المتابعة («رفع مهمة»: الموظف المكلف، حالة المهمة، حالة تحويل المبلغ) في صفحة الطلب عند المبيعات فقط. والوزن الفعلي في صفحة الطلب يظهر بلا «كجم».
>
> **بعد:** خانة خامسة «المتابعة المالية» تعرض الطلبات التي عند المالية بحالتها، ثم الطلبات المغلقة. صفحة طلب السكراب في التشغيل تعرض مهام المتابعة وحالة كل مهمة وحالة تحويل المبلغ، وفيها «رفع مهمة» لمدير التشغيل وموظف التشغيل. لا يظهر في التشغيل أي مبلغ غير السعر المتفق عليه من المبيعات، للقراءة فقط.
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب fahad: كل طلب سكراب لدى التشغيل في خانة واحدة بحسب خطوته، ومنها «المتابعة المالية».
> 2. بحساب fahad: من صفحة طلب سكراب في التشغيل «رفع مهمة» مسندة إلى rashed بموعد زيارة. تظهر المهمة في صفحة الطلب في التشغيل وفي صفحته عند المبيعات، وتصل إلى rashed في «مهامي».
> 3. بحساب rashed: «تمت» على المهمة، فتظهر «تمت» في الصفحتين.
> 4. طلب شراء سكراب: بحساب abdulaziz اعتماد المبلغ، ثم بحساب shahad تسجيل السداد. بحساب fahad: الطلب في «المتابعة المالية» ثم «تم التحويل»، ولا يظهر أي مبلغ.
> 5. الوزن الفعلي في صفحة الطلب بالكيلوجرام وعليه «كجم».

### 3.9 N9 — selling paper and its follow-up

**What the note asks.** Selling paper, and how every Operations employee follows it.

**Today.** No page and no record is named for selling paper, and the specs do not name it. SAL §5 lists seven services, none of them a sale of the cooperative's own materials, and the OPS chapter has none. What exists around paper:

- **Paper collected.** «ورق» is a material of the one weights store (DECISIONS §26 Q10, §28 Q8), recorded on any receipt from any source; the daily report has a card for it (§3.6). Paper containers are a container type the specs name (SUS §7, a future feature).
- **Paper priced.** Sales' central price list holds materials per ton, each with a category (SAL §7.1); the sample has «كرتون» under the category «ورق».
- **Paper sold.** The only path today is a Sales quote, then an order, then Finance's invoice from the order («أمر بيع», FIN §7). That path has **no Operations step**: an order never reaches Operations' intake, no one in Operations is assigned to it, and no outgoing weight is recorded anywhere. The weights store holds what is received, not what leaves.
- **The monthly template counts it.** The reviewer's monthly report has a row «الكرتون والورق», with a weight and a revenue for each of eight areas (§0.1, §3.5). So cardboard and paper are sold month after month, in several areas, and followed by hand today.
- **Scrap is a different path** (C17). A scrap request starts with an inspection at the customer's site (OPS §2.2), and the reviewer keeps paper apart from scrap: here, and in the two rows of the monthly report (§3.5).
- **"Every Operations employee."** Today each Operations request has one «الموظف المسؤول عن التنفيذ», set by the manager. «أداء الموظفين والفرق الميدانية» on the dashboard counts visits and the kilograms recorded, per employee. Nothing ties an employee to a sale.

| The note | Today | Mark | What is missing |
|---|---|---|---|
| Paper collected | The material «ورق» in the weights store | exists | — |
| Paper sold | A Sales quote and order, invoiced by Finance; no Operations step | **new** for Operations | Depends on Q39 and Q40 |
| Following a sale | Nothing in Operations | **new** | One responsible employee per sale (Q41) |
| Per employee | Kilograms recorded per employee, on the dashboard | exists | — |

**What the plan recommends.**

- **First the facts (Q39):** who sells, to whom, from where the paper leaves, who loads and weighs, with what document, how often, and how the buyer pays.
- **Where the sale lives (Q40, the owner).** Recommendation **(a)**: a Sales record of a new service type, «بيع مواد», paper first. It holds the buyer, the material and the price per ton from the price list. Its Operations stage (loading, the outgoing weight, the delivery note) is on the same record, which then reaches Finance's «جاهز للفوترة» as a scrap sale does. One record per sale; the money stays with Finance. **(c)**, as today, stands if Q39 says Operations takes no part.
- **The outgoing weight** is a fact of the sale record, not a receipt: the weights store stays as it is (DECISIONS §28 Q8). The row «الكرتون والورق» of the monthly report (§3.5) then takes its weight and its area from this record: the weight that left and the site it left from, in place of the invoiced weight and the buyer's area (Q25).
- **Follow-up (Q41).** Each sale has one responsible Operations employee, set by the manager as for every request. The sale reaches that employee's «مهامي». The manager follows every sale on the page, and each employee on the dashboard.
- Nothing is built before Q39 and Q40 are answered. The Sales part is built in Sales' folder.

> **S9 — «بيع الورق»** · new · slices SAL-c and OR11, only if Q40 is (a) · open: Q39–Q41
>
> **قبل:** لا يوجد في النظام بيع للورق باسمه. الورق المستلم يُسجَّل وزنه مادةً في «التقرير اليومي». بيع المواد يتم من المبيعات بعرض سعر ثم أمر بيع ثم فاتورة من المالية، ولا يصل إلى التشغيل، ولا يُسجَّل وزن ما يخرج، ولا يُسند إلى موظف في التشغيل.
>
> **بعد (بحسب التوصية، بعد جواب Q39 وQ40):** طلب «بيع مواد» عند المبيعات، الورق أولاً، يُحال إلى التشغيل مثل بقية الطلبات، ويُسند إلى موظف من التشغيل يتابعه. يسجل التشغيل التحميل والوزن الخارج ومحضر التسليم على الطلب نفسه، ثم يصل الطلب إلى المالية للفوترة. السعر من قائمة الأسعار، والمبلغ للمالية وحدها.
>
> **ما تتحقق منه المراجِعة** (بعد الجواب والبناء):
> 1. بحساب reem: طلب «بيع مواد» للورق بالمشتري والكمية التقديرية، ثم إحالته إلى التشغيل. بحساب fahad: يظهر في «الطلبات الواردة» بنوعه.
> 2. بحساب khalid: إسناده إلى omar. بحساب omar: يظهر في «مهامي».
> 3. بحساب omar: تسجيل الوزن الخارج ومحضر التسليم. بحساب reem: الوزن ظاهر في الطلب، ولا تستطيع تعديله.
> 4. بحساب shahad (المالية): الطلب في «جاهز للفوترة» بالوزن الفعلي.
> 5. «التقرير الشهري»: وزن البيع يظهر في صف «الكرتون والورق» تحت منطقته، ولا يدخل في مجموع «التقرير اليومي».

### 3.10 N10 — vehicles and the region

**What the note asks.** To merge «السيارات» and «المنطقة».

**Today.**

- **«السيارات»** (`/ops/vehicles`) is the registry of OPS §2.3 «ثالثاً»: plate, type, suitable services, capacity, home branch or site, «المنطقة والمدينة المتاحة للعمل فيها», state, driver, bookings. Filters: region (a vehicle matches by its home region or one of its service areas) and state. The manager adds a vehicle; the desk books one.
- **«التوفر حسب المنطقة»** (`/ops/availability`) is the search of OPS §2.3 «رابعاً»: region, city, address, container type, count, vehicle type, time. It answers with the containers and vehicles free in that region, and those in other regions, nearest first, with the note «نقل الموارد قرار مدير التشغيل…».
- **A vehicle already carries its region:** a home region, and the regions and cities it serves.
- **The spec puts them in one page:** OPS §8 item 5, «صفحة إدارة السيارات وتوفرها ومواقعها».

| The note | Today | Mark | What is missing |
|---|---|---|---|
| Vehicles by region | A region filter on the registry; each vehicle has a home region and service areas | exists | — |
| One entry | Two entries | **change** | One page with two tabs |
| Container availability | In the same search | exists | Stays in the merged page |

**What the plan recommends.**

- One entry, «السيارات والتوفر حسب المنطقة» (name proposed), with two tabs: «سجل السيارات» and «التوفر حسب المنطقة». The region chosen in one tab carries to the other (Q42).
- The search keeps its container half: it answers the same question for containers. «مخزون الحاويات» keeps its own entry.
- The two routes stay and open their tab. The menu change is made with OR7, after EP1.
- No data changes: each vehicle keeps its region and service areas.

> **S10 — «السيارات» و«التوفر حسب المنطقة» في مدخل واحد** · `/ops/vehicles`, `/ops/availability` · slice OR8, and OR7 for the menu · open: Q42
>
> **قبل:** مدخلان في القائمة. «السيارات» سجل المركبات بفلتر المنطقة والحالة وجدول الحجوزات. و«التوفر حسب المنطقة» بحث عن الحاويات والسيارات المتاحة في منطقة ومدينة وموعد، مع ما في المناطق الأخرى. ولكل مركبة منطقتها والمناطق التي تعمل فيها.
>
> **بعد:** مدخل واحد فيه تبويبان: «سجل السيارات» و«التوفر حسب المنطقة». المنطقة المختارة في تبويب تبقى مختارة في الآخر. والروابط القديمة تفتح تبويبها.
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب fahad: مدخل واحد في القائمة بدل اثنين، وفيه التبويبان.
> 2. بحساب fahad: اختيار «المنطقة الشرقية» في «سجل السيارات» ثم الانتقال إلى «التوفر حسب المنطقة»: المنطقة نفسها مختارة.
> 3. بحساب fahad: حجز مركبة من السجل، ثم البحث عن التوفر في موعد الحجز: المركبة لا تظهر متاحة فيه.
> 4. البحث يعرض الحاويات المتاحة مع السيارات كما اليوم.
> 5. بحساب rashed (ميداني): لا يرى المدخل، ورابطه المباشر يُرفض.

### 3.11 N11 — photo fields on a visit, and photos of every container

**What the note asks.** Photo fields at the visit, and photos of all the containers.

**Today: the visit** (`/ops/visits/:id`).

- «الصور والملاحظات والنتيجة» opens a dialog. «صور قبل التنفيذ» (camera or file) can be added at any time; «صور بعد التنفيذ» only while the visit is «قيد التنفيذ»; up to 30 of each. An inspection also records its result, the material and the estimated weight.
- «تسجيل الأوزان» has «الصور التوثيقية», up to 30, kept with the receipt.
- «إنهاء الزيارة» has «محضر الاستلام والتسليم», and «إثبات الاستلام», required for a delivery.
- What finishing requires by type is the provisional rule of DECISIONS §28 Q17: «جمع» weights; «معاينة» the result and one photo; «استلام» weights or a recovered container; «تسليم» photos and a proof of receipt.
- On the visit page the photos are buttons «مرفق 1», «مرفق 2» that download the file: no thumbnail, and no name saying what each photo shows.
- The scrap assessment on the Sales record has its own photos (SAL §5.6).

**Today: the container** (`/ops/containers/:id`).

- «صور الحاوية» is a field of «إضافة حاوية», which only the Operations manager uses. A container added from a supplier's receipt or from the import file has no photo.
- After that no screen adds a photo. The API accepts more photos from the manager (`PATCH /ops/containers/:id`, `addPhotoIds`); no page sends them.
- The API also accepts photos on a movement; no dialog sends any. Not «نقل بين المواقع», not «إرسال للصيانة», and not the reservation, delivery or recovery on a visit. A delivery's photos are on the visit, not on each container.
- **A finding.** A movement of several containers would file its photos under the first container only.

| The note | Today | Mark | What is missing |
|---|---|---|---|
| Photos at a visit | Two fields, before and after, any number; photos with the weights; the report and the proof at finishing | exists | — |
| Named photo fields («خانات») | Two general fields | **change** | A field for each thing to photograph, by visit type, from a setting |
| Seeing the photos | Download buttons «مرفق 1» | **change** | Thumbnails under the field's name |
| Photos of every container | At creation only, by the manager | **change** | A photo for each container on every movement; adding photos on the container page |
| Movement photos | Accepted by the API, sent by no screen | **change** | The photo field in every movement dialog |

**What the plan recommends.**

- **The visit.** Named photo fields for each visit type, from a setting the owner fills: for each type, a list of fields, each with a name and whether it is required to finish (Q43). The reviewer names the fields expected; the owner says which are required. The owner approved this on 2026-12-16; which fields are required stays the owner's value, empty until given.
- The setting ships with today's two fields, «صور قبل التنفيذ» and «صور بعد التنفيذ», both optional. Nothing new becomes required on an empty setting, and the finishing rule of §28 Q17 stays as it is until the owner changes it.
- The visit page shows thumbnails grouped by field; a tap opens the photo. On «مهامي اليوم» a visit opens the camera on its first empty field.
- **The container.** A photo field for each container in the delivery and recovery dialogs of a visit and in every movement dialog. The photo is stored on that container's movement, which is append-only, and the container page shows its latest photos with the movement each came from (Q44).
- Whether a photo is required on delivery is an owner's setting; empty means optional. The owner approved this on 2026-12-16, so a photo on delivery is optional until the owner sets it.
- **Adding photos on the container page:** «إضافة صور» for the desk. Today only the manager edits a container; the owner approved the recommendation on 2026-12-16, so the Operations employee may add photos, and nothing else on a container (Q44). A filter «بلا صورة» in «مخزون الحاويات» finds the containers still without one.
- The finding is fixed in the slice: each container's photos stay with that container.
- Photos go to the platform's file store from the browser, as today. A photo is never deleted or replaced.

> **S11 — خانات التصوير في الزيارة وصور الحاويات** · `/ops/visits/:id`, `/ops/field`, `/ops/containers/:id` · slice OR10 · open: Q43, Q44
>
> **قبل:** في الزيارة نافذة «الصور والملاحظات والنتيجة» فيها حقلان: «صور قبل التنفيذ» و«صور بعد التنفيذ» (الثاني أثناء التنفيذ فقط)، وفي تسجيل الأوزان «الصور التوثيقية». تظهر الصور أزراراً باسم «مرفق 1» و«مرفق 2» بلا معاينة. صور الحاوية تُرفع عند إضافتها فقط، ومدير التشغيل وحده يضيف الحاوية، والحاويات المستلمة من مورد أو من ملف الاستيراد بلا صور. ولا توجد خانة صورة عند تسليم الحاوية أو استعادتها أو نقلها.
>
> **بعد:** في الزيارة خانة لكل ما يُصوَّر، بحسب نوع الزيارة، بأسماء يحددها المالك، ويظهر ما هو مطلوب منها لإنهاء الزيارة. تظهر الصور مصغّرة تحت اسم خانتها. في التسليم والاستعادة والنقل خانة صورة لكل حاوية، تُحفظ في سجل حركتها وتظهر في صفحتها. في صفحة الحاوية «إضافة صور»، وفي «مخزون الحاويات» فلتر «بلا صورة».
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب omar (ميداني، بعرض الجوال): زيارة «جمع» قيد التنفيذ تعرض خانات التصوير بأسمائها. التقاط صورة في كل خانة بالكاميرا، فتظهر مصغّرة تحت اسم خانتها.
> 2. إذا حدد المالك خانة مطلوبة: إنهاء الزيارة دون صورتها يُرفض برسالة تسمّي الخانة.
> 3. بحساب fahad: زيارة «تسليم» لحاويتين، وصورة لكل حاوية. في صفحة كل حاوية صورتها مع حركة «تم التسليم».
> 4. بحساب khalid: «إضافة صور» لحاوية بلا صورة، ثم فلتر «بلا صورة» في «مخزون الحاويات» لا يعرضها. وبحساب fahad: «إضافة صور» متاحة له، ولا يستطيع تعديل بقية بيانات الحاوية.
> 5. الصور السابقة لا تُحذف ولا تُستبدل، وكل صورة باسم من رفعها ووقت رفعها.

### 3.12 N12 — Operations' shared calendar

**What the note asks.** A calendar Operations shares with Sustainability, Sales and Customer Service, the last one for individuals.

**Today.**

- **«التقويم المشترك»** (`/calendar/shared`) is the shared calendar of MKT §9: Marketing, Sales and Sustainability (setting `marketing.sharedCalendarDepartments`; DECISIONS §25). Its events are entered by hand: the occasion, its kind, the responsible and the participating departments, the preparation. **Operations is not among its departments, so no Operations member sees it.**
- **DECISIONS §40** (approved; built by EP7 in `erp-1-hr`; not on `main` yet). An event linked to a record is also shared by the rules of the setting `calendar.sharedRules`. The three rules all start from Sales: Sales + Procurement + Marketing; Sales + Procurement; Sales + Operations for a signed contract whose services need Operations. The rules and their department lists are the owner's values, provisional. **No rule starts from Operations, and none names Sustainability or Customer Service.**
- **What the source departments see of Operations' work today.** A visit appears on the platform's «التقويم» for its assignees, its team, and **one person of the source department**: the follower the source's port names. That is the Sales request's owner, the Sustainability requester, or the Customer Service follow-up employee. The source department's manager and its other members do not see the visit. The notice of a visit's result reaches the same follower.
- **Customer Service «للأفراد».** Customer Service sends transfers today, and nothing marks an individual (§3.1; Q3, approved, adds the customer's kind). The app's pickups arrive with A3 (§3.1, C2).
- **A finding.** A visit shown on the platform's «التقويم» opens nothing when pressed: the calendar item carries a link of the type `ops_visit`, and the web's link table (`apps/web/src/lib/links.ts`, a shared file) has no route for it. To fix with the slice, since the shared calendar must open the record.

| The note | Today | Mark | What is missing |
|---|---|---|---|
| A shared calendar for Operations | Operations is in no shared calendar | **new** | A rule of `calendar.sharedRules` for Operations |
| With Sales | One Sales person sees the visit in «التقويم»; §40 adds Sales + Operations for a signed contract | **change** | The visits of every Sales request routed to Operations, for Sales |
| With Sustainability | One requester sees the visit | **change** | The same, for Sustainability |
| With Customer Service, individuals | One follow-up employee sees the visit; nothing marks an individual | **change** | The same, for individuals' requests from Customer Service (Q46) |

**What the plan recommends.**

- **One more rule in `calendar.sharedRules`** (DECISIONS §40), provisional like the other three (Q45):
  - a visit on a request from Sales, Sustainability or Customer Service is shown in «التقويم المشترك» to the members of that source department, read-only, and opens the source record;
  - Operations' members see the shared events linked to a request routed to Operations.
- With this rule, Operations' members get the «التقويم المشترك» entry, by the membership rule of §40 Q24.
- **The shared calendar copies nothing.** It reads the visits through a read function of Operations (`visitCalendarItems` already builds the items). A visit is moved or cancelled in Operations only.
- **Customer Service:** only the requests of individual customers (Q46), by the customer's kind of Q3. With the app (A3), every pickup is an individual's.
- **Where it is built.** The rule with EP7 in `erp-1-hr`, where `calendar.sharedRules` is built; Operations' read function in `erp-1-ops`. Nothing is built before EP7 is on `main`.
- MKT §9's own events stay as they are. Operations does not join the MKT §9 list, which would show Operations every marketing occasion.

> **S12 — «التقويم المشترك» للتشغيل** · `/calendar/shared` · slices EP7 (the portal) and CAL-ops · open: Q46 (Q45 approved)
>
> **قبل:** «التقويم المشترك» للتسويق والمبيعات والتنمية، ولا يراه أحد من التشغيل. زيارة التشغيل تظهر في «التقويم» لمن أُسندت إليه ولفريقه، ولموظف واحد من القسم المحيل فقط: صاحب طلب المبيعات، أو مقدم طلب التنمية، أو موظف المتابعة في خدمة العملاء.
>
> **بعد:** يظهر «التقويم المشترك» لأعضاء التشغيل. زيارات التشغيل لطلبات المبيعات والتنمية، ولطلبات الأفراد من خدمة العملاء، تظهر فيه لأعضاء القسم المحيل للقراءة فقط، وتفتح الطلب. المناسبات المشتركة المرتبطة بطلب محال إلى التشغيل يراها التشغيل. ونقل الزيارة أو إلغاؤها من التشغيل وحده.
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب fahad: «التقويم المشترك» في القائمة، وفيه زيارات التشغيل لطلبات الأقسام الثلاثة.
> 2. بحساب sultan (المبيعات): زيارة لطلب مبيعات تظهر في «التقويم المشترك» بموعدها ونوعها، ولا يستطيع تعديلها، والضغط عليها يفتح الطلب.
> 3. بحساب dana (التنمية): زيارة مبادرة تظهر، وزيارات طلبات المبيعات لا تظهر.
> 4. بحساب arwa (خدمة العملاء): زيارة طلب محال لعميل فرد تظهر، وزيارة طلب لمنشأة لا تظهر.
> 5. بحساب fahad: إعادة جدولة الزيارة من صفحتها، فيتغير موعدها في «التقويم المشترك» عند القسم المحيل.
> 6. بحساب hind (التسويق): زيارات التشغيل لا تظهر.

### 3.13 N13 — Sales' shared calendar

**What the note asks.** A shared calendar of Sales with Marketing, Operations and Procurement.

This line is Sales' calendar, decided in DECISIONS §40 and built by the portal's EP7. It is not planned here. §12 carries it, with a recommendation, to the portal plan and the Sales plan; its one question to the reviewer is Q47.

## 4. Conflicts with SPECS and DECISIONS, and a recommendation for each

| # | The note | What it meets | Recommendation |
|---|---|---|---|
| C1 | N1: one table, reviewed | **DECISIONS §28** (slice O1): the older pages `/incoming`, `/ops/sustainability` and `/incoming/cs` "keep working for the desk; they move in O2". Only the Sustainability page moved; the desk still has two entries that repeat the intake, and `docs/STAGING_TESTING.md` walks one of them | Finish what §28 said: the two entries leave the desk's menu, their links open the intake on that source, and the staging walk is corrected in the same slice (Q2) |
| C2 | N1: «خدمة العملاء (للأفراد)» | **OPS §2.1** lists «طلبات الجمع» among what Customer Service sends. **CS §6.2** puts the individual's collection request in the app. **DECISIONS §36**: the app exists; a pickup made in it goes to Operations, through `/api/portal`. **DECISIONS §27 Q4**: the app's part of Customer Service waits. `docs/APP_PLAN.md` is a draft, deferred by the owner until the system is approved | Today the table shows transfers, and this plan says so on the card. The app's requests enter the same table as a fifth source, by the app's own slices. Nothing is built ahead of them and no request is retyped by hand (Q5) |
| C3 | N2: «مساحة التعاون» | **DECISIONS §40**: the label «النقاشات (مساحة التعاون)», a basic section for every role (EP1), and general threads (EP8). **SAL §10.3** defines the discussions. `docs/OPS_PLAN.md` intended them on Operations records; no Operations page has the panel | This plan adds only the door from an Operations record (S2). The label and the general thread stay with EP1 and EP8; nothing is built twice |
| C4 | N2: a discussion on an incoming request | **DECISIONS §28 Q1**: the request is the source's record and Operations keeps no second one. A thread tied to Operations' own file would make a second list for one request | Tie the thread to the source record; a Customer Service transfer keeps its own question and answer (Q7) |
| C5 | N3: «مهامي اليوم» | **OPS §7** gives the field employee «عرض المهام المسندة إليه». **DECISIONS §40** makes «مهامي» the one place for a person's tasks; the portal plan keeps `/ops/field` in the Operations group. A manager then has two entries with nearly one name, the second empty | Keep the field employee's page. Give the desk the team's day there, which is what a manager follows (Q9), and settle the name (Q10). A manager's own tasks stay in «مهامي» |
| C6 | N4: the number of visits, the contract type, the materials | **SAL §5** puts these fields on the Sales request, type by type; §5.1 has no visit count for a container sale. **DECISIONS §42** adds it (R4) and shows it in Operations (R5): Operations does not change the count, Sales does not change a visit's date; Q29 of the Sales plan is provisional. **DECISIONS §28 Q13** and the Sales plan's Q31: Sales enters a periodic contract's dates | One port change, in Sales' folder, inside R4 (Q15). Operations displays and never types. Q12 here and Q29 there get one answer |
| C7 | N5: targets for Operations | **The OPS chapter has no KPI section.** **DECISIONS §28 Q15**: performance per employee and team is counts and times, "no score, ranking or target". **DECISIONS §34 a**: one target store, fed by the owning modules; Operations is not among its sources. The template writes a target percentage at the head of each block | Department measures for Operations in the one store, with targets created by Governance as for every department. §28 Q15 stays as it is for employees and teams. No value is shipped, and the template's percentages are not copied (Q20, Q22) |
| C8 | N5: «الإيراد» of scrap and of cardboard and paper, by area | **Golden rule 5**, **FIN §7**, **SAL §8.3**: revenue is Finance's and read-only elsewhere. **DECISIONS §42**: every revenue figure reads Finance's one revenue function. It splits by service type, not by area or material; invoices carry no region. **DECISIONS §30 Q8**: scrap goes both ways, and a scrap bought from a customer is a payment, not revenue | A read built by Finance, in Finance's folder, returning totals only, for the scrap the cooperative sold and for the material sales. Until it exists the cell shows «—». Nothing is typed (Q25, Q26) |
| C9 | N5: «الأخطاء التشغيلية» | **DECISIONS §35 Q8** defines them for Business Development's alert, provisionally; no record of that name exists | One definition for both. If the reviewer counts something else today, the definition changes in §35 too, not beside it (Q24) |
| C10 | N5: «رضاء العملاء» | **CS §6.4–§6.5** and **DECISIONS §27 Q7**: the customer's rating is recorded by Customer Service on a conversation; the level that counts as satisfied is provisional. The template counts «مراجعات», negative ones and repeated negative ones: the system has no record named a review, and its only repeated thing is Customer Service's «شكوى متكررة». The app's rating is in the app plan (A5) | Customer Service stays the owner; Operations reads. No rating store in Operations, and no rule for a repeated review is invented: the two repeated figures show «—» until the reviewer says what they count (Q23) |
| C11 | N5: the template's eight areas | **DECISIONS §28 Q5**: one list of the thirteen administrative regions, shared; cities empty until the owner gives them. **DECISIONS §3**: branches and operating sites are open. The template's columns are not that list: «الأحساء», «الخبر» and «الدمام» lie inside one administrative region, two columns name two cities together, «الجنوب» names a direction, and the northern regions have no column | The owner, 2026-12-16: the monthly report uses the eight areas written in the template, as they are, provisionally (Q27). They are a setting of this report only; the one list of the thirteen regions stays for every other screen. Which regions and cities fall under each area is the owner's value, empty until given (Q48) |
| C12 | N5: the block «التطبيق» | **DECISIONS §36**: the app exists; the integration plan is deferred. The platform's rule for integrations: manual entry first, the integration fills the same fields later | The owner approved Q30 (b): the Operations manager types the block's three counts each month, marked as typed, until A3 computes them. The two rates are computed from them |
| C13 | N6: export to PDF | **OPS §6**: «التصدير بصيغتي Excel وPDF». **DECISIONS §1 item 11**: the platform has no PDF renderer. **DECISIONS §42** (Q19 of the Sales plan): print through the browser until the owner schedules the renderer | Excel and the printable page «PDF (طباعة)», as every report today. The renderer is not scheduled by this plan |
| C14 | N6: who exports | **DECISIONS §28 Q15**: reports are for the Operations manager and the executive. The Operations employee reads the page and holds no export right | Keep the right as it is (Q35) |
| C15 | N7: the visits in the operational calendar | **OPS §8** lists «صفحة الزيارات والمهام الميدانية» (item 6) and «تقويم تشغيلي موحد» (item 7) as two outputs. **OPS §3**: the calendar shows «جميع المهام والزيارات والتسليمات والاستلامات». **DECISIONS §40**: «مهامي» is the one place for a person's tasks | Both outputs stay, as two views of one page under one entry; no route goes. Tasks stay in «مهامي» and «التقويم»; the operational calendar shows the visits, deliveries and pickups among them (Q37) |
| C16 | N8: following scrap to the money | **SAL §5.6**: «متابعة حالة الشراء والتحويل المالي حتى إغلاق العملية», and the tasks of «ثانياً». **DECISIONS §30 Q8**: only Finance types the amount; Sales keeps a read copy. **DECISIONS §28 Q2**: the agreed price is Sales'. **Golden rule 5** | Operations shows the state of the money, never an amount. The tasks stay Sales' records, shown and raised in Operations through Sales' service (Q38) |
| C17 | N9: selling paper | **The specs are silent.** **SAL §5** has seven services, none a sale of the cooperative's own materials; **SAL §7.1** prices materials per ton; **FIN §7** invoices orders. **DECISIONS §28 Q8**: the one weights store holds receipts. **Golden rule 11**: ask | Ask (Q39, Q40). Recommendation (a): a Sales service type «بيع مواد» with an Operations stage on the same record; the outgoing weight on the sale record, not in the store |
| C18 | N10: vehicles and availability | **OPS §8 item 5**: «صفحة إدارة السيارات وتوفرها ومواقعها», one page. **OPS §2.3 «رابعاً»**: the search covers containers and vehicles | One entry with two tabs; the container half of the search stays (Q42) |
| C19 | N11: photo fields and container photos | **OPS §2.3**: «صور الحاوية وملاحظات الحالة» and «توثيق التسليم بالصور». **OPS §2.4**: «صور قبل وبعد التنفيذ عند الحاجة». **DECISIONS §28 Q17**: what finishing a visit requires, provisional. **Golden rule 10**: lists come from settings | Photo fields per visit type from a setting the owner fills; nothing becomes required on an empty setting beyond §28 Q17; a container's photo is kept on its movement (Q43, Q44) |
| C20 | N12: a shared calendar for Operations | **MKT §9**: Marketing, Sales and «التنمية». **DECISIONS §25**: the shared events. **DECISIONS §40** (Q23, Q24): rules by the linked record, all three starting from Sales; owner's values, provisional. **OPS §2.4**: «إظهار الزيارة في التقويم التشغيلي»; the source is told the result | A fourth rule in `calendar.sharedRules`, from Operations' visits to the source departments, built with EP7. Operations does not join the MKT §9 list (Q45, Q46) |
| C21 | N13: Sales' shared calendar | **DECISIONS §40 Q23** already gives Sales these three partners, by the linked record | No change here. §12 carries it to the portal plan and the Sales plan (Q47) |

## 5. Questions, recommendations and the answers

Each question has a recommendation the build would follow if the owner writes only "approved". "Who" says whose words settle it: the owner, or the reviewer through the owner.

**The owner's answers, 2026-12-16:**

- Every question whose «Who» includes the owner: the recommendation is approved, Q9, Q20, Q26 and Q30 among them. Every value stays empty until the owner gives it.
- **Q27:** the regions are the list written in the template, as it is — «مؤقت حتى اعتماد المالك».
- **Q16:** settled. The images do not attach; the owner described both in writing and said the description is the template itself and final. §3.5 is matched to it (§0.1). It settles Q19, rewords Q17, Q21, Q23–Q25, Q28 and Q29, and raises three new questions: Q48 (the make-up of the areas), Q49 and Q50 (the reviewer's).
- The reviewer's questions are not answered yet. Twenty-nine go to the reviewer in one message, numbered 1–29; the table after the questions maps the message's numbers to the plan's.
- **The second group, answered by the owner on 2026-12-16:** Q45 and the owner's parts of Q43 and Q44 are approved on the recommendations. Q40 waits for the reviewer's answer about selling paper (Q39), and its recommendation stays provisional. The rest of Q36–Q47 are the reviewer's.
- **Q48:** the owner, 2026-12-16, sent it on to the reviewer as question 29 of the message, in the owner's own words: which cities fall under each of the eight areas, «الجنوب» in particular. The value stays empty until the reviewer answers and the owner approves the list. The setting itself, (a) of its recommendation, is not answered yet.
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
| Q16 | N5: the template itself — the image did not arrive | (a) the owner sends it again and §3.5 is checked against it before the slice starts; (b) the reviewer confirms the structure of §0 in words | **(a)** | owner, reviewer | **Settled** (owner, 2026-12-16): the images do not attach. The owner described both in writing and said the description is the template itself and final; §3.5 is matched to it (§0.1). Not sent to the reviewer |
| Q17 | N5: the title «التقرير الشهري لقسم إدارة المشاريع», and «المسؤول» in its head | (a) «قسم إدارة المشاريع» is Operations, under an older name, and «المسؤول» is the Operations manager; (b) a unit inside Operations; (c) another department | **(a)**: the page is named «التقرير الشهري» and reads «المسؤول» from the org chart | reviewer | Waiting for the reviewer |
| Q18 | N5: where the table lives | (a) a page in Operations, computed from the records; (b) it stays in Excel and the system only exports; (c) inside Governance's performance dashboard | **(a)**; Governance's dashboard reads the same measures | owner | **Approved** (owner): (a) |
| Q19 | N5: «الورق» beside the sources | (a) sources as rows and materials as columns, so paper is a column; (b) paper is a stream of its own, counted apart — then what marks a receipt as that stream; (c) as the template has it | **(a)** | reviewer | **Settled by the template:** it has no table of weights by source. Paper appears once, in the row «الكرتون والورق» of «مبيعات السكراب والورق», so no kilogram is counted twice. Not sent to the reviewer; what the note calls «الأوزان المحصلة من الأقسام» is asked in Q50 |
| Q20 | N5: targets for Operations | (a) Operations' department measures in the one target store; DECISIONS §28 Q15 stays for employees and teams; (b) no targets: actuals only; (c) targets typed in the Operations page | **(a)**; (c) is a second target store, against DECISIONS §34 a | owner | **Approved** (owner): (a); no target value is shipped |
| Q21 | N5: what «الطلبات المنفذة في الوقت» counts, and the percentage at each block's head | (a) the first visit scheduled within the rule's business days of the referral; (b) the visit done on its scheduled day; (c) both together, as the one figure the template has: scheduled within the rule and done on its day. And whether a contract with repeated visits counts once or visit by visit | **(c)**, the request counted once, by its first visit; opening the figure shows which of the two a late request missed. The percentage at a block's head is read as the target of «نسبة الالتزام بالوقت» | reviewer | Waiting for the reviewer |
| Q22 | N5: the values — each measure's target, the scheduling rule's days per source, the grace after a visit's day | (a) the owner gives them before the slice; (b) shipped empty and entered later in «المستهدفات» and «إعدادات التشغيل والفرق» | **(b)**: an empty target shows «—», and nothing is late on an empty rule | owner | **Approved** (owner): (b) — shipped empty. The percentages written in the template are figures of the template and are not copied |
| Q23 | N5: «رضاء العملاء» — what a «مراجعة» is, when it is «سلبية», when it is «مكررة» | (a) Customer Service's rating of the conversations transferred to Operations; (b) Customer Service's overall measure; (c) a rating asked after an Operations visit, recorded by Customer Service or sent by the app (A5) | **(a)** now, and (c) through the app when A5 ships. A negative review is read as a rating below Customer Service's satisfied level. A repeated one has no rule in the system: «—» until the reviewer gives it | reviewer, owner | **Approved** (owner): (a) now, and (c) through the app with A5. The reviewer still says where the reviews come from today, what makes one negative, and what makes one repeated |
| Q24 | N5: «عدد الأخطاء التشغيلية» and «معدل الأخطاء», in each block | (a) the definition of DECISIONS §35 Q8, counted on the block's requests; (b) a record the manager enters, with a type from a list the owner gives; (c) (a) and the corrected weights. And whether the rate is the errors over «إجمالي الطلبات» | **(a)**, one definition; the rate over the block's «إجمالي الطلبات». The reviewer says what is counted today | reviewer, owner | **Approved** (owner): (a), one definition. The reviewer still says what is counted today and how the rate is computed; a different answer goes back to the owner |
| Q25 | N5: what the rows «السكراب» and «الكرتون والورق» count | (a) what the cooperative sold, with the weight that actually left; (b) the same, with the invoiced weight; (c) the row «السكراب» also holds the scrap the cooperative bought. And: the unit, the materials of each row, and whether a sale's area is the site the material left from or the buyer's | **(a)**: scrap requests of the direction «بيع للعميل — يدفع العميل», with the weight Operations recorded. For cardboard and paper, the invoiced weight and the buyer's area until «بيع مواد» records the load and the site it left from (§3.9). Kilograms, as stored | reviewer | Waiting for the reviewer |
| Q26 | N5: revenue by region and by material | (a) a new read in Finance, the region taken from the invoice's source request; «—» until it exists; (b) no revenue in the table, a link to Finance's report | **(a)** | owner | **Approved** (owner): (a). With the template read: totals for its two rows, grouped under its eight areas |
| Q27 | N5: the regions | (a) the thirteen administrative regions, as today; (b) operating areas of Operations' own, a setting the owner fills, each mapped to regions; (c) cities | The owner sends the template's list first. **(a)** if it is the same list; **(b)**, empty until filled, if it is not | owner | **Answered** (owner): the areas written in the template, as they are — «مؤقت حتى اعتماد المالك». In the template's order: «الأحساء», «المدينة وينبع», «القصيم», «مكة وجدة», «الرياض», «الخبر», «الدمام», «الجنوب». They are a setting of the monthly report only. What falls under each is Q48 |
| Q28 | N5: the column «موقع الشاهد» | (a) the evidence of the row's figures: the link to its records, automatic, with a typed reference beside it as in Sales' report (Q9 of the Sales plan, provisional); (b) a site on the ground; (c) a file attached to the row | **(a)**, the reading DECISIONS §42 took for the same column of Sales' report. The notes are settled by the template: one «ملاحظات» under each of two sections, kept as versions | reviewer | Waiting for the reviewer |
| Q29 | N5: where the monthly figures of the block «التطبيق» come from today | (a) the app's own panel; (b) a report the app's team sends; (c) counted by hand | A fact, not a choice: the reviewer says which | reviewer | Waiting for the reviewer |
| Q30 | N5: the app's figures until the app is linked | (a) the column shows «بانتظار ربط التطبيق» and nothing is typed; (b) typed each month by the Operations manager, with its source and time, marked as typed, replaced by the computed figure when A3 ships; (c) as (b), typed by Customer Service | **(b)** | owner | **Approved** (owner): (b). With the template read: the typed figures are the block's three counts — «إجمالي الطلبات», «الطلبات المنفذة في الوقت», «عدد الأخطاء التشغيلية» — and the two rates are computed |
| Q31 | N6: which export was reviewed, and what was wrong | (a) none: the page has no export and one is wanted; (b) «تقرير الأوزان والمواد المستلمة» under «التقارير التشغيلية»; (c) Sustainability's export of the same name | The plan fixes (a) and (b). The reviewer names what was wrong: the unit, a total, a column, missing rows | reviewer | Waiting for the reviewer |
| Q32 | N6: the file's layout | (a) a row for each receipt, a column for each material, a totals line; (b) a row for each material of each receipt; (c) both, as two sheets | **(a)** | reviewer | Waiting for the reviewer |
| Q33 | N6: the unit | (a) kilograms only; (b) kilograms, and tons in the totals; (c) tons | **(a)**, as stored. The template's «(كيلو / طن)» belongs to its sales rows and is asked in Q25 | reviewer | Waiting for the reviewer |
| Q34 | N6: corrected rows in the file | (a) only when the box is on, marked, out of every total; (b) never; (c) always, on a second sheet | **(a)** | owner | **Approved** (owner): (a) |
| Q35 | N6: who exports | (a) the Operations manager and the executive, as the reports today; (b) the Operations employee too; (c) Sustainability's readers too | **(a)**; Sustainability keeps its own export | owner | **Approved** (owner): (a) |
| Q36 | N7–N12: who «مشرف التشغيل» is | (a) the account `fahad`: «موظف التشغيل», job title «مشرف موقع»; (b) the Operations manager, under another name; (c) a seat of its own between the manager and the employee — a new role, whose rights the owner then names | **(a)**; the cards S7–S12 are written from that seat | reviewer | Waiting for the reviewer |
| Q37 | N7: what "merge" means | (a) one entry «التقويم التشغيلي» with two views, «التقويم» and «القائمة», sharing their filters; (b) the list leaves and only the calendar stays; (c) the list's filters and boxes added to the calendar, one view only | **(a)**; (b) loses the list the desk works from, and OPS §8 names both pages | reviewer | Waiting for the reviewer |
| Q38 | N8: what is missing in following scrap | (a) where the money stands, on the Operations scrap page; (b) the SAL §5.6 follow-up tasks on the Operations request page; (c) both | **(c)**; the reviewer names anything else: a step, a document, a notice | reviewer | Waiting for the reviewer |
| Q39 | N9: how paper is sold today | Who sells (Sales or Operations); to whom; from where the paper leaves (a store, a site, the containers); who loads and weighs it, with what document; how often; how the buyer pays | A fact, not a choice: the reviewer describes it | reviewer | Waiting for the reviewer |
| Q40 | N9: where a paper sale lives | (a) a Sales request of a new type «بيع مواد», paper first, with an Operations stage on the same record and Finance's invoice from it; (b) a record of Operations' own; (c) as today: a Sales quote and order, invoiced by Finance, with no Operations step | **(a)**; (b) puts a sale and its price outside Sales; **(c)** if Q39 says Operations takes no part | owner, after Q39 | Waiting for the reviewer's Q39 (owner, 2026-12-16); the recommendation stays provisional until then |
| Q41 | N9: «في جميع موظفين التشغيل» | (a) one responsible Operations employee per sale, set by the manager; the manager follows every sale on the page and each employee on the dashboard; (b) every Operations employee sees every sale; (c) one fixed employee for every paper sale | **(a)** | reviewer | Waiting for the reviewer |
| Q42 | N10: what «دمج السيارات + المنطقة» means | (a) one entry with two tabs, «سجل السيارات» and «التوفر حسب المنطقة», the region carried between them; (b) the vehicles list grouped by region, the availability entry kept apart; (c) another meaning the reviewer names | **(a)**; OPS §8 item 5 names one page | reviewer | Waiting for the reviewer |
| Q43 | N11: the photo fields of a visit | For each visit type («جمع», «معاينة», «استلام», «تسليم»): the things to photograph, and which of them a visit cannot finish without | A setting per visit type, shipped with today's two fields, both optional. The reviewer names the fields; the owner says which are required. Nothing new is required on an empty setting (§28 Q17 stands) | reviewer (the fields), owner (what is required) | **Approved** (owner, 2026-12-16), the owner's part: the setting per visit type, shipped with today's two fields, both optional. Which fields are required is the owner's value, empty until given. The reviewer still names the fields |
| Q44 | N11: «صور للحاويات جميعها» | (a) a photo of each container on each of its movements: delivery, recovery, transfer, maintenance; (b) one photo of each container, kept on its record; (c) both, with «إضافة صور» on the container page and the filter «بلا صورة» | **(c)**. The owner says whether the Operations employee may add photos (today only the manager edits a container), and whether a photo is required on delivery | reviewer, owner | **Approved** (owner, 2026-12-16), the owner's part: (c), with «إضافة صور» for the desk — the Operations employee adds photos and edits nothing else on a container — and a photo on delivery optional until the owner sets it. The reviewer's part is still asked |
| Q45 | N12: Operations' shared calendar | (a) a fourth rule in `calendar.sharedRules`: a visit on a source's request shown read-only to that source department's members, and the shared events linked to a request routed to Operations shown to Operations; (b) Operations joins the MKT §9 list (`marketing.sharedCalendarDepartments`); (c) nothing new: a visit stays in «التقويم» for the one follower | **(a)**, built with EP7, provisional like §40's three rules; (b) shows Operations every marketing occasion and shares no visit | owner | **Approved** (owner, 2026-12-16): (a), provisional like §40's three rules |
| Q46 | N12: Customer Service «للأفراد» | (a) only the requests of individual customers, by the customer's kind (Q3); (b) every Customer Service transfer to Operations | **(a)**, as the note says | reviewer | Waiting for the reviewer |
| Q47 | N13: Sales' shared calendar | (a) as DECISIONS §40: Sales + Procurement + Marketing, Sales + Procurement, Sales + Operations, each by the linked record; (b) one calendar in which the four departments see each other's events | **(a)**; the reviewer says what is missing from it. Carried to the other plans (§12) | reviewer | Waiting for the reviewer |
| Q48 | N5: what falls under each of the eight areas | (a) a setting: for each area, the regions and cities under it; a sale under none shows in a column of its own and counts in «المجموع»; (b) each record is given its area by hand when it is created; (c) the areas replace the thirteen regions on every screen | **(a)**, shipped with the eight names and nothing under them: the cities under each come from the reviewer's answer, approved by the owner, and the cities list with them (DECISIONS §28 Q5). (c) would undo the one list of regions | reviewer (the cities), owner (the value and the setting) | **Sent to the reviewer** (owner, 2026-12-16), as question 29 of the message: which cities fall under each area, «الجنوب» in particular. Waiting for the reviewer; the owner then approves the list. (a) itself is not answered yet |
| Q49 | N5: what each of the three blocks counts, and Customer Service's transfers | (a) «المبيعات»: every Sales request routed to Operations, scrap among them; «التنمية»: initiatives and free destruction requests; the transfers stay outside the report, as in the template; (b) as (a), with a fourth block for the transfers; (c) the transfers are counted with «التطبيق» | **(a)**, the template as it is | reviewer | Waiting for the reviewer |
| Q50 | N5: «الأوزان المحصلة من الأقسام» — the template has no table for them | (a) the daily report over the month, with a subtotal for each source (S6), is enough; (b) a fourth section in the monthly report, weights collected by source; (c) not needed | **(a)**: one place for collected weights, and the monthly report stays the template | reviewer | Waiting for the reviewer |

**The reviewer's message of 2026-12-16, rewritten once the template was read.** Twenty-nine questions, numbered 1–29 in the message: 1–18 about the first group, in the template's order where they touch it, 19–28 about the second, and 29, which the owner added afterwards in the owner's own words, about the eight areas. Q16 and Q19 are settled and left out; Q40 and Q45 are the owner's; Q43, Q44 and Q48 go to the reviewer for their reviewer part only. The message itself is not kept in this file: the owner sends it.

| In the message | In this plan | In the message | In this plan | In the message | In this plan | In the message | In this plan |
|---|---|---|---|---|---|---|---|
| 1 | Q1 | 8 | Q23 | 15 | Q50 | 22 | Q39 |
| 2 | Q6 | 9 | Q49 | 16 | Q31 | 23 | Q41 |
| 3 | Q10 | 10 | Q21 | 17 | Q32 | 24 | Q42 |
| 4 | Q12 | 11 | Q24 | 18 | Q33 | 25 | Q43 |
| 5 | Q13 | 12 | Q29 | 19 | Q36 | 26 | Q44 |
| 6 | Q14 | 13 | Q25 | 20 | Q37 | 27 | Q46 |
| 7 | Q17 | 14 | Q28 | 21 | Q38 | 28 | Q47 |
| 29 | Q48 | | | | | | |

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
| «التقرير الشهري» | The Operations manager and the executive, by the report right they hold today | A new read under `ops.reports:view` |
| «ملاحظات» under a section of the monthly report, and the typed reference beside «موقع الشاهد» (Q28) | Written by the Operations manager; read by whoever reads the page | Append-only, as versions |
| The targets of Operations' measures | Created by Governance; changed by the Operations manager for the department, with a reason; read by the executive | The one target store — the rule that exists for every department |
| «الإيراد» in the monthly report | Read from Finance; totals only, no invoice and no customer | Finance's read function |
| «رضاء العملاء» in the monthly report | Read from Customer Service; counts and rates only, no conversation text and no customer | Customer Service's read function |
| The three typed counts of the block «التطبيق» (Q30 (b), approved) | Typed by the Operations manager; read with the page | Append-only, with source, time and author |
| The areas of the monthly report, and what falls under each (Q27, Q48) | Edited by the Operations manager in «إعدادات التشغيل والفرق», with the owner's values; read with the page | The settings service, as Operations' other lists |
| Exporting the daily report | The Operations manager and the executive (Q35) | `POST /export`, by `ops.reports:export` and `exports:create`, audited |
| The merged «التقويم التشغيلي» (Q37) | The calendar view: every Operations member, a field employee scoped to own and own teams' visits as today. The list view: the desk and the executive, as today | `GET /ops/visits`: the scope is the server's, whatever the view asks |
| «السيارات والتوفر حسب المنطقة» (Q42) | The desk and the executive, as the two entries today. A field employee is refused | The vehicles and availability routes — unchanged |
| The money state of a scrap request on Operations' pages | Read by the desk and the executive. No amount but Sales' agreed price, read-only | Sales' port to Operations returns the state, never an amount |
| The SAL §5.6 follow-up tasks from an Operations page | Raised by the desk; marked done by the assignee or a manager; the transfer state set only by the roles of `sales.scrapTransferRoles` — the rights of today | Sales' scrap-task service, called by Operations' route; the check stays in Sales |
| A paper sale, if Q40 is (a) | Created and priced by Sales. Its Operations stage — loading, the outgoing weight, the delivery note — by the responsible Operations employee and the desk. Invoiced by Finance | Sales' service for the record; Operations' stage through Sales' port, as for the other services |
| A visit's photo fields (Q43) | Added by the visit's assignees and the desk, while the visit is open. The list of fields and what is required: the Operations manager, in «إعدادات التشغيل والفرق», with the owner's values | The visits service: a required field is checked at finishing |
| A container's photo on a movement (Q44) | Whoever makes the movement: the desk, or the visit's assignees on a delivery or recovery | The containers service, per container |
| «إضافة صور» on the container page (Q44) | The desk: the Operations manager, and the Operations employee for adding photos only (the owner, 2026-12-16) | `PATCH /ops/containers/:id` with `addPhotoIds`: the new right is checked on the server, not only hidden; every other field stays the manager's |
| Operations' visits in «التقويم المشترك» (Q45, Q46) | Read-only for the members of the request's source department; Customer Service only for individuals' requests. Moved or cancelled in Operations only | The rule of `calendar.sharedRules` (EP7) and Operations' read function |

## 7. History and data

- **Nothing is deleted.** No collection loses a field or a row. The routes `/incoming` and `/incoming/cs` keep answering: notifications and the audit log link to them, and other receiving departments use the second.
- **The request stays the source's record.** The number of visits, the contract type and the materials are read through Sales' port when the page opens; Operations stores no copy of them.
- **New facts are written on new rows only:** the on-time facts of a request (scheduled within the rule, done on its day); who a visit was moved from and to, and why. Older rows show «—»; nothing is back-filled.
- **The weights store is untouched.** Receipts stay append-only and are corrected by a new row with a reason, as today. The fixes of §3.6 change how totals are read, not what is stored.
- **Append-only stays append-only:** a note under a section of the monthly report, the typed reference beside «موقع الشاهد» and the typed counts of the block «التطبيق» are versions with author and time; target versions, stage logs and the visit log are as they are.
- **One thread per matter.** A discussion opened from Operations is stored in the same store, with the same `DSC-…` numbers, on the source record.
- **Audit and notices.** Each new write is audited: moving a visit, a note, a typed figure. The export is audited by the builder already. Moving a visit tells the employee it left and the one it reached.
- **No value is shipped**, with one exception the owner gave: the names of the eight areas of the monthly report, provisional (Q27). No target, no percentage of the template, no region or city under an area, no threshold, no list of contract types or materials. An empty target shows «—»; nothing is late or flagged on an empty rule.
- **The department smoke tests** (`apps/api/src/departments.smoke.test.ts`, `apps/web/src/test/departments.test.ts`) keep every route. Where an entry leaves the menu, its row changes from a navigation entry to a route, in the same slice.
- **The second group (§3.7–§3.12) adds no copy either.**
  - The merged calendar and the merged vehicles page read the same records through the same routes. `/ops/visits`, `/ops/vehicles` and `/ops/availability` keep answering and open their view or tab.
  - The money state and the scrap tasks stay on the Sales record; Operations reads them through Sales' port and writes a task through Sales' service.
  - A paper sale, if Q40 is (a), is one Sales record. Its outgoing weight is a fact of that record, never a row of the weights store, which keeps receipts only (DECISIONS §28 Q8).
  - «التقويم المشترك» reads Operations' visits when it opens; it stores nothing of them.
- **Photos are added, never replaced or deleted.** A visit's photo is stored under its field's key; older visits keep their two fields and show as they are. A container's photo is stored on that container's movement, which is append-only; the finding of §3.11 is fixed for new movements, and older rows are not rewritten.
- **No list is shipped by the second group.** The photo fields per visit type and what is required stay empty beyond today's two optional fields until the owner gives them. The shared-calendar rule is a value of `calendar.sharedRules`, provisional like §40's three.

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
| **FIN-a — revenue for the monthly report** | `erp-1-finance` · `finance-revenue-by-region` | A read function for a period: revenue and invoiced weight, totals only, for the scrap the cooperative sold and for the material sales, each by the region and city of the invoice's source record. The page groups them under the eight areas | `modules/finance/` reads, on the one revenue function of DECISIONS §42 | — | Q25. The regions and cities under each area (Q48) are a value of Operations' setting and may come later |
| **CS-b — «رضاء العملاء» for Operations** | `erp-1-cs` · `cs-ops-facts` | A read of the section's figures, counts and rates only, for the ratings Q23 names | `modules/cs/reads.ts` | — | Q23 |
| **OR6 — the monthly report** | `erp-1-ops` · `ops-or6` | S5: the page with the template's head and three sections; Operations' measures and the on-time facts; the three blocks, with the typed counts of «التطبيق»; the two sales rows under the eight areas; «موقع الشاهد»; the notes; the export | `modules/ops/`: the measures, a monthly read, the areas setting, an append-only collection for the notes, the typed counts and the typed references | The router, the `ar` locale, `packages/shared/src/settings.ts` (the areas setting), the smoke tests' row for the new page | GOV-a, FIN-a, CS-b; Q17, Q21, Q23–Q25, Q28, Q29, Q49, Q50. Q48 is a value and may come later |
| **OR8 — one calendar, one vehicles page** | `erp-1-ops` · `ops-or8` | S7 and S10 without the menu: «التقويم» and «القائمة» as two views of one page with shared filters kept in the link; every visit of the period (the 200 cut); the two tabs «سجل السيارات» and «التوفر حسب المنطقة», the region carried between them | `pages/ops/CalendarPage.tsx`, `pages/ops/VisitsPages.tsx`, `pages/ops/VehiclesPages.tsx`; `modules/ops/visits.service.ts` for the period read | The router, the `ar` locale | Q37, Q42; the day by team comes from OR3 |
| **Sales — scrap for Operations** | `erp-1-sales` · `sales-scrap-ops` | The money state and the SAL §5.6 tasks in Sales' port to Operations; the task service callable from Operations' route, with today's checks kept in Sales | `modules/sales/opsPort.ts`, `modules/sales/requests.service.ts` | `packages/shared/src/schemas/salesRequests.ts` | Q38 |
| **OR9 — following scrap** | `erp-1-ops` · `ops-or9` | S8: the column «المتابعة المالية» and a place for every state; the tasks and «رفع مهمة» on the request page; «كجم» on the actual weight; the 100-request cut | `pages/ops/ScrapPage.tsx`, `pages/ops/JobPage.tsx`, `modules/ops/jobs.service.ts` | `packages/shared/src/schemas/ops.ts`, the `ar` locale | The Sales part on `main`; Q38 |
| **OR10 — photos** | `erp-1-ops` · `ops-or10` | S11: photo fields per visit type from a setting, required ones checked at finishing; thumbnails by field; the camera on the first empty field from «مهامي اليوم»; a photo per container on every movement; «إضافة صور» and the filter «بلا صورة»; the finding of §3.11 | `modules/ops/visits.service.ts`, `modules/ops/containers.service.ts`, `pages/ops/VisitsPages.tsx`, `pages/ops/VisitResources.tsx`, `pages/ops/ContainersPages.tsx`, `pages/ops/SettingsPage.tsx` | `packages/shared/src/settings.ts` (the new setting key), `packages/shared/src/schemas/ops.ts`, a thumbnail component in `src/shared/` if none exists, the `ar` locale | The reviewer's part of Q43 and Q44. The owner's parts are values of a setting and may come later |
| **SAL-c — «بيع مواد»**, only if Q40 is (a) | `erp-1-sales` · `sales-material-sale` | The Sales service type, paper first: buyer, material, price per ton from the price list; its workflow with an Operations stage; its port to Operations; its way to Finance's «جاهز للفوترة» | `modules/sales/workflows.ts`, `modules/sales/requests.service.ts`, `modules/sales/opsPort.ts` | `packages/shared/src/schemas/salesRequests.ts`. If Finance's invoice needs a source of its own, that line of `financeRevenue.ts` is Finance's, in `erp-1-finance` | Q39; Q40 (a) |
| **OR11 — the paper sale in Operations**, only if Q40 is (a) | `erp-1-ops` · `ops-or11` | S9's Operations side: the type in the intake, the responsible employee, the loading, the outgoing weight and the delivery note on the stage | `modules/ops/jobs.service.ts`, `modules/ops/sources.ts`, `pages/ops/JobPage.tsx` | `packages/shared/src/schemas/ops.ts` | SAL-c on `main`; Q41 |
| **CAL-ops — Operations in «التقويم المشترك»** | `erp-1-hr` · with EP7 (the rule); `erp-1-ops` · `ops-cal-shared` (the read) | S12: the fourth rule of `calendar.sharedRules`; the entry for Operations' members; Operations' visits read for the source departments, Customer Service's for individuals only | `modules/ops/visits.service.ts`: a read for the shared calendar, built from `visitCalendarItems` | `core/calendar/` (EP7's), the setting's value; `apps/web/src/lib/links.ts`, a shared file, for the route of a visit's link (the finding of §3.12) | EP7 on `main`; Q46 (Q45 is approved) |
| **OR7 — the menu** | `erp-1-ops` · `ops-or7` | The two older entries leave the desk's menu and their links open the intake; the name of Q10; the new entry; «الزيارات الميدانية» folded into «التقويم التشغيلي» (Q37); «السيارات» and «التوفر حسب المنطقة» as one entry (Q42) | — | `shared/layout/portalNav.ts`, the router, `docs/STAGING_TESTING.md`, the smoke tests' rows | EP1 on `main`; Q2, Q10, Q37, Q42 |

**Not in this plan, and linked from it:**

- **The app** — `docs/APP_PLAN.md`, slices A3 (pickups into the intake, the fifth source) and A5 (the customer's view and the rating), in `erp-1-cs`. Deferred by the owner until the system is approved. They touch Operations' source registry; that part is built in `erp-1-ops` when they start.
- **The Sales review plan** — DECISIONS §42: R8 (the menu entries that decision removes for every department, after EP1) and R13 (Governance's acknowledgment of a note or a task).
- **The portal** — `docs/EP_REDESIGN_PLAN.md`, slices EP1 (the menu and the label «النقاشات (مساحة التعاون)»), EP7 (the shared calendar rule for Sales and Operations) and EP8 (general threads), in `erp-1-hr`. The fourth rule of §3.12 is built with EP7 (Q45 (a), approved); §12 says what that plan would carry.

**What each slice still waits for, after the owner's answers of 2026-12-16.** The owner's word to start, for all of them, and:

- OR5 — the reviewer's Q31–Q33.
- OR1 — Q1. CS-a — nothing.
- OR2 — Q6. OR3 — Q10 for the name only.
- The port lines in Sales' folder — Q12–Q14. OR4 — R4 on `main`.
- GOV-a — nothing. FIN-a — Q25. CS-b — the reviewer's part of Q23.
- OR6 — Q17, Q21, Q23–Q25, Q28, Q29, Q49 and Q50. Q48 is a value, given after the reviewer's answer: until then, every sale shows in the column «غير محددة».
- OR7 — EP1 on `main`, and Q10; with the second group, Q37 and Q42 too.
- **The second group:**
  - OR8 — Q37, Q42; OR3 for the day by team.
  - The Sales part of scrap and OR9 — Q38.
  - OR10 — the reviewer's part of Q43 and Q44. The owner's parts are approved.
  - SAL-c and OR11 — Q39, then the owner's Q40, then Q41. Nothing of them is built if Q40 is (c).
  - CAL-ops — EP7 on `main`, and Q46. Q45 is approved.
  - Q36 holds no slice. If its answer is (c), a seat of its own, the new role is a question for the owner before any slice of the second group.

**Order.** OR5 first: it is inside Operations, it is the most concrete of the notes, and it waits for nothing but its answers. Then OR1 with CS-a, OR2 and OR3, in any order. R4 before OR4. GOV-a, FIN-a and CS-b before OR6. OR7 after EP1. **The second group:** OR8 after OR3; the Sales part before OR9; OR10 at any point after OR5. CAL-ops after EP7. SAL-c and OR11 last, and only if Q40 is (a).

## 9. Who owns what

| Part | Owner | Folder |
|---|---|---|
| The intake, the request page, the visits and the day, the weights report and its export resource, the monthly report and Operations' measures | Operations | `apps/api/src/modules/ops/`, `apps/web/src/pages/ops/`, `packages/shared/src/schemas/ops*.ts` |
| The Sales request, its fields, its lists and its port to Operations; the scrap request's weight | Sales | `apps/api/src/modules/sales/`, `packages/shared/src/schemas/sales*.ts` |
| The transfer, its facts, the customer's rating, the app's requests | Customer Service | `apps/api/src/modules/cs/` |
| Revenue, and any split of it | Finance | `apps/api/src/modules/finance/` |
| The targets and their versions | the one target store; Governance creates | `apps/api/src/core/targets/`, `apps/api/src/modules/governance/` |
| Initiatives and destruction requests, and a discussions panel on their pages | Sustainability | `apps/api/src/modules/sustainability/`, `apps/web/src/pages/sustainability/` |
| The customer file and the customer's kind | the shared CRM module (in Sales' folders) | `apps/api/src/modules/crm/` — read only by this plan |
| Discussions, the export builder, the menu config, the router, the `ar` locale, the smoke tests | shared | listed in every slice report with the reason |
| «مهامي», «النقاشات (مساحة التعاون)», the general thread, the shared calendar | the portal slices (`hr-ep1` → `hr-ep8`) | not touched here |
| The scrap request, its SAL §5.6 tasks and their transfer state; a paper sale, if Q40 is (a) | Sales; the amount and the payment are Finance's | `apps/api/src/modules/sales/`; Finance's ledger in `apps/api/src/modules/finance/` |
| The visits, their photo fields and photos; the containers and their movement photos; the vehicles and availability pages; the operational calendar; Operations' read for the shared calendar | Operations | `apps/api/src/modules/ops/`, `apps/web/src/pages/ops/` |
| `calendar.sharedRules` and «التقويم المشترك» | the platform calendar, built by EP7 | `apps/api/src/core/calendar/` — Operations adds a read, not a rule engine |

## 10. DECISIONS entry — DRAFT, not approved

> **Draft.** This text is not in `docs/DECISIONS.md` and decides nothing. The owner's questions were answered on 2026-12-16 (§5); the entry is written once the reviewer's have been answered, from the Answer column, and takes the next free number then. `main` ends at §42, the Sales review plan's approval. The app plan holds a draft of its own that is numbered at its own approval.

**(number not assigned — draft). Operations: the reviewer's notes of 2026-12-15 — plan approval**

[OPS §2.1, §2.4, §5, §6, §7, §8; SAL §5, §6.1, §10.3; SUS §10; CS §6.2, §6.7; FIN §7.] The reviewer's notes on the Operations department, written as the Operations manager, are planned in `docs/OPS_REVIEW_PLAN.md`: the notes verbatim in its §0, today's map in §2, each note marked exists / change / new / remove in §3, the conflicts in §4, the questions in §5. **Nothing is built by this section**; the slices follow §8.

What would be decided, each line standing only once its question is answered:

- **One intake table.** «الطلبات الواردة» is the one table for every source; the two older entries leave the desk's menu (Q2). Completes §28 «Screens» of slice O1. The table shows the customer's kind (Q3), and a transferred request carries the customer's phone and address through Customer Service's port (Q4; adds to §27).
- **Individuals' collection requests** reach the same table with the app integration, as a fifth source; nothing is retyped meanwhile (Q5; §36).
- **Discussions from Operations.** A thread opened on an incoming request is tied to the source record; a transfer keeps its question and answer; no comments thread (Q7, Q8). Adds to §40 «النقاشات (مساحة التعاون)».
- **«مهامي اليوم»** stays the field employee's page and shows the desk the team's day (Q9); the manager may move a visit that has not started (Q11). Adds to §28 on visits.
- **Sales' facts on a request** — the number of visits, the contract type, the named materials — stay on the Sales record and are shown read-only in Operations; the port changes once, in the Sales plan's R4 (Q12–Q15). Adds to §42 «Container sale to Operations».
- **«التقرير الشهري».** A page computed from the records (Q18), in the template's three sections: «رضاء العملاء» read from Customer Service (Q23); «تنفيذ الطلبات في الوقت» in the blocks «التطبيق», «التنمية» and «المبيعات» (Q49), with one on-time rule (Q21) and errors by one definition (Q24; §35 Q8); «مبيعات السكراب والورق» under eight areas, with revenue read from Finance (Q25, Q26), the evidence as a link (Q28) and notes as versions. Collected weights by source stay in the daily report (Q50).
- **Targets for Operations** live in the one target store as department measures; §28 Q15 stands for employees and teams (Q20). Adds to §34 a.
- **The daily report exports** through the shared export builder with the page's filters; one layout (Q32), kilograms (Q33), corrected rows marked and out of every total (Q34), the manager and the executive (Q35).

**«مؤقت حتى اعتماد المالك» — the owner's values, empty until given:** every target of Operations' measures; the scheduling rule's days per source and the grace after a visit's day (§28 Q10); the eight areas of the monthly report, which are the template's as they are (Q27), and the regions and cities under each (Q48); the price-list items the row «الكرتون والورق» covers; Sales' lists of contract types and materials (§20).

- **The second group (2026-12-16), «مشرف التشغيل».** [OPS §2.2, §2.3, §2.4, §3, §8; SAL §5.6, §7.1, §9; MKT §9; FIN §7.] Read from the seat of the sample account `fahad` (Q36).
  - **One operational calendar:** «الزيارات الميدانية» and «التقويم التشغيلي» are two views of one entry; every visit of the period is shown (Q37).
  - **Scrap followed to the money:** Operations shows the state of the money, never an amount; the SAL §5.6 tasks are shown and raised from Operations through Sales' service (Q38). Adds to §30 Q8.
  - **Paper sold:** as Q40 says — a Sales type «بيع مواد» with an Operations stage and one responsible Operations employee (Q41), or nothing new. The outgoing weight is not a receipt (§28 Q8).
  - **Vehicles and the region:** one entry with two tabs (Q42).
  - **Photos:** photo fields per visit type from a setting; a photo per container on each movement; photos are added, never replaced (Q43, Q44). Adds to §28 Q17.
  - **Operations' shared calendar:** a fourth rule of `calendar.sharedRules`, from Operations' visits to the source departments, Customer Service for individuals only (Q45, Q46). Adds to §40 «التقويم المشترك»; MKT §9's list (§25) is unchanged.
  - **Sales' shared calendar** stays as §40 decided (Q47).

**«مؤقت حتى اعتماد المالك» — the second group's values, empty until given:** the photo fields of each visit type and which are required to finish (Q43); whether a photo is required on a delivery (Q44); the departments of the fourth shared-calendar rule (Q45).

**Open after approval:** the regions and cities under each area (Q48); where a paper sale lives (Q40, after Q39); the app integration and where its figures come from until then (Q29, Q30; §36); the platform's PDF function (§1 item 11).

**Earlier entries that would carry a dated note pointing here:** §25 (the MKT §9 list stays as it is beside Operations' rule), §27 (what a transfer carries to the receiving department), §28 (the older incoming pages; Q15 beside the department measures; moving a visit; Q17's finishing rule beside the photo fields), §30 Q8 (the money state shown in Operations), §34 a (Operations as a source of the target store), §35 Q8 (only if Q24 changes the definition), §40 (the door to a discussion from an Operations record; the fourth rule of «التقويم المشترك»), §42 (the port lines added to R4; «موقع الشاهد» read the same way in Operations' table).

## 11. What the reviewer walks on staging

The link and the sample accounts are in `docs/STAGING_TESTING.md`; the owner hands each tester the password. Sample data only. A screen is walked after its slice has merged into `main` and staging has been updated. If another tester already used a sample record, a new one is made from the same screen.

| Screen | The checks | Slice | Accounts |
|---|---|---|---|
| S1 «الطلبات الواردة» | §3.1 | OR1, CS-a, OR7 | khalid, fahad, rashed, arwa |
| S2 «النقاشات» on an Operations request | §3.2 | OR2 | khalid, sultan, dana |
| S3 «مهامي اليوم» | §3.3 | OR3, OR7 | khalid, fahad, omar, yousef |
| S4 Sales' facts on the request | §3.4 | R4, OR4 | reem, khalid |
| S5 «التقرير الشهري» | §3.5 | OR6, GOV-a, FIN-a, CS-b | khalid, abdullah, ziad, shahad |
| S6 «التقرير اليومي لعمليات الاستلام والأوزان» | §3.6 | OR5 | khalid, fahad, abdullah |
| S7 «التقويم التشغيلي» and the visits in one entry | §3.7 | OR8, OR7 | fahad, rashed |
| S8 «خدمة بيع السكراب» and its follow-up | §3.8 | OR9 and its Sales part | fahad, rashed, abdulaziz, shahad |
| S9 «بيع الورق» — only if Q40 is (a) | §3.9 | SAL-c, OR11 | reem, khalid, omar, shahad |
| S10 «السيارات» and «التوفر حسب المنطقة» in one entry | §3.10 | OR8, OR7 | fahad, rashed |
| S11 Photo fields on a visit, and container photos | §3.11 | OR10 | omar, fahad, khalid |
| S12 «التقويم المشترك» for Operations | §3.12 | EP7, CAL-ops | fahad, sultan, dana, arwa, hind |

**What the reviewer can open today, before any slice,** to answer the questions: «الطلبات الواردة» for Q1; «النقاشات بين الأقسام» in the main menu for Q6; «التقويم التشغيلي» → «يومي» for what Q9 would put in «مهامي اليوم»; «التقارير التشغيلية» → «تقرير الأوزان والمواد المستلمة» for Q31.

For the second group, with the account `fahad`:

- «الزيارات الميدانية» and «التقويم التشغيلي» side by side, for Q37.
- «خدمة بيع السكراب», and «رفع مهمة» on a scrap request's page in «المبيعات», for Q38.
- «السيارات» and «التوفر حسب المنطقة», for Q42.
- «الصور والملاحظات والنتيجة» on a visit's page, for Q43.
- «مخزون الحاويات» and a container's page, for Q44.
- «التقويم» in the main menu, where a visit shows to its source's follower, for Q45 and Q46.

**Not verified in a browser.** This plan was written from the code; no screen was opened and neither image was seen: §3.5 is matched to the owner's written description of the template (§0.1), not to the file. The points marked "to verify in the slice" are: that every action of the two older pages exists on the Operations request page before their entries leave (§3.1); that the desk may open and read a thread on each source record in every state the intake shows (§3.2); where the discussions panel component sits (§8); whether the on-time facts can be derived for requests older than the slice (§3.5); that Finance's invoice lines give the weight sold of every material item (§3.5); whether the export builder can take its columns from the materials list as it is (§3.6); how the corrected weight reaches the scrap request (§3.6 finding 4). For the second group: whether the scrap list returns the requests at Finance and the closed ones (§3.8); that Sales' scrap-task service can be called from an Operations route with its checks kept in Sales (§3.8); whether the platform has a thumbnail component (§3.11); and who «مشرف التشغيل» is, which only the reviewer can say (Q36).

## 12. For other plans («لخطط أخرى»)

These lines belong to other plans. This branch does not edit them (the owner's instruction); each plan takes them up on its own branch when the owner says so.

### 12.1 N13 — Sales' shared calendar: «المبيعات (التسويق + التشغيل + المشتريات)»

**Today and decided.**

- **On `main`** (MKT §9; DECISIONS §25): Sales shares «التقويم المشترك» with Marketing and Sustainability. Its events are entered by hand.
- **Decided, not built** (DECISIONS §40; the portal's EP7, provisional): three rules start from Sales, by the record an event is linked to:
  - Sales + Procurement + Marketing;
  - Sales + Procurement;
  - Sales + Operations, for a signed contract whose services need Operations.
  Who sees the entry follows §40 Q24.
- **So the reviewer's line is what §40 already decided:** Sales' three partners are Marketing, Operations and Procurement.

**Recommendation.** No change to §40; EP7 builds it as decided. Two remarks for the plans that own it:

1. **With N12's rule** (Q45 (a)), Sales also sees Operations' visits on every Sales request routed to Operations, not only on a signed contract. §40's rule shares the events linked to a contract; N12's rule shares the visits. A visit is shown once.
2. **If the reviewer's answer to Q47 names something missing** (a Procurement delivery date, a Marketing occasion), it becomes a value of `calendar.sharedRules` in the portal plan, never a calendar of its own.

### 12.2 What each other plan would carry

| Plan | What it would carry | From |
|---|---|---|
| The portal — `docs/EP_REDESIGN_PLAN.md` on `origin/hr-ep-plan`, slice EP7 | The fourth rule of `calendar.sharedRules` (Q45 (a), approved by the owner on 2026-12-16): its departments, Customer Service for individuals only (Q46), the visit read-only and opening the source record, Operations' members in the entry by §40 Q24. N13 as §40 has it (Q47) | N12, N13 |
| Sales — `docs/SALES_REVIEW_PLAN.md` (DECISIONS §42) | The scrap lines of Sales' port to Operations: the money state and the SAL §5.6 tasks (`sales-scrap-ops`, Q38). The type «بيع مواد» if Q40 is (a) (SAL-c) | N8, N9 |
| The app — `docs/APP_PLAN.md` on `origin/cs-app-plan` (a draft) | A3's pickups count as individuals' requests: in the intake's customer kind (Q3) and in the shared-calendar rule (Q46) | N12 |
| Finance, in `erp-1-finance` | Only if a paper sale's invoice needs a source of its own beside «أمر بيع», «عقد», «سكراب», «إيراد مبادرة», «أخرى» | N9 |
