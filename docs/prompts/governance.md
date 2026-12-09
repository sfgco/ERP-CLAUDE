# Start and finish a new department, Governance and Oversight [GOV] (owner prompt, 2026-12-08)

Start and finish a new department, Governance and Oversight [GOV] (الحوكمة والرقابة), in one run. Don't stop to ask me: where you would ask, take your recommendation, mark it «مؤقت حتى اعتماد المالك», record it and go on. Stop only for something that can't be undone; do everything else first and list it in your final reply.

Rules for the whole run:
- Don't touch erp-1 (it stays on main) or any other department's folder. Don't delete anything. Don't touch deploy-aws. Don't use my Chrome; skip visual checks.
- Public repo: no real names, emails, phone numbers, addresses or account data; sample data is fictional.
- The only merge into main I approve in this prompt is step 1. Don't merge the Governance branches.

0. Gate. Legal Affairs must be finished first. git fetch and confirm that main contains every legal-* branch and that DECISIONS records Legal as approved and merged after my walk. If not, stop now and tell me what is missing; do nothing else.

1. Register the department, the way infra-legal was done: a short branch infra-governance from origin/main in its own temporary worktree; add governance to DEPARTMENTS in scripts/wt.mjs (nameAr «الحوكمة والرقابة», branch prefix gov-, database eayni_governance, the next free port pair after Legal's, avoiding 5000 and every port already used, and its owns list: its module, pages, schemas, seed, fixtures, docs/GOV*, docs/prompts/governance.md), the CI branch filter, and docs/WORKTREES.md. Run the checks, push, wait for green CI, fast-forward main to infra-governance (I approve this one merge now), remove only that temporary worktree and keep its branch. Then run `pnpm wt:new governance g1` from ./erp-1-it (change nothing there) and work only in ./erp-1-governance.
   In the same infra-governance branch: `legal` is merged but is not in DEPARTMENT_CODES (packages/shared/src/constants.ts); it exists only because seedLegal.ts creates it, so the staging bootstrap and baseline never create it. Add `legal` («الشؤون القانونية») and `governance` («الحوكمة والرقابة») to DEPARTMENT_CODES and DEPARTMENT_NAMES_AR, fix whatever depends on the list (seeds, dashboards, counts, labels, the department smoke tests), and keep every department's tests green. `business_development` stays in Legal's demo seed until its own phase.
   Legal's seed already creates an org-chart department with the code `governance` («الحوكمة», with bassam as its manager and ziad as staff) as one of Legal's sending departments. Keep that one department and its code; don't create a second one. Its Arabic name becomes «الحوكمة والرقابة», and Legal's sender list, its seed and its tests must still pass with it.

2. Spec. The owner's requirements are below, transcribed from his PDF «متطلبات_قسم_الحوكمة_-_amended.pdf». Add them verbatim to docs/SPECS.md as a new chapter "# GOV — الحوكمة والرقابة"; the original has no section numbers, so number them §1–§4 as below and note that the numbers are ours. Add the GOV row to CLAUDE.md's specs table. If that PDF is in ~/Downloads or ~/Desktop, copy it to docs/specs/originals/governance.pdf; otherwise note that the original is pending.

---
# GOV — الحوكمة والرقابة
متطلبات قسم الحوكمة والرقابة – منصة ERB

## §1
يمكنه القراءة فقط وليس التعديل لسلامة البيانات.
1. منح قسم الحوكمة صلاحية الاطلاع على جميع إدارات الجمعية وبياناتها وتقاريرها وفق ضوابط السرية المعتمدة.
2. توفير لوحة تحكم شاملة لمتابعة الأداء المالي والإداري والتشغيلي.
3. توفير لوحة تحكم شاملة لمتابعة التزام الإدارات والموظفين.
4. توزيع المستهدفات حسب الإدارات والمناطق والمواد والخدمات والمشاريع بما يتوافق مع الخطة التشغيلية
5. الربط التلقائي بين المستهدفات والنتائج الفعلية للإدارات، مع احتساب نسب الإنجاز والفجوات.
6. توفير تنبيهات تلقائية عند انخفاض الأداء عن المستهدف أو تأخر تنفيذ المهام والمشاريع.
7. إتاحة إرسال الإشعارات والتعاميم لأي موظف أو إدارة أو لجميع موظفي الجمعية.
8. إتاحة إنشاء المهام وإسنادها مباشرة إلى أي موظف، مع تحديد الأولوية والمدة الزمنية للتنفيذ.
9. إرسال تنبيهات تلقائية عند اقتراب موعد التسليم أو تجاوز المدة المحددة. (يومين عمل)
10. إتاحة تسجيل الملاحظات الرقابية وطلب الإجراءات التصحيحية ومتابعة إغلاقها.
11. الاحتفاظ بسجل جميع المهام والإشعارات والإجراءات المتخذة، مع إمكانية البحث وتصدير التقارير.

## §2 صلاحيات قسم الحوكمة
| الصلاحية | التفاصيل |
|---|---|
| الاطلاع على الإدارات | الوصول إلى جميع أقسام الجمعية |
| الاطلاع على الموظفين | متابعة المهام والأداء والالتزام |
| الاطلاع على التقارير | التقارير التشغيلية والإدارية والمالية |
| إرسال الإشعارات | لموظف محدد أو إدارة أو جميع الموظفين |
| إسناد المهام | لأي موظف في الجمعية مباشرة |
| متابعة المهام | متابعة الإنجاز والتأخير |
| تسجيل الملاحظات | رصد المخالفات والملاحظات الإدارية |
| طلب إجراء تصحيحي | تحديد المسؤول والمدة المطلوبة للمعالجة |
| تصدير التقارير | Excel وPDF |

## §3 خانات إرسال المهام
| الخانة | التفاصيل |
|---|---|
| رقم المهمة | تلقائي |
| عنوان المهمة | كتابة نص |
| الإدارة | قائمة منسدلة |
| الموظف المسؤول | اختيار موظف أو أكثر |
| تفاصيل المهمة | كتابة نص |
| المرفقات | اختياري |
| الأولوية | عادي – عاجل |
| تاريخ الإسناد | تلقائي |
| تاريخ التسليم | تحديد التاريخ |
| حالة المهمة | جديدة – قيد التنفيذ – مكتملة – متأخرة |
| رد الموظف | إرفاق الرد وإثبات الإنجاز |
| اعتماد الإنجاز | من قسم الحوكمة |

## §4 خانات إرسال الإشعارات
| الخانة | التفاصيل |
|---|---|
| المستلم | موظف – إدارة – جميع الموظفين |
| عنوان الإشعار | كتابة نص |
| محتوى الإشعار | كتابة نص |
| نوع الإشعار | تنبيه – تعميم – تذكير – ملاحظة |
| المرفقات | اختياري |
| حالة القراءة | مقروء – غير مقروء |
| تاريخ ووقت القراءة | تلقائي |
---

3. The owner's answers. These are decisions, not provisional:
   a) Targets (owner, 2026-12-07, revised 2026-12-08): one target store for the whole association, the only source of targets. Governance distributes the targets by department, operating and collection site, material, service and project, in line with the operating plan. Business Development (a department that comes after Governance, with its own spec) creates and edits the same records too: both departments edit one record, never two copies. A department manager may change his own department's target, with a reason. Every change by anyone is a new version in the history, with the reason, the editor and the time, and Governance and Business Development are notified and see it. Build the store now with the fields Business Development's spec asks for, so it takes the store over later without a migration: year, region (an operating or collection site), responsible department, classification (material, service or project, and which one), minimum target, maximum target, period (monthly, quarterly or yearly), the actual (read from the approved figures of the owning module, e.g. Finance's approved revenue, never typed), achievement % and gap (computed), and «الإجراءات التطويرية» (free text, the proposed actions to raise performance). The KPI targets each module already lets its manager set (Sales, CS, Operations, Finance, Procurement, IT, Marketing, Sustainability, HR) become these same records, taken over and never copied.
   b) Confidentiality: Governance reads every department's records, reports and dashboards, read-only, and never edits another department's record. It does NOT see the personal data of customers and employees (phone, national ID, address, personal email, bank data, personal documents: masked or left out), and it does NOT see other departments' legal requests (only its own, as Legal's decision d) says). Salaries were not excluded by the owner.
   c) «المناطق» in §1.4 means the operating and collection sites already in the system.

4. Plan. Read CLAUDE.md, docs/WORKTREES.md, the GOV chapter, DECISIONS, and the platform pieces you will reuse or take over: the tasks store, notifications, news and circulars in the Employee Portal, every module's dashboard, KPIs and targets, the HR work calendar (for «يومين عمل»), attendance and compliance facts, the org structure, sites, the audit log and the export builder (Excel and PDF). Write docs/GOV_PLAN.md covering:
   - The takeover table: Governance tasks, notifications and circulars, and targets live on the platform's existing records (same number, no second copy).
   - Tasks: one task with one or more responsible employees (how each one replies with proof, and when the task counts as «مكتملة»); «متأخرة» computed from the due date; Governance approval of completion; the reminder two working days before the due date and the overdue alert, on the HR work calendar.
   - Notifications and circulars: recipients (one employee, a department, everyone), types, attachments, read status and read time per recipient, and the circular's link to the portal's news.
   - Oversight notes and corrective actions: the register, the responsible person, the deadline, the reply and proof, Governance closing it, and overdue alerts.
   - Targets versus results: the automatic link to each module's actual figures (read from the module's own KPI source, never recomputed differently), achievement and gap percentages, low-performance alerts, and late tasks and projects across modules.
   - The two dashboards (financial, administrative and operational performance; compliance of departments and employees), the confidentiality rules of 3b) enforced in the API, permissions (Governance staff, Governance manager, the executive's view), screens, reports, and the slices with their tests and the shared files they touch.
   - Open questions, each with options and your recommendation.
   Write docs/GOV_COVERAGE.md with one row per GOV item, all 🔜, with its slice. Save this prompt as docs/prompts/governance.md. Commit and push on gov-g1.

5. Approval. I approve your recommendations in advance. Add a new DECISIONS section, "Governance and Oversight — plan approval": record a)–c) as the owner's decisions (2026-12-07, a) revised 2026-12-08), and every other answer as «مؤقت حتى اعتماد المالك». Owner values stay empty (target values, alert thresholds), except the reminder lead time, which the spec sets at two working days. Commit and push.

6. Build every slice in order on stacked branches (gov-g1, then gov-g2 from gov-g1, and so on). Each slice needs:
   - The API, with permission checks before validation (403 before 400), and the confidentiality rules tested on every read.
   - Arabic RTL screens.
   - Refusals that say why, and an Arabic message for every missing required field.
   - Seed data.
   - Tests for every rule and refusal, including a test that sends every write an empty body and fails on any English message.
   - In the first slice, the Governance row in the department smoke tests.
   Run `pnpm wt:check governance`, commit with the spec citation, push, and add a line to a "Build log" at the end of docs/GOV_PLAN.md. Don't wait for CI between slices.

7. Walk. Seed demo users with the seed's usual sample password: a Governance manager, a Governance staff member, an employee who receives tasks and circulars, a department manager who changes a target, and the executive. My walk can't log in to accounts that require two-factor, so give every walk user a role that doesn't need it, or say which ones do. Write docs/GOV.md: a step-by-step walk with those users, including a task to two employees with proof and approval, a circular to everyone with read status, an oversight note with a corrective action, a target and a manager's change, both dashboards, the masked personal data, and the refusals to try. Update docs/GOV_COVERAGE.md (✅, or 🟡 with the reason).

8. Check yourself: start the API and web on Governance's ports against eayni_governance, run the walk's flows and refusals through the API, and fix what fails, with tests. Leave the servers running for my walk.

9. Wait until CI is green on every gov-* branch, and fix any red one. Then reply briefly in Arabic with:
   - The infra merge commit on main.
   - The branches and their last commits.
   - The CI result.
   - The questions you answered for me.
   - Anything left undone, and why.
   - The ports for my walk.
   Don't merge the Governance branches.

If the session stops (login, connection or usage limit), pick up from the Build log when I say continue.

## Note for step 1 (owner, 2026-12-08, same session)

Note for step 1: GitHub's check job now takes about 29–30 minutes, and main's run on 8ea2e98 was cancelled at the 30-minute limit (not a failure). In infra-governance, raise the check job's timeout-minutes in .github/workflows/ci.yml from 30 to 45 using exactly the same lines as commit 7110e00 on infra-deploy (git fetch, then git show 7110e00), so the two branches merge cleanly later.
