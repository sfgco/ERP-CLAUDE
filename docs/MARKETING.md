# Marketing [MKT] — demo script

Slices **M1** (MKT §16 «المرحلة الأولى»: المشاريع، الخطط التشغيلية، المهام، التقويم المشترك، التقارير، مؤشرات الأداء — merged into `main` 2026-11-30) and **M2** («المرحلة الثانية»: المصروفات، طلبات المشتريات، مسارات الموافقة والإشعارات — branch `marketing-m2`, not merged). Plan and decisions: `docs/MARKETING_PLAN.md`, `docs/DECISIONS.md` §25. Coverage: `docs/MARKETING_COVERAGE.md`.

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

The owner walked the M1 screens on 2026-11-30 and approved them. **The M2 screens (steps 16–21) were not opened in a browser while building**; their API is tested and they are to be walked by the owner.

## Walk (about 15 minutes)

1. **Landing page** — hind → «الرئيسية — التسويق» `/marketing`: shortcuts, projects by state (six sample projects, one in every state), my projects, my tasks, the shared event ahead with its preparation status, campaign reports due (one «متأخر»), plans waiting. [MKT §17]
2. **Projects** — «المشاريع»: open «تطبيق عيني — زيادة التحميلات». Tabs: البيانات (planned budget, «لا توجد بيانات من المالية بعد» for revenue) · المنصات والحسابات · الحملات · الخطة التشغيلية · المستندات والعقود · المحتوى · المهام · التقارير والتحليل · السجل. [MKT §7]
3. **Accounts without passwords** — tab «المنصات والحسابات»: the blue note says the system stores no password; each account shows the handle, the responsible employee, *where* the login is kept and who holds the second factor. «إضافة حساب» has no password box. [MKT §7.1, §15.11, Q1]
4. **Documents and contracts** — «رفع مستند» twice with the same name → «الإصدار 2 من 2» with the uploader and time; «إظهار الإصدارات السابقة». Two sample contracts, one ending in 20 days (expiry alert). [MKT §6.2–6.4, §7.1]
5. **Q13** — log in as lama, open «برنامج الإحالة» or any project → full file (she is on it). Open «عقود الشركات والمصانع» (hind's, lama not on it): «بطاقة تعريفية فقط». [DECISIONS §25 Q13]
6. **Campaigns** — «الحملات»: six campaigns in every state. «عروض نهاية الشهر» → «مستحق»; «زيارات الأحياء» → «متأخر» (owner and manager were notified once; a task «التقرير التحليلي للحملة…» is in the owner's tasks). Open one → «رفع التقرير التحليلي»; the task closes. Tick «تقاريرها مستحقة فقط». [MKT §2.3, §2.6]
7. **Plans** — «الخطط وتقويم المحتوى»: annual plan «معتمدة», this month's content calendar «معتمدة» (month grid, published items green), department operating plan «معتمدة» with «نسبة الالتزام», a project operating plan «بانتظار اعتماد الإدارة العليا», next month's calendar «معادة للتعديل» with the reason. As abdullah: the blue banner «خطط بانتظار اعتمادك» → open → «اعتماد الخطة» / «إعادة للتعديل» (reason required). As hind on an approved plan: «إصدار جديد» → a draft v2; v1 stays in force until v2 is approved. Marks already made stay on v2 while you edit it, and an item marked on v1 in the meantime is carried when v2 is approved. The operating plan of a project is listed only for the people on that project, the manager and the executive (Q13). [MKT §2.1, §6.5–6.6]
8. **Content** — project tab «المحتوى»: lama «إضافة محتوى» (a draft); only hind sees «اعتماد وتسجيل النشر». [MKT §2.7, §4]
9. **Analysis builder** — project tab «التقارير والتحليل»: «تصميم نموذج المتابعة» (tick metrics, add «مؤشر جديد»), «تحديد المستهدف» on a row (a change asks for a reason), «تسجيل نتيجة فعلية», «استيراد من ملف منصة» (asks for the source). The table «النتائج الفعلية لكل منصة وحملة» shows the figure used and every source beside it — the TikTok rows are «مستورد», Instagram «إدخال يدوي», content counts «محسوب من النظام». Month comparison below. «تصدير التقرير (Excel)». [MKT §12]
10. **KPIs and targets** — «مؤشرات الأداء والمستهدفات»: the ten KPIs of §4 (two carry the spec's own target «من الوثيقة»), content per platform, the targets table with every version (old value, new value, who, when, why) and «سحب المستهدف», metric definitions, the Marketing lists (two «مؤقتة حتى الاعتماد»). [MKT §4]
11. **Dashboard** — «لوحة مؤشرات التسويق»: the cards of §13 in the spec's order; «عدد المنشورات» shows target 20, the published count, ratio, remaining, «قيد التنفيذ» and the pace; click a card → the list behind it with the same number. «المصروفات التسويقية» is what Finance paid in the month and «تكلفة اكتساب العميل» divides it by «عدد العملاء من الترويج»; both open the paid expenses behind them (M2). As lama: only her projects' figures. [MKT §13]
12. **Reports** — «تقارير التسويق»: choose a report, filters (months, project, campaign, platform, content type), fields, «معاينة», «تصدير Excel», «PDF (صفحة للطباعة)». Two reports are listed greyed with their slice (M3); «تقرير المصروفات والميزانية» is live with M2. [MKT §5]
13. **Task calendar** — «تقويم مهام التسويق»: month / week / day, colours of §11; «إضافة مهمة» linked to a project or a campaign; lama can assign to herself only. [MKT §11]
14. **Shared calendar** — as reem (Sales) → «التقويم المشترك»: «ملتقى الاستدامة السنوي»; she may add an event but not change the preparation (Marketing is responsible). As lama: change «حالة التجهيز». An HR employee has no such menu entry. [MKT §9]
15. **Admin** — `/admin/settings` group «التسويق»; `/admin/roles` → «موظف التسويق», «مدير التسويق»; `/admin/workflows` → «اعتماد الخطط التسويقية».

## Walk — M2 (about 10 minutes)

16. **Expenses** — hind → «المصروفات» `/marketing/expenses`: sample requests in every state of MKT §8.2 with who holds each. «طلب مصروف جديد»: project, optional campaign, type, purpose, amount, attachments → saved «جديد» with a number `FRQ-…`. As lama the button «إرسال إلى المالية» is absent (Q6); as hind it is there. [MKT §8, §8.1]
17. **Finance on the same record** — shahad → «مصروفات التسويق الواردة»: the same number, with the Finance label («تحت المراجعة»). Open one: «طلب استكمال بيانات» (reason) sends it back to Marketing as «يحتاج استكمال بيانات». abdulaziz: «اعتماد» (may lower the amount) or «رفض» (reason required). shahad: «بدء الصرف» then «تم الصرف» — the button stays disabled until the payment proof is uploaded. Back as lama: state, decision, amounts, proof and «سجل الطلب» with every step. [MKT §8.2; FIN §5, §12]
18. **Budget report** — hind → «المصروفات» → tab «التقرير الشهري والميزانية»: filters (project, type, state, month, «شهر الصرف»); per project: planned budget, «المصروف حتى تاريخه», «ملتزم به», remaining, %; the rows below. «تقارير التسويق» → «تقرير المصروفات والميزانية» exports the same to Excel. [MKT §8.2 التقارير, §5]
19. **Procurement ticket** — lama → «طلبات المشتريات والتجهيزات» → «رفع تذكرة إلى قسم المشتريات»: project or a shared-calendar event, type, description, quantity, specifications, need date → `PRQ-…` «جديد»; hind sends it. nasser → «تذاكر التسويق الواردة»: «إضافة عرض سعر» (supplier, amount, file), «تحويل عروض الأسعار إلى المالية» with the recommended quote. abdulaziz approves one quote. nasser: «بدء التنفيذ» → «قيد المعالجة» → «تم التسليم لقسم التسويق». [MKT §10.1–10.2]
20. **Marketing's limits and receipt** — as lama on a ticket with quotes: she reads them and the files, but there is no «إضافة عرض سعر» and no approval button. On the sample ticket «رول أب…» («تم التسليم»): the card «تأكيد استلام المواد» → confirmed once, with who and when. [MKT §10.2 صلاحيات قسم التسويق]
21. **Project file and dashboard** — project «تطبيق عيني» → tabs «المصروفات» (budget line + requests) and «طلبات المشتريات». «لوحة مؤشرات التسويق»: «المصروفات التسويقية» → click → the paid expenses of the month, same total. `/admin/workflows` → «دورة اعتماد المصروفات التسويقية», «مسار تذاكر المشتريات والتجهيزات التسويقية».

## Not built yet
Tracking links, promo codes, leads to Sales, content approval flow, brand guide and asset library (M3) · scheduling, platform integrations, referral, targeted notifications (M4, the last two wait for the customer app).
