# SUS coverage — every bullet of `docs/SPECS.md` `# SUS — التنمية المستدامة والشراكات` → where it lives → the test that proves it

Rule: nothing is dropped silently. A row that is not built yet names its slice or what it waits for. Spec text is verbatim. Slices (`docs/SUS_PLAN.md` §9 — the spec has no phases of its own): SU1 initiatives, free destruction requests, thin Operations stage, shared calendar · SU2 weights form, impact, certificates, revenue · SU3 partnerships, agreements, grants · SU4 volunteering, plan, annual report, full dashboard. Questions Q1–Q19 are in `docs/SUS_PLAN.md` §10.

Status legend: ✅ built · 🟡 built in part, the row says what is missing · 🔜 planned slice · ⏸ waits for an owner answer or another module.

**Approved and merged (2026-12-01):** the owner walked SU1–SU4 with six sample logins and approved them after three fixes (DECISIONS §26); photo upload, the Finance revenue screen and phone width were not walked in the browser and rest on the API tests.

**Status after SU4 (2026-11-30, branch `sustainability-su4`):** all 128 rows are filled — volunteering, the plan files, the awareness KPI, the annual report and the complete dashboard are built and tested by the API suite. What still waits is named in its row: §7 CSR free containers (⏸ by decision, needs the OPS container registry), «المصروفات» of §12 and §13 (⏸ Finance phase 1), the certificate threshold and wording (Q3), impact-factor values (Q4), and the owner's walk of the screens in a browser.

**Status after SU3 (2026-11-30, branch `sustainability-su3`, not merged):** partnerships with feasibility, owner and action plan, MoUs and agreements approved by the executive, six-month reviews, grants, the leads inbox, their registers and KPIs are built and tested by the API suite. §7 (CSR free containers) is ⏸ by decision.

**Status after SU2 (2026-11-30, branch `sustainability-su2`, not merged):** the weights form and daily report, totals, impact indicators and factors (no value shipped), KPI targets and dashboard, certificates and the Finance stage for initiative revenue are built and tested by the API suite.

**Status after SU1 (2026-11-30, branch `sustainability-su1`, not merged):** initiatives, free destruction requests, the thin Operations stage, the weights store, entities and the landing page are built and tested by the API suite; the screens were **not** checked in a browser (the owner walks them at the end).

Skeleton written 2026-11-30 before any code. The Implementation and Test columns are filled by the slice that builds the row; the slice named in the Status column is the proposal of the plan and changes with the owner's answers.

## §1 الهدف

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §1 | تعظيم الأثر البيئي والمجتمعي للجمعية، وبناء شراكات مع الجهات الحكومية والقطاع الخاص والقطاع غير الربحي، بما يدعم مستهدفات رؤية المملكة 2030 ومبادرة السعودية الخضراء. | Module `modules/sustainability`: impact measurement, partnerships with the three sectors, initiatives, volunteering, KPIs and the annual report | the Sustainability suites `sustainability-su1…su4.test.ts` | ✅ SU1–SU4 |

## §2.1 الاستدامة

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §2.1.1 | قياس الأثر البيئي من خلال كميات المواد المحولة عن المرادم، والانبعاثات المتجنبة، والمياه والطاقة الموفرة. | Quantities diverted = live receipt rows (`weights.service.ts`); avoided emissions, water and energy saved = tons × the factor in force per indicator (`impact.service.ts` `computeImpact`); `/sustainability/impact` | `sustainability-su2.test.ts` «no factor is seeded; the manager sets one…; the example of §11…» | ✅ SU2 — figures appear once the owner sends factor values, units and sources (Q4) |
| §2.1.2 | استقبال بيانات الكميات شهرياً من قسم التشغيل وتحويلها إلى مؤشرات أثر. | Operations' receipts land in `SusReceipt` and are added up by month and material (`monthlyMaterialKg`), then multiplied by the factors | «weights add up automatically by material, entity, initiative, region, day, month and year…» | ✅ SU2 — fed by the thin Operations stage and the weights form until the OPS module reports all receipts (Q18) |
| §2.1.3 | إعداد تقرير استدامة سنوي. | `GET /sustainability/annual-report/:year` assembles the year from the records (weights, impact, initiatives, partnerships, grants, volunteering, awareness); the manager writes four text sections; printable page `…/print`; `/sustainability/annual-report` | `sustainability-su4.test.ts` «the annual report assembles the year from the records; the manager writes its text; a printable page» | ✅ SU4 — PDF is a printable page (DECISIONS §1 item 11) |
| §2.1.4 | التنسيق مع التسويق لتنفيذ برامج التوعية المجتمعية. | Awareness activities with Marketing are shared-calendar events (Marketing M1); volunteering opportunities link their departments («الأقسام المرتبطة») and show on those departments' calendars; beneficiaries feed the KPI | «the §12 fields…» (a linked department reads its opportunity and sees it on the calendar); `marketing-m1.test.ts` shared-calendar tests | 🟡 SU4 — coordination is the shared calendar and linked opportunities; no separate awareness-program register (Q16) |

## §2.2 الشراكات

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §2.2.1 | تسجيل الجهات والشركاء المحتملين. | Partner = an entity on the party master (`SusEntity`, role `partner`); a prospect is a `SusPartnership` in the state «محتملة» (`POST /sustainability/partnerships`); `/sustainability/partnerships`. Leads Customer Service refers arrive in `/sustainability/leads` with «تسجيل كجهة» | `sustainability-su3.test.ts` «a prospect is registered with its follow-up owner…»; «the department sees its inbox…» | ✅ SU3 |
| §2.2.2 | دراسة جدوى الشراكة والقيمة المضافة. | `PUT /sustainability/partnerships/:id/feasibility` — «ملخص دراسة جدوى الشراكة» and «القيمة المضافة» with attachments; saving moves a prospect to «قيد الدراسة» | «…the feasibility study moves it to study…» | ✅ SU3 |
| §2.2.3 | رفع مذكرات التفاهم والاتفاقيات للاعتماد حسب الصلاحيات. | `SusAgreement` (`MOU-…`, مذكرة تفاهم / اتفاقية) on the workflow `sustainability_agreement`: the manager sends, any holder of `executive` approves or returns with a reason — never the author or the sender; approved is read-only, a change is a new version; signing activates the partnership; `/sustainability/agreements` | «an MoU is prepared, sent by the manager, decided by the executive — never by its author or sender; approved is read-only; signing activates the partnership; a change is a new version» | ✅ SU3 — approver per Q7 until the authority matrix is decided |
| §2.2.4 | تحديد مسؤول متابعة وخطة عمل لكل شراكة. | `ownerUserId` («مسؤول متابعة», assigned by the manager, notified); action plan = tasks with `source.type = sustainability_partnership` in the core tasks store, listed on the partnership page | «a prospect is registered with its follow-up owner…; the action plan is its tasks…» | ✅ SU3 |
| §2.2.5 | تقييم الشراكات كل 6 أشهر. | `sustainability.partnershipReviewMonths` = 6; job `sustainability.partnerships.reviews` raises one task and one notice for the owner when due and tells the managers once when two weeks late; `SusPartnershipReview` append-only (`POST …/reviews`) | «every six months: one task and one notice for the owner when a review is due, the managers once when it is late; a review restarts the clock» | ✅ SU3 |
| §2.2.6 | تسجيل فرص المنح والدعم ومتابعة طلبات التقديم. | `SusGrant` (`GRN-…`): funder (entity), program, deadline, owner, requested amount; states فرصة → قيد الإعداد → تم التقديم → مقبولة / مرفوضة; deadline reminder job; `/sustainability/grants` | «an opportunity is followed to its result; the awarded value comes from the award letter; the KPI adds accepted grants of the year» | ✅ SU3 — state labels provisional (Q13) |

## §3 مؤشرات الأداء (KPIs)

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §3.1 | المواد المحولة عن المرادم (طن) — حسب الخطة — شهري | KPI `sus.tons_diverted`, monthly, computed from the receipts; target «حسب الخطة» as versions (`SusTarget`); card on `/sustainability/dashboard` | «tons diverted and CO₂e avoided are computed; targets are versions; card value = report total; status and pace» | ✅ SU2 — counts this module's receipts only (Q18) |
| §3.2 | الانبعاثات المتجنبة (طن CO₂e) — حسب الخطة — ربع سنوي | KPI `sus.co2e_avoided`, quarterly: the quarter's tons × the factor of the indicator «الانبعاثات المتجنبة», in the factor's unit; «لم يُعتمد معامل الأثر» without one | same | ✅ SU2 — empty until factors are entered (Q4) |
| §3.3 | عدد الشراكات الفعالة — حسب الخطة — ربع سنوي | KPI `sus.active_partnerships`, quarterly: partnerships «فعالة» at the end of the quarter (`activeFrom` / `activeTo`); dashboard card opens the list | «state by hand: active without a signed agreement is the manager's…stop the active count» (card = list total) | ✅ SU3 |
| §3.4 | قيمة المنح والدعم المستقطب — حسب الخطة — سنوي | KPI `sus.grants_value`, yearly: accepted grants decided in the year, by their award letters («حسب خطابات المنح»); target as versions | «an opportunity is followed to its result…» (card, target, achievement) | ✅ SU3 — collected amounts come from Finance later (Q11) |
| §3.5 | عدد المستفيدين من برامج التوعية — حسب الخطة — ربع سنوي | KPI `sus.awareness_beneficiaries`, quarterly: the figure the manager types per quarter with its source (`SusKpiActual`, append-only) + beneficiaries recorded on volunteering opportunities that ended in the quarter | «awareness beneficiaries: typed per quarter with its source (append-only) plus the beneficiaries of volunteering; the fifth card is live» | ✅ SU4 (Q16) |

## §4 المخرجات والتقارير

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §4.1 | تقرير الاستدامة السنوي. | `/sustainability/annual-report` and its printable page | «the annual report assembles the year…» | ✅ SU4 |
| §4.2 | سجل الشراكات والاتفاقيات. | Export resource `sustainability.report.partnerships` (one row per agreement) and the screens `/sustainability/partnerships`, `/sustainability/agreements` | «every six months…» (register rows) | ✅ SU3 |
| §4.3 | تقارير تقييم الشراكات نصف السنوية. | Export resource `sustainability.report.partnership_reviews`; reviews on the partnership page | «every six months…» (report rows) | ✅ SU3 |
| §4.4 | تقارير المبادرات والكميات والأثر البيئي. | Export resources `sustainability.report.initiatives`, `.receipts_daily`, `.weights_monthly`, `.weights_yearly`, `.impact`, `.destruction`, `.certificates` (`reports.ts`); `/sustainability/reports` | «reports on the export builder: daily, monthly, yearly, impact, initiatives; Excel and a printable page…» | ✅ SU2 |
| §4.5 | تقارير التطوع والمستفيدين. | Export resource `sustainability.report.volunteering`; summary cards on `/sustainability/volunteering` | «states, results and the reports: opportunities, volunteers, achievement of the target, beneficiaries, actual results» | ✅ SU4 |

## §5 الصفحة الرئيسية للقسم

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §5.1 | إنشاء صفحة باسم «التنمية المستدامة والشراكات»، تتضمن الخيارات التالية: | `/sustainability` — every one of the six options is open | `sustainability-su4.test.ts` «…The landing page: all six options are open» | ✅ SU1–SU4 |
| §5.2 | المبادرات. | Option 1 → `/sustainability/initiatives` (+ free destruction requests and entities as quick links) | same | ✅ SU1 |
| §5.3 | الشراكات والمسؤولية المجتمعية. | Option 2 → `/sustainability/partnerships` with tabs الشراكات · مذكرات التفاهم والاتفاقيات · المنح والدعم · الوارد من خدمة العملاء · الجهات. The CSR part of the name (§7) is noted on the page as not active | SU3 tests; `apps/web/src/test/departments.test.ts` | ✅ SU3 — CSR requests deferred (Q6) |
| §5.4 | التطوع. | Option 3 → `/sustainability/volunteering` | SU4 volunteering tests | ✅ SU4 |
| §5.5 | التقارير ومؤشرات الأداء. | Option 4 → `/sustainability/reports`, `/sustainability/dashboard` (five live cards), `/sustainability/impact`, `/sustainability/targets`, `/sustainability/annual-report` | SU2–SU4 report and dashboard tests | ✅ SU2–SU4 |
| §5.6 | الخطة التشغيلية والاستراتيجية. | Option 5 → `/sustainability/plans`: plan files (operating, strategic) as versions, the KPI targets «حسب الخطة», the awareness figure per quarter | «plan files are versions uploaded by the manager; nothing is overwritten» | ✅ SU4 — files and targets only, no plan items (Q15) |
| §5.7 | الشهادات والإيرادات. | Option 6 → `/sustainability/certificates` and `/sustainability/revenue` | «without a configured criterion the manager issues by hand…»; «Finance staff enter, the Finance manager approves…» | ✅ SU2 |

## §6.1 إنشاء مبادرة جديدة

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.1.1 | اسم المبادرة. | `SusInitiative.nameAr`; `createSusInitiativeSchema`; form `RequestDialog` | `sustainability-su1.test.ts` «registering an initiative with the §6.1 data sends it to Operations…» | ✅ SU1 |
| §6.1.2 | الجهة المستفيدة. | `entityId` → `SusEntity` profile on the party master (`core/parties`, role `partner`; Q9) | same; «one party, one profile…» | ✅ SU1 |
| §6.1.3 | اسم المسؤول ورقم الجوال ورقم تواصل إضافي. | `contact {name, mobile, altPhone}` on the initiative (offered from the entity's first contact) | same (validation of the mobile number) | ✅ SU1 |
| §6.1.4 | الموقع أو رابط الموقع والمنطقة. | `location`, `locationUrl` (one required), `region` from the setting `sustainability.regions` | same (region not in the list → 400; no location → 400) | ✅ SU1 |
| §6.1.5 | نوع المواد المطلوب استلامها. | `materialCodes[]` from the material list `SusMaterial` (Q10: «ملابس», «ورق» seeded; the manager adds the rest) | same; «the manager edits the material list…» | ✅ SU1 |
| §6.1.6 | طلب توفير سيارة (اختياري). | `vehicleRequested` (optional checkbox) | same | ✅ SU1 |
| §6.1.7 | تاريخ الزيارة ووقت عمل الجهة. | `visitDate` (requested day) and `entityWorkingHours`; the appointment Operations sets is `ops.scheduledAt` | same | ✅ SU1 |
| §6.1.8 | المرفقات والملاحظات. | `attachmentIds[]` (core files, access through the record) and `notes`; both can be added until the initiative closes | same (the attachment opens for Sustainability and Operations only) | ✅ SU1 |

## §6.2 آلية تنفيذ المبادرة

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.2.1 | تسجيل المبادرة في النظام. | `POST /sustainability/initiatives` (`requests.service.ts` `createInitiative`), number `INI-YYYY-#####`, log and audit | same | ✅ SU1 |
| §6.2.2 | إرسال إشعار إلى قسم التشغيل يتضمن بيانات المبادرة وطلب الاستلام. | Registration puts the initiative in the Operations queue (`holder: ops`, state «جديد») and notifies every member of Operations (`sustainability.initiative.to_operations`); outbox `sustainability.initiative.sent_to_operations`; queue `/ops/sustainability` | same (Operations told, the sender not; outbox event) | ✅ SU1 — thin Operations stage (Q1) |
| §6.2.3 | يقوم التشغيل بتحديد موعد الزيارة. | Action `ops_schedule` (Operations only, date required, optional assignee from Operations); requester and managers notified (`sustainability.initiative.scheduled`); the appointment shows on the calendar | «the whole route on one record…» | ✅ SU1 |
| §6.2.4 | بعد الاستلام، يرفع التشغيل الصور التوثيقية والأوزان على المبادرة نفسها. | Action `ops_complete`: photos (≥ 1) and weights per material on the initiative itself, written as a `SusReceipt` row (`WGT-…`, append-only) | same (no weights or no photo → 400; decimal weight → 400; future date → 400) | ✅ SU1 |
| §6.2.5 | تظهر الكميات والإيرادات المرتبطة بالمبادرة لقسم التنمية. | Quantities: receipt rows and `receivedKg` on the initiative. Revenue: the amount Finance approved, read-only, on the initiative page and in `/sustainability/revenue` | `sustainability-su1.test.ts` «the whole route…»; `sustainability-su2.test.ts` «Finance staff enter, the Finance manager approves…» | ✅ SU1 + SU2 |
| §6.2.6 | يتم تحديث حالة المبادرة إلى «تم الإنجاز بنجاح». | State `done` «تم الإنجاز بنجاح», set when Operations completes the receipt (Q17) | same | ✅ SU1 |
| §6.2.7 | إتاحة تسجيل الإيراد المرتبط بالمبادرة وفق البيانات المعتمدة. | Thin Finance stage (Q5): `POST /sustainability/initiatives/:id/revenue` by Finance staff (amount, basis «وفق البيانات المعتمدة», invoice number), `POST /sustainability/revenue/:id/decision` by the Finance manager, never the one who entered it; no write path for Sustainability roles; screen `/finance/sustainability-revenue` | «Finance staff enter, the Finance manager approves — never the one who entered it; Sustainability reads the approved figure and has no write path» | ✅ SU2 |
| §6.2.8 | إتاحة إصدار شهادة للجهة عند استيفاء شرط الوزن المعتمد، بحد أقصى 200 كجم، وفق سياسة إصدار الشهادات. | `POST /sustainability/certificates` (manager): one numbered certificate `CRT-…` per finished initiative, rendered from a template with the weights; condition = `sustainability.certificateMinWeightKg` (≤ 200, per initiative, **empty**); issue log and send log | «without a configured criterion the manager issues by hand and the log says so; with one, the weight must reach it; one certificate per initiative; send log» | 🟡 SU2 — built; the threshold and the certificate wording wait for the department (Q3, مؤقت) |
| §6.2.9 | إذا طلبت الجهة توفير حاوية للتجميع، يتم تحويل طلب متابعة إلى قسم المبيعات. | `POST /sustainability/initiatives/:id/container-request` → a lead for Sales on the shared CRM record (`modules/crm` `createLead` with the initiative as origin); Sales managers notified; the lead's state and outcome show on the initiative | «a container request becomes a follow-up for Sales on the shared lead record, once, and its outcome comes back» | ✅ SU1 |

## §7 طلبات المسؤولية المجتمعية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §7.1 | توفير خيار لرفع طلب شراكة مجتمعية يتضمن توفير حاويات مجانية للجهات. | Not built (DECISIONS §26 Q6). Model reserved in `docs/SUS_PLAN.md` §3.2; needs the container registry of OPS §2.3 | `sustainability-notifications.test.ts` «…CSR requests are not built» | ⏸ deferred — «غير مفعلة حالياً»; waits for the OPS container registry and the owner's go-ahead |
| §7.2 | اسم الجهة. | Not built (DECISIONS §26 Q6). Model reserved in `docs/SUS_PLAN.md` §3.2; needs the container registry of OPS §2.3 | `sustainability-notifications.test.ts` «…CSR requests are not built» | ⏸ deferred — «غير مفعلة حالياً»; waits for the OPS container registry and the owner's go-ahead |
| §7.3 | نوع الحاوية: ملابس، ورق، أو أنواع أخرى معتمدة. | Not built (DECISIONS §26 Q6). Model reserved in `docs/SUS_PLAN.md` §3.2; needs the container registry of OPS §2.3 | `sustainability-notifications.test.ts` «…CSR requests are not built» | ⏸ deferred — «غير مفعلة حالياً»; waits for the OPS container registry and the owner's go-ahead |
| §7.4 | عدد الحاويات. | Not built (DECISIONS §26 Q6). Model reserved in `docs/SUS_PLAN.md` §3.2; needs the container registry of OPS §2.3 | `sustainability-notifications.test.ts` «…CSR requests are not built» | ⏸ deferred — «غير مفعلة حالياً»; waits for the OPS container registry and the owner's go-ahead |
| §7.5 | موقع التسليم. | Not built (DECISIONS §26 Q6). Model reserved in `docs/SUS_PLAN.md` §3.2; needs the container registry of OPS §2.3 | `sustainability-notifications.test.ts` «…CSR requests are not built» | ⏸ deferred — «غير مفعلة حالياً»; waits for the OPS container registry and the owner's go-ahead |
| §7.6 | مستند الاتفاق بين الجمعية والجهة. | Not built (DECISIONS §26 Q6). Model reserved in `docs/SUS_PLAN.md` §3.2; needs the container registry of OPS §2.3 | `sustainability-notifications.test.ts` «…CSR requests are not built» | ⏸ deferred — «غير مفعلة حالياً»; waits for the OPS container registry and the owner's go-ahead |
| §7.7 | مستند عهدة تسليم الحاويات المعتمد من التشغيل والجهة. | Not built (DECISIONS §26 Q6). Model reserved in `docs/SUS_PLAN.md` §3.2; needs the container registry of OPS §2.3 | `sustainability-notifications.test.ts` «…CSR requests are not built» | ⏸ deferred — «غير مفعلة حالياً»; waits for the OPS container registry and the owner's go-ahead |
| §7.8 | مستند استعادة الحاويات عند انتهاء التعاون. | Not built (DECISIONS §26 Q6). Model reserved in `docs/SUS_PLAN.md` §3.2; needs the container registry of OPS §2.3 | `sustainability-notifications.test.ts` «…CSR requests are not built» | ⏸ deferred — «غير مفعلة حالياً»; waits for the OPS container registry and the owner's go-ahead |
| §7.9 | تسجيل الطلب من قسم التنمية. | Not built (DECISIONS §26 Q6). Model reserved in `docs/SUS_PLAN.md` §3.2; needs the container registry of OPS §2.3 | `sustainability-notifications.test.ts` «…CSR requests are not built» | ⏸ deferred — «غير مفعلة حالياً»; waits for the OPS container registry and the owner's go-ahead |
| §7.10 | تحويله إلى التشغيل لتجهيز الحاويات والتسليم. | Not built (DECISIONS §26 Q6). Model reserved in `docs/SUS_PLAN.md` §3.2; needs the container registry of OPS §2.3 | `sustainability-notifications.test.ts` «…CSR requests are not built» | ⏸ deferred — «غير مفعلة حالياً»; waits for the OPS container registry and the owner's go-ahead |
| §7.11 | رفع مستند التسليم وإثبات العهدة. | Not built (DECISIONS §26 Q6). Model reserved in `docs/SUS_PLAN.md` §3.2; needs the container registry of OPS §2.3 | `sustainability-notifications.test.ts` «…CSR requests are not built» | ⏸ deferred — «غير مفعلة حالياً»; waits for the OPS container registry and the owner's go-ahead |
| §7.12 | عند الاستعادة، رفع مستند الاستلام وإغلاق الطلب. | Not built (DECISIONS §26 Q6). Model reserved in `docs/SUS_PLAN.md` §3.2; needs the container registry of OPS §2.3 | `sustainability-notifications.test.ts` «…CSR requests are not built» | ⏸ deferred — «غير مفعلة حالياً»; waits for the OPS container registry and the owner's go-ahead |
| §7.13 | **ملاحظة:** خاصية المسؤولية المجتمعية غير مفعلة حالياً، وتُدرج كمتطلب للتطوير المستقبلي دون اعتبارها خدمة مفعلة. | The note is honoured: no CSR model, route or screen; the partnerships page says the feature is not active | same | ✅ (nothing to build) |

## §8 التقويم المشترك

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §8.1 | إضافة المشاركات والمبادرات والفعاليات إلى التقويم، مع إمكانية: | The shared calendar `/calendar/shared` already includes the department (DECISIONS §25 Q14); appointments of initiatives and pickups appear on `/calendar` through the calendar source `sustainability`; events link to an initiative, a destruction request or an entity | `sustainability-su1.test.ts` «…The appointment shows on the calendar of Sustainability and Operations, not of others»; `marketing-m1.test.ts` «a shared event is visible to the three departments only» | ✅ SU1 (shared calendar built in Marketing M1) |
| §8.2 | تحديد تاريخ ووقت المشاركة. | Shared event `startAt` / `endAt` (core calendar) | `marketing-m1.test.ts` shared-calendar tests | ✅ M1 (core) |
| §8.3 | تحديد الجهة والموقع. | Event `location`, `locationUrl`; «الجهة» = the event's link to an entity (`sustainability_entity`) or to an initiative | `sustainability-su1.test.ts` calendar assertion; record resolvers in `modules/sustainability/index.ts` | ✅ SU1 |
| §8.4 | إضافة الأقسام المشاركة والمسؤولين. | Shared event `responsibleDepartmentId`, `departmentIds`, `participantIds` (core calendar) | `marketing-m1.test.ts` shared-calendar tests | ✅ M1 (core) |
| §8.5 | إرفاق المستندات والصور. | Shared event `attachmentIds` (documents and images) | `marketing-m1.test.ts` shared-calendar tests | ✅ M1 (core) |
| §8.6 | إرسال تذكيرات قبل موعد المشاركة. | Core calendar reminders a day and an hour before | `calendar.test.ts` | ✅ M1 (core) |

## §9 طلبات إتلاف المواد مجاناً

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §9.1 | إنشاء نموذج إلكتروني لطلب إتلاف المواد مجاناً، يتضمن: | `/sustainability/destruction` with «طلب إتلاف جديد»; `POST /sustainability/destruction`; number `FDR-YYYY-#####` | «the §9 form without a serial-number field goes to Operations…» | ✅ SU1 |
| §9.2 | اسم الجهة وبيانات التواصل. | `entityId` + `contact {name, mobile, altPhone}` | same | ✅ SU1 |
| §9.3 | نوع المواد وكميتها التقديرية. | `materialCodes[]`, `estimatedQuantityKg` (integer kg, > 0) | same | ✅ SU1 |
| §9.4 | الموقع. | `location` / `locationUrl`, `region` | same | ✅ SU1 |
| §9.5 | موعد الاستلام المطلوب. | `requestedPickupDate` | same | ✅ SU1 |
| §9.6 | المرفقات. | `attachmentIds[]` | same | ✅ SU1 |
| §9.7 | حالة الطلب. | Workflow `sustainability_destruction`, OPS §2.1 states (Q12) | same; `sustainability-notifications.test.ts` «states: the OPS §2.1 list…» | ✅ SU1 |
| §9.8 | يُستبعد حقل «الرقم التسلسلي» من النموذج. | No serial-number field in the model, the schema (strict) or the screens; the request keeps its automatic reference (Q12) | same (`serialNumber` → 400; no such key in the response); `sustainability-notifications.test.ts` «no serial-number label exists» | ✅ SU1 |
| §9.9 | يتم تحويل الطلب إلى التشغيل لدراسة الكميات وتحديد آلية الاستلام، مع إظهار حالة الطلب لقسم التنمية. | Thin Operations stage: `ops_review` with «دراسة الكميات» (`ops.assessmentNote`) and «آلية الاستلام» (`ops.pickupMethod`), schedule, receipt; the state and both notes show to Sustainability | same | ✅ SU1 |

## §10 ربط بيانات التشغيل بقسم التنمية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §10.1 | إنشاء نموذج إلكتروني يعبئه موظف التشغيل عبر رابط مخصص، بعنوان: | `/ops/weights/new` (`WeightsFormPage`) — a fixed direct link for logged-in Operations staff; `POST /sustainability/receipts`; no public route exists (Q2) | «Operations fill the form after login…; nobody else writes» (401 without a session, 403 for other departments) | ✅ SU2 |
| §10.2 | **«أوزان الجمعيات والمبادرات 2026»** | Title from `susWeightsFormTitle(year)`: «أوزان الجمعيات والمبادرات <سنة الاستلام>» | same; `sustainability-notifications.test.ts` «…the form title of §10» | ✅ SU2 |
| §10.3 | بعد تعبئة النموذج وإرساله: | After submit the row exists at once in `SusReceipt` and the form opens the daily report of that day | same | ✅ SU2 |
| §10.4 | تنتقل البيانات مباشرة إلى نظام ERP. | The form writes straight into the ERP store (`SusReceipt`, number `WGT-…`, audit, outbox `sustainability.receipt.recorded`) | same | ✅ SU2 |
| §10.5 | تظهر المبادرة أو الجهة المرتبطة بالطلب لقسم التنمية. | The row carries its initiative, destruction request or entity; it shows on that record's page and on the entity for Sustainability | same («the data shows to Sustainability without re-entry») | ✅ SU2 |
| §10.6 | يتم حفظ بيانات الكميات والأوزان وتاريخ الاستلام. | `lines[] {material, weightKg}`, `totalKg`, `receivedOn`, photos, who and when | same | ✅ SU2 |
| §10.7 | يمكن لقسم التنمية الاطلاع على البيانات دون الحاجة إلى إعادة إدخالها. | Sustainability has read access only (`sustainability.receipts:view`); corrections are the Operations manager's, as a new row with a reason | same; «a correction never edits a row…» | ✅ SU2 |
| §10.8 | كما يجب توفير تقرير يومي من قسم التشغيل يوضح عمليات الاستلام والأوزان، لتجميعها تلقائياً في تقارير قسم التنمية. | `/ops/weights` (`DailyWeightsPage`, `GET /sustainability/receipts`): receipts of a day or a range with totals by material; export resource `sustainability.report.receipts_daily`; the same rows feed every Sustainability report | «…The daily report: Sustainability, Operations and the executive read it; totals by material» | ✅ SU2 |

## §11 التقارير الشهرية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §11.1 | يتم تجميع بيانات التشغيل تلقائياً وإظهار إجمالي الكميات حسب نوع المادة والشهر. | `GET /sustainability/weights/summary?groupBy=month` and export `sustainability.report.weights_monthly` (material × month) | «weights add up automatically…»; «reports on the export builder…» | ✅ SU2 |
| §11.2 | **مثال توضيحي:** إجمالي الملابس المستلمة خلال الشهر بالطن × معامل الأثر المعتمد (مثلاً 800) = قيمة مؤشر الأثر الناتج. | `computeImpact`: tons of the material in the month × the factor in force = the indicator's value; the example (1.5 t × 800 = 1200) is a test with a factor created inside the test | «…the example of §11…» | ✅ SU2 — no factor value is shipped (Q4) |
| §11.3 | يجب أن يكون معامل الأثر قابلاً للتعديل من المسؤول المخول، وأن يكون موثقاً بمصدر ومنهجية معتمدة، مع توضيح وحدة القياس المستخدمة. | `SusImpactFactor` append-only versions: value, unit, source, methodology, effective date, reason, editor; edited by `sustainability.impact:edit` (the manager); one unit per indicator; `/sustainability/impact` with history | «no factor is seeded; the manager sets one with source, methodology, unit and date…; a change is a new version and past months keep their figure» | ✅ SU2 |
| §11.4 | تقرير يومي وشهري وسنوي. | Grouping by day, month and year in the summary; export resources daily / monthly / yearly | «weights add up automatically…»; «reports on the export builder…» | ✅ SU2 |
| §11.5 | تصنيف حسب نوع المادة والجهة والمبادرة والمنطقة. | Grouping by material, entity, initiative and region; the same filters on every report | same | ✅ SU2 |
| §11.6 | تجميع تلقائي للأوزان. | Totals are computed on read from the live receipt rows (corrected rows excluded) | same; «a correction never edits a row…totals follow the latest» | ✅ SU2 |
| §11.7 | إمكانية التصفية حسب التاريخ. | `from` / `to` on the summary, the daily report and every export | same | ✅ SU2 |
| §11.8 | تصدير PDF وExcel. | Core export builder: Excel file and a printable page (PDF through the browser until the PDF renderer of DECISIONS §1 item 11) | «reports on the export builder…» (xlsx content type; printable page) | ✅ SU2 — PDF is a printable page |

## §12 التطوع

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §12.1 | إنشاء صفحة لإدارة الفرص التطوعية ومتابعتها، مع مراعاة أن تسجيل الفرص يتم عبر المنصة الوطنية للعمل التطوعي. | `/sustainability/volunteering`, `/sustainability/volunteering/:id` (`CommunityPages.tsx`); registration stays on the national platform: the record keeps `platform`, `platformReference`, `platformUrl` and counts only | «the §12 fields; the platform is a reference only and no volunteer personal data is accepted…» | ✅ SU4 (Q8) |
| §12.2 | اسم الفرصة التطوعية. | `SusVolunteering.nameAr` | same | ✅ SU4 |
| §12.3 | فكرة ووصف الفرصة. | `idea`, `description` | same | ✅ SU4 |
| §12.4 | منصة النشر. | `platform` (+ reference and link) | same | ✅ SU4 |
| §12.5 | تاريخ البداية والنهاية. | `startDate`, `endDate` | same (end before start → 400) | ✅ SU4 |
| §12.6 | المدة. | `durationDays`, computed from the two dates | same | ✅ SU4 |
| §12.7 | العدد المستهدف من المتطوعين. | `targetVolunteers` (> 0) | same | ✅ SU4 |
| §12.8 | العدد الفعلي للمشاركين. | `actualParticipants` — attended (Q14); required to complete the opportunity | «states, results and the reports…» | ✅ SU4 |
| §12.9 | الأقسام المرتبطة (التسويق، التشغيل، وغيرها). | `departmentIds[]`; members of a linked department read the opportunity and see it on their calendar | «the §12 fields…» | ✅ SU4 |
| §12.10 | حالة الفرصة. | `state`: مخططة / منشورة / قيد التنفيذ / مكتملة / ملغاة (cancel needs a reason) | «states, results and the reports…» | ✅ SU4 — labels provisional (Q13) |
| §12.11 | النتيجة المتوقعة والنتيجة الفعلية. | `expectedResult`, `actualResult` (required to complete) | same | ✅ SU4 |
| §12.12 | المصروفات. | Shown as a Finance figure, **no input field** in the model, the schema or the screens. Since Finance F4 it is what Finance approved on the financial requests whose «المشروع أو العقد» names the opportunity (`finance/share.ts` `spentFacts`); «تأتي من المالية — لا يوجد طلب مالي معتمد مرتبط بهذه الفرصة بعد» while there is none | «the §12 fields…» (`expenses` in the body → 400; response `expenses: {source: finance, amountHalalas: null}`); `sustainability-notifications.test.ts` «SU4: volunteering keeps counts only and no expenses input» | ✅ fed by Finance F4 (DECISIONS §29 Q19); `finance-f4.test.ts` «تقرير المشاريع and the figure another department shows…» |
| §12.13 | الصور والمرفقات. | `attachmentIds[]` (core files; access through the opportunity) | «the §12 fields…» | ✅ SU4 |
| §12.14 | عدد المتطوعين. | `registeredVolunteers` — registered on the platform (Q14) | «states, results and the reports…» | ✅ SU4 |
| §12.15 | المنطقة. | `region` from `sustainability.regions` | «the §12 fields…» | ✅ SU4 |
| §12.16 | الملاحظات. | `notes` | same | ✅ SU4 |
| §12.17 | عدد الفرص التطوعية. | Summary `opportunities` (cancelled ones left out) on the list and in the annual report | «states, results and the reports…» | ✅ SU4 |
| §12.18 | عدد المتطوعين. | Summary `registeredVolunteers` and `actualParticipants` | same | ✅ SU4 |
| §12.19 | نسبة تحقيق العدد المستهدف. | `achievementBp` = attended ÷ target, per opportunity and over the opportunities whose attendance is recorded | same (18 of 20 → 90 %; 19 → 95 %) | ✅ SU4 |
| §12.20 | عدد المستفيدين عند توفر البيانات. | `beneficiaries` (optional) summed when present; feeds the awareness KPI | same; «awareness beneficiaries…» | ✅ SU4 |
| §12.21 | المصروفات والنتائج الفعلية. | Actual results in the list, the page and the export; expenses read «من المالية — لا توجد بيانات بعد» | same (export row) | 🟡 SU4 — results built; expenses wait for Finance phase 1 (Q19) |

## §13 الصلاحيات والمتطلبات التقنية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §13.1 | قسم التنمية: إضافة المبادرات والشراكات والفرص التطوعية ومتابعتها. | Roles `sustainability_staff` / `sustainability_manager`: entities, initiatives, destruction requests, partnerships, agreements, grants, leads, volunteering, plans | role assertions in the four Sustainability suites; smoke row | ✅ SU1–SU4 |
| §13.2 | قسم التشغيل: تحديث مواعيد الزيارات ورفع صور الاستلام والأوزان ومستندات التسليم والاستعادة. | Operations (`ops_staff`, `ops_manager` by department) act only through the stage: visit dates, receipt photos, weights; 403 on the request's own data, on resend and cancel. Handover / recovery documents belong to §7 (deferred) | «the whole route…» (Sustainability 403 on dates, photos, weights); «postpone and reject need a reason…» (Operations 403 on the data) | ✅ SU1 — handover documents with §7 (Q6) |
| §13.3 | قسم المبيعات: استقبال طلبات الجهات الراغبة في الحاويات أو التعاون التجاري. | Container requests reach Sales as leads (`crm.leads`), handled with Sales' existing screens | «a container request becomes a follow-up for Sales…» | ✅ SU1 |
| §13.4 | الإدارة العليا: الاطلاع والاعتماد حسب مصفوفة الصلاحيات. | `executive`: view on every Sustainability resource, export of reports, and `sustainability.agreements:approve` (workflow `sustainability_agreement`, editable when the authority matrix is decided) | «an MoU is prepared, sent by the manager, decided by the executive…» | ✅ SU3 (Q7) |
| §13.5 | المالية: مراجعة واعتماد الإيرادات والمصروفات المرتبطة بالقسم. | Revenue: entered by `finance_staff`, approved by `finance_manager` (FIN §12). Expenses: no amount is typed by Sustainability; they come from Finance when Finance phase 1 exists (Q19) | «Finance staff enter, the Finance manager approves…» | 🟡 SU2 — revenue built; expenses wait for Finance phase 1 (Q19) |
| §13.6 | ربط المبادرات بطلبات التشغيل والأوزان والتقارير. | Initiative ↔ Operations stage ↔ weights ↔ reports on one record and one store | SU1 route test; SU2 summary and report tests | ✅ SU1 + SU2 |
| §13.7 | إشعارات تلقائية عند تحويل الطلبات وتحديث حالتها. | Seventeen Sustainability notification types + the lead and task notifications | `sustainability-notifications.test.ts` | ✅ SU1–SU3 |
| §13.8 | حفظ سجل التعديلات والمرفقات. | Append-only `SusEvent` log on every record, workflow stage log, audit entries with before / after; attachments through core files | «the whole route…» (log order, stage log, audit count) | ✅ SU1 |
| §13.9 | صلاحيات منفصلة للإضافة والتعديل والاطلاع والاعتماد. | Core RBAC: view / create / edit / delete / approve / export per resource (`sustainability.entities`, `.initiatives`, `.destruction`, `.receipts`, `.lists`), editable in `/admin/roles` | role assertions in `sustainability-su1.test.ts` | ✅ SU1 (approve used from SU2) |
| §13.10 | دعم تصدير التقارير إلى Excel وPDF. | Eleven Sustainability report resources on the export builder, plus the printable annual report | report tests in SU2, SU3, SU4; `sustainability-notifications.test.ts` «every report of the spec is registered» | ✅ SU2–SU4 — PDF is a printable page |

## §14 المخرجات المطلوبة من قسم التقنية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §14.1 | صفحة إدارة المبادرات. | `/sustainability/initiatives`, `/sustainability/initiatives/:id` (`RequestsPages.tsx`), Operations queue `/ops/sustainability` | API tests above; `apps/web/src/test/departments.test.ts` row `sustainability` | ✅ SU1 |
| §14.2 | صفحة الشراكات والمسؤولية المجتمعية. | `/sustainability/partnerships`, `/sustainability/partnerships/:id`, `/sustainability/agreements`, `/sustainability/grants`, `/sustainability/leads` | SU3 API tests; web smoke row | ✅ SU3 — CSR part deferred (Q6) |
| §14.3 | صفحة التطوع. | `/sustainability/volunteering`, `/sustainability/volunteering/:id` | SU4 volunteering tests; web smoke row | ✅ SU4 |
| §14.4 | نموذج إلكتروني لطلبات إتلاف المواد. | `/sustainability/destruction`, `/sustainability/destruction/:id` | «the §9 form without a serial-number field…» | ✅ SU1 |
| §14.5 | نموذج إلكتروني لبيانات الأوزان يعبئه التشغيل. | `/ops/weights/new` | «Operations fill the form after login…» | ✅ SU2 |
| §14.6 | ربط تقارير التشغيل بقسم التنمية. | `SusReceipt` + `/ops/weights` + summaries read by Sustainability | same | ✅ SU2 |
| §14.7 | تقارير شهرية وسنوية للأوزان والأثر البيئي. | `/sustainability/reports` (monthly and yearly weights) and `/sustainability/impact` (monthly impact), with export | SU2 report and impact tests | ✅ SU2 |
| §14.8 | لوحة مؤشرات أداء للقسم. | `/sustainability/dashboard`: the five KPI cards of §3, all live, with target, achievement, remaining, status and pace; monthly weights, by material, initiative queues; every card opens its records | card tests in SU2, SU3 and SU4 | ✅ SU2–SU4 |
