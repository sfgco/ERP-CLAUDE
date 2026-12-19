# Sustainability: plan for the reviewer's notes

Written 2026-12-16 on `sustainability-review-plan`, in the existing worktree `erp-1-sustainability`, from `origin/main` at `afbfc8e`, and synced with `main` at `6f395f7` before the owner's rulings were written in. The folder already existed, so `pnpm wt:new` was not run: by the owner's choice the branch was created inside it from the latest `origin/main`, and nothing was deleted, re-seeded or changed in its database. Sources: the reviewer's notes on the department «التنمية المستدامة والشراكات», written on staging (§0); the owner's written description of the eight images that came with them; `docs/SPECS.md` (SUS in full; SAL §4.1, CS §6.8, FIN §3, §4, §7 and §8, EP §9.1, MKT §9 where the notes touch them); `docs/DECISIONS.md`; `docs/SUS_PLAN.md`, `docs/SUS_COVERAGE.md` and `docs/SUS.md`; `docs/EP_REDESIGN_PLAN.md`; `docs/SALES_REVIEW_PLAN.md`; and the Operations plan `docs/OPS_REVIEW_PLAN.md` on `origin/ops-review-plan` (`530f676`), not on `main`.

**Status: ruled by the owner on 2026-12-16, and recorded as `docs/DECISIONS.md` §43.** The owner decided not to send the questions to the reviewer and ruled all twenty-three himself (§5): every recommendation of the plan, except Q18, which is **(a)**, not (b). His rulings on the reviewer's questions are «مؤقتة حتى تمشيها المراجِعة على رابط التجربة»: each becomes final when she walks its card (§11). Every value stays empty until the owner gives it. **Nothing is built**: no slice starts before the owner says so (§8). This branch changes no product code, no setting and no seed; its files are this plan and `docs/DECISIONS.md` (§43, and dated notes on §26 Q13 and §40 «The menu»). The portal plan `docs/EP_REDESIGN_PLAN.md` is not edited: what this plan asks of it is written in §12.

**The images were not seen.** The notes came with eight images. None reached the session; the owner described each one in writing, and §0.2 keeps that description. No person's name and no number from the images is written in this plan: where an image shows a target or a total, the plan says that it does, not what it is.

**How today's screens were read.** From the code on `main`: the menu (`apps/web/src/shared/layout/AppShell.tsx`), the pages under `apps/web/src/pages/sustainability/`, the routes, services, roles and ports under `apps/api/src/modules/sustainability/`, the parts of Operations, Finance and Governance the notes touch (`modules/ops/visits.service.ts`, `modules/ops/weights/`, `modules/finance/revenue.service.ts`, `modules/finance/reads.ts`, `modules/governance/meta.ts`, `modules/governance/actuals.ts`), the one target store (`core/targets/`), the settings (`packages/shared/src/settings.ts`), the Arabic locale and the sample accounts of `docs/STAGING_TESTING.md`. No screen was opened in a browser: the reviewer walks staging at the end (§11).

**What was read of DECISIONS.** §26, §28, §30, §34, §36, §40 and §42 in full; §25 (the shared calendar), §27 (Q10, the organization types), §29 (Finance's department side) and §31–§33 and §35 by their relevant answers; the rest by keyword search (sector, agreement, revenue, target, menu, photos, attachments). Nothing else touches the notes.

**Conventions.** Each part of a note is marked:

- **exists** — on `main` today; the plan only says where.
- **change** — exists and is altered.
- **new** — does not exist.
- **remove** — leaves a menu or a screen; nothing is deleted from the data.

**Four rules run through the plan.**

1. **One record per real thing.** An entity is one party of the party master with a Sustainability profile (DECISIONS §26 Q9). An initiative is Sustainability's record, and Operations' visits and weights are Operations' records about it (§28 Q1, Q8). Shortening the menu joins screens, never records.
2. **The server is the source of truth.** Every rule below is enforced in the API; a screen only hides what the API refuses.
3. **Financial figures outside Finance are read-only** (golden rule 5). Revenue in a Sustainability page or report is Finance's figure, read through a function Finance exports, or «—».
4. **Nothing is deleted from history.** A changed list leaves the old values on the records that carry them; targets, notes and documents are versions.

**Screens.** Nine cards, S1–S9, one per change a note asks for. S1–S8 are in §3; S9 (the menu outside the department) is in §12, for the portal plan. Each card is «قبل / بعد / ما تتحقق منه المراجِعة» in Arabic and uses the sample accounts of `docs/STAGING_TESTING.md`: `ahmed` (the department's manager), `dana` (its employee), `khalid`, `fahad` and `omar` (Operations), `shahad` and `abdulaziz` (Finance), `abdullah` (the executive).

## 0. The notes, verbatim

### 0.1 The notes

Written by the reviewer on staging. The owner believes she was signed in as the department's manager (image 1).

```text
اهلًا أ/ سعود 
قسم التنمية
إضافة:  جمعية أهلية 
جمعية غير اهلية 
قطاع حكومي 
قطاع خاص 
قطاع عام 
هنا توضيح ماهو ملف الوثيقة و النسخة الموقعة ؟؟
توضيح الفرق بين الجهات و المبادرات و التطوع والخ.. في حال كلها تجمع نقطة واحدة نرغب برفعها في جهة واحدة. 
نرجو عدم التكرار وتقليص الخيارات 
الإيرادات - 
الإيرادات مثل هذي المعلومات ، وحيث يعرفون برضو المستهدف حقهم وكم حققو منه وكم متبقي على تحقيق المستهدف.
هنا في الـERB  - نبغى الاكسل يشبه التقرير حق البرنامج.من غير الاثر البيئي..
إلغاء هذه الخانات فقط الاحتفاظ بما يخص قسم التنمية - هذه صلاحيات كثير وخانات كثير ليس بحاجة إليها.. مع الاحتفاظ بالارشيف الالكتروني - و وجود خانة استلام صور من التشغيل عند الزيارة او ماشابة وإمكانية رفع مستند للتشغيل عند طلب زيارة او ما شابه.
```

### 0.2 The eight images, as the owner described them

The owner's description, without names or numbers:

1. **The menu of the account she used**, most likely the department's manager. Outside the department's own group it shows:
   - «الحوكمة والرقابة»: الملاحظات الرقابية، المستهدفات، مهامي من الحوكمة، إشعاراتي من الحوكمة.
   - «تطوير الأعمال»: إشعاراتي من تطوير الأعمال.
   - «المالية»: لوحة التحكم المالية، العهد، الطلبات المالية، كشوف الفواتير المجمعة، الموظفون المفوضون، التقارير المالية، الأرشيف الإلكتروني.
   - «الموارد البشرية»: دليل الموظفين، الهيكل التنظيمي، سجل الحضور، أرصدة الإجازات، الإجراءات الإدارية.
   - «لوحة التحكم المالية» and «الأرشيف الإلكتروني» are highlighted. The image goes with «إلغاء هذه الخانات».
2. **An Excel template, «التقرير الشهري لقسم التنمية»**:
   - The head: السنة · الشهر · المسؤول · الفترة الزمنية للتقرير (من – إلى).
   - The columns: البند · المستهدف الشهري · المحقق الفعلي · نسبة الإنجاز · «تفاصيل المواد» (نوع المواد · الوزن · الإيراد) · موقع الشاهد · ملاحظات.
   - The rows:
     - «التوعية والمبادرات»: a target, an actual and a percentage, with the materials ملابس، ورق وكرتون، أجهزة، بلاستيك.
     - «الفعاليات المجتمعية»: an annual target, written in its title.
     - «الشراكات المجتمعية»: a target, an actual and a percentage.
     - «أوزان الجمعيات»: ملابس، ورق وكرتون، أجهزة, each with its weight and revenue.
     - «أوزان بقية الجهات»: the same materials.
     - «الإيراد الشهري»: a total.
3. **The page «تقرير الاستدامة السنوي»** on staging:
   - Cards: المواد المحولة عن المرادم، المبادرات المنجزة، الشراكات الفعالة، قيمة المنح والدعم المستقطب.
   - Sections: «الكميات حسب نوع المادة»، «الأثر البيئي» (it says no impact factor is approved)، «المبادرات»، «الشراكات والمنح».
   - A button «صفحة للطباعة (PDF)».
4. **The page «إيرادات المبادرات»**:
   - Cards: إجمالي الإيراد المعتمد، المحصل من المالية، بانتظار الاعتماد، مبادرات منجزة.
   - A table: اسم المبادرة، الجهة المستفيدة، تاريخ الإنجاز، الوزن المستلم، الإيراد، الحالة.
   - It goes with the note on «الإيرادات».
5. **The department's menu**, sixteen entries: الصفحة الرئيسية للقسم، المبادرات، طلبات إتلاف المواد مجاناً، الشراكات والمسؤولية المجتمعية، مذكرات التفاهم والاتفاقيات، المنح والدعم، الوارد من خدمة العملاء، الجهات، التطوع، الخطة التشغيلية والاستراتيجية، تقرير الاستدامة السنوي، لوحة مؤشرات الأداء، التقارير والأوزان، معاملات الأثر البيئي، الشهادات، إيرادات المبادرات.
6. **The page «الجهات»**: a search box, filters by sector and by region, and a table (اسم الجهة، القطاع، المنطقة، المسؤول).
7. **The page «مذكرات التفاهم والاتفاقيات»**:
   - Tabs: الشراكات، مذكرات التفاهم والاتفاقيات، المنح والدعم، الوارد من خدمة العملاء، الجهات.
   - Filters by state.
   - On each card: «ملف الوثيقة»، «النسخة الموقعة»، «إنهاء الاتفاقية».
8. **The form «تسجيل جهة»**: اسم الجهة، رقم السجل التجاري، الرقم الموحد، القطاع (حكومي، قطاع خاص، غير ربحي)، المنطقة، المدينة، المسؤول وأرقامه، الملاحظات.

## 1. Reading of the notes

The notes are split into eight, in their order.

| N | The note | Image | Reading |
|---|---|---|---|
| N1 | «إضافة: جمعية أهلية / جمعية غير اهلية / قطاع حكومي / قطاع خاص / قطاع عام» | 6, 8 | The sector list of an entity. «إضافة» can mean the five replace today's three, or join them (Q1); «قطاع عام» may or may not differ from «قطاع حكومي» (Q2). |
| N2 | «هنا توضيح ماهو ملف الوثيقة و النسخة الموقعة ؟؟» | 7 | What the two buttons on an agreement's card are, and how the screen says so. |
| N3 | «توضيح الفرق بين الجهات و المبادرات و التطوع والخ.. في حال كلها تجمع نقطة واحدة نرغب برفعها في جهة واحدة.» | 5, 7 | Two asks: say what each record is; and if they all meet at one point, enter them in one place. «في جهة واحدة» reads «in one place»; the point they meet at is the entity. Read as: one page per entity that gathers everything about it, and one way in to register something new (Q6). Never as one record for all of them. |
| N4 | «نرجو عدم التكرار وتقليص الخيارات» | 5, 7 | The department's menu has sixteen entries, five of which are also tabs of one page. Fewer entries, no entry twice (Q7). |
| N5 | «الإيرادات مثل هذي المعلومات ، وحيث يعرفون برضو المستهدف حقهم وكم حققو منه وكم متبقي على تحقيق المستهدف.» | 4 | Keep the revenue page's facts and add the target, the achieved part and what remains (Q8, Q9). |
| N6 | «هنا في الـERB - نبغى الاكسل يشبه التقرير حق البرنامج.من غير الاثر البيئي..» | 2, 3 | In DECISIONS §42 Q14 «ERB القديم» was the previous program; «هنا في الـERB» reads as this system. «التقرير حق البرنامج» is either the template of image 2 or the annual page of image 3 (Q10). «من غير الاثر البيئي» fits image 3 better, since the template has no impact row; the template is the department's own monthly format. The owner ruled both (Q10 (c)). |
| N7 | «إلغاء هذه الخانات فقط الاحتفاظ بما يخص قسم التنمية - هذه صلاحيات كثير وخانات كثير ليس بحاجة إليها.. مع الاحتفاظ بالارشيف الالكتروني» | 1 | The Governance, Business Development, Finance and HR groups leave the manager's menu, except «الأرشيف الإلكتروني». The owner reads the highlight of «لوحة التحكم المالية» as the page that was open, not as a wish to keep it: she asked to keep only the archive (Q18 (a)). The menu outside the department is the portal plan's (DECISIONS §40), so N7 is carried to §12. |
| N8 | «و وجود خانة استلام صور من التشغيل عند الزيارة او ماشابة وإمكانية رفع مستند للتشغيل عند طلب زيارة او ما شابه.» | — | Two asks: a place on the initiative that shows the photos Operations takes at the visit; and a way to give Operations a document with a visit request. «أو ما شابه» covers the free destruction request, which also goes to Operations (Q21, Q22). |

## 2. Today's map on `main`

### 2.1 Who is who

- **The department's manager** carries `sustainability_manager` (`modules/sustainability/roles.ts`) and the platform's `department_manager` role. Sample account: `ahmed`.
- **The department's employee** carries `sustainability_staff`. Sample account: `dana`.
- **Operations** has no Sustainability grant: it acts on initiatives and destruction requests through its own intake and visits (DECISIONS §26 Q1, §28 Q1).
- **Finance** records and approves initiative revenue through the thin Finance stage (§26 Q5, §30 Q9); no Sustainability role writes revenue.
- **The executive** reads everything in the department and approves agreements (§26 Q7); for the executive the entry «مذكرات التفاهم والاتفاقيات» is labelled «اعتماد اتفاقيات الشراكات».

### 2.2 The department's group of the menu (image 5)

Sixteen entries (`sustainabilityItems`, `AppShell.tsx`). The manager and the employee both see all sixteen: each entry is shown by a view grant, and both roles hold every one of them department-wide (`roles.ts`).

| # | Entry | Address | Shown by | Remark |
|---|---|---|---|---|
| 1 | الصفحة الرئيسية للقسم | `/sustainability` | initiatives: view | The six SUS §5 options as buttons, counters, «الزيارات القادمة» |
| 2 | المبادرات | `/sustainability/initiatives` | initiatives: view | SUS §5 option 1 |
| 3 | طلبات إتلاف المواد مجاناً | `/sustainability/destruction` | destruction: view | SUS §9; not one of the six options |
| 4 | الشراكات والمسؤولية المجتمعية | `/sustainability/partnerships` | partnerships: view | SUS §5 option 2; a page with five tabs |
| 5 | مذكرات التفاهم والاتفاقيات | `/sustainability/agreements` | agreements: view | **Also a tab of 4** |
| 6 | المنح والدعم | `/sustainability/grants` | grants: view | **Also a tab of 4** |
| 7 | الوارد من خدمة العملاء | `/sustainability/leads` | leads: view | **Also a tab of 4** |
| 8 | الجهات | `/sustainability/partners` | entities: view | **Also a tab of 4**; not one of the six options |
| 9 | التطوع | `/sustainability/volunteering` | volunteering: view | SUS §5 option 3 |
| 10 | الخطة التشغيلية والاستراتيجية | `/sustainability/plans` | plans: view | SUS §5 option 5 |
| 11 | تقرير الاستدامة السنوي | `/sustainability/annual-report` | reports: view | Part of SUS §5 option 4 |
| 12 | لوحة مؤشرات الأداء | `/sustainability/dashboard` | dashboard: view | Part of option 4; the manager sets targets here |
| 13 | التقارير والأوزان | `/sustainability/reports` | receipts: view | Part of option 4; Excel and PDF of the weights |
| 14 | معاملات الأثر البيئي | `/sustainability/impact` | impact: view | Part of option 4 |
| 15 | الشهادات | `/sustainability/certificates` | certificates: view | Part of SUS §5 option 6; links to 16 |
| 16 | إيرادات المبادرات | `/sustainability/revenue` | revenue: view | Part of option 6; links to 15 |

**What repeats.** Entries 5–8 are also the tabs of entry 4 (image 7). Entries 11–14 are one SUS §5 option, «التقارير ومؤشرات الأداء». Entries 15 and 16 are one option, «الشهادات والإيرادات». The home page already shows the six options of SUS §5 as buttons.

### 2.3 The other groups the manager sees (image 1)

Each one is shown by a rule of the platform, not by a Sustainability grant:

| Group | Entry | Shown to the Sustainability manager because | What it shows him |
|---|---|---|---|
| الحوكمة والرقابة | الملاحظات الرقابية | Governance's meta answers (`govMeta.data`) | The notes addressed to his department. Hidden outside Governance by DECISIONS §42 Q25, after EP1 |
| | المستهدفات | `targetsReader`: a department manager reads and changes his own department's targets (§34 a, g4) | The same targets he sets on «لوحة مؤشرات الأداء» (entry 12), from the same store |
| | مهامي من الحوكمة · إشعاراتي من الحوكمة | Governance's meta answers | His Governance tasks and notices. They go to «مهامي» and «الإشعارات» (§40 Q27) and reach the manager as notifications (§42 Q42) |
| تطوير الأعمال | إشعاراتي من تطوير الأعمال | BD's meta answers | BD's notices. They go to «الإشعارات» as «إشعارات رسمية» (§40 Q27) |
| المالية | لوحة التحكم المالية | A department manager may raise financial requests (FIN §3, EP §9.1) | «طلبات قسمك المالية حسب حالتها، وما اعتُمد ودُفع له في الفترة» — his department only |
| | العهد · الطلبات المالية · كشوف الفواتير المجمعة | The same | His department's custodies, requests (FIN §3) and batch statements (FIN §4) |
| | الموظفون المفوضون | He may send requests | Who prepares drafts for him. Leaves the menu, reached from «الطلبات المالية» (§42 Q26) |
| | التقارير المالية | Finance's report grant and the export grant | «تعرض التقارير بيانات القسم الذي تديره فقط» |
| | الأرشيف الإلكتروني | The same as the dashboard | His department's archived financial documents |
| الموارد البشرية | دليل الموظفين | `department_manager` | His department's employees |
| | الهيكل التنظيمي | `department_manager` | Hidden for department managers by §42 Q27, after EP1 |
| | سجل الحضور · أرصدة الإجازات | attendance and leave: view, department scope | His department's attendance and leave balances |
| | الإجراءات الإدارية | disciplinary actions: view, department scope | His department's actions, read-only |

The portal plan (DECISIONS §40) already moves the team's pages into «لوحة تحكم الفريق»: نظرة عامة · طلبات الفريق · الفريق · تقارير الانتداب · حضور الفريق · تقييم الفريق. Department managers keep the doors `/purchase-requests` and `/financial-requests`.

### 2.4 What the employee sees

`dana` sees the department's sixteen entries. What she may do on them is narrower: she cannot set targets, edit lists or impact factors, issue certificates or export reports. She sees no Finance, Governance or HR group except what every employee has; she adds entities, initiatives, destruction requests, partnerships, agreement drafts, grants and volunteering, and edits her own.

### 2.5 Server scope

Every Sustainability read is department-wide (`scope: 'department'`); the executive reads all. Operations' visits are read by field staff for their own and their team's visits, by the Operations desk, and by Finance. **Nobody in Sustainability can open a visit**: `ops/visits.service.ts` `load` answers 404 to anyone else.

## 3. Note by note

### 3.1 N1 — the sectors of an entity

**What the note asks.** The sector list: جمعية أهلية، جمعية غير أهلية، قطاع حكومي، قطاع خاص، قطاع عام.

**Today.**

- The list is the setting `sustainability.sectors` («قطاعات الجهات»), provisional (DECISIONS §26 Q13), default «حكومي / قطاع خاص / غير ربحي» from SUS §1 («الجهات الحكومية والقطاع الخاص والقطاع غير الربحي»).
- The form «تسجيل جهة» (image 8) and the filter on «الجهات» (image 6) read it. The API checks the value against the list when an entity is created or edited (`assertListValue`), and stores it as plain text on the entity's profile (`susEntities.sector`).
- **It is Sustainability's own list.** The party master (FIN §8) has no sector: its «نوع الجهة» is the role (عميل / مورد / كليهما, and «شريك» for Sustainability). The customer file has its own list, `crm.organizationTypes` («حكومي / خاص / عام», SAL §4.1), and the lead another, `crm.leadEntityTypes` (CS §6.8). DECISIONS §27 Q10 kept those two apart.
- So changing the setting changes no other department, and needs no code.
- **What needs code is the entities already registered.** They keep the text they were saved with. After the change, the form would refuse to save an old entity until a new sector is picked, and the filter would not offer the old values.

| The note | Today | Mark | What is missing |
|---|---|---|---|
| Five sectors | Three, provisional | **change** | The setting's value (the owner's or the reviewer's, Q1, Q2) |
| Entities already registered | Stored text | **change** | Their old value shown as such, and a way to move them to the new list (Q3) |
| Other lists | Customer and lead lists apart | exists | Nothing, unless the owner joins them (Q4) |

**What the plan recommends.**

- The five sectors as the reviewer wrote them, replacing today's three (Q1 (a)); «قطاع عام» kept beside «قطاع حكومي» (Q2 (a)). The value is entered in the platform's settings; it is not written in the code or the seed. It stays «مؤقت حتى اعتماد المالك».
- **No silent rewrite.** An entity whose sector is not on the list shows its value with the mark «قيمة سابقة», on its page, in the table and as a filter value. Editing it asks for a sector from the list. The values that match one to one, «حكومي» to «قطاع حكومي» and «قطاع خاص» to «قطاع خاص», move in one audited repair the owner approves. The entities marked «غير ربحي» are listed for the manager, who picks one of the two association sectors for each; nothing guesses which (Q3).
- The customer and lead lists stay as they are (Q4).

> **S1 — قطاعات الجهات** · `/sustainability/partners`, «تسجيل جهة» · slice SR1 · ruled: Q1–Q3
>
> **قبل:** في نموذج «تسجيل جهة» القطاع واحد من ثلاثة: حكومي، قطاع خاص، غير ربحي. والفلتر في صفحة «الجهات» بالقيم نفسها.
>
> **بعد:** القطاع واحد من خمسة: جمعية أهلية، جمعية غير أهلية، قطاع حكومي، قطاع خاص، قطاع عام. الجهة المسجلة سابقاً بقطاع خارج القائمة يظهر قطاعها بعلامة «قيمة سابقة» إلى أن يُختار لها قطاع جديد. وتظهر لمدير القسم قائمة الجهات التي تحتاج اختيار قطاع.
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب dana: «الجهات» ← «تسجيل جهة»: قائمة القطاع فيها الخمسة فقط.
> 2. فلتر القطاع في «الجهات» يعرض الخمسة، ويعرض القيم السابقة ما بقيت جهة تحملها.
> 3. بحساب ahmed: جهة كانت «غير ربحي» تظهر في قائمة «جهات تحتاج اختيار قطاع». يختار لها «جمعية أهلية» فتختفي من القائمة، ويظهر التغيير في سجل الجهة باسمه ووقته.
> 4. بيانات العميل في المبيعات لم تتغير: نوع الجهة فيها كما كان.

### 3.2 N2 — «ملف الوثيقة» and «النسخة الموقعة»

**What the note asks.** What the two buttons are.

**Today** (`/sustainability/agreements`, image 7).

- An agreement or MoU is written as a draft with its file; the manager sends it for approval and the executive approves it or returns it (§26 Q7). An approved document is never edited: a change is a new version («إصدار جديد») that goes through approval again.
- **«ملف الوثيقة»** downloads the document's file: the text as prepared and approved. The button is on every card, whatever its state.
- **«النسخة الموقعة»** downloads the scan of the signed document. It is uploaded at «توقيع», after approval, and the sign dialog refuses to proceed without it. The button appears only once the agreement is signed.
- The page's subtitle explains the approval, not the two files.

| The note | Today | Mark | What is missing |
|---|---|---|---|
| What each file is | Two labels, no explanation | **change** | Clear labels and one line under each |

**What the plan recommends.** New labels (Q5 (b)): «الوثيقة قبل التوقيع» and «الوثيقة بعد التوقيع». One line under the buttons says what each is, and before signing the second shows «لم تُرفع بعد — تُرفع عند التوقيع» instead of being absent. No file, version or state changes.

> **S2 — ملف الوثيقة والنسخة الموقعة** · `/sustainability/agreements` · slice SR1 · ruled: Q5
>
> **قبل:** في بطاقة كل اتفاقية زر «ملف الوثيقة»، وبعد التوقيع فقط زر «النسخة الموقعة»، دون توضيح للفرق بينهما.
>
> **بعد:** الزران «الوثيقة قبل التوقيع» (النص كما أُعدّ واعتُمد) و«الوثيقة بعد التوقيع» (صورة الوثيقة الموقعة من الطرفين). تحتهما سطر يشرح كلاً منهما. وقبل التوقيع يظهر مكان الثاني «لم تُرفع بعد — تُرفع عند التوقيع».
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب ahmed: اتفاقية «بانتظار الاعتماد» تعرض «الوثيقة قبل التوقيع»، ومكان الثانية «لم تُرفع بعد».
> 2. اتفاقية موقعة تعرض الزرين، وكل زر ينزّل ملفه.
> 3. «إصدار جديد» لاتفاقية معتمدة ما زال يعمل كما كان، والإصدار السابق محفوظ.

### 3.3 N3 — what each record is, and one place for an entity

**What the note asks.** The difference between entities, initiatives, volunteering and the rest; and if they all meet at one point, to enter them in one place.

**What each one is** (SUS and DECISIONS §26):

| Record | What it is | Linked to an entity | Spec |
|---|---|---|---|
| الجهة | An outside organization: a party with a Sustainability profile (sector, region, contacts) | — | SUS §2.2, §6.1; §26 Q9 |
| المبادرة | A collection of materials at an entity, sent to Operations for a visit, with weights, photos and revenue | Yes, required | SUS §6 |
| طلب إتلاف مجاني | Free destruction of an entity's materials, sent to Operations | Yes, required | SUS §9 |
| الشراكة | A cooperation with an entity: feasibility, owner, action plan, review every six months | Yes | SUS §2.2 |
| مذكرة التفاهم / الاتفاقية | The document of a partnership, approved by the executive, with versions | Yes | SUS §2.2; §26 Q7 |
| المنحة والدعم | Funding applied for or received, with its funder | Yes, the funder | SUS §2.2 |
| فرصة التطوع | An opportunity registered on the national volunteering platform | No: it has a platform and the departments involved | SUS §12 |
| الوارد من خدمة العملاء | Leads Customer Service refers to Sustainability | Through the customer file | CS §6.8 |

The point they meet at is the entity: everything but volunteering is linked to one. **Merging them into one record would lose their states and their routes** (an initiative goes to Operations, an agreement to the executive, a grant to Finance), so the plan joins them on screen only.

**Today.** The entity's page (`/sustainability/partners/:id`) shows its data, its contacts, a card «النشاط» with the number of initiatives and destruction requests (each a link to the filtered list) and the weight received, and its log. Partnerships, agreements, grants and certificates are not on it. Each record is created from its own page; there is no single «new» button.

| The note | Today | Mark | What is missing |
|---|---|---|---|
| What each record is | Not said anywhere on screen | **new** | One line per record type on the department's home |
| One place per entity | Two counters on the entity page | **change** | Every record linked to the entity, listed on its page |
| One way in | A create button per page | **new** | «تسجيل جديد» that asks the type |

**What the plan recommends** (Q6 (c)).

- **The entity page gathers everything about the entity**, read from Sustainability's own records and from the one weights store: initiatives, destruction requests, partnerships with their agreements, grants it funds, weights by material, certificates. Each line opens its record, and nothing is copied. From the page, «تسجيل جديد لهذه الجهة» opens any of these forms with the entity filled in.
- **One «تسجيل جديد» on the department's home** asks which type (initiative, destruction request, entity, partnership, grant, volunteering opportunity) and opens its form. The existing buttons stay.
- **One line per type on the home page** says what each record is, in the words of the table above.

> **S3 — صفحة الجهة و«تسجيل جديد»** · `/sustainability`, `/sustainability/partners/:id` · slice SR2 · ruled: Q6
>
> **قبل:** صفحة الجهة فيها بياناتها وجهات الاتصال وعدد مبادراتها وطلبات الإتلاف والوزن المستلم. الشراكات والاتفاقيات والمنح والشهادات ليست عليها، ولكل نوع زر إنشاء في صفحته فقط.
>
> **بعد:** صفحة الجهة تعرض كل ما يخصها: مبادراتها وطلبات الإتلاف وشراكاتها واتفاقياتها ومنحها وأوزانها حسب المادة وشهاداتها، وكل سطر يفتح سجله. فيها زر «تسجيل جديد لهذه الجهة». وفي الصفحة الرئيسية للقسم زر «تسجيل جديد» يسأل عن النوع، وسطر يشرح كل نوع.
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب dana: صفحة جهة لها مبادرة وشراكة ومنحة تعرض الثلاث، وكل سطر يفتح صفحته.
> 2. «تسجيل جديد لهذه الجهة» ← «مبادرة»: نموذج المبادرة مفتوح والجهة معبأة.
> 3. «الصفحة الرئيسية للقسم» ← «تسجيل جديد» ← «شراكة»: نموذج الشراكة.
> 4. لم يُحذف أي سجل، وأعداد المبادرات والشراكات في صفحاتها كما كانت.

### 3.4 N4 — fewer entries, nothing twice

**What the note asks.** No repetition, and fewer options.

**Today.** §2.2: sixteen entries; four are also tabs of «الشراكات والمسؤولية المجتمعية»; four belong to one SUS §5 option and two to another.

**What the plan recommends** (Q7 (a)). The menu follows SUS §5: the home page, the six options in their order, and «الجهات» as its own entry because N3 makes its page the place where everything about an entity meets. Eight entries instead of sixteen:

| # | Entry | Tabs inside | Was |
|---|---|---|---|
| 1 | الصفحة الرئيسية للقسم | — | 1 |
| 2 | الجهات | — | 8 |
| 3 | المبادرات | المبادرات · طلبات إتلاف المواد مجاناً | 2, 3 |
| 4 | الشراكات والمسؤولية المجتمعية | الشراكات · مذكرات التفاهم والاتفاقيات · المنح والدعم · الوارد من خدمة العملاء | 4–7 |
| 5 | التطوع | — | 9 |
| 6 | التقارير ومؤشرات الأداء | التقرير الشهري (S6, new) · لوحة مؤشرات الأداء · التقارير والأوزان · تقرير الاستدامة السنوي · معاملات الأثر البيئي | 11–14 |
| 7 | الخطة التشغيلية والاستراتيجية | — | 10 |
| 8 | الشهادات والإيرادات | الإيرادات · الشهادات | 15, 16 |

- Every address stays and opens its page on its tab, so no link, notification or bookmark breaks. Each tab shows to whoever may see it today, by the same grants.
- For the executive, «اعتماد اتفاقيات الشراكات» stays reachable: the portal plan says where the executive's approvals sit.
- The department's group is written once, in the menu config EP1 creates (DECISIONS §40), never against the `AppShell.tsx` lines EP1 replaces.

> **S4 — قائمة القسم** · the department's group of the menu · slice SR3 · ruled: Q7 (a)
>
> **قبل:** ست عشرة خانة، منها أربع تظهر أيضاً تبويبات في صفحة «الشراكات والمسؤولية المجتمعية».
>
> **بعد:** ثماني خانات: الصفحة الرئيسية للقسم، الجهات، المبادرات، الشراكات والمسؤولية المجتمعية، التطوع، التقارير ومؤشرات الأداء، الخطة التشغيلية والاستراتيجية، الشهادات والإيرادات. وما خرج من القائمة صار تبويباً في صفحته.
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب ahmed: القائمة ثماني خانات بهذا الترتيب.
> 2. «المبادرات» فيها تبويب «طلبات إتلاف المواد مجاناً»، و«التقارير ومؤشرات الأداء» فيها التبويبات الخمسة.
> 3. رابط قديم، مثل إشعار لمبادرة أو رابط «إيرادات المبادرات»، يفتح الصفحة نفسها على تبويبها.
> 4. بحساب dana: القائمة نفسها، وما لا تملك صلاحيته لا يظهر لها.

### 3.5 N5 — revenue: target, achieved, remaining

**What the note asks.** Keep the facts of «إيرادات المبادرات» (image 4), and show the department's target, how much of it was achieved, and how much remains.

**Today** (`/sustainability/revenue`, `outcomes.service.ts`).

- The cards «إجمالي الإيراد المعتمد», «المحصل من المالية», «بانتظار الاعتماد», «مبادرات منجزة», and a table of the completed initiatives with the entity, the completion date, the weight received, the revenue and its state.
- The figure is Finance's: `shahad` records it and `abdulaziz` approves it (§26 Q5, §30 Q9); no Sustainability role writes revenue (golden rule 5).
- The API accepts a year, but the page has no period control and shows everything.
- **There is no revenue target.** Sustainability's measures in the one target store (§34 a) are the five of SUS §3: tons diverted, CO₂e avoided, active partnerships, grants value, awareness beneficiaries. The manager sets them on «لوحة مؤشرات الأداء», and they are versioned with reason and editor.
- **Two figures exist for initiative revenue.** The page's «إجمالي الإيراد المعتمد» adds the amounts Finance approved. Finance's own revenue register, which the executive and Sales read (§30 Q4, §42 Q10), counts an invoice drafted from an initiative by its issue date, and initiative revenue without an invoice by the date Finance records its receipt.

| The note | Today | Mark | What is missing |
|---|---|---|---|
| The page's facts | Four cards and a table | exists | A period control |
| The target | No revenue measure | **new** | A measure «إيرادات المبادرات» in the one store, its value empty (Q8) |
| Achieved | Two figures | **change** | One figure, Finance's (Q9) |
| Remaining | — | **new** | Target − achieved |

**What the plan recommends.**

- **A new measure «إيرادات المبادرات»** in the one target store, monthly, kept in halalas and shown in riyals, set by the Sustainability manager on «لوحة مؤشرات الأداء» like the other five, and read by Governance and the executive through the store. **Its value stays empty** until the manager or the owner enters it (Q8). A longer period is the sum of its months, marked when months are missing, as §42 Q7 rules for Sales.
- **«المحقق» is Finance's figure** (Q9 (a)): Finance's register for initiatives, read through one function Finance exports (slice FIN-s). It is the figure Finance and the executive see, so the department and the executive never hold two numbers for one month. The page keeps «إجمالي الإيراد المعتمد» as it is, and says which figure counts toward the target.
- **«المتبقي»** = target − achieved. When achieved passes the target it reads «تجاوز المستهدف بـ…». With no target the target and the remainder show «—» and nothing is coloured.
- **A period control** on the page: a month, a quarter, the year, or «من شهر – إلى شهر», as §42 Q5 rules for Sales.

> **S5 — مستهدف الإيرادات والمتبقي** · `/sustainability/revenue`, `/sustainability/dashboard` · slices SR4, FIN-s · ruled: Q8, Q9
>
> **قبل:** في «إيرادات المبادرات» أربع بطاقات وجدول المبادرات المنجزة، دون مستهدف ودون اختيار للفترة.
>
> **بعد:** فوق البطاقات اختيار الفترة (شهر، ربع، سنة، أو من شهر إلى شهر)، وثلاث بطاقات جديدة: «المستهدف»، «المحقق»، «المتبقي على المستهدف» مع نسبة الإنجاز. المحقق رقم المالية نفسه. ويضع مدير القسم مستهدف الإيرادات الشهري في «لوحة مؤشرات الأداء» مع سبب كل تعديل.
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب ahmed: «لوحة مؤشرات الأداء» ← «إيرادات المبادرات» ← مستهدف لهذا الشهر، فيُطلب سبب عند تعديله لاحقاً.
> 2. «إيرادات المبادرات» لهذا الشهر: المستهدف كما وُضع، والمحقق، والمتبقي = المستهدف − المحقق.
> 3. بحساب shahad ثم abdulaziz: تسجيل إيراد مبادرة منجزة واعتماده، ثم تسجيل المالية لاستلامه. يتغير «المحقق» عند ahmed بالمبلغ نفسه.
> 4. شهر بلا مستهدف: المستهدف والمتبقي «—».
> 5. بحساب dana: ترى الأرقام ولا تستطيع تعديل المستهدف ولا الإيراد.

### 3.6 N6 — the Excel like «the program's report», without the impact

**What the note asks.** An Excel that looks like «التقرير حق البرنامج», without the environmental impact. Which report is meant is Q10; the plan covers both.

**Today.**

- **«التقارير والأوزان»** (`/sustainability/reports`): weights by material, entity, initiative, region, day, month or year, with a date filter and an Excel or PDF export of chosen columns (the platform's export). It has no target, revenue or notes.
- **«تقرير الاستدامة السنوي»** (image 3): cards, quantities by material, the impact section, initiatives, partnerships and grants, and a print page for PDF. No Excel.
- **No page follows the template of image 2.**
- **What the template needs that no record holds:**
  - A monthly target for «التوعية والمبادرات», «الشراكات المجتمعية» and the annual «الفعاليات المجتمعية»: none of the three is a measure today (Q11–Q13).
  - A split between associations and other entities: no field says which entity is an association, unless the sectors of N1 do (Q14).
  - Revenue per material: Finance records an initiative's revenue as one figure, and nothing records revenue for associations' weights (Q15).
  - The materials «ورق وكرتون», «أجهزة» and «بلاستيك»: the one materials list (§26 Q10, §28 Q8) holds what the manager has added. It is shared with Operations' weights form.

**What the plan recommends.**

- **A tab «التقرير الشهري»** in «التقارير ومؤشرات الأداء» (Q10 (c)), computed live from the records each time it is opened, with no issued copy (as §42 Q12 rules for Sales):
  - **Head:** السنة · الشهر · الفترة (from the period control) · «المسؤول». «المسؤول» is the department's manager, read from the org chart, never typed (Q16).
  - **Columns:** as the template: البند · المستهدف الشهري · المحقق الفعلي · نسبة الإنجاز · تفاصيل المواد (نوع المادة · الوزن · الإيراد) · موقع الشاهد · ملاحظات.
  - **Rows:** the template's six, in its order. «التوعية والمبادرات», «الفعاليات المجتمعية» and «الشراكات المجتمعية» take their target from the one store and their actual from the readings the owner ruled: the initiatives completed in the month (Q11), the shared-calendar events for which Sustainability is responsible, against an annual target (Q12), and the agreements and MoUs signed in the month (Q13). Each is a measure of the store with its value empty.
  - **Weights:** from the one store, each receipt counted once. An initiative's receipts go to «التوعية والمبادرات». The receipts of destruction requests and entity drop-offs go to «أوزان الجمعيات» or «أوزان بقية الجهات» by the rule of Q14. Receipts for Sales or Customer Service customers are not Sustainability's (§26 Q18) and are left out.
  - **Materials:** the one list, active entries, in its order. The template's names are not added by the plan; the manager adds them to the list if they are wanted, knowing Operations' form uses the same list.
  - **Revenue:** Finance's figure. Each initiative's revenue sits in its row's total, and the per-material cell shows «—» (Q15 (a)). «الإيراد الشهري» is the same figure as S5's «المحقق».
  - **«موقع الشاهد»:** the records behind the number, each a link, plus a typed reference, as §42 Q9 provisionally rules for Sales.
  - **«ملاحظات»:** typed by the manager per row and month, as append-only versions.
  - **No impact row**, as the note asks.
- **The Excel follows the page:** the head lines, the two-row header with «تفاصيل المواد» over its three columns, the rows in their order and the total. The platform's export writes flat tables today; slice SR5 adds a fixed layout to it (a shared file, listed in its report), which Sales' report of §42 can use too.
- **«تقرير الاستدامة السنوي» in Excel** (Q10 (c)): the page's sections, in its order, without «الأثر البيئي». The page itself keeps its impact section, because SUS §2.1, §3, §11 and §14 require it (C3).

> **S6 — التقرير الشهري** · `/sustainability/reports` › «التقرير الشهري» · slices SR5, FIN-s · ruled: Q10–Q17
>
> **قبل:** لا توجد صفحة بشكل قالب «التقرير الشهري لقسم التنمية». في «التقارير والأوزان» الأوزان فقط، دون مستهدف ولا إيراد ولا ملاحظات.
>
> **بعد:** تبويب «التقرير الشهري» فيه رأس القالب (السنة، الشهر، المسؤول، الفترة) وبنوده الستة بترتيبها: المستهدف، والمحقق، ونسبة الإنجاز، وتفاصيل المواد بالوزن والإيراد، وموقع الشاهد روابط للسجلات، وملاحظات مدير القسم. لا يوجد فيه بند للأثر البيئي. زر «تصدير Excel» يخرج الملف بالشكل نفسه.
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب ahmed: «التقارير ومؤشرات الأداء» ← «التقرير الشهري» لهذا الشهر: البنود الستة بترتيب القالب.
> 2. وزن الملابس في «التوعية والمبادرات» يساوي مجموع أوزان الملابس في مبادرات الشهر في «التقارير والأوزان».
> 3. «موقع الشاهد» في بند يفتح السجلات التي كوّنت الرقم.
> 4. كتابة ملاحظة ثم تعديلها: النسخة السابقة محفوظة باسم كاتبها ووقتها.
> 5. «تصدير Excel»: الملف بالرأس والأعمدة والبنود نفسها، دون الأثر البيئي.
> 6. بحساب dana: ترى التقرير، ولا تكتب الملاحظات.

> **S7 — Excel تقرير الاستدامة السنوي دون الأثر البيئي** · `/sustainability/annual-report` · slice SR5 · ruled: Q10 (c)
>
> **قبل:** في «تقرير الاستدامة السنوي» زر «صفحة للطباعة (PDF)» فقط.
>
> **بعد:** زر «تصدير Excel» يخرج أقسام الصفحة بترتيبها: البطاقات، والكميات حسب نوع المادة، والمبادرات، والشراكات والمنح، دون قسم «الأثر البيئي». الصفحة نفسها لا تتغير.
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب ahmed: «تصدير Excel» للسنة الحالية، والملف بلا «الأثر البيئي».
> 2. أرقام الملف تطابق أرقام الصفحة.

### 3.7 N7 — the entries outside the department

Carried to §12: the menu outside a department is the portal plan's (DECISIONS §40), and the plan writes nothing against it here.

### 3.8 N8 — Operations' photos on the initiative, and documents for Operations

**What the note asks.** A place on the initiative for the photos Operations takes at the visit; and a way to upload a document for Operations with a visit request, «أو ما شابه».

**Today.**

- **On the initiative** (`/sustainability/initiatives/:id`), the card of Operations' stage shows the appointment, the assignee, the weight receipts and «الصور التوثيقية». The last are the photos taken with the weights; they reach the initiative because Operations files them under it. The free destruction request's page is the same page, with the same card.
- **What stays on the visit.** The photos before and after the work, the inspection photos, «محضر الاستلام والتسليم» and «إثبات الاستلام» stay on Operations' visit record (`ops_visit`). Sustainability cannot open the visit: the visit is Operations' record, and only Operations' people and Finance read it.
- **Sales is treated differently.** A Sales request receives the visit's report and proof as its own files (`toSource` in `visits.service.ts`); Sustainability and Customer Service do not.
- **Documents for Operations.** The initiative's «المرفقات», uploaded when it is created, reach Operations: the port passes them, and Operations' request page shows them. After the appointment the requester may still add notes and attachments, and Operations sees those too, **but no notice tells Operations a file was added**. The free destruction request works the same way.
- **The Operations plan** (`docs/OPS_REVIEW_PLAN.md` on `origin/ops-review-plan`) already plans what the photos look like:
  - S11, slice OR10: named photo fields per visit type from a setting, thumbnails under each field's name, a photo per container. The owner approved the owner's parts of Q43 and Q44 on 2026-12-16.
  - S12, slice CAL-ops: the visits of a source's request shown read-only to that source department's members in «التقويم المشترك». The owner approved Q45 (a). This plan does not repeat either.

| The note | Today | Mark | What is missing |
|---|---|---|---|
| Photos from Operations at the visit | Only the weight photos | **change** | The visit's photos and documents on the initiative, read-only (Q21) |
| How the photos look | Download buttons | — | OR10 in the Operations plan |
| A document for Operations | The initiative's attachments reach Operations | exists | A line saying so, and a notice when a file is added after sending (Q22) |

**What the plan recommends.**

- **«صور الزيارة ومستنداتها»** on the initiative and on the destruction request (Q21 (a)). One block per visit of the request: its type, date, state and result; its photos before and after and the inspection photos; the weight photos; the report and the proof of receipt. All read-only.
- **Read, not copied** (Q23 (a)). Operations exports one read function: the visits of a source request, with their files, for a user who may open that request. The files stay the visit's, downloads are logged as today, and Sustainability writes nothing on a visit. Slice OPS-s in `erp-1-ops`. When OR10 lands, the block shows the named fields and thumbnails with no further change here.
- **Documents for Operations** (Q22 (a)). The block «المرفقات» keeps working as today, with the line «يراها قسم التشغيل» under it. A file added after the request was sent sends Operations' desk and the visit's assignee the notice «مستند جديد على INI-…» (or FDR-…), and Operations' request page marks the file as new with its uploader and time.

> **S8 — صور التشغيل ومستندات للتشغيل على المبادرة** · `/sustainability/initiatives/:id`, `/sustainability/destruction/:id`, Operations' request page · slices OPS-s, SR7 · ruled: Q21–Q23
>
> **قبل:** في بطاقة مرحلة التشغيل على المبادرة الموعد والمسؤول وإيصالات الأوزان و«الصور التوثيقية» فقط. صور الزيارة قبل التنفيذ وبعده، ومحضر الاستلام، وإثبات الاستلام تبقى عند التشغيل ولا يراها قسم التنمية. والمرفق الذي يُضاف بعد الإرسال يصل التشغيل دون تنبيه.
>
> **بعد:** خانة «صور الزيارة ومستنداتها» في صفحة المبادرة، لكل زيارة صورها قبل التنفيذ وبعده وصور الأوزان ومحضرها وإثباتها، للاطلاع والتنزيل فقط. وتحت «المرفقات» سطر «يراها قسم التشغيل»، ويصل التشغيل تنبيه «مستند جديد على INI-…» عند إضافة مرفق بعد الإرسال.
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب omar (ميداني، بعرض الجوال): زيارة مبادرة «جمع» مع صورة قبل التنفيذ وصورة بعده، ثم الأوزان مع صورة، ثم إنهاء الزيارة.
> 2. بحساب dana: صفحة المبادرة ← «صور الزيارة ومستنداتها»: الصور الثلاث ومحضر الزيارة إن وُجد، وكل ملف يُنزَّل.
> 3. dana تضيف مرفقاً على المبادرة بعد إرسالها. بحساب khalid: يصل «مستند جديد على INI-…»، والمرفق ظاهر في صفحة الطلب عند التشغيل باسم من رفعه ووقته.
> 4. بحساب dana: لا تستطيع تعديل الزيارة ولا حذف صورة منها.
> 5. موظف من قسم آخر بلا صلاحية على المبادرة لا يرى الخانة ولا ملفاتها.

## 4. Conflicts with SPECS and DECISIONS, and a recommendation for each

| C | Conflict | Recommendation |
|---|---|---|
| C1 | **Sectors.** SUS §1 names three sectors (government, private, non-profit); the note names five, splitting non-profit into two kinds of association and adding «قطاع عام». The customer's list (SAL §4.1, «حكومي / خاص / عام») and the lead's (CS §6.8) differ again. | The five on Sustainability's list, provisional; the other lists stay apart, as DECISIONS §27 Q10 kept them (Q1, Q2, Q4). Sector is not on the party, so one organization may carry a Sustainability sector and a customer type that differ. |
| C2 | **The menu.** SUS §5 names six options; «طلبات إتلاف المواد مجاناً» (SUS §9) and «الجهات» are not among them. | Destruction requests become a tab of «المبادرات». «الجهات» stays an entry because N3 makes its page the place where an entity's records meet (Q7). |
| C3 | **The impact.** SUS §2.1, §3, §11 and §14 require impact measures and reports; the note asks for an Excel «من غير الاثر البيئي». | The impact stays in the system: its factors, its page, its KPI and the annual page's section (no factor is approved, §26 Q4). It is left out of the monthly report and of the annual report's Excel only. |
| C4 | **The menu outside the department.** The note removes the Finance and HR groups; FIN §3 and EP §9.1 make the department manager the one who raises his department's financial requests, and HR §3.5 the one who approves his team's requests. | The doors he needs stay: «الطلبات المالية» and «الأرشيف الإلكتروني», and his team's pages in «لوحة تحكم الفريق» (§12, Q18). |
| C5 | **Revenue per material.** The template has revenue per material; Finance records an initiative's revenue as one figure (§30 Q9), and golden rule 5 forbids Sustainability to compute or type a revenue figure, from Sales' prices or otherwise. | «—» per material, and each initiative's revenue in its row total (Q15 (a)). Per-material revenue only if Finance records it (Q15 (b), a Finance slice). |
| C6 | **Two revenue figures.** The page adds Finance's approved amounts; Finance's register counts by invoice issue date and receipt date (§30 Q4). §42 Q10 gives Sales one figure. | One «المحقق» for Sustainability too: Finance's register (Q9). |
| C7 | **«الشراكات المجتمعية».** SUS §3 measures «عدد الشراكات الفعالة» quarterly; the template has a monthly target. | The agreements and MoUs signed in the month (Q13 (b)); the SUS §3 measure stays on «لوحة مؤشرات الأداء». |
| C8 | **Visit files.** A visit is Operations' record (§28 Q1). Sales receives the report and proof as copies on its own request, while Sustainability receives nothing. | Sustainability reads through a function Operations exports, and nothing is copied (Q23). Whether Sales keeps its copies is not this plan's to change. |

## 5. Questions, recommendations and the answers

Each question has a recommendation the build would follow if the owner writes only "approved". «Who» says whose words settle it: the owner, or the reviewer through the owner.

**The owner's rulings, 2026-12-16:**

- **His own questions** (Q3, Q4, Q8, Q9, Q17, Q19, Q20, Q23): every recommendation is approved.
- **The reviewer's questions are not sent to her.** The owner ruled them himself: the recommended option in each, except **Q18 (question 12 of the message), which is (a), not (b)** — she asked to keep only the archive, and «لوحة التحكم المالية» was most likely highlighted because it was the open page. These rulings are «مؤقتة حتى تمشيها المراجِعة على رابط التجربة»: the reviewer walks each card on staging (§11), and a card she does not accept goes back to the owner.
- **Every value stays empty until the owner gives it**: the targets of «إيرادات المبادرات» and of the monthly report's three counts. The sector list stays «مؤقت حتى اعتماد المالك».
- Recorded as `docs/DECISIONS.md` §43.

### 5.1 The questions

| Q | About | Options | Recommendation | Who | Answer |
|---|---|---|---|---|---|
| Q1 | N1: the five sectors | (a) they replace today's three; (b) they join them | **(a)**: «قطاع حكومي» and «قطاع خاص» already say what two of today's three say | reviewer | Owner, 2026-12-16: **(a)**. «مؤقتة حتى تمشيها المراجِعة على رابط التجربة» |
| Q2 | N1: «قطاع عام» and «قطاع حكومي» | (a) two sectors, as written; (b) one, «قطاع حكومي» | **(a)**, as she wrote, unless she says they are one | reviewer | Owner, 2026-12-16: **(a)**. «مؤقتة حتى تمشيها المراجِعة على رابط التجربة» |
| Q3 | N1: entities already registered | (a) the old value stays, marked «قيمة سابقة», until someone edits the entity; (b) (a), plus one audited repair for the one-to-one values («حكومي» → «قطاع حكومي», «قطاع خاص» → «قطاع خاص») and a list of the «غير ربحي» entities for the manager to decide one by one | **(b)**. Nothing guesses between the two association sectors | owner | Owner, 2026-12-16: **approved**. |
| Q4 | N1: other lists | (a) the customer's and the lead's lists stay as they are; (b) they take the five | **(a)** (DECISIONS §27 Q10) | owner | Owner, 2026-12-16: **approved**. |
| Q5 | N2: the two buttons | (a) «نص الاتفاقية» / «النسخة الموقعة»; (b) «الوثيقة قبل التوقيع» / «الوثيقة بعد التوقيع»; (c) today's names with a line of explanation | **(b)**, with one line under each and «لم تُرفع بعد» before signing | reviewer | Owner, 2026-12-16: **(b)**. «مؤقتة حتى تمشيها المراجِعة على رابط التجربة» |
| Q6 | N3: one place | (a) the entity's page gathers its records, and a new one starts from it; (b) one «تسجيل جديد» on the home page that asks the type; (c) both | **(c)**. Records stay separate | reviewer | Owner, 2026-12-16: **(c)**. «مؤقتة حتى تمشيها المراجِعة على رابط التجربة» |
| Q7 | N4: the department's menu | (a) the eight entries of §3.4; (b) the same with «الجهات» as a tab of «الشراكات والمسؤولية المجتمعية» (seven entries); (c) another grouping she writes | **(a)** if Q6 is (a) or (c); otherwise (b) | reviewer | Owner, 2026-12-16: **(a)**, eight entries (Q6 is (c)). «مؤقتة حتى تمشيها المراجِعة على رابط التجربة» |
| Q8 | N5: the revenue target | A measure «إيرادات المبادرات» in the one target store: monthly, riyals, set by the Sustainability manager, value empty | **Approve.** No value is shipped | owner | Owner, 2026-12-16: **approved**. |
| Q9 | N5: «المحقق» | (a) Finance's register for initiatives: invoices from initiatives by issue date, revenue without an invoice by receipt date; (b) the amounts Finance approved, by approval date | **(a)**: one figure, the one Finance and the executive read (§30 Q4, §42 Q10) | owner | Owner, 2026-12-16: **approved**. |
| Q10 | N6: «التقرير حق البرنامج» | (a) the template of image 2; (b) the annual page of image 3, in Excel, without impact; (c) both | **(c)**: both images came with the note | reviewer | Owner, 2026-12-16: **(c)**. «مؤقتة حتى تمشيها المراجِعة على رابط التجربة» |
| Q11 | N6: what «التوعية والمبادرات» counts | (a) initiatives completed in the month, with weights and revenue in the materials; (b) the weight received from initiatives; (c) awareness beneficiaries (SUS §3) | **(a)**: the weight is already in the materials columns | reviewer | Owner, 2026-12-16: **(a)**. «مؤقتة حتى تمشيها المراجِعة على رابط التجربة» |
| Q12 | N6: the actual of «الفعاليات المجتمعية» | (a) events on the shared calendar (SUS §8, MKT §9) for which Sustainability is responsible; (b) volunteering opportunities carried out (SUS §12); (c) a number the manager types each month with its evidence | **(a)**: SUS §8 puts the department's events on the shared calendar | reviewer | Owner, 2026-12-16: **(a)**. «مؤقتة حتى تمشيها المراجِعة على رابط التجربة» |
| Q13 | N6: the actual of «الشراكات المجتمعية» | (a) partnerships active at the month's end (SUS §3); (b) agreements and MoUs signed in the month; (c) partnerships registered in the month | **(b)**: a monthly target counts what the month added | reviewer | Owner, 2026-12-16: **(b)**. «مؤقتة حتى تمشيها المراجِعة على رابط التجربة» |
| Q14 | N6: «أوزان الجمعيات» and «أوزان بقية الجهات» | (a) by the entity's sector: the two association sectors of N1 in the first, the rest in the second, and an initiative's weights only in «التوعية والمبادرات»; (b) a mark «جمعية» on the entity; (c) another rule she writes | **(a)**: it uses N1 and counts each weight once | reviewer | Owner, 2026-12-16: **(a)**. «مؤقتة حتى تمشيها المراجِعة على رابط التجربة» |
| Q15 | N6: revenue per material | (a) «—» per material, each initiative's revenue in its row's total; (b) Finance records an initiative's revenue split by material | **(a)**. (b) needs the owner and the Finance manager (C5) | reviewer, then owner for (b) | Owner, 2026-12-16: **(a)**. «مؤقتة حتى تمشيها المراجِعة على رابط التجربة» |
| Q16 | N6: «المسؤول» in the head | The department's manager from the org chart | The department's manager, read, never typed; it was not in the message | reviewer | Owner, 2026-12-16: the department's manager from the org chart. «مؤقتة حتى تمشيها المراجِعة على رابط التجربة» |
| Q17 | N6: the monthly report's rules | A tab of «التقارير ومؤشرات الأداء», computed live with no issued copy, «موقع الشاهد» as links plus a typed reference, notes typed by the manager as versions, read by the department and the executive, exported by the manager and the executive | **Approve**, as §42 rules for Sales' report | owner | Owner, 2026-12-16: **approved**. |
| Q18 | N7: the menu outside the department | (a) the manager keeps «الطلبات المالية» (with statements, custodies, delegates and his department's financial reports inside it) and «الأرشيف الإلكتروني», and his team's requests, attendance and leave balances in «لوحة تحكم الفريق»; the rest leaves the menu; (b) (a) plus «لوحة التحكم المالية»; (c) everything leaves but «الأرشيف الإلكتروني» | The plan recommended **(b)**, reading the highlight of «لوحة التحكم المالية» as a wish to keep it; the owner ruled **(a)**. (c) would take away doors FIN §3 and EP §9.1 give him (C4) | reviewer | Owner, 2026-12-16: **(a)**, not (b) — she asked to keep only the archive; «لوحة التحكم المالية» was most likely highlighted because it was the open page. «مؤقتة حتى تمشيها المراجِعة على رابط التجربة» |
| Q19 | N7: whom it applies to | (a) every department's manager, through the portal plan; (b) the Sustainability manager only | **(a)**, as §42 Q25–Q27 did | owner | Owner, 2026-12-16: **approved**. |
| Q20 | N7: Governance's «المستهدفات» for a department manager | (a) leaves his menu: he sets his department's targets inside his department (Sustainability: «لوحة مؤشرات الأداء»), and the address keeps answering; (b) stays | **(a)**, as §42 Q43 rules for the representative | owner | Owner, 2026-12-16: **approved**. |
| Q21 | N8: Operations' photos on the initiative | (a) «صور الزيارة ومستنداتها»: each visit's photos, report and proof, read-only; (b) the photos only | **(a)** | reviewer | Owner, 2026-12-16: **(a)**. «مؤقتة حتى تمشيها المراجِعة على رابط التجربة» |
| Q22 | N8: documents for Operations | (a) the attachments keep reaching Operations, with the line «يراها قسم التشغيل» and a notice when one is added after sending; (b) a separate field «مستندات للتشغيل», the only one Operations sees | **(a)**: it already works and needs no new field | reviewer | Owner, 2026-12-16: **(a)**. «مؤقتة حتى تمشيها المراجِعة على رابط التجربة» |
| Q23 | N8: how Sustainability gets the visit's files | (a) a read function Operations exports; nothing is copied; (b) the files are filed under the initiative, as for Sales | **(a)** (C8) | owner | Owner, 2026-12-16: **approved**. |

### 5.2 The questions for the owner

Q3, Q4, Q8, Q9, Q17, Q19, Q20 and Q23, all approved on 2026-12-16. Q15 is (a), so its (b), which needed the owner and the Finance manager, does not arise.

### 5.3 The reviewer's message — not sent

The owner decided on 2026-12-16 not to send it and ruled the questions himself (§5). The text is kept as the record of the questions and their options as they were written; the table after it maps its numbers to the plan's. **In the text, question 12 marks (ب) as «المقترح»; the owner's ruling is (أ).**

```text
أهلاً،

شكراً على ملاحظاتك على قسم التنمية المستدامة والشراكات. قبل أن نبدأ التعديل نحتاج إجابتك على الأسئلة التالية. يكفي أن تكتبي رقم السؤال والحرف، ولكِ أن تكتبي غير ذلك. والخيار المكتوب بجانبه «المقترح» هو ما سنعمل به إن لم يصلنا غيره.

قطاعات الجهات
1. القطاعات الخمسة التي طلبتِها (جمعية أهلية، جمعية غير أهلية، قطاع حكومي، قطاع خاص، قطاع عام):
   أ. تحلّ محل القائمة الحالية (حكومي، قطاع خاص، غير ربحي)، فتبقى الخمسة فقط. (المقترح)
   ب. تُضاف إلى القائمة الحالية.
2. هل «قطاع عام» غير «قطاع حكومي»؟
   أ. نعم، هما قطاعان مختلفان ويبقيان كما كتبتِ. (المقترح)
   ب. لا، هما واحد، فيبقى «قطاع حكومي» فقط.

الاتفاقيات ومذكرات التفاهم
3. «ملف الوثيقة» هو نص الاتفاقية كما أُعدّ واعتمدته الإدارة العليا قبل التوقيع. و«النسخة الموقعة» صورة الوثيقة بعد توقيع الطرفين، وتُرفع عند التوقيع. لتوضيح ذلك على الشاشة:
   أ. نسمّي الزرين «نص الاتفاقية» و«النسخة الموقعة».
   ب. نسمّيهما «الوثيقة قبل التوقيع» و«الوثيقة بعد التوقيع»، مع سطر يشرح كلاً منهما. (المقترح)
   ج. نبقي الاسمين ونضيف سطر شرح تحت كل منهما.

الجهات والمبادرات والشراكات والتطوع
4. الجهة هي المنظمة نفسها (جمعية أو شركة أو جهة حكومية) وتُسجَّل مرة واحدة. المبادرة جمع مواد من جهة بزيارة من التشغيل. طلب الإتلاف المجاني إتلاف مواد جهة بزيارة من التشغيل. الشراكة تعاون مع جهة له اتفاقياته ومراجعته كل ستة أشهر. المنحة دعم مالي من جهة مانحة. فرصة التطوع مسجلة في المنصة الوطنية للتطوع. وكلها عدا التطوع مرتبطة بجهة. لجمعها في مكان واحد:
   أ. صفحة كل جهة تعرض كل ما يخصها: مبادراتها وطلبات الإتلاف وشراكاتها واتفاقياتها ومنحها وأوزانها وشهاداتها، ومنها يبدأ تسجيل أي جديد لها.
   ب. زر واحد «تسجيل جديد» في الصفحة الرئيسية للقسم يسأل عن النوع ثم يفتح نموذجه.
   ج. الاثنان معاً. (المقترح)
5. قائمة القسم اليوم ست عشرة خانة. نقترح ثماني خانات، وما يخرج منها يصبح تبويباً في صفحته:
   الصفحة الرئيسية للقسم · الجهات · المبادرات (وفيها طلبات الإتلاف المجاني) · الشراكات والمسؤولية المجتمعية (وفيها مذكرات التفاهم والاتفاقيات، والمنح والدعم، والوارد من خدمة العملاء) · التطوع · التقارير ومؤشرات الأداء (وفيها التقرير الشهري، ولوحة المؤشرات، والتقارير والأوزان، وتقرير الاستدامة السنوي، ومعاملات الأثر البيئي) · الخطة التشغيلية والاستراتيجية · الشهادات والإيرادات.
   أ. موافقة. (المقترح)
   ب. موافقة، مع نقل «الجهات» إلى داخل «الشراكات والمسؤولية المجتمعية» فتصبح سبع خانات.
   ج. ترتيب آخر تكتبينه.

التقرير الشهري
6. «التقرير حق البرنامج» الذي تريدين أن يشبهه ملف الإكسل:
   أ. قالب «التقرير الشهري لقسم التنمية» الذي أرسلتِه.
   ب. صفحة «تقرير الاستدامة السنوي» في النظام، دون قسم الأثر البيئي.
   ج. الاثنان: تقرير شهري بشكل القالب، وملف إكسل للتقرير السنوي دون الأثر البيئي. (المقترح)
7. المستهدف الشهري لبند «التوعية والمبادرات» يُقاس بـ:
   أ. عدد المبادرات المنجزة في الشهر، والأوزان والإيراد في تفاصيل المواد. (المقترح)
   ب. وزن المواد المستلمة من المبادرات.
   ج. عدد المستفيدين من برامج التوعية.
8. «المحقق» في بند «الفعاليات المجتمعية»:
   أ. الفعاليات المسجلة في التقويم المشترك وقسم التنمية مسؤول عنها. (المقترح)
   ب. فرص التطوع التي نُفذت.
   ج. رقم يكتبه مدير القسم كل شهر مع ما يثبته.
9. «المحقق» في بند «الشراكات المجتمعية»:
   أ. الشراكات الفعالة في آخر الشهر.
   ب. الاتفاقيات ومذكرات التفاهم الموقعة خلال الشهر. (المقترح)
   ج. الشراكات الجديدة المسجلة خلال الشهر.
10. الفصل بين «أوزان الجمعيات» و«أوزان بقية الجهات»:
   أ. بقطاع الجهة: الجمعيات الأهلية وغير الأهلية في الأول، وبقية القطاعات في الثاني. وأوزان المبادرات تُحسب في بند «التوعية والمبادرات» وحده حتى لا يتكرر الوزن. (المقترح)
   ب. بعلامة «جمعية» توضع على الجهة نفسها.
   ج. طريقة أخرى تكتبينها.
11. الإيراد لكل مادة غير مسجل اليوم: المالية تسجل إيراد المبادرة رقماً واحداً، ولا يُسجَّل إيراد لأوزان الجمعيات.
   أ. يظهر إيراد كل مبادرة إجمالياً في بندها، وتبقى خانة الإيراد لكل مادة «—». (المقترح)
   ب. تسجل المالية إيراد كل مبادرة موزعاً على المواد.

القوائم الأخرى
12. القوائم التي طلبتِ إلغاءها (الحوكمة والرقابة، وتطوير الأعمال، والمالية، والموارد البشرية) ستخرج من القائمة، أما المهام والإشعارات والملاحظات الرقابية فتصل مدير القسم تنبيهات. وما يحتاجه مدير القسم لعمله:
   أ. يبقى له من المالية «الطلبات المالية» (لرفع فواتير القسم ومتابعتها، وفيها كشوف الفواتير والعهد والموظفون المفوضون وتقارير القسم المالية) و«الأرشيف الإلكتروني»، وتبقى طلبات فريقه وحضورهم وأرصدة إجازاتهم في «لوحة تحكم الفريق».
   ب. مثل (أ)، مع إبقاء «لوحة التحكم المالية» لأنها مظللة في الصورة مع الأرشيف. (المقترح)
   ج. يُلغى كل ما سبق عدا «الأرشيف الإلكتروني».

صور التشغيل ومستنداته
13. يصل اليوم إلى صفحة المبادرة من التشغيل صور تسجيل الأوزان فقط. أما صور الزيارة قبل التنفيذ وبعده، ومحضر الاستلام، وإثبات الاستلام فتبقى عند التشغيل ولا يراها قسم التنمية.
   أ. خانة «صور الزيارة ومستنداتها» في صفحة المبادرة وطلب الإتلاف، لكل زيارة صورها ومحضرها وإثباتها، للاطلاع والتنزيل فقط. (المقترح)
   ب. الصور فقط، دون المحضر والإثبات.
14. المرفقات التي تُرفع على المبادرة أو طلب الإتلاف تصل اليوم إلى التشغيل، لكن لا يصله تنبيه إذا أُضيف مرفق بعد الإرسال.
   أ. تبقى خانة المرفقات كما هي، ويُكتب تحتها «يراها قسم التشغيل»، ويصل التشغيل تنبيه عند إضافة مرفق جديد. (المقترح)
   ب. خانة مستقلة «مستندات للتشغيل»، ولا يرى التشغيل غيرها من المرفقات.

شكراً لك.
```

**The mapping** (for the owner):

| Message | Plan | Message | Plan |
|---|---|---|---|
| 1 | Q1 | 8 | Q12 |
| 2 | Q2 | 9 | Q13 |
| 3 | Q5 | 10 | Q14 |
| 4 | Q6 | 11 | Q15 |
| 5 | Q7 | 12 | Q18 |
| 6 | Q10 | 13 | Q21 |
| 7 | Q11 | 14 | Q22 |

## 6. Permissions

| Who | What changes |
|---|---|
| The Sustainability manager | Sets the revenue target and the targets of the monthly report's measures (Q8, Q11–Q13), through `sustainability.kpi: edit`, versioned with a reason. Types the monthly report's notes and references. Picks the new sector of an entity with an old value. Exports the monthly report. |
| The Sustainability employee | Reads the revenue cards, the monthly report and the visit's files on the requests she may open. Writes none of the new figures. |
| Operations | Gets the notice of a new attachment (Q22). Its visit rights are unchanged; the new read function opens nothing to a Sustainability user who cannot open the request itself. |
| Finance | Unchanged. It records and approves initiative revenue; the new read (FIN-s) only returns its figure. |
| The executive | Reads the new cards and the monthly report, and exports it. |
| Governance | Reads the new measures through the store, as it reads Sustainability's five (`governance/actuals.ts`). |

The API enforces each line; a screen only hides what the API refuses.

## 7. History and data

- **Sectors.** No entity is rewritten silently. The repair of Q3 (b) writes one audit entry per entity with the old and the new value, and the entity's log names it. An old value stays filterable while any entity carries it.
- **Targets** are versions in the one store, with reason and editor; nothing is overwritten.
- **The monthly report** stores nothing but its notes and typed references, as append-only versions; every figure is read live.
- **Visit files** stay the visit's; reading them adds nothing to the visit and copies nothing to the initiative. Downloads are logged as today.
- **The menu change** removes no route, page, grant or record; the department smoke tests keep every route.

## 8. Slices, their order, and who owns each

**Timing.** The questions are ruled (§5), so the «Waits for» column names the rulings each slice rests on. No slice starts before the owner says so; no build is asked for now. SR3 waits for EP1 (the menu config, DECISIONS §40), so it is written once against the new config. The other slices do not wait for the portal.

**Who builds where** (`docs/WORKTREES.md` rule 3). Sustainability's slices are branches in `erp-1-sustainability`. A part that sits in another module is built in that module's worktree, on its own branch. The branch names are proposals.

| Slice | Worktree · branch | Delivers | API and data | Shared or other files | Waits for |
|---|---|---|---|---|---|
| **SR1 — sectors and the documents' labels** | `erp-1-sustainability` · `sus-sr1` | S1, S2 | `modules/sustainability/service.ts` (old values, the list of entities to decide, the repair of Q3), `pages/sustainability/EntitiesPage.tsx`, `PartnershipsPages.tsx` | The `ar` locale; a repair in the baseline if Q3 is (b) | Q1–Q5 |
| **SR2 — the entity's page and «تسجيل جديد»** | `erp-1-sustainability` · `sus-sr2` (built as `sustainability-sr2`, 2026-12-19 — DECISIONS §43 «Built») | S3 | Sustainability's reads by entity, the weights read it already uses | The `ar` locale | Q6 |
| **SR3 — the department's menu** | `erp-1-sustainability` · `sus-sr3` (built as `sustainability-sr3`, 2026-12-19 — DECISIONS §43 «Built») | S4 | No API change | The menu config EP1 creates; `apps/web/src/test/departments.test.ts` | Q7, EP1 on `main` |
| **FIN-s — initiative revenue for a period** | `erp-1-finance` · `finance-sus-revenue-read` (built 2026-12-19 — DECISIONS §43 «Built») | One read Finance exports: initiative revenue for a period, its rows and its total, from Finance's register | `modules/finance/reads.ts` | — | Q9 |
| **SR4 — the revenue target** | `erp-1-sustainability` · `sus-sr4` (built as `sustainability-sr4`, 2026-12-19 — DECISIONS §43 «Built») | S5 | The measure «إيرادات المبادرات» in Sustainability's measures; the revenue page's period, target, achieved and remaining | `packages/shared/src/schemas/sustainability.ts`; `core/targets/modules.ts` only if the store needs the measure registered | Q8, Q9, FIN-s |
| **SR5 — the monthly report** | `erp-1-sustainability` · `sus-sr5` (built as `sustainability-sr5`, 2026-12-19 — DECISIONS §43 «Built») | S6 and S7 (Q10 (c)) | The report's read, its notes, its measures (Q11–Q13), its Excel | `core/export/`: a fixed layout (head lines, a two-row header, totals) — shared with Sales' report of §42 | Q10–Q17, FIN-s |
| **OPS-s — a source's visits** | `erp-1-ops` · `ops-visits-by-source` (built 2026-12-19 — DECISIONS §43 «Built») | One read Operations exports: the visits of a source request with their files, for a user the source module says may open it; downloads allowed to that user | `modules/ops/visits.service.ts`, `modules/ops/ports.ts` | The file store's download check, if it must accept the source's reader | Q21, Q23 |
| **SR7 — the initiative's visits and documents** | `erp-1-sustainability` · `sus-sr7` (built as `sustainability-sr7`, 2026-12-19 — DECISIONS §43 «Built») | S8 | `pages/sustainability/RequestsPages.tsx`; the notice of a new attachment as a domain event | Operations' notification of it (with OPS-s); `packages/shared/src/notifications.ts` | Q21–Q23, OPS-s |
| **EP — the menu outside the department** | `erp-1-hr` · with EP1 (built as `hr-menu-outside`, 2026-12-19 — DECISIONS §43 «Built», S9) | S9 (§12) | — | The menu config | Q18–Q20, EP1 |

**Order.** SR1 first: it waits only for its answers. Then SR2. FIN-s before SR4 and SR5; OPS-s before SR7. SR3 and the EP part after EP1.

**Who is told before a slice starts.** The Finance manager before FIN-s, the Operations manager before OPS-s and SR7, and the Sustainability manager before every slice. SR3 and the EP part are written with whoever builds EP1.

## 9. Who owns what

| Thing | Owner | Others |
|---|---|---|
| The sector list | Sustainability (the setting; its value is the owner's, provisional) | — |
| Entities, initiatives, destruction requests, partnerships, agreements, grants, volunteering | Sustainability | Operations reads initiatives and destruction requests through the port |
| Visits, their photos and documents, the weights | Operations | Sustainability reads (OPS-s) |
| Initiative revenue and Finance's register | Finance | Sustainability reads (FIN-s) |
| Targets | The one store (§34 a), Sustainability's measures written by its manager | Governance and the executive read |
| The shared calendar's events | The platform's calendar (MKT §9, DECISIONS §25) | The monthly report reads them (Q12 (a)) |
| The menu outside the department | The portal (DECISIONS §40) | — |

## 10. DECISIONS entry — written as §43

The entry is `docs/DECISIONS.md` **§43 «Sustainability: the reviewer's notes of 2026-12-16 — the owner's rulings»**, written on 2026-12-16 once the owner had ruled every question and `main` carried §42. It records what is decided, what is provisional and which values stay empty.

Where this plan and §43 differ, §43 wins (CLAUDE.md). This plan is the detail behind it: the notes verbatim, the map, the cards with their checks, the conflicts, and the questions with their options.

The earlier entries §43 changes carry a dated note pointing to it: §26 Q13 (the sector list) and §40 «The menu» (the menu outside the department).

## 11. What the reviewer walks on staging

After each slice is on staging, with the accounts of `docs/STAGING_TESTING.md`. **This walk settles the owner's provisional rulings** on the reviewer's questions («مؤقتة حتى تمشيها المراجِعة على رابط التجربة»): a card she accepts makes its rulings final, and one she does not accept goes back to the owner.

| Card | Section | Slice | Accounts |
|---|---|---|---|
| S1 Sectors | §3.1 | SR1 | dana, ahmed, sultan |
| S2 The two documents | §3.2 | SR1 | ahmed |
| S3 The entity's page and «تسجيل جديد» | §3.3 | SR2 | dana |
| S4 The department's menu | §3.4 | SR3 | ahmed, dana |
| S5 The revenue target | §3.5 | FIN-s, SR4 | ahmed, shahad, abdulaziz, dana |
| S6 The monthly report | §3.6 | SR5 | ahmed, dana |
| S7 The annual report in Excel | §3.6 | SR5 | ahmed |
| S8 Operations' photos and documents | §3.8 | OPS-s, SR7 | omar, dana, khalid |
| S9 The menu outside the department | §12 | EP | ahmed |

## 12. For other plans («لخطط أخرى»)

### 12.1 N7 — the entries outside the department

**What the note asks.** Remove the Governance, Business Development, Finance and HR groups from the manager's menu, keep what belongs to the department, and keep «الأرشيف الإلكتروني».

**What is already decided** (DECISIONS §40 and §42, for every department, after EP1):

- «الملاحظات الرقابية» is hidden outside Governance (§42 Q25).
- «مهامي من الحوكمة», «إشعاراتي من الحوكمة» and «إشعاراتي من تطوير الأعمال» reach «مهامي» and «الإشعارات» (§40 Q27), and the manager as notifications (§42 Q42, which waits for Q45 and Q46 of §42).
- «الموظفون المفوضون» leaves the menu and is reached from «الطلبات المالية» (§42 Q26).
- «الهيكل التنظيمي» is hidden for department managers (§42 Q27).
- The team's pages move into «لوحة تحكم الفريق» (§40 Q20).

**What the owner ruled for the portal plan**, entry by entry, by what the manager needs for his work (Q18 (a), Q19 (a), Q20 (a)), for every department manager outside the department that owns the entry:

| Entry | Recommendation | Why |
|---|---|---|
| المستهدفات (Governance) | Leaves the department manager's menu; the address keeps answering | He sets his department's targets in his own department (Sustainability: «لوحة مؤشرات الأداء»), in the same store (Q20) |
| لوحة التحكم المالية | Leaves the menu; its address keeps answering (Q18 (a)) | She asked to keep only the archive; the highlight was most likely the open page. His requests by state are in «الطلبات المالية» |
| الطلبات المالية | Stays: his door to raise and follow his department's invoices | FIN §3, EP §9.1 |
| العهد · كشوف الفواتير المجمعة · التقارير المالية | Leave the menu; tabs or links inside «الطلبات المالية» | His department's custodies, batch statements and reports, one door |
| الأرشيف الإلكتروني | Stays | The note keeps it |
| دليل الموظفين | Leaves the menu; his people are in «لوحة تحكم الفريق» › «الفريق» | §40 |
| سجل الحضور | Leaves the menu; «حضور الفريق» | §40 Q20 |
| أرصدة الإجازات | Leaves the menu; a column in «الفريق» and beside a leave request in «طلبات الفريق» | **New for the portal plan** |
| الإجراءات الإدارية | Leaves the menu; read-only on the employee's line in «الفريق» | **New for the portal plan**; HR keeps its entry |

> **S9 — القوائم خارج القسم** · the menu · the portal plan, with EP1 · ruled: Q18 (a), Q19, Q20
>
> **قبل:** يرى مدير التنمية في قائمته مجموعات «الحوكمة والرقابة» و«تطوير الأعمال» و«المالية» (سبع خانات) و«الموارد البشرية» (خمس خانات).
>
> **بعد:** لا تظهر له مجموعتا الحوكمة وتطوير الأعمال، وتصله مهامهما وإشعاراتهما تنبيهات. يبقى له من المالية «الطلبات المالية» (وفيها الكشوف والعهد والموظفون المفوضون وتقارير القسم المالية) و«الأرشيف الإلكتروني» فقط. وفريقه وحضورهم وأرصدة إجازاتهم في «لوحة تحكم الفريق».
>
> **ما تتحقق منه المراجِعة:**
> 1. بحساب ahmed: لا تظهر خانات الحوكمة ولا تطوير الأعمال، ومهمة من الحوكمة تصله في «مهامي» مع تنبيه.
> 2. «الطلبات المالية» ← «طلب مالي جديد» يعمل كما كان، و«كشوف الفواتير المجمعة» تبويب فيها.
> 3. «الأرشيف الإلكتروني» ظاهر ويفتح، و«لوحة التحكم المالية» لا تظهر في القائمة.
> 4. «لوحة تحكم الفريق» ← «الفريق»: رصيد إجازة كل موظف.

### 12.2 What each other plan would carry

| Plan | What it would carry | From |
|---|---|---|
| The portal — `docs/EP_REDESIGN_PLAN.md` (DECISIONS §40), slice EP1 in `erp-1-hr` | The table of §12.1 for every department manager (Q19 (a), DECISIONS §43); the leave balances and the disciplinary actions read from «الفريق»; Governance's «المستهدفات» out of a department manager's menu (Q20). Not edited from this branch | N7 |
| Operations — `docs/OPS_REVIEW_PLAN.md` on `origin/ops-review-plan` | OPS-s, the visits of a source read for the source's readers (Q23), beside OR10 (the named photo fields, which S8 shows as they are) and CAL-ops (a source's visits on «التقويم المشترك»). The notice of a new attachment on an initiative or a destruction request (Q22) | N8 |
| Finance, in `erp-1-finance` | FIN-s, the period's initiative revenue as Finance's register counts it (Q9). No revenue by material (Q15 (a)) | N5, N6 |
| Sales — `docs/SALES_REVIEW_PLAN.md` (DECISIONS §42) | The fixed Excel layout SR5 adds to `core/export/`, usable by Sales' «تقرير أداء القسم» | N6 |
