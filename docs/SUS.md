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
12. **Material list** — the manager's list is edited through the API in SU1 (`PUT /sustainability/materials`); its screen comes with the impact factors in SU2. Seeded: «ملابس», «ورق». [Q10]
13. **Shared calendar** — «التقويم المشترك»: the department is one of the three; an event's «ربط بسجل» accepts an initiative, a destruction request or an entity. [SUS §8]
14. **Settings** — admin → الإعدادات → «التنمية المستدامة»: «قطاعات الجهات» carries «مؤقت حتى اعتماد المالك»; «المناطق» is the thirteen regions. [Q13]
