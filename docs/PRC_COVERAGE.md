# PRC coverage — every bullet of `docs/SPECS.md` `# PRC — المشتريات` → where it lives → the test that proves it

Rule: nothing is dropped silently. A row that is not built yet names its slice or what it waits for. Spec text is verbatim. Slices (`docs/PRC_PLAN.md` §9 — the spec has no phases of its own): P1 roles, the purchase request, one inbox (the takeover) · P2 suppliers, RFQs, quotes, comparison, recommendation, hand-over to Finance · P3 purchase orders, supply follow-up, receipts and returns · P4 supplier invoices to Finance, the match, supplier evaluation · P5 dashboard, KPIs, reports. Questions Q1–Q24 are in `docs/PRC_PLAN.md` §10.

Status legend: ✅ built · 🟡 built in part, the row says what is missing · 🔜 planned slice · ⏸ waits for an owner answer or another module.

**Skeleton written 2026-12-03 before any code; P1 rows filled on `procurement-p1` (2026-12-03).** The Implementation and Test columns are filled by the slice that builds the row; the slice named in the Status column is the plan's proposal and changes with the owner's answers. Several rows are already served in part by the thin Procurement stages of Sales and Marketing and by Operations' supplier receipt (plan §2); they stay 🔜 until this module takes them over and tests them.

## §1 الهدف من القسم

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §1 | تنظيم طلبات الشراء الواردة من أقسام الجمعية، ومتابعة عروض الأسعار والموردين وعمليات التوريد والاستلام، وربط الإجراءات مع الإدارة المالية حتى إتمام عملية الشراء. | P1: طلب الشراء والوارد الواحد (`modules/procurement/requests.service.ts` · `model.ts` `PrcRequest` · `pages/procurement/RequestsPages.tsx`; `cases.service.ts`) | `procurement-p1.test.ts` | 🟡 P1 (الطلبات واستقبالها) · P2–P5 الباقي |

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
| §3 البيانات | اسم المورد. | | | 🔜 P2 |
| §3 البيانات | بيانات التواصل. | | | 🔜 P2 |
| §3 البيانات | المنتج أو الخدمة. | | | 🔜 P2 |
| §3 البيانات | عرض السعر. | | | 🔜 P2 |
| §3 البيانات | قيمة العرض. | | | 🔜 P2 |
| §3 البيانات | مدة التوريد. | | | 🔜 P2 |
| §3 البيانات | صلاحية العرض. | | | 🔜 P2 |
| §3 البيانات | المرفقات. | | | 🔜 P2 |
| §3 المهام | طلب عروض أسعار من الموردين. | | | 🔜 P2 |
| §3 المهام | مقارنة العروض. | | | 🔜 P2 |
| §3 المهام | تحديد العرض الأنسب. | | | 🔜 P2 |
| §3 المهام | رفع التوصية للاعتماد حسب الصلاحيات. | | | 🔜 P2 |

## §4 رفع الطلبات إلى المالية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §4 | بعد اختيار المورد وعرض السعر، يتم تحويل الطلب إلى الإدارة المالية للمراجعة والاعتماد. | | | 🔜 P2 |
| §4 البيانات | رقم طلب الشراء. | | | 🔜 P2 |
| §4 البيانات | اسم المورد. | | | 🔜 P2 |
| §4 البيانات | قيمة الشراء. | | | 🔜 P2 |
| §4 البيانات | عرض السعر المعتمد. | | | 🔜 P2 |
| §4 البيانات | القسم المستفيد. | | | 🔜 P2 |
| §4 البيانات | مركز التكلفة إن وجد. | | | 🔜 P2 |
| §4 البيانات | المرفقات. | | | 🔜 P2 |
| §4 البيانات | ملاحظات المشتريات. | | | 🔜 P2 |
| §4 حالات الطلب | بانتظار اعتماد المالية | | | 🔜 P2 |
| §4 حالات الطلب | معتمد | | | 🔜 P2 |
| §4 حالات الطلب | مرفوض مع توضيح السبب | | | 🔜 P2 |
| §4 حالات الطلب | يحتاج استكمال بيانات | | | 🔜 P2 |

## §5 متابعة التوريد والاستلام

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §5 | بعد اعتماد الطلب، يتابع قسم المشتريات تنفيذ عملية التوريد والتأكد من استلام الأصناف أو الخدمات المطلوبة. | | | 🔜 P3 |
| §5 البيانات | رقم طلب الشراء. | | | 🔜 P3 |
| §5 البيانات | اسم المورد. | | | 🔜 P3 |
| §5 البيانات | تاريخ التوريد المتوقع. | | | 🔜 P3 |
| §5 البيانات | تاريخ الاستلام الفعلي. | | | 🔜 P3 |
| §5 البيانات | الكمية المطلوبة. | | | 🔜 P3 |
| §5 البيانات | الكمية المستلمة. | | | 🔜 P3 |
| §5 البيانات | حالة الاستلام. | | | 🔜 P3 |
| §5 البيانات | محضر الاستلام أو فاتورة المورد. | | | 🔜 P3 |
| §5 البيانات | ملاحظات أو نواقص. | | | 🔜 P3 |
| §5 حالات التوريد | بانتظار التوريد | | | 🔜 P3 |
| §5 حالات التوريد | قيد التوريد | | | 🔜 P3 |
| §5 حالات التوريد | تم الاستلام | | | 🔜 P3 |
| §5 حالات التوريد | استلام جزئي | | | 🔜 P3 |
| §5 حالات التوريد | متأخر | | | 🔜 P3 |
| §5 حالات التوريد | ملغي | | | 🔜 P3 |

## §6 رفع الفواتير والمستندات للمالية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6 | بعد الاستلام، يقوم قسم المشتريات برفع المستندات للمالية لاستكمال إجراءات الفاتورة والصرف. | | | 🔜 P4 |
| §6 البيانات | رقم طلب الشراء. | | | 🔜 P4 |
| §6 البيانات | اسم المورد. | | | 🔜 P4 |
| §6 البيانات | رقم الفاتورة. | | | 🔜 P4 |
| §6 البيانات | قيمة الفاتورة. | | | 🔜 P4 |
| §6 البيانات | تاريخ الفاتورة. | | | 🔜 P4 |
| §6 البيانات | فاتورة المورد. | | | 🔜 P4 |
| §6 البيانات | محضر الاستلام. | | | 🔜 P4 |
| §6 البيانات | ملاحظات المشتريات. | | | 🔜 P4 |
| §6 حالة المعاملة | جديدة | | | 🔜 P4 |
| §6 حالة المعاملة | بانتظار المراجعة | | | 🔜 P4 |
| §6 حالة المعاملة | معتمدة | | | 🔜 P4 |
| §6 حالة المعاملة | مرفوضة | | | 🔜 P4 |
| §6 حالة المعاملة | تم الصرف | | | 🔜 P4 |

## §7 لوحة التحكم (Dashboard)

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §7 | إجمالي طلبات الشراء. | | | 🔜 P5 |
| §7 | الطلبات الجديدة والمعلقة. | | | 🔜 P5 |
| §7 | الطلبات بانتظار اعتماد المالية. | | | 🔜 P5 |
| §7 | الطلبات المعتمدة والمرفوضة. | | | 🔜 P5 |
| §7 | الطلبات التي لم يتم توريدها. | | | 🔜 P5 |
| §7 | عمليات الاستلام المكتملة والجزئية. | | | 🔜 P5 |
| §7 | إجمالي قيمة طلبات الشراء. | | | 🔜 P5 |
| §7 | الفواتير المرفوعة للمالية. | | | 🔜 P5 |

## §8 مؤشرات الأداء (KPIs)

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §8 | متوسط مدة معالجة طلب الشراء. | | | 🔜 P5 |
| §8 | نسبة الطلبات المنفذة في الوقت المحدد. | | | 🔜 P5 |
| §8 | نسبة التوريد في الموعد المتفق عليه. | | | 🔜 P5 |
| §8 | عدد الطلبات المتأخرة. | | | 🔜 P5 |
| §8 | نسبة الطلبات المستلمة بالكامل. | | | 🔜 P5 |
| §8 | متوسط مدة اعتماد الطلبات لدى المالية. | | | 🔜 P5 |

## §9 الصلاحيات والربط بين الأقسام

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §9 | الأقسام: إنشاء طلب شراء ومتابعة حالته. | مدير القسم ينشئ ويرسل ويسحب؛ المفوض يعدّ المسودة ويرد على الاستكمال؛ القسم يرى طلباته فقط (`/purchase-requests`) | `procurement-p1.test.ts` «a department sees only its own requests…», «the department manager withdraws…» | ✅ P1 |
| §9 | المشتريات: استلام الطلبات وطلب عروض الأسعار ومتابعة الموردين والتوريد والاستلام. | P1: «موظف المشتريات» و«مدير المشتريات» بالانتماء للقسم (Q4)؛ استلام وطلب استكمال ورفض (المدير) وإسناد؛ من رفع الطلب أو أرسله لا يتولى خطوة عليه | `procurement-p1.test.ts` «every transition allowed and forbidden…», «whoever raised or sent a request…», «assignment…» | 🟡 P1 (استلام الطلبات) · P2 (عروض الأسعار والموردين) · P3 (التوريد والاستلام) |
| §9 | المالية: مراجعة واعتماد طلبات الشراء ومتابعة الفواتير والصرف. | | | 🔜 P2 (المراجعة والاعتماد) · P4 (الفواتير والصرف) |
| §9 | الإدارة التنفيذية: الاطلاع والاعتماد حسب الصلاحيات المعتمدة. | P1: الإدارة التنفيذية تقرأ الوارد وكل ملف ولا إجراء لها فيه | `procurement-p1.test.ts` «the inbox is Procurement's and the executive's…» | 🟡 P1 (الاطلاع على الوارد) · P2 (الاعتماد بمصفوفة الصلاحيات المالية) · P5 (اللوحة والتقارير) |

## §10 المخرجات المطلوبة من قسم التقنية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §10.1 | صفحة استقبال طلبات الشراء. | `/procurement/requests` و`/procurement/requests/:type/:id` (`pages/procurement/InboxPages.tsx`): المصادر الثلاثة برقمها وحالتها، الفلاتر (المصدر، المرحلة، القسم، الأولوية، الموظف، المفتوحة، المتأخرة، غير المسندة، المسندة إليّ)، ملف المشتريات (الموظف والملاحظات) وإجراءات المشتريات في سير عمل المصدر | `procurement-p1.test.ts` «a Sales request and a Marketing ticket appear once…», «assignment…» | ✅ P1 |
| §10.2 | صفحة عروض الأسعار والموردين. | | | 🔜 P2 |
| §10.3 | صفحة تحويل الطلبات للمالية. | | | 🔜 P2 |
| §10.4 | صفحة متابعة التوريد والاستلام. | | | 🔜 P3 |
| §10.5 | صفحة رفع الفواتير والمستندات للمالية. | | | 🔜 P4 |
| §10.6 | لوحة تحكم وتقارير مختصرة. | | | 🔜 P5 |

## Bullets of other chapters that name Procurement

These rows belong to other departments' coverage files too; they are repeated here so the takeover (plan §2) is tracked in one place. The existing thin stages already serve several of them; the status is this module's part.

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| EP §9.1 | المشتريات. (القسم الموجه إليه الطلب) | «المشتريات» في «رفع تذكرة» يفتح «طلب شراء جديد» (`TICKET_FORM_TARGETS`، Q3)؛ التذكرة إليها تُرفض وتدل على النموذج | `procurement-p1.test.ts` «a ticket to «المشتريات» is refused…» | ✅ P1 |
| EP §9.1 | ملاحظة خاصة بالصلاحيات: طلبات المشتريات والمالية تكون متاحة من خلال صلاحيات مديري الأقسام فقط، ولا تظهر كخيارات متاحة لجميع الموظفين. | يرفع مدير القسم ومفوضه فقط (`prcReach.raise`)؛ الموظف لا يرى النموذج في «رفع تذكرة» ولا يُسمح له بالإنشاء | `procurement-p1.test.ts` «the department manager sends, the delegate only prepares, an employee raises nothing…», «a ticket to «المشتريات» is refused…» | ✅ P1 |
| SAL §6.1 المرحلة الثانية | استلام الطلب المحول من المبيعات. | منفذ `modules/sales/prcPort.ts`: طلب المبيعات يظهر في الوارد برقمه وحالته «لدى المشتريات»، دون رقم ثانٍ | `procurement-p1.test.ts` «a Sales request and a Marketing ticket appear once…» | ✅ P1 |
| SAL §6.1 المرحلة الثانية | مراجعة المتطلبات. | ملف المشتريات يعرض بيانات طلب المبيعات وأسطره وسجله، ومع الملاحظات والموظف المسند | `procurement-p1.test.ts` «a Sales request and a Marketing ticket appear once…» | ✅ P1 |
| SAL §6.1 المرحلة الثانية | الحصول على عروض أسعار الموردين عند الحاجة. | | | 🔜 P2 |
| SAL §6.1 المرحلة الثانية | تحديد المورد المناسب. | | | 🔜 P2 |
| SAL §6.1 المرحلة الثانية | إرفاق عرض المورد والمستندات. | | | 🔜 P2 |
| SAL §6.1 المرحلة الثانية | تحويل الطلب إلى المالية للمراجعة والاعتماد. | P1: «تحويل إلى المالية للاعتماد» من الوارد هو انتقال المبيعات نفسه عبر المنفذ (اسم المورد، ملفات العروض، الملاحظات) | `procurement-p1.test.ts` «a Sales request and a Marketing ticket appear once…» | 🟡 P1 (من الوارد) · P2 (المورد من السجل والعروض في المشتريات) |
| SAL §6.1 المرحلة الرابعة | تظهر للمشتريات حالات الطلب التالية: بدأ التنفيذ، قيد المعالجة، تم الرفض، تم الإلغاء، تم الإنجاز. | | | 🔜 P3 |
| SAL §6.1 المرحلة الرابعة | إدخال بيانات المورد. | | | 🔜 P3 |
| SAL §6.1 المرحلة الرابعة | إرفاق نموذج الاستلام. | | | 🔜 P3 |
| SAL §6.1 المرحلة الرابعة | تسجيل تاريخ التسليم. | | | 🔜 P3 |
| SAL §6.1 المرحلة الرابعة | إضافة الملاحظات. | | | 🔜 P3 |
| SAL §6.1 المرحلة الرابعة | رفع المستندات والصور. | | | 🔜 P3 |
| SAL §6.1 المرحلة الرابعة | تحديث حالة الطلب. | | | 🔜 P3 |
| MKT §10.2 | يقوم قسم المشتريات بمراجعة الطلب وتوفير عروض الأسعار. | منفذ `modules/marketing/prcPort.ts`: التذكرة في الوارد برقمها وحالتها، وعروضها تُقرأ في ملف المشتريات | `procurement-p1.test.ts` «a Sales request and a Marketing ticket appear once…» | 🟡 P1 (المراجعة) · P2 (عروض الأسعار في المشتريات) |
| MKT §10.2 | يتم تحويل عروض الأسعار إلى قسم المالية للمراجعة والاعتماد. | P1: «تحويل إلى المالية» من الوارد بانتقال التسويق نفسه، والعرض الموصى به إلزامي عند وجود أكثر من عرض | `procurement-p1.test.ts` «a Sales request and a Marketing ticket appear once…» | 🟡 P1 (من الوارد) · P2 (مخزن العروض الواحد) |
| MKT §10.2 | عند الموافقة المالية، يصل إشعار إلى قسم المشتريات للبدء في التنفيذ. | | | 🔜 P2 |
| MKT §10.2 | يتم تحديث حالة الطلب إلى «قيد المعالجة». | | | 🔜 P3 |
| MKT §10.2 | عند الانتهاء، يتم تحديث الحالة إلى «تم التسليم لقسم التسويق». | | | 🔜 P3 |
| MKT §10.2 | صلاحيات قسم التسويق: متابعة الطلب والاطلاع على حالته وملاحظاته وتأكيد استلام المواد، دون صلاحية تعديل عروض الأسعار أو اعتمادها مالياً. | | | 🔜 P2 |
| OPS §2.1 | المشتريات: إشعارات استلام الحاويات والمعدات من الموردين. | | | 🔜 P3 — المعدات غير الحاويات ⏸ لا سجل لها بعد (plan §8) |
| OPS §4 | المشتريات: استلام الحاويات والمعدات من الموردين وتحديث المخزون. | | | 🔜 P3 — المعدات غير الحاويات ⏸ لا سجل لها بعد (plan §8) |
| FIN §3 | المرفقات: الفاتورة، عرض السعر، أمر الشراء، محضر الاستلام أو أي مستند مؤيد | | | 🔜 P4 |
| FIN §11 | المشتريات: طلبات الشراء المعتمدة، عروض الأسعار، فواتير الموردين، محاضر الاستلام | | | 🔜 P2 (طلبات الشراء وعروض الأسعار) · P3 (محاضر الاستلام) · P4 (فواتير الموردين) |
| FIN §11 | قاعدة أساسية: أي طلب مالي ينتقل بين الأقسام بنفس رقم الطلب والمرفقات وسجل الموافقات، ولا يُنشأ له سجل جديد عند انتقاله إلى المالية. | | | 🔜 P2 · P4 |
