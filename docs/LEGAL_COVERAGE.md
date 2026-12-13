# Legal Affairs coverage — every item of `docs/SPECS.md` `# LEG — الشؤون القانونية` → where it lives → the test that proves it

Rule: nothing is dropped silently. A row that is not built yet names its slice or what it waits for. Spec text is verbatim. The section numbers §1–§3 are ours (the owner's PDF has none — `docs/SPECS.md`). Slices (`docs/LEGAL_PLAN.md` §9): l1 the department, the request and the email out · l2 replies — the inbound port, matching, «ردود غير مطابقة», the officer's reply and the states · l3 edit and resend with the version history · l4 archive and search, summary, reports, the no-reply alert, the walk. Questions Q1–Q30 are in `docs/LEGAL_PLAN.md` §11 and answered in DECISIONS §33 (a–d the owner's decisions of 2026-12-07; every other answer «مؤقت حتى اعتماد المالك»).

Status legend: ✅ built · 🟡 built in part, the row says what is missing · 🔜 planned slice · ⏸ waits for an owner answer or another module.

Skeleton written 2026-12-07 before any code. The Implementation and Test columns are filled by the slice that builds the row.

## §1 المتطلبات

| § | Item | Implementation | Test | Status |
|---|---|---|---|---|
| §1 | القانونية مطلع على هذه الاقسام | `legal_officer` / `legal_manager` implied for the members and the manager of `legal`; `apps/api/src/modules/legal/access.ts` `legalReach` (officer = everything) | legal-l1.test.ts «كل قسم فقط يظهر له خانته» | ✅ |
| §1 | بينما كل قسم فقط يظهر له خانته | `apps/api/src/modules/legal/access.ts` `inCircle`: the requester, the managers of a sending department; 404 outside the circle; files through `canReadRequestFiles` | legal-l1.test.ts the circle per role; legal-l4.test.ts summary and search per circle | ✅ |
| §1 | يلزم تفعيل الربط ثنائي الاتجاه مع البريد الإلكتروني (Email Integration) | out: `apps/api/src/modules/legal/mail.ts` over `core/email` (dev outbox); in: `apps/api/src/modules/legal/inbound.ts` `receiveInbound` (the port every provider calls); the real provider is an open decision (CLAUDE.md) | legal-l1.test.ts the outbox, provider sent/failed; legal-l2.test.ts the port | 🟡 built behind the mail adapter and proven with the dev outbox and the reply simulator; the real mailbox provider waits for IT to name the cooperative's email system (CLAUDE.md open decisions; DECISIONS §1) |
| §1 | حتى يتمكن الممثل القانوني من الرد من بريده مباشرة دون الحاجة إلى الدخول لمنصة ERB | `apps/api/src/modules/legal/inbound.ts`: number + reply token in the subject or body, accepted from `legal.representativeEmails` only; the dev simulator `POST /legal/inbound/simulate` | legal-l2.test.ts matched reply, references in the body, idempotency | 🟡 built behind the mail adapter and proven with the dev outbox and the reply simulator; the real mailbox provider waits for IT to name the cooperative's email system (CLAUDE.md open decisions; DECISIONS §1) |
| §1 | مع انعكاس الرد داخل المنصة تلقائيًا | `recordRepresentativeReply`: the message, its files, «مرسل» → «قيد المراجعة», the department told | legal-l2.test.ts matched reply | ✅ |
| §1.1 | إتاحة إرسال الطلبات والمستندات القانونية مباشرة من منصة ERB إلى البريد الإلكتروني للممثل القانوني | `apps/api/src/modules/legal/service.ts` `createRequest` → `mailRepresentative` (number, token, fields, files); «إرسال مرة أخرى»; `apps/web/src/pages/legal/MailPages.tsx` «البريد الصادر» | legal-l1.test.ts no address → no mail; dev outbox; provider sent/failed | ✅ |
| §1.2 | ربط البريد الإلكتروني بالمنصة بحيث يتم استقبال الردود والمرفقات تلقائيًا في البريد الإلكتروني والمنصة | `apps/api/src/modules/legal/inbound.ts` (files claimed to `legal_inbound`, readable by Legal and, once attached, by the circle); «ردود غير مطابقة» `apps/web/src/pages/legal/InboundPages.tsx` | legal-l2.test.ts the four unmatched reasons, attach and discard | 🟡 built behind the mail adapter and proven with the dev outbox and the reply simulator; the real mailbox provider waits for IT to name the cooperative's email system (CLAUDE.md open decisions; DECISIONS §1) |
| §1.3 | ربط جميع المراسلات برقم الطلب الأصلي | one number `LEG-YYYY-#####` on the request; every mail (out and in), reply, file and version carries `requestId` and `number` | legal-l1.test.ts the number; legal-l2.test.ts matching by number and token; legal-l3.test.ts the resend keeps number and token | ✅ |
| §1.4 | حصر صلاحيات الإرسال والاستقبال والتعديل على إدارات الحوكمة، وتطوير الأعمال، والمالية، والموارد البشرية | `legal.senderDepartmentCodes` (governance, business_development, finance, hr), chosen on «إعدادات الشؤون القانونية» from the org chart's active departments by Arabic name; an unknown or inactive code and Legal itself refused in Arabic; send: `requireSender`; edit and resend: `apps/api/src/modules/legal/resend.ts` `requireResender` (requester or his department manager); receive: the circle | legal-l1.test.ts who may send (Sales manager has no place); legal-l3.test.ts who edits; legal-walk-fixes.test.ts the departments by name and the view/send refusals | ✅ |
| §1.5 | إتاحة تعديل المستندات وإعادة إرسالها من الإدارة المعنية مباشرة | `apps/api/src/modules/legal/resend.ts` `resendRequest`; `apps/web/src/pages/legal/ResendPage.tsx` «تعديل وإعادة إرسال» | legal-l3.test.ts | ✅ |
| §1.6 | الاحتفاظ بسجل التعديلات، متضمنًا اسم الموظف وتاريخ التعديل والنسخ السابقة | `LegalVersion` (append-only: text, files, `changeNote`, by, at); «سجل التعديلات» on the request page; files locked | legal-l3.test.ts version n+1 keeps version n | ✅ |
| §1.7 | إرسال إشعار تلقائي للإدارة المعنية عند استلام الرد القانوني | `legal.reply.received` / `legal.request.changes_requested` / `legal.request.completed` to the requester and his department managers | legal-l2.test.ts notifications to ziad and bassam | ✅ |
| §1.8 | أرشفة جميع الطلبات والمراسلات والمستندات القانونية مع إمكانية البحث والاسترجاع | records, mails, versions and files are never deleted (record lock); search over every version and reply (Arabic-normalised `searchText`), filters; `apps/api/src/modules/legal/reports.ts` summary and two registers; `apps/web/src/pages/legal/SummaryPages.tsx` | legal-l4.test.ts | ✅ |

## §2 خانات إرسال الطلب القانوني

| § | الخانة — التفاصيل | Implementation | Test | Status |
|---|---|---|---|---|
| §2 | رقم الطلب — تلقائي من النظام | `nextNumber(legalRequest)` → `LEG-YYYY-#####` | legal-l1.test.ts automatic fields | ✅ |
| §2 | الإدارة المرسلة — تلقائي حسب حساب الموظف | from the account (`departmentId`), never from the body | legal-l1.test.ts automatic fields | ✅ |
| §2 | اسم مقدم الطلب — تلقائي | from the account (`requesterNameAr`); «طلب قانوني جديد» shows the signed-in user's name read-only (`meta.userNameAr`) | legal-l1.test.ts automatic fields; legal-walk-fixes.test.ts; web legal-walk.test.ts | ✅ |
| §2 | تاريخ الإرسال — تلقائي | `sentAt` on the server | legal-l1.test.ts automatic fields | ✅ |
| §2 | نوع الطلب — مراجعة عقد – استشارة قانونية – صياغة عقد – مراجعة خطاب – أخرى | `LEGAL_REQUEST_TYPES`; «أخرى» needs its words | legal-l1.test.ts Arabic messages for missing fields; legal-walk.test.ts | ✅ |
| §2 | عنوان الطلب — كتابة نص | `title` 3–200; empty «عنوان الطلب مطلوب», short «عنوان الطلب قصير: 3 أحرف على الأقل» | legal-l1.test.ts; legal-walk.test.ts; legal-walk-fixes.test.ts | ✅ |
| §2 | تفاصيل الطلب — كتابة نص | `details` 3–20000; empty «تفاصيل الطلب مطلوبة», short «تفاصيل الطلب قصيرة: 3 أحرف على الأقل» | legal-l1.test.ts; legal-walk.test.ts; legal-walk-fixes.test.ts | ✅ |
| §2 | المرفقات — رفع ملفات ومستندات | uploaded files claimed to `legal_request`; `legal.maxAttachmentMb` (empty = the platform's limit) | legal-l1.test.ts attachments and the size limit | ✅ |
| §2 | الأولوية — عادي – عاجل | `normal` / `urgent` (عادي / عاجل) | legal-l1.test.ts | ✅ |
| §2 | الإرسال — إلى البريد الإلكتروني للممثل القانوني | `legal.representativeEmails` (empty owner value: «لم يُرسل: لا يوجد عنوان للممثل القانوني») | legal-l1.test.ts | ✅ |

## §3 خانات الاستقبال والمتابعة

| § | الخانة — التفاصيل | Implementation | Test | Status |
|---|---|---|---|---|
| §3 | رقم الطلب — مرتبط بالطلب الأصلي | every reply and file sits on the original request (`requestId`, `number`) | legal-l2.test.ts | ✅ |
| §3 | تاريخ الاستلام — تلقائي | `receivedAt` on each inbound mail; `firstReplyAt` / `lastReplyAt` on the request | legal-l2.test.ts | ✅ |
| §3 | الرد القانوني — الرد الوارد من الممثل القانوني | the representative's reply by mail (matched or attached by Legal) and the internal officer's reply inside the platform (answer a) | legal-l2.test.ts | ✅ |
| §3 | المرفقات — المستندات بعد المراجعة | the reply's files on the request, readable by the circle, locked | legal-l2.test.ts | ✅ |
| §3 | حالة الطلب — مرسل – قيد المراجعة – يتطلب تعديلًا – مكتمل | `LEGAL_STATE_AR` verbatim; `apps/api/src/modules/legal/states.ts`: a reply moves «مرسل» → «قيد المراجعة»; Legal records «يتطلب تعديلًا» and «مكتمل» (needs a reply; final); a resend returns to «مرسل» | legal-l1.test.ts; legal-l2.test.ts; legal-l3.test.ts | ✅ |
| §3 | التعديلات — إجراء التعديلات المطلوبة | `apps/web/src/pages/legal/ResendPage.tsx`: the whole new version, prefilled | legal-l3.test.ts | ✅ |
| §3 | إعادة الإرسال — إرسال النسخة المعدلة | the modified version mailed with the same number and token («إرسال النسخة المعدلة») | legal-l3.test.ts | ✅ |
| §3 | سجل التعديلات — حفظ جميع النسخ السابقة | `LegalVersion` with every version's files | legal-l3.test.ts | ✅ |

## The owner's answers of 2026-12-07 (DECISIONS §33 a–d)

| Answer | What | Implementation | Test | Status |
|---|---|---|---|---|
| a | الموظف القانوني الداخلي بحساب يرى طلبات الإدارات الأربع ويعمل ويرد داخل المنصة، والممثل القانوني الخارجي يستقبل بالبريد ويرد من بريده دون دخول | internal officer (`legal_officer`) works inside the platform; external representative by mail only | legal-l1.test.ts; legal-l2.test.ts | ✅ |
| b | «الحوكمة» و«تطوير الأعمال» إدارتان مستقلتان، مضافتان في بيانات العرض فقط | `seedLegal.ts`: «الحوكمة» and «تطوير الأعمال» in the demo seed only | seed run | ✅ |
| c | الربط عبر محوّل: صادر من منفذ البريد مع صندوق صادر للتطوير، وارد عبر منفذ استقبال مع محاكي رد، المطابقة برقم الطلب ورمز الرد، القبول من عناوين الممثل المعدّة فقط، «ردود غير مطابقة» للموظف القانوني | `mail.ts` (out), `inbound.ts` (in, simulator, «ردود غير مطابقة»), matching by number + token, representative addresses only | legal-l1.test.ts; legal-l2.test.ts | ✅ |
| d | الإدارة التنفيذية لا ترى الطلبات القانونية؛ القانونية والإدارة المرسلة فقط، وكل إدارة خانتها | the executive and the system admin have no place: 403 with the reason on every Legal page, request and file | legal-l1.test.ts; legal-l4.test.ts | ✅ |

## The owner's walk (2026-12-07) — DECISIONS §33 «after the walk»

| Point | What the owner found | Implementation | Test | Status |
|---|---|---|---|---|
| 1 | «الإدارات التي ترسل طلبات قانونية» was a box of internal codes | `apps/web/src/pages/legal/SettingsPage.tsx` `DepartmentChecks` (active departments by Arabic name, Legal left out; a saved code with no department is named and leaves on save); `service.ts` `senderDepartmentOptions`, `checkSenderDepartmentCodes` | legal-walk-fixes.test.ts walk 1–2 | ✅ |
| 2 | Help texts showed «(DECISIONS §33 Q5)», «(Q20)» | `packages/shared/src/settings.ts` Legal descriptions (the references stay in code comments) | legal-walk-fixes.test.ts walk 1–2 | ✅ |
| 3 | The register preview widened the page; numbers wrapped as «LEG-2026-» / «00002» | `_ui.tsx` `LegalTable` (scrolls in its card), `LegalNumber`, `WithNumbers`; `_form.ts` `unbrokenNumber` for page titles | web legal-walk.test.ts walk 3 | ✅ |
| 4 | Mixed-direction lines scrambled (the reply card, «ردود غير مطابقة», «البريد الصادر») | `_ui.tsx` `Ltr`, `When` (the one date-time format), `Day`, `VersionTag` — each piece a `<bdi>` | web legal-walk.test.ts walk 4 | ✅ |
| 5a | A Sales employee opening Legal read the sending message | `access.ts` `noPlaceMessage(r, 'view' \| 'send')` with the departments named from the setting; `meta.noPlaceAr`, `meta.cannotSendAr` shown by the pages | legal-walk-fixes.test.ts walk 5a; legal-l1.test.ts | ✅ |
| 5b | «x» answered «… مطلوب» | `packages/shared/src/schemas/legal.ts` `legalText(…, shortMessage)` on the title, details, changes, reply and discard reason | legal-walk-fixes.test.ts walk 5b | ✅ |
| 6 | The banner and field messages stayed after the fields were fixed | `_ui.tsx` `useLegalRefusal`, `_form.ts` `keepUnfixed` (the shared schemas) on every Legal form | web legal-walk.test.ts walk 6 | ✅ |
| 7 | «اسم مقدم الطلب: اسمك من حسابك» | `meta.userNameAr` shown read-only on «طلب قانوني جديد»; the server still takes the name from the account | legal-walk-fixes.test.ts walk 5a; web legal-walk.test.ts walk 7 | ✅ |
| 8 | An attached mail showed another reply token to the sender | `service.ts` `maskTokens`: every `R-XXXXXXXX` in the department's view (subjects, bodies, log notes) | legal-walk-fixes.test.ts walk 8 | ✅ |
| 9 | «الإدارة التنفيذية» was offered among «الإدارات التي ترسل طلبات قانونية» (owner's note, 2026-12-13 — DECISIONS §38.2) | `service.ts` `NEVER_SENDS`: `senderDepartmentOptions` leaves Legal and «الإدارة التنفيذية» out, `checkSenderDepartmentCodes` refuses either in Arabic on its position; a value saved before is kept until the next save and named on the page («محفوظة وليست بين الإدارات التي يمكن اختيارها: …») | legal-walk-fixes.test.ts «الإدارة التنفيذية» is not a sending department; web legal-walk.test.ts | ✅ |
