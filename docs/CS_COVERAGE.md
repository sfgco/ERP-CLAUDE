# CS coverage — every bullet of `docs/SPECS.md` `# CS — خدمة العملاء` → where it lives → the test that proves it

Rule: nothing is dropped silently. A row that is not built yet names its slice or what it waits for. Spec text is verbatim; the words before « — » are the spec's own sub-heading for that list. Slices (`docs/CS_PLAN.md` §9 — the spec has no phases of its own): C1 inbox and conversations · C2 transfers and leads · C3 customer file and data sharing · C4 dashboard, KPIs, reports, inactive customers. Questions Q1–Q19 are in `docs/CS_PLAN.md` §10.

Status legend: ✅ built · 🟡 built in part, the row says what is missing · 🔜 planned slice · ⏸ waits for an owner answer or another module.

**Status after C3 (2026-12-01, branch `cs-c3`, not merged):** the customer file with the data Sales, Finance and Sustainability allow under the share policy, downloads and sends with the append-only share log, the policy page for the executive and the admin, the individuals and organizations pages with segment and contact persons, and email composed from a conversation are built and tested by the API suite; screens not checked in a browser.

**Status after C2 (2026-12-01, branch `cs-c2`, not merged):** transfers to the six departments with a thin stage in each one's «الوارد من خدمة العملاء», the result coming back to the conversation, returns as not their own (first-time-right), late transfers, and leads opened from a conversation with the §6.8 fields are built and tested by the API suite; screens not checked in a browser.

**Status after C1 (2026-12-01, branch `cs-c1`, not merged):** the inbox with conversations entered by hand on every channel, messages and calls, states with result and rating, distribution, customer search and files opened by Customer Service, the target-time clock (no value shipped) and the channel adapter seam are built and tested by the API suite; the screens were **not** checked in a browser (the owner walks them at the end).

**Skeleton written 2026-12-01 before any code: every one of the 190 rows was 🔜.** The Implementation and Test columns are filled by the slice that builds the row; the slice named in the Status column is the proposal of the plan and changes with the owner's answers.

## §6.1 الهدف من القسم

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.1 | إدارة التواصل مع عملاء الجمعية من الأفراد والشركات والجهات، واستقطاب عملاء جدد، ومتابعة طلباتهم واستفساراتهم وشكاواهم، والمحافظة على العملاء الحاليين وزيادة كميات المواد المجمعة منهم، مع ربط جميع قنوات التواصل بنظام موحد. | The module `modules/cs` + `pages/cs`: one inbox for every channel (entered by hand until a channel is connected), the customer file, conversations, complaints and inquiries. Transfers, shared data, KPIs come in C2–C4 | `cs-c1.test.ts` «members of the department carry the implied roles…» | 🟡 C1 — transfers C2, shared data C3, dashboard C4; channels are not connected (Q1) |

## §6.2 إدارة عملاء التطبيق (الأفراد)

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.2 | آلية العمل — 1. تسجيل العميل في التطبيق والتحقق من رقم الجوال والعنوان والموقع الجغرافي. |  |  | 🔜 after C4 — waits for the customer-app decision (Q4) |
| §6.2 | آلية العمل — 2. استقبال طلب الجمع وتحديد نوع المادة والكمية التقديرية والموعد المفضل. |  |  | 🔜 after C4 — waits for the customer-app decision (Q4) |
| §6.2 | آلية العمل — 3. تحويل الطلب آلياً إلى أقرب مندوب أو مسار جمع متاح وفق التغطية التشغيلية. |  |  | 🔜 after C4 — waits for the customer-app decision (Q4) |
| §6.2 | آلية العمل — 4. تنفيذ عملية الاستلام ووزن المواد وتوثيقها بالصور عبر التطبيق. |  |  | 🔜 after C4 — waits for the customer-app decision (Q4) |
| §6.2 | آلية العمل — 5. احتساب النقاط أو المكافأة المالية آلياً وفق السياسة المعتمدة وإشعار العميل. |  |  | 🔜 after C4 — waits for the customer-app decision (Q4) |
| §6.2 | آلية العمل — 6. إتاحة تقييم الخدمة للعميل. |  |  | 🔜 after C4 — waits for the customer-app decision (Q4) |
| §6.2 | آلية العمل — 7. متابعة العملاء غير النشطين وإرسال حملات لإعادة تنشيطهم بالتنسيق مع التسويق. |  |  | 🔜 C4 |
| §6.2 | المتطلبات — ملف موحد للعميل الفرد أو الشركة مرتبط بالتطبيق ونظام CRM. | One CRM customer file for an individual or an organization, opened by Customer Service or Sales (`csCustomerBase`, `/cs/customers/:id`); the app account link waits for the app | `cs-c1.test.ts` «search by phone…»; `cs-c3.test.ts` «the agent sees what the policy gives…» | 🟡 C3 — the link to the app account waits for the customer-app decision (Q4) |
| §6.2 | المتطلبات — تصنيف العملاء حسب الشريحة والمنطقة والكمية المجمعة. | `segment` on the customer (the five MKT §2.2 segments, history row on change), region from the file, quantity = weights total on the file; filters on `/cs/individuals` and `/cs/organizations` | `cs-c3.test.ts` «two pages by kind with region and segment…» | ✅ C3 — quantity bands wait for the owner (Q16) |
| §6.2 | المتطلبات — محرك احتساب نقاط ومكافآت قابل للتعديل حسب السياسة المعتمدة. |  |  | 🔜 after C4 — waits for the customer-app decision (Q4) |
| §6.2 | المتطلبات — إصدار شهادات التدوير والأثر البيئي آلياً عند استيفاء الشروط. |  |  | 🔜 after C4 — waits for the customer-app decision (Q4) |
| §6.2 | المتطلبات — تنبيه آلي بالعملاء غير النشطين لأكثر من 60 يوماً. |  |  | 🔜 C4 |
| §6.2 | المتطلبات — عرض سجل الطلبات والزيارات والأوزان والمكافآت الخاصة بالعميل. | Customer file sections «طلبات الجمع والزيارات وحالة الخدمة» and «الأوزان والكميات المسجلة» (Sales requests and Sustainability receipts, under the share policy) | `cs-c3.test.ts` «the agent sees what the policy gives agents…» | 🟡 C3 — rewards wait for the customer-app decision (Q4) |

## §6.3 إدارة عملاء الشركات والجهات

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.3 | الهدف — تنظيم التواصل مع الشركات والجهات المتعاقدة أو المهتمة بخدمات الجمعية. | `/cs/organizations` and the organization's file with its contacts, contracts, requests, weights, invoices and certificates under the policy | `cs-c3.test.ts` | ✅ C3 |
| §6.3 | المتطلبات — إنشاء ملف موحد لكل شركة أو جهة. | `POST /cs/customers` (kind organization), the one CRM file with duplicate check | `cs-c1.test.ts` «search by phone…» | ✅ C1 + C3 |
| §6.3 | المتطلبات — تسجيل بيانات التواصل والمسؤولين المعنيين. | Phone and email on the file; `POST /cs/customers/:id/contacts` (`crm.csAddContact`, at most three, SAL §4.1) | `cs-c3.test.ts` «two pages by kind…» (fourth contact → 400) | ✅ C3 |
| §6.3 | المتطلبات — عرض العقود والاتفاقيات المرتبطة بالعميل حسب الصلاحيات. | `sales/share.ts` `contractsForShare` (number, type, dates, state, schedule) for agents; the signed file and attachments for the manager (policy `contract_file`) | `cs-c3.test.ts` «the agent sees…»; «the manager downloads and sends…» | ✅ C3 |
| §6.3 | المتطلبات — متابعة طلبات الجمع والخدمات والزيارات. | `sales/share.ts` `requestsForShare`: type, title, state label, visit date, execution date, weight, outcome | `cs-c3.test.ts` «the agent sees…» | ✅ C3 — Operations' own requests when the OPS module exists |
| §6.3 | المتطلبات — إتاحة الاطلاع على الفواتير والشهادات والتقارير السابقة المسموح بمشاركتها. | `finance/share.ts` last invoice (number, dates, total, collection state); certificates from Sales and Sustainability; files downloadable and sendable per policy | `cs-c3.test.ts` «the manager downloads and sends…» | ✅ C3 |
| §6.3 | المتطلبات — متابعة الكميات والأوزان المجمعة من كل جهة. | Weights section: Sustainability receipts of the entity that shares the customer's party, totals by material, plus weights recorded on Sales requests | `cs-c3.test.ts` «the agent sees…» (420 kg of paper) | ✅ C3 |
| §6.3 | المتطلبات — تسجيل الشكاوى والاستفسارات والملاحظات. | Conversations of type «شكوى / استفسار / اقتراح» on the organization's file (`CsConversation.customerId`); listed in the file `/cs/customers/:id` and in `/cs/inbox?customerId=` | `cs-c1.test.ts` «search by phone, number or name…» | ✅ C1 |
| §6.3 | المتطلبات — إتاحة حساب أو بوابة للشركات لمتابعة الطلبات والفواتير والشهادات والتقارير. |  |  | 🔜 after C4 — waits for the company-portal decision (Q5) |

## §6.4 ربط قنوات التواصل

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.4 | الهدف — توحيد قنوات استقبال العملاء في واجهة واحدة داخل النظام، بحيث يستطيع موظف خدمة العملاء متابعة جميع المحادثات والطلبات دون الحاجة للتنقل بين المنصات. | `/cs/inbox`: one list for all channels with filters (channel, type, state, priority, agent, late, repeated); `listConversations` + `conversationFilter` | `cs-c1.test.ts` «members of the department carry the implied roles…» | ✅ C1 — by manual entry; nothing is connected (Q1) |
| §6.4 | القنوات المطلوبة — WhatsApp Business. | Channel value on the conversation (`CS_CHANNELS`; social platforms from the setting `cs.platforms`). Entered by hand; `channels.ts` `ChannelAdapter` + registry with **nothing registered**; `ingest` fills the same record for an adapter | `cs-c1.test.ts` «nothing is connected; an adapter's message opens an unassigned conversation…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | 🟡 C1 — manual entry and seam built; the real integration waits for a provider (Q1) |
| §6.4 | القنوات المطلوبة — منصات التواصل الاجتماعي، مثل Instagram وX وSnapchat. | Channel value on the conversation (`CS_CHANNELS`; social platforms from the setting `cs.platforms`). Entered by hand; `channels.ts` `ChannelAdapter` + registry with **nothing registered**; `ingest` fills the same record for an adapter | `cs-c1.test.ts` «nothing is connected; an adapter's message opens an unassigned conversation…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | 🟡 C1 — manual entry and seam built; the real integration waits for a provider (Q1) |
| §6.4 | القنوات المطلوبة — البريد الإلكتروني الرسمي. | Channel value on the conversation (`CS_CHANNELS`; social platforms from the setting `cs.platforms`). Entered by hand; `channels.ts` `ChannelAdapter` + registry with **nothing registered**; `ingest` fills the same record for an adapter | `cs-c1.test.ts` «nothing is connected; an adapter's message opens an unassigned conversation…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | 🟡 C1 — manual entry and seam built; the real integration waits for a provider (Q1) |
| §6.4 | القنوات المطلوبة — الاتصال الهاتفي عبر الرقم الموحد. | Channel value on the conversation (`CS_CHANNELS`; social platforms from the setting `cs.platforms`). Entered by hand; `channels.ts` `ChannelAdapter` + registry with **nothing registered**; `ingest` fills the same record for an adapter | `cs-c1.test.ts` «nothing is connected; an adapter's message opens an unassigned conversation…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | 🟡 C1 — manual entry and seam built; the real integration waits for a provider (Q1) |
| §6.4 | القنوات المطلوبة — التطبيق. | Channel value on the conversation (`CS_CHANNELS`; social platforms from the setting `cs.platforms`). Entered by hand; `channels.ts` `ChannelAdapter` + registry with **nothing registered**; `ingest` fills the same record for an adapter | `cs-c1.test.ts` «nothing is connected; an adapter's message opens an unassigned conversation…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | 🟡 C1 — manual entry and seam built; the real integration waits for a provider (Q1) |
| §6.4 | القنوات المطلوبة — المحادثات أو الطلبات الواردة من الموقع الإلكتروني. | Channel value on the conversation (`CS_CHANNELS`; social platforms from the setting `cs.platforms`). Entered by hand; `channels.ts` `ChannelAdapter` + registry with **nothing registered**; `ingest` fills the same record for an adapter | `cs-c1.test.ts` «nothing is connected; an adapter's message opens an unassigned conversation…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | 🟡 C1 — manual entry and seam built; the real integration waits for a provider (Q1) |
| §6.4 | المتطلبات — استقبال المحادثات والرسائل في شاشة موحدة. | `/cs/inbox` and `/cs/conversations/:id` (thread of messages, replies, calls, notes); `CsMessage` append-only | `cs-c1.test.ts` «a reply starts the handling and stamps the first response…» | ✅ C1 — by manual entry (Q1) |
| §6.4 | المتطلبات — ربط المحادثة بملف العميل عند توفر بياناته. | `createConversation` with `customerId`; `linkCustomer`; files with the same phone are suggested (`csCustomersByPhone`) | `cs-c1.test.ts` «search by phone, number or name…» | ✅ C1 |
| §6.4 | المتطلبات — إنشاء ملف عميل جديد عند عدم وجود سجل سابق. | `POST /cs/customers` → `crm.createCustomerByCs`: the file belongs to the Customer Service department, source «خدمة العملاء»; a possible match is shown with its number (Q9) | `cs-c1.test.ts` «search by phone, number or name…» | ✅ C1 |
| §6.4 | المتطلبات — توزيع المحادثات على موظفي خدمة العملاء. | `assignConversation`: the manager assigns and reassigns (reason required), an agent takes an unassigned one; notification `cs.conversation.assigned` (Q11) | `cs-c1.test.ts` «the holder or the manager changes a conversation…» | ✅ C1 |
| §6.4 | المتطلبات — حفظ سجل التواصل وتاريخه. | `CsMessage` (no update or delete route) + `CsEvent` log + core stage log; shown on the conversation page | `cs-c1.test.ts` «a reply starts the handling…» (PATCH / PUT / DELETE on a message → 404) | ✅ C1 |
| §6.4 | المتطلبات — إرفاق الصور والملفات والمستندات. | Attachments on the conversation and on each message through `core/files` (owner record `cs_conversation`, access = the department) | `cs-c1.test.ts` «a reply starts the handling…» (a Sales rep gets 403 on the file) | ✅ C1 |
| §6.4 | المتطلبات — إمكانية الرد وإرسال البريد الإلكتروني من داخل النظام. | `POST /cs/conversations/:id/email` through `core/email` (`composeAndSend`); kept in the thread and the customer's correspondence; draft + `mailto:` while the provider is disabled, then «أُرسلت خارج النظام» | `cs-c3.test.ts` «an email from a conversation…» | ✅ C3 — sending from the system itself waits for the mail provider (Q1) |
| §6.4 | المتطلبات — تسجيل المكالمات الواردة ونتائجها وملاحظاتها، وفق الإمكانات التقنية والسياسات المعتمدة. | Message kind `call` with direction, summary, outcome and an optional follow-up task; a written log, no audio (Q13) | `cs-c1.test.ts` «a call is logged with its summary and outcome…»; `cs-notifications.test.ts` «…no audio recording» | ✅ C1 |
| §6.4 | المتطلبات — توثيق القناة التي وصل منها العميل. | `channel` (+ `platform`) required on every conversation; filter and counts by channel on `/cs` | `cs-c1.test.ts` «validation: a file or a caller name is needed…» | ✅ C1 |

## §6.5 إدارة المحادثات والطلبات والاستفسارات

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.5 | توفير شاشة موحدة لموظف خدمة العملاء تتضمن: | `/cs/inbox` (list) and `/cs/conversations/:id` (the fifteen inputs); `createCsConversationSchema` | `cs-c1.test.ts` «members of the department carry the implied roles…» | ✅ C1 |
| §6.5 | رقم المحادثة — رقم تلقائي | `CNV-YYYY-#####` from the core counter (Q19) | `cs-c1.test.ts` «members of the department…»; `cs-notifications.test.ts` «roles, prefixes…» | ✅ C1 |
| §6.5 | اسم العميل — الاسم المرتبط بملف العميل | Field of `CsConversation` (`model.ts`), validated by `createCsConversationSchema`; lists `CS_CHANNELS`, `CS_CONVERSATION_TYPES`, `CS_PRIORITIES` verbatim; shown on `/cs/conversations/:id` | `cs-c1.test.ts` «validation: a file or a caller name is needed…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | ✅ C1 |
| §6.5 | رقم الجوال — رقم التواصل | Field of `CsConversation` (`model.ts`), validated by `createCsConversationSchema`; lists `CS_CHANNELS`, `CS_CONVERSATION_TYPES`, `CS_PRIORITIES` verbatim; shown on `/cs/conversations/:id` | `cs-c1.test.ts` «validation: a file or a caller name is needed…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | ✅ C1 |
| §6.5 | الشركة أو الجهة — إن وجد | Field of `CsConversation` (`model.ts`), validated by `createCsConversationSchema`; lists `CS_CHANNELS`, `CS_CONVERSATION_TYPES`, `CS_PRIORITIES` verbatim; shown on `/cs/conversations/:id` | `cs-c1.test.ts` «validation: a file or a caller name is needed…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | ✅ C1 |
| §6.5 | قناة التواصل — واتساب، اتصال، بريد، منصة اجتماعية، تطبيق | Field of `CsConversation` (`model.ts`), validated by `createCsConversationSchema`; lists `CS_CHANNELS`, `CS_CONVERSATION_TYPES`, `CS_PRIORITIES` verbatim; shown on `/cs/conversations/:id` | `cs-c1.test.ts` «validation: a file or a caller name is needed…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | ✅ C1 |
| §6.5 | نوع الطلب — شكوى، اقتراح، استفسار، طلب خدمة، عميل محتمل | Field of `CsConversation` (`model.ts`), validated by `createCsConversationSchema`; lists `CS_CHANNELS`, `CS_CONVERSATION_TYPES`, `CS_PRIORITIES` verbatim; shown on `/cs/conversations/:id` | `cs-c1.test.ts` «validation: a file or a caller name is needed…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | ✅ C1 |
| §6.5 | موضوع المحادثة — عنوان مختصر للموضوع | Field of `CsConversation` (`model.ts`), validated by `createCsConversationSchema`; lists `CS_CHANNELS`, `CS_CONVERSATION_TYPES`, `CS_PRIORITIES` verbatim; shown on `/cs/conversations/:id` | `cs-c1.test.ts` «validation: a file or a caller name is needed…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | ✅ C1 |
| §6.5 | تفاصيل الطلب — نص المحادثة أو ملخص التواصل | Field of `CsConversation` (`model.ts`), validated by `createCsConversationSchema`; lists `CS_CHANNELS`, `CS_CONVERSATION_TYPES`, `CS_PRIORITIES` verbatim; shown on `/cs/conversations/:id` | `cs-c1.test.ts` «validation: a file or a caller name is needed…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | ✅ C1 |
| §6.5 | المرفقات — صور، عقود، فواتير، مستندات | Field of `CsConversation` (`model.ts`), validated by `createCsConversationSchema`; lists `CS_CHANNELS`, `CS_CONVERSATION_TYPES`, `CS_PRIORITIES` verbatim; shown on `/cs/conversations/:id` | `cs-c1.test.ts` «validation: a file or a caller name is needed…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | ✅ C1 |
| §6.5 | الموظف المسؤول — موظف خدمة العملاء | Field of `CsConversation` (`model.ts`), validated by `createCsConversationSchema`; lists `CS_CHANNELS`, `CS_CONVERSATION_TYPES`, `CS_PRIORITIES` verbatim; shown on `/cs/conversations/:id` | `cs-c1.test.ts` «validation: a file or a caller name is needed…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | ✅ C1 |
| §6.5 | القسم المحال إليه — المبيعات، التنمية، التشغيل، المالية أو غيرها | `transferredToCode` while «محال لقسم آخر»; the transfers card on the conversation | `cs-c2.test.ts` «a transfer carries…» | ✅ C2 |
| §6.5 | الأولوية — عالية، متوسطة، منخفضة | Field of `CsConversation` (`model.ts`), validated by `createCsConversationSchema`; lists `CS_CHANNELS`, `CS_CONVERSATION_TYPES`, `CS_PRIORITIES` verbatim; shown on `/cs/conversations/:id` | `cs-c1.test.ts` «validation: a file or a caller name is needed…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | ✅ C1 |
| §6.5 | حالة الطلب — جديد، قيد المعالجة، بانتظار رد، محال لقسم آخر، مكتمل، مغلق | Workflow `cs_conversation` (`workflows.ts`), the six states verbatim; «محال لقسم آخر» is entered by a transfer (C2) | `cs-c1.test.ts` «مكتمل needs the result…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | ✅ C1 — «محال لقسم آخر» used from C2 |
| §6.5 | نتيجة المعالجة — الحل أو الإجراء المتخذ | `resolution`, required by «مكتمل» whatever the workflow configuration says | `cs-c1.test.ts` «مكتمل needs the result…» | ✅ C1 |
| §6.5 | تقييم الخدمة — تقييم العميل بعد إغلاق الطلب | `rating {score 1–5, comment, source}` recorded at close or once afterwards by the agent, marked «سُجّل بواسطة الموظف»; never rewritten (Q7) | `cs-c1.test.ts` «مكتمل needs the result; مغلق takes the rating once…» | ✅ C1 — threshold for «رضا» provisional (Q7) |
| §6.5 | أنواع المحادثات التي يجب دعمها — شكوى. | Field of `CsConversation` (`model.ts`), validated by `createCsConversationSchema`; lists `CS_CHANNELS`, `CS_CONVERSATION_TYPES`, `CS_PRIORITIES` verbatim; shown on `/cs/conversations/:id` | `cs-c1.test.ts` «validation: a file or a caller name is needed…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | ✅ C1 |
| §6.5 | أنواع المحادثات التي يجب دعمها — اقتراح. | Field of `CsConversation` (`model.ts`), validated by `createCsConversationSchema`; lists `CS_CHANNELS`, `CS_CONVERSATION_TYPES`, `CS_PRIORITIES` verbatim; shown on `/cs/conversations/:id` | `cs-c1.test.ts` «validation: a file or a caller name is needed…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | ✅ C1 |
| §6.5 | أنواع المحادثات التي يجب دعمها — استفسار. | Field of `CsConversation` (`model.ts`), validated by `createCsConversationSchema`; lists `CS_CHANNELS`, `CS_CONVERSATION_TYPES`, `CS_PRIORITIES` verbatim; shown on `/cs/conversations/:id` | `cs-c1.test.ts` «validation: a file or a caller name is needed…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | ✅ C1 |
| §6.5 | أنواع المحادثات التي يجب دعمها — طلب خدمة. | Field of `CsConversation` (`model.ts`), validated by `createCsConversationSchema`; lists `CS_CHANNELS`, `CS_CONVERSATION_TYPES`, `CS_PRIORITIES` verbatim; shown on `/cs/conversations/:id` | `cs-c1.test.ts` «validation: a file or a caller name is needed…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | ✅ C1 |
| §6.5 | أنواع المحادثات التي يجب دعمها — متابعة طلب سابق. | Type `follow_up` with `previousConversationId` (the earlier conversations of the customer are offered) | `cs-c1.test.ts` «a repeated complaint is a complaint linked to an earlier complaint…» | ✅ C1 |
| §6.5 | أنواع المحادثات التي يجب دعمها — طلب فاتورة أو عقد أو تقرير. | Field of `CsConversation` (`model.ts`), validated by `createCsConversationSchema`; lists `CS_CHANNELS`, `CS_CONVERSATION_TYPES`, `CS_PRIORITIES` verbatim; shown on `/cs/conversations/:id` | `cs-c1.test.ts` «validation: a file or a caller name is needed…»; `cs-notifications.test.ts` «the lists of CS §6.5…» | ✅ C1 |
| §6.5 | أنواع المحادثات التي يجب دعمها — عميل محتمل (Lead). | Type `lead`; «تسجيل عميل محتمل» from the conversation creates the CRM lead (C2) | `cs-c2.test.ts` «the lead is the CRM record…» | ✅ C2 |
| §6.5 | أنواع المحادثات التي يجب دعمها — عميل غير مصنف أو تواصل عشوائي. | Type `unclassified`; closed directly with a reason (`dismiss`) | `cs-c1.test.ts` «مكتمل needs the result…» | ✅ C1 |

## §6.6 قاعدة بيانات العميل وإتاحة المعلومات لخدمة العملاء

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.6 | الهدف — تمكين موظف خدمة العملاء من الوصول إلى المعلومات اللازمة للإجابة عن استفسارات العميل ومعالجة مشكلاته، بدلاً من الاكتفاء بنقل المحادثات بين الأقسام. | The customer file shows the data other departments allow, from their own share functions; the agent answers without transferring | `cs-c3.test.ts` (all) | ✅ C3 |
| §6.6 | عند فتح ملف العميل، تظهر البيانات المسموح بمشاركتها، ومنها: | `share.service.ts` `getCustomerFile`: one section per kind allowed by `cs.sharePolicy`; the others listed under «بيانات غير متاحة لك» | `cs-c3.test.ts` «the agent sees what the policy gives agents…» | ✅ C3 |
| §6.6 | بيانات العميل الأساسية ووسائل التواصل. | Kind `basic` (agent): number, kind, phone, email, region, city, owner, contacts — no tax or bank data | `cs-c3.test.ts` «the agent sees…» (no VAT number in the response) | ✅ C3 |
| §6.6 | العقد المتفق عليه ومرفقاته. | Kind `contract` (agent) and `contract_file` (manager views and sends) | `cs-c3.test.ts` «the agent sees…»; «the manager downloads and sends…» | ✅ C3 |
| §6.6 | آخر فاتورة وحالتها. | Kind `invoice` (agent: number, dates, total, collection state) and `invoice_file` (manager); lines and payments never served | `cs-c3.test.ts` «the agent sees…» | ✅ C3 |
| §6.6 | آخر زيارة ميدانية ونتيجتها. | Kind `requests`: visit date and execution date per request (the Operations stage on Sales requests) | `cs-c3.test.ts` «the agent sees…» | 🟡 C3 — Operations' own visits when the OPS module exists |
| §6.6 | طلبات الجمع السابقة والحالية. | Kind `requests` | `cs-c3.test.ts` «the agent sees…» | 🟡 C3 — app collection requests wait for the app (Q4) |
| §6.6 | الأوزان والكميات المسجلة. | Kind `weights` | `cs-c3.test.ts` «the agent sees…» | ✅ C3 |
| §6.6 | حالة الطلب أو الخدمة. | Kind `requests`: the state label of each request's own workflow | `cs-c3.test.ts` «the agent sees…» | ✅ C3 |
| §6.6 | الشهادات والتقارير السابقة القابلة للمشاركة. | Kind `certificates` (agent views and sends): Sales cooperation certificates and Sustainability certificates of the entity | `cs-c3.test.ts` «the policy is changed…» | ✅ C3 |
| §6.6 | الشكاوى والمشكلات السابقة وحالة معالجتها. | Kind `complaints`: the customer's complaints with their state and the repeated mark | `cs-c3.test.ts` «the agent sees…» | ✅ C3 |
| §6.6 | آلية الاستخدام — 1. يبحث الموظف عن العميل برقم الجوال أو رقم العميل أو اسم الجهة. | `/cs/customers/search` and the search box on `/cs/customers` | `cs-c1.test.ts` «search by phone, number or name…» | ✅ C1 |
| §6.6 | آلية الاستخدام — 2. يفتح ملف العميل الموحد. | `/cs/customers/:id` | `cs-c3.test.ts` | ✅ C3 |
| §6.6 | آلية الاستخدام — 3. يختار نوع المعلومة المطلوبة. | One section per kind of information on the file | `cs-c3.test.ts` «the agent sees…» | ✅ C3 |
| §6.6 | آلية الاستخدام — 4. يعرض النظام البيانات والمستندات المسموح بها. | Sections and «تنزيل» only where the policy allows; `GET /cs/customers/:id/files`, `POST …/download` checked in the API | `cs-c3.test.ts` «the agent sees…» (download 403); «the manager downloads…» | ✅ C3 |
| §6.6 | آلية الاستخدام — 5. يتمكن الموظف من إرسال المرفق للعميل عبر القناة المناسبة، إذا كانت لديه صلاحية المشاركة. | «إرسال للعميل»: `POST /cs/customers/:id/send` with the channel and the recipient; email through the mailbox adapter, other channels from their own tool and recorded | `cs-c3.test.ts` «the manager downloads and sends…» | ✅ C3 — channels not connected (Q1) |
| §6.6 | آلية الاستخدام — 6. يتم توثيق عملية المشاركة في سجل العميل. | `CsShareLog` (append-only) + the conversation's thread when one is named; `/cs/share-log` | `cs-c3.test.ts` «the manager downloads and sends…» | ✅ C3 |
| §6.6 | ضوابط الصلاحيات — لا يتم إتاحة جميع بيانات الأقسام تلقائياً لخدمة العملاء. | Data comes only through the share functions of Sales, Finance and Sustainability; Customer Service holds no grant on their records | `cs-c3.test.ts` «the agent sees…» (prices, lines, payments, notes absent) | ✅ C3 |
| §6.6 | ضوابط الصلاحيات — يتم تحديد البيانات القابلة للاطلاع والمشاركة مسبقاً. | Setting `cs.sharePolicy` (approved defaults, DECISIONS §27 Q3), `/cs/share-policy`; edited by the executive or the admin only | `cs-c3.test.ts` «the policy is changed by the executive or the admin…» | ✅ C3 |
| §6.6 | ضوابط الصلاحيات — البيانات المالية أو العقود والمستندات الحساسة تخضع لصلاحيات محددة. | Contract and invoice files: manager only by default; the invoice amount shown, its lines and payments never | `cs-c3.test.ts` «the agent sees…» | ✅ C3 |
| §6.6 | ضوابط الصلاحيات — تسجيل عمليات الاطلاع والتنزيل والإرسال. | View of a contract or invoice, every download and send → `CsShareLog` + sensitive audit | `cs-c3.test.ts` «the agent sees…» (two views logged); «the manager downloads…» | ✅ C3 |
| §6.6 | ضوابط الصلاحيات — عدم إظهار محادثات الأقسام الداخلية أو ملاحظاتها الخاصة للعميل. | Internal notes stay in the thread and are on no customer-facing output; department discussions and Sales log text are never served to Customer Service | `cs-c3.test.ts` «the agent sees…» (Sales note text absent); `cs-c2.test.ts` (the department sees no conversation) | ✅ C3 |

## §6.7 تحويل الطلبات إلى الأقسام المختصة

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.7 | الهدف — تمكين موظف خدمة العملاء من معالجة الاستفسارات البسيطة مباشرة، وتحويل الطلبات التي تتطلب تدخلاً من قسم آخر مع توضيح أهمية الطلب وسبب التحويل. | Simple inquiries are closed on the conversation (C1); «تحويل إلى قسم» on the conversation opens a transfer `TRF-…` (`modules/cs/transfers.service.ts`) with importance and description | `cs-c2.test.ts` «a transfer carries the thirteen data items…» | ✅ C2 |
| §6.7 | المبيعات — طلبات الأسعار، العقود، الخدمات، فرص العملاء المحتملين | Department `sales` in `cs.transferDepartments`; its topics in `cs.transferTopics` (the §6.7 examples, provisional); the Sales queue «الوارد من خدمة العملاء» `/incoming/cs` | `cs-notifications.test.ts` «C2: transfer states, the six departments…» | ✅ C2 (topics provisional) |
| §6.7 | التنمية المستدامة والشراكات — المبادرات، الشراكات، شهادات الأثر والتدوير | Department `sustainability`, same mechanism | `cs-notifications.test.ts` «C2: transfer states…» | ✅ C2 (topics provisional) |
| §6.7 | التشغيل — تأخر الجمع، الزيارات، الحاويات، استلام المواد | Department `ops`: a thin stage on the transfer until the Operations module takes it over through `cs.transfer.created` (OPS §2.1) | `cs-c2.test.ts` «the whole route…» | ✅ C2 — thin stage until the OPS module |
| §6.7 | المالية — الفواتير، المدفوعات، المبالغ المستحقة | Department `finance`, thin stage | `cs-c2.test.ts` «a wrong department returns the transfer…» | ✅ C2 — thin stage until the FIN module |
| §6.7 | التقنية — مشاكل التطبيق، الحسابات، تسجيل الدخول والأعطال | Department `it`, thin stage | `cs-notifications.test.ts` «C2: transfer states…» | ✅ C2 — thin stage until the IT module |
| §6.7 | التسويق — الحملات، التعاونات الإعلامية، الاستفسارات التسويقية | Department `marketing`, thin stage | `cs-notifications.test.ts` «C2: transfer states…» | ✅ C2 |
| §6.7 | آلية التحويل — 1. تحديد نوع الطلب والقسم المسؤول. | `createCsTransferSchema`: `toDepartment` (one of the six) and `topic` (from the department's list) | `cs-c2.test.ts` «a transfer carries the thirteen data items…» (unknown department / topic → 400) | ✅ C2 |
| §6.7 | آلية التحويل — 2. كتابة وصف واضح للمشكلة أو الخدمة المطلوبة. | `description` required | `cs-c2.test.ts` «a transfer carries…» (empty description → 400) | ✅ C2 |
| §6.7 | آلية التحويل — 3. تحديد مستوى الأهمية: عالٍ، متوسط، منخفض. | `priority` with the labels «عالٍ / متوسط / منخفض» (`CS_IMPORTANCE_AR`) | `cs-c2.test.ts` «a transfer carries…» | ✅ C2 |
| §6.7 | آلية التحويل — 4. إرفاق المستندات والبيانات ذات العلاقة. | `attachmentIds` claimed by the transfer (owner record `cs_transfer`: Customer Service and the receiving department) | `cs-c2.test.ts` «the whole route…» (result file: 200 for both sides, 403 for Sales) | ✅ C2 |
| §6.7 | آلية التحويل — 5. إرسال الطلب للقسم المختص. | `POST /cs/conversations/:id/transfers`; the conversation becomes «محال لقسم آخر»; one transfer at a time with a department | `cs-c2.test.ts` «a transfer carries…» | ✅ C2 |
| §6.7 | آلية التحويل — 6. إشعار القسم المستلم بوجود طلب جديد. | Notification `cs.transfer.created` to the members and managers of the receiving department; outbox `cs.transfer.created` | `cs-c2.test.ts` «a transfer carries…» | ✅ C2 |
| §6.7 | آلية التحويل — 7. متابعة حالة الطلب من خدمة العملاء. | `/cs/transfers` (filters: department, state, with the department, late, mine), the transfers card on the conversation; notifications on every update | `cs-c2.test.ts` «the whole route…» | ✅ C2 |
| §6.7 | آلية التحويل — 8. استقبال نتيجة المعالجة وإفادة العميل. | The department records «نتيجة المعالجة»; `cs.transfer.result` to the follow-up owner; the conversation returns to «قيد المعالجة» so the agent informs the customer | `cs-c2.test.ts` «the whole route…» | ✅ C2 |
| §6.7 | آلية التحويل — 9. إغلاق الطلب بعد التأكد من معالجة المشكلة أو تقديم الإجابة. | Only Customer Service closes (`close` allowed to `cs_followup` only, enforced in the service); «إعادة إلى القسم لاستكمال المعالجة» when the result does not answer the customer | `cs-c2.test.ts` «the receiving department sees only its own transfers…»; «the whole route…» | ✅ C2 |
| §6.7 | البيانات المطلوبة للتحويل — رقم الطلب. | `TRF-YYYY-#####` | `cs-c2.test.ts` «a transfer carries…» | ✅ C2 |
| §6.7 | البيانات المطلوبة للتحويل — اسم العميل ورقم ملفه. | Field of `CsTransfer` (`modules/cs/model.ts`), shown on `/cs/transfers/:id` and in both lists; the receiving department sees the customer's name and file number only | `cs-c2.test.ts` «a transfer carries the thirteen data items…»; «the receiving department sees only its own transfers…» | ✅ C2 |
| §6.7 | البيانات المطلوبة للتحويل — القسم المحيل. | Field of `CsTransfer` (`modules/cs/model.ts`), shown on `/cs/transfers/:id` and in both lists; the receiving department sees the customer's name and file number only | `cs-c2.test.ts` «a transfer carries the thirteen data items…»; «the receiving department sees only its own transfers…» | ✅ C2 |
| §6.7 | البيانات المطلوبة للتحويل — القسم المستلم. | Field of `CsTransfer` (`modules/cs/model.ts`), shown on `/cs/transfers/:id` and in both lists; the receiving department sees the customer's name and file number only | `cs-c2.test.ts` «a transfer carries the thirteen data items…»; «the receiving department sees only its own transfers…» | ✅ C2 |
| §6.7 | البيانات المطلوبة للتحويل — نوع الطلب. | Field of `CsTransfer` (`modules/cs/model.ts`), shown on `/cs/transfers/:id` and in both lists; the receiving department sees the customer's name and file number only | `cs-c2.test.ts` «a transfer carries the thirteen data items…»; «the receiving department sees only its own transfers…» | ✅ C2 |
| §6.7 | البيانات المطلوبة للتحويل — مستوى الأهمية. | Field of `CsTransfer` (`modules/cs/model.ts`), shown on `/cs/transfers/:id` and in both lists; the receiving department sees the customer's name and file number only | `cs-c2.test.ts` «a transfer carries the thirteen data items…»; «the receiving department sees only its own transfers…» | ✅ C2 |
| §6.7 | البيانات المطلوبة للتحويل — وصف المشكلة أو المطلوب. | Field of `CsTransfer` (`modules/cs/model.ts`), shown on `/cs/transfers/:id` and in both lists; the receiving department sees the customer's name and file number only | `cs-c2.test.ts` «a transfer carries the thirteen data items…»; «the receiving department sees only its own transfers…» | ✅ C2 |
| §6.7 | البيانات المطلوبة للتحويل — المرفقات. | Field of `CsTransfer` (`modules/cs/model.ts`), shown on `/cs/transfers/:id` and in both lists; the receiving department sees the customer's name and file number only | `cs-c2.test.ts` «a transfer carries the thirteen data items…»; «the receiving department sees only its own transfers…» | ✅ C2 |
| §6.7 | البيانات المطلوبة للتحويل — الموظف المسؤول عن المتابعة. | Field of `CsTransfer` (`modules/cs/model.ts`), shown on `/cs/transfers/:id` and in both lists; the receiving department sees the customer's name and file number only | `cs-c2.test.ts` «a transfer carries the thirteen data items…»; «the receiving department sees only its own transfers…» | ✅ C2 |
| §6.7 | البيانات المطلوبة للتحويل — تاريخ التحويل. | Field of `CsTransfer` (`modules/cs/model.ts`), shown on `/cs/transfers/:id` and in both lists; the receiving department sees the customer's name and file number only | `cs-c2.test.ts` «a transfer carries the thirteen data items…»; «the receiving department sees only its own transfers…» | ✅ C2 |
| §6.7 | البيانات المطلوبة للتحويل — الموعد المستهدف للمعالجة. | `targetDate` given by the agent (no default until the owner's target table, Q6); past it the follow-up owner and both managers are told once (job `cs.transfers.overdue`) | `cs-c2.test.ts` «past its target date a transfer is told once…» | ✅ C2 |
| §6.7 | البيانات المطلوبة للتحويل — حالة الطلب. | Workflow `cs_transfer`: جديد / قيد المعالجة / بانتظار رد / مكتمل / معاد إلى خدمة العملاء (provisional) / مغلق | `cs-c2.test.ts` «the whole route…»; `cs-notifications.test.ts` «C2: transfer states…» | ✅ C2 («معاد إلى خدمة العملاء» provisional, Q12) |
| §6.7 | البيانات المطلوبة للتحويل — نتيجة المعالجة. | Field of `CsTransfer` (`modules/cs/model.ts`), shown on `/cs/transfers/:id` and in both lists; the receiving department sees the customer's name and file number only | `cs-c2.test.ts` «a transfer carries the thirteen data items…»; «the receiving department sees only its own transfers…» | ✅ C2 |

## §6.8 إدارة العملاء المحتملين (Leads)

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.8 | الهدف — عدم فقدان العملاء والفرص الجديدة الواردة من قنوات التواصل، وتحويلها إلى القسم المسؤول عن استكمال التواصل التجاري أو التنموي. | «تسجيل عميل محتمل» on the conversation → the shared CRM lead with the conversation on it; `/cs/leads` follows state and outcome | `cs-c2.test.ts` «the lead is the CRM record with the §6.8 fields…» | ✅ C2 |
| §6.8 | آلية العمل — 1. تسجيل العميل المحتمل عند وصول استفسار أو طلب تعاون. | `createCsLeadSchema` → `crm.createLead` (fields `region`, `city`, `entityType`, `conversationId` added to the lead); shown on `/cs/leads` | `cs-c2.test.ts` «the lead is the CRM record with the §6.8 fields…» | ✅ C2 |
| §6.8 | آلية العمل — 2. تحديد نوع العميل: فرد، شركة، جهة حكومية، جمعية، مؤسسة. | `entityType` on the lead from `crm.leadEntityTypes` (the §6.8 list, provisional; the customer keeps the SAL §4.1 list — Q10) | `cs-c2.test.ts` «the lead is the CRM record…» (unknown type → 400) | ✅ C2 (list provisional) |
| §6.8 | آلية العمل — 3. تحديد اهتمام العميل أو الخدمة المطلوبة. | `createCsLeadSchema` → `crm.createLead` (fields `region`, `city`, `entityType`, `conversationId` added to the lead); shown on `/cs/leads` | `cs-c2.test.ts` «the lead is the CRM record with the §6.8 fields…» | ✅ C2 |
| §6.8 | آلية العمل — 4. تحديد مصدر العميل. | «مصدر العميل» = the conversation's channel (and platform), set by the server | `cs-c2.test.ts` «the lead is the CRM record…» (channel «منصة اجتماعية — Instagram») | ✅ C2 |
| §6.8 | آلية العمل — 5. تحويل العميل المحتمل إلى القسم المختص. | `createCsLeadSchema` → `crm.createLead` (fields `region`, `city`, `entityType`, `conversationId` added to the lead); shown on `/cs/leads` | `cs-c2.test.ts` «the lead is the CRM record with the §6.8 fields…» | ✅ C2 |
| §6.8 | آلية العمل — 6. متابعة حالة التحويل ومعرفة نتيجة التواصل. | `/cs/leads` and the lead card on the conversation: state, assignee and outcome recorded by Sales / «التنمية»; agent → own referrals, manager → the department's | `cs-c2.test.ts` «the lead is the CRM record…» | ✅ C2 |
| §6.8 | جهات التحويل — المبيعات: العملاء المهتمون بالخدمات التجارية والعقود وبيع المواد. | `targetDepartment: sales`: the Sales managers are told (`crm.lead.referred`) and work it in «العملاء المحتملون»; a lead on a file Customer Service opened hands that file to Sales on conversion (Q9) | `cs-c2.test.ts` «the lead is the CRM record…»; «a lead for «التنمية» reaches its manager…» | ✅ C2 |
| §6.8 | جهات التحويل — التنمية المستدامة والشراكات: الجهات المهتمة بالمبادرات والشراكات والتعاون البيئي. | `targetDepartment: sustainability`: reaches the «التنمية» leads inbox (`/sustainability/leads`) | `cs-c2.test.ts` «a lead for «التنمية» reaches its manager…» | ✅ C2 |
| §6.8 | البيانات المطلوبة — اسم العميل أو الجهة. | `createCsLeadSchema` → `crm.createLead` (fields `region`, `city`, `entityType`, `conversationId` added to the lead); shown on `/cs/leads` | `cs-c2.test.ts` «the lead is the CRM record with the §6.8 fields…» | ✅ C2 |
| §6.8 | البيانات المطلوبة — اسم مسؤول التواصل. | `createCsLeadSchema` → `crm.createLead` (fields `region`, `city`, `entityType`, `conversationId` added to the lead); shown on `/cs/leads` | `cs-c2.test.ts` «the lead is the CRM record with the §6.8 fields…» | ✅ C2 |
| §6.8 | البيانات المطلوبة — رقم الجوال والبريد الإلكتروني. | `createCsLeadSchema` → `crm.createLead` (fields `region`, `city`, `entityType`, `conversationId` added to the lead); shown on `/cs/leads` | `cs-c2.test.ts` «the lead is the CRM record with the §6.8 fields…» | ✅ C2 |
| §6.8 | البيانات المطلوبة — المنطقة والمدينة. | `createCsLeadSchema` → `crm.createLead` (fields `region`, `city`, `entityType`, `conversationId` added to the lead); shown on `/cs/leads` | `cs-c2.test.ts` «the lead is the CRM record with the §6.8 fields…» | ✅ C2 |
| §6.8 | البيانات المطلوبة — نوع الجهة. | `createCsLeadSchema` → `crm.createLead` (fields `region`, `city`, `entityType`, `conversationId` added to the lead); shown on `/cs/leads` | `cs-c2.test.ts` «the lead is the CRM record with the §6.8 fields…» | ✅ C2 |
| §6.8 | البيانات المطلوبة — الخدمة أو مجال الاهتمام. | `createCsLeadSchema` → `crm.createLead` (fields `region`, `city`, `entityType`, `conversationId` added to the lead); shown on `/cs/leads` | `cs-c2.test.ts` «the lead is the CRM record with the §6.8 fields…» | ✅ C2 |
| §6.8 | البيانات المطلوبة — مصدر العميل. | `createCsLeadSchema` → `crm.createLead` (fields `region`, `city`, `entityType`, `conversationId` added to the lead); shown on `/cs/leads` | `cs-c2.test.ts` «the lead is the CRM record with the §6.8 fields…» | ✅ C2 |
| §6.8 | البيانات المطلوبة — تفاصيل الاستفسار. | `createCsLeadSchema` → `crm.createLead` (fields `region`, `city`, `entityType`, `conversationId` added to the lead); shown on `/cs/leads` | `cs-c2.test.ts` «the lead is the CRM record with the §6.8 fields…» | ✅ C2 |
| §6.8 | البيانات المطلوبة — القسم المحال إليه. | `createCsLeadSchema` → `crm.createLead` (fields `region`, `city`, `entityType`, `conversationId` added to the lead); shown on `/cs/leads` | `cs-c2.test.ts` «the lead is the CRM record with the §6.8 fields…» | ✅ C2 |
| §6.8 | البيانات المطلوبة — الموظف المسؤول. | `createCsLeadSchema` → `crm.createLead` (fields `region`, `city`, `entityType`, `conversationId` added to the lead); shown on `/cs/leads` | `cs-c2.test.ts` «the lead is the CRM record with the §6.8 fields…» | ✅ C2 |
| §6.8 | البيانات المطلوبة — حالة العميل المحتمل. | `createCsLeadSchema` → `crm.createLead` (fields `region`, `city`, `entityType`, `conversationId` added to the lead); shown on `/cs/leads` | `cs-c2.test.ts` «the lead is the CRM record with the §6.8 fields…» | ✅ C2 |
| §6.8 | البيانات المطلوبة — نتيجة المتابعة. | `createCsLeadSchema` → `crm.createLead` (fields `region`, `city`, `entityType`, `conversationId` added to the lead); shown on `/cs/leads` | `cs-c2.test.ts` «the lead is the CRM record with the §6.8 fields…» | ✅ C2 |
| §6.8 | حالات العميل المحتمل — جديد، تم التواصل، محال للقسم المختص، قيد المتابعة، فرصة قائمة، تم تحويله إلى عميل، غير مهتم، مغلق. | `LEAD_STATES` of the CRM lead (CS §6.8 verbatim, built with Sales); the lead is referred on creation (plan §11 item 4) | `crm.test.ts`; `cs-c2.test.ts` «the lead is the CRM record…» | ✅ C2 |

## §6.9 إدارة البريد الإلكتروني والاتصالات

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.9 | إمكانية إرسال واستقبال البريد الإلكتروني من داخل النظام. | Sending: composed from the conversation through the mailbox adapter (C3). Receiving: entered by hand as a customer message until an inbound mail adapter exists | `cs-c3.test.ts` «an email from a conversation…» | 🟡 C3 — automatic sending and receiving wait for the mail provider (Q1) |
| §6.9 | ربط البريد بملف العميل والمحادثة ذات العلاقة. | `EmailMessage` with `customerId` and `recordType: cs_conversation`; the outbound message in the thread carries the email id | `cs-c3.test.ts` «an email from a conversation…» | ✅ C3 |
| §6.9 | إمكانية إرفاق العقود والفواتير والتقارير. | «إرسال للعميل» from the customer file attaches the contract, invoice or certificate under the policy; the conversation email attaches the conversation's own files | `cs-c3.test.ts` «the manager downloads and sends…»; «an email from a conversation…» (foreign file → 400) | ✅ C3 |
| §6.9 | تسجيل المكالمات الواردة عبر الرقم الموحد. | A conversation with channel «اتصال», or a `call` message on any conversation; typed by the agent — the unified number is not connected (Q1) | `cs-c1.test.ts` «validation…» (a call is answered when received); «a call is logged…» | ✅ C1 — by manual entry (Q1) |
| §6.9 | تسجيل ملخص المكالمة ونتيجتها. | `CsMessage.body` = the summary, `call.outcome` | `cs-c1.test.ts` «a call is logged with its summary and outcome…» | ✅ C1 |
| §6.9 | إنشاء طلب متابعة من المكالمة. | `call.followUp` → a task in the one tasks store, source `cs_conversation`, in the agent's name; shown on the call and in «مهامي» | `cs-c1.test.ts` «a call is logged with its summary and outcome…» | ✅ C1 |
| §6.9 | ربط المكالمات والمراسلات بسجل العميل. | Calls and messages live on the conversation, the conversation on the customer file (`/cs/customers/:id`) | `cs-c1.test.ts` «search by phone, number or name…» | ✅ C1 — email correspondence C3 |

## §6.10 لوحة التحكم (Dashboard)

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.10 | تعرض لوحة التحكم مؤشرات خدمة العملاء: |  |  | 🔜 C4 |
| §6.10 | إجمالي العملاء — عدد العملاء الأفراد والشركات |  |  | 🔜 C4 |
| §6.10 | العملاء الجدد — عدد العملاء المسجلين خلال الفترة |  |  | 🔜 C4 |
| §6.10 | الطلبات الواردة — عدد الطلبات من جميع القنوات |  |  | 🔜 C4 |
| §6.10 | المحادثات المفتوحة — المحادثات التي لم تتم معالجتها |  |  | 🔜 C4 |
| §6.10 | الشكاوى — عدد الشكاوى وحالاتها |  |  | 🔜 C4 |
| §6.10 | الطلبات المحالة — الطلبات المحولة للأقسام الأخرى |  |  | 🔜 C4 |
| §6.10 | الطلبات المتأخرة — الطلبات التي تجاوزت المدة المستهدفة |  |  | 🔜 C4 |
| §6.10 | العملاء المحتملون — عدد Leads الواردة |  |  | 🔜 C4 |
| §6.10 | تحويل العملاء المحتملين — عدد العملاء الذين تحولوا إلى فرص أو عملاء فعليين |  |  | 🔜 C4 |
| §6.10 | العملاء غير النشطين — العملاء الذين تجاوزوا 60 يوماً دون نشاط |  |  | 🔜 C4 |
| §6.10 | رضا العملاء — متوسط تقييم الخدمة |  |  | 🔜 C4 |
| §6.10 | متوسط وقت الاستجابة — المدة بين وصول الطلب وأول رد |  |  | 🔜 C4 |

## §6.11 مؤشرات الأداء (KPIs)

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.11 | متوسط زمن الاستجابة للعميل. |  |  | 🔜 C4 |
| §6.11 | متوسط زمن إغلاق الشكوى أو الطلب. |  |  | 🔜 C4 |
| §6.11 | نسبة الطلبات المغلقة ضمن المدة المستهدفة. |  |  | 🔜 C4 |
| §6.11 | نسبة رضا العملاء. |  |  | 🔜 C4 |
| §6.11 | عدد العملاء الجدد شهرياً. |  |  | 🔜 C4 |
| §6.11 | عدد العملاء المحتملين المحولين للمبيعات والتنمية. |  |  | 🔜 C4 |
| §6.11 | نسبة تحويل العملاء المحتملين إلى فرص فعلية. |  |  | 🔜 C4 |
| §6.11 | عدد العملاء غير النشطين الذين تمت إعادة تنشيطهم. |  |  | 🔜 C4 |
| §6.11 | عدد الشكاوى المتكررة. |  |  | 🔜 C4 |
| §6.11 | نسبة الطلبات التي تم تحويلها للقسم الصحيح من أول مرة. |  |  | 🔜 C4 |

## §6.12 الصلاحيات والمتطلبات التقنية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.12 | الصلاحيات — مدير خدمة العملاء: إدارة الموظفين والمحادثات والطلبات والتقارير والتحويلات. | Role `cs_manager` (implied by managing the `cs` department): all conversations, assign / reassign, department settings (`cs.lists`) | `cs-c1.test.ts` «the holder or the manager changes a conversation…»; «nothing is late while…» (settings) | 🟡 C1 — reports C4, transfers C2 |
| §6.12 | الصلاحيات — موظف خدمة العملاء: استقبال المحادثات والرد على العملاء وفتح الطلبات وتحويلها وفق الصلاحيات. | Role `cs_agent`: inbox, register, reply, take, transfer and refer leads on the conversations he holds | `cs-c1.test.ts`; `cs-c2.test.ts` | ✅ C1 + C2 |
| §6.12 | الصلاحيات — الأقسام المستلمة: الاطلاع على الطلبات المحالة إليها وتحديث حالة المعالجة وإضافة النتيجة. | Members of a department in `cs.transferDepartments` see the transfers addressed to it (`/incoming/cs`), take or are assigned one, update the state, ask Customer Service, record the result or return it as not theirs; nothing of the conversation is served to them | `cs-c2.test.ts` «the receiving department sees only its own transfers…» | ✅ C2 |
| §6.12 | الصلاحيات — الإدارة التنفيذية: الاطلاع على التقارير والمؤشرات حسب الصلاحية. |  |  | 🔜 C4 |
| §6.12 | المتطلبات التقنية — ربط قنوات التواصل المتاحة عبر التكاملات الرسمية. | `channels.ts`: `ChannelAdapter` (verify, parseInbound, send), registry, `channelStatus`; `ingest` idempotent on the provider's message id. No adapter registered | `cs-c1.test.ts` «nothing is connected…»; `cs-notifications.test.ts` (no `registerChannelAdapter({` in shipped code) | 🟡 C1 seams — real integrations wait for providers (Q1) |
| §6.12 | المتطلبات التقنية — شاشة موحدة للمحادثات. | `/cs/inbox` | `cs-c1.test.ts` «members of the department…» | ✅ C1 |
| §6.12 | المتطلبات التقنية — ملف موحد للعميل مرتبط بنظام CRM. | `/cs/customers/:id` on the one CRM file | `cs-c3.test.ts` | ✅ C3 |
| §6.12 | المتطلبات التقنية — دعم البحث عن العميل وربط المحادثات السابقة. | `/cs/customers/search` (phone, customer number, name, contact person); inbox search through the file; «محادثات سابقة للعميل» on the conversation (by file or by phone) | `cs-c1.test.ts` «search by phone, number or name…»; «a repeated complaint…» | ✅ C1 |
| §6.12 | المتطلبات التقنية — إدارة المرفقات والمستندات. | `core/files` with the owner record `cs_conversation` | `cs-c1.test.ts` «a reply starts the handling…» | ✅ C1 |
| §6.12 | المتطلبات التقنية — نظام تحويل الطلبات بين الأقسام. | `modules/cs/transfers.service.ts` + workflow `cs_transfer` | `cs-c2.test.ts` (all) | ✅ C2 |
| §6.12 | المتطلبات التقنية — إشعارات تلقائية عند التحويل والتحديث والتأخير. | `cs.transfer.created / assigned / updated / result / returned / sent_back / overdue`, `cs.conversation.*_overdue` | `cs-notifications.test.ts`; `cs-c2.test.ts` «past its target date…» | ✅ C2 |
| §6.12 | المتطلبات التقنية — تحديد صلاحيات مشاركة بيانات العملاء. | `cs.sharePolicy` + `/cs/share-policy` | `cs-c3.test.ts` «the policy is changed…» | ✅ C3 |
| §6.12 | المتطلبات التقنية — حفظ سجل التواصل والتحويلات والإجراءات. | `CsMessage`, `CsEvent` (conversation and transfer), core stage log, audit on every write | `cs-c2.test.ts` «the whole route…» (seven stage-log rows, nine log entries) | ✅ C2 |
| §6.12 | المتطلبات التقنية — دعم تصدير التقارير بصيغتي Excel وPDF. |  |  | 🔜 C4 |

## §6.13 المخرجات المطلوبة من قسم التقنية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.13 | 1. صفحة إدارة عملاء التطبيق والأفراد. | `/cs/individuals`: individual files with region, segment, last contact; notice that the app part waits | `cs-c3.test.ts` «two pages by kind…» | 🟡 C3 — app columns wait for the customer-app decision (Q4) |
| §6.13 | 2. صفحة إدارة عملاء الشركات والجهات. | `/cs/organizations` | `cs-c3.test.ts` «two pages by kind…» | ✅ C3 |
| §6.13 | 3. ملف موحد للعميل مرتبط بنظام CRM. | `/cs/customers/:id`: basic data, contacts, segment, conversations and the shared data sections | `cs-c3.test.ts` | ✅ C3 |
| §6.13 | 4. شاشة موحدة لربط قنوات التواصل والمحادثات. | `/cs/inbox`, `/cs/conversations/:id`; channel badges «إدخال يدوي — لم يُربط بعد» | `cs-c1.test.ts` (all) | ✅ C1 — by manual entry (Q1) |
| §6.13 | 5. نظام إدارة الشكاوى والاستفسارات والاقتراحات. | The inbox filtered by type, states, result, rating, repeated-complaint mark; `/cs` counts by type | `cs-c1.test.ts` «مكتمل needs the result…»; «a repeated complaint…» | ✅ C1 |
| §6.13 | 6. نظام إتاحة بيانات العميل والمرفقات المسموح بمشاركتها. | Share policy, file sections, download and send, `/cs/share-log`, `/cs/share-policy` | `cs-c3.test.ts` | ✅ C3 |
| §6.13 | 7. نظام تحويل الطلبات إلى الأقسام المختصة. | `/cs/transfers`, `/cs/transfers/:id`, «تحويل إلى قسم» on the conversation, `/incoming/cs` for the receiving departments | `cs-c2.test.ts` | ✅ C2 |
| §6.13 | 8. نظام إدارة العملاء المحتملين وتحويلهم للمبيعات والتنمية. | «تسجيل عميل محتمل» on the conversation, `/cs/leads`; `/cs/refer-lead` stays | `cs-c2.test.ts` «the lead is the CRM record…» | ✅ C2 |
| §6.13 | 9. نظام البريد الإلكتروني والاتصالات. | Calls on the conversation (C1); email composed from the conversation and documents sent from the file (C3) | `cs-c1.test.ts` «a call is logged…»; `cs-c3.test.ts` «an email from a conversation…» | ✅ C1 + C3 — mail provider not connected (Q1) |
| §6.13 | 10. لوحة تحكم ومؤشرات أداء وتقارير خدمة العملاء. |  |  | 🔜 C4 |
