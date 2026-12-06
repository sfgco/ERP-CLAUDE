# IT module [IT] — plan, data model, takeover of the thin stages and open questions

Written 2026-12-06 on `it-it1` from the whole `# IT — التقنية` chapter of `docs/SPECS.md` (§7.1–§7.6 and the closing note «ذكر الاشتراكات مع الميزانية على كل جهاز ان وجد», checked against `docs/specs/originals/it.pdf`), the parts of EP (§9), HR (§3.3, §3.10), CS (§6.7), FIN (§8, §11, §12), PRC (§3, §5) and OPS (§2.3) that name this department, `CLAUDE.md`, `docs/WORKTREES.md`, `docs/DECISIONS.md` (§3, §4, §8, §11.8, §16, §22 H3b note 3, §27, §29, §30, §31) and the code where IT's work already happens (listed file by file in §2). The owner approved the recommendations in advance (prompt of 2026-12-06, `docs/prompts/it.md`); every answer is recorded in DECISIONS §32 as «مؤقت حتى اعتماد المالك».

Conventions: Arabic labels in «…» are verbatim from the spec and go into the `ar` locale unchanged. Money is integer halalas. Everything the spec leaves open (target times, alert days, maintenance intervals, backup frequency, review frequency, KPI targets) is a setting that **ships empty**; nothing is flagged, late or alerted on an empty rule (the standing rule of DECISIONS §28–§31). The department code is `it` (DECISIONS §3 seeds it as «التقنية»). Sample data is invented; no real employee, supplier, number, IBAN, phone, address, account name or access detail enters the repository — access to systems is described in general terms only.

Three rules run through the whole plan:
- **One record per real thing.** An IT request is the portal ticket addressed to «التقنية» (`TKT-…`) — no second number; a Customer Service transfer to IT stays CS's record (`TRF-…`); the IT step of an end of service stays on HR's record (`EOS-…`); a vendor is one party; a device is one asset, and who holds it is HR's custody row that points to it.
- **IT never approves money.** Contract values, subscription costs and project budgets are the approved or agreed figures IT records for planning; every payment is a Finance request (FIN §3, FIN §11 «التقنية: الاشتراكات، الأجهزة، الصيانة، عقود الموردين») linked to the IT record, and every «مصروف فعلي» shown in IT is read from Finance (golden rule 5). The system admin has no financial approval right (FIN §12).
- **Platform security data is read, never copied.** The security panel reads the platform's own login log, sessions, audit, users, roles and settings; IT adds only what the platform does not record (backups, vulnerabilities and incidents, access reviews).

## 1. Scope

In scope (IT §7.1–§7.6 and the closing note): the support requests of employees with IT's own fields, states, rating and KPIs; IT projects with tasks, progress, budget, blockers, risks, requirements, tests, deliverables and management approval; the device and technical-asset register with holders, locations, warranty, status, maintenance and cost, and subscriptions with their budget per device; vendors and technical contracts with response time, status and rating; systems and platforms with their updates; networks and infrastructure per branch and operating site, outages; security and access (backups, vulnerabilities, incidents, access reviews, the platform's own security facts); the dashboard (summary and eight panels), the KPIs of §7.1, §7.2 and the §7.4 table, and reports; and the takeover of everything in §2.

Out of scope (and where it lives): paying or approving any amount (Finance — built); the party master's tax and bank data (Finance — built); buying devices (Procurement — built; IT receives what it bought); user accounts, roles and settings themselves (core admin — built; IT reads them); the employee file and custody records (HR — built; IT writes custody rows only through HR's functions); a monitoring agent that measures uptime automatically, a network scanner, a password vault and a remote-management tool (no spec asks for them; outages are recorded by people).

## 2. What already does IT's work — taken over on the same record, never copied

### 2.1 The code, file by file

1. **Portal tickets addressed to «التقنية»** — `apps/api/src/modules/tickets/` (`model.ts`, `service.ts`, `routes.ts`, `index.ts`), `core/workflow/defaults.ts` (`TICKET_IT_WORKFLOW`, type `ticket_it`, v2: EP §9.4's eight states plus «متعثر» with `stall` / `resume`), `packages/shared/src/schemas/tickets.ts` (`DEFAULT_TICKET_DEPARTMENT_FIELDS.it`: `itType` «عطل، صلاحية، جهاز، شبكة، برنامج» and `priorityLabelsAr` «عاجل، مرتفع، متوسط، منخفض»), settings `tickets.departmentFields`, `tickets.staffQueueDepartments`, `tickets.remindAfterBusinessDays` (3), `tickets.autoCloseAfterBusinessDays` (5), `tickets.reopenWithinDays` (10). A ticket already carries every §7.1 field: `number` (`TKT-…`) «رقم الطلب», the requester and his department «مقدم الطلب / القسم», `fields.itType` «نوع الطلب», `body` «وصف المشكلة», `priority` «الأولوية», `createdAt` «تاريخ الطلب», `processingStartedAt` «تاريخ المعالجة / وقت بدء الحل», `state` «حالة الطلب», `rating` «تقييم الخدمة» (DECISIONS §8, §16). The append-only `TicketAction` log, the department queue, claim / assign / reassign, the requester-only close with rating, reminders and auto-close (job `tickets.followups`), record access and the task-source resolver `ticket` all exist. Web: `/tickets`, `/tickets/:id`, the team queue. Seed: `seedTickets.ts` already raises IT tickets.
2. **Customer Service transfers to IT** — `modules/cs/transfers.service.ts`, `model.ts` (`CsTransfer`, `TRF-…`, log `CsEvent`), `workflows.ts` (`cs_transfer`: the receiving side `start`, `ask_cs`, `complete` (needs the result), `return_misrouted`; the CS side `answer`, `send_back`, `close`, `withdraw`), `access.ts` (`membersOf`, `managersOf`), `routes.ts` (`/cs/transfers…`), `opsPort.ts` (the port Operations uses). `it` is in `cs.transferDepartments` and `cs.transferTopics.it` («مشاكل التطبيق، الحسابات، تسجيل الدخول والأعطال»); receiving is by department membership (DECISIONS §27). Web: «الوارد من خدمة العملاء» `/incoming/cs` and `/cs/transfers/:id`. Events `cs.transfer.*` and notifications `cs.transfer.*` exist; job `cs.transfers.overdue`.
3. **The IT step of an end of service** — `modules/hr/offboarding.service.ts` (`onApproved` opens a task in the IT department with `source.type = offboarding`, fills `custodyChecklist`, publishes `hr.offboarding.it_requested`, notifies `offboarding.it_task` to `IT_ROLES = ['it_staff','system_admin']`; `confirmItClosure` closes the task, sets `steps.it_closure`, audits `it.offboarding`, publishes `hr.offboarding.it_confirmed`), `offboarding.routes.ts` (`itOffboardingRouter`: `GET /it/offboarding`, `POST /it/offboarding/:id/confirm` with `{note?, assetsReturned}`), mounted at `app.ts` `/it/offboarding`; web `pages/it/OffboardingPage.tsx`, route `/it/offboarding` and menu item `nav.itOffboarding` in the HR group (DECISIONS §22 H3b note 3).
4. **HR custody** — `modules/hr/model.ts` `Custody` (`employeeId`, `itemName`, `assetTag`, `serialNumber`, **`assetId` kept empty for IT**, `issuedAt`, `issuedBy`, `returnedAt`, `condition`, `notes`, `attachmentId`), routes `GET|POST /hr/employees/:id/custody`, `POST …/custody/:cid/return` (`hr.custody`, HR roles only; the employee sees his own), the end-of-service custody step `returnCustodyStep` (an unreturned item becomes a settlement deduction); web the custody tab of the employee file (DECISIONS §11.8).
5. **The roles that already exist** — `it_staff` «موظف التقنية» in `core/rbac/defaults.ts` (grant `it.offboarding` view/edit), implied for every IT member by `DEPARTMENT_MEMBER_IMPLIED_ROLES.it` (`packages/shared/src/permissions.ts`); `system_admin` holds `it.offboarding` too. `DEPARTMENT_MANAGER_IMPLIED_ROLES` has no IT entry; the IT department manager today holds `department_manager` only.
6. **Supplier parties and Procurement's suppliers** — `core/parties/` (`Party` with role `supplier`; created and edited by Finance; bank data behind its own approval), `modules/procurement/quotes.model.ts` (`PrcSupplierProfile` — contacts, what the supplier supplies; `PrcSupplierRequest` «طلب إضافة مورد»), `suppliers.service.ts` (`searchSupplierParties`, `createSupplierRequest`) (FIN §8, PRC §3, DECISIONS §31 Q15).
7. **Finance's department requests for IT expenses** — `modules/finance/requests.*` (`FinRequest`, `FRQ-…`; types `supplier_invoice`, `operating_expense`, `subscription`, …; raised by the department manager or his delegate; `projectRef` to a registered record type, `FIN_PROJECT_REF_TYPES` — no IT type yet), `share.ts` `spentFacts({departmentId?, projectRef?})` (the approved and paid amounts, read-only), `ports.ts` / `sources.ts` (FIN §3, §11, DECISIONS §29).
8. **Procurement's purchase requests and receipts for devices** — `modules/procurement/model.ts` (`PrcRequest`, `PRQ-…`, type `devices` «أجهزة»), `orders.model.ts` (`PrcOrder` `PO-…` with lines and unit prices; `PrcReceipt` append-only with accepted quantities), `orders.service.ts` (event `procurement.receipt.recorded` with order, receipt and lines — no subscriber yet), the registry pattern for Operations' containers (`registryType` on an order line, `recordRegistryReceipt`, `openRegistryOrders`) (PRC §5, DECISIONS §31 Q18).
9. **The tasks store** — `core/tasks/` (`Task` with `source {type, id, label}`, `TaskEvent`; `createSystemTask`, `registerTaskSourceResolver`, `registerWorkSource`); `TASK_SOURCE_TYPES` in `packages/shared/src/schemas/tasks.ts` (no IT type; HR writes `offboarding` directly).
10. **What the platform already logs for the security panel** — `core/auth/model.ts` `LoginLog` (sign-in success and failure, locks, second-factor events, sign-out, session revoked / expired, password changes; per user at `GET /users/:id/login-log`, no global list), `Session` (own sessions only at `/auth/sessions`; an admin revokes all of a user's sessions by disabling him or resetting his password or second factor), `core/audit/` (`AuditLog`, `GET /audit`, append-only), `core/settings/` (`auth.*` settings; changes alert the system admins), `core/auth/usersRoutes.ts` (users, roles, status), `core/notifications/alerts.ts` (`security.alert` on role changes, second-factor resets, `auth.*` changes, workflow changes, failed outbox), `core/outbox/` (failed / unhandled events). Web: `/admin/users`, `/admin/settings`, `/admin/audit`, `/admin/outbox`.
11. **Other places that already name IT** — `DEPARTMENT_CODES` (`it`), `ops/stage.ts` (the bootstrap system admin sits in the IT department), `core/openapi/service.ts` (the `it` prefix), Procurement's department pickers.

### 2.2 The takeover table — one record per real thing

| Real thing | The record (owner, number) | What IT adds (no second number) | How IT acts |
|---|---|---|---|
| An employee's IT request (IT §7.1) | the ticket `TKT-…` addressed to «التقنية», workflow `ticket_it` (tickets) | its `itCases` file (linked device and system, IT notes) + IT's word for the state | the tickets port → the ticket's own transitions, claim and assignment |
| A customer's technical problem sent by CS | the transfer `TRF-…` (CS) | its `itCases` file | the CS port → `transferAction` / `assignTransfer` |
| Closing a leaver's accounts | the end of service `EOS-…`, step «إغلاق الحسابات والصلاحيات» (HR), with its task | its `itCases` file: the checklist of accounts, the devices still held | the HR port → `confirmItClosure`; the task closes as today |
| Who holds a device | HR's custody row (`Custody`, with `assetId`) | nothing — IT's asset shows it | the HR port → open / close the custody row |
| A device or technical asset | `itAssets` `ITA-#####` (IT — new; nothing records it today) | — | IT |
| A vendor (hosting, development, maintenance, internet) | the supplier party (Finance's master) and Procurement's profile | `itContracts` `ITC-…` on that party | read-only search; a missing party → «طلب إضافة مورد» |
| Paying a contract, a subscription, a repair or a project cost | Finance's request `FRQ-…` (or the invoice on a Procurement order) | the link (`projectRef` to `it_contract` / `it_subscription` / `it_project`) | the IT manager raises it in Finance as today; IT reads `spentFacts` |
| Buying a device | Procurement's request `PRQ-…`, order `PO-…`, receipt | the asset registered from the received line | read-only queue from Procurement's receipts |
| A project task | the core task `TSK-…` with `source.type = it_project` | — | the tasks store |
| A sign-in, a session, an audit row, a role change | the platform's own logs | nothing stored — read for the panel | read-only |

Nothing in this table is copied into IT except read copies of the source's list fields on `itCases` (refreshed from the port), the same as `prcCases` and `finCases`.

## 3. Data model (all in `modules/it/`, schemas in `packages/shared/src/schemas/it*.ts`)

**3.1 `itCases` — IT's file over any source (the takeover).** Unique on `sourceType` (`ticket` | `cs_transfer` | `offboarding`) + `sourceId`. The source row (number, title, requester and his department, the source's state and its label, priority, assignee, dates) is **read live through the source's port, never copied** (as built in it1); IT's own fields: the linked asset(s) and system (for «أكثر الأعطال» and «تكرار الأعطال»), «ملاحظات التقنية», the offboarding checklist (accounts closed, one tick per item of `it.offboarding.checklist`), and nothing else — «متأخر» is computed when read, from the targets and the source's own dates. **No number and no state of its own** — the `prcCases` / `finCases` / `opsJobs` method (DECISIONS §28 Q1, §29 Q2, §31 Q1). `itEvents` is the append-only log of IT's actions on a file (who, when, what, note).

**3.2 `itAssets` — «الأجهزة والأصول التقنية» [IT §7.3].** `number` («رقم الأصل»: `ITA-#####`, own counter, no year; an imported device keeps the tag already on it, unique — §11 Q11), `typeCode` («نوع الجهاز» from `it.assetTypes`: «كمبيوتر، لابتوب، طابعة، شاشة» plus the network kinds of §7.6 — «جهاز شبكة / راوتر»، «نقطة اتصال Wi-Fi»، «كاميرا مراقبة»، «خادم» — editable, provisional), brand and model, `serialNumber` («الرقم التسلسلي», unique per type), `status` («الحالة»: «يعمل، يحتاج صيانة، تالف» verbatim), holder («الموظف المستلم / المستخدم الحالي» — a read copy of HR's open custody row for this asset), location («الموقع / الفرع أو موقع التشغيل» — a branch or an operating site of the org chart), `receivedAt` («تاريخ الاستلام»), `warrantyStart` / `warrantyEnd` («الضمان»), cost («التكلفة / تكلفة الأصل» — §11 Q15: the Procurement order line's unit price when it came through Procurement, else «التكلفة المسجلة» typed by the IT manager and labelled so), source (`prc_receipt` with the order, receipt and line, or `manual` / `import`), notes, files, `retiredAt` / reason (§11 Q12). Status, holder and location change only by a movement.

**3.3 `itAssetMovements` — append-only.** Kind (`registered`, `assigned`, `returned`, `moved`, `status`, `retired`), from / to (holder, location, status), the HR custody id it opened or closed, reason, condition on return, who, when. The asset's status, holder and location are read copies of its last movements (the container registry's rule, DECISIONS §28 Q3).

**3.4 `itMaintenance` — «سجل الصيانة السابقة», append-only.** Asset, kind («وقائية» / «تصحيحية»), date, description, who did it (an IT member or a vendor party / contract), the ticket it answered, outcome, the cost as the invoice states it (information — paid through Finance), files. A correction is a new row that supersedes the old one.

**3.5 `itSubscriptions` — the closing note «الاشتراكات مع الميزانية على كل جهاز».** Name, kind (ترخيص برنامج، خدمة سحابية، دعم فني، أخرى — editable), vendor (party) and contract, period (شهري / سنوي), the agreed cost per period, start and renewal date, the devices it covers (`assetIds`) and the **budget per device**: the cost split equally over the devices, or a figure typed per device (§11 Q21); state (ساري / منتهي) computed from the dates. Shown on each device's page; spending goes through Finance requests linked to the subscription.

**3.6 `itContracts` — «الموردون والعقود التقنية» [IT §7.4].** `number` (`ITC-YYYY-#####`), supplier party («اسم المورد / الشركة» — the party master, FIN §8), `serviceCode` («الخدمة»: «استضافة، تطوير، صيانة» plus «إنترنت» for §7.6 internet and maintenance contracts — editable), «مسؤول التواصل / ممثل الشركة» (name, job, phone, email as a snapshot on the contract), «قيمة العقد / التكلفة» (the agreed value), «تاريخ البداية / تاريخ الانتهاء», «مدة الاستجابة / حسب الاتفاق» (text plus optional hours), the branches / sites it covers, the signed file and attachments, `previousContractId` for a renewal; «حالة العقد» («ساري، منتهي، يحتاج تجديد») computed (§11 Q18). `itContractRatings` — append-only «تقييم المورد» rows: «جودة الخدمة» and «الالتزام» from 1 to 5, note, who, when (§11 Q20).

**3.7 `itSystems` — «الأنظمة والمنصات» [IT §7.5] and the services of §7.6.** Name, kind («نظام داخلي، منصة، موقع إلكتروني، تطبيق، خدمة سحابية، استضافة، خط إنترنت» — editable), owner (an IT member), vendor contract, hosting (text, or the server asset), branches / sites it serves («الأنظمة المرتبطة بالمواقع التشغيلية», «شبكة الإنترنت في كل فرع»), version, importance (حرج / عادي), notes. Its state («يعمل» / «متوقف») is computed from open outages — never typed. `itSystemUpdates` — append-only «التحديثات»: date, version, description, planned downtime, who.

**3.8 `itOutages` — «الأعطال والانقطاعات» [IT §7.6].** `number` (`OUT-YYYY-#####`), kind (انقطاع إنترنت، عطل شبكة، توقف خادم، توقف نظام، انقطاع كهرباء، أخرى — editable), what it hit (systems, assets, branch / site), start and end (open until ended), cause, actions taken, the tickets it produced, the vendor contract called and when the vendor answered (against «مدة الاستجابة» when it has hours). Append-only updates; ending needs the cause.

**3.9 Security [IT §7.5 «الأمن والصلاحيات / الوصول والنسخ الاحتياطي والحوادث»].** `itSecurityItems` (`SEC-YYYY-#####`): kind «ثغرة أمنية» / «حادثة أمنية», title, severity («حرجة، عالية، متوسطة، منخفضة»), found at and how, the systems / assets hit, owner, state («مفتوحة، قيد المعالجة، مغلقة» — closing needs what was done), append-only updates. `itBackups` — append-only log of backup runs per system: date, kind (كامل / تزايدي), result (ناجح / فاشل), restore test and its result, who, note. `itAccessReviews` — append-only reviews: date, scope (a system, a role, a department or every account), reviewer, findings, accounts disabled or roles removed (as text — the change itself is made in the admin screens and audited there), next review date. The platform's own facts are read, not stored: sign-ins and failures, locked accounts, active sessions, accounts without the second factor among the roles that need it, role changes, security alerts, failed outbox events, and accounts of employees whose service ended that are still active.

**3.10 `itProjects` — «إدارة المشاريع» [IT §7.2].** `number` (`ITP-YYYY-#####`), «اسم المشروع», «وصف المشروع / الهدف من المشروع», «مدير المشروع / المسؤول عن التنفيذ» (a user), the requesting department (optional), «تاريخ البداية», «تاريخ التسليم / الموعد المعتمد», «الميزانية / التكلفة المعتمدة» (the approved figure — §11 Q9), «نسبة الإنجاز / الإنجاز الفعلي» (computed from the tasks, or entered with a reason — §11 Q8), «المهام» (the core tasks store with `source.type = it_project`), «المعوقات» and «المخاطر» (embedded rows with state and append-only history), «المتطلبات» (a checklist: «تم توفيره» or not — the KPI «هل توجد متطلبات لم يتم توفيرها؟»), «الاختبارات» (test records: date, scope, result, files — «هل تم اختبار النظام قبل إطلاقه؟»), «المخرجات» (deliverables: title, due, delivered at, files, and «الاعتماد / قبول الإدارة للمخرجات»: approved / returned with a reason, by whom, when — §11 Q7), state (§11 Q10). `itProjectEvents` — append-only log.

**3.11 Settings (group «التقنية»).** `it.support.targetHours` (per priority — **empty**) · `it.assetTypes` (provisional list) · `it.assets.warrantyAlertDays` (**empty**) · `it.assets.preventiveIntervalDays` (per type — **empty**) · `it.contracts.services` (list) · `it.contracts.renewalAlertDays` (**empty**) · `it.subscriptions.kinds` · `it.subscriptions.renewalAlertDays` (**empty**) · `it.systems.kinds` · `it.outages.kinds` · `it.infra.camerasOwnedByIt` (provisional on) · `it.backups.expectedEveryDays` (per system — **empty**) · `it.accessReviews.everyDays` (**empty**) · `it.offboarding.checklist` (provisional list) · KPI targets (**empty**).

**3.12 The ports.** `ItSourcePort` (`rows`, `detail`, `act`) shaped like `PrcSourcePort` and `FinSourcePort`; three implementations in the source modules: `modules/tickets/itPort.ts`, `modules/cs/itPort.ts`, `modules/hr/itPort.ts` (offboarding and custody). Towards Finance the module registers record resolvers for `it_project`, `it_contract` and `it_subscription` so a Finance request can link to them (`FIN_PROJECT_REF_TYPES`) and IT reads the spend through `modules/finance/share.ts` `spentFacts`. Towards Procurement it reads received device lines through `modules/procurement/share.ts`.

## 4. Workflow and states

### 4.1 The IT request — the ticket's workflow `ticket_it` (DECISIONS §8, §16), shown with IT §7.1's four words

| IT §7.1 «حالة الطلب» | The ticket's states underneath (EP §9.4 + «متعثر») | Note |
|---|---|---|
| «جديد» | «جديدة»، «قيد المراجعة» | in the department queue, nobody working on it yet |
| «قيد التنفيذ» | «قيد المعالجة»، «بانتظار معلومات من الموظف»، «معاد فتحها» | `processingStartedAt` = «تاريخ المعالجة / وقت بدء الحل» (first move to «قيد المعالجة») |
| «مكتمل» | «تم الحل»، «بانتظار تأكيد مقدم الطلب»، «مغلقة» | «تقييم الخدمة» is asked at «مغلقة», by the requester only |
| «متعثر» | «متعثر» | stall needs a reason; resume back to «قيد المعالجة» |

No state, transition or number of the ticket changes: the requester alone closes (with the rating) or reopens; the system reminds and closes after the DECISIONS §8 days; IT's screens show IT's word with the ticket's own state beside it (the mapping-table method of DECISIONS §25 Q3, §31 plan §4.3). «متأخر» is computed from `it.support.targetHours` (§11 Q3) and is never a state.

### 4.2 Customer Service transfers to IT and the IT step of an end of service
- A **CS transfer** addressed to «التقنية» (CS §6.7 «مشاكل التطبيق، الحسابات، تسجيل الدخول») keeps CS's states and number; IT's inbox is a second door to the receiving department's own actions (the CS port).
- The **end-of-service IT step** (HR §3.10.6, DECISIONS §22 H3b note 3) keeps HR's record and step: «تأكيد إغلاق الحسابات والصلاحيات» is HR's `confirmItClosure` reached through the HR port, now with IT's checklist ticked and «أُرجعت الأجهزة» computed from the employee's IT assets (§11 Q31). The IT task in «مهامي» closes with it, as today.

### 4.3 Assets, contracts, projects, outages, security items

| Record | States (verbatim where the spec gives them) | How they change |
|---|---|---|
| Asset | «يعمل، يحتاج صيانة، تالف» | a status movement with a reason; a corrective maintenance row may set «يعمل» again; «مستبعد» is the retirement flag, not a state (§11 Q12) |
| Contract | «ساري، منتهي، يحتاج تجديد» | computed from the end date and `it.contracts.renewalAlertDays`, or marked «يحتاج تجديد» by the IT manager (§11 Q18) |
| Subscription | «ساري / منتهي» | computed from the renewal date |
| Project | «مخطط، قيد التنفيذ، متوقف، مكتمل، ملغي» (the spec has none — MKT §7.1's words, §11 Q10) | the project manager or the IT manager moves it; «مكتمل» needs every deliverable approved |
| Deliverable | «قيد الإعداد، بانتظار الاعتماد، معتمد، مُعاد للتعديل» | the project manager submits; the executive approves or returns with a reason (§11 Q7) |
| Outage | «مستمر / انتهى» | ending needs the end time and the cause |
| Security item | «مفتوحة، قيد المعالجة، مغلقة» | closing needs what was done; reopening needs a reason |

### 4.4 Hand-off events (outbox) and notifications
Events: `it.case.updated`, `it.asset.registered`, `.assigned`, `.returned`, `.status_changed`, `.retired`, `it.maintenance.recorded`, `it.contract.created`, `.renewed`, `it.outage.started`, `.ended`, `it.security.opened`, `.closed`, `it.project.created`, `.deliverable_submitted`, `.deliverable_decided`, `.completed`. Subscribed: `procurement.receipt.recorded` (a device line received → the IT queue «أجهزة مستلمة بانتظار التسجيل»), `hr.offboarding.it_requested` (IT's file is opened at once). Notifications: device handed over / returned (to the employee); a device line received from Procurement (to the IT manager); a deliverable waiting for approval (to the executive) and its decision (to the project manager); an outage started and ended (to the IT department); a critical vulnerability opened (to the IT manager and the system admins); warranty, contract and subscription renewals, preventive maintenance due — only once their days have values.

## 5. Permissions and segregation of duties [IT §7, FIN §12]

### 5.1 Roles
`it_staff` «موظف التقنية» — implied for every active member of the department `it` (already so since H3b, DECISIONS §22 note 3; the role stays in `core/rbac/defaults.ts` where H3b put it, and the module adds its grants to it in `bootstrap.ts` — `IT_STAFF_GRANTS`). `it_manager` «مدير التقنية» — implied for its department manager (the `DEPARTMENT_MANAGER_IMPLIED_ROLES` mechanism of DECISIONS §20). The same people who hold the IT seat today keep it.

### 5.2 Who does what

| Actor | May | May not |
|---|---|---|
| Any employee | raise IT requests as tickets, follow them, give the rating, close or reopen their own; see the devices they hold in «عهدي» (HR's custody list) | see other people's requests, the register, contracts or the security panel |
| «موظف التقنية» | the IT inbox (take, work, stall, resume, resolve tickets; act on CS transfers to IT and on end-of-service IT steps), IT's file of each, assets (register, hand over, take back, move, status, maintenance), subscriptions, systems and updates, outages, backups, security items, project tasks they are given | assign tickets (the manager), retire an asset, create contracts, approve deliverables, edit settings, export reports, hand a device to himself, handle a ticket he raised |
| «مدير التقنية» | everything staff do, plus: assign, retire assets, import assets, contracts and ratings, projects (create, budget, submit deliverables), access reviews, settings, KPI targets, reports | approve deliverables of a project he manages (the executive approves), approve or pay any amount |
| «الإدارة التنفيذية» | read everything; **approve or return project deliverables** («قبول الإدارة للمخرجات») | edit records |
| System admin | the security panel and access reviews (he runs the accounts), settings of the IT group; the end-of-service IT step as today | any financial approval (FIN §12); the register's edits unless he is also an IT member |
| «المالية» | link its requests to IT contracts, subscriptions and projects; nothing else changes | edit IT records |
| Department managers | see the IT requests of their department's employees (the ticket rule), raise FIN §3 / PRC §2 requests for devices as today | edit IT records |

Checks key on role codes in the services, never on grants alone; a record outside the caller's reach answers 404; **every write checks the right before the body (403 before 400)** (DECISIONS §30 walk fix 5).

### 5.3 Segregation of duties
1. The requester of a ticket never works it (the ticket rule; an IT member's own request is worked by another member).
2. Nobody hands a device to himself or records the return of a device he holds; another IT member does.
3. The project manager never approves his own deliverables; the executive approves.
4. IT holds no `approve` right on money; contract values, subscription costs and budgets are information; spending is Finance's request with its own rules.
5. Whoever opened a security item may close it, but closing needs what was done; an access review records its reviewer, who is never one of the accounts reviewed (the reviewer's own access is reviewed by another).

## 6. Screens and menu

| Area | Screens |
|---|---|
| الدعم الفني | `/it/support` — one inbox over the three sources (IT's four words with the source's state beside them, type, priority with IT's labels, requester and department, assignee, «تاريخ الطلب», «تاريخ المعالجة», «متأخر» only with a target, rating); filters; the file page `/it/support/:sourceType/:id` (the source's data and history, IT's file, the actions open to the viewer) |
| الأصول والأجهزة | `/it/assets` (register, filters by type, status, location, holder, warranty), `/it/assets/:id` (data, holder and movements, maintenance log, subscriptions and the budget per device, tickets), `/it/assets/new`, import, «أجهزة مستلمة بانتظار التسجيل»; `/it/subscriptions` |
| الموردون والعقود | `/it/contracts`, `/it/contracts/:id` (status, contact, value, response time, ratings, Finance's spend) |
| الأنظمة والبنية التحتية | `/it/systems` (systems and services with updates and availability), `/it/infrastructure` (one card per branch and operating site: internet, network devices, Wi-Fi, cameras, servers and hosting, site systems, outages, contracts), `/it/outages` |
| المشاريع التقنية | `/it/projects`, `/it/projects/:id` (data, budget vs Finance's spend, progress, tasks, blockers, risks, requirements, tests, deliverables and approval) |
| الأمن والصلاحيات | `/it/security` (the platform's facts, vulnerabilities and incidents, backups, access reviews) |
| لوحة التحكم والتقارير | `/it` (summary and the eight panels), `/it/reports`, `/it/settings` |
| (existing) | `/it/offboarding` stays and opens the same files as the inbox; `/tickets/:id` stays for the requester |

Menu group «التقنية» for the two IT roles, the executive (read) and the system admin (security). Arabic-first, right-to-left, the inbox and the asset hand-over usable on a phone.

## 7. Dashboard, KPIs and reports

### 7.1 Dashboard [IT §7.5] — a summary and eight panels, each card counted with the filter of the list it opens

| Panel (IT §7.5) | Cards |
|---|---|
| «ملخص الأداء والطلبات والأعطال والمشاريع» | open requests, late requests (only with targets), open outages, projects in progress, devices needing maintenance, open security items |
| «الدعم الفني (طلبات الموظفين والأعطال والصيانة)» | requests by IT word, by type, by priority; unassigned; average time to process; average rating; maintenance rows this period |
| «الأصول والأجهزة (الأجهزة والعهد والضمانات)» | devices by type and status; held vs in stock; warranties ending (with days) and ended; devices waiting registration from Procurement |
| «الأنظمة والمنصات / الأنظمة الداخلية والتحديثات» | systems by kind and state; updates this period; availability per system |
| «المشاريع التقنية / الخطط والمهام والإنجاز والتسليم» | projects by state; off schedule; late tasks; requirements not provided; deliverables waiting approval |
| «الشبكات والبنية التحتية / الفروع والاتصالات والخوادم» | per branch / site: internet lines, network devices, servers; outages this period |
| «الأمن والصلاحيات / الوصول والنسخ الاحتياطي والحوادث» | failed sign-ins, locked accounts, accounts without the second factor where required, open vulnerabilities by severity, incidents, last backup per system, last access review |
| «الموردون والعقود / الشركات والتكاليف والعقود» | contracts by state; ending soon (with days); agreed value of active contracts; Finance's spend on IT contracts this period |
| «التقارير ومؤشرات الأداء / قياس الأداء والتأخير والإنجاز» | the KPI cards of §7.2 with their targets (empty) and drill-downs |

The executive reads all; the system admin sees the security panel; IT staff see every panel but the security panel's account facts.

### 7.2 KPIs — every one with its source and formula; targets empty (`it.kpi.*`, core KPI registry)

| # | KPI | Spec | Source | Formula (period = the chosen month unless said) |
|---|---|---|---|---|
| K1 | «متوسط الوقت اللازم لمعالجة الطلب» = «متوسط وقت حل المشكلة» | §7.1, §7.4 | tickets to IT (port) | mean of (first «تم الحل» − creation) in hours over requests resolved in the period; the time to start («تاريخ المعالجة» − creation) beside it |
| K2 | «أكثر الأعطال» | §7.1 | tickets + IT's file | requests of the period counted by «نوع الطلب», and by linked device type and device — top five |
| K3 | «هل توجد طلبات متأخرة؟» / «نسبة الطلبات المتأخرة» | §7.1, §7.4 | tickets + `it.support.targetHours` | open requests past their priority's target now, and resolved requests of the period that took longer than the target ÷ resolved requests; **empty while the target of that priority is empty** |
| K4 | «هل يتم إغلاق الطلب بعد التأكد من المشكلة؟» | §7.1 | tickets | requests closed by the requester (with rating) ÷ requests closed in the period; the auto-closed beside it |
| K5 | «نسبة إغلاق الطلبات» | §7.4 | tickets | requests received in the period that reached «مكتمل» ÷ requests received in the period |
| K6 | «تكرار الأعطال» | §7.4 | tickets + IT's file | fault requests («عطل») on a device that had another fault request in the period ÷ fault requests linked to a device; the devices listed |
| K7 | «نسبة إنجاز المشاريع» | §7.4 | projects | projects completed (every deliverable approved) on or before «تاريخ التسليم» ÷ projects whose «تاريخ التسليم» fell in the period; average «نسبة الإنجاز» of open projects beside it |
| K8 | «جاهزية الأنظمة» | §7.4 | systems + outages | Σ over systems marked «حرج» of (period minutes − outage minutes inside the period) ÷ Σ period minutes |
| K9 | «نسبة إغلاق الثغرات الأمنية» | §7.4 | security items | vulnerabilities closed in the period ÷ vulnerabilities open at the start plus opened in the period |
| K10 | «رضا الموظفين» | §7.1, §7.4 | tickets | mean rating (1–5) of requests closed by the requester in the period, and the share rated 4 or 5 |
| K11 | «نسبة صيانة الأجهزة» | §7.4 | assets + maintenance + `it.assets.preventiveIntervalDays` | preventive maintenance done by its due date ÷ preventive maintenance due in the period; **empty while no interval is set** |
| P1 | «هل المشروع يسير حسب الجدول الزمني؟» | §7.2 | projects | per project: on schedule when «نسبة الإنجاز» ≥ the share of time elapsed between start and «تاريخ التسليم» and the date has not passed; count off schedule |
| P2 | «هل توجد مهام متأخرة؟» | §7.2 | core tasks with `source.type = it_project` | tasks past their due date and not done, per project |
| P3 | «هل توجد متطلبات لم يتم توفيرها؟» | §7.2 | projects | requirements not ticked «تم توفيره», per project |
| P4 | «هل تم اختبار النظام قبل إطلاقه؟» | §7.2 | projects | completed projects with a passing test recorded before completion ÷ completed projects |
| P5 | «هل تم تسليم المشروع واعتماده؟» | §7.2 | projects | projects whose every deliverable is delivered and approved; per project yes / no |

### 7.3 Reports («التقارير ومؤشرات الأداء»)
On the core export builder, scope taken from the user: support requests · assets · maintenance · devices held (custody) · subscriptions with the budget per device · contracts and ratings · systems and updates · outages and availability · projects · security items and backups.

## 8. Networks and infrastructure per branch and operating site [IT §7.6]

«خصوصاً أن الجمعية لديها فروع ومواقع تشغيلية وعمل ميداني» — one card per branch and per operating site of the org chart (HR §3.1), built from records that already have a location, so nothing is entered twice:

| IT §7.6 item | Where it is recorded | Shown on the card |
|---|---|---|
| «شبكة الإنترنت في كل فرع» | a system of kind «خط إنترنت» at the branch / site, with its provider contract | provider, type and speed (text), state from outages |
| «أجهزة الشبكة والراوترات» | assets of type «جهاز شبكة / راوتر» at the location | count, status |
| «نقاط الاتصال Wi-Fi» | assets of type «نقطة اتصال Wi-Fi» | count, status |
| «الكاميرات وأنظمة المراقبة إن كانت ضمن مسؤولية التقنية» | assets of type «كاميرا مراقبة» — only while `it.infra.camerasOwnedByIt` is on (§11 Q23) | count, status |
| «الخوادم والاستضافة» | assets of type «خادم» + systems of kind «استضافة» | list |
| «الأنظمة المرتبطة بالمواقع التشغيلية» | systems that name the site | list and state |
| «الأعطال والانقطاعات» | outages at the location or on its systems / devices | open and this period |
| «عقود الإنترنت والصيانة» | contracts of service «إنترنت» or «صيانة» that cover the location | state, end date |

No address, IP plan, password or account name is stored; access is described in general terms in the notes.

## 9. What waits for other modules or decisions

| Item | Waits for | Until then |
|---|---|---|
| Targets of resolution time, warranty and renewal alert days, preventive-maintenance intervals, backup frequency, access-review frequency, KPI targets | the owner's values (§11 Q3, Q16, Q18, Q26, Q27, Q29) | settings ship empty; nothing is flagged, late or alerted |
| Uptime measured by a machine | a monitoring tool (not in any spec) | outages are recorded by people; «جاهزية الأنظمة» is computed from them |
| Revoking one session of another user, a global sign-in log | core admin routes (none today) | the security panel reads the stores directly (read-only, IT manager and system admin); revoking stays in `/admin/users` (disable, reset password, reset second factor) |
| Devices bought through Procurement | Procurement in `main` | the queue reads Procurement's receipts; when Procurement is not there the queue is empty and manual registration works |
| Approved spend on IT contracts, subscriptions and projects | Finance raising requests with the new link types | «لا مصروف مسجّل في المالية» is shown |
| The asset of an employee who leaves for good | HR's end of service (built) | — |
| «الكاميرات وأنظمة المراقبة إن كانت ضمن مسؤولية التقنية» | the owner's word on whose responsibility they are | `it.infra.camerasOwnedByIt` on, provisional |
| Moving the HR group's `/it/offboarding` menu item into «التقنية» | — | done in it1; the route stays so links in old notifications still open |

## 10. Slices

Stacked branches `it-it1` → `it-it5`, each from the previous one (the Procurement method); each pushed after `pnpm wt:check it`; CI is not awaited between slices (owner's instruction) and every branch is green before the final report; nothing is merged into `main`. Each slice lists every shared file it touched and why, and adds one line to the build log (§14).

**it1 — roles, the IT inbox over the three sources (the takeover), IT's file, IT's words, target times [IT §7.1; EP §9; CS §6.7; HR §3.10.6]**
Builds: the module, `it_manager` implied for the IT department manager and `it_staff`'s grants moved into the module; `itCases` + `itEvents`; the three ports (tickets, CS, HR offboarding); `/it/support` and the file page with the sources' own actions; IT's four words over the ticket states; `it.support.targetHours` (empty) and «متأخر»; IT's notes on a file; the offboarding checklist (`it.offboarding.checklist`) on the HR step; settings screen; seed (`seedIt.ts`); the department smoke rows.
Tests: the inbox lists each source once under its own number and state; IT's word for every ticket state; «متأخر» never with an empty target and correctly with one; a ticket action from the IT file is the ticket's transition (its action log, stage log, audit and notifications); the requester (an IT member) cannot work his own ticket; a CS transfer action is CS's; the offboarding confirmation is HR's and refuses an unticked checklist without a note; an ordinary employee, another department's manager and Finance get 403 on every IT route, before validation; the executive reads and gets 403 on writes; audit rows.
Shared files: `packages/shared` — `permissions.ts` (`DEPARTMENT_MANAGER_IMPLIED_ROLES.it`), `settings.ts` (group «التقنية»), `index.ts`, new `schemas/it.ts`; `apps/api` — `app.ts`, `bootstrap.ts`, `seed.ts`, `departments.smoke.test.ts`, `core/rbac/defaults.ts` unchanged (`it_staff`'s new grants are added in `bootstrap.ts`), **tickets folder** new `itPort.ts`, **CS folder** new `itPort.ts`, **HR folder** new `itPort.ts` only (the checklist lives on IT's file and its summary goes into the note HR's unchanged `confirmItClosure` records); `test/itFixtures.ts`; web — `router.tsx`, `AppShell.tsx` (an «التقنية» group; `/it/offboarding` moved there from the HR group), `locales/ar/common.json` (also the missing «المشتريات» label of the admin settings groups), `test/departments.test.ts`; `scripts/wt.mjs` (`seedIt.ts` and `test/itFixtures.ts` among IT's files).

**it2 — the asset register, custody, maintenance, devices from Procurement, subscriptions [IT §7.3, closing note; HR §3.3; PRC §5]**
Builds: `itAssets`, movements, hand-over and return through HR's custody functions, location moves, status, retirement, import (Excel), maintenance log, warranty facts and alerts (empty days), preventive intervals (empty), the queue of devices received through Procurement and their registration, subscriptions with the budget per device, the asset link on IT's file, «أُرجعت الأجهزة» computed on the end-of-service step.
Tests: field validations; number series and imported tags unique; serial unique per type; status only by movement; movements append-only (no update / delete route); hand-over creates the HR custody row with `assetId`, return closes it, and the employee sees it in «عهدي»; nobody hands a device to himself; only the manager retires or imports; registration from a Procurement receipt never exceeds the accepted quantity and copies the order's unit price; no warranty or maintenance alert on empty days, one alert once days are set; the per-device budget sums to the subscription's cost; the offboarding step lists the employee's devices.
Shared files: `notifications.ts` (six `it.asset.*` / `it.subscription.renewal` types), `settings.ts` (five keys), `index.ts`, `schemas/it.ts` (`assetIds` on IT's file), new `schemas/itAssets.ts`; `numbering.ts` unchanged (the yearless `ITA` counter is the module's own, as containers' `CON`); **HR folder** new `itCustody.ts` (HR's custody functions IT calls) and `itPort.ts` («أُرجعت الأجهزة» computed); **Procurement folder** new `itShare.ts` (received device lines, read-only — `share.ts` unchanged); `subscribers.ts` (the receipt event); job registration in the module; locale, router, menu.

**it3 — vendors and contracts, systems and updates, networks and infrastructure, outages [IT §7.4, §7.5 «الأنظمة والمنصات», §7.6]**
Builds: `itContracts` on supplier parties with contact, value, response time, locations, renewal versions, computed status and renewal alerts (empty days), ratings; Finance links (`it_contract`, `it_subscription`) and the spend read from Finance; `itSystems` with updates and computed state; `itOutages`; the per-branch / site infrastructure page.
Tests: a contract needs a supplier party (a proposed name is refused with the way to ask Finance); status «ساري / منتهي / يحتاج تجديد» on dates and an empty setting; renewal links the old contract and never edits it; ratings append-only; a Finance request linked to a contract shows as its spend, and IT never types spending; a system is «متوقف» exactly while an outage on it is open; ending an outage needs the cause; the branch card counts what is recorded at that location; cameras hidden when the setting is off.
Shared files: `schemas/finance.ts` (two link types, `it_contract` and `it_subscription`; `it_project` comes with its resolver in it4), `numbering.ts` (`ITC`, `OUT`), `notifications.ts` (three types), `settings.ts` (five keys), `schemas/it.ts` (`systemIds` and `outageId` on IT's file), new `schemas/itInfra.ts`, `index.ts`; `apps/api` — `departments.smoke.test.ts`, `test/itFixtures.ts` (a Finance manager), the module's `roles.ts`; **Finance folder** none (resolvers and record access are registered by IT; `spentFacts` is read as is); web — locale (also `fin.projectTypes.it_contract` / `it_subscription`), router, menu, `test/departments.test.ts`.

**it4 — projects [IT §7.2]**
Builds: `itProjects` with tasks in the core store (`it_project` task source), computed or entered progress, budget against Finance's spend (`it_project` link), blockers, risks, requirements, tests, deliverables and the executive's approval, states and completion rule, the five §7.2 questions on the project page.
Tests: field validations; progress from tasks and the manual override with a reason; the project manager cannot approve his deliverables, the executive can, a return needs a reason; «مكتمل» refused while a deliverable is not approved; the five questions on fixtures; Finance's spend appears only from Finance's approved requests; another department's manager gets 403.
Shared files: `packages/shared` — `schemas/tasks.ts` (`it_project` task source), `schemas/finance.ts` (`it_project` link type «مشروع تقني»), `numbering.ts` (`ITP`), `notifications.ts` (two types), new `schemas/itProjects.ts`, `index.ts`; `apps/api` — `departments.smoke.test.ts`; `apps/web` — `lib/links.ts` (`it_project` and `it_contract` open their pages from a task or a Finance link), `test/departments.test.ts`, locale, router, menu.

**it5 — security and access, the dashboard, KPIs, reports, the walk [IT §7.5, §7.1, §7.2, §7.4 KPI table]**
Builds: the security panel (the platform's facts read from login log, sessions, users, roles, audit, security alerts, outbox), vulnerabilities and incidents, backups, access reviews; the dashboard (summary + eight panels) with drill-downs; the sixteen KPIs in the core registry with empty targets; the reports; `docs/IT.md` (the walk) and the coverage file completed.
Tests: each card equals the total of the list it opens, per role; each KPI on fixtures (and empty on empty rules); the security panel answers the IT manager and the system admin and 403 to IT staff for account facts and to everyone else; a security item closes only with what was done; backups and reviews append-only; export scope by role; the executive reads and cannot write.
Shared files: `numbering.ts` (`SEC`), KPI and export registrations, `notifications.ts`, locale, router, menu; **core** read-only helpers if the login log or sessions have no exported query (listed in the slice report).

## 11. Questions — options and recommendation (approved in advance: DECISIONS §32, every answer «مؤقت حتى اعتماد المالك»)

| # | Question | Options | Recommendation |
|---|---|---|---|
| Q1 | How is IT's existing work taken over? | (a) The ticket to «التقنية», the CS transfer to IT and the end-of-service IT step stay their modules' records with their numbers, states and logs; IT owns one file per source (`itCases`, no number, no state) and acts through ports. (b) A new IT request record copying the ticket. | **(a)** — the method of Operations, Finance and Procurement (DECISIONS §28 Q1, §29 Q2, §31 Q1); (b) would give the same request two numbers. |
| Q2 | IT §7.1 has four states, the ticket has eight plus «متعثر» | (a) Keep the ticket's states (DECISIONS §8) and show IT's four words over them by the table of §4.1, with the ticket's state beside. (b) Replace the ticket states for IT with the four. | **(a)**; «معاد فتحها» shows as «قيد التنفيذ». |
| Q3 | Target resolution times per priority | `it.support.targetHours` = hours from creation to «تم الحل», per priority («عاجل، مرتفع، متوسط، منخفض»). | **Empty** until you give them; nothing is late meanwhile; calendar hours (Riyadh). The time to start is shown as a fact, without a target. |
| Q4 | Who handles an IT request? | Unchanged ticket rules: IT staff take from the queue, the IT manager assigns and reassigns, the requester alone closes and rates; CS transfers to IT are received by the IT roles. | **Keep**. |
| Q5 | «أكثر الأعطال» and «تكرار الأعطال» | (a) By «نوع الطلب» and by the device linked on IT's file; repeated = a fault on a device that had another fault in the period. (b) A repeat window setting. | **(a)** — no value needed. |
| Q6 | «هل يتم إغلاق الطلب بعد التأكد من المشكلة؟» | Share of requests closed by the requester with a rating vs closed by the system after the DECISIONS §8 days. | **Measure it as K4**; auto-close stays. |
| Q7 | Projects — who approves deliverables («قبول الإدارة للمخرجات»)? | (a) The executive; (b) the IT manager; (c) the requesting department's manager. | **(a)**; the project manager submits; a return needs a reason; the project manager never approves his own. |
| Q8 | Projects — «نسبة الإنجاز»: entered or computed? | (a) Computed from the project's tasks (done ÷ not cancelled), with a manual figure and a reason allowed; (b) entered only; (c) weighted deliverables. | **(a)** — both shown when they differ. |
| Q9 | Projects — the budget and Finance | (a) «الميزانية المعتمدة» is typed by the IT manager as information; spending goes only through Finance requests linked to the project; IT shows Finance's approved spend and the remainder. (b) IT records spending. | **(a)** (golden rule 5; FIN §11). |
| Q10 | Project states (the spec has none) | «مخطط، قيد التنفيذ، متوقف، مكتمل، ملغي» (MKT §7.1's words); «مكتمل» needs every deliverable approved; a missing test record is a warning. | **Accept**; cancelling needs a reason. |
| Q11 | Assets — numbering | (a) `ITA-#####` own counter, no year; imported devices keep their tag (unique). (b) `ITA-YYYY-#####`. | **(a)** — a device lives for years (the container rule, DECISIONS §28 Q3). Serial unique per type. |
| Q12 | Assets — statuses and disposal | The three verbatim; disposal = «استبعاد» by the IT manager with a reason, kept read-only and out of the counts. | **Accept** — no fourth state. |
| Q13 | Devices received through Procurement | (a) IT registers them from Procurement's receipts (queue «أجهزة مستلمة بانتظار التسجيل»): one asset per unit with its serial, the order's unit price as cost, never more than accepted. (b) Procurement registers them. | **(a)** — like containers into the Operations registry (DECISIONS §31 Q18), without touching Procurement's receipt. |
| Q14 | The link to HR custody | Handing a device over writes HR's custody row (`assetId`, the field HR kept for it — DECISIONS §11.8) through HR's functions; taking it back closes the row; HR's end-of-service custody return of a device writes IT's return movement. | **Accept** — the device is IT's record, who holds it is HR's; nobody hands a device to himself. |
| Q15 | Assets — «التكلفة» | From Procurement's order line when bought through it; otherwise «التكلفة المسجلة» typed by the IT manager, labelled, never summed as spending. | **Accept**. |
| Q16 | Warranty and preventive maintenance alerts | `it.assets.warrantyAlertDays` and `it.assets.preventiveIntervalDays` (per type). | **Both empty**: «الضمان منتهٍ» is shown as a fact; no alert and no due maintenance until you give the days; K11 empty meanwhile. |
| Q17 | Vendor contracts — on the party master? | (a) The vendor is a supplier party; a missing one is asked from Finance through Procurement's «طلب إضافة مورد»; the contact person is a snapshot on the contract. (b) IT keeps its own vendor list. | **(a)** — one party per outside organisation (FIN §8, PRC §3). |
| Q18 | Contract status and renewal alerts | «منتهي» after the end date; «يحتاج تجديد» within `it.contracts.renewalAlertDays` or marked by the IT manager; else «ساري». A renewal is a new contract linked to the old. | **Days empty** — only «منتهي» and the manager's mark meanwhile. |
| Q19 | «مدة الاستجابة — حسب الاتفاق» | Text as agreed, plus optional hours; an outage that called the vendor shows the answer time against the hours. | **Accept**. |
| Q20 | «تقييم المورد» | Append-only ratings on a contract: «جودة الخدمة» and «الالتزام» 1–5 with a note; no score, ranking or block. | **Accept** (the Procurement rule, DECISIONS §31 Q16). |
| Q21 | Subscriptions with their budget on each device | (a) A subscription records its cost per period and the devices it covers; each device's share is the cost ÷ devices, or a typed figure per device; each device page lists them. (b) A free note per device. | **(a)**; spending through Finance linked to the subscription. |
| Q22 | «الأنظمة والمنصات / الأنظمة الداخلية والتحديثات» | A register of systems and services with an append-only updates log; state computed from open outages. | **Accept**. |
| Q23 | Networks per branch and site; cameras | Devices are assets with a location; internet lines and hosting are services; cameras shown while `it.infra.camerasOwnedByIt` is on. | **On** («إن كانت ضمن مسؤولية التقنية» — turn it off if they are not). |
| Q24 | Outages and incidents | `itOutages` with start, end, cause, what it hit, tickets and the vendor called; availability = 1 − outage minutes ÷ period minutes per critical system (K8). | **Accept**. |
| Q25 | Security — vulnerabilities and incidents | One register `SEC-…`: kind, severity, state «مفتوحة، قيد المعالجة، مغلقة», closing needs what was done; K9 from it. | **Accept**. |
| Q26 | Backups | An append-only log per system (result, restore test); `it.backups.expectedEveryDays` per system. | **Empty**: nothing «فائت» until you give the days. |
| Q27 | Access reviews and the platform's security facts | A review record (scope, reviewer, findings, actions); `it.accessReviews.everyDays` empty; the panel reads sign-ins, failures, locked accounts, sessions, second-factor coverage, role changes and security alerts — never copied. Seen by the IT manager and the system admin; the executive reads the counts. | **Accept**. |
| Q28 | Who sees what | The table of §5.2. | **Accept**. |
| Q29 | KPI definitions and targets | The table of §7.2. | **Accept**; targets empty. |
| Q30 | Reports | The ten of §7.3. | **Accept**. |
| Q31 | The end-of-service IT step | A checklist of accounts to close (`it.offboarding.checklist`: «البريد الإلكتروني، حساب النظام، الشبكة والطابعات، الأنظمة الأخرى» — provisional), each ticked or explained in the note; «أُرجعت الأجهزة» computed from the devices the employee still holds. | **Accept**. |

## 12. Things that need your eye

1. **Other departments' folders are touched** (tickets, Customer Service, HR, Procurement's `share.ts`, Finance's link types): new port files and small changes, each listed in §10 and again in its slice's build-log line.
2. **`it_staff` grows**: today it holds only `it.offboarding`; it becomes the module's staff role. `it_manager` is new and implied for the IT department manager — the same people as today.
3. **The ticket stays the request**: nothing changes for the requester; IT gets a second door to the same transitions.
4. **Money**: IT types no spending; contract values, subscription costs and budgets are labelled as agreed or approved figures.
5. **Security panel** reads sign-in logs (with IP addresses) — only the IT manager and the system admin see the rows.
6. **Screens are not checked in a browser**: they rest on typecheck, lint, the web build and the API tests; the owner walks them at the end (`docs/IT.md`).
7. **Public repo**: every device, serial, vendor, contract and amount in seeds and tests is invented; no access detail is written anywhere.
8. **«ليس جهازاً تقنياً» (added in it2, «مؤقت حتى اعتماد المالك»)**: Procurement's request type «أجهزة» also covers air conditioners, container locks and meters, so a received line of that type may not be an IT device. IT staff take such a line out of «أجهزة مستلمة بانتظار التسجيل» with a reason (append-only, audited); a line with a registered device cannot be taken out. Alternative if you prefer: list only the orders the IT department raised.

## 13. Acceptance

The plan is approved in advance with every recommendation (DECISIONS §32). Every slice ends with lint, typecheck and the full test suite green (`pnpm wt:check it`), pushed, `docs/IT_COVERAGE.md` updated row by row, the shared files listed, and one line in the build log below. Nothing is merged into `main`; the owner marks IT done in `CLAUDE.md` after his walk.

## 14. Build log

- **it1** — `it-it1` `f44d28f` (2026-12-06): roles, the IT inbox over tickets / CS transfers / end-of-service steps, IT's file, IT's words, empty target times, settings, seed, smoke rows. Checked on the slice's own tree: typecheck (api, web), lint, `it-it1.test.ts` 9/9, department smoke tests api 10/10 and web 11/11; `pnpm wt:check it` ran on the folder (it1 + it2 in progress) — result in the it2 line; CI on the branch. Next: it2.
- **it2** — `it-it2` `e84d767`, then `6aaa413` (2026-12-06): the asset register (`ITA-#####`, imported tags kept), hand-over and return through HR's custody, location moves, status by movement only, retirement, Excel import, the maintenance log, warranty and preventive facts (empty days — nothing alerts), «أجهزة مستلمة بانتظار التسجيل» from Procurement's receipts with the reason to leave a line out, subscriptions with the budget on each device, devices on IT's file and «أُرجعت الأجهزة» on the end-of-service step. Checked on the slice's own tree: lint, typecheck (shared, api, web), shared tests, `it-it2.test.ts` 14/14; the web source-hygiene test found an Arabic comma typed in the IT file page — fixed in `6aaa413` (from `common.listSeparator`). The full API suite on the slice's tree is recorded in the it4 line; the seed test's Procurement count (IT's device purchase adds one request) fixed in `09be6c5`.
- **it3** — `it-it3` `b60d5fb`, then `fd31070` (the same seed-test count fix) (2026-12-06): vendor contracts on the supplier parties (`ITC-YYYY-#####`, computed «ساري / منتهي / يحتاج تجديد», the manager's mark with its reason, renewal as a new linked contract, append-only ratings, empty renewal days, the vendor's answer measured against the agreed hours), Finance link types `it_contract` and `it_subscription` (subscriptions now numbered `ITS-#####`) with Finance's approved and paid amounts read on the contract and the subscription, systems with their IT owner and append-only updates («يعمل / متوقف» from open outages), outages (`OUT-YYYY-#####`, ended only with the cause, IT notified at start and end, the requests linked to them), and the infrastructure page — one card per branch and operating site, cameras only while the setting says they are IT's. Also: device attachments are now claimed on the device (record access `it_asset`), missed in it2. Checked in the folder: lint, typecheck (shared, api, web), `it-it3.test.ts` 9/9 with the other IT suites and the department smoke tests (42/42), web tests 89/89, the seed on `eayni_it` (5 contracts, 5 systems, 2 outages). Full suite on the slice's tree: recorded in the it5 line. Next: it4.
- **it4** — `it-it4` (2026-12-06): «إدارة المشاريع» — projects `ITP-YYYY-#####` created by the IT manager with a project manager from IT (notified); the project manager or the IT manager writes it, the budget and the manager are the IT manager's; states «مخطط / قيد التنفيذ / متوقف / مكتمل / ملغي» with the allowed moves, cancel with a reason; tasks in the one tasks store (source `it_project`, added from the project page, shown in «مهامي»); «نسبة الإنجاز» computed from them with a manual figure and its reason beside it; blockers, risks and requirements added then closed with what was done; append-only tests; deliverables «قيد الإعداد ← بانتظار الاعتماد ← معتمد / مُعاد للتعديل» approved by the executive (never the project manager), the executives told on submission and the project manager on the decision; «مكتمل» only with every deliverable approved (a warning when no passing test); the five §7.2 questions on the card and the list; the budget beside Finance's approved and paid amounts on requests linked to the project (`it_project` link type) and the remainder. Checked in the folder: lint, typecheck (shared, api, web), `it-it4.test.ts` 6/6 with `it-it3.test.ts`, the department smoke tests and the task and notification suites, web tests 19/19 (hygiene, smoke), the seed on `eayni_it` (3 projects, 6 tasks). Full suites: it2's tree (`e84d767`) — lint, typecheck and build OK, API 709/710 and web 88/89, the two failures being the ones fixed in `6aaa413` (C19) and `09be6c5` (seed count). Next: it5.
