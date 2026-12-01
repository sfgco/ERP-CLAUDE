# CS coverage — every bullet of `docs/SPECS.md` `# CS — خدمة العملاء` → where it lives → the test that proves it

Rule: nothing is dropped silently. A row that is not built yet names its slice or what it waits for. Spec text is verbatim; the words before « — » are the spec's own sub-heading for that list. Slices (`docs/CS_PLAN.md` §9 — the spec has no phases of its own): C1 inbox and conversations · C2 transfers and leads · C3 customer file and data sharing · C4 dashboard, KPIs, reports, inactive customers. Questions Q1–Q19 are in `docs/CS_PLAN.md` §10.

Status legend: ✅ built · 🟡 built in part, the row says what is missing · 🔜 planned slice · ⏸ waits for an owner answer or another module.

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
| §6.2 | المتطلبات — ملف موحد للعميل الفرد أو الشركة مرتبط بالتطبيق ونظام CRM. |  |  | 🔜 C3 |
| §6.2 | المتطلبات — تصنيف العملاء حسب الشريحة والمنطقة والكمية المجمعة. |  |  | 🔜 C3 |
| §6.2 | المتطلبات — محرك احتساب نقاط ومكافآت قابل للتعديل حسب السياسة المعتمدة. |  |  | 🔜 after C4 — waits for the customer-app decision (Q4) |
| §6.2 | المتطلبات — إصدار شهادات التدوير والأثر البيئي آلياً عند استيفاء الشروط. |  |  | 🔜 after C4 — waits for the customer-app decision (Q4) |
| §6.2 | المتطلبات — تنبيه آلي بالعملاء غير النشطين لأكثر من 60 يوماً. |  |  | 🔜 C4 |
| §6.2 | المتطلبات — عرض سجل الطلبات والزيارات والأوزان والمكافآت الخاصة بالعميل. |  |  | 🔜 C3 |

## §6.3 إدارة عملاء الشركات والجهات

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.3 | الهدف — تنظيم التواصل مع الشركات والجهات المتعاقدة أو المهتمة بخدمات الجمعية. |  |  | 🔜 C3 |
| §6.3 | المتطلبات — إنشاء ملف موحد لكل شركة أو جهة. |  |  | 🔜 C3 |
| §6.3 | المتطلبات — تسجيل بيانات التواصل والمسؤولين المعنيين. |  |  | 🔜 C3 |
| §6.3 | المتطلبات — عرض العقود والاتفاقيات المرتبطة بالعميل حسب الصلاحيات. |  |  | 🔜 C3 |
| §6.3 | المتطلبات — متابعة طلبات الجمع والخدمات والزيارات. |  |  | 🔜 C3 |
| §6.3 | المتطلبات — إتاحة الاطلاع على الفواتير والشهادات والتقارير السابقة المسموح بمشاركتها. |  |  | 🔜 C3 |
| §6.3 | المتطلبات — متابعة الكميات والأوزان المجمعة من كل جهة. |  |  | 🔜 C3 |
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
| §6.4 | المتطلبات — إمكانية الرد وإرسال البريد الإلكتروني من داخل النظام. |  |  | 🔜 C3 |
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
| §6.5 | القسم المحال إليه — المبيعات، التنمية، التشغيل، المالية أو غيرها |  |  | 🔜 C2 |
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
| §6.5 | أنواع المحادثات التي يجب دعمها — عميل محتمل (Lead). | Type `lead` on the conversation; the lead record itself is opened from it in C2 | `cs-notifications.test.ts` «the lists of CS §6.5…» | 🟡 C1 — the lead record from the conversation C2 |
| §6.5 | أنواع المحادثات التي يجب دعمها — عميل غير مصنف أو تواصل عشوائي. | Type `unclassified`; closed directly with a reason (`dismiss`) | `cs-c1.test.ts` «مكتمل needs the result…» | ✅ C1 |

## §6.6 قاعدة بيانات العميل وإتاحة المعلومات لخدمة العملاء

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.6 | الهدف — تمكين موظف خدمة العملاء من الوصول إلى المعلومات اللازمة للإجابة عن استفسارات العميل ومعالجة مشكلاته، بدلاً من الاكتفاء بنقل المحادثات بين الأقسام. |  |  | 🔜 C3 |
| §6.6 | عند فتح ملف العميل، تظهر البيانات المسموح بمشاركتها، ومنها: |  |  | 🔜 C3 |
| §6.6 | بيانات العميل الأساسية ووسائل التواصل. |  |  | 🔜 C3 |
| §6.6 | العقد المتفق عليه ومرفقاته. |  |  | 🔜 C3 |
| §6.6 | آخر فاتورة وحالتها. |  |  | 🔜 C3 |
| §6.6 | آخر زيارة ميدانية ونتيجتها. |  |  | 🔜 C3 |
| §6.6 | طلبات الجمع السابقة والحالية. |  |  | 🔜 C3 |
| §6.6 | الأوزان والكميات المسجلة. |  |  | 🔜 C3 |
| §6.6 | حالة الطلب أو الخدمة. |  |  | 🔜 C3 |
| §6.6 | الشهادات والتقارير السابقة القابلة للمشاركة. |  |  | 🔜 C3 |
| §6.6 | الشكاوى والمشكلات السابقة وحالة معالجتها. |  |  | 🔜 C3 |
| §6.6 | آلية الاستخدام — 1. يبحث الموظف عن العميل برقم الجوال أو رقم العميل أو اسم الجهة. |  |  | 🔜 C3 |
| §6.6 | آلية الاستخدام — 2. يفتح ملف العميل الموحد. |  |  | 🔜 C3 |
| §6.6 | آلية الاستخدام — 3. يختار نوع المعلومة المطلوبة. |  |  | 🔜 C3 |
| §6.6 | آلية الاستخدام — 4. يعرض النظام البيانات والمستندات المسموح بها. |  |  | 🔜 C3 |
| §6.6 | آلية الاستخدام — 5. يتمكن الموظف من إرسال المرفق للعميل عبر القناة المناسبة، إذا كانت لديه صلاحية المشاركة. |  |  | 🔜 C3 |
| §6.6 | آلية الاستخدام — 6. يتم توثيق عملية المشاركة في سجل العميل. |  |  | 🔜 C3 |
| §6.6 | ضوابط الصلاحيات — لا يتم إتاحة جميع بيانات الأقسام تلقائياً لخدمة العملاء. |  |  | 🔜 C3 |
| §6.6 | ضوابط الصلاحيات — يتم تحديد البيانات القابلة للاطلاع والمشاركة مسبقاً. |  |  | 🔜 C3 |
| §6.6 | ضوابط الصلاحيات — البيانات المالية أو العقود والمستندات الحساسة تخضع لصلاحيات محددة. |  |  | 🔜 C3 |
| §6.6 | ضوابط الصلاحيات — تسجيل عمليات الاطلاع والتنزيل والإرسال. |  |  | 🔜 C3 |
| §6.6 | ضوابط الصلاحيات — عدم إظهار محادثات الأقسام الداخلية أو ملاحظاتها الخاصة للعميل. |  |  | 🔜 C3 |

## §6.7 تحويل الطلبات إلى الأقسام المختصة

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.7 | الهدف — تمكين موظف خدمة العملاء من معالجة الاستفسارات البسيطة مباشرة، وتحويل الطلبات التي تتطلب تدخلاً من قسم آخر مع توضيح أهمية الطلب وسبب التحويل. |  |  | 🔜 C2 |
| §6.7 | المبيعات — طلبات الأسعار، العقود، الخدمات، فرص العملاء المحتملين |  |  | 🔜 C2 |
| §6.7 | التنمية المستدامة والشراكات — المبادرات، الشراكات، شهادات الأثر والتدوير |  |  | 🔜 C2 |
| §6.7 | التشغيل — تأخر الجمع، الزيارات، الحاويات، استلام المواد |  |  | 🔜 C2 |
| §6.7 | المالية — الفواتير، المدفوعات، المبالغ المستحقة |  |  | 🔜 C2 |
| §6.7 | التقنية — مشاكل التطبيق، الحسابات، تسجيل الدخول والأعطال |  |  | 🔜 C2 |
| §6.7 | التسويق — الحملات، التعاونات الإعلامية، الاستفسارات التسويقية |  |  | 🔜 C2 |
| §6.7 | آلية التحويل — 1. تحديد نوع الطلب والقسم المسؤول. |  |  | 🔜 C2 |
| §6.7 | آلية التحويل — 2. كتابة وصف واضح للمشكلة أو الخدمة المطلوبة. |  |  | 🔜 C2 |
| §6.7 | آلية التحويل — 3. تحديد مستوى الأهمية: عالٍ، متوسط، منخفض. |  |  | 🔜 C2 |
| §6.7 | آلية التحويل — 4. إرفاق المستندات والبيانات ذات العلاقة. |  |  | 🔜 C2 |
| §6.7 | آلية التحويل — 5. إرسال الطلب للقسم المختص. |  |  | 🔜 C2 |
| §6.7 | آلية التحويل — 6. إشعار القسم المستلم بوجود طلب جديد. |  |  | 🔜 C2 |
| §6.7 | آلية التحويل — 7. متابعة حالة الطلب من خدمة العملاء. |  |  | 🔜 C2 |
| §6.7 | آلية التحويل — 8. استقبال نتيجة المعالجة وإفادة العميل. |  |  | 🔜 C2 |
| §6.7 | آلية التحويل — 9. إغلاق الطلب بعد التأكد من معالجة المشكلة أو تقديم الإجابة. |  |  | 🔜 C2 |
| §6.7 | البيانات المطلوبة للتحويل — رقم الطلب. |  |  | 🔜 C2 |
| §6.7 | البيانات المطلوبة للتحويل — اسم العميل ورقم ملفه. |  |  | 🔜 C2 |
| §6.7 | البيانات المطلوبة للتحويل — القسم المحيل. |  |  | 🔜 C2 |
| §6.7 | البيانات المطلوبة للتحويل — القسم المستلم. |  |  | 🔜 C2 |
| §6.7 | البيانات المطلوبة للتحويل — نوع الطلب. |  |  | 🔜 C2 |
| §6.7 | البيانات المطلوبة للتحويل — مستوى الأهمية. |  |  | 🔜 C2 |
| §6.7 | البيانات المطلوبة للتحويل — وصف المشكلة أو المطلوب. |  |  | 🔜 C2 |
| §6.7 | البيانات المطلوبة للتحويل — المرفقات. |  |  | 🔜 C2 |
| §6.7 | البيانات المطلوبة للتحويل — الموظف المسؤول عن المتابعة. |  |  | 🔜 C2 |
| §6.7 | البيانات المطلوبة للتحويل — تاريخ التحويل. |  |  | 🔜 C2 |
| §6.7 | البيانات المطلوبة للتحويل — الموعد المستهدف للمعالجة. |  |  | 🔜 C2 |
| §6.7 | البيانات المطلوبة للتحويل — حالة الطلب. |  |  | 🔜 C2 |
| §6.7 | البيانات المطلوبة للتحويل — نتيجة المعالجة. |  |  | 🔜 C2 |

## §6.8 إدارة العملاء المحتملين (Leads)

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.8 | الهدف — عدم فقدان العملاء والفرص الجديدة الواردة من قنوات التواصل، وتحويلها إلى القسم المسؤول عن استكمال التواصل التجاري أو التنموي. |  |  | 🔜 C2 |
| §6.8 | آلية العمل — 1. تسجيل العميل المحتمل عند وصول استفسار أو طلب تعاون. |  |  | 🔜 C2 |
| §6.8 | آلية العمل — 2. تحديد نوع العميل: فرد، شركة، جهة حكومية، جمعية، مؤسسة. |  |  | 🔜 C2 |
| §6.8 | آلية العمل — 3. تحديد اهتمام العميل أو الخدمة المطلوبة. |  |  | 🔜 C2 |
| §6.8 | آلية العمل — 4. تحديد مصدر العميل. |  |  | 🔜 C2 |
| §6.8 | آلية العمل — 5. تحويل العميل المحتمل إلى القسم المختص. |  |  | 🔜 C2 |
| §6.8 | آلية العمل — 6. متابعة حالة التحويل ومعرفة نتيجة التواصل. |  |  | 🔜 C2 |
| §6.8 | جهات التحويل — المبيعات: العملاء المهتمون بالخدمات التجارية والعقود وبيع المواد. |  |  | 🔜 C2 |
| §6.8 | جهات التحويل — التنمية المستدامة والشراكات: الجهات المهتمة بالمبادرات والشراكات والتعاون البيئي. |  |  | 🔜 C2 |
| §6.8 | البيانات المطلوبة — اسم العميل أو الجهة. |  |  | 🔜 C2 |
| §6.8 | البيانات المطلوبة — اسم مسؤول التواصل. |  |  | 🔜 C2 |
| §6.8 | البيانات المطلوبة — رقم الجوال والبريد الإلكتروني. |  |  | 🔜 C2 |
| §6.8 | البيانات المطلوبة — المنطقة والمدينة. |  |  | 🔜 C2 |
| §6.8 | البيانات المطلوبة — نوع الجهة. |  |  | 🔜 C2 |
| §6.8 | البيانات المطلوبة — الخدمة أو مجال الاهتمام. |  |  | 🔜 C2 |
| §6.8 | البيانات المطلوبة — مصدر العميل. |  |  | 🔜 C2 |
| §6.8 | البيانات المطلوبة — تفاصيل الاستفسار. |  |  | 🔜 C2 |
| §6.8 | البيانات المطلوبة — القسم المحال إليه. |  |  | 🔜 C2 |
| §6.8 | البيانات المطلوبة — الموظف المسؤول. |  |  | 🔜 C2 |
| §6.8 | البيانات المطلوبة — حالة العميل المحتمل. |  |  | 🔜 C2 |
| §6.8 | البيانات المطلوبة — نتيجة المتابعة. |  |  | 🔜 C2 |
| §6.8 | حالات العميل المحتمل — جديد، تم التواصل، محال للقسم المختص، قيد المتابعة، فرصة قائمة، تم تحويله إلى عميل، غير مهتم، مغلق. |  |  | 🔜 C2 |

## §6.9 إدارة البريد الإلكتروني والاتصالات

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.9 | إمكانية إرسال واستقبال البريد الإلكتروني من داخل النظام. |  |  | 🔜 C3 |
| §6.9 | ربط البريد بملف العميل والمحادثة ذات العلاقة. |  |  | 🔜 C3 |
| §6.9 | إمكانية إرفاق العقود والفواتير والتقارير. |  |  | 🔜 C3 |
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
| §6.12 | الصلاحيات — موظف خدمة العملاء: استقبال المحادثات والرد على العملاء وفتح الطلبات وتحويلها وفق الصلاحيات. | Role `cs_agent` (implied by membership): sees the inbox, registers, replies, takes an unassigned conversation, changes the ones he holds | `cs-c1.test.ts` «members of the department carry the implied roles…» | 🟡 C1 — transferring C2 |
| §6.12 | الصلاحيات — الأقسام المستلمة: الاطلاع على الطلبات المحالة إليها وتحديث حالة المعالجة وإضافة النتيجة. |  |  | 🔜 C2 |
| §6.12 | الصلاحيات — الإدارة التنفيذية: الاطلاع على التقارير والمؤشرات حسب الصلاحية. |  |  | 🔜 C4 |
| §6.12 | المتطلبات التقنية — ربط قنوات التواصل المتاحة عبر التكاملات الرسمية. | `channels.ts`: `ChannelAdapter` (verify, parseInbound, send), registry, `channelStatus`; `ingest` idempotent on the provider's message id. No adapter registered | `cs-c1.test.ts` «nothing is connected…»; `cs-notifications.test.ts` (no `registerChannelAdapter({` in shipped code) | 🟡 C1 seams — real integrations wait for providers (Q1) |
| §6.12 | المتطلبات التقنية — شاشة موحدة للمحادثات. | `/cs/inbox` | `cs-c1.test.ts` «members of the department…» | ✅ C1 |
| §6.12 | المتطلبات التقنية — ملف موحد للعميل مرتبط بنظام CRM. |  |  | 🔜 C3 |
| §6.12 | المتطلبات التقنية — دعم البحث عن العميل وربط المحادثات السابقة. | `/cs/customers/search` (phone, customer number, name, contact person); inbox search through the file; «محادثات سابقة للعميل» on the conversation (by file or by phone) | `cs-c1.test.ts` «search by phone, number or name…»; «a repeated complaint…» | ✅ C1 |
| §6.12 | المتطلبات التقنية — إدارة المرفقات والمستندات. | `core/files` with the owner record `cs_conversation` | `cs-c1.test.ts` «a reply starts the handling…» | ✅ C1 |
| §6.12 | المتطلبات التقنية — نظام تحويل الطلبات بين الأقسام. |  |  | 🔜 C2 |
| §6.12 | المتطلبات التقنية — إشعارات تلقائية عند التحويل والتحديث والتأخير. |  |  | 🔜 C2 |
| §6.12 | المتطلبات التقنية — تحديد صلاحيات مشاركة بيانات العملاء. |  |  | 🔜 C3 |
| §6.12 | المتطلبات التقنية — حفظ سجل التواصل والتحويلات والإجراءات. | `CsMessage`, `CsEvent`, core stage log and audit on every write | `cs-c1.test.ts` «a reply starts the handling…» (events and stage log) | 🟡 C1 — transfers C2 |
| §6.12 | المتطلبات التقنية — دعم تصدير التقارير بصيغتي Excel وPDF. |  |  | 🔜 C4 |

## §6.13 المخرجات المطلوبة من قسم التقنية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6.13 | 1. صفحة إدارة عملاء التطبيق والأفراد. |  |  | 🔜 C3 |
| §6.13 | 2. صفحة إدارة عملاء الشركات والجهات. |  |  | 🔜 C3 |
| §6.13 | 3. ملف موحد للعميل مرتبط بنظام CRM. | `/cs/customers`, `/cs/customers/:id`: the one CRM file read through `crm` service functions — basic data, contact persons, the customer's conversations | `cs-c1.test.ts` «search by phone, number or name…» | 🟡 C1 basic — shared data of other departments C3 |
| §6.13 | 4. شاشة موحدة لربط قنوات التواصل والمحادثات. | `/cs/inbox`, `/cs/conversations/:id`; channel badges «إدخال يدوي — لم يُربط بعد» | `cs-c1.test.ts` (all) | ✅ C1 — by manual entry (Q1) |
| §6.13 | 5. نظام إدارة الشكاوى والاستفسارات والاقتراحات. | The inbox filtered by type, states, result, rating, repeated-complaint mark; `/cs` counts by type | `cs-c1.test.ts` «مكتمل needs the result…»; «a repeated complaint…» | ✅ C1 |
| §6.13 | 6. نظام إتاحة بيانات العميل والمرفقات المسموح بمشاركتها. |  |  | 🔜 C3 |
| §6.13 | 7. نظام تحويل الطلبات إلى الأقسام المختصة. |  |  | 🔜 C2 |
| §6.13 | 8. نظام إدارة العملاء المحتملين وتحويلهم للمبيعات والتنمية. |  |  | 🔜 C2 |
| §6.13 | 9. نظام البريد الإلكتروني والاتصالات. | Calls: logged on the conversation with outcome and follow-up task | `cs-c1.test.ts` «a call is logged…» | 🟡 C1 calls — email C3 |
| §6.13 | 10. لوحة تحكم ومؤشرات أداء وتقارير خدمة العملاء. |  |  | 🔜 C4 |
