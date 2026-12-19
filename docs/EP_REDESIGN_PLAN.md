# Employee Portal [EP] — the basic menu for every department — redesign plan and open questions

Written 2026-12-15 on `hr-ep-plan` in the worktree `erp-1-hr` (the HR row of `docs/WORKTREES.md` owns the portal pages `apps/web/src/pages/{me,manager,requests,reports}/`). Sources: the owner's notes from the meeting of 2026-12-15 (§0, verbatim); the `# EP — البوابة الداخلية للموظفين` chapter of `docs/SPECS.md` (§3–§20) and the HR sections it touches (§3.3, §3.5, §3.7, §3.8, §3.10, §6); `CLAUDE.md`; `docs/WORKTREES.md`; `docs/DECISIONS.md` (§4, §5, §6, §8, §10–§13, §15–§19, §21, §22, §25, §29 Q13, §32 Q14, §34 Q9 and Q12, §35 Q19); and the code on `main` at `44580c1`: `apps/web/src/shared/layout/AppShell.tsx`, `router.tsx`, `pages/DashboardPage.tsx`, the `me/`, `manager/`, `tasks/`, `reports/`, `calendar/`, `news/` and `discussions/` pages and the API behind them.

**Status: approved by the owner on 2026-12-15.** The answers are in §5 (last column) and recorded as DECISIONS §40. Plan only: no product code is written on this branch. The build starts after the QA-fixes branch `infra-qa-fixes` (which may also edit `AppShell.tsx`) has merged into `main`, from a fresh `main` (§9). The owner's values (Q5, Q6, Q23) are «مؤقت حتى اعتماد المالك»; Q22 is «مؤقت حتى تأكيد المالك»; Q9 stays open.

Conventions: labels in «…» are the owner's or the spec's words and go into the `ar` locale unchanged. The status of each piece describes the code on `main`:
- **exists**: built, and stays as it is.
- **move**: built; only its place in the menu changes.
- **change**: built; its behaviour or its rule changes.
- **new**: not built yet.

Nothing here invents a limit, a list or a value. Where the notes are silent, the plan asks (§5).

Three rules run through the whole plan:
- **The menu changes; the records do not.** Every screen keeps reading the same records through the same API, and nothing is copied to make a section. The profile stays a view of the HR record (EP §20.1, DECISIONS §12).
- **The server stays the source of truth.** A section or a card is shown only to people the API already lets read it. Every new rule (circulars, news without approval, the shared-calendar audience, the report's requester) is enforced in the API and tested with one allowed and one forbidden role.
- **Nothing is deleted from history.** No collection loses a field or a row. Every old URL keeps working, either redirected to its new tab or left as a detail page, because notifications and the audit log link to them (§8).

## 0. The owner's notes (source, verbatim)

```text
القائمة المنسدلة على اليمين:
العنوان: الصفحة الرئيسية:
* داخلها (صورة الموظف - اسم الموظف - اليوم التاريخ)
* (المهام المسندة - مهامي - التقارير الشخصية - التقارير المطلوبة للإدارة العليا - الاشعارات - الاجتماعات)
* الجزء السفلي (الاخبار) يمكن نشر الاخبار فقط. التعاميم فقط من الإدارة العليا - لا حاجة للاعتمادات.
الملف الشخصي:
* كل تفاصيل الموارد البشرية الموجودة في جسر (وإذا كان فيه طلبات تحتاج تظهر لي حالة الطلب تظهر هنا فقط ارجع اتابع حالة الطلب ليس بشرط ان يظهر في الصفحة الرئيسية)، إضافة الاستقالة من ضمن الطلبات، إضافة الانذارات - العهدة
* المحافظة على سجل الحضور والانصراف.
* الاكتفاء في خانة الأداء والتدريب يوجد فيها التقييمات من الموارد البشرية غير قابلة للتعديل + الدورات المسندة من قبل المنشأة + الشهادات.
* الامان - الاعدادات ان وجد.
مهامي:
* المهام المسندة إلي - تقارير الانتداب
لوحة تحكم الفريق:
* طلبات الفريق - الفريق - تقارير (الانتداب)
التقويم:
* تحسين خط العنوان (خاص بالاجتماعات الداخلية لفريق المبيعات)
التقويم المشترك:
* قسم المبيعات مع (المشتريات + التسويق في حال كان الطلب التسويقي يحتاج الى مشتريات) أو (مشتريات فقط في حال كان مباشرة مرتبط بالمشتريات) (التشغيل في حال تم توقيع عقد مع خدمات معينة ومتطلب فيها دور التشغيل)
النقاشات (مساحة التعاون).
هذا الكلام لجميع الاقسام — الأشياء الأساسية.
```

## 1. Reading of the notes

- **Seven basic sections, the same for every department.** They sit at the top of the right-hand menu (the RTL start side): «الصفحة الرئيسية»، «الملف الشخصي»، «مهامي»، «لوحة تحكم الفريق»، «التقويم»، «التقويم المشترك»، «النقاشات (مساحة التعاون)».
- **The department groups stay below the seven, unchanged in content.** These are المبيعات، التسويق، الاستدامة، التشغيل، خدمة العملاء، المشتريات، التقنية، الشؤون القانونية، الحوكمة والرقابة، تطوير الأعمال، المالية، الموارد البشرية and إدارة النظام.
- **The menu gets shorter, and nothing is lost.** Today's 23 basic items (§2) fold into the seven. Several become tabs of «الملف الشخصي», «مهامي» or «لوحة تحكم الفريق».
- **«هذا الكلام لجميع الاقسام — الأشياء الأساسية».** The seven are not built per department. Work that belongs to one department stays in that department's group.

## 2. Today's map

The basic items are `items` in `AppShell.tsx` (lines 475–516) and the routes are in `router.tsx` (lines 209–255). "Shown when" is the menu rule today; the API enforces the same rule.

| # | Route | Label today | Shown when (AppShell) | New place | Status |
|---|---|---|---|---|---|
| 1 | `/` | «الرئيسية» | always | **1 «الصفحة الرئيسية»** | change (§3.1) |
| 2 | `/me/profile` | «ملفي الشخصي» | always | **2 «الملف الشخصي» › «البيانات»** | move |
| 3 | `/me/requests` | «طلباتي» | `hr.requests:create` (every employee with a file) | 2 › «طلباتي» (note: the request's status shows here) | move |
| 4 | `/me/attendance` | «الحضور والانصراف» | `hr.attendance:create` | 2 › «الحضور والانصراف» (note); punch shortcut on the home page (Q17) | move |
| 5 | `/manager/attendance` | «حضور فريقي» | `/hr/team` not empty | 4 › «حضور الفريق» (not in the notes — Q20) | move |
| 6 | `/me/payslips` | «قسيمة الراتب» | `hr.payslips:view` | 2 › «المالية» (not in the notes — Q16) | move |
| 7 | `/me/performance` | «أدائي وتدريبي» | `hr.goals:view` | 2 › «الأداء والتدريب» (appraisals) and 2 › «الإنذارات» (disciplinary actions) | change (Q13, Q15) |
| 8 | `/me/training` | «تدريبي» | `hr.training:view` | 2 › «الأداء والتدريب» (courses and certificates) | move |
| 9 | `/me/offboarding` | «استقالتي / إنهاء خدمتي» | `hr.offboarding:create` | 2 › «طلباتي» (note: «إضافة الاستقالة من ضمن الطلبات») | change (Q11) |
| 10 | `/manager/appraisals` | «تقييم فريقي» | `/hr/team` not empty | 4 › «تقييم الفريق» (not in the notes — Q20) | move |
| 11 | `/me/tickets` | «تذاكري» | `tickets:view` | 2 › «طلباتي», second list (not in the notes — Q12) | move |
| 12 | `/manager/requests` | «طلبات فريقي» | something waits on me (`/hr/requests?view=inbox` total > 0) | **4 «لوحة تحكم الفريق» › «طلبات الفريق»** (note) | move |
| 13 | `/manager/team` | «فريقي» | `/hr/team` not empty | 4 › «الفريق» (note) | move |
| 14 | `/manager/dashboard` | «لوحة فريقي» | `/hr/team` not empty | 4, the section's first tab «نظرة عامة» | move |
| 15 | `/tasks` | «مهامي» | `tasks:view` | **3 «مهامي» › «المسندة إليّ»** (note), plus home cards | exists |
| 16 | `/tasks/board` | «لوحة مهام القسم» | `tasks:create` | 3 › «لوحة مهام القسم» (not in the notes — Q21) | move |
| 17 | `/calendar` | «التقويم» | `calendar:view` | **5 «التقويم»** | change (Q22) |
| 18 | `/calendar/shared` | «التقويم المشترك» | `/calendar/shared/meta` member, or `marketing.plans:approve` | **6 «التقويم المشترك»** | change (Q23, Q24) |
| 19 | `/discussions` | «النقاشات بين الأقسام» | `discussions:view` | **7 «النقاشات (مساحة التعاون)»** | change: label (Q25) |
| 20 | `/me/reports` | «تقاريري» | `hr.reports:view` | 1, cards «التقارير الشخصية» and «التقارير المطلوبة للإدارة العليا»; secondment reports in 3 | change (Q3, Q19) |
| 21 | `/news` | «الأخبار والتعاميم» | `news:view` | 1, the bottom of the page (feed); the full page opens from «كل الأخبار» | change (Q6–Q8) |
| 22 | `/notifications` | «الإشعارات» | always | 1, a card; the bell in the header stays | move |
| 23 | `/me/security` | «الأمان والجلسات» | always | 2 › «الأمان والإعدادات» | move (Q18) |

**Personal items that today sit inside department groups.** They are shown whenever the group's meta call answers, which in the seed is every employee.
- `/governance/my-tasks` «مهامي من الحوكمة». These tasks already show in «مهامي» through a work source (DECISIONS §34 Q9). Placement: Q27.
- `/governance/my-notices` «إشعاراتي من الحوكمة» and `/bd/my-notices` «إشعاراتي من تطوير الأعمال». Placement: Q27.

**Items that stay in their department groups:**
- Department managers' doors: `/purchase-requests` and `/financial-requests` (EP §9.1 note).
- `/cs/refer-lead`, `/legal/requests/new` and `/ops/field` (field staff's day; Operations visits already reach «مهامي» through a work source).
- Every department's own screens.

### 2.1 The new menu at a glance

```text
الصفحة الرئيسية                 /
الملف الشخصي                   /me/profile/:tab   البيانات · المالية · طلباتي · الحضور والانصراف · الأداء والتدريب · الإنذارات · العهدة · الأمان والإعدادات
مهامي                          /tasks/:tab        المسندة إليّ · المسندة · تقارير الانتداب · لوحة مهام القسم*
لوحة تحكم الفريق*               /manager/:tab      نظرة عامة · طلبات الفريق · الفريق · تقارير الانتداب · حضور الفريق* · تقييم الفريق*
التقويم                        /calendar
التقويم المشترك*                /calendar/shared
النقاشات (مساحة التعاون)         /discussions
─────────── department groups, as today ───────────
```

`*` marks a section or tab that is shown only to people the API lets read it. A tab marked `*` inside a section is a recommendation for an item the notes don't mention (§5).

## 3. Note by note: what exists, moves, changes or is new

### 3.1 «الصفحة الرئيسية»

| Note | Status | Screen | API | Collections |
|---|---|---|---|---|
| «صورة الموظف - اسم الموظف - اليوم التاريخ» | change | `DashboardPage` header. Today it shows «مرحبًا {name}» and the full date. It gains the photo (initials when none), and the weekday and date in the calendar the user chose (the Gregorian/Hijri toggle). | `GET /hr/me` (exists; `photoAttachmentId`), `GET /files/:id/url` (exists) | employees, attachments |
| «المهام المسندة» | new card (the API exists) | Open tasks I assigned to someone else, late first and then by due date, top 5. «عرض الكل» opens «مهامي» › «المسندة». | `GET /tasks?assignerId=<me>&open=true`. The `assignerId` filter exists (`core/tasks/routes.ts:39`). New: leave out self-assigned tasks, either as a `view=assigned` or as `assigneeId ≠ me` on the server. | tasks, taskevents |
| «مهامي» | change | Today a count tile. It becomes a list: top 5 open tasks (late, then due soon) plus the count of «أعمال مسندة إليّ من الأقسام». | `GET /tasks?mine=true&open=true`, `GET /tasks/related` (both exist) | tasks; Operations visits and Governance tasks are read through work sources |
| «التقارير الشخصية» | change | Today a count tile. It becomes the last 3 reports with their state (submitted / reviewed), with «رفع تقرير». | `GET /hr/employee-reports?view=mine` (exists) | employeereports |
| «التقارير المطلوبة للإدارة العليا» | new | Open report requests sent to me by top management, with due date and a late flag. «رفع التقرير» answers one. Details in §3.1.1. | `GET /hr/employee-reports/requests` (exists; my unanswered requests), plus the requester kind (new) | reportrequests (+1 field), employeereports (+1 field) |
| «الاشعارات» | change | Today an unread count. It becomes the last 5 notifications, plus official notices from Governance and BD with their read state (Q27). | `GET /notifications` (exists) | notifications |
| «الاجتماعات» | change | Today: the week's events of every type. It becomes today's meetings and the next ones, of type `meeting`, with their status. | `GET /calendar/events?type=meeting&from&to` (the `type` filter exists) | calendarevents |
| «الجزء السفلي (الاخبار)» | change | Today: the latest title only. It becomes a feed of the latest published news, pinned first, with «كل الأخبار» → `/news`. Circulars show as a strip above the feed (§3.1.2). | `GET /news?view=feed` (exists), plus `kind` (new) | news |
| Tiles that leave the home page | move | Contract, financial details, attendance, payslips, performance, requests and tickets move to profile tabs. The owner wrote that requests are «ليس بشرط ان يظهر في الصفحة الرئيسية». | — | — |
| Birthday banner (EP §5.1) | exists | Stays. | — | — |

#### 3.1.1 Reports requested by top management

**Today:**
- A `ReportRequest` holds `employeeUserId`, `managerUserId` (the person who asked), `type`, `dueDate`, `note` and `fulfilledReportId`.
- Anyone who may assign work to the employee may ask for a report (`requestReport` → `assertAssignable`). The executive holds `hr.reports:view` at scope `all` (`core/rbac/defaults.ts:300`), so the API already lets the executive ask anyone.
- The only screen that asks is «فريقي» (`TeamPage` → `RequestReportDialog`), and the executive does not have that page.
- The report that answers a request goes to the **direct manager**: `managerUserId` on the report is fixed at submission (EP §14.2.6). The person who asked is neither told nor given access, unless their scope already covers the employee.

**Change** (HR-owned: `modules/hr/reports.*`, `pages/reports/`):
1. The request keeps a snapshot `requesterKind` (`executive` | `manager`), taken from the requester's roles at the time of asking.
2. The report that answers a request carries `requestedByUserId`, copied from the request and never edited. The requester reads that report: the visibility filter gains `{ requestedByUserId: me }`. The requester is notified when it is submitted. The direct manager still receives the report, so EP §14.2.6 is unchanged.
3. The executive gets an entry point to ask for a report (Q4).
4. Reminders: Q5.

The home card lists the requests whose `requesterKind` is `executive`. Every other request stays in the reports page's «تقارير مطلوبة منك» panel, as today.

#### 3.1.2 News and circulars on the home page

The bottom of the page is the news feed. «يمكن نشر الاخبار فقط. التعاميم فقط من الإدارة العليا - لا حاجة للاعتمادات» changes three rules: who publishes, whether anyone approves, and who may issue a circular. These rules conflict with EP §12 and with DECISIONS §10, §17, §19 E4, §34 Q12 and §35 Q19 (§4 C2–C3; Q6–Q8 and Q30).

The model change is one field on `News`: `kind`, either «خبر» or «تعميم». A missing `kind` reads as «خبر», so no back-fill is needed. The feed shows news items. A strip above the feed shows the circulars that are still inside their publishing window.

### 3.2 «الملف الشخصي»

The page becomes `/me/profile/:tab`, one URL per tab, so links and the back button work. Every tab reads the HR record and the HR module's own endpoints. Nothing is copied.

| Tab | Note | Status | Built today in | API | Collections |
|---|---|---|---|---|---|
| «البيانات» | «كل تفاصيل الموارد البشرية الموجودة في جسر» | exists (in part) | `ProfilePage` cards: personal, identity with status and secondment, contact, national address, contract, job (EP §5–§7). The full field list waits for the owner's Jisr screenshot (Q9). | `GET /hr/me`, `PATCH /hr/me/contact`, `POST /hr/me/photo` | employees, contracts, documents |
| «المالية» | not in the notes (Q16) | move | `ProfilePage` financial card and bank-change requests (EP §8, DECISIONS §12); `/me/payslips` | `GET /hr/me`, `POST /hr/me/bank-change`, `GET /hr/payroll/me` | employees, profilechanges, payslips |
| «طلباتي» | «وإذا كان فيه طلبات … تظهر هنا»; «إضافة الاستقالة من ضمن الطلبات» | move + change | `/me/requests` with «رفع طلب». Change: the resignation from `/me/offboarding` is listed in the same list, as type «استقالة» with its `EOS-…` number and its legal dates. My tickets form a second list (Q12). The detail pages `/me/requests/:id` and `/me/offboarding` stay. | `GET /hr/requests?view=mine`, `GET /me/offboarding`, `GET /tickets?view=mine` (all exist) | hrrequests, offboardings, tickets |
| «الحضور والانصراف» | «المحافظة على سجل الحضور والانصراف» | move | `/me/attendance` as it is (punch, my days, corrections). The punch button is also on the home page (Q17). | `/hr/attendance/me` and the punch routes (exist) | attendancepunches, attendancedays |
| «الأداء والتدريب» | «الاكتفاء … التقييمات من الموارد البشرية غير قابلة للتعديل + الدورات المسندة من قبل المنشأة + الشهادات» | change | Approved appraisals from `/me/performance`: read-only, with the acknowledgement. Courses and the certificate upload from `/me/training`. Goals and improvement plans: Q15. | `GET /hr/performance/me`, `GET /hr/training/me`, `PATCH /hr/training/participants/:id` (certificate) | appraisals, goals, trainingparticipants |
| «الإنذارات» | «إضافة الانذارات» | move | The disciplinary card of `/me/performance`: delivered actions, with acknowledgement and appeal inside the legal window (Q13) | `GET /hr/performance/me` (`disciplinaryActions`), `POST /hr/discipline/:id/transition` | disciplinaryactions |
| «العهدة» | «إضافة … العهدة» | new screen (the API exists) | The HR custody register: item, asset tag, serial, issued, returned, condition. It includes IT devices (DECISIONS §11.8, §32 Q14). Finance custodies held by me: Q14. | `GET /hr/employees/:id/custody` with my own id (the employee role holds `hr.custody:view` at scope `own`, `defaults.ts:95`), or an alias `GET /hr/me/custody`. Finance custodies through a read function of the Finance module (Q14). | custody, fincustodies |
| «الأمان والإعدادات» | «الامان - الاعدادات ان وجد» | move | `/me/security`: password, second factor, sessions (EP §3). Settings: the Gregorian/Hijri preference, which today is a header toggle kept in the browser (`lib/preferences.tsx`, key `eayni.calendar`). Nothing new unless the owner names a setting (Q18). | `/auth/*` (exists) | users, sessions |

Old routes redirect to their tab:
- `/me/requests` → `/me/profile/requests`
- `/me/attendance` → `/me/profile/attendance`
- `/me/payslips` → `/me/profile/finance`
- `/me/performance` and `/me/training` → `/me/profile/performance`
- `/me/tickets` → `/me/profile/requests?list=tickets`
- `/me/security` → `/me/profile/security`

Detail routes are unchanged: `/me/requests/:id`, `/me/offboarding`, `/tickets/:id`, `/hr/performance/appraisals/:id`, `/hr/discipline/:id` and `/hr/training/:id`.

### 3.3 «مهامي»

| Note / tab | Status | Built today in | API | Collections |
|---|---|---|---|---|
| «المهام المسندة إلي» | exists → tab | `/tasks`: the «المسندة إليّ» toggle and the `RelatedWork` panel «أعمال مسندة إليّ من الأقسام» (Operations visits and Governance tasks, EP §10) | `GET /tasks?mine=true`, `GET /tasks/related` | tasks, taskevents |
| «المسندة» (for the home card's «عرض الكل») | new tab (the API exists) | Tasks I assigned, with their review step (DECISIONS §15) | `GET /tasks?assignerId=<me>` (§3.1) | tasks |
| «تقارير الانتداب» | move + new list | Today the EP §5.3 report is uploaded on a profile card (`POST /hr/me/secondment-report`; reminders per DECISIONS §12), and HR's list is `/hr/secondments`. The tab lists my current and past secondments, from `secondment` and `secondmentHistory` on the file, each with its report state and the upload. My employee reports of type «انتداب» (EP §14) appear in the same tab (Q19). | new `GET /hr/me/secondments` (own) | employees (secondment fields), employeereports |
| «لوحة مهام القسم» | move | `/tasks/board`, for holders of `tasks:create` (Q21) | `/tasks`, `/tasks/workload` | tasks |

### 3.4 «لوحة تحكم الفريق»

The section is shown to anyone the API gives a team: direct reports, or the department-manager role. This is the rule of `GET /hr/team` and `GET /hr/dashboard/manager` (DECISIONS §15, §18). A plain employee never sees it.

| Note / tab | Status | Built today in | API |
|---|---|---|---|
| «نظرة عامة» (the landing tab) | move | `/manager/dashboard`: the cards, each with its drill-down (DECISIONS §18) | `GET /hr/dashboard/manager` |
| «طلبات الفريق» | move | `/manager/requests` (the inbox). Today its menu item shows only while something waits on me; as a tab it is always present, with an empty state. | `GET /hr/requests?view=inbox` |
| «الفريق» | move | `/manager/team`: assign a task, ask for a report | `GET /hr/team` |
| «تقارير (الانتداب)» | new screen (the data exists) | The team's secondments, each with its report state, the reminders already sent and the report file. The direct manager may open only the photo and the secondment report (DECISIONS §19, follow-up 3). Also the team's reports of type «انتداب» (`/reports?view=team&type=secondment`). | new `GET /hr/team/secondments` (team scope, same rule as the team list); `GET /hr/employee-reports?view=team` (exists) |
| «حضور الفريق», «تقييم الفريق» | move | `/manager/attendance`, `/manager/appraisals` (Q20) | exist |

### 3.5 «التقويم»

- **Exists:** `/calendar` with day, week and month views; the Gregorian/Hijri toggle; colours by type; status and outcome; reminders; reschedule; links to a task, ticket or request (EP §13, DECISIONS §17).
- **Change:** «تحسين خط العنوان (خاص بالاجتماعات الداخلية لفريق المبيعات)». The owner approved reading it as Q22 (a) + (b), **«مؤقت حتى تأكيد المالك»**: a clearer event title line, and a department-internal meeting seen by the whole department, for every department. It touches `pages/calendar/CalendarPage.tsx` (the event line, around lines 200–220) and adds a department audience to a meeting. `departmentIds` already exists on events (`core/calendar/model.ts`).

### 3.6 «التقويم المشترك»

**Exists:** `/calendar/shared`. This is the MKT §9 shared calendar of Marketing, Sales and «التنمية»: setting `marketing.sharedCalendarDepartments`, default `['marketing','sales','sustainability']`. A `shared: true` event is seen by the members of its responsible and participating departments (DECISIONS §25).

**Change:** the audience of a shared event comes from the request it is linked to. Every event already has `link { type, id, label }`. The reading of the note, approved with Q23:

| The event is linked to … | Departments that see it |
|---|---|
| A Sales event that needs Marketing (SAL §9 «الربط مع قسم التسويق», `needsMarketing`) **and** needs a purchase (a linked purchase request or Marketing procurement ticket) | المبيعات + المشتريات + التسويق |
| A request tied directly to Procurement (a Sales service request whose route has a Procurement stage, SAL §6, or a purchase request, PRC §2) | المبيعات + المشتريات |
| A signed Sales contract (SAL §6.3) whose services need Operations (the request types routed to Operations: sorting, cleaning, rental, destruction, scrap) | المبيعات + التشغيل |

The rules are a setting (golden rule 10), and their conditions and department lists are the owner's values, «مؤقت حتى اعتماد المالك»: `calendar.sharedRules`, holding, for each linked record type and condition, the departments it adds. The server computes `departmentIds` from the rules when the event is created and when its link changes. The creator's department is always included. MKT §9's own shared events stay as they are (Q23). Shared code: `core/calendar/*`, `packages/shared/src/{settings.ts,schemas/calendar.ts}`. The linked records are read through each owning module's read functions, never its models.

### 3.7 «النقاشات (مساحة التعاون)»

- **Exists:** `/discussions`, the core discussions `DSC-…` (SAL §10.3, DECISIONS §20 S4).
  - Every thread is tied to a record (`recordType` and `recordId` are required, `schemas/salesManagement.ts:139`) and routed to a target department.
  - States: جديدة / قيد المعالجة / بانتظار الرد / تم الحل / مغلقة.
  - Every employee holds `discussions:view/create` at scope `own`.
- **Change:** the label becomes «النقاشات (مساحة التعاون)».
- **Open:** whether a thread may exist without a record (Q25).

## 4. Conflicts with SPECS and DECISIONS, and a recommendation for each

| # | The note says | Today (spec / decision / code) | Recommendation |
|---|---|---|---|
| C1 | The home page holds tasks, reports, notifications, meetings and news | EP §4 lists nine dashboard sections, including the contract, financial details and requests/tickets; DECISIONS §12 built them as tiles | Follow the owner. The other EP §4 sections stay one click away as profile tabs (EP §4: «يجب أن تختلف البيانات … حسب نوع المستخدم»). Recorded as a deliberate change (DECISIONS §40). |
| C2 | «لا حاجة للاعتمادات» for news | EP §12.3.3 «تحديد صلاحيات النشر والاعتماد». DECISIONS §10 and §17: the department manager approves staff items. §19 E4: editing a published item is for approvers. | Approval becomes a setting, `news.approvalRequired`, off as the owner wants. The `pending_approval` state and its code stay, so it can be switched back. Who may publish for a department is still defined (EP §12.1), which satisfies the publishing half of EP §12.3.3. Q6, Q30. |
| C3 | «التعاميم فقط من الإدارة العليا» | EP §12.1: HR publishes «التعاميم الإدارية» and the executive «التعاميم والقرارات العامة». DECISIONS §10: HR and the executive publish circulars directly. GOV §1.7 and §4 make «تعميم» a Governance notice type; DECISIONS §34 Q12 and §35 Q19 publish Governance and BD circulars in News (`publishCircular`, `modules/news/service.ts:369`). | `kind` «خبر» / «تعميم» on News. A «تعميم» is published only by the `executive` role, checked on the server. HR's items become news. Governance and BD notices keep their read state and stop appearing in News as circulars. Q7, Q8. |
| C4 | Performance: appraisals «غير قابلة للتعديل», and «الاكتفاء» with appraisals, courses and certificates | HR §3.7 asks for goals per employee and progress tracking. H3a: the employee updates goal progress (append-only) and acknowledges an approved appraisal with a comment; there is no self-assessment (DECISIONS §21, review item 5). | Appraisals stay read-only (already true); the acknowledgement is not an edit and stays. Goals and improvement plans leave the employee's tab; the direct manager updates goal progress (the team grant exists, DECISIONS §21 H3a «Permissions»), and the plan shows inside the appraisal that opened it. HR §3.7 is still met. Q15. |
| C5 | Warnings in the profile (default: the employee only reads them) | Labor Law art. 72: the employee may appeal (تظلم) within 30 days, and acknowledges the action (DECISIONS §21 H3a review and second review) | Read-only, except the two legal actions on a delivered action: «إقرار بالاستلام» and «تظلم» inside the window. Removing the appeal would take a legal right out of the system. Q13. |
| C6 | «إضافة الاستقالة من ضمن الطلبات» | HR §3.10; DECISIONS §22 H3b note 1: a resignation is an end-of-service record (`EOS-…`), not an `hrRequests` type, because the art. 79 bis clock (7 / 30 / 60 days) lives on it. «رفع طلب» already links to it (`NewRequestDialog.tsx:148`). | It appears among the requests («رفع طلب» type «استقالة», and a row in «طلباتي») but stays the end-of-service record. There is no second record and no second number. Q11. |
| C7 | «العهدة» in the profile | Two things carry the name. The HR custody register of items and IT devices (HR §3.3, DECISIONS §11.8, §32 Q14). Finance's custody, money held by an employee (FIN §3, DECISIONS §29 Q13; `FinCustody.holderEmployeeId`). | Show both, read-only: the HR register first, then the Finance custodies I hold (amount, settled, remaining, due). Q14. |
| C8 | Request status shows in the profile only | EP §11 asks for «زر واضح باسم (رفع طلب)» | The lists live in the profile. The «رفع طلب» button is in «طلباتي» and also a quick action on the home page. Q10. |
| C9 | Attendance log in the profile | EP §17 and HR §3.4: field staff punch from the phone; golden rule 9 (mobile first) | The log lives in the profile. The punch is one tap from the home page for whoever holds `hr.attendance:create`. Q17. |
| C10 | Shared calendar of Sales with Procurement, Marketing or Operations, by case | MKT §9: Marketing, Sales and «التنمية» share one calendar (DECISIONS §25) | Add the rules by linked request (§3.6) and keep MKT §9's shared events. Q23, Q24. |
| C11 | «النقاشات (مساحة التعاون)» | SAL §10.3 and DECISIONS §20 S4: every thread belongs to a record | Allow a general thread («موضوع عام») addressed to a department, with the same states, log and numbers. Record threads are unchanged. Q25. |
| C12 | «التقارير المطلوبة للإدارة العليا» | EP §14.2.6 sends a report to the direct manager. EP §15.13 «طلب رفع تقرير» exists, but only the team page asks. | The report goes to the direct manager **and** the requester (§3.1.1). Q3–Q5. |
| C13 | «تقارير الانتداب» under «مهامي» and the team dashboard | Two doors today: the EP §5.3 report on the profile (one per secondment, with reminders), and EP §14 reports of type «انتداب» | One door in «مهامي» that shows both. The team dashboard shows the team's. Q19. |
| C14 | Silent about tickets (EP §9), payslips (HR §3.6.9), team attendance and appraisals, and the task board | All built, all in the menu today | Nothing is removed. Recommended places: Q12, Q16, Q20, Q21. |

## 5. Questions, recommendations and the owner's answers

Defaults the owner's prompt fixed are marked «default». They are recommended as written unless the code says otherwise; where it does, the question says so.

The owner answered on 2026-12-15 (last column): Q7, Q8, Q11, Q13, Q15 and Q22 in the owner's own words, Q9 left open, every other recommendation approved. The answers are recorded as DECISIONS §40.

| Q | Question | Options | Recommendation | The owner's answer (2026-12-15) |
|---|---|---|---|---|
| Q1 | What is «المهام المسندة» on the home page? | (a) tasks I assigned to others; (b) tasks assigned to me | **(a)** «default»: open tasks I assigned to someone else, not self-assigned. The card shows for whoever has assigned an open task or holds `tasks:create`. (The executive holds only `tasks:view`, `defaults.ts:280`, so the executive's card is usually empty.) | Approved: (a). |
| Q2 | What is «مهامي»? | (a) tasks assigned to me; (b) (a) plus the work other departments keep as their own records | **(b)**: tasks assigned to me «default», plus «أعمال مسندة إليّ من الأقسام» (Operations visits, Governance tasks), which already exists in the same page | Approved: (b). |
| Q3 | What is «التقارير المطلوبة للإدارة العليا», and who is «الإدارة العليا»? | (a) report requests from holders of the `executive` role, with a due date; (b) (a) plus department managers | **(a)** «default». The answering report goes to the requester and still to the direct manager (EP §14.2.6). Requests from managers stay in «تقارير مطلوبة منك». | Approved: (a). «الإدارة العليا» is the `executive` role only (the owner, with Q7). |
| Q4 | Where does the executive ask for a report? | (a) a «طلب تقرير» button on the employee file `/hr/employees/:id`, which the executive already opens; (b) a dialog with an employee search on the home page | **(a)**: one door, on a page the executive already reaches | Approved: (a). |
| Q5 | Reminders for a requested report | (a) one reminder before the due date and one overdue notice, to the employee and the requester, using the tasks' existing reminder rule (DECISIONS §15 «due tomorrow»); (b) no reminder | **(a)**: no new value is invented | Approved: (a). The reminder timing is an owner value, «مؤقت حتى اعتماد المالك». |
| Q6 | News without approval: who publishes for a department? | (a) the department manager, and staff where `news.staffAuthoringDepartments` allows, as today, publishing on submit; (b) managers only | **(a)** «default» («every department publishes its own news without approval»). `news.approvalRequired` is off. The author edits their own item; the department manager edits, pins and archives the department's. Every publish and edit is audited. | Approved: (a). `news.approvalRequired` off is an owner value, «مؤقت حتى اعتماد المالك». |
| Q7 | Who issues a circular? | (a) only the `executive` role; (b) the executive and HR | **(a)** «default». Checked on the server (403 for anyone else), for everyone or for chosen departments. HR's «التعاميم الإدارية» (EP §12.1) become HR news, or the executive issues them. | **(a), the owner's words:** «الإدارة العليا» is the executive only. |
| Q8 | Governance and BD notices of type «تعميم» (GOV §1.7, §4; DECISIONS §34 Q12, §35 Q19) | (a) they still reach their recipients with read state, and are no longer published in News; (b) they are published in News as a «خبر» of their department; (c) Governance and BD count as top management | **(a)**. The change sits in the news port `publishCircular`, which returns no news item for a non-executive sender. Governance already stores the id loosely (`created.newsId = newsId as never`), so Governance's code should need no change; the slice confirms this with Governance's tests. | **(a), the owner's words:** Governance and BD are not top management; their «تعميم» notices keep reaching their recipients with read state and are no longer published in News. This replaces DECISIONS §34 Q12 and §35 Q19 on that point only. |
| Q9 | «كل تفاصيل الموارد البشرية الموجودة في جسر»: which fields? | — | **Open. It waits for the owner's Jisr screenshot.** Until then «البيانات» shows what EP §5–§8 lists (built). Any field missing from the HR record becomes an HR change with its own question. | **Open** until the owner sends the Jisr screenshot. |
| Q10 | Where is the «رفع طلب» button (EP §11 «زر واضح»)? | (a) in «طلباتي» only; (b) in «طلباتي» and as a quick action on the home page | **(b)**. The status lists stay in the profile only, as the owner wrote. | Approved: (b). |
| Q11 | How does the resignation appear «من ضمن الطلبات»? | (a) as a type in «رفع طلب» and a row in «طلباتي», still the end-of-service record; (b) as a new `hrRequests` type | **(a)**: one record (`EOS-…`) with its legal dates (DECISIONS §22). No second record. | **(a)**, the owner's answer. |
| Q12 | Where do tickets (EP §9) go? | (a) «طلباتي» shows two lists: HR requests (with the resignation) and tickets I opened, with «فتح تذكرة»; tickets assigned to me reach «مهامي» through a new tickets work source; (b) a tab of their own | **(a)** | Approved: (a). |
| Q13 | Warnings: read-only? | (a) read-only plus «إقرار بالاستلام» and «تظلم» inside the window; (b) strictly read-only | **(a)**: the appeal is a legal right (art. 72; DECISIONS §21) | **(a)**, the owner's answer: read-only, plus «إقرار بالاستلام» and «تظلم» inside the legal window. |
| Q14 | Which «العهدة»? | (a) the HR register only; (b) the HR register plus the Finance custodies I hold, read-only | **(b)**. Finance custodies are read through a read function of the Finance module, own records only. | Approved: (b). |
| Q15 | Goals and improvement plans under «الاكتفاء» | (a) not shown as their own cards: the direct manager updates goal progress, and the plan shows inside its appraisal; (b) goals shown read-only; (c) as today | **(a)**. The employee keeps one write in the tab: uploading their own course certificate. | **(a)**, the owner's answer. The API refuses the employee's own goal-progress post (§6). |
| Q16 | Where do payslips go? | (a) «الملف الشخصي» › «المالية», with the financial details and bank changes; (b) a home card | **(a)** | Approved: (a). |
| Q17 | Attendance on the phone | (a) the log in the profile, plus a «تسجيل الحضور / الانصراف» quick action on the home page for holders of `hr.attendance:create`; (b) the profile only | **(a)** (EP §17, golden rule 9) | Approved: (a). |
| Q18 | «الاعدادات ان وجد» | (a) show the existing Gregorian/Hijri preference in the tab, nothing new; (b) add new per-user settings | **(a)**. No per-user setting exists besides the calendar preference. | Approved: (a). |
| Q19 | Secondment reports: one door? | (a) «مهامي» › «تقارير الانتداب» shows each secondment's EP §5.3 report (upload, reminders, manager notified) and my EP §14 reports of type «انتداب»; the profile card's upload moves there; (b) keep both doors | **(a)**: the same endpoint writes the same fields; only the screen moves | Approved: (a). |
| Q20 | Team attendance and team appraisals (not in the notes) | (a) tabs of «لوحة تحكم الفريق»; (b) the department group | **(a)** | Approved: (a). |
| Q21 | The department task board (not in the notes) | (a) a tab of «مهامي» for holders of `tasks:create`, with a card in «لوحة تحكم الفريق»; (b) the team dashboard only | **(a)**. Finance staff also hold `tasks:create` at department scope (`defaults.ts:247`) without having a team. | Approved: (a). |
| Q22 | «تحسين خط العنوان (خاص بالاجتماعات الداخلية لفريق المبيعات)» | (a) the event's title line in the day, week and month views shows time · title · type · organizer or place, readable on a phone; (b) a «اجتماع داخلي للقسم» kind: a meeting for a department's own team (Sales is the example), seen by every member of that department without naming each one; (c) the page header | **(a) + (b)**, with (b) for every department, since the notes are for all departments. The owner confirms the reading. | **(a) + (b)** as read, **«مؤقت حتى تأكيد المالك»**. |
| Q23 | The shared-calendar rules | (a) the three rules of §3.6 by the linked record, as a setting; MKT §9 shared events stay as they are; (b) the rules replace MKT §9 | **(a)** «default» («the rules apply by the linked request type»). The owner confirms the reading of «الطلب التسويقي يحتاج الى مشتريات» = a Sales event that needs Marketing and a purchase. | Approved: (a), with the reading of §3.6. The three rules, their conditions and their department lists are owner values, «مؤقت حتى اعتماد المالك». |
| Q24 | Who sees «التقويم المشترك» in the menu? | (a) members of any department named in a rule or in MKT §9, plus the participants of a shared event; (b) everyone | **(a)**, answered by `/calendar/shared/meta` | Approved: (a). |
| Q25 | «مساحة التعاون»: threads without a record? | (a) allow a general thread («موضوع عام») addressed to a department, with the same states, log and `DSC-…` numbers; (b) record threads only | **(a)**. Visible to the opener, the target department and the named participants. | Approved: (a). |
| Q26 | Menu form («القائمة المنسدلة») | (a) the seven entries always on top; a section with tabs opens its page with the tabs on top (no nested menu items); department groups below, each collapsible, open by default for the user's own department, the open/closed state remembered in the browser; (b) every section expands in the menu | **(a)** | Approved: (a). |
| Q27 | Personal items in the Governance and BD groups | (a) Governance tasks only in «مهامي» (already a work source); my notices in the home «الإشعارات» as «إشعارات رسمية» with read state; the group items stay for members only; (b) leave them as they are | **(a)**. Only `AppShell` changes; Governance's and BD's pages don't. | Approved: (a). |
| Q28 | A bottom bar on phones | (a) yes: الرئيسية · مهامي · التقويم · الإشعارات · القائمة; (b) no | **(a)** (§7) | Approved: (a). |
| Q29 | The same seven for every role (executive, HR, system admin)? | (a) yes; (b) per role | **(a)**. A user without an employee file (the system admin) sees the home page without profile data, as today. A section without data for that user is hidden, never shown as zeros (DECISIONS §18). | Approved: (a). |
| Q30 | News items already pending when approval is switched off | (a) they stay pending for the department manager to decide, never auto-published; (b) publish them all | **(a)**. New submissions publish directly. | Approved: (a). |

## 6. Permissions

The API already enforces every rule below except the ones marked **new**. Each new rule gets an API test with an allowed and a forbidden role. The UI only hides what the API forbids.

| Section / piece | Who | Enforced by |
|---|---|---|
| «الصفحة الرئيسية» | Every signed-in user. Each card appears only when its API answers; a failed or forbidden list never shows "0" (review H9). | the existing list endpoints |
| «الملف الشخصي» | The employee with a file. The tabs follow today's grants: `hr.requests:create`, `hr.attendance:create`, `hr.payslips:view`, `hr.appraisals`/`hr.goals:view` own, `hr.training:view` own, `hr.discipline:view` own (delivered only), `hr.custody:view` own, `tickets:view` own. Sensitive fields stay default-deny (DECISIONS §19 E1). | HR routes, unchanged except **new** (Q15): `POST /hr/performance/goals/:id/progress` refuses the goal's own employee (403), while the direct manager, the department manager and HR keep it; **new** `GET /hr/me/custody` (own, the same rule as `/employees/:id/custody`); **new** Finance read function, own custodies only |
| «مهامي» | `tasks:view` (every employee, own) | core tasks; **new** tickets work source (Q12); **new** `GET /hr/me/secondments` (own) |
| «لوحة تحكم الفريق» | Direct reports or the `department_manager` role. Team = direct reports, one level (DECISIONS §15); a department manager sees their department. | `TEAM_LEAD_GRANTS`, unchanged; **new** `GET /hr/team/secondments`: team or department scope only, and the direct manager opens only the photo and secondment-report files |
| Reports for top management | Only the `executive` role creates a request with `requesterKind: executive`. The requester reads only the reports that answer their requests. | **new** in `modules/hr/reports.*` |
| News | **New**: publishing on submit only for the item's own department. **New**: «تعميم» only by `executive` (403 otherwise). Pin and archive by the department manager. | `modules/news` |
| «التقويم» | `calendar:view`; a department meeting is seen by that department's members (**new**, Q22 b) | core calendar |
| «التقويم المشترك» | The server computes the audience from the rules (**new**, §3.6); the meta answers membership | core calendar |
| «النقاشات» | `discussions:view/create` (own for employees, department for managers, `view` all for the executive); **new** general threads seen by the opener, the target department and the participants | core discussions |
| System admin | Nothing beyond today: no HR, financial or approval right (FIN §12, DECISIONS §21 H3a «Permissions») | — |

## 7. Phone layout

- **Drawer.** It exists today (AppShell, `w-72`). The seven sections come first; the department groups follow, collapsible (Q26).
- **Bottom bar** (new, under the `lg` breakpoint only): الرئيسية · مهامي · التقويم · الإشعارات (with the unread badge) · القائمة (opens the drawer). It is fixed, respects the safe area (`env(safe-area-inset-bottom)`), and the page gets bottom padding so nothing hides behind it.
- **Home on a phone,** top to bottom:
  1. The header card: photo, name, weekday and date in the chosen calendar.
  2. A row of quick actions: «تسجيل الحضور / الانصراف» (Q17), «رفع طلب» (Q10), «رفع تقرير».
  3. Stacked cards: «مهامي», «المهام المسندة», «الاجتماعات» (today), «التقارير المطلوبة للإدارة العليا», «التقارير الشخصية», «الإشعارات».
  4. «الأخبار».
- **Tabbed sections** («الملف الشخصي», «مهامي», «لوحة تحكم الفريق»): a horizontally scrolling tab bar with the active tab kept in view, and one URL per tab.
- **Checking.** A 375 px pass on every section and tab, run with headless Chrome on the sample data as in HR H4 (DECISIONS §23 note 8). Never the owner's browser. The owner walks the screens at the end.

## 8. History and data

- **No route is removed.** Old menu URLs redirect to their tab (§3.2). Detail URLs keep their paths. The `link` of every stored notification keeps working; notifications are history and are never rewritten. The department smoke tests keep every route (`apps/web/src/test/departments.test.ts`, the portal row).
- **Append-only collections are untouched:**
  - taskevents, the stage logs and the request action logs;
  - report notes, and disciplinary events and appeals;
  - attendance punches and the leave ledger;
  - `secondmentHistory`, and custody rows (a returned row stays);
  - notifications and the audit log.
- **News.** The approval fields and the `pending_approval` state stay; existing pending items keep their state (Q30). A row without `kind` reads as «خبر». Nothing is back-filled, and no old item is relabelled a circular after the fact.
- **Report requests.** `requesterKind` and the report's `requestedByUserId` are new fields on new rows only. Old requests already name their requester in `managerUserId`.
- **Secondment upload.** Moving it changes the screen only: the same endpoint writes the same fields.
- **Business records use soft delete only** (`deletedAt`). Nothing new is hard-deleted.

## 9. Slices

**Timing.** The work starts after `infra-qa-fixes` merges into `main`. Then `pnpm wt:sync hr`, and branches `hr-ep1` → `hr-ep8` stacked in `erp-1-hr`, as Governance and BD were. Each slice is pushed for CI and walked by the owner; the slices merge in order, fast-forward only, after the owner's approval.

**Each slice ships alone.** After EP1 the menu works with today's pages; every later slice fills in one section.

| Slice | Content | API | Shared files it touches (listed again in its report) |
|---|---|---|---|
| **EP1 — the menu** | The seven sections. One portal navigation config (`shared/layout/portalNav.ts`) read by `AppShell` and by the tab bars. The tabbed shells of «الملف الشخصي», «مهامي» and «لوحة تحكم الفريق» over today's pages. The redirects. «النقاشات (مساحة التعاون)». The collapsible department groups (Q26). The Governance and BD personal items (Q27). The phone bottom bar (Q28). | none | `AppShell.tsx`, `router.tsx`, `locales/ar/common.json`, `test/departments.test.ts`. The portal row changes from top-level entries to "section or tab"; every route the test lists today stays guaranteed. |
| **EP2 — «الصفحة الرئيسية»** | Header (photo, name, weekday and date). The cards «المهام المسندة», «مهامي», «التقارير الشخصية», «الإشعارات», «الاجتماعات». The news feed at the bottom (all published items until EP6). The quick actions. | `view=assigned` on tasks (or `assigneeId ≠ me`) | `pages/DashboardPage.tsx`, `core/tasks/routes.ts`, `packages/shared/src/schemas/tasks.ts` |
| **EP3 — «الملف الشخصي»** | «العهدة» (new); «الإنذارات» (moved); «الأداء والتدريب» per Q15; «طلباتي» with the resignation and tickets (Q11, Q12); «المالية» with payslips; «الأمان والإعدادات» | `GET /hr/me/custody`; a Finance read function for my custodies (Q14); the employee's own goal-progress post refused (Q15) | `modules/finance/` (one read function; Finance's folder, listed with its reason) |
| **EP4 — reports for top management** | `requesterKind`, the report's `requestedByUserId`, the executive's door (Q4), the home card, the reminders (Q5). **Built 2026-12-19 on `hr-ep4`** under the owner's advance approval — «EP4 as built» in DECISIONS §40 | `modules/hr/reports.*` (HR-owned), one job | `packages/shared/src/notifications.ts` (report submitted to the requester, due, overdue) |
| **EP5 — «مهامي» and «لوحة تحكم الفريق»** | «المسندة», «تقارير الانتداب» (mine and the team's), the team tabs filled, the tickets work source. **Built 2026-12-19 on `hr-ep5`** under the owner's advance approval — «EP5 as built» in DECISIONS §40 | `GET /hr/me/secondments`, `GET /hr/team/secondments`; `registerWorkSource('tickets')` | `pages/tasks/*`, `core/tickets` (the work source) |
| **EP6 — news and circulars** | `kind`; circulars by the executive only; `news.approvalRequired` (off); the circulars strip on the home page; `publishCircular` per Q8. **Built 2026-12-19 on `hr-ep6`** — «EP6 as built» in DECISIONS §40 | `modules/news/*` | `packages/shared/src/{schemas/news.ts,settings.ts}`, `pages/news/*`; Governance and BD tests re-run; `docs/GOV.md` (steps 8 and the notices check) and `docs/GOV_COVERAGE.md` §1.7, and BD's docs where they show a circular in News, updated (Q8) |
| **EP7 — «التقويم» and «التقويم المشترك»** | The title line and department meetings (Q22); the shared rules by linked request (Q23, Q24). **Built 2026-12-19 on `hr-ep7`** under the owner's advance approval — «EP7 as built» in DECISIONS §40 | `core/calendar/*`; read functions of Sales, Procurement and Marketing for the linked record (their folders, listed) | `pages/calendar/*`, `packages/shared/src/{settings.ts,schemas/calendar.ts}` |
| **EP8 — «مساحة التعاون» and the phone pass** | General threads if Q25 is (a); the 375 px pass over all seven sections; the demo script. **Built 2026-12-19 on `hr-ep8`** under the owner's advance approval — «EP8 as built» in DECISIONS §40 | `core/discussions/*` | `packages/shared/src/schemas/salesManagement.ts` (the discussion schemas live there) |

**Definition of done for every slice** (CLAUDE.md):
- typecheck, lint and tests;
- an API test for each rule with an allowed and a forbidden role;
- all copy in `ar`, checked RTL at desktop and phone widths;
- audit entries for every write;
- notifications for every hand-off;
- `[EP §x]` in the commit messages;
- `pnpm wt:check hr`, then CI green (`static` and the four `api-tests` shards).

## 10. Who owns what

HR owns `pages/{me,manager,requests,reports}/` and `modules/hr/`. Most of this redesign is **shared code**:
- `AppShell.tsx`, `router.tsx`, the `ar` locale and `test/`;
- `pages/DashboardPage.tsx` and `pages/{tasks,calendar,news,discussions,tickets}/`;
- `core/{tasks,calendar,discussions,tickets,notifications}/` and `modules/news/`;
- `packages/shared/src/`.

So every slice report lists each shared file and why it changed (`wt:check` prints the list), as WORKTREES §4 rule 3 asks. Where a slice needs a read function from Finance, Sales, Procurement or Marketing, it is a small exported read in that module, called through its service and never through its model (CLAUDE.md «Architecture»), and it is listed as a change to that department's folder.

## 11. DECISIONS entry

Approved by the owner on 2026-12-15 and recorded as **DECISIONS §40** («Employee Portal: the basic menu for every department — plan approval»), with the owner's answers in place of the recommendations. The draft that stood here is replaced by that section, so the decision is written in one place.

- **Number.** `main` ends at §39 (the cooperative's logo, 2026-12-14). `cs-app-plan` holds a draft «§39» (2026-12-13, not approved), which its own plan renumbers at `wt:sync` because `main` took §39. This entry takes §40; whichever of the two reaches `main` second is renumbered at its `wt:sync`.
- **Earlier entries** that §40 changes carry a dated note pointing to it: §10 (news), §12 (the dashboard and the secondment upload), §17 (news and employee reports), §19 E4 (news edit rules), §20 (discussions), §21 (goal progress), §22 note 1 (the resignation listed among the requests), §25 (the shared calendar), §34 Q12 and §35 Q19 (circulars in News).

## 12. What the owner walks (per slice, on `erp-1-hr`'s servers with the sample logins)

- **An employee:** the seven sections, of which «لوحة تحكم الفريق» is absent; the home cards; every profile tab; resignation from «طلباتي»; «العهدة»; an appeal on a delivered warning; a secondment report from «مهامي».
- **A direct manager:** the team dashboard tabs; a team member's secondment report; asking for a report.
- **The executive:** asking a report from an employee file; reading the answer; issuing a circular. A department manager trying to issue a circular is refused.
- **A Sales user and a Procurement user:** a shared event linked to a purchase request, seen by both and not by Marketing; a contract event seen by Operations.
- **A phone width (375 px):** the bottom bar, the punch from the home page, the profile tabs.
