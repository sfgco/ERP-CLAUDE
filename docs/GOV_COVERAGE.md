# Governance and Oversight coverage — every item of `docs/SPECS.md` `# GOV — الحوكمة والرقابة` → where it lives → the test that proves it

Rule: nothing is dropped silently. A row that is not built yet names its slice or what it waits for. Spec text is verbatim. The section numbers §1–§4 are ours (the owner's PDF has none — `docs/SPECS.md`). Slices (`docs/GOV_PLAN.md` §15): g1 the department and the tasks · g2 notices and circulars · g3 oversight notes and corrective actions · g4 the one target store in core · g5 the read-only hub, the two dashboards, alerts on low performance and late work, the log and the exports, the executive's view · g6 the module targets taken over by the store. The owner's answers a–c (2026-12-07, a revised 2026-12-08) and the questions Q1–Q27 are in `docs/GOV_PLAN.md` §16 and DECISIONS §34 (every answer other than a–c «مؤقت حتى اعتماد المالك»).

Status legend: ✅ built · 🟡 built in part, the row says what is missing · 🔜 planned slice · ⏸ waits for an owner answer or another module.

Skeleton written 2026-12-08 before any code. The Implementation and Test columns are filled by the slice that builds the row.

## §1 المتطلبات

| § | Item | Implementation | Test | Status |
|---|---|---|---|---|
| §1 | يمكنه القراءة فقط وليس التعديل لسلامة البيانات. | | | 🔜 g5 (every slice: Governance writes only its own records) |
| §1.1 | منح قسم الحوكمة صلاحية الاطلاع على جميع إدارات الجمعية وبياناتها وتقاريرها وفق ضوابط السرية المعتمدة. | | | 🔜 g5 |
| §1.2 | توفير لوحة تحكم شاملة لمتابعة الأداء المالي والإداري والتشغيلي. | | | 🔜 g5 |
| §1.3 | توفير لوحة تحكم شاملة لمتابعة التزام الإدارات والموظفين. | | | 🔜 g5 |
| §1.4 | توزيع المستهدفات حسب الإدارات والمناطق والمواد والخدمات والمشاريع بما يتوافق مع الخطة التشغيلية | «المستهدفات» `/governance/targets` and «مستهدف جديد» → `POST /governance/targets` (`targets.service.ts` over the one store `core/targets`, number `TGT-YYYY-#####`): year, period (monthly, quarterly, yearly), responsible department, site (answer c), classification material / service / project, measure, minimum and maximum, development actions; one record per cell (Q16) | `gov-g4.test.ts` «Governance creates a target per period, department, site and classification; one record per cell (Q16)»; `gov-g4.test.ts` «every missing field is named in Arabic; the bound a direction needs…» | ✅ g4 |
| §1.5 | الربط التلقائي بين المستهدفات والنتائج الفعلية للإدارات، مع احتساب نسب الإنجاز والفجوات. | `actuals.ts`: the actual is read from the owning module for the target's period (Finance revenue before VAT, the modules' KPI actuals); achievement % and gap computed on read, never stored (Q17); «لا يوجد مصدر للفعلي بهذا التفصيل» where the module cannot split by the target's detail (Q18) | `gov-g4.test.ts` «the actual is Finance's approved revenue before VAT; achievement and gap are computed, never stored»; `gov-g4.test.ts` «no source at that detail…» | 🟡 g4 — the modules' own target screens move onto the same records in g6 |
| §1.6 | توفير تنبيهات تلقائية عند انخفاض الأداء عن المستهدف أو تأخر تنفيذ المهام والمشاريع. | | | 🔜 g5 |
| §1.7 | إتاحة إرسال الإشعارات والتعاميم لأي موظف أو إدارة أو لجميع موظفي الجمعية. | «إشعار جديد» `/governance/notices/new` → `POST /governance/notices` (`notices.service.ts`): to chosen employees, one or more departments (their active employees) or every active employee; one `gov.notice` notification per recipient, never the sender; a «تعميم» to a department or to everyone is also published in News under «الحوكمة والرقابة» (Q12) | `gov-g2.test.ts` «an employee, a department, every employee: each recipient gets one notification…»; `gov-g2.test.ts` «a «تعميم» to a department or to everyone is published in News…» | ✅ g2 |
| §1.8 | إتاحة إنشاء المهام وإسنادها مباشرة إلى أي موظف، مع تحديد الأولوية والمدة الزمنية للتنفيذ. | «مهمة جديدة» `/governance/tasks/new` → `POST /governance/tasks` (`tasks.service.ts` `createTask`): any employee of the chosen department, priority عادي/عاجل, due date | `gov-g1.test.ts` «who may assign a task», «خانات إرسال المهام» | ✅ g1 |
| §1.9 | إرسال تنبيهات تلقائية عند اقتراب موعد التسليم أو تجاوز المدة المحددة. (يومين عمل) | Job `gov.taskReminders` (`jobs.ts`): one reminder when the due date is `gov.reminderBusinessDays` working days away or less (owner: 2), one overdue alert to the responsible, the sender and the Governance manager; repetition `gov.overdueRepeatBusinessDays` (empty) | `gov-g1.test.ts` «reminders on working days», «settings by the Governance manager» | ✅ g1 |
| §1.10 | إتاحة تسجيل الملاحظات الرقابية وطلب الإجراءات التصحيحية ومتابعة إغلاقها. | «ملاحظة رقابية جديدة» `/governance/notes/new` → `POST /governance/notes` (`notes.service.ts`, number `GON-YYYY-#####`): department, kind (violation / administrative), optional employee concerned; corrective actions `POST /governance/notes/:id/actions` (responsible, required action, deadline), the responsible's reply with proof, close or return with a reason; the note closes when every action is closed (or with a closing note when it has none); reminders `gov.actionReminders` on working days (Q15) | `gov-g3.test.ts` «the full cycle: request, reply with proof, close; the note closes when every action is closed»; `gov-g3.test.ts` «a reminder before the deadline, one overdue alert…» | ✅ g3 |
| §1.11 | الاحتفاظ بسجل جميع المهام والإشعارات والإجراءات المتخذة، مع إمكانية البحث وتصدير التقارير. | Tasks: append-only `GovEvent` per action; the register `/governance/tasks` with search and filters | `gov-g1.test.ts` «the responsible starts, replies…» (event list), ««متأخرة» is computed…» | 🟡 g1 tasks; notices g2, notes g3, the log and the exports g5 |

## §2 صلاحيات قسم الحوكمة

| § | الصلاحية — التفاصيل | Implementation | Test | Status |
|---|---|---|---|---|
| §2 | الاطلاع على الإدارات — الوصول إلى جميع أقسام الجمعية | | | 🔜 g5 |
| §2 | الاطلاع على الموظفين — متابعة المهام والأداء والالتزام | | | 🔜 g5 |
| §2 | الاطلاع على التقارير — التقارير التشغيلية والإدارية والمالية | | | 🔜 g5 |
| §2 | إرسال الإشعارات — لموظف محدد أو إدارة أو جميع الموظفين | `POST /governance/notices` — every member of Governance (Q1); other departments, the executive and the admin get 403 with the reason before the body is read | `gov-g2.test.ts` «every member of Governance sends; another department, the executive and the system admin are refused…» | ✅ g2 |
| §2 | إسناد المهام — لأي موظف في الجمعية مباشرة | `POST /governance/tasks` — every member of Governance (Q1); other departments, the executive and the admin get 403 with the reason | `gov-g1.test.ts` «every member of Governance assigns…» | ✅ g1 |
| §2 | متابعة المهام — متابعة الإنجاز والتأخير | Register `/governance/tasks` (state, department, employee, late, text) and the task page with each reply | `gov-g1.test.ts` ««متأخرة» is computed from the due date…» | ✅ g1 |
| §2 | تسجيل الملاحظات — رصد المخالفات والملاحظات الإدارية | `POST /governance/notes` — every member of Governance; the department manager is told (`gov.note.registered`); others 403 before the body | `gov-g3.test.ts` «a Governance member registers; the department manager is told; others are refused before the body is read» | ✅ g3 |
| §2 | طلب إجراء تصحيحي — تحديد المسؤول والمدة المطلوبة للمعالجة | `POST /governance/notes/:id/actions` with `responsibleUserId` (an employee or the manager of the note's department) and `deadline` (never before today); the action shows in the responsible's «مهامي»; a responsible never closes his own action | `gov-g3.test.ts` «the responsible belongs to the department (or manages it); the deadline never precedes today…»; `gov-g3.test.ts` «the corrective action shows in the responsible's «مهامي»» | ✅ g3 |
| §2 | تصدير التقارير — Excel وPDF | | | 🔜 g5 |

## §3 خانات إرسال المهام

| § | الخانة — التفاصيل | Implementation | Test | Status |
|---|---|---|---|---|
| §3 | رقم المهمة — تلقائي | `GTK-YYYY-#####` from `nextNumber('govTask')` | `gov-g1.test.ts` «number, assignment date and state are the system's…» | ✅ g1 |
| §3 | عنوان المهمة — كتابة نص | `title` (3–200) | `gov-g1.test.ts` «every missing field is named in Arabic…» | ✅ g1 |
| §3 | الإدارة — قائمة منسدلة | `departmentId` from the org chart's active departments | `gov-g1.test.ts` «every missing field…», «the responsible employees belong…» | ✅ g1 |
| §3 | الموظف المسؤول — اختيار موظف أو أكثر | `assignees[]` — one task, one number, one reply each (Q3), filtered by the department (Q4) | `gov-g1.test.ts` «the responsible employees belong to the chosen department (Q4)…» | ✅ g1 |
| §3 | تفاصيل المهمة — كتابة نص | `details` (3–20000) | `gov-g1.test.ts` «every missing field is named in Arabic…» | ✅ g1 |
| §3 | المرفقات — اختياري | `attachmentIds` claimed for `gov_task`; read by the task's circle only | `gov-g1.test.ts` «number, assignment date…» | ✅ g1 |
| §3 | الأولوية — عادي – عاجل | `priority` normal/urgent — «عادي – عاجل» | `gov-g1.test.ts` «every missing field…» | ✅ g1 |
| §3 | تاريخ الإسناد — تلقائي | `assignedAt` set by the server | `gov-g1.test.ts` «number, assignment date and state are the system's…» | ✅ g1 |
| §3 | تاريخ التسليم — تحديد التاريخ | `dueDate` (Riyadh day), never before today | `gov-g1.test.ts` «…the due date never precedes today» | ✅ g1 |
| §3 | حالة المهمة — جديدة – قيد التنفيذ – مكتملة – متأخرة | Computed (Q5): جديدة → قيد التنفيذ → مكتملة; متأخرة when not complete after the due date | `gov-g1.test.ts` ««متأخرة» is computed from the due date…» | ✅ g1 |
| §3 | رد الموظف — إرفاق الرد وإثبات الإنجاز | `POST /governance/tasks/:id/reply` text + at least one proof file (Q6); start; a returned reply is answered again (Q7); the responsible sees his task in «مهامي» (work source `gov_tasks`, Q9) | `gov-g1.test.ts` «the responsible starts, replies with proof…», «Governance returns a reply…», «the task shows in the responsible's «مهامي»…» | ✅ g1 |
| §3 | اعتماد الإنجاز — من قسم الحوكمة | `POST /governance/tasks/:id/assignees/:userId/approve|return` — any member of Governance, never his own reply (Q2); the approver is recorded | `gov-g1.test.ts` «who may answer and who may approve…», «…never approves his own reply (Q2)» | ✅ g1 |

## §4 خانات إرسال الإشعارات

| § | الخانة — التفاصيل | Implementation | Test | Status |
|---|---|---|---|---|
| §4 | المستلم — موظف – إدارة – جميع الموظفين | `recipientKind` employee / department / all with `recipientUserIds` or `recipientDepartmentIds` | `gov-g2.test.ts` «every missing field is named in Arabic; recipients by kind» | ✅ g2 |
| §4 | عنوان الإشعار — كتابة نص | `title` (3–200), number `GNT-YYYY-#####` | `gov-g2.test.ts` «every missing field is named in Arabic; recipients by kind» | ✅ g2 |
| §4 | محتوى الإشعار — كتابة نص | `body` (3–20000); never edited after sending (Q13) | `gov-g2.test.ts` «a notice is read only by its recipients, Governance and the executive; it is never edited (Q13)» | ✅ g2 |
| §4 | نوع الإشعار — تنبيه – تعميم – تذكير – ملاحظة | `type` alert / circular / reminder / note — «تنبيه – تعميم – تذكير – ملاحظة» | `gov-g2.test.ts` «every missing field is named in Arabic; recipients by kind» | ✅ g2 |
| §4 | المرفقات — اختياري | `attachmentIds` claimed for `gov_notice`; read by the recipients, Governance and the executive only | `gov-g2.test.ts` «attachments are optional and read by the recipients only» | ✅ g2 |
| §4 | حالة القراءة — مقروء – غير مقروء | The recipient's notification `readAt` (Q11): «مقروء» once opened in «إشعاراتي» `/governance/my-notices/:id` or the notification center (incl. «تحديد الكل كمقروء»); the register counts read/unread per notice | `gov-g2.test.ts` «opening the notice marks it read with its time; the register counts it…» | ✅ g2 |
| §4 | تاريخ ووقت القراءة — تلقائي | `readAt` set by the server on the first opening; shown per recipient on `/governance/notices/:id` | `gov-g2.test.ts` «opening the notice marks it read with its time; the register counts it…» | ✅ g2 |

## The owner's answers (DECISIONS §34 a–c)

| Answer | Item | Implementation | Test | Status |
|---|---|---|---|---|
| a | One target store for the whole association, the only source of targets; Governance distributes; Business Development edits the same records later; a department manager changes his own department's target with a reason; every change a new version with reason, editor and time, Governance and BD notified | `core/targets` (`Target` + append-only `TargetVersion`); Governance distributes; the department manager changes his own department's bounds with a reason (`POST /governance/targets/:id/versions`), Governance is told; every save a version with the reason, editor and role | `gov-g4.test.ts` «the manager changes his department's bounds with a reason; Governance is told; history keeps the old values»; `gov-g4.test.ts` «another department's manager, an employee and the executive cannot change…» | ✅ g4 |
| a | The store carries BD's fields: year, region (operating or collection site), responsible department, classification (material, service or project, and which one), minimum and maximum target, period (monthly, quarterly, yearly), actual read from the owning module's approved figures, achievement % and gap computed, «الإجراءات التطويرية» | The fields above on `Target`; the actual is read, never typed (`actuals.ts`) | `gov-g4.test.ts` «Governance creates a target per period, department, site and classification…» | ✅ g4 |
| a | The KPI targets each module lets its manager set (Sales, CS, Operations, Finance, Procurement, IT, Marketing, Sustainability, HR) become these same records, taken over and never copied | | | 🔜 g6 |
| b | Governance reads every department's records, reports and dashboards read-only and never edits another department's record; personal data of customers and employees masked or left out; no other department's legal requests | | | 🔜 g5 (every slice) |
| c | «المناطق» in §1.4 are the operating and collection sites already in the system | `siteId` from the operating and collection sites of the org chart (`/governance/targets/meta`) | `gov-g4.test.ts` «Governance creates a target per period, department, site and classification…» | ✅ g4 |
