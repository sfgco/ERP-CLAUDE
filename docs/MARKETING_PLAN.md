# Marketing module [MKT] — plan, data model, reuse and open questions

Written 2026-11-29 on `marketing-m1` from the whole `# MKT — التسويق` chapter of `docs/SPECS.md` (§1–§17 and the closing note), `CLAUDE.md`, `docs/DECISIONS.md` (§1–§24), `docs/WORKTREES.md`, and the code Marketing must reuse (`core/calendar`, `core/tasks`, `core/kpi`, `core/export`, `core/notifications`, `core/documents`, `core/workflow`, `modules/crm` leads, the thin Finance / Procurement stages of Sales). **No Marketing code is written until the owner approves this plan and answers (or defers) the questions in §10.**

Source note: `docs/specs/originals/marketing.pdf` could not be opened on this machine (no PDF renderer installed), so the plan is written from the verbatim transcription in `docs/SPECS.md` (11 pages, same section numbers). If the PDF was re-issued since the transcription, say so.

Conventions: Arabic labels in «…» are verbatim from the spec and go into the `ar` locale unchanged. Money is integer halalas. Everything the spec leaves to «حسب الخطة», «يُحدد من مدير القسم» or an unnamed list is a setting or a manager-managed list, never a constant (golden rules 10, 11).

---

## 1. Scope

**Built here (four slices, MKT §16)**
- The Marketing module `apps/api/src/modules/marketing/` and `apps/web/src/pages/marketing/`: projects as the core unit (closing note), campaigns, annual plan and monthly content calendar with executive approval, operating plan and its adherence, project documents and contracts, platform accounts (no passwords — Q1), the per-project analysis builder, department KPIs and dashboard, reports, expenses, procurement tickets, campaign tracking, leads to Sales, content approval, and later scheduling / social integration / referral.
- The shared calendar with Sales and «التنمية» (§9) and the Marketing task calendar (§11), both on the existing core stores.
- Thin **Finance** and **Procurement** stages on the Marketing record (same method as Sales, DECISIONS §20): each department gets a queue of what Marketing sent it and only the actions MKT §8.2 / §10.2 give it. Every hand-off emits an outbox event so the real FIN / PRC modules take the stage over on the same record and number (golden rule 6).

**Not built here:** the Finance, Procurement, Customer Service and Sustainability modules; the customer app itself (Q2); the unified social inbox (CS §6.4); budgets owned by Finance (FIN, phase 4); the PDF renderer (HTML output until DECISIONS §1 item 11).

---

## 2. What already exists and is reused (nothing below is rebuilt)

| Need (spec) | Existing piece | What Marketing adds |
|---|---|---|
| Task calendar §11 | `core/tasks`: one store, `source {type,id,label}`, assigner / assignee, priority, start / due, review step, queue, append-only `taskEvents`, reminders before due and on overdue. `TASK_STATUSES` is already the §11 list verbatim (جديدة / قيد التنفيذ / بانتظار المراجعة / مكتملة / متأخرة / ملغاة) and `/tasks/board` already uses the §11 colours (DECISIONS §15) | task sources `marketing_project`, `marketing_campaign`, `calendar_event` (record resolvers registered by the module); a calendar view of tasks (day / week / month) filtered to the Marketing department |
| Shared calendar §9 | `core/calendar`: one events store, day / week / month, `departmentIds`, participants, reminders, `link`, Gregorian / Hijri. The SAL §9 «يحتاج مشاركة قسم التسويق» notice already reaches Marketing's manager and members | preparation fields on the event (§4.2), event-kind list, attachments, linked tasks, a «التقويم المشترك» view for the three departments |
| KPIs §4, §13 | `core/kpi`: definition registry + `kpiStatus`, `kpiPace`, `achievementBp`, `elapsedShare`, period helpers (achieved / below / exceeded, pace vs elapsed days) | Marketing registers its definitions; metric definitions, targets and actuals are Marketing collections because the manager adds metrics at runtime (§4, §12.2, §15.9) |
| Reports §5, export §12.2 | `core/export`: field-picker resources, permission-filtered fields, preview, Excel, printable HTML | nine `marketing.report.*` resources |
| Documents §7.1 | `core/files` (presigned, access through the owner record), `core/documents` (typed, versions as new rows with uploader and time, expiry alerts) | owner type `marketing_project`; contract documents use expiry alerts |
| Notifications §15.2 | `core/notifications` center, groups, hygiene test pattern (`sal14-notifications.test.ts`) | Marketing types + a hygiene test |
| Approvals, logs §8.2, §10.2 | `core/workflow`: states with categories, transitions by relation, SLA in business days, `persist` hook, stage log, append-only delay reasons | workflow definitions `marketing_plan`, `marketing_content`, `marketing_expense`, `marketing_procurement` |
| Leads to Sales §4, §5 | `modules/crm` `leads` (`LED-…`, CS §6.8 states, 24-hour rule, assignment, conversion). Today only the CS department may refer (`canReferLeads`) | Q7: Marketing refers too, with the campaign on the lead |
| Roles §14 | implied roles by department (`DEPARTMENT_MANAGER_IMPLIED_ROLES`, `DEPARTMENT_MEMBER_IMPLIED_ROLES`), editable grants, field rules | `marketing_manager`, `marketing_staff` |
| Finance / Procurement stages | Sales' thin-stage pattern: `holder`, `holdersInvolved`, `/incoming` queue, conditional update in one transaction, `finance_needs_info` | the same pattern on expenses and procurement tickets |
| Audit, drafts, comments, tags, numbering, business days, API document | all in core | used as they are |

---

## 3. Data model

Owner in brackets. Every collection has `createdAt / updatedAt`, soft delete where the spec allows deleting at all, audit on every write. History collections are append-only (golden rule 3).

### 3.1 `modules/marketing` [marketing]
- **`mktProjects`** (`MKP`): `nameAr`, `logoAttachmentId`, `strategy` (text: «الاستراتيجية التسويقية» and goals), `segments[]` (§2.2 list), `platforms[]` (from the platforms list; several per project), `state` («مخطط / قيد التنفيذ / متوقف / مكتمل / ملغي»), `ownerUserId` («المسؤول عن المشروع»), `memberUserIds[]`, `startDate`, `endDate`, `plannedBudgetHalalas?` (Q9), `tags[]`. Profile file, operating plan, official documents, performance reports and exhibition / conference reports (§6.2) are `core/documents` rows on the project, typed (`profile`, `operating_plan`, `official`, `performance_report`, `event_report`, `financial`), so each keeps versions, uploader and time (§7.1 «تسجيل تاريخ رفع وتعديل كل مستند واسم الموظف»). `mktProjectEvents` (append-only): created, edited, state changed, member added / removed.
- **`mktPlatformAccounts`**: `projectId`, `platform`, `handle`, `profileUrl`, `responsibleUserId`, `credentialLocation` (where the login is kept, free text, e.g. the name of the password manager vault — **never the password**, Q1), `twoFactorHolderUserId?`, `recoveryOwner?`, `lastRotatedAt?`, `connection {state: none|connected|expired, provider?, connectedAt?}` (OAuth, M4; tokens encrypted with the `field` key, never returned by the API).
- **`mktContracts`**: `projectId`, `kind` («مؤثر / مشهور / جهة متعاونة» — list), `counterpartyName`, `partyId?` (FIN §8 party when the counterparty is an organization or a paid supplier), `startDate`, `endDate`, `documentId` (signed file through `core/documents`, expiry alert), `notes`. Several per project. No amount field typed by Marketing unless Q9 says otherwise.
- **`mktCampaigns`** (`CMP`): `projectId` (**required** — Q5), `nameAr`, `kind` («رقمية / ميدانية / توعوية», §2.3; list), `segments[]`, `platforms[]`, `ownerUserId`, `startDate`, `endDate`, `state` (planned / running / ended / cancelled — labels in Q10), `plannedBudgetHalalas?`, `reportDueAt` (end + 7 days, §2.6), `reportDocumentId?`, `reportSubmittedAt?`, tracking in M3: `trackingLinks[] {label, baseUrl, utmSource, utmMedium, utmCampaign, utmContent?, url}` and `promoCodes[] {code (unique across campaigns), note}` (§2.4, MKT-01).
- **`mktPlans`** (`MPL`): `kind: annual | content_month | operating`, `year`, `month?`, `projectId?` (an operating plan may belong to the department or to one project), `title`, `documentId?` (the uploaded plan file), `items[]`, workflow state (draft → «بانتظار اعتماد الإدارة العليا» → approved / returned with a reason), `approvedByUserId`, `approvedAt`, `version` (a change after approval is a new version; the approved one stays readable).
  - annual / operating item: `title`, `month` or `dueDate`, `projectId?`, `campaignId?`, `ownerUserId?`, `status: planned | done | missed`, `doneAt?`. Adherence = items done ÷ items due to date (Q8).
  - content-calendar item: `date`, `platform`, `contentType` («منشور / صورة / فيديو / ريلز» + list), `projectId`, `campaignId?`, `title`, `ownerUserId`, `contentItemId?`.
- **`mktContentItems`** (M1 as counted records, approval flow and library in M3): `projectId`, `campaignId?`, `platform`, `contentType`, `title`, `attachmentIds[]`, `state` (draft → «بانتظار الاعتماد» → approved / rejected with a reason → published), `approvedByUserId`, `publishedAt`, `publishedUrl?`, `planItemId?`, M4: `scheduledAt`, `publishResult`. Published items are the **computed** source of «عدد المنشورات / الصور / الفيديوهات / الريلز» per platform (§4 technical note).
- **`mktMetricDefinitions`**: `code`, `nameAr`, `unit: count | percent | sar`, `direction`, `kind: builtin | custom`, `computeKey?`, `formula? {numerator, denominator}` (for rates such as «معدل التفاعل»), `additionKind?` (the «نوع الإضافة» of §12.1), `active`. Seeded with the eighteen §12.1 fields and the ten §4 KPIs; the manager adds more (§12.2, §15.9).
- **`mktAnalysisForms`** (one per project, versioned): `projectId`, `metricCodes[]`, `byUserId`, `at`.
- **`mktTargets`** (**append-only versions**, same shape as `salesTargets`): `metricCode`, `period` (YYYY-MM), `scope: department | project | campaign`, `scopeId?`, `platform?`, `value`, `version`, `previousValue`, `reason`, `byUserId`, `at`, `withdrawn`.
- **`mktActuals`** (**append-only entries**): `metricCode`, `period`, `projectId`, `campaignId?`, `platform?`, `value`, `source: manual | imported | computed`, `sourceDetail` (file name, adapter), `asOf`, `byUserId`, `at`, `supersedesId?`, `note`. A correction is a new entry; the report reads the latest per key **per source** and never adds a manual number to an imported one (§12.2 note). «أبرز المناطق» and «الملاحظات» are text observations in `mktAnalysisNotes` (project, campaign?, period, platform?, topRegions[], notes).
- **`mktExpenses`** (M2; number per Q4): §8.1 fields — `projectId` / `campaignId` (one required), `requestType` (list), `purpose`, `amountHalalas`, `attachmentIds[]` (quotes), `requesterUserId`, `requestedAt`, workflow state, `holder`, `finance {decision, decidedByUserId, decidedAt, notes, rejectionReason, paymentProofAttachmentId, paidAt}`. `mktExpenseEvents` append-only (§8.2.5).
- **`mktProcurementTickets`** (M2; number per Q4): §10.1 fields — `projectId` or `eventId` («اسم المشروع أو المناسبة»), `requestType`, `description`, `quantity`, `specifications`, `neededBy`, `attachmentIds[]`, `requesterUserId`, `notes`, workflow state, `holder`, `procurement {quoteAttachmentIds[], supplierPartyId?, notes}`, `finance {…}`, `receipt {confirmedByUserId, confirmedAt, note}`. Events append-only.
- M3 additions: `mktAttributionActuals` are plain `mktActuals` with metric codes `downloads`, `signups`, `orders`, `first_orders`, `new_customers` keyed by campaign / tracking link / promo code; `mktAssets` (MKT-03: brand guide and approved material library, versions kept, PDF / image / video).

### 3.2 Core and other-module changes (shared files — listed again per slice in §9)
- `core/calendar` event: `eventKind?` («نوع المناسبة», list), `responsibleDepartmentId?` («القسم المسؤول»), `prepRequirements?`, `prepStartAt?`, `prepStatus?` (list — Q10), `attachmentIds[]`. «الأقسام المشاركة» = the existing `departmentIds`, «الموظفون المسؤولون» = the existing `participantIds`, «إرفاق المهام» = tasks with `source.type = 'calendar_event'`. A reminder before `prepStartAt` in addition to the existing start reminders.
- `packages/shared`: roles and resources, notification types, settings group «التسويق», number prefixes, the Finance-stage label map (Q3), zod schemas `schemas/marketing*.ts`.
- `modules/crm` (M3, owned by the Sales worktree): `leads` gain `sourceDepartment`, `campaignId?`, `projectId?`; `canReferLeads` accepts Marketing (Q7).
- App wiring: `app.ts` mount, `subscribers.ts`, `seed.ts`, `core/rbac/defaults.ts`, `router.tsx`, navigation, `locales/ar/common.json`, the two department smoke tests (Marketing row added in M1).

---

## 4. Workflows (core engine, editable in `/admin/workflows`)

### 4.1 Plan approval — `marketing_plan` [MKT §2.1, §14]
draft → `awaiting_executive` «بانتظار اعتماد الإدارة العليا» → `approved` «معتمدة» / `returned` «معادة للتعديل» (reason required) → resubmit. Submit: `marketing_manager`. Decide: `executive`, never the author. An approved plan is read-only; a change opens a new version that goes through approval again.

### 4.2 Content approval — `marketing_content` [MKT §2.7] (M3)
draft → `awaiting_approval` → `approved` / `rejected` (reason) → `published` (date, link). Approver per Q11.

### 4.3 Expense — `marketing_expense` [MKT §8.2] (M2)
| Code | Marketing label (§8.2 verbatim) | Holder | Finance canonical (FIN §5) |
|---|---|---|---|
| `new` | جديد | Marketing (requester / manager) | مسودة |
| `at_finance` | بانتظار اعتماد المالية | Finance | مرسل للمالية · تحت المراجعة · بانتظار الاعتماد |
| `finance_needs_info` | يحتاج استكمال بيانات (PRC §4 label, as Sales — DECISIONS §20 change 4) | Marketing | يحتاج استكمال |
| `approved` | معتمد | Finance | معتمد |
| `rejected` | مرفوض (reason required) | — | مرفوض |
| `paying` | قيد الصرف | Finance | بانتظار السداد |
| `paid` | تم الصرف (proof attached) | — | مدفوع · مغلق |
| `cancelled` | ملغي (only before approval; reason) | — | — |

Staff create «جديد»; submission to Finance per Q6. Finance decision: `finance_manager`, never the requester or the submitter (FIN §12); `finance_staff` review and may return for completion (DECISIONS §20 Q3, Q12). Notifications: to Finance on submit (§8.2.2), to the requester and the Marketing manager on every decision and payment (§8.2.4).

### 4.4 Procurement ticket — `marketing_procurement` [MKT §10.2] (M2)
`new` «جديد» → `under_review` «قيد المراجعة» (Procurement reviews, attaches quotes) → `at_finance` «بانتظار اعتماد المالية» → `approved` «معتمد» (Procurement notified, §10.2.4) → `executing` «قيد التنفيذ» → `processing` «قيد المعالجة» → `delivered` «تم التسليم» (requester notified, §10.2.7) → Marketing confirms receipt (`receipt`, closes the ticket). `rejected` «مرفوض» (reason) from review or Finance; `cancelled` «ملغي» by Marketing before approval. Marketing may view state and notes and confirm receipt; quotes and the financial decision have no write path for Marketing roles (§10.2 «صلاحيات قسم التسويق»), tested with 403.
The spec lists «قيد التنفيذ» and «قيد المعالجة» as two states but the route text (§10.2.5) names only «قيد المعالجة» — Q12.

### 4.5 Hand-off events (outbox)
`marketing.plan.submitted`, `marketing.plan.decided`, `marketing.expense.sent_to_finance`, `marketing.expense.finance_decided`, `marketing.expense.paid`, `marketing.procurement.created`, `marketing.procurement.sent_to_finance`, `marketing.procurement.finance_decided`, `marketing.procurement.delivered`, `marketing.procurement.received`, `marketing.campaign.ended`, `marketing.campaign.report_overdue`, `marketing.lead.referred` (through `crm.lead.referred`), `calendar.shared_event.created`. Unhandled events are parked and replayed when FIN / PRC subscribe (DECISIONS §14.B).

---

## 5. Permissions [MKT §14, §7.1, §15.8]

System roles `marketing_staff` «موظف التسويق» and `marketing_manager` «مدير التسويق», implied by membership / management of the department whose code is `marketing` (same mechanism as Sales; grants editable by the admin, DECISIONS §20 changes 1–3).

| Resource | marketing_staff | marketing_manager | executive | Finance | Procurement | Sales / «التنمية» | system_admin |
|---|---|---|---|---|---|---|---|
| `marketing.projects` | view (Q13), edit assigned | view / create / edit / delete department | view | — | — | — | — |
| `marketing.accounts` (platform accounts) | view on assigned projects | edit | — | — | — | — | connection settings only |
| `marketing.contracts`, project documents | view / upload on assigned projects | all in department | view | — | — | — | — |
| `marketing.campaigns`, `marketing.content` | create / edit own and assigned | department; approve content | view | — | — | — | — |
| `marketing.plans` | view | create / edit / submit | view, **approve** | — | — | — | — |
| `marketing.analysis` (forms, targets, actuals) | view; record actuals on assigned projects | design forms, add metrics, set targets | view | — | — | — | — |
| `marketing.kpi`, `marketing.dashboard`, `marketing.reports` | view (own / assigned figures) | department, export | view all, export | — | — | — | — |
| `marketing.expenses` | create, view own | view department, submit, cancel | view | stage actions on records in its queue | — | — | — |
| `marketing.procurement` | create (Q6), view own, confirm receipt | department | view | approve / reject / return | review, quotes, execution states | — | — |
| `calendar` shared view | view / create | view / create / edit | view | — | — | view shared events (create per Q14) | — |
| `crm.leads` (M3) | create + view own referrals | view department referrals | view | — | — | Sales: as today | — |
| `tasks` | as core (self-assign) | assign in department | — | — | — | — | — |

Enforced in the service whatever the grants say: Marketing never writes a financial decision, a payment state, a supplier quote or a revenue figure (§6.7, §10.2, golden rule 5); nobody approves their own plan, content or request; «التقنية» manages permissions, integrations and support (§14) through the existing admin screens and holds no approval right. Records outside the caller's scope answer 404.

Sensitive fields (default deny, field rules): `mktPlatformAccounts.credentialLocation`, `twoFactorHolderUserId`, connection tokens (never served at all); contract files; expense amounts for non-members. Views and downloads of contracts and account records are audited as sensitive (§15.11).

---

## 6. Screens [MKT §17 — eleven outputs] and menu

Menu group **التسويق** for Marketing roles; «الطلبات الواردة من التسويق» under Finance and Procurement (the existing `/incoming` screen, one more source); «التقويم المشترك» for Marketing, Sales and «التنمية»; executive: «اعتماد الخطط التسويقية» and read-only KPIs. All screens RTL, checked at 375 px and desktop.

| # | §17 output | Screen(s) and route | Slice |
|---|---|---|---|
| 1 | صفحة رئيسية لقسم التسويق | `/marketing` — my projects, my tasks due, upcoming shared events and preparation deadlines, campaign reports due, plan status, quick actions | M1 |
| 2 | صفحة لإدارة المشاريع والحملات | `/marketing/projects` («الدخول إلى مشروع قائم» / «إنشاء مشروع جديد», §7), `/marketing/projects/:id` tabs: البيانات، المنصات والحسابات، الحملات، الخطة التشغيلية، المستندات والعقود، المهام، المصروفات (M2)، طلبات المشتريات (M2)، التقارير والتحليل، السجل; `/marketing/campaigns`, `/marketing/campaigns/:id`; `/marketing/plans` (annual plan, content calendar month grid, operating plan, approval banner) | M1 |
| 3 | صفحة لإدارة المصروفات | `/marketing/expenses` with the «طلب مصروف جديد» box, list filtered by project / campaign / type / state, request page with its log; monthly report vs budget | M2 |
| 4 | صفحة لطلبات المشتريات والتجهيزات | `/marketing/procurement` — «رفع تذكرة إلى قسم المشتريات», list, ticket page (state, notes, read-only quotes, «تأكيد الاستلام») | M2 |
| 5 | تقويم مشترك مع المبيعات والتنمية | `/calendar?view=shared` — day / week / month, event dialog with the §9 inputs, preparation status chip, linked tasks | M1 |
| 6 | تقويم خاص بمهام قسم التسويق | `/marketing/tasks` — calendar (day / week / month) + the existing board, §11 colours, link to project / campaign / event | M1 |
| 7 | صفحة للتقارير والتحليل | project tab «التقارير والتحليل» (form designer, monthly targets, actuals entry per platform and campaign with source badge, month comparison, export) and `/marketing/reports` (the nine §5 reports on the export builder, filters project / campaign / platform / period / content type, Excel + printable HTML) | M1 (campaign-result reports M3) |
| 8 | لوحة مؤشرات أداء تفاعلية | `/marketing/dashboard` (§13 cards: target, actual, %, remaining, status, pace; every card drills down to the project, campaign or report), `/marketing/kpi` (definitions and targets with version history) | M1; spend, CAC and budget cards M2; downloads / orders / conversion cards M3 |
| 9 | نظام إشعارات واعتمادات | notification types in the center (group «التسويق»); approval queues for the executive (plans), Finance and Procurement | M1–M3 as each flow lands |
| 10 | صلاحيات مستخدمين وسجل عمليات | roles and field rules (existing admin screens); «السجل» tab on project, plan, expense and ticket; audit | M1 |
| 11 | إمكانية تطوير وربط أدوات التحليل التسويقي مستقبلاً | adapter interfaces (§8) + import of actuals from a file with the source recorded | M3 seams, M4 first adapters |

---

## 7. Cross-cutting designs

### 7.1 KPI definitions [MKT §4] (targets are entered by the manager as versions; the two numbers the spec gives are seeded)
| Code | Formula | Target | Source of the figures |
|---|---|---|---|
| `mkt.cac` «تكلفة اكتساب العميل» | campaign cost ÷ new customers from them | from the budget | cost = expenses in «تم الصرف» (Finance stage data, M2); customers = actuals / attribution (M3) |
| `mkt.downloads` «التحميلات الجديدة» | new downloads from the stores | annual plan | manual / imported (Q2) |
| `mkt.download_to_first_order` | first-order users ÷ eligible downloads × 100 | **30% فأعلى** | manual / imported (Q2) |
| `mkt.engagement_rate` «معدل التفاعل» | interactions ÷ views × 100 | **3% فأعلى** | analysis actuals (likes + comments + shares + saves ÷ views) |
| `mkt.b2b_leads` | leads transferred to Sales | annual plan | computed from `crm.leads` referred by Marketing (M3) |
| `mkt.posts`, `mkt.photos`, `mkt.videos`, `mkt.reels` | published count in the period, **per platform** | content plan | computed from published content items; manual entry allowed with its source |
| `mkt.content_adherence` | published ÷ planned × 100 | set by the manager | content calendar items vs published |
| `mkt.operating_plan_adherence` (§6.6, §13) | per Q8 | set by the manager | operating plan items |

Status «محقق / أقل من المستهدف / متجاوز للمستهدف» and pace against the elapsed days come from `core/kpi`. The §13 example (target 20, done 15 on the 20th → 75%, remaining 5, «قيد التنفيذ») is a test: while the period is open and the target is not yet met the card says «قيد التنفيذ»; the three final statuses apply once the period closes or the target is reached.

### 7.2 Jobs
Frequent: shared-event and preparation-start reminders, task reminders (existing). Daily: campaign ended → report task for the campaign owner and `reportDueAt`; report overdue after 7 days → owner and manager once (§2.6); contract expiry (core documents); plan-item overdue marks; KPI snapshot is not stored (computed on read, as Sales).

### 7.3 Notifications (§15.2 «للطلبات والاعتمادات والمواعيد والمهام»)
`marketing.plan.awaiting_approval`, `marketing.plan.decided`, `marketing.project.assigned`, `marketing.campaign.report_due`, `marketing.campaign.report_overdue`, `marketing.content.awaiting_approval`, `marketing.content.decided`, `marketing.expense.to_finance`, `marketing.expense.decided`, `marketing.expense.paid`, `marketing.procurement.created`, `marketing.procurement.to_finance`, `marketing.procurement.approved`, `marketing.procurement.state_changed`, `marketing.procurement.delivered`, `calendar.shared_event.created`, `calendar.shared_event.prep_due`, plus the existing task and meeting types and `sales.marketing_notice`. A hygiene test asserts each is registered, titled in Arabic and emitted.

### 7.4 Export resources
`marketing.report.annual_plan`, `.content_calendar`, `.campaign_monthly`, `.platform`, `.expenses_budget`, `.campaign_results` (downloads, new customers, orders), `.content_by_type_platform`, `.target_vs_actual`, `.leads_to_sales` — the nine reports of §5, plus `marketing.projects` and the per-project analysis export (§12.2). Each row passes the caller's own view permission; exports are audited.

---

## 8. External integrations and adapter seams (manual entry works first)

| Need | Spec | Adapter | Manual path until connected | Blocked by |
|---|---|---|---|---|
| App downloads, sign-ups, orders per campaign | MKT-01, §4, §13 | `AppAttributionSource { fetch(period) }` | UTM link builder and promo-code registry here; numbers entered by hand or imported from a store / attribution export, tagged `imported` | Q2 |
| Targeted notifications by segment | MKT-02 | `AudienceMessenger` | none — needs the app | Q2 |
| Referral program | MKT-05 | lives in the app; ERP reads referral counts | none | Q2 |
| Social platform metrics | §12 note, §15.10 | `SocialMetricsSource` per platform (official APIs, OAuth) | manual actuals per platform | M4; platform developer accounts |
| Scheduling and publishing | MKT-06 | `SocialPublisher` | content calendar + «تم النشر» with the link | M4 |
| Finance budgets, payments, revenue per project | §6.7, §8 | Finance module | thin Finance stage; revenue card «لا توجد بيانات من المالية بعد» | Finance phases 1–2 |
| Social inbox and replies with CS | §2.5 | CS unified inbox (CS §6.4) | outside this module | CS module |

---

## 9. Slices (MKT §16 order)

Each slice ends with commits citing `[MKT §x.y]`, API tests for every validation, transition and role (allowed and forbidden), seed data for every state, `docs/MARKETING_COVERAGE.md` rows, a demo script in `docs/MARKETING.md`, the list of shared files touched and why, a green CI run, then a stop for approval.

| Slice | §16 phase | Builds | Key tests | Shared files touched |
|---|---|---|---|---|
| **M1** | المشاريع، الخطط التشغيلية، المهام، التقويم المشترك، التقارير، مؤشرات الأداء | roles; projects with documents, contracts, platform accounts (Q1), members, states and log; campaigns (data, 7-day report rule); plans (annual, content calendar, operating) with executive approval and adherence; content items as counted records; analysis builder (metric definitions, form per project, targets as versions, actuals with source); KPI definitions, dashboard with drill-downs, the §5 reports that need no M2 / M3 data; shared calendar fields and view; Marketing task calendar; landing page | staff cannot open a project they are not on (per Q13); a password field does not exist on the API; plan author cannot approve; target edit makes a version; manual and imported actuals never merge; the §13 example; shared event visible to the three departments only; card value = list total | `core/calendar` (fields, shared view), `packages/shared` (roles, resources, notifications, settings, prefixes, schemas), `core/rbac/defaults.ts`, `app.ts`, `seed.ts`, router, navigation, locale, the two smoke tests |
| **M2** | المصروفات، طلبات المشتريات، مسارات الموافقة والإشعارات | expenses and procurement tickets with their workflows, thin Finance and Procurement queues, events, notifications, monthly expense report vs budget, spend / CAC / budget cards | every transition with its stage log; Finance approver ≠ requester; Marketing gets 403 on quotes and decisions; rejection needs a reason; same number end to end; receipt confirmation only by Marketing | the `/incoming` queue screen, Finance / Procurement role grants, the Finance-stage label map (Q3) |
| **M3** | تتبع الحملات والتحميلات والعملاء المحتملين وتحليل المحتوى | tracking links and promo codes; attribution actuals (manual / import); leads to Sales with the campaign (Q7); content approval flow; brand guide and asset library (MKT-03); content-type analysis; the remaining §5 reports and §13 cards | promo code unique; imported file recorded as source; lead referred by Marketing reaches the Sales managers and counts in the KPI; unapproved content cannot be marked published | `modules/crm` (lead source fields, who may refer) |
| **M4** | جدولة المحتوى والربط الآلي بمنصات التواصل وبرنامج الإحالة | scheduling on the content calendar, first `SocialPublisher` / `SocialMetricsSource` adapters with OAuth connections, referral figures and targeted notifications if the app decision allows (Q2) | tokens never leave the server; a failed publish is retried and reported; imported metrics tagged with adapter and time | `serverless.yml` (publish job), secrets |

---

## 10. Questions for the owner — options and my recommendation

| # | Question | Options | Recommendation (used if you say "go with the recommendations") | Blocks |
|---|---|---|---|---|
| 1 | **Social account passwords** (§7.1 «اسم المستخدم وكلمة المرور أو ربط الحسابات بطريقة آمنة», §15.11) | (a) never store them: the ERP keeps the account, its handle, who is responsible, **where** the login is kept and who holds the second factor; direct linking by OAuth in M4. (b) an encrypted vault in the ERP with an audited "reveal" | **(a)**, as you lean. The spec allows it («أو ربط الحسابات»), a reveal button is a standing leak risk, and a public repository plus a web ERP is the wrong home for shared passwords. If you have a password manager, name it and the field `credentialLocation` points to it | M1 account screen |
| 2 | **Customer app** — MKT-01, MKT-02, MKT-05 and three KPIs depend on it. Does it exist, who operates it, and which tool measures installs (store consoles, Firebase, AppsFlyer, Adjust)? | (a) build the ERP side now: UTM links, promo codes, numbers entered by hand or imported from a file, adapter seam; MKT-02 and MKT-05 wait. (b) hold all of M3 tracking until the app decision. (c) design an app-events API now | **(a)**. Nothing is invented and the manager gets the reports from month one; MKT-02 and MKT-05 are marked ⏸ in the coverage table until you decide the app question (also open for CS §6.2) | M3 scope, M4 referral |
| 3 | **Finance-stage state labels** (FIN §5 vs PRC §4 vs MKT §8, open decision) | (a) each department sees the labels of its own spec, mapped in one shared table onto the FIN §5 codes; Finance sees FIN §5 labels. (b) FIN §5 labels everywhere. (c) every module keeps separate states | **(a)** with the table in §4.3: Marketing sees «جديد / بانتظار اعتماد المالية / معتمد / مرفوض / قيد الصرف / تم الصرف / ملغي», plus «يحتاج استكمال بيانات» which MKT §8 lacks but FIN §5 and Sales already use. This is what CLAUDE.md states for Finance and what Sales shipped; it settles the open decision for every module | M2 |
| 4 | **Ownership and numbering of the expense and the procurement ticket.** DECISIONS §8 says a request to Finance or Procurement is one record with one number (FIN §3 / PRC §2); those modules do not exist yet | (a) Marketing-owned records with thin stages (the Sales method), numbered with the reserved prefixes `FRQ` and `PRQ` so the number never changes when FIN / PRC arrive. (b) the same but with Marketing prefixes. (c) start minimal `finance/requests` and `procurement/requests` now | **(a)**. No Finance or Procurement branch is in progress, golden rule 6 says Finance attaches its data to the original record, and (c) would have this branch write two other departments' folders | M2 model |
| 5 | **Campaigns and projects**: must every campaign belong to a project? | (a) always one project. (b) campaigns may stand alone | **(a)** — the closing note makes the project the core unit; department-wide work goes in a standing project the manager creates | M1 |
| 6 | **Who sends a request to Finance / Procurement?** MKT §8.2 and §10 say «موظف التسويق» adds it; FIN §3 and EP §9.1 say only department managers raise financial and purchase requests | (a) staff create it «جديد», the Marketing manager reviews and sends it. (b) staff send directly. (c) managers only create | **(a)** — satisfies both specs and matches §14 («متابعة المصروفات» for the manager) | M2 |
| 7 | **Leads to Sales** (§4 KPI, §5 report, §14). Today only Customer Service may refer; CS §6.8 routes every channel through CS | (a) Marketing refers straight to Sales on the same `leads` record, with the campaign on it. (b) Marketing → CS → Sales | **(a)** — the KPI is «المحولين إلى قسم المبيعات»; it is one field and one rule in `crm`, and CS still sees every lead when its module arrives | M3 (touches the Sales folder `modules/crm`) |
| 8 | **Operating plan adherence** (§6.5–6.6, §13): the spec asks to upload the plan and to follow «نسبة الالتزام» | (a) the file plus plan items (activity, month or date, owner, done / missed); adherence = done ÷ due to date. (b) the file plus a percentage typed by the manager each month | **(a)** — a typed percentage cannot be drilled into and nobody can check it | M1 |
| 9 | **Budgets** (§8 «الميزانية المعتمدة», §13, MKT-04). Golden rule 5: figures come from Finance, and Finance budgets arrive in phase 4 | (a) the manager enters a **planned** budget per project / campaign inside the plan the executive approves, labelled «ميزانية مخططة»; replaced by Finance's approved budget when it exists. (b) no budget figure until Finance | **(a)** — it is a plan figure approved by the executive, not an accounting figure, and without it the §8 report has nothing to compare. Spent amounts still come only from the Finance stage | M1 field, M2 report |
| 10 | **Lists the spec names without values**: «نوع المناسبة», expense «نوع الطلب», ticket «نوع الطلب», «حالة التجهيز», platforms («وغيرها»), campaign states | settings lists in group «التسويق», editable by the manager | Seed only what a spec gives: platforms Instagram / X / TikTok / Snapchat; campaign kinds رقمية / ميدانية / توعوية; ticket types from PRC §2 (أجهزة / أدوات / مواد تشغيلية / خدمات / صيانة / أخرى). **Provisional, flagged until you confirm:** preparation status لم يبدأ / قيد التجهيز / جاهز; campaign states مخططة / قيد التنفيذ / منتهية / ملغاة; event kinds معرض / مؤتمر / فعالية بيئية / حملة مشتركة / مناسبة (from the §9 purpose line). Expense types start empty | nothing |
| 11 | **Who approves material before publishing** (§2.7), and who approves the manager's own material? | (a) the Marketing manager; the manager's own items publish without a second approver (as news, DECISIONS §10). (b) the manager, and the executive for the manager's own | **(a)** | M3 |
| 12 | **«قيد التنفيذ» and «قيد المعالجة»** in §10.2: two states in the list, one in the route | (a) keep both: «قيد التنفيذ» = Procurement started after approval, «قيد المعالجة» = ordered from the supplier, awaiting delivery. (b) one state «قيد المعالجة» | **(a)** — the list is the spec's own; both stay editable in the workflow | M2 |
| 13 | **Project visibility** (§6.1 «عرض جميع المشاريع» vs §14 «المشاريع المسندة إليه», §7.1 «حسب المستخدم») | (a) every Marketing member sees the list and the basic card of all projects; documents, contracts, accounts and expenses open only for the owner, members and the manager. (b) staff see only their projects. (c) everything open to the department | **(a)** | M1 |
| 14 | **«التنمية» in the shared calendar** (§9, §14) | (a) the department «التنمية المستدامة والشراكات» (code `sustainability`), the one DECISIONS §3 seeds as «التنمية». (b) another unit (business development). (c) a setting naming the sharing departments | **(a)**, implemented as **(c)**: setting `marketing.sharedCalendarDepartments` = marketing, sales, sustainability. Members of the three may add an event or reminder (§9 «إمكانية إضافة مناسبة أو تذكير»); only the responsible department edits preparation | M1 |
| 15 | **Campaign report «خلال 7 أيام»** (§2.6) | calendar or business days; who is told | 7 **calendar** days (setting `marketing.campaignReportDays`); a task for the campaign owner at the end date; owner and manager told once when it passes | nothing |
| 16 | **Who approves plans** («الإدارة العليا», §2.1) | (a) any holder of the `executive` role. (b) a named person | **(a)**, never the author | M1 |
| 17 | **Revenue per project** (§6.7) | (a) read-only card from Finance; empty until Finance phase 2 offers a project dimension. (b) leave it out for now | **(a)** — no input ever exists on the Marketing side | nothing |
| 18 | **Brand guide and asset library** (MKT-03) is in no §16 phase | (a) M3 with content approval. (b) M1 | **(a)** | nothing |

---

## 11. Things I will do differently from the prompt, or that need your eye
1. **File names:** `docs/WORKTREES.md` lists Marketing's documents as `docs/MKT*.md`; the prompt names `docs/MARKETING_PLAN.md` and `docs/MARKETING_COVERAGE.md` (matching `SALES_*` and `HR_*`). I used the prompt's names; the WORKTREES row should be corrected in the first shared-files commit of M1.
2. **«Thin Finance and Procurement stages» are M2, not M1.** M1 touches neither department.
3. **Content items appear in M1** as plain counted records, because four KPIs and the content-plan adherence of the first phase need something to count; their approval flow stays in M3.
4. **M1 changes shared code** (calendar fields, roles, navigation, locale, seed, smoke tests). Each file will be listed with its reason in the slice report, as WORKTREES rule 3 asks.
5. **The task statuses and colours of §11 already exist in core** (built from MKT §11 in phase 1), so §11 is mostly a calendar view and three link types, not a new task system.

---

## 12. Acceptance
`docs/MARKETING_COVERAGE.md` carries one row per bullet of MKT §1–§17 (Arabic verbatim → implementation → test → status). Rows that wait name what they wait for (the app, Finance budgets, the CS inbox, platform APIs). Nothing is dropped silently, and nothing is deployed (DECISIONS §1).

---

## 13. Slice checklists (owner instruction 2026-11-30: M2 → M3 → M4 without stopping; open questions take the §10 recommendation, recorded in DECISIONS §25 as «مؤقت حتى اعتماد المالك»; M2–M4 are not merged until the owner walks all three)

### 13.1 M2 — expenses, procurement tickets, thin Finance and Procurement stages (branch `marketing-m2`)
- [x] **Expense request [MKT §8.1]:** number `FRQ-YYYY-#####` (Q4a), project or campaign (one required), type from the list `marketing.expenseTypes`, purpose, amount, attachments and quotes, requester, date, state.
- [x] **Expense cycle [MKT §8.2]:** workflow `marketing_expense` (plan §4.3): staff create «جديد»; the Marketing manager sends it (Q6); Finance staff may ask for completion; the Finance manager approves or rejects with a reason, never his own request (FIN §12); «قيد الصرف» then «تم الصرف» with the payment proof; cancel only before approval, with a reason. Every step in the request log and the stage log.
- [x] **Labels (Q3a):** Marketing sees the §8.2 labels; the Finance queue shows the FIN §5 label of the same state.
- [x] **Procurement ticket [MKT §10.1]:** number `PRQ-YYYY-#####`, project or shared event, type from `marketing.procurementTypes`, description, quantity and specifications, need date, attachments, requester, notes.
- [x] **Ticket route [MKT §10.2]:** workflow `marketing_procurement` (plan §4.4): Marketing manager sends → Procurement reviews and adds quotes → Finance approves the recommended quote or rejects / returns → Procurement «قيد التنفيذ» → «قيد المعالجة» → «تم التسليم» → Marketing confirms receipt. Both «قيد التنفيذ» and «قيد المعالجة» kept (Q12a).
- [x] **Marketing's limits [MKT §10.2 صلاحيات]:** Marketing reads state, notes and quotes, confirms receipt; no write path to quotes or to the financial decision (403).
- [x] **Thin stages:** Finance and Procurement work on the same Marketing record with the same number (golden rule 6); their queues «الوارد من التسويق» open for members of those departments; no Finance or Procurement module is created.
- [x] **Notifications [MKT §8.2.2, §10.2.4, §10.2.7, §15.2]:** manager on a new request; Finance / Procurement when it reaches them; requester and manager on every decision, payment and delivery; Procurement on the financial approval.
- [x] **Outbox events** of plan §4.5 for expenses and tickets (parked until FIN / PRC subscribe).
- [x] **Budget [Q9a, golden rule 5]:** planned budget stays the manager's figure; «المصروف الفعلي» is only what Finance marked «تم الصرف»; approved-but-unpaid and approved ticket quotes are shown as «ملتزم به».
- [x] **Monthly expense report [MKT §8.2 التقارير, §5]:** filter by project, campaign, type and state; actual vs planned budget per project; export resource `marketing.report.expenses_budget`.
- [x] **KPIs and dashboard [MKT §4, §13, MKT-04]:** «المصروفات التسويقية» = paid in the month; CAC = paid ÷ «عدد العملاء من الترويج» of the same scope (attribution arrives in M3).
- [x] **Screens [MKT §17.3–4]:** `/marketing/expenses`, `/marketing/expenses/:id`, `/marketing/procurement`, `/marketing/procurement/:id`, the two incoming queues, tabs «المصروفات» and «طلبات المشتريات» in the project file, menu entries.
- [x] **Tests:** every transition and its log; Finance approver ≠ requester; Marketing 403 on quotes and decisions; rejection needs a reason; same number end to end; receipt only by Marketing; visibility per Q13; report totals = list totals.
- [x] Seed samples, smoke-test rows, coverage rows, `docs/MARKETING.md` walk, DECISIONS notes.

### 13.2 M3 — campaign tracking, leads to Sales, content approval and analysis, brand guide and asset library (branch `marketing-m3`, from `marketing-m2`)
- [x] **Tracking link or promo code per campaign [MKT §2.4, MKT-01]:** UTM link builder (source, medium, campaign, content → the full link) and promo-code registry (unique code) on the campaign; several per campaign; deactivate, never delete once it has results.
- [x] **Results per link / code [MKT §2.4 «التحميلات والتسجيلات والطلبات»]:** downloads, sign-ups, orders, first orders per month, typed or imported from a store / attribution export; append-only; source and time kept; imported and typed never summed (imported wins). The campaign's figure is the sum of its links (source «محسوب من النظام») unless an imported campaign figure exists.
- [x] **Adapter seam (Q2a) [MKT §15.10]:** `AppAttributionSource` interface and registry with nothing connected; the screen says the figures are typed or imported. MKT-02, MKT-05 and targeted push are not built.
- [x] **Leads to Sales (Q7a) [MKT §4, §5, §14]:** Marketing refers a lead straight to Sales on the shared `leads` record, with the campaign on it; Sales managers are told (existing rule); Marketing follows state and outcome; KPI «العملاء المحتملون من الشركات» counts them; card drill-down = the list.
- [x] **Content approval before publishing (Q11a) [MKT §2.7]:** draft → «بانتظار الاعتماد» → «معتمد» / «مرفوض» (reason) → «منشور»; approval confirms brand compliance; only approved content is marked published; the manager's own material needs no second approver.
- [x] **Brand guide and asset library (Q18a) [MKT-03]:** library of approved material (brand guide, logos, templates, photos, videos, documents) with versions; staff upload «بانتظار الاعتماد», the manager approves; only approved items are offered for use.
- [x] **Video files [MKT §15.6]:** MP4 / MOV / WebM accepted for Marketing material with a size limit in settings (provisional default).
- [x] **Content analysis [MKT §16 «تحليل المحتوى»]:** per content type and platform: planned, in approval, approved, rejected, published, share, average approval time.
- [x] **Reports [MKT §5]:** «تقرير التحميلات والعملاء الجدد والطلبات الناتجة عن الحملات» and «تقرير العملاء المحتملين المحولين إلى قسم المبيعات» on the export builder (nine of nine).
- [x] **Dashboard [MKT §13]:** downloads, orders, conversion and leads cards fed by the above; every card opens its records.
- [x] Notifications, seed samples, smoke rows, coverage rows, demo walk, DECISIONS notes; tests: promo code unique; imported file recorded as source; a Marketing lead reaches the Sales managers and counts in the KPI; unapproved content cannot be marked published; asset approval; video limit.

### 13.3 M4 — content scheduling, connection to social platforms, referral seam (branch `marketing-m4`, from `marketing-m3`)
- [x] **Scheduling [MKT-06, §16]:** approved material gets a publish date and time on the content calendar; scheduled items are listed with their time; a schedule can be changed or cancelled before it runs.
- [x] **Publish job:** every five minutes (the existing «frequent» cadence): a scheduled item on a connected account is published through the platform adapter and marked «منشور» with its link; with no connection the author and the manager are told once that it is time to publish by hand.
- [x] **Failure handling:** a failed automatic publish is retried with a growing delay up to the limit in settings, then reported once to the author and the manager and left «معتمد» with the error shown.
- [x] **Connections without passwords [MKT §7.1 «أو ربط الحسابات بطريقة آمنة», §15.11; Q1]:** the Marketing manager links a platform account by OAuth through an adapter; tokens are encrypted at rest in their own collection and never returned by any endpoint; disconnect deletes them; every connect / disconnect is audited.
- [x] **Adapter framework [MKT §15.10]:** `SocialAdapter` (authorize, exchange, publish, fetch metrics) and a registry; the screen lists the providers and whether each is configured. **No real platform adapter is shipped** — each needs the cooperative's developer account and app review; a sandbox adapter (non-production only) exercises the whole path.
- [x] **Metrics from platforms [MKT §12.2 ملاحظة]:** a connected account's figures are written as «مستورد» with the adapter and the time as source, by a daily job or on demand; never mixed with typed figures.
- [x] **Referral and targeted notifications (MKT-05, MKT-02):** seams only (owner instruction); a typed / imported metric «الإحالات» so figures from the app team can be recorded.
- [x] Notifications, settings, seed, smoke rows, coverage, demo walk, DECISIONS notes; tests: tokens never leave the server; a failed publish is retried and reported; imported metrics tagged with adapter and time; only approved material is scheduled; staff cannot connect an account.

