# Customer Service module [CS] — plan, data model, reuse and open questions

Written 2026-12-01 on `cs-c1` from the whole `# CS — خدمة العملاء` chapter of `docs/SPECS.md` (§6.1–§6.13), the parts of SAL, MKT, SUS, OPS, FIN, IT and EP that name this department, `CLAUDE.md`, `docs/DECISIONS.md` (§1–§25, and §26 as it stands on `sustainability-su4`), `docs/WORKTREES.md`, and the code the module must reuse (`modules/crm` customers, contacts, communication log and leads, `core/parties`, `modules/tickets`, `core/discussions`, `core/calendar`, `core/tasks`, `core/notifications`, `core/kpi`, `core/export`, `core/files`, `core/email`, `core/workflow`, the thin-stage method of Sales, Marketing and Sustainability). **No Customer Service code is written until the owner approves this plan and answers (or defers) the questions in §10.**

Source note: the plan is written from the verbatim transcription in `docs/SPECS.md` (8 pages), not from the PDF. The chapter is one section «6» of the original document, so its parts are cited as `[CS §6.x]`. If the PDF was re-issued since the transcription, say so.

Conventions: Arabic labels in «…» are verbatim from the spec and go into the `ar` locale unchanged. Everything the spec leaves to «السياسة المعتمدة», «المدة المستهدفة», «حسب الصلاحيات» or an unnamed list is a setting or a manager-managed list, never a constant (golden rules 10, 11). The department code is `cs`; DECISIONS §3 seeds it as «خدمة العملاء».

Public repository rule: no real customer, phone number, email address or account data is committed. Seed data uses invented names («عميل تجريبي ١») and numbers from a range that is not assigned to anyone; access to outside channels and providers is described in general terms only.

---

## 1. Scope

**Built here (four slices, §9 — the spec has no phases of its own)**
- The module `apps/api/src/modules/cs/` and `apps/web/src/pages/cs/`: the unified inbox with conversations entered by hand on every channel (§6.4, §6.5), calls and correspondence on the conversation (§6.9), complaints, inquiries and suggestions (§6.5), transfers to the six departments with the result coming back (§6.7), leads to Sales and «التنمية» on the existing CRM record (§6.8), the Customer Service view of the unified customer file with a share policy, a send log and an access log (§6.6), the pages for individual and organization customers (§6.2, §6.3), inactive customers and the reactivation request to Marketing (§6.2), dashboard, KPIs and reports (§6.10, §6.11).
- A thin stage **in every receiving department** on the Customer Service transfer (the Sales method, DECISIONS §20): the department sees what was sent to it and has only the actions §6.12 gives it — update the handling state and add the result. Every hand-off writes an outbox event so the OPS, FIN and IT modules take the stage over later on the same record and number.
- Adapter seams for the channels (§6.4): an interface and an empty registry; nothing is connected (Q1).

**Not built here:** the customer app flow — registration with phone verification, collection requests, automatic routing to a rep or a route, weighing and photos in the app, in-app rating (§6.2 steps 1–6, Q4); the points and rewards engine and automatic certificates (Q4); the company portal (§6.3 last bullet, Q5); any real channel integration — WhatsApp Business, Instagram, X, Snapchat, the mailbox, the unified number, the website form (Q1); audio recording of calls (Q13); the Operations, Finance and IT modules themselves; the PDF renderer (DECISIONS §1 item 11).

---

## 2. What already exists and is reused (nothing below is rebuilt)

| Need (spec) | Existing piece | What Customer Service adds |
|---|---|---|
| Unified customer file, individual or organization (§6.2, §6.3, §6.13.3) | `modules/crm` `customers` (`CUS-…`, `kind: organization \| individual`, region, city, activity, source incl. «خدمة العملاء», status, classification, owner, tags), `contacts` (max 3), append-only `customerEvents`, duplicate check on the normalized name, phone and official numbers; legal and tax data on `core/parties` (FIN §8) | a read path for Customer Service over every file (today a Sales rep sees only his own, and CS holds no `crm.customers` grant), customer creation by CS (Q9), segment and channel-of-arrival fields (Q16) |
| Communication history (§6.4, §6.9) | `communicationLogs` — append-only, methods call / email / visit / meeting, written by Sales; calendar outcomes land in it | CS conversations are their own record (below); the customer file shows both, each under its owner. Nothing is copied |
| Leads to Sales and «التنمية» (§6.8) | `modules/crm` `leads`: `LED-…`, the eight §6.8 states verbatim, targets `sales` and `sustainability`, referral notice to the Sales managers, assignment, 24-hour rule, conversion, outcome; CS users (department code `cs`) may already refer and see their own referrals | the lead is opened from a conversation and carries it; the §6.8 fields the record lacks (region, city, «نوع الجهة», «مصدر العميل») — Q10; department-wide list for the CS manager |
| «إحالة عميل محتمل إلى المبيعات» | `apps/web/src/pages/cs/ReferLeadPage.tsx`, route `/cs/refer-lead`, menu entry, locale keys `cs.referLead.*` — **built and owned by the Sales worktree** (the only file under `pages/cs/` today; `scripts/wt.mjs` lists `pages/cs/` under both Sales and CS) | kept working; from C2 the same form opens inside a conversation. Ownership of the file moves to CS (§11 item 1) |
| Leads inbox of «التنمية» (CS §6.8) | on `sustainability-su4` only, **not yet on `origin/main`**: `departmentLeads`, `updateDepartmentLead`, `originType / originId` on the lead | nothing; CS reads the state and outcome back. C2 needs that branch on `main` first (§11 item 2) |
| Transfers between departments (§6.7) | Sales' thin-stage pattern: `holder`, `holdersInvolved`, conditional update in one transaction, stage log, append-only delay reasons, `/incoming` queues; `core/workflow` (states with categories, transitions by relation, required fields, `persist` hook) | workflow definitions `cs_conversation` and `cs_transfer`; one more source in the incoming queues (Q2) |
| Internal tickets (EP §9) | `modules/tickets`: employee → department, eight states, only the requester closes, rating by the employee, Finance and Procurement targets hidden | not used for transfers (Q2); an IT problem of the agent himself stays a ticket |
| Department discussions (SAL §10.3) | `core/discussions` on any record with a resolver | available on a conversation and on a transfer for side questions; not the transfer itself (Q2) |
| Follow-up from a call (§6.9 «إنشاء طلب متابعة من المكالمة») | `core/tasks`: source link, assignee, due date, reminders, «مهامي» | task sources `cs_conversation`, `cs_transfer` |
| Email from inside the system (§6.4, §6.9) | `core/email`: `MailboxProvider` adapter, **disabled** (DECISIONS §20 S3, Q5): a composed message is saved on the customer as «مسوّدة لم تُرسل» with a `mailto:` link, then «أُرسلت خارج النظام» | the same service from a conversation, with attachments allowed by the share policy |
| Contracts, invoices, certificates shown to CS (§6.6) | Sales `salesContracts` (dates, items, schedule, signed file, state), cooperation certificates with a send log; Finance invoice register (`INV-…`, issue and due dates, totals, collection state, payments); Sales requests with the Operations thin stage (scheduled visit, weights, reports); on `sustainability-su4`: receipts and certificates per entity | read-only service functions in the owning modules returning a **share DTO** chosen by the policy (Q3); CS never reads their collections directly |
| Rating (§6.5) | tickets keep `rating {score 1–5, comment, at}` (DECISIONS §8) | the same shape on the conversation, with who recorded it (Q7) |
| KPIs and dashboard (§6.10, §6.11) | `core/kpi`: registry, status, pace, period helpers; dashboard cards counted with the list's own filter builder (DECISIONS §20 S4) | ten definitions (§7.1) and twelve cards |
| Reports and export (§6.12) | `core/export`: field-picker resources, permission-filtered fields, preview, Excel, printable HTML | `cs.report.*` resources (§7.4) |
| Attachments (§6.4, §6.5) | `core/files`: presigned upload, access through the owner record, server-decided sensitivity | owner types `cs_conversation`, `cs_transfer` |
| Roles (§6.12) | implied roles by department (`DEPARTMENT_MANAGER_IMPLIED_ROLES`, `DEPARTMENT_MEMBER_IMPLIED_ROLES`), editable grants, field rules, default-deny sensitive fields (DECISIONS §19 E1) | `cs_manager`, `cs_agent` |
| Reactivation with Marketing (§6.2 step 7) | Marketing projects and campaigns (merged 2026-11-30) | a request from CS to Marketing with the selection of customers (Q18) |
| Notifications, audit, numbering, business days, drafts, comments, tags, API document | all in core | used as they are; CS notification types and a hygiene test |

---

## 3. Data model

Owner in brackets. Every collection has `createdAt / updatedAt`, soft delete where deleting is allowed at all, audit on every write. History collections are append-only (golden rule 3).

### 3.1 `modules/cs` [cs]
- **`csConversations`** (number per Q19; the fifteen inputs of §6.5): `number` («رقم المحادثة»), `customerId?` (the CRM file — «اسم العميل» and «رقم الجوال» are read from it), `contact {name, phone, phoneDigits, organizationName?, email?}` (what the agent typed while no file is linked; search matches it so earlier conversations are found when the file is created later), `channel` («قناة التواصل»: واتساب / اتصال / بريد / منصة اجتماعية / تطبيق from §6.5, plus «الموقع الإلكتروني» from §6.4), `platform?` (for «منصة اجتماعية»: Instagram / X / Snapchat — setting list), `type` («نوع الطلب», the eight types of §6.5: شكوى / اقتراح / استفسار / طلب خدمة / متابعة طلب سابق / طلب فاتورة أو عقد أو تقرير / عميل محتمل / غير مصنف), `subject`, `details`, `attachmentIds[]`, `assigneeUserId?` («الموظف المسؤول»), `priority` (عالية / متوسطة / منخفضة — the spec's three levels, not the four of core tasks), `state` (the six of §6.5), `holder` (`cs` or the department of the open transfer), `resolution?` («نتيجة المعالجة»), `rating? {score, comment, at, recordedByUserId, source}` (Q7), `previousConversationId?` («متابعة طلب سابق», also used for repeated complaints — Q14), `leadId?`, timing: `receivedAt` (when the customer wrote or called — typed for manual entry), `firstResponseAt?`, `responseDueAt?`, `resolveDueAt?`, `completedAt?`, `closedAt?`, `external? {adapter, threadId}` (empty for manual entry; unique when present so a webhook retry adds nothing).
- **`csMessages`** (**append-only**): `conversationId`, `kind: inbound | outbound | call | internal_note`, `channel`, `body`, `attachmentIds[]`, `authorUserId`, `at`, `occurredAt`, `source: manual | adapter`, `externalId?` (unique sparse), call fields `call? {direction, summary, outcome, followUpTaskId?}` (§6.9 «ملخص المكالمة ونتيجتها»), `delivery? {state: recorded | sent | failed, emailMessageId?}`. An internal note is never part of any customer-facing output (§6.6).
- **`csConversationEvents`** (append-only): created, linked to a customer, assigned / reassigned (reason), state changed, priority changed, type changed, transferred, result received, rated.
- **`csTransfers`** (number per Q19; the thirteen data items of §6.7): `number` («رقم الطلب»), `conversationId`, `customerId?` + customer number, `fromDepartmentId` («القسم المحيل» — always CS here), `toDepartmentId / toDepartmentCode` («القسم المستلم», one of the six of §6.7 — setting `cs.transferDepartments`), `topic` («نوع الطلب»: the examples the §6.7 table gives per department, seeded as an editable list), `priority` («مستوى الأهمية»: عالٍ / متوسط / منخفض), `description`, `attachmentIds[]`, `followUpUserId` («الموظف المسؤول عن المتابعة», a CS user), `transferredAt`, `targetDate` («الموعد المستهدف للمعالجة» — Q6), `state` (Q12), `holder`, `assigneeUserId?` (in the receiving department), `result?` («نتيجة المعالجة»), `returnedAsMisrouted? {reason, byUserId, at}` (for the first-time-right KPI — Q15), `overdueNotifiedAt?`. `csTransferEvents` append-only.
- **`csShareLog`** (**append-only**, §6.6 «توثيق عملية المشاركة في سجل العميل», «تسجيل عمليات الاطلاع والتنزيل والإرسال»): `customerId`, `conversationId?`, `action: view | download | send`, `dataKind` (contract / invoice / visit / collection request / weights / service status / certificate / report / complaint), `recordType`, `recordId`, `recordNumber`, `attachmentId?`, `channel?`, `recipient?` (masked in lists), `byUserId`, `at`. Sends and downloads are also audited as sensitive in the core audit log.
- **`csInactivity`** (one row per inactivity spell): `customerId`, `lastActivityAt`, `lastActivityKind`, `flaggedAt`, `notifiedAt`, `reactivationRequestId?`, `reactivatedAt?`, `reactivatedBy?` (the activity that ended the spell) — the source of «العملاء غير النشطين» and «الذين تمت إعادة تنشيطهم».
- **`csReactivationRequests`** (number per Q19): `filter` (segment, region, inactive since), `customerIds[]`, `note`, `requestedByUserId`, `state`, `marketing {campaignId?, note, byUserId, at}` — the hand-off of §6.2 step 7 (Q18).
- **Share policy**: setting `cs.sharePolicy` — per data kind: who may view (`none | agent | manager`), who may send (`none | agent | manager`), and the list of fields served (Q3). Read by the services of the owning modules when they build the share DTO.

### 3.2 Reserved, not built (Q4, Q5)
- `csPointPolicies` (versioned rules: material, unit, points or halalas per kilogram, valid-from), `csPointLedger` (append-only: customer, pickup, weight, policy version, points, reward) — the «محرك احتساب نقاط ومكافآت» of §6.2. Nothing is created until the customer-app decision and the policy numbers exist.
- External realm for the company portal: `/api/portal/*`, its own users and session, DTOs built from the same share policy.

### 3.3 Core and other-module changes (shared files — listed again per slice in §9)
- `packages/shared`: roles `cs_manager`, `cs_agent` and the implied-role entries for `cs`; resources `cs.*`; notification types; settings group «خدمة العملاء»; number prefixes; schemas `schemas/cs*.ts`.
- `modules/crm` (Sales folder): a directory read for CS (search by phone, customer number, name — §6.6 step 1) returning the base fields only; customer creation by CS (Q9); the missing §6.8 lead fields and `conversationId` on the lead (Q10); `crm.organizationTypes` / lead type list (Q10).
- Read-only share functions in `modules/sales` (contracts, certificates, request status and Operations results) and `modules/finance` (last invoice and its state); later `modules/sustainability` (weights, certificates). Each returns only what the policy allows.
- App wiring: `app.ts` mount, `subscribers.ts`, `seed.ts` (+ `seedCs.ts`), `core/rbac/defaults.ts`, `router.tsx`, `AppShell.tsx`, `locales/ar/common.json`, the incoming-queue entries for the receiving departments, the two department smoke tests (CS row added in C1).

---

## 4. Workflows (core engine, editable in `/admin/workflows`)

### 4.1 Conversation — `cs_conversation` [CS §6.5]
| Code | Label (§6.5 verbatim) | Category | Meaning |
|---|---|---|---|
| `new` | جديد | open | registered, nobody answered yet |
| `in_progress` | قيد المعالجة | open | an agent holds it (set by assignment, self-take or the first reply) |
| `awaiting_reply` | بانتظار رد | waiting | waiting for the customer; the resolution clock pauses (Q6) |
| `transferred` | محال لقسم آخر | waiting | it has an open transfer; returns to «قيد المعالجة» when the result arrives |
| `completed` | مكتمل | done | the answer or action is recorded («نتيجة المعالجة» required) |
| `closed` | مغلق | done | closed after informing the customer (§6.7 step 9); the rating is recorded here when there is one |

A closed conversation is read-only. A new contact about the same matter is a new conversation of type «متابعة طلب سابق» linked to the old one — the spec lists no «معاد فتحه» state. «غير مصنف» may be closed directly with a note.

### 4.2 Transfer — `cs_transfer` [CS §6.7] (states per Q12)
CS creates it from a conversation (steps 1–5) → the receiving department is notified (step 6) and sees it in its queue → a member takes it or the department manager assigns it → the department records the result → CS is notified, informs the customer and closes (steps 8–9), or sends it back to the department with a reason. The department may return it as «ليست من اختصاص القسم» with a reason; CS then transfers to the right department with a new transfer and the first one counts against «من أول مرة». Only CS closes; the department never does (§6.7 step 9). Past `targetDate`, the follow-up owner, the CS managers and the receiving department's managers are told once (§6.12 «إشعارات… عند التأخير»).

### 4.3 Hand-off events (outbox)
`cs.conversation.created`, `cs.conversation.closed`, `cs.transfer.created` (payload names the target department, so OPS §2.1 «استقبال الطلبات من… خدمة العملاء» can open its own request on it), `cs.transfer.updated`, `cs.transfer.result_recorded`, `cs.transfer.returned`, `cs.transfer.closed`, `cs.transfer.overdue`, `cs.reactivation.requested`, `cs.customer.inactive`, plus the existing `crm.lead.*`. Unhandled events are parked and replayed when OPS / FIN / IT subscribe (DECISIONS §14.B).

---

## 5. Permissions [CS §6.12]

System roles `cs_agent` «موظف خدمة العملاء» and `cs_manager` «مدير خدمة العملاء», implied by membership / management of the department whose code is `cs` (same mechanism as Sales and Marketing; grants editable by the admin).

| Resource | cs_agent | cs_manager | Receiving department (member / manager) | executive | system_admin |
|---|---|---|---|---|---|
| `cs.conversations` | view the department inbox, create, reply, take an unassigned one, edit own (Q11) | all in department, assign and reassign, change priority | — | view | — |
| `cs.transfers` | create from a conversation he may edit, follow, send back, close | all in department | view those addressed to the department, take / assign, update state, add the result — nothing else | view | — |
| `cs.customers` (directory and the CS view of the file) | search, view the fields the policy gives agents, create a file (Q9) | the fields the policy gives the manager | — | view | — |
| `cs.share` (send an allowed attachment or datum to the customer) | per policy | per policy | — | — | — |
| `cs.shareLog` | own entries | department | — | view | — |
| `crm.leads` | create, view own referrals (as today) | view the department's referrals | Sales / «التنمية»: as today | view | — |
| `cs.inactive`, `cs.reactivation` | view | view, request a campaign | Marketing: the requests sent to it | view | — |
| `cs.dashboard`, `cs.kpi`, `cs.reports` | own figures | department, export | — | view all, export («حسب الصلاحية») | — |
| `cs.settings` (targets, lists, share policy) | — | lists and targets; **the share policy needs the executive or the admin** (Q3) | — | — | edit |

Enforced in the service whatever the grants say: CS never writes a contract, an invoice, a weight, a visit or any financial figure (golden rule 5); a receiving department never edits the conversation, the customer's messages or another department's transfer; internal notes, internal discounts, list prices and department discussions exist on no share DTO (§6.6, SAL §7.3); a record outside the caller's scope answers 404; every view of a contract or an invoice through CS, every download and every send is written to `csShareLog` and audited.

Sensitive fields (default deny, field rules): contract files, invoice amounts and files, the customer's bank and tax data (never served to CS at all), recipients in the share log.

---

## 6. Screens [CS §6.13 — ten outputs] and menu

Menu group **خدمة العملاء** for CS roles; «الوارد من خدمة العملاء» for members of the six receiving departments; executive: dashboard and reports read-only. All screens RTL, checked at 375 px and desktop.

| # | §6.13 output | Screen(s) and route | Slice |
|---|---|---|---|
| 1 | صفحة إدارة عملاء التطبيق والأفراد | `/cs/individuals` — individual customers: segment, region, quantity collected (when a source exists), last activity, last contact; the app columns say «بانتظار ربط التطبيق» (Q4) | C3 |
| 2 | صفحة إدارة عملاء الشركات والجهات | `/cs/organizations` — organizations with contacts, contracts by permission, requests and visits, weights, complaints | C3 |
| 3 | ملف موحد للعميل مرتبط بنظام CRM | `/cs/customers/:id` — the CS view of the one CRM file: basic data and contacts, conversations and complaints, then one tab per allowed data kind | C1 (basic), C3 (shared data) |
| 4 | شاشة موحدة لربط قنوات التواصل والمحادثات | `/cs/inbox` — list with filters (channel, type, state, priority, agent, overdue, unassigned), «محادثة جديدة» with customer search by phone / number / name and «إنشاء ملف عميل»; `/cs/conversations/:id` — thread, reply and call entry, attachments, customer card, transfers, log | C1 |
| 5 | نظام إدارة الشكاوى والاستفسارات والاقتراحات | the inbox filtered by type (`/cs/inbox?type=complaint` …), states, resolution, rating, repeated-complaint mark | C1 |
| 6 | نظام إتاحة بيانات العميل والمرفقات المسموح بمشاركتها | the «البيانات المتاحة» tabs of the customer file, «إرسال للعميل» with the channel, `/cs/share-log`; the policy screen in settings | C3 |
| 7 | نظام تحويل الطلبات إلى الأقسام المختصة | «تحويل إلى قسم» on the conversation, `/cs/transfers`, `/cs/transfers/:id`; `/incoming/cs` for the receiving departments | C2 |
| 8 | نظام إدارة العملاء المحتملين وتحويلهم للمبيعات والتنمية | «تسجيل عميل محتمل» on the conversation (the existing form and record), `/cs/leads` (referrals, state, outcome); `/cs/refer-lead` stays | C2 |
| 9 | نظام البريد الإلكتروني والاتصالات | call entry and follow-up task on the conversation (C1); compose email with allowed attachments, correspondence in the customer file (C3) | C1, C3 |
| 10 | لوحة تحكم ومؤشرات أداء وتقارير خدمة العملاء | `/cs` (home: my open conversations, overdue, transfers awaiting me), `/cs/dashboard` (twelve cards, each opening its list), `/cs/kpi`, `/cs/reports`, `/cs/inactive` | C1 (home), C4 |

---

## 7. Cross-cutting designs

### 7.1 KPI definitions [CS §6.11] (no target is seeded; the manager enters targets as versions)
| Code | Formula | Source |
|---|---|---|
| `cs.response_time` «متوسط زمن الاستجابة للعميل» | average of `firstResponseAt − receivedAt` | conversations |
| `cs.resolution_time` «متوسط زمن إغلاق الشكوى أو الطلب» | average of `completedAt − receivedAt`, waiting time on the customer shown apart (Q6) | conversations |
| `cs.within_target` «نسبة الطلبات المغلقة ضمن المدة المستهدفة» | completed on or before `resolveDueAt` ÷ completed that had a target | conversations; «لم تُحدد المدة المستهدفة» while Q6 is empty |
| `cs.satisfaction` «نسبة رضا العملاء» | per Q7 | ratings |
| `cs.new_customers` «عدد العملاء الجدد شهرياً» | customer files created in the month (all departments, with the CS-created share) | CRM |
| `cs.leads_referred` «عدد العملاء المحتملين المحولين للمبيعات والتنمية» | leads referred by CS in the month, per target | CRM leads |
| `cs.lead_conversion` «نسبة تحويل العملاء المحتملين إلى فرص فعلية» | CS leads that reached «فرصة قائمة» or «تم تحويله إلى عميل» ÷ CS leads referred | CRM leads |
| `cs.reactivated` «عدد العملاء غير النشطين الذين تمت إعادة تنشيطهم» | inactivity spells ended in the month | `csInactivity` |
| `cs.repeat_complaints` «عدد الشكاوى المتكررة» | per Q14 | conversations |
| `cs.first_time_right` «نسبة الطلبات التي تم تحويلها للقسم الصحيح من أول مرة» | transfers not returned as misrouted ÷ transfers (Q15) | transfers |

The twelve dashboard cards of §6.10 are counted with the same filter builders as the lists they open (test: card value = list total for an agent, the manager and the executive).

### 7.2 Jobs
Frequent: response and resolution overdue marks (once per conversation and target), transfer past its target date (once), follow-up reminders (core tasks). Daily: inactivity scan (Q8) — open a spell, notify the CS managers once, close a spell when activity returns.

### 7.3 Notifications (§6.12 «إشعارات تلقائية عند التحويل والتحديث والتأخير»)
`cs.conversation.assigned`, `cs.conversation.response_overdue`, `cs.conversation.resolution_overdue`, `cs.transfer.created` (to the receiving department), `cs.transfer.assigned`, `cs.transfer.updated`, `cs.transfer.result` (to the follow-up owner), `cs.transfer.returned`, `cs.transfer.sent_back`, `cs.transfer.overdue`, `cs.customer.inactive`, `cs.reactivation.requested` (to Marketing), `cs.reactivation.answered`, plus the existing lead types. A hygiene test asserts each is registered, titled in Arabic and emitted.

### 7.4 Export resources (§6.12 «تصدير التقارير بصيغتي Excel وPDF» — the spec names no report list; this one follows the dashboard rows, Q17)
`cs.report.conversations` (by channel, type, state, agent), `.complaints`, `.transfers` (by department, state, delay), `.leads`, `.response_times`, `.satisfaction`, `.customers` (new, by kind and segment), `.inactive_customers`, `.share_log`. Filters: period, channel, type, agent, department. Each row passes the caller's own view permission; exports are audited.

---

## 8. External integrations and adapter seams (manual entry works first)

| Channel (§6.4) | Adapter | Manual path until connected | Blocked by |
|---|---|---|---|
| WhatsApp Business | `ChannelAdapter { channel, verify(req), parseInbound(payload), send(message) }` in a registry; inbound through the webhooks function: signature check, raw payload stored, idempotent on the provider's message id, hand-off to the outbox | the agent registers the conversation and pastes or summarizes the messages; his reply is recorded as «أُرسل خارج النظام» | provider and official account (Q1) |
| Instagram, X, Snapchat | same interface, one adapter per platform | same; `platform` on the conversation | developer accounts and app review (as MKT M4); Marketing's replies to comments (MKT §2.5) meet here |
| البريد الإلكتروني الرسمي | the existing `MailboxProvider` (send) + an inbound adapter | compose → draft + `mailto:`, inbound mail typed in | mail provider (DECISIONS §20 Q5) |
| الرقم الموحد | `TelephonyAdapter` (call events → a `call` message with number, direction, duration) | the agent logs the call: summary, outcome, follow-up | telephony provider; recording policy (Q13) |
| التطبيق | app events API (collection request, rating) | none beyond a conversation with channel «تطبيق» | the customer-app decision (Q4) |
| الموقع الإلكتروني | a public form endpoint or chat widget → conversation | typed in with channel «الموقع الإلكتروني» | where the website is hosted and who maintains it |

Until a real adapter is registered the inbox says for each channel «إدخال يدوي — لم يُربط بعد». A sandbox adapter (non-production only) walks the inbound path in tests, as Marketing's does.

---

## 9. Slices (proposed — the spec has no phases)

Each slice ends with commits citing `[CS §6.x]`, API tests for every validation, transition and role (allowed and forbidden), seed data for every state, `docs/CS_COVERAGE.md` rows, a demo walk in `docs/CS.md`, the list of shared files touched and why, a green CI run, then a stop for approval.

| Slice | Builds | Key tests | Shared files touched |
|---|---|---|---|
| **C1** inbox and conversations | roles; conversations entered by hand on every channel with the fifteen §6.5 inputs; customer search by phone / number / name, link to the file or create one (Q9), earlier conversations of the same number; messages, replies recorded, calls with summary / outcome / follow-up task; assignment, self-take, reassignment with a reason; the six states, resolution, rating; targets as settings (empty until Q6); complaints / inquiries / suggestions views; the basic CS customer file; home page; adapter interface and registry with nothing in it | an agent of another department gets 404; an internal note is on no customer-facing output; messages have no update or delete route; «مكتمل» needs the resolution; a closed conversation is read-only; the same external id twice adds one message; no overdue mark while the target is unset | `packages/shared` (roles, resources, notifications, settings, prefixes, schemas), `core/rbac/defaults.ts`, `modules/crm` (CS directory read, creation by CS), `app.ts`, `seed.ts`, router, navigation, locale, the two smoke tests, `scripts/wt.mjs` + `docs/WORKTREES.md` (§11 item 1) |
| **C2** transfers and leads | transfer record and workflow; queues for the six departments; take / assign, state, result; send back, return as misrouted, close by CS only; target date and overdue notices; lead opened from a conversation with the §6.8 fields (Q10), CS department list of referrals with state and outcome | every transition with its stage log; a receiving department cannot edit the conversation or close the transfer; a department sees only its own transfers; result required; overdue told once; the lead keeps its conversation; first-time-right counts a misrouted return | `modules/crm` (lead fields), the incoming-queue navigation, grants of the receiving departments' roles, `subscribers.ts` |
| **C3** customer file and sharing | individuals and organizations pages; share policy and its settings screen; share DTOs from Sales and Finance (contract, last invoice and state, last visit and result, requests and their state, weights, certificates, earlier complaints); «إرسال للعميل» with the log; view / download / send log; email composed from the conversation through `core/email` | a field outside the policy is absent from the response (not hidden in the UI); an agent without the send right gets 403; every view of a contract or invoice writes a log row; no internal discount, list price or discussion on any CS response; the share log has no update or delete route | `modules/sales`, `modules/finance` (read-only share functions), `packages/shared` (policy setting) |
| **C4** dashboard, KPIs, reports, inactive customers | the twelve cards with drill-downs; ten KPIs with targets as versions; report resources; inactivity scan, alert and list; reactivation request to Marketing and reactivated count; sandbox channel adapter | card value = list total per role; KPI formulas on fixed data; a spell opens once and closes on activity; the executive reads and cannot write | `modules/marketing` (receives the reactivation request — Q18), `packages/shared` |
| later, outside these slices | app customers flow, points and rewards, automatic certificates (Q4); company portal (Q5); real channel adapters (Q1) | — | — |

---

## 10. Questions for the owner — options and my recommendation

| # | Question | Options | Recommendation (used if you say "go with the recommendations") | Blocks |
|---|---|---|---|---|
| 1 | **Channels** (§6.4, §6.9): WhatsApp Business, social DMs, email, the unified number, the app, the website. No provider is chosen | (a) manual entry on every channel now, with the adapter interface, the webhook path and a sandbox; nothing connected. (b) the same, plus one real channel in these slices. (c) wait for providers before building the inbox | **(a)**, as you lean. The inbox, the customer link, transfers and KPIs do not depend on a provider, and the adapter fills the same fields later. When a provider is named, connect in this order: email (the adapter already exists), WhatsApp, the unified number, social DMs. Tell me if any provider is already contracted | C1 seams |
| 2 | **Transfers to departments not built yet** (§6.7: Operations, Finance, IT — and Sales, «التنمية», Marketing) | (a) one generic transfer record owned by CS, with a thin stage each receiving department sees in its own incoming queue. (b) reuse the tickets module. (c) reuse department discussions on the conversation | **(a)**. A ticket (EP §9) is an employee's request: only the requester closes it, the rating is the employee's, its Finance and Procurement targets are hidden because they are the FIN §3 / PRC §2 request itself (DECISIONS §8), and it has no customer, target date or result-to-customer. A discussion has no priority, target date or result. The transfer carries exactly the thirteen §6.7 fields, the same for all six departments, and OPS / FIN / IT take the stage over through the outbox event when they are built. Leads keep going through the CRM lead record, not through a transfer | C2 |
| 3 | **Data shared with CS** (§6.6): which fields are visible or sendable, and the log | a policy per data kind, editable in settings; defaults below | Defaults I propose — **confirm or change each line**: *basic data and contacts* — agent views; *contract* — agent views number, type, start and end dates, state and schedule dates; the signed file and its attachments: manager views and sends; *last invoice* — agent views number, issue date, due date, total and collection state; the invoice file: manager sends; lines and payments not shown; *last visit, collection requests, service state* — agent views date, state and result; *weights* — agent views totals by material and date; *certificates and reports marked shareable* — agent views and sends; *earlier complaints* — agent views; *Sales communication log* — date, method and author only, no text; *never*: internal notes, discounts, list and previous prices, department discussions, tax and bank data. Log: every view of a contract or invoice, every download and every send, append-only, with channel and recipient. The policy itself is changed by the executive or the admin, not by the CS manager | C3 |
| 4 | **App customers, points and rewards** (§6.2). The customer-app decision is still open | (a) build now what needs no app: the individual customer file and page, segment and region, conversations, inactivity, reactivation; **reserve** the points model; registration, collection requests, auto-routing, weighing, points, automatic certificates and in-app rating wait. (b) also build the points engine now with manual entries. (c) design an app-events API now | **(a)**. There are no pickups for individuals in the system yet and no policy numbers, so a points engine would count nothing. The model is reserved in §3.2 and the rows stay in the coverage table until you decide the app question (same question as MKT Q2) | later slice |
| 5 | **Company portal** (§6.3 «حساب أو بوابة للشركات») | (a) later, in its own slice after Finance phase 2 and Operations. (b) now, with what exists (contracts, invoices recorded by Finance, certificates) | **(a)**. It is a second user realm (`/api/portal/*`, its own login and sessions) and most of what it would show — requests, visits, weights, issued invoices — does not exist yet. The C3 share DTOs are written so the portal can serve the same ones | later slice |
| 6 | **Target response and resolution times** (§6.5, §6.10, §6.11) | settings, values from you | I need: the target time to first reply and to resolution, **per priority** (عالية / متوسطة / منخفضة) — and per type if complaints differ; whether the clock runs in calendar time or only in CS working hours, and those hours; whether time waiting for the customer counts. Recommendation on the mechanics only: per priority, working hours from a setting, waiting on the customer excluded and shown apart; default target date of a transfer from the same table. **While the values are empty nothing is marked late and the cards say «لم تُحدد المدة المستهدفة»** | C1 settings, C4 cards |
| 7 | **Satisfaction rating** (§6.5 «تقييم الخدمة», §6.10 «متوسط تقييم الخدمة», §6.11 «نسبة رضا العملاء») | scale; who records it; formula | 1–5 as on tickets (DECISIONS §8). Until a channel or the app can ask the customer, the agent records what the customer said, and the rating carries «سُجّل بواسطة الموظف» so it can be told apart later. The card shows the average; the KPI is the share of ratings of 4 or 5 — **confirm the threshold**. A rating is optional at close | C1, C4 |
| 8 | **Inactive customers after 60 days** (§6.2): what counts as activity before Operations and the app exist | (a) operational and commercial activity only: a pickup or visit completed at the Operations stage of a Sales request, a contract schedule entry marked done, weights recorded for the customer, an invoice issued. (b) also any contact from the customer. (c) nothing until Operations exists | **(a)**, as a setting (`cs.activityKinds`) so collection requests and app orders are added when they exist. A phone call or a complaint is not recycling activity; it is shown beside it as «آخر تواصل». Applies to customers with status «عميل نشط» or «عميل متعاون»; 60 is the setting `cs.inactiveAfterDays`. The CS managers are told once per spell | C4 |
| 9 | **A customer file created by Customer Service** (§6.4 «إنشاء ملف عميل جديد»). A CRM file needs an owner and a department; today both are Sales | (a) CS creates the file, owned by the CS department with the agent as owner and source «خدمة العملاء»; Sales takes ownership when a lead on it is converted or the manager transfers it. (b) CS never creates files: the conversation keeps the typed contact until Sales registers the customer | **(a)**. Individuals and complainants are not Sales prospects and would never get a file under (b). The duplicate check stays; on a match CS is shown the existing file instead of «مسجلة لدى موظف آخر» | C1 (touches `modules/crm`) |
| 10 | **«نوع الجهة» of a lead** — the open decision SAL §4.1 (حكومي / خاص / عام) vs CS §6.8 (فرد / شركة / جهة حكومية / جمعية / مؤسسة) | (a) the lead gets its own field with the CS §6.8 list (setting `crm.leadEntityTypes`); the customer keeps the SAL list; «فرد» makes an individual file on conversion and Sales picks the organization type. (b) one merged list for both | **(a)** — both specs stay verbatim. It also gives Marketing's lead KPI the company / individual split it lacks (DECISIONS §25 M3 note). Region, city and «مصدر العميل» are added to the lead with it | C2 (touches `modules/crm`) |
| 11 | **Who sees which conversation, and distribution** (§6.4 «توزيع المحادثات») | (a) every agent sees the department inbox; the manager assigns, an agent may take an unassigned one. (b) agents see only their own. (c) automatic round-robin | **(a)** — the customer who calls back reaches whoever answers. Automatic distribution can be a setting later, when channels deliver messages by themselves | C1 |
| 12 | **States of a transfer** — §6.7 asks for «حالة الطلب» but lists none | (a) the §6.5 list without «محال لقسم آخر»: جديد / قيد المعالجة / بانتظار رد / مكتمل / مغلق, plus one provisional state «معاد إلى خدمة العملاء» for a wrong department. (b) the eight ticket states | **(a)**. «مكتمل» = the department recorded the result; «مغلق» = CS informed the customer and closed. The added label is «مؤقت حتى اعتماد المالك» | C2 |
| 13 | **«تسجيل المكالمات»** (§6.4, §6.9 — «وفق الإمكانات التقنية والسياسات المعتمدة») | (a) a written log of each call: summary, outcome, notes, follow-up. (b) audio recording | **(a)**. Audio needs a telephony provider, a retention rule and telling the caller; nothing of that is decided | C1 |
| 14 | **«الشكاوى المتكررة»** (§6.11) has no definition | (a) a complaint the agent links to an earlier complaint of the same customer; the form suggests that customer's complaints of the last N days (setting, empty until you give N). (b) automatic: same customer and same topic within N days, which needs a topic list | **(a)** — no list or number is invented; (b) can follow when the manager has a topic list | C1 field, C4 KPI |
| 15 | **«من أول مرة»** (§6.11) | (a) a transfer counts as wrong when the receiving department returns it as not theirs, or CS cancels it to send it elsewhere. (b) the manager marks wrong transfers by hand | **(a)** | C2 |
| 16 | **«تصنيف العملاء حسب الشريحة والمنطقة والكمية المجمعة»** (§6.2) | segment list; quantity bands | Segment: the five of MKT §2.2 already in the system (الأسر والأفراد / المجمعات السكنية / المدارس والجامعات / المطاعم / الشركات والمصانع), one list for both departments. Region: the file's field. Quantity: shown as a figure once weights are linked to customers; **bands only if you give them** | C3 |
| 17 | **Reports** — the spec asks for export but names no list | the nine resources of §7.4 | as listed, following the dashboard rows; say which are missing | C4 |
| 18 | **Reactivation with Marketing** (§6.2 step 7) | (a) the CS manager sends Marketing a request with the selection (segment, region, inactive since, the customers); Marketing answers with the campaign; a customer who is active again closes the spell. (b) only a list CS exports by hand | **(a)**. Contact data is not exported by the request; Marketing reads the list on screen under its own permission | C4 (touches `modules/marketing`) |
| 19 | **Numbers.** `CSR` is taken by «بيع حاويات» | conversation `CNV-YYYY-#####`, transfer `TRF-…`, reactivation request `RAC-…` | as listed — say so if the department already uses other codes | C1 |

---

## 11. Things I will do differently from the prompt, or that need your eye
1. **`pages/cs/` has two owners.** `scripts/wt.mjs` and `docs/WORKTREES.md` list `apps/web/src/pages/cs/` under Sales (for `ReferLeadPage.tsx`, the only file there) and under CS. I propose that the folder belongs to CS only from C1 and the Sales row drops it; the page, its route and its locale keys stay as they are. Until you agree, CS does not edit that file.
2. **Sustainability is not on `origin/main` yet.** `sustainability-su4` says it was approved on 2026-12-01, but `origin/main` is still at the Marketing merge. That branch changes `modules/crm` (lead origin fields, the «التنمية» leads inbox) and adds DECISIONS §26. C1 does not depend on it; C2 does, so C2 starts after it is merged and `wt:sync cs` has run. The CS decisions will be **§27**.
3. **There is no `SUS_PLAN.md` in this folder** for the same reason; I read it from the `sustainability-su4` branch without checking it out.
4. **A lead is still referred at creation.** §6.8 lists «جديد» and «تم التواصل» before «محال للقسم المختص», which reads as CS holding a lead before referring it. The record Sales built refers on creation and that stays; what CS did before referring is in the conversation the lead came from.
5. **Targets in minutes or hours are computed by the CS service**, not by the workflow engine, whose stage deadlines are in business days.
6. **CS reads other departments' data only through functions those modules export** (C3), so C3 touches the Sales and Finance folders with read-only code; each file is listed in the slice report.
7. **Operations data is thin today**: «آخر زيارة ميدانية» and «الأوزان» come from the Operations stage on Sales requests (and Sustainability receipts after its merge). The tabs show what exists and say what waits for the Operations module.

---

## 12. Acceptance
`docs/CS_COVERAGE.md` carries one row per bullet of CS §6.1–§6.13 (Arabic verbatim → implementation → test → status). Rows that wait name what they wait for (the app, the portal, a channel provider, the Operations or Finance module, an owner's value). Nothing is dropped silently, and nothing is deployed (DECISIONS §1).
