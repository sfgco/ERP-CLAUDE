# Business Development [BD] — plan, reuse of Governance, data model, slices and open questions

Written 2026-12-09 on `bd-b1` from the whole `# BD — تطوير الأعمال` chapter of `docs/SPECS.md` (§1–§6, numbered by us — the owner's PDF «متطلبات قسم تطوير الأعمال – منصة ERB» has no section numbers; §1.7 is its menu, drawn as twelve tiles; `docs/specs/originals/business-development.pdf`), the owner's answers a–f (2026-12-08 — decisions, not provisional), `CLAUDE.md`, `docs/WORKTREES.md`, `docs/DECISIONS.md` (§3, §4, §20, §29, §32, §33) and **Governance's work as it stands on `gov-g1` … `gov-g5`** (read from git only: `docs/GOV_PLAN.md` and its Build log, `core/targets`, the read-only hub and its confidentiality rules, the dashboards, the alerts, the tasks and the notices — DECISIONS §34 on `gov-g1`). The owner approved the recommendations in advance (prompt of 2026-12-09, `docs/prompts/business-development.md`); every answer other than a–f is recorded in DECISIONS §35 as «مؤقت حتى اعتماد المالك».

**Nothing here is built yet.** Governance is not merged; BD is built on top of it after it merges (answer d). The first step of b1 is `pnpm wt:sync bd`, which brings Governance in; every file, function and line named below from `modules/governance` or `core/targets` is as it stands on `gov-g5` (70f3628) and is re-read at that sync — if Governance's g6 or its walk changes a name, this plan follows the merged code, not the other way round.

Conventions: Arabic labels in «…» are verbatim from the spec and go into the `ar` locale unchanged. Everything the spec leaves to the owner (alert thresholds, KPI targets, target values) is a setting or a record that **ships empty**; nothing is flagged or alerted on an empty rule. The department code is `business_development` («تطوير الأعمال») — the org-chart department Legal's demo seed already creates as one of Legal's sending departments (DECISIONS §33 b); it keeps its code and its member, and is not created twice. The worktree is `erp-1-bd` (code `bd`, branch prefix `bd-`, API 5500, web 5320, database `eayni_bd` — `infra-bd`). Sample data is invented; no real name, email, phone, address or account enters the repository.

**The owner's answers (decisions, 2026-12-08):**
- **a) Targets.** One target store for the whole association. Governance builds it (`core/targets` on `gov-g4`, the module takeover on `gov-g6`); Business Development creates and edits the same records through the same core service, never a second copy. Every change by anyone is a new version with the reason, the editor and the time. The store already has every field in §3. «المحقق» is read from the owning module's approved figures, never typed.
- **b) Legal.** BD sees only its own legal requests (Legal's decision d). Contracts come from Sales' contract register, read-only.
- **c) Employees.** BD sees performance, the org structure and job needs. Employees' personal data and salaries are hidden. Customers' personal data is hidden too, as Governance's decision b) says.
- **d) Order.** Governance first; BD is built on top of it after Governance is merged.
- **e) «المنطقة»** means the operating and collection sites already in the system.
- **f) Read-only.** BD reads every other department's records read-only (§1) and never edits them.

Three rules run through the whole plan:
- **Read-only outside its own records.** BD writes only its own records (projects, plans, development opportunities, risks, growth opportunities, recommendations, the archive's documents, its alert register). The few things it writes in shared stores — targets, tasks, notices, a lead handed to Sales, a partnership prospect handed to Sustainability, a legal request — go **through the owning service**, as that service's own record with that service's rules. Everything it reads about another department comes through BD's API, read-only, from the owning module's functions — never through the module screens, so the confidentiality rules are applied in one place (§11).
- **Reuse, never rebuild.** The target store, the masked read-only hub, the dashboards' figures, the low-performance and late-work alerts and the notice machinery are Governance's; the tasks store, files, numbering, notifications, audit, KPI registry and export builder are the platform's. Where reuse needs a change in Governance's or the platform's code, it is a **shared port** planned in a BD slice (§4) that leaves the owner's behaviour unchanged and is tested from both sides.
- **History is append-only.** Every BD record has an append-only event log; target versions, task events and approvals stay in their owners' logs; nothing is deleted (soft delete only where the platform already does it).

## 1. Scope

In scope (§1–§6 and answers a–f): the read-only door to every department's data and reports with personal data and salaries left out (§1, §1.1, §2; answers b, c, f); «لوحة الأداء» over all departments (§1.2); the targets of §3 created and edited in the one store, with actuals, achievement and the gap read live (§1.3; answers a, e); development projects with their stage tasks on the platform's tasks store, obstacles, recommendations, attachments and the cost read from Finance (§4); task assignment and follow-up and notices to departments (§1.4, tiles «إدارة المهام», «الإشعارات»); operating plans, development opportunities, risks and challenges, recommendations and their follow-up (§1.4, tiles); growth opportunities and partnerships handed to their owners (tile «الفرص والشراكات»); the legal tile through Legal's own sender screens (answer b); the archive of studies and documents (tile «الأرشيف»); the nine smart alerts of §5 and Governance's low-performance and late-work alerts reaching BD (§1.5); BD's nine KPIs (§6); the log of changes, actions and approvals with search and export (§1.6); the analysis and reports (tile «التحليل والتقارير»); the executive's read-only view.

Out of scope (and where it lives or waits): editing any other department's record (answer f); Governance's own oversight work (tasks with proof, oversight notes, corrective actions — BD reads them, §2 «الحوكمة»); the target store itself and its module takeover (Governance, g4/g6 — BD writes through it); Sales' opportunities and customers, Sustainability's partnerships (BD hands over and reads — Q22); other departments' legal requests (answer b); payroll, salaries, personal data (answer c); Finance budgets (they do not exist yet — the project's cost is read from Finance's requests, Q14).

## 2. Platform and Governance pieces reused (read or called, never copied)

| Piece | Where | Used for |
|---|---|---|
| The one target store | `core/targets/{model,service}.ts` (`Target`, append-only `TargetVersion`, `createTarget`, `changeTarget`, `targetStatus`, `targetPeriodBounds`, `targetKey`), `packages/shared/src/schemas/targets.ts` (`TARGET_SOURCES` and `TARGET_EDITOR_ROLES` already carry `business_development`) | §3 — BD creates and edits the same records (answer a) |
| Governance's target service | `modules/governance/targets.service.ts` (`cellFrom`, `rowOf`, `listGovTargets`, `getGovTarget`, `changeGovTarget`, `runLowPerformance`), `actuals.ts` (`measures`, `measureOf`, `actualOf`, `serviceClassifications`, `systemReader`) | the measure catalogue, actuals, achievement, gap and pace; the low-performance alert — through port P1/P4 |
| Governance's read ports | `modules/governance/ports.ts` (`financeFacts`, `headcountByDepartment`, `hrRequestFacts`, `ticketFacts`, `coreTaskFacts`, `operationalFacts`, `attendanceByDepartment`, `staffList`, `lateWork`) | «لوحة الأداء», the analysis, the alerts — through port P3 |
| Governance's hub | `modules/governance/hub.service.ts` (`excludedReport`, `personalField`, `reportOwner`, `runHubReport`, `hubDepartments`, `hubEmployees`) | the read-only door with its masking — through port P2 |
| Governance's notices | `modules/governance/notices.service.ts`, `model.ts` (`GovNotice`), `news/service.ts` `publishCircular` | «الإشعارات — التواصل مع الإدارات» — through port P5 |
| Governance's late-work alert | `modules/governance/lateWork.ts` (`runLateWork`, `GovLateAlert`) | late tasks and projects reach BD; BD's late projects reach Governance — port P4 |
| Tasks | `core/tasks/{model,service,jobs}.ts`, `packages/shared/src/schemas/tasks.ts` (`TASK_SOURCE_TYPES`) — one store, `source {type, id, label}` (a source type must be listed and resolved with `registerTaskSourceResolver`), `assigneeId`, `assignerId`, `departmentId`, priority, `new / in_progress / waiting_review / done / late / cancelled`, `reviewTask` (the assigner approves or returns), attachments, history, `createSystemTask`, reminders before due and on overdue, «مهامي» | project stages and every BD assignment (Q17) — port P6 |
| Org | `core/org/model.ts` (`Department`, `Site`), `User.departmentId`, `core/tasks/jobs.ts` `departmentManagerUserIds` | «الإدارة», «المنطقة» = sites (answer e), «المسؤول» |
| Implied roles | `packages/shared/src/permissions.ts` `DEPARTMENT_MEMBER_IMPLIED_ROLES` / `DEPARTMENT_MANAGER_IMPLIED_ROLES` (DECISIONS §20) | `bd_staff` for every member of `business_development`, `bd_manager` for its manager |
| Numbering | `core/numbering/service.ts` `nextNumber`, `packages/shared/src/numbering.ts` | BD's numbers (Q37) |
| Files and documents | `core/files` (`claimAttachments`, download with record access), `core/access/registry.ts` (`registerRecordAccess`, `registerRecordLock`), `core/documents` (`DocumentRecord`, `createDocument` — a new version per owner and type, never replaced) | attachments of every BD record; the archive's documents and their versions |
| Notifications | `core/notifications/service.ts` `notify`, `packages/shared/src/notifications.ts` | every hand-off and alert |
| Audit | `core/audit/service.ts` `recordAudit` | every write; every read through the door |
| KPI registry | `core/kpi/registry.ts`, `core/kpi/service.ts` | BD's nine KPIs (§6) as measures of the one store |
| Export builder | `core/export/service.ts` (`registerExportResource`, `listExportResources`, `getExportResource`, `buildRows`, `toXlsx`) | the reports BD reads (masked) and BD's own registers |
| Jobs | `core/jobs/registry.ts` `registerJob` | the smart alerts |
| Finance | `modules/finance/share.ts` `spentFacts({projectRef})` (approved and paid on Finance's requests linked to a record), `approvedFigure`, `invoices.service.ts` `revenueFacts`; `FIN_PROJECT_REF_TYPES` on the department financial request (FIN §3 «المشروع أو العقد») | a project's approved cost and spending (Q14), the revenue of new opportunities (§6), profitability (§5) |
| Legal | `modules/legal` — BD is already a sender (`legal.senderDepartmentCodes` includes `business_development`; a sender department sees only its own requests — DECISIONS §33 d) | the legal tile (answer b) |
| Sales | the contract register (`SalesContract`, `contracts.service.ts` — no export resource for it yet), opportunities (`Opportunity`, `sales.report.opportunities`), the CRM (`Customer`, `Contact`, leads; `customerLabels`) | contracts read-only (answer b — port P10); growth opportunities handed to Sales as leads (Q22) |
| Sustainability | `SusPartnership` (`prospect → study → awaiting_approval → active …`), `SusAgreement`, `SusGrant`, initiatives, weights and impact; reports `sustainability.report.*` | §2 «التنمية المستدامة»; partnerships handed over as `prospect` (Q22); late initiatives (§5) |

## 3. Reuse and takeover table — read, write through another's service, own (one record, one number)

| What BD needs | Owner | How BD uses it | Kind |
|---|---|---|---|
| Targets (§3, §1.3; answer a) | Core `targets` (Governance) | BD creates and edits **the same records** through `core/targets` with `source: business_development` and editor role `business_development`; a cell has one record whoever wrote it (`targetKey`), every save a version with reason, editor and time; Governance's screen and BD's screen show the same rows | **writes through the core service** |
| Actuals, achievement, gap (§1.3, §3 «المحقق»، «نسبة التحقيق»، «الفجوة المالية») | The owning module (Finance's approved revenue, the modules' KPI functions) via Governance's `actualOf` | read live, never typed, never stored | reads |
| Every department's data and reports (§1, §1.1, §2) | Each module's export resources and read functions | through BD's door (`/api/v1/bd/departments…`, `/bd/reports…`) with Governance's masking plus BD's stricter rules (salaries hidden, §2 allow-list — §11) | reads |
| Contracts (§2 «المبيعات — العقود»، «القانونية — العقود») | Sales' contract register | read-only through the door (answer b); Sales registers the register as an export resource (P10) — number, organisation, type, dates, state, items and agreed values, never a contact person's data | reads |
| BD's legal requests (tile «الشؤون القانونية») | Legal | created and followed in Legal's own sender screens, by Legal's rules; BD sees only its own (answer b) | **writes through Legal's service** (as any sender) |
| Notices to departments (tile «الإشعارات») | Governance's notice machinery | one notice store with a sender department; BD's notices are numbered and listed as BD's; read state is each recipient's notification (port P5, Q19) | **writes through Governance's service** |
| Tasks (§4 «المهام», tile «إدارة المهام») | Core tasks | project stages and assignments are core tasks with `source` = the BD record; follow-up is the core review step (port P6, Q17) | **writes through the core service** |
| A growth opportunity pursued commercially (tile «الفرص والشراكات») | Sales (CRM lead → opportunity → customer) | handed to Sales as a CRM lead with source «تطوير الأعمال»; BD's record keeps the link and shows Sales' state read-only (Q22) | **writes through Sales' CRM service** |
| A growth opportunity pursued as a partnership | Sustainability (partnership register) | handed to Sustainability as a partnership prospect; BD's record keeps the link and shows the partnership's state read-only (Q22) | **writes through Sustainability's service** |
| A project's approved cost and spending (§4 «الميزانية — التكلفة المعتمدة») | Finance | Finance's requests (FIN §3) linked to the project (`projectRef` type `bd_project`), read with `spentFacts` (Q14) | reads (the request is raised by the department manager through Finance's own form) |
| Development projects (§4) | **BD** | `bdProjects` `BDP-` | owns |
| Operating plans (tile) | **BD** | `bdPlans` `BOP-` | owns |
| Development opportunities (tile «فرص التطوير») | **BD** | `bdImprovements` `BDI-` | owns |
| Risks and challenges (tile) | **BD** | `bdRisks` `BDR-` | owns |
| Growth opportunities and partnerships (tile «الفرص والشراكات»), at the study stage | **BD** | `bdGrowth` `BDG-` (until handed over) | owns |
| Recommendations and their follow-up (§1.4, §4 «التوصيات») | **BD** | `bdRecommendations` `BDC-` | owns |
| The archive's studies and documents (tile «الأرشيف») | **BD** (the files stay in `core/files`, the versions in `core/documents`) | `bdDocuments` `BDD-`, each version a `core/documents` record; the archive also lists every BD record's attachments | owns |
| The smart-alert register (§5) | **BD** | `bdAlerts` (append-only) | owns |
| The log (§1.6) | **BD** | `bdEvents` (append-only), plus the target versions and task events read from their owners | owns / reads |

## 4. Shared ports — the changes outside BD's folders, each in the slice that needs it

Each port keeps the owner's behaviour as it is (Governance's tests stay green unchanged) and is tested from both sides.

| Port | Files (as on `gov-g5` / `main`) | Change | Slice |
|---|---|---|---|
| **P1 — targets with two writers** | `modules/governance/targets.service.ts`, `actuals.ts` | Split the reader/editor checks from the store work: `targetRow(t)` (actual, achievement, gap, pace — today `rowOf`), `createTargetAs(editor, input)`, `changeTargetAs(editor, id, input)` and `targetsMeta()` take the editor (`governance` \| `business_development` \| `department_manager`) and are exported for BD; Governance's routes call them with Governance's checks, BD's routes with BD's. A change by anyone is told to **Governance and BD** except the editor (GOV answer a: «Governance and Business Development are notified and see it» — today only Governance is told); the link follows the reader. | b2 |
| **P2 — the door with a reader profile** | `modules/governance/hub.service.ts` | The masking (`excludedReport`, `personalField`), the report runner and the departments/employees views take a **reader profile**: `governance` (today's rules, unchanged) or `business_development` (Governance's rules **plus** salary and pay columns and payroll resources left out — answer c; only the resources of BD's §2 allow-list — Q2; Sales' contract register allowed read-only — answer b; audit resource `bd.hub`). `reportOwner` maps `bd.` resources to `business_development`, so Governance reads BD's registers. | b1 |
| **P3 — the dashboard figures without a gate** | `modules/governance/ports.ts`, `dashboards.service.ts` | `performanceFigures(period)` returns the financial, administrative, operational and target figures without Governance's gate or links; Governance's dashboard and BD's «لوحة الأداء» both call it and add their own links. | b2 |
| **P4 — alerts that reach BD** | `modules/governance/targets.service.ts` `runLowPerformance`, `lateWork.ts`, `ports.ts` `lateWork` | The low-performance alert also tells BD (one claim per target and period — never a second alert job); the late-work list gains BD's development projects (Governance sees them too) and its recipients gain BD for the items BD follows. | b2 (low performance), b3 (late work) |
| **P5 — notices with a sender department** | `modules/governance/{model,notices.service,access}.ts`, `packages/shared/src/schemas/governance.ts`, `numbering.ts` | `GovNotice` gains `senderDepartmentCode` (default `governance`; existing rows read as Governance's); the number prefix, the sender's check, the register's filter and the links follow the sender; a BD «تعميم» is published in News under «تطوير الأعمال» with the same `publishCircular`. Read state stays each recipient's notification. | b3 |
| **P6 — a task assigned by a module on behalf of its user** | `core/tasks/service.ts`, `packages/shared/src/schemas/tasks.ts` | `createSystemTask` accepts the acting user (today the audit actor is the system) so a BD member is recorded as the assigner and actor; BD's own rule decides whom it may assign (any active employee of the concerned department — Q17), not the EP §16 scope. `TASK_SOURCE_TYPES` gains `bd_project`, `bd_plan`, `bd_improvement`, `bd_risk`, `bd_recommendation`, `bd_growth`, each resolved with `registerTaskSourceResolver` and given record access. | b3 |
| **P7 — Finance knows a BD project** | `packages/shared/src/schemas/finance.ts` `FIN_PROJECT_REF_TYPES`, Finance's project-ref resolver | `bd_project` («مشروع تطويري») joins the project types a FIN §3 request may name, so a department manager links a request to a development project and `spentFacts({projectRef:{type:'bd_project', id}})` gives its approved and paid figures. | b3 |
| **P8 — hand-over ports** | `modules/crm` (lead creation with a source), `modules/sustainability` (partnership prospect) | A lead or a partnership prospect created by BD through the owner's service, with `source = business_development` and a back-link to the BD record; the owner's rules apply unchanged. | b5 |
| **P9 — Finance confirms a saving** | `modules/finance` (a thin stage on the BD record, like the thin stages of other modules) | Finance confirms or rejects a saving figure recorded on a development opportunity; only confirmed savings count in §6 (Q31). | b6 |
| **P10 — Sales' contract register as a report** | `modules/sales/reports.ts`, `packages/shared/src/schemas/salesManagement.ts` (`SALES_REPORTS`) | A `sales.report.contracts` resource (permission `sales.reports`): number, customer (organisation name only), type, start and end dates, state, items with quantities and agreed values, renewal — no contact person's data. Sales' own reports gain it; BD's door reads it (answer b); Governance's hub lists it too. | b1 |

## 5. Data model (in `modules/bd/`; schemas in `packages/shared/src/schemas/bd.ts`)

**5.1 `bdProjects` — «المشاريع التطويرية» [§4].** `number` (`BDP-YYYY-#####`), `nameAr` («اسم المشروع»), `goal` («الهدف — النتيجة المطلوبة»), `departmentId` («الإدارة المعنية»: one department — Q13), `responsibleUserId` / `responsibleName` («المسؤول — الموظف المسؤول عن التنفيذ»: an active employee of the concerned department or of BD — Q13), `followerUserId` (the BD member who follows it), `startDate`, `endDate` («الجدول الزمني»: Riyadh dates `YYYY-MM-DD`), `plannedBudgetHalalas` («الميزانية المخططة» — Q14; the approved cost and spending are read from Finance, never stored), `progress` («نسبة الإنجاز»: computed from the stage tasks, never stored — Q15; `manualProgress {percent, reason, byName, at}` only as IT's precedent shows, both displayed), `obstacles[]` («المعوقات — أسباب التأخير»: `{seq, text, openedAt, openedByName, resolvedAt, resolution}` — append, resolve, never deleted), `recommendationIds[]` («التوصيات — الحلول المقترحة»: links to §5.6), `attachmentIds` («المرفقات — الدراسات والملفات»), `state` («حالة المشروع»: `new` جديد · `running` جارٍ · `stalled` متعثر · `completed` مكتمل — Q16), `stateHistory[]`, `planId` / `planActivitySeq` (optional: the plan line it serves), `improvementId` / `growthId` (optional: where it came from), `completedAt`, `completionApprovedBy`, `searchText`. Stage tasks are core tasks with `source {type:'bd_project', id}` (Q17).

**5.2 `bdPlans` — «الخطط التشغيلية — إعداد ومتابعة الخطط» [§1.7; Q20, Q21].** `number` (`BOP-YYYY-#####`), `year`, `scope` (`association` | a `departmentId`), `title`, `summary`, `attachmentIds` (the plan document), `state` (`draft` مسودة · `approved` معتمدة · `running` قيد التنفيذ · `closed` مغلقة), `approvedBy`, `approvedAt`, `activities[]` — each `{seq, title, departmentId, responsibleUserId, startDate, endDate, weight (default 1), targetIds[] (cells of the one store it serves — read-only links), projectId (optional), state: planned مخطط | running قيد التنفيذ | done منفذ | not_done غير منفذ | cancelled ملغى, doneAt, note}`. A plan is approved before it runs; after approval an activity's dates or weight change only with a reason (an event). «نسبة تنفيذ الخطة التشغيلية» (§6) is computed from the activities (§14).

**5.3 `bdImprovements` — «فرص التطوير — التحسين والابتكار» [§1.4, §1.7; Q23].** `number` (`BDI-YYYY-#####`), `title`, `description`, `kind` (`process` تحسين إجراء · `innovation` ابتكار · `new_service` خدمة جديدة — a list in settings, seeded with these three), `departmentId`, `source` (`analysis` | `department` | `risk` | `other`), `expectedBenefit` (text), `durationBefore` / `durationAfter` (a measured duration in working days of the procedure, with the source of the measure — for §6 «نسبة تقليل مدة الإجراءات»), `savingEstimateHalalas` + `savingConfirmation {state: pending | confirmed | rejected, confirmedHalalas, byName, at, note}` (Finance's thin stage, P9 — Q31), `state` (`proposed` مقترحة · `studying` قيد الدراسة · `approved` معتمدة · `running` قيد التنفيذ · `implemented` منفذة · `rejected` مرفوضة · `cancelled` ملغاة), `implementedAt`, `projectId` (when it became a project), `attachmentIds`.

**5.4 `bdRisks` — «المخاطر والتحديات — رصد ومعالجة المعوقات» [§1.4, §1.7; Q24].** `number` (`BDR-YYYY-#####`), `kind` (`risk` خطر · `challenge` تحدٍ · `obstacle` معوق), `title`, `description`, `departmentId`, `likelihood` / `impact` (a list in settings, seeded منخفض / متوسط / مرتفع), `ownerUserId` («المسؤول عن المعالجة»), `treatment` (the treatment plan), `deadline`, `state` (`recorded` مرصود · `treating` قيد المعالجة · `treated` تمت المعالجة · `closed` مغلق دون معالجة), `treatedAt`, `projectId` (optional: a project obstacle raised as a risk), `attachmentIds`.

**5.5 `bdGrowth` — «الفرص والشراكات — فرص نمو الجمعية» [§1.7; Q22].** `number` (`BDG-YYYY-#####`), `kind` (`commercial` فرصة تجارية · `partnership` شراكة · `grant` منحة أو تمويل · `other`), `title`, `description`, `partyName` (an organization, never a person's contact data — answer c), `expectedValueHalalas` (an estimate, labelled «القيمة التقديرية»), `feasibility` (text + attachments), `state` (`identified` مرصودة · `studying` قيد الدراسة · `approved` معتمدة للمتابعة · `handed_over` محالة · `dropped` مستبعدة), `handover {to: sales | sustainability, refType, refId, at, byName}` and, read live from the owner, the owner's state.

**5.6 `bdRecommendations` — «التوصيات ومتابعة تنفيذها» [§1.4, §4 «التوصيات»; Q25].** `number` (`BDC-YYYY-#####`), `text`, `source {type: analysis | project | plan | risk | improvement | target | other, id}`, `departmentId` (the department that should act), `responsibleUserId`, `dueDate`, `state` (`proposed` مقترحة · `approved` معتمدة · `executing` قيد التنفيذ · `implemented` منفذة · `not_implemented` غير منفذة · `cancelled` ملغاة), `approvedBy`, `approvedAt`, `taskIds` (the follow-up tasks — core tasks with `source {type:'bd_recommendation'}`), `implementedAt`, `closingNote`.

**5.7 `bdDocuments` — «الأرشيف — الدراسات والمستندات» [§1.7; Q26].** `number` (`BDD-YYYY-#####`), `title`, `kind` (`study` دراسة · `report` تقرير · `plan` خطة · `presentation` عرض · `other`), `departmentId` (optional), `year`, `linked {type, id}` (optional: a BD record), `searchText`. Each version is a `core/documents` record (`ownerType: bd_document`, the file, the uploader and the time — `createDocument` numbers the versions; a new version is added, never replaced). The archive screen lists these and, read-only, the attachments of every BD record.

**5.8 `bdAlerts` — the smart-alert register [§5].** Append-only: `rule` (§13), `departmentCode`, `period`, `figure`, `threshold`, `unit`, `detailAr`, `refs` (records behind the figure), `alertedAt`; unique on `rule + period + scopeKey` so a rule tells once per period.

**5.9 `bdEvents` — «سجل التعديلات والإجراءات والاعتمادات» [§1.6].** Append-only: `recordType`, `recordId`, `type` (`created`, `updated` with the changed fields before/after, `state_changed`, `approved`, `returned`, `obstacle_added`, `obstacle_resolved`, `handed_over`, `version_added`, …), `note`, `byUserId`, `byName`, `at`.

**5.10 Settings (group «تطوير الأعمال», edited by the BD manager).** The §5 thresholds (§13 — all **empty**), the lists of §5.3 and §5.4 (seeded with the plan's values, editable), `bd.kpi.newRevenueMonths` (§14 — **empty** = no window). Nothing else.

## 6. Targets [§3; §1.3; answers a, e]

BD's «المستهدفات» screen lists the one store's targets (all departments, all periods) with the same columns as Governance's: year, period, department, site (answer e — «كل الجمعية» when empty), classification (مادة / خدمة / مشروع and which one), measure, minimum, maximum, actual, achievement %, gap, status, «الإجراءات التطويرية», version, last editor. A BD member creates a target (the same form and validation as Governance's — `targetInputSchema`) and changes its bounds and development actions with a reason (`targetChangeSchema`); the store refuses a second record for the same cell, whoever wrote the first (Q9). Each version records `byRole: business_development`. Governance and BD are told of a change made by someone else (P1, Q10). The gap of a money measure is labelled «الفجوة المالية» (§3), of any other measure «الفجوة» in its unit (Q11). «المحقق — مرتبط ببيانات الإيرادات المعتمدة»: for revenue, Finance's approved revenue before VAT (`finance.revenue`), for every other measure the owning module's figure, or «لا يوجد مصدر للفعلي بهذا التفصيل» (GOV Q18) — never typed (Q12). BD's own KPIs (§14) are measures of the same store with `departmentCode: business_development`; their targets are owner values, empty.

## 7. Development projects and their tasks [§4]

**7.1 Creating.** A BD member fills §4: name, goal, concerned department, responsible employee, start and end dates, planned budget (optional), attachments; the number is automatic; the state is «جديد». The responsible and the concerned department's manager are told.

**7.2 Stages («المهام — مراحل تنفيذ المشروع»).** Each stage is a core task (`source {type:'bd_project', id}`), assigned to an active employee of the concerned department or of BD, with due date and priority; it shows in the assignee's «مهامي» natively, with the core reminders. The assignee moves it to «بانتظار المراجعة» with a note and attachments; the BD follower approves or returns it (`reviewTask`). Stages are ordered by their due date.

**7.3 «نسبة الإنجاز — تحديث مستمر».** Computed on every read from the stage tasks: done ÷ all (not cancelled), weighted equally (Q15); shown with the time of the last task change. A typed percentage with a reason is allowed only when the project has no tasks yet, and both are shown (IT's precedent, DECISIONS §32).

**7.4 «حالة المشروع — جديد – جارٍ – متعثر – مكتمل» (Q16).** «جديد» until the first stage starts or the follower starts the project; «جارٍ» while it runs; «متعثر» when the follower or the responsible records an obstacle that stops it (the obstacle is the reason), back to «جارٍ» when the obstacle is resolved; «مكتمل» when every stage is done and the BD manager approves the completion. Late («متأخر») is not a state: it is a flag computed when the end date has passed and the project is not complete, shown beside the state and alerted (P4).

**7.5 «المعوقات — أسباب التأخير».** Obstacles are appended with their text, author and time and resolved with a note, never deleted; an obstacle may also be raised as a risk (§9.3).

**7.6 «الميزانية — التكلفة المعتمدة» (Q14; golden rule 5).** BD may record a «الميزانية المخططة» (planning information, labelled so). The approved cost and the spending are **Finance's figures**: the FIN §3 requests the concerned department's manager raises and links to the project (`projectRef bd_project`, P7), read with `spentFacts` — «المعتمد» and «المصروف»; «لا توجد بيانات مالية بعد» while there are none.

**7.7 Attachments, recommendations.** Studies and files are uploaded on the project (core files; listed in the archive). Recommendations raised on a project are §5.6 records linked to it.

## 8. «إدارة المهام» and «الإشعارات» [§1.4; tiles]

**8.1 Tasks (Q17).** Every BD assignment is a core task with its BD source (project, plan activity, development opportunity, risk, recommendation, growth opportunity) or none: one store, so «مهامي», the reminders and Governance's late-work alert (which already reads core tasks) work unchanged. A BD member may assign any active employee of the concerned department (Governance's Q4 rule, through P6 — the EP §16 scope would refuse a department BD does not manage). Follow-up is the core review step: the assignee submits with a note and proof, the BD assigner approves or returns. «إدارة المهام» lists every task BD assigned, by source, department, assignee, state and lateness, with the counts open / waiting review / late / done.

**8.2 Notices (Q19).** BD sends notices with Governance's machinery (P5): to one or more employees, one or more departments or everyone; types «تنبيه – تعميم – تذكير – ملاحظة»; optional attachments; read state and time per recipient from the recipient's notification; never edited after sending; a «تعميم» to a department or everyone is also published in News under «تطوير الأعمال». BD's register lists only BD's notices; recipients see them in their notification centre and in «إشعاراتي».

## 9. Operating plans, development opportunities, risks and challenges, recommendations [§1.4; tiles]

**9.1 Operating plans (Q20, Q21).** A BD member drafts a plan (year, scope, title, summary, document, activities); the BD manager approves it; after approval it runs: each activity's responsible or the BD follower marks it done (or not done with a reason); a plan line may point at target cells and at a project. A department's plan lists its targets read-only from the store. Plans close at the end of their year or by the BD manager with a note.

**9.2 Development opportunities (Q23).** Proposed by a BD member (or on a department's suggestion recorded by BD), studied, approved by the BD manager, executed (often as a project), and marked implemented with the measured durations before and after (for §6) and, when it saves money, a saving estimate that Finance confirms (P9, Q31). A «خدمة جديدة» implemented counts in §6 «عدد الخدمات المستحدثة».

**9.3 Risks and challenges (Q24).** Recorded with kind, department, likelihood and impact (levels from settings — no score threshold is shipped), owner, treatment and deadline; followed by tasks; «تمت المعالجة» with a note, or «مغلق دون معالجة» with a reason. Treated ones count in §6 «عدد التحديات التي تمت معالجتها».

**9.4 Recommendations (Q25).** Proposed by a BD member from an analysis, a project, a plan, a risk or a target; approved by the BD manager («المعتمدة»); followed by one or more tasks to the concerned department's responsible (core review step with proof); «منفذة» when BD accepts the last task, «غير منفذة» with a reason. §6 «نسبة تنفيذ التوصيات المعتمدة» = implemented ÷ approved.

## 10. Opportunities and partnerships, the legal tile, the archive [tiles]

**10.1 «الفرص والشراكات — فرص نمو الجمعية» (Q22).** BD records a growth opportunity while it is BD's study (kind, party, expected value as an estimate, feasibility). When the BD manager approves pursuing it, BD **hands it over** to its owner through the owner's service: a commercial opportunity becomes a CRM lead for Sales with source «تطوير الأعمال» (Sales registers it within its 24 h rule, SAL §3, and turns it into its own opportunity); a partnership, an agreement or a grant becomes a prospect in Sustainability's partnership register. BD's record keeps the link and shows the owner's state read-only; it never keeps a second copy. §6 «الإيرادات الناتجة عن الفرص الجديدة» reads Finance's approved revenue of the customers that came from those leads (§14).

**10.2 «الشؤون القانونية — إرسال ومتابعة الطلبات» (answer b).** The tile opens Legal's own sender screens (new request, my department's requests, one request) — BD is already one of Legal's sending departments, so Legal's rule d applies as it is: BD sees only its own requests; the executive and the system admin see none. No BD copy of a legal request exists. Contracts are read from Sales' register through the door (§11).

**10.3 «الأرشيف — الدراسات والمستندات» (Q26).** One register: BD's standalone studies and documents (`bdDocuments`, with versions) and, read-only, the attachments of every BD record (projects, plans, opportunities, risks, recommendations, growth opportunities). Search by title, kind, department, year, linked record and words (normalised Arabic); download by the record's access rule. Files are never copied: each lives once in `core/files`.

## 11. Read access per department [§1, §1.1, §2] — enforced in the API (answers b, c, f)

- **One door.** BD reads other departments only through `/api/v1/bd/departments`, `/bd/departments/:code`, `/bd/employees` and `/bd/reports/:resource` (preview, Excel, PDF), using Governance's hub with BD's reader profile (P2). BD's roles hold **no grant on any other module's resources**, so the module screens and APIs keep answering 403 to BD; every read is audited (`bd.hub`).
- **Only what §2 lists (Q2).** Each §2 row is a list of the department's export resources and read functions in `BD_READ_MAP` (shared schema `bd.ts`); a resource not on the list is not shown. The map is reviewed in b1 against the resources registered at that time, and a new resource needs a map entry.

| Department | §2 data | What BD reads (read-only) |
|---|---|---|
| المبيعات | الإيرادات، المستهدفات، العقود، العملاء، الفرص البيعية | Finance's approved revenue by service and customer; Sales' targets in the one store; the contract register (answer b); customers (organisation, type, region, city, classification, status — no contact person's phone, email, national ID or address); opportunities (stage, expected value, owner, dates) |
| التسويق | الخطط، الحملات، نتائج الحملات، العملاء المحتملون | plans, campaigns, campaign results and KPIs; leads from Marketing (no personal contact data — Q7) |
| التشغيل | الطلبات، الزيارات، الحاويات، الكميات، الأخطاء التشغيلية | requests, visits, container stock and movements, weights; operational errors as defined in Q8 |
| المالية | الإيرادات، المصروفات، التكاليف، الربحية | revenue, expenses, costs by department and project, profitability (revenue − approved expenses, computed) — never bank data, payroll or settlements |
| التنمية المستدامة | المبادرات، الفعاليات، الشراكات، الأثر البيئي | initiatives, events and volunteering (Q7), partnerships, agreements and grants, weights and impact |
| الموارد البشرية | الهيكل التنظيمي، أداء الموظفين، الاحتياجات الوظيفية | departments, units, positions, headcount; performance as ratings, appraisal completion, tasks on time and attendance compliance counts (Q4); job requisitions and training needs (Q5) — **never** salaries, allowances, deductions, payslips, payroll, advances, personal documents, identity, contact data, applicants' data or disciplinary records (answer c) |
| خدمة العملاء | الشكاوى، رضا العملاء، الطلبات، سرعة الاستجابة | complaint and conversation counts by type and state, satisfaction, response and resolution times — no message text (GOV Q23) and no customer contact data |
| التقنية | المشاريع التقنية، مراحل التنفيذ، التحديات | IT projects, their stage tasks, blockers and risks |
| المشتريات | تكاليف المشتريات، الطلبات، الموردون | purchase requests and orders with Finance's approved figures, suppliers (organisation, category, rating — no bank data) |
| الحوكمة | الملاحظات الرقابية والإجراءات التصحيحية | Governance's notes and corrective actions (`gov.notes`, `gov.actions`) |
| القانونية | العقود والطلبات القانونية المصرح بالاطلاع عليها | contracts from Sales' register (answer b); BD's own legal requests in Legal's screens (§10.2) — Legal's reports are never in the door |

- **Masking (answers b, c).** Governance's rule (personal columns left out by key: phone, mobile, email, address, location, identity, national ID, iqama, passport, birth date, religion, pregnancy, IBAN, bank; the free text of customer conversations and communication logs) **plus** every pay column (salary, basic, allowance, deduction, net pay, payslip, overtime pay, advance, settlement) and the payroll resources (`hr.payroll*`, `hr.payslips`, `finance.payroll`, settlements). A field asked for by name that is masked answers «هذا الحقل من البيانات المحجوبة عن تطوير الأعمال». Customers hold no national ID; their contact data is on `Customer`, `Contact`, `Party` and `SusEntity.contacts` — all of it left out.
- **Files.** BD downloads only the attachments of its own records; files of other departments' records are not reachable through the door.

## 12. «لوحة الأداء — أداء جميع الإدارات» and «التحليل والتقارير» [§1.2, §1.7]

**12.1 The dashboard.** Period filter (month, quarter, year). The financial, administrative and operational figures are Governance's (P3): approved revenue, approved and paid expenses, receivables and payables; headcount, open and late HR requests, tickets and tasks; Operations requests, visits and weights, Customer Service, Procurement, projects. BD adds: profitability (revenue − approved expenses), targets by status per department (below / achieved / exceeded / no actual), BD's work (projects by state and late, plan execution, recommendations open and implemented, risks open, alerts of the period) and BD's KPIs (§14). Every card opens the BD list or the door's report behind it.

**12.2 The analysis («التحليل والتقارير — تحليل نتائج الإدارات»).** Per department and period: its targets with actual, achievement and gap, the trend over the last periods, its open recommendations and risks, its alerts; a department comparison table. Exports through the builder.

## 13. The smart alerts [§5] — job `bd.smartAlerts` (daily), register `bdAlerts`

Each rule reads the owning module's figure for the **closed period** (month by default — Q27) and compares it with its threshold. **Where the figure is a measure of the one store, the threshold is that target** (no second threshold); otherwise it is a BD setting, **empty until the owner gives it — an empty threshold never alerts**. Each rule tells BD (staff and manager) once per period and scope, and is listed in BD's alert register and on the dashboard. The concerned department's manager is told only through Governance's low-performance alert (Q28).

| §5 source — reason | The figure it reads | Threshold (owner value) |
|---|---|---|
| المبيعات — انخفاض الإيرادات عن المستهدف | Finance's approved revenue before VAT for the Sales department's revenue targets in the store (`finance.revenue` / `sales.revenue`, by service when the target is classified) | the target's minimum (Governance's low-performance alert, P4 — BD told; no BD setting) |
| المالية — ارتفاع التكاليف أو انخفاض الربحية | approved expenses of the period vs the same period before (`financeFacts`, Finance's expense register); profitability = approved revenue − approved expenses, and its margin | `bd.alert.costRiseBp` (rise %) and `bd.alert.marginMinBp` (minimum margin) — empty (Q29) |
| التشغيل — ارتفاع الأخطاء التشغيلية | operational errors of the period (Q8): visits «لم تتم», Operations requests late past their schedule, requests rejected, and Customer Service transfers to Operations of type complaint | `bd.alert.opsErrorsMax` (count) — empty; or a target on that measure in the store |
| التسويق — انخفاض معدل تحويل العملاء | CRM leads of the period converted to customers ÷ leads received (Marketing-sourced leads) | the target on that measure in the store; else `bd.alert.conversionMinBp` — empty (Q30) |
| التقنية — تأخر تنفيذ مشروع | IT projects past their due date and not complete (`ports.lateWork`) | the project's own due date (Governance's late-work alert, P4 — BD told) |
| الموارد البشرية — انخفاض مؤشرات الإنتاجية | per department: platform tasks completed on time ÷ tasks due, and HR's attendance compliance (late, absent, missing punches per employee-day) | `bd.alert.onTimeMinBp` and `bd.alert.attendanceMaxBp` — empty (Q32) |
| التنمية المستدامة — تأخر تنفيذ المبادرات | Sustainability initiatives past their visit date and not «تم الإنجاز بنجاح» | the initiative's own date; `bd.alert.initiativeGraceDays` — empty = told on the first day late |
| خدمة العملاء — ارتفاع الشكاوى | Customer Service conversations of type «شكوى» received in the period vs the same period before | `bd.alert.complaintsRiseBp` (rise %) — empty; or a target on that measure in the store |
| المشتريات — ارتفاع تكلفة التوريد | Finance-approved supplier invoices of Procurement orders in the period vs the same period before, by request type | `bd.alert.supplyCostRiseBp` (rise %) — empty (Q33) |

## 14. BD's own KPIs [§6] — measures of the one store (`departmentCode: business_development`), targets empty

| KPI | Unit | Computed or manual | Source |
|---|---|---|---|
| نسبة تنفيذ الخطة التشغيلية | % | computed | the approved plans of the year: weight of activities done ÷ weight of activities due by the period's end (§9.1) |
| نسبة تنفيذ المشاريع التطويرية | % | computed | development projects whose end date falls in the period: completed ÷ all of them (projects completed early count in their completion period) |
| الإيرادات الناتجة عن الفرص الجديدة | ريال | computed (Finance) | Finance's approved revenue before VAT in the period from customers created from leads BD handed to Sales (§10.1), within `bd.kpi.newRevenueMonths` of the conversion (empty = no window) — Q34 |
| الوفورات الناتجة عن تحسين الإجراءات | ريال | manual, confirmed by Finance | savings recorded on implemented development opportunities and **confirmed by Finance** (P9); unconfirmed estimates are shown apart and never counted — Q31 |
| نسبة تقليل مدة الإجراءات | % | manual measures, computed average | the average of (before − after) ÷ before over the development opportunities of kind «تحسين إجراء» implemented in the period, from their measured durations |
| عدد التحديات التي تمت معالجتها | عدد | computed | risks and challenges set «تمت المعالجة» in the period |
| نسبة تنفيذ التوصيات المعتمدة | % | computed | recommendations approved with a due date in the period: «منفذة» ÷ all of them |
| عدد الخدمات المستحدثة | عدد | computed | development opportunities of kind «خدمة جديدة» set «منفذة» in the period |
| نسبة تحسن أداء الإدارات | % | computed (the store) | the average achievement % of all departments' targets in the period minus that of the same period a year before (or the previous period of the same kind when there is none) — Q35 |

## 15. Permissions

**15.1 Roles.** `bd_staff` «موظف تطوير الأعمال» — implied for every active member of `business_development`; `bd_manager` «مدير تطوير الأعمال» — implied for its manager. Neither needs the second factor.

**15.2 Who does what.**

| Action | bd_staff | bd_manager | Responsible / assignee | Department manager | Executive |
|---|---|---|---|---|---|
| The door: departments, employees (no personal data or salaries), reports | ✓ | ✓ | — | — | — |
| Dashboard, analysis, BD's registers, KPIs, alert register, log | ✓ | ✓ | — | — | ✓ read only (Q36) |
| Create and edit targets in the store (with a reason) | ✓ | ✓ | — | his own department's (Governance's rule) | read |
| Projects, plans (draft), development opportunities, risks, growth opportunities, recommendations (propose), documents | ✓ | ✓ | — | — | read |
| Approve a plan, a development opportunity, a recommendation, a project's completion; hand a growth opportunity over | — | ✓ | — | — | — |
| Assign tasks and review them; send notices | ✓ | ✓ | — | — | — |
| Work on his own task; record an obstacle on a project he is responsible for; mark his plan activity done | — | — | ✓ | ✓ when responsible | — |
| Read the BD records concerning his department (projects, recommendations, risks, plan activities) | — | — | his own | ✓ | — |
| BD's settings (thresholds, lists) | — | ✓ | — | — | — |
| Legal requests | as a sender, by Legal's rules (answer b) | same | — | — | none (Legal's rule d) |

Every check runs before the body is read (403 before 400); a record outside the caller's circle answers 404. Governance reads BD's registers through its own door (P2: `bd.` resources belong to `business_development`).

## 16. Screens, menu and reports (group «تطوير الأعمال», RTL)

The menu is the twelve tiles of §1.7, in the PDF's order, each with its caption:

| Tile | Screen | Slice |
|---|---|---|
| لوحة الأداء — أداء جميع الإدارات | `/bd` | b2 |
| المستهدفات — المالية والتشغيلية | `/bd/targets`, `/bd/targets/:id` | b2 |
| الخطط التشغيلية — إعداد ومتابعة الخطط | `/bd/plans`, `/bd/plans/:id` | b4 |
| المشاريع — المشاريع التطويرية | `/bd/projects`, `/bd/projects/:id` | b3 |
| التحليل والتقارير — تحليل نتائج الإدارات | `/bd/analysis`, `/bd/departments`, `/bd/departments/:code`, `/bd/employees`, `/bd/reports` | b1 (the door) · b2 (analysis) · b6 (BD's reports) |
| إدارة المهام — الإسناد والمتابعة | `/bd/tasks` (the task pages are the platform's `/tasks/:id`) | b3 |
| فرص التطوير — التحسين والابتكار | `/bd/improvements`, `/bd/improvements/:id` | b4 |
| المخاطر والتحديات — رصد ومعالجة المعوقات | `/bd/risks`, `/bd/risks/:id` | b4 |
| الفرص والشراكات — فرص نمو الجمعية | `/bd/growth`, `/bd/growth/:id` | b5 |
| الشؤون القانونية — إرسال ومتابعة الطلبات | opens Legal's sender pages (`/legal/requests`, `/legal/requests/new`) | b5 |
| الإشعارات — التواصل مع الإدارات | `/bd/notices`, `/bd/notices/new`, `/bd/notices/:id` | b3 |
| الأرشيف — الدراسات والمستندات | `/bd/archive`, `/bd/archive/:id` | b5 |

Also: `/bd/recommendations` (b4), `/bd/kpi` (§6, b6), `/bd/alerts` (§5 register, b6), `/bd/log` («السجل», b6), `/bd/settings` (b1). The responsible employee and the department manager open what concerns them from «مهامي», the notification or `/bd/mine`.

**Reports and exports** (core export builder, permission `bd.reports` — BD and the executive): `bd.projects`, `bd.plans`, `bd.improvements`, `bd.risks`, `bd.growth`, `bd.recommendations`, `bd.documents`, `bd.alerts`, `bd.kpi`, `bd.log`; and the department-results analysis (§12.2).

## 17. Notifications (`packages/shared/src/notifications.ts`)

`bd.project.created` (responsible, department manager), `bd.project.obstacle` (follower, BD manager), `bd.project.completed`, `bd.plan.approved`, `bd.recommendation.approved` (department manager), `bd.growth.handed_over` (the receiving department), `bd.saving.to_confirm` (Finance), `bd.alert` (§5), plus the platform's `task.*`, Governance's `gov.notice` (with BD as sender — P5), `target.changed` and `gov.target.low` / `gov.late_work` reaching BD (P1, P4).

## 18. Slices (stacked: `bd-b1` → `bd-b6`; built only after Governance is merged — answer d)

Every slice starts with `pnpm wt:sync bd`, runs lint, typecheck and the tests of the files it touches locally, and leaves the full suite to GitHub CI (owner's rule, 2026-12-09).

| Slice | Content | Tests | Shared files touched |
|---|---|---|---|
| **b1** | `business_development` («تطوير الأعمال») in `DEPARTMENT_CODES` and `DEPARTMENT_NAMES_AR`; Legal's seed, fixtures and sender list keep using the same department (no second row; the seed upserts by code); implied roles `bd_staff` / `bd_manager`; module skeleton, meta, menu group with the twelve tiles, settings group; the read-only door with BD's reader profile (P2): departments, employees, reports with the §2 allow-list, salaries and personal data hidden, contracts from Sales' register read-only (P10), Legal excluded; BD's seed (a fictional manager and staff member, the existing fictional member kept); the BD rows of both department smoke tests | `DEPARTMENT_CODES` has one `business_development` and the seed never makes a second; every door read masked and audited; salaries and payroll never returned (by column and by resource); a §2 resource off the map is not listed; Legal's reports absent; the module screens still 403 for BD; Governance's hub tests unchanged | `packages/shared/src/{constants,permissions,numbering,notifications,settings,index}.ts`, `schemas/legal.ts` (the name from `DEPARTMENT_NAMES_AR`), `apps/api/src/{bootstrap,app,seed}.ts`, `seedLegal.ts`, `test/legalFixtures.ts`, `modules/governance/hub.service.ts` (P2), both smoke tests, `apps/web/src/{router.tsx,shared/layout/AppShell.tsx,locales/ar/common.json,pages/NotificationsPage.tsx}`, `modules/sales/reports.ts` and `schemas/salesManagement.ts` (P10), `docs/SPECS.md`, `CLAUDE.md` (already on b1's docs commit) |
| **b2** | Targets (P1): BD creates and edits the same records, versions with `business_development`, Governance and BD told of others' changes; «لوحة الأداء» (P3) with BD's additions; the analysis; the low-performance alert reaches BD (P4) | one record per cell across Governance and BD; versions and reasons; BD's edit seen on Governance's screen and the reverse; actual never typed; dashboard cards equal their lists; the alert once per target and period to Governance, the manager and BD; Governance's target tests unchanged | `modules/governance/{targets.service,actuals,ports,dashboards.service}.ts` |
| **b3** | Development projects §4; stage tasks and «إدارة المهام» on core tasks (P6); obstacles, attachments, state, computed progress; the cost from Finance (P7); notices with BD as sender (P5); BD's late projects in the late-work alert and BD told (P4) | every §4 field and refusal; tasks in «مهامي», review by the BD assigner, assignment outside the concerned department refused; progress from tasks; state rules; Finance's linked request shows as approved and paid; notice read state; BD's notices numbered and listed apart; late project told once | `core/tasks/service.ts`, `packages/shared/src/schemas/finance.ts` and Finance's project resolver, `modules/governance/{model,notices.service,access,lateWork,ports}.ts`, `schemas/governance.ts`, `numbering.ts` |
| **b4** | Operating plans with activities and approval; development opportunities; risks and challenges; recommendations with approval and follow-up tasks | each state machine and its refusals; approvals by the BD manager only; follow-up through tasks; the executive reads, never writes | `notifications.ts`, `numbering.ts` |
| **b5** | Growth opportunities and their hand-over to Sales and Sustainability (P8); the legal tile; the archive with document versions | hand-over creates the owner's record once, with the back-link, and the owner's rules apply; BD never edits it after; the legal tile shows BD's requests only; archive search and access | `modules/crm` (lead with a source), `modules/sustainability` (partnership prospect) |
| **b6** | The nine smart alerts (§13) with empty thresholds; BD's nine KPIs (§14) in the registry and the store; Finance's saving confirmation (P9); the log with search and exports; BD's reports; the executive's view | each rule silent on an empty threshold and once per period when set; each KPI's formula on fixed data; savings counted only when Finance confirms; every BD write in the log; exports by BD and the executive only | `core/kpi` registration, `modules/finance` (thin stage), `notifications.ts`, `settings.ts` |

## 19. Questions — options and recommendation (approved in advance: DECISIONS §35; a–f are the owner's decisions, every other answer «مؤقت حتى اعتماد المالك»)

- **Q1 Where the shared pieces live.** (a) BD imports Governance's functions as they are; (b) Governance's functions take the reader or editor as a parameter (ports P1–P5) and BD calls them; (c) move them to a neutral shared module. **Rec (b)** — one implementation, Governance's behaviour unchanged, each reader's rules explicit and tested; (c) would move Governance's code right after its walk.
- **Q2 How much of a department BD reads.** (a) every report minus personal data (Governance's rule); (b) only what §2 lists, through a reviewed map of resources. **Rec (b)** — §1 says «وفق الصلاحيات المعتمدة» and §2 is that list.
- **Q3 Salaries (answer c).** Which data is "salary"? **Rec** every pay column (salary, basic, allowance, deduction, net, payslip, overtime pay, advance, settlement) and the payroll resources are left out, by column and by resource.
- **Q4 «أداء الموظفين».** (a) appraisal ratings and completion only; (b) (a) plus tasks on time and attendance compliance counts; (c) everything in the appraisal including the appraiser's notes. **Rec (b)** — no free-text notes, no disciplinary records.
- **Q5 «الاحتياجات الوظيفية».** **Rec** HR's job requisitions and training needs per department; applicants' data hidden.
- **Q6 Customers' data (answer c).** **Rec** organisation name, type, region, city, classification, status; never a contact person's phone, email, national ID or address; individuals by name only.
- **Q7 «العملاء المحتملون» and «الفعاليات».** **Rec** the CRM leads that came from Marketing (no contact data); Sustainability's events = its calendar events and volunteering opportunities.
- **Q8 «الأخطاء التشغيلية».** The system has no such record. **Rec** visits «لم تتم», Operations requests late past their schedule, rejected requests, and Customer Service transfers to Operations of type complaint — counted per period.
- **Q9 Who in BD edits targets.** **Rec** every BD member, with a reason from version 2 (as every Governance member); the cell rule prevents a second record.
- **Q10 Who is told of a target change.** **Rec** Governance and BD, except the editor (GOV answer a) — a port to Governance's rule (P1).
- **Q11 «الفجوة المالية» for a non-money measure.** **Rec** shown as «الفجوة» in the measure's unit; «الفجوة المالية» for money.
- **Q12 «المحقق».** **Rec** Finance's approved revenue before VAT for revenue; the owning module's figure for every other measure; never typed.
- **Q13 A project's department and responsible.** **Rec** one concerned department; the responsible is an active employee of that department or of BD; a BD member follows the project.
- **Q14 The project budget (golden rule 5).** (a) BD types «التكلفة المعتمدة» as IT does (`budgetHalalas`); (b) BD types a planned budget, labelled «الميزانية المخططة», and the approved cost and the spending are read from Finance's requests linked to the project; (c) wait for Finance budgets. **Rec (b)** — no figure of record is typed outside Finance; replaced by Finance's budget line when Finance has budgets.
- **Q15 «نسبة الإنجاز — تحديث مستمر».** (a) typed by the responsible; (b) computed from the stage tasks. **Rec (b)**, a typed figure with a reason only while the project has no tasks (IT's precedent).
- **Q16 «حالة المشروع».** **Rec** §7.4: «متعثر» comes from a recorded obstacle; «مكتمل» needs every stage done and the BD manager's approval; lateness is a computed flag, not a state.
- **Q17 «إسناد المهام» — which task record.** (a) the platform's tasks store for every BD task, with its review step; (b) Governance's task record (several responsible, proof, approval) with BD as sender; (c) both. **Rec (a)** — the owner put project tasks on the platform's store; one store keeps «إدارة المهام» one list, and the core review step gives proof and approval. BD may assign any active employee of the concerned department (P6).
- **Q18 Task reminders.** **Rec** the platform's reminders (before due and on overdue) and Governance's late-work alert; no second reminder job.
- **Q19 «الإشعارات» and Governance's notices.** (a) BD's own notice store; (b) Governance's machinery with a sender department (one store, BD's own numbers and register); (c) only the platform's notifications. **Rec (b)** (P5).
- **Q20 What an operating plan holds.** (a) a document only; (b) a header (year, scope, title, document, approval) and activities (department, responsible, dates, weight, linked targets and project, state); (c) a set of targets. **Rec (b)** — it gives §6 «نسبة تنفيذ الخطة التشغيلية» a source.
- **Q21 Who approves BD's plans, development opportunities, recommendations and a project's completion.** (a) the BD manager; (b) the executive. **Rec (a)**; the executive reads.
- **Q22 «الفرص والشراكات» vs Sales' opportunities and Sustainability's partnerships.** (a) BD keeps its own opportunities and partnerships in full; (b) BD only reads Sales' and Sustainability's; (c) BD studies a growth opportunity and, once approved, hands it to Sales (CRM lead) or Sustainability (partnership prospect) through their services, keeping a link. **Rec (c)** — one record per real thing once a department owns it (golden rule 2).
- **Q23 Development opportunity fields and states.** **Rec** §5.3.
- **Q24 Risk levels.** **Rec** likelihood and impact منخفض / متوسط / مرتفع (a list in settings); no score threshold shipped.
- **Q25 Recommendations.** **Rec** §9.4: proposed by BD, approved by the BD manager, followed by tasks, «منفذة» when BD accepts the last task.
- **Q26 The archive.** **Rec** one register of BD's documents (their versions in `core/documents`) and every BD record's attachments; no copy of a file.
- **Q27 The period of a smart alert.** **Rec** the closed month; a quarter or a year only for rules on yearly targets.
- **Q28 Who hears a smart alert.** **Rec** BD's staff and manager; the concerned department's manager only through Governance's low-performance alert.
- **Q29 «ارتفاع التكاليف أو انخفاض الربحية».** **Rec** approved expenses vs the same period before, and the margin (approved revenue − approved expenses) ÷ approved revenue; thresholds empty.
- **Q30 «انخفاض معدل تحويل العملاء».** **Rec** CRM leads converted to customers ÷ leads received in the period (Marketing-sourced); threshold the store's target or an empty setting.
- **Q31 Savings (golden rule 5).** (a) BD types them; (b) BD records them and Finance confirms (a thin Finance stage); (c) computed from Finance's expenses before and after. **Rec (b)** — only confirmed savings count.
- **Q32 «انخفاض مؤشرات الإنتاجية».** **Rec** platform tasks completed on time and HR's attendance compliance per department; thresholds empty.
- **Q33 «ارتفاع تكلفة التوريد».** **Rec** Finance-approved supplier invoices of Procurement orders vs the same period before; threshold empty.
- **Q34 «الإيرادات الناتجة عن الفرص الجديدة».** **Rec** Finance's approved revenue of customers that came from BD's hand-overs; the window after conversion is an owner value (empty = no window).
- **Q35 «نسبة تحسن أداء الإدارات».** **Rec** the change in the average achievement % of all departments' targets vs the same period a year before.
- **Q36 The executive.** **Rec** reads BD's dashboard, registers, KPIs and alerts; writes nothing; sees no legal request (Legal's rule d).
- **Q37 Numbers.** `BDP` projects, `BOP` plans, `BDI` development opportunities, `BDR` risks, `BDG` growth opportunities, `BDC` recommendations, `BDD` documents, `BDN` BD's notices.
- **Q38 Settings.** **Rec** edited by the BD manager from «إعدادات تطوير الأعمال»; the admin settings page refuses the group (Governance's Q27).

## 20. Things that need your eye
- **Q14 / Q31 — money outside Finance:** the project's approved cost and every saving come from Finance; BD types only a planned budget and estimates.
- **Q22 — the overlap:** BD hands commercial opportunities to Sales and partnerships to Sustainability instead of keeping its own.
- **Q2 / Q3 — what BD reads:** only §2's list, with every pay column and payroll report hidden (stricter than Governance, which sees salaries — GOV Q22).
- **Q8 / Q32 — two §5 reasons the system has no figure for** («الأخطاء التشغيلية», «مؤشرات الإنتاجية»): defined by the plan, to be confirmed.
- **Q17 / Q19 — tasks and notices:** BD's tasks are platform tasks (not Governance's task record); BD's notices are Governance's notices with BD as sender.
- **Q21 — approvals** stay inside BD (its manager); the executive only reads.
- The §5 thresholds, the §6 targets and every target value are empty until you give them.
- Five ports change Governance's code after its walk (P1–P5); its behaviour stays as approved.

## 21. Acceptance
The walk in `docs/BD.md` (written in b6) passes on `eayni_bd` (API 5500, web 5320); CI is green on every `bd-*` branch and Governance's tests stay green; `docs/BD_COVERAGE.md` has no 🔜 left without a reason.

## 22. Build log

- **infra** — `infra-bd` `b5ac179` (2026-12-09): the `bd` row in `scripts/wt.mjs` (branch prefix `bd-`, API 5500, web 5320 — the next free pair after Governance's, 5000 and every port in use avoided — database `eayni_bd`, owns `modules/bd`, `seedBd.ts`, `test/bdFixtures.ts`, `pages/bd`, `schemas/bd*`, `docs/BD*`, `docs/prompts/business-development.md`), CI on `bd-*`, docs/WORKTREES.md (table, port note, Arabic workspace names); `DEPARTMENT_CODES` unchanged (b1). Locally lint ✓ typecheck ✓ `apps/web/src/test/departments.test.ts` ✓; CI green (run 48251105905); `main` fast-forwarded `fdb9c28..b5ac179` on GitHub (the one merge approved in the prompt; the `erp-1` checkout was not touched). `pnpm wt:new bd b1` ran from the temporary worktree `erp-1-infra-bd` (identical to `main`; nothing else changed there): `erp-1-bd` on `bd-b1`, `.env`, install, seed into `eayni_bd` (`seed done`), workspace entry «تطوير الأعمال»; then the temporary worktree was removed and the branch `infra-bd` kept.
- **docs** — `bd-b1` `8a0b3ea` (2026-12-09): the BD chapter verbatim in `docs/SPECS.md` (§1–§6 ours, §1.7 the menu of tiles), the original PDF with its author metadata blanked (`docs/specs/originals/business-development.pdf`, found in the owner's Downloads), the CLAUDE.md row, this plan, the coverage skeleton, the owner's prompt; then DECISIONS §35. Nothing built (answer d).
- **sync** — `bd-b1` (2026-12-09): `pnpm wt:sync bd` merged `origin/main` `e49a363` (Governance approved and merged) into `bd-b1`; the conflicts were in the docs only (both chapters and rows kept, "thirteen" specs, DECISIONS §34 then §35). Governance's merged code moved its reads onto each module's `reads.ts`; the ports below follow it.
- **b1** — `bd-b1` (2026-12-09): `business_development` («تطوير الأعمال») in `DEPARTMENT_CODES` and `DEPARTMENT_NAMES_AR` — the code Legal's seed always used, one department (Legal's names follow the one list; tickets still not sent to it, «مؤقت»); `bd_staff` / `bd_manager` implied by membership and management; the module skeleton (`/api/v1/bd`), meta with the twelve tiles of §1.7 in the PDF's order, the menu group; the door through Governance's hub with BD's reader profile (port P2 — `HubReader` in `governance/hub.service.ts`, Governance's own rules unchanged as the default): only the §2 map (`BD_READ_MAP`), personal data plus every pay column and payroll resource left out, Legal's reports and the accounts never, every read audited `bd.hub` / `bd.employees`; Sales' contract register as `sales.report.contracts`, and Sales' and Marketing's reports honour the export builder's `reader: 'oversight'` as Finance's already did (port P10 — Governance's hub now reads them as the executive does too); BD's seed adds the manager نواف (nawaf@eayni.local); the smoke rows. Checks (light): typecheck ✓ lint ✓ API `bd-b1.test.ts` 11 ✓ and 9 neighbouring files / 75 tests ✓ (smoke, Governance g5/walk2/reads, Sales s5, Marketing m3, Legal l1, baseline, stage) · web `src/test` 8 files / 91 ✓. Shared files: `packages/shared/src/{constants,permissions,index}.ts`, `schemas/{tickets,legal,salesManagement}.ts`, `apps/api/src/{app,bootstrap,seed}.ts`, `departments.smoke.test.ts`, `modules/governance/hub.service.ts` (P2), `modules/sales/reports.ts`, `modules/marketing/reports.ts` (P10), web `router.tsx`, `AppShell.tsx`, `locales/ar/common.json`, `pages/governance/HubPages.tsx` (the report runner and employees table take BD's door as `base`), `test/departments.test.ts`.
- **b2** — `bd-b2` (2026-12-09): «المستهدفات» through the one store (port P1 — `TargetsDesk` in `governance/targets.service.ts`, Governance's desk the default): BD creates and edits the same records with `source` / `byRole` `business_development`, one record per cell whoever writes it, a version with reason and editor for every change; Governance and BD are told of a change by someone else (each with its own link) and of a new cell by the other department; «المنطقة» = a site (answer e); the actual never typed. Governance's target screens serve BD with `base="/bd"`. «لوحة الأداء» reads Governance's read ports as they are (port P3 — no change needed) plus profitability, the targets by status and BD's own work (slices add their cards); «التحليل والتقارير» groups the period's targets by department with the average achievement, the money gap and a six-period trend. The low-performance alert also tells BD, with BD's link, on the same claim (port P4). Checks (light): typecheck ✓ lint ✓ API `bd-b2.test.ts` 6 ✓, Governance g4/g5/g6 22 ✓, smoke 13 ✓ · web `src/test` 91 ✓. Shared files: `modules/governance/{targets.service,access}.ts` (P1, P4), web `pages/governance/{TargetsPages,HomePage}.tsx` (`base`, the period picker and the card labels exported), `locales/ar/common.json` (BD labels; «توزيع المستهدفات» names both departments), `router.tsx`, `AppShell.tsx`, both smoke tests.
