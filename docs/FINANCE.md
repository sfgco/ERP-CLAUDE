# Finance [FIN], phases 1 and 2 — demo walk

Slices (docs/FINANCE_PLAN.md §9, approved in DECISIONS §29): **F1** الطلب المالي من الأقسام، الكشوف المجمعة، المفوضون، سجل الجهات، إعدادات المالية · **F2** مراجعة المالية والاعتماد واستلام المراحل المؤقتة · **F3** المصروفات والمدفوعات والعهد · **F4** الأرشيف ولوحة التحكم والتقارير وملف التصدير. Built on the stacked branches `finance-f1` → `finance-f2` → `finance-f3` → `finance-f4`; walked and approved by the owner on 2026-12-02 and merged into `main` fast-forward (DECISIONS §29).

**Checked by the owner, not by automation:** the owner asked that his browser is not driven; the steps below were built on the API tests, an API walk with the sample logins, the web build and the source tests, and he walked them himself on 2026-12-02 (one fix followed — DECISIONS §29 «Finance F1–F4 — approved»).

## Run it
```bash
cd ../erp-1-finance
pnpm install && pnpm seed && pnpm dev      # API http://localhost:4300 · web http://localhost:5230 · DB eayni_finance
```
A database seeded before `finance-f1` has no Finance requests: `pnpm seed` again adds them (it never touches what is already there).

Sample logins (password `Sample12345!`, sample data only; **every supplier, commercial registration, VAT number, IBAN, invoice number and amount in the sample is invented**):

| Login | Who | Role | What to look at |
|---|---|---|---|
| `khalid@eayni.local` | مدير التشغيل | department manager | raises, sends and withdraws Operations' requests; names the delegate |
| `fahad@eayni.local` | مشرف موقع | «الموظف المفوض» of Operations (named in the seed) | prepares drafts and statements; has no «إرسال للمالية» |
| `hind@eayni.local` | مدير التسويق | department manager | Marketing's requests and its sent monthly statement |
| `abdulaziz@eayni.local` | مدير المالية | `finance_manager` (+ manager of the Finance department) | everything sent; **approves, rejects, returns** (F2); lists in «إعدادات المالية»; approves bank-data changes |
| `shahad@eayni.local` | محاسب | `finance_staff` | everything sent; **reviews, enters Finance's figures, asks for completion, sends for approval** (F2); adds suppliers; proposes bank-data changes |
| `abdullah@eayni.local` | الإدارة التنفيذية | `executive` | reads everything sent; **approves what the matrix gives her and every request of the Finance department itself** (F2); alone edits the authority matrix and the limits; sees no bank data, no payroll |
| `admin@eayni.local` | مسؤول النظام | `system_admin` | has no «المالية» group and cannot change a Finance setting |

**The Finance users (abdulaziz, shahad) must enrol two-factor authentication on their first login** (their roles require it — DECISIONS §2): after the password the page «التحقق الثنائي» shows a QR code and, under «أو أدخل المفتاح يدويًا», a key; scan the code with an authenticator app (or type the key into it) and enter the six digits it shows. From then on each login asks for the six digits. Enrol once per user; if the app is lost, admin resets it from «المستخدمون» → «إعادة تعيين المصادقة». `jawaher@eayni.local` is a member of the Finance department without a Finance role: no «المالية» group — the roles are granted, never implied by membership.

## Walk — F1 (about 15 minutes)

1. **Menu** — khalid → group «المالية»: «الطلبات المالية», «كشوف الفواتير المجمعة», «الموظفون المفوضون». abdulaziz sees the same group with «الموردون والعملاء», «إعدادات المالية» and the Finance pages that used to sit in other groups («الفواتير والتحصيل», «مصروفات التسويق الواردة», «إيرادات مبادرات التنمية المستدامة», «العمليات التشغيلية المنفذة», «مسيرات الرواتب (المالية)», «المخالصات النهائية»). An employee who is neither a manager nor a delegate has no «المالية» group. [FIN §12, §14]
2. **The list** — khalid → «الطلبات المالية» `/financial-requests`: Operations' requests only, each with its number `FRQ-…`, type, supplier or employee, total, due date and state — «مرسل للمالية», «مسودة», «ملغي». Search by request number, invoice number or supplier; filter by state, type and priority. [FIN §5, §13]
3. **«طلب مالي جديد»** — khalid → «طلب مالي جديد»: type (the six of the spec), priority, description; the supplier is picked from the register by name (two letters) or typed as «مورد غير مسجل»; invoice number and date, due date; «المبلغ قبل الضريبة», «نسبة الضريبة», «قيمة الضريبة» and «الإجمالي» in riyals (VAT and total follow the amount and the rate and can be corrected to match the invoice); «المشروع أو العقد» by the record's number; «مركز التكلفة»; attachments by kind. No accounting field is asked for. «حفظ كمسودة» gives the number at once. [FIN §3, §15]
4. **Send** — on the draft's page «إرسال للمالية». An incomplete draft names every missing field (supplier, invoice number, invoice date, the invoice file, due date, description, total). A complete one becomes «مرسل للمالية»; abdulaziz and shahad get «وصول طلب مالي جديد إلى المالية»; the page shows «سجل الإجراءات والتعديلات» (who created, edited, sent, and when). After sending the department cannot edit or delete. [FIN §3 steps 5–6, §5]
5. **The same invoice twice** — raise another request on «شركة الوقود التجريبية» with invoice number `tst 1001` (the seeded one is `TST-1001`): «إرسال» is refused — the number is already on `FRQ-…`, however it is typed. [FIN §4 «يمنع النظام تكرار رقم الفاتورة للمورد نفسه»]
6. **The same supplier and amount** — hind → the seeded `TST-4102` shows «طلبات بالمورد نفسه والمبلغ نفسه» with last month's request and «توضيح المرسل». Raising a third one with the same total opens «تحذير: المورد نفسه والمبلغ نفسه» and asks why it is not a duplicate; the reason is kept on the request. [FIN §13]
7. **Withdraw** — khalid → a request «مرسل للمالية» → «سحب الطلب» with a reason → «ملغي»; Finance is told; the invoice number is free to be raised again. The seeded `TST-2041` shows the result. [DECISIONS §29 Q23]
8. **«عهدة»** — khalid → the seeded custody request: the payee is an employee of the department («الموظف المستفيد»), there is no supplier and no invoice number. Creating one offers only Operations' own employees. [FIN §3 «نوع الطلب»; Q13]
9. **The delegate** — khalid → «الموظفون المفوضون»: fahad is named; add another employee of the department with an optional end date, or «إنهاء التفويض». fahad → «الطلبات المالية»: only what he prepared (the draft `TST-1002`); he can edit it but has no «إرسال للمالية» — the page says the manager sends. khalid opens the same draft, reviews it and sends it. [FIN §12 «الموظف المفوض»; Q5]
10. **A statement** — fahad → «كشوف الفواتير المجمعة»: the weekly draft for Operations with «عدد الفواتير» and «إجمالي المبالغ» computed from the invoices dated in the week (Sunday to Saturday), and the note that its draft is sent with it. khalid → the same statement → «إرسال الكشف للمالية»: the draft invoice goes with it, in one step; Finance is told once. hind's monthly statement is already «مرسل». An empty period is sent only by ticking «لا فواتير لهذه الفترة». [FIN §4 ب]
11. **Finance reads** — shahad (after two-factor) → «الطلبات المالية»: everything the departments sent, no drafts; filter by department; «مورد غير مسجل» marks the Marketing request on a supplier nobody registered. Opening a request shows its files («فتح») and log, and «ملف المراجعة» opens Finance's file on it (the F2 walk below). abdullah sees the same list. [FIN §5, §12]
12. **Suppliers** — shahad → «الموردون والعملاء» → «جهة جديدة»: name, type (عميل / مورد / شريك), commercial registration, unified number, VAT number, national address, email, phone. A registration or VAT number already on another party is refused and names it; the same name asks «جهة أخرى — أضفها». abdulaziz → «إيقاف الجهة» with a reason; a stopped supplier no longer appears in a department's search. [FIN §8]
13. **Bank data** — shahad → «مؤسسة الصيانة التجريبية»: «سجل تغييرات البيانات البنكية» shows her proposal «بانتظار الاعتماد» with a masked IBAN and no approve button (she proposed it). abdulaziz → the same party → «اعتماد» (or «رفض» with a reason); the party now shows the bank, the account name and the masked IBAN; «إظهار الآيبان كاملاً» writes an audit entry. abdullah and admin open the party and see no bank block at all. [FIN §8, §13; Q9]
14. **Documents** — shahad → a party → «إضافة مستند»: السجل التجاري / شهادة الضريبة / شهادة الآيبان / مستند آخر with an expiry date. abdullah sees «شهادة الآيبان» listed with «الملف للمالية فقط». [FIN §8 «المستندات»]
15. **Settings** — abdulaziz → «إعدادات المالية»: he edits «أنواع الطلبات المالية», «أنواع المصروفات» (the external account code is empty — Q1), «الفئات الضريبية» (four, «مؤقت حتى اعتماد المالك»), «حسابات السداد» (labels only — Q8), statement periods per department, the cut-off day, alert days, review target, duplicate window and retention years — **all empty until the owner gives them**. «مصفوفة الصلاحيات المالية», «الفصل بين المهام», the custody ceiling and deadline are read-only for him: abdullah alone edits them, and abdulaziz is told when he does. admin → «الإعدادات» in «الإدارة»: saving a Finance setting is refused. «مراكز التكلفة»: one per department («مزامنة مع الأقسام»), more added by the Finance manager. [FIN §12; Q3, Q7]
16. **From a ticket** — khalid → «رفع تذكرة»: the department list offers «المالية — نموذج «طلب مالي جديد»»; choosing it opens the form, not a ticket. [EP §9.1; DECISIONS §8]

## Walk — F2: review, approval and the takeover (about 20 minutes)

The seed leaves the F1 requests in these states: `TST-1001` (fuel) «بانتظار الاعتماد» · `TST-2040` (maintenance) «يحتاج استكمال» · `TST-4101` approved («بانتظار السداد» and half paid since F3) · `TST-4102` «تحت المراجعة» with Finance's figures · `TST-4200` «مرفوض» · the custody request and `TST-3300` (supplier not registered) «مرسل للمالية». Every step was taken by the user who may take it: shahad reviewed, abdulaziz decided.

1. **The inbox** — shahad → «المالية» → «استقبال ومراجعة الفواتير» `/finance/inbox`: six cards — «بانتظار المراجعة», «الفواتير الناقصة», «بانتظار الاعتماد», «المعتمدة», «بانتظار السداد», «المنتهية» — plus «بانتظاري» and «تجاوزت مدة المراجعة»; each number is the count of the list it opens. Under them one list over **every source**: the departments' requests (`FRQ-…`) and, under their own numbers and their own state names, the Sales request `CSR-…` «بانتظار اعتماد المالية», Marketing's expense `FRQ-…` and procurement ticket `PRQ-…`, the salary advance `HRQ-…`. Filter by source, department, flag and priority; search by number, supplier or invoice number. The line under the cards says the review target is not set, so nothing counts as late. [FIN §14.3, §5, §11; Q17]
2. **Start a review** — shahad → the custody request («مرسل للمالية») → «بدء المراجعة»: state «تحت المراجعة», «المراجع» is her name. Before that the card «أرقام المالية والتصنيف» says figures are entered after «بدء المراجعة». Another Finance user may take the file with «استلام المراجعة». [FIN §15 step 3]
3. **Finance's figures** — in «أرقام المالية والتصنيف» add one or more lines: «نوع المصروف» (the six of FIN §6), «التصنيف الضريبي» (four, provisional — Q6), «مركز التكلفة», «المبلغ قبل الضريبة», «قيمة الضريبة» (follows the category's rate, can be corrected to the invoice within one halala) and the tick «ضريبة قابلة للاسترداد». The department's own figures stay as sent, shown as «الإجمالي حسب القسم». A total that differs asks for «سبب اختلاف الإجمالي عن أرقام القسم» and flags the file «أرقام المالية تختلف عن أرقام القسم». A wrong category rate or an unknown type is refused line by line. [FIN §3 note, §15 step 3; Q6, Q7]
4. **A supplier nobody registered** — shahad → `TST-3300` («مورد غير مسجل») → «بدء المراجعة»: «تحويل للاعتماد» is refused until the supplier is in the register — add it from «تسجيل مورد جديد», then pick it in the amber box and save the figures. The request now shows the registered name; a supplier without a VAT number on an invoice that carries VAT is flagged «ضريبة على فاتورة مورد غير مسجل ضريبياً». [FIN §8; Q9]
5. **«طلب استكمال»** — khalid (or fahad, the delegate) → «الطلبات المالية» → `TST-2040` «يحتاج استكمال»: the card «طلبات الاستكمال» shows what Finance asked. «تعديل» corrects the department's own data; then «الرد على طلب الاستكمال» with the missing file («نوع المستند») → «إرسال الرد إلى المالية». The request is back «تحت المراجعة», shahad (who asked) is told, and fahad keeps seeing the request he answered. The department is told when completion is asked. [FIN §5 «يحتاج استكمال», §12 «الموظف المفوض», §13, §15 step 4]
6. **Approve** — abdulaziz → «بانتظار الاعتماد» → `TST-1001`: the file shows the department's data and files, Finance's lines, who entered them, «صاحب الصلاحية» and the note «حدود الاعتماد غير محددة: يعتمد مدير المالية…» (the matrix is empty — Q3). «اعتماد» (optional note) → approved and, since F3, «بانتظار السداد» at once; the approved amount is Finance's total, khalid is told. «رفض» needs a reason and frees the invoice number; «طلب استكمال» and «إعادة إلى المراجعة» need one too. [FIN §5, §15 step 4]
7. **Segregation of duties** — abdulaziz → `TST-4102` (figures by shahad) → he can approve. Let him instead correct the figures himself on another file and send it for approval: «اعتماد» is not offered and the file says «من أدخل أرقام المالية لا يعتمدها» — he returns it and a Finance employee re-enters them. abdulaziz as manager of the Finance department raises a request of his own: on its file he has no step at all («لا يجوز لمن رفع الطلب…»), the inbox shows «صاحب الصلاحية: الإدارة التنفيذية», and abdullah approves it. A step that is refused is shown with its reason, never hidden. [FIN §12; Q4]
8. **The matrix** — abdullah → «إعدادات المالية» → «مصفوفة الصلاحيات المالية»: add a row «مدير المالية» up to an amount and a row «الإدارة التنفيذية» with no ceiling (sample values only — the real limits are the owner's). Files above the ceiling now show «صاحب الصلاحية: الإدارة التنفيذية»: abdulaziz has «توصية للإدارة التنفيذية» (a note on the file) instead of «اعتماد», abdullah finds them under «بانتظاري» and approves; the flag «حدود الاعتماد غير محددة» is gone. Clear the rows afterwards — the shipped matrix is empty. [FIN §12 «مصفوفة الصلاحيات»; Q3]
9. **The department's side** — khalid → an approved request: card «بيانات المالية» (the reviewer, «الإجمالي حسب المالية», «المبلغ المعتمد») read-only; the log carries Finance's steps with names, times and notes. [FIN §5 «يسجل النظام اسم من قام بكل إجراء»; golden rule 5]
10. **Other departments' records** — shahad → inbox → the Marketing expense «تعاون مع مؤثر لمدة أسبوع»: Marketing's number and state, its data and log, and Marketing's own steps — she returns it («طلب استكمال بيانات» with a reason); abdulaziz approves with an optional «المبلغ المعتمد» not above the requested one. The ticket `PRQ-…` «شاشة عرض وتجهيز الجناح» is «اعتماد فقط»: abdulaziz picks «عرض السعر المعتمد» — its amount is Procurement's quote, not typed by Finance. The Sales request `CSR-…` carries no amount: shahad may enter the purchase figures on Finance's file before abdulaziz approves. **«فتح السجل الأصلي» opens the same record on its department's page, and deciding there gives the same result** — one record, one number, one log; the old pages («مصروفات التسويق الواردة», the Sales request page) keep working and pass through the same rules. [FIN §11 «قاعدة أساسية»; Q2]
11. **HR records** — shahad → the salary advance `HRQ-…`: HR's amount, no figures to type; abdulaziz decides («اعتماد نهائي» / «رفض» with a reason). A payroll run sent by HR appears as «مسير رواتب» with HR's net total: shahad may return it, only abdulaziz approves, and the state becomes «بانتظار السداد» (paid in F3 from «مسيرات الرواتب (المالية)» as before). abdullah's inbox does not list payroll runs or settlements and shows no amount on an advance. [FIN §11, §13 «الرواتب … للمصرح لهم فقط»; Q3]
12. **Statements** — shahad → «كشوف الفواتير المجمعة»: the card «الأقسام التي أرسلت كشوفها والتي لم ترسل» for a month — each department's statements, invoice count and total; nobody is «لم يرسل» until «الأقسام المطالبة بكشف فواتير ودوريته» names the departments (abdulaziz sets it in «إعدادات المالية» to try, then clears it). A sent statement becomes «تحت المراجعة» when the first of its invoices is opened for review and «مكتمل» when all are decided. [FIN §4 «آلية المتابعة»; Q11]
13. **The cut-off day** — empty: an old invoice is sent like any other. abdulaziz sets «يوم الإغلاق الشهري لاستقبال مستندات الفترة» to a day that has passed; khalid sends an invoice dated two months ago → «مستند بعد موعد الإغلاق الشهري» asks for the reason; the request arrives flagged «بعد موعد الإغلاق» with the reason on its file. Clear the setting afterwards. [FIN §4; Q12]
14. **Customer Service transfers** — a transfer to «المالية» is received by shahad and abdulaziz (the Finance roles); jawaher, a member of the department without a role, has no «الوارد من خدمة العملاء». [DECISIONS §29, plan §11 item 9]
15. **Notifications** — «الإشعارات» → filter «المالية»: «المالية تطلب استكمال طلب مالي», «القسم استكمل الطلب المالي», «طلب مالي بانتظار اعتمادك», «قرار المالية في الطلب المالي»; each opens its record. [FIN §13]

## Walk — F3: payments, the expense register, dues and custody (about 20 minutes)

The seed leaves these behind, every step taken by the user who may take it (abdulaziz approved, shahad paid): `TST-4101` (printing subscription) «بانتظار السداد», half paid, after one payment recorded by mistake was reversed · the custody request «مدفوع» with an open «عهدة» · `TST-2050` (spare parts) «مدفوع» from that custody, with no payment of its own · `TST-1000` (fuel) «بانتظار السداد» and past its due date · `TST-4090` paid by card and «مغلق». The payments Marketing and payroll recorded on their own pages before the ledger existed appear in it once, marked «مسجّل من صفحة المصدر». No paying account, custody ceiling, custody deadline or alert day is seeded — they are the owner's.

1. **Approved means due** — abdulaziz approves `TST-1001` (F2 step 6): the request is «بانتظار السداد» at once, in the inbox card of that name and in «المستحقات». On the file the card «المدفوعات» shows «المبلغ المعتمد», «المدفوع», «المتبقي» and «حالة الدفع: غير مدفوع», and tells abdulaziz why he has no «تسجيل سداد»: who approved does not pay. [FIN §3 step 9, §5, §12]
2. **Record a payment** — shahad → «المالية» → «المستحقات» `/finance/payables` → `TST-4101` → «تسجيل سداد»: «مبلغ السداد» (the remaining amount is offered; more than it is refused), «تاريخ السداد الفعلي» (not in the future), «طريقة الدفع» (تحويل بنكي / بطاقة / نقدي / أخرى), «رقم المرجع», «إثبات الدفع» — the button stays disabled until the proof is uploaded. The payment gets its own number `PMT-…`; paying the rest turns the request «مدفوع» and hind is told «تم سداد الطلب المالي». [FIN §3 step 10, §6 ب, §15 step 5]
3. **A payment is never edited** — on the same card the first payment of `TST-4101` is struck through with «معكوس بالسطر PMT-…» and the reversal row carries its reason. Try it: «عكس السداد» on a payment asks for the reason, adds a new row and puts the amount back into «المتبقي»; a request that was «مدفوع» returns to «بانتظار السداد». [golden rule 3; FIN §13 «سجل تدقيق»]
4. **«المستحقات»** — three cards: «كل المستحقات», «المتأخرة عن موعد الاستحقاق» (`TST-1000`, in red) and «تستحق قريباً — لم تُحدد القاعدة»; each number is the sum of the list it opens. abdulaziz sets «أيام التنبيه قبل موعد الاستحقاق» in «إعدادات المالية» (e.g. 7, 3 — sample values) and the third card becomes «تستحق خلال 7 يوم»; clear it afterwards. Search by supplier, invoice number or request number; filter by department and source. [FIN §6 ب, §13; Q17]
5. **«سجل المدفوعات»** `/finance/payments` — every payment and every reversal of every source, newest first, with «إجمالي المدفوع», «إجمالي المعكوس» and «الصافي»; each row opens its file and its proof. Filter by source, department, method and dates. [FIN §6 ب «ربط كل عملية دفع بالفاتورة الأصلية»]
6. **«سجل المصروفات»** `/finance/expenses` — what was approved for payment, under its request's own number («رقم المصروف» — Q15): date, «نوع المصروف» (from Finance's lines), department, payee, project, approved / paid / remaining, «طريقة الدفع», «حالة الدفع». The four tiles on top are the totals of the rows the filters describe. The custody hand-over is not in it (money in an employee's hand is not yet an expense); `TST-2050`, settled from the custody, is. [FIN §6 أ]
7. **Other departments' payments are the same ledger** — shahad → «مصروفات التسويق الواردة» → an approved expense → «بدء الصرف», «تم الصرف» with the proof, as before: the payment is a `PMT-…` row on Finance's file, and paying from Finance's file instead moves Marketing's record to «قيد الصرف» / «تم الصرف» the same way. «مسيرات الرواتب (المالية)» → «تسجيل الصرف» now asks for «إثبات الدفع» as well, and so does «المخالصات النهائية». abdulaziz, who approved them, is refused on every one of these doors. abdullah's ledger and register do not list payroll or settlements. [FIN §11, §12, §13; MKT §8.2; HR §3.6.7, §3.10; Q8]
8. **«عهدة»** — khalid → «المالية» → «العهد» `/finance/custodies`: the sample custody under its request's number — «المبلغ المسلَّم», «المسوَّى بفواتير», «المُعاد», «الرصيد», «عمر العهدة», and «مهلة التسوية: لم تُحدد القاعدة». Open it: «حركات العهدة» lists the hand-over and the invoice `TST-2050` settled from it. [FIN §3 «عهدة», §11 «مطالبات الموظفين»; Q13]
9. **An invoice paid from the custody** — khalid → «طلب مالي جديد»: the field «تُسدَّد من العهدة» lists the open custodies of the department with their balances. Send the invoice; shahad reviews it (flag «تُسدَّد من العهدة»), abdulaziz approves: the request is «مدفوع» at once with «من العهدة FRQ-…» and no payment row, and the custody's balance went down. An invoice larger than the balance cannot be approved against the custody. [Q13]
10. **Hand back the rest** — shahad → the custody → «إرجاع المتبقي»: amount (not above the balance), date and proof → «إرجاع مبلغ» in the movements; at zero the custody is «مسوّاة». A top-up is a new «عهدة» request, which opens its own custody under its own number. [Q13]
11. **«إغلاق وأرشفة»** — shahad → a request that is «مدفوع» → «إغلاق وأرشفة»: «مغلق». The file says when it was closed; from then on no payment, reversal, figure, edit or new attachment is accepted (`TST-4090` is the sample). [FIN §5 «مغلق», §15 step 6]
12. **The department's side** — hind → «الطلبات المالية» → `TST-4101`: «بيانات المالية» shows «حالة الدفع», «المدفوع», «المتبقي», «تاريخ آخر سداد» and the payments with their numbers, dates and methods — read-only, and without the proof (it stays with Finance and the executive). [golden rule 5; FIN §13]
13. **Alerts** — the daily job tells the Finance users once about each due that passed its date («مستحقات تجاوزت موعد الاستحقاق») and, once the alert days are set, about dues coming up; a custody past its deadline tells its department's manager and Finance once the deadline is set. All four open their lists from «الإشعارات» → «المالية». [FIN §13; Q13, Q17]

## Walk — F4: the dashboard, the reports, the archive and the export file (about 15 minutes)

Nothing new is seeded for F4: the dashboard, the reports and the archive read what the F1–F3 sample left behind (`TST-4090` closed, `TST-4101` half paid, `TST-1000` overdue, the custody, Marketing's expenses, the payroll run).

1. **«لوحة التحكم المالية»** — abdulaziz → «المالية» → «لوحة التحكم المالية» `/finance`: the ten cards of the spec — «الفواتير الواردة», «بانتظار المراجعة», «الفواتير الناقصة», «الفواتير المعتمدة», «بانتظار السداد», «الفواتير المدفوعة», «إجمالي الإيرادات», «إجمالي المصروفات», «المستحقات», «التقارير». Click any card: the list that opens has the same number as its total. «هذا الأسبوع», «هذا الشهر», «هذه السنة» and the two dates change the period; «القسم» narrows the cards to one department. The note under the filters says which cards follow the period and which show the present. [FIN §2, §14.1]
2. **The revenue side is marked** — «إجمالي الإيرادات» and «المستحقات — على العملاء» say «من سجل الفواتير الصادرة (المرحلة 0)»: they read the invoice register Sales already uses and open it; Finance manages revenue and collection in phase 2. «المستحقات — للموردين» and «منها متأخر عن موعد الاستحقاق» open «المستحقات». [FIN §2; DECISIONS §29 Q18]
3. **The executive and a department** — abdullah sees the same cards without payroll, settlements and advances in any total (compare «إجمالي المصروفات» with abdulaziz's). khalid → «لوحة التحكم المالية»: his own department only — one card per state his requests are in, each opening «الطلبات المالية» under that state, and «المعتمد لقسمك في الفترة» with «المدفوع منه» and «المتبقي». admin has no such page. [FIN §12, §13]
4. **«التقارير المالية»** `/finance/reports` (or the card «التقارير», which carries the dashboard's period) — pick one of the nine: «تقرير المصروفات», «تقرير الفواتير الواردة», «تقرير المدفوعات», «تقرير ضريبة القيمة المضافة», «تقرير الموردين», «تقرير الأقسام», «تقرير المشاريع», «التقرير الشهري», «التقرير السنوي». Filter by dates, «القسم», «المشروع» and «المورد» (part of the name); tick the fields; «معاينة», then «Excel» or «PDF (طباعة)». The line under the page names the three reports that come with phase 2 («تقرير الإيرادات», «تقرير الفواتير الصادرة», «تقرير التحصيل»). [FIN §9, §14.8]
5. **Who reads what in a report** — khalid opens the same page: every report holds Operations only, whatever he picks in «القسم»; the revenue columns of «التقرير الشهري» are empty for him. abdullah's reports carry no payroll row; shahad's do. Every preview and export is in the audit log with its filters. [FIN §12, §13 «سجل تدقيق»]
6. **«تقرير ضريبة القيمة المضافة»** — the approved lines by «التصنيف الضريبي» and by «ضريبة قابلة للاسترداد», as Finance classified them at review (the four categories are provisional — Q6). It is the input side; the output side comes with the invoices of phase 2. **«تقرير المشاريع»** lists Marketing's expenses under their project and any request whose «المشروع أو العقد» was filled. [FIN §9; Q6, Q7]
7. **«الأرشيف الإلكتروني»** `/finance/archive` — shahad: the invoice of the closed `TST-4090` and the proof of its payment, each with its request number, department, supplier, date and file name; «فتح الملف» opens it. Filter by «القسم», by document kind, by month or by two dates; search by request number, supplier, invoice number or file name. The line on top reads «مدة الحفظ: لم تُحدد القاعدة — لا يُحذف شيء من الأرشيف». hind sees her department's closed request without the payment proof; abdullah sees everything except a supplier's IBAN letter. [FIN §1, §13, §14.9; Q16]
8. **What is archived stays** — close another paid request (F3 step 11) and it appears in the archive at once. Its files cannot be deleted by anyone, the admin included («الملف جزء من سجل مؤرشف ولا يُحذف»), nor can the proof of any ledger payment. A complete statement's file joins the archive when the last of its invoices is done. [FIN §13; golden rule 3]
9. **«ملف التصدير للبرنامج المحاسبي»** `/finance/ledger-exports` — shahad: pick a period (not a future one); the page says how many approved expenses and payment rows of it were never exported; «إنشاء الملف» makes `FLX-…`. Download «Excel (الورقتان)» — sheet «المصروفات المعتمدة» (one row per classified line: department, cost centre, expense type, tax category, amounts, payee and its VAT number, «رمز الحساب في البرنامج المحاسبي» **empty**) and sheet «المدفوعات» (payments and reversals, signed) — or each sheet as CSV. [DECISIONS §29 Q1]
10. **Exported once** — ask for the same period again, or a wider one: «لا يوجد في هذه الفترة ما لم يُصدَّر من قبل». Record a payment or reverse one, then export the period again: the new file holds only the new rows. The first file downloads again as the same file. khalid, abdullah and admin have no such page. To fill the account codes: «إعدادات المالية» → «أنواع المصروفات» → «الرمز في البرنامج المحاسبي» — it stays empty until the owner names the program. [Q1]
11. **Other departments' figures** — the Sales manager's dashboard «الإيرادات والمصروفات والميزانية»: «المبالغ المصروفة» is now what Finance paid of the Sales department's approved expenses in the period (empty while it has none); «المتبقي من الميزانية المعتمدة» stays empty — no budget is set. A volunteering opportunity in «التنمية» shows under «المصروفات» what Finance approved on the financial requests linked to it. Marketing's «المصروف الفعلي» already came from the ledger in F3. All three are read-only. [SAL §8.3, SUS §12, MKT §8.2; golden rule 5; Q19]

## What phase 1 does not do
- **No general ledger here** (Q1): no chart of accounts, journal entries or bank reconciliation — the accounting program keeps them, fed by the export file. Its name and import options are the owner's to give; the file is generic and its account codes are empty until then.
- **Revenue, collection and customer invoices are phase 2**: the dashboard's two revenue cards and the summary reports read the phase-0 register; «تقرير الإيرادات», «تقرير الفواتير الصادرة», «تقرير التحصيل», the customer filter and the output side of the VAT report come with it. ZATCA is phase 3.
- **No budgets**: «المتبقي من الميزانية» on other departments' dashboards stays empty; only what was spent is shown.
- A salary advance is still disbursed on HR's page (it is recovered through payroll, so it is not a ledger payment); Sales requests and procurement tickets are «اعتماد فقط» — their supplier invoices arrive with Procurement (next, in its own worktree — Q20).
- Nothing is purged from the archive and no retention rule runs; backups come with the deployment (DECISIONS §1).
- The owner's values are empty: authority limits, statement periods, cut-off day, review target, alert days, custody ceiling and deadline, advance limit, retention years, paying accounts, external account codes. Nothing is flagged or late on an empty rule.

## API notes — phase 1 (`/api/v1/finance`, staff realm, cookie session)

The services decide who may do what (department manager, delegate, Finance employee, Finance manager, executive — FIN §12); a record outside the caller's reach answers 404, a forbidden step 403, a broken rule 400 with `details[].path`, a clash (duplicate invoice, already paid, already exported) 409. Money is integer halalas, days are `YYYY-MM-DD` Riyadh days. A mobile client uses the same routes.

| Area | Routes |
|---|---|
| Lists and settings (F1) | `GET /meta` · `GET /settings`, `PUT /settings/:key` · `GET/POST /cost-centres`, `PUT /cost-centres/:id`, `POST /cost-centres/sync` · `GET/POST /delegates`, `DELETE /delegates/:id` |
| Department request (F1) | `GET/POST /requests` · `GET/PATCH/DELETE /requests/:id` · `POST /requests/:id/actions` (`send`, `withdraw`, …) · `POST /requests/:id/completion` · pickers `GET /requests/suppliers`, `/requests/payee-employees`, `/requests/custodies` |
| Statements (F1) | `GET/POST /statements` · `GET/PATCH/DELETE /statements/:id` · `POST /statements/:id/send` · `GET /statements/overview?month=` |
| Inbox and review (F2) | `GET /inbox`, `GET /inbox/meta` · `GET /cases/:sourceType/:sourceId` · `POST …/take` · `PUT …/figures` · `POST …/actions` (`start_review`, `request_completion`, `submit_for_approval`, `approve`, `reject`, `return_to_review`, `close`; a source of another department takes its own stage actions, e.g. `finance_approve`) |
| Payments, register, dues, custody (F3) | `POST /cases/:sourceType/:sourceId/payments` · `GET /payments` · `POST /payments/:id/reverse` · `GET /expenses` · `GET /payables` · `GET /custodies`, `GET /custodies/:id`, `POST /custodies/:id/return` |
| Dashboard, archive, export file (F4) | `GET /dashboard?from&to&department` · `GET /archive?department&kind&from&to&q` · `GET /ledger-exports`, `GET /ledger-exports/preview?from&to`, `POST /ledger-exports`, `GET /ledger-exports/:id/file?format=xlsx|csv&sheet=expenses|payments` |
| Reports (F4) | the core export builder: `GET /api/v1/export/resources`, `POST /api/v1/export` with `resource: fin.report.{expenses,incoming,payments,vat,suppliers,departments,projects,monthly,annual}`, `fields`, `filters {from,to,department,project,supplier}`, `format: preview|xlsx|pdf` |
| Files | attachments and proofs go through `/api/v1/files` (presigned upload, signed download); access follows the owning record, downloads of sensitive files are audited, files of an archived record cannot be deleted |

Other modules read Finance only through `modules/finance/share.ts` (`lastInvoiceForShare`, `invoiceActivity`, `spentFacts`) and reach its stage through their own ports in `modules/finance/sources.ts`; none of them writes a Finance collection.

## Shared files touched by F1 (outside `modules/finance` and `pages/finance`)

| File | Why |
|---|---|
| `packages/shared/src/schemas/finance.ts` (new), `index.ts` | the Finance schemas, lists and helpers shared by the API and the web |
| `packages/shared/src/settings.ts` | the `finance` settings group (15 settings, owner values empty) and the reworded label of `tickets.hiddenTargets` |
| `packages/shared/src/notifications.ts`, `numbering.ts` | six notification types; prefixes `FST` (statements) and `PMT` (payments, used from F3) |
| `packages/shared/src/schemas/tickets.ts` | `TICKET_FORM_TARGETS`: «المالية» opens the financial request form (DECISIONS §8) |
| `apps/api/src/core/parties/model.ts`, `routes.ts`, `finance.service.ts` (new) | the party master's write side: Finance adds and edits; `Party.bank` and `PartyBankChange` (FIN §8, Q9). `GET /parties` answers the same fields through one view that never carries bank data outside Finance |
| `apps/api/src/core/documents/service.ts` | a party's «شهادة الآيبان» is always a sensitive document |
| `apps/api/src/core/settings/routes.ts` | the admin settings page refuses the `finance` group (FIN §12: no financial right for the system admin) |
| `apps/api/src/modules/tickets/service.ts`, `routes.ts` | `/tickets/targets` returns `forms`; a ticket to «المالية» is refused with a pointer to the form |
| `apps/api/src/modules/hr/financePort.ts` (new) | read port: the employees of a department as payees of a «عهدة» / «تعويض» — no HR model is imported by Finance |
| `apps/api/src/bootstrap.ts`, `app.ts` | Finance grants, the `fin_request` workflow, the `/finance` router |
| `apps/api/src/seed.ts`, `seedFinance.ts` (new) | Finance sample data |
| `apps/api/src/departments.smoke.test.ts`, `apps/web/src/test/departments.test.ts` | the Finance row extended with the F1 routes, navigation and permissions |
| `apps/web/src/router.tsx`, `shared/layout/AppShell.tsx` | the F1 routes; one «المالية» group — the Finance pages that sat in the Sales, Marketing, Sustainability, Operations and HR groups moved into it (for Sales users «الفواتير والتحصيل» stays in «المبيعات») |
| `apps/web/src/pages/tickets/NewTicketDialog.tsx`, `_data.ts` | the form target in the ticket dialog |
| `apps/web/src/pages/NotificationsPage.tsx` | the «المالية» filter group |
| `apps/web/src/locales/ar/common.json` | `fin.*`, the navigation labels, notification labels, `tickets.formTarget`, `admin.settings.groups.finance` |

No sample user's role changed in F1; the other departments' walk documents are unchanged except that their Finance steps now start from the «المالية» group in the menu.


## Shared files touched by F2 (outside `modules/finance` and `pages/finance`)

| File | Why |
|---|---|
| `packages/shared/src/schemas/finance.ts` | the inbox, file, figures and action schemas; flags, queues and source types |
| `packages/shared/src/notifications.ts` | five notification types (completion asked / answered, awaiting approval, decided, review late) |
| `apps/api/src/modules/sales/financePort.ts` (new), `sales/requests.service.ts` | Sales exports its Finance stage as a port; `transitionRequest` calls the Finance guard (`assertFinanceStep`) on the three Finance transitions — no Sales rule changed |
| `apps/api/src/modules/marketing/financePort.ts` (new), `marketing/requests.service.ts` | the same for the expense and the procurement ticket: the port, and the guard on `finance_approve` / `finance_reject` / `finance_return` |
| `apps/api/src/modules/hr/financeStagePort.ts` (new), `hr/payroll.service.ts`, `hr/requests.service.ts` | ports for the payroll run, the final settlement and the salary advance; the guard on the payroll decision and on the advance's final decision |
| `apps/api/src/modules/cs/transfers.service.ts` | transfers to «المالية» are received by the Finance roles, not by membership of the department (plan §11 item 9) |
| `apps/api/src/test/csFixtures.ts` | the fixture's Finance receiver now holds «موظف المالية», as the rule above requires |
| `apps/api/src/seedFinance.ts` | the F2 review and approval steps over the sample requests |
| `apps/api/src/departments.smoke.test.ts`, `apps/web/src/test/departments.test.ts` | the Finance row extended with the inbox routes, navigation and permission |
| `apps/web/src/router.tsx`, `shared/layout/AppShell.tsx` | `/finance/inbox`, `/finance/review/:sourceType/:id`; the nav item «استقبال ومراجعة الفواتير» |
| `apps/web/src/pages/NotificationsPage.tsx` | the five new types in the «المالية» filter group |
| `apps/web/src/locales/ar/common.json` | `fin.inbox.*`, `fin.review.*`, the new `fin.flags`, `fin.request` and `fin.statements` keys, notification labels, `nav.finInbox` |

No sample user's role changed in F2, so the Sales, Marketing, HR, Sustainability, Customer Service and Operations walks stand as written: their Finance steps still work on their own pages, now under the Finance guard (the creator never decides; the one who entered Finance's figures never approves them). One difference a walker may meet: where a walk let a plain member of the Finance department receive a Customer Service transfer, the receiver is now a holder of a Finance role (the sample user shahad already is).

## Shared files touched by F3 (outside `modules/finance` and `pages/finance`)

| File | Why |
|---|---|
| `packages/shared/src/schemas/finance.ts` | payment, reversal, register, dues and custody schemas; «حالة الدفع» and «طريقة الدفع» lists; the flag «تُسدَّد من العهدة»; `custodyId` on the request |
| `packages/shared/src/notifications.ts` | four notification types (request paid, due soon, overdue, custody overdue) |
| `apps/api/src/modules/marketing/requests.service.ts`, `marketing/financePort.ts` | «تم الصرف» writes through Finance's ledger (`recordSourcePayment`) and the port mirrors a ledger payment or reversal back onto the expense — Marketing's states and page are unchanged |
| `apps/api/src/modules/hr/financeStagePort.ts`, `hr/payroll.routes.ts`, `hr/offboarding.routes.ts` | «تسجيل الصرف» of a payroll run and of a final settlement write through the ledger; the ports adopt a payment recorded before the ledger existed and mirror the ledger back — HR's states are unchanged |
| `apps/api/src/modules/hr/hr-h3a.test.ts`, `hr-h3b.test.ts`, `hr-h4.test.ts` | the payroll and settlement payments in these tests now carry the proof the ledger requires (Q8) |
| `apps/web/src/pages/hr/PayrollRunPage.tsx` | the «تسجيل الصرف» dialog of «مسيرات الرواتب (المالية)» gets the required «إثبات الدفع» |
| `apps/api/src/seedFinance.ts` | the F3 payments, custody and dues over the sample requests; adopts payments recorded before the ledger |
| `apps/api/src/departments.smoke.test.ts`, `apps/web/src/test/departments.test.ts` | the Finance row extended with the F3 routes, navigation and the `finance.payments` permission |
| `apps/web/src/router.tsx`, `shared/layout/AppShell.tsx` | `/finance/expenses`, `/finance/payables`, `/finance/payments`, `/finance/custodies`, `/finance/custodies/:id`; four nav items |
| `apps/web/src/pages/NotificationsPage.tsx` | the four new types in the «المالية» filter group |
| `apps/web/src/locales/ar/common.json` | `fin.pay.*`, `fin.expenses.*`, `fin.dues.*`, `fin.payments.*`, `fin.custody.*`, the new `fin.form` / `fin.fields` / `fin.flags` / `fin.review.events` keys, notification labels, four `nav.fin*` keys, `payroll.paymentProof*` |

No sample user's role changed in F3. Two steps of other walks changed and their documents say so: «تسجيل الصرف» of a payroll run and of a final settlement now needs the payment proof (docs/HR.md), and Marketing's «تم الصرف» is recorded as a row of Finance's ledger (docs/MARKETING.md) — the pages and states are the same.

## Shared files touched by F4 (outside `modules/finance` and `pages/finance`)

| File | Why |
|---|---|
| `packages/shared/src/schemas/finance.ts`, `packages/shared/src/numbering.ts` | the dashboard cards and report names of FIN §2 and §9, the archive and export-file schemas; the prefix `FLX` |
| `apps/api/src/core/access/registry.ts`, `apps/api/src/core/files/routes.ts` | `registerRecordLock` / `isRecordLocked`: a module may declare a record archived, and `DELETE /files/:id` then answers 409. Only Finance registers locks (a closed request, a complete statement, a ledger payment's proof); every other record type behaves as before |
| `apps/api/src/modules/marketing/financePort.ts` | the expense's project (link and name) goes onto Finance's file for «تقرير المشاريع» — Marketing's own records are unchanged |
| `apps/api/src/modules/sales/management.service.ts` | «المبالغ المصروفة» of the manager's dashboard reads Finance's `spentFacts` (was always empty); a rep still gets none [SAL §8.3] |
| `apps/api/src/modules/sustainability/community.service.ts` | «المصروفات» of a volunteering opportunity reads what Finance approved on the requests linked to it (was always empty) [SUS §12] |
| `apps/api/src/seedFinance.ts` | on a database seeded before F4, Finance's files are re-read once so they carry the project link |
| `apps/api/src/departments.smoke.test.ts`, `apps/web/src/test/departments.test.ts` | the Finance row extended with the F4 endpoints, routes, navigation and the `finance.reports`, `finance.archive`, `finance.ledgerExport` permissions |
| `apps/web/src/router.tsx`, `shared/layout/AppShell.tsx` | `/finance`, `/finance/reports`, `/finance/archive`, `/finance/ledger-exports`; four nav items |
| `apps/web/src/locales/ar/common.json` | `fin.dash.*`, `fin.reports.*`, `fin.archive.*`, `fin.ledgerExport.*`, `fin.inbox.from/to`, four `nav.fin*` keys; the note under the Sales budget card (`sales.dashboard.noBudgetYet`) and the empty text of a volunteering opportunity's expenses (`sus.vol.expensesFromFinance`) now say where the figure comes from |
| `docs/SALES_COVERAGE.md`, `docs/SUS_COVERAGE.md` | the two rows whose figure Finance now feeds |

No sample user's role changed in F4. Grants added through the Finance baseline (never-seeded resources only): `finance.reports`, `finance.archive` and `finance.ledgerExport` for the Finance roles, `exports` for «موظف المالية», `finance.reports` and `finance.archive` for the executive and — department-scoped — for department managers.

---

# Phase 2 — revenue, collection and customer invoices (DECISIONS §30)

Slices (`docs/FINANCE_PHASE2_PLAN.md` §9): **F5** سجل الفواتير الصادرة في المالية · **F6** التحصيل · **F7** الإشعارات الدائنة والمدينة والأموال الأخرى · **F8** التقارير ولوحة التحكم وملف التصدير. Stacked branches `finance-f5` → `finance-f6` → `finance-f7` → `finance-f8`, from `main` after phase 1. **The current accounting program, integrated with Fatoora, stays the issuer of tax invoices (Q1)**: this system prepares the invoice from its source, Finance issues it in the program and records the program's number and PDF here. No signing, XML, QR or submission to ZATCA is built (phase 3). Every value the owner has not given is empty and «مؤقت حتى اعتماد المالك»: «البيانات الرسمية للجمعية», the default payment terms, and the rest named per slice.

Same run command and logins as phase 1. A database seeded before F5 gets the F5 sample on the next `pnpm seed` (it adds only what is missing). The sample adds no seller data and no payment terms: type them in «إعدادات المالية» to see them on the invoice.

## Walk — F5: the invoice register in Finance (about 20 minutes)

1. **Where it lives now** — abdulaziz → «المالية» → «الفواتير الصادرة» `/finance/invoices` and «جاهز للفوترة» `/finance/invoices/ready`. The old address `/sales/invoices` (and the Sales dashboard's drill-downs into it) opens the same page with the same filter. reem (Sales) keeps her «الفواتير والتحصيل» item: it opens the same page, read-only, her own invoices only. [FIN §7; DECISIONS §29 Q21]
2. **Three tabs** — «الفواتير» (issued: the program's number beside the system's `INV-…`, collection state), «المسودات», «المسودات المستبعدة». The sample has: one issued `PRG-SEED-0001`, sent; a draft on an order the rep asked to invoice; a discarded draft with its reason; three «أخرى» drafts. A draft has **no `INV` number** («بلا رقم (مسودة)»). reem and abdullah see only the first tab; they never see a draft, by the list or by its link. [Q2]
3. **«جاهز للفوترة»** — shahad: the rows on top are the ones Sales marked «طلب فوترة» (reem's order, amber, with the note and the time). Below: orders with an un-invoiced remainder (the Sales sample's half-invoiced order among them), contract entries «تم» not invoiced, approved initiative revenue without an invoice, and — when Operations finished a Sales job with weights and no order or contract — the job itself. A row with a draft shows «المسودة». Filter by kind; search by number or customer. Scrap joins in F7 (built below), once Sales chooses its direction (Q8). [Q3]
4. **Prepare a draft** — on the untouched order row «إعداد مسودة»: the invoice file opens as a draft, lines and customer from the order, nothing typed. The **unit is required on every line** (طن، كجم، قطعة، زيارة…); a quantity in tons keeps three decimals. Change a quantity and «حفظ المسودة»: the totals follow; the source's own total stays shown under «إجمالي المصدر المعبَّأ». On an order whose Operations job recorded weights, the per-weight lines take the job's kilograms (1,250 kg = 1.25 t), and any weighed material with no price item is listed «أوزان بلا بند في قائمة الأسعار». [Q3, Q10]
5. **Issue** — «تسجيل الإصدار»: type the number the program gave, its date and time, the due date, and upload the program's PDF. If the lines differ from the source, the reason is required. The invoice now has its `INV-…` and its sequence (given now, so they never have gaps), the seller data frozen as it was, and the order shows «مفوتر». The same program number twice is refused; a second draft on the same remainder is refused at issue («يتجاوز المتبقي غير المفوتر…»); the same job's weights are invoiced once. An issued invoice has no edit or discard: correcting it is a credit or debit note (F7). [Q1, Q2]
6. **Discard** — on a draft, «استبعاد المسودة» needs a reason; the draft moves to «المسودات المستبعدة», keeps its reason and never gets a number. [Q2]
7. **«أخرى»** — «فاتورة «أخرى»» on the list: pick a customer from the party master, give the reason and the lines. The draft waits for the Finance manager: shahad cannot issue it or approve it; abdulaziz «اعتماد «أخرى»» approves, or rejects with a reason (required). The manager cannot approve a «أخرى» he prepared himself. Editing the lines after approval asks for approval again. The sample has one awaiting, one approved (issue it), one rejected. [Q3; FIN §12]
8. **The internal copy** — «النسخة الداخلية» prints the issued invoice marked «نسخة داخلية — الفاتورة الأصلية صادرة من البرنامج المحاسبي», with the unit and the VAT rate on every line (no fixed «15%» in the header), Arabic and English labels, and the seller block. A draft prints «مسودة فاتورة — ليست فاتورة ولا تُرسل للعميل». «إعدادات المالية» → «البيانات الرسمية للجمعية» (abdulaziz only): fill it and issue a new invoice; the earlier invoices keep what they had. [Q10]
9. **Send** — on `PRG-SEED-0001` «إرسال للعميل»: the e-mail is composed with the program's PDF attached and kept as «مسوّدة لم تُرسل»; «فتح في البريد» opens it in the mail program. The send log shows to whom and when. An invoice recorded without the program's PDF has no «إرسال». [Q11]
10. **Sales «طلب فوترة»** — reem opens an approved quote whose order is not fully invoiced → «طلب فوترة»; or a contract with a done entry → «طلب فوترة». shahad and abdulaziz get the notice «طلب فوترة من المبيعات», and the row goes to the top of «جاهز للفوترة». Another rep cannot mark someone else's order. [Q3]
11. **Excel register** — «سجل الفواتير (Excel)» on the list, or «التقارير المالية» → «سجل الفواتير الصادرة» (after the nine reports): the program's number, the system's reference, customer and its VAT number, source, amounts, collection; by issue date (the page's two dates). Finance only. [FIN §7 ب]
12. **One revenue figure** — «لوحة التحكم المالية» → «إجمالي الإيرادات» is the issued invoices of the period **before VAT** (it counted VAT before F5), and it equals the Sales KPI «الإيرادات» for the same month. A draft counts nowhere: not in the card, the KPI, Customer Service's «آخر فاتورة» or the reports. [Q4]

## What F5 does not do
- The collection is still recorded on the invoice as in phase 0; the receipts ledger «سندات القبض» with required proof, the statement of account and ageing are F6 (built below).
- Credit and debit notes, scrap in both directions, grants and donations are F7 (built below); the revenue reports and the card's drill-down are F8.
- No pro-forma is printed for the customer (Q1 b was not chosen); the customer receives the program's PDF.

## API notes — F5 (`/api/v1/finance/invoices`)

| Route | What |
|---|---|
| `GET /ready?kind=order|contract|ops|initiative&q=` | «جاهز للفوترة» (Finance only) |
| `POST /drafts` | a draft from `source: order|contract|initiative|other` (+ `salesOrderId`, `contractId` + `scheduleEntryIds` or `periodFrom/periodTo`, `initiativeRevenueId`, `opsJobId`, `customerId`/`partyId`, `otherReason`, `lines`) → 201, with `unmatchedMaterials` |
| `PATCH /:id` | edit a draft (`lines`, `dueDate`, `supplyDate`, `notes`, `kind`); 409 once issued or discarded |
| `POST /:id/discard` | `{reason}` |
| `POST /:id/other-decision` | `{decision: approve|reject, note}` — a Finance manager who did not prepare it |
| `POST /:id/issue` | `{externalNumber, issueDateTime, dueDate, pdfAttachmentId?, differenceReason?}` → the number and sequence; 409 `order_invoicing_conflict`, `ops_job_invoiced`, `other_not_approved`, duplicate program number |
| `POST /:id/send` | `{to[], note}` → `{mailto, emailState: draft_unsent, emailMessageId}` |
| `GET /`, `GET /:id`, `GET /:id/document` | as before; `status`, `source` filters; Finance sees drafts, everyone else issued records only |
| `POST /api/v1/sales/quotes/orders/:id/billing-request`, `POST /api/v1/sales/contracts/:id/billing-request` | Sales «طلب فوترة» `{note}` |
| export builder `fin.invoices.register` | filters `{from, to, status, source}` |

The one-call `POST /finance/invoices` (registering an invoice already issued) stays for the Sales tests and samples; it obeys the same unit rule.

## Shared files touched by F5 (outside `modules/finance` and `pages/finance`)

| File | Why |
|---|---|
| `packages/shared/src/schemas/financeRevenue.ts` (new), `index.ts` | the phase-2 invoice statuses, issuers, document types, sources, the draft / issue / send / discard schemas, «جاهز للفوترة» kinds, the seller profile |
| `packages/shared/src/schemas/salesPricing.ts` | the invoice list filters `status` and `source` |
| `packages/shared/src/schemas/finance.ts`, `packages/shared/src/settings.ts` | the two settings `finance.sellerProfile` and `finance.defaultPaymentTermsDays` (empty, provisional) and who edits them |
| `packages/shared/src/notifications.ts` | three notices: «طلب فوترة من المبيعات», «فاتورة بلا مصدر بانتظار اعتمادك», «قرار مدير المالية في فاتورة بلا مصدر» |
| `apps/api/src/modules/sales/billing.ts` (new), `quotes.model.ts`, `contracts.model.ts`, `quotes.routes.ts`, `contracts.routes.ts`, `quotes.service.ts` | Sales' port for «جاهز للفوترة» (orders with a remainder, contracts with done entries, the order or contract of a request) and «طلب فوترة» (a mark on the order or contract, a notice to Finance); the quote page shows the mark and the button |
| `apps/api/src/modules/sales/management.service.ts` | the revenue KPI reads Finance's `revenueFacts` — the same function as the Finance card (Q4) |
| `apps/api/src/modules/sales/sales-s3.test.ts` | the invoice print now says it is the internal copy (Q10) instead of the e-invoicing state |
| `apps/api/src/modules/ops/finance.service.ts` | Operations' port: finished jobs with weights and their materials matched to price items (`Material.salesPriceItemId`) |
| `apps/api/src/modules/sustainability/financePort.ts` (new), `model.ts` | approved initiative revenue without an invoice, and the link to the invoice once issued (`invoiceId`, `invoiceNumber`) |
| `apps/api/src/modules/crm/service.ts` | `customerIdOfParty` — the customer file of a party, for initiative revenue and «أخرى» |
| `apps/api/src/seed.test.ts`, `apps/api/src/seedFinance.ts`, `apps/api/src/seedFinanceRevenue.ts` (new) | the F5 sample in every state and its assertions |
| `apps/web/src/router.tsx`, `shared/layout/AppShell.tsx`, `lib/links.ts` | `/finance/invoices`, `/finance/invoices/ready`, `/finance/invoices/:id`; `/sales/invoices(/:id)` redirects; Finance's nav item renamed «الفواتير الصادرة» plus «جاهز للفوترة»; notification links |
| `apps/web/src/pages/sales/pricing/InvoicesPage.tsx` (removed), `QuotePage.tsx`, `ContractsPage.tsx`, `_data.ts` | the page moved to `pages/finance/InvoicesPages.tsx`; «طلب فوترة» on the order and the contract; links point at the new address |
| `apps/web/src/test/departments.test.ts` | the Finance row carries the three new routes and two nav items (`/sales/invoices` stays as a route) |
| `apps/web/src/locales/ar/common.json` | `fin.inv.*`, `fin.settings.seller.*`, `sales.billing.*`, `nav.finInvoices`, `nav.finInvoicesReady` |
| `docs/SALES_COVERAGE.md` | SAL §18 (10): the page's new address and «طلب فوترة» |

No sample user's role changed in F5, and no grant was added: «إعداد الفواتير» uses the Finance roles' existing `finance.invoices` rights.

### F5 — fixes from the owner's walk (2026-12-03)

1. **The program's PDF is required at issue** — «تسجيل الإصدار» refuses an invoice without the program's PDF («ملف الفاتورة من البرنامج المحاسبي مطلوب — هو فاتورة العميل ونسختها الإلكترونية»). The rule is the setting `finance.invoicePdfRequired`, on by default. Only the executive can switch it off («إعدادات المالية», like the other controls). The one-call `POST /finance/invoices` obeys it too. An invoice issued without it (the phase-0 samples, or while the rule was off) shows «بلا ملف البرنامج» on the list, and there is a filter for it. Its file has «إرفاق ملف البرنامج», which works once, is audited and is written to the history («أُرفق ملف البرنامج لاحقًا»), and afterwards «إرسال» appears. A second attach is refused. [FIN §7 ب; Q1]
2. **«بانتظار اعتمادك» in the inbox** — abdulaziz → «الوارد للمالية»: above the queues, «فواتير وإشعارات بانتظار اعتمادك» lists every «أخرى» draft that waits for him (the sample's «جلسة توعية بيئية للموظفين»), with customer, reason, amount and preparer, each linked to the invoice file. A draft he prepared himself is not listed; shahad's inbox has no such list. [FIN §12; Q3]
3. **«جاهز للفوترة» has every kind** — the sample now leaves:
   - a contract visit of `CNT-…` marked «تمت» and not invoiced (a «عقد» row);
   - a finished sorting job with weights on an approved order of «شركة الخليج للتغليف». It shows on that order's row, step 4: 1,400 kg of cardboard (a material linked to «كرتون») and 250 kg of clothes, listed «أوزان بلا بند في قائمة الأسعار»;
   - a finished job with weights and no order or contract, which is its own «عملية تشغيلية» row (step 3).
4. **A refused form says why** — the top message of a refused form is the first field message, with its line: «الوحدة مطلوبة (البند 1)» instead of «بيانات غير صالحة». This is done once in the core error handler, so every module's forms benefit; zod's own English defaults keep the generic message.
5. **Permission before the body** — every F5 write checks the right before it reads the body. The invoice routes already did; Sales «طلب فوترة» (order and contract) now does too, so a user outside Sales gets 403 whatever they send, never 400.
6. **Two-factor enrolment** — «التحقق الثنائي» starts one enrolment per page. If the start is repeated (React StrictMode in dev, a reload, a second tab), the server returns the same pending key, so the code typed from the key on screen is accepted.

| Route | What |
|---|---|
| `POST /finance/invoices/:id/issue`, `POST /finance/invoices` | 400 `pdfAttachmentId` while `finance.invoicePdfRequired` is on |
| `POST /finance/invoices/:id/pdf` | `{pdfAttachmentId}`: the program's PDF after issue, once; 409 `pdf_already_attached` |
| `GET /finance/invoices?missingPdf=true` | «بلا ملف البرنامج»; each row and file carries `missingPdf`, the file `can.attachPdf` |
| `GET /finance/inbox/meta` | `invoiceApprovals[]`: what a Finance manager decides, other than their own |
| `POST /auth/mfa/enroll/start` | returns the pending key when there is one |

| Shared file | Why |
|---|---|
| `apps/api/src/core/http/errors.ts` | the headline of a refused form is its first Arabic field message (walk point 6) |
| `apps/api/src/core/auth/service.ts`, `auth.test.ts`, `apps/web/src/pages/auth/MfaPage.tsx` | one pending TOTP key per enrolment, claimed atomically; the page starts once (walk point 4) |
| `packages/shared/src/settings.ts`, `schemas/finance.ts`, `schemas/salesPricing.ts`, `schemas/financeRevenue.ts` | `finance.invoicePdfRequired` (an executive control), the `missingPdf` filter, the attach schema |
| `apps/api/src/test/salesFixtures.ts`, `apps/api/src/modules/sales/sales-s3.test.ts` | the fixture registers its invoice with a PDF. S3 switches the rule off for its own figures, and F5 tests the rule |
| `apps/api/src/modules/sales/quotes.routes.ts`, `contracts.routes.ts` | «طلب فوترة» authorizes (`sales.quotes` / `sales.contracts` edit) before validating (walk point 5) |
| `apps/api/src/seedFinanceRevenue.ts`, `seed.test.ts` | the contract visit, the two finished jobs with weights, and the material «كرتون» linked to its price item (sample data only) |
| `.github/workflows/ci.yml` | `timeout-minutes` 20 → 30: the full suite takes 19:54–19:56, and the walk's tests cross 20 |

## Walk — F6: collection (about 20 minutes)

The sample adds four invoices of «شركة الخليج للتغليف» (`PRG-SEED-0002` … `0006`, invented) and their receipts. No ageing buckets and no alert days are seeded: both are the owner's («مؤقت حتى اعتماد المالك»).

1. **«سندات القبض»** — shahad → «المالية» → «سندات القبض» `/finance/receipts`: every sum received, `RCT-…`, its day, customer, amount, method and the invoices it settled; above, «المقبوض / المعكوس / الصافي». The sample has: `TRX-SEED-1001` settling `PRG-SEED-0002` in full and part of `PRG-SEED-0003`; `TRX-SEED-1002` marked «معكوس بالسند …» and its reversal row in red; `TRX-SEED-1003` on the overdue `PRG-SEED-0005`; a receipt «سُجِّل قبل دفتر القبض — بلا إثبات» (a collection recorded inside `PRG-SEED-0006` before the ledger, adopted once); and the Sales sample's two receipts. Search by receipt number, customer, reference or the program's invoice number. [FIN §7 أ; Q5, Q18]
2. **A new receipt** — «سند قبض جديد»: pick the customer (only customers with issued invoices), its open invoices are listed with what remains; type an amount on one or several («كامل المتبقي» fills it). The receipt's amount is the sum of the allocations — nothing unallocated (an advance is refused, «مؤقت»). The day cannot be after today; the proof is required; the receiving account is a label from «إعدادات المالية» → «حسابات الصرف (بالاسم فقط)» (no account number is typed; none is seeded, so the field is hidden until the owner adds labels). An amount above what remains is refused with the remainder; two people collecting the same remainder at once → one is refused («حدّث الصفحة»). [Q5]
3. **From the invoice** — on `PRG-SEED-0003` «تسجيل تحصيل» opens the same new-receipt screen with that invoice pre-allocated. After saving, the invoice shows its collected amount, remainder and state, and the «التحصيل المسجل» table names each receipt. When the last invoice of an order is collected, the Sales order shows «مغلق». [Q5]
4. **The collection state** — `PRG-SEED-0005` is past its due date with part collected: «متأخر», not «محصل جزئياً»; the collected amount is beside it. «محصل بالكامل» when nothing remains; «مستحق» before the date with nothing collected; «محصل جزئياً» before the date with part. [FIN §7 أ; Q12]
5. **Reversal** — shahad opens her own receipt: no «عكس السند». abdulaziz opens it → «عكس السند» with a reason: a new row `RCT-…` «عكس سند قبض» names the receipt it reverses; the original stays as it was, marked «معكوس بالسند …»; the invoice gets the amount back and its state follows; an order that had closed reopens to «مفوتر»; shahad gets «عُكس سند قبض». A receipt is reversed once; a reversal is not reversed; abdulaziz cannot reverse a receipt he recorded himself. [Q5, Q6]
6. **Separation of duties** — «إعدادات المالية» → «فصل المهام: المراجِع والسداد، ومسجل الفاتورة والتحصيل»: «يجوز لمن سجّل الفاتورة أن يسجل تحصيلها» is on (Finance has two people or more — Q6). Switch it off: shahad, who recorded `PRG-SEED-0003`, can no longer record its receipt; abdulaziz can. Switch it back on. [FIN §12; Q6]
7. **«كشف حساب عميل»** — `/finance/statement`, pick «شركة الخليج للتغليف»: الرصيد الافتتاحي (zero from the beginning; give a «من» date to see the earlier movements become the opening balance), then invoices (مدين), receipts (دائن), the reversal (مدين), the running balance, مجموع المدين والدائن and الرصيد الختامي — equal to what remains on the customer's invoices. Each number opens its invoice or receipt. «طباعة الكشف»; «إرسال الكشف» composes a «مسوّدة لم تُرسل» e-mail with `mailto:` (Finance only). [Q13]
8. **Sales reads its own customers** — reem → her customer «شركة الخليج للتغليف» → «كشف الحساب»: the same statement over her own invoices, read-only (no send). On her invoice she sees each collection's amount, date, method and receipt number — not the proof, and not the receipts ledger. majed sees nothing for a customer that is not his. [Q13; FIN §12]
9. **«أعمار الذمم»** — `/finance/ageing`: what remains on issued invoices, «غير مستحق بعد» and «متأخر» only, with the note that the buckets are the owner's. «إعدادات المالية» → «فئات أعمار الذمم (أيام التأخر)» (e.g. 30، 60، 90 to try) splits «متأخر» into «1–30 / 31–60 / 61–90 / أكثر من 90 يوماً»; clear it again afterwards. Group by customer (each name opens its statement), Sales owner or service. The total equals the remainders of the invoices counted. [Q13]
10. **Notices** — «إعدادات المالية» → «تنبيه قبل استحقاق فواتير العملاء (أيام)» is empty, so nothing is told before the date; after the date the daily job tells Finance and the Sales owner once. With days given (e.g. 7), Finance and the Sales owner get «اقتراب موعد استحقاق فاتورة عميل» once per invoice and offset. [FIN §13; Q12]

## What F6 does not do
- No advance (money received before an invoice) and no unallocated remainder: refused until the owner decides («مؤقت»).
- Credit notes, grants, donations and initiative revenue come with F7 (built below).
- The collection reports and the dashboard's receivables card are F8; the period export file gains the receipts in F8.
- No bank reconciliation and no account numbers: the receiving account is a label only (Q5).

## API notes — F6 (`/api/v1/finance`)

| Route | What |
|---|---|
| `GET /receipts?q=&from=&to=&customerId=&invoiceId=` | the ledger with `totals {receivedHalalas, reversedHalalas, netHalalas}` — Finance and the executive |
| `POST /receipts` | `{customerId, amountHalalas, receivedAt (YYYY-MM-DD), method, reference?, proofAttachmentId, accountCode?, allocations[{invoiceId, amountHalalas}], notes?}` → 201; 400 on a sum that is not the allocations', a repeated invoice, another customer's invoice, a credit note, a future day, no proof; 409 `above_remaining` / `allocation_conflict`; 403 for non-Finance and, with `issuerMayCollect` off, for the invoice's recorder |
| `GET /receipts/:id` | the receipt, `reversedBy`, `can.reverse` |
| `POST /receipts/:id/reverse` | `{reason}` → 201 the reversal row; 403 for the recorder and non-managers; 409 once reversed |
| `GET /receipts/customers?q=`, `GET /receipts/open-invoices?customerId=` | the pickers of the new-receipt screen (with the active account labels and whether proof is required) |
| `GET /statement?customerId=&from=&to=`, `GET /statement/document?…` | «كشف حساب عميل» — in the reach of `finance.invoices:view` |
| `POST /statement/send` | `{customerId, from?, to?, recipients[], note?}` → `{mailto, emailState: draft_unsent}` — Finance only |
| `GET /ageing?asOf=&groupBy=customer|owner|service` | «أعمار الذمم» — in the reach of `finance.invoices:view` |
| `POST /finance/invoices/:id/payments` | kept: now a receipt with one allocation (proof required) |

## Shared files touched by F6 (outside `modules/finance` and `pages/finance`)

| File | Why |
|---|---|
| `packages/shared/src/schemas/financeRevenue.ts`, `schemas/finance.ts`, `settings.ts` | the receipt, reversal, list, statement, statement-send and ageing schemas; `finance.sod.issuerMayCollect` (on by default, Q6); three settings — `finance.receiptProofRequired` (on), `finance.receivableAlertDays` and `finance.ageingBucketsDays` (empty, provisional) — edited by the Finance manager |
| `packages/shared/src/numbering.ts` | `RCT` for «سندات القبض» |
| `packages/shared/src/notifications.ts` | «اقتراب موعد استحقاق فاتورة عميل», «عُكس سند قبض» |
| `apps/api/src/modules/sales/orders.service.ts` | `reopenOrder` — a closed order back to «مفوتر» when a receipt on its invoice is reversed (the port beside `markOrderClosed`) |
| `apps/api/src/modules/sales/sales-s3.test.ts`, `apps/api/src/test/salesFixtures.ts`, `apps/api/src/seedSales.ts` | collections recorded in the Sales tests, fixture and sample now carry a proof (Q5) |
| `apps/api/src/seed.test.ts`, `apps/api/src/seedFinanceRevenue.ts` | the F6 sample in every state and its assertions (every invoice's collected amount equals its receipts less reversals) |
| `apps/web/src/pages/sales/CustomerPage.tsx` | «كشف الحساب» on the customer file for whoever reads invoices (Q13) |
| `apps/web/src/router.tsx`, `shared/layout/AppShell.tsx`, `test/departments.test.ts` | five routes (`/finance/receipts`, `/new`, `/:id`, `/finance/statement`, `/finance/ageing`) and three nav items |
| `apps/web/src/locales/ar/common.json` | `fin.rct.*`, `fin.settings.issuerMayCollect`, three `nav.*` |

Customer Service (`modules/cs`) needed no change: its customer file shows «آخر فاتورة» and never the collections or the proof (`cs-c3.test.ts` still passes). No sample user's role changed and no grant was added.

### F6 — fixes from the owner's walk (2026-12-03)

1. **Permission before the body** — `POST /finance/receipts`, `POST /finance/receipts/:id/reverse` and `POST /finance/statement/send` check the Finance role before validating. A user outside Finance gets 403 «سندات القبض من صلاحيات القسم المالي» whatever the body holds, never 400. A reversal by a Finance employee is 403 «يعكس سند القبض مدير المالية» before its reason is read. The services keep their own checks. [FIN §12]
2. **A refused receipt says why** — allocations that do not add up to the amount head the error with «مجموع التوزيع لا يساوي مبلغ السند — يُوزَّع المبلغ كله على فواتير صادرة», and a repeated invoice with «الفاتورة مكررة في التوزيع». The core headline from F5 gives this; the wording of the first message was corrected.
3. The program's PDF rule and the inbox approvals from F5 hold here: the F6 sample issues every invoice with its PDF.

| Shared file | Why |
|---|---|
| `packages/shared/src/schemas/financeRevenue.ts` | the allocation message reworded as a refusal |

## Walk — F7: credit and debit notes, scrap both ways and the other money (about 25 minutes)

The sample adds `PRG-SEED-0007` … `0009`, a credit note `PRG-SEED-CN01` and a debit note `PRG-SEED-DN01` of «شركة الخليج للتغليف», two scrap requests of reem's, a grant instalment and an unnamed donation — all invented. No credit-note reason list and no tax category for grants and donations are seeded: both are the owner's («مؤقت حتى اعتماد المالك»).

1. **A credit note awaiting approval** — abdulaziz → «المالية» → «الفواتير الصادرة» → «المسودات»: a «إشعار دائن» draft on `PRG-SEED-0007` that shahad prepared (half a ton of the two, with its reason). Open it: «على الفاتورة», the reason, and «اعتماد / رفض». shahad on the same draft sees «بانتظار اعتماد مدير مالية لم يُعدّه» and no decision button. abdulaziz approves; shahad issues it like an invoice — the program's number, date and PDF; issuing before approval is refused. [FIN §7 ب; Q7]
2. **A new credit note** — shahad opens an issued invoice (e.g. `PRG-SEED-0003`) → «إشعار دائن»: it starts with the invoice's lines (lower the quantity or price, or keep them all to cancel the invoice). The reason is free text while «إعدادات المالية» → the credit-note reasons («سبب في كل سطر — فارغة حتى يعتمدها المالك») are empty; give it two reasons to try and the field becomes a list (clear it afterwards). A credit note above what is still creditable on the invoice is refused at issue with the room left. The managers who did not prepare it get «إشعار بانتظار اعتمادك». [Q7]
3. **Credit beyond what remains: the customer's credit** — `PRG-SEED-0008` was collected in full (`TRX-SEED-1101`) and then credited in full by `PRG-SEED-CN01`: the invoice keeps its collected amount, shows the credit note in «الإشعارات والتسويات على الفاتورة», and nothing remains. The credit note shows «رصيد العميل الدائن المتاح»: the note's total less 20,000 set against `PRG-SEED-0009` («استُخدم على …») less 10,000 asked back. On `PRG-SEED-0009` the same 20,000 appears as «رصيد دائن من PRG-SEED-CN01» and its remainder is lower with no receipt. «استخدام رصيد العميل» on the credit note sets more against another open invoice of the same customer — never above the credit, never above what remains. [Q7]
4. **The refund** — on `PRG-SEED-CN01` «رد المبلغ» shows «بانتظار الاعتماد» (10,000). abdulaziz → «الوارد للمالية»: a file «رد مبلغ لعميل» under the credit note's number, payable to the customer, its amount read from the note. shahad asked for it, so she cannot approve it; abdulaziz approves; he cannot pay it; shahad cannot pay it either (she asked); jawaher pays it from «المستحقات» with proof, and the note shows «سُدِّد للعميل». A rejection gives the amount back to the customer's credit. «كشف حساب عميل» shows the refund as مدين and «رصيد العميل الدائن». [Q7; FIN §12]
5. **A debit note** — `PRG-SEED-DN01` on `PRG-SEED-0009`: lines required (it adds an amount), approved like a credit note, numbered from the program, then collected by a receipt like an invoice — `TRX-SEED-1102` collected part of it: «محصل جزئياً». [Q7]
6. **Selling scrap** — reem → «طلبات الخدمة»: «سكراب حديد مُباع — نموذج تجريبي» is «تم الاستلام» with its actual weight, the agreed price and «بيع للعميل — يدفع العميل». When Sales agrees a price on any scrap it now chooses the direction («اتجاه السكراب») — the agreement is refused without it. shahad → «جاهز للفوترة» → «سكراب»: the row with its weight; «إعداد مسودة» gives one line in tons at the agreed price; once issued the row leaves the queue and the request shows the invoice number. When a receipt collects the invoice in full the request moves to «تم التحويل» with the amount; reversing the receipt moves it back. [SAL §5.6; OPS §2.2; Q8]
7. **Buying scrap** — «سكراب حديد مشترى — نموذج تجريبي», «شراء من العميل — تدفع الجمعية», sent to Finance: reem sees «بانتظار اعتماد المالية» and no «تسجيل التحويل» (gone for every scrap with a direction, also for the Sales manager). abdulaziz → «الوارد للمالية»: a payable file to «شركة الخليج للتغليف» under the request's own number, with the direction, weight and agreed price as facts, and approval refused («أدخل مبلغ المالية للسكراب أولاً»). shahad types the amount on the review file (only Finance types it); abdulaziz approves → the request is «اعتمدت المالية المبلغ — بانتظار السداد»; shahad pays it with proof → the request is «تم التحويل» and reem is told. [Q8]
8. **Money without an invoice** — shahad → «سجل الإيرادات» `/finance/revenue` → «سند قبض — منحة أو تبرع أو إيراد مبادرة» (`/finance/receipts/other/new`): «منحة» lists accepted grants not yet received in full (`TRX-SEED-1103` received 60,000 of «منحة تجريبية ٣»'s 180,000; more than what is left of the award is refused); «تبرع» with a party from the register, a typed name, or left as «متبرع غير مسمى» (`TRX-SEED-1104`), a purpose and an optional initiative; «إيراد مبادرة» lists approved initiative revenue not invoiced — once received it leaves «جاهز للفوترة» and can no longer be invoiced. Each is a row of «سندات القبض» with proof, reversed the same way. The Sustainability grant file shows «المستلم». [FIN §7 أ, §11; Q9]
9. **«سجل الإيرادات»** — `/finance/revenue`: invoices, credit notes (negative), debit notes and these receipts in one list, by kind, date or search; above, «المفوتر»، «الإشعارات الدائنة»، «منح وتبرعات وإيرادات بلا فاتورة»، «صافي الإيرادات»، «ضريبة المخرجات»، «المحصل»، «المتبقي». A reversed receipt is listed at zero, «معكوس». Read-only, for Finance and the executive (abdullah); a Sales rep is refused. [FIN §7 أ]

## What F7 does not do
- No ZATCA document for a note: credit and debit notes are issued in the cooperative's program, recorded here with its number and PDF (phase 3).
- The credit-note reasons and the tax category of grants and donations are empty until the owner gives them («مؤقت»; DECISIONS lists proposals only); the register shows grants and donations whole, with no VAT split.
- No advance (money before an invoice) — refused as in F6; a customer credit comes only from a credit note.
- The revenue, VAT, collection and ageing reports, the dashboard's receivables card and the export sheets are F8 (built below).

## API notes — F7 (`/api/v1/finance`)

| Route | What |
|---|---|
| `POST /invoices/:id/notes` | `{docType: credit_note|debit_note, reason, details?, lines?}` on an issued invoice → 201 the note's draft (a credit note copies the original's lines when none are given; a debit note needs lines); 400 on a reason outside a filled list; 403 for non-Finance |
| `POST /invoices/:id/other-decision` | kept, now also for notes: `{decision, note?}` by a Finance manager who did not prepare it |
| `POST /invoices/:id/issue` | kept; for a note 409 `note_not_approved` before approval and 409 `credit_above_original` (with `roomHalalas`) |
| `POST /invoices/:id/apply-credit` | `{invoiceId, amountHalalas}` → the credit note; 409 `above_credit` / `above_remaining`; 400 on another customer's invoice |
| `POST /invoices/:id/refund` | `{amountHalalas, note?}` → 201; opens the `customer_refund` Finance file (approved and paid through `/finance/cases/customer_refund/:id/…` with segregation of duties); 409 above the credit or while a refund is open |
| `POST /receipts/other` | `{target: grant|donation|initiative, grantId? | initiativeRevenueId? | donorPartyId?/donorName?/purpose?/initiativeId?, amountHalalas, receivedAt, method, reference?, proofAttachmentId, accountCode?, notes?}` → 201; 409 `above_awarded` / `above_remaining` |
| `GET /receipts/other-targets` | accepted grants with what is left, approved initiative revenue open for receipt, initiatives for a donation |
| `GET /revenue?kind=&from=&to=&q=&customerId=` | «سجل الإيرادات» with `totals` — Finance and the executive |
| `POST /sales/requests/:id/transition` | `agree_price` now requires `payload.direction` (`buy|sell`); `send_to_finance` only for buying; `record_transfer` 403 on a directed scrap |

## Shared files touched by F7 (outside `modules/finance` and `pages/finance`)

| File | Why |
|---|---|
| `packages/shared/src/schemas/financeRevenue.ts`, `schemas/finance.ts`, `settings.ts` | note, credit-apply, refund, other-receipt and revenue-register schemas; the `scrap` source of «جاهز للفوترة»; the `customer_refund` source type; `finance.creditNoteReasons` (empty, provisional, edited by the Finance manager); `sales.scrapTransferRoles` now defaults to the Finance roles and refuses Sales roles (Q8) |
| `packages/shared/src/numbering.ts` | `CRN`, `DBN` |
| `packages/shared/src/notifications.ts` | «إشعار بانتظار اعتمادك», «قرار على إشعار», «رد مبلغ لعميل» |
| `packages/shared/src/schemas/salesRequests.ts`, `apps/api/src/modules/sales/requests.model.ts`, `requests.service.ts`, `workflows.ts` | the scrap direction chosen with the agreed price; buying goes to Finance (`transfer_approved` «اعتمدت المالية المبلغ — بانتظار السداد», workflow version 2); Sales' own «تسجيل التحويل» closed on a directed scrap (Q8) |
| `apps/api/src/modules/sales/financePort.ts`, `apps/api/src/modules/sales/scrapFinance.ts` (new) | buying scrap as a payable Finance file, its payment moving the request; selling scrap's rows, invoice link and transfer status — the Sales service functions Finance calls (no cross-module model import) |
| `apps/api/src/modules/sales/sales-s2.test.ts`, `apps/api/src/modules/ops/ops-o1.test.ts`, `ops-o2.test.ts` | `agree_price` now carries a direction; `record_transfer` is refused on a directed scrap |
| `apps/api/src/modules/sustainability/model.ts`, `financePort.ts`, `grants.service.ts` | `receivedHalalas` on initiative revenue; the grants and revenue open for a receipt; received revenue leaves «جاهز للفوترة»; the grant file shows what was received (Q9) |
| `apps/api/src/seed.test.ts`, `apps/api/src/seedFinanceRevenue.ts` | the F7 sample in every state and its assertions (an invoice's remainder is its total less cash less credits) |
| `apps/web/src/pages/sales/requests/RequestDetailPage.tsx`, `_data.ts` | the direction on «الاتفاق على السعر»; the scrap's direction, invoice and transferred amount on the request |
| `apps/web/src/pages/sustainability/GrantsPages.tsx` | «المستلم» on a grant |
| `apps/web/src/router.tsx`, `shared/layout/AppShell.tsx`, `test/departments.test.ts` | `/finance/receipts/other/new`, `/finance/revenue` and the nav item «سجل الإيرادات» |
| `apps/web/src/locales/ar/common.json` | `fin.note.*`, `fin.rct.other.*`, `fin.rev.*`, the scrap direction, three notification types |

No sample user's role changed and no grant was added: notes use `finance.invoices`, the refund file uses the Finance case rights of phase 1.

### F7 — fixes from the owner's walk (2026-12-03)

1. **«الإشعارات الدائنة والمدينة»** — abdulaziz or shahad → «الفواتير الصادرة» → the fourth tab. It lists every credit and debit note with its number, the program's number, its type, its original invoice (a link), customer, reason, date, amount and state: «مسودة بانتظار الاعتماد», «مسودة معتمدة — بانتظار الإصدار», «مسودة مرفوضة», «صادر» or «مستبعد». A note's draft waits for a Finance manager from the moment it is saved, so «مسودة» is the first three; the state filter has «كل المسودات» for them together. Filter by type (دائن / مدين) and by state. A note's draft also shows under «المسودات», marked «إشعار دائن — على PRG-…», and a discarded one under «المسودات المستبعدة». Sales reads issued notes only. [FIN §7 ب; Q7]
2. **«بانتظار اعتمادك»** — abdulaziz → «الوارد للمالية»: the notes waiting for him sit beside the «أخرى» drafts, as «إشعار دائن — على PRG-SEED-0007» with reason, amount and preparer. A note he prepared himself is not listed (another manager decides it). [FIN §12; Q7]
3. **Credit settled is shown** — on `PRG-SEED-0009` (INV-2026-00012), after `CRN-2026-00001` was set against it:
   - the list and the invoice file show «المحصَّل» 0.00, «المسوّى بإشعار دائن» 20,000.00 («منه بإشعار دائن CRN-… — ليس تحصيلًا نقديًا») and «المتبقي» 49,000.00, so total = collected + settled by credit + remaining and «محصل جزئياً» matches the numbers;
   - the same line is on the internal copy;
   - the statement shows «منه بإشعار دائن …» under the invoice's reference, and its total is in `creditSettledHalalas`;
   - the Excel register has the columns «المسوّى بإشعار دائن» and «الإشعارات الدائنة». [FIN §7 أ، ب]
4. **Permission before the body** — `POST /finance/receipts/other` checks the Finance role before validating: 403 outside Finance, never 400. [FIN §12]
5. The F7 tests and sample issue every note with the program's PDF (the F5 rule).

| Route | What |
|---|---|
| `GET /finance/invoices?docType=note|credit_note|debit_note&noteState=…` | the notes tab; each row carries `noteState`, `noteStateAr`, `originalInvoiceId`, `originalExternalNumber` |
| `GET /finance/invoices?status=draft|discarded` | Finance's drafts tabs now include the notes' drafts |
| `GET /finance/invoices`, `GET /finance/invoices/:id` | `creditSettledHalalas` on every invoice |
| `GET /finance/statement` | `creditSettledHalalas` and `creditNotes` on an invoice row; `creditSettledHalalas` in the totals |
| `GET /finance/inbox/meta` | `invoiceApprovals[]` now holds the notes too: `kind` `credit_note|debit_note`, `original`, `originalId` |

| Shared file | Why |
|---|---|
| `packages/shared/src/schemas/financeRevenue.ts` | `INVOICE_NOTE_STATES`, their Arabic names and `invoiceNoteState()` |
| `packages/shared/src/schemas/salesPricing.ts` | `docType` (with `note`) and `noteState` on the invoice list query |
| `apps/web/src/locales/ar/common.json` | `fin.inv.tabs.notes`, `fin.inv.notes.*`, `fin.inv.creditSettled*`, `fin.rct.statement.settledByCredit` |

---

## Walk — F8: the reports, the dashboard and the export file (about 15 minutes)

No new sample: F8 reads what F5–F7 seeded. Set the period to this year so every sample invoice and receipt is inside it.

1. **The dashboard** — abdulaziz → «المالية» → the dashboard, period «هذه السنة». «إجمالي الإيرادات» is before VAT: the issued invoices and debit notes less the credit notes (`PRG-SEED-CN01` and the issued half-ton credit note count negative). Click it: «سجل الإيرادات» opens on «من الفواتير والإشعارات فقط», and its «صافي الإيرادات قبل الضريبة» and count equal the card. Its two lines open their own lists with the same totals: «منح وتبرعات وإيرادات بلا فاتورة» (`TRX-SEED-1103`, `TRX-SEED-1104`) and «المحصل في الفترة (سندات القبض)». reem's manager sultan → «المبيعات» → the dashboard: the revenue KPI shows the same figure (one revenue function). [FIN §2; DECISIONS §30 Q4]
2. **«المستحقات»** — the card now has «على العملاء» and «منها متأخر على العملاء» beside the suppliers' lines; «على العملاء» opens «أعمار الذمم» with the same total. The age buckets are empty («مؤقت حتى اعتماد المالك»), so every late amount sits in one line «متأخر» until the owner gives them. [FIN §2, §7 أ]
3. **The fifteen reports** — «التقارير» `/finance/reports`: the list is in the spec's order — the revenue, outgoing invoices and collection reports sit where §9 puts them — then «تقرير العملاء», «تقرير أعمار الذمم» and «سجل الفواتير الصادرة». A new filter «العميل» (contains). Pick «تقرير الإيرادات»: one row per invoice, note, grant, donation and initiative receipt, before VAT with VAT and total beside it; a credit note is negative. «تقرير الفواتير الصادرة»: the program's number, the original of a note, the collection state. «تقرير التحصيل»: per customer and Sales owner — receipts, collected, average days to collect, overdue, remaining. Each one previews, goes to Excel and prints. [FIN §9]
4. **VAT** — «تقرير ضريبة القيمة المضافة»: «مدخلات» (phase 1) and now «مخرجات» by tax category and rate, the credit notes negative, then «الفرق (إرشادي)». It is an indication; the return is filed from the accounting program. A department filter shows the input side only. [FIN §9; Q6]
5. **Projects, monthly, annual** — «تقرير المشاريع» now has «الإيرادات» and «المحصل»: a contract's invoices under the contract, an initiative's invoice or receipt under the initiative, a grant's receipt under the grant («منحة تجريبية ٣» shows 60,000). «التقرير الشهري / السنوي»: «الإيرادات قبل الضريبة», «إيرادات بلا فاتورة» on its own column, «المحصل من العملاء». [FIN §9]
6. **Who sees which** — abdullah (executive) sees every report. sultan (Sales manager) sees the five revenue-side reports, over his department's invoices only; no grant or donation. hind (Marketing manager) keeps her department's expense reports and gets no revenue report, and the summaries show her no revenue columns. reem (rep) has no report page. [FIN §12]
7. **The export file** — shahad → «ملف التصدير للبرنامج المحاسبي»: the preview now counts four things — expenses, payments, «فواتير وإشعارات», «سندات قبض». Create the file: the Excel has four sheets, and each one is also a CSV. «الإيرادات»: one row per invoice line, the program's number, a credit note negative. «سندات القبض»: one row per allocation (invoice, grant, donation, initiative). Creating again for the same period is refused (nothing new). Reverse a receipt (abdulaziz, a receipt he did not record), then create again: the new file holds only the reversal, negative. [DECISIONS §29 Q1, §30 Q15]
8. **Sustainability** — an approved initiative revenue now shows «التحصيل» in «إيرادات المبادرات» and the tile «المحصل (من المالية)»: the amount and state that Finance collected (through the invoice or a receipt), never the receipt, the proof or the payer. [SUS §13; FIN §11]

## What F8 does not do
- No ZATCA return and no output-VAT filing: the VAT report is an indication beside the program, which files (phase 3 or the program).
- The age buckets, the receivable alert days and the tax category of grants and donations stay empty («مؤقت حتى اعتماد المالك»); the reports show «غير مستحق بعد» / «متأخر» until the buckets exist.
- No external account codes in the export file (DECISIONS §29 Q1 — open).
- Weekly reports are the same reports over a week's period («هذا الأسبوع»); there is no separate weekly resource.

## API notes — F8

| Route | What |
|---|---|
| `GET /export/resources` | adds `fin.report.revenue`, `fin.report.outgoing`, `fin.report.collection`, `fin.report.customers`, `fin.report.ageing`, `fin.invoices.register` — permission `finance.revenueReports` (`all` for Finance and the executive, `department` for the Sales manager) |
| `POST /export` | `filters` gains `customer` (contains, Arabic-normalised) on every `fin.report.*` |
| `GET /finance/revenue?side=invoiced|other` | the dashboard card's line; `totals.count` added; all totals before VAT |
| `GET /finance/dashboard` | «إجمالي الإيرادات» from the register, with its two lines; «المستحقات» adds «على العملاء» |
| `GET /finance/ledger-exports/preview`, `POST /finance/ledger-exports` | add `revenueCount`, `receiptCount`, `revenueHalalas`, `receivedHalalas`; 409 when nothing of the four is new |
| `GET /finance/ledger-exports/:id/file?format=csv&sheet=revenue|receipts` | the two new sheets (Excel has all four) |
| `GET /sustainability/revenue` | each approved revenue gains `collection {collectedHalalas, remainingHalalas, stateAr}`; `totalCollectedHalalas` |

## Shared files touched by F8 (outside `modules/finance` and `pages/finance`)

| File | Why |
|---|---|
| `packages/shared/src/schemas/finance.ts`, `schemas/financeRevenue.ts` | the `customer` report filter, the revenue report list and the spec's order of all fifteen, the four export sheets, `side` on the register query; `FIN_REPORTS_PHASE_2` removed (they exist now) |
| `apps/api/src/modules/sales/roles.ts` | `finance.revenueReports` view/export, department scope, for the Sales manager — the department's invoices (FIN §12, SAL §15) |
| `apps/api/src/modules/sustainability/financePort.ts` | initiative and grant labels for «تقرير المشاريع» (no cross-module model import) |
| `apps/api/src/modules/sustainability/outcomes.service.ts` | what Finance collected of an approved initiative revenue, read from Finance's `share.ts` |
| `apps/web/src/pages/sustainability/OutcomesPages.tsx`, `_data.ts` | the «التحصيل» column and the «المحصل (من المالية)» tile |
| `apps/web/src/shared/layout/AppShell.tsx` | «التقارير» shows for whoever has a Finance report — the Sales manager included |
| `.github/workflows/ci.yml` | `timeout-minutes` 20 → 30: the full suite took 19:54 on `finance-f6` and 19:56 on `finance-f7`, and the F8 run was cancelled at 20 minutes in `pnpm test` (no test failed) |
| `apps/web/src/locales/ar/common.json` | the customer filter, the revenue-side hint, the four export sheets, the register's line, the Sustainability column; the «phase 2» note removed |

Grants added through the baseline (never-seeded resources only): `finance.revenueReports` for the Finance roles and the executive (`all`) and the Sales manager (`department`). No sample user's role changed.

### F8 — after the owner's walk (2026-12-03)

The walk's fixes belong to F5–F7 and come here by merge. F8 changed only its test, which now issues its credit note with the program's PDF (the F5 rule). Its reports, dashboard and export file read the same invoices. The register's two new columns («المسوّى بإشعار دائن», «الإشعارات الدائنة») come from F7.
