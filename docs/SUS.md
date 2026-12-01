# Sustainability & Partnerships [SUS] — demo walk

Slices (docs/SUS_PLAN.md §9; the spec has no phases of its own): **SU1** المبادرات، طلبات الإتلاف المجاني، مرحلة التشغيل، الجهات، الصفحة الرئيسية · **SU2** الأوزان والأثر والشهادات والإيرادات · **SU3** الشراكات والمنح · **SU4** التطوع والخطة والتقرير السنوي. Built on the branches `sustainability-su1` … `-su4`; **walked and approved by the owner on 2026-12-01 and merged into `main`** (DECISIONS §26).

The owner walked the steps below on 2026-12-01 with ahmed, dana, khalid, sultan, abdullah and lama. **Not walked in the browser:** photo upload and completion (step 8), Finance revenue (step 22, two-factor enrollment) and phone width; those rest on the API tests.

## Run it
```bash
cd ../erp-1-sustainability
pnpm install && pnpm seed && pnpm dev      # API http://localhost:4800 · web http://localhost:5280 · DB eayni_sustainability
```
Sample logins (password `Sample12345!`, sample data only; **every entity name in the sample is invented**):

| Login | Who | What to look at |
|---|---|---|
| `ahmed@eayni.local` | مدير التنمية المستدامة | everything in the «التنمية المستدامة والشراكات» menu; edits the material list; cancels any initiative |
| `dana@eayni.local` | موظفة التنمية المستدامة | registers entities, initiatives and destruction requests; edits the ones she registered |
| `khalid@eayni.local` | مدير التشغيل | «الوارد من التنمية المستدامة»: sets visit dates, assigns, uploads photos and weights |
| `fahad@eayni.local` | موظف التشغيل | the same queue from a phone *(since Operations O1 — DECISIONS §28 Q11: members of Operations are field staff; fahad holds «موظف التشغيل»)* |
| `sultan@eayni.local` | مدير المبيعات | «العملاء المحتملون»: the container request that came from an initiative |
| `abdullah@eayni.local` | الإدارة التنفيذية | reads entities, initiatives and requests; cannot change them |
| `shahad@eayni.local` | موظفة المالية | SU2: «إيرادات مبادرات التنمية المستدامة» — enters an initiative's revenue |
| `abdulaziz@eayni.local` | مدير المالية | SU2: approves or rejects the revenue shahad entered |

**Finance sample users enroll two-factor authentication on their first login** (DECISIONS §2); walk step 22 after enrolling once per user.

## Walk — SU1 (about 10 minutes)

1. **Landing page** — ahmed → «الصفحة الرئيسية للقسم» `/sustainability`: the page «التنمية المستدامة والشراكات» with the six options of the spec in order (المبادرات · الشراكات والمسؤولية المجتمعية · التطوع · التقارير ومؤشرات الأداء · الخطة التشغيلية والاستراتيجية · الشهادات والإيرادات). Options of later slices carry «قريباً». Counters below open the filtered lists; «الزيارات القادمة» lists the appointments Operations set. [SUS §5]
2. **Entities** — «الجهات» `/sustainability/partners`: four sample entities (حكومي / قطاع خاص / غير ربحي). «تسجيل جهة» with the name of an existing one → the warning «توجد جهة بالاسم نفسه» with «الربط بالجهة المسجلة» and «جهة مختلفة — إنشاء سجل جديد». Open an entity: its data, its contacts, the count of its initiatives and the total weight received. The legal name is not editable here (party master). [SUS §2.2, §6.1; FIN §8; Q9]
3. **Initiatives list** — «المبادرات»: ten sample initiatives, one in every state (جديد · قيد المراجعة · مجدول · قيد التنفيذ · مؤجل · مرفوض · ملغي · تم الإنجاز بنجاح ×3). Filters: state, region, material, search. Column «لدى» says who must act. [SUS §6]
4. **New initiative** — dana → «إنشاء مبادرة جديدة»: اسم المبادرة، الجهة المستفيدة (or «جهة جديدة» without leaving the form)، اسم المسؤول ورقم الجوال ورقم تواصل إضافي، الموقع أو رابط الموقع والمنطقة، نوع المواد، طلب توفير سيارة، تاريخ الزيارة ووقت عمل الجهة، المرفقات والملاحظات → «تسجيل وإرسال إلى التشغيل». The initiative opens «جديد — لدى التشغيل». [SUS §6.1, §6.2.1–2]
5. **Operations is told** — khalid → bell: «مبادرة جديدة من التنمية المستدامة بانتظار التشغيل» → the initiative. Since Operations O2 the queue is the Operations intake «التشغيل ← الطلبات الواردة» (`/ops/sustainability` opens it filtered on التنمية المستدامة); the appointment is an Operations visit and its weights are recorded on the visit (DECISIONS §28 Q1, Q8, Q19). [SUS §6.2.2, §13]
6. **Visit date** — khalid → «تحديد موعد الزيارة»: date and time (the requested day and the entity's working hours are shown under the field), optional «الموظف المكلّف» from Operations. dana gets «حدّد التشغيل موعد زيارة المبادرة»; the appointment is on `/calendar` for both departments. [SUS §6.2.3, §8]
7. **What each side cannot do** — as dana the initiative page has no schedule or weights button (the API answers 403); after the appointment she adds notes and files only. As khalid there is no «تعديل». [SUS §13]
8. **Photos and weights** — fahad (phone width) → open «جمع الملابس — فرع ثانٍ» (قيد التنفيذ) → «رفع الصور والأوزان وإتمام الاستلام»: تاريخ الاستلام، a weight per material in whole kilograms («إضافة مادة أخرى»), at least one photo. The initiative becomes «تم الإنجاز بنجاح»; the card «تنفيذ التشغيل» shows the receipt `WGT-…` with its lines and the photos. dana sees the same quantities without typing anything. [SUS §6.2.4–6]
9. **Postpone / reject / resend / cancel** — «حملة موظفي الشركة» is «مؤجل» with its reason; «جمع من موقع بعيد» is «مرفوض» — the yellow box shows the reason; dana «تعديل» (correct the location) then «إعادة الإرسال إلى التشغيل». ahmed «إلغاء» asks for a reason; an initiative in execution cannot be cancelled. Every step is in «سجل الإجراءات». [SUS §6.2, OPS §2.1]
10. **Container request → Sales** — open «جمع الملابس — رمضان»: card «طلب الحاوية — متابعة المبيعات» with the lead number and its state at Sales. On another initiative: «طلب حاوية للتجميع» → type, count → «تحويل إلى المبيعات». sultan → «العملاء المحتملون»: the lead with the channel «التنمية المستدامة — INI-…»; change its state and the initiative shows it. [SUS §6.2, §13]
11. **Free destruction requests** — «طلبات إتلاف المواد مجاناً»: three samples. «طلب إتلاف جديد»: اسم الجهة وبيانات التواصل، نوع المواد وكميتها التقديرية، الموقع، موعد الاستلام المطلوب، المرفقات — **no serial-number field**. khalid → tab «طلبات إتلاف المواد مجاناً» → «بدء المراجعة» with «دراسة الكميات» and «آلية الاستلام» → موعد الاستلام → الأوزان. The state shows to Sustainability at every step. [SUS §9]
12. **Material list** — edited by the manager from «معاملات الأثر البيئي» → «قائمة المواد» (step 18). Seeded: «ملابس», «ورق». [Q10]
13. **Shared calendar** — «التقويم المشترك»: the department is one of the three; an event's «ربط بسجل» accepts an initiative, a destruction request or an entity. [SUS §8]
14. **Settings** — admin → الإعدادات → «التنمية المستدامة»: «قطاعات الجهات» carries «مؤقت حتى اعتماد المالك»; «المناطق» is the thirteen regions. [Q13]

## Walk — SU2 (about 12 minutes)

15. **Weights form** — khalid or fahad → «نموذج أوزان الجمعيات والمبادرات» `/ops/weights/new` (menu group «التشغيل» since O2; the store is Operations' — DECISIONS §28 Q8) (phone width): the title «أوزان الجمعيات والمبادرات 2026»; choose مبادرة / طلب إتلاف مجاني / جهة، the record (only scheduled, in-progress and finished ones are listed), تاريخ الاستلام، a weight per material, photos → «إرسال». The form opens the daily report of that day. As dana the address answers «ليست لديك صلاحية»; without a login it goes to the login page — there is no public link. [SUS §10; Q2]
16. **Daily report** — «التقرير اليومي للأوزان» `/ops/weights`: date range (the sample has receipts today, 3, 10, 34 and 62 days ago — widen the range), source, region and material filters; totals by material on top. One sample row carries «صُحّح بسجل أحدث» when «إظهار السجلات التي صُحّحت» is ticked. khalid (manager) → «تصحيح» on a row: new weights and a reason; the old row stays. fahad has no «تصحيح». dana and ahmed read the same page from «التقارير والأوزان» → «التقرير اليومي». [SUS §10, golden rule 3]
17. **Reports** — ahmed → «التقارير والأوزان» `/sustainability/reports`: «التصنيف حسب» نوع المادة / الجهة / المبادرة / المنطقة / اليوم / الشهر / السنة, date filter, material, entity and region filters; kilograms and tons. Below: «تقارير التصدير» (seven live, four «قريباً») → fields → «معاينة» → «تصدير Excel» / «PDF (صفحة للطباعة)». dana sees the totals without the export box. [SUS §11, §4]
18. **Impact factors** — «معاملات الأثر البيئي» `/sustainability/impact`: the yellow note «لم يُعتمد أي معامل أثر بعد» — **no factor is shipped**; every cell says «لم يُعتمد معامل الأثر» and the monthly table shows tons without impact values. ahmed → «تحديد المعامل» on ملابس × الانبعاثات المتجنبة: value, unit, source, methodology, effective date (all required). The monthly table now shows tons × factor. «تعديل المعامل» asks for a reason and adds «الإصدار 2»; «السجل» lists both. «قائمة المواد» adds a material; «إضافة مؤشر أثر» adds an indicator. dana reads, cannot edit. (Delete the test factor from the database afterwards, or enter the real values.) [SUS §11; Q4, Q10]
19. **Dashboard** — «لوحة مؤشرات الأداء» `/sustainability/dashboard`: five cards in the spec's order. «المواد المحولة عن المرادم (طن)» = this month's receipts («من المبادرات والجهات»), «لم يُحدد المستهدف» until ahmed presses «تحديد المستهدف»; then target, نسبة التحقق, المتبقي, «قيد التنفيذ» and the pace. «التفاصيل» opens the report with the same total. «الانبعاثات المتجنبة» says «لم يُعتمد معامل الأثر» until step 18. The last three cards are «قريباً» (SU3, SU4). [SUS §3, §14]
20. **Targets** — «مستهدفات المؤشرات» (from the dashboard): every version with the old value, who, when and why. Nothing is seeded («حسب الخطة»). [SUS §3]
21. **Certificates** — «الشهادات» `/sustainability/certificates`: the yellow note «لم يُحدد شرط الوزن المعتمد بعد»; finished initiatives without a certificate with «غير محدد»; ahmed → «إصدار شهادة» → the register shows `CRT-…` (click to open the certificate page — wording provisional); «تسجيل إرسال». One sample certificate exists. In admin → الإعدادات → «شرط الوزن المعتمد لإصدار شهادة» accepts 1–200; once set, lighter initiatives show «غير مستوفٍ» and cannot be issued. The initiative page shows the card «الشهادة والإيراد». [SUS §6.2; Q3]
22. **Revenue (Finance)** — shahad → «إيرادات مبادرات التنمية المستدامة» `/finance/sustainability-revenue`: finished initiatives; «تسجيل الإيراد» (amount, basis, invoice number) → «بانتظار اعتماد المالية». abdulaziz → «اعتماد / رفض» (a rejection needs a reason; who entered an amount cannot approve it). ahmed and dana → «إيرادات المبادرات» `/sustainability/revenue`: the approved amount only, no button; the sample has one approved and one waiting (shown without its amount). [SUS §6.2, §13; FIN §12; Q5]

## Walk — SU3 (about 12 minutes)

Extra login: `munira@eayni.local` (مدير خدمة العملاء) to refer a lead to the department. The sample has six partnerships (one in every state, two «فعالة»), three documents, four grants and one lead.

23. **Partnerships** — ahmed → «الشراكات والمسؤولية المجتمعية» `/sustainability/partnerships`: tabs الشراكات · مذكرات التفاهم والاتفاقيات · المنح والدعم · الوارد من خدمة العملاء · الجهات; the blue note says free-container CSR requests are not active (§7). Counters per state filter the list; «المستحق تقييمها فقط». State names are provisional. [SUS §5.2, §2.2; Q6, Q13]
24. **A prospect** — «تسجيل شراكة»: الجهة الشريكة (registered first under «الجهات»), عنوان الشراكة, مسؤول المتابعة → «محتملة»; the owner gets «أُسندت إليك متابعة شراكة». dana (owner) → «دراسة الجدوى»: ملخص + القيمة المضافة → the state becomes «قيد الدراسة». Only ahmed can change «مسؤول المتابعة». [SUS §2.2]
25. **Action plan** — on a partnership: «إضافة مهمة» (dana assigns to herself; ahmed to any member) → the task appears under «خطة العمل» and in «مهامي». [SUS §2.2]
26. **MoU approval** — open «تعاون في إدارة النفايات الورقية» (بانتظار الاعتماد): the MoU `MOU-…` was sent by ahmed. As dana there is no «اعتماد». abdullah → «اعتماد اتفاقيات الشراكات» `/sustainability/agreements` → «بانتظار الاعتماد» → «اعتماد» or «إعادة للتعديل» with a reason. To see the whole path: dana «إضافة مذكرة أو اتفاقية» (draft) → ahmed «رفع للاعتماد» → abdullah «اعتماد» → dana «تسجيل التوقيع» with the signed copy → the partnership becomes «فعالة» and «التقييم القادم» is six months ahead. [SUS §2.2, §13; Q7]
27. **Read-only after approval** — on a signed document there is no «تعديل»; «إصدار جديد» makes version 2 with the same number, which goes through approval again; signing it marks version 1 «حلّ محلها إصدار أحدث». [SUS §2.2]
28. **Six-month review** — «شراكة جمع الملابس» started 200 days ago: the red date and the yellow box «حان موعد تقييم الشراكة». The daily job has raised dana's task «تقييم الشراكة نصف السنوي — …» and told her once (the daily jobs run when `pnpm dev` starts, after 06:00 Riyadh time — restart it if the task is not there yet). dana → «تسجيل تقييم»: الفترة، الملخص، المنجزات، المعوقات، التوصية (list, provisional) → the task closes and the next review moves six months on. «شراكة التوعية البيئية» already has one review. [SUS §2.2, §4]
29. **States by hand** — «تغيير الحالة»: «فعالة» without a signed agreement is ahmed's only and asks for a reason; «متوقفة» / «منتهية» ask for a reason. [SUS §2.2]
30. **Grants** — «المنح والدعم»: four samples (فرصة with a deadline in five days · تم التقديم · مقبولة · مرفوضة) and the total «قيمة المنح والدعم المستقطب — حسب خطاب المنحة». Open the opportunity → «قيد الإعداد» → «تم التقديم» (date, reference, files) → «مقبولة» needs the value **and** the award letter; «مرفوضة» needs a reason. The note under the data says received money is Finance's. [SUS §2.2, §3; Q11]
31. **Leads from Customer Service** — munira → «إحالة عميل محتمل» → target «التنمية المستدامة والشراكات». ahmed → «الوارد من خدمة العملاء»: «متابعة» → assign to dana (manager only), state, outcome; «تسجيل كجهة» opens the entity form filled from the lead. dana follows hers. [CS §6.8, SUS §13]
32. **KPIs** — «لوحة مؤشرات الأداء»: «عدد الشراكات الفعالة» = 2 (opens the list filtered «فعالة») and «قيمة المنح والدعم المستقطب» = the accepted sample grant; set a target on either. Reports → «سجل الشراكات والاتفاقيات», «تقارير تقييم الشراكات نصف السنوية», «تقرير المنح والدعم». [SUS §3, §4]

## Walk — SU4 (about 8 minutes)

Extra login: `lama@eayni.local` (موظفة التسويق) — her department is linked to three sample opportunities. The sample has five opportunities (one in every state) and two plan files; **no awareness figure and no target is seeded**.

33. **Volunteering** — ahmed or dana → «التطوع» `/sustainability/volunteering`: the blue note says registration is on the national platform and only counts are kept here. Cards: عدد الفرص التطوعية · عدد المتطوعين · العدد الفعلي للمشاركين · نسبة تحقيق العدد المستهدف · عدد المستفيدين. Filter by year and state (names provisional). [SUS §12; Q8, Q13]
34. **New opportunity** — «فرصة تطوعية جديدة»: اسم الفرصة، الفكرة والوصف، منصة النشر (+ رقمها ورابطها على المنصة)، تاريخ البداية والنهاية (the duration is computed), العدد المستهدف، الأقسام المرتبطة، النتيجة المتوقعة، المنطقة، الملاحظات، الصور والمرفقات. There is **no box for volunteers' names and none for expenses**. [SUS §12]
35. **Following it** — open «أسبوع التدوير التطوعي» (قيد التنفيذ): «تسجيل الأعداد والنتائج» → عدد المتطوعين (registered), العدد الفعلي للمشاركين, عدد المستفيدين, النتيجة الفعلية → «مكتملة» (refused until the attended count and the actual result are recorded). «نسبة تحقيق العدد المستهدف» = attended ÷ target. «المصروفات» reads «تأتي من المالية — لا توجد بيانات بعد». Cancel asks for a reason. [SUS §12; Q14, Q19]
36. **Linked departments** — lama → `/calendar`: the opportunities linked to Marketing appear; opening one shows it read-only. An employee of an unlinked department gets «السجل غير موجود». [SUS §12 «الأقسام المرتبطة»]
37. **Plan** — «الخطة التشغيلية والاستراتيجية» `/sustainability/plans`: two sample files; ahmed «رفع ملف خطة» for the same plan and year → «الإصدار 2», the first stays readable. «مستهدفات المؤشرات» links to the targets. «عدد المستفيدين من برامج التوعية» → «تسجيل رقم الربع» (period `2026-Q4`, number, source); a second entry for the same quarter keeps the first as history. dana reads, cannot upload or record. [SUS §5.5, §3; Q15, Q16]
38. **Dashboard, complete** — «لوحة مؤشرات الأداء»: all five cards are live; «عدد المستفيدين من برامج التوعية» = the typed figure + beneficiaries of volunteering in the quarter, with both parts in the note. [SUS §3, §14]
39. **Annual report** — «تقرير الاستدامة السنوي» `/sustainability/annual-report`: the year's weights by material, impact (or «لم يُعتمد معامل الأثر»), initiatives, partnerships and grants, volunteering and awareness — all computed. ahmed writes «كلمة افتتاحية / أبرز الإنجازات / التحديات / التطلعات» and saves; «صفحة للطباعة (PDF)» opens the report for printing. dana and abdullah read and print; they cannot edit the text. [SUS §4]
40. **Reports** — «التقارير والأوزان» → «تقارير التصدير»: eleven reports, none «قريباً»; «تقارير التطوع والمستفيدين» carries «المصروفات: من المالية — لا توجد بيانات بعد». [SUS §4, §13]
41. **Landing page** — `/sustainability`: all six options open; nothing says «قريباً». [SUS §5]

## What waits for the owner
| Item | Where it shows | Needs |
|---|---|---|
| Impact-factor values, units, sources (Q4) | «معاملات الأثر البيئي»: every cell «لم يُعتمد معامل الأثر» | the values per material and indicator |
| Certificate threshold and wording (Q3) | الإعدادات → «شرط الوزن المعتمد…» empty; certificate text provisional | the number (≤ 200 kg) and the text |
| KPI targets «حسب الخطة» | every card «لم يُحدد المستهدف» | the plan's targets, entered by the manager |
| Provisional lists (Q13) | sectors, partnership / grant / volunteering states, review recommendations, partnership kinds (empty) | confirm or correct |
| Material list beyond «ملابس», «ورق» (Q10) | «قائمة المواد» | the other materials |
| Expenses of the department (Q19) | volunteering «المصروفات» empty | Finance phase 1 |
| CSR free-container requests (§7, Q6) | not built | the OPS container registry and a go-ahead |
| Visual check | every screen above | the owner's walk at desktop and phone width |
