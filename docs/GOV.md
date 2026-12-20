# Governance and Oversight [GOV] — demo walk

Slices (docs/GOV_PLAN.md §15, approved in DECISIONS §34): **g1** the department, tasks with replies and approval, reminders on working days, settings · **g2** notices and circulars with read state · **g3** oversight notes and corrective actions · **g4** the one target store (distribution, actuals, low-performance alert) · **g5** the performance and compliance dashboards, the read-only hub, the late-work alert, the log and its exports · **g6** the six modules' own targets on the same store.

Answers a)–c) are the owner's (2026-12-08); every other answer (Q1–Q27) is «مؤقت حتى اعتماد المالك» (DECISIONS §34).

**Checked by the owner, not by automation:** the owner asked that their browser is not driven. The steps below were built on the API tests, an API walk with the sample logins on this folder's servers (§ «What the API check covered» at the end), the web build and the source tests. The owner walks the screens.

## Run it
```bash
cd ../erp-1-governance
git switch gov-g6                       # the last slice holds all six
pnpm install && pnpm seed && pnpm dev   # API http://localhost:5400 · web http://localhost:5310 · DB eayni_governance
```
`pnpm seed` never touches what is already there; on a database seeded before a slice it adds that slice's samples.

Sample logins (password `Sample12345!`, sample data only; **every name, title and amount in the sample is invented**). None of these logins needs two-factor authentication: the Governance roles come from the department, not from a stored role.

| Login | Who | Role | What to look at |
|---|---|---|---|
| `bassam@eayni.local` | مدير الحوكمة والرقابة | manager of «الحوكمة والرقابة» → `gov_manager` by implication | everything in «الحوكمة والرقابة»; the only one who changes «إعدادات الحوكمة والرقابة» |
| `ziad@eayni.local` | موظف الحوكمة والرقابة | member of «الحوكمة والرقابة» → `gov_staff` | sends tasks, notices and notes; distributes targets; reads every dashboard, department, employee and report |
| `reem@eayni.local` | موظفة المبيعات | Sales employee | receives tasks, the reminder notice, the circular and a corrective action; «مهامي من الحوكمة», «إشعاراتي من الحوكمة» |
| `majed@eayni.local` | موظف المبيعات | Sales employee | a second responsible on a task |
| `sultan@eayni.local` | مدير المبيعات | Sales department manager | changes his department's target with a reason (answer a); reads his department's notes and targets only |
| `fahad@eayni.local` | موظف التشغيل | Operations employee | the late corrective action and the alert to Operations |
| `abdullah@eayni.local` | الإدارة التنفيذية | `executive` | reads every Governance screen; every «حفظ» or «إرسال» is refused with the reason (Q21) |

The seed leaves: five tasks `GTK-2026-00001` … `00005` (one late, one replied and waiting for approval, one approved); three notices `GNT-2026-00001` reminder to reem (opened — «مقروء»), `00002` alert to Operations, `00003` circular to everyone (a notice only: since EP6 a Governance circular is not published in News — DECISIONS §40 Q8); two oversight notes `GON-2026-00001` violation on Operations with a corrective action past its deadline, `00002` administrative note on Sales with an open action for reem; three targets Governance distributed — Sales' «الإيرادات المعتمدة قبل الضريبة» for the current quarter (version 2: sultan lowered the minimum with a reason), Customer Service's «متوسط زمن الاستجابة للعميل» for the year (a maximum) and Procurement's «متوسط مدة معالجة طلب الشراء» for the year (a maximum). Their `TGT-…` numbers come after the modules' own targets, which the seed carries into the same store first (Sales, Customer Service and Marketing; g6): on this folder's database they are `TGT-2026-00012` … `00014`. Open them from «المستهدفات» by measure rather than by number.

## Walk — g1: tasks (about 10 minutes)

1. **Menu** — ziad and bassam → group «الحوكمة والرقابة»: «لوحة متابعة الأداء», «لوحة الالتزام», «الاطلاع على الإدارات», «الاطلاع على الموظفين», «مهام الحوكمة», «إسناد مهمة», «الإشعارات والتعاميم», «إرسال إشعار», «الملاحظات الرقابية», «تسجيل ملاحظة», «المستهدفات», «توزيع مستهدف», «السجل والتقارير», «إعدادات الحوكمة والرقابة». reem → «مهامي من الحوكمة», «إشعاراتي من الحوكمة», «الملاحظات الرقابية» (her actions only). abdullah → the reading entries only (no «إسناد», «إرسال», «تسجيل», «توزيع»).
2. **Assign** — ziad → «إسناد مهمة»: عنوان المهمة, الإدارة (the list of responsible employees follows it — Q4), الموظف المسؤول (one or more), تفاصيل المهمة, المرفقات, الأولوية (عادي / عاجل), تاريخ التسليم. «إسناد المهمة» with an empty form: every field names itself in Arabic. The number `GTK-…`, the assignment date and «جديدة» are the system's. [GOV §1.8, §3]
3. **Reply** — reem → «مهامي من الحوكمة» → the task → «بدء التنفيذ» → «ردي على المهمة»: «إرسال الرد» without a file is refused («إثبات الإنجاز» is required — Q6); with a PDF it reaches ziad (notification).
4. **Approve or return** — ziad → the task → «إعادة للاستكمال» with a reason (reem replies again — Q7) or «اعتماد الإنجاز» (any member of Governance, never the one who replied — Q2). «مكتملة» when every responsible's reply is approved (Q3).
5. **Late and reminders** — «مهام الحوكمة» → filter «متأخرة»: `GTK-2026-00003` (its date passed). Reminders: two working days before the date (Fri–Sat and holidays skipped) and one overdue alert (Q8); bassam → «إعدادات الحوكمة والرقابة» changes the working days; ziad reads them only (Q27).

## Walk — g2: notices and circulars (about 5 minutes)

6. **Send** — ziad → «إرسال إشعار»: المستلم (موظف / إدارة / جميع الموظفين), عنوان الإشعار, محتوى الإشعار, نوع الإشعار (تنبيه / تعميم / تذكير / ملاحظة), المرفقات. «إرسال». [GOV §1.7, §4]
7. **Read state** — «الإشعارات والتعاميم» → `GNT-2026-00001`: reem «مقروء» with the time (seeded as opened); `GNT-2026-00002`: the Operations employees «غير مقروء» until they open it in «إشعاراتي من الحوكمة» or the notification centre (Q11).
8. **Circular** — `GNT-2026-00003`: it reaches every employee as a notice with its read state and is not in News (EP6, DECISIONS §40 Q8, replacing Q12 on that point). A sent notice has no edit button (Q13).

## Walk — g3: oversight notes and corrective actions (about 5 minutes)

9. **Register** — ziad → «تسجيل ملاحظة»: الإدارة, النوع (مخالفة / ملاحظة إدارية), العنوان, الوصف, الموظف المعني (optional). The department's manager is told. [GOV §1.10]
10. **Corrective action** — the note → «طلب إجراء تصحيحي»: المسؤول (an employee or the manager of that department), الإجراء المطلوب, المدة (never before today). reem → `GON-2026-00002` → «رد المسؤول» with proof → ziad «إغلاق الإجراء» or «إعادة للاستكمال» with a reason; once every action is closed the note stays open until Governance closes it by hand — ziad «إغلاق الملاحظة» (an optional closing note); it never closes by itself (owner 2026-12-09, DECISIONS §34). `GON-2026-00001`'s action is late (shown on «لوحة الالتزام»).

## Walk — g4: targets (about 10 minutes)

11. **Distribute** — ziad → «توزيع مستهدف»: السنة, الفترة (شهري / ربع سنوي / سنوي), الإدارة المسؤولة, المنطقة (the operating and collection sites — answer c), التصنيف (مادة / خدمة / مشروع), المؤشر, الحد الأدنى, الحد الأقصى, الإجراءات التطويرية. A second target for the same cell is refused (Q16). [GOV §1.4]
12. **Actual, achievement and gap** — «المستهدفات» → the quarter's «الإيرادات المعتمدة قبل الضريبة» of Sales: the actual is Finance's approved revenue before VAT for the quarter; «نسبة الإنجاز» and «الفجوة» are computed, never typed (Q17). A target by site, or by a classification the module does not split, shows «لا يوجد مصدر للفعلي بهذا التفصيل» (Q18); a yearly target on a monthly average (the seeded response time and processing days) shows «هذا المؤشر يُقرأ شهريًا». [GOV §1.5]
13. **The manager's change (answer a)** — sultan → «المستهدفات» (his department only) → the same quarter's revenue target → «تعديل المستهدف» → «حفظ نسخة جديدة» with a reason: version 3 on a fresh seed (this folder's database is already at version 3 from the self-check), Governance is told; the history keeps every version with its reason and editor. reem and abdullah have no «تعديل المستهدف». A minimum above the maximum is refused in Arabic on every edit; on Sales' screen, a target above the maximum Governance set for the same cell is refused with «المستهدف أعلى من الحد الأقصى الذي حددته الحوكمة والرقابة لهذا المستهدف» (owner 2026-12-09).

## Walk — g5: dashboards, the hub and the log (about 15 minutes)

14. **«لوحة متابعة الأداء»** — ziad or abdullah: الفترة شهري / ربع سنوي / سنوي; sections «أعمال الحوكمة والرقابة», «الأداء المالي» (as the executive sees Finance), «الأداء الإداري», «الأداء التشغيلي», «المستهدفات في الفترة». Every card opens its list (e.g. «مهام متأخرة» → «مهام الحوكمة» filtered «متأخرة», same count). [GOV §1.2]
15. **«لوحة الالتزام»** — per department: headcount, platform and Governance tasks done in the period and not done (with the late ones), late corrective actions, open notes, unread notices, late tickets and the count of warnings; no attendance (DECISIONS §34 GOV-r (b)); choose a department to see its employees. [GOV §1.3]
16. **«الاطلاع على الإدارات»** — every department's facts → a department → «تقارير الإدارة»: choose a report, fields, period → «معاينة», «تصدير Excel», «تصدير PDF». The employees report shows no mobile, email, identity, birth date or bank column («أُخفي … حقلاً من البيانات الشخصية»); Legal's reports are not listed (answer b). Every run is in the audit log.
17. **«الاطلاع على الموظفين»** — name, number, department, position, status, Governance tasks and actions, other tasks open, late and done, unread notices, the count of warnings; no attendance (DECISIONS §34 GOV-r (b)); nothing personal.
18. **«السجل والتقارير»** — every task, notice, note and action with its last event; search by number or words (أ/ا, ة/ه spellings match), type, department, period, «المفتوحة فقط», «المتأخرة فقط»; «التقرير المصدَّر» → Excel or PDF. reem gets 403 on the export; abdullah exports.
19. **Read-only** — ziad opens «/finance/expenses» or «/ops/dashboard»: 403 as before; Governance never writes another department's record.

## Walk — g6: the modules' own targets on the same records (about 5 minutes)

20. sultan → «المبيعات» → المستهدفات: set a month's revenue target → ziad → «المستهدفات» shows the same record (by «الإدارة المالكة للمؤشر»); ziad's edit is the next version on sultan's screen. The same holds for Customer Service, Procurement, IT, Marketing and Sustainability KPI targets. [answer a]
21. **The module's own cells** — in «المستهدفات» a rep's target from Sales reads «المندوب: …» under the measure (a Marketing campaign or platform reads «الحملة: …» / «المنصة: …»), and its actual is the same figure as «المحقق» on Sales' screen (Finance's invoices before VAT by the rep's customers, or kilograms by material); Marketing's analysis metrics (e.g. «عدد المشاهدات») carry Marketing's Arabic name and Marketing's own figure. [GOV §1.5; answer a]


## What the API check covered
Run on 2026-12-09 with the sample logins against this folder's servers (API 5400, web 5310, database `eayni_governance`), by a script, not a browser:

- **Logins** — bassam, ziad, reem, sultan, fahad and abdullah sign in without a second factor; the web pages of the group answer 200.
- **Refusals before validation** — reem, sultan and abdullah on Governance's writes get 403 with the reason in Arabic before any 400; an empty body gets 400 with every message in Arabic and no English word.
- **Task flow** — ziad assigns to reem → reem starts → a reply without proof is refused → ziad cannot approve his own reply, a return needs a reason → reem replies again → bassam approves → «مكتملة»; reem's «مهامي من الحوكمة» holds her own tasks only; the reminder and reply notifications reach her and ziad.
- **Notices** — a reminder to reem is «غير مقروء» until she opens it, then «مقروء» with the time; a circular to everyone is a notice only, not in News (EP6); a sent notice has no edit.
- **Notes and actions** — a note on Sales tells its manager; an action with a past deadline or a responsible outside that department is refused; a reply needs proof; closing the last action closes the note.
- **Targets** — reem and abdullah cannot create or change; sultan changes his department's target with a reason → version 3, Governance told; a second target for the same cell gets 409; a Sales module target appears in Governance as the same record. After the fix below, Governance's actual equals the module's for every module cell, and the rep, campaign or platform is named.
- **Dashboards and the hub** — every section answers; Legal's reports are not in the hub (404 with the reason); the employees report has no personal column; Excel export works; reem's export gets 403.
- **Read-only** — Governance's members get 403 on Finance's requests and Operations' dashboard.

**Found and fixed in the self-check** (commit «self-check fix» on `gov-g6`, with tests in `gov-g6.test.ts`): Governance showed «لا يوجد مصدر للفعلي بهذا التفصيل» for a Sales cell by rep, material or tons and for Marketing's cells while the module's screen showed an achievement for the same record — Governance now reads them through Sales' and Marketing's own calculation (`salesCellActual`, `marketingCellActual`); a rep's cell looked like a second department target — it now names the rep, campaign or platform («نطاق المستهدف»), also in the low-performance alert; Marketing's analysis metrics showed their code (`mkt.views`) — they now carry Marketing's Arabic name.

**After the owner's walk on 5310 (2026-12-09):** «الاطلاع على الموظفين» shows HR's job title; every report in «تقارير الإدارة» shows the department's Arabic (ذكر/أنثى, دوام كامل, على رأس العمل…) in the preview, Excel and PDF, and Finance's reports open for ziad and bassam as the executive reads them; an empty «تاريخ التسليم» says «تاريخ التسليم مطلوب»; a field's message and the banner go once the field is fixed (attach a file after «أرفق إثبات الإنجاز»); «أُخفي ٧ حقول»; a note is closed by hand after its last action (step 10).

**After the owner's answers on the report (2026-12-09):** no edit crosses the bounds (Governance, the manager and all six module screens — `gov-g6.test.ts`); every read of another department by Governance goes through that department's exported read functions (`reads.ts`, `legacyTargets.ts`, service functions — `gov-reads.test.ts`); the older modules that still read other modules' collections are listed in DECISIONS §34.

**Records the self-check added** to this folder's database (a fresh `pnpm seed` elsewhere has none of them): `GTK-2026-00006` (approved), `GNT-2026-00004` (circular), `GNT-2026-00005` (reminder), `GON-2026-00003` (closed), `TGT-2026-00015` (a Sales month target for next month), and `TGT-2026-00012` is at version 3.

**Not covered here:** the screens themselves (the owner walks them — no browser was driven); the system admin's refusals (covered by the API tests only — the sample admin has no password unless `SEED_ADMIN_PASSWORD` is set).
