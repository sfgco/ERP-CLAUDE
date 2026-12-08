# Legal Affairs [LEG] — demo walk

Slices (docs/LEGAL_PLAN.md §10, approved in DECISIONS §33): **l1** the request, the request page, «البريد الصادر» through the mail adapter, settings · **l2** the officer's review, reply and completion, the inbound port with its dev simulator, «ردود غير مطابقة» · **l3** «تعديل وإعادة إرسال» with «سجل التعديلات» · **l4** the archive search, «ملخص الطلبات القانونية», the two registers, «تأخر الرد القانوني». Built on the stacked branches `legal-l1` → `legal-l4`; **not merged before the owner's walk**.

Answers a)–d) are the owner's (2026-12-07); everything else is «مؤقت حتى اعتماد المالك» (DECISIONS §33).

**Checked by the owner, not by automation:** the owner asked that their browser is not driven. The steps below were built on the API tests, an API walk with the sample logins on this folder's servers (§ «What the API check covered» at the end), the web build and the source tests. The owner walks the screens.

## Run it
```bash
cd ../erp-1-legal
git switch legal-l4                     # the last slice holds all four
pnpm install && pnpm seed && pnpm dev   # API http://localhost:5100 · web http://localhost:5300 · DB eayni_legal
```
`pnpm seed` never touches what is already there; on a database seeded before a slice it adds that slice's samples.

**No representative address is seeded.** It is the owner's value (an empty setting), so the seeded requests' mails show «لم يُرسل: لا يوجد عنوان للممثل القانوني». Step 3 of the walk sets an invented address (`lawyer@example.com`) the way the legal manager would.

Sample logins (password `Sample12345!`, sample data only; **every name, entity, subject, file and address in the sample is invented**; «الحوكمة» and «تطوير الأعمال» exist in the demo seed only — answer b). **None of these logins needs two-factor authentication**: no Legal role, sender or executive role is in «الأدوار التي يُلزم فيها التحقق الثنائي». Only the seed's admin account (`system_admin`) enrols it, and it is not needed for the walk.

| Login | Who | Role | What to look at |
|---|---|---|---|
| `layan@eayni.local` | مديرة الشؤون القانونية | manager of «الشؤون القانونية» → `legal_manager` by implication | everything in «الشؤون القانونية»; the only one who changes «إعدادات الشؤون القانونية» |
| `maha@eayni.local` | الموظفة القانونية | member of «الشؤون القانونية» → `legal_officer` (answer a) | every request, «البريد الصادر», «ردود غير مطابقة», the simulator, the reply inside the platform, the registers |
| `bassam@eayni.local` | مدير الحوكمة | manager of a sending department | sends; sees every request of «الحوكمة»; edits and resends his employee's request |
| `ziad@eayni.local` | موظف الحوكمة | employee of a sending department | sends; sees his own requests only |
| `raghad@eayni.local` | موظفة تطوير الأعمال | employee of a sending department | sends; sees her own only — not ziad's |
| `jawaher@eayni.local` | موظفة المالية | employee of «المالية», no Finance role | sends from «المالية» |
| `haya@eayni.local` | موظفة الموارد البشرية | employee of «الموارد البشرية», no HR role | sends from «الموارد البشرية» |
| `reem@eayni.local` | موظفة المبيعات | Sales employee | no «الشؤون القانونية» group; the API refuses with the reason |
| `abdullah@eayni.local` | الإدارة التنفيذية | `executive` | **no** «الشؤون القانونية» group; the API refuses with the reason (answer d) |

The seed leaves five requests (numbers `LEG-2026-00001` … `00005` in this order): ziad «مراجعة عقد توريد حاويات مع مورد تجريبي» (مرسل) · raghad «استشارة حول مذكرة تفاهم مع جهة شريكة تجريبية» (عاجل, قيد المراجعة) · jawaher «مراجعة خطاب مطالبة مالية لعميل تجريبي» (يتطلب تعديلًا, maha's reply) · haya «مراجعة مسودة لائحة العمل عن بعد» (مكتمل, maha's final reply) · bassam «صياغة اتفاقية عدم إفصاح نموذجية» (عاجل, مرسل). One mail from an unregistered sender waits in «ردود غير مطابقة».

## Walk — l1: sending and «البريد الصادر» (about 10 minutes)

1. **Menu** — maha and layan → group «الشؤون القانونية»: «ملخص الطلبات القانونية», «الطلبات القانونية», «البريد الصادر», «ردود غير مطابقة», «تقارير الشؤون القانونية», «إعدادات الشؤون القانونية». ziad, bassam, raghad, jawaher and haya → «ملخص الطلبات القانونية», «الطلبات القانونية», «طلب قانوني جديد». maha has no «طلب قانوني جديد»: Legal receives, it does not send. reem and abdullah have no group. [LEG §1.4; answer d]
2. **Send** — ziad → «طلب قانوني جديد»: نوع الطلب (مراجعة عقد / استشارة قانونية / صياغة عقد / مراجعة خطاب / أخرى — «أخرى» asks for a description), عنوان الطلب, تفاصيل الطلب, المرفقات, الأولوية (عادي / عاجل). The number, the department, the requester's name and the date are the system's: the form shows them read-only («يُعطى عند الإرسال», «الحوكمة», ziad's own name, today). Send it empty: every field says in Arabic what is missing; a title or details of one or two letters says it is too short («عنوان الطلب قصير: 3 أحرف على الأقل»). Fix a field and its message goes at once; the banner goes when no message is left. With the fields filled the page opens on the new request, «مرسل», and its mail: «لم يُرسل: لا يوجد عنوان للممثل القانوني». maha and layan are told «طلب قانوني جديد»; the request's own log says «لم يُرسل البريد: لا يوجد عنوان للممثل القانوني». [LEG §1, §2, §3]
3. **The representative's address (owner's value)** — layan → «إعدادات الشؤون القانونية» → «البريد الإلكتروني للممثل القانوني» → `lawyer@example.com` → حفظ (the group says «مؤقت حتى اعتماد المالك»). maha can read the settings but every «حفظ» answers «إعدادات الشؤون القانونية لمدير الشؤون القانونية». «الإدارات التي ترسل طلبات قانونية» is a list of the org chart's departments by name with a box each (الحوكمة, تطوير الأعمال, المالية, الموارد البشرية ticked; «الشؤون القانونية» is not offered: it receives). The other settings — «بريد الشؤون القانونية الذي تُرسل منه الطلبات», «تنبيه الطلب القانوني بلا رد (أيام عمل حسب الأولوية)», «الحد الأعلى لحجم مرفق الطلب القانوني (ميغابايت)» — stay as shipped. No help text carries an internal reference.
4. **Send again** — maha → ziad's request → «إرسال البريد إلى الممثل القانوني مرة أخرى»: a new mail row «إعادة إرسال البريد» → «أُرسل»; the earlier row stays as it was (a mail is never changed). [plan §3.3]
5. **«البريد الصادر»** — maha → `/legal/outbox`: every mail out with its request number, kind, address, date and delivery. The page says the dev outbox is in use (no real mail leaves this machine). Open the mail: the subject carries the number and the reply token `R-XXXXXXXX`; the body has the request's fields and its files. ziad's request page shows the mail state but **not** the token — nor any other `R-XXXXXXXX` a mail attached from «ردود غير مطابقة» may carry. Numbers never break across lines, and the address, the time and «النسخة n» each stay whole in their line. [answer c]
6. **Who sees what** — raghad → «الطلبات القانونية»: her own request only; ziad's request by its address answers «الطلب القانوني غير موجود». bassam: every request of «الحوكمة» (ziad's and his own). maha: all five departments' requests with the filters (القسم, النوع, الحالة, الأولوية, من/إلى تاريخ الإرسال, المفتوحة فقط). [answer d]

## Walk — l2: the reply (about 15 minutes)

7. **Start the review** — maha → bassam's NDA request (مرسل) → «بدء المراجعة» → «قيد المراجعة». bassam is told. The button is gone on a request that is not «مرسل».
8. **The representative replies (dev simulator)** — maha → ziad's request → «محاكاة رد من الممثل القانوني». The dialog is prefilled with From `lawyer@example.com` and the subject with the number and the token. Write a reply, attach a file, send. The request moves from «مرسل» to «قيد المراجعة», its correspondence shows «رد الممثل القانوني» with the file; ziad and bassam are told «وصل الرد القانوني على طلبك». The simulator is refused in production with the reason: real replies arrive through the association's mailbox once IT names it (CLAUDE.md open decisions). [answer c; LEG §1.2, §3]
9. **Unmatched replies** — simulate again, this time with From `someone@example.com` → the mail does not reach the request; maha is told «رد قانوني لم يُطابق أي طلب». Simulate once more with the right From but the token removed from the subject → «لا تحمل الرسالة رقم الطلب ورمز الرد». maha → «ردود غير مطابقة»: each mail with its reason (المرسل ليس من عناوين الممثل القانوني / لا تحمل الرسالة رقم الطلب ورمز الرد / رقم الطلب غير موجود / رمز الرد لا يطابق الطلب). Open one → «إرفاق بطلب» with the request number (an unknown number answers «لا يوجد طلب قانوني بالرقم …») → it joins the request as «إرفاق رد من «ردود غير مطابقة»». Open another → «استبعاد» needs a reason. A decided mail cannot be decided again: «الرسالة «أُرفق بطلب» ولا تُقرَّر مرة أخرى». **Nothing is attached automatically.** «كل الرسائل الواردة» shows the decided ones too. The seeded mail from `unknown.sender@example.com` is there to start with. [answer c]
10. **The officer's reply inside the platform** — maha → raghad's MOU request → «الرد القانوني» → «نص الرد», a file, «نتيجة الرد»: «رد دون تغيير الحالة» / «يتطلب تعديلًا (الرد هو التعديلات المطلوبة)» / «مكتمل (الرد هو الرد النهائي)» → «حفظ الرد وإبلاغ الإدارة». With «يتطلب تعديلًا» raghad is told and the request waits for her edit. [answer a; Q16]
11. **Complete** — maha → ziad's request (it has the representative's reply) → «مكتمل». On a request with no reply the button is not offered; the API says «لا يكتمل الطلب قبل وجود رد قانوني…». A completed request is final: every step answers «الطلب … «مكتمل»، والحالة نهائية…». A late representative reply is still attached, with the note «وصل الرد بعد اكتمال الطلب؛ بقيت الحالة «مكتمل»». [LEG §3; Q10]

## Walk — l3: edit and resend (about 5 minutes)

12. **«تعديل وإعادة إرسال»** — jawaher → her letter request (يتطلب تعديلًا) → «تعديل وإعادة إرسال»: the form is prefilled with the current version; her files stay unless removed. Send it with «التعديلات» empty → «اذكر التعديلات التي أُجريت». With it: version 2, «مرسل», maha told «طلب قانوني معدّل أُعيد إرساله», and the mail «إرسال النسخة المعدلة» goes out with the same number and token (if the address is set). [LEG §1.5, §1.6, §3]
13. **«سجل التعديلات»** — the request page lists version 2 (الحالية) and version 1 with its own text and files; both files open, none can be deleted («الملف جزء من سجل مؤرشف ولا يُحذف»). Replies are counted on the version they answer. [LEG §1.6]
14. **Who edits** — bassam can edit ziad's request (his department's manager); maha cannot («تعديل الطلب وإعادة إرساله للإدارة المرسلة: مقدم الطلب أو مدير إدارته»); a completed request cannot be edited.

## Walk — l4: archive, summary, registers (about 5 minutes)

15. **Search** — maha → «الطلبات القانونية» → search a word from version 1 of jawaher's letter, a word from a reply, or a number: the request is found. raghad searching the same word finds nothing outside her circle. [LEG §1.8]
16. **«ملخص الطلبات القانونية»** — maha: counts by state, by sending department and by type, «عاجلة مفتوحة», «ردود غير مطابقة تنتظر القرار»; each tile opens the filtered list. ziad: his own counts; bassam: his department's. No KPI, target or average — the spec names none (Q19).
17. **«تقارير الشؤون القانونية»** — maha → «سجل الطلبات القانونية» and «سجل المراسلات القانونية»: field picker, period, department, type, state; «معاينة», «تنزيل Excel», «صفحة للطباعة». The correspondence register carries no message text and no file names. ziad, bassam and abdullah have no registers. [plan §7.3]
18. **«طلب قانوني بلا رد»** — layan → «تنبيه الطلب القانوني بلا رد (أيام عمل حسب الأولوية)» (empty by default, owner's value) → e.g. 5 for عادي and 2 for عاجل. The daily job then tells Legal («طلب قانوني بلا رد») once per version about an open request with no legal reply since its last send. While empty, nothing is sent. [Q20]

## After the owner's walk (2026-12-07)

The owner walked every flow and refusal above in the browser and named eight points; all are fixed on `legal-l4` (DECISIONS §33 «after the walk», `docs/LEGAL_COVERAGE.md` «The owner's walk»):
1. «الإدارات التي ترسل طلبات قانونية» — boxes by department name instead of codes; the API refuses an unknown or inactive code, and Legal itself, in Arabic.
2. Help texts — no «(DECISIONS §33 Q5)» or «(Q20)» on screen; the references stay in the code.
3. «تقارير الشؤون القانونية» → «معاينة» — the table scrolls inside its card; a request number never wraps, in any Legal table, subject, mail body or title.
4. Mixed lines — the reply card's sender address, time and «النسخة n», and the times in «ردود غير مطابقة» and «البريد الصادر», are isolated pieces; Legal shows one date-time format.
5. Messages — reem opening a Legal page reads who the requests are for; sending keeps the sending message. One or two letters in a text field read «… قصير: 3 أحرف على الأقل», an empty one «… مطلوب».
6. A refused form — each field's message goes as soon as the field is valid, the banner when none is left.
7. «طلب قانوني جديد» — «اسم مقدم الطلب» shows the signed-in user's name (read-only; the server still takes it from the account).
8. The department's «المراسلات» — every `R-XXXXXXXX` is masked, not only the request's own token.

## Refusals to try (each answers with its reason)

| Who | What | Answer |
|---|---|---|
| abdullah (executive), the system admin | any Legal page or API | 403 — Legal is for Legal and the sending department only (answer d) |
| reem (Sales) | «الطلبات القانونية», «ملخص الطلبات القانونية» or any other Legal page | 403 «الطلبات القانونية للشؤون القانونية والإدارات المرسلة فقط: الحوكمة وتطوير الأعمال والمالية والموارد البشرية» |
| reem (Sales) | sending (API) | 403 «إرسال الطلبات القانونية متاح لإدارات الحوكمة وتطوير الأعمال والمالية والموارد البشرية فقط» |
| layan | «الإدارات التي ترسل طلبات قانونية» with a code that names no active department (API) | 400 «الإدارة «…» غير موجودة في الهيكل التنظيمي أو غير نشطة» |
| maha | «نص الرد» of one letter | 400 «نص الرد قصير: 3 أحرف على الأقل» |
| a Sales or Operations department manager | «طلب قانوني جديد» | 403 — his department is not a sending department |
| maha | «طلب قانوني جديد» | 403 — sending is for the four departments |
| raghad | ziad's request by its address | 404 «الطلب القانوني غير موجود» |
| maha | «حفظ» in the settings | 403 «إعدادات الشؤون القانونية لمدير الشؤون القانونية» |
| ziad | «بدء المراجعة», «الرد القانوني», «مكتمل», «ردود غير مطابقة» | 403 «… للموظف القانوني» |
| maha | «تعديل وإعادة إرسال» | 403 «تعديل الطلب وإعادة إرساله للإدارة المرسلة: مقدم الطلب أو مدير إدارته» |
| maha | «مكتمل» (API) before any reply | 409 «لا يكتمل الطلب قبل وجود رد قانوني…» |
| anyone | any step on a «مكتمل» request | 409 «الطلب … «مكتمل»، والحالة نهائية…» |
| maha | a file over «الحد الأعلى لحجم مرفق الطلب القانوني» (when set) | 400 with the limit |
| anyone | deleting a file of a request or of a reply | 409 «الملف جزء من سجل مؤرشف ولا يُحذف» |

## What the API check covered
On 2026-12-07, against this folder's own servers (API 5100, web 5300, database `eayni_legal`, branch `legal-l4`), after `pnpm seed`, with the sample logins over HTTP — the same calls the screens make. 78 checks, 77 passed on the first run; the one miss was the check, not the API (it expected the token field absent; the API sends `replyToken: null` to a sender and no token text anywhere in the sender's view), and the check was corrected. Covered:

- **Who has a place (answer d):** every walk login signs in without two-factor; `meta` per person (Legal: place and officer, no sending; the senders: place and sending; reem and abdullah: no place); reem and abdullah refused on the requests, the summary and sending, with the reason; maha refused sending («الشؤون القانونية تستقبل الطلبات القانونية وترد عليها…»).
- **Send (l1):** the empty form → «اختر نوع الطلب» and an Arabic message per missing field; «أخرى» without its words refused; ziad's request with a file → 201, «مرسل», `LEG-2026-00006`, «الحوكمة» and his name from the account; «لم يُرسل: لا يوجد عنوان للممثل القانوني» while the address is empty; the token hidden from ziad; raghad 404 outside her circle; bassam (his manager) reads it and its file; abdullah 403 on the request and its file.
- **Settings and the outbox:** maha refused saving a setting; a wrong address refused in Arabic; layan sets an invented address; maha «إرسال مرة أخرى» → «أُرسل» and «البريد الصادر» shows both rows, the first unchanged; ziad refused both.
- **Replies (l2):** a simulated reply from the representative with the number and token → matched, «مرسل» → «قيد المراجعة», ziad told, bassam reads the reply's file; ziad refused the simulator; an unknown sender, a mail without the token and a wrong token → «ردود غير مطابقة» with their reasons; attach to an unknown number refused; attach by number works once (the second time 409); discard needs a reason.
- **The officer's steps:** bassam refused «بدء المراجعة»; «مكتمل» refused before any legal reply; start the review once (the second time 409); a reply without text refused; maha completes ziad's request; on «مكتمل» the complete, reply and send-again are refused with the reason; a late reply is attached and the state stays.
- **Edit and resend (l3):** maha refused (the requester or his manager only); ziad 404 on jawaher's request; a resend without «التعديلات» refused; jawaher's resend → version 2, «مرسل», mailed with the same number and token; «سجل التعديلات» keeps version 1 with its file; deleting a request's file refused; a «مكتمل» request refused.
- **Archive, summary, registers (l4):** search finds words of version 1 with Arabic normalisation, finds by number, and stays in raghad's circle; the summary's tiles equal the lists they open (Legal: total 8, «مرسل» 3, unmatched 2) and ziad's counts his own; both registers preview for Legal (8 and 16 rows), ziad and abdullah refused; a wrong alert-days value refused in Arabic.
- **Left as found for the owner:** the representative address was emptied again at the end (an owner value). The walk's own requests stay in the database as «فحص المسار: …» (`LEG-2026-00006` onward) beside the five seeded ones; nothing was deleted.

The walk script is not part of the repository; the same flows and refusals are covered by the API tests (`legal-l1.test.ts` … `legal-l4.test.ts`, `legal-walk.test.ts`).
