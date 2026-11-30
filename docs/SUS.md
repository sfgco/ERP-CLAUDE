# Sustainability & Partnerships [SUS] — demo walk

Slices (docs/SUS_PLAN.md §9; the spec has no phases of its own): **SU1** المبادرات، طلبات الإتلاف المجاني، مرحلة التشغيل، الجهات، الصفحة الرئيسية · **SU2** الأوزان والأثر والشهادات والإيرادات · **SU3** الشراكات والمنح · **SU4** التطوع والخطة والتقرير السنوي. Each slice is on its own branch (`sustainability-su1` … `-su4`), **not merged**; the owner walks all four at the end (DECISIONS §26).

**The screens were not checked in a browser while building** (no browser tool in this environment). What is below is proved by the API tests and by a walk of the API with the sample logins; the visual check at desktop and phone width is the owner's.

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
| `rashed@eayni.local` | موظف التشغيل | the same queue from a phone |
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
5. **Operations is told** — khalid → bell: «مبادرة جديدة من التنمية المستدامة بانتظار التشغيل» → the initiative. Menu «الوارد من التنمية المستدامة» `/ops/sustainability` (tabs المبادرات / طلبات إتلاف المواد مجاناً; open ones by default; cards on a phone). [SUS §6.2.2, §13]
6. **Visit date** — khalid → «تحديد موعد الزيارة»: date and time (the requested day and the entity's working hours are shown under the field), optional «الموظف المكلّف» from Operations. dana gets «حدّد التشغيل موعد زيارة المبادرة»; the appointment is on `/calendar` for both departments. [SUS §6.2.3, §8]
7. **What each side cannot do** — as dana the initiative page has no schedule or weights button (the API answers 403); after the appointment she adds notes and files only. As khalid there is no «تعديل». [SUS §13]
8. **Photos and weights** — rashed (phone width) → open «جمع الملابس — فرع ثانٍ» (قيد التنفيذ) → «رفع الصور والأوزان وإتمام الاستلام»: تاريخ الاستلام، a weight per material in whole kilograms («إضافة مادة أخرى»), at least one photo. The initiative becomes «تم الإنجاز بنجاح»; the card «تنفيذ التشغيل» shows the receipt `WGT-…` with its lines and the photos. dana sees the same quantities without typing anything. [SUS §6.2.4–6]
9. **Postpone / reject / resend / cancel** — «حملة موظفي الشركة» is «مؤجل» with its reason; «جمع من موقع بعيد» is «مرفوض» — the yellow box shows the reason; dana «تعديل» (correct the location) then «إعادة الإرسال إلى التشغيل». ahmed «إلغاء» asks for a reason; an initiative in execution cannot be cancelled. Every step is in «سجل الإجراءات». [SUS §6.2, OPS §2.1]
10. **Container request → Sales** — open «جمع الملابس — رمضان»: card «طلب الحاوية — متابعة المبيعات» with the lead number and its state at Sales. On another initiative: «طلب حاوية للتجميع» → type, count → «تحويل إلى المبيعات». sultan → «العملاء المحتملون»: the lead with the channel «التنمية المستدامة — INI-…»; change its state and the initiative shows it. [SUS §6.2, §13]
11. **Free destruction requests** — «طلبات إتلاف المواد مجاناً»: three samples. «طلب إتلاف جديد»: اسم الجهة وبيانات التواصل، نوع المواد وكميتها التقديرية، الموقع، موعد الاستلام المطلوب، المرفقات — **no serial-number field**. khalid → tab «طلبات إتلاف المواد مجاناً» → «بدء المراجعة» with «دراسة الكميات» and «آلية الاستلام» → موعد الاستلام → الأوزان. The state shows to Sustainability at every step. [SUS §9]
12. **Material list** — edited by the manager from «معاملات الأثر البيئي» → «قائمة المواد» (step 18). Seeded: «ملابس», «ورق». [Q10]
13. **Shared calendar** — «التقويم المشترك»: the department is one of the three; an event's «ربط بسجل» accepts an initiative, a destruction request or an entity. [SUS §8]
14. **Settings** — admin → الإعدادات → «التنمية المستدامة»: «قطاعات الجهات» carries «مؤقت حتى اعتماد المالك»; «المناطق» is the thirteen regions. [Q13]

## Walk — SU2 (about 12 minutes)

15. **Weights form** — khalid or rashed → «نموذج أوزان الجمعيات والمبادرات» `/ops/weights/new` (phone width): the title «أوزان الجمعيات والمبادرات 2026»; choose مبادرة / طلب إتلاف مجاني / جهة، the record, تاريخ الاستلام، a weight per material, photos → «إرسال». The form opens the daily report of that day. As dana the address answers «ليست لديك صلاحية»; without a login it goes to the login page — there is no public link. [SUS §10; Q2]
16. **Daily report** — «التقرير اليومي للأوزان» `/ops/weights`: date range (the sample has receipts today, 3, 10, 34 and 62 days ago — widen the range), source, region and material filters; totals by material on top. One sample row carries «صُحّح بسجل أحدث» when «إظهار السجلات التي صُحّحت» is ticked. khalid (manager) → «تصحيح» on a row: new weights and a reason; the old row stays. rashed has no «تصحيح». dana and ahmed read the same page from «التقارير والأوزان» → «التقرير اليومي». [SUS §10, golden rule 3]
17. **Reports** — ahmed → «التقارير والأوزان» `/sustainability/reports`: «التصنيف حسب» نوع المادة / الجهة / المبادرة / المنطقة / اليوم / الشهر / السنة, date filter, material, entity and region filters; kilograms and tons. Below: «تقارير التصدير» (seven live, four «قريباً») → fields → «معاينة» → «تصدير Excel» / «PDF (صفحة للطباعة)». dana sees the totals without the export box. [SUS §11, §4]
18. **Impact factors** — «معاملات الأثر البيئي» `/sustainability/impact`: the yellow note «لم يُعتمد أي معامل أثر بعد» — **no factor is shipped**; every cell says «لم يُعتمد معامل الأثر» and the monthly table shows tons without impact values. ahmed → «تحديد المعامل» on ملابس × الانبعاثات المتجنبة: value, unit, source, methodology, effective date (all required). The monthly table now shows tons × factor. «تعديل المعامل» asks for a reason and adds «الإصدار 2»; «السجل» lists both. «قائمة المواد» adds a material; «إضافة مؤشر أثر» adds an indicator. dana reads, cannot edit. (Delete the test factor from the database afterwards, or enter the real values.) [SUS §11; Q4, Q10]
19. **Dashboard** — «لوحة مؤشرات الأداء» `/sustainability/dashboard`: five cards in the spec's order. «المواد المحولة عن المرادم (طن)» = this month's receipts («من المبادرات والجهات»), «لم يُحدد المستهدف» until ahmed presses «تحديد المستهدف»; then target, نسبة التحقق, المتبقي, «قيد التنفيذ» and the pace. «التفاصيل» opens the report with the same total. «الانبعاثات المتجنبة» says «لم يُعتمد معامل الأثر» until step 18. The last three cards are «قريباً» (SU3, SU4). [SUS §3, §14]
20. **Targets** — «مستهدفات المؤشرات» (from the dashboard): every version with the old value, who, when and why. Nothing is seeded («حسب الخطة»). [SUS §3]
21. **Certificates** — «الشهادات» `/sustainability/certificates`: the yellow note «لم يُحدد شرط الوزن المعتمد بعد»; finished initiatives without a certificate with «غير محدد»; ahmed → «إصدار شهادة» → the register shows `CRT-…` (click to open the certificate page — wording provisional); «تسجيل إرسال». One sample certificate exists. In admin → الإعدادات → «شرط الوزن المعتمد لإصدار شهادة» accepts 1–200; once set, lighter initiatives show «غير مستوفٍ» and cannot be issued. The initiative page shows the card «الشهادة والإيراد». [SUS §6.2; Q3]
22. **Revenue (Finance)** — shahad → «إيرادات مبادرات التنمية المستدامة» `/finance/sustainability-revenue`: finished initiatives; «تسجيل الإيراد» (amount, basis, invoice number) → «بانتظار اعتماد المالية». abdulaziz → «اعتماد / رفض» (a rejection needs a reason; who entered an amount cannot approve it). ahmed and dana → «إيرادات المبادرات» `/sustainability/revenue`: the approved amount only, no button; the sample has one approved and one waiting (shown without its amount). [SUS §6.2, §13; FIN §12; Q5]
