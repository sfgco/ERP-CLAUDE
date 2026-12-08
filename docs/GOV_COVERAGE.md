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
| §1.4 | توزيع المستهدفات حسب الإدارات والمناطق والمواد والخدمات والمشاريع بما يتوافق مع الخطة التشغيلية | | | 🔜 g4 |
| §1.5 | الربط التلقائي بين المستهدفات والنتائج الفعلية للإدارات، مع احتساب نسب الإنجاز والفجوات. | | | 🔜 g4 (actuals of the modules: g4, g6) |
| §1.6 | توفير تنبيهات تلقائية عند انخفاض الأداء عن المستهدف أو تأخر تنفيذ المهام والمشاريع. | | | 🔜 g5 |
| §1.7 | إتاحة إرسال الإشعارات والتعاميم لأي موظف أو إدارة أو لجميع موظفي الجمعية. | | | 🔜 g2 |
| §1.8 | إتاحة إنشاء المهام وإسنادها مباشرة إلى أي موظف، مع تحديد الأولوية والمدة الزمنية للتنفيذ. | | | 🔜 g1 |
| §1.9 | إرسال تنبيهات تلقائية عند اقتراب موعد التسليم أو تجاوز المدة المحددة. (يومين عمل) | | | 🔜 g1 |
| §1.10 | إتاحة تسجيل الملاحظات الرقابية وطلب الإجراءات التصحيحية ومتابعة إغلاقها. | | | 🔜 g3 |
| §1.11 | الاحتفاظ بسجل جميع المهام والإشعارات والإجراءات المتخذة، مع إمكانية البحث وتصدير التقارير. | | | 🔜 g1 (tasks), g2, g3, g5 (the log and the exports) |

## §2 صلاحيات قسم الحوكمة

| § | الصلاحية — التفاصيل | Implementation | Test | Status |
|---|---|---|---|---|
| §2 | الاطلاع على الإدارات — الوصول إلى جميع أقسام الجمعية | | | 🔜 g5 |
| §2 | الاطلاع على الموظفين — متابعة المهام والأداء والالتزام | | | 🔜 g5 |
| §2 | الاطلاع على التقارير — التقارير التشغيلية والإدارية والمالية | | | 🔜 g5 |
| §2 | إرسال الإشعارات — لموظف محدد أو إدارة أو جميع الموظفين | | | 🔜 g2 |
| §2 | إسناد المهام — لأي موظف في الجمعية مباشرة | | | 🔜 g1 |
| §2 | متابعة المهام — متابعة الإنجاز والتأخير | | | 🔜 g1 |
| §2 | تسجيل الملاحظات — رصد المخالفات والملاحظات الإدارية | | | 🔜 g3 |
| §2 | طلب إجراء تصحيحي — تحديد المسؤول والمدة المطلوبة للمعالجة | | | 🔜 g3 |
| §2 | تصدير التقارير — Excel وPDF | | | 🔜 g5 |

## §3 خانات إرسال المهام

| § | الخانة — التفاصيل | Implementation | Test | Status |
|---|---|---|---|---|
| §3 | رقم المهمة — تلقائي | | | 🔜 g1 |
| §3 | عنوان المهمة — كتابة نص | | | 🔜 g1 |
| §3 | الإدارة — قائمة منسدلة | | | 🔜 g1 |
| §3 | الموظف المسؤول — اختيار موظف أو أكثر | | | 🔜 g1 |
| §3 | تفاصيل المهمة — كتابة نص | | | 🔜 g1 |
| §3 | المرفقات — اختياري | | | 🔜 g1 |
| §3 | الأولوية — عادي – عاجل | | | 🔜 g1 |
| §3 | تاريخ الإسناد — تلقائي | | | 🔜 g1 |
| §3 | تاريخ التسليم — تحديد التاريخ | | | 🔜 g1 |
| §3 | حالة المهمة — جديدة – قيد التنفيذ – مكتملة – متأخرة | | | 🔜 g1 |
| §3 | رد الموظف — إرفاق الرد وإثبات الإنجاز | | | 🔜 g1 |
| §3 | اعتماد الإنجاز — من قسم الحوكمة | | | 🔜 g1 |

## §4 خانات إرسال الإشعارات

| § | الخانة — التفاصيل | Implementation | Test | Status |
|---|---|---|---|---|
| §4 | المستلم — موظف – إدارة – جميع الموظفين | | | 🔜 g2 |
| §4 | عنوان الإشعار — كتابة نص | | | 🔜 g2 |
| §4 | محتوى الإشعار — كتابة نص | | | 🔜 g2 |
| §4 | نوع الإشعار — تنبيه – تعميم – تذكير – ملاحظة | | | 🔜 g2 |
| §4 | المرفقات — اختياري | | | 🔜 g2 |
| §4 | حالة القراءة — مقروء – غير مقروء | | | 🔜 g2 |
| §4 | تاريخ ووقت القراءة — تلقائي | | | 🔜 g2 |

## The owner's answers (DECISIONS §34 a–c)

| Answer | Item | Implementation | Test | Status |
|---|---|---|---|---|
| a | One target store for the whole association, the only source of targets; Governance distributes; Business Development edits the same records later; a department manager changes his own department's target with a reason; every change a new version with reason, editor and time, Governance and BD notified | | | 🔜 g4 |
| a | The store carries BD's fields: year, region (operating or collection site), responsible department, classification (material, service or project, and which one), minimum and maximum target, period (monthly, quarterly, yearly), actual read from the owning module's approved figures, achievement % and gap computed, «الإجراءات التطويرية» | | | 🔜 g4 |
| a | The KPI targets each module lets its manager set (Sales, CS, Operations, Finance, Procurement, IT, Marketing, Sustainability, HR) become these same records, taken over and never copied | | | 🔜 g6 |
| b | Governance reads every department's records, reports and dashboards read-only and never edits another department's record; personal data of customers and employees masked or left out; no other department's legal requests | | | 🔜 g5 (every slice) |
| c | «المناطق» in §1.4 are the operating and collection sites already in the system | | | 🔜 g4 |
