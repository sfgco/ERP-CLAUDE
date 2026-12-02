# FIN coverage — every bullet of `docs/SPECS.md` `# FIN — المالية` → where it lives → the test that proves it

Rule: nothing is dropped silently. A row that is not built yet names its slice, its phase or what it waits for. Spec text is verbatim; the words before « — » are the spec's own sub-heading for that list, and a table row is written «الخانة: التوضيح». Slices of phase 1 (`docs/FINANCE_PLAN.md` §9): F1 the department request, statements and the supplier side of the party master · F2 review, approval and the takeover of the thin Finance stages · F3 expenses, payments and dues · F4 archive, dashboard, reports and feeds. Phase 2 (revenue, collection, issuing customer invoices) and phase 3 (ZATCA) follow FIN §16. Questions Q1–Q23 are in `docs/FINANCE_PLAN.md` §10.

Status legend: ✅ built · 🟡 built in part, the row says what is missing · 🔜 planned slice or phase · ⏸ waits for an owner answer or another module.

**Skeleton written 2026-12-02 before any code: all 228 rows are 🔜.** The Implementation column names where the plan puts the row; it and the Test column are filled by the slice that builds the row, and the slice named in the Status column changes with the owner's answers. Several rows are already served in part by what exists today — the phase-0 invoice register, the thin Finance stages of Sales, Marketing, HR and Sustainability, the party master (plan §2); they stay 🔜 until Finance takes them over and tests them.

## §1 الهدف من القسم

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §1 | إنشاء نظام مالي موحد يتيح لقسم المالية إدارة الإيرادات والمصروفات والفواتير والمدفوعات والمستحقات، واستقبال المطالبات المالية من جميع الأقسام، ومراجعتها واعتمادها وأرشفتها إلكترونياً. | `modules/finance` + `pages/finance`: requests (F1), review and approval (F2), expenses and payments (F3), archive, dashboard, reports (F4); revenue and issuing in phase 2, ZATCA in phase 3 | — | 🔜 F1–F4 |
| §1 | ويهدف القسم إلى — تنظيم استقبال الفواتير والمطالبات المالية من مدراء الأقسام. | `finRequests` «طلب مالي جديد», statements (plan §3.1, §3.4) | — | 🔜 F1 |
| §1 | ويهدف القسم إلى — متابعة المصروفات والإيرادات والمبالغ المستحقة. | expense register and dues (plan §3.3); revenue from the phase-0 register, managed in phase 2 | — | 🔜 F3 — revenue phase 2 |
| §1 | ويهدف القسم إلى — إصدار الفواتير للعملاء وتصديرها. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §1 | ويهدف القسم إلى — تنظيم المستندات المالية حسب القسم والأسبوع والشهر. | statements by period (plan §3.4); archive by department / year / month / week (plan §7.6) | — | 🔜 F1, F4 |
| §1 | ويهدف القسم إلى — متابعة الاعتمادات والمدفوعات والتحصيل. | authority matrix and approvals (plan §7.3); payments ledger (plan §3.3); collection in the phase-0 register | — | 🔜 F2, F3 — collection phase 2 |
| §1 | ويهدف القسم إلى — تجهيز النظام للربط مستقبلاً مع هيئة الزكاة والضريبة والجمارك. | ZATCA fields stored on invoices since phase 0; integration per the official guides | — | 🔜 phase 3 |

## §2 الصفحة الرئيسية – لوحة التحكم المالية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §2 | تظهر لمدير المالية ملخصاً لحظياً عن الوضع المالي للجمعية. | `/finance` dashboard cards, each opening its list (plan §7.7) | — | 🔜 F4 |
| §2 | الفواتير الواردة: جميع الفواتير المستلمة من الأقسام والموردين | `/finance` dashboard cards, each opening its list (plan §7.7) | — | 🔜 F4 |
| §2 | بانتظار المراجعة: الفواتير التي لم يراجعها قسم المالية | `/finance` dashboard cards, each opening its list (plan §7.7) | — | 🔜 F4 |
| §2 | الفواتير الناقصة: الفواتير التي تحتاج إلى استكمال مستندات أو بيانات | `/finance` dashboard cards, each opening its list (plan §7.7) | — | 🔜 F4 |
| §2 | الفواتير المعتمدة: الفواتير التي اجتازت المراجعة والاعتماد | `/finance` dashboard cards, each opening its list (plan §7.7) | — | 🔜 F4 |
| §2 | بانتظار السداد: الفواتير المعتمدة التي لم يتم دفعها | `/finance` dashboard cards, each opening its list (plan §7.7) | — | 🔜 F4 |
| §2 | الفواتير المدفوعة: الفواتير التي تم تسجيل سدادها | `/finance` dashboard cards, each opening its list (plan §7.7) | — | 🔜 F4 |
| §2 | إجمالي الإيرادات: إجمالي المبالغ المسجلة من المبيعات والخدمات | card read from the phase-0 invoice register and marked as such (plan §7.7) | — | 🔜 F4 — managed in phase 2 |
| §2 | إجمالي المصروفات: المصروفات المسجلة حسب الفترة والقسم | `/finance` dashboard cards, each opening its list (plan §7.7) | — | 🔜 F4 |
| §2 | المستحقات: المبالغ المستحقة على العملاء أو للموردين | للموردين from the dues of `finCases`; على العملاء from the phase-0 register (plan §7.7) | — | 🔜 F4 |
| §2 | التقارير: تقارير أسبوعية وشهرية وسنوية قابلة للتصدير | `/finance` dashboard cards, each opening its list (plan §7.7) | — | 🔜 F4 |

## §3 استقبال الفواتير والمطالبات من الأقسام

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §3 | تُنشأ واجهة موحدة لجميع الأقسام لرفع الفواتير والمطالبات المالية إلى قسم المالية. | `finRequests` and the form «طلب مالي جديد» (plan §3.1) | — | 🔜 F1 |
| §3 | آلية العمل — 1. يدخل مدير القسم إلى النظام. | `/financial-requests/new` — the department manager or delegate (plan §4.1, Q5) | — | 🔜 F1 |
| §3 | آلية العمل — 2. يختار «طلب مالي جديد». | `/financial-requests/new` — the department manager or delegate (plan §4.1, Q5) | — | 🔜 F1 |
| §3 | آلية العمل — 3. يحدد نوع الطلب ويدخل البيانات الأساسية. | `/financial-requests/new` — the department manager or delegate (plan §4.1, Q5) | — | 🔜 F1 |
| §3 | آلية العمل — 4. يرفق الفاتورة والمستندات المؤيدة. | `/financial-requests/new` — the department manager or delegate (plan §4.1, Q5) | — | 🔜 F1 |
| §3 | آلية العمل — 5. يرسل الطلب إلى قسم المالية. | `/financial-requests/new` — the department manager or delegate (plan §4.1, Q5) | — | 🔜 F1 |
| §3 | آلية العمل — 6. يستقبل قسم المالية إشعاراً بالطلب. | notification `finance.request.received` (plan §7.5) | — | 🔜 F1 |
| §3 | آلية العمل — 7. يراجع الموظف المالي البيانات والمرفقات. | `/finance/review/:sourceType/:id` — review, «يحتاج استكمال», send to approval (plan §4.1) | — | 🔜 F2 |
| §3 | آلية العمل — 8. يعاد الطلب للقسم عند وجود نقص، أو يحول للاعتماد. | `/finance/review/:sourceType/:id` — review, «يحتاج استكمال», send to approval (plan §4.1) | — | 🔜 F2 |
| §3 | آلية العمل — 9. بعد الاعتماد يسجل ضمن المصروفات أو المستحقات. | the approved case is the expense / due — no second record (plan §3.2, Q15) | — | 🔜 F2, F3 |
| §3 | آلية العمل — 10. عند السداد يسجل تاريخ الدفع ورقم العملية ويرفق إثبات التحويل. | payments ledger `finPayments`: date, reference, proof (plan §3.3, Q8) | — | 🔜 F3 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — رقم الطلب: رقم تلقائي يصدره النظام | `FRQ-YYYY-#####` from the existing counter (Q22) | — | 🔜 F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — القسم: القسم الذي رفع الطلب | `finRequests` and the form «طلب مالي جديد» (plan §3.1) | — | 🔜 F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — مقدم الطلب: اسم الموظف أو مدير القسم | `finRequests` and the form «طلب مالي جديد» (plan §3.1) | — | 🔜 F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — نوع الطلب: فاتورة مورد، مصروف تشغيلي، عهدة، تعويض، اشتراك، أخرى | list `finance.requestTypes` (Q7) | — | 🔜 F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — اسم المورد: الجهة التي أصدرت الفاتورة | a party with the supplier role, or a proposed supplier Finance links (Q9) | — | 🔜 F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — رقم الفاتورة: الرقم الموجود في الفاتورة | `finRequests` and the form «طلب مالي جديد» (plan §3.1) | — | 🔜 F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — تاريخ الفاتورة: تاريخ إصدار الفاتورة | `finRequests` and the form «طلب مالي جديد» (plan §3.1) | — | 🔜 F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — تاريخ الاستحقاق: آخر موعد مطلوب للسداد | `finRequests` and the form «طلب مالي جديد» (plan §3.1) | — | 🔜 F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — وصف المصروف: سبب الفاتورة أو الخدمة أو المشتريات | `finRequests` and the form «طلب مالي جديد» (plan §3.1) | — | 🔜 F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — المبلغ قبل الضريبة: قيمة الفاتورة قبل الضريبة | `finRequests.claimed` «حسب الفاتورة»; Finance's verified figures on the case (plan §7.1, Q6) | — | 🔜 F1 — verified in F2 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — نسبة الضريبة: حسب الفاتورة والتصنيف الضريبي | `finRequests.claimed` «حسب الفاتورة»; Finance's verified figures on the case (plan §7.1, Q6) | — | 🔜 F1 — verified in F2 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — قيمة الضريبة: مبلغ الضريبة | `finRequests.claimed` «حسب الفاتورة»; Finance's verified figures on the case (plan §7.1, Q6) | — | 🔜 F1 — verified in F2 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — الإجمالي: المبلغ النهائي المطلوب | `finRequests.claimed` «حسب الفاتورة»; Finance's verified figures on the case (plan §7.1, Q6) | — | 🔜 F1 — verified in F2 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — المشروع أو العقد: المشروع المرتبط بالمصروف إن وجد | `projectRef` — a link to a record of another module by number (Q7) | — | 🔜 F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — مركز التكلفة: القسم أو المشروع الذي يتحمل المصروف إن وجد | `finCostCentres`; the department may suggest, Finance decides (Q7) | — | 🔜 F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — المرفقات: الفاتورة، عرض السعر، أمر الشراء، محضر الاستلام أو أي مستند مؤيد | attachments by kind through `core/files`, preview before download | — | 🔜 F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — الأولوية: عادي، عاجل، عاجل جداً | `finRequests` and the form «طلب مالي جديد» (plan §3.1) | — | 🔜 F1 |
| §3 | الحقول المطلوبة في نموذج الطلب المالي — ملاحظات: أي توضيحات إضافية | `finRequests` and the form «طلب مالي جديد» (plan §3.1) | — | 🔜 F1 |
| §3 | **ملاحظة:** لا يُطلب من مدير القسم إدخال بيانات محاسبية تفصيلية؛ يكفي تحديد طبيعة الطلب ورفع المستندات والبيانات الأساسية، ويكمل قسم المالية التصنيف المحاسبي. | the department types the basic data only; Finance classifies on its case (`finCases.lines`, plan §3.2, Q6, Q7) | — | 🔜 F1, F2 |

## §4 تنظيم استقبال الفواتير أسبوعياً وشهرياً

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §4 | أ. رفع فاتورة منفردة — يستخدم عند وجود فاتورة أو مصروف جديد، بحيث يتم رفع كل فاتورة بشكل مستقل. | one request per invoice (plan §3.1) | — | 🔜 F1 |
| §4 | ب. إرسال كشف فواتير مجمع — يستخدم لرفع مجموعة فواتير خلال الأسبوع أو الشهر. | `finStatements` and `/financial-requests/statements` (plan §3.4, Q11) | — | 🔜 F1 |
| §4 | ب. إرسال كشف فواتير مجمع — فترة التقرير: أسبوعي أو شهري | `finStatements` and `/financial-requests/statements` (plan §3.4, Q11) | — | 🔜 F1 |
| §4 | ب. إرسال كشف فواتير مجمع — من تاريخ: بداية الفترة | `finStatements` and `/financial-requests/statements` (plan §3.4, Q11) | — | 🔜 F1 |
| §4 | ب. إرسال كشف فواتير مجمع — إلى تاريخ: نهاية الفترة | `finStatements` and `/financial-requests/statements` (plan §3.4, Q11) | — | 🔜 F1 |
| §4 | ب. إرسال كشف فواتير مجمع — القسم: القسم صاحب المصروفات | `finStatements` and `/financial-requests/statements` (plan §3.4, Q11) | — | 🔜 F1 |
| §4 | ب. إرسال كشف فواتير مجمع — مسؤول الرفع: مدير القسم أو الموظف المفوض | `finStatements` and `/financial-requests/statements` (plan §3.4, Q11) | — | 🔜 F1 |
| §4 | ب. إرسال كشف فواتير مجمع — عدد الفواتير: يحسب تلقائياً | computed from the statement's requests, never typed (plan §3.4) | — | 🔜 F1 |
| §4 | ب. إرسال كشف فواتير مجمع — إجمالي المبالغ: يحسب تلقائياً من الفواتير | computed from the statement's requests, never typed (plan §3.4) | — | 🔜 F1 |
| §4 | ب. إرسال كشف فواتير مجمع — ملف الكشف: Excel أو PDF عند الحاجة | `finStatements` and `/financial-requests/statements` (plan §3.4, Q11) | — | 🔜 F1 |
| §4 | ب. إرسال كشف فواتير مجمع — حالة الإرسال: مسودة، مرسل، تحت المراجعة، مكتمل | `finStatements.state` verbatim; «تحت المراجعة» / «مكتمل» set from the Finance side in F2 (Q11) | — | 🔜 F1, F2 |
| §4 | آلية المتابعة — يرفع مدير القسم الفواتير أولاً بأول، ويمكنه إرسال كشف أسبوعي أو شهري مجمع. | `finStatements` and `/financial-requests/statements` (plan §3.4, Q11) | — | 🔜 F1 |
| §4 | آلية المتابعة — يمنع النظام تكرار رقم الفاتورة للمورد نفسه عند اكتشاف التطابق. | unique partial index supplier + normalised invoice number → 409 (plan §7.2, Q10) | — | 🔜 F1 |
| §4 | آلية المتابعة — تظهر للمالية قائمة بالفواتير حسب القسم والفترة. | `/finance/inbox` and `/finance/statements` by department and period | — | 🔜 F2 |
| §4 | آلية المتابعة — يستطيع مدير المالية معرفة الأقسام التي رفعت فواتيرها والأقسام التي لم ترسل كشفها. | `/finance/statements` — who sent and who did not, per period (Q11) | — | 🔜 F2 |
| §4 | آلية المتابعة — يمكن تحديد موعد إغلاق شهري لاستقبال مستندات الفترة وفق السياسة المالية المعتمدة. | setting `finance.monthlyCutoffDay`, empty until the owner's value; flag «بعد موعد الإغلاق» (Q12) | — | 🔜 F2 — value from the owner |

## §5 دورة مراجعة الفواتير والاعتماد

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §5 | مسودة: لم يتم إرسال الطلب | workflow `fin_request` (plan §4.1); core drafts | — | 🔜 F1 |
| §5 | مرسل للمالية: وصل الطلب إلى قسم المالية | workflow `fin_request` (plan §4.1); core drafts | — | 🔜 F1 |
| §5 | تحت المراجعة: موظف المالية يراجع البيانات | workflow `fin_request`; the same FIN §5 labels for every thin stage through the shared table (plan §4.1, §4.3) | — | 🔜 F2 |
| §5 | يحتاج استكمال: توجد بيانات أو مستندات ناقصة | workflow `fin_request`; the same FIN §5 labels for every thin stage through the shared table (plan §4.1, §4.3) | — | 🔜 F2 |
| §5 | بانتظار الاعتماد: تمت المراجعة وينتظر موافقة صاحب الصلاحية | workflow `fin_request`; the same FIN §5 labels for every thin stage through the shared table (plan §4.1, §4.3) | — | 🔜 F2 |
| §5 | معتمد: تمت الموافقة على الطلب | workflow `fin_request`; the same FIN §5 labels for every thin stage through the shared table (plan §4.1, §4.3) | — | 🔜 F2 |
| §5 | مرفوض: تم رفض الطلب مع ذكر السبب | workflow `fin_request`; the same FIN §5 labels for every thin stage through the shared table (plan §4.1, §4.3) | — | 🔜 F2 |
| §5 | بانتظار السداد: معتمد ولم يتم دفعه | workflow `fin_request`; payment state from the ledger; closing locks the files (plan §4.1, §7.6) | — | 🔜 F3 |
| §5 | مدفوع: تم تسجيل عملية السداد | workflow `fin_request`; payment state from the ledger; closing locks the files (plan §4.1, §7.6) | — | 🔜 F3 |
| §5 | مغلق: اكتملت المعاملة وأُرشفت | workflow `fin_request`; payment state from the ledger; closing locks the files (plan §4.1, §7.6) | — | 🔜 F3 |
| §5 | يجب أن يسجل النظام اسم من قام بكل إجراء وتاريخه وملاحظاته، مع الاحتفاظ بسجل التعديلات. | core stage log + `finCaseEvents` + audit; figures corrected by new rows, never edited | — | 🔜 F1–F3 |

## §6 إدارة المصروفات والمدفوعات

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6 | أ. سجل المصروفات — رقم المصروف: رقم تلقائي | the expense carries its request's number (Q15) | — | 🔜 F3 |
| §6 | أ. سجل المصروفات — تاريخ المصروف: تاريخ تسجيل العملية | the expense register — a view over approved `finCases` and their payments (plan §3.3) | — | 🔜 F3 |
| §6 | أ. سجل المصروفات — نوع المصروف: تشغيلي، إداري، تسويقي، صيانة، رواتب، أخرى | list `finance.expenseTypes`, set by Finance on the case lines (Q7) | — | 🔜 F3 — classified in F2 |
| §6 | أ. سجل المصروفات — القسم: القسم المستفيد | the expense register — a view over approved `finCases` and their payments (plan §3.3) | — | 🔜 F3 |
| §6 | أ. سجل المصروفات — المورد: الجهة المستفيدة من المبلغ | the expense register — a view over approved `finCases` and their payments (plan §3.3) | — | 🔜 F3 |
| §6 | أ. سجل المصروفات — المشروع: المشروع المرتبط بالمصروف إن وجد | the expense register — a view over approved `finCases` and their payments (plan §3.3) | — | 🔜 F3 |
| §6 | أ. سجل المصروفات — المبلغ: قيمة المصروف | the expense register — a view over approved `finCases` and their payments (plan §3.3) | — | 🔜 F3 |
| §6 | أ. سجل المصروفات — طريقة الدفع: تحويل بنكي، بطاقة، نقدي، أخرى | the platform's `PAYMENT_METHODS` on each payment (Q8) | — | 🔜 F3 |
| §6 | أ. سجل المصروفات — حالة الدفع: غير مدفوع، مدفوع جزئياً، مدفوع | the expense register — a view over approved `finCases` and their payments (plan §3.3) | — | 🔜 F3 |
| §6 | أ. سجل المصروفات — إثبات الدفع: إرفاق إيصال التحويل أو سند الصرف | the expense register — a view over approved `finCases` and their payments (plan §3.3) | — | 🔜 F3 |
| §6 | ب. متابعة المدفوعات — تسجيل المبلغ المطلوب والمبلغ المدفوع والمتبقي. | `finPayments` append-only; paid and remaining as read copies on the case (plan §3.3) | — | 🔜 F3 |
| §6 | ب. متابعة المدفوعات — تحديد تاريخ السداد الفعلي. | `finPayments` append-only; paid and remaining as read copies on the case (plan §3.3) | — | 🔜 F3 |
| §6 | ب. متابعة المدفوعات — إرفاق إثبات التحويل. | `finPayments` append-only; paid and remaining as read copies on the case (plan §3.3) | — | 🔜 F3 |
| §6 | ب. متابعة المدفوعات — إظهار الفواتير المتأخرة عن موعد السداد. | `/finance/payables` overdue list; daily alert job (plan §7.4) | — | 🔜 F3 |
| §6 | ب. متابعة المدفوعات — إمكانية البحث باسم المورد أو رقم الفاتورة أو القسم. | search on `/finance/expenses`, `/finance/payables`, `/finance/payments` | — | 🔜 F3 |
| §6 | ب. متابعة المدفوعات — ربط كل عملية دفع بالفاتورة الأصلية حتى لا تتكرر المصروفات. | `finPayments.caseId`; conditional insert on the remaining amount → no double payment (plan §3.3) | — | 🔜 F3 |

## §7 إدارة الإيرادات والفواتير الصادرة

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §7 | تكون هذه الصفحة مسؤولة عن متابعة الأموال المستحقة للجمعية من العملاء والعقود والخدمات. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — رقم العملية: رقم تلقائي | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — العميل: اسم العميل أو الجهة | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — رقم العميل: الرقم التعريفي في النظام | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — العقد أو المشروع: العقد المرتبط بالإيراد | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — الخدمة: بيع مواد، عقد نظافة، فرز، إتلاف، تأجير حاويات، أو غيرها | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — تاريخ الفاتورة: تاريخ إصدارها | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — المبلغ قبل الضريبة: قيمة الخدمة قبل الضريبة | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — الضريبة: قيمة ضريبة القيمة المضافة وفق المعاملة | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — الإجمالي: إجمالي الفاتورة | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — تاريخ الاستحقاق: الموعد المتوقع للتحصيل | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — المبلغ المحصل: ما تم استلامه فعلياً | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — المتبقي: المبلغ غير المحصل | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | أ. بيانات الإيرادات — حالة التحصيل: مستحق، محصل جزئياً، محصل بالكامل، متأخر | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | يكون إصدار الفاتورة من داخل النظام، ويفضل ربطه بالمبيعات والعقود حتى لا يعيد الموظف إدخال البيانات. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — شعار الجمعية وبياناتها الرسمية. | issuing from inside the system (plan §12 reference layout) | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — الاسم القانوني والرقم الضريبي والعنوان الوطني وفق البيانات المعتمدة. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — رقم الفاتورة وتاريخ الإصدار. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — بيانات العميل ورقمه الضريبي إذا كان مسجلاً. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — وصف الخدمة أو المنتج. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — الكمية وسعر الوحدة. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — المبلغ قبل الضريبة. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — قيمة الضريبة ونسبتها. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — الإجمالي شامل الضريبة. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — بيانات السداد والاستحقاق. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | البيانات التي تظهر في الفاتورة — رمز QR والبيانات التقنية المطلوبة حسب نوع الفاتورة ومتطلبات الفوترة الإلكترونية. | issuing from inside the system (plan §12 reference layout) | — | 🔜 phase 2 — QR phase 3 |
| §7 | خيارات التصدير والإرسال — PDF لإرسال الفاتورة للعميل. | issuing from inside the system (plan §12 reference layout) | — | 🔜 phase 2 |
| §7 | خيارات التصدير والإرسال — طباعة الفاتورة. | issuing from inside the system (plan §12 reference layout) | — | 🔜 phase 2 |
| §7 | خيارات التصدير والإرسال — Excel لتصدير سجل الفواتير. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §7 | خيارات التصدير والإرسال — إرسال الفاتورة إلى البريد الإلكتروني للعميل. | issuing from inside the system (plan §12 reference layout) | — | 🔜 phase 2 |
| §7 | خيارات التصدير والإرسال — إصدار إشعار دائن أو مدين عند الحاجة وفق الصلاحيات والمتطلبات النظامية. | issuing from inside the system (plan §12 reference layout) | — | 🔜 phase 2 |
| §7 | خيارات التصدير والإرسال — الاحتفاظ بنسخة إلكترونية من الفاتورة وسجل إصدارها. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |

## §8 إدارة الموردين والعملاء والبيانات المالية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §8 | يحتوي النظام على سجل موحد للجهات التي تتعامل معها الجمعية. | `core/parties` — the field exists since Sales S1; Finance's write side and `/finance/parties` (plan §3.5) | — | 🔜 F1 |
| §8 | اسم الجهة: الاسم الرسمي | `core/parties` — the field exists since Sales S1; Finance's write side and `/finance/parties` (plan §3.5) | — | 🔜 F1 |
| §8 | نوع الجهة: عميل أو مورد أو كليهما | `core/parties` — the field exists since Sales S1; Finance's write side and `/finance/parties` (plan §3.5) | — | 🔜 F1 |
| §8 | الرقم الموحد أو السجل التجاري: حسب نوع الجهة | `core/parties` — the field exists since Sales S1; Finance's write side and `/finance/parties` (plan §3.5) | — | 🔜 F1 |
| §8 | الرقم الضريبي: رقم التسجيل في ضريبة القيمة المضافة إن وجد | `core/parties` — the field exists since Sales S1; Finance's write side and `/finance/parties` (plan §3.5) | — | 🔜 F1 |
| §8 | العنوان: العنوان الوطني أو عنوان المنشأة | `core/parties` — the field exists since Sales S1; Finance's write side and `/finance/parties` (plan §3.5) | — | 🔜 F1 |
| §8 | البريد الإلكتروني: البريد المالي أو الرسمي | `core/parties` — the field exists since Sales S1; Finance's write side and `/finance/parties` (plan §3.5) | — | 🔜 F1 |
| §8 | رقم التواصل: رقم مسؤول الجهة | `core/parties` — the field exists since Sales S1; Finance's write side and `/finance/parties` (plan §3.5) | — | 🔜 F1 |
| §8 | بيانات الحساب البنكي: عند الحاجة للصرف أو التحصيل | `Party.bank` encrypted, Finance only, a change needs a second Finance user (plan §3.5, Q9) | — | 🔜 F1 |
| §8 | المستندات: السجل التجاري، شهادة الضريبة، الآيبان وغيرها | `core/documents` with owner type `party`, expiry alerts (plan §3.5) | — | 🔜 F1 |
| §8 | حالة الجهة: نشطة أو غير نشطة | `core/parties` — the field exists since Sales S1; Finance's write side and `/finance/parties` (plan §3.5) | — | 🔜 F1 |
| §8 | تُربط بيانات الجهة بالفواتير والعقود والمدفوعات، مع منع تكرار إنشاء المورد أو العميل إذا كان مسجلاً مسبقاً. | requests and payments name the party; unique official numbers already block a duplicate (`core/parties`); proposed suppliers linked by Finance (Q9) | — | 🔜 F1 |

## §9 التقارير المالية والتصدير

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §9 | تكون التقارير قابلة للفلترة حسب التاريخ والقسم والمشروع والمورد والعميل، مع إمكانية تصديرها إلى Excel وPDF. | export resource `finance.report.*` on the core export builder: filters, preview, Excel, printable HTML (plan §7.7) | — | 🔜 F4 |
| §9 | تقرير الإيرادات: معرفة الإيرادات حسب الفترة والخدمة | Sales already reports them from the phase-0 register (`sales.report.*`); Finance's own report | — | 🔜 phase 2 |
| §9 | تقرير المصروفات: متابعة المصروفات حسب القسم والتصنيف | export resource `finance.report.*` on the core export builder: filters, preview, Excel, printable HTML (plan §7.7) | — | 🔜 F4 |
| §9 | تقرير الفواتير الواردة: جميع فواتير الموردين والأقسام | export resource `finance.report.*` on the core export builder: filters, preview, Excel, printable HTML (plan §7.7) | — | 🔜 F4 |
| §9 | تقرير الفواتير الصادرة: جميع الفواتير التي أصدرتها الجمعية | Sales already reports them from the phase-0 register (`sales.report.*`); Finance's own report | — | 🔜 phase 2 |
| §9 | تقرير المدفوعات: ما تم دفعه والمتبقي | export resource `finance.report.*` on the core export builder: filters, preview, Excel, printable HTML (plan §7.7) | — | 🔜 F4 |
| §9 | تقرير التحصيل: المبالغ المحصلة والمتأخرة | Sales already reports them from the phase-0 register (`sales.report.*`); Finance's own report | — | 🔜 phase 2 |
| §9 | تقرير ضريبة القيمة المضافة: ملخص المبالغ الخاضعة للضريبة والضريبة حسب التصنيف | input side from the case lines by tax category (Q6); output side from the register | — | 🔜 F4 — output side phase 2 |
| §9 | تقرير الموردين: إجمالي التعاملات والمبالغ المستحقة لكل مورد | export resource `finance.report.*` on the core export builder: filters, preview, Excel, printable HTML (plan §7.7) | — | 🔜 F4 |
| §9 | تقرير الأقسام: مصروفات كل قسم خلال الفترة | export resource `finance.report.*` on the core export builder: filters, preview, Excel, printable HTML (plan §7.7) | — | 🔜 F4 |
| §9 | تقرير المشاريع: الإيرادات والمصروفات لكل مشروع | expenses per linked record (`projectRef`); revenue per project | — | 🔜 F4 — revenue side phase 2 |
| §9 | التقرير الشهري: ملخص مالي شامل للشهر | expense side from the register, with the revenue lines of the phase-0 register (plan §7.7) | — | 🔜 F4 |
| §9 | التقرير السنوي: ملخص مالي شامل للسنة | expense side from the register, with the revenue lines of the phase-0 register (plan §7.7) | — | 🔜 F4 |

## §10 الإعداد للربط مع هيئة الزكاة والضريبة والجمارك

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §10 | يجب أن يُبنى النظام بحيث يدعم متطلبات الفوترة الإلكترونية من البداية، ويكون قابلاً للربط مستقبلاً مع منصة «فاتورة» التابعة للهيئة. | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — الاسم القانوني للمنشأة: مطابق للبيانات الرسمية | the seller snapshot on each invoice from one settings record (plan §12) | — | 🔜 phase 2 — sent in phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — الرقم الضريبي: تعريف المنشأة ضريبياً | the seller snapshot on each invoice from one settings record (plan §12) | — | 🔜 phase 2 — sent in phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — العنوان الوطني: بيانات المنشأة في الفواتير | the seller snapshot on each invoice from one settings record (plan §12) | — | 🔜 phase 2 — sent in phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — نوع الفاتورة: ضريبية أو ضريبية مبسطة بحسب العملية | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — بيانات العميل: الاسم والرقم الضريبي عند انطباق المتطلبات | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — تفاصيل المنتجات والخدمات: الوصف والكمية وسعر الوحدة | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — التصنيف الضريبي: نسبة الضريبة أو المعاملة المناسبة لكل بند | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — تاريخ ووقت الإصدار: توثيق وقت إصدار الفاتورة | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — رقم الفاتورة المتسلسل: تتبع الفواتير ومنع التكرار | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — المعرّف الفريد UUID: معرف تقني للفواتير | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — رمز QR: وفق متطلبات نوع الفاتورة ومرحلة التكامل | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — ملف XML: الصيغة المنظمة المطلوبة للفوترة الإلكترونية | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — حالة الربط: بانتظار الإرسال، تم الإرسال، مقبول، مرفوض | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | البيانات التي ينبغي تجهيزها في النظام — رد الهيئة: حفظ نتيجة الإرسال ورسالة الخطأ عند وجودها | the field is stored on `Invoice` since phase 0 (golden rule 8); filled and sent by the integration | — | 🔜 phase 3 |
| §10 | آلية الربط المستقبلية — 1. يصدر النظام الفاتورة من بيانات العملية. | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |
| §10 | آلية الربط المستقبلية — 2. يتحقق من اكتمال الحقول وصحة البيانات. | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |
| §10 | آلية الربط المستقبلية — 3. ينشئ بيانات الفاتورة بالصيغة الفنية المطلوبة. | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |
| §10 | آلية الربط المستقبلية — 4. يرسلها إلى منصة فاتورة عبر واجهات الربط API بعد استكمال متطلبات التسجيل والتهيئة. | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |
| §10 | آلية الربط المستقبلية — 5. يستقبل نتيجة المعالجة ويحفظها. | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |
| §10 | آلية الربط المستقبلية — 6. يعرض حالة الفاتورة في النظام، ويتيح معالجة الأخطاء وفق ضوابط الهيئة. | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |
| §10 | آلية الربط المستقبلية — 7. يحتفظ بنسخة الفاتورة وبياناتها وسجل الإرسال. | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |
| §10 | **ملاحظة:** تختلف متطلبات الإرسال بين الفاتورة الضريبية وفاتورة الضريبة المبسطة، كما يحدد تطبيق مرحلة الربط وفق موجات الهيئة ومدى انطباق المتطلبات على الجمعية. يجب الرجوع إلى الأدلة الفنية الرسمية عند التنفيذ. | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |
| §10 | المراجع الرسمية — https://www.zatca.gov.sa/en/E-Invoicing/Pages/default.aspx | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |
| §10 | المراجع الرسمية — https://www.zatca.gov.sa/en/E-Invoicing/SystemsDevelopers/Pages/Simplified-technical-guide.aspx | the Fatoora adapter per the official ZATCA guides; route and wave undecided (CLAUDE.md «Open decisions») | — | 🔜 phase 3 |

## §11 الربط مع بقية أقسام ERP

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §11 | المبيعات: أوامر البيع، العقود، الفواتير الصادرة، التحصيل | Sales Finance stage through `modules/sales/financePort.ts`; invoices and collection in the phase-0 register | — | 🔜 F2 — orders, contracts, invoices, collection phase 2 |
| §11 | المشتريات: طلبات الشراء المعتمدة، عروض الأسعار، فواتير الموردين، محاضر الاستلام | Marketing's `PRQ` tickets and the Sales purchase stage through ports; supplier invoices as FIN §3 requests until the Procurement module (Q20) | — | 🔜 F2 — Procurement's own records wait for its module |
| §11 | الموارد البشرية: مسيرات الرواتب، البدلات، السلف، المستحقات، ومطالبات الموظفين | payroll, settlement and advance decisions through `modules/hr/financePort.ts`; their payments in the ledger; employee claims as «تعويض» requests | — | 🔜 F2, F3 |
| §11 | التشغيل: مصروفات التشغيل، الصيانة، الوقود، والمشتريات التشغيلية | requests raised by the department manager through «طلب مالي جديد» | — | 🔜 F1 |
| §11 | التسويق: ميزانيات الحملات، فواتير الإعلانات، المؤثرين، ومصاريف المشاريع | Marketing expenses `FRQ` through `modules/marketing/financePort.ts`; spent figures back through `share.ts` | — | 🔜 F2, F3 |
| §11 | التنمية والشراكات: مصروفات المبادرات، المنح، التبرعات والإيرادات المرتبطة بها حسب طبيعتها | requests raised by the department manager; initiative revenue stays on today's thin stage | — | 🔜 F1 — revenue phase 2 |
| §11 | التقنية: اشتراكات الأنظمة، الأجهزة، الصيانة، وعقود الموردين | requests raised by the department manager through «طلب مالي جديد» | — | 🔜 F1 |
| §11 | **قاعدة أساسية:** أي طلب مالي ينتقل بين الأقسام بنفس رقم الطلب والمرفقات وسجل الموافقات، ولا يُنشأ له سجل جديد عند انتقاله إلى المالية. | `finCases` has no number and no state of its own; ports into the source modules (plan §3.2, §4.2, Q2) | — | 🔜 F2 |

## §12 الصلاحيات والمسؤوليات

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §12 | مدير القسم: رفع الفواتير والمطالبات ومتابعة طلبات قسمه | `finance.requests` department scope (plan §5) | — | 🔜 F1 |
| §12 | الموظف المفوض: رفع المستندات والرد على طلبات الاستكمال | `finDelegates` named by the department manager (Q5) | — | 🔜 F1 |
| §12 | موظف المالية: مراجعة الفواتير وتسجيل المصروفات والإيرادات | review, approval and reading rights per the matrix (plan §5, Q3) | — | 🔜 F2 |
| §12 | مدير المالية: اعتماد العمليات ضمن حدود صلاحياته ومراجعة التقارير | review, approval and reading rights per the matrix (plan §5, Q3) | — | 🔜 F2 |
| §12 | الإدارة التنفيذية: الاطلاع والاعتماد حسب الصلاحيات المعتمدة | review, approval and reading rights per the matrix (plan §5, Q3) | — | 🔜 F2 |
| §12 | مسؤول النظام: إدارة الإعدادات والمستخدمين والربط التقني دون صلاحية اعتماد مالي تلقائية | no Finance grant and no approval — already so in `core/rbac/defaults.ts`; technical settings only | — | 🔜 F1 |
| §12 | يجب فصل صلاحية إنشاء الطلب عن مراجعته واعتماده وصرفه، وتحديد حدود الاعتماد وفق مصفوفة الصلاحيات المالية المعتمدة. | segregation rules and `finance.authorityMatrix` in `modules/finance/authority.ts` (plan §5, §7.3, Q3, Q4) | — | 🔜 F2 — limits from the owner |

## §13 متطلبات إضافية مهمة

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §13 | إشعارات تلقائية عند وصول فاتورة جديدة أو طلب استكمال. | `finance.request.received`, `finance.request.needs_completion` (plan §7.5) | — | 🔜 F1, F2 |
| §13 | تنبيه قبل موعد استحقاق الفواتير وبعد تجاوز موعد السداد. | daily job; offsets `finance.dueAlertDaysBefore` empty until the owner's value (plan §7.4, Q17) | — | 🔜 F3 — values from the owner |
| §13 | بحث برقم الفاتورة أو المورد أو العميل أو القسم. | search on the inbox, the register, the ledger and the archive | — | 🔜 F2–F4 |
| §13 | رفع عدة مرفقات لكل طلب، مثل PDF وExcel والصور. | `core/files` — several attachments per request, in-app preview | — | 🔜 F1 |
| §13 | معاينة المستند داخل النظام قبل تنزيله. | `core/files` — several attachments per request, in-app preview | — | 🔜 F1 |
| §13 | منع تكرار الفواتير قدر الإمكان من خلال التحقق من المورد ورقم الفاتورة والقيمة. | block on supplier + invoice number, warning on supplier + amount (plan §7.2, Q10) | — | 🔜 F1 |
| §13 | سجل تدقيق يحفظ كل تعديل أو اعتماد أو رفض. | core audit on every write; stage log; `finCaseEvents` | — | 🔜 F1–F3 |
| §13 | صلاحيات تمنع الموظفين غير المخولين من الاطلاع على الرواتب والحسابات البنكية. | existing field rules for pay and bank data; party bank data Finance only; sensitive views audited (plan §5) | — | 🔜 F1 |
| §13 | نسخ احتياطي وأرشفة إلكترونية للمستندات. | `/finance/archive` (plan §7.6); backups with the deployment (DECISIONS §1) | — | 🔜 F4 — backups wait for the deployment decisions |
| §13 | دعم اللغة العربية واتجاه الكتابة من اليمين إلى اليسار، وإمكانية الاستخدام من الجوال والكمبيوتر. | Arabic locale, RTL, every screen checked at 375 px; the owner walks the screens | — | 🔜 F1–F4 |

## §14 المخرجات المطلوبة من قسم التقنية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §14 | 1. لوحة تحكم مالية. | `/finance` (plan §6, §7.7) | — | 🔜 F2, F4 |
| §14 | 2. نموذج رفع طلب مالي من الأقسام. | `/financial-requests`, `/financial-requests/new`, statements (plan §6) | — | 🔜 F1 |
| §14 | 3. صفحة استقبال ومراجعة الفواتير. | `/finance/inbox`, `/finance/review/:sourceType/:id`, `/finance/approvals` (plan §6) | — | 🔜 F2 |
| §14 | 4. سجل موحد للموردين والعملاء. | `/finance/parties` — supplier side; the customer side is the CRM's | — | 🔜 F1 |
| §14 | 5. إدارة المصروفات والمدفوعات. | `/finance/expenses`, `/finance/payables`, `/finance/payments` (plan §6) | — | 🔜 F3 |
| §14 | 6. إدارة الإيرادات والتحصيل. | the phase-0 invoice register already stores it (`modules/finance/invoices*`, DECISIONS §20); Finance's own screens in phase 2 | — | 🔜 phase 2 |
| §14 | 7. إصدار وتصدير الفواتير. | issuing from inside the system (plan §12) | — | 🔜 phase 2 |
| §14 | 8. التقارير المالية الأسبوعية والشهرية والسنوية. | `/finance/reports` — expense side (plan §7.7) | — | 🔜 F4 — revenue side phase 2 |
| §14 | 9. أرشيف إلكتروني للمستندات. | `/finance/archive` (plan §7.6) | — | 🔜 F4 |
| §14 | 10. نظام إشعارات وموافقات. | notification types (plan §7.5); approvals page; authority matrix | — | 🔜 F1–F3 |
| §14 | 11. تجهيز تقني للفوترة الإلكترونية والربط مع هيئة الزكاة والضريبة والجمارك. | ZATCA fields stored on invoices since phase 0 | — | 🔜 phase 3 |

## §15 رحلة الفاتورة داخل النظام

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §15 | 1. **مدير القسم:** يرفع الفاتورة ويحدد القسم والمورد والمبلغ وسبب الصرف. | «طلب مالي جديد» (plan §3.1) | — | 🔜 F1 |
| §15 | 2. **النظام:** يعطيها رقماً تلقائياً ويرسل إشعاراً للمالية. | `FRQ` number and `finance.request.received` | — | 🔜 F1 |
| §15 | 3. **موظف المالية:** يراجع المستندات والقيم والضريبة والتصنيف المالي. | review: documents, Finance figures, VAT checks, classification (plan §7.1) | — | 🔜 F2 |
| §15 | 4. **صاحب الصلاحية:** يعتمد أو يرفض أو يعيد الطلب للاستكمال. | approve / reject / «يحتاج استكمال» per the authority matrix (plan §7.3) | — | 🔜 F2 |
| §15 | 5. **المالية:** تسجل الفاتورة وتتابع السداد وترفق إثبات الدفع. | the register, dues and the payments ledger with proof (plan §3.3) | — | 🔜 F3 |
| §15 | 6. **الإغلاق والتقارير:** تحفظ الفاتورة وتظهر في تقرير القسم والتقرير المالي للفترة. | closing, the archive, the department and period reports | — | 🔜 F3, F4 |

## §16 التوصية في مراحل التنفيذ

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §16 | المرحلة الأولى — نموذج رفع الطلب المالي من الأقسام. | slice F1 | — | 🔜 F1 |
| §16 | المرحلة الأولى — صفحة مراجعة واعتماد الفواتير. | slice F2 | — | 🔜 F2 |
| §16 | المرحلة الأولى — سجل المصروفات والمدفوعات. | slice F3 | — | 🔜 F3 |
| §16 | المرحلة الأولى — أرشفة المستندات. | slice F4 | — | 🔜 F4 |
| §16 | المرحلة الأولى — التقارير الأساسية. | slice F4 | — | 🔜 F4 |
| §16 | المرحلة الثانية — إدارة الإيرادات والتحصيل. | Finance phase 2 (plan §1, §12) | — | 🔜 phase 2 |
| §16 | المرحلة الثانية — إصدار الفواتير للعملاء. | Finance phase 2 (plan §1, §12) | — | 🔜 phase 2 |
| §16 | المرحلة الثانية — ربط الفواتير بالمبيعات والعقود والمشتريات. | Finance phase 2 (plan §1, §12) | — | 🔜 phase 2 |
| §16 | المرحلة الثانية — التقارير المالية المتقدمة. | Finance phase 2 (plan §1, §12) | — | 🔜 phase 2 |
| §16 | المرحلة الثالثة — تجهيز التكامل الفني مع هيئة الزكاة والضريبة والجمارك. | Finance phase 3 (plan §1) | — | 🔜 phase 3 |
| §16 | المرحلة الثالثة — تطبيق الفوترة الإلكترونية حسب المتطلبات المنطبقة. | Finance phase 3 (plan §1) | — | 🔜 phase 3 |
| §16 | المرحلة الثالثة — أتمتة التحقق من الفواتير ومتابعة حالات الإرسال والقبول والرفض. | Finance phase 3 (plan §1) | — | 🔜 phase 3 |
| §16 | **التوصية النهائية:** ابدؤوا بثلاث واجهات أساسية: رفع الطلب المالي من الأقسام، مراجعة المالية، والتقارير المالية. ثم أضيفوا إصدار الفواتير والربط الضريبي بعد ضبط البيانات والصلاحيات. بهذه الطريقة يكون النظام سهلاً على مدراء الأقسام ولا يتحول إلى عبء إدخال بيانات على المالية. | the three screens first: the department request (F1), Finance review (F2), reports (F4); issuing and ZATCA afterwards | — | 🔜 F1–F4 |
