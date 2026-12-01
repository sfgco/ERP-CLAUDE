# Customer Service [CS] — demo walk

Slices (docs/CS_PLAN.md §9; the spec has no phases of its own): **C1** الصندوق الموحد والمحادثات · **C2** التحويل إلى الأقسام والعملاء المحتملون · **C3** ملف العميل وإتاحة البيانات · **C4** لوحة التحكم والمؤشرات والتقارير والعملاء غير النشطين. Built on the branches `cs-c1` … `cs-c4`; **not merged** until the owner walks all four (DECISIONS §27).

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
| `sultan@eayni.local` | مدير المبيعات | has no «خدمة العملاء» menu; `/cs/inbox` answers «لا تملك صلاحية» |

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
