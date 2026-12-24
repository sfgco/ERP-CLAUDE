# PRC coverage — every bullet of `docs/SPECS.md` `# PRC — المشتريات` → where it lives → the test that proves it

Rule: nothing is dropped silently. A row that is not built yet names its slice or what it waits for. Spec text is verbatim. Slices (`docs/PRC_PLAN.md` §9 — the spec has no phases of its own): P1 roles, the purchase request, one inbox (the takeover) · P2 suppliers, RFQs, quotes, comparison, recommendation, hand-over to Finance · P3 purchase orders, supply follow-up, receipts and returns · P4 supplier invoices to Finance, the match, supplier evaluation · P5 dashboard, KPIs, reports. Questions Q1–Q24 are in `docs/PRC_PLAN.md` §10.

Status legend: ✅ built · 🟡 built in part, the row says what is missing · 🔜 planned slice · ⏸ waits for an owner answer or another module.

**Skeleton written 2026-12-03 before any code; P1 rows filled on `procurement-p1` (2026-12-03); P4 rows on `procurement-p4` (2026-12-06); P5 rows on `procurement-p5` (2026-12-06); the owner's walk fixes (2026-12-06) on the slice that owns each — see the last section.** The Implementation and Test columns are filled by the slice that builds the row; the slice named in the Status column is the plan's proposal and changes with the owner's answers. Several rows are already served in part by the thin Procurement stages of Sales and Marketing and by Operations' supplier receipt (plan §2); they stay 🔜 until this module takes them over and tests them.

## §1 الهدف من القسم

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §1 | تنظيم طلبات الشراء الواردة من أقسام الجمعية، ومتابعة عروض الأسعار والموردين وعمليات التوريد والاستلام، وربط الإجراءات مع الإدارة المالية حتى إتمام عملية الشراء. | P1: طلب الشراء والوارد الواحد (`modules/procurement/requests.service.ts` · `model.ts` `PrcRequest` · `pages/procurement/RequestsPages.tsx`; `cases.service.ts`) · P2: العروض والتوصية والتحويل إلى المالية واعتمادها · P3: أوامر الشراء والتوريد والاستلام والإرجاع | `procurement-p1.test.ts` · `procurement-p2.test.ts` · `procurement-p3.test.ts` | 🟡 P1–P4 · P5 الباقي |

## §2 استقبال طلبات الشراء

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §2 | يستقبل قسم المشتريات طلبات الشراء المحالة من الأقسام المختلفة. | «وارد المشتريات» `/procurement/inbox` (`cases.service.ts` `listCases`, ملف واحد لكل مصدر `PrcCase`) · `pages/procurement/InboxPages.tsx` | `procurement-p1.test.ts` «a Sales request and a Marketing ticket appear once…» | ✅ P1 |
| §2 | رقم الطلب: تلقائي. | `PRQ-YYYY-#####` من `nextNumber('purchaseRequest')` عند إنشاء المسودة — سلسلة واحدة مع تذاكر التسويق (Q1) | `procurement-p1.test.ts` ««PRQ-…» numbers come from one series…» | ✅ P1 |
| §2 | القسم مقدم الطلب. | `departmentId` من أقسام المستخدم (مدير القسم أو مفوضه — Q2)؛ لا يتغير بعد الإنشاء | `procurement-p1.test.ts` «the department manager sends, the delegate only prepares…» | ✅ P1 |
| §2 | اسم الموظف مقدم الطلب. | `requesterName` (من أعدّ) و`sentByName` (من أرسل) | `procurement-p1.test.ts` «the department manager sends…» | ✅ P1 |
| §2 | نوع الطلب: أجهزة، أدوات، مواد تشغيلية، خدمات، صيانة، أخرى. | الإعداد `procurement.requestTypes` بالأنواع الستة؛ يعدّله مدير المشتريات، والمستخدم يُعطَّل ولا يُحذف | `procurement-p1.test.ts` «the meta tells each person…», ««إعدادات المشتريات»…» | ✅ P1 |
| §2 | وصف الاحتياج. | `items[].description` — سطر لكل صنف من نوع واحد (Q4)، مع `specifications` | `procurement-p1.test.ts` «every field is validated…» | ✅ P1 |
| §2 | الكمية المطلوبة. | `items[].quantity` و`unit` (قائمة `procurement.units`، ويكتب القسم غيرها) | `procurement-p1.test.ts` «every field is validated…» | ✅ P1 |
| §2 | تاريخ الحاجة. | `neededBy`؛ لا يُرسل بتاريخ مضى؛ تجاوزه يجعل الطلب «متأخر» في الوارد | `procurement-p1.test.ts` «every field is validated…», ««متأخر» before an order…» | ✅ P1 |
| §2 | الأولوية: عاجل، متوسط، منخفض. | `priority` urgent / medium / low — «عاجل» يُفرز ويُعرض ولا يتخطى مرحلة (Q6) | `procurement-p1.test.ts` «every field is validated…» | ✅ P1 |
| §2 | المرفقات: صور أو مواصفات أو مستندات. | `attachmentIds` تُربط بالطلب (`claimAttachments`)؛ تُضاف ولا تُحذف بعد الإرسال، ومع الرد على الاستكمال | `procurement-p1.test.ts` «the department manager sends…», «every transition allowed and forbidden…» | ✅ P1 |
| §2 | الميزانية التقديرية إن وجدت. | `estimatedBudgetHalalas` اختياري، بالهللات | `procurement-p1.test.ts` «every field is validated…», «the department manager sends…» | ✅ P1 |

## §3 إدارة عروض الأسعار والموردين

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §3 البيانات | اسم المورد. | P2: مخزن العروض الواحد `modules/procurement/quotes.service.ts` · `quotes.model.ts` `PrcQuote` · `pages/procurement/QuotesPanel.tsx`: المورد طرف من سجل الأطراف (FIN §8) أو اسم مقترح حتى تضيفه المالية (Q8) | `procurement-p2.test.ts` «every quote field is validated…», «a proposed supplier must become a party…» | ✅ |
| §3 البيانات | بيانات التواصل. | P2: مخزن العروض الواحد `modules/procurement/quotes.service.ts` · `quotes.model.ts` `PrcQuote` · `pages/procurement/QuotesPanel.tsx`: جهة التواصل على العرض؛ وملف المورد في المشتريات (جهات التواصل) `suppliers.service.ts` · `SuppliersPages.tsx` | `procurement-p2.test.ts` «every quote field is validated…», «the list and the page…» | ✅ |
| §3 البيانات | المنتج أو الخدمة. | P2: مخزن العروض الواحد `modules/procurement/quotes.service.ts` · `quotes.model.ts` `PrcQuote` · `pages/procurement/QuotesPanel.tsx`: بنود العرض (اختيارية) وبنود الطلب نفسه؛ «ما يورده» في ملف المورد | `procurement-p2.test.ts` «the list and the page…» | ✅ |
| §3 البيانات | عرض السعر. | P2: مخزن العروض الواحد `modules/procurement/quotes.service.ts` · `quotes.model.ts` `PrcQuote` · `pages/procurement/QuotesPanel.tsx`: ملف العرض إلزامي، وملفات إضافية | `procurement-p2.test.ts` «every quote field is validated…» | ✅ |
| §3 البيانات | قيمة العرض. | P2: مخزن العروض الواحد `modules/procurement/quotes.service.ts` · `quotes.model.ts` `PrcQuote` · `pages/procurement/QuotesPanel.tsx`: قبل الضريبة والضريبة والإجمالي بالهللات (الإجمالي = القيمة + الضريبة) | `procurement-p2.test.ts` «every quote field is validated…» | ✅ |
| §3 البيانات | مدة التوريد. | P2: مخزن العروض الواحد `modules/procurement/quotes.service.ts` · `quotes.model.ts` `PrcQuote` · `pages/procurement/QuotesPanel.tsx`: أيام التوريد، و«الأسرع توريداً» في المقارنة | `procurement-p2.test.ts` «every quote field is validated…» | ✅ |
| §3 البيانات | صلاحية العرض. | P2: مخزن العروض الواحد `modules/procurement/quotes.service.ts` · `quotes.model.ts` `PrcQuote` · `pages/procurement/QuotesPanel.tsx`: تاريخ الصلاحية؛ لا يُقبل تاريخ مضى، ولا يوصى بعرض منتهي الصلاحية | `procurement-p2.test.ts` «every quote field is validated…» | ✅ |
| §3 البيانات | المرفقات. | P2: مخزن العروض الواحد `modules/procurement/quotes.service.ts` · `quotes.model.ts` `PrcQuote` · `pages/procurement/QuotesPanel.tsx`: ملفات العرض تُحفظ على سجل المصدر فيفتحها قارئوه والمالية | `procurement-p2.test.ts` «every quote field is validated…» | ✅ |
| §3 المهام | طلب عروض أسعار من الموردين. | P2: `PrcRfq` برقم `PRQ-…/n`، الموردون المدعوون والمواصفات وتاريخ الرد، وسجل إرسال «أُرسلت خارج النظام» (Q10) | `procurement-p2.test.ts` «requests for quotations…» | ✅ |
| §3 المهام | مقارنة العروض. | P2: مخزن العروض الواحد `modules/procurement/quotes.service.ts` · `quotes.model.ts` `PrcQuote` · `pages/procurement/QuotesPanel.tsx`: العروض جنباً إلى جنب مع «الأقل سعراً» و«الأسرع توريداً» و«منتهي الصلاحية»؛ التصحيح عرض جديد يحل محل القديم (لا تعديل ولا حذف) | `procurement-p2.test.ts` «every quote field is validated…» | ✅ |
| §3 المهام | تحديد العرض الأنسب. | P2: التوصية بالعرض وسببها ومركز التكلفة؛ قاعدة عدد العروض `procurement.quoteRules` و`procurement.directPurchaseCeilingHalalas` فارغتان «مؤقت حتى اعتماد المالك»، ومع القاعدة يلزم «مبرر الاستثناء» (Q5, Q6) | `procurement-p2.test.ts` «the quotes rule…» | ✅ |
| §3 المهام | رفع التوصية للاعتماد حسب الصلاحيات. | P2: «تحويل إلى المالية للاعتماد» لمدير المشتريات (Q7)، والاعتماد في المالية بمصفوفة الصلاحيات المالية و`assertFinanceStep` | `procurement-p2.test.ts` «a recommendation is needed…», «the authority matrix…» | ✅ |

## §4 رفع الطلبات إلى المالية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §4 | بعد اختيار المورد وعرض السعر، يتم تحويل الطلب إلى الإدارة المالية للمراجعة والاعتماد. | P2: `requests.service.ts` (`send_to_finance`، `financeStep`) · `financePort.ts` منفذ `prc_request` في وارد المالية برقم الطلب نفسه، «اعتماد فقط» · `ToFinancePage.tsx` | `procurement-p2.test.ts` «a recommendation is needed…» | ✅ |
| §4 البيانات | رقم طلب الشراء. | P2: ملف المالية برقم الطلب نفسه `PRQ-…` (القاعدة الذهبية 6) | `procurement-p2.test.ts` «a recommendation is needed…» | ✅ |
| §4 البيانات | اسم المورد. | P2: مورد العرض الموصى به، ومورد العرض المعتمد على قرار المالية | `procurement-p2.test.ts` «no Procurement user approves…» | ✅ |
| §4 البيانات | قيمة الشراء. | P2: إجمالي العرض الموصى به هو مبلغ ملف المالية، و«المبلغ المعتمد» على القرار | `procurement-p2.test.ts` «a recommendation is needed…», «no Procurement user approves…» | ✅ |
| §4 البيانات | عرض السعر المعتمد. | P2: تعتمد المالية العرض الموصى به أو عرضاً آخر بسبب مكتوب، ويُعلَّم «معتمد» في المقارنة | `procurement-p2.test.ts` «no Procurement user approves…» | ✅ |
| §4 البيانات | القسم المستفيد. | P2: قسم الطلب نفسه، في ملخص التحويل وحقائق ملف المالية | `procurement-p2.test.ts` «a recommendation is needed…» | ✅ |
| §4 البيانات | مركز التكلفة إن وجد. | P2: من قائمة مراكز التكلفة في المالية، في التوصية أو التحويل (اختياري) | `procurement-p2.test.ts` «the quotes rule…» | ✅ |
| §4 البيانات | المرفقات. | P2: مرفقات الطلب وملفات العروض في ملف المالية، ومرفقات التحويل | `procurement-p2.test.ts` «a recommendation is needed…» | ✅ |
| §4 البيانات | ملاحظات المشتريات. | P2: «ملاحظات المشتريات» في نموذج التحويل | `procurement-p2.test.ts` «a recommendation is needed…» | ✅ |
| §4 حالات الطلب | بانتظار اعتماد المالية | P2: سير العمل v2 `workflows.ts` | `procurement-p2.test.ts` «a recommendation is needed…» | ✅ |
| §4 حالات الطلب | معتمد | P2: `finance_approve` لمدير المالية (أو الإدارة التنفيذية فوق السقف) | `procurement-p2.test.ts` «no Procurement user approves…», «the authority matrix…» | ✅ |
| §4 حالات الطلب | مرفوض مع توضيح السبب | P2: `finance_reject` والسبب إلزامي | `procurement-p2.test.ts` «Finance returns the request to Procurement…» | ✅ |
| §4 حالات الطلب | يحتاج استكمال بيانات | P2: `finance_return` يعيد الطلب إلى المشتريات (لا إلى القسم)، و«إعادة الإرسال إلى المالية» لمدير المشتريات | `procurement-p2.test.ts` «Finance returns the request to Procurement…» | ✅ |

## §5 متابعة التوريد والاستلام

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §5 | بعد اعتماد الطلب، يتابع قسم المشتريات تنفيذ عملية التوريد والتأكد من استلام الأصناف أو الخدمات المطلوبة. | P3: «أمر الشراء» يصدره مدير المشتريات من اعتماد المالية لمورد في سجل الأطراف وبما لا يتجاوز المبلغ المعتمد (`orders.service.ts` `issueOrder`، `orders.model.ts` `PrcOrder`)؛ الأمر لا يُعدّل: التعديل نسخة جديدة بسببها (`PrcOrderVersion`)؛ محاضر الاستلام والإرجاع صفوف تُضاف ولا تُعدّل (`PrcReceipt`) | `procurement-p3.test.ts` «no order before Finance approves…», «an amendment is a new version…» | ✅ |
| §5 البيانات | رقم طلب الشراء. | P3: رقم المصدر نفسه «مرجع الطلب» على الأمر ومستنده (`sourceNumber`)، ورقم الأمر `PO-YYYY-#####` | `procurement-p3.test.ts` «no order before Finance approves…» | ✅ |
| §5 البيانات | اسم المورد. | P3: طرف المورد واسمه وسجله ورقمه الضريبي وعنوانه لقطة على الأمر عند إصداره؛ مورد غير مسجل لا يصدر له أمر (Q8) | `procurement-p3.test.ts` «no order before Finance approves…», «a supplier that is not a party…» | ✅ |
| §5 البيانات | تاريخ التوريد المتوقع. | P3: `expectedDeliveryDate` على الأمر وكل نسخة؛ «متأخر» محسوب منه | `procurement-p3.test.ts` «an amendment is a new version…», ««متأخر» once per order…» | ✅ |
| §5 البيانات | تاريخ الاستلام الفعلي. | P3: يوم كل محضر استلام (`day`)، لا يكون في المستقبل | `procurement-p3.test.ts` «supply states follow the receipt rows…» | ✅ |
| §5 البيانات | الكمية المطلوبة. | P3: كمية كل بند في الأمر، ومعرّف البند ثابت عبر النسخ | `procurement-p3.test.ts` «an amendment is a new version…» | ✅ |
| §5 البيانات | الكمية المستلمة. | P3: لكل بند المستلم والمقبول والمرفوض عند الباب والمرتجع والمتبقي — مجموع من صفوف المحاضر دائماً (`supply.share.ts` `sumsOf`)؛ ما يزيد على المطلوب يُرفض (هامش `procurement.receiptTolerancePercent` فارغ) | `procurement-p3.test.ts` «supply states follow the receipt rows…», «a return lowers what is held…», «procurement.buyerMayReceive…» | ✅ |
| §5 البيانات | حالة الاستلام. | P3: حالة التوريد على الأمر من صفوف المحاضر (`stateOf`)، ونسبة المستلم، وتأكيد القسم مقدم الطلب لكل محضر (لا من سجّله ولا مرتين — Q11) | `procurement-p3.test.ts` «supply states follow the receipt rows…», «the requesting department confirms a receipt…» | ✅ |
| §5 البيانات | محضر الاستلام أو فاتورة المورد. | P3: المستند إلزامي في كل محضر استلام وإرجاع، مع الصور، ويُحفظ على ملف المصدر | `procurement-p3.test.ts` «supply states follow the receipt rows…», «a return lowers what is held…» | ✅ |
| §5 البيانات | ملاحظات أو نواقص. | P3: ملاحظات المحضر، والمرفوض عند الباب، والإرجاع بسببه (معيب، غير مطابق، زائد، أخرى مع توضيح — Q12) | `procurement-p3.test.ts` «supply states follow the receipt rows…», «a return lowers what is held…» | ✅ |
| §5 حالات التوريد | بانتظار التوريد | P3: عند إصدار الأمر؛ الطلب ينتقل `issue_order` (سير العمل v3) | `procurement-p3.test.ts` «no order before Finance approves…» | ✅ |
| §5 حالات التوريد | قيد التوريد | P3: «قيد التوريد» من صفحة الأمر لموظف المشتريات (`start_supply`) | `procurement-p3.test.ts` «supply states follow the receipt rows…» | ✅ |
| §5 حالات التوريد | تم الاستلام | P3: حين يبلغ المقبول ناقص المرتجع كمية كل بند (`receive_full`) | `procurement-p3.test.ts` «supply states follow the receipt rows…», «an amendment is a new version…» | ✅ |
| §5 حالات التوريد | استلام جزئي | P3: أول محضر لا يكمل الأمر، أو إرجاع بعد الاستلام الكامل (`receive_partial`) | `procurement-p3.test.ts` «supply states follow the receipt rows…», «a return lowers what is held…» | ✅ |
| §5 حالات التوريد | متأخر | P3: محسوب لا مخزن — مفتوح وتاريخه المتوقع مضى؛ إشعار واحد لكل أمر بالمهمة اليومية `procurement.supply.alerts` (لا يحتاج قيمة)؛ «قرب الموعد» وانتهاء صلاحية العروض بعد أن يحدد المالك أيامها (Q17) | `procurement-p3.test.ts` ««متأخر» once per order…» | ✅ |
| §5 حالات التوريد | ملغي | P3: مدير المشتريات يلغي الطلب وأمره معاً بسبب، قبل أي استلام | `procurement-p3.test.ts` «cancelling…» | ✅ |

## §6 رفع الفواتير والمستندات للمالية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6 | بعد الاستلام، يقوم قسم المشتريات برفع المستندات للمالية لاستكمال إجراءات الفاتورة والصرف. | P4: `modules/procurement/invoices.service.ts` · `finance/purchase.service.ts` · `pages/procurement/InvoicesPages.tsx`: «رفع فاتورة للمالية» من أمر الشراء يُنشئ طلب المالية «فاتورة مورد» `FRQ-…` نفسه (FIN §3) باسم القسم المستفيد، لا سجلاً ثانياً؛ يُعدّه موظف المشتريات ويرسله مدير المشتريات (Q14)، وتنطبق قواعد المالية (منع تكرار رقم الفاتورة للمورد، التنبيه على المبلغ). قبل الاستلام يُقبل فقط مع سبب عدم المطابقة | `procurement-p4.test.ts` «the hand-over form…» · `procurement-p4.test.ts` «the match…» · `procurement-p4.test.ts` «a payment before anything was accepted…» | ✅ |
| §6 البيانات | رقم طلب الشراء. | P4: رقم أمر الشراء ورقم الطلب المصدر على الطلب المالي (`purchaseRef`) وفي «أمر الشراء» بصفحة المالية | `procurement-p4.test.ts` «the hand-over form…» | ✅ |
| §6 البيانات | اسم المورد. | P4: المورد طرف الأمر من سجل الأطراف (FIN §8) — لا يُكتب باليد؛ الربط يرفض مورداً آخر | `procurement-p4.test.ts` «the hand-over form…» · `procurement-p4.test.ts` «a draft is removed only before it is sent…» | ✅ |
| §6 البيانات | رقم الفاتورة. | P4: رقم فاتورة المورد؛ المورد والرقم نفسه مرفوض ما دام طلب قائماً به (FIN §4، §13) | `procurement-p4.test.ts` «the hand-over form…» | ✅ |
| §6 البيانات | قيمة الفاتورة. | P4: قبل الضريبة والنسبة والضريبة والإجمالي بالهللات (الإجمالي = القيمة + الضريبة)، ومعها تاريخ الاستحقاق | `procurement-p4.test.ts` «the hand-over form…» | ✅ |
| §6 البيانات | تاريخ الفاتورة. | P4: تاريخ الفاتورة، وتاريخ الاستحقاق لا يسبقه | `procurement-p4.test.ts` «the hand-over form…» | ✅ |
| §6 البيانات | فاتورة المورد. | P4: ملف الفاتورة إلزامي، مرفق «الفاتورة» على الطلب المالي | `procurement-p4.test.ts` «the hand-over form…» | ✅ |
| §6 البيانات | محضر الاستلام. | P4: اختيار محاضر الأمر التي تغطيها الفاتورة (واحد على الأقل متى وُجد)؛ مستنداتها بين ملفات المالية «محضر الاستلام #n» وتفتحها المالية | `procurement-p4.test.ts` «the hand-over form…» | ✅ |
| §6 البيانات | ملاحظات المشتريات. | P4: «ملاحظات المشتريات» و«سبب المشتريات لعدم المطابقة» في صفحة المالية | `procurement-p4.test.ts` «the hand-over form…» · `procurement-p4.test.ts` «the match…» | ✅ |
| §6 حالة المعاملة | جديدة | P4: `PRC_INVOICE_OF_FIN` يقرأ حالة الطلب المالي بكلمات PRC §6 دون حالة ثانية: مسودة → «جديدة» | `procurement-p4.test.ts` «PRC §6’s five words…» · `procurement-p4.test.ts` «the hand-over form…» | ✅ |
| §6 حالة المعاملة | بانتظار المراجعة | P4: مرسل للمالية، تحت المراجعة، بانتظار الاعتماد → «بانتظار المراجعة»؛ و«يحتاج استكمال» تبويب مستقل لأن المشتريات هي من تجيب | `procurement-p4.test.ts` «PRC §6’s five words…» · `procurement-p4.test.ts` «Finance asks for completion…» | ✅ |
| §6 حالة المعاملة | معتمدة | P4: معتمد، بانتظار السداد → «معتمدة» | `procurement-p4.test.ts` «PRC §6’s five words…» · `procurement-p4.test.ts` «a payment before anything was accepted…» | ✅ |
| §6 حالة المعاملة | مرفوضة | P4: مرفوض → «مرفوضة» مع سبب المالية؛ يحرر رقم الفاتورة | `procurement-p4.test.ts` «PRC §6’s five words…» | ✅ |
| §6 حالة المعاملة | تم الصرف | P4: مدفوع، مغلق → «تم الصرف»، والمصروف من سجل الدفعات الواحد؛ إشعار المالية يصل المشتريات إلى صفحتها | `procurement-p4.test.ts` «PRC §6’s five words…» · `procurement-p4.test.ts` «the hand-over form…» | ✅ |

## §7 لوحة التحكم (Dashboard)

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §7 | إجمالي طلبات الشراء. | P5: `modules/procurement/dashboard.service.ts` `dashboard` — counted with the filter of the list it opens; web `pages/procurement/DashboardPages.tsx` «لوحة المشتريات» → «وارد المشتريات»؛ مدير القسم: «أرقام طلبات قسمك» فوق «طلبات الشراء» | `procurement-p5.test.ts` «the eight lines of PRC §7; each card equals the total…» | ✅ P5 |
| §7 | الطلبات الجديدة والمعلقة. | P5: «الجديدة» (مرحلة جديد) و«المعلقة» (قيد المراجعة أو عند القسم للاستكمال — `PRC_PENDING_PHASES`)، تفتح الوارد بفلتر `phases` | `procurement-p5.test.ts` «the eight lines…» | ✅ P5 |
| §7 | الطلبات بانتظار اعتماد المالية. | P5: مرحلة «بانتظار اعتماد المالية» في الوارد | `procurement-p5.test.ts` «the eight lines…» | ✅ P5 |
| §7 | الطلبات المعتمدة والمرفوضة. | P5: قرار المالية على الملف (`decision`)، يفتح الوارد وقائمة القسم بالفلتر نفسه | `procurement-p5.test.ts` «the eight lines…», «the inbox «متأخر» includes…» | ✅ P5 |
| §7 | الطلبات التي لم يتم توريدها. | P5: اعتمدتها المالية ولم يُستلم منها شيء: بانتظار أمر الشراء، «بانتظار التوريد»، «قيد التوريد» (`PRC_NOT_SUPPLIED_PHASES`) | `procurement-p5.test.ts` «the eight lines…» | ✅ P5 |
| §7 | عمليات الاستلام المكتملة والجزئية. | P5: أوامر «تم الاستلام» و«استلام جزئي» في «متابعة التوريد والاستلام» | `procurement-p5.test.ts` «the eight lines…» | ✅ P5 |
| §7 | إجمالي قيمة طلبات الشراء. | P5: مجموع أوامر الشراء القائمة شاملة الضريبة (الملغاة خارجها) وعددها، يفتح «كل الأوامر القائمة»؛ المبلغ بجانبه «ر.س» (`Sar` — جولة المالك، النقطة 3) | `procurement-p5.test.ts` «the eight lines…» · `apps/web/src/test/procurement-amounts.test.ts` | ✅ P5 |
| §7 | الفواتير المرفوعة للمالية. | P5: فواتير الموردين على أوامر الشراء التي وصلت المالية وقيمتها (`finance/share.ts` `sentPurchaseInvoiceTotals`)، تفتح «كل المرفوعة للمالية»؛ للقسم: طلباته التي رُفعت على أمرها فاتورة | `procurement-p5.test.ts` «the eight lines…», «the inbox «متأخر» includes…» | ✅ P5 |

## §8 مؤشرات الأداء (KPIs)

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §8 | متوسط مدة معالجة طلب الشراء. | P5: `dashboard.service.ts` `kpiActuals` — أيام عمل من وصول الطلب إلى المشتريات حتى الاستلام الكامل، في شهر آخر استلام؛ في السجل الموحد للمؤشرات (`registerKpiDefinitions`) | `procurement-p5.test.ts` «registered in the core registry; computed on fixtures…» | ✅ P5 |
| §8 | نسبة الطلبات المنفذة في الوقت المحدد. | P5: الاستلام الكامل في «تاريخ الحاجة» أو قبله؛ الطلب بلا تاريخ حاجة لا يُحتسب | `procurement-p5.test.ts` «registered in the core registry…» | ✅ P5 |
| §8 | نسبة التوريد في الموعد المتفق عليه. | P5: آخر استلام في «تاريخ التوريد المتوقع» لأمر الشراء أو قبله | `procurement-p5.test.ts` «registered in the core registry…» | ✅ P5 |
| §8 | عدد الطلبات المتأخرة. | P5: قائمة «متأخر» في الوارد كما هي الآن، وتشمل الآن أمر الشراء الذي تجاوز موعد التوريد المتوقع («تجاوز موعد التوريد المتوقع») | `procurement-p5.test.ts` «registered…», «the inbox «متأخر» includes…» | ✅ P5 |
| §8 | نسبة الطلبات المستلمة بالكامل. | P5: الأوامر المستلمة كاملة بلا كمية مرفوضة عند الاستلام ولا إرجاع، من كل ما اكتمل استلامه في الشهر | `procurement-p5.test.ts` «registered…» | ✅ P5 |
| §8 | متوسط مدة اعتماد الطلبات لدى المالية. | P5: أيام عمل من آخر تحويل إلى المالية حتى قرارها، يُقرأ التحويل من سجل كل مصدر (`financeSentAt` على منافذ طلب الشراء والمبيعات والتسويق) | `procurement-p5.test.ts` «registered…» | ✅ P5 |

## §9 الصلاحيات والربط بين الأقسام

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §9 | الأقسام: إنشاء طلب شراء ومتابعة حالته. | مدير القسم ينشئ ويرسل ويسحب؛ المفوض يعدّ المسودة ويرد على الاستكمال؛ القسم يرى طلباته فقط (`/purchase-requests`) | `procurement-p1.test.ts` «a department sees only its own requests…», «the department manager withdraws…» | ✅ P1 |
| §9 | المشتريات: استلام الطلبات وطلب عروض الأسعار ومتابعة الموردين والتوريد والاستلام. | P1: «موظف المشتريات» و«مدير المشتريات» بالانتماء للقسم (Q4)؛ استلام وطلب استكمال ورفض (المدير) وإسناد؛ من رفع الطلب أو أرسله لا يتولى خطوة عليه · P2: طلب عروض الأسعار والعروض والتوصية وملف المورد في المشتريات (`quotes.service.ts`، `suppliers.service.ts`) | `procurement-p1.test.ts` «every transition allowed and forbidden…», «whoever raised or sent a request…», «assignment…» · `procurement-p2.test.ts` · P3: إصدار الأمر وتعديله لمدير المشتريات، والإرسال وقيد التوريد والاستلام والإرجاع لموظفي المشتريات (ليس من رفع الطلب)، والتأكيد للقسم مقدم الطلب (`orders.service.ts`) | `procurement-p1.test.ts` «every transition allowed and forbidden…», «whoever raised or sent a request…», «assignment…» · `procurement-p2.test.ts` · `procurement-p3.test.ts` «who reads an order…» | ✅ P1–P3 |
| §9 | المالية: مراجعة واعتماد طلبات الشراء ومتابعة الفواتير والصرف. | P2: منفذ `prc_request` في وارد المالية؛ موظف المالية يعيد إلى المشتريات، ومدير المالية يعتمد أو يرفض، و`assertFinanceStep` يمنع من رفع الطلب أو أرسله أو أدخل عروضه أو أوصى · P4: فاتورة المورد طلب المالية «فاتورة مورد» من أمر الشراء تراجعه المالية وتعتمده وتصرفه، مع المطابقة و«دفعة مقدمة للمورد» (`finance/purchase.service.ts`، `payments.service.ts`) | `procurement-p2.test.ts` «no Procurement user approves…», «the authority matrix…» · `procurement-p4.test.ts` «the hand-over form…», «a payment before anything was accepted…» | ✅ P2 · P4 |
| §9 | الإدارة التنفيذية: الاطلاع والاعتماد حسب الصلاحيات المعتمدة. | P1: الإدارة التنفيذية تقرأ الوارد وكل ملف ولا إجراء لها فيه · P2: تعتمد الإدارة التنفيذية طلب الشراء حين تسمّيها مصفوفة الصلاحيات المالية فوق السقف | `procurement-p1.test.ts` «the inbox is Procurement's and the executive's…» · `procurement-p2.test.ts` «the authority matrix…» | 🟡 P1–P2 (الاطلاع، الاعتماد بالمصفوفة) · P5 (اللوحة والتقارير) |

## §10 المخرجات المطلوبة من قسم التقنية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §10.1 | صفحة استقبال طلبات الشراء. | `/procurement/requests` و`/procurement/requests/:type/:id` (`pages/procurement/InboxPages.tsx`): المصادر الثلاثة برقمها وحالتها، الفلاتر (المصدر، المرحلة، القسم، الأولوية، الموظف، المفتوحة، المتأخرة، غير المسندة، المسندة إليّ)، ملف المشتريات (الموظف والملاحظات) وإجراءات المشتريات في سير عمل المصدر | `procurement-p1.test.ts` «a Sales request and a Marketing ticket appear once…», «assignment…» | ✅ P1 |
| §10.2 | صفحة عروض الأسعار والموردين. | P2: `QuotesPanel.tsx` في ملف كل طلب، و«الموردون» `SuppliersPages.tsx` (`/procurement/suppliers`، صفحة المورد، «طلبات إضافة الموردين») | `procurement-p2.test.ts` «every quote field…», «the list and the page…» | ✅ |
| §10.3 | صفحة تحويل الطلبات للمالية. | P2: `ToFinancePage.tsx` `/procurement/to-finance`: جاهز للتحويل، بانتظار اعتماد المالية، أعادته المالية، قرار المالية | `procurement-p2.test.ts` ««صفحة تحويل الطلبات للمالية»…» | ✅ |
| §10.4 | صفحة متابعة التوريد والاستلام. | P3: `SupplyPages.tsx` `/procurement/supply` (مفتوحة، بانتظار التوريد، قيد التوريد، استلام جزئي، متأخر، تم الاستلام، ملغي، والبحث) و`/procurement/orders/:id` (الأمر ونسخه وسجل إرساله وبنوده ومحاضره وتأكيدها ومستنده)؛ بطاقة الأمر في ملف المشتريات وصفحة طلب القسم | `procurement-p3.test.ts` «supply states follow the receipt rows…», «who reads an order…» | ✅ |
| §10.5 | صفحة رفع الفواتير والمستندات للمالية. | P4: `InvoicesPages.tsx` `/procurement/invoices` («استلام بلا فاتورة»، جديدة، بانتظار المراجعة، يحتاج استكمال، معتمدة، مرفوضة، تم الصرف، والبحث)، وبطاقة «الفواتير والمطابقة» على أمر الشراء (المطابقة، الفواتير، «دفعة مقدمة للمورد»، الرفع والإرسال والرد والربط، التقييم) | `procurement-p4.test.ts` «the hand-over form…» · `procurement-p4.test.ts` «Finance asks for completion…» | ✅ |
| §10.6 | لوحة تحكم وتقارير مختصرة. | P5: «لوحة المشتريات» (`/procurement/dashboard`) بالبطاقات والمؤشرات والمستهدفات الشهرية بنسخها (`kpi.model.ts` `PrcTarget`)؛ «تقارير المشتريات» (`/procurement/reports`): سبعة تقارير في منشئ التصدير (`reports.ts`) بالفترة والقسم والمصدر والمورد، معاينة وExcel وPDF، لمدير المشتريات والإدارة التنفيذية (`procurement.reports`) | `procurement-p5.test.ts` «targets: monthly…», «the Procurement manager and the executive export…» | ✅ P5 |

## Bullets of other chapters that name Procurement

These rows belong to other departments' coverage files too; they are repeated here so the takeover (plan §2) is tracked in one place. The existing thin stages already serve several of them; the status is this module's part.

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| EP §9.1 | المشتريات. (القسم الموجه إليه الطلب) | «المشتريات» في «رفع تذكرة» يفتح «طلب شراء جديد» (`TICKET_FORM_TARGETS`، Q3)؛ التذكرة إليها تُرفض وتدل على النموذج | `procurement-p1.test.ts` «a ticket to «المشتريات» is refused…» | ✅ P1 |
| EP §9.1 | ملاحظة خاصة بالصلاحيات: طلبات المشتريات والمالية تكون متاحة من خلال صلاحيات مديري الأقسام فقط، ولا تظهر كخيارات متاحة لجميع الموظفين. | يرفع مدير القسم ومفوضه فقط (`prcReach.raise`)؛ الموظف لا يرى النموذج في «رفع تذكرة» ولا يُسمح له بالإنشاء | `procurement-p1.test.ts` «the department manager sends, the delegate only prepares, an employee raises nothing…», «a ticket to «المشتريات» is refused…» | ✅ P1 |
| SAL §6.1 المرحلة الثانية | استلام الطلب المحول من المبيعات. | منفذ `modules/sales/prcPort.ts`: طلب المبيعات يظهر في الوارد برقمه وحالته «لدى المشتريات»، دون رقم ثانٍ | `procurement-p1.test.ts` «a Sales request and a Marketing ticket appear once…» | ✅ P1 |
| SAL §6.1 المرحلة الثانية | مراجعة المتطلبات. | ملف المشتريات يعرض بيانات طلب المبيعات وأسطره وسجله، ومع الملاحظات والموظف المسند | `procurement-p1.test.ts` «a Sales request and a Marketing ticket appear once…» | ✅ P1 |
| SAL §6.1 المرحلة الثانية | الحصول على عروض أسعار الموردين عند الحاجة. | P2: عروض طلب المبيعات في مخزن المشتريات، وملفات العروض القديمة تصبح عروضاً «بلا قيمة» مرة واحدة (Q23) | `procurement-p2.test.ts` «adoption…» | ✅ |
| SAL §6.1 المرحلة الثانية | تحديد المورد المناسب. | P2: التوصية بالعرض؛ ومورد السجل في نموذج التحويل عند عدم وجود توصية | `procurement-p2.test.ts` «the Sales hand-over…» | ✅ |
| SAL §6.1 المرحلة الثانية | إرفاق عرض المورد والمستندات. | P2: التحويل يملأ مورد العرض الموصى به وملفه على طلب المبيعات نفسه | `procurement-p2.test.ts` «the Sales hand-over…» | ✅ |
| SAL §6.1 المرحلة الثانية | تحويل الطلب إلى المالية للمراجعة والاعتماد. | P1: «تحويل إلى المالية للاعتماد» من الوارد هو انتقال المبيعات نفسه عبر المنفذ (اسم المورد، ملفات العروض، الملاحظات) · P2: مع التوصية يملأ التحويل المورد وملف العرض، ويقرأ وارد المالية قيمته | `procurement-p1.test.ts` «a Sales request and a Marketing ticket appear once…» · `procurement-p2.test.ts` «the Sales hand-over…» | ✅ |
| SAL §6.1 المرحلة الرابعة | تظهر للمشتريات حالات الطلب التالية: بدأ التنفيذ، قيد المعالجة، تم الرفض، تم الإلغاء، تم الإنجاز. | P3: الأمر يحرك طلب المبيعات في سير عمله: «بدأ التنفيذ» اعتماد المالية، «قيد المعالجة» عند «قيد التوريد» أو أول استلام، «تم الإنجاز» عند الاستلام الكامل (`sales/prcPort.ts` `supply`)؛ الرفض والإلغاء من الوارد كما في P1 | `procurement-p3.test.ts` «Sales: «قيد المعالجة» on supply…» | ✅ |
| SAL §6.1 المرحلة الرابعة | إدخال بيانات المورد. | P2–P3: المورد من التوصية على طلب المبيعات، ولقطته على أمر الشراء | `procurement-p3.test.ts` «Sales: …» | ✅ |
| SAL §6.1 المرحلة الرابعة | إرفاق نموذج الاستلام. | P3: مستند محضر الاستلام الكامل يصبح «نموذج الاستلام» على طلب المبيعات | `procurement-p3.test.ts` «Sales: …» | ✅ |
| SAL §6.1 المرحلة الرابعة | تسجيل تاريخ التسليم. | P3: يوم الاستلام الكامل هو «تاريخ التسليم» على طلب المبيعات | `procurement-p3.test.ts` «Sales: …» | ✅ |
| SAL §6.1 المرحلة الرابعة | إضافة الملاحظات. | P3: ملاحظات كل محضر وسجل المشتريات على الملف | `procurement-p3.test.ts` «supply states follow the receipt rows…» | ✅ |
| SAL §6.1 المرحلة الرابعة | رفع المستندات والصور. | P3: مستندات المحاضر وصورها تُحفظ على طلب المبيعات نفسه | `procurement-p3.test.ts` «Sales: …» | ✅ |
| SAL §6.1 المرحلة الرابعة | تحديث حالة الطلب. | P3: الحالة تتبع الأمر ومحاضره، والإجراءات اليدوية من الوارد باقية | `procurement-p3.test.ts` «Sales: …» | ✅ |
| MKT §10.2 | يقوم قسم المشتريات بمراجعة الطلب وتوفير عروض الأسعار. | منفذ `modules/marketing/prcPort.ts`: التذكرة في الوارد برقمها وحالتها، وعروضها تُقرأ في ملف المشتريات · P2: عروض التذكرة في مخزن المشتريات بمعرّفاتها، ونسخة القراءة على التذكرة | `procurement-p1.test.ts` «a Sales request and a Marketing ticket appear once…» · `procurement-p2.test.ts` «adoption…», «Marketing’s own…» | ✅ |
| MKT §10.2 | يتم تحويل عروض الأسعار إلى قسم المالية للمراجعة والاعتماد. | P1: «تحويل إلى المالية» من الوارد بانتقال التسويق نفسه، والعرض الموصى به إلزامي عند وجود أكثر من عرض · P2: يُرسل العرض الموصى به من مخزن العروض الواحد | `procurement-p1.test.ts` «a Sales request and a Marketing ticket appear once…» · `procurement-p2.test.ts` «Marketing’s own…» | ✅ |
| MKT §10.2 | عند الموافقة المالية، يصل إشعار إلى قسم المشتريات للبدء في التنفيذ. | P2: قرار المالية في التذكرة يخبر المشتريات (منطق التسويق)، وفي طلبات الأقسام `procurement.request.finance_decided` للمشتري والقسم | `procurement-p2.test.ts` «no Procurement user approves…», «Marketing’s own…» | ✅ |
| MKT §10.2 | يتم تحديث حالة الطلب إلى «قيد المعالجة». | P3: إصدار الأمر «قيد التنفيذ»، و«قيد التوريد» أو أول استلام «قيد المعالجة» (`marketing/prcPort.ts` `supply`) | `procurement-p3.test.ts` «Marketing: …» | ✅ |
| MKT §10.2 | عند الانتهاء، يتم تحديث الحالة إلى «تم التسليم لقسم التسويق». | P3: الاستلام الكامل «تم التسليم»، والتسويق يؤكد الاستلام على تذكرته كما اليوم | `procurement-p3.test.ts` «Marketing: …» | ✅ |
| MKT §10.2 | صلاحيات قسم التسويق: متابعة الطلب والاطلاع على حالته وملاحظاته وتأكيد استلام المواد، دون صلاحية تعديل عروض الأسعار أو اعتمادها مالياً. | P2: العروض في مخزن المشتريات ولا مسار للتسويق لكتابتها؛ نسخة القراءة على التذكرة بنفس المعرّف؛ والأقسام تقرأ المقارنة دون تعديل | `procurement-p2.test.ts` «Marketing’s own…», «a recommendation is needed…» | ✅ |
| OPS §2.1 | المشتريات: إشعارات استلام الحاويات والمعدات من الموردين. | P3: أمر فيه بنود حاويات يخبر مكتب التشغيل، والاستلام من مكتب التشغيل يخبر المشتري والمالية والقسم | `procurement-p3.test.ts` «container lines arrive through the Operations desk…» | 🟡 P3 الحاويات · المعدات غير الحاويات ⏸ لا سجل لها بعد (plan §8) |
| OPS §4 | المشتريات: استلام الحاويات والمعدات من الموردين وتحديث المخزون. | P3: «استلام من مورد» في التشغيل يختار بند الحاويات من أمر الشراء: الحاويات وحركاتها (`purchaseOrder`) ومحضر المشتريات في معاملة واحدة، والعدد فوق المتبقي يلغي الجميع (Q18)؛ بلا أمر يبقى كما في O3 | `procurement-p3.test.ts` «container lines arrive through the Operations desk…» | 🟡 P3 الحاويات · المعدات غير الحاويات ⏸ لا سجل لها بعد (plan §8) |
| FIN §3 | المرفقات: الفاتورة، عرض السعر، أمر الشراء، محضر الاستلام أو أي مستند مؤيد | P4: فاتورة المورد مرفق الطلب، وأمر الشراء ومحاضر الاستلام تُقرأ من الأمر (`purchaseFactsFor`) فلا تُنسخ؛ مستنداتها بين ملفات المالية | `procurement-p4.test.ts` «the hand-over form…» | ✅ |
| FIN §11 | المشتريات: طلبات الشراء المعتمدة، عروض الأسعار، فواتير الموردين، محاضر الاستلام | P2: طلب الشراء في وارد المالية «طلب شراء» (اعتماد فقط) ومعه التوصية وكل العروض وملفاتها · P3: المالية تقرأ كل أمر شراء ومحاضره، وتُخبر بكل استلام وإرجاع | `procurement-p2.test.ts` «a recommendation is needed…» · `procurement-p3.test.ts` «supply states…», «a return…» · `procurement-p4.test.ts` «the hand-over form…» · `procurement-p4.test.ts` «a draft is removed only before it is sent…» | ✅ P2–P4 (P4: فواتير الموردين من الأمر أو مربوطة به) |
| FIN §11 | قاعدة أساسية: أي طلب مالي ينتقل بين الأقسام بنفس رقم الطلب والمرفقات وسجل الموافقات، ولا يُنشأ له سجل جديد عند انتقاله إلى المالية. | P2: ملف المالية مرآة لطلب الشراء نفسه برقمه ومرفقاته وسجله، وقرار المالية يُكتب على الطلب نفسه | `procurement-p2.test.ts` «a recommendation is needed…», «no Procurement user approves…» · `procurement-p4.test.ts` «the hand-over form…» · `procurement-p4.test.ts` «a draft is removed only before it is sent…» | ✅ P2 · P4 (فاتورة المورد طلب المالية نفسه برقمه؛ فاتورة القسم تُربط ولا تُنسخ) |

## Plan decisions built in P4 with no spec bullet of their own

| Q | Decision (DECISIONS §31) | Implementation | Test | Status |
|---|---|---|---|---|
| Q13 | المطابقة: الفاتورة تطابق قيمة المقبول من الأمر، وإلا فسبب من المشتريات؛ الدفع بلا استلام مقبول يُرفض إلا «دفعة مقدمة للمورد» بسبب تسجله المالية، تظهر على الأمر وفي صفحة المالية وتُطابَق لاحقاً | P4: `procurement/match.ts` (المطابقة الحية: «مطابق»، «مطابق للمستلم — أمر الشراء مفتوح» بلا سبب، «غير مطابق» بسبب — جولة المالك 2026-12-06)، `procurement.matchToleranceHalalas` فارغ «مؤقت حتى اعتماد المالك»؛ باب الدفع في `finance/payments.service.ts` (`advanceReason`، العلامة `supplier_advance`)، «تغطية الدفعة المقدمة» في صفحة المالية وعلى الأمر | `procurement-p4.test.ts` «the match…» · «10 of 20 accepted and invoiced exactly 10…» · ««غير مطابق» with a required reason stays…» · `procurement-p4.test.ts` «a payment before anything was accepted…» | ✅ |
| Q14 | فاتورة المورد طلب FIN §3 «فاتورة مورد» من أمر الشراء، باسم القسم المستفيد؛ يُعدّها موظف المشتريات ويرسلها مديرها، والمالية تطلب الاستكمال من المشتريات | P4: `finance/purchase.service.ts` (`raisePurchaseInvoice`، `sendPurchaseInvoice`، `answerPurchaseCompletion`)؛ لا تظهر في قائمة القسم المالية ويتابعها القسم على الأمر | `procurement-p4.test.ts` «the hand-over form…» · `procurement-p4.test.ts` «Finance asks for completion…» | ✅ |
| Q15 | فاتورة رفعها القسم للمورد نفسه تُربط بالأمر ولا يُعاد إنشاؤها | P4: `linkPurchaseInvoice` — مرسلة، «فاتورة مورد»، المورد نفسه، غير مرفوضة ولا ملغاة، مرة واحدة؛ لا يُنسخ مبلغ | `procurement-p4.test.ts` «a draft is removed only before it is sent…» | ✅ |
| Q16 | تقييم المورد اختياري بعد اكتمال الاستلام على معايير المشتريات؛ حقائق محسوبة بلا درجة كلية ولا ترتيب ولا إيقاف تلقائي؛ «توصية بإيقاف التعامل» تصل مدير المالية | P4: `evaluations.service.ts` · `PrcSupplierEvaluation` (لا تعديل ولا حذف) · `procurement.evaluationCriteria`؛ صفحة المورد تعرض الحقائق والتقييمات | `procurement-p4.test.ts` «the Procurement manager rates…» | ✅ |
| Q24 | فاتورة مورد بلا أمر شراء فوق مبلغ يحدده المالك تُعلَّم للمالية | P4: `procurement.orderRequiredAboveHalalas` فارغ «مؤقت حتى اعتماد المالك» — لا يُعلَّم شيء؛ مع القيمة العلامة «بدون أمر شراء» في وارد المالية | `procurement-p4.test.ts` «`procurement.orderRequiredAboveHalalas`…» | ✅ |

## Plan decisions built in P5 with no spec bullet of their own

| Q | Decision (DECISIONS §31) | Implementation | Test | Status |
|---|---|---|---|---|
| Q21 | الأهداف الستة كما في الخطة §7.10؛ المستهدفات فارغة «مؤقت» | P5: `PRC_KPIS` في السجل الموحد (`registerKpiDefinitions`، الوحدة `procurement`)؛ `kpiActuals` يحسب الشهر عند القراءة ولا يُخزَّن؛ المستهدف الشهري نسخ لا تُعدَّل (`PrcTarget`) بسبب عند كل تغيير، يحدده مدير المشتريات وحده؛ لا مستهدف في البيانات التجريبية | `procurement-p5.test.ts` «registered in the core registry…», «targets: monthly…» | ✅ |
| Q22 | التقارير السبعة في الخطة §7.11 | P5: `reports.ts` — سبعة موارد في منشئ التصدير بصلاحية `procurement.reports` لمدير المشتريات والإدارة التنفيذية، بالفترة والقسم والمصدر والمورد؛ كل تصدير في سجل التدقيق | `procurement-p5.test.ts` «the Procurement manager and the executive export…» | ✅ |
| plan §7.8 | «متأخر» يشمل الأمر الذي تجاوز «تاريخ التوريد المتوقع» | P5: `cases.service.ts` `lateOrderKeys` في فلتر «متأخر» وبطاقات الوارد، بالسبب «تجاوز موعد التوريد المتوقع» | `procurement-p5.test.ts` «the inbox «متأخر» includes…» | ✅ |

## The owner's walk 2026-12-06

| Point | What the owner asked | Implementation | Test | Status |
|---|---|---|---|---|
| 1 | فاتورة تساوي قيمة المقبول على أمر مستلم جزئياً: «مطابق للمستلم — أمر الشراء مفتوح» بلا سبب؛ «غير مطابق» بسبب إلزامي إذا تجاوزت الفواتير قيمة المقبول أو اختلفت الأسعار عن الأمر أو فُوترت كميات مرتجعة؛ والعبارة نفسها في صفحة المالية | P4: `procurement/match.ts` `matchOf` (الفواتير القائمة بمحاضرها ونسبة ضريبتها؛ الحالات `matched` / `matched_open` / `unmatched` / `none` — `PRC_MATCH_AR`)؛ `invoices.service.ts` لا يطلب سبباً إلا لـ«غير مطابق»؛ `finance/requests.port.ts` «المطابقة» بالعبارة نفسها، و`purchaseRef.matchStateAtSend` عند الإرسال؛ الشارة الزرقاء في `InvoicesPages.tsx`؛ فاتورة القفازات في البيانات التجريبية بلا سبب | `procurement-p4.test.ts` «10 of 20 accepted and invoiced exactly 10…» · ««غير مطابق» with a required reason stays…» · `seed.test.ts` | ✅ P4 |
| 2 | قول سبب الرفض: أول رسالة حقل هي الرسالة العليا في كل كتابة على المشتريات | P1: `procurement/errors.ts` `refuse` (أول رسالة عربية مع «(البند n)»)؛ P3: الاستلام والإرجاع والتعديل وبنود السجل؛ P1–P5: حدود الحقول المكتوبة بالعربية (المبالغ، نسب الضريبة، مدد التوريد، أطوال النصوص، الوحدات، قواعد العروض، السقوف، أيام التنبيه، الهوامش، المعايير، المستهدفات) | `procurement-walk.test.ts` (حارس المصدر: لا قائمة برسالة عامة؛ عناوين الإرسال والإعدادات والعروض والاستلام والإرجاع والتعديل) · `procurement-p4.test.ts` (نسبة الضريبة) · `procurement-p5.test.ts` «targets…» | ✅ P1–P5 |
| 3 | «ر.س» على كل بطاقة مبلغ | P5: `pages/procurement/_ui.tsx` `Sar` (`common.currency`) على بطاقة «إجمالي قيمة طلبات الشراء» وأرقام «الفواتير والمطابقة»؛ «ر.س» في تلميح الفواتير والدفعات المقدمة وتلميح التعديل | `apps/web/src/test/procurement-amounts.test.ts` | ✅ P5 |

## The price list 2026-12-20 [DECISIONS §51]

| Point | What the owner asked | Implementation | Test | Status |
|---|---|---|---|---|
| 1 | المشتريات بس تعدّل الأسعار؛ وموظف المشتريات له نفس الحقول بصلاحيات أقل | `prices.roles.ts`: صلاحيات `procurement.prices` و`procurement.deliveryPrices`؛ الإيقاف وحفظ الملف والتصدير والنسبة للمدير | `prices.test.ts` · `qa-authz-order.test.ts` | ✅ |
| 2 | سعر التكلفة للمشتريات والمالية والإدارة التنفيذية فقط | قاعدة حقل على `costHalalas` (`SENSITIVE_FIELDS_BY_RESOURCE`)؛ التكلفة والنسبة لا تخرجان في أي رد من القائمة لغيرهم؛ والتكلفة لا تُكتب في سجل التدقيق، والاطلاع عليها يُسجَّل فيه بلا الرقم؛ وتغيير النسبة يظهر في سجل التدقيق مثل أي إعداد | `prices.test.ts` · `procurement-prices.test.ts` | ✅ |
| 3 | الأسعار قيود لا تُعدّل بتاريخ سريان واسم من عدّلها، بالهللات؛ والضريبة والإجمالي يحسبهما النظام | `prices.model.ts` · `prices.service.ts` · `containerFigures` / `serviceFigures` | `prices.test.ts` | ✅ |
| 4 | صفحة بثلاثة تبويبات وسجل تغييرات | `PricesPage.tsx` · `PricesDialogs.tsx` | `procurement-prices.test.ts` | ✅ |
| 5 | استيراد Excel أو CSV بشكل الملف مع معاينة الفروقات قبل الحفظ | `prices.xlsx.ts` · `prices.file.ts` · `prices.import.ts` · `PricesImport.tsx` | `prices.test.ts` | ✅ |
| 6 | التشغيل يقرأ التوصيل والرافعات ويرسل ملاحظة مراجعة تصل إشعاراً | `procurement.priceReviews` · `procurement.prices.review_noted` | `prices.test.ts` · `procurement-prices.test.ts` | ✅ |
| 7 | رقم المنتج غير فريد، ولكل صنف رقم داخلي؛ وصنف بلا سعر لا يُباع | `internalNumber` (`C-` / `D-` / `R-`)؛ «بلا سعر» | `prices.test.ts` · `sales-container-pricing.test.ts` | ✅ |
| 8 | بيع الحاويات بأقل سعر بيع، والتوصيل بالمسار، والرافعة بالمدينة؛ المبيعات ترفع السعر ولا تنزل عن الحد؛ ومستند العميل بالسعر النهائي فقط | `procurement/prices.sales.ts` `sellablePrices`؛ `sales/quotes.service.ts` `computeLines` والفحص عند الاعتماد والإرسال؛ `ContainerSaleQuoteDialog.tsx` | `apps/api/src/modules/sales/sales-container-pricing.test.ts` · `apps/web/src/test/sales-container-pricing.test.ts` | ✅ الشريحة الثانية |
