# Marketing [MKT] — demo script

Slices **M1** (MKT §16 «المرحلة الأولى»: المشاريع، الخطط التشغيلية، المهام، التقويم المشترك، التقارير، مؤشرات الأداء — merged into `main` 2026-11-30) **M2** («المرحلة الثانية»: المصروفات، طلبات المشتريات، مسارات الموافقة والإشعارات) **M3** («المرحلة الثالثة»: تتبع الحملات والتحميلات والعملاء المحتملين وتحليل المحتوى) and **M4** («المرحلة الرابعة»: جدولة المحتوى والربط الآلي بمنصات التواصل — the referral program is a seam only) — all merged into `main` 2026-11-30. Plan and decisions: `docs/MARKETING_PLAN.md`, `docs/DECISIONS.md` §25. Coverage: `docs/MARKETING_COVERAGE.md`.

## Run it
```bash
cd ../erp-1-marketing
pnpm install && pnpm seed && pnpm dev      # API http://localhost:4700 · web http://localhost:5270 · DB eayni_marketing
```
Sample logins (password `Sample12345!`, sample data only):

| Login | Who | What to look at |
|---|---|---|
| `hind@eayni.local` | مدير التسويق | everything in the «التسويق» menu; creates projects, sets targets, sends plans |
| `lama@eayni.local` | موظف التسويق | her projects; a project she is not on shows the card only |
| `abdullah@eayni.local` | الإدارة التنفيذية | reads projects, KPIs and reports; approves plans; no platform accounts |
| `reem@eayni.local` | موظفة مبيعات | «التقويم المشترك» only; no Marketing menu |
| `abdulaziz@eayni.local` | مدير المالية | M2: «مصروفات التسويق الواردة» and «تذاكر التسويق الواردة»; approves or rejects |
| `shahad@eayni.local` | موظفة المالية | M2: reviews, asks for completion, «بدء الصرف», «تم الصرف»; cannot approve |
| `nasser@eayni.local` | مدير المشتريات | M2: «تذاكر التسويق الواردة»; adds quotes, executes, delivers |

**Finance and Procurement sample users must enroll two-factor authentication on their first login** (their roles require it — DECISIONS §2): the login asks to scan a code with an authenticator app before the menu opens. Enroll once per user, then walk steps 17 and 19 with them.

The owner walked M1, then M2, M3 and M4 on 2026-11-30 (hind, lama, the executive and reem) and approved them; the Finance and Procurement steps were not walked in the browser (two-factor enrollment) and rest on the API tests.

## Walk (about 15 minutes)

1. **Landing page** — hind → «الرئيسية — التسويق» `/marketing`: shortcuts, projects by state (six sample projects, one in every state), my projects, my tasks, the shared event ahead with its preparation status, campaign reports due (one «متأخر»), plans waiting. [MKT §17]
2. **Projects** — «المشاريع»: open «تطبيق عيني — زيادة التحميلات». Tabs: البيانات (planned budget, «لا توجد بيانات من المالية بعد» for revenue) · المنصات والحسابات · الحملات · الخطة التشغيلية · المستندات والعقود · المحتوى · المهام · التقارير والتحليل · السجل. [MKT §7]
3. **Accounts without passwords** — tab «المنصات والحسابات»: the blue note says the system stores no password; each account shows the handle, the responsible employee, *where* the login is kept and who holds the second factor. «إضافة حساب» has no password box. [MKT §7.1, §15.11, Q1]
4. **Documents and contracts** — «رفع مستند» twice with the same name → «الإصدار 2 من 2» with the uploader and time; «إظهار الإصدارات السابقة». Two sample contracts, one ending in 20 days (expiry alert). [MKT §6.2–6.4, §7.1]
5. **Q13** — log in as lama, open «برنامج الإحالة» or any project → full file (she is on it). Open «عقود الشركات والمصانع» (hind's, lama not on it): «بطاقة تعريفية فقط». [DECISIONS §25 Q13]
6. **Campaigns** — «الحملات»: six campaigns in every state. «عروض نهاية الشهر» → «مستحق»; «زيارات الأحياء» → «متأخر» (owner and manager were notified once; a task «التقرير التحليلي للحملة…» is in the owner's tasks). Open one → «رفع التقرير التحليلي»; the task closes. Tick «تقاريرها مستحقة فقط». [MKT §2.3, §2.6]
7. **Plans** — «الخطط وتقويم المحتوى»: annual plan «معتمدة», this month's content calendar «معتمدة» (month grid, published items green), department operating plan «معتمدة» with «نسبة الالتزام», a project operating plan «بانتظار اعتماد الإدارة العليا», next month's calendar «معادة للتعديل» with the reason. As abdullah: the blue banner «خطط بانتظار اعتمادك» → open → «اعتماد الخطة» / «إعادة للتعديل» (reason required). As hind on an approved plan: «إصدار جديد» → a draft v2; v1 stays in force until v2 is approved. Marks already made stay on v2 while you edit it, and an item marked on v1 in the meantime is carried when v2 is approved. The operating plan of a project is listed only for the people on that project, the manager and the executive (Q13). [MKT §2.1, §6.5–6.6]
8. **Content** — project tab «المحتوى»: lama «إضافة محتوى» (a draft); approval and publishing are step 24 (M3). [MKT §2.7, §4]
9. **Analysis builder** — project tab «التقارير والتحليل»: «تصميم نموذج المتابعة» (tick metrics, add «مؤشر جديد»), «تحديد المستهدف» on a row (a change asks for a reason), «تسجيل نتيجة فعلية», «استيراد من ملف منصة» (asks for the source). The table «النتائج الفعلية لكل منصة وحملة» shows the figure used and every source beside it — the TikTok rows are «مستورد», Instagram «إدخال يدوي», content counts «محسوب من النظام». Month comparison below. «تصدير التقرير (Excel)». [MKT §12]
10. **KPIs and targets** — «مؤشرات الأداء والمستهدفات»: the ten KPIs of §4 (two carry the spec's own target «من الوثيقة»), content per platform, the targets table with every version (old value, new value, who, when, why) and «سحب المستهدف», metric definitions, the Marketing lists (two «مؤقتة حتى الاعتماد»). [MKT §4]
11. **Dashboard** — «لوحة مؤشرات التسويق»: the cards of §13 in the spec's order; «عدد المنشورات» shows target 20, the published count, ratio, remaining, «قيد التنفيذ» and the pace; click a card → the list behind it with the same number. «المصروفات التسويقية» is what Finance paid in the month and «تكلفة اكتساب العميل» divides it by «عدد العملاء من الترويج»; both open the paid expenses behind them (M2). As lama: only her projects' figures. [MKT §13]
12. **Reports** — «تقارير التسويق»: choose a report, filters (months, project, campaign, platform, content type), fields, «معاينة», «تصدير Excel», «PDF (صفحة للطباعة)». All nine reports are live (expenses with M2, campaign results and leads with M3). [MKT §5]
13. **Task calendar** — «تقويم مهام التسويق»: month / week / day, colours of §11; «إضافة مهمة» linked to a project or a campaign; lama can assign to herself only. [MKT §11]
14. **Shared calendar** — as reem (Sales) → «التقويم المشترك»: «ملتقى الاستدامة السنوي»; she may add an event but not change the preparation (Marketing is responsible). As lama: change «حالة التجهيز». An HR employee has no such menu entry. [MKT §9]
15. **Admin** — `/admin/settings` group «التسويق»; `/admin/roles` → «موظف التسويق», «مدير التسويق»; `/admin/workflows` → «اعتماد الخطط التسويقية».

## Walk — M2 (about 10 minutes)

16. **Expenses** — hind → «المصروفات» `/marketing/expenses`: sample requests in every state of MKT §8.2 with who holds each. «طلب مصروف جديد»: project, optional campaign, type, purpose, amount, attachments → saved «جديد» with a number `FRQ-…`. As lama the button «إرسال إلى المالية» is absent (Q6); as hind it is there. [MKT §8, §8.1]
17. **Finance on the same record** — shahad → «مصروفات التسويق الواردة»: the same number, with the Finance label («تحت المراجعة»). Open one: «طلب استكمال بيانات» (reason) sends it back to Marketing as «يحتاج استكمال بيانات». abdulaziz: «اعتماد» (may lower the amount) or «رفض» (reason required). shahad: «بدء الصرف» then «تم الصرف» — the button stays disabled until the payment proof is uploaded. Since Finance F3 the payment is one row of Finance's payments ledger (`PMT-…`, visible in «سجل المدفوعات») and may equally be recorded from Finance's own file of the expense; the approver is refused on both (DECISIONS §29). Back as lama: state, decision, amounts, proof and «سجل الطلب» with every step. [MKT §8.2; FIN §5, §12]
18. **Budget report** — hind → «المصروفات» → tab «التقرير الشهري والميزانية»: filters (project, type, state, month, «شهر الصرف»); per project: planned budget, «المصروف حتى تاريخه», «ملتزم به», remaining, %; the rows below. «تقارير التسويق» → «تقرير المصروفات والميزانية» exports the same to Excel. [MKT §8.2 التقارير, §5]
19. **Procurement ticket** — lama → «طلبات المشتريات والتجهيزات» → «رفع تذكرة إلى قسم المشتريات»: project or a shared-calendar event, type, description, quantity, specifications, need date → `PRQ-…` «جديد»; hind sends it. nasser → «تذاكر التسويق الواردة»: «إضافة عرض سعر» (supplier, amount, file), «تحويل عروض الأسعار إلى المالية» with the recommended quote. abdulaziz approves one quote. nasser: «بدء التنفيذ» → «قيد المعالجة» → «تم التسليم لقسم التسويق». [MKT §10.1–10.2]
20. **Marketing's limits and receipt** — as lama on a ticket with quotes: she reads them and the files, but there is no «إضافة عرض سعر» and no approval button. On the sample ticket «رول أب…» («تم التسليم»): the card «تأكيد استلام المواد» → confirmed once, with who and when. [MKT §10.2 صلاحيات قسم التسويق]
21. **Project file and dashboard** — project «تطبيق عيني» → tabs «المصروفات» (budget line + requests) and «طلبات المشتريات». «لوحة مؤشرات التسويق»: «المصروفات التسويقية» → click → the paid expenses of the month, same total. `/admin/workflows` → «دورة اعتماد المصروفات التسويقية», «مسار تذاكر المشتريات والتجهيزات التسويقية».

## Walk — M3 (about 10 minutes)

22. **Tracking links and promo codes** — lama → «الحملات» → «حمّل التطبيق واطلب أول جمع» → card «روابط التتبع والرموز الترويجية»: two UTM links and the code `FIRST10`; click a link or a code to copy it. «إضافة رابط أو رمز»: the link is built from its parts; the same promo code on another campaign is refused. [MKT §2.4, MKT-01]
23. **Results and their source** — same card: «تسجيل نتيجة» (typed), «استيراد نتائج من ملف» (names the file). The Instagram link shows «مستورد 445» with «إدخال يدوي: 420» beside it — never added. The last row is the campaign total; «لوحة مؤشرات التسويق» → «التحميلات الجديدة» shows the same figure as «محسوب من النظام». The blue note says nothing is connected to the app yet. [MKT §12.2 ملاحظة, Q2]
24. **Approval before publishing** — lama → «المحتوى»: «إرسال للاعتماد» on a draft; filter «بانتظار الاعتماد». hind: «اعتماد» or «رفض» (reason, shown to lama under the badge), then «تسجيل النشر» on approved material only. The sample has one «بانتظار الاعتماد» and one «مرفوض». Below the list: «تحليل المحتوى» per type and per platform. [MKT §2.7, §16, Q11]
25. **Leads to Sales** — lama → «العملاء المحتملون للمبيعات» → «إحالة عميل محتمل إلى المبيعات» (project, campaign, name, interest). As a Sales manager: the lead is in «العملاء المحتملون» with the channel «التسويق — …» and a notification; change its state → back as lama the state and the outcome show. «مؤشرات الأداء» → «العملاء المحتملون من الشركات» = the same count. [MKT §4, §14, Q7]
26. **Brand guide and library** — «الهوية ومكتبة المواد»: the approved guide on top, logos and templates; lama «رفع مادة» → «بانتظار الاعتماد» (only she and hind see it); hind «اعتماد»; «إصدار جديد» keeps the old one until the new one is approved. The uploader accepts MP4 / MOV / WebM up to the limit in `/admin/settings` → «التسويق». [MKT-03, §15.6, Q18]
27. **Reports** — «تقارير التسويق»: all nine reports of MKT §5 are live, including «تقرير التحميلات والعملاء الجدد والطلبات الناتجة عن الحملات» and «تقرير العملاء المحتملين المحولين إلى قسم المبيعات».

## Walk — M4 (about 8 minutes)

28. **Link an account without a password** — hind → project «تطبيق عيني» → tab «المنصات والحسابات» → on an account: «ربط الحساب» → the dialog says the link is an authorization from the platform, with no password typed into the system → choose «ربط تجريبي (للعرض فقط)» → «متابعة إلى المنصة» → you come back to the tab with «مربوط». As lama the button is absent. No screen shows a token. [MKT §7.1, §15.11, Q1]
29. **Schedule** — «المحتوى» → filter «معتمد» → «جدولة النشر»: a date and time, and «نشر آلي عبر الحساب المربوط» (refused when the platform has no linked account in the project). The sample «فيديو: جولة في مركز الفرز» is scheduled for tomorrow as a reminder. [MKT-06]
30. **The publish job** — it runs every five minutes with the app. An automatic item whose time has come becomes «منشور» with its link and «نُشر آلياً عبر الحساب المربوط»; a reminder item sends one notification «حان موعد نشر مادة مجدولة». To see a failure: approve a piece whose title contains «#فشل», schedule it automatic a few minutes ahead — «محاولة 1 فشلت وستُعاد», and after the third attempt «تعذّر النشر الآلي» with one notification. [MKT-06]
31. **Figures from the linked account** — on the linked account: «جلب النتائج الآن» → project tab «التقارير والتحليل»: the Instagram rows show «مستورد» with «ربط آلي: … — the time», beside any typed figure, never added to it. «إلغاء الربط» deletes the link. [MKT §12.2 ملاحظة]

## Walk — MKT-r (a): campaign files for Sales (about 5 minutes)

32. **Upload** — lama → «العملاء المحتملون للمبيعات» → panel «ملفات الحملات للمبيعات» → «رفع ملف حملة»: a campaign of her project and an `.xlsx` file → the row carries the campaign's name and «الإصدار 1». A `.pdf` is refused; a second upload for the same campaign is refused («ارفع نسخة جديدة منه»). «رفع نسخة جديدة» → «الإصدار 2», «النسخ» lists both. [MKT §14; DECISIONS §25 MKT-r (a)]
33. **Sales reads it** — reem → the notice «ملف عملاء محتملين جديد من حملة تسويقية» opens «العملاء المحتملون» on the file; «تنزيل» downloads `<اسم الحملة>.xlsx`. As the Sales manager: «سجل الملف» lists each upload and download with who and when. As the executive or HR: no panel.

## Not built yet
- **Adapters for the real platforms** (Instagram, X, TikTok, Snapchat) and for the app stores or an attribution tool: each needs the cooperative's developer account and an approved app. The framework, the encrypted connection store and the jobs are ready for them.
- **Targeted notifications by segment (MKT-02) and the in-app referral program (MKT-05):** seams only; they need the customer app.
- **Replies to comments with Customer Service [MKT §2.5]:** part of the Customer Service unified inbox.
