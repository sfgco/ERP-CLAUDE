# Business Development coverage — every item of `docs/SPECS.md` `# BD — تطوير الأعمال` → where it lives → the test that proves it

Rule: nothing is dropped silently. A row that is not built yet names its slice or what it waits for. Spec text is verbatim. The section numbers §1–§6 are ours (the owner's PDF has none — `docs/SPECS.md`); §1.7 is the PDF's menu, drawn as twelve tiles. Slices (`docs/BD_PLAN.md` §18): b1 the department and the read-only door · b2 targets, the performance dashboard and the analysis · b3 development projects, tasks and notices · b4 operating plans, development opportunities, risks and challenges, recommendations · b5 opportunities and partnerships, the legal tile, the archive · b6 smart alerts, BD's own KPIs, the log and the reports. The owner's answers a–f (2026-12-08) and the questions Q1–Q38 are in `docs/BD_PLAN.md` §19 and DECISIONS §35 (every answer other than a–f «مؤقت حتى اعتماد المالك»).

Status legend: ✅ built · 🟡 built in part, the row says what is missing · 🔜 planned slice · ⏸ waits for an owner answer or another module.

Skeleton written 2026-12-09 before any code; filled 2026-12-09 after b1–b6 and the self-check on BD's ports (`docs/BD.md` § «What the API check covered»). The owner walked `bd-b6` on 2026-12-09 and approved the merge after five fixes (§ «The owner's walk» below; DECISIONS §35 «after the walk»). Every row is built; the owner's values (thresholds, KPI targets, target values, the new-revenue window) stay empty and «مؤقت حتى اعتماد المالك» — an empty threshold never alerts.

## §1 المتطلبات

| § | Item | Implementation | Test | Status |
|---|---|---|---|---|
| §1 | اعتماد صلاحيات الاطلاع الشامل دون تعديل البيانات الأصلية للإدارات، مع استثناء البيانات الحساسة حسب الصلاحيات المعتمدة، حتى تكون مسؤولية كل إدارة عن صحة بياناتها واضحة. | `bd/access.ts` (door and roles); BD writes only its own collections (`bd/model.ts`) and, through their owners' services, targets (P1), tasks (P6), notices (P5), leads and partnerships (P8) | `bd-b1.test.ts` «BD's roles open no other module»; every slice's refusals | ✅ |
| §1.1 | إتاحة صلاحية الاطلاع على جميع إدارات الجمعية وبياناتها وتقاريرها وفق الصلاحيات المعتمدة. | `bd/door.ts` over Governance's hub with BD's reader (`governance/hub.service.ts` P2); `BD_READ_MAP` in `schemas/bd.ts` | `bd-b1.test.ts` «the door is BD's own…», «only what §2 lists…» | ✅ |
| §1.2 | توفير لوحة تحكم شاملة لمتابعة الأداء المالي والإداري والتشغيلي. | `bd/dashboard.ts` — Governance's read ports (P3) plus profitability from Finance and BD's own work; web `pages/bd/HomePage.tsx` | `bd-b2.test.ts` «BD and the executive read the board…» | ✅ |
| §1.3 | الربط التلقائي بين المستهدفات والنتائج الفعلية للإدارات، مع احتساب نسب الإنجاز والفجوات. | the one store `core/targets` through `bd/targets.ts` (P1); actuals read from the owning module (`governance/actuals.ts`), achievement and gap computed | `bd-b2.test.ts` «BD creates a target…»; Governance g4 | ✅ |
| §1.4 | إدارة المشاريع التطويرية، وإسناد المهام والإشعارات، ورفع المستندات، ورصد الفرص والمخاطر والتوصيات ومتابعة تنفيذها. | `bd/projects.service.ts`, `bd/tasks.service.ts` (P6), `bd/notices.ts` (P5), `bd/kinds.ts` (opportunities, risks, recommendations), `bd/growth.ts` (P8), the archive `BDD-` | `bd-b3.test.ts`, `bd-b4.test.ts`, `bd-b5.test.ts` | ✅ |
| §1.5 | توفير تنبيهات تلقائية عند انخفاض الأداء عن المستهدف أو تأخر تنفيذ المهام والمشاريع. | low performance and late work through Governance's alerts with BD told (P4); BD's own rules in `bd/alerts.ts` (job `bd.smartAlerts`) | `bd-b2.test.ts` «the low-performance alert reaches BD once»; `bd-b3.test.ts` «late projects…»; `bd-b6.test.ts` «التنبيهات الذكية» | ✅ |
| §1.6 | الاحتفاظ بسجل التعديلات والإجراءات والاعتمادات. | every step a `bdEvents` row and an audit entry (`bd/registers.ts`, `bd/projects.service.ts`); «السجل» `bd/log.ts` with search and exports | `bd-b3.test.ts` «an edit keeps the fields before and after…»; `bd-b6.test.ts` «السجل» | ✅ |

## §1.7 القائمة — the twelve tiles

| § | القسم — الوصف | Implementation | Test | Status |
|---|---|---|---|---|
| §1.7 | لوحة الأداء — أداء جميع الإدارات | `/bd` → `pages/bd/HomePage.tsx` | `bd-b2.test.ts` | ✅ |
| §1.7 | المستهدفات — المالية والتشغيلية | `/bd/targets` (Governance's target screens with `base="/bd"`) | `bd-b2.test.ts` | ✅ |
| §1.7 | الخطط التشغيلية — إعداد ومتابعة الخطط | `/bd/plans` — kind `plan` in `bd/kinds.ts` | `bd-b4.test.ts` «الخطط التشغيلية» | ✅ |
| §1.7 | المشاريع — المشاريع التطويرية | `/bd/projects` — `bd/projects.service.ts`, `pages/bd/ProjectsPages.tsx` | `bd-b3.test.ts` | ✅ |
| §1.7 | التحليل والتقارير — تحليل نتائج الإدارات | `/bd/analysis` (`pages/bd/AnalysisPage.tsx`) · `/bd/kpi`, `/bd/log` and the `bd.*` exports (`pages/bd/insights.tsx`) | `bd-b2.test.ts` «the analysis groups…»; `bd-b6.test.ts` | ✅ |
| §1.7 | إدارة المهام — الإسناد والمتابعة | `/bd/tasks` over the platform's tasks (`bd/tasks.service.ts`, P6) | `bd-b3.test.ts` «stages, progress…» | ✅ |
| §1.7 | فرص التطوير — التحسين والابتكار | `/bd/improvements` — kind `improvement` | `bd-b4.test.ts` «فرص التطوير» | ✅ |
| §1.7 | المخاطر والتحديات — رصد ومعالجة المعوقات | `/bd/risks` — kind `risk` | `bd-b4.test.ts` «المخاطر والتحديات» | ✅ |
| §1.7 | الفرص والشراكات — فرص نمو الجمعية | `/bd/growth` — `bd/growth.ts`, hand-over to Sales or Sustainability (P8) | `bd-b5.test.ts` «الفرص والشراكات» | ✅ |
| §1.7 | الشؤون القانونية — إرسال ومتابعة الطلبات | the tile opens Legal's sender screens (BD is one of `legal.senderDepartmentCodes`) | `bd-b5.test.ts` «الشؤون القانونية…» | ✅ |
| §1.7 | الإشعارات — التواصل مع الإدارات | `/bd/notices` on Governance's notice machinery with BD as sender (P5), `BDN-` | `bd-b3.test.ts` «الإشعارات» | ✅ |
| §1.7 | الأرشيف — الدراسات والمستندات | `/bd/archive` — `BDD-` documents with versions in `core/documents`, plus the records' files read-only | `bd-b5.test.ts` «الأرشيف» | ✅ |

## §2 صلاحية الاطلاع على الإدارات

| § | الإدارة — البيانات المطلوب الاطلاع عليها | Implementation | Test | Status |
|---|---|---|---|---|
| §2 | المبيعات — الإيرادات، المستهدفات، العقود، العملاء، الفرص البيعية | `BD_READ_MAP` row → Sales' reports incl. the contract register `sales.report.contracts` (answer b); customers without personal data (answer c); Sales' targets in the one store | `bd-b1.test.ts` «only what §2 lists…», «a report off the map is refused…», «every pay column…» | ✅ |
| §2 | التسويق — الخطط، الحملات، نتائج الحملات، العملاء المحتملون | `BD_READ_MAP` row → Marketing's plan, campaign and lead reports | `bd-b1.test.ts` «only what §2 lists…», «a report off the map is refused…», «every pay column…» | ✅ |
| §2 | التشغيل — الطلبات، الزيارات، الحاويات، الكميات، الأخطاء التشغيلية | `BD_READ_MAP` row → Operations' requests, visits, containers, weights and delays reports | `bd-b1.test.ts` «only what §2 lists…», «a report off the map is refused…», «every pay column…» | ✅ |
| §2 | المالية — الإيرادات، المصروفات، التكاليف، الربحية | `BD_READ_MAP` row → Finance's revenue, expense, department, project, monthly and annual reports as the executive reads them; profitability on the dashboard | `bd-b1.test.ts` «only what §2 lists…», «a report off the map is refused…», «every pay column…» | ✅ |
| §2 | التنمية المستدامة — المبادرات، الفعاليات، الشراكات، الأثر البيئي | `BD_READ_MAP` row → Sustainability's initiative, volunteering, partnership and impact reports | `bd-b1.test.ts` «only what §2 lists…», «a report off the map is refused…», «every pay column…» | ✅ |
| §2 | الموارد البشرية — الهيكل التنظيمي، أداء الموظفين، الاحتياجات الوظيفية | `BD_READ_MAP` row → the org structure and employees without personal data or pay (`/bd/departments`, `/bd/employees`); appraisals, requisitions, trainings; payroll never listed (answer c) | `bd-b1.test.ts` «only what §2 lists…», «a report off the map is refused…», «every pay column…» | ✅ |
| §2 | خدمة العملاء — الشكاوى، رضا العملاء، الطلبات، سرعة الاستجابة | `BD_READ_MAP` row → Customer Service's complaints, satisfaction, conversations and response-time reports | `bd-b1.test.ts` «only what §2 lists…», «a report off the map is refused…», «every pay column…» | ✅ |
| §2 | التقنية — المشاريع التقنية، مراحل التنفيذ، التحديات | `BD_READ_MAP` row → IT's project report | `bd-b1.test.ts` «only what §2 lists…», «a report off the map is refused…», «every pay column…» | ✅ |
| §2 | المشتريات — تكاليف المشتريات، الطلبات، الموردون | `BD_READ_MAP` row → Procurement's requests, orders, supplier-invoices and suppliers reports | `bd-b1.test.ts` «only what §2 lists…», «a report off the map is refused…», «every pay column…» | ✅ |
| §2 | الحوكمة — الملاحظات الرقابية والإجراءات التصحيحية | `BD_READ_MAP` row → Governance's oversight notes and corrective actions | `bd-b1.test.ts` «only what §2 lists…», «a report off the map is refused…», «every pay column…» | ✅ |
| §2 | القانونية — العقود والطلبات القانونية المصرح بالاطلاع عليها | `BD_READ_MAP` row → contracts from Sales' register (answer b); BD's own legal requests in Legal's screens; Legal's reports never | `bd-b1.test.ts` «only what §2 lists…», «a report off the map is refused…», «every pay column…» | ✅ |

## §3 إدارة المستهدفات

| § | الخانة — التفاصيل | Implementation | Test | Status |
|---|---|---|---|---|
| §3 | السنة — تحديد السنة المستهدفة | the one store `core/targets` through `bd/targets.ts` (P1): `year` | `bd-b2.test.ts` | ✅ |
| §3 | المنطقة — اختيار المنطقة | the one store `core/targets` through `bd/targets.ts` (P1): `siteId` — an operating or collection site (answer e) | `bd-b2.test.ts` ««المنطقة» is an operating or collection site…» | ✅ |
| §3 | الإدارة — الإدارة المسؤولة | the one store `core/targets` through `bd/targets.ts` (P1): `departmentCode` | `bd-b2.test.ts` | ✅ |
| §3 | التصنيف — مادة – خدمة – مشروع | the one store `core/targets` through `bd/targets.ts` (P1): `classification.kind` (material / service / project) | `bd-b2.test.ts` | ✅ |
| §3 | الحد الأدنى — المستهدف الأدنى | the one store `core/targets` through `bd/targets.ts` (P1): `minValue` | `bd-b2.test.ts` | ✅ |
| §3 | الحد الأقصى — المستهدف الأعلى | the one store `core/targets` through `bd/targets.ts` (P1): `maxValue`; bounds never cross | `bd-b2.test.ts` | ✅ |
| §3 | المحقق — مرتبط ببيانات الإيرادات المعتمدة | read from the owning module's approved figures (`governance/actuals.ts`; BD's measures via `bd/reads.ts`), never typed | `bd-b2.test.ts`; `bd-b6.test.ts` «the nine KPIs are measures of the one store…» | ✅ |
| §3 | نسبة التحقيق — تحسب تلقائياً | computed by the store from the actual and the bounds | `bd-b2.test.ts` | ✅ |
| §3 | الفجوة المالية — الفرق بين المستهدف والمحقق | computed by the store; the analysis shows the money gap | `bd-b2.test.ts` «the analysis groups…» | ✅ |
| §3 | الفترة — شهري – ربع سنوي – سنوي | the one store `core/targets` through `bd/targets.ts` (P1): `periodKind` monthly / quarterly / yearly with its `period` | `bd-b2.test.ts` | ✅ |
| §3 | الإجراءات التطويرية — الإجراءات المقترحة لرفع الأداء | the one store `core/targets` through `bd/targets.ts` (P1): `developmentActions`; BD's recommendations and plans link to target cells (b4) | `bd-b2.test.ts`; `bd-b4.test.ts` | ✅ |

## §4 إدارة المشاريع التطويرية

| § | الخانة — التفاصيل | Implementation | Test | Status |
|---|---|---|---|---|
| §4 | اسم المشروع — المشروع التطويري | `bd/projects.service.ts`, `BdProject` in `bd/model.ts`; web `pages/bd/ProjectsPages.tsx`: `nameAr` | `bd-b3.test.ts` «a BD member opens a project…» | ✅ |
| §4 | الهدف — النتيجة المطلوبة | `bd/projects.service.ts`, `BdProject` in `bd/model.ts`; web `pages/bd/ProjectsPages.tsx`: `goal` | `bd-b3.test.ts` | ✅ |
| §4 | الإدارة المعنية — تحديد الإدارة | `bd/projects.service.ts`, `BdProject` in `bd/model.ts`; web `pages/bd/ProjectsPages.tsx`: `departmentId` | `bd-b3.test.ts` | ✅ |
| §4 | المسؤول — الموظف المسؤول عن التنفيذ | `bd/projects.service.ts`, `BdProject` in `bd/model.ts`; web `pages/bd/ProjectsPages.tsx`: `responsibleUserId` — an active employee of the department or of BD | `bd-b3.test.ts` «the responsible is an active employee…» | ✅ |
| §4 | الجدول الزمني — تاريخ البداية والنهاية | `bd/projects.service.ts`, `BdProject` in `bd/model.ts`; web `pages/bd/ProjectsPages.tsx`: `startDate`, `endDate` in order | `bd-b3.test.ts` | ✅ |
| §4 | الميزانية — التكلفة المعتمدة | `bd/projects.service.ts`, `BdProject` in `bd/model.ts`; web `pages/bd/ProjectsPages.tsx`: `plannedBudgetHalalas` (planning only); approved cost and spending read from Finance's requests linked to the project (P7 — Q14) | `bd-b3.test.ts` | ✅ |
| §4 | نسبة الإنجاز — تحديث مستمر | computed from the stages; a typed figure with a reason only without stages (Q15) | `bd-b3.test.ts` «stages, progress…» | ✅ |
| §4 | المهام — مراحل تنفيذ المشروع | stages are platform tasks with `source bd_project` (P6) | `bd-b3.test.ts` «a stage is a platform task…» | ✅ |
| §4 | المعوقات — أسباب التأخير | `obstacles[]` with stop flag and resolution; a stopping one makes the project «متعثر» | `bd-b3.test.ts` «an obstacle that stops the project…» | ✅ |
| §4 | التوصيات — الحلول المقترحة | the project's `recommendations` field; the register «التوصيات» `BDC-` with a follow-up task (b4) | `bd-b3.test.ts`; `bd-b4.test.ts` «التوصيات ومتابعة تنفيذها» | ✅ |
| §4 | المرفقات — الدراسات والملفات | `bd/projects.service.ts`, `BdProject` in `bd/model.ts`; web `pages/bd/ProjectsPages.tsx`: `attachmentIds` (core files); listed read-only in «الأرشيف» | `bd-b3.test.ts`; `bd-b5.test.ts` «الأرشيف» | ✅ |
| §4 | حالة المشروع — جديد – جارٍ – متعثر – مكتمل | states new / running / stalled / complete; «مكتمل» needs every stage done and the BD manager's approval (Q16) | `bd-b3.test.ts` ««مكتمل» needs every stage done…» | ✅ |

## §5 التنبيهات الذكية لقسم التطوير

| § | مصدر التنبيه — سبب التنبيه | Implementation | Test | Status |
|---|---|---|---|---|
| §5 | المبيعات — انخفاض الإيرادات عن المستهدف | Governance's low-performance alert on the Sales revenue target tells BD (P4); listed in BD's register as «عبر الحوكمة» | `bd-b2.test.ts` «the low-performance alert reaches BD once»; `bd-b6.test.ts` | ✅ |
| §5 | المالية — ارتفاع التكاليف أو انخفاض الربحية | `bd/alerts.ts` (job `bd.smartAlerts`, closed month, `BdAlert` once per rule/period/scope): Finance's approved expenses vs the month before (`bd.alert.costRiseBp`) and the margin (`bd.alert.marginMinBp`) — Q29 | `bd-b6.test.ts` «التنبيهات الذكية» | ✅ (thresholds empty — the owner's) |
| §5 | التشغيل — ارتفاع الأخطاء التشغيلية | `bd/alerts.ts` (job `bd.smartAlerts`, closed month, `BdAlert` once per rule/period/scope): visits «لم تتم», late, rejected requests and complaint transfers to Operations (`bd.alert.opsErrorsMax`) — Q8 | `bd-b6.test.ts` «التنبيهات الذكية» | ✅ (threshold empty) |
| §5 | التسويق — انخفاض معدل تحويل العملاء | `bd/alerts.ts` (job `bd.smartAlerts`, closed month, `BdAlert` once per rule/period/scope): Marketing-sourced leads converted ÷ received (`bd.alert.conversionMinBp`) — Q30 | `bd-b6.test.ts` | ✅ (threshold empty) |
| §5 | التقنية — تأخر تنفيذ مشروع | Governance's late-work alert on IT projects tells BD (P4); listed in BD's register as «عبر الحوكمة» | `bd-b3.test.ts` «late projects reach the late-work alert»; `bd-b6.test.ts` | ✅ |
| §5 | الموارد البشرية — انخفاض مؤشرات الإنتاجية | `bd/alerts.ts` (job `bd.smartAlerts`, closed month, `BdAlert` once per rule/period/scope): tasks done on time per department (`bd.alert.onTimeMinBp`) and attendance violations per employee-day (`bd.alert.attendanceMaxBp`) — Q32 | `bd-b6.test.ts` «an empty threshold never alerts; a set one tells BD once…» | ✅ (thresholds empty) |
| §5 | التنمية المستدامة — تأخر تنفيذ المبادرات | `bd/alerts.ts` (job `bd.smartAlerts`, closed month, `BdAlert` once per rule/period/scope): initiatives past their visit day and not done (`bd.alert.initiativeGraceDays`) | `bd-b6.test.ts` | ✅ (grace days empty = first day late — rule active only once the owner opts in) |
| §5 | خدمة العملاء — ارتفاع الشكاوى | `bd/alerts.ts` (job `bd.smartAlerts`, closed month, `BdAlert` once per rule/period/scope): complaints vs the month before (`bd.alert.complaintsRiseBp`) | `bd-b6.test.ts` | ✅ (threshold empty) |
| §5 | المشتريات — ارتفاع تكلفة التوريد | `bd/alerts.ts` (job `bd.smartAlerts`, closed month, `BdAlert` once per rule/period/scope): Finance-approved supplier invoices vs the month before (`bd.alert.supplyCostRiseBp`) — Q33 | `bd-b6.test.ts` | ✅ (threshold empty) |

## §6 قياس أداء قسم التطوير نفسه

| § | مؤشر الأداء KPI — وحدة القياس | Implementation | Test | Status |
|---|---|---|---|---|
| §6 | نسبة تنفيذ الخطة التشغيلية — % | `bd/kpi.ts` — a measure of the one store (`module business_development`), target empty: the approved plans of the year: weight of activities done ÷ weight due by the period's end | `bd-b6.test.ts` «a recorded saving waits for Finance…», «the nine KPIs are measures…» | ✅ (target empty — the owner's) |
| §6 | نسبة تنفيذ المشاريع التطويرية — % | `bd/kpi.ts` — a measure of the one store (`module business_development`), target empty: development projects due in the period: completed ÷ all | `bd-b6.test.ts` «a recorded saving waits for Finance…», «the nine KPIs are measures…» | ✅ (target empty — the owner's) |
| §6 | الإيرادات الناتجة عن الفرص الجديدة — ريال | `bd/kpi.ts` — a measure of the one store (`module business_development`), target empty: Finance's approved revenue of customers from BD's hand-overs to Sales, cut to `bd.kpi.newRevenueMonths` (Q34) | `bd-b6.test.ts` «a recorded saving waits for Finance…», «the nine KPIs are measures…» | ✅ (target empty — the owner's) |
| §6 | الوفورات الناتجة عن تحسين الإجراءات — ريال | `bd/kpi.ts` — a measure of the one store (`module business_development`), target empty: only savings Finance confirmed (P9 `/bd/savings` — Q31); pending estimates shown apart | `bd-b6.test.ts` «a recorded saving waits for Finance…», «the nine KPIs are measures…» | ✅ (target empty — the owner's) |
| §6 | نسبة تقليل مدة الإجراءات — % | `bd/kpi.ts` — a measure of the one store (`module business_development`), target empty: average reduction of the process improvements' measured durations | `bd-b6.test.ts` «a recorded saving waits for Finance…», «the nine KPIs are measures…» | ✅ (target empty — the owner's) |
| §6 | عدد التحديات التي تمت معالجتها — عدد | `bd/kpi.ts` — a measure of the one store (`module business_development`), target empty: risks and challenges treated in the period | `bd-b6.test.ts` «a recorded saving waits for Finance…», «the nine KPIs are measures…» | ✅ (target empty — the owner's) |
| §6 | نسبة تنفيذ التوصيات المعتمدة — % | `bd/kpi.ts` — a measure of the one store (`module business_development`), target empty: recommendations approved and due in the period: «منفذة» ÷ all (cancelled left out) | `bd-b6.test.ts` «a recorded saving waits for Finance…», «the nine KPIs are measures…» | ✅ (target empty — the owner's) |
| §6 | عدد الخدمات المستحدثة — عدد | `bd/kpi.ts` — a measure of the one store (`module business_development`), target empty: development opportunities of kind «خدمة جديدة» implemented | `bd-b6.test.ts` «a recorded saving waits for Finance…», «the nine KPIs are measures…» | ✅ (target empty — the owner's) |
| §6 | نسبة تحسن أداء الإدارات — % | `bd/kpi.ts` — a measure of the one store (`module business_development`), target empty: change of the average achievement vs the same period a year before (Q35) — on BD's screen only | `bd-b6.test.ts` «a recorded saving waits for Finance…», «the nine KPIs are measures…» | ✅ (target empty — the owner's) |

## The owner's answers (DECISIONS §35 a–f)

| Answer | Item | Implementation | Test | Status |
|---|---|---|---|---|
| a | One target store for the whole association (Governance's `core/targets`, g4, with the module takeover on g6); BD creates and edits the same records through the same core service, never a second copy; every change by anyone a new version with reason, editor and time; the store has every §3 field; «المحقق» read from the owning module's approved figures, never typed | `bd/targets.ts` through Governance's `TargetsDesk` (P1): the same records, `source business_development`, a version per change | `bd-b2.test.ts` | ✅ |
| b | BD sees only its own legal requests (Legal's decision d); contracts come from Sales' contract register, read-only | contracts: `sales.report.contracts` in the door; legal: Legal's sender screens, BD's own requests only | `bd-b1.test.ts`; `bd-b5.test.ts` | ✅ |
| c | BD sees performance, the org structure and job needs; employees' personal data and salaries hidden; customers' personal data hidden as in Governance's decision b | personal columns and `BD_PAY_KEYS` left out, payroll resources never listed; customers and organizations by name only | `bd-b1.test.ts` «every pay column and every personal column…» | ✅ |
| d | Governance first; BD is built on top of it after Governance is merged | built after Governance was merged (`main` e49a363) and synced into `bd-b1` with `wt:sync bd` | — | ✅ |
| e | «المنطقة» means the operating and collection sites already in the system | «المنطقة» = an operating or collection site | `bd-b2.test.ts` | ✅ |
| f | BD reads every other department's records read-only (§1) and never edits them | BD's roles open no other module; every write goes through the owner's service | `bd-b1.test.ts` «BD's roles open no other module…» | ✅ |

## The owner's walk (2026-12-09 — DECISIONS §35 «after the walk»)

| Point | Item | Implementation | Test | Status |
|---|---|---|---|---|
| 1 | «مؤشرات الأداء»: every value in Arabic-Indic digits, like the rest | one formatter for every BD figure (`pages/bd/_format.ts`: `kpiValue`, `arNum`, `arPlain`, `sar`, `pct`) — KPI values, pagers, project counts and percents, weights, versions, shown numbers | `apps/web/src/test/bd-walk.test.ts` «point 1» | ✅ |
| 2 | «مؤشرات الأداء»: the same period picker as «لوحة متابعة الأداء» | Governance's `PeriodPicker` (period type + month / quarter / year) on `/bd/kpi` | `apps/web/src/test/bd-walk.test.ts` «point 2» | ✅ |
| 3 | «الاطلاع على الإدارات»: the table scrolls inside its card, on desktop and phone | `AppShell.tsx`: content column `minmax(0,1fr)` + `min-w-0`, so `Table`'s own scroller scrolls; measured headless on twenty BD pages at 1440–360 px | `apps/web/src/test/bd-walk.test.ts` «point 3» | ✅ |
| 4 | «الفرص والشراكات»: warn, not block, when the entity already has one open or handed over, and show it | `partyKey` on `BdGrowth`, `samePartyGrowth` and `GET /bd/growth/same-party` (`bd/growth.ts`); the form's notice and the record's list (`pages/bd/growth.tsx`) | `bd-walk.test.ts` «point 4» (2); `apps/web/src/test/bd-walk.test.ts` «point 4» | ✅ («مؤقت حتى اعتماد المالك») |
| 5 | A non-BD employee sees only the BD projects, tasks and actions where they are the responsible | unchanged read rules (`bd/projects.service.ts`, `bd/kinds.ts` `isWorker` / `circle`, `bd/plans.ts` `requireActivityWorker`) | `bd-walk.test.ts` «point 5» | ✅ |
