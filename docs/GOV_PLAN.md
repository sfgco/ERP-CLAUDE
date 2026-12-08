# Governance and Oversight [GOV] — plan, data model, the one target store and open questions

Written 2026-12-08 on `gov-g1` from the whole `# GOV — الحوكمة والرقابة` chapter of `docs/SPECS.md` (§1–§4, numbered by us — the owner's PDF «متطلبات قسم الحوكمة والرقابة – منصة ERB» has no section numbers; `docs/specs/originals/governance.pdf`), the owner's answers a–c (2026-12-07, a) revised 2026-12-08 — decisions, not provisional), `CLAUDE.md`, `docs/WORKTREES.md`, `docs/DECISIONS.md` (§3, §4, §20, §33 d) and the platform pieces this module reuses (§2). The owner approved the recommendations in advance (prompt of 2026-12-08, `docs/prompts/governance.md`); every other answer is recorded in DECISIONS §34 as «مؤقت حتى اعتماد المالك».

Conventions: Arabic labels in «…» are verbatim from the spec and go into the `ar` locale unchanged. Everything the spec leaves to the owner (target values, alert thresholds) is a setting or a record that **ships empty**; nothing is flagged or alerted on an empty rule. The one owner value given is the reminder lead time: **two working days** (§1.9 «(يومين عمل)»). The department code is `governance` («الحوكمة والرقابة») — Legal's org-chart department, kept with its code and people (DECISIONS §33; renamed on `infra-governance`). Sample data is invented; no real name, email, phone, address or account enters the repository.

**The owner's answers (decisions):**
- **a) Targets (2026-12-07, revised 2026-12-08).** One target store for the whole association, the only source of targets. Governance distributes targets by department, operating or collection site, material, service and project, per the operating plan. Business Development (it comes after Governance, with its own spec) creates and edits the same records — one record, never two copies. A department manager may change his own department's target, with a reason. Every change by anyone is a new version in the history with the reason, the editor and the time; Governance and Business Development are notified and see it. The store is built now with Business Development's fields so it takes over later without a migration: year, region (operating or collection site), responsible department, classification (material, service or project, and which one), minimum target, maximum target, period (monthly, quarterly, yearly), actual (read from the approved figures of the owning module, e.g. Finance's approved revenue — never typed), achievement % and gap (computed), «الإجراءات التطويرية» (free text). The KPI targets each module already lets its manager set (Sales, CS, Operations, Finance, Procurement, IT, Marketing, Sustainability, HR) become these same records — taken over, never copied.
- **b) Confidentiality.** Governance reads every department's records, reports and dashboards, read-only, and never edits another department's record. It does not see the personal data of customers and employees (phone, national ID, address, personal email, bank data, personal documents: masked or left out), and it does not see other departments' legal requests (only its own, per Legal's decision d).
- **c) «المناطق»** in §1.4 are the operating and collection sites already in the system (`core/org` sites).

Three rules run through the whole plan:
- **Read-only outside its own records.** Governance writes only its own records (tasks, notices, oversight notes, the targets it distributes). Everything it reads about another department comes through the Governance API, read-only, from the owning module's own functions — never through another module's screens, so the personal-data rule is enforced in one place (§10).
- **One record per thing, one number.** A Governance task is one record with one number for every responsible employee; a notice is one record whose read state per recipient is the recipient's own notification; a target is one record in the one store, whoever set it. Nothing is copied into a second collection.
- **History is append-only.** Task, notice, note and target events and versions are inserted, never updated or deleted. Governance records are never deleted.

## 1. Scope

In scope (§1–§4 and answers a–c): read-only access to every department's records, reports and dashboards with personal data left out (§1.1, §2 rows 1–3); the performance dashboard (§1.2) and the compliance dashboard (§1.3); the one target store, its distribution by department, site, material, service and project, and the department manager's change with a reason (§1.4, answer a); the automatic link of targets to actuals with achievement % and gap (§1.5); alerts on low performance and on late tasks and projects (§1.6); notices and circulars to an employee, a department or everyone, with read status (§1.7, §4); Governance tasks to one or more employees with priority and due date, replies with proof and Governance's approval (§1.8, §3); reminders two working days before the due date and on overdue (§1.9); oversight notes with corrective actions and their follow-up to closing (§1.10); the log of every task, notice and action with search and Excel/PDF export (§1.11, §2 «تصدير التقارير»); the takeover of the six module target collections (answer a).

Out of scope (and where it lives or waits): Business Development's own screens (development projects, opportunities, risks — its own spec comes later; it will write the same target records); editing any other department's record (answer b); HR's per-employee goals (`hr.goals`) — they are an employee's appraisal goals linked to a KPI code, not department targets, and stay in HR (Q24); SLA settings that some modules call «المستهدف» (`cs.*TargetMinutes`, `procurement.stageTargetDays`, `it.support.targetHours`, `finance.reviewSlaBusinessDays`) — they are service-time rules, not KPI targets (Q25).

## 2. Platform pieces reused (read, never copied)

| Piece | Where | Used for |
|---|---|---|
| Org structure | `core/org/model.ts` (`Department`, `Site`), `core/auth/model.ts` (`User.departmentId`), `core/tasks/jobs.ts` `departmentManagerUserIds` | «الإدارة» lists, the responsible's department, «المناطق» = sites (answer c), who manages a department |
| Implied roles | `packages/shared/src/permissions.ts` `DEPARTMENT_MEMBER_IMPLIED_ROLES` / `DEPARTMENT_MANAGER_IMPLIED_ROLES` (DECISIONS §20) | `gov_staff` for every member of `governance`, `gov_manager` for its manager |
| Numbering | `core/numbering/service.ts` `nextNumber`, `packages/shared/src/numbering.ts` | `GTK-` tasks, `GNT-` notices, `GON-` oversight notes, `TGT-` targets |
| Files | `core/files/` (`claimAttachments`, download with record access), `core/access/registry.ts` | attachments of tasks, replies, notices, notes and actions; only the record's circle downloads them |
| «مهامي» | `core/tasks/service.ts` `registerWorkSource` (EP §10) | a Governance task shows in each responsible employee's «مهامي» without a second task row |
| Notifications | `core/notifications/service.ts` `notify`, `Notification.readAt` | every hand-off; a notice's read state per recipient (§4 «حالة القراءة»، «تاريخ ووقت القراءة») |
| News | `modules/news` (EP §12) — a small port `publishCircular` | a circular to a department or everyone also appears in «الأخبار والتعاميم» (Q12) |
| Business days | `core/dates/businessDays.ts` (Fri–Sat weekend + `holidays` = the HR work calendar) | «يومين عمل» (§1.9) |
| KPI registry and helpers | `core/kpi/registry.ts`, `core/kpi/service.ts` (`periodBounds`, `kpiStatus`, `achievementBp`, `elapsedShare`) | the measures a target may point at; period bounds; status and pace |
| Module KPI sources | CS `kpiActuals(period)`, Procurement `kpiActuals(period)`, IT `kpiActuals(period)`, Sustainability `kpiCards(month)`, Marketing `buildCards`, Finance `revenueFacts`, Ops `performance` | the actual of a target, read from the owning module (§8.3) |
| Export builder | `core/export/service.ts` (`registerExportResource`, `getExportResource`, `listExportResources`, `toXlsx`) | Governance's registers (§14) and the read-only reports of every department, masked (§10) |
| Audit | `core/audit/service.ts` `recordAudit` | every write; every read of another department's report through the hub |
| Jobs | `core/jobs/registry.ts` `registerJob` | reminders, overdue and low-performance alerts |
| HR | `modules/hr` attendance (`daysQuery`, `summarizeDays`) through a small read port | the compliance dashboard's attendance facts (§9.2) |

## 3. Takeover table — one record, one number, no second copy

| What Governance needs | Who owns it today | How Governance uses it |
|---|---|---|
| A task to one or more employees (§1.8, §3) | Core tasks (one assignee per row) | **A Governance task is its own record** (`govTasks`, `GTK-`), one number for every responsible employee; it is not copied into core tasks. Each responsible sees it in «مهامي» through a work source (`registerWorkSource`), so there is one row, not one per person. |
| Read status of a notice (§4) | Core notifications (`readAt` per user) | The notice sends one notification per recipient; **its `readAt` is the read status and time** — no second read register. |
| A circular in the portal (§1.7, EP §12) | News | A circular to a department or everyone is published in News through a port, linked by id; the News item sends no second notification. |
| Targets (§1.4, answer a) | Six module collections: `salestargetversions`, `cstargets`, `prctargets`, `ittargets`, `mkttargets`, `sustargets`; Ops and Finance have none | **One store** in the platform core (`core/targets`: `targets` + append-only `targetVersions`). Governance distributes; each module's own target screen keeps working and writes the same records through the core service (slice g6); the six module collections stop being written; their existing rows are carried over once by the seed's/bootstrap's takeover step (no data in production yet). |
| Actuals (§1.5) | The owning module (Finance's approved revenue, each module's KPI functions) | Read through the module's exported functions; never typed in Governance. |
| Every department's reports (§1.1, §2) | Each module's export resources | Read through the Governance hub with the module's own query, personal data left out (§10). |

## 4. Data model (in `modules/governance/` unless marked core; schemas in `packages/shared/src/schemas/governance.ts`)

**4.1 `govTasks` — «المهام» [§1.8, §3].** `number` («رقم المهمة»: `GTK-YYYY-#####`, automatic), `title` («عنوان المهمة»), `departmentId` («الإدارة»: dropdown), `assignees[]` («الموظف المسؤول»: one or more) — each `{userId, nameAr, state: new | in_progress | replied | approved | returned, startedAt, reply: {text, attachmentIds, at}, approvedBy, approvedAt, returnReason, remindedAt, overdueAlertedAt}`, `details` («تفاصيل المهمة»), `attachmentIds` («المرفقات»: optional), `priority` («الأولوية»: «عادي – عاجل»), `assignedAt` («تاريخ الإسناد»: automatic), `dueDate` («تاريخ التسليم»: a Riyadh date `YYYY-MM-DD`), `createdBy`, `createdByName`, `completedAt`, `searchText`. «حالة المهمة» is computed (§5.2). **`govTaskEvents`** (append-only): `taskId`, `userId` (the responsible concerned, when any), `type` (`created`, `started`, `replied`, `approved`, `returned`, `reminded`, `overdue_alerted`), `note`, `attachmentIds`, `byUserId`, `byName`, `at`.

**4.2 `govNotices` — «الإشعارات والتعاميم» [§1.7, §4].** `number` (`GNT-YYYY-#####`), `recipientKind` («المستلم»: `employee` | `department` | `all` — «موظف – إدارة – جميع الموظفين»), `recipientUserIds` / `recipientDepartmentIds` (one or more), `recipientCount` (resolved at sending), `title` («عنوان الإشعار»), `body` («محتوى الإشعار»), `type` («نوع الإشعار»: `alert` تنبيه | `circular` تعميم | `reminder` تذكير | `note` ملاحظة), `attachmentIds` («المرفقات»: optional), `sentAt`, `sentBy`, `sentByName`, `newsId` (a circular published in News), `searchText`. «حالة القراءة» and «تاريخ ووقت القراءة» per recipient come from the recipient's notification (`type: gov.notice`, `data.noticeId`, `readAt`).

**4.3 `govNotes` — «الملاحظات الرقابية» and «الإجراءات التصحيحية» [§1.10, §2].** `number` (`GON-YYYY-#####`), `departmentId`, `kind` (`violation` مخالفة | `administrative` ملاحظة إدارية — §2 «رصد المخالفات والملاحظات الإدارية»), `title`, `description`, `employeeUserId` (optional: the employee concerned), `attachmentIds`, `state` (`open` | `closed`), `closedAt`, `closedBy`, `closingNote`, `createdBy`, `searchText`, and `actions[]` («طلب إجراء تصحيحي») — each `{seq, responsibleUserId, responsibleName, required (the action asked), deadline («المدة المطلوبة للمعالجة» as a due date), state: requested | replied | closed | returned, reply: {text, attachmentIds, at}, closedBy, closedAt, returnReason, remindedAt, overdueAlertedAt}`. **`govNoteEvents`** (append-only) as for tasks.

**4.4 Core `targets` — the one target store (answer a; `apps/api/src/core/targets/`).** `number` (`TGT-YYYY-#####`), `source` (who created it: `governance` | `business_development` | a module code for a module's own KPI target), `year` («السنة»), `periodKind` («الفترة»: `monthly` | `quarterly` | `yearly`), `period` (`YYYY-MM` | `YYYY-Qn` | `YYYY`), `siteId` («المنطقة»: an operating or collection site, optional = the whole association — answer c), `departmentCode` («الإدارة المسؤولة»), `classification` («التصنيف»: `{kind: material | service | project, refId, labelAr}`, optional), `measure` (the KPI code whose actual is read, e.g. `finance.revenue`, `cs.within_target`), `unit` (`halalas` | `kg` | `bp` | `percent` | `days` | `hours` | `count` | `tons`), `direction` (`higher` | `lower`), `minValue` («الحد الأدنى»), `maxValue` («الحد الأقصى»), `developmentActions` («الإجراءات التطويرية»), `scope` (module detail kept for the takeover: `{userId, dimension, dimensionKey, projectId, campaignId, platform}`), `key` (the unique business key of the cell: source + measure + period + site + department + classification + scope), `version`, `withdrawn`, `updatedBy`, `updatedAt`. **`targetVersions`** (append-only): `targetId`, `key`, `version`, the full values of that version, `previousMin`, `previousMax`, `reason`, `byUserId`, `byName`, `byRole` (`governance` | `department_manager` | `business_development` | module role), `at`. The actual, achievement % and gap are **never stored** — computed when read (§8).

**4.5 Settings (group «الحوكمة والرقابة», edited by the Governance manager).** `gov.reminderBusinessDays` — «التذكير قبل موعد التسليم (أيام عمل)» = **2** (the owner's value, §1.9); `gov.lowPerformancePaceBp` — «تنبيه انخفاض الأداء أثناء الفترة (نسبة من الوتيرة)» (**empty** — the owner's value; without it the alert fires only when a period closes below its minimum, Q19); `gov.overdueRepeatBusinessDays` (**empty** — one overdue alert only, Q8).

## 5. Tasks [§1.8, §1.9, §3]

**5.1 Sending.** A Governance member fills §3: title, department (dropdown of the official departments), one or more responsible employees of that department (Q4), details, optional attachments, priority «عادي – عاجل», due date (today or later). Number and «تاريخ الإسناد» are automatic. Each responsible is notified and sees the task in «مهامي».

**5.2 «حالة المهمة» — «جديدة – قيد التنفيذ – مكتملة – متأخرة».** Computed from the responsible employees, never typed: **مكتملة** when Governance approved every responsible's reply; **متأخرة** when not complete and the due date (end of that Riyadh day) has passed; **قيد التنفيذ** when any responsible started, replied or was returned; otherwise **جديدة**. Each responsible's own state is shown beside his name: «جديدة»، «قيد التنفيذ»، «بانتظار الاعتماد»، «معتمدة»، «معادة للاستكمال».

**5.3 «رد الموظف — إرفاق الرد وإثبات الإنجاز».** The responsible marks «بدء التنفيذ» (optional), then replies: a reply text and at least one proof file (Q6). He may reply again after a return. Only a responsible of the task replies, and only for himself.

**5.4 «اعتماد الإنجاز — من قسم الحوكمة».** A Governance member approves a reply or returns it with a reason (Q2, Q7). An approval is final. The task becomes «مكتملة» when the last responsible is approved. A Governance member never approves his own reply (when a task is assigned to a Governance member).

**5.5 Reminders [§1.9 «(يومين عمل)»] — job `gov.taskReminders` (frequent).** For each responsible not yet approved: once when the due date is **two working days** away or less (Fri–Sat and holidays skipped — the HR work calendar), «اقترب موعد تسليم المهمة»; once on the first check after the due date has passed, «تجاوزت المهمة موعد التسليم» to the responsible, the task's sender and the Governance manager (Q8). Each alert is recorded on the responsible (`remindedAt`, `overdueAlertedAt`) and in the task's events, so it is never sent twice.

## 6. Notices and circulars [§1.7, §4]

A Governance member sends a notice: recipient «موظف – إدارة – جميع الموظفين» (one or more employees, one or more departments, or every active account), title, content, type «تنبيه – تعميم – تذكير – ملاحظة», optional attachments. The recipients are resolved at sending (active accounts only) and each receives one in-app notification (`gov.notice`) linking to the notice. «حالة القراءة — مقروء – غير مقروء» and «تاريخ ووقت القراءة — تلقائي» are that notification's `readAt`: set when the recipient opens the notice (the notice page marks its notification read) or reads it in the notification center (Q11). Governance sees, per notice, the count read / unread and the list of recipients with their read time; it can filter the unread. A **circular** («تعميم») to a department or everyone is also published at once in the portal's «الأخبار والتعاميم» under «الحوكمة والرقابة», linked by id, without the news approval step and without a second notification (Q12). Notices are never edited or withdrawn after sending (Q13).

## 7. Oversight notes and corrective actions [§1.10, §2 «تسجيل الملاحظات»، «طلب إجراء تصحيحي»]

A Governance member registers a note on a department: kind «مخالفة» or «ملاحظة إدارية», title, description, optional employee concerned, attachments. The department's manager is notified. On the note, Governance requests one or more corrective actions: «تحديد المسؤول والمدة المطلوبة للمعالجة» — the responsible employee (of that department, or its manager), the action required and the deadline. The responsible replies with what was done and proof; Governance closes the action («إغلاق») or returns it with a reason. The note closes when every action is closed, or Governance closes a note that needs no action with a closing note. Reminders and overdue alerts follow §5.5 (two working days before the deadline; once on overdue to the responsible, his department manager and the note's author — Q15). Nothing is deleted; every step is an event.

## 8. Targets and results [§1.4, §1.5, §1.6; answers a, c]

**8.1 Distribution.** A Governance member creates targets by year and period («شهري – ربع سنوي – سنوي»), department, site (optional), classification (material from the price list / Sustainability materials, service from the service types, project from Marketing or IT projects — optional) and measure, with the minimum and maximum and «الإجراءات التطويرية». The unique key prevents two records for the same cell (Q16). Every save is a version with a reason (required from version 2), the editor and the time; Governance and Business Development (when it exists) are notified of any change made by someone else.

**8.2 The department manager's change.** The manager of the target's department may change the minimum, maximum or development actions of his own department's targets, with a reason; it is a new version and Governance is notified (answer a). He cannot change another department's targets, the measure or the cell.

**8.3 Actuals (never typed).** The actual of a target is read from the owning module for the target's period: `finance.revenue` — Finance's approved revenue before VAT (`revenueFacts`, by service when the classification is a service); `sales.*` through Finance and Sales facts; `cs.*`, `prc.*`, `it.*` — the module's `kpiActuals(period)`; `sus.*` — `kpiCards`; `mkt.*` — `buildCards`; `ops.*` — Operations performance counts and weights. When the measure has no source for the target's site or classification, the actual shows «لا يوجد مصدر للفعلي بهذا التفصيل» and nothing is computed (Q18).

**8.4 Achievement and gap.** For a higher-is-better measure: achievement % = actual ÷ minimum; gap = minimum − actual when below; status «دون المستهدف» below the minimum, «محقق» between the minimum and the maximum, «متجاوز» above the maximum. For a lower-is-better measure the bounds swap (the maximum is the limit). Pace (actual vs the elapsed share of the period) is shown for the current period (Q17).

**8.5 Low-performance alerts [§1.6] — job `gov.lowPerformance` (daily).** When a period has ended and the actual is below the minimum (above the maximum for lower-is-better), Governance and the department's manager are told once per target and period. During the period only when the owner sets `gov.lowPerformancePaceBp` (empty — silent).

**8.6 Late tasks and projects [§1.6] — job `gov.lateWork` (daily).** Newly late items across the association are told to Governance once each: core tasks past due (any module), Governance tasks and corrective actions past due, and late projects (IT projects off schedule, Marketing projects past their end date) — read through the modules' functions.

## 9. Dashboards

**9.1 «لوحة الأداء المالي والإداري والتشغيلي» [§1.2].** Period filter (month, quarter, year). Financial: approved revenue before VAT, paid expenses, receivables and payables (Finance's own figures). Administrative: headcount by department, open and late HR requests and employee tickets, open and late tasks by department. Operational: Operations requests and visits (scheduled vs done), weights collected, Customer Service conversations and response, Procurement requests. Targets: counts by status (below / achieved / exceeded / no actual) with a drill-down to the targets list. Every card opens the Governance list behind it.

**9.2 «لوحة التزام الإدارات والموظفين» [§1.3].** Per department: late tasks (core and Governance), late corrective actions, open oversight notes, unread notices, attendance compliance for the period (late arrivals, absences, missing punches — HR's computed days). Per employee (in a chosen department): the same facts plus his Governance tasks and actions. No personal data (§10).

## 10. Confidentiality — enforced in the API [answer b; §1.1 «وفق ضوابط السرية المعتمدة»]

- **One door.** Governance reads other departments only through `/api/v1/governance/*`. Governance roles hold **no grant on any other module's resources**, so the module screens and APIs answer 403 to them as before; the masking below is applied in one place and tested on every read.
- **Records and reports.** «الاطلاع على التقارير» lists every department's report resources registered in the export builder **except** `legal.*` (answer b) and `users` (accounts); a report runs with the module's own query, read-only, and its **personal-data columns are left out** by key: phone, mobile, email of a person (customer, contact, applicant, payee), address, national address, location and coordinates, identity number, national ID, iqama, passport, birth date, religion, pregnancy, IBAN, bank name, bank account, attachments of personal documents. Values in free text are not parsed (Q23). Each run is audited (`governance.read`).
- **Employees.** «الاطلاع على الموظفين — متابعة المهام والأداء والالتزام»: name, department, position, status, tasks, attendance compliance and appraisal completion — never mobile, address, identity, bank or documents. Salaries were not excluded by the owner (Q22).
- **Legal.** Governance sees only its own legal requests, through Legal's own rule (sender department `governance`); the hub never reads Legal.
- **Files.** Governance downloads only the attachments of its own records; files of other departments' records are not reachable through the hub.

## 11. Permissions

**11.1 Roles.** `gov_staff` «موظف الحوكمة والرقابة» — implied for every active member of `governance`; `gov_manager` «مدير الحوكمة والرقابة» — implied for its manager. Neither needs the second factor (not in `auth.mfaRequiredRoles`).

**11.2 Who does what.**

| Action | gov_staff | gov_manager | Responsible employee | Department manager | Executive |
|---|---|---|---|---|---|
| Send a task, a notice, register a note, request a corrective action | ✓ | ✓ | — | — | — |
| Approve or return a reply; close or return an action; close a note | ✓ | ✓ | — | — | — |
| Reply to his own task or action | — | — | ✓ | ✓ (when responsible) | — |
| Read the task / action concerning him | — | — | ✓ | ✓ his department's notes | — |
| Create and edit targets (with a reason) | ✓ | ✓ | — | his own department's, with a reason | — |
| Dashboards, registers, the read-only hub | ✓ | ✓ | — | — | ✓ read only (Q21) |
| Settings of the group | — | ✓ | — | — | — |

Every check runs before the body is read (403 before 400); a record outside the caller's circle answers 404.

## 12. Notifications (`packages/shared/src/notifications.ts`)

`gov.task.assigned`, `gov.task.reminder`, `gov.task.overdue`, `gov.task.replied` (to the sender), `gov.task.approved`, `gov.task.returned`, `gov.notice`, `gov.note.registered` (department manager), `gov.action.requested`, `gov.action.reminder`, `gov.action.overdue`, `gov.action.replied`, `gov.action.closed`, `gov.action.returned`, `target.changed` (Governance, Business Development), `gov.target.low`, `gov.late_work`.

## 13. Screens and menu (group «الحوكمة والرقابة», RTL)

`/governance` — «لوحة الأداء» · `/governance/compliance` — «لوحة الالتزام» · `/governance/tasks` (list, filters, «مهمة جديدة») and `/governance/tasks/:id` (responsible states, replies, approve/return) · `/governance/notices` and `/governance/notices/:id` (read status per recipient) · `/governance/notes` and `/governance/notes/:id` (actions) · `/governance/targets` (distribution, versions, actual and gap) · `/governance/departments` and `/governance/departments/:code` (the read-only hub: reports, facts) · `/governance/log` («السجل»: search and export) · `/governance/settings`. The responsible employee opens his task or action from «مهامي» or the notification (`/governance/tasks/:id`, `/governance/notes/:id` — the same page in the responsible's view, limited to what concerns him); his tasks in `/governance/my-tasks` and his notices in `/governance/my-notices` and `/governance/my-notices/:id` (opening one marks it read). Department managers open «مستهدفات إدارتي» (`/governance/targets?mine=1`).

## 14. The log, search and reports [§1.11, §2 «تصدير التقارير — Excel وPDF»]

«السجل» lists every task, notice, note and corrective action with its events; search by number, words (normalised Arabic), department, employee, type, state and period. Export through the core export builder (Excel; PDF as the printable page the builder gives): `gov.tasks`, `gov.notices`, `gov.notes`, `gov.actions`, `gov.targets` — permission resource `governance.reports` (Governance and the executive).

## 15. Slices (stacked: `gov-g1` → `gov-g6`)

| Slice | Content | Tests | Shared files touched |
|---|---|---|---|
| **g1** | Module skeleton, roles, meta, menu, smoke rows; tasks §3 end to end (send, «مهامي», start, reply with proof, approve/return, computed state, reminders and overdue on working days); seed | every rule and refusal; 403 before 400; empty body → Arabic messages only; work source; reminder timing across a weekend and a holiday | `packages/shared/src/{permissions,numbering,notifications,settings,index}.ts`, `apps/api/src/{bootstrap,app,seed}.ts`, `apps/web/src/{router.tsx,shared/layout/AppShell.tsx,locales/ar/common.json}`, both department smoke tests, `docs/SPECS.md`, `CLAUDE.md` |
| **g2** | Notices and circulars §4: recipients, types, attachments, read status from notifications, circular → News | read state, recipients resolution, circular link, refusals | `modules/news/service.ts` (port `publishCircular`) |
| **g3** | Oversight notes and corrective actions §1.10; reminders and overdue | full cycle, refusals, alerts | — |
| **g4** | The one target store (`core/targets`) and Governance distribution, manager's change, versions, notifications, actuals, achievement and gap, low-performance alert | key uniqueness, versions, manager limits, actual sources, computed status, alert once | `apps/api/src/core/targets/*` (new core piece) |
| **g5** | The read-only hub with confidentiality, both dashboards, late-work alert, the log and exports, the executive's view | every read masked; legal and accounts excluded; module screens still 403; dashboards' numbers equal their lists | `modules/hr` read port for attendance compliance |
| **g6** | Takeover: Sales, CS, Procurement, IT, Marketing and Sustainability targets written and read through the core store; their collections carried over and no longer written | each module's existing target tests (adapted) + one record per cell across Governance and the module | the six modules' target services, seeds and tests |

## 16. Questions — options and recommendation (approved in advance: DECISIONS §34; a–c are the owner's decisions, every other answer «مؤقت حتى اعتماد المالك»)

- **Q1 Who sends tasks, notices and notes?** (a) Governance manager only; (b) every Governance member. **Rec (b)** — §2 gives the rights to «قسم الحوكمة».
- **Q2 Who approves completion?** (a) the task's sender; (b) any Governance member; (c) the manager only. **Rec (b)**, never his own reply; the approver is recorded.
- **Q3 One task, several responsible employees?** (a) one task per person; (b) one task, one number, a reply per person. **Rec (b)**; «مكتملة» when every reply is approved.
- **Q4 Responsible employees and «الإدارة»?** (a) any employee whatever the department chosen; (b) employees of the chosen department. **Rec (b)** — the dropdown filters the employees; a task for two departments is two tasks.
- **Q5 «حالة المهمة»:** computed as §5.2, «متأخرة» from the due date. **Rec** as written.
- **Q6 Proof:** (a) text only; (b) text and at least one file. **Rec (b)** — «إرفاق الرد وإثبات الإنجاز».
- **Q7 Return for completion:** **Rec** Governance may return a reply with a reason; the employee replies again; both stay in the history.
- **Q8 «يومين عمل»:** **Rec** a reminder when the due date is two working days away or less, and one overdue alert (responsible, sender, Governance manager); repetition empty (owner's value).
- **Q9 «مهامي»:** **Rec** through a work source, not a copy in core tasks.
- **Q10 Recipients:** **Rec** one or more employees, one or more departments, or every active account.
- **Q11 Read status:** **Rec** the recipient's notification `readAt` (opening the notice marks it; «تحديد الكل كمقروء» in the notification center counts as read).
- **Q12 Circulars in the portal:** **Rec** a «تعميم» to a department or everyone is published in News under «الحوكمة والرقابة» at once, linked, no second notification; to named employees it stays a notice.
- **Q13 Editing a sent notice:** **Rec** never; send a new one.
- **Q14 Note fields:** the spec names none. **Rec** §4.3 (kind from §2's wording).
- **Q15 Corrective-action reminders:** **Rec** the same two working days and one overdue alert (responsible, his department manager, the note's author).
- **Q16 Where the one target store lives:** (a) in the Governance module; (b) in the platform core, written by Governance, Business Development and the modules through one service. **Rec (b)** — no module owns another's targets.
- **Q17 Achievement with a minimum and a maximum:** **Rec** §8.4.
- **Q18 An actual without a source at that detail:** **Rec** shown as «لا يوجد مصدر للفعلي بهذا التفصيل»; never typed.
- **Q19 Low-performance alert:** **Rec** at period end below the minimum; during the period only with the owner's pace threshold (empty).
- **Q20 Late work alert:** **Rec** to Governance once per newly late item, daily.
- **Q21 The executive:** **Rec** reads the Governance dashboards, registers and targets; writes nothing.
- **Q22 Salaries:** not in the owner's exclusion list. **Rec** shown in HR reports read through the hub; flagged for the owner's eye.
- **Q23 Personal data in free text** (notes, message bodies): **Rec** free-text columns of customer conversations and communication logs are left out of the hub; other free text is shown as written.
- **Q24 HR goals:** **Rec** stay in HR (employee appraisal goals, not department targets).
- **Q25 SLA settings:** **Rec** stay settings of their modules (service times, not KPI targets).
- **Q26 Numbers:** `GTK`, `GNT`, `GON`, `TGT`.
- **Q27 Who may change the settings:** **Rec** the Governance manager.

## 17. Things that need your eye
- Q22 salaries: shown to Governance unless you exclude them.
- Target values and alert thresholds are empty until you give them (§4.5).
- The takeover (g6) changes six modules' target storage; their screens and numbers stay the same.

## 18. Acceptance
The walk in `docs/GOV.md` passes on `eayni_governance` (API 5400, web 5310); `pnpm wt:check governance` and CI are green on every `gov-*` branch; `docs/GOV_COVERAGE.md` has no 🔜 left without a reason.

## 19. Build log

- **infra** — `infra-governance` `b08126c` + `a416c29` + `3495106` (2026-12-08): the `governance` row in `scripts/wt.mjs` (prefix `gov-`, API 5400, web 5310, database `eayni_governance`), CI on `gov-*`, docs/WORKTREES.md; the check job's timeout 30 → 45 minutes with the same lines as `infra-deploy` `7110e00` (owner's note); `legal` and `governance` in `DEPARTMENT_CODES` (Legal's org-chart department `governance` renamed «الحوكمة والرقابة»). CI green (run 48052622701 on `3495106`); `main` fast-forwarded `8ea2e98..3495106` (the one merge approved in the prompt). `pnpm wt:new governance g1` from `erp-1-it` was refused («unknown department "governance"» — that branch's `wt.mjs` predates the row; nothing changed there), so it ran from the infra worktree (identical to `main`); its seed stopped once because the shared local MongoDB restarted and was run again (`seed done`).
- **docs** — `gov-g1` `e780f0e` (the GOV chapter verbatim, §1–§4 ours, the original PDF with its author metadata blanked, CLAUDE.md row, this plan, the coverage skeleton, the owner's prompt), `79d5f75` (DECISIONS §34) (2026-12-08).
- **g1** — `gov-g1` (2026-12-08): the department «الحوكمة والرقابة» (its members and manager get `gov_staff` / `gov_manager` by implication), tasks `GTK-…` with one or more responsible employees, replies with proof, approval or return by any member of Governance (never his own), «متأخرة» computed, reminders two working days before and one overdue alert (job `gov.taskReminders`), «مهامي» through the work source `gov_tasks`, settings edited by the Governance manager only, five sample tasks, the smoke rows. `pnpm wt:check governance`: lint ✓ typecheck ✓ API 101 files / 801 tests ✓; the web suite stopped on C19 (an Arabic list separator written in `TasksPages.tsx`) — fixed with the locale key `gov.common.sep`, and every `gov.task.*` notification type got its badge label (the centre showed the raw type); then lint ✓ typecheck ✓ web 17 files / 104 tests ✓ build ✓. Shared files: `app.ts`, `bootstrap.ts`, `core/settings/routes.ts` (the admin settings page refuses the Governance group — Q27), `seed.ts`, `seedGovernance.ts`, `test/govFixtures.ts`, `departments.smoke.test.ts`, web `common.json`, `router.tsx`, `AppShell.tsx`, `test/departments.test.ts`, shared `index.ts`, `notifications.ts`, `numbering.ts`, `permissions.ts`, `schemas/governance.ts`, `settings.ts`.
- **g2** — `gov-g2` (2026-12-08): notices `GNT-…` to employees, departments or everyone, one notification each, read state and time per recipient from the notification itself (Q11), a «تعميم» to a department or everyone published in News under «الحوكمة والرقابة» without a second notification (Q12), no edit after sending (Q13), «إشعاراتي من الحوكمة», three sample notices. `pnpm wt:check governance`: lint ✓ typecheck ✓ API 102 files / 809 tests ✓ web 17 files / 104 tests ✓ build ✓. Shared files: `modules/news/service.ts` (publish a circular), `departments.smoke.test.ts`, `seed.test.ts`, `seedGovernance.ts`, web `common.json`, `router.tsx`, `AppShell.tsx`, `test/departments.test.ts`, shared `notifications.ts`, `numbering.ts`, `schemas/governance.ts`.
- **g3** — `gov-g3` (2026-12-08): oversight notes `GON-…` (مخالفة / ملاحظة إدارية) on a department, its manager told; corrective actions to an employee of that department with a deadline never before today, reply with proof, close or return with a reason, the note closed when every action is; reminders two working days before and one overdue alert to the responsible, his manager and the note's author (job `gov.actionReminders`, Q15); two sample notes, one action past its deadline. `pnpm wt:check governance`: lint ✓ typecheck ✓ API 103 files / 819 tests ✓ web 17 files / 104 tests ✓ build ✓. Shared files: `departments.smoke.test.ts`, `seed.test.ts`, `seedGovernance.ts`, web `common.json`, `router.tsx`, `AppShell.tsx`, `test/departments.test.ts`, shared `notifications.ts`, `numbering.ts`, `schemas/governance.ts`.
- **g4** — `gov-g4` (2026-12-08): the one target store `core/targets` (Target + append-only TargetVersion, `TGT-…`), distribution by year, period, department, site (answer c) and classification, one target per cell (Q16); the department manager's change of his own bounds with a reason, Governance told (answer a); actuals read from the owning module, achievement and gap computed on read (Q17), «لا يوجد مصدر للفعلي بهذا التفصيل» (Q18); daily low-performance alert `gov.lowPerformance` (Q19); three sample targets. `pnpm wt:check governance`: lint ✓ typecheck ✓ API 104 files / 826 tests ✓ web 17 files / 104 tests ✓ build ✓. Shared files: new `core/targets/` and shared `schemas/targets.ts`; `departments.smoke.test.ts`, `seed.test.ts`, `seedGovernance.ts`, `test/govFixtures.ts`, web `common.json`, `router.tsx`, `AppShell.tsx`, `test/departments.test.ts`, shared `index.ts`, `notifications.ts`, `numbering.ts`, `schemas/governance.ts`, `settings.ts`.
- **g5** — `gov-g5` (2026-12-09): «لوحة متابعة الأداء» (month, quarter, year; Governance, Finance as the executive sees it, the administrative and operational counts read through `ports.ts`, the period's targets; every card opens its list), «لوحة الالتزام» per department and employee, the read-only hub (departments, their reports run read-only and audited with personal columns left out, salaries kept — Q22, conversation free text left out — Q23, Legal's reports and the accounts register never listed — answer b; employees with nothing personal), daily late-work alert `gov.lateWork` (Q20), «السجل والتقارير» with Excel and PDF exports. Checks (lint, typecheck, test, build run directly — `wt:check` stopped at its `git fetch` while GitHub was unreachable): lint ✓ typecheck ✓ API 105 files / 835 tests ✓ web 17 files / 104 tests ✓ build ✓. Shared files: `departments.smoke.test.ts`, web `common.json`, `router.tsx`, `AppShell.tsx`, `test/departments.test.ts`, shared `notifications.ts`, `schemas/governance.ts`.
