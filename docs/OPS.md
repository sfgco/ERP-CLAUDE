# Operations [OPS] — demo walk

Slices (docs/OPS_PLAN.md §9; the spec has no phases of its own): **O1** الأدوار واستقبال الطلبات (استلام المراحل المؤقتة) · **O2** الزيارات والموظف الميداني والأوزان والسكراب والتقويم · **O3** الحاويات والسيارات والتوصيل والتوفر · **O4** لوحة التحكم والتقارير وإشعارات المالية. Built on the stacked branches `ops-o1` → `ops-o2` → `ops-o3` → `ops-o4`; **not merged** until the owner walks them (DECISIONS §28).

**Not checked in a browser:** the owner asked that his browser is not driven; every step below rests on the API tests, the web build and the source tests until he walks it. Phone width (375 px) is part of his walk.

## Run it
```bash
cd ../erp-1-ops
pnpm install && pnpm seed && pnpm dev      # API http://localhost:4500 · web http://localhost:5250 · DB eayni_ops
```
A database seeded before `ops-o1` has no Operations data and its sample site supervisor has no «موظف التشغيل»: drop `eayni_ops` and seed again (only this worktree's database).

Sample logins (password `Sample12345!`, sample data only; **every person, entity, site, plate and container number in the sample is invented**):

| Login | Who | Role (DECISIONS §28 Q11) | What to look at |
|---|---|---|---|
| `khalid@eayni.local` | مدير التشغيل | `ops_manager` (implied: department manager) | everything in «التشغيل»; settings and teams; reassigns with a reason |
| `fahad@eayni.local` | مشرف موقع | `ops_staff` (granted) + `ops_field` | the desk: the intake, actions on the source records, assignment |
| `rashed@eayni.local` | سائق | `ops_field` (implied: member) | only what is assigned to him; no queue of Sales, Sustainability or Customer Service |
| `omar@eayni.local`, `yousef@eayni.local` | عامل ميداني | `ops_field` | the same as rashed |
| `abdullah@eayni.local` | الإدارة التنفيذية | `executive` | reads the intake; cannot change anything |
| `sultan@eayni.local` / `majed@eayni.local` | مدير المبيعات / مندوب | Sales | the Sales request page shows the Operations state; the scrap price is theirs |
| `ahmed@eayni.local` / `dana@eayni.local` | التنمية المستدامة | Sustainability | the initiative shows what Operations did |
| `arwa@eayni.local` | خدمة العملاء | CS | transfers to «التشغيل» are taken and answered by the desk |

## Walk — O1 (about 10 minutes)

1. **Menu** — khalid → group «التشغيل»: «الصفحة الرئيسية للتشغيل», «الطلبات الواردة», «إعدادات التشغيل والفرق». rashed sees only «الصفحة الرئيسية للتشغيل»; the old entries «الطلبات الواردة من المبيعات» and «الوارد من خدمة العملاء» are gone for him (field staff, Q11). [OPS §7]
2. **Home** — khalid → `/ops`: «مسندة إليّ»، «طلبات جديدة»، «الطلبات المعلقة»، «متأخرة عن الجدولة»، «بلا موظف مسؤول»، «مكتملة»; each opens the intake with the same filter. rashed's home shows only «مسندة إليّ» and his list. [OPS §5 first rows]
3. **Intake** — «الطلبات الواردة» `/ops/requests`: one list over Sales requests, initiatives, free destruction requests and Customer Service transfers, each with **its own number** (RNT-…, SCR-…, INI-…, FDR-…, TRF-…), «القسم المحيل», «الجهة المستفيدة», «نوع الخدمة», region and city, «تاريخ الإحالة», «الموظف المسؤول عن التنفيذ» and «حالة الطلب» (the source's own label). Filters: source, situation, region, city (free text while the city list is empty — Q5), assignee, «المتأخرة فقط», «بلا موظف مسؤول», «المسندة إليّ», search by number or name. Phone width shows cards. [OPS §2.1, §8.1]
4. **One request** — open the seeded rental `RNT-…`: «بيانات الطلب» is the Sales record read-only (service data, address, container count, files, «سجل الإجراءات»); «فتح الطلب في صفحة القسم المحيل» goes to the Sales page. «ملف التشغيل» on the side is Operations' own: assignee, team, «الموعد المقترح للتنفيذ», site, notes, files. [Q1]
5. **Operations actions** — the buttons are the Operations steps of the source's own workflow (for a rental «بدء المراجعة», «جدولة الزيارة», «مرفوض»…). fahad → «جدولة الزيارة» → date and time → the state becomes «مجدول»; the Sales page shows the same state and a new row in its stage log; sultan's rep gets the Sales notice as before. «مؤجل» asks for a reason. [OPS §2.1, Q1]
6. **Assign** — fahad → «تعديل» on «ملف التشغيل» → assign rashed, set «الموعد المقترح», correct the address and press «استخدام موقعي الحالي» (the browser asks; refusing only shows «لم يُسمح بتحديد الموقع»). rashed gets «أُسند إليك تنفيذ طلب تشغيلي». Changing the assignee again asks for a reason. «فتح في الخرائط» opens the phone's maps app on the coordinates (Q6). [OPS §2.1, §3, §7]
7. **Field staff** — rashed → `/ops`: the job assigned to him in «الطلبات المسندة إليّ». He cannot open the Sales record and has no action buttons in O1 (he records visits from O2). [Q11]
8. **Initiative** — fahad → an initiative «جديد» → «تحديد موعد الزيارة» with «الموظف المكلّف» (omar). Completion («رفع الصور والأوزان وإتمام الاستلام») needs weights and a photo — Sustainability's rule, unchanged; the initiative page shows the same. [SUS §6.2, OPS §4]
9. **Customer Service transfer** — fahad → a transfer `TRF-…` → «استلام الطلب» → «تسجيل نتيجة المعالجة» with the result. There is no close button: only Customer Service closes. rashed does not receive transfers (CS §6.7 receiving department = the desk). [OPS §2.1, Q14]
10. **Scrap price** — the seeded scrap request: «السعر المتفق عليه (من المبيعات)» is read-only; before Sales agrees it says «لم تسجله المبيعات بعد». Operations' assessment form has no price field, and the API refuses one (403). [OPS §2.2 step 5, Q2]
11. **Late to schedule** — the late counter counts requests waiting for an appointment past their deadline: Sales and Sustainability keep their 3-business-day SLA; Customer Service transfers get `ops.scheduleWithinBusinessDays` (3, «مؤقت حتى اعتماد المالك»). khalid and the assignee are told once (Sales requests are told by Sales, as before). [OPS §5, Q10]
12. **Settings and teams** — khalid → «إعدادات التشغيل والفرق»: «مهلة جدولة الطلب» (provisional badge), «مهلة السماح بعد يوم الزيارة» and «التذكير قبل موعد الزيارة» empty (nothing is late on an empty rule), the cities per region (empty — type one city per line), «اشتراط تحديد الموقع» off. Teams: the sample «فريق الجمع — تجريبي ١»; «فريق جديد» with a leader and members from Operations only. fahad reads the page and cannot save. [Q5, Q10, Q12]

## Walk — O2 (about 15 minutes)

13. **Takeover of appointments** — the appointments the Sales and Sustainability seeds set before Operations existed are Operations visits now (`VST-…`): «الزيارات الميدانية» `/ops/visits` lists them with «مجدولة» and the old Sales calendar items are not shown twice on `/calendar`. [Q1, plan §11 item 4]
14. **Visits in every state** — `/ops/visits`: the sample has مجدولة (tomorrow, the team «فريق الجمع — تجريبي ١»), تم تأكيدها, قيد التنفيذ (with weights), تمت, لم تتم (with its reason), مؤجلة, ملغاة. Filters: dates, state, type, region, employee, «المتأخرة فقط» (empty: the grace is not set — Q10). [OPS §2.4]
15. **New visit** — fahad → a request in «الطلبات الواردة» → «زيارات الطلب» → «زيارة جديدة»: type (جمع / معاينة / استلام / تسليم), start and end, the employees and/or the team, «آخر زيارة للطلب», for a Sales request with a periodic contract «موعد من العقد الدوري». Saving schedules the request on its source (Sales: «مجدول») and tells the people assigned. [OPS §2.4, Q13]
16. **Field phone screen** — rashed (phone width) → «مهامي اليوم» `/ops/field`: today's visits in time order with the phone number (tap to call) and «فتح في الخرائط»; «زيارات سابقة لم تُغلق» below. Open one: «تأكيد الموعد» → «بدء الزيارة» (the phone asks for the location; refusing records «لم يُسمح بتحديد الموقع») → «الصور والملاحظات» (the camera opens) → «تسجيل الأوزان» (whole kilograms per material) → «إنهاء الزيارة» (what each type requires is written above the buttons — Q17, provisional). A resend after a dropped connection records once. [OPS §2.4, §7, Q6, Q7]
17. **The source follows** — finishing a visit marked «آخر زيارة للطلب» completes the Operations stage of the request through its own workflow (rental → «مكتمل»; initiative → «تم الإنجاز بنجاح» on the weights the visit recorded — no second entry); the referring side gets «تمت زيارة ميدانية». If the source cannot complete by itself (e.g. a missing محضر), the visit shows why and the desk completes it from the request page. [OPS §2.4, Q1, Q8]
18. **Scrap** — «خدمة بيع السكراب» `/ops/scrap`: scrap requests by step. An «معاينة» visit with the result, estimated weight and a photo → the Sales request becomes «تم التقييم» with an assessment row; Sales agrees the price; a «جمع» visit with the weights and the محضر → «تم الاستلام» with the actual weight; Sales and Finance are told by Sales as before. [OPS §2.2, Q2]
19. **Calendar** — «التقويم التشغيلي» `/ops/calendar`: يومي / أسبوعي / شهري, filters by department, region, employee, team and type, a colour per type, late and done marked; each line opens the visit, where the desk «إعادة جدولة». [OPS §3]
20. **«مهامي»** — rashed → «المهام»: the card «أعمال مسندة إليّ من الأقسام» lists his open visits (no task row is created for them). [EP §10, plan §11 item 5]
21. **Reminders and late** — a visit within the reminder time tells its people once («تذكير بموعد زيارة ميدانية»; the calendar's default 60 minutes while `ops.visitReminderMinutes` is empty). Nothing is marked late until the manager sets «مهلة السماح بعد يوم الزيارة». [OPS §3, Q10]
22. **Weights store** — khalid → «التقرير اليومي للأوزان» (menu «التشغيل»): every source of the one store (initiatives, destruction requests, entities, Sales requests, Customer Service transfers); «تصحيح» is the manager's only. Sustainability's own report still shows its sources only. «إعدادات التشغيل والفرق» → «قائمة المواد»: one list for every source; khalid adds a material. [SUS §10, OPS §5, Q8]
