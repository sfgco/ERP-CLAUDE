# OPS coverage — every bullet of `docs/SPECS.md` `# OPS — التشغيل` → where it lives → the test that proves it

Rule: nothing is dropped silently. A row that is not built yet names its slice or what it waits for. Spec text is verbatim; the words before « — » are the spec's own sub-heading for that list. Slices (`docs/OPS_PLAN.md` §9 — the spec has no phases of its own): O1 roles and intake (the takeover of the thin stages) · O2 visits, field staff, weights, scrap, calendar · O3 containers, vehicles, deliveries, availability · O4 dashboard, reports, Finance notices. Questions Q1–Q19 are in `docs/OPS_PLAN.md` §10.

Status legend: ✅ built · 🟡 built in part, the row says what is missing · 🔜 planned slice · ⏸ waits for an owner answer or another module.

**Status after O1 (2026-12-01, branch `ops-o1`, not merged):** the three Operations roles, the intake over Sales requests, initiatives, free destruction requests and Customer Service transfers (one row per source, the source's own number and state), Operations actions through the source ports, assignment, site correction, the late-to-schedule rule, settings and teams are built and tested by the API suite; the screens were **not** checked in a browser (the owner walks them).

**Skeleton written 2026-12-01 before any code: every row is 🔜.** The Implementation and Test columns are filled by the slice that builds the row; the slice named in the Status column is the proposal of the plan and changes with the owner's answers. Several rows are already served in part by the thin Operations stages of Sales, Sustainability and Customer Service (plan §2); they stay 🔜 until the Operations module takes them over and tests them.

## §1 الهدف من القسم

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §1 | تنظيم وإدارة العمليات التشغيلية والميدانية للجمعية، واستقبال الطلبات والإشعارات من الأقسام المرتبطة، وتنفيذ خدمات بيع السكراب وتوصيل الحاويات والزيارات الميدانية، مع متابعة توفر السيارات والحاويات وتوزيعها حسب المناطق داخل المملكة العربية السعودية. |  |  | 🔜 O1–O4 |

## §2.1 استقبال الإشعارات والطلبات من الأقسام المرتبطة

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §2.1 | يستقبل قسم التشغيل الطلبات والإشعارات المحالة آلياً من الأقسام التالية | `modules/ops/jobs.service.ts` — the intake index `opsJobs` over the source records, refreshed from the sources on every read (`syncJobs`), one row per source; `/ops/requests` | `ops-o1.test.ts` «one intake over Sales, Sustainability and Customer Service…» | ✅ O1 |
| §2.1 | المبيعات: إشعارات العقود الجديدة، طلبات بيع السكراب، خدمات الجمع، وتوصيل الحاويات. | Sales requests that reached Operations through `modules/sales/opsPort.ts` (service requests, scrap, rentals, container sale, contracts' requests); the Sales referral notice goes to the Operations desk | `ops-o1.test.ts` «one intake…», «members are…» | 🟡 O1 — contract schedule dates as visits O2 (Q13) |
| §2.1 | التنمية المستدامة والشراكات: طلبات المبادرات، استلام المواد المفروزة، طلبات الإتلاف المجاني، وتوفير الحاويات. | Initiatives and free destruction requests through `modules/sustainability/opsPort.ts` | `ops-o1.test.ts` «Sustainability and Customer Service records…» | 🟡 O1 — «توفير الحاويات» ⏸ SUS §7 غير مفعلة حالياً (plan §11 item 9) |
| §2.1 | المشتريات: إشعارات استلام الحاويات والمعدات من الموردين. |  |  | 🔜 O3 — recorded by Operations until the Procurement module exists (Q9) |
| §2.1 | خدمة العملاء: طلبات الجمع والاستفسارات التشغيلية المحالة للتنفيذ. | Customer Service transfers to «التشغيل» through `modules/cs/opsPort.ts`; the desk receives them (`transferReach`) | `ops-o1.test.ts` «Sustainability and Customer Service records…», «members are…» | 🟡 O1 — app collection requests ⏸ customer-app decision |
| §2.1 | بيانات الطلب — رقم الطلب وتاريخ الإحالة. | `number` = the source's own number; `referredAt` = first hand-off to Operations (Sales action log), registration (Sustainability), transfer time (CS) | `ops-o1.test.ts` «one intake…» | ✅ O1 |
| §2.1 | بيانات الطلب — القسم المحيل والجهة المستفيدة. | `departmentCode` / `departmentAr`, `beneficiary` (customer or entity name) | `ops-o1.test.ts` «one intake…» | ✅ O1 |
| §2.1 | بيانات الطلب — نوع الخدمة وتفاصيل الطلب. | `serviceAr`; the request page shows the source's own data read-only (`source.facts`) | `ops-o1.test.ts` «an Operations action goes through the source port…» | ✅ O1 |
| §2.1 | بيانات الطلب — المنطقة والمدينة والعنوان. | `site` from the source; Operations corrects it (`siteCorrected` survives later reads); regions = the 13-region list; cities empty until the owner gives them (free text) | `ops-o1.test.ts` «assignment…», «settings and teams…» | ✅ O1 |
| §2.1 | بيانات الطلب — الموظف المسؤول عن التنفيذ. | `assigneeUserId` on the job (Operations people only; reassignment needs a reason; notice `ops.job.assigned`); a CS transfer's own assignee is set through CS | `ops-o1.test.ts` «assignment…» | ✅ O1 |
| §2.1 | بيانات الطلب — الموعد المقترح للتنفيذ. | `proposedAt` on the job; the source's requested date and appointment shown beside it | `ops-o1.test.ts` «assignment…» | ✅ O1 |
| §2.1 | بيانات الطلب — المرفقات والملاحظات. | the source's files read-only; Operations' own notes and files on the job (owner type `ops_job`) | `ops-o1.test.ts` «assignment…» | ✅ O1 |
| §2.1 | بيانات الطلب — حالة الطلب وسجل الإجراءات. | the source's state and log (one stage log, on the source); Operations' own log `opsJobEvents` | `ops-o1.test.ts` «an Operations action goes through the source port…» | ✅ O1 |
| §2.1 | حالات الطلب: جديد، قيد المراجعة، مجدول، قيد التنفيذ، مكتمل، مؤجل، ملغي، مرفوض مع توضيح السبب. | the `ops_*` states of the Sales and Sustainability workflows, verbatim (`OPS_REQUEST_STATE_AR`); reasons required by the workflows | `ops-notifications.test.ts` «حالات الطلب…», `ops-o1.test.ts` «an Operations action…» | ✅ O1 |

## §2.2 خدمة بيع السكراب

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §2.2 | إدارة العمليات الميدانية المتعلقة ببيع السكراب، بالتنسيق مع قسم المبيعات. |  |  | 🔜 O2 |
| §2.2 | آلية العمل — 1. استقبال طلب بيع السكراب المحال من المبيعات. | scrap requests in the intake from «طلب زيارة تقييم» | `ops-o1.test.ts` «scrap…» | ✅ O1 |
| §2.2 | آلية العمل — 2. تحديد موعد زيارة لمعاينة المواد وتقييم الكميات. |  |  | 🔜 O2 |
| §2.2 | آلية العمل — 3. تسجيل نوع المادة والكمية والوزن التقديري والموقع. |  |  | 🔜 O2 |
| §2.2 | آلية العمل — 4. رفع الصور وتقرير المعاينة. |  |  | 🔜 O2 |
| §2.2 | آلية العمل — 5. توثيق السعر المتفق عليه بالتنسيق مع المبيعات. | Sales' agreed price shown read-only on the Operations page; Operations cannot set the proposed or agreed price (assessment, `record_assessment`, «رفع مهمة» only repeats Sales' price) — Q2 | `ops-o1.test.ts` «scrap…», `sales-s2.test.ts` «scrap…» | ✅ O1 |
| §2.2 | آلية العمل — 6. جدولة عملية الجمع والنقل. |  |  | 🔜 O2 (vehicle booking O3) |
| §2.2 | آلية العمل — 7. تسجيل الوزن الفعلي ومحضر الاستلام والتسليم. |  |  | 🔜 O2 |
| §2.2 | آلية العمل — 8. تحديث حالة الطلب وإشعار المبيعات والمالية باستكمال العملية. |  |  | 🔜 O2 |
| §2.2 | البيانات المطلوبة: اسم الجهة، الموقع، نوع المادة، الكمية التقديرية والفعلية، الصور، تاريخ الزيارة، الموظف المسؤول، السعر المتفق عليه، محضر الاستلام، والملاحظات. |  |  | 🔜 O2 |

## §2.3 خدمة توصيل الحاويات

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §2.3 | إدارة طلبات توصيل الحاويات واستلامها وتوزيعها على الجهات المستفيدة، مع ربط الخدمة بمخزون الحاويات والسيارات المتاحة. |  |  | 🔜 O3 |
| §2.3 | أولاً: أنواع الحاويات — حاويات عيني المصممة والمجهزة لاستلام الملابس، والمخصصة للجمعيات والجهات الأخرى. |  |  | 🔜 O3 (Q3, provisional list) |
| §2.3 | أولاً: أنواع الحاويات — حاويات النفايات، مثل الحاويات المطلوبة لمشاريع البناء ومواقع العمل. |  |  | 🔜 O3 (Q3, provisional list) |
| §2.3 | أولاً: أنواع الحاويات — أنواع أخرى تتم إضافتها وفق احتياجات الجمعية والخدمات المتاحة. |  |  | 🔜 O3 (editable list) |
| §2.3 | ثانياً: إدارة مخزون الحاويات — إنشاء سجل مركزي لجميع الحاويات الموجودة لدى الجمعية |  |  | 🔜 O3 (starting stock by import — Q3) |
| §2.3 | ثانياً — رقم الحاوية ورمز QR الخاص بها. |  |  | 🔜 O3 (Q3, Q18) |
| §2.3 | ثانياً — نوع الحاوية وتصنيفها. |  |  | 🔜 O3 |
| §2.3 | ثانياً — العدد المتاح. |  |  | 🔜 O3 (computed) |
| §2.3 | ثانياً — المقاسات والسعة. |  |  | 🔜 O3 |
| §2.3 | ثانياً — الموقع الحالي للحاوية. |  |  | 🔜 O3 |
| §2.3 | ثانياً — الحالة: متاحة، محجوزة، تم تسليمها، تحت الصيانة، غير صالحة. |  |  | 🔜 O3 |
| §2.3 | ثانياً — الجهة المستلمة وموقعها. |  |  | 🔜 O3 |
| §2.3 | ثانياً — تاريخ التسليم والاستعادة. |  |  | 🔜 O3 |
| §2.3 | ثانياً — صور الحاوية وملاحظات الحالة. |  |  | 🔜 O3 |
| §2.3 | ثالثاً: إدارة السيارات المتاحة — إنشاء سجل للسيارات والمركبات المستخدمة في عمليات الجمع والنقل |  |  | 🔜 O3 (Q4) |
| §2.3 | ثالثاً — رقم المركبة ونوعها. |  |  | 🔜 O3 (vehicle types list empty until the owner gives it) |
| §2.3 | ثالثاً — نوع الخدمة المناسبة لها. |  |  | 🔜 O3 |
| §2.3 | ثالثاً — الحمولة أو السعة. |  |  | 🔜 O3 |
| §2.3 | ثالثاً — الفرع أو الموقع التابع لها. |  |  | 🔜 O3 |
| §2.3 | ثالثاً — المنطقة والمدينة المتاحة للعمل فيها. |  |  | 🔜 O3 (Q5) |
| §2.3 | ثالثاً — حالة المركبة: متاحة، في مهمة، تحت الصيانة، غير متاحة. |  |  | 🔜 O3 |
| §2.3 | ثالثاً — السائق أو الموظف المسؤول. |  |  | 🔜 O3 |
| §2.3 | ثالثاً — جدول المهام والحجوزات. |  |  | 🔜 O3 |
| §2.3 | رابعاً: تحديد التوفر حسب المنطقة — يتيح النظام تحديد الحاويات والسيارات المتاحة داخل المملكة العربية السعودية، من خلال اختيار |  |  | 🔜 O3 (Q5) |
| §2.3 | رابعاً — المنطقة الإدارية. |  |  | 🔜 O3 |
| §2.3 | رابعاً — المدينة أو المحافظة. |  |  | 🔜 O3 (city list empty until the owner gives it — Q5) |
| §2.3 | رابعاً — الموقع أو العنوان. |  |  | 🔜 O3 |
| §2.3 | رابعاً — نوع الحاوية المطلوبة. |  |  | 🔜 O3 |
| §2.3 | رابعاً — العدد المطلوب. |  |  | 🔜 O3 |
| §2.3 | رابعاً — نوع السيارة المناسبة للخدمة. |  |  | 🔜 O3 |
| §2.3 | رابعاً — موعد التوصيل أو الجمع. |  |  | 🔜 O3 |
| §2.3 | رابعاً — يعرض النظام الموارد المتاحة في المنطقة المحددة، مع إمكانية معرفة الموارد الموجودة في مناطق أخرى وتحديد إمكانية نقلها أو تخصيصها للطلب. |  |  | 🔜 O3 (Q5) |
| §2.3 | خامساً: آلية تنفيذ التوصيل — 1. استقبال طلب التوصيل من المبيعات أو التنمية المستدامة. |  |  | 🔜 O1 (intake), O3 (delivery) — Sustainability's container requests ⏸ SUS §7 |
| §2.3 | خامساً — 2. تحديد نوع الحاوية والعدد والموقع. |  |  | 🔜 O3 |
| §2.3 | خامساً — 3. التحقق من توفر الحاويات والسيارات المناسبة. |  |  | 🔜 O3 |
| §2.3 | خامساً — 4. تخصيص الحاوية والمركبة والموظف المسؤول. |  |  | 🔜 O3 |
| §2.3 | خامساً — 5. تحديد موعد التوصيل وإشعار القسم المحيل. |  |  | 🔜 O3 |
| §2.3 | خامساً — 6. توثيق التسليم بالصور وتأكيد الاستلام. |  |  | 🔜 O3 |
| §2.3 | خامساً — 7. تحديث موقع الحاوية وحالتها في النظام. |  |  | 🔜 O3 |
| §2.3 | خامساً — 8. عند استعادة الحاوية، يتم تسجيل تاريخ الاستعادة وحالتها وموقع تخزينها الجديد. |  |  | 🔜 O3 |

## §2.4 خدمة الزيارات الميدانية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §2.4 | تنظيم وجدولة الزيارات الميدانية ومتابعة تنفيذها، سواء كانت زيارات جمع أو معاينة أو استلام أو تسليم. |  |  | 🔜 O2 (Q17) |
| §2.4 | آلية العمل — استقبال طلب الزيارة من القسم المعني. |  |  | 🔜 O1 (intake), O2 |
| §2.4 | آلية العمل — تحديد نوع الزيارة والجهة والموقع. |  |  | 🔜 O2 |
| §2.4 | آلية العمل — تعيين الموظف أو الفريق المسؤول. |  |  | 🔜 O2 (Q12) |
| §2.4 | آلية العمل — تحديد التاريخ والوقت. |  |  | 🔜 O2 |
| §2.4 | آلية العمل — إظهار الزيارة في التقويم التشغيلي. |  |  | 🔜 O2 |
| §2.4 | آلية العمل — إرسال إشعار للموظف المسؤول. |  |  | 🔜 O2 |
| §2.4 | آلية العمل — تسجيل الموقع والصور والأوزان والملاحظات. |  |  | 🔜 O2 (Q6, Q7, Q8) |
| §2.4 | آلية العمل — تحديث نتيجة الزيارة وإشعار القسم صاحب الطلب. |  |  | 🔜 O2 |
| §2.4 | بيانات الزيارة — رقم الزيارة. |  |  | 🔜 O2 (Q18) |
| §2.4 | بيانات الزيارة — الجهة وبيانات التواصل. |  |  | 🔜 O2 |
| §2.4 | بيانات الزيارة — القسم المحيل. |  |  | 🔜 O2 |
| §2.4 | بيانات الزيارة — نوع الزيارة. |  |  | 🔜 O2 (Q17) |
| §2.4 | بيانات الزيارة — المنطقة والمدينة والعنوان. |  |  | 🔜 O2 |
| §2.4 | بيانات الزيارة — تاريخ ووقت الزيارة. |  |  | 🔜 O2 |
| §2.4 | بيانات الزيارة — الموظف أو الفريق المسؤول. |  |  | 🔜 O2 (Q12) |
| §2.4 | بيانات الزيارة — نوع المواد المستلمة ووزنها. |  |  | 🔜 O2 (Q8) |
| §2.4 | بيانات الزيارة — صور قبل وبعد التنفيذ عند الحاجة. |  |  | 🔜 O2 |
| §2.4 | بيانات الزيارة — ملاحظات وتوصيات الموظف. |  |  | 🔜 O2 |
| §2.4 | حالات الزيارة: مجدولة، تم تأكيدها، قيد التنفيذ، تمت، لم تتم، مؤجلة، ملغاة، مع توضيح سبب عدم التنفيذ أو التأجيل. |  |  | 🔜 O2 |

## §3 التقويم التشغيلي

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §3 | تقويم موحد يعرض جميع المهام والزيارات والتسليمات والاستلامات |  |  | 🔜 O2 (deliveries and recoveries O3) |
| §3 | عرض المهام يومياً وأسبوعياً وشهرياً. |  |  | 🔜 O2 |
| §3 | تصفية المهام حسب القسم أو المنطقة أو الموظف. |  |  | 🔜 O2 |
| §3 | تمييز أنواع المهام بالألوان. |  |  | 🔜 O2 |
| §3 | إعادة جدولة الزيارات. |  |  | 🔜 O2 |
| §3 | عرض المهام المتأخرة والمكتملة. |  |  | 🔜 O2 (late rules Q10) |
| §3 | إرسال إشعارات بالتكليف والتعديل والتذكير. |  |  | 🔜 O2 (reminder time Q10) |

## §4 الربط مع الأقسام الأخرى

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §4 | المبيعات: استقبال العقود والطلبات وجدولة خدمات الجمع وبيع السكراب وتوصيل الحاويات. |  |  | 🔜 O1 (intake), O2 (visits, scrap, contract schedule — Q13), O3 (containers) |
| §4 | التنمية المستدامة: تنفيذ المبادرات والزيارات واستلام المواد المفروزة وتسجيل الأوزان. |  |  | 🔜 O1 (intake), O2 (visits, weights — Q8) |
| §4 | المشتريات: استلام الحاويات والمعدات من الموردين وتحديث المخزون. |  |  | 🔜 O3 — recorded by Operations; ⏸ the Procurement module for the automatic hand-off (Q9) |
| §4 | المالية: إشعارها بالعمليات المنفذة والأوزان والمستندات المرتبطة بالفواتير والتحصيل والتكاليف. |  |  | 🔜 O4 — in-app notices; ⏸ the Finance module for its own screens (Q9); costs ⏸ Finance phase 1 |
| §4 | خدمة العملاء: استقبال طلبات الجمع والخدمات ومتابعة تنفيذها. |  |  | 🔜 O1 (Q14) |

## §5 لوحة تحكم قسم التشغيل

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §5 | إجمالي الطلبات الواردة. |  |  | 🔜 O4 |
| §5 | الطلبات الجديدة والمعلقة والمتأخرة والمكتملة. |  |  | 🔜 O4 (late rules Q10) |
| §5 | عدد الزيارات المجدولة والمنفذة. |  |  | 🔜 O4 |
| §5 | عدد عمليات الجمع والاستلام. |  |  | 🔜 O4 |
| §5 | إجمالي الأوزان المستلمة حسب نوع المادة. |  |  | 🔜 O4 (Q8) |
| §5 | عدد الحاويات المتاحة والمستخدمة وتحت الصيانة. |  |  | 🔜 O4 |
| §5 | عدد السيارات المتاحة والمشغولة. |  |  | 🔜 O4 |
| §5 | توزيع الطلبات والموارد حسب المنطقة والمدينة. |  |  | 🔜 O4 (Q5) |
| §5 | أداء الموظفين والفرق الميدانية. |  |  | 🔜 O4 (Q15 — no score or target until the owner gives them) |

## §6 التقارير

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6 | تقرير الطلبات التشغيلية حسب القسم والحالة. |  |  | 🔜 O4 |
| §6 | تقرير الزيارات الميدانية. |  |  | 🔜 O4 |
| §6 | تقرير الأوزان والمواد المستلمة. |  |  | 🔜 O4 |
| §6 | تقرير مخزون الحاويات وحركتها. |  |  | 🔜 O4 |
| §6 | تقرير السيارات والمهام التشغيلية. |  |  | 🔜 O4 |
| §6 | تقرير عمليات بيع السكراب. |  |  | 🔜 O4 |
| §6 | تقرير التأخير وأسباب عدم التنفيذ. |  |  | 🔜 O4 |
| §6 | تدعم التقارير التصفية حسب الفترة والمنطقة والمدينة ونوع الخدمة والموظف، مع إمكانية التصدير بصيغتي Excel وPDF. |  |  | 🔜 O4 (PDF as printable HTML until the renderer — DECISIONS §1 item 11) |

## §7 الصلاحيات والمتطلبات التقنية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §7 | مدير التشغيل: إدارة الطلبات والموارد والموظفين والجدولة والتقارير. | `ops_manager` implied for the department manager; settings and teams; reassignment | `ops-o1.test.ts` «settings and teams…» | 🟡 O1 — resources O3, reports O4 |
| §7 | موظف التشغيل: متابعة الطلبات وتنفيذ المهام وتحديث البيانات. | `ops_staff` granted by the system admin; the intake, actions, assignment | `ops-o1.test.ts` | ✅ O1 |
| §7 | الموظف الميداني: عرض المهام المسندة إليه وتسجيل الزيارات والصور والأوزان والموقع. | `ops_field` implied for every member; sees only the jobs assigned to them; no stage rights | `ops-o1.test.ts` «members are…», «assignment…» | 🟡 O1 — recording visits, photos, weights and location O2 |
| §7 | الأقسام المرتبطة: إنشاء الطلبات ومتابعة حالتها دون تعديل البيانات التشغيلية المعتمدة. | the referring departments create on their own pages and read the state there; the Operations page and port refuse them (403) | `ops-o1.test.ts` «an Operations action…» | 🟡 O1 — visits and weights O2 |
| §7 | المتطلبات التقنية — واجهة متوافقة مع الكمبيوتر والجوال. |  |  | 🔜 O1–O4 (checked by the owner's walk at 375 px) |
| §7 | المتطلبات التقنية — دعم تحديد المواقع والخرائط. |  |  | 🔜 O2 (Q6 — coordinates and a link to the phone's maps app; a map view ⏸ provider decision) |
| §7 | المتطلبات التقنية — ربط الحاويات برموز QR. |  |  | 🔜 O3 (Q3) |
| §7 | المتطلبات التقنية — إمكانية إرفاق الصور والمستندات. |  |  | 🔜 O1–O3 |
| §7 | المتطلبات التقنية — تحديث حالة الطلبات والموارد بشكل مباشر. |  |  | 🔜 O1–O3 |
| §7 | المتطلبات التقنية — سجل إلكتروني لجميع الإجراءات والتعديلات. |  |  | 🔜 O1–O3 |
| §7 | المتطلبات التقنية — إشعارات تلقائية للأقسام والموظفين المعنيين. |  |  | 🔜 O1–O4 |

## §8 المخرجات المطلوبة من قسم التقنية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §8.1 | صفحة استقبال الطلبات والإشعارات من الأقسام المرتبطة. | `/ops`, `/ops/requests`, `/ops/requests/:type/:id` | `ops-o1.test.ts`, `departments.test.ts` | ✅ O1 |
| §8.2 | صفحة إدارة خدمة بيع السكراب. |  |  | 🔜 O2 |
| §8.3 | صفحة إدارة توصيل الحاويات. |  |  | 🔜 O3 |
| §8.4 | قاعدة بيانات لمخزون الحاويات وأنواعها ومواقعها. |  |  | 🔜 O3 |
| §8.5 | صفحة إدارة السيارات وتوفرها ومواقعها. |  |  | 🔜 O3 |
| §8.6 | صفحة الزيارات والمهام الميدانية. |  |  | 🔜 O2 |
| §8.7 | تقويم تشغيلي موحد. |  |  | 🔜 O2 |
| §8.8 | لوحة تحكم وتقارير تشغيلية. |  |  | 🔜 O4 |
| §8.9 | ربط كامل مع أقسام المبيعات والتنمية المستدامة والمشتريات والمالية وخدمة العملاء. |  |  | 🔜 O1–O4 — Procurement and Finance ⏸ their modules (Q9) |
