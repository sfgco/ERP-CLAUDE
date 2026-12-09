# Business Development [BD] «تطوير الأعمال» — demo walk

Slices (docs/BD_PLAN.md §18, approved in DECISIONS §35): **b1** the department and the read-only door · **b2** targets, the performance dashboard and the analysis · **b3** development projects, tasks and notices · **b4** operating plans, development opportunities, risks and challenges, recommendations · **b5** opportunities and partnerships, the legal tile, the archive · **b6** smart alerts, BD's own KPIs, the log, Finance's saving confirmation and the settings.

Answers a–f are the owner's (2026-12-08); every other answer (Q1–Q38) is «مؤقت حتى اعتماد المالك» (DECISIONS §35). Every owner value ships empty: the alert thresholds, the KPI targets, the target values and the new-revenue window. **An empty threshold never alerts.**

**Checked by the owner, not by automation:** the owner asked that their browser is not driven. The steps below rest on the API tests, an API walk with the sample logins on this folder's servers (§ «What the API check covered» at the end), and the web source tests. The owner walks the screens.

## Run it
```bash
cd ../erp-1-bd
git switch bd-b6                        # the last slice holds all six
pnpm install && pnpm seed && pnpm wt:dev bd   # API http://localhost:5500 · web http://localhost:5320 · DB eayni_bd
```
`pnpm seed` never touches what is already there.

Sample logins (password `Sample12345!`, sample data only; **every name, title and amount is invented**). None of the BD logins needs two-factor authentication: the BD roles come from the department, not from a stored role.

| Login | Who | Role | What to look at |
|---|---|---|---|
| `nawaf@eayni.local` | مدير تطوير الأعمال | manager of «تطوير الأعمال» → `bd_manager` | everything in «تطوير الأعمال»; approves plans, opportunities, recommendations, growth opportunities and project completion; the only one who changes «إعدادات تطوير الأعمال» |
| `raghad@eayni.local` | موظفة تطوير الأعمال | member → `bd_staff` | opens projects, plans, opportunities, risks, recommendations and growth opportunities; assigns tasks; sends notices; reads every department through the door |
| `reem@eayni.local` | موظفة المبيعات | Sales employee | the responsible on a project, a plan activity, a risk and a recommendation; receives the follow-up task |
| `sultan@eayni.local` | مدير المبيعات | Sales manager | told of the records that concern Sales; receives the lead BD hands over |
| `abdullah@eayni.local` | الإدارة التنفيذية | `executive` | reads every BD screen; every write is refused with the reason; sees no legal request (answer b) |
| `shahad@eayni.local` | محاسبة | `finance_staff` | «وفورات بانتظار التأكيد» under «المالية»: confirms or declines a saving (P9). Finance roles **must enrol two-factor authentication on the first login** (DECISIONS §2; docs/FINANCE.md) |

**What is already in this folder's database** (left by the API check below, not by the seed — a fresh `pnpm seed` elsewhere does not add them): project `BDP-2026-00001` (Sales, responsible reem, «جارٍ» with a non-stopping obstacle and a stage task); plans `BOP-2026-00001` (a draft with no activity — approval refused) and `BOP-2026-00002` (approved, its activity done by reem); opportunities `BDI-2026-00001` and `00002` (implemented, duration 5 → 2 days, a saving estimate of 15,000 ر.س each waiting for Finance); risk `BDR-2026-00001` (treated by reem); recommendation `BDC-2026-00001` («قيد التنفيذ», follow-up task to reem); growth opportunities `BDG-2026-00001` and `00002` handed to Sales as leads `LED-2026-00009` and `00010`.

## Walk — b1: the department and the door (about 5 minutes)
1. **Menu** — raghad and nawaf → group «تطوير الأعمال»: «تطوير الأعمال» (the board and the twelve tiles of §1.7 in the PDF's order), «الاطلاع على الإدارات», «الاطلاع على الموظفين», «المستهدفات», «التحليل والتقارير», «المشاريع التطويرية», «إدارة المهام», «الإشعارات», «الخطط التشغيلية», «فرص التطوير», «المخاطر والتحديات», «التوصيات», «الفرص والشراكات», «الأرشيف», «الشؤون القانونية», «مؤشرات الأداء», «التنبيهات الذكية», «السجل», «إعدادات تطوير الأعمال». abdullah → the reading entries only. reem → «إشعاراتي من تطوير الأعمال» only.
2. **The door** [§1.1, §2] — raghad → «الاطلاع على الإدارات» → a department → its reports: only what §2 lists for it. «الاطلاع على الموظفين»: name, department, job and status; no mobile, identity, address or salary (answer c). Sales' contracts come from Sales' register (answer b); Legal shows no report. reem opening `/bd/departments` is refused with the reason in Arabic (BD's door is BD's own).

## Walk — b2: targets, the board and the analysis (about 10 minutes)
3. **Targets** [§3] — raghad → «المستهدفات» → «توزيع مستهدف»: السنة, المنطقة (an operating or collection site — answer e), الإدارة, التصنيف, الحد الأدنى, الحد الأقصى, الفترة, الإجراءات التطويرية. «المحقق» is never typed: it is read from the owning module. It is the same record Governance sees (answer a): a second record for the same cell is refused whoever writes it; a change needs a reason and becomes version 2 by «تطوير الأعمال».
4. **The board** [§1.2] — «تطوير الأعمال»: the targets by status, profitability from Finance's approved figures, and BD's own work cards («مشاريع تطويرية جارية», «مشاريع متعثرة», «توصيات مفتوحة», «مخاطر وتحديات قيد المعالجة», «فرص نمو قيد الدراسة», «تنبيهات ذكية آخر ٣٠ يومًا», «وفورات بانتظار تأكيد المالية»). abdullah sees the same board.
5. **Analysis** — «التحليل والتقارير»: the period's targets by department, the average achievement, the money gap and a six-period trend.

## Walk — b3: projects, tasks and notices (about 10 minutes)
6. **Project** [§4] — raghad → «المشاريع التطويرية» → «مشروع جديد» with an empty form: every field names itself in Arabic. Open `BDP-2026-00001`: الهدف, الإدارة المعنية, المسؤول, the dates, the planned budget (planning only; the approved cost and the spending are read from Finance — Q14), «نسبة الإنجاز» computed from the stages, المعوقات, التوصيات, المرفقات, and the history of every step.
7. **Stages and status** — reem → the project → start a stage; an obstacle that stops the project makes it «متعثر» until resolved; «مكتمل» needs every stage done and nawaf's approval.
8. **Tasks** — «إدارة المهام»: assign a task to an employee of any department (the list follows the department — Q17). reem sees it in her tasks.
9. **Notices** — «الإشعارات» → «إرسال إشعار» to Sales; reem reads it under «إشعاراتي من تطوير الأعمال».

## Walk — b4: plans, opportunities, risks, recommendations (about 10 minutes)
10. **Plans** — «الخطط التشغيلية» → `BOP-2026-00001`: «اعتماد» is refused (no activity). `BOP-2026-00002`: approved; its activity done; «نسبة تنفيذ الخطة» = the weight done ÷ the weight not cancelled.
11. **Development opportunities** — «فرص التطوير» → `BDI-2026-00001`: «تحسين إجراء», duration 5 → 2 days (reduction 60%), the saving estimate «بانتظار تأكيد المالية».
12. **Risks** — «المخاطر والتحديات» → `BDR-2026-00001`: owner reem, treated with her note.
13. **Recommendations** — «التوصيات» → `BDC-2026-00001`: approved by nawaf, a follow-up task to reem; it turns «منفذة» only once the task is done.

## Walk — b5: growth, legal, archive (about 5 minutes)
14. **Growth** — «الفرص والشراكات» → `BDG-2026-00001`: «محالة» to Sales, the lead's number, state and assignee read live; a second hand-over is refused. «فرصة جديدة» with the entity «شركة المجمع التجريبي» (or «شركه المجمع التجريبي»): a warning lists `BDG-2026-00001` and `00002` with their state while the name is typed; saving is still allowed, and the record shows the same list (owner's walk, point 4). A partnership goes to Sustainability as a prospect (a registered entity and an owner of that department).
15. **Legal** — «الشؤون القانونية» opens Legal's sender screens for BD's own requests; abdullah sees none.
16. **Archive** — «الأرشيف»: add a study, then a new version of it (never replaced); «ملفات سجلات تطوير الأعمال» lists every BD record's attachments read-only.

## Walk — b6: alerts, KPIs, log, savings, settings (about 10 minutes)
17. **Settings** — nawaf → «إعدادات تطوير الأعمال»: the ten values are empty and marked «مؤقت حتى اعتماد المالك»; the two lists (opportunity kinds, risk levels) editable. raghad reads only; abdullah reads only.
18. **Smart alerts** [§5] — «التنبيهات الذكية»: the nine rules with their figure and threshold (all empty), and the two that arrive through Governance (Sales revenue, late IT projects). To see one fire: nawaf sets a threshold, e.g. «تنبيه انخفاض إنجاز المهام في موعدها (أدنى ٪ لكل إدارة)». The rule runs with the daily job (06:00 Riyadh); locally, restarting `pnpm wt:dev bd` runs it at once for the last closed month. Each alert is told to BD once per rule, month and department.
19. **KPIs** [§6] — «مؤشرات الأداء» → the period picker (period type, then month, quarter or year — the same as «لوحة متابعة الأداء»): the nine indicators, every figure in Arabic-Indic digits; «الوفورات» counts only what Finance confirmed, the pending estimates shown apart; targets are empty (the store's «المستهدفات» for `business_development`).
20. **Savings (Finance)** — shahad → «المالية» → «وفورات بانتظار التأكيد»: confirm an amount or decline with a reason, once; raghad and nawaf are told, the KPI counts it. raghad can read the list but not decide.
21. **Log** — «السجل»: search `BDI-2026-00001` → every step with person and time; «التقرير» → Excel or PDF. reem and ziad (Governance) are refused.

## What the API check covered
Run 2026-12-09 on this folder's servers (API 5500, DB `eayni_bd`) with the sample logins, through the API only — 32 checks, all passing:
- b1: meta with twelve tiles; departments and employees without personal or pay fields; Sales employee refused; the executive reads with no door.
- b2: board and analysis for BD and the executive.
- b3: people of a department for assignment; an empty project refused in Arabic; a project created (`BDP-`); the executive refused; the responsible starts it and records an obstacle; a task assigned to a Sales employee.
- b4: a plan (`BOP-`); approval without an activity refused; activity added; a staff member refused approval; the manager approves; the responsible marks the activity done; an opportunity (`BDI-`) implemented with a saving waiting for Finance and a 60% reduction; a risk treated by its owner; a recommendation approved → «قيد التنفيذ» with its task.
- b5: a growth opportunity handed to Sales as a lead; a second hand-over refused; the archive and the records' files.
- b6: nine KPIs, savings 0 with the estimate pending apart; nine alert rules, every threshold empty; settings editable by the manager only, all empty and provisional; a staff edit refused; the log searched by number by the executive; the log export preview; BD reads savings and cannot decide; Sales and Governance refused on KPIs, log and export.

The first run found one mistake in the check script itself (it read the people list's `id` instead of `userId`); after fixing the script, all 32 passed. While writing the coverage, the operational-error rule was found to count only visits not done and late requests; it now also counts requests Operations rejected and Customer Service complaint transfers to Operations, as the plan's Q8 says (`ops/reads.ts` `rejectedRequests`, `cs/reads.ts` `complaintTransfersTo`; `bd-b6.test.ts`).

## After the walk (2026-12-09)
The owner walked every flow above on this folder's servers; all passed. Five points were fixed on `bd-b6` (DECISIONS §35 «after the walk»):
1. «مؤشرات الأداء» shows every value in Arabic-Indic digits — and so does every number on BD's pages.
2. «مؤشرات الأداء» uses the same period picker as «لوحة متابعة الأداء».
3. «الاطلاع على الإدارات»: the table scrolls inside its card; the page never scrolls sideways (checked headless at 1440, 1024, 820, 768, 390 and 360 px on all twenty BD pages).
4. «الفرص والشراكات»: an entity that already has an opportunity open or handed over is warned about, with the list, on the form and on the record — never refused.
5. A test confirms that a non-BD employee (reem, majed) sees only the BD projects, stage tasks, plan activities, risks and recommendations where they are the responsible, and acts on those only.
