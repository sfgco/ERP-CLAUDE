# Legal Affairs [LEG] — plan, data model, the two-way email link and open questions

Written 2026-12-07 on `legal-l1` from the whole `# LEG — الشؤون القانونية` chapter of `docs/SPECS.md` (§1–§3, numbered by us — the owner's PDF «متطلبات تطوير قسم الشؤون القانونية» has no section numbers; `docs/specs/originals/legal.pdf`), the owner's four answers of 2026-12-07 (a–d below, decisions, not provisional), `CLAUDE.md`, `docs/WORKTREES.md`, `docs/DECISIONS.md` (§3, §4, §20, §29 Q4 the segregation rule, §32) and the platform pieces this module reuses (§2). The owner approved the recommendations in advance (prompt of 2026-12-07, `docs/prompts/legal.md`); every other answer is recorded in DECISIONS §33 as «مؤقت حتى اعتماد المالك».

Conventions: Arabic labels in «…» are verbatim from the spec and go into the `ar` locale unchanged. Everything the spec leaves to the owner (the representative's addresses, alert days, size limits beyond the platform's defaults) is a setting that **ships empty**; nothing is emailed, flagged or alerted on an empty rule. The department code is `legal` («الشؤون القانونية»). Sample data is invented; no real name, address, email, phone, case or document enters the repository — the walk's representative address is a reserved example domain typed during the walk, never seeded.

**The owner's answers (2026-12-07 — decisions):**
- **a)** The legal side is **both**: an internal legal officer with an account, who sees every request of the four departments and works and replies inside the platform, **and** an external legal representative (a lawyer or a firm) who receives requests by email and replies from his own email without logging in.
- **b)** «الحوكمة» and «تطوير الأعمال» are independent departments. They are added to the organization structure in the demo seed; HR adds the real ones in the org chart.
- **c)** The cooperative's email system is not known yet. The two-way link is built behind an adapter: outgoing mail through the platform's email port with a visible dev outbox; incoming replies and attachments through an inbound port with a dev simulator for a representative's reply. Every message is matched to its request by the request number **and** a per-request reply token. Replies are accepted only from the configured representative addresses; anything unmatched or from an unknown sender goes to «ردود غير مطابقة» for the internal legal officer to attach or discard — never attached automatically. The real provider is an open decision (IT names the cooperative's email system; it waits for staging, DECISIONS §1).
- **d)** The executive does **not** see legal requests: only Legal and the sending department. Each of the four departments sees only its own requests («كل قسم فقط يظهر له خانته»).

Three rules run through the whole plan:
- **One number carries everything.** A legal request is one record `LEG-YYYY-#####`; every email out, every reply in, every attachment and every document version hangs on that number (§1.3 «ربط جميع المراسلات برقم الطلب الأصلي»). Nothing is re-created when it is edited, resent or answered.
- **History is append-only.** Versions, messages, the request's log and the raw inbound mails are inserted, never updated or deleted (only a message's delivery state and an inbound's match state move forward); a file of a legal request can never be deleted (§1.6, §1.8).
- **Content stays inside the circle.** Only Legal and the sending department read a request. Audit rows, notifications to others and export logs carry the number, the state and the version — never the title, the details, a reply or a file name — so neither the executive nor the system admin reads content through a side door (answer d).

## 1. Scope

In scope (§1–§3 and answers a–d): the legal request form of §2 for the four departments; sending it, with its documents, to the representative's email from the platform; receiving his replies and attachments by email into the request automatically; the internal legal officer's work and replies inside the platform; the four states of §3; editing documents and resending from the department, with every previous version kept; notifications to the department on every legal reply; the archive with search and retrieval; a plain summary of counts by status; registers on the export builder; the dev outbox and the reply simulator until the real provider exists.

Out of scope (and where it lives or waits): the real mail provider and its inbound webhook (IT names the system — open decision, staging, DECISIONS §1); legal cases, court sessions, power-of-attorney registers, contract repositories of other departments (no spec asks for them here); KPIs and targets (the spec names none — counts only); paying the representative (Finance's request, FIN §3, as any other supplier invoice); the real «الحوكمة» and «تطوير الأعمال» departments (HR, org chart).

## 2. Platform pieces reused (read, never copied)

| Piece | Where | Used for |
|---|---|---|
| Org structure | `core/org/model.ts` (`Department` with a free `code`), `core/auth/model.ts` (`User.departmentId`), `core/tasks/jobs.ts` `departmentManagerUserIds` | «الإدارة المرسلة — تلقائي حسب حساب الموظف»; who manages a department; the four departments by code (setting, Q5) |
| Implied roles | `packages/shared/src/permissions.ts` `DEPARTMENT_MEMBER_IMPLIED_ROLES` / `DEPARTMENT_MANAGER_IMPLIED_ROLES` (DECISIONS §20) | `legal_officer` for every member of `legal`, `legal_manager` for its manager |
| Numbering | `core/numbering/service.ts` `nextNumber`, `packages/shared/src/numbering.ts` | `LEG-YYYY-#####` «رقم الطلب — تلقائي من النظام» |
| Files | `core/files/` (presigned upload, `claimAttachments`, download with record access), `core/access/registry.ts` (`registerRecordAccess`, `registerRecordLock`, `registerSensitiveOwnerType`) | attachments of requests, versions and replies; access only for the circle; files locked forever; every download audited |
| Email port | `core/email/service.ts` (`MailboxProvider`, `OutgoingMail`, `mailboxProvider()` — the department-mailbox seam of DECISIONS §20 Q5, disabled until a provider exists) | the representative's mail goes out through it the day IT connects a provider; until then the module's dev outbox (outside production) or «بانتظار ربط البريد» (in a deployed stage) |
| Notifications | `core/notifications/service.ts` `notify`, `packages/shared/src/notifications.ts` | §1.7 and the officer's queue |
| Audit | `core/audit/service.ts` `recordAudit` | every write, metadata only (§5.4) |
| Settings | `packages/shared/src/settings.ts`, `core/settings/service.ts`, `core/settings/routes.ts` | group «الشؤون القانونية», edited only from Legal's own page (§5.4) |
| Export builder | `core/export/service.ts` `registerExportResource`, `/export` | the two registers (§7.3) |
| Jobs | `core/jobs/registry.ts` `registerJob` | the no-reply alert (empty days) |
| Business days | `core/dates/businessDays.ts` | the alert counts business days (Fri–Sat weekend, holidays) |
| Arabic search | `packages/shared/src/arabic.ts` (normalisation) | §1.8 search |
| HR employees | `modules/hr/service.ts` `createEmployee` (seed only) | the demo's people in the new departments |

Nothing in another department's folder is changed. Shared files touched are listed per slice (§9).

## 3. Data model (all in `modules/legal/`, schemas in `packages/shared/src/schemas/legal.ts`)

**3.1 `legalRequests` — the request [§2, §3].** `number` («رقم الطلب»: `LEG-YYYY-#####`, unique), `departmentId` («الإدارة المرسلة»: the sender's own department at sending, never chosen), `requesterUserId` and `requesterNameAr` («اسم مقدم الطلب»: the name at sending, a snapshot of the issued document), `sentAt` («تاريخ الإرسال»), `type` («نوع الطلب»: «مراجعة عقد، استشارة قانونية، صياغة عقد، مراجعة خطاب، أخرى» verbatim) and `typeOther` (the words of «أخرى», Q29), `title` («عنوان الطلب»), `details` («تفاصيل الطلب»), `attachmentIds` («المرفقات» — the current version's files), `priority` («الأولوية»: «عادي، عاجل»), `state` («حالة الطلب»: «مرسل، قيد المراجعة، يتطلب تعديلًا، مكتمل»), `version` (the current version number), `replyToken` (the per-request token of answer c, `R-` + 8 characters, shown only to Legal), `reviewerUserId` (the internal officer who started the review), `firstReplyAt` / `lastReplyAt` / `replyCount` («تاريخ الاستلام»: when legal replies arrived — Q17), `lastSentAt` (the last send or resend), `completedAt`, `alertedVersion` (the no-reply alert sent once per version), `searchText` (normalised Arabic of number, title, details, the words of «أخرى» and every reply's text, for §1.8). No soft delete: a legal request is never deleted (Q12).

**3.2 `legalVersions` — «سجل التعديلات», append-only [§1.6, §3].** One row per version: `requestId`, `version` (1 = the original), the version's `type`, `typeOther`, `title`, `details`, `priority`, the **full set** of `attachmentIds` of that version, `changeNote` («التعديلات»: what was changed, required from version 2), `kind` (`original` | `resend`), `byUserId`, `byNameAr` («اسم الموظف»), `at` («تاريخ التعديل»). The previous files stay attached to their versions and downloadable («النسخ السابقة»).

**3.3 `legalMessages` — the correspondence, append-only [§1.1–§1.3, §3 «الرد القانوني»].** `requestId`, `number`, `version`, `direction` (`out` | `in`), `kind` (`request` — the first email; `resend` — the email of a modified version; `send_again` — the officer sent the same version again; `representative_reply` — a reply from the representative's email; `officer_reply` — the internal officer's reply inside the platform), `from`, `to[]`, `subject`, `bodyText`, `attachmentIds`, `inboundId` (the raw mail a reply came from), `attachedManually` (from «ردود غير مطابقة»), `byUserId` / `byNameAr` (the employee who sent or attached it), `delivery` (out: `sent` | `queued` «بانتظار ربط البريد» | `failed` | `no_recipient` «لا يوجد عنوان للممثل القانوني»; in: `received`; officer: `recorded`), `provider`, `error`, `at`. A message is never changed: «إرسال مرة أخرى» adds a new `send_again` row with its own delivery, so a `queued` or `failed` row stays as it was.

**3.4 `legalInbound` — every mail that reached the inbound port, append-only.** `messageId` (unique — the same mail delivered twice is stored once), `from`, `to[]`, `subject`, `bodyText`, `attachmentIds`, `receivedAt`, `source` (`dev_simulator` | `provider`), `simulatedBy`, `match` (`matched` | `unmatched` | `attached` | `discarded`), `reason` for an unmatched mail (`unknown_sender` «المرسل ليس من عناوين الممثل القانوني», `no_reference` «لا تحمل الرسالة رقم الطلب ورمز الرد», `unknown_request` «رقم الطلب غير موجود», `token_mismatch` «رمز الرد لا يطابق الطلب»), `requestId`, `decidedBy`, `decidedAt`, `decisionNote`. The match state moves forward only (unmatched → attached / discarded).

**3.5 `legalEvents` — the request's log, append-only.** `requestId`, `type` (`created`, `mail_sent`, `mail_queued`, `mail_failed`, `mail_no_recipient`, `review_started`, `reply_received`, `reply_attached`, `officer_replied`, `changes_requested`, `resent`, `completed`, `sent_again`), `from` / `to` (states), `version`, `note`, `byUserId`, `byNameAr`, `at`.

**3.6 Settings (group «الشؤون القانونية», edited from `/legal/settings` by the legal manager only).** `legal.representativeEmails` — «عناوين البريد الإلكتروني للممثل القانوني» (**empty** — the owner's value; up to ten addresses); `legal.mailboxAddress` — «عنوان بريد الشؤون القانونية في المنصة» (the From of outgoing mail and the inbound address; **empty** until IT names the system); `legal.senderDepartmentCodes` — «رموز الإدارات المرسلة» (`governance`, `business_development`, `finance`, `hr` — provisional, so the real codes HR gives can be set, Q5); `legal.noReplyAlertDays` — «التنبيه عند تأخر الرد القانوني (أيام عمل)» per priority (**empty**); `legal.maxAttachmentMb` — «الحد الأعلى لحجم المرفق (ميغابايت)» (**empty** — the platform's own limit applies).

**3.7 The two ports (`modules/legal/mail.ts`).** *Outbound* — `deliver(mail)`: when the platform's mailbox provider is enabled (`core/email` `mailboxProvider().enabled`) the mail goes through it (`provider` = its name); outside production, without a provider, the **dev outbox** adapter records it as sent (`provider` = `dev-outbox`) and the outbox screen shows it; in a deployed stage without a provider it stays `queued` «بانتظار ربط البريد» and Legal is told. The mail carries the request's number and reply token in its subject (`LEG-2026-00001 · R-K7Q2M9XP · <title>`) and a footer asking the representative to keep them when replying. *Inbound* — `receiveInbound(mail)`: the one function both the dev simulator and the future provider webhook call: store the raw mail (idempotent on `messageId`), find the number (`LEG-\d{4}-\d{5,}`) and the token (`R-[A-Z0-9]{8}`) in the subject, then the body; check the sender against `legal.representativeEmails`; match only when the sender is configured, both references are present, the number exists and the token is that request's; otherwise «ردود غير مطابقة» with the reason. The webhook itself (signature check, raw payload, idempotency) is written when IT names the provider (Q27).

## 4. Workflow and states — §3 «حالة الطلب»

The four states verbatim: **«مرسل»** (`sent`), **«قيد المراجعة»** (`under_review`), **«يتطلب تعديلًا»** (`needs_changes`), **«مكتمل»** (`completed`). Category: the first three are open, «مكتمل» is done and final (Q11).

| From → to | Who moves it | How |
|---|---|---|
| — → «مرسل» | the sending department | «إرسال» on the form: the request, version 1, and the email to the representative (§1.1) |
| «مرسل» → «قيد المراجعة» | **a reply arriving** (the representative's matched reply, or one attached from «ردود غير مطابقة»), or **the internal officer** («بدء المراجعة», or a reply without an outcome) | automatic on the reply; a click for the officer |
| «مرسل» / «قيد المراجعة» → «يتطلب تعديلًا» | **the internal officer** only | «يتطلب تعديلًا» with the changes required (required text), recorded as his reply to the department |
| «مرسل» / «قيد المراجعة» / «يتطلب تعديلًا» → «مكتمل» | **the internal officer** only | «مكتمل», only when the request has at least one legal reply (the representative's or the officer's) or the officer writes the final reply in the same step (Q10) |
| «مرسل» / «قيد المراجعة» / «يتطلب تعديلًا» → «مرسل» | **the sending department** (the sender or its department manager) | «تعديل وإعادة إرسال»: a new version with what was changed, and the email of the modified version to the representative (§1.5, §3) |
| «مكتمل» → anything | nobody | final; a late reply is still attached and told, the state stays (Q11) |

A reply arriving never decides the outcome by itself: the representative's email cannot carry a state reliably, so the internal officer reads it and records «يتطلب تعديلًا» or «مكتمل» (Q9). Every move writes `legalEvents`, the audit row (metadata only) and the notifications of §6.

## 5. Permissions and segregation

### 5.1 Roles
`legal_officer` «الموظف القانوني» — implied for every active member of the department `legal` (the `DEPARTMENT_MEMBER_IMPLIED_ROLES` mechanism). `legal_manager` «مدير الشؤون القانونية» — implied for its department manager; everything the officer does plus Legal's settings and the representative's addresses. No grant for the executive or the system admin. The senders hold no role: who may send is decided by department membership against `legal.senderDepartmentCodes` (Q5–Q8).

### 5.2 Who does what

| Actor | May | May not |
|---|---|---|
| A member of «الحوكمة» / «تطوير الأعمال» / «المالية» / «الموارد البشرية» | send a legal request (his department and name are filled from his account); read **his own** requests, their replies, versions and files; edit and resend his own request while it is open (Q6–Q8) | read another member's request (unless he manages the department), another department's requests, the outbox, «ردود غير مطابقة», the reply token, the settings |
| The department manager of one of the four | everything a member may, plus read **every** request of his department and edit and resend any of them (Q7, Q8) | read another department's requests |
| «الموظف القانوني» (Legal) | read every request of the four departments; start the review; reply inside the platform with documents; record «يتطلب تعديلًا» and «مكتمل»; send the email again; the dev outbox and the reply simulator (outside production); «ردود غير مطابقة» — attach to a request or discard with a reason; the summary and the registers (export) | send a request on a department's behalf; edit a department's request or its documents; delete anything; change the representative's addresses |
| «مدير الشؤون القانونية» | everything the officer may, plus Legal's settings (the representative's addresses, the platform address, the sending departments — chosen by name from the org chart, stored as codes —, the alert days, the size limit) | as the officer |
| Any other employee (e.g. Sales) | nothing in Legal — opening a Legal page: «الطلبات القانونية للشؤون القانونية والإدارات المرسلة فقط: الحوكمة وتطوير الأعمال والمالية والموارد البشرية»; sending: «إرسال الطلبات القانونية متاح لإدارات الحوكمة وتطوير الأعمال والمالية والموارد البشرية فقط» (the departments named from `legal.senderDepartmentCodes`; owner's walk, point 5a) | — |
| «الإدارة التنفيذية» | nothing in Legal (answer d) — every route answers 403 with the reason; files 403 | read any request, reply, file or count |
| System admin | users and roles as today; the core settings list shows Legal's settings read-only | read requests, replies or files; edit Legal's settings from the admin page (refused with the page to use, as Finance's — §5.4) |
| The external representative | receives the request by email and replies from his email (no account) | log in; his reply is accepted only from a configured address and with the number and token |

Checks key on role codes and department membership in the services, never on grants alone; a request outside the caller's circle answers 404; **every write checks the right before the body (403 before 400)**; every refusal says why in Arabic.

### 5.3 Segregation of duties
1. The department writes the request and its versions; Legal never edits a department's text or files — it replies, records the outcome and asks for changes.
2. Legal records the outcome; the department cannot mark its own request «مكتمل» or «قيد المراجعة».
3. A mail is never attached to a request by the system unless it came from a configured address with both references; the officer's manual attachment records who attached it, when and why (answer c).
4. Only the legal manager changes where requests are emailed; the change is audited and every legal member is told (§6).

### 5.4 Content stays inside the circle (answer d)
- Record access (`legal_request`, `legal_inbound`) is registered by the module: Legal, the requester, and the managers of the request's department. Files are **sensitive** (every download audited) and **locked** (never deleted).
- Audit rows for Legal record `resource`, `resourceId`, number, state, version and counts — never the title, details, reply text or file names. Export audit rows carry the filters (dates, department, type, status), never a search text.
- No domain event carries content; the module notifies directly after the write.
- `core/settings/routes.ts` refuses Legal's group from the admin page, as it refuses Finance's: «إعدادات الشؤون القانونية تُعدَّل من صفحة «إعدادات الشؤون القانونية» بصلاحية مدير الشؤون القانونية».
- Department users never see the reply token (it is cut from the subjects they see) or the raw inbound mails.

## 6. Notifications

| Type | When | To |
|---|---|---|
| `legal.request.received` «طلب قانوني جديد» | a request is sent | Legal |
| `legal.request.resent` «نسخة معدلة من طلب قانوني» | the department resends | Legal |
| `legal.reply.received` «وصول الرد القانوني» (§1.7) | a representative's reply is matched or attached, or the officer replies | the requester and his department's managers; Legal too when the reply came from the representative |
| `legal.request.changes_requested` «الطلب القانوني يتطلب تعديلًا» | the officer records it | the requester and his department's managers |
| `legal.request.completed` «اكتمل الطلب القانوني» | the officer records it | the requester and his department's managers |
| `legal.reply.unmatched` «رد غير مطابق بانتظار المراجعة» | a mail lands in «ردود غير مطابقة» | Legal |
| `legal.mail.not_sent` «لم يُرسل الطلب إلى الممثل القانوني» | no address, the provider failed, or the mail waits for the provider | Legal |
| `legal.request.no_reply` «تأخر الرد القانوني» | the alert days of the priority passed with no reply since the last send (only when the owner sets them) | Legal |
| `legal.settings.changed` «تغيير عناوين الممثل القانوني» | the representative's addresses or the platform address change | Legal |

The body of a notification carries the number and the title (its readers are the circle).

## 7. Archive, search, summary, reports

### 7.1 Archive and search [§1.8]
Every request, version, message and inbound mail is kept; nothing is deleted. `/legal/requests` searches by **number**, **department**, **type**, **status**, **priority**, **dates** (sent from / to) and **text** (title, details, the words of «أخرى», every reply's text; Arabic normalised: أ إ آ → ا، ة → ه، ى → ي، tashkeel removed). Each row opens the request with its versions, correspondence and files («الاسترجاع»). Legal searches all four departments; a sender searches his circle.

### 7.2 Summary of counts
`/legal` — counts by status (the four), by department × status, by type, the open urgent ones and the mails waiting in «ردود غير مطابقة»; every count opens the list it counts. No KPI, no target, no average time (the spec names none). Senders see the same counts for their circle on their list page.

### 7.3 Reports — the core export builder (`legal.reports`: export for Legal only)
- «سجل الطلبات القانونية» (`legal.report.requests`): number, department, requester, sending date, type, title, priority, status, current version, replies, first and last reply dates, completion date.
- «سجل المراسلات القانونية» (`legal.report.correspondence`): number, direction, kind, from, to, date, delivery state, version, attachments count (no body).
Filters: period, department, type, status. Excel and the printable page.

### 7.4 The no-reply alert (`legal.noReplyAlerts`, daily)
While `legal.noReplyAlertDays` is empty for a priority, nothing happens. Once set, an open request with no legal reply since its last send for more than the days (business days) tells Legal once per version.

## 8. Screens and menu (group «الشؤون القانونية»)

| Screen | Who | What |
|---|---|---|
| `/legal` «ملخص الطلبات القانونية» | Legal (every department), senders (their circle's counts) | the counts of §7.2, each opening its list |
| `/legal/requests` «الطلبات القانونية» | Legal (all four departments), senders (their circle) | the archive: filters and search of §7.1, counts by status at the top |
| `/legal/requests/new` «طلب قانوني جديد» | senders | the §2 form: the automatic fields shown read-only (number on sending, department, name, date), type, title, details, attachments, priority; «إرسال» |
| `/legal/requests/:id` | the circle | the §2 and §3 fields; the current documents; «الرد القانوني» and the correspondence (out and in, with files); «سجل التعديلات» (every version with its files, who and when); the log; the actions open to the viewer (Legal: start the review, reply, «يتطلب تعديلًا», «مكتمل», send again; the department: «تعديل وإعادة إرسال») |
| `/legal/requests/:id/edit` «تعديل وإعادة إرسال» | the requester, his department's managers (open requests) | the whole new version prefilled from the current one, the current files kept unless removed, «التعديلات» required |
| `/legal/unmatched` «ردود غير مطابقة» | Legal | the mails with their reason; attach to a request (by number) or discard with a reason |
| `/legal/outbox` «البريد الصادر» | Legal | every mail out with its delivery state; outside production, «محاكاة رد الممثل القانوني» sits on the request page (from and subject prefilled with the number and token — both editable, so an unmatched mail can be tried too — text, files) |
| `/legal/reports` «تقارير الشؤون القانونية» | Legal | the two registers (§7.3) |
| `/legal/settings` «إعدادات الشؤون القانونية» | Legal (read), the legal manager (edit) | the five settings of §3.6, «مؤقت حتى اعتماد المالك» |

Arabic-first, right-to-left; the form, the list and the request page usable on a phone.

## 9. Slices

Stacked branches `legal-l1` → `legal-l4`, each from the previous one; each pushed after `pnpm wt:check legal`; CI is not awaited between slices (owner's instruction) and every branch is green before the final report; nothing is merged into `main`. Each slice lists every shared file it touched and why, and adds one line to the build log (§13).

**l1 — the department, the request and the email out [§1 intro, §1.1, §1.3, §1.4, §2; answers a, b, d]**
Builds: the shared vocabulary at once (the schema file, the nine notification types, the five settings, the `LEG` prefix — later slices only use them), the module (`legal_officer`, `legal_manager` implied), the settings and Legal's settings page, the request with version 1 and its files, `LEG-YYYY-#####`, the outbound port with the dev outbox and the «بانتظار ربط البريد» / «لا يوجد عنوان» states, «إرسال مرة أخرى», the list (Legal: all; senders: their circle), the request page, the outbox screen; notifications to Legal; record access and file lock; the core settings guard; seed (the three departments, the demo people, sample requests); the department smoke rows.
Tests: who may send (the four departments by code; a Sales employee, the executive and the system admin refused with the reason, before validation); department and name filled from the account and never from the body; every missing field answers in Arabic (the empty-body sweep of every write); «أخرى» needs its words; the number format; the email carries the number and the token; no address → no mail and Legal told; the dev outbox; the circle (a member sees his own, the department manager all of his department, another department nothing, Legal everything, the executive and the admin 403 on lists, requests and files); audit rows without content; the admin page refuses Legal's settings; only the legal manager edits them.

**l2 — replies: the inbound port, matching, «ردود غير مطابقة», the officer's reply and the states [§1 intro, §1.2, §1.3, §1.7, §3 «تاريخ الاستلام» «الرد القانوني» «المرفقات» «حالة الطلب»; answer c]**
Builds: `receiveInbound`, the dev simulator, matching, the unmatched queue with attach and discard, the officer's reply with documents, the state moves of §4 and their refusals, the notifications of §1.7.
Tests: a matched reply lands on its request with its files, moves «مرسل» to «قيد المراجعة» and tells the department; an unknown sender, a missing reference, an unknown number and a wrong token each go to «ردود غير مطابقة» with their reason and are never attached; the same mail twice is stored once; attach and discard (with a reason) by Legal only; «مكتمل» refused without a legal reply; «مكتمل» final; the department cannot move states; the simulator is refused in production.

**l3 — edit and resend with the version history [§1.5, §1.6, §3 «التعديلات» «إعادة الإرسال» «سجل التعديلات»]**
Builds: «تعديل وإعادة إرسال» (text, type, priority and files; what was changed), the new version, the email of the modified version with the same number and token, «سجل التعديلات» with every version's files.
Tests: only the sender and his department manager; refused once «مكتمل»; version n+1 keeps version n untouched with its files downloadable; files of a legal request cannot be deleted; what was changed is required; the state returns to «مرسل» and Legal is told.

**l4 — archive and search, the summary, reports, the no-reply alert, the walk [§1.8; §7]**
Builds: search and filters of §7.1, the summary page, the two registers, the alert job (empty days), `docs/LEGAL.md`, the coverage completed.
Tests: each filter and the Arabic-normalised text search; counts equal the lists they open, per role; the registers for Legal only (executive 403); no alert on empty days, one alert per version once set; the walk test (the walk's flows and refusals end to end).

**Shared files** (outside `modules/legal/`, `pages/legal/`, `schemas/legal*`, `seedLegal.ts`, `test/legalFixtures.ts`, `docs/LEGAL*`): `packages/shared/src/` `index.ts` (exports), `permissions.ts` (the two implied roles), `settings.ts` (group `legal` and its keys), `notifications.ts` (the types of §6), `numbering.ts` (`LEG`); `apps/api/src/` `app.ts` (mount `/legal`), `bootstrap.ts` (roles, module), `seed.ts` (call `seedLegal`), `core/settings/routes.ts` (the guard of §5.4), `departments.smoke.test.ts`; `apps/web/src/` `router.tsx`, `shared/layout/AppShell.tsx` (the group), `locales/ar/common.json`, `pages/admin/SettingsPage.tsx` (Legal's group shows «مؤقت حتى اعتماد المالك»), `pages/NotificationsPage.tsx` (the Legal filter of the notification center), `test/departments.test.ts`; `docs/SPECS.md` (the chapter), `docs/specs/originals/legal.pdf`, `CLAUDE.md` (specs table, open decision), `docs/DECISIONS.md` (§33).

## 10. What waits for other modules or decisions
- **The real email provider** (IT names the cooperative's email system; staging, DECISIONS §1): the outbound port uses it as soon as `core/email` has an enabled provider; the inbound webhook (signature, raw payload, idempotency, files to storage) is written for that provider and calls `receiveInbound`. Until then: the dev outbox and the simulator locally, «بانتظار ربط البريد» in a deployed stage.
- **The representative's addresses** and the platform's legal mailbox address (the owner and IT): empty settings.
- **The real «الحوكمة» and «تطوير الأعمال» departments** (HR): when HR creates them with other codes, the legal manager sets `legal.senderDepartmentCodes`.
- **Paying the representative**: a Finance request (FIN §3) like any supplier invoice; nothing here.

## 11. Questions — options and recommendation (approved in advance: DECISIONS §33; a–d are the owner's decisions, every other answer «مؤقت حتى اعتماد المالك»)

1. **Who is the legal side?** — *Decided (a):* both the internal legal officer (account, works inside) and the external representative (email only).
2. **«الحوكمة» and «تطوير الأعمال»** — *Decided (b):* independent departments; demo seed adds them; HR adds the real ones.
3. **The email system** — *Decided (c):* adapter; dev outbox; inbound port with simulator; number + token; configured senders only; «ردود غير مطابقة»; provider open (IT).
4. **Does the executive see legal requests?** — *Decided (d):* no; Legal and the sending department only; each department its own box.
5. **How are the four departments recognised?** Options: (A) by fixed codes in the code; (B) by a setting of department codes edited by the legal manager. *Recommendation:* **B**, defaulting to `governance`, `business_development`, `finance`, `hr`, so HR's real codes can be set without a release.
6. **Who in a department may send?** Options: (A) any active member; (B) the department manager only. *Recommendation:* **A** — the spec limits sending by department, not by rank («حصر صلاحيات الإرسال … على إدارات …»).
7. **Who in a department sees its requests?** Options: (A) every member sees the whole department's box; (B) the sender sees his own, the department manager sees the whole department. *Recommendation:* **B** — legal matters of a department (a dispute, a disciplinary case) need not reach every colleague; the manager keeps the department's view («خانته»).
8. **Who may edit and resend?** Options: (A) the sender only; (B) the sender or his department manager; (C) any member. *Recommendation:* **B** («من الإدارة المعنية مباشرة» — the department, through its sender or manager).
9. **Who moves each state?** *Recommendation:* the table of §4 — a reply arriving moves only «مرسل» → «قيد المراجعة»; the internal officer records «يتطلب تعديلًا» and «مكتمل»; the department's resend returns the request to «مرسل». Alternative: let the representative set the state by a word in his email — rejected as unreliable.
10. **Can «مكتمل» be recorded without a reply?** *Recommendation:* no — at least one legal reply (the representative's or the officer's), or the officer's final reply in the same step, so the department always receives the answer.
11. **Is «مكتمل» final?** Options: (A) final; (B) Legal may reopen with a reason. *Recommendation:* **A** — the spec has no reopening; a late reply is still attached and told; a new matter is a new request that may quote the old number in its details.
12. **Withdrawing or deleting a request?** *Recommendation:* neither (the spec has no such state; golden rule 3). A request sent by mistake is completed by Legal with the reply «أُغلق دون مراجعة».
13. **When is the representative emailed?** *Recommendation:* automatically on sending and on every resend, to every configured address; Legal may «إرسال مرة أخرى» (after a failure, a missing address or a new address). The officer's own replies are not emailed to the representative.
14. **Who sets the representative's addresses?** *Recommendation:* the legal manager, from Legal's settings page only (not the admin page), audited and told to Legal; empty until the owner gives them; while empty nothing is emailed and Legal is told on every send.
15. **Matching a reply** — *Decided (c)*, with these details: both the number and the token must appear (subject first, then body); the sender must be one of the configured addresses (case-insensitive); a reply to a «مكتمل» request is attached without reopening it; nothing else is attached automatically.
16. **The officer's reply** — written inside the platform with documents; optional outcome in the same step («يتطلب تعديلًا» / «مكتمل»); without an outcome it moves «مرسل» to «قيد المراجعة».
17. **«تاريخ الاستلام»** — the time each legal reply arrived; the request shows the first and the last.
18. **What is a version?** Every edit and resend: the full text and the full set of files of that version, what was changed, who and when; version 1 is the original; files are never deleted, so «النسخ السابقة» stay downloadable.
19. **Notifications** — the table of §6.
20. **No-reply alert** — `legal.noReplyAlertDays` per priority in business days, **empty**; once per version.
21. **Size limit** — `legal.maxAttachmentMb`, **empty** (the platform's 25 MB per file applies).
22. **Reports** — two registers on the export builder, Legal only; the department reads its own list on screen.
23. **Audit and events** — metadata only; no content in audit rows, export logs or events (§5.4).
24. **What the department sees of the mail** — the correspondence of its request (to, date, delivery state, text, files) without the reply token or the raw inbound mails.
25. **Legal's roles** — `legal_officer` implied for every member of `legal`, `legal_manager` for its manager.
26. **Dev outbox and simulator** — only outside production; in a deployed stage without a provider, mails wait «بانتظار ربط البريد» and Legal is told.
27. **The inbound webhook** — written with the provider (signature, raw payload, idempotent on the message id) and calls the same inbound port.
28. **Search** — number, department, type, status, priority, dates and text (title, details, replies), Arabic normalised.
29. **«أخرى»** — needs a short description of the type.
30. **The summary** — counts only (status, department, type, urgent open, unmatched); no KPI and no target.

## 12. Things that need your eye
- **The representative's addresses** and the platform's legal mailbox address are yours (and IT's): empty until given.
- **The system admin can still read Legal's settings values** (the representative's address) on the core settings list — not request content; editing them is refused there.
- **Department codes**: the demo uses `governance` and `business_development`; when HR creates the real departments, set their codes in Legal's settings.
- **Who sees a department's requests** (Q7): if you want every member of a department to see its whole box, it is one rule to change.

## 13. Acceptance

The plan is approved in advance with every recommendation (DECISIONS §33). Every slice ends with lint, typecheck and the full test suite green (`pnpm wt:check legal`), pushed, `docs/LEGAL_COVERAGE.md` updated row by row, the shared files listed, and one line in the build log below. Nothing is merged into `main`; the owner marks Legal done in `CLAUDE.md` after walking it.

## 14. Build log

- **infra** — `infra-legal` `435faca` (2026-12-07): the `legal` row in `scripts/wt.mjs` (prefix `legal-`, API 5100, web 5300, database `eayni_legal`), CI on `legal-*`, docs/WORKTREES.md. Local checks green (API 744, web 92, build), CI green; `main` fast-forwarded to it (the one merge approved in the prompt), the temporary worktree removed, the branch kept. `pnpm wt:new legal l1` from `erp-1-it` refused («unknown department "legal"»: that folder's script is on `it-it5`, before the Legal row) and changed nothing there; it was run from the infra worktree (then equal to `main`).
- **docs** — `legal-l1` `f1b3030` (the LEG chapter verbatim, §1–§3 ours, the original PDF, CLAUDE.md row and open decision «Legal Affairs email provider»), `e9e8e44` (this plan, coverage skeleton, the owner's prompt), `ccb33dd` (DECISIONS §33) (2026-12-07).
- **l1** — `legal-l1` `2e07746` (2026-12-07): roles «الموظف القانوني» and «مدير الشؤون القانونية»; the request `LEG-YYYY-#####` with version 1 and its files; the circle (answer d: the executive and the system admin have no place, 403 with the reason; 404 outside the circle); the outbound port with the reply token through core email (dev outbox), «لم يُرسل: لا يوجد عنوان للممثل القانوني», «إرسال مرة أخرى», «البريد الصادر»; the five settings, owner values empty; the screens; the demo seed (answer b); tests legal-l1 and legal-walk, the smoke rows. `pnpm wt:check legal`: lint ✓, typecheck ✓, tests ✓ (API 96 files / 759, web 16 / 93), web build ✓; shared files: AppShell, shared index, notifications, numbering, permissions, settings (and the app, bootstrap, seed, settings route, router, locale, admin settings page, notifications page, smoke tests — listed with their reasons in the commit). Before the branch, all four slices were dry-run together on an exported copy: typecheck, lint, API 99 files / 777, web 93. Next: l2.
- **l2** — `legal-l2` `e6e6b39` (2026-12-07), stacked on l1: the inbound port `receiveInbound` (idempotent on the message id; matched only from a configured representative address with the number and its token), «ردود غير مطابقة» with its reason, attach by number or discard with a reason, once, never automatic; the reply on its request with its files, «مرسل» → «قيد المراجعة», the requester and his managers told; the officer's «بدء المراجعة», «الرد القانوني» with its outcome, «مكتمل» only after a legal reply and final; the dev simulator on the request page; the seed's replies and one unmatched mail. `pnpm wt:check legal`: lint ✓, typecheck ✓, tests ✓ (API 97 files / 769, web 16 / 93), web build ✓; shared files added by l2: the smoke tests, router, AppShell and locale (the new page and endpoints). Next: l3.
- **l3** — `legal-l3` `70b36f1` (2026-12-07), stacked on l2: «تعديل وإعادة إرسال» by the requester or his department's manager (Legal refused with the reason, 404 outside the circle), «التعديلات» required, version n+1 added and version n kept with its files, back to «مرسل», mailed again with the same number and token, refused once «مكتمل»; «سجل التعديلات»; the edit page. `pnpm wt:check legal`: lint ✓, typecheck ✓, web 16 / 93 ✓, build ✓; API 772 / 773 — the one failure is HR's `hr-h1.test.ts` «أرشفة الطلب» (1 of 2 requests auto-closed) in the full local run (49 minutes — about as long as l2's run, which passed, so not load); the same file passes alone 8/8 twice, l3 touches nothing in HR, and HR's folder is not ours to change. CI on the branch ran the full suite green on `70b36f1` and `cc3caea` (runs 47802292548, 47802531865), so the failure is of this machine's local run, not of the branch. Next: l4.
- **l4** — `legal-l4` `1858445`, restacked unpushed as `e5756a7` on the corrected l3 line (2026-12-07): search over every version and reply (Arabic-normalised) within the circle; «ملخص الطلبات القانونية» (counts by state, department and type, urgent open, unmatched for Legal; each tile opens its list; no KPI); «تقارير الشؤون القانونية» with «سجل الطلبات القانونية» and «سجل المراسلات القانونية» on the export builder, Legal only, no message text; the daily `legal.noReplyAlerts`, silent while the days are empty, once per version; docs/LEGAL.md; coverage 32 ✅ and 3 🟡 (the real provider). `pnpm wt:check legal`: lint ✓, typecheck ✓, web 16 / 93 ✓, build ✓; API 776 / 777 — the same HR `hr-h1.test.ts` «أرشفة الطلب» miss as l3, passing alone (now 3 runs) and green in CI; l4 touches nothing in HR.
- **Walk (step 6–7)** — (2026-12-07): `pnpm seed` on `eayni_legal` (5 departments, 6 people, 5 requests, 3 replies); `pnpm wt:dev legal` left running (API 5100, web 5300, log in `.data/dev-servers.log`); an API walk with the sample logins, 78 checks: 77 on the first run, the one miss being the check (the API sends `replyToken: null` to a sender, the check expected the field absent) — corrected, no code change. Details in docs/LEGAL.md «What the API check covered». The representative address emptied again at the end; the walk's requests (`LEG-2026-00006` onward) kept.
- **CI (step 8)** — (2026-12-07): green on `legal-l1` `569e786` (run 47784404220), `legal-l2` `a44d280` (47793487970) and `legal-l4` `311bce4` (47812059958). `legal-l3` `a7341f1` (47811334032) was cancelled by the 30-minute job limit while `pnpm test` ran (28:20 on the test step; nothing failed); the same code passed in 47802531865. An empty commit `6d8da63` started a new run, because a re-run needs an authenticated `gh`. A green run takes about 28½ of the 30 minutes (test step about 27), so a slow runner can time out. Raising `timeout-minutes` in `.github/workflows/ci.yml` is a shared-file change left to an infra task, not made here.
- **Walk fixes** — `legal-l4` (2026-12-08), on the owner's walk of 2026-12-07 (DECISIONS §33 «after the walk»): (1) «الإدارات التي ترسل طلبات قانونية» is a checkbox list of the org chart's active departments by Arabic name (Legal itself left out), saving the codes; the API refuses an unknown or inactive code and Legal itself in Arabic; (2) the Legal settings' help texts carry no internal reference; (3) Legal's tables scroll inside their card (`LegalTable`) and a request number never wraps (`LegalNumber`, `WithNumbers`, a word joiner in page titles); (4) addresses, numbers, «النسخة n» and times are isolated pieces of their line, with one date-time format; (5a) opening Legal and sending are refused with different words, both naming the sending departments from the setting, and the pages show the server's words (`meta.noPlaceAr`, `meta.cannotSendAr`); (5b) a text field with a minimum answers «… قصير: 3 أحرف على الأقل» to a short value and «… مطلوب» to an empty one; (6) a field message goes once its field is valid, the banner once none is left (`useLegalRefusal`, the shared schemas); (7) «اسم مقدم الطلب» shows the signed-in user's name, read-only (`meta.userNameAr`); (8) every `R-XXXXXXXX` in a text shown to the department is masked. Tests: `legal-walk-fixes.test.ts` (API, 6), `apps/web/src/test/legal-walk.test.ts` (web, 10). Legal API tests 38/38 locally; the full check and CI are in the commit's report.
