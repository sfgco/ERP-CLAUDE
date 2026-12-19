# OPS coverage — every bullet of `docs/SPECS.md` `# OPS — التشغيل` → where it lives → the test that proves it

Rule: nothing is dropped silently. A row that is not built yet names its slice or what it waits for. Spec text is verbatim; the words before « — » are the spec's own sub-heading for that list. Slices (`docs/OPS_PLAN.md` §9 — the spec has no phases of its own): O1 roles and intake (the takeover of the thin stages) · O2 visits, field staff, weights, scrap, calendar · O3 containers, vehicles, deliveries, availability · O4 dashboard, reports, Finance notices. Questions Q1–Q19 are in `docs/OPS_PLAN.md` §10.

Status legend: ✅ built · 🟡 built in part, the row says what is missing · 🔜 planned slice · ⏸ waits for an owner answer or another module.

**Status after O4 (2026-12-01; approved after the owner's walk and merged into `main` 2026-12-02 — DECISIONS §28):** all 134 rows are filled — ✅ 123, 🟡 11, ⏸ 0, 🔜 0. The dashboard with drill-downs and performance, the seven reports, and the Finance notices with «العمليات التشغيلية المنفذة» are built and tested by the API suite. What is 🟡 names what it waits for: the Procurement and Finance modules (automatic hand-offs, Finance's own screens, costs), the customer app (app collection requests), SUS §7 (off), the owner's city list, a map provider, and the owner's walk of the screens at phone width.

**Status after O3 (2026-12-01, branch `ops-o3`, not merged):** the container registry with QR codes, append-only movements, the Excel starting stock, receipts from suppliers, the delivery and recovery flow on visits, rentals due back, vehicles with bookings, availability by region with other regions nearest first, and the deliveries page are built and tested by the API suite; screens not checked in a browser.

**Status after O2 (2026-12-01, branch `ops-o2`, not merged):** field visits in the seven §2.4 states driving their source records, the field employee's phone screen with location on start and finish, photos and idempotent weights, scrap on visits with Sales' price read-only, the one weights store taken over from Sustainability with its data unchanged, contract dates as visits, the operational calendar and «مهامي» are built and tested by the API suite; screens not checked in a browser.

**Status after O1 (2026-12-01, branch `ops-o1`, not merged):** the three Operations roles, the intake over Sales requests, initiatives, free destruction requests and Customer Service transfers (one row per source, the source's own number and state), Operations actions through the source ports, assignment, site correction, the late-to-schedule rule, settings and teams are built and tested by the API suite; the screens were **not** checked in a browser (the owner walks them).

**Skeleton written 2026-12-01 before any code: every row is 🔜.** The Implementation and Test columns are filled by the slice that builds the row; the slice named in the Status column is the proposal of the plan and changes with the owner's answers. Several rows are already served in part by the thin Operations stages of Sales, Sustainability and Customer Service (plan §2); they stay 🔜 until the Operations module takes them over and tests them.

## §1 الهدف من القسم

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §1 | تنظيم وإدارة العمليات التشغيلية والميدانية للجمعية، واستقبال الطلبات والإشعارات من الأقسام المرتبطة، وتنفيذ خدمات بيع السكراب وتوصيل الحاويات والزيارات الميدانية، مع متابعة توفر السيارات والحاويات وتوزيعها حسب المناطق داخل المملكة العربية السعودية. | `modules/ops` + `pages/ops`: the intake (O1), visits and the field screen (O2), containers, vehicles and availability (O3), dashboard, reports, Finance notices (O4) | `ops-o1` … `ops-o4.test.ts` | ✅ O1–O4 |

## §2.1 استقبال الإشعارات والطلبات من الأقسام المرتبطة

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §2.1 | يستقبل قسم التشغيل الطلبات والإشعارات المحالة آلياً من الأقسام التالية | `modules/ops/jobs.service.ts` — the intake index `opsJobs` over the source records, refreshed from the sources on every read (`syncJobs`), one row per source; `/ops/requests` | `ops-o1.test.ts` «one intake over Sales, Sustainability and Customer Service…» | ✅ O1 |
| §2.1 | المبيعات: إشعارات العقود الجديدة، طلبات بيع السكراب، خدمات الجمع، وتوصيل الحاويات. | Sales requests through `modules/sales/opsPort.ts`; contract schedule dates of the request offered as visits and marked «تم» by the visit (`contractScheduleForRequest`, `markScheduleDoneByVisit`) | `ops-o1.test.ts`; `ops-o2.test.ts` «periodic contracts (Q13)…» | ✅ O1–O2 |
| §2.1 | التنمية المستدامة والشراكات: طلبات المبادرات، استلام المواد المفروزة، طلبات الإتلاف المجاني، وتوفير الحاويات. | Initiatives and free destruction requests through `modules/sustainability/opsPort.ts` | `ops-o1.test.ts` «Sustainability and Customer Service records…» | 🟡 O1 — «توفير الحاويات» ⏸ SUS §7 غير مفعلة حالياً (plan §11 item 9) |
| §2.1 | المشتريات: إشعارات استلام الحاويات والمعدات من الموردين. | «استلام من مورد» recorded by the desk (supplier, document, count, numbers) with `received_supplier` movements and the event `ops.stock.received` | `ops-o3.test.ts` «from a supplier (Q9)…» | 🟡 O3 — the automatic hand-off ⏸ the Procurement module (Q9) |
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
| §2.2 | إدارة العمليات الميدانية المتعلقة ببيع السكراب، بالتنسيق مع قسم المبيعات. | scrap visits on the Sales scrap workflow; `/ops/scrap` by step | `ops-o2.test.ts` «scrap on visits…» | ✅ O2 |
| §2.2 | آلية العمل — 1. استقبال طلب بيع السكراب المحال من المبيعات. | scrap requests in the intake from «طلب زيارة تقييم» | `ops-o1.test.ts` «scrap…» | ✅ O1 |
| §2.2 | آلية العمل — 2. تحديد موعد زيارة لمعاينة المواد وتقييم الكميات. | an «معاينة» visit schedules the request (`ops_schedule`) | `ops-o2.test.ts` «scrap on visits…» | ✅ O2 |
| §2.2 | آلية العمل — 3. تسجيل نوع المادة والكمية والوزن التقديري والموقع. | visit findings (material, estimated quantity and weight) + location on start / finish; an assessment row on the Sales request | `ops-o2.test.ts` «scrap on visits…» | ✅ O2 |
| §2.2 | آلية العمل — 4. رفع الصور وتقرير المعاينة. | photos before / after with the phone camera, the result of the inspection | `ops-o2.test.ts` «scrap on visits…» | ✅ O2 |
| §2.2 | آلية العمل — 5. توثيق السعر المتفق عليه بالتنسيق مع المبيعات. | Sales' agreed price shown read-only on the Operations page; Operations cannot set the proposed or agreed price (assessment, `record_assessment`, «رفع مهمة» only repeats Sales' price) — Q2 | `ops-o1.test.ts` «scrap…», `sales-s2.test.ts` «scrap…» | ✅ O1 |
| §2.2 | آلية العمل — 6. جدولة عملية الجمع والنقل. | a «جمع» visit + a vehicle booking for its window | `ops-o2.test.ts` «scrap on visits…», `ops-o3.test.ts` «vehicles…» | ✅ O3 |
| §2.2 | آلية العمل — 7. تسجيل الوزن الفعلي ومحضر الاستلام والتسليم. | weights on the visit (one store, `origin: ops_module`) + the محضر at finish → `record_collection` with the actual weight | `ops-o2.test.ts` «scrap on visits…» | ✅ O2 |
| §2.2 | آلية العمل — 8. تحديث حالة الطلب وإشعار المبيعات والمالية باستكمال العملية. | the request becomes «تم الاستلام»; Sales and Finance are told by the Sales workflow (unchanged); the referring side gets «تمت زيارة ميدانية» | `ops-o2.test.ts` «scrap on visits…» | ✅ O2 |
| §2.2 | البيانات المطلوبة: اسم الجهة، الموقع، نوع المادة، الكمية التقديرية والفعلية، الصور، تاريخ الزيارة، الموظف المسؤول، السعر المتفق عليه، محضر الاستلام، والملاحظات. | the scrap request (Sales) + its visits (date, employee, photos, weights, محضر, notes); the agreed price read-only | `ops-o1.test.ts` «scrap…», `ops-o2.test.ts` «scrap on visits…» | ✅ O2 |

## §2.3 خدمة توصيل الحاويات

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §2.3 | إدارة طلبات توصيل الحاويات واستلامها وتوزيعها على الجهات المستفيدة، مع ربط الخدمة بمخزون الحاويات والسيارات المتاحة. | `/ops/deliveries`; reservations, deliveries and recoveries on visits; availability | `ops-o3.test.ts` «the delivery flow…» | ✅ O3 |
| §2.3 | أولاً: أنواع الحاويات — حاويات عيني المصممة والمجهزة لاستلام الملابس، والمخصصة للجمعيات والجهات الأخرى. | `ops.containerTypes` default (provisional) | `ops-notifications.test.ts` «O3…» | ✅ O3 (provisional) |
| §2.3 | أولاً: أنواع الحاويات — حاويات النفايات، مثل الحاويات المطلوبة لمشاريع البناء ومواقع العمل. | `ops.containerTypes` default (provisional) | `ops-notifications.test.ts` «O3…» | ✅ O3 (provisional) |
| §2.3 | أولاً: أنواع الحاويات — أنواع أخرى تتم إضافتها وفق احتياجات الجمعية والخدمات المتاحة. | the manager edits the list on `/ops/settings` | `ops-o1.test.ts` «settings and teams…» | ✅ O3 |
| §2.3 | ثانياً: إدارة مخزون الحاويات — إنشاء سجل مركزي لجميع الحاويات الموجودة لدى الجمعية | `opsContainers`, `/ops/containers`; starting stock by Excel import with a dry run | `ops-o3.test.ts` «the registry…», «starting stock by Excel…» | ✅ O3 |
| §2.3 | ثانياً — رقم الحاوية ورمز QR الخاص بها. | `CON-#####` or the painted number; QR of an opaque URL; labels sheet; scanner | `ops-o3.test.ts` «the registry…» | ✅ O3 |
| §2.3 | ثانياً — نوع الحاوية وتصنيفها. | `typeLabel` from the list | `ops-o3.test.ts` «the registry…» | ✅ O3 |
| §2.3 | ثانياً — العدد المتاح. | computed per type, status and region (`containerCounts`) | `ops-o3.test.ts` «starting stock by Excel…» | ✅ O3 |
| §2.3 | ثانياً — المقاسات والسعة. | `size`, `capacity {value, unit}` | `ops-o3.test.ts` «the registry…» | ✅ O3 |
| §2.3 | ثانياً — الموقع الحالي للحاوية. | `location` (site of the org chart or region / city / address, coordinates) from the last movement | `ops-o3.test.ts` «the delivery flow…» | ✅ O3 |
| §2.3 | ثانياً — الحالة: متاحة، محجوزة، تم تسليمها، تحت الصيانة، غير صالحة. | `OPS_CONTAINER_STATUSES` verbatim; changed only by a movement | `ops-notifications.test.ts` «O3…», `ops-o3.test.ts` | ✅ O3 |
| §2.3 | ثانياً — الجهة المستلمة وموقعها. | `holder` (the request's beneficiary and number) and the place on delivery | `ops-o3.test.ts` «the delivery flow…» | ✅ O3 |
| §2.3 | ثانياً — تاريخ التسليم والاستعادة. | `deliveredAt`, `expectedReturnAt` (rental), `returnedAt`; due-back notice | `ops-o3.test.ts` «the delivery flow…» | ✅ O3 |
| §2.3 | ثانياً — صور الحاوية وملاحظات الحالة. | `photoIds`, `conditionNote`; photos and condition on movements | `ops-o3.test.ts` «the delivery flow…» | ✅ O3 |
| §2.3 | ثالثاً: إدارة السيارات المتاحة — إنشاء سجل للسيارات والمركبات المستخدمة في عمليات الجمع والنقل | `opsVehicles`, `/ops/vehicles` | `ops-o3.test.ts` «vehicles…» | ✅ O3 |
| §2.3 | ثالثاً — رقم المركبة ونوعها. | `plate` (unique), `typeLabel` (list empty — typed meanwhile, Q4) | `ops-o3.test.ts` «vehicles…» | ✅ O3 |
| §2.3 | ثالثاً — نوع الخدمة المناسبة لها. | `serviceTypes` | `ops-o3.test.ts` «vehicles…» | ✅ O3 |
| §2.3 | ثالثاً — الحمولة أو السعة. | `capacity {value, unit}` | `ops-o3.test.ts` «vehicles…» | ✅ O3 |
| §2.3 | ثالثاً — الفرع أو الموقع التابع لها. | `homeSiteId` (org site) → region and city | `ops-o3.test.ts` «vehicles…» | ✅ O3 |
| §2.3 | ثالثاً — المنطقة والمدينة المتاحة للعمل فيها. | `serviceAreas` | `ops-o3.test.ts` «availability…» | ✅ O3 |
| §2.3 | ثالثاً — حالة المركبة: متاحة، في مهمة، تحت الصيانة، غير متاحة. | verbatim; «في مهمة» from a running booking; reasons | `ops-o3.test.ts` «vehicles…», `ops-notifications.test.ts` «O3…» | ✅ O3 |
| §2.3 | ثالثاً — السائق أو الموظف المسؤول. | `driverUserId` (active employee); told of a booking | `ops-o3.test.ts` «vehicles…» | ✅ O3 |
| §2.3 | ثالثاً — جدول المهام والحجوزات. | `opsVehicleBookings` (no overlap), linked to visits and following them | `ops-o3.test.ts` «vehicles…» | ✅ O3 |
| §2.3 | رابعاً: تحديد التوفر حسب المنطقة — يتيح النظام تحديد الحاويات والسيارات المتاحة داخل المملكة العربية السعودية، من خلال اختيار | `/ops/availability` | `ops-o3.test.ts` «availability…» | ✅ O3 |
| §2.3 | رابعاً — المنطقة الإدارية. | required, from the 13-region list | `ops-o3.test.ts` «availability…» | ✅ O3 |
| §2.3 | رابعاً — المدينة أو المحافظة. | optional; counts by city | `ops-o3.test.ts` «availability…» | 🟡 O3 — city list empty until the owner gives it (Q5) |
| §2.3 | رابعاً — الموقع أو العنوان. | address and coordinates for the distance | `ops-o3.test.ts` «availability…» | ✅ O3 |
| §2.3 | رابعاً — نوع الحاوية المطلوبة. | `typeLabel` filter | `ops-o3.test.ts` «availability…» | ✅ O3 |
| §2.3 | رابعاً — العدد المطلوب. | `count` → enough / not enough | `ops-o3.test.ts` «availability…» | ✅ O3 |
| §2.3 | رابعاً — نوع السيارة المناسبة للخدمة. | `vehicleType` filter | `ops-o3.test.ts` «availability…» | ✅ O3 |
| §2.3 | رابعاً — موعد التوصيل أو الجمع. | `at` + window: vehicles without a booking then | `ops-o3.test.ts` «availability…» | ✅ O3 |
| §2.3 | رابعاً — يعرض النظام الموارد المتاحة في المنطقة المحددة، مع إمكانية معرفة الموارد الموجودة في مناطق أخرى وتحديد إمكانية نقلها أو تخصيصها للطلب. | other regions grouped, nearest first by straight-line distance; moving = a movement or a booking (Q5) | `ops-o3.test.ts` «availability…» | ✅ O3 |
| §2.3 | خامساً: آلية تنفيذ التوصيل — 1. استقبال طلب التوصيل من المبيعات أو التنمية المستدامة. | rental / container-sale / cleaning requests in the intake and on `/ops/deliveries` | `ops-o3.test.ts` «the delivery flow…» | 🟡 O3 — Sustainability's container requests ⏸ SUS §7 غير مفعلة حالياً |
| §2.3 | خامساً — 2. تحديد نوع الحاوية والعدد والموقع. | from the request's data and site | `ops-o3.test.ts` «the delivery flow…» | ✅ O3 |
| §2.3 | خامساً — 3. التحقق من توفر الحاويات والسيارات المناسبة. | `/ops/availability` | `ops-o3.test.ts` «availability…» | ✅ O3 |
| §2.3 | خامساً — 4. تخصيص الحاوية والمركبة والموظف المسؤول. | reserve containers on the visit, book a vehicle, assign the people | `ops-o3.test.ts` «the delivery flow…» | ✅ O3 |
| §2.3 | خامساً — 5. تحديد موعد التوصيل وإشعار القسم المحيل. | the «تسليم» visit schedules the request (the referring side sees «مجدول») | `ops-o2.test.ts` | ✅ O3 |
| §2.3 | خامساً — 6. توثيق التسليم بالصور وتأكيد الاستلام. | photos and the proof of receipt to finish a «تسليم» visit | `ops-o3.test.ts` «the delivery flow…» | ✅ O3 |
| §2.3 | خامساً — 7. تحديث موقع الحاوية وحالتها في النظام. | finishing delivers the reserved containers (status, holder, place, dates) | `ops-o3.test.ts` «the delivery flow…» | ✅ O3 |
| §2.3 | خامساً — 8. عند استعادة الحاوية، يتم تسجيل تاريخ الاستعادة وحالتها وموقع تخزينها الجديد. | «استعادة» on a «استلام» visit: date, condition, new storage place | `ops-o3.test.ts` «the delivery flow…» | ✅ O3 |

## §2.4 خدمة الزيارات الميدانية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §2.4 | تنظيم وجدولة الزيارات الميدانية ومتابعة تنفيذها، سواء كانت زيارات جمع أو معاينة أو استلام أو تسليم. | `modules/ops/visits.service.ts`, `/ops/visits`; types جمع / معاينة / استلام / تسليم (Q17) | `ops-o2.test.ts`, `ops-notifications.test.ts` «O2…» | ✅ O2 |
| §2.4 | آلية العمل — استقبال طلب الزيارة من القسم المعني. | visits are created on a request of the intake (Sales, Sustainability, Customer Service) | `ops-o2.test.ts` | ✅ O2 |
| §2.4 | آلية العمل — تحديد نوع الزيارة والجهة والموقع. | type, the beneficiary, contact and site from the request (Operations' corrected site) | `ops-o2.test.ts` «a visit schedules the request…» | ✅ O2 |
| §2.4 | آلية العمل — تعيين الموظف أو الفريق المسؤول. | employees and/or a team (Q12); Operations people only | `ops-o2.test.ts` «a visit schedules the request…» | ✅ O2 |
| §2.4 | آلية العمل — تحديد التاريخ والوقت. | start and end; reschedule by the desk | `ops-o2.test.ts` «not done needs a reason…» | ✅ O2 |
| §2.4 | آلية العمل — إظهار الزيارة في التقويم التشغيلي. | calendar source `ops_visits` (one item per visit; Sales writes no second event); `/ops/calendar` | `ops-o2.test.ts` «a visit schedules the request…», «the takeover…» | ✅ O2 |
| §2.4 | آلية العمل — إرسال إشعار للموظف المسؤول. | `ops.visit.assigned` to the employees and the team | `ops-o2.test.ts`, `ops-notifications.test.ts` | ✅ O2 |
| §2.4 | آلية العمل — تسجيل الموقع والصور والأوزان والملاحظات. | location on start / finish (refusal recorded), photos with the camera, weights per material, notes and recommendations; idempotent resends | `ops-o2.test.ts` «the field employee confirms…» | ✅ O2 |
| §2.4 | آلية العمل — تحديث نتيجة الزيارة وإشعار القسم صاحب الطلب. | finish / not done tell the referring side (`ops.visit.completed`, `ops.visit.not_done`); the final visit completes the source | `ops-o2.test.ts` «the field employee confirms…», «not done…» | ✅ O2 |
| §2.4 | بيانات الزيارة — رقم الزيارة. | `VST-YYYY-#####` | `ops-o2.test.ts`, `ops-notifications.test.ts` | ✅ O2 |
| §2.4 | بيانات الزيارة — الجهة وبيانات التواصل. | beneficiary and contact (tap to call) from the request | `ops-o2.test.ts` | ✅ O2 |
| §2.4 | بيانات الزيارة — القسم المحيل. | `departmentCode` from the request | `ops-o2.test.ts` «a visit schedules the request…» | ✅ O2 |
| §2.4 | بيانات الزيارة — نوع الزيارة. | `OPS_VISIT_TYPE_AR` (Q17) | `ops-notifications.test.ts` «O2…» | ✅ O2 |
| §2.4 | بيانات الزيارة — المنطقة والمدينة والعنوان. | the request's site | `ops-o2.test.ts` | ✅ O2 |
| §2.4 | بيانات الزيارة — تاريخ ووقت الزيارة. | `scheduledStart` / `scheduledEnd` | `ops-o2.test.ts` | ✅ O2 |
| §2.4 | بيانات الزيارة — الموظف أو الفريق المسؤول. | `assigneeUserIds`, `teamId` | `ops-o2.test.ts` | ✅ O2 |
| §2.4 | بيانات الزيارة — نوع المواد المستلمة ووزنها. | weights rows of the one store with `visitId` (Q8) | `ops-o2.test.ts` «the one store…», «an initiative…» | ✅ O2 |
| §2.4 | بيانات الزيارة — صور قبل وبعد التنفيذ عند الحاجة. | `photosBefore`, `photosAfter` (rear camera on the phone) | `ops-o2.test.ts` «the field employee confirms…» | ✅ O2 |
| §2.4 | بيانات الزيارة — ملاحظات وتوصيات الموظف. | `notes`, `recommendations` | `ops-o2.test.ts` «the field employee confirms…» | ✅ O2 |
| §2.4 | حالات الزيارة: مجدولة، تم تأكيدها، قيد التنفيذ، تمت، لم تتم، مؤجلة، ملغاة، مع توضيح سبب عدم التنفيذ أو التأجيل. | `OPS_VISIT_STATES` verbatim; reasons for لم تتم / مؤجلة / ملغاة | `ops-notifications.test.ts` «O2…», `ops-o2.test.ts` «not done needs a reason…» | ✅ O2 |

## §3 التقويم التشغيلي

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §3 | تقويم موحد يعرض جميع المهام والزيارات والتسليمات والاستلامات | `/ops/calendar` over every visit (تسليم and استلام are visit types) | `ops-o2.test.ts` «a visit schedules the request…» | ✅ O2 |
| §3 | عرض المهام يومياً وأسبوعياً وشهرياً. | `/ops/calendar` — يومي / أسبوعي / شهري | web build and source tests | ✅ O2 |
| §3 | تصفية المهام حسب القسم أو المنطقة أو الموظف. | filters department, region, employee, team, type | `ops-o2.test.ts` (list filters) | ✅ O2 |
| §3 | تمييز أنواع المهام بالألوان. | a colour per visit type (legend on the page) | web build | ✅ O2 |
| §3 | إعادة جدولة الزيارات. | «إعادة جدولة» by the desk; the people are told; a postponed request is scheduled again on its source | `ops-o2.test.ts` «not done needs a reason…» | ✅ O2 |
| §3 | عرض المهام المتأخرة والمكتملة. | done marked; late only when `ops.lateGraceHours` is set (Q10, empty) | `ops-o2.test.ts` «reminders once per offset; late only when the grace is set…» | ✅ O2 |
| §3 | إرسال إشعارات بالتكليف والتعديل والتذكير. | `ops.visit.assigned`, `ops.visit.rescheduled`, `ops.visit.reminder` (calendar default 60 min while the setting is empty) | `ops-o2.test.ts`, `ops-notifications.test.ts` | ✅ O2 |

## §4 الربط مع الأقسام الأخرى

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §4 | المبيعات: استقبال العقود والطلبات وجدولة خدمات الجمع وبيع السكراب وتوصيل الحاويات. | intake, visits, scrap, contract dates, container deliveries | `ops-o1/o2/o3.test.ts` | ✅ O3 |
| §4 | التنمية المستدامة: تنفيذ المبادرات والزيارات واستلام المواد المفروزة وتسجيل الأوزان. | initiatives and destruction requests through their port; visits record weights in the one store; completion on those receipts; OPS-s: the request's visits and their files read for whoever Sustainability lets open it (`GET /ops/sources/:type/:id/visits`, downloads of those files only — DECISIONS §43 «Built») | `ops-o2.test.ts` «an initiative is completed on the weights its visit recorded…», `ops-s.test.ts` | ✅ O2, OPS-s |
| §4 | المشتريات: استلام الحاويات والمعدات من الموردين وتحديث المخزون. | «استلام من مورد» | `ops-o3.test.ts` «from a supplier (Q9)…» | 🟡 O3 — ⏸ the Procurement module for the automatic hand-off (Q9) |
| §4 | المالية: إشعارها بالعمليات المنفذة والأوزان والمستندات المرتبطة بالفواتير والتحصيل والتكاليف. | `ops.finance.notice` once when Operations finishes a Sales or Sustainability request; `/ops/finance` «العمليات التشغيلية المنفذة» with weights and the visits' documents; no amount; event `ops.request.completed` | `ops-o4.test.ts` «Finance is told once…» | 🟡 O4 — Finance's own screens ⏸ the Finance module (Q9); costs ⏸ Finance phase 1 |
| §4 | خدمة العملاء: استقبال طلبات الجمع والخدمات ومتابعة تنفيذها. | CS transfers to «التشغيل» in the intake; visits on them; the result prefilled from the last visit (Q14) | `ops-o1.test.ts`, `ops-o2.test.ts` | ✅ O1–O2 |

## §5 لوحة تحكم قسم التشغيل

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §5 | إجمالي الطلبات الواردة. | `/ops/dashboard` card «إجمالي الطلبات الواردة» (period) → `/ops/requests?from&to` | `ops-o4.test.ts` «every count card equals the total of the list it opens» | ✅ O4 |
| §5 | الطلبات الجديدة والمعلقة والمتأخرة والمكتملة. | cards new / open / waiting / late / completed, each opening the intake with the same filter | `ops-o4.test.ts` | ✅ O4 |
| §5 | عدد الزيارات المجدولة والمنفذة. | cards visits scheduled / done → `/ops/visits` | `ops-o4.test.ts` | ✅ O4 |
| §5 | عدد عمليات الجمع والاستلام. | cards «عمليات الجمع», «عمليات الاستلام» (done visits of those types) | `ops-o4.test.ts` | ✅ O4 |
| §5 | إجمالي الأوزان المستلمة حسب نوع المادة. | the one store, every source, by material → the daily report | `ops-o4.test.ts` | ✅ O4 |
| §5 | عدد الحاويات المتاحة والمستخدمة وتحت الصيانة. | available / in use (reserved + delivered) / maintenance → `/ops/containers` | `ops-o4.test.ts` | ✅ O4 |
| §5 | عدد السيارات المتاحة والمشغولة. | available / «في مهمة» → `/ops/vehicles` | `ops-o4.test.ts` | ✅ O4 |
| §5 | توزيع الطلبات والموارد حسب المنطقة والمدينة. | open requests by region and city; containers and vehicles by region | `ops-o4.test.ts` | ✅ O4 |
| §5 | أداء الموظفين والفرق الميدانية. | per employee and team: assigned, done, not done, postponed, done on the day, hours to schedule and to finish, kilograms, open past their day (Q15) | `ops-o4.test.ts` «performance (Q15)…» | ✅ O4 — no score, ranking or target (Q15) |

## §6 التقارير

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6 | تقرير الطلبات التشغيلية حسب القسم والحالة. | `ops.report.requests` | `ops-o4.test.ts` «the seven reports…» | ✅ O4 |
| §6 | تقرير الزيارات الميدانية. | `ops.report.visits` | `ops-o4.test.ts` | ✅ O4 |
| §6 | تقرير الأوزان والمواد المستلمة. | `ops.report.weights` (one row per material line; the source by its Arabic name since OR5) | `ops-o4.test.ts` | ✅ O4 |
| §5, §6 · SUS §10 | «التقرير اليومي لعمليات الاستلام والأوزان»: تصديره، والمجاميع. (the reviewer's note N6 — DECISIONS §44) | the page `/ops/weights` exports itself through the core export builder with its own filters and a choice of fields (`ops.weights.daily`, right `ops.reports:export`): a row per receipt, a numeric column per material in kilograms, totals in kilograms and tons, a subtotal per source; totals and the count read from the store over the whole filter, live receipts only; with a material chosen only its kilograms are shown and added; a corrected row only on request, marked, in no total | `ops-or5.test.ts`, `core/export/export.test.ts` | ✅ OR5 |
| §6 | تقرير مخزون الحاويات وحركتها. | `ops.report.containers` (movements with the container's state) | `ops-o4.test.ts` | ✅ O4 |
| §6 | تقرير السيارات والمهام التشغيلية. | `ops.report.vehicles` (bookings and their visits) | `ops-o4.test.ts` | ✅ O4 |
| §6 | تقرير عمليات بيع السكراب. | `ops.report.scrap` (inspections, pickups, actual weight; the price stays Sales') | `ops-o4.test.ts` | ✅ O4 |
| §6 | تقرير التأخير وأسباب عدم التنفيذ. | `ops.report.delays` (late to schedule; not done / postponed / cancelled with reasons) | `ops-o4.test.ts` | ✅ O4 |
| §6 | تدعم التقارير التصفية حسب الفترة والمنطقة والمدينة ونوع الخدمة والموظف، مع إمكانية التصدير بصيغتي Excel وPDF. | filters from, to, region, city, service, employee; preview, Excel, printable page; manager and executive | `ops-o4.test.ts` «the seven reports…» | ✅ O4 — PDF as a printable page until the renderer (DECISIONS §1 item 11) |

## §7 الصلاحيات والمتطلبات التقنية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §7 | مدير التشغيل: إدارة الطلبات والموارد والموظفين والجدولة والتقارير. | `ops_manager` implied for the department manager; settings and teams; reassignment | `ops-o1.test.ts` «settings and teams…» | 🟡 O1 — resources O3, reports O4 |
| §7 | موظف التشغيل: متابعة الطلبات وتنفيذ المهام وتحديث البيانات. | `ops_staff` granted by the system admin; the intake, actions, assignment | `ops-o1.test.ts` | ✅ O1 |
| §7 | الموظف الميداني: عرض المهام المسندة إليه وتسجيل الزيارات والصور والأوزان والموقع. | `ops_field`; `/ops/field` «مهامي اليوم»; own and team visits only; confirm, start, photos, weights, location, finish, not done | `ops-o2.test.ts` «the field employee confirms…» | ✅ O2 |
| §7 | الأقسام المرتبطة: إنشاء الطلبات ومتابعة حالتها دون تعديل البيانات التشغيلية المعتمدة. | they read the state on their pages; no write path to visits or weights; the Operations page refuses them | `ops-o1.test.ts`, `ops-o2.test.ts` | ✅ O2 |
| §7 | المتطلبات التقنية — واجهة متوافقة مع الكمبيوتر والجوال. | cards below `md`, the field screen phone-first, camera inputs, big buttons | web build and source tests | 🟡 O1–O4 — not checked in a browser; the owner walks at 375 px |
| §7 | المتطلبات التقنية — دعم تحديد المواقع والخرائط. | coordinates + «فتح في الخرائط»; location on start / finish only (Q6) | `ops-o2.test.ts` «the field employee confirms…» | 🟡 O2 — a map view ⏸ provider decision (Q6) |
| §7 | المتطلبات التقنية — ربط الحاويات برموز QR. | QR of an opaque URL; labels; phone camera and in-app scanner | `ops-o3.test.ts` «the registry…» | ✅ O3 |
| §7 | المتطلبات التقنية — إمكانية إرفاق الصور والمستندات. | files on jobs, visits (before / after, report, proof), weights, containers, supplier receipts | `ops-o2.test.ts`, `ops-o3.test.ts` | ✅ O1–O3 |
| §7 | المتطلبات التقنية — تحديث حالة الطلبات والموارد بشكل مباشر. | the intake refreshed from the sources on every read; lists refetch on an interval | `ops-o1.test.ts` «an Operations action goes through the source port…» | ✅ O1–O3 |
| §7 | المتطلبات التقنية — سجل إلكتروني لجميع الإجراءات والتعديلات. | audit on every write; append-only logs: job events, visit events, container movements, vehicle events; the source's own stage log | `ops-o1/o2/o3.test.ts` | ✅ O1–O3 |
| §7 | المتطلبات التقنية — إشعارات تلقائية للأقسام والموظفين المعنيين. | eleven Operations notification types (assignment, visits, reminders, late, return due, booking, Finance) plus the sources' own | `ops-notifications.test.ts` | ✅ O1–O4 |

## §8 المخرجات المطلوبة من قسم التقنية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §8.1 | صفحة استقبال الطلبات والإشعارات من الأقسام المرتبطة. | `/ops`, `/ops/requests`, `/ops/requests/:type/:id` | `ops-o1.test.ts`, `departments.test.ts` | ✅ O1 |
| §8.2 | صفحة إدارة خدمة بيع السكراب. | `/ops/scrap` | web smoke test | ✅ O2 |
| §8.3 | صفحة إدارة توصيل الحاويات. | `/ops/deliveries` | web smoke test, `ops-o3.test.ts` | ✅ O3 |
| §8.4 | قاعدة بيانات لمخزون الحاويات وأنواعها ومواقعها. | `/ops/containers`, `/ops/containers/:id` | web smoke test, `ops-o3.test.ts` | ✅ O3 |
| §8.5 | صفحة إدارة السيارات وتوفرها ومواقعها. | `/ops/vehicles`, `/ops/vehicles/:id`, `/ops/availability` | web smoke test, `ops-o3.test.ts` | ✅ O3 |
| §8.6 | صفحة الزيارات والمهام الميدانية. | `/ops/visits`, `/ops/visits/:id`, `/ops/field` | web smoke test, `ops-o2.test.ts` | ✅ O2 |
| §8.7 | تقويم تشغيلي موحد. | `/ops/calendar` | web smoke test | ✅ O2 |
| §8.8 | لوحة تحكم وتقارير تشغيلية. | `/ops/dashboard`, `/ops/reports` | web smoke test, `ops-o4.test.ts` | ✅ O4 |
| §8.9 | ربط كامل مع أقسام المبيعات والتنمية المستدامة والمشتريات والمالية وخدمة العملاء. | ports for Sales, Sustainability and CS; the one weights store; supplier receipts and Finance notices with events for the modules not built | `ops-o1` … `ops-o4.test.ts` | 🟡 O1–O4 — Procurement and Finance ⏸ their modules (Q9) |
