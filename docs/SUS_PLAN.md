# Sustainability & Partnerships module [SUS] — plan, data model, reuse and open questions

Written 2026-11-30 on `sustainability-su1` from the whole `# SUS — التنمية المستدامة والشراكات` chapter of `docs/SPECS.md` (§1–§14), the parts of OPS, SAL, CS, FIN, MKT and EP that name this department, `CLAUDE.md`, `docs/DECISIONS.md` (§1–§25), `docs/WORKTREES.md`, and the code the module must reuse (`core/parties`, `core/calendar`, `core/tasks`, `core/kpi`, `core/export`, `core/files`, `core/documents`, `core/workflow`, `core/templates`, `modules/crm` leads, the thin Operations and Finance stages of Sales and Marketing). **No Sustainability code is written until the owner approves this plan and answers (or defers) the questions in §10.**

Source note: the plan is written from the verbatim transcription in `docs/SPECS.md` (7 pages, same section numbers), not from the PDF. If the PDF was re-issued since the transcription, say so.

Conventions: Arabic labels in «…» are verbatim from the spec and go into the `ar` locale unchanged. Money is integer halalas, weights are integer kilograms (tons only for display). Everything the spec leaves to «حسب الخطة», «وفق سياسة…», «المعتمد» or an unnamed list is a setting or a manager-managed list, never a constant (golden rules 10, 11). The department code is `sustainability`; DECISIONS §3 seeds it as «التنمية» and it is already one of the three departments of the shared calendar (DECISIONS §25 Q14).

Public repository rule: no real partner, donor, grant or government-account data is committed. Seed data uses invented names («جهة تجريبية ١»); access to outside platforms is described in general terms only.

---

## 1. Scope

**Built here (four slices, §9 — the spec has no phases of its own)**
- The module `apps/api/src/modules/sustainability/` and `apps/web/src/pages/sustainability/`: the landing page with its six options (§5), initiatives (§6), free destruction requests (§9), the weights form and the daily receipts view (§10), monthly totals, impact factors and impact figures (§11), certificates and initiative revenue (§5.6, §6.2), partners, partnerships, agreements, six-month reviews and grants (§2.2), volunteering (§12), the operating and strategic plan (§5.5), KPIs, dashboard and reports (§3, §4, §14).
- The department's use of the shared calendar (§8) on the existing core store.
- A thin **Operations** stage on the Sustainability record (same method as Sales, DECISIONS §20): Operations gets a queue of what Sustainability sent it and only the actions §13 gives it — visit dates, receipt photos, weights, handover documents. A thin **Finance** stage for the revenue of an initiative (Q5). Every hand-off writes an outbox event so the real OPS / FIN modules take the stage over on the same record and number (golden rule 6).

**Not built here:** the Operations, Finance and Customer Service modules; the container and vehicle registries (OPS §2.3); CSR free-container requests (§7, «غير مفعلة حالياً» — Q6); any integration with the national volunteering platform (Q8); the PDF renderer (HTML output until DECISIONS §1 item 11); impact-factor values (Q4 — the owner provides them).

---

## 2. What already exists and is reused (nothing below is rebuilt)

| Need (spec) | Existing piece | What Sustainability adds |
|---|---|---|
| Partners and beneficiary entities are organizations, one record each (§2.2, §6.1, §7, §9) | `core/parties` (FIN §8): legal name, numbers, address, contact, status, duplicate prevention by CR / unified / VAT number and a normalized-name warning. Roles today: `customer`, `supplier` | role `partner` on the party (Q9); the entity's Sustainability profile references `partyId` and never copies the legal data |
| Container request from an entity → Sales (§6.2) | `modules/crm` `leads` (`LED-…`, CS §6.8 states, 24-hour rule, assignment, conversion, outcome). Marketing already refers through `createLead(req, input, origin)` | the same service call with a Sustainability origin (initiative number on the lead); the lead's state and outcome are shown back on the initiative |
| Leads that Customer Service refers to «التنمية» (CS §6.8) | `LEAD_TARGET_DEPARTMENTS` already has `sustainability`; `ReferLeadPage` already offers it | an inbox «الوارد من خدمة العملاء» for Sustainability and a conversion into a partner / initiative (SU3) |
| Shared calendar §8 | `core/calendar`: one store, day / week / month, `shared`, responsible and participating departments, participants, `location`, `locationUrl`, `attachmentIds`, reminders, `link`, Gregorian / Hijri; `/calendar/shared`; setting `marketing.sharedCalendarDepartments` already contains `sustainability` | event link types `sustainability_initiative`, `sustainability_volunteering`, `sustainability_partnership`; an optional entity (party) on the event («تحديد الجهة») |
| Follow-up owner and action plan per partnership (§2.2), reviews every 6 months | `core/tasks`: source link, assigner / assignee, due dates, reminders, append-only events | task sources `sustainability_partnership`, `sustainability_initiative`, `sustainability_grant` |
| KPIs §3, dashboard §14 | `core/kpi`: registry, status (achieved / below / exceeded), pace vs elapsed time, period helpers | five definitions (§7.1); targets as append-only versions («حسب الخطة») |
| Reports and export §4, §11, §13 | `core/export`: field-picker resources, permission-filtered fields, preview, Excel, printable HTML | `sustainability.report.*` resources (§7.4) |
| Attachments, photos, agreement and handover documents | `core/files` (presigned, access through the owner record), `core/documents` (typed, versions, expiry alerts) | owner types for initiative, destruction request, partnership, agreement, grant, volunteering opportunity; agreements use expiry alerts |
| Agreement approval §2.2 | `core/workflow`: states with categories, transitions by role, required reason, stage log, SLA in business days | workflow definitions `sustainability_initiative`, `sustainability_destruction`, `sustainability_agreement`, `sustainability_revenue` |
| Certificate §6.2 | `core/templates` (HTML render), numbering prefix `CRT`, the issue / send log pattern of the Sales cooperation certificate | template «شهادة» for the entity and its issue log |
| Operations stage | Sales' thin-stage pattern: `holder`, `holdersInvolved`, `/incoming` queue, roles `ops_staff` / `ops_manager`, OPS §2.1 states already used by `ops_*` in `sales/workflows.ts` | the same pattern and the same Operations roles on initiatives and destruction requests |
| Roles §13 | implied roles by department (`DEPARTMENT_MANAGER_IMPLIED_ROLES`, `DEPARTMENT_MEMBER_IMPLIED_ROLES`), editable grants, field rules | `sustainability_manager`, `sustainability_staff` |
| News of initiatives (EP §12.1 «التنمية: نشر أخبار المبادرات والبرامج») | `modules/news` per-department publishing | nothing — already works for the department |
| Notifications §13, audit, drafts, comments, tags, numbering, business days, API document | all in core | used as they are; Sustainability notification types + a hygiene test |

---

## 3. Data model

Owner in brackets. Every collection has `createdAt / updatedAt`, soft delete where deleting is allowed at all, audit on every write. History collections are append-only (golden rule 3).

### 3.1 `modules/sustainability` [sustainability]
- **`susEntities`** — the Sustainability profile of an outside organization: `partyId` (**required**, unique — one profile per party), `sector` («حكومي / قطاع خاص / غير ربحي», from §1), `region`, `city`, `contacts[] {name, mobile, altPhone?, jobTitle?}`, `notes`, `tags[]`. Legal name, numbers and address are read from the party. Used as «الجهة المستفيدة» (§6.1), «اسم الجهة» (§7, §9), partner (§2.2) and funder (grants).
- **`susInitiatives`** (`INI`): §6.1 fields — `nameAr` («اسم المبادرة»), `entityId` («الجهة المستفيدة»), `contact {name, mobile, altPhone}` (snapshot editable per initiative), `location`, `locationUrl`, `region`, `materialCodes[]` («نوع المواد المطلوب استلامها»), `vehicleRequested` (boolean, «طلب توفير سيارة»), `visitDate` (requested), `entityWorkingHours` («وقت عمل الجهة», text), `attachmentIds[]`, `notes`; workflow `state`, `holder`, `holdersInvolved`; `ops {scheduledAt, assigneeUserId?, photoAttachmentIds[], completedAt, reason?}`; `containerRequest? {requested, containerType?, count?, note, leadId}`; `calendarEventId?`; `partnershipId?`. `susInitiativeEvents` append-only (who, when, what, from / to state, reason).
- **`susDestructionRequests`** (`FDR`): §9 fields — `entityId`, `contact`, `materialCodes[]`, `estimatedQuantityKg`, `location`, `locationUrl`, `region`, `requestedPickupDate`, `attachmentIds[]`, workflow `state`, `holder`; `ops {assessmentNote («دراسة الكميات»), pickupMethod («آلية الاستلام»), scheduledAt, photoAttachmentIds[], completedAt}`. **No serial-number field** (§9, Q12). Events append-only.
- **`susReceipts`** (`WGT`, **append-only**) — the one store of weights, written by the weights form (§10) and by the Operations step of an initiative or a destruction request (§6.2.4): `receivedAt` («تاريخ الاستلام»), `source {type: initiative | destruction | entity, id}`, `entityId`, `region`, `lines[] {materialCode, weightKg}`, `photoAttachmentIds[]`, `notes`, `byUserId`, `at`, `origin: form | ops_module` (the second when the OPS module arrives), `supersedesId?` + `correctionReason?` (a correction is a new row; totals read the latest of each chain).
- **`susMaterials`** — material list (Q10): `code`, `nameAr`, `active`, `salesPriceItemId?`. Seeded only with what the spec names («ملابس», «ورق»).
- **`susImpactIndicators`**: `code`, `nameAr`, `unit` (text chosen by the owner — «توضيح وحدة القياس»), `kpiCode?`, `active`. Seeded with the three of §2.1: «الانبعاثات المتجنبة», «المياه الموفرة», «الطاقة الموفرة», units empty.
- **`susImpactFactors`** (**append-only versions**): `materialCode`, `indicatorCode`, `value` (per ton), `unit`, `source` («المصدر»), `methodology` («المنهجية المعتمدة»), `effectiveFrom`, `version`, `previousValue`, `reason`, `byUserId`, `at`. **No value is seeded** (Q4). A month uses the factor in force on its last day; a month with no factor shows «لم يُعتمد معامل الأثر» and no figure.
- **`susCertificates`** (number `CRT-…`, core prefix): `entityId`, `initiativeId?`, `period?`, `weightKg` (from receipts), `materialLines[]` snapshot, `attachmentId` (rendered file), `issuedByUserId`, `issuedAt`, `sendLog[]` (append-only). Snapshot is allowed on an issued document (golden rule 2).
- **`susRevenues`** (per Q5; number = the initiative's): `initiativeId`, `amountHalalas`, `basis` (text — «وفق البيانات المعتمدة»), `invoiceId?` (Finance invoice when one exists), `enteredByUserId`, `approvedByUserId`, `approvedAt`, workflow state. **Written only by Finance roles.** Events append-only.
- **`susPartnerships`** (`PSH`): `entityId`, `titleAr`, `kind` (list, Q13), `state` (list, Q13), `ownerUserId` («مسؤول متابعة»), `feasibility {summary, addedValue, attachmentIds[], byUserId, at}` («دراسة جدوى الشراكة والقيمة المضافة»), `startDate`, `endDate`, `nextReviewAt`, `tags[]`. Action plan = tasks with `source.type = 'sustainability_partnership'`. `susPartnershipEvents` append-only.
- **`susAgreements`** (`MOU`): `partnershipId`, `kind` («مذكرة تفاهم / اتفاقية»), `title`, `documentId` (file through `core/documents`: versions, expiry alert), `signedDocumentId?`, `startDate`, `endDate`, workflow state (draft → awaiting approval → approved / returned with a reason → signed), `approvedByUserId`, `approvedAt`. No amount typed by Sustainability.
- **`susPartnershipReviews`** (**append-only**): `partnershipId`, `periodFrom`, `periodTo`, `summary`, `achievements`, `obstacles`, `recommendation` (list, Q13), `attachmentIds[]`, `byUserId`, `at` — the «تقارير تقييم الشراكات نصف السنوية».
- **`susGrants`** (`GRN`): `funderEntityId`, `programName`, `description`, `deadline`, `ownerUserId`, `state` (list, Q13), `application {submittedAt, reference?, attachmentIds[]}`, `requestedHalalas?`, `awardedHalalas?` + `awardDocumentId` (Q11), `decisionAt`, `notes`. Events append-only.
- **`susVolunteering`** (`VOL`): the §12 fields — `nameAr`, `idea`, `description`, `platform` («منصة النشر»), `platformReference?` / `platformUrl?` (Q8), `startDate`, `endDate`, duration (computed, shown), `targetVolunteers`, `actualParticipants`, `departmentIds[]` («الأقسام المرتبطة»), `state` (list, Q13), `expectedResult`, `actualResult`, `expenses` (Q7), `attachmentIds[]`, `region`, `beneficiaries?` («عند توفر البيانات»), `notes`. The spec lists both «العدد الفعلي للمشاركين» and «عدد المتطوعين» — Q14.
- **`susPlans`**: `kind: operating | strategic`, `year` / `fromYear–toYear`, `title`, `documentId` (versions through `core/documents`), `notes` (Q15).
- **`susTargets`** (**append-only versions**, same shape as `salesTargets` / `mktTargets`): `kpiCode`, `period`, `value`, `version`, `previousValue`, `reason`, `byUserId`, `at`.
- **`susKpiActuals`** (**append-only**) for what the system cannot compute (awareness beneficiaries, Q16): `kpiCode`, `period`, `value`, `source`, `note`, `byUserId`, `at`, `supersedesId?`.

### 3.2 Reserved, not built (§7, Q6)
`susCsrRequests` (its prefix is chosen when it is built; `CSR` is already Sales' container sale): entity, container type («ملابس، ورق، أو أنواع أخرى معتمدة»), count, delivery location, agreement document, custody handover document «المعتمد من التشغيل والجهة», recovery document; route Sustainability → Operations (prepare, deliver, upload handover) → recovery → close. It needs the container registry of OPS §2.3, which does not exist.

### 3.3 Core and other-module changes (shared files — listed again per slice in §9)
- `core/parties`: role `partner`; a service function to find-or-create a party for a partner entity with the existing duplicate checks (Q9).
- `modules/crm` (owned by the Sales worktree): the lead origin generalized from Marketing-only to `{department, recordType, recordId, label}` so Sustainability can refer a container request; the Sustainability lead inbox reads leads whose target is `sustainability`.
- `core/calendar`: `partyId?` on an event («تحديد الجهة») and three record resolvers for the link types.
- `packages/shared`: roles and resources, notification types, settings group «التنمية المستدامة», number prefixes (`INI`, `FDR`, `WGT`, `PSH`, `MOU`, `GRN`, `VOL`), zod schemas `schemas/sustainability*.ts`.
- App wiring: `app.ts` mount, `subscribers.ts`, `seed.ts` (+ `seedSustainability.ts`), `core/rbac/defaults.ts`, `router.tsx`, navigation, `locales/ar/common.json`, the two department smoke tests (Sustainability row added in SU1).

---

## 4. Workflows (core engine, editable in `/admin/workflows`)

### 4.1 Initiative — `sustainability_initiative` [SUS §6.2, OPS §2.1]
The spec names one state, «تم الإنجاز بنجاح». The Operations part uses the OPS §2.1 list verbatim, as Sales' thin stage already does.

| Code | Label | Holder | Who moves it |
|---|---|---|---|
| `draft` | مسودة (core drafts) | Sustainability | creator |
| `ops_new` | جديد | Operations | registering the initiative sends it and notifies Operations (§6.2.1–2) |
| `ops_review` | قيد المراجعة | Operations | `ops_staff`, `ops_manager` |
| `ops_scheduled` | مجدول (visit date required — §6.2.3) | Operations | Operations; Sustainability is told the date |
| `ops_in_progress` | قيد التنفيذ | Operations | Operations |
| `ops_postponed` | مؤجل (reason) | Operations | Operations |
| `ops_rejected` | مرفوض (reason) | Sustainability | Operations; Sustainability may correct and resend |
| `cancelled` | ملغي (reason) | — | the requester (her own) or the Sustainability manager, before execution starts |
| `done` | «تم الإنجاز بنجاح» | — | set when Operations completes the receipt (§6.2.4–6, Q17) |

Completing needs at least one receipt row (weights) and one photo on the initiative; the weights are `susReceipts` rows with `source = initiative`, so they are entered once and feed every report (§10 «دون الحاجة إلى إعادة إدخالها»). Sustainability roles have no write path to visit dates, photos or weights (403, tested); Operations roles have none to the initiative's own data.

### 4.2 Free destruction — `sustainability_destruction` [SUS §9]
`draft` → `ops_new` «جديد» → `ops_review` «قيد المراجعة» (Operations records «دراسة الكميات» and «آلية الاستلام») → `ops_scheduled` → `ops_in_progress` → `ops_completed` «مكتمل» (receipt row required) · `ops_postponed` · `ops_rejected` (reason) · `cancelled` (reason). The state is visible to Sustainability at every step («مع إظهار حالة الطلب لقسم التنمية»). State labels are the OPS §2.1 list (Q12).

### 4.3 Agreement approval — `sustainability_agreement` [SUS §2.2, §13]
`draft` → `awaiting_approval` «بانتظار الاعتماد» → `approved` «معتمدة» / `returned` «معادة للتعديل» (reason) → `signed` «موقعة» (signed file attached) → `expired` / `terminated`. Submit: `sustainability_manager`. Decide: per Q7, never the author or the submitter. An approved agreement is read-only; a change is a new document version that goes through approval again.

### 4.4 Initiative revenue — `sustainability_revenue` [SUS §6.2, §13; FIN §12] (per Q5)
Entered by `finance_staff` → approved by `finance_manager` (never the person who entered it) → shown read-only to Sustainability. A rejected entry keeps its reason.

### 4.5 Hand-off events (outbox)
`sustainability.initiative.sent_to_operations`, `.scheduled`, `.completed`, `.rejected`, `.cancelled`; `sustainability.destruction.sent_to_operations`, `.state_changed`, `.completed`; `sustainability.receipt.recorded`; `sustainability.container_request.referred` (through `crm.lead.referred`); `sustainability.agreement.submitted`, `.decided`; `sustainability.partnership.review_due`; `sustainability.certificate.issued`; `sustainability.revenue.approved`; `sustainability.grant.decided`. Unhandled events are parked and replayed when OPS / FIN subscribe (DECISIONS §14.B).

---

## 5. Permissions [SUS §13]

System roles `sustainability_staff` «موظف التنمية المستدامة» and `sustainability_manager` «مدير التنمية المستدامة», implied by membership / management of the department whose code is `sustainability` (same mechanism as Sales and Marketing; grants editable by the admin). §13 asks for «صلاحيات منفصلة للإضافة والتعديل والاطلاع والاعتماد» — these are the core actions view / create / edit / approve, granted per resource.

| Resource | sustainability_staff | sustainability_manager | Operations (`ops_staff`, `ops_manager`) | Sales | executive | Finance | system_admin |
|---|---|---|---|---|---|---|---|
| `sustainability.entities` | view, create, edit | + delete | view on records in its queue | — | view | — | — |
| `sustainability.initiatives` | view, create, edit own; cancel and resend own before execution starts (DECISIONS §26 SU1) | department: edit, resend, cancel any before execution starts | **stage actions only**: visit date, photos, weights, postpone / reject with a reason | the lead it received (through `crm.leads`, as today) | view | — | — |
| `sustainability.destruction` | view, create, edit own; cancel and resend own before execution starts | department | stage actions: assessment, pickup method, schedule, receipt | — | view | — | — |
| `sustainability.receipts` (weights form, daily view) | view | view, export | **create**; correction by `ops_manager` with a reason | — | view | view | — |
| `sustainability.impact` (materials, indicators, factors) | view | view; **edit factors** (Q4) | — | — | view | — | — |
| `sustainability.certificates` | view, prepare | issue, send | — | — | view | — | — |
| `sustainability.revenue` | view | view | — | — | view | enter (`finance_staff`), approve (`finance_manager`) | — |
| `sustainability.partnerships`, `.reviews` | view, create, edit own / assigned | department; assign owner | — | — | view | — | — |
| `sustainability.agreements` | view, prepare | submit | — | — | view, **approve** | — | — |
| `sustainability.grants` | view, create, edit own / assigned | department | — | — | view | view | — |
| `sustainability.volunteering` | view, create, edit | + delete | view when its department is linked | — | view | — | — |
| `sustainability.plans` | view | upload, replace | — | — | view | — | — |
| `sustainability.kpi`, `.dashboard`, `.reports` | view | view, set targets, export | daily receipts view only | — | view all, export | — | — |
| `calendar` shared | view / create (already) | view / create / edit | — | already | view | — | — |
| `crm.leads` | create a container request (through the module's endpoint) + view its outcome; inbox of leads targeted at Sustainability | department | — | as today | view | — | — |

Enforced in the service whatever the grants say: Sustainability never writes a revenue figure, a payment or a collected amount (golden rule 5); Operations never edits the initiative's own data and other departments never edit approved operational data (OPS §7); nobody approves their own agreement or revenue entry; the system admin manages permissions and settings and holds no approval right (FIN §12). Records outside the caller's scope answer 404.

Sensitive (default deny, audited on view / download): agreement files, grant amounts and award documents, revenue amounts, contact mobile numbers in exports.

---

## 6. Screens [SUS §5, §14] and menu

Menu group **التنمية المستدامة والشراكات** for Sustainability roles; «الوارد من التنمية المستدامة» and «أوزان الجمعيات والمبادرات» under Operations; «اعتماد الاتفاقيات» and read-only KPIs for the executive; «إيرادات المبادرات» under Finance. All screens RTL, checked at 375 px and desktop; the Operations screens are phone-first (OPS §7).

**Landing page `/sustainability` — «التنمية المستدامة والشراكات» with the six options of §5, in the spec's order and wording:**

| # | §5 option | Opens | Slice |
|---|---|---|---|
| 1 | المبادرات | `/sustainability/initiatives` (list, filters by state / entity / region / material / date; «مبادرة جديدة»), `/sustainability/initiatives/:id` (data, Operations stage with visit date, photos and weights, container request and its Sales outcome, certificate, revenue, log), `/sustainability/destruction` and `/sustainability/destruction/:id` («طلب إتلاف مواد مجاناً») | SU1 |
| 2 | الشراكات والمسؤولية المجتمعية | `/sustainability/partners` (entities), `/sustainability/partnerships` and `/:id` (feasibility, owner, action plan tasks, agreements, reviews, log), `/sustainability/grants`, leads inbox; the CSR tab per Q6 | SU3 |
| 3 | التطوع | `/sustainability/volunteering`, `/:id`, its reports | SU4 |
| 4 | التقارير ومؤشرات الأداء | `/sustainability/dashboard` (KPI cards with drill-down), `/sustainability/reports` (daily / monthly / yearly; by material, entity, initiative, region; date filter; Excel + PDF / printable HTML), `/sustainability/impact` (materials, indicators, factors with history) | SU2 (weights and impact), SU3–SU4 complete it |
| 5 | الخطة التشغيلية والاستراتيجية | `/sustainability/plans` (plan files with versions; KPI targets «حسب الخطة» with version history) | SU4 |
| 6 | الشهادات والإيرادات | `/sustainability/certificates` (eligible entities, issue, send, log), `/sustainability/revenue` (read-only list from the Finance stage) | SU2 |

Other screens: `/ops/sustainability` — Operations queue (incoming initiatives and destruction requests, stage actions); `/ops/weights/new` — the form «أوزان الجمعيات والمبادرات <السنة>» (Q2), `/ops/weights` — «التقرير اليومي» of receipts; `/finance/sustainability-revenue` (Q5); `/calendar/shared` (existing) with «إضافة مشاركة» from an initiative or an opportunity.

§14 deliverables map: صفحة إدارة المبادرات → option 1 · صفحة الشراكات والمسؤولية المجتمعية → option 2 · صفحة التطوع → option 3 · نموذج طلبات إتلاف المواد → `/sustainability/destruction` · نموذج بيانات الأوزان → `/ops/weights/new` · ربط تقارير التشغيل → `susReceipts` + daily view · تقارير شهرية وسنوية للأوزان والأثر → `/sustainability/reports` · لوحة مؤشرات أداء → `/sustainability/dashboard`.

---

## 7. Cross-cutting designs

### 7.1 KPI definitions [SUS §3] (targets «حسب الخطة» are entered by the manager as versions; none is seeded)
| Code | Formula | Period | Source |
|---|---|---|---|
| `sus.tons_diverted` «المواد المحولة عن المرادم (طن)» | Σ receipt weights ÷ 1000 | شهري | computed from `susReceipts` (Q18: which receipts count) |
| `sus.co2e_avoided` «الانبعاثات المتجنبة (طن CO₂e)» | Σ per material: tons × factor in force | ربع سنوي | computed; empty until factors exist (Q4) |
| `sus.active_partnerships` «عدد الشراكات الفعالة» | partnerships in the active state at period end | ربع سنوي | computed |
| `sus.grants_value` «قيمة المنح والدعم المستقطب» | Σ awarded amounts decided in the year | سنوي | per Q11 |
| `sus.awareness_beneficiaries` «عدد المستفيدين من برامج التوعية» | per Q16 | ربع سنوي | per Q16 |

Status and pace come from `core/kpi`. Every card opens the records behind it (card value = list total, tested).

### 7.2 Monthly totals and impact [SUS §11]
Totals by material and month are computed on read from `susReceipts` (Riyadh month boundaries). Impact value = tons of the material in the month × the factor in force — the spec's own example («الملابس … بالطن × معامل الأثر … = قيمة مؤشر الأثر») is a test with a factor created inside the test, never seeded. Each figure shows its factor, unit, source and methodology; changing a factor is a new version with a reason and applies from its effective date, so past months keep the figure of the factor that was in force.

### 7.3 Jobs
Daily: partnership review due (every 6 months from the start or the last review — a task for the owner and one notice; overdue told once to the manager); agreement expiry (core documents); grant deadline reminders; initiative visit reminders through the calendar's existing reminders. No KPI snapshot is stored.

### 7.4 Notifications (§13 «إشعارات تلقائية عند تحويل الطلبات وتحديث حالتها»)
`sustainability.initiative.to_operations`, `.scheduled`, `.state_changed`, `.completed`; `sustainability.destruction.to_operations`, `.state_changed`; `sustainability.receipt.recorded`; `sustainability.container_request.to_sales` and its outcome; `sustainability.agreement.awaiting_approval`, `.decided`; `sustainability.partnership.assigned`, `.review_due`, `.review_overdue`; `sustainability.grant.deadline`; `sustainability.certificate.issued`; `sustainability.revenue.approved`; plus the existing task, calendar and lead types. A hygiene test asserts each is registered, titled in Arabic and emitted.

### 7.5 Export resources
`sustainability.report.receipts_daily`, `.weights_monthly`, `.weights_yearly`, `.impact`, `.initiatives`, `.destruction`, `.partnerships` («سجل الشراكات والاتفاقيات»), `.partnership_reviews`, `.grants`, `.volunteering`, `.certificates`, and the annual sustainability report as a printable document (§4) assembled from the year's totals, impact, partnerships, initiatives and volunteering with text sections typed by the manager.

---

## 8. External integrations and adapter seams (manual entry works first)

| Need | Spec | Seam | Manual path until connected | Blocked by |
|---|---|---|---|---|
| Visits, photos, weights, handover documents | §6.2, §9, §10, §13 | Operations module (events `ops.visit.completed`, `ops.receipt.recorded`) | thin Operations stage and the weights form on Sustainability records | OPS (phase 4) |
| Revenue of an initiative, expenses of the department | §6.2, §12, §13 | Finance module | thin Finance stage (Q5); expenses per Q7 | Finance phases 1–2 |
| Containers for an entity | §6.2, §7 | Sales lead now; container registry later | lead to Sales | OPS §2.3 for CSR |
| National volunteering platform | §12 | none planned | reference and link typed by the employee (Q8) | owner decision |
| Awareness programs with Marketing | §2.1 | shared calendar; Marketing campaigns of kind «توعوية» | per Q16 | — |
| PDF output | §11, §13 | `core/templates/pdf` | printable HTML | DECISIONS §1 item 11 |

---

## 9. Slices (proposed — the spec has no phases)

Each slice ends with commits citing `[SUS §x.y]`, API tests for every validation, transition and role (allowed and forbidden), seed data for every state (invented names only), `docs/SUS_COVERAGE.md` rows, a demo walk in `docs/SUS.md`, the list of shared files touched and why, a green CI run, then a stop for approval.

| Slice | Builds | Key tests | Shared files touched |
|---|---|---|---|
| **SU1** — المبادرات وطلبات الإتلاف والتقويم | roles; landing page with the six options (those of later slices shown as «قريباً»); entities on the party master; initiatives (§6.1) with the thin Operations stage — visit date, photos, weights into `susReceipts` — and «تم الإنجاز بنجاح» (§6.2); container request → Sales lead and its outcome; free destruction requests (§9); shared-calendar links (§8); notifications; logs | Operations is told at registration; Sustainability gets 403 on visit date, photos and weights; Operations gets 403 on initiative data; cannot complete without weights and a photo; reject / postpone / cancel need a reason; the lead reaches the Sales managers with the initiative number; no serial-number field on the API; duplicate entity is blocked by the party checks; same number end to end | `core/parties` (role `partner`), `modules/crm` (lead origin), `core/calendar` (entity, link types), `packages/shared` (roles, resources, notifications, settings, prefixes, schemas), `core/rbac/defaults.ts`, `app.ts`, `seed.ts`, router, navigation, locale, the two smoke tests |
| **SU2** — الأوزان والأثر والشهادات والإيرادات | the weights form (§10) and the daily receipts view; corrections; materials, indicators and impact factors with history (§11); monthly / yearly totals and impact; the reports of §11 with export; KPIs `tons_diverted`, `co2e_avoided`; certificates (§6.2); revenue through the Finance stage (Q5); the dashboard's first cards | form entry shows on the entity / initiative without re-entry; a correction never edits a row; the §11 example; a month without a factor shows no figure; a factor change does not rewrite past months; certificate rule per Q3; Sustainability gets 403 on revenue; revenue approver ≠ who entered it; report total = card total | Operations and Finance menu entries and role grants, `packages/shared` |
| **SU3** — الشراكات والمنح | partners, partnerships with feasibility, owner and action-plan tasks; agreements with approval (§2.2); six-month reviews with the job; grants and applications; leads inbox from Customer Service; registers and review reports; KPIs `active_partnerships`, `grants_value`; CSR per Q6 | author never approves; an approved agreement is read-only; review task raised once at six months; grant value per Q11; staff see own / assigned per scope | `modules/crm` (inbox for the Sustainability target), executive grants |
| **SU4** — التطوع والخطة والتقرير السنوي | volunteering (§12) and its reports; operating and strategic plan (§5.5) with KPI targets; awareness beneficiaries (Q16); annual sustainability report (§4); the complete dashboard (§14) | target-achievement rate; no volunteer personal data on the API; target edit makes a version; annual report figures = report totals | — |

---

## 10. Questions for the owner — options and my recommendation

| # | Question | Options | Recommendation (used if you say "go with the recommendations") | Blocks |
|---|---|---|---|---|
| 1 | **Operations is not built.** Visits, photos, weights and handover documents (§6.2, §7, §9, §10) | (a) a thin Operations stage on the Sustainability record: Operations users get a queue and only their §13 actions; events let the OPS module take it over on the same record and number. (b) Sustainability staff type what Operations reports. (c) wait for the OPS module | **(a)** — the method Sales shipped and DECISIONS §20 approved; the Operations roles `ops_staff` / `ops_manager` and the OPS §2.1 states already exist. (b) breaks §13 and (c) blocks the whole module | SU1 |
| 2 | **The weights form «أوزان الجمعيات والمبادرات 2026» «عبر رابط مخصص»** (§10) | (a) a form for logged-in Operations staff, opened by a fixed direct link (and a QR of that link) that lands on the form after login; no public access. (b) a public link with a secret token. (c) a public link plus a PIN | **(a)**, as you lean. Weights feed certificates, revenue and the published impact figures; an anonymous link has no author, no audit and no protection in a public-repo product. «رابط مخصص» is satisfied by the direct link. The year in the title follows the receipt year, not a constant | SU2 |
| 3 | **Certificate rule** (§6.2 «عند استيفاء شرط الوزن المعتمد، بحد أقصى 200 كجم، وفق سياسة إصدار الشهادات») | (a) **minimum**: an entity qualifies when its received weight reaches the approved threshold, and policy caps that threshold at 200 kg. (b) **cap**: the certificate states at most 200 kg whatever was received. (c) only receipts of up to 200 kg get a certificate (larger ones go to a contract / Sales) | **(a)**: setting `sustainability.certificateMinWeightKg`, validated ≤ 200, **left empty**. Until you set it nothing is issued automatically: the manager issues each certificate by hand and the log says no criterion was configured. I also need: is the weight counted per initiative or accumulated per entity (I assume per initiative), and the certificate's wording | SU2 certificates |
| 4 | **Impact factors** (§11) | per material and per indicator (CO₂e avoided, water saved, energy saved; more can be added), each with value, unit, source, methodology, effective date and append-only history; who may edit | As described in §3.1 and §7.2; editable by the **Sustainability manager** only (grant `sustainability.impact:edit`, movable by the admin). **No value is seeded** — the «800» of the spec is an example and appears only inside a test. Screens show «لم يُعتمد معامل الأثر» until you send the values, their units and sources | SU2 impact figures |
| 5 | **Revenue on an initiative** (§6.2 «تسجيل الإيراد المرتبط بالمبادرة وفق البيانات المعتمدة», §13 «المالية: مراجعة واعتماد الإيرادات») | (a) read-only for Sustainability, fed by Finance only; empty until Finance phase 2. (b) read-only for Sustainability, with a thin Finance stage now: Finance staff enter the amount on the initiative, the Finance manager approves it. (c) Sustainability proposes the amount, Finance approves | **(b)** — it is your option (a) (golden rule 5: no input on the Sustainability side) made usable before the Finance module exists, with FIN §12 segregation. If you prefer nothing typed anywhere until Finance phase 2, (a) is one switch less | SU2 |
| 6 | **CSR requests** (§7, «غير مفعلة حالياً») | (a) defer: model reserved in the plan, coverage rows wait, nothing in the menu beyond the option's name. (b) build now behind a disabled setting | **(a)** — the spec says not to treat it as a live service, and delivery / custody / recovery need the container registry of OPS §2.3, which does not exist; a hidden feature without its other half would be untested code. The page keeps its spec name «الشراكات والمسؤولية المجتمعية» | SU3 |
| 7 | **Who approves MoUs and agreements** «حسب الصلاحيات» (§2.2, §13) until the authority matrix is decided | (a) any holder of the `executive` role, never the author or the submitter. (b) the Sustainability manager, and the executive only above a value. (c) a named person | **(a)** — the rule Marketing plans use (DECISIONS §25 Q16) and what §13 says («الإدارة العليا: الاطلاع والاعتماد»). It is a workflow definition, so the matrix can change it later without code | SU3 |
| 8 | **Volunteering and the national platform** (§12) | (a) the ERP keeps the opportunity's follow-up data plus the platform's name, reference number and link; counts only, no volunteer names or identity numbers. (b) also import the participants list. (c) integrate with the platform | **(a)** — registration and volunteers' personal data stay on the national platform; the reports of §12 need counts only | SU4 |
| 9 | **Where a partner / beneficiary entity lives** (golden rule 2) | (a) the party master with a new role `partner`, plus a Sustainability profile (sector, region, contacts). When the same organization later buys from Sales it is the same party with the `customer` role added. (b) a CRM customer file owned by the Sustainability department. (c) a Sustainability-only collection | **(a)** — one legal record with the existing duplicate checks, without calling a ministry or a charity a «عميل» and without widening the Sales customer screens. Small shared change in `core/parties` | SU1 |
| 10 | **Material list** («نوع المواد», §6.1, §9, §11) | (a) a Sustainability list editable by the manager, each material optionally linked to a Sales price item. (b) use the Sales price list's materials directly | **(a)** — impact factors hang on broad categories («الملابس») while the price list holds sale items; Operations will own the material master later and the codes map across. Seeded only with «ملابس» and «ورق»; send the rest | SU1 |
| 11 | **Grant value** (§3 «قيمة المنح والدعم المستقطب») is a financial figure | (a) Sustainability records the awarded amount from the award letter (file required), labelled «حسب خطاب المنحة»; the collected amount comes read-only from Finance later. (b) only Finance enters it | **(a)** — it is the value of a signed commitment, not an accounting entry, and the KPI is unusable otherwise; received money stays Finance's | SU3 |
| 12 | **Free destruction request** (§9): states are not listed, and «يُستبعد حقل الرقم التسلسلي» | states: the OPS §2.1 list. Serial number: (a) no field for the serial numbers of the materials / devices; the request still gets its automatic reference `FDR-…`. (b) no visible number at all | OPS §2.1 states; **(a)** — every record in the system has a reference number (golden rule 6) | SU1 |
| 13 | **Lists the spec names without values**: partnership kind and state, review recommendation, grant state, volunteering «حالة الفرصة» | settings lists in the group «التنمية المستدامة», editable by the manager | **Provisional, flagged until you confirm:** partnership states محتملة / قيد الدراسة / بانتظار الاعتماد / فعالة / متوقفة / منتهية; sector حكومي / قطاع خاص / غير ربحي (from §1); review recommendation استمرار / تطوير / إنهاء; grant states فرصة / قيد الإعداد / تم التقديم / مقبولة / مرفوضة; volunteering states مخططة / منشورة / قيد التنفيذ / مكتملة / ملغاة. Partnership kinds start empty | nothing |
| 14 | **§12 lists both «العدد الفعلي للمشاركين» and «عدد المتطوعين»** | (a) one figure. (b) two: registered on the platform, and actually attended | **(b)** — «عدد المتطوعين» = registered, «العدد الفعلي للمشاركين» = attended; achievement rate = attended ÷ target | SU4 |
| 15 | **«الخطة التشغيلية والاستراتيجية»** (§5.5) has no fields in the spec | (a) plan files with versions plus the KPI targets «حسب الخطة». (b) plan items with executive approval and adherence, as Marketing | **(a)** — nothing invented; (b) can follow if you want adherence tracked | SU4 |
| 16 | **«عدد المستفيدين من برامج التوعية»** (§3, §2.1 with Marketing) — no source is named | (a) typed per quarter by the manager with its source, plus the beneficiaries recorded on volunteering opportunities. (b) a register of awareness programs. (c) from Marketing campaigns of kind «توعوية» | **(a)** now; (c) when Marketing records beneficiaries | SU4 |
| 17 | **«تم الإنجاز بنجاح»** (§6.2.6) | (a) set automatically when Operations completes the receipt with weights and photos. (b) Sustainability confirms after reviewing | **(a)** — the spec's steps end there with no extra actor; a wrong weight is corrected by a new receipt row | SU1 |
| 18 | **What counts as «المواد المحولة عن المرادم»** | (a) only what this module records (initiatives, associations, free destruction). (b) all of the cooperative's received weights, including Sales and app collections | **(a)** now, labelled «من المبادرات والجهات»; (b) when the OPS module reports all receipts (§2.1 «استقبال بيانات الكميات شهرياً من قسم التشغيل») | SU2 KPI label |
| 19 | **Department expenses** (§12 «المصروفات», §13) | (a) no amounts typed by Sustainability; an expense is a Finance request when Finance phase 1 arrives, and the opportunity shows its paid total read-only. (b) a thin `FRQ` Finance stage now, as Marketing. (c) a typed estimate labelled «تقديري» until Finance | **(c)** now and **(a)** when Finance arrives — a third copy of the thin Finance request for a module whose spec has one expenses field is not worth it, and Finance phase 1 is next in the build order | SU4 |

---

## 11. Things I will do differently from the prompt, or that need your eye
1. **Weights live in one store from SU1**, because an initiative cannot finish without them (§6.2.4); the standalone form for associations, the daily view and the reports are SU2.
2. **Integer kilograms** (CLAUDE.md locale rule) — a 3.5 kg receipt is stored as 4 or 3. If small receipts matter for the 200 kg rule, say so and weights here are stored in grams.
3. **SU1 changes shared code and two files of the Sales worktree** (`core/parties`, `core/calendar`, `modules/crm` lead origin, roles, navigation, locale, seed, smoke tests). Each file is listed with its reason in the slice report (WORKTREES rule 3).
4. **The setting that names the shared-calendar departments keeps its key** `marketing.sharedCalendarDepartments`; renaming it is a Marketing-owned change and buys nothing.
5. **Certificates and revenue are one landing option** (§5.6) but two very different things: the first is the department's document, the second is Finance's figure.
6. **Nothing is deployed** (DECISIONS §1) and no real entity, donor or grant appears in seed data or documents.

---

## 12. Acceptance
`docs/SUS_COVERAGE.md` carries one row per bullet of SUS §1–§14 (Arabic verbatim → implementation → test → status). Rows that wait name what they wait for (the OPS module, Finance, impact-factor values, an owner answer). Nothing is dropped silently.
