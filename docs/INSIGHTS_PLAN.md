# Insights — six features taken from the individuals' app admin panel — plan, permissions, slices and open questions

Written 2026-12-17 on `infra-insights-plan`, in the temporary platform worktree `erp-1-infra-insights`. The worktree was made from `origin/main` at `0885b04` the way `infra-bd` was (`docs/BD_PLAN.md` §22). Sources:
- the owner's prompt of 2026-12-17 (§0);
- `CLAUDE.md`, `docs/WORKTREES.md`;
- `docs/DECISIONS.md` §1, §4, §18, §27, §28, §33–§38, §40, §41, §43;
- the chapters of `docs/SPECS.md` the features touch: HR §3.4, EP §9.5, §15, SAL §11.1, §16, §19, CS §6.6, §6.10, OPS §3, §5, §7, FIN §13, MKT §12.2, LEG §1.8, GOV §1, §2, BD §5;
- the code on `main` at `0885b04`, and `AppShell.tsx` as `hr-ep1` rewrites it (`aabf57c`, `6ba6449`).

The app's admin panel was not opened, and no code or data was copied from it. The owner's description in §0 is the only source for the features.

**Status: approved by the owner on 2026-12-17: DECISIONS §45, with the rulings in §7. I1 built on 2026-12-19 on `infra-search-cloud`, I2 on `infra-search-2`, I3 on `infra-kpi-compare` and I4 on `infra-kpi-compare-2` (DECISIONS §45 "I1 built", "I2 built", "I3 built", "I4 built"); `DIS`, `TGT`, `WGT`, `PMT`, `FLX`, IT's file and «الوارد من خدمة العملاء» stay out of the search, each with its reason.** Nothing is built on this branch: no product code, setting, sample data or merge. The first slice (the search) starts once `hr-ep1` has merged into `main`, because EP1 rewrites `AppShell.tsx` and the search box lives in its header (§9). EP1 is on `main` since `5371d53`.

**The owner's rulings of 2026-12-17, in short:**
- Q1–Q9: (a), with the Google key of Q5 created by IT, not by the team (§9 "Actions on the owner or IT").
- The weekly summary is written by fixed rules from the same figures, with no AI, and nothing leaves the system (Q11 (d)). It sits behind an interface so an AI provider can be added later without rebuilding; no provider code is written now (Q10). Q12 and Q13 wait with the AI. Q14 is (a).
- Q15–Q30: the recommendations.

Conventions: labels in «…» are the owner's or the spec's words and go into the `ar` locale unchanged. Each piece is marked against the code on `main`:
- **exists**: built, and reused as it is;
- **change**: built; its behaviour or its data changes;
- **new**: not built yet.

Nothing here invents a limit, a list or a value. Every value the owner gives ships **empty**, and nothing is flagged, alerted or sent while it is empty.

Eight rules run through the whole plan:
1. **The server is the source of truth.** Every list, count, map point, search result and summary is filtered in the API with the same scope rules as the screen it belongs to. The UI only hides what the API already refuses.
2. **«مو موجود» and «ما عندك صلاحية» are one answer.** The search returns the same status and the same body whether a number does not exist or the caller may not open it. It never returns an id, a label or a count for a record the caller cannot read. A record type with no registered access check is not searchable at all: it fails closed, and the core fallback "scope `all` on the calling resource" is never used (§3.1).
3. **Asia/Riyadh everywhere.** Every day, week, month, hour and weekday is a Riyadh one (UTC+03:00, no daylight saving):
   - Mongo aggregations pass `timezone: 'Asia/Riyadh'`;
   - JavaScript bucketing uses the core helpers (`core/dates/businessDays.ts`, `core/kpi/service.ts`);
   - every slice has a boundary test: 00:30 Riyadh on the 1st is 21:30 UTC on the previous day, and must count in the new month, the new day and hour 00.

   The app's admin panel computes its reports in UTC. That mistake is not repeated here (§5 C14).
4. **One record per real thing.** Nothing is copied to make an insight. The insights read the owning modules through their own read functions (`reads.ts` or a service export, as `governance/gov-reads.test.ts` enforces). The new data is:
   - a `stateEnteredAt` field on the records that lack one, written by the owning module;
   - if the owner chooses Q2 (b), an append-only collection of daily numbers;
   - the weekly summaries, if the owner turns them on.
5. **History stays append-only.** No event log, stage log or audit row is changed. A backfill reads the logs and never writes to them.
6. **No tracking of people.** A location is taken only at attendance check-in and check-out [HR §3.4] and when a visit is started or finished [OPS §7], as today. The map shows where the work is, never where a person is or was (§3.4).
7. **Phones first** [golden rule 9]. Every new screen is designed at 375 px, inside EP1's bottom bar.
8. **What leaves the system is the owner's decision.** The Google map receives the coordinates on the screen. The weekly summary is written inside the system by fixed rules, and nothing is sent to any AI provider (Q11 (d), §3.6). Adding one later is a new decision of the owner.

## 0. The owner's request (source, verbatim)

> ست مزايا أخذناها من لوحة إدارة تطبيق الأفراد، نضيفها لنظامنا.
> 1. بحث موحد بالرقم في الشريط العلوي: تكتب أي رقم مستند (CSR- وFRQ- وPRQ- وHRQ- وTKT-...) ويفتح السجل مباشرة لو عندك صلاحية عليه.
> 2. مقارنة بالفترة السابقة على بطاقات المؤشرات (سهم ونسبة التغيّر)، مع «آخر تحديث» وزر تحديث.
> 3. خريطة الأوقات (أيام الأسبوع × ساعات اليوم بتوقيت الرياض) لطلبات التشغيل ومحادثات خدمة العملاء.
> 4. خريطة العمليات اليوم في التشغيل: زيارات اليوم وتسليم الحاويات واستلامها على خرائط Google (مقررة في DECISIONS §36). بدون أي تتبع مباشر للموظفين، لأن قاعدة HR §3.4 إن الموقع ينأخذ بس عند الحضور والانصراف وعند تسجيل الزيارة.
> 5. قائمة الطلبات الواقفة: أي سجل ما تغيّرت حالته من X أيام عمل، مع اسم المسؤول عنه، في لوحة كل قسم، وتتجمع عند الحوكمة. X قيمة المالك وتبقى فاضية، ولا ينعلّم شي وهي فاضية.
> 6. ملخص أسبوعي بالذكاء الاصطناعي للمدير والإدارة التنفيذية: هذا قرار مفتوح (المزوّد، التكلفة، خروج بيانات الجمعية، حماية البيانات الشخصية). خطّطه بمنفذ adapter مطفي افتراضياً، ولا تقرر بدالي.
>
> الصلاحيات من الخادم: البحث ما يرجّع سجل ما يحق للمستخدم يقراه، ولا يلمّح له. «مو موجود» و«ما عندك صلاحية» يرجعون نفس الرد.
>
> المقارنة: نفس طول الفترة السابقة. اتجاه اللون يجي من تعريف المؤشر (higher/lower is better). وما يطلع سهم لو القيمة السابقة صفر أو فاضية.
>
> كل الأوقات بتوقيت Asia/Riyadh. لوحة التطبيق تحسب تقاريرها بـ UTC، وهذا خطأ لا نكرره.

## 1. Reading of the request

- **«رقم مستند»** means a number the numbering system issues, `PREFIX-YYYY-#####` (`packages/shared/src/numbering.ts`, `core/numbering/service.ts`). Container QR numbers, IT asset numbers, vehicle plates and phone numbers are not document numbers. They are out of scope unless the owner adds them (Q15).
- **«يفتح السجل مباشرة»**: when exactly one record the caller may read carries the number, its page opens. One number can be carried by several records: the source record plus the files other departments keep over it (§4.2). When the caller may read more than one of them, a short list asks which one to open (Q18).
- **«الفترة السابقة»** has the same length as the current one. A month in progress needs a rule (Q1), and cards that count «الآن» have no past value (Q2).
- **«خريطة الأوقات»** counts when each item **arrived**: a request at Operations, a conversation at Customer Service (Q23).
- **«خريطة العمليات اليوم»**: in this code, deliveries and pickups of containers are visits of type `deliver`, `receive` or `collect` (`ops/model.ts:105`; finishing a `deliver` visit delivers its reserved containers, `visits.service.ts:553`). So the map is today's visits, coloured by type and state.
- **«الطلبات الواقفة»**: a record in a state that is not final, whose state has not changed for X business days (Fri–Sat and the `holidays` collection skipped). An edit that leaves the state as it was does not reset the clock. This is a different measure from «متأخر», which is measured against a due date or a target time (§5 C5).
- **«المدير والإدارة التنفيذية»**: the department manager reads their own department's summary. The `executive` role reads every department's, except Legal's (DECISIONS §33 answer d). The system admin reads no summary (Q14).
- **«بالذكاء الاصطناعي»**: ruled out for now (Q11 (d)). The summary is written by fixed rules from the same figures, behind an interface that an AI writer can implement later (§3.6).

## 2. Today's map — what exists, by feature

| Feature | Exists today (file) | Missing |
|---|---|---|
| 1 Search by number | Numbers from one atomic counter per prefix and year (`core/numbering/service.ts`). Record resolvers registered by 20+ record types (`core/records/resolvers.ts` `registerRecordResolver`). `resolveRecord()` already answers `null` for a missing record and for a forbidden one alike (go-live review E5). A record-access registry (`core/access/registry.ts`). One place that knows each record's web path (`apps/web/src/lib/links.ts`). `normalizeArabic` and `arabicSearchRegex` (`packages/shared/src/arabic.ts`). | A number index across modules (a lookup by number, not by id). Resolvers, access checks and web paths for about twenty types (§4). Number normalization: Arabic-Indic digits, bidi marks, dash variants, padding. A header box (the header has only the calendar toggle and the bell, `AppShell.tsx` on `hr-ep1` line 116). A rate limit and an audit action for searches. |
| 2 Previous period, «آخر تحديث», refresh | KPI helpers in Riyadh time: `riyadhPeriod`, `periodBounds`, `kpiValue`, `kpiStatus`, `kpiPace` (`core/kpi/service.ts`). `direction` on the registered KPI definitions (`core/kpi/registry.ts`) and on the target store (`core/targets/model.ts:31`). BD's `previousPeriods` (`bd/dashboard.ts:134`) and Marketing's `shiftPeriod` (`analysis.service.ts:642`) shift periods for trends. | No card shows a previous value, an arrow or a % change. No dashboard response carries a computed-at time. No dashboard has a refresh button. Automatic refresh (`refetchInterval: 120_000`) is set only on the IT, Procurement and Ops dashboards, and the app's defaults do not refetch on window focus (`apps/web/src/main.tsx:31`). Plain count cards carry no `direction` on any dashboard except Marketing's. Sustainability's KPI list has no direction field (`packages/shared/src/schemas/sustainability.ts:346`); `higher` is forced where the KPIs are registered and scored (`sustainability/index.ts:53`, `impact.service.ts:290`). Several cards are «الآن» snapshots with no history (Q2). |
| 3 Time heatmap | `OpsJob.referredAt`, required and indexed (`ops/model.ts:18`; meaning per source in `sales/opsPort.ts:67`, `sustainability/opsPort.ts:48`, `cs/opsPort.ts:39`). `CsConversation.receivedAt`, required and indexed (`cs/model.ts:39`). | No per-hour or per-weekday report anywhere. No `$hour`, `$dayOfWeek` or `$dateToParts` in the code; the only Mongo date expressions are Finance's two `$dateToString`, both with `timezone: 'Asia/Riyadh'` (`finance/reports.ts:151,173`). |
| 4 Today's operations map | `OpsVisit` with `type`, `state`, `scheduledStart` (indexed with `state`), `assigneeUserIds` and `site` {region, city, address, locationUrl, lat, lng} (`ops/model.ts:97-147`). `mapsLink()` builds a Google Maps search link (`pages/ops/_data.ts:80`). «مهامي اليوم» `myDay()` (`visits.service.ts:185`). DECISIONS §36 chose Google Maps Platform behind an adapter. | No map rendering, maps adapter, maps setting or key. Sources send no coordinates: Sales and CS send `locationUrl: ''`, and Sustainability sends a typed URL. Coordinates exist only when Operations typed them or pressed «استخدام موقعي» (`jobs.service.ts:272`). The visit copies the job's site once at creation (`visits.service.ts:305`). |
| 5 Stuck requests | The workflow engine sets `stateEnteredAt` on every move and writes an append-only `StageLog` (`core/workflow/engine.ts:127-140`, `model.ts:21`). Business-day helpers `addBusinessDays` and `businessDaysBetween` (`core/dates/businessDays.ts:41,52`). Owner values stored as `null`, with the "empty never alerts" pattern (`bd/alerts.ts:58`, `ops/visits.service.ts:637`, `finance/cases.service.ts:490`). Governance reads other modules through their `reads.ts` (`governance/ports.ts`), and its hub hides Legal and personal columns (`hub.service.ts:16-38`). | No "no state change for X days" measure anywhere. `stateEnteredAt` is missing on opportunities, quotes, leads, Ops visits, Finance statements and invoices, Marketing projects, partnerships, Legal requests, Governance tasks and notes (§3.5 table). There are no `reads.ts` files for Sales, CRM, Legal or Governance. |
| 6 Weekly summary (fixed rules now, AI later) | Adapter seams with a disabled default: the mailbox (`core/email/service.ts`), CS channels (`cs/channels.ts`), Marketing social (`marketing/adapters.ts`) and PDF (`core/templates/pdf.ts`). A daily job cadence at 06:00 Riyadh (`core/jobs/registry.ts`; `serverless.yml` cron 03:00 UTC). | Everything: the writer interface, the fixed-rules writer, the facts pack, the job, the store, the page and the notification. |

## 3. Feature by feature

Each feature lists: what exists and what is new; where it is built; permissions; audit; performance and indexes; Arabic normalization; phones; tests.

### 3.1 Search by number in the top bar — new

**Where it is built.** Shared code, on the platform branches `infra-search` (I1) and `infra-search-2` (I2):
- **core** `apps/api/src/core/records/`: a number-lookup registry beside the resolvers, and the route `GET /api/v1/records/by-number?n=`;
- **shared** `packages/shared/src/numbering.ts`: which record types may carry each prefix, and `normalizeDocNumber`;
- **web**: the header box in `AppShell.tsx`, a chooser page `/search`, and the new paths in `lib/links.ts`;
- **each module**: its lookups and any missing access check, registered in its own `index.ts` and implemented in its own folder. The module stays the only one that reads its collection.

**How it works.**
1. **Normalize** (`normalizeDocNumber`, a pure shared function). It:
   - trims;
   - strips bidi and invisible marks (U+200E, U+200F, U+061C, U+202A–U+202E, U+2066–U+2069, tatweel);
   - turns Arabic-Indic and Persian digits into ASCII;
   - turns the dash variants (‐ ‑ – — − ـ) and spaces between parts into `-`;
   - upper-cases the letters;
   - pads the sequence to five digits.

   `csr-2026-12`, `CSR ٢٠٢٦ ١٢` and a number copied out of an RTL sentence all become `CSR-2026-00012`. A prefix typed with the Arabic keyboard layout (`ؤسق` for `CSR`) is mapped back key by key (Q16). `normalizeArabic` is not changed: it serves names.
2. **Choose the candidates.** The prefix selects only the lookups registered for it (§4.1). A number with no year (`CSR-12`) searches every year with an anchored pattern on the indexed `number` field (Q17). Text that is not a number answers «اكتب رقم المستند مع بادئته، مثل CSR-2026-00012» before any lookup.
3. **Look up, then check access.** For each candidate, the owning module's lookup returns the records that carry the number (§4.2), and `canAccessRecord(req, type, id)` keeps only those the caller may read.
4. **Answer.** The response is always `200 { results: [...] }`. Each result is `{ type, id, sub?, label, departmentCode }`, with the label in the owning module's words (the record's title, never a sensitive field). An empty list means "not found **or** not allowed", and the screen says «لا توجد نتيجة لهذا الرقم» in both cases.
   - One result: the web opens `recordLink(type, id)`.
   - Several: `/search?n=` lists them, the caller's own department first (Q18).

**Permissions (enforced in the API).**
- Any signed-in staff user may call the route. The external realm `/api/portal/*` has no such route.
- A result appears only when the owning module's access check passes. That check is the same one that guards the record's files and comments today, so the search shows nothing the record page would refuse.
- Specific cases:
  - **Legal** (`LEG-`): only Legal's circle (`legal/access.ts:127`). The executive and the system admin never see it (DECISIONS §33 d, §38.2).
  - **HR** (`EMP-`, `HRQ-`, `PAY-`, …): the HR checks, including the employee themself and the direct manager. Opening the file keeps the field rules of DECISIONS §41.2.
  - **CS** (`CNV-`): `canReadConversation`, the CS §6.6 share policy.
  - **Sales**: a rep finds their own customers' records only [SAL §15].
- A type with no registered check is **not searchable** (fail closed). A guard test lists every issued prefix with its lookups, so a new prefix cannot slip in unchecked.

**Audit.** Every search writes one entry: a new action «بحث» (`search`), resource `records.number`, with the normalized number and the number of results in `meta`, never a record's content. Opening the record is audited by its module as today: sensitive views are already logged (golden rule 4). The audit screen gets the Arabic label (DECISIONS §41.5). The searches let an enumeration attempt show up in the log.

**Rate limit.** 60 searches a minute per user (`express-rate-limit`, as the login limiter in `core/auth/routes.ts:29`), answered with «محاولات كثيرة، حاول بعد قليل» (Q19).

**Performance and indexes.** `number` is unique or indexed in every model file that holds one (a scan of the forty model files, including `OpsJob.number` and `PrcCase.number`, which carry the source's number). I1 confirms each lookup with `explain`. A search touches only the collections registered for its prefix: one to four. Each lookup is an exact match, or an anchored pattern on the index when the year is missing. Target: under 300 ms on the seed. The lookups of a prefix all run, found or not, so the work does not depend on what the caller may see.

**Phones.** On a phone the header shows a search icon that opens a full-width field over the page. EP1's bottom bar stays. The field has `dir="ltr"`, `autoCapitalize="characters"` and `inputMode="text"`, because numbers are left-to-right inside the RTL page. The chooser is one column.

**Tests.**
- One row per prefix: found and allowed, found and forbidden, and missing. The forbidden and missing bodies must be deep-equal, with the same status.
- The normalization cases: digits, marks, dashes, case, padding, a missing year, the Arabic layout.
- A number carried by a Sales request, its Ops file and its Finance case, searched as a Sales rep, an Ops user, a Finance user and an unrelated employee.
- `LEG-` as the executive and as the admin: empty.
- The rate limit, and the audit entry.
- The guard: every prefix issued by `nextNumber` has a lookup, or is on the "not searchable" list with a reason.
- Web: the box, the chooser, the empty answer, at 375 px.

### 3.2 Previous period on KPI cards, «آخر تحديث» and refresh — new

**Where it is built.**
- **core** `apps/api/src/core/kpi/compare.ts`:
  - `previousWindow(from, to)` by the rule of Q1, in Riyadh days;
  - `compare(current, previous, direction, unit)`, which returns `{ previous, changePct | changePoints, trend: 'up' | 'down' | 'flat', tone: 'good' | 'bad' | 'neutral' } | null`;
  - one month shift for BD, Marketing and payroll to reuse, replacing their three local copies only when a slice touches them.
- **shared**: the `KpiComparison` type and a `computedAt` field on dashboard responses.
- **web**: `shared/ui/KpiDelta.tsx` (the arrow and the change) and `shared/ui/DashboardFreshness.tsx` («آخر تحديث» and the «تحديث» button). The module card components in the agent report (§2) render `KpiDelta` under the value; their look does not change.
- **each module's dashboard service**: it reads the previous window with the **same function and the same scope** as the current one, so a rep's previous month is their own too. Slices I3 and I4.

**Which cards get an arrow.** Only **period cards**: counts of things that happened in the period, sums, averages and rates over it.

Cards that count «الآن» have no past value to compare: open, pending, late, unpaid, containers available, vehicles busy. They get no arrow and a small «لقطة حالية» instead (Q2 (a)). No daily snapshots are stored. Dashboards with no period at all have only such cards: Procurement's dashboard, the HR manager dashboard and Legal's summary. Procurement's KPI page has a period and gets arrows.

**The rules the owner gave.**
- **Same length** (Q1 (a)). The same calendar period before, cut at the same number of days:
  - 1–17 December against 1–17 November;
  - a full month against the full month before;
  - a free range of N days against the N days just before it;
  - when the previous month is shorter than the elapsed days, all of it.

  The card's tooltip shows both ranges.
- **Colour from the definition.**
  - Up on a `higher` KPI, or down on a `lower` one: «جيد», green.
  - The reverse: «سيئ», red.
  - A card with no declared direction gets a grey arrow (Q20).
  - The direction comes from `core/kpi/registry.ts`, the target store, or the module's KPI list; it is never inferred.
  - Sustainability's KPIs get an explicit `direction: 'higher'` on each definition [SUS §3: tons diverted, CO₂e avoided, partnerships, grants, beneficiaries]. That replaces the places that force it (`sustainability/index.ts:53`, `impact.service.ts:290`); behaviour is unchanged.
- **No arrow when the previous value is 0 or empty**, nor when the current value is `no_data`. The card then shows «لا توجد قيمة سابقة للمقارنة».
- **Rates** (unit `percent` or `bp`) show the change in points («+٣ نقاط»), not a percentage of a percentage. Counts, money, kilograms and days show the percentage change, with one decimal (Q20).

**«آخر تحديث».** Each dashboard response gets `computedAt`, the server time when the numbers were read, shown in Riyadh time in the user's calendar (Gregorian or Hijri).

Cards fed by manual or imported numbers (Marketing's per-platform numbers [MKT §12.2] and Sustainability's imported ones) already carry their source and timestamp. Those cards show the source's time («آخر إدخال»), because that is when the number last changed (Q21).

**Refresh.** The button refetches the dashboard's queries, sends `Cache-Control: no-store`, and turns into a spinner while fetching. The 120-second automatic refresh stays where it is (IT, Procurement, Ops), and none is added elsewhere (Q22).

**Permissions.** Unchanged: the dashboard's own permission and scope. The previous window goes through the same filter as the current one. Financial figures outside Finance are still read from Finance's functions (golden rule 5).

**Audit.** Dashboards are reads of aggregates, not audited today, and none is added.

**Performance.** A dashboard runs its queries twice (current and previous), in parallel. Each slice runs `explain` on the seed for every date filter it doubles. Any collection scan gets an index, listed in the slice report.

**Arabic.** Customer Service, Governance and Business Development write Arabic-Indic digits, and their deltas follow the page's digits. The open question of one digit system (DECISIONS §41.4) is not settled here.

**Phones.** The arrow and the change sit under the value, on one line, inside the existing two-column grid at 375 px. «آخر تحديث» and the button stay in the page header.

**Tests.**
- `previousWindow` cases:
  - a month in progress;
  - full months of 28, 29, 30 and 31 days, with 2028 as the leap year;
  - the first of January;
  - a free range;
  - the 00:30-Riyadh-on-the-1st item.
- Direction × trend → tone, all four combinations, plus no direction.
- Previous value 0, `null` and `no_data`: no arrow.
- Points for rates.
- One API test per dashboard: the previous window uses the caller's scope (a rep and a manager).
- Web: `KpiDelta` labels and colours, «لقطة حالية».

### 3.3 Time heatmap (weekday × hour, Riyadh) — new

**Where it is built.**
- **core** `apps/api/src/core/insights/heatmap.ts`:
  - a pipeline stage that buckets a date field with `$dateToParts: { date, timezone: 'Asia/Riyadh' }`;
  - a pure fold into a 7 × 24 grid, weeks starting Sunday;
  - the shared schema of the grid.
- **web**: `shared/ui/WeekHourHeatmap.tsx`.
- **Operations**: `ops/reads.ts` `arrivalHeatmap(from, to, scope)` over `OpsJob.referredAt`, behind `GET /ops/dashboard/heatmap`; a card on `/ops/dashboard`.
- **Customer Service**: `cs` `arrivalHeatmap` over `CsConversation.receivedAt`, behind `GET /cs/dashboard/heatmap`, with a channel filter (`whatsapp`, `call`, `email`, `social`, `app`, `website`); a card on the CS dashboard.

Slice I5.

**What is counted** (Q23).
- Operations counts when the request **reached** Operations (`referredAt`):
  - for Sales, the first hand-off;
  - for Sustainability, the record's creation;
  - for CS, the transfer time.

  `OpsJob.createdAt` is not used: it is when the background sync copied the record.
- Customer Service counts `receivedAt`. A channel sets it to the message time; an agent may type a past time.
- Counts, not averages.
- Fri and Sat are shown, because requests and messages arrive on weekends too.
- The default range is the last four full weeks (Sunday to Saturday, Riyadh), with a from–to filter.

**Display.** One sequential colour scale. Each cell's count is in its tooltip and in an accessible table, and empty cells are shown as empty, not as zero colour. The busiest three cells are named under the grid («أكثر الأوقات ازدحامًا: الأحد ٩–١٠ …»).

**Permissions.** The dashboard's own permission and scope: Ops readers of the dashboard, and the CS manager. A CS agent sees the heatmap of the conversations the agent may read, by `reach` (`cs/conversations.service.ts:58`). No personal data: counts only.

**Audit.** None (aggregates, as the dashboards).

**Performance.** `$match` on the indexed date field (`referredAt`; `receivedAt`, which has its own index), then `$group` into at most 168 buckets.

**Phones.** At 375 px the grid turns: 24 rows (hours) × 7 columns (days), with no sideways scroll.

**Tests.**
- An item at 00:30 Riyadh on a Sunday counts in Sunday, hour 00, not in Saturday, hour 21.
- An item at 23:59 Riyadh on a Saturday counts in Saturday.
- The weekday order starts on Sunday.
- The scope: an agent's grid against the manager's.
- The channel filter.
- The fake clock (`src/test/setup.ts`).

### 3.4 Today's operations map — new, Operations' own screen

**Where it is built.**
- **Platform slice I6 `infra-maps`** (shared):
  - **web** `apps/web/src/shared/maps/`: the adapter. `GoogleMapsAdapter` loads the Maps JavaScript API only on a page that shows a map, never app-wide. `DisabledMapsAdapter` renders the list without tiles.
  - **API** `GET /api/v1/maps/config`: the stage's browser key and an `enabled` flag. The key lives in SSM, never in the repository: the repository is public.
  - **shared** `coordsFromMapsUrl`: reads `lat,lng` from a Google Maps link that carries them (`?q=`, `@lat,lng`, `/place/…/@`), locally, without calling Google. Short links (`maps.app.goo.gl`) are not resolved.
  - **hosting**: the Google domains are added to the Report-Only content security policy (DECISIONS §41.7).
- **Operations slice I7 `ops-map`**, in the Operations worktree:
  - `GET /ops/map/today` in `modules/ops/map.service.ts`;
  - the page «خريطة العمليات اليوم» `/ops/map` in `pages/ops/`;
  - a menu item in the Operations group.

**What is shown.**
- **Which visits:** today's visits (`scheduledStart` within the Riyadh day). Earlier visits still open are added and marked «متأخرة», as «مهامي اليوم» (`myDay()`) does (Q25).
- **Markers:** colour by type («جمع», «معاينة», «استلام», «تسليم») and outline by state (مجدولة / تم تأكيدها / قيد التنفيذ / تمت / لم تتم / مؤجلة / ملغاة).
- **Each point** opens a card with: the visit number, the customer or entity label, the planned time, the state, the assignee's name, the container count to deliver or receive, «فتح الزيارة», and «فتح في خرائط Google». The last is a direction link, opened in the phone's own app, with no API cost.
- **The location of a point** is the visit's planned `site`: coordinates when stored, or read from its `locationUrl` by `coordsFromMapsUrl`.
- **Visits without coordinates** — most of today's from Sales and CS — are listed under the map as «بدون موقع على الخريطة», with the address text and the existing «استخدام موقعي» / manual entry on the job (Q4).
- **No geocoding** of addresses (Q4 (a)), because it would send the customers' addresses to Google.
- **Correction:** the job's corrected site is read when the visit's own site has no coordinates. Today the visit copies the job's site only once, when it is created.

**What is never shown** [HR §3.4 note «عدم تتبع مواقعهم خارج عملية التسجيل»; OPS §7]:
- any attendance location;
- any "last seen" of a person;
- any path;
- the positions captured on a visit's start and finish (`startLocation`, `finishLocation`, `ops/model.ts:121,123`) (Q3 (a)).

The response is a dedicated DTO with no person-location field. The page never calls the browser's geolocation API: it only offers the existing button on the job.

**Permissions** (from the API's existing visit scope, `visits.service.ts:89`):
- the Operations manager and Operations staff see every visit of the day;
- field staff see only the visits assigned to them or their team [OPS §7];
- other departments see no map, because they follow status only [OPS §7] (Q24).

**Audit.** A visit card shows an individual customer's address, which is personal data. Each load of the map writes one view entry (resource `ops.map`, the day, the number of points), not one per marker [golden rule 4].

**Performance.** `{ state, scheduledStart }` is already indexed (`ops/model.ts:145`). One query for the day, one for the carried-over open visits, and a lookup of the jobs for missing coordinates. The page refreshes every 120 s like the Ops dashboard. The map script is loaded once per visit to the page.

**Phones.** The map at 60 % of the screen height with the list below it, or the list first for field staff. «فتح في خرائط Google» on every row. Without network the page shows the last list it loaded; offline support stays open (DECISIONS §36).

**Prerequisite — an action on the owner or IT, never on the team** (Q5 (a)). IT creates a browser key in the cooperative's own Google Cloud account:
- for **staging only**;
- restricted to the system's staging domain (HTTP referrer) and to the Maps JavaScript API;
- stored in SSM by IT.

The team creates no key and no Google account. The page works without the key: the adapter stays disabled, and the page shows the list and the «فتح في خرائط Google» links, with nothing sent to Google (§9 "Actions on the owner or IT").

**Tests.**
- Field staff see only their visits; another department is refused.
- The DTO's keys never include `startLocation`, `finishLocation` or any attendance field (a snapshot of the keys).
- The Riyadh day boundary at 00:30.
- `coordsFromMapsUrl` cases.
- A guard test fails if `watchPosition` appears anywhere in `apps/web/src`, or if `getCurrentPosition` appears outside the three existing button handlers (`me/AttendancePage.tsx`, `ops/VisitsPages.tsx`, `ops/JobPage.tsx`).
- Web: the disabled adapter renders the list.

### 3.5 Stuck requests («الطلبات الواقفة») — new

**Definition.** A record is stuck when all of these hold:
- its state is not final (category `open` or `waiting`; Q7 for the waiting states);
- `stateEnteredAt` is earlier than now minus X business days, computed once per request with `addBusinessDays` backwards over Fri–Sat and the `holidays` collection;
- it is not deleted.

**X** is the setting `insights.stale.businessDays`: `null`, `provisional: true`, «مؤقت حتى اعتماد المالك»: one value for every department (Q6 (a)). While it is `null` nothing is stuck, nothing is counted, and the card is hidden for everyone. A settings editor sees on the settings page that it is empty (Q28).

**Where it is built.**
- **core** `apps/api/src/core/insights/stale.ts`:
  - `registerStaleSource({ recordType, labelAr, departmentCodes, finalStates, find(cutoff, req) })`;
  - the route `GET /api/v1/insights/stale?department=` with a count and a page of 50.
- **each module**: it registers its sources through its own service. `find` applies the module's existing list-visibility helper (`tickets/service.ts:272`, `hr/requests.service.ts:508`, `sales/requests.service.ts:136`, `cs/conversations.service.ts:58`, `procurement/requests.service.ts:109`, `finance/requests.service.ts:83`, `marketing/requests.service.ts:108`, `sustainability/requests.service.ts:73`, `legal/service.ts:259`, …). A rep sees their own, and a manager their department.
- **web**: `shared/ui/StaleCard.tsx` on each department's dashboard, and the drill-down `/insights/stale?department=`.
- **Governance**: `GET /governance/stale`, which reads every source through new `reads.ts` exports, and a card and page in Governance's group. Read-only, Legal excluded (§5 C3).

Slice I8.

**The records and their fields** (agent survey, checked on the engine and the models):

| Record | State | «Entered at» today | Responsible person shown | Work in I8 |
|---|---|---|---|---|
| Ticket, IT ticket | `state` | `stateEnteredAt` (engine) | `assigneeId`, else the department queue | register |
| HR request | `state` | `stateEnteredAt` | `pendingWith`: the direct manager by name; HR or Finance as «غير مسند — الموارد البشرية» | register |
| Sales request (CSR…ARO) | `state` | `stateEnteredAt` | the holder department's assignee when there is one, else `ownerUserId` | register |
| Opportunity | `stage` | **none** (`OpportunityEvent`) | `ownerUserId` | add `stageEnteredAt`, backfill from events |
| Quote | `state` | **none** (`QuoteEvent`) | `ownerUserId` | add, backfill |
| CRM lead | `state` | **none** (`LeadEvent`) | `assigneeUserId` | add, backfill |
| CS conversation, transfer | `state` | `stateEnteredAt` | `assigneeUserId` / `followUpUserId` | register |
| Ops visit | `state` | **none** (`OpsVisitEvent`) | `assigneeUserIds` | add, backfill |
| Ops job, Procurement case, Finance case | the source's state | — | — | **not a row**: they are views of their source; the source is the one row (Q8) |
| Procurement request | `state` | `stateEnteredAt` | `PrcCase.buyerUserId`, else «غير مسند — المشتريات» | register |
| Purchase order | `supplyState` | `stateAt` | the buyer | register |
| Finance request (FRQ) | `state` | `stateEnteredAt` | `FinCase.reviewerUserId`, else «غير مسند — المالية» | register |
| Finance statement | `state` | **none** (`sentAt`) | `uploaderUserId` | add, backfill from `sentAt` |
| Invoice | `status` | **none** | `salesOwnerUserId` | add; backfill from the invoice's history where it records the status, else `null` |
| Marketing expense, ticket | `state` | `stateEnteredAt` | the holder's assignee, else `requesterUserId` | register |
| Marketing project | `state` | **none** | `ownerUserId` | add; no event log → `null` until the next change |
| Sustainability initiative, destruction | `state` | `stateEnteredAt` | `ops.assigneeUserId` at Operations, else `requesterUserId` | register |
| Partnership | `state` | **none** | `ownerUserId` | add; `null` until the next change |
| Agreement | `state` | `stateEnteredAt` | the partnership's owner | register |
| IT project | `state` | `stateAt` | `managerUserId` | register |
| Legal request | `state` | **none** (`LegalEvent`) | `reviewerUserId` | add, backfill; Legal's own dashboard only (§5 C3) |
| Governance task | `stage` | **none** | `assignees[].userId` | add, backfill from `assignedAt` / `startedAt` |
| Governance note | `state` | **none** | `actions[].responsibleUserId` | add; `null` until the next change |
| BD project, registers | `state` | `stateAt` | `responsibleUserId` / `ownerUserId`; `createdBy` for improvements, growth and documents | register |

The new field is written by the owning module on every state change from the build on. The backfill **reads** the record's own event log and writes only the new field. When no log tells the time, it stays `null`, and a `null` is never stuck (Q26): unsure means unflagged. `updatedAt` is never used, because it moves on any edit.

**Where a record shows** (Q8): on the dashboard of the department that holds it now, and in its owning department's list marked «عند التشغيل» (or the holder's name). Governance counts it once, under the holder. The engine's `holder` field and the Ops, Procurement and Finance files say who holds it.

**Responsible person.** Shown by name. When the state waits on a queue rather than a person, the list shows «غير مسند — <القسم>» (Q27).

**Governance.** One card «الطلبات الواقفة في الإدارات» with the count per department, and a page with the list:
- number;
- type;
- state;
- business days since the last change;
- responsible person;
- department.

Read-only: no action can be taken from it. No customer or entity names appear. Legal is left out, as in the hub (`hub.service.ts`; DECISIONS §34). Business Development is not given the list, because the owner named Governance only.

**No notifications.** The owner asked for a list. No notification type is added (Q28).

**Permissions.**
- Each department sees its own stuck records with its existing list scope.
- Governance sees every department's but Legal's.
- The executive reads Governance's page if Governance's hub already admits the executive; nothing new is granted.
- The system admin sees none.

**Audit.** The setting change is audited by the settings core. The list holds names of employees and record numbers, not sensitive fields, so it is a read like the dashboards and is not audited. The backfill writes one audit entry per collection, with the count, as a system actor.

**Performance and indexes.**
- One query per registered collection: `{ state: { $in: open }, stateEnteredAt: { $lt: cutoff }, deletedAt: null }` plus the scope filter.
- A compound index `{ state: 1, stateEnteredAt: 1 }` on every collection that lacks one. Each is listed in I8's report and built by the baseline (DECISIONS §38.3).
- The holidays are read once per request.
- Governance's page sums counts per source and pages the list.

**Phones.** The card shows the count. The list is one card per record: number, state, days, responsible person.

**Tests.**
- X empty: no record stuck, the card is hidden, the route answers `{ enabled: false }`.
- X = 3 across a Friday–Saturday and a holiday.
- A state change resets the clock; an edit without a state change does not.
- Final states are excluded.
- A `null` `stateEnteredAt` is never stuck.
- The backfill from each event log, with the log's row count unchanged.
- Scope: a rep against a manager.
- Governance sees every department but Legal; the executive and the admin never see Legal.
- One row for a Sales request at Operations, counted once at Governance.

### 3.6 Weekly summary — written by fixed rules, no AI (Q10, Q11 (d), Q14 (a))

**What the owner decided.** No AI for now. The summary is written inside the system by fixed rules from the same figures the dashboards show, and nothing leaves the system (Q11 (d)). It is written behind an interface, so an AI writer can be added later without rebuilding the job, the store or the page (Q10). **No code for any AI provider is written now.** Q12 (what may leave) and Q13 (a cost ceiling) wait until an AI provider is decided.

**Where it is built** (slice I9):
- **core** `apps/api/src/core/insights/summary/`:
  - the interface `SummaryWriter { name; write(facts) }`, which returns the text in Arabic;
  - `RuleBasedSummaryWriter`: the only implementation, and the default;
  - `setSummaryWriter()`, the one place a later writer would be set, from the bootstrap. The job, the store and the page never name a writer.
- **core** `apps/api/src/core/insights/weeklySummary.ts`:
  - `buildFacts(department, week)` reads the same functions as the dashboards: the period cards with their comparison (§3.2), the stuck count (§3.5) and, for Operations and Customer Service, the busiest hours (§3.3);
  - the job `insights.weeklySummary`, daily cadence, acting only on Sunday, the first day of the Riyadh week, at 06:00. The week summarized is the Sunday–Saturday just ended, in Riyadh time, compared with the seven days before it (Q1 (a));
  - the append-only collection `WeeklySummary`: department, week, the facts, the text, the writer's name and the time. One per department and week; running the job twice writes nothing new.
- **notifications**: a new type «الملخص الأسبوعي جاهز» to each reader of a summary (Q14 (a)), added to the shared list of notification types.
- **web** `/insights/weekly`: the reader's latest summary and the weeks before it. The text sits beside the facts table, and each line opens its dashboard card.

**The fixed rules** (the team's; Q30). Each sentence is a template in the `ar` locale filled with the facts, in this order:
1. Each period card that has an arrow (§3.2): «ارتفع / انخفض <المؤشر> بنسبة <التغير> عن الأسبوع السابق», or «بـ <النقاط> نقطة» for a rate. Cards marked «سيئ» come first, then «جيد», then the cards without a direction. A card without an arrow is not mentioned.
2. The stuck count, only while X has a value (§3.5): «<العدد> طلبات واقفة منذ <X> أيام عمل أو أكثر».
3. For Operations and Customer Service: the three busiest hours of the week (§3.3).
4. Nothing else. There is no advice, no ranking of people and no names: counts and changes only.

A department with nothing to say gets «لا تغييرات تستحق الذكر هذا الأسبوع», never a page of zeros (DECISIONS §40 Q29).

**Safeguards.**
- **Nothing leaves the system.** The writer makes no network call. A guard test fails if a file under `core/insights/summary/` imports an HTTP client or reads a provider key.
- **No personal data.** The facts pack is built from an allow-list of fields. A test runs it on the seed and fails on any personal key (name, phone, email, address, identity, IBAN, salary) or any seeded person's name.
- **Legal's figures never reach another reader** (DECISIONS §33 d). Finance's identity, salary and bank fields are never read (§41.2).
- The job writes one audit entry per run, as a system actor, with the departments and the number of summaries written.

**Adding an AI writer later** is a new decision of the owner: the provider (Q11 (a)–(c)), what may leave (Q12), a cost ceiling (Q13), and the production data-residency decision (DECISIONS §36). It adds one class implementing `SummaryWriter`, with its own settings and secrets. The facts pack, the job, the store and the page stay as they are.

**Permissions** (Q14 (a)).
- The department manager reads their department's summary; Legal's manager reads Legal's.
- The `executive` reads every department's except Legal's.
- The system admin reads none.

The server checks the reader on every request, and the notification goes only to those readers.

**Tests.**
- The job on a Sunday at 06:00 Riyadh writes one summary per department, and a second run writes none.
- A Saturday-evening item (23:30 Riyadh) counts in the week just ended.
- The order of the sentences.
- X empty: no stuck sentence.
- The personal-key test, and the network guard.
- The executive never receives Legal's summary, and the admin receives none.
- The notification reaches only the readers.

## 4. Document numbers — every prefix of the numbering system

### 4.1 The table

Built from `NUMBER_PREFIXES` (`packages/shared/src/numbering.ts`) and every `nextNumber(` call in `apps/api/src`. «Lookup / Access / Page» says what exists today:
- **Lookup**: a `registerRecordResolver` for the type;
- **Access**: a `registerRecordAccess` for the type;
- **Page**: a web detail route.

The slice column says where the search gets it.

| Prefix | Key | Issued in | Record → page | Lookup / Access / Page today | Slice |
|---|---|---|---|---|---|
| TSK | task | `core/tasks/service.ts` (HR training, performance and offboarding create tasks too) | task → `/tasks/:id` | ✓ / ✓ / ✓ | I1 |
| EVT | event | `core/calendar/routes.ts` (Sales, HR training and recruitment create events too) | calendar_event → `/calendar?event=` | ✓ / ✓ / ✓ | I1 |
| DSC | discussion | `core/discussions/service.ts` | discussion → `/discussions/:id` | ✗ / ✓ / ✓ | I1 |
| TGT | target | `core/targets/service.ts`, `takeover.ts` | target → `/governance/targets/:id`, `/bd/targets/:id` | ✗ / ✗ / ✓ | I2 |
| TKT | ticket | `tickets/service.ts` | ticket → `/tickets/:id` | ✗ / ✓ / ✓ | I1 |
| NWS | news | `news/service.ts` | news → `/news/:id` | ✗ / ✓ / ✓ | I1 |
| EMP | employee | `hr/service.ts` (a number typed by HR is kept as typed; only the `EMP-YYYY-#####` form is searchable) | employee → `/hr/employees/:id` | ✗ / ✓ / ✓ | I1 |
| HRQ | hrRequest | `hr/requests.service.ts` | hr_request → `/hr/requests/:id` (`/me/requests/:id` for one's own) | ✗ / ✓ / ✓ | I1 |
| RPT | employeeReport | `hr/reports.service.ts` | employee_report → `/reports/:id` | ✗ / ✓ / ✓ | I1 |
| PCR | profileChange | `hr/portalRoutes.ts` | profile_change → the list `/hr/profile-changes` (no detail page) | ✗ / ✓ / ✗ | I2 |
| CNT | contract | `hr/service.ts` (employment) **and** `sales/contracts.service.ts` | HR: the employee file's contract; Sales: sales_contract → `/sales/contracts/:id` | HR ✗ / ✗ / via file; Sales ✓ / ✓ / ✓ | I1 Sales, I2 HR |
| CRT | certificate | `hr/certificates.ts`, `sales/contracts.service.ts:466`, `sustainability/outcomes.service.ts:95` | the record it was issued on (HR request, sales contract, initiative) | ✗ / partial / via its record | I2 |
| PAY | payrollRun | `hr/payroll.service.ts` | → `/hr/payroll/:id` (Finance `/finance/payroll/:id`) | ✗ / ✗ / ✓ | I2 |
| DIS | disciplinary | `hr/performance.service.ts` | → `/hr/discipline/:id` | ✗ / ✗ / ✓ | I2 |
| TRN | training | `hr/training.service.ts` | → `/hr/training/:id` | ✗ / ✗ / ✓ | I2 |
| REQ | requisition | `hr/recruitment.service.ts` | → `/hr/recruitment/requisitions/:id` | ✗ / ✗ / ✓ | I2 |
| OFR | offer | `hr/recruitment.service.ts` | offer → `/hr/recruitment/offers/:id` | ✗ / ✓ / ✓ | I1 |
| EOS | offboarding | `hr/offboarding.service.ts` | offboarding → `/hr/offboarding/:id` | ✗ / ✓ / ✓ | I1 |
| CUS | customer | `crm/service.ts` | customer → `/sales/customers/:id` (`/cs/customers/:id` from CS) | ✓ / ✓ / ✓ | I1 |
| LED | lead | `crm/service.ts` | lead → `/sales/leads?lead=` | ✓ / ✓ / ✓ | I1 |
| OPP | opportunity | `sales/service.ts` | opportunity → `/sales/pipeline?opportunity=` | ✓ / ✓ / ✓ | I1 |
| CSR, SRT, CLN, DST, RNT, SCR, ARO | containerSale … assetReturn | `sales/requests.service.ts` | sales_request → `/sales/requests/:id` | ✓ / ✓ / ✓ | I1 |
| QUO | quote | `sales/quotes.service.ts` | quote → `/sales/quotes/:id` | ✓ / ✓ / ✓ | I1 |
| SO | salesOrder | `sales/quotes.service.ts:951` | its quote's page | ✗ / ✗ / via quote | I2 |
| INV, CRN, DBN | invoice, finCreditNote, finDebitNote | `finance/invoices.service.ts`, `invoiceDrafts.service.ts` | invoice → `/finance/invoices/:id` (`/sales/invoices/:id` from Sales) | ✓ / ✓ / ✓ (credit and debit notes are invoice records with their own `docType`, `finance/invoices.model.ts:24`: the same lookup) | I1 |
| CNV | csConversation | `cs/conversations.service.ts` | → `/cs/conversations/:id` | ✓ / ✓ / ✓ | I1 |
| TRF | csTransfer | `cs/transfers.service.ts` | → `/cs/transfers/:id` | ✓ / ✓ / ✓ | I1 |
| RAC | csReactivation | `cs/inactivity.service.ts` | → `/cs/reactivation/:id` | ✗ / ✗ / ✓ | I2 |
| VST | opsVisit | `ops/visits.service.ts` | ops_visit → `/ops/visits/:id` | ✓ / ✓ / ✓ | I1 |
| WGT | susReceipt | `ops/weights/receipts.ts` | the weights receipt in Operations' weights pages | ✗ / files only / ✗ | I2 |
| PRQ | purchaseRequest | `procurement/requests.service.ts` **and** `marketing/requests.service.ts:646` | prc_request → `/purchase-requests/:id`; marketing_ticket → `/marketing/procurement/:id` | ✓ / ✓ / ✓ | I1 |
| PO | purchaseOrder | `procurement/orders.service.ts` | → `/procurement/orders/:id` | ✗ / ✗ / ✓ | I2 |
| FRQ | financialRequest | `finance/requests.service.ts`, `finance/purchase.service.ts` (supplier invoice) **and** `marketing/requests.service.ts:321` | fin_request → `/financial-requests/:id`; marketing_expense → `/marketing/expenses/:id` | ✓ / ✓ / ✓ | I1 |
| FST | finStatement | `finance/statements.service.ts` | → `/financial-requests/statements/:id` | ✗ / ✓ / ✓ | I1 |
| PMT | finPayment | `finance/ledger.ts`, `payments.service.ts` | the paid record (no page of its own; `/finance/payments`) | ✗ / files only / ✗ | I2 |
| RCT | finReceipt | `finance/receipts.service.ts` | → `/finance/receipts/:id` | ✗ / by role / ✓ | I2 |
| FLX | finLedgerExport | `finance/ledgerExport.service.ts` | the file in Finance's export list | ✗ / ✗ / ✗ | I2 |
| MKP | mktProject | `marketing/service.ts` | → `/marketing/projects/:id` | ✓ / ✓ / ✓ | I1 |
| CMP | mktCampaign | `marketing/service.ts` | → `/marketing/campaigns/:id` | ✓ / ✓ / ✓ | I1 |
| MPL | mktPlan | `marketing/plans.service.ts` | → `/marketing/plans/:id` | ✗ / ✓ / ✓ | I1 |
| INI | susInitiative | `sustainability/requests.service.ts` | → `/sustainability/initiatives/:id` | ✓ / ✓ / ✓ | I1 |
| FDR | susDestruction | `sustainability/requests.service.ts` | → `/sustainability/destruction/:id` | ✓ / ✓ / ✓ | I1 |
| PSH | susPartnership | `sustainability/partnerships.service.ts` | → `/sustainability/partnerships/:id` | ✓ / ✓ / ✓ | I1 |
| MOU | susAgreement | `sustainability/partnerships.service.ts:313` (a new version keeps its number) | its partnership's page | ✗ / ✓ / via partnership | I2 |
| GRN | susGrant | `sustainability/grants.service.ts` | → `/sustainability/grants/:id` | ✓ / ✓ / ✓ | I1 |
| VOL | susVolunteering | `sustainability/community.service.ts` | → `/sustainability/volunteering/:id` | ✓ / ✓ / ✓ | I1 |
| ITC | itContract | `it/infra.service.ts` | → `/it/contracts/:id` | ✓ / ✓ / ✓ | I1 |
| ITP | itProject | `it/projects.service.ts` | → `/it/projects/:id` | ✓ / ✓ / ✓ | I1 |
| OUT | itOutage | `it/infra.service.ts:599` | → `/it/outages/:id` | ✗ / ✗ / ✓ | I2 |
| SEC | itSecurity | `it/security.service.ts` | → `/it/security/items/:id` | ✗ / ✗ / ✓ | I2 |
| LEG | legalRequest | `legal/service.ts` | → `/legal/requests/:id` | ✗ / ✓ / ✓ | I1 (Legal's circle only) |
| GTK | govTask | `governance/tasks.service.ts` | → `/governance/tasks/:id` | ✗ / ✓ / ✓ | I1 |
| GNT | govNotice | `governance/notices.service.ts` | → `/governance/notices/:id` (a recipient: `/governance/my-notices/:id`) | ✗ / ✓ / ✓ | I1 |
| GON | govNote | `governance/notes.service.ts` | → `/governance/notes/:id` | ✗ / ✓ / ✓ | I1 |
| BDN | bdNotice | `governance/notices.service.ts` (BD's desk, `bd/notices.ts`) | → `/bd/notices/:id` (a recipient: `/bd/my-notices/:id`) | ✗ / Governance's notice check, to confirm / ✓ | I2 |
| BDP, BOP, BDI, BDR, BDC, BDG, BDD | bdProject … bdDocument | `bd/projects.service.ts`, `bd/registers.ts` | → `/bd/projects/:id`, `/bd/plans/:id`, `/bd/improvements/:id`, `/bd/risks/:id`, `/bd/recommendations/:id`, `/bd/growth/:id`, `/bd/archive/:id` | ✓ / ✓ / ✓ | I1 |
| DOC, EXP | document, export | **declared, never issued**: no `nextNumber` call | — | — | not searchable while unused |

Prefixes shared by several issuers:
- **FRQ**: Finance and Marketing's expenses.
- **PRQ**: Procurement and Marketing's tickets.
- **CNT**: HR and Sales.
- **CRT**: HR, Sales and Sustainability.
- **EVT, TSK**: many modules, one core store.

One counter per prefix and year gives each number once, so two records never get the same number by accident. A shared prefix only means the search asks several modules.

### 4.2 One number, several records

These department files carry their source's number and have none of their own (one record per real thing):
- **Operations** (`OpsJob`, `ops/model.ts:12`, sources `OPS_SOURCE_TYPES`): Sales requests (CSR…ARO), initiatives (INI), destruction requests (FDR), CS transfers (TRF) → `/ops/requests/:type/:id`.
- **Procurement** (`PrcCase`, `procurement/model.ts:101`, `PRC_SOURCE_TYPES`): PRQ and Sales requests → `/procurement/requests/:type/:id`.
- **Finance** (`FIN_SOURCE_TYPES`): FRQ, Marketing expenses and tickets, Sales requests, payroll runs (PAY), settlements (EOS), advances (HRQ), PRQ → `/finance/review/:sourceType/:id`.
- **IT** (`IT_SOURCE_TYPES`): TKT, TRF, EOS → `/it/support/:type/:id`.
- **Each department's «الوارد من خدمة العملاء»**: CS transfers (TRF).

The search returns each of these files the caller may read, under its department's name. An Operations user searching `CSR-2026-00012` opens the Operations file. A Sales rep who owns the request opens the request. A Finance user opens Finance's case (Q18).

## 5. Conflicts with SPECS and DECISIONS, and a recommendation for each

| # | Point | Spec / decision / code | Recommendation |
|---|---|---|---|
| C1 | None of the six features is in the specs | The anchors closest to them: SAL §16 «البحث والتصفية المتقدمة», SAL §19 «رقم مرجعي تلقائي يسهل تتبعه بين الأقسام», FIN §13 «بحث برقم الفاتورة», LEG §1.8, GOV §1.11; SAL §11.1 «مقارنة أداء الموظفين بين الأشهر», MKT §12.2 «الاحتفاظ بالبيانات التاريخية للمقارنة بين الأشهر»; OPS §5, §7 «دعم تحديد المواقع والخرائط»; OPS §3 «عرض المهام المتأخرة», GOV §1.6, BD §5; nothing on AI | Record them as the owner's additions (DECISIONS §45; §8). Every spec text above keeps its own screen. |
| C2 | Per-module searches | CS §6.6 (customer by phone, number or entity name) and FIN §5 / §13 (supplier, invoice number, department) are module searches | They stay. The header search is by document number only, with no free text (Q15). |
| C3 | Legal and the executive | DECISIONS §33 d, §38.2: the executive and the system admin do not see legal requests; §34: Governance's hub leaves Legal out | `LEG-` resolves for Legal's circle only. Legal's stuck requests show on Legal's own summary (`/legal/summary`), never at Governance. Legal is never in an AI facts pack. |
| C4 | Finance and the employee file | DECISIONS §41.2: Finance reads no identity, salary, allowances or bank on the file | `EMP-` opens the file with the same field rules. The search label is the name and number only. No insight shows those fields. |
| C5 | «متأخر» already means something | GOV §1.6 and `gov.lateWork` (due dates); CS §6.10 «الطلبات المتأخرة» (target times, empty — DECISIONS §27 Q6); Ops late (grace, empty — §28 Q10); Procurement «متأخر» (supply state); the engine's SLA `overdue` | «واقفة» is a separate measure with its own word and its own value. No existing «متأخر» card, alert or value changes. |
| C6 | Empty values and empty cards | DECISIONS §40 Q29 and §18: a section without data for a user is hidden, never shown as zeros | The stuck card is hidden while X is empty. The heatmap and the map say «لا توجد بيانات في الفترة» to whoever may read them. Cards without a previous value show no arrow, as the owner asked. |
| C7 | Location privacy | HR §3.4 note «عدم تتبع مواقعهم خارج عملية التسجيل»; OPS §7 «تسجيل الزيارات … والموقع»; DECISIONS §28 Q6 (start, finish and photo — photo capture was not built) | The map shows planned work sites only (Q3). No attendance location, no path, no "last seen". The guard test on `watchPosition` and `getCurrentPosition` (§3.4). |
| C8 | Integrations not yet decided | DECISIONS §36: Google Maps behind an adapter (decided); offline (open); production hosting and data residency (open, before real data); the system's mail | The maps adapter starts disabled and works without a key (Q5 (a)). No AI provider now (Q11 (d)); one added later follows the production residency decision. |
| C9 | Digits | DECISIONS §41.4: CS, Governance and BD write Arabic-Indic digits; whether one system applies everywhere is open | Deltas follow each page's digits; the search accepts both. Not settled here. |
| C10 | The content security policy | DECISIONS §41.7: Report-Only on staging, to be enforced later | I6 adds the Google Maps domains to the policy, so enforcing it later does not break the map. |
| C11 | Months that accept month 13 | DECISIONS §38.1 "Not changed, reported": five month checks inside modules (Governance's CS KPI period in `governance/ports.ts`, Sustainability's impact period, two Marketing `period`s, attendance exports) | A comparison that reads one of these periods goes through the shared strict month schema. The slice that touches it fixes it and says so in its report. |
| C12 | Financial figures outside Finance | Golden rule 5 | The previous window of a money card is read from the same Finance function as the current one. Nothing is typed in. |
| C13 | Copies and history | Golden rules 2 and 3 | `stateEnteredAt` is a field on the owning record. Backfills read the logs and never write to them. The snapshots of Q2 (b), if chosen, are numbers in a new append-only collection, not copies of records. |
| C14 | UTC reports | The owner: the app panel computes its reports in UTC; not repeated here. **Found, not changed:** the Sales landing page counts «متابعات مستحقة» up to the end of the **UTC** day (`sales/service.ts:545-546`, `setUTCHours(23,59,59,999)`): between 00:00 and 03:00 Riyadh it misses follow-ups due later that Riyadh day | Every insight follows rule 3 and its tests. The Sales line belongs to Sales' folder and is outside this plan. It is reported to the owner for the next Sales slice (§10). |
| C15 | Arabic normalization | `normalizeArabic` folds letters and tashkeel, not digits or bidi marks | `normalizeDocNumber` sits beside it for numbers. `normalizeArabic` is unchanged, because names rely on it. |
| C16 | Sustainability's KPI direction | `SUS_KPIS` (`packages/shared/src/schemas/sustainability.ts:346`) has no `direction`; it is forced to `higher` in `sustainability/index.ts:53` and `impact.service.ts:290` | Declare `higher` on each definition [SUS §3]. Same behaviour, one source. |
| C17 | Notifications | EP §15 lists eighteen types | Search, comparison, heatmap, map and stuck list add none. The weekly summary adds one, «الملخص الأسبوعي جاهز», to its readers only (Q14 (a)). |
| C18 | Reading other modules | `governance/gov-reads.test.ts` allows only `reads` and service exports; Sales, CRM, Legal and Governance have no `reads.ts` | I8 adds `reads.ts` to those four folders, each listed in its report with the reason. |
| C19 | Department branches own their folders | `docs/WORKTREES.md` §4 rule 3 | Platform slices touch a module only through a small registration or read function in that module, and a card on its dashboard page. Each one is listed. The map is a new Operations screen, so it is built in the Operations worktree (Q29). |

## 6. Permissions — summary

| Feature | Who | Enforced where |
|---|---|---|
| Search | Every staff user; each result by its module's access check; Legal only for Legal's circle | `core/records` + each module's `registerRecordAccess`; fail closed |
| Comparison, «آخر تحديث», refresh | The dashboard's existing readers, same scope for the previous window | Each dashboard service |
| Heatmap | Ops dashboard readers; CS manager; a CS agent over the conversations the agent may read | `ops/reads.ts`, CS service, the existing reach helpers |
| Today's map | Ops manager and Ops staff: all of today's; field staff: their own and their team's; other departments: none | `ops/map.service.ts` over the visit scope |
| Stuck list | Each department: its own list scope. Governance: all but Legal, read-only. Legal: its own summary. The admin: none | `core/insights/stale.ts` + each module's visibility helper; Governance through `reads.ts` |
| Weekly summary | Department manager: their department's (Legal's manager: Legal's); executive: every department's but Legal's; system admin: none (Q14 (a)) | `core/insights/weeklySummary.ts` |

Every rule gets an API test with one allowed and one refused role (Definition of done).

## 7. Questions

The plan's own Q numbers stay fixed; new questions are appended. **Q1–Q14 were the owner's** (§11 holds the message he answered), and **his rulings of 2026-12-17 are in the last column of §7.1**. **Q15–Q30 the team settles**: the owner approved every recommendation on 2026-12-17.

### 7.1 The owner's questions

| Q | Question | Options | Recommendation | Ruling (2026-12-17) |
|---|---|---|---|---|
| Q1 | «نفس طول الفترة السابقة»: what is the previous period of a month still in progress, and of a full month? | (a) The same calendar period before, cut at the same number of days: 1–17 December against 1–17 November; a full month against the full month before; a free range of N days against the N days just before; when the previous month is shorter than the elapsed days, all of it. (b) Always the N days just before the start: 1–17 December against 14–30 November; December against 31 October–30 November. | **(a)**. It reads naturally on monthly cards and keeps the same length, except full months of 28–31 days. The card shows both ranges in its tooltip. | **(a)** |
| Q2 | Cards that count «الآن» (open, pending, late, unpaid, containers available) have no past value. | (a) No arrow on them, marked «لقطة حالية»; arrows on period cards only. (b) Also save these numbers every day from the build on (a new store), and compare them once a full previous period is saved. | **(a)** now. (b) can be added later without changing (a). | **(a)** |
| Q3 | What does a point on the operations map show? | (a) The planned work site of the visit only. (b) Also the position captured from the phone when the visit was started or finished, as «سُجّلت هنا». | **(a)**. (b) shows where an employee stood, which is close to the tracking HR §3.4 forbids. | **(a)** |
| Q4 | Requests without coordinates (most from Sales and CS)? | (a) Listed under the map as «بدون موقع على الخريطة»; coordinates read from a Google Maps link only when the link itself carries them; Operations can set the site as today. (b) Send the addresses to Google to find their coordinates (paid per address; customers' addresses leave the system). | **(a)**. | **(a)** |
| Q5 | The Google Maps key | (a) IT creates it now in the cooperative's Google Cloud account, restricted to the system's domains, for staging (demo data only). (b) Wait for production; until then the map page shows the list and the links. | **(a)**. Nothing real is sent from staging. | **(a)**: staging only, restricted to the system's domain, in the cooperative's Google Cloud account. Created by the owner or IT, never by the team; the page works without it (§9 "Actions on the owner or IT"). |
| Q6 | X for stuck requests | (a) One value for every department. (b) A value per department, each empty until set. | **(a)**. It matches «X قيمة المالك»; (b) can be added later without changing data. | **(a)** |
| Q7 | Which states count as stuck? | (a) Every state that is not final, including states waiting on someone else («بانتظار رد العميل», «يحتاج استكمال»), with the state shown. (b) Only states where the department itself must act. | **(a)**. «أي سجل» in the request. | **(a)** |
| Q8 | A record handed to another department (a Sales request at Operations): where does it show? | (a) On the dashboard of the department that holds it now, and in its owning department's list marked «عند التشغيل»; Governance counts it once. (b) Only in its owning department. | **(a)**. | **(a)** |
| Q9 | What Governance sees | (a) The count per department and the list (number, type, state, days, responsible person's name, department), read-only. (b) Counts only. | **(a)**. GOV §2 «متابعة المهام والأداء والالتزام». | **(a)** |
| Q10 | AI summary: build the switched-off seam now? | (a) Yes, after Q11–Q14 are answered: the port off, the facts pack, the page hidden; nothing sent until it is switched on. (b) Build nothing until the provider is chosen. | Either is safe: nothing leaves under (a) until it is switched on. Your call. | **Build the interface now**, with the fixed-rules writer of Q11 (d) as its only implementation; no code for any AI provider (§3.6). |
| Q11 | AI provider | (a) Through the hosting platform (AWS), in the region the production data-residency decision chooses. (b) Microsoft, inside the cooperative's Microsoft 365 tenant. (c) A provider's own API. (d) No AI: a summary written by fixed rules from the same facts, and nothing leaves. | **No recommendation.** It depends on the residency decision (DECISIONS §36) and on a review of the Personal Data Protection Law for transfers outside the Kingdom. | **(d) for now**: no AI; a summary written by fixed rules from the same figures, and nothing leaves the system. (a)–(c) come back as a new decision when AI is added. |
| Q12 | What may leave the system | (a) Numbers per department only: counts, totals, % changes, stuck counts; no names and no record numbers. (b) (a) plus record numbers and states. (c) (b) plus employees' names. | If it is switched on: **(a)**. | **Postponed** with the AI. |
| Q13 | Cost | (a) A monthly ceiling you set; while it is empty, no call is made; the job stops at the ceiling. (b) No ceiling. | **(a)**. | **Postponed** with the AI. |
| Q14 | Who receives it, and when | (a) The department manager gets their department's; the executive gets every department's except Legal's; Sunday 06:00 Riyadh; a notification «الملخص الأسبوعي جاهز». (b) The executive only. | **(a)**. The system admin configures it and reads none. | **(a)** |

### 7.2 Questions the team settles (every recommendation approved by the owner on 2026-12-17)

| Q | Question | Recommendation |
|---|---|---|
| Q15 | Search scope | Document numbers only (§4). Container QR numbers, IT asset numbers, plates, the accounting program's invoice number (`Invoice.externalNumber`) and phone numbers stay out; phone numbers would be a search over personal data. Finance's own search by invoice number [FIN §13] keeps covering the external number. |
| Q16 | Normalization | All the rules of §3.1, including the Arabic-keyboard mapping of the prefix only. |
| Q17 | An incomplete number | `CSR-12` searches every year; missing zero padding is added. Digits alone (`2026-00012`) answer «اكتب الرقم مع بادئته». |
| Q18 | One number, several records | One result opens directly; several show the chooser, with the caller's department first. |
| Q19 | The answer, audit and rate | `200 { results: [] }` for both «not found» and «not allowed»; an audit entry per search («بحث», the number, the result count); 60 a minute per user. |
| Q20 | How the change is written | % with one decimal for counts, money, kilograms and days; points for rates. «بدون تغيير» in grey at 0. A grey arrow when the card has no declared direction. Sustainability's KPIs get `direction: 'higher'` declared. |
| Q21 | «آخر تحديث» | The server's read time. For manual or imported numbers, the source's time («آخر إدخال»). |
| Q22 | Refresh | A button that refetches with `no-store`; keep the 120 s refresh where it exists; add none. |
| Q23 | Heatmap data | Ops: `referredAt`; CS: `receivedAt`. Counts. Fri–Sat shown. Default: the last four full Riyadh weeks, with a from–to filter. CS gets a channel filter. |
| Q24 | Map audience | The existing visit scope: Ops manager and staff all; field staff their own [OPS §7]; no other department. |
| Q25 | Which visits | Today's by `scheduledStart` (Riyadh day), plus earlier visits still open marked «متأخرة», as «مهامي اليوم». |
| Q26 | Missing «entered at» | A new field written on each change. Backfill from the record's own event log; otherwise `null`, and `null` is never stuck. Never `updatedAt`. |
| Q27 | Responsible person | The person when there is one; otherwise «غير مسند — <القسم>». |
| Q28 | Empty X; notifications | The card is hidden while X is empty; no notification type is added for stuck requests. |
| Q29 | Who builds what | Platform branches for the shared pieces, touching modules only through registrations, read functions and a dashboard card (listed). The map page in the Operations worktree. The dashboards' adoption (I3, I4, I5, I8) waits until the department's open review slices on the same pages have merged, or syncs with them first (§9). |
| Q30 | The weekly summary's rules | The fixed rules of §3.6: changes with an arrow, «سيئ» first; the stuck count only while X has a value; the busiest hours for Operations and Customer Service; counts and changes only, no names and no advice; the facts table beside the text; Legal never in another reader's summary. The guardrails of an AI writer (payload kept and hashed, personal-key test, cost stop) are decided with the AI. |

## 8. DECISIONS entry

Written into `docs/DECISIONS.md` as **§45** on 2026-12-17, with the owner's rulings in place of the recommendations. The Operations session writes §44 the same day, so this entry takes §45 by the owner's word. The text there is the record, and this plan keeps no second copy.

## 9. Slices

**The worktree for each platform slice** is a temporary one made from the latest `origin/main`, the way `infra-bd` was, with its own `.env` (a free port pair and its own database, as `erp-1-infra-qa` has):

```
git -C ~/Desktop/SFGCO/Work/erp-1 fetch origin
git -C ~/Desktop/SFGCO/Work/erp-1 worktree add ../erp-1-infra-<topic> -b infra-<topic> origin/main
```

It is removed once the slice is merged; the branch is kept.

The Operations slice is built in the Operations worktree `erp-1-ops` on its own branch, after that folder's current work is committed (`docs/WORKTREES.md` §4 rule 3).

Each slice is pushed alone; CI runs on `infra-*` and `ops-*`. The owner walks it, and it merges fast-forward only on the owner's word, in this order:

| # | Slice — branch | Folder | Starts after | Content | Shared files it touches (listed again in its report) |
|---|---|---|---|---|---|
| I1 | Search — `infra-search` | `../erp-1-infra-search` | **`hr-ep1` merged** (EP1 rewrites `AppShell.tsx`'s header) — done: on `main` since `5371d53` | `normalizeDocNumber`; prefix owners; the number-lookup registry and route; fail-closed access; the «بحث» audit action; rate limit; the header box and phone sheet; `/search` chooser; the I1 prefixes of §4.1 and the department files of §4.2 | `apps/web/src/shared/layout/AppShell.tsx`, `router.tsx`, `lib/links.ts`, `lib/auditLabels.ts`, `locales/ar/common.json`; `packages/shared/src/{numbering.ts,arabic.ts}` and the audit action enum; `apps/api/src/core/records/`, `core/access/registry.ts`, `app.ts`; the `index.ts` lookup registrations in `modules/{tickets,news,hr,crm,sales,cs,ops,procurement,finance,marketing,sustainability,it,legal,governance,bd}` and `core/{tasks,calendar,discussions}` |
| I2 | Search, the rest — `infra-search-2` | `../erp-1-infra-search-2` | I1 merged | New access checks and lookups for PCR, HR's CNT, CRT, PAY, DIS, TRN, REQ, SO, RAC, WGT, PO, PMT, RCT, FLX, MOU, OUT, SEC, BDN, TGT (or "not searchable" with a reason); `lib/links.ts` paths | the same module folders (new checkers in their `access` files) and `core/targets/`; `lib/links.ts`; the guard test |
| I3 | Comparison, core — `infra-kpi-compare` | `../erp-1-infra-kpi-compare` | I1 merged; Q1, Q2 answered | `core/kpi/compare.ts`; `KpiComparison`, `computedAt`; `KpiDelta`, `DashboardFreshness`; adoption on **Sales, Customer Service, Operations, Finance** | `core/kpi/`, `packages/shared/src/` (types), `shared/ui/`, `locales/ar/common.json`; module dashboard services and pages of `sales`, `cs`, `ops`, `finance` — after the Sales, Ops and Sustainability review slices on those pages merge (Q29) |
| I4 | Comparison, the rest — `infra-kpi-compare-2` | `../erp-1-infra-kpi-compare-2` | I3 merged | Adoption on HR, Procurement (KPI page), IT, Marketing, Sustainability (and its declared direction), Governance, BD; the §38.1 month checks met on the way | module dashboard services and pages of `hr`, `procurement`, `it`, `marketing`, `sustainability`, `governance`, `bd`; `packages/shared/src/schemas/sustainability.ts` |
| I5 | Heatmap — `infra-heatmap` | `../erp-1-infra-heatmap` | I3 merged | `core/insights/heatmap.ts`; `WeekHourHeatmap`; Ops and CS reads, routes and cards | `core/insights/`, `packages/shared/src/` (schema), `shared/ui/`, `locales`; `modules/ops/reads.ts`, `modules/cs/` (read + route), `pages/ops/ManagementPages.tsx`, `pages/cs/ManagementPages.tsx` |
| I6 | Maps adapter — `infra-maps` | `../erp-1-infra-maps` | — (independent). The Google key is an action on the owner or IT (below), not a prerequisite: the adapter ships disabled | The web adapter (Google, disabled until the key exists); `/api/v1/maps/config` reading the key IT stores in SSM; `coordsFromMapsUrl`; the content-security-policy domains | `apps/web/src/shared/maps/`, `apps/api/src/core/maps/`, `app.ts`, `config.ts`, `packages/shared/src/`; `serverless.yml` (SSM parameter, the CloudFront headers policy); `docs/DEPLOY.md` |
| I7 | Today's operations map — `ops-map` | `erp-1-ops` (the Operations worktree) | I6 merged; the Ops review slices merged or synced | `GET /ops/map/today`, the page `/ops/map`, the menu item, the tests and the no-tracking guard | in Operations' folders; shared: the menu config (`portalNav.ts` after EP1), `router.tsx`, `locales/ar/common.json` |
| I8 | Stuck requests — `infra-stale` (part 1 built 2026-12-19 — DECISIONS §45 «I8 built — part 1»; the «add, backfill» rows of §3.5 are part 2) | `../erp-1-infra-stale` | I3 merged; Q6–Q9 answered (the code ships with X empty either way) | `core/insights/stale.ts`; `insights.stale.businessDays`; `stateEnteredAt` and backfills; `reads.ts` for Sales, CRM, Legal, Governance; the card on every dashboard; Governance's card and page; the indexes | `core/insights/`, `packages/shared/src/settings.ts`, `shared/ui/`, `locales`; every module listed in §3.5's table (models, services, `index.ts`, dashboard page); `modules/governance/`, `pages/governance/`; the baseline's index list |
| I9 | Weekly summary by fixed rules — `infra-weekly-summary` (part 1 built 2026-12-20 — DECISIONS §45 «I9 built — part 1»: the core, the job, the store, the page and Operations and Customer Service; part 2 built 2026-12-20 on `infra-weekly-summary-2` — «I9 built — part 2»: Procurement and IT; part 3a built 2026-12-20 on `infra-weekly-summary-3` — «I9 built — part 3a»: Sales, Finance and HR; part 3b built 2026-12-20 on `infra-weekly-summary-4` — «I9 built — part 3b»: Marketing and Sustainability (the figures with a week of their own), Governance and Business Development (their own work); left: Legal once it has a dashboard with period cards) | `../erp-1-infra-weekly-summary` | I3, I5 and I8 merged | The `SummaryWriter` interface and the fixed-rules writer (no AI provider code); `core/insights/weeklySummary.ts`; the job; the append-only store; the page `/insights/weekly`; the notification type «الملخص الأسبوعي جاهز» | `core/insights/`, `core/jobs` (registration), `packages/shared/src/notifications.ts` and the schema of the facts, `router.tsx`, the menu config (`portalNav.ts`), `pages/insights/` (new), `locales/ar/common.json`, `apps/web/src/test/departments.test.ts` |

**Collisions to expect.** `AppShell.tsx` and the menu config with the EP slices. The department dashboard pages with the open review branches:
- Sales: `sales-r1`, `sales-rep-view`;
- Operations: `ops-review-plan` and its slices;
- Sustainability: the slices of DECISIONS §43.

Each slice runs `wt:sync` first and names every collision in its report.

**Actions on the owner or IT** (never the team's; nothing waits on them to build):
1. **The Google Maps key for staging** (Q5 (a)). IT creates a browser key in the cooperative's own Google Cloud account. It is for staging only, restricted to the system's staging domain (HTTP referrer) and to the Maps JavaScript API, and stored by IT in SSM under the name I6 documents in `docs/DEPLOY.md`. Wanted before I7 is walked on staging; until then the map page shows the list and the links. A production key is a later decision, with the production hosting (DECISIONS §36).
2. **X for stuck requests** (Q6 (a)). The owner types it on the settings page when he wants records flagged; it ships empty.

**Definition of done for every slice** (`CLAUDE.md`):
- typecheck, lint and tests, with an API test for each rule with an allowed and a refused role;
- every Riyadh-boundary test of rule 3;
- all copy in `ar`, checked RTL at desktop and at 375 px with headless Chrome on the sample data, never the owner's browser;
- audit entries where §3 says;
- the spec and DECISIONS citations in the commit messages;
- `pnpm wt:check`, then CI green (`static` and the four `api-tests` shards).

## 10. What the owner walks (per slice, on that slice's folder servers with the sample logins)

- **I1–I2**:
  - a Sales rep searches their own `CSR-…` and opens it, then a colleague's: «لا توجد نتيجة لهذا الرقم»;
  - an Operations user searches the same number and opens the Operations file;
  - the executive searches a `LEG-…`: the same answer as a number that does not exist;
  - a number typed with Arabic-Indic digits and in lower case;
  - the phone sheet at 375 px.
- **I3–I4**: a Sales manager's dashboard in mid-month: the arrows, the colours (collection days going down is green), «آخر تحديث» and «تحديث»; a «لقطة حالية» card; a card whose previous month was zero, without an arrow.
- **I5**: the Ops and CS heatmaps; the busiest hours; the phone layout.
- **I6–I7**:
  - khalid (Ops manager) opens «خريطة العمليات اليوم»;
  - a field employee sees only their own visits;
  - a visit without coordinates is in the list;
  - «فتح في خرائط Google» on the phone;
  - no person's position anywhere.
- **I8**: with X empty, no card; with X set on the walk database, the stuck list per department with names, and Governance's gathering without Legal.
- **I9**: the Sunday job run by hand on the walk database; a department manager's summary and its notification; the executive's, without Legal; the system admin sees none; each line opens its card.

**Reported for the next Sales slice:** the UTC cut-off of «متابعات مستحقة» (C14).

## 11. Message to the owner (Arabic; only the questions that need him — Q1–Q14)

**Answered by the owner on 2026-12-17.** The rulings are in §7.1 and in DECISIONS §45. The message is kept as it was sent.

> سعود، خطة المزايا الست جاهزة في `docs/INSIGHTS_PLAN.md`. أحتاج منك 14 جواب. الباقي (Q15–Q30) يحسمه الفريق بالتوصيات المكتوبة في الخطة، إلا إذا عندك رأي ثاني. التوصية مكتوب جنبها «(التوصية)».
>
> **المقارنة بالفترة السابقة**
>
> 1. (Q1) لما يكون الشهر ما خلص، وش نقارنه فيه؟
>    - أ) نفس الأيام من الشهر اللي قبله: 1–17 ديسمبر مقابل 1–17 نوفمبر. (التوصية)
>    - ب) آخر 17 يوم قبل بداية الفترة: 14–30 نوفمبر.
> 2. (Q2) البطاقات اللي تعدّ «الحين» (المفتوح، المعلّق، المتأخر، الحاويات المتاحة):
>    - أ) بدون سهم، ومكتوب عليها «لقطة حالية». (التوصية)
>    - ب) نحفظ أرقامها كل يوم من الحين، ونقارن بعد ما تكتمل فترة كاملة.
>
> **خريطة العمليات اليوم**
>
> 3. (Q3) النقطة على الخريطة وش تعرض؟
>    - أ) موقع العمل المخطط للزيارة بس. (التوصية)
>    - ب) وكمان المكان اللي سجّله جوال الموظف عند بداية الزيارة ونهايتها. هذا قريب من التتبع اللي يمنعه HR §3.4.
> 4. (Q4) أغلب طلبات المبيعات وخدمة العملاء ما فيها إحداثيات:
>    - أ) تطلع تحت الخريطة في قائمة «بدون موقع على الخريطة»، والتشغيل يحدد الموقع مثل اليوم. (التوصية)
>    - ب) نرسل العناوين لـ Google ويرجع لنا إحداثياتها. فيها تكلفة على كل عنوان، وعناوين العملاء تطلع من النظام.
> 5. (Q5) مفتاح خرائط Google:
>    - أ) التقنية تسويه الحين لبيئة staging، وهي فيها بيانات تجريبية بس. (التوصية)
>    - ب) ننتظر الإنتاج، وتعرض الصفحة القائمة والروابط لين ذاك الوقت.
>
> **الطلبات الواقفة**
>
> 6. (Q6) X (عدد أيام العمل بدون تغيير حالة):
>    - أ) قيمة وحدة لكل الإدارات. (التوصية)
>    - ب) قيمة لكل إدارة.
>
>    في الحالتين تبقى فاضية لين تحددها، وما ينعلّم شي وهي فاضية.
> 7. (Q7) وش الحالات اللي تنحسب؟
>    - أ) كل حالة مو نهائية، حتى «بانتظار رد العميل»، والحالة مكتوبة جنب الطلب. (التوصية)
>    - ب) بس الحالات اللي القسم نفسه لازم يتحرك فيها.
> 8. (Q8) طلب مبيعات وهو عند التشغيل، وين يطلع؟
>    - أ) عند القسم اللي ماسكه الحين، ويطلع عند المبيعات مكتوب عليه «عند التشغيل»، والحوكمة تحسبه مرة وحدة. (التوصية)
>    - ب) عند المبيعات بس.
> 9. (Q9) الحوكمة وش تشوف؟
>    - أ) العدد لكل إدارة والقائمة باسم المسؤول، اطلاع بس. (التوصية)
>    - ب) الأعداد بس.
>
> **الملخص الأسبوعي بالذكاء الاصطناعي** (قرارك أنت، وما فيه توصية على المزوّد)
>
> 10. (Q10) نبني المنفذ وهو مطفي من الحين؟
>     - أ) نعم، بعد ما تجاوب على 11–14، وما يطلع شي من النظام لين تشغّله.
>     - ب) لا، ما نبني شي لين يتحدد المزوّد.
> 11. (Q11) المزوّد:
>     - أ) عن طريق AWS، في المنطقة اللي يحددها قرار مكان حفظ البيانات.
>     - ب) Microsoft، داخل اشتراك Microsoft 365 حق الجمعية.
>     - ج) واجهة مزوّد مباشرة.
>     - د) بدون ذكاء اصطناعي: ملخص بقواعد ثابتة، وما يطلع شي من النظام.
>
>     الاختيار مربوط بقرار مكان حفظ البيانات، وبمراجعة نظام حماية البيانات الشخصية لنقل البيانات برا المملكة.
> 12. (Q12) وش يطلع من النظام للمزوّد؟
>     - أ) أرقام لكل إدارة بس، بدون أسماء ولا أرقام سجلات. (التوصية لو شغّلته)
>     - ب) (أ) ومعها أرقام السجلات وحالاتها.
>     - ج) (ب) ومعها أسماء الموظفين.
> 13. (Q13) التكلفة:
>     - أ) سقف شهري تحدده أنت، وما فيه أي اتصال وهو فاضي. (التوصية)
>     - ب) بدون سقف.
> 14. (Q14) مين يستلم الملخص؟
>     - أ) مدير كل إدارة يستلم ملخص إدارته، والإدارة التنفيذية تستلم الكل ما عدا الشؤون القانونية، كل أحد الساعة 6 الصبح. (التوصية)
>     - ب) الإدارة التنفيذية بس.
>
> تقدر ترد بالأرقام، مثل: «1أ 2أ 3أ …».
