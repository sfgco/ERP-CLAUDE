# Customer Service [CS] — demo walk

Slices (docs/CS_PLAN.md §9; the spec has no phases of its own): **C1** الصندوق الموحد والمحادثات · **C2** التحويل إلى الأقسام والعملاء المحتملون · **C3** ملف العميل وإتاحة البيانات · **C4** لوحة التحكم والمؤشرات والتقارير والعملاء غير النشطين. Built on the branches `cs-c1` … `cs-c4`; **not merged** until the owner walks all four (DECISIONS §27). Steps 1–10 are C1, 11–18 C2, 19–24 C3, 25–30 C4.

**Not checked in a browser:** the owner asked that his browser is not driven; every step below rests on the API tests and the source tests until he walks it.

## Run it
```bash
cd ../erp-1-cs
pnpm install && pnpm seed && pnpm dev      # API http://localhost:4400 · web http://localhost:5240 · DB eayni_cs
```
Sample logins (password `Sample12345!`, sample data only; **every customer name and phone number in the sample is invented**):

| Login | Who | What to look at |
|---|---|---|
| `munira@eayni.local` | مديرة خدمة العملاء | the whole «خدمة العملاء» menu; assigns and reassigns; «إعدادات خدمة العملاء» |
| `arwa@eayni.local` | موظفة خدمة العملاء | registers conversations, replies, logs calls, opens customer files |
| `bader@eayni.local` | موظف خدمة العملاء | sees the same inbox; may add to a colleague's conversation but not change its state |
| `abdullah@eayni.local` | الإدارة التنفيذية | reads conversations and customer files; cannot change them |
| `sultan@eayni.local` | مدير المبيعات | has no «خدمة العملاء» inbox; C2: «الوارد من خدمة العملاء» and the leads referred by Customer Service |
| `khalid@eayni.local` | مدير التشغيل | C2: «الوارد من خدمة العملاء» — assigns, records results, returns what is not Operations' |
| `rashed@eayni.local` | موظف التشغيل | C2: the same queue; takes a transfer, asks Customer Service a question |
| `ahmed@eayni.local` | مدير التنمية المستدامة | C2: «العملاء المحتملون» of «التنمية» — the lead from the website |
| `lama@eayni.local` | مديرة التسويق | C4: «طلبات إعادة التنشيط» — answers Customer Service's request with a campaign |

## Walk — C1 (about 10 minutes)

1. **Home** — arwa → «خدمة العملاء ← الصفحة الرئيسية للقسم» `/cs`: seven counters (محادثاتي المفتوحة، بلا موظف مسؤول، جديدة، بانتظار رد، محالة لقسم آخر، متأخرة، مكتملة بانتظار الإغلاق); each opens the inbox filtered. Below: her open conversations, and the open ones by type and by channel. «متأخرة» is 0: no target time is set.
2. **Inbox** — «المحادثات والطلبات» `/cs/inbox`: ten sample conversations. The badges on top say for each channel «إدخال يدوي — لم يُربط بعد». Filter by state, type («شكوى» = the complaints view), channel, priority, agent; «الشكاوى المتكررة» shows the one linked to an earlier complaint. Search by a phone number or by «تجريبي». At phone width the list is cards.
3. **New conversation** — «محادثة جديدة»: search the customer by phone, number or name (try `0500000021`), or type the caller's name and phone. Choose the channel («منصة اجتماعية» shows the platform list), the type, the priority, the arrival time; subject and details; attach a file. Saving opens the conversation, «جديد», in arwa's name. A conversation with channel «اتصال» already has «أول رد» = its arrival time.
4. **Thread** — on the conversation: «رد على العميل» adds the reply with the note «سُجّل هنا وأُرسل من أداة القناة نفسها» and moves the state to «قيد المعالجة»; «رسالة من العميل», «تسجيل مكالمة» (direction, outcome, «إنشاء طلب متابعة من المكالمة» → a task that appears in «مهامي» linked to the conversation) and «ملاحظة داخلية» (amber, «لا تظهر للعميل»). Nothing in the thread can be edited or removed.
5. **States** — «بانتظار رد العميل» then a «رسالة من العميل» brings it back to «قيد المعالجة». «تسجيل نتيجة المعالجة» refuses an empty result; then «إغلاق بعد إفادة العميل» with «تقييم الخدمة» 1–5 (optional). A closed conversation shows «المحادثة مغلقة؛ سجلها محفوظ للاطلاع فقط». On a «مكتمل» conversation «إعادة إلى المعالجة» asks for a reason. «إغلاق تواصل غير مصنف» appears only for the type «غير مصنف».
6. **Customer card** — a conversation typed with a caller: «المحادثة غير مرتبطة بملف عميل بعد», with «ربط بـ …» when a file has the same phone, «ربط بملف عميل» (search) and «إنشاء ملف عميل». Creating a file with a phone that exists shows «يوجد ملف مطابق» with «استخدام هذا الملف» / «عميل آخر — أنشئ ملفاً جديداً». «محادثات سابقة للعميل» lists the same customer's or the same phone's earlier conversations.
7. **Customer file** — «ملفات العملاء» `/cs/customers`: search, open «عميل تجريبي — فرد»: basic data, contact persons, counters (conversations, open, complaints) and the conversations. «محادثة جديدة» from the file starts one on it.
8. **Distribution** — bader opens one of arwa's conversations: he can add a message, the state buttons are not offered. munira → «إسناد إلى موظف»: choosing bader asks «سبب إعادة الإسناد»; both get the notification «أُسندت إليك محادثة عميل»; the log shows who had it and why it moved.
9. **Target times** — munira → «إعدادات خدمة العملاء» `/cs/settings`: «المدة المستهدفة للرد الأول» and «لمعالجة الطلب» per priority are empty («غير محدد»); the conversation shows «لم تُحدد المدة المستهدفة». Enter 30 and 120 minutes for «عالية», register a high-priority conversation with an arrival time three hours ago: it carries «تأخر الرد الأول», appears under «المتأخرة», and within five minutes arwa and munira get the two late notifications once. Clear the values afterwards (they are the owner's to set — DECISIONS §27 Q6). «ساعات عمل خدمة العملاء»: unticking «الاحتساب بالوقت التقويمي» counts the minutes inside the working days and hours only.
10. **Permissions** — abdullah opens the inbox and a conversation, no buttons. sultan has no menu group; `/cs/inbox` and `/cs/customers` refuse him. The customer files arwa opened do not appear in Sales' «العملاء» for a rep.

## Walk — C2 (about 10 minutes)

11. **Transfers list** — munira → «التحويلات إلى الأقسام» `/cs/transfers`: five sample transfers — one «جديد» to Operations with a target date, one «بانتظار رد» (Operations asked a question), one «مكتمل» with the result, one «معاد إلى خدمة العملاء» marked «ليس للقسم الصحيح» and withdrawn, and the same request sent to Finance. Filters: department, state («لدى القسم المستلم»), late, mine.
12. **Transfer a conversation** — arwa opens a conversation she holds → «تحويل إلى قسم»: department (the six of §6.7), «نوع الطلب» from that department's list, «مستوى الأهمية» عالٍ / متوسط / منخفض, «الموعد المستهدف للمعالجة» (optional — no default until the owner's targets), description, files. Saving shows «أُحيل الطلب TRF-… إلى …»; the conversation is «محال لقسم آخر» and lists the transfer; a second transfer is refused while this one is with the department.
13. **Receiving department** — khalid → «الوارد من خدمة العملاء» `/incoming/cs`: only Operations' transfers. The page shows the customer's name and file number, never the conversation (the conversation link is absent; `/cs/conversations/…` refuses him). «إسناد إلى موظف في القسم» → rashed; rashed → «بدء المعالجة», «طلب معلومات من خدمة العملاء» (arwa is told; her conversation is back to «قيد المعالجة»).
14. **Answer and result** — arwa on the transfer → «الرد على استفسار القسم» (the conversation is with Operations again). rashed → «تسجيل نتيجة المعالجة» with a file: arwa gets «وصلت نتيجة معالجة طلب محال»; the conversation is «قيد المعالجة» to inform the customer. If the result does not answer the customer: «إعادة إلى القسم لاستكمال المعالجة» with a reason. Otherwise «إغلاق بعد إفادة العميل» — rashed and khalid have no close button.
15. **Wrong department** — khalid on the invoice transfer → «إعادة الطلب: ليس من اختصاص القسم» with a reason: state «معاد إلى خدمة العملاء» (provisional label), arwa and munira told. arwa transfers the same conversation to Finance and withdraws the returned one. «سحب التحويل» also offers «أُحيل إلى قسم غير مختص» for a mistake Customer Service notices itself.
16. **Late transfer** — a transfer whose target date has passed carries «تجاوز الموعد المستهدف» and appears under «المتأخرة»; arwa, munira and khalid are told once.
17. **Lead from a conversation** — arwa on a conversation of type «عميل محتمل» → «تسجيل عميل محتمل»: «القسم المحال إليه» (المبيعات / التنمية المستدامة والشراكات), name, contact, phone and email, region and city, «نوع الجهة» (فرد / شركة / جهة حكومية / جمعية / مؤسسة — provisional), «مصدر العميل» filled from the channel, interest and details. sultan gets «وصول عميل جديد من خدمة العملاء»; ahmed sees the «التنمية» one in his leads inbox. «العملاء المحتملون المحالون» `/cs/leads` shows state, assignee and outcome as Sales or «التنمية» record them; the card on the conversation too.
18. **A file opened by Customer Service** — when Sales converts a lead about such a file, the file moves to Sales with its history; no second file appears.

## Walk — C3 (about 10 minutes)

19. **Individuals and organizations** — arwa → «عملاء التطبيق والأفراد» `/cs/individuals` (the note says the app part waits) and «الشركات والجهات» `/cs/organizations`: search, region, «الشريحة» (the five segments of Marketing). The two files Customer Service opened carry the sample segments.
20. **A Sales customer's file as an agent** — open one of the Sales sample organizations from `/cs/organizations`: «العقد المتفق عليه ومرفقاته» (number, type, dates, state, schedule — no price), «آخر فاتورة وحالتها» (number, dates, total, collection state — no lines, no payments), «طلبات الجمع والزيارات وحالة الخدمة», «الأوزان والكميات المسجلة», «الشهادات», «الشكاوى», «سجل تواصل المبيعات» (date, method and employee only). «بيانات غير متاحة لك» lists the contract and invoice files. No «تنزيل» on them.
21. **The same file as the manager** — munira: «تنزيل» on the contract opens the list of its files; «إرسال للعميل» → channel, recipient, optional conversation and note. By email: «فتح في البريد» opens the draft in her mail client; on WhatsApp: «سُجل الإرسال». «الشريحة» and «إضافة مسؤول» (up to three) on the file.
22. **Share log** — «سجل الاطلاع والإرسال» `/cs/share-log`: the views from steps 20–21, the download and the sends, with masked recipients. arwa sees only her own rows.
23. **Policy** — «سياسة إتاحة البيانات» `/cs/share-policy`: munira reads it («تعدّلها الإدارة التنفيذية أو مدير النظام»). abdullah changes «آخر فاتورة وحالتها» to «المدير فقط» and saves; arwa's file view loses the invoice section and lists it under «بيانات غير متاحة لك». Put it back afterwards.
24. **Email from a conversation** — on a conversation → «إرسال بريد»: to, cc, subject, text, files of the conversation only. The message appears in the thread; «فتح في البريد», then «أُرسلت خارج النظام» marks it sent. The sample has one draft on the email conversation.

## Walk — C4 (about 10 minutes)

25. **Dashboard** — munira → «لوحة خدمة العملاء» `/cs/dashboard`: the twelve cards of §6.10 for the month (switch the month at the top). Every card opens its list with the same count. «الطلبات المتأخرة» says «لم تُحدد المدة المستهدفة»; «رضا العملاء» is the average of the month's ratings. The KPI table follows.
26. **KPIs and targets** — «مؤشرات الأداء والمستهدفات» `/cs/kpi`: the ten KPIs of §6.11 with actual, target and status; «نسبة الطلبات المغلقة ضمن المدة المستهدفة» says «لم تُحدد المدة المستهدفة» until the target times exist. Set a target; change it — a reason is required — and «سجل المستهدفات» keeps both versions. The sample has one target marked «بيانات تجريبية».
27. **Reports** — «تقارير خدمة العملاء» `/cs/reports`: nine reports; pick fields, period, channel, type or agent; «معاينة», «تصدير Excel», «صفحة للطباعة (PDF)». arwa has no reports menu.
28. **Inactive customers** — «العملاء غير النشطين» `/cs/inactive`: the two sample files with no activity for more than 60 days (the explanation of what counts as activity is on top). «أُعيد تنشيطهم» lists customers whose activity returned. munira → «طلب حملة إعادة تنشيط من التسويق» with a note.
29. **Marketing answers** — lama → «طلبات إعادة التنشيط» `/cs/reactivation`: the sample request and munira's; the customers' names and segments, no phone or email. «رقم الحملة» (optional, one of Marketing's campaigns, e.g. a sample `CMP-…`) and the reply → munira is told; the request is «ردّ التسويق».
30. **Sandbox channel** — munira's home page `/cs` has «قناة تجريبية» (not in production): a name, a phone and a text → «فُتحت محادثة جديدة بلا موظف مسؤول»; sending again with the same phone adds to it. The channel badges in the inbox still say «إدخال يدوي — لم يُربط بعد».
