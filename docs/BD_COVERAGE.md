# Business Development coverage — every item of `docs/SPECS.md` `# BD — تطوير الأعمال` → where it lives → the test that proves it

Rule: nothing is dropped silently. A row that is not built yet names its slice or what it waits for. Spec text is verbatim. The section numbers §1–§6 are ours (the owner's PDF has none — `docs/SPECS.md`); §1.7 is the PDF's menu, drawn as twelve tiles. Slices (`docs/BD_PLAN.md` §18): b1 the department and the read-only door · b2 targets, the performance dashboard and the analysis · b3 development projects, tasks and notices · b4 operating plans, development opportunities, risks and challenges, recommendations · b5 opportunities and partnerships, the legal tile, the archive · b6 smart alerts, BD's own KPIs, the log and the reports. The owner's answers a–f (2026-12-08) and the questions Q1–Q38 are in `docs/BD_PLAN.md` §19 and DECISIONS §35 (every answer other than a–f «مؤقت حتى اعتماد المالك»).

Status legend: ✅ built · 🟡 built in part, the row says what is missing · 🔜 planned slice · ⏸ waits for an owner answer or another module.

Skeleton written 2026-12-09 before any code; nothing is built until Governance is merged into `main` (owner's answer d). The Implementation and Test columns are filled by the slice that builds the row.

## §1 المتطلبات

| § | Item | Implementation | Test | Status |
|---|---|---|---|---|
| §1 | اعتماد صلاحيات الاطلاع الشامل دون تعديل البيانات الأصلية للإدارات، مع استثناء البيانات الحساسة حسب الصلاحيات المعتمدة، حتى تكون مسؤولية كل إدارة عن صحة بياناتها واضحة. | | | 🔜 b1 (every slice: BD writes only its own records and, through their owners' services, the targets, tasks and notices — plan §3) |
| §1.1 | إتاحة صلاحية الاطلاع على جميع إدارات الجمعية وبياناتها وتقاريرها وفق الصلاحيات المعتمدة. | | | 🔜 b1 |
| §1.2 | توفير لوحة تحكم شاملة لمتابعة الأداء المالي والإداري والتشغيلي. | | | 🔜 b2 |
| §1.3 | الربط التلقائي بين المستهدفات والنتائج الفعلية للإدارات، مع احتساب نسب الإنجاز والفجوات. | | | 🔜 b2 |
| §1.4 | إدارة المشاريع التطويرية، وإسناد المهام والإشعارات، ورفع المستندات، ورصد الفرص والمخاطر والتوصيات ومتابعة تنفيذها. | | | 🔜 b3 (projects, tasks, notices, documents) · b4 (opportunities, risks, recommendations and their follow-up) · b5 (growth opportunities, the archive) |
| §1.5 | توفير تنبيهات تلقائية عند انخفاض الأداء عن المستهدف أو تأخر تنفيذ المهام والمشاريع. | | | 🔜 b2 (low performance: BD joins Governance's alert) · b3 (late work: BD's projects and tasks join Governance's alert) · b6 (§5) |
| §1.6 | الاحتفاظ بسجل التعديلات والإجراءات والاعتمادات. | | | 🔜 b3–b6 (every BD record's events from its slice) · b6 («السجل»: search and export) |

## §1.7 القائمة — the twelve tiles

| § | القسم — الوصف | Implementation | Test | Status |
|---|---|---|---|---|
| §1.7 | لوحة الأداء — أداء جميع الإدارات | | | 🔜 b2 |
| §1.7 | المستهدفات — المالية والتشغيلية | | | 🔜 b2 |
| §1.7 | الخطط التشغيلية — إعداد ومتابعة الخطط | | | 🔜 b4 |
| §1.7 | المشاريع — المشاريع التطويرية | | | 🔜 b3 |
| §1.7 | التحليل والتقارير — تحليل نتائج الإدارات | | | 🔜 b2 (the analysis of results) · b6 (BD's reports) |
| §1.7 | إدارة المهام — الإسناد والمتابعة | | | 🔜 b3 |
| §1.7 | فرص التطوير — التحسين والابتكار | | | 🔜 b4 |
| §1.7 | المخاطر والتحديات — رصد ومعالجة المعوقات | | | 🔜 b4 |
| §1.7 | الفرص والشراكات — فرص نمو الجمعية | | | 🔜 b5 |
| §1.7 | الشؤون القانونية — إرسال ومتابعة الطلبات | | | 🔜 b5 (Legal's own sender screens; BD's requests only) |
| §1.7 | الإشعارات — التواصل مع الإدارات | | | 🔜 b3 |
| §1.7 | الأرشيف — الدراسات والمستندات | | | 🔜 b5 |

## §2 صلاحية الاطلاع على الإدارات

| § | الإدارة — البيانات المطلوب الاطلاع عليها | Implementation | Test | Status |
|---|---|---|---|---|
| §2 | المبيعات — الإيرادات، المستهدفات، العقود، العملاء، الفرص البيعية | | | 🔜 b1 (reports; the contracts from Sales' register read-only — answer b; customers without personal data — answer c) · b2 (Sales' targets in the one store) |
| §2 | التسويق — الخطط، الحملات، نتائج الحملات، العملاء المحتملون | | | 🔜 b1 |
| §2 | التشغيل — الطلبات، الزيارات، الحاويات، الكميات، الأخطاء التشغيلية | | | 🔜 b1 (the operational errors as defined in Q8) |
| §2 | المالية — الإيرادات، المصروفات، التكاليف، الربحية | | | 🔜 b1 (reports) · b2 (profitability on the dashboard) |
| §2 | التنمية المستدامة — المبادرات، الفعاليات، الشراكات، الأثر البيئي | | | 🔜 b1 |
| §2 | الموارد البشرية — الهيكل التنظيمي، أداء الموظفين، الاحتياجات الوظيفية | | | 🔜 b1 (no personal data and no salaries — answer c) |
| §2 | خدمة العملاء — الشكاوى، رضا العملاء، الطلبات، سرعة الاستجابة | | | 🔜 b1 |
| §2 | التقنية — المشاريع التقنية، مراحل التنفيذ، التحديات | | | 🔜 b1 |
| §2 | المشتريات — تكاليف المشتريات، الطلبات، الموردون | | | 🔜 b1 |
| §2 | الحوكمة — الملاحظات الرقابية والإجراءات التصحيحية | | | 🔜 b1 |
| §2 | القانونية — العقود والطلبات القانونية المصرح بالاطلاع عليها | | | 🔜 b1 (contracts from Sales' register — answer b) · b5 (BD's own legal requests through Legal's rule — answer b) |

## §3 إدارة المستهدفات

| § | الخانة — التفاصيل | Implementation | Test | Status |
|---|---|---|---|---|
| §3 | السنة — تحديد السنة المستهدفة | | | 🔜 b2 (the one store `core/targets` — answer a) |
| §3 | المنطقة — اختيار المنطقة | | | 🔜 b2 (an operating or collection site — answer e) |
| §3 | الإدارة — الإدارة المسؤولة | | | 🔜 b2 |
| §3 | التصنيف — مادة – خدمة – مشروع | | | 🔜 b2 |
| §3 | الحد الأدنى — المستهدف الأدنى | | | 🔜 b2 |
| §3 | الحد الأقصى — المستهدف الأعلى | | | 🔜 b2 |
| §3 | المحقق — مرتبط ببيانات الإيرادات المعتمدة | | | 🔜 b2 (read from the owning module's approved figures, never typed — answer a) |
| §3 | نسبة التحقيق — تحسب تلقائياً | | | 🔜 b2 |
| §3 | الفجوة المالية — الفرق بين المستهدف والمحقق | | | 🔜 b2 |
| §3 | الفترة — شهري – ربع سنوي – سنوي | | | 🔜 b2 |
| §3 | الإجراءات التطويرية — الإجراءات المقترحة لرفع الأداء | | | 🔜 b2 |

## §4 إدارة المشاريع التطويرية

| § | الخانة — التفاصيل | Implementation | Test | Status |
|---|---|---|---|---|
| §4 | اسم المشروع — المشروع التطويري | | | 🔜 b3 |
| §4 | الهدف — النتيجة المطلوبة | | | 🔜 b3 |
| §4 | الإدارة المعنية — تحديد الإدارة | | | 🔜 b3 |
| §4 | المسؤول — الموظف المسؤول عن التنفيذ | | | 🔜 b3 |
| §4 | الجدول الزمني — تاريخ البداية والنهاية | | | 🔜 b3 |
| §4 | الميزانية — التكلفة المعتمدة | | | 🔜 b3 (planned budget typed; the approved cost and spending read from Finance — Q14) |
| §4 | نسبة الإنجاز — تحديث مستمر | | | 🔜 b3 |
| §4 | المهام — مراحل تنفيذ المشروع | | | 🔜 b3 (the platform's tasks store) |
| §4 | المعوقات — أسباب التأخير | | | 🔜 b3 |
| §4 | التوصيات — الحلول المقترحة | | | 🔜 b3 (the field) · b4 (the recommendations register and their follow-up) |
| §4 | المرفقات — الدراسات والملفات | | | 🔜 b3 |
| §4 | حالة المشروع — جديد – جارٍ – متعثر – مكتمل | | | 🔜 b3 |

## §5 التنبيهات الذكية لقسم التطوير

| § | مصدر التنبيه — سبب التنبيه | Implementation | Test | Status |
|---|---|---|---|---|
| §5 | المبيعات — انخفاض الإيرادات عن المستهدف | | | 🔜 b2 (Governance's low-performance alert on the Sales revenue target, BD told) · b6 (in BD's alert register) |
| §5 | المالية — ارتفاع التكاليف أو انخفاض الربحية | | | 🔜 b6 (thresholds empty until the owner gives them) |
| §5 | التشغيل — ارتفاع الأخطاء التشغيلية | | | 🔜 b6 (threshold empty) |
| §5 | التسويق — انخفاض معدل تحويل العملاء | | | 🔜 b6 (threshold: the target in the store, else empty) |
| §5 | التقنية — تأخر تنفيذ مشروع | | | 🔜 b3 (Governance's late-work alert, BD told) · b6 (in BD's alert register) |
| §5 | الموارد البشرية — انخفاض مؤشرات الإنتاجية | | | 🔜 b6 (threshold empty) |
| §5 | التنمية المستدامة — تأخر تنفيذ المبادرات | | | 🔜 b6 (threshold empty) |
| §5 | خدمة العملاء — ارتفاع الشكاوى | | | 🔜 b6 (threshold empty) |
| §5 | المشتريات — ارتفاع تكلفة التوريد | | | 🔜 b6 (threshold empty) |

## §6 قياس أداء قسم التطوير نفسه

| § | مؤشر الأداء KPI — وحدة القياس | Implementation | Test | Status |
|---|---|---|---|---|
| §6 | نسبة تنفيذ الخطة التشغيلية — % | | | 🔜 b6 (computed — the plans of b4; target empty) |
| §6 | نسبة تنفيذ المشاريع التطويرية — % | | | 🔜 b6 (computed — the projects of b3; target empty) |
| §6 | الإيرادات الناتجة عن الفرص الجديدة — ريال | | | 🔜 b6 (computed from Finance's approved revenue — the referrals of b5; target empty) |
| §6 | الوفورات الناتجة عن تحسين الإجراءات — ريال | | | 🔜 b6 (manual, counted only when Finance confirms — Q31; target empty) |
| §6 | نسبة تقليل مدة الإجراءات — % | | | 🔜 b6 (manual measured durations, computed average — b4 records; target empty) |
| §6 | عدد التحديات التي تمت معالجتها — عدد | | | 🔜 b6 (computed — the risks and challenges of b4; target empty) |
| §6 | نسبة تنفيذ التوصيات المعتمدة — % | | | 🔜 b6 (computed — the recommendations of b4; target empty) |
| §6 | عدد الخدمات المستحدثة — عدد | | | 🔜 b6 (computed — the development opportunities of b4; target empty) |
| §6 | نسبة تحسن أداء الإدارات — % | | | 🔜 b6 (computed from the one target store; target empty) |

## The owner's answers (DECISIONS §35 a–f)

| Answer | Item | Implementation | Test | Status |
|---|---|---|---|---|
| a | One target store for the whole association (Governance's `core/targets`, g4, with the module takeover on g6); BD creates and edits the same records through the same core service, never a second copy; every change by anyone a new version with reason, editor and time; the store has every §3 field; «المحقق» read from the owning module's approved figures, never typed | | | 🔜 b2 |
| b | BD sees only its own legal requests (Legal's decision d); contracts come from Sales' contract register, read-only | | | 🔜 b1 (contracts) · b5 (legal tile) |
| c | BD sees performance, the org structure and job needs; employees' personal data and salaries hidden; customers' personal data hidden as in Governance's decision b | | | 🔜 b1 (every read through the door) |
| d | Governance first; BD is built on top of it after Governance is merged | — | — | 🔜 every slice starts after `wt:sync bd` brings Governance in |
| e | «المنطقة» means the operating and collection sites already in the system | | | 🔜 b2 |
| f | BD reads every other department's records read-only (§1) and never edits them | | | 🔜 b1 (every slice) |
