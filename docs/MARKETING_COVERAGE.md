# MKT coverage — every bullet of `docs/SPECS.md` `# MKT — التسويق` → where it lives → the test that proves it

**Status after M2 (2026-11-30, branch `marketing-m2`, not merged — M2 screens not yet walked by the owner):** ✅ built and tested · 🟡 built in part, the row says what is missing · 🔜 a later slice. The owner walked every screen of `docs/MARKETING.md` with the four sample logins on 2026-11-30 and approved M1 (DECISIONS §25); a 🟡 row now only means the part named in the row is still missing.

Rule: nothing is dropped silently. A row that is not built yet names its slice or what it waits for. Spec text is verbatim. Slices (MKT §16, `docs/MARKETING_PLAN.md` §9): M1 projects, plans, tasks, shared calendar, reports, KPIs · M2 expenses, procurement tickets, approvals · M3 campaign tracking, leads, content analysis · M4 content scheduling, social integration, referral. Questions Q1–Q18 are in `docs/MARKETING_PLAN.md` §10.

Status legend: ✅ built · 🔜 planned slice · ⏸ waits for an owner answer or another module.

**Skeleton written 2026-11-29 before any code: every row is 🔜.** The Implementation and Test columns are filled by the slice that builds the row.

## §1 الهدف من القسم

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §1 | بناء الوعي بإعادة التدوير وتعزيز العلامة التجارية «عيني»، وزيادة تحميلات التطبيق وطلبات الجمع وعقود الشركات، من خلال تنفيذ أنشطة وحملات تسويقية قابلة للقياس، مع متابعة تكاليف الاستقطاب وقياس العائد من الأنشطة التسويقية. | Purpose statement; measurable activities = campaigns with KPIs and the dashboard (`/marketing/dashboard`). Acquisition cost and return need M2 / M3 | `marketing-m1.test.ts` «the example of MKT §13» | 🟡 M2 — spend and CAC built; attribution and return M3 |
| §1 | يهدف النظام إلى تنظيم أعمال قسم التسويق وربطها بالمبيعات والتنمية والمشتريات والمالية، وتوفير لوحة متابعة موحدة للمشاريع والحملات والميزانيات ومؤشرات الأداء. | Projects, campaigns, plans and KPIs in one module with one dashboard; links to Sales and «التنمية» through the shared calendar, to Finance and Procurement in M2 | `marketing-m1.test.ts` «a shared event is visible to the three departments only» | ✅ M1 + M2 |

## §2 آلية العمل (Workflow)

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §2.1 | إعداد خطة تسويقية سنوية وتقويم محتوى شهري، واعتمادها من الإدارة العليا. | `mktPlans` kinds `annual`, `content_month`; workflow `marketing_plan`; `modules/marketing/plans.service.ts` `transitionPlan`; `/marketing/plans` | `marketing-m1.test.ts` «the manager prepares and submits; the author never decides»; `marketing-m1.test.ts` «segregation of duties» | ✅ M1 |
| §2.2 | تحديد الشرائح المستهدفة، وتشمل: | `MKT_SEGMENTS` on projects and campaigns (`segments[]`), labels `mkt.segments.*` | `marketing-notifications.test.ts` «the lists and labels the spec gives verbatim» | ✅ M1 |
| §2.2a | الأسر والأفراد. | `MKT_SEGMENTS` on projects and campaigns (`segments[]`), labels `mkt.segments.*` | `marketing-notifications.test.ts` «the lists and labels the spec gives verbatim» | ✅ M1 |
| §2.2b | المجمعات السكنية. | `MKT_SEGMENTS` on projects and campaigns (`segments[]`), labels `mkt.segments.*` | `marketing-notifications.test.ts` «the lists and labels the spec gives verbatim» | ✅ M1 |
| §2.2c | المدارس والجامعات. | `MKT_SEGMENTS` on projects and campaigns (`segments[]`), labels `mkt.segments.*` | `marketing-notifications.test.ts` «the lists and labels the spec gives verbatim» | ✅ M1 |
| §2.2d | المطاعم. | `MKT_SEGMENTS` on projects and campaigns (`segments[]`), labels `mkt.segments.*` | `marketing-notifications.test.ts` «the lists and labels the spec gives verbatim» | ✅ M1 |
| §2.2e | الشركات والمصانع. | `MKT_SEGMENTS` on projects and campaigns (`segments[]`), labels `mkt.segments.*` | `marketing-notifications.test.ts` «the lists and labels the spec gives verbatim» | ✅ M1 |
| §2.3 | إعداد وتنفيذ الحملات التسويقية، وتشمل الحملات الرقمية والميدانية والتوعوية في المدارس والأحياء والمناسبات البيئية. | `mktCampaigns` inside a project (Q5); kinds from `marketing.campaignKinds` (رقمية / ميدانية / توعوية); `modules/marketing/service.ts` `createCampaign`, `setCampaignState`; `/marketing/campaigns` | `marketing-m1.test.ts` «a campaign always belongs to a project» | ✅ M1 |
| §2.4 | تخصيص رابط تتبع أو رمز ترويجي لكل حملة لقياس التحميلات والتسجيلات والطلبات الناتجة عنها. | — | — | 🔜 M3 — tracking links and promo codes; app figures per Q2 |
| §2.5 | إدارة حسابات التواصل الاجتماعي والرد على التعليقات والاستفسارات بالتنسيق مع قسم خدمة العملاء. | — | — | 🔜 M4 — replies need the CS unified inbox (CS §6.4) |
| §2.6 | متابعة أداء كل حملة، وإعداد تقرير تحليلي خلال 7 أيام من تاريخ انتهائها. | `reportDueAt` = end + `marketing.campaignReportDays` (7 calendar days, Q15); job `marketing.campaigns.reports` raises the task and the overdue notice; `modules/marketing/service.ts` `submitCampaignReport`; per-campaign results in the project analysis tab | `marketing-m1.test.ts` «when a campaign ends the owner gets a report task once» | ✅ M1 |
| §2.7 | اعتماد المواد التسويقية قبل النشر، والتحقق من توافقها مع الهوية البصرية المعتمدة. | — | — | 🔜 M3 — Q11 |
| §2.8 | متابعة الميزانية والمصاريف التسويقية وربطها بالمشاريع والحملات ذات العلاقة. | Expenses linked to a project and optionally a campaign (`MktExpense`), budget report per project, spend card on the dashboard | `marketing-m2.test.ts` «the whole cycle on one record and one number», «rejection needs a reason…», «monthly report against the budget» | ✅ M2 |

## §3 المتطلبات الوظيفية (Functional Requirements)

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §3 | MKT-01 — تتبع مصدر تحميل التطبيق والتسجيل باستخدام UTM أو رمز ترويجي — عالية | — | — | 🔜 M3 — Q2 |
| §3 | MKT-02 — إرسال إشعارات ورسائل مستهدفة حسب شريحة العميل — عالية | — | — | 🔜 M4 — waits for the customer app decision (Q2) |
| §3 | MKT-03 — توفير دليل الهوية البصرية ومكتبة للمواد التسويقية المعتمدة — متوسطة | — | — | 🔜 M3 — Q18 |
| §3 | MKT-04 — توفير لوحة متابعة لأداء الحملات والميزانية المصروفة — متوسطة | `/marketing/dashboard` (campaign and content cards, per-project lines); «الميزانية المصروفة» = card «المصروفات التسويقية» (paid by Finance) and the budget report | `marketing-m2.test.ts` «monthly report against the budget» | ✅ M2 |
| §3 | MKT-05 — توفير برنامج إحالة داخل التطبيق (ادعُ صديقاً) — متوسطة | — | — | 🔜 M4 — waits for the customer app decision (Q2) |
| §3 | MKT-06 — توفير أداة لجدولة ونشر المحتوى — منخفضة | — | — | 🔜 M4 |

## §4 مؤشرات الأداء الرئيسية (KPIs)

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §4 | يجب أن يتيح النظام إضافة المؤشرات وتحديد مستهدفاتها من مدير القسم، مع إمكانية تعديلها حسب الخطة التسويقية المعتمدة. | `mktMetricDefinitions` + `mktTargets` (append-only versions); `modules/marketing/analysis.service.ts` `createMetric`, `setTarget`, `withdrawTarget`; `/marketing/kpi` | `marketing-m1.test.ts` «targets are append-only versions»; `marketing-m1.test.ts` «the manager designs the analysis form per project» | ✅ M1 |
| §4 | تكلفة اكتساب العميل (CAC) — تكلفة الحملات ÷ عدد العملاء الجدد الناتجين عنها — يُحدد حسب الميزانية — شهري | `computedMetric` `cac` = paid expenses ÷ «عدد العملاء من الترويج» of the same month and scope; «لا توجد بيانات» when either is missing | `marketing-m2.test.ts` «monthly report against the budget» | 🟡 M2 — customers are typed / imported until attribution (M3) |
| §4 | التحميلات الجديدة — عدد التحميلات الجديدة من المتاجر — يُحدد في الخطة السنوية — شهري | — | — | 🔜 M3 — manual / imported until the app is connected (Q2) |
| §4 | التحويل من تحميل إلى أول طلب — عدد المستخدمين الذين نفذوا أول طلب ÷ التحميلات المؤهلة للقياس × 100 — 30% فأعلى — شهري | — | — | 🔜 M3 — manual / imported until the app is connected (Q2) |
| §4 | معدل التفاعل — إجمالي التفاعلات ÷ المشاهدات × 100 — 3% فأعلى — شهري | Formula metric `engagement_rate` = (likes + comments + shares + saves) ÷ views; spec target 3% as default; `modules/marketing/analysis.service.ts` `buildCards` | `marketing-m1.test.ts` «actuals: typed and imported numbers are never mixed»; `marketing-m1.test.ts` «staff add content, only the manager marks it published» | ✅ M1 |
| §4 | العملاء المحتملون من الشركات — عدد العملاء المحتملين المحولين إلى قسم المبيعات — يُحدد في الخطة السنوية — شهري | — | — | 🔜 M3 — Q7 |
| §4 | عدد المنشورات — إجمالي المنشورات المنشورة خلال الفترة — حسب خطة المحتوى — شهري | Computed from published `mktContentItems` in the month («عدد المنشورات» = every published piece; photos / videos / reels by type); `modules/marketing/analysis.service.ts` | `marketing-m1.test.ts` «staff add content, only the manager marks it published» | ✅ M1 |
| §4 | عدد الصور المنشورة — إجمالي الصور المنشورة — حسب خطة المحتوى — شهري | Computed from published `mktContentItems` in the month («عدد المنشورات» = every published piece; photos / videos / reels by type); `modules/marketing/analysis.service.ts` | `marketing-m1.test.ts` «staff add content, only the manager marks it published» | ✅ M1 |
| §4 | عدد الفيديوهات المنشورة — إجمالي الفيديوهات المنشورة — حسب خطة المحتوى — شهري | Computed from published `mktContentItems` in the month («عدد المنشورات» = every published piece; photos / videos / reels by type); `modules/marketing/analysis.service.ts` | `marketing-m1.test.ts` «staff add content, only the manager marks it published» | ✅ M1 |
| §4 | عدد الريلز المنشورة — إجمالي مقاطع Reels المنشورة — حسب خطة المحتوى — شهري | Computed from published `mktContentItems` in the month («عدد المنشورات» = every published piece; photos / videos / reels by type); `modules/marketing/analysis.service.ts` | `marketing-m1.test.ts` «staff add content, only the manager marks it published» | ✅ M1 |
| §4 | نسبة الالتزام بخطة المحتوى — المحتوى المنشور ÷ المحتوى المخطط × 100 — يُحدد من مدير القسم — شهري | `content_adherence` = published ÷ planned items of the approved content calendar; `modules/marketing/analysis.service.ts` `computedMetric` | `marketing-m1.test.ts` «staff see the figures of their own projects only» | ✅ M1 |
| §4 ملاحظة تقنية مهمة | يجب أن يحتوي النظام على خانات مستقلة لتسجيل عدد الصور والفيديوهات والريلز المنشورة لكل منصة، وليس الاكتفاء بعدد المنشورات الإجمالي؛ وذلك لتمكين الإدارة من تحليل العلاقة بين نوع المحتوى وحجم النشر والنتائج المحققة، ومعرفة أي نوع من المحتوى يحقق أفضل أداء. | `mktContentItems` (platform + type per piece) → computed `posts / photos / videos / reels` per platform; `modules/marketing/analysis.service.ts` `cells`; `contentByPlatform` on `/marketing/kpi` | `marketing-m1.test.ts` «staff add content, only the manager marks it published» | ✅ M1 |

## §5 المخرجات والتقارير

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §5 | يتيح النظام إنشاء التقارير التالية: | `modules/marketing/reports.ts`: export resources `marketing.report.*` on the core export builder; `/marketing/reports` | `marketing-m1.test.ts` «reports run on the export builder» | 🟡 M2 — seven of nine; campaign results and leads M3 |
| §5 | الخطة التسويقية السنوية. | `modules/marketing/reports.ts` `marketing.report.annual_plan` | `marketing-m1.test.ts` «reports run on the export builder»; `marketing-notifications.test.ts` «the nine reports of MKT §5» | ✅ M1 |
| §5 | تقويم المحتوى الشهري. | `modules/marketing/reports.ts` `marketing.report.content_calendar` | `marketing-m1.test.ts` «reports run on the export builder»; `marketing-notifications.test.ts` «the nine reports of MKT §5» | ✅ M1 |
| §5 | تقرير أداء شهري لكل حملة. | `modules/marketing/reports.ts` `marketing.report.campaign_monthly` | `marketing-m1.test.ts` «reports run on the export builder»; `marketing-notifications.test.ts` «the nine reports of MKT §5» | ✅ M1 |
| §5 | تقرير أداء لكل منصة تسويقية. | `modules/marketing/reports.ts` `marketing.report.platform` | `marketing-m1.test.ts` «reports run on the export builder»; `marketing-notifications.test.ts` «the nine reports of MKT §5» | ✅ M1 |
| §5 | تقرير المصروفات والميزانية. | Export resource `marketing.report.expenses_budget` (`reports.ts`) + the on-screen report | `marketing-m2.test.ts` «monthly report against the budget» | ✅ M2 |
| §5 | تقرير التحميلات والعملاء الجدد والطلبات الناتجة عن الحملات. | — | — | 🔜 M3 |
| §5 | تقرير المحتوى المنشور حسب النوع والمنصة. | `modules/marketing/reports.ts` `marketing.report.content_by_type_platform` | `marketing-m1.test.ts` «reports run on the export builder»; `marketing-notifications.test.ts` «the nine reports of MKT §5» | ✅ M1 |
| §5 | تقرير مقارنة المستهدف بالنتائج الفعلية. | `modules/marketing/reports.ts` `marketing.report.target_vs_actual` | `marketing-m1.test.ts` «reports run on the export builder»; `marketing-notifications.test.ts` «the nine reports of MKT §5» | ✅ M1 |
| §5 | تقرير العملاء المحتملين المحولين إلى قسم المبيعات. | — | — | 🔜 M3 |
| §5 | يجب أن تكون التقارير قابلة للتصفية حسب المشروع، والحملة، والمنصة، والفترة الزمنية، ونوع المحتوى، مع إمكانية تصديرها بصيغتي Excel وPDF. | `mktReportFiltersSchema` (projectId, campaignId, platform, from / to, contentType); Excel and printable HTML from `core/export` | `marketing-m1.test.ts` «reports run on the export builder» | 🟡 M1 — PDF is printable HTML until the renderer (DECISIONS §1) |

## §6 إيرادات القسم والمشاريع

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6 | يحتاج قسم التسويق إلى صلاحية الاطلاع على المشاريع المرتبطة به ومتابعة المستندات والعوائد والأنشطة التسويقية الخاصة بها. | `marketing.projects:view` (every project card) + `marketing.projects.file` (owner, members, manager, executive); `modules/marketing/service.ts` | `marketing-m1.test.ts` «Q13: every member sees the basic card» | ✅ M1 |
| §6.1 | عرض جميع المشاريع المسجلة في النظام. | `GET /marketing/projects` — every member sees every project card (Q13); `/marketing/projects` | `marketing-m1.test.ts` «Q13: every member sees the basic card» | ✅ M1 |
| §6.2 | رفع تقارير المشاركة في المعارض والمؤتمرات والمناسبات. | Project document type `event_report` (versions, uploader, time); «المستندات والعقود» tab | `marketing-m1.test.ts` «documents and contracts are kept in the project file» | ✅ M1 |
| §6.3 | رفع عقود التعاون والشراكات التسويقية. | `mktContracts` + signed file as project document with expiry alert; `modules/marketing/service.ts` `addContract` | `marketing-m1.test.ts` «documents and contracts are kept in the project file» | ✅ M1 |
| §6.4 | رفع الفواتير والمستندات المالية ذات العلاقة. | Project document type `financial` | `marketing-m1.test.ts` «documents and contracts are kept in the project file» | ✅ M1 |
| §6.5 | رفع الخطة التشغيلية للقسم. | `mktPlans` kind `operating` (department, no project) with its file and items; `modules/marketing/plans.service.ts` | `marketing-m1.test.ts` «an approved plan changes only through a new version»; «a new version keeps what was done»; «Q13: the operating plan of a project follows the project file» | ✅ M1 |
| §6.6 | متابعة نسبة الالتزام بالخطة التشغيلية. | Adherence = items done ÷ items due to date (Q8); `modules/marketing/plans.service.ts` `planAdherence`, `setPlanItemStatus`; KPI `operating_plan_adherence` | `marketing-m1.test.ts` «an approved plan changes only through a new version»; «a new version keeps what was done»; «Q13: the operating plan of a project follows the project file» | ✅ M1 |
| §6.7 | الاطلاع على الإيرادات أو العوائد المرتبطة بالمشاريع، مع ربط البيانات المالية بالقسم المالي، وعدم السماح بتعديل الأرقام المالية المعتمدة من قسم التسويق. | Read-only «الإيرادات المرتبطة بالمشروع» on the project (`revenue.available: false`); no input exists on the Marketing side (golden rule 5) | `marketing-m1.test.ts` «Q13: every member sees the basic card» | 🟡 M1 — figures with Finance phase 2 |

## §7 زر المشاريع (Projects Management)

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §7 | يتم إنشاء صفحة رئيسية باسم «المشاريع»، تحتوي على خيارين: | `/marketing/projects`: the list opens an existing project; «إنشاء مشروع جديد» for the manager | `marketing-m1.test.ts` «only the manager creates a project»; `marketing-m1.test.ts` «Q13: every member sees the basic card» | ✅ M1 |
| §7 | الدخول إلى مشروع قائم. | `/marketing/projects`: the list opens an existing project; «إنشاء مشروع جديد» for the manager | `marketing-m1.test.ts` «only the manager creates a project»; `marketing-m1.test.ts` «Q13: every member sees the basic card» | ✅ M1 |
| §7 | إنشاء مشروع جديد. | `/marketing/projects`: the list opens an existing project; «إنشاء مشروع جديد» for the manager | `marketing-m1.test.ts` «only the manager creates a project»; `marketing-m1.test.ts` «Q13: every member sees the basic card» | ✅ M1 |
| §7.1 | اسم المشروع — الاسم الرسمي للمشروع | `mktProjects` field; `modules/marketing/service.ts` `createProject`, `updateProject`; «إنشاء مشروع جديد» dialog | `marketing-m1.test.ts` «only the manager creates a project» | ✅ M1 |
| §7.1 | شعار المشروع — رفع صورة الشعار | `logoAttachmentId`; upload in «تعديل بيانات المشروع», «عرض شعار المشروع» | `marketing-m1.test.ts` «only the manager creates a project» | 🟡 M1 — uploaded and opened; not shown as an image on the card |
| §7.1 | الملف التعريفي — رفع الملف التعريفي للمشروع | Project document type `profile` | `marketing-m1.test.ts` «documents and contracts are kept in the project file» | ✅ M1 |
| §7.1 | الخطة التشغيلية — رفع الخطة التشغيلية للمشروع | Document type `operating_plan`, and the operating plan of the project with items («الخطة التشغيلية» tab) | `marketing-m1.test.ts` «documents and contracts are kept in the project file»; `marketing-m1.test.ts` «an approved plan changes only through a new version»; «a new version keeps what was done»; «Q13: the operating plan of a project follows the project file» | ✅ M1 |
| §7.1 | الاستراتيجية التسويقية — تحديد استراتيجية المشروع وأهدافه | `mktProjects` field; `modules/marketing/service.ts` `createProject`, `updateProject`; «إنشاء مشروع جديد» dialog | `marketing-m1.test.ts` «only the manager creates a project» | ✅ M1 |
| §7.1 | المنصات المفعلة — تحديد المنصات المستخدمة في المشروع | `mktProjects` field; `modules/marketing/service.ts` `createProject`, `updateProject`; «إنشاء مشروع جديد» dialog | `marketing-m1.test.ts` «only the manager creates a project» | ✅ M1 |
| §7.1 | بيانات الحسابات — اسم المستخدم وكلمة المرور أو ربط الحسابات بطريقة آمنة | `mktPlatformAccounts`: handle, responsible, `credentialLocation`, second-factor holder — **no password field** (Q1, strict schema and model); `modules/marketing/service.ts` `saveAccount` | `marketing-m1.test.ts` «Q1: a platform account never stores a password» | ✅ M1 — direct linking (OAuth) M4 |
| §7.1 | عقود التعاون — رفع عقود المؤثرين والمشاهير والجهات المتعاونة | `mktContracts`, kinds from `marketing.contractKinds` | `marketing-m1.test.ts` «documents and contracts are kept in the project file» | ✅ M1 |
| §7.1 | المستندات الرسمية — السجل التجاري والتراخيص والمستندات الأخرى ذات العلاقة | Project document type `official`, optional expiry | `marketing-m1.test.ts` «documents and contracts are kept in the project file» | ✅ M1 |
| §7.1 | التقارير — رفع تقارير الأداء والمتابعة | Project document type `performance_report` | `marketing-m1.test.ts` «documents and contracts are kept in the project file» | ✅ M1 |
| §7.1 | حالة المشروع — مخطط، قيد التنفيذ، متوقف، مكتمل، ملغي | `MKT_PROJECT_STATES`; `modules/marketing/service.ts` `setProjectState` (reason for متوقف / ملغي) | `marketing-m1.test.ts` «project states are the five of MKT §7.1» | ✅ M1 |
| §7.1 | المسؤول عن المشروع — تحديد الموظف المسؤول | `mktProjects` field; `modules/marketing/service.ts` `createProject`, `updateProject`; «إنشاء مشروع جديد» dialog | `marketing-m1.test.ts` «only the manager creates a project» | ✅ M1 |
| §7.1 | تاريخ البداية والنهاية — تحديد مدة المشروع | `mktProjects` field; `modules/marketing/service.ts` `createProject`, `updateProject`; «إنشاء مشروع جديد» dialog | `marketing-m1.test.ts` «only the manager creates a project» | ✅ M1 |
| §7.1 متطلبات إضافية | إمكانية إضافة أكثر من منصة لكل مشروع. | `platforms[]` on the project; several accounts | `marketing-m1.test.ts` «Q1: a platform account never stores a password» | ✅ M1 |
| §7.1 متطلبات إضافية | إمكانية إضافة أكثر من عقد تعاون. | Several `mktContracts` per project, each with its own expiry document | `marketing-m1.test.ts` «documents and contracts are kept in the project file» | ✅ M1 |
| §7.1 متطلبات إضافية | حفظ جميع المستندات في ملف المشروع. | `core/documents` rows owned by `marketing_project` | `marketing-m1.test.ts` «documents and contracts are kept in the project file» | ✅ M1 |
| §7.1 متطلبات إضافية | تحديد صلاحيات الاطلاع والتعديل حسب المستخدم. | `modules/marketing/access.ts`: card vs file, owner / member / manager / executive; field rules on accounts | `marketing-m1.test.ts` «Q13: every member sees the basic card»; `marketing-m1.test.ts` «roles are implied by the department» | ✅ M1 |
| §7.1 متطلبات إضافية | تسجيل تاريخ رفع وتعديل كل مستند واسم الموظف الذي قام بالإجراء. | Each upload is a version row with `uploadedBy` and time; `mktEvents` log | `marketing-m1.test.ts` «documents and contracts are kept in the project file» | ✅ M1 |
| §7.1 متطلبات إضافية | عدم حفظ كلمات المرور بشكل مكشوف؛ تستخدم آلية آمنة لإدارة بيانات الدخول أو الربط المباشر بالحسابات عند توفره. | No login is stored anywhere; `credentialLocation` says where it is kept; views audited as sensitive | `marketing-m1.test.ts` «Q1: a platform account never stores a password» | ✅ M1 |

## §8 المصروفات والطلبات المالية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §8 | إنشاء صفحة باسم «المصروفات» تحتوي على بوكس لإضافة طلب مصروف جديد، وربطه بالمشروع أو الحملة التسويقية. | `/marketing/expenses` with «طلب مصروف جديد» (`RequestsPages.tsx` `ExpenseDialog`); `requests.service.ts` `createExpense` — project required, campaign optional | `marketing-m2.test.ts` «the whole cycle on one record and one number», «rejection needs a reason…», «monthly report against the budget» | ✅ M2 |
| §8.1 | رقم الطلب (تلقائي). | `MktExpense` (`model.ts`), `createMktExpenseSchema`; number `FRQ-YYYY-#####` (reserved Finance prefix, Q4); type from `marketing.expenseTypes` (provisional list) | `marketing-m2.test.ts` «the whole cycle on one record and one number», «rejection needs a reason…», «monthly report against the budget» | ✅ M2 |
| §8.1 | اسم المشروع أو الحملة. | `MktExpense` (`model.ts`), `createMktExpenseSchema`; number `FRQ-YYYY-#####` (reserved Finance prefix, Q4); type from `marketing.expenseTypes` (provisional list) | `marketing-m2.test.ts` «the whole cycle on one record and one number», «rejection needs a reason…», «monthly report against the budget» | ✅ M2 |
| §8.1 | نوع الطلب. | `MktExpense` (`model.ts`), `createMktExpenseSchema`; number `FRQ-YYYY-#####` (reserved Finance prefix, Q4); type from `marketing.expenseTypes` (provisional list) | `marketing-m2.test.ts` «the whole cycle on one record and one number», «rejection needs a reason…», «monthly report against the budget» | ✅ M2 |
| §8.1 | وصف المحتوى أو الغرض من المصروف. | `MktExpense` (`model.ts`), `createMktExpenseSchema`; number `FRQ-YYYY-#####` (reserved Finance prefix, Q4); type from `marketing.expenseTypes` (provisional list) | `marketing-m2.test.ts` «the whole cycle on one record and one number», «rejection needs a reason…», «monthly report against the budget» | ✅ M2 |
| §8.1 | المبلغ المطلوب. | `MktExpense` (`model.ts`), `createMktExpenseSchema`; number `FRQ-YYYY-#####` (reserved Finance prefix, Q4); type from `marketing.expenseTypes` (provisional list) | `marketing-m2.test.ts` «the whole cycle on one record and one number», «rejection needs a reason…», «monthly report against the budget» | ✅ M2 |
| §8.1 | المرفقات وعروض الأسعار إن وجدت. | `MktExpense` (`model.ts`), `createMktExpenseSchema`; number `FRQ-YYYY-#####` (reserved Finance prefix, Q4); type from `marketing.expenseTypes` (provisional list) | `marketing-m2.test.ts` «the whole cycle on one record and one number», «rejection needs a reason…», «monthly report against the budget» | ✅ M2 |
| §8.1 | اسم مقدم الطلب. | `MktExpense` (`model.ts`), `createMktExpenseSchema`; number `FRQ-YYYY-#####` (reserved Finance prefix, Q4); type from `marketing.expenseTypes` (provisional list) | `marketing-m2.test.ts` «the whole cycle on one record and one number», «rejection needs a reason…», «monthly report against the budget» | ✅ M2 |
| §8.1 | تاريخ الطلب. | `MktExpense` (`model.ts`), `createMktExpenseSchema`; number `FRQ-YYYY-#####` (reserved Finance prefix, Q4); type from `marketing.expenseTypes` (provisional list) | `marketing-m2.test.ts` «the whole cycle on one record and one number», «rejection needs a reason…», «monthly report against the budget» | ✅ M2 |
| §8.1 | حالة الطلب. | `MktExpense` (`model.ts`), `createMktExpenseSchema`; number `FRQ-YYYY-#####` (reserved Finance prefix, Q4); type from `marketing.expenseTypes` (provisional list) | `marketing-m2.test.ts` «the whole cycle on one record and one number», «rejection needs a reason…», «monthly report against the budget» | ✅ M2 |
| §8.2.1 | يقوم موظف التسويق بإضافة طلب المصروف وإرفاق المستندات. | `createExpense` by staff on their projects, attachments claimed on the request; the manager is told and sends it (Q6) | `marketing-m2.test.ts` «the whole cycle on one record and one number», «rejection needs a reason…», «monthly report against the budget» | ✅ M2 |
| §8.2.2 | يُرسل إشعار إلى قسم المالية لمراجعة الطلب. | `expenseAction` `submit` → notification `marketing.expense.awaiting_finance` to Finance members; outbox `marketing.expense.sent_to_finance` | `marketing-m2.test.ts` «the whole cycle on one record and one number», «rejection needs a reason…», «monthly report against the budget» | ✅ M2 |
| §8.2.3 | يقوم قسم المالية بالموافقة أو الرفض مع توضيح السبب. | workflow `marketing_expense`: `finance_approve` / `finance_reject` (reason required) by the Finance manager only, never the requester or sender; `finance_return` for completion | `marketing-m2.test.ts` «the whole cycle on one record and one number», «rejection needs a reason…», «monthly report against the budget» | ✅ M2 |
| §8.2.4 | تظهر حالة الطلب في حساب قسم التسويق. | expense page and list show state, holder, Finance decision, amounts and payment proof; notification `marketing.expense.updated` | `marketing-m2.test.ts` «the whole cycle on one record and one number», «rejection needs a reason…», «monthly report against the budget» | ✅ M2 |
| §8.2.5 | يتم تسجيل جميع إجراءات الاعتماد والتعديل في سجل الطلب. | `MktEvent` rows (`expense`) + core stage log + audit for every create, edit and transition; shown as «سجل الطلب» | `marketing-m2.test.ts` «the whole cycle on one record and one number», «rejection needs a reason…», «monthly report against the budget» | ✅ M2 |
| §8.2 الحالات المقترحة | جديد، بانتظار اعتماد المالية، معتمد، مرفوض، قيد الصرف، تم الصرف، ملغي. | `MKT_EXPENSE_STATES` + «يحتاج استكمال بيانات» (DECISIONS §25 Q3); Finance queue shows the FIN §5 label of the same state | `marketing-m2.test.ts` «the whole cycle on one record and one number», «rejection needs a reason…», «monthly report against the budget» | ✅ M2 |
| §8.2 التقارير | استخراج تقرير شهري للمصروفات، مع إمكانية الفرز حسب المشروع والحملة ونوع المصروف وحالة الطلب، ومقارنة المصروف الفعلي بالميزانية المعتمدة. | `expenseReport` (`/marketing/expenses/report`, tab «التقرير الشهري والميزانية») and export resource `marketing.report.expenses_budget`; spent = «تم الصرف» only, budget = planned (Q9) | `marketing-m2.test.ts` «the whole cycle on one record and one number», «rejection needs a reason…», «monthly report against the budget» | ✅ M2 |

## §9 التقويم المشترك (Shared Calendar)

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §9 | إنشاء تقويم مشترك بين الأقسام التالية: | Setting `marketing.sharedCalendarDepartments`; shared events in the one events store; `core/calendar/service.ts`, `routes.ts`; `/calendar/shared` | `marketing-m1.test.ts` «a shared event is visible to the three departments only» | ✅ M1 |
| §9 | التسويق. | Setting `marketing.sharedCalendarDepartments`; shared events in the one events store; `core/calendar/service.ts`, `routes.ts`; `/calendar/shared` | `marketing-m1.test.ts` «a shared event is visible to the three departments only» | ✅ M1 |
| §9 | المبيعات. | Setting `marketing.sharedCalendarDepartments`; shared events in the one events store; `core/calendar/service.ts`, `routes.ts`; `/calendar/shared` | `marketing-m1.test.ts` «a shared event is visible to the three departments only» | ✅ M1 |
| §9 | التنمية. | «التنمية» = «التنمية المستدامة والشراكات» (code `sustainability`, DECISIONS §25 Q14) in `marketing.sharedCalendarDepartments` | `marketing-m1.test.ts` «a shared event is visible to the three departments only» | ✅ M1 |
| §9 الغرض | تنسيق المناسبات والمعارض والمؤتمرات والفعاليات البيئية والحملات المشتركة، والتأكد من جاهزية الأقسام قبل موعد المناسبة. | Event kinds `marketing.eventKinds` (provisional list) + preparation fields and status | `marketing-m1.test.ts` «a shared event is visible to the three departments only»; `marketing-m1.test.ts` «preparation belongs to the responsible department» | ✅ M1 |
| §9 المدخلات | اسم المناسبة أو الفعالية. | `title`; shared-event dialog | `marketing-m1.test.ts` «a shared event is visible to the three departments only» | ✅ M1 |
| §9 المدخلات | نوع المناسبة. | `eventKind` (`marketing.eventKinds`, provisional); shared-event dialog | `marketing-m1.test.ts` «a shared event is visible to the three departments only» | ✅ M1 |
| §9 المدخلات | القسم المسؤول. | `responsibleDepartmentId`; shared-event dialog | `marketing-m1.test.ts` «a shared event is visible to the three departments only» | ✅ M1 |
| §9 المدخلات | الأقسام المشاركة. | `participatingDepartmentIds` → `departmentIds`; shared-event dialog | `marketing-m1.test.ts` «a shared event is visible to the three departments only» | ✅ M1 |
| §9 المدخلات | تاريخ ووقت المناسبة. | `startAt`, `endAt`; shared-event dialog | `marketing-m1.test.ts` «a shared event is visible to the three departments only» | ✅ M1 |
| §9 المدخلات | موقع المناسبة. | `location`; shared-event dialog | `marketing-m1.test.ts` «a shared event is visible to the three departments only» | ✅ M1 |
| §9 المدخلات | وصف المناسبة. | `description`; shared-event dialog | `marketing-m1.test.ts` «a shared event is visible to the three departments only» | ✅ M1 |
| §9 المدخلات | متطلبات التجهيز. | `prepRequirements`; shared-event dialog | `marketing-m1.test.ts` «preparation belongs to the responsible department» | ✅ M1 |
| §9 المدخلات | الموظفون المسؤولون. | `participantIds`; shared-event dialog | `marketing-m1.test.ts` «a shared event is visible to the three departments only» | ✅ M1 |
| §9 المدخلات | تاريخ بدء التجهيز. | `prepStartAt`; shared-event dialog | `marketing-m1.test.ts` «preparation belongs to the responsible department» | ✅ M1 |
| §9 المدخلات | المرفقات. | `attachmentIds` (owner `calendar_event`); shared-event dialog | `marketing-m1.test.ts` «preparation belongs to the responsible department» | ✅ M1 |
| §9 المدخلات | حالة التجهيز. | `prepStatus` (`marketing.prepStatuses`, provisional; responsible department only); shared-event dialog | `marketing-m1.test.ts` «preparation belongs to the responsible department» | ✅ M1 |
| §9 الخصائص | إمكانية إضافة مناسبة أو تذكير. | Members of the three departments create shared events (`assertSharedEvent`) | `marketing-m1.test.ts` «a shared event is visible to the three departments only» | ✅ M1 |
| §9 الخصائص | ظهور المناسبة للأقسام المشاركة. | `eventVisibilityFilter`: shared events of my department; managers told once (`calendar.shared_event.created`) | `marketing-m1.test.ts` «a shared event is visible to the three departments only» | ✅ M1 |
| §9 الخصائص | إرسال إشعارات قبل موعد المناسبة. | `calendar.reminders` (1 day and 1 hour before, to participants and the departments' managers) + `calendar.prep_reminders` | `marketing-m1.test.ts` «preparation belongs to the responsible department» | ✅ M1 |
| §9 الخصائص | إمكانية إرفاق المهام المرتبطة بالمناسبة. | Task source `calendar_event`; tasks listed on the event | `marketing-m1.test.ts` «preparation belongs to the responsible department» | ✅ M1 |
| §9 الخصائص | عرض التقويم بشكل يومي وأسبوعي وشهري. | `CalendarGrid` day / week / month on `/calendar/shared` | — | 🟡 M1 — screen not checked in a browser |

## §10 طلبات المشتريات والتجهيزات

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §10 | إنشاء خاصية «رفع تذكرة إلى قسم المشتريات» لطلب المواد أو الخدمات اللازمة للأنشطة التسويقية. | `/marketing/procurement` with «رفع تذكرة إلى قسم المشتريات» (`TicketDialog`); `createTicket` | `marketing-m2.test.ts` «the whole route on one ticket and one number», «a ticket may hang on a shared event…» | ✅ M2 |
| §10.1 | رقم التذكرة (تلقائي). | `MktTicket` (`model.ts`), `createMktTicketSchema`; number `PRQ-YYYY-#####`; project or shared-calendar event; type from `marketing.procurementTypes` (provisional list) | `marketing-m2.test.ts` «the whole route on one ticket and one number», «a ticket may hang on a shared event…» | ✅ M2 |
| §10.1 | اسم المشروع أو المناسبة. | `MktTicket` (`model.ts`), `createMktTicketSchema`; number `PRQ-YYYY-#####`; project or shared-calendar event; type from `marketing.procurementTypes` (provisional list) | `marketing-m2.test.ts` «the whole route on one ticket and one number», «a ticket may hang on a shared event…» | ✅ M2 |
| §10.1 | نوع الطلب. | `MktTicket` (`model.ts`), `createMktTicketSchema`; number `PRQ-YYYY-#####`; project or shared-calendar event; type from `marketing.procurementTypes` (provisional list) | `marketing-m2.test.ts` «the whole route on one ticket and one number», «a ticket may hang on a shared event…» | ✅ M2 |
| §10.1 | وصف المواد أو الخدمات المطلوبة. | `MktTicket` (`model.ts`), `createMktTicketSchema`; number `PRQ-YYYY-#####`; project or shared-calendar event; type from `marketing.procurementTypes` (provisional list) | `marketing-m2.test.ts` «the whole route on one ticket and one number», «a ticket may hang on a shared event…» | ✅ M2 |
| §10.1 | الكمية والمواصفات. | `MktTicket` (`model.ts`), `createMktTicketSchema`; number `PRQ-YYYY-#####`; project or shared-calendar event; type from `marketing.procurementTypes` (provisional list) | `marketing-m2.test.ts` «the whole route on one ticket and one number», «a ticket may hang on a shared event…» | ✅ M2 |
| §10.1 | تاريخ الاحتياج. | `MktTicket` (`model.ts`), `createMktTicketSchema`; number `PRQ-YYYY-#####`; project or shared-calendar event; type from `marketing.procurementTypes` (provisional list) | `marketing-m2.test.ts` «the whole route on one ticket and one number», «a ticket may hang on a shared event…» | ✅ M2 |
| §10.1 | المرفقات أو الصور التوضيحية. | `MktTicket` (`model.ts`), `createMktTicketSchema`; number `PRQ-YYYY-#####`; project or shared-calendar event; type from `marketing.procurementTypes` (provisional list) | `marketing-m2.test.ts` «the whole route on one ticket and one number», «a ticket may hang on a shared event…» | ✅ M2 |
| §10.1 | الموظف مقدم الطلب. | `MktTicket` (`model.ts`), `createMktTicketSchema`; number `PRQ-YYYY-#####`; project or shared-calendar event; type from `marketing.procurementTypes` (provisional list) | `marketing-m2.test.ts` «the whole route on one ticket and one number», «a ticket may hang on a shared event…» | ✅ M2 |
| §10.1 | ملاحظات إضافية. | `MktTicket` (`model.ts`), `createMktTicketSchema`; number `PRQ-YYYY-#####`; project or shared-calendar event; type from `marketing.procurementTypes` (provisional list) | `marketing-m2.test.ts` «the whole route on one ticket and one number», «a ticket may hang on a shared event…» | ✅ M2 |
| §10.2.1 | يقوم قسم التسويق برفع التذكرة إلى قسم المشتريات. | `ticketAction` `submit` by the Marketing manager (Q6) → Procurement queue `/incoming/marketing-procurement`, notification `marketing.procurement.incoming` | `marketing-m2.test.ts` «the whole route on one ticket and one number», «a ticket may hang on a shared event…» | ✅ M2 |
| §10.2.2 | يقوم قسم المشتريات بمراجعة الطلب وتوفير عروض الأسعار. | `addTicketQuote` (Procurement only, while «قيد المراجعة»): supplier, amount, file, delivery days; quotes append-only | `marketing-m2.test.ts` «the whole route on one ticket and one number», «a ticket may hang on a shared event…» | ✅ M2 |
| §10.2.3 | يتم تحويل عروض الأسعار إلى قسم المالية للمراجعة والاعتماد. | `send_to_finance` with the recommended quote → Finance queue, notification `marketing.procurement.awaiting_finance` | `marketing-m2.test.ts` «the whole route on one ticket and one number», «a ticket may hang on a shared event…» | ✅ M2 |
| §10.2.4 | عند الموافقة المالية، يصل إشعار إلى قسم المشتريات للبدء في التنفيذ. | `finance_approve` (Finance manager, one quote) → notification `marketing.procurement.updated` to Procurement and Marketing | `marketing-m2.test.ts` «the whole route on one ticket and one number», «a ticket may hang on a shared event…» | ✅ M2 |
| §10.2.5 | يتم تحديث حالة الطلب إلى «قيد المعالجة». | `start_execution` «قيد التنفيذ» and `mark_processing` «قيد المعالجة» by Procurement (both kept, Q12) | `marketing-m2.test.ts` «the whole route on one ticket and one number», «a ticket may hang on a shared event…» | ✅ M2 |
| §10.2.6 | عند الانتهاء، يتم تحديث الحالة إلى «تم التسليم لقسم التسويق». | `deliver` → «تم التسليم», delivery date and note on the ticket | `marketing-m2.test.ts` «the whole route on one ticket and one number», «a ticket may hang on a shared event…» | ✅ M2 |
| §10.2.7 | يتم إشعار مقدم الطلب بإتمام التسليم. | notification `marketing.procurement.delivered` to the requester and the Marketing managers; outbox `marketing.procurement.delivered` | `marketing-m2.test.ts` «the whole route on one ticket and one number», «a ticket may hang on a shared event…» | ✅ M2 |
| §10.2 الحالات | جديد، قيد المراجعة، بانتظار اعتماد المالية، معتمد، قيد التنفيذ، قيد المعالجة، تم التسليم، مرفوض، ملغي. | `MKT_TICKET_STATES`, workflow `marketing_procurement` (editable in `/admin/workflows`) | `marketing-m2.test.ts` «the whole route on one ticket and one number», «a ticket may hang on a shared event…» | ✅ M2 |
| §10.2 صلاحيات قسم التسويق | متابعة الطلب والاطلاع على حالته وملاحظاته وتأكيد استلام المواد، دون صلاحية تعديل عروض الأسعار أو اعتمادها مالياً. | Marketing reads state, notes and quotes and confirms receipt (`confirmTicketReceipt`); quotes and the financial decision answer 403 to Marketing roles | `marketing-m2.test.ts` «the whole route on one ticket and one number», «a ticket may hang on a shared event…» | ✅ M2 |

## §11 تقويم المهام (Tasks Calendar)

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §11 | إنشاء تقويم خاص بمهام قسم التسويق، يتيح لمدير القسم والموظفين إدارة المهام ومتابعتها. | `/marketing/tasks`: the department's tasks (one tasks store) on a calendar | `marketing-m1.test.ts` «task calendar: the manager assigns a task» | ✅ M1 |
| §11 آلية العمل | مدير القسم يستطيع إضافة مهمة وتوجيهها إلى موظف محدد. | `POST /tasks` with `assigneeId` (department scope of the manager) | `marketing-m1.test.ts` «task calendar: the manager assigns a task» | ✅ M1 |
| §11 آلية العمل | الموظف يستطيع إضافة مهمة لنفسه. | `marketing_staff` grant `tasks:create` scope `own` (self-assignment only) | `marketing-m1.test.ts` «task calendar: the manager assigns a task» | ✅ M1 |
| §11 آلية العمل | إمكانية ربط المهمة بمشروع أو حملة أو مناسبة. | Task sources `marketing_project`, `marketing_campaign`, `calendar_event` with record resolvers | `marketing-m1.test.ts` «task calendar: the manager assigns a task»; `marketing-m1.test.ts` «preparation belongs to the responsible department» | ✅ M1 |
| §11 آلية العمل | تحديد تاريخ بداية المهمة وتاريخ التسليم. | Core task fields (start, due, priority, assignee, status) in the Marketing task dialog and `TaskDialog` | `marketing-m1.test.ts` «task calendar: the manager assigns a task» | ✅ M1 |
| §11 آلية العمل | تحديد الأولوية والمسؤول. | Core task fields (start, due, priority, assignee, status) in the Marketing task dialog and `TaskDialog` | `marketing-m1.test.ts` «task calendar: the manager assigns a task» | ✅ M1 |
| §11 آلية العمل | إضافة وصف ومرفقات وملاحظات. | Description and attachments in the task dialog; notes = task comments and history (core) | `marketing-m1.test.ts` «task calendar: the manager assigns a task» | ✅ M1 |
| §11 آلية العمل | تحديث حالة المهمة. | Core task fields (start, due, priority, assignee, status) in the Marketing task dialog and `TaskDialog` | `marketing-m1.test.ts` «task calendar: the manager assigns a task» | ✅ M1 |
| §11 الحالات | جديدة، قيد التنفيذ، بانتظار المراجعة، مكتملة، متأخرة، ملغاة. | `TASK_STATUSES` in core (built from this list in phase 1) | core `tasks.test.ts` | ✅ M1 |
| §11 الألوان المقترحة | أحمر: مهام متأخرة. | `taskTone` in `pages/tasks/_data.ts`, legend on `/marketing/tasks` | web `pages/tasks/_data.test.ts` | ✅ M1 |
| §11 الألوان المقترحة | برتقالي: مهام ذات أولوية عالية. | `taskTone` in `pages/tasks/_data.ts`, legend on `/marketing/tasks` | web `pages/tasks/_data.test.ts` | ✅ M1 |
| §11 الألوان المقترحة | أزرق: مهام قيد التنفيذ. | `taskTone` in `pages/tasks/_data.ts`, legend on `/marketing/tasks` | web `pages/tasks/_data.test.ts` | ✅ M1 |
| §11 الألوان المقترحة | أخضر: مهام مكتملة. | `taskTone` in `pages/tasks/_data.ts`, legend on `/marketing/tasks` | web `pages/tasks/_data.test.ts` | ✅ M1 |
| §11 الألوان المقترحة | رمادي: مهام لم تبدأ. | `taskTone` in `pages/tasks/_data.ts`, legend on `/marketing/tasks` | web `pages/tasks/_data.test.ts` | ✅ M1 |
| §11 | تظهر المهام في التقويم اليومي والأسبوعي والشهري، مع إرسال إشعارات قبل موعد التسليم وعند التأخير. | `CalendarGrid` day / week / month by due date; reminders by the core job `tasks.reminders` | `marketing-m1.test.ts` «task calendar: the manager assigns a task»; core `tasks.test.ts` | 🟡 M1 — calendar view not checked in a browser |

## §12 متابعة وتحليل أداء المشاريع والحملات (Project Performance Analysis)

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §12 | إنشاء صفحة داخل كل مشروع باسم «التقارير والتحليل»، تسمح لمدير القسم بتصميم نموذج متابعة خاص بالمشروع، واختيار المؤشرات التي يرغب في قياسها. | «التقارير والتحليل» tab of the project; `modules/marketing/analysis.service.ts` `projectAnalysis`, `saveAnalysisForm` | `marketing-m1.test.ts` «the manager designs the analysis form per project» | ✅ M1 |
| §12.1 | اسم المشروع — تحديد المشروع | Dimension of every actual: `projectId`, `campaignId`, `platform` (`marketing.platforms`) | `marketing-m1.test.ts` «actuals: typed and imported numbers are never mixed» | ✅ M1 |
| §12.1 | اسم الحملة — تحديد الحملة المرتبطة | Dimension of every actual: `projectId`, `campaignId`, `platform` (`marketing.platforms`) | `marketing-m1.test.ts` «actuals: typed and imported numbers are never mixed» | ✅ M1 |
| §12.1 | المنصة — Instagram، X، TikTok، Snapchat وغيرها | Dimension of every actual: `projectId`, `campaignId`, `platform` (`marketing.platforms`) | `marketing-m1.test.ts` «actuals: typed and imported numbers are never mixed» | ✅ M1 |
| §12.1 | عدد المنشورات — قياس حجم النشر | Built-in metric of the analysis form (`MKT_BUILTIN_METRICS`, `analysis: true`) | `marketing-m1.test.ts` «the manager designs the analysis form per project»; `marketing-notifications.test.ts` | ✅ M1 |
| §12.1 | عدد الصور — قياس المحتوى المصور | Built-in metric of the analysis form (`MKT_BUILTIN_METRICS`, `analysis: true`) | `marketing-m1.test.ts` «the manager designs the analysis form per project»; `marketing-notifications.test.ts` | ✅ M1 |
| §12.1 | عدد الفيديوهات — قياس محتوى الفيديو | Built-in metric of the analysis form (`MKT_BUILTIN_METRICS`, `analysis: true`) | `marketing-m1.test.ts` «the manager designs the analysis form per project»; `marketing-notifications.test.ts` | ✅ M1 |
| §12.1 | عدد الريلز — قياس مقاطع Reels | Built-in metric of the analysis form (`MKT_BUILTIN_METRICS`, `analysis: true`) | `marketing-m1.test.ts` «the manager designs the analysis form per project»; `marketing-notifications.test.ts` | ✅ M1 |
| §12.1 | عدد المشاهدات — قياس الوصول والمشاهدة | Built-in metric of the analysis form (`MKT_BUILTIN_METRICS`, `analysis: true`) | `marketing-m1.test.ts` «the manager designs the analysis form per project»; `marketing-notifications.test.ts` | ✅ M1 |
| §12.1 | عدد الإعجابات — قياس التفاعل | Built-in metric of the analysis form (`MKT_BUILTIN_METRICS`, `analysis: true`) | `marketing-m1.test.ts` «the manager designs the analysis form per project»; `marketing-notifications.test.ts` | ✅ M1 |
| §12.1 | عدد التعليقات — قياس التفاعل المباشر | Built-in metric of the analysis form (`MKT_BUILTIN_METRICS`, `analysis: true`) | `marketing-m1.test.ts` «the manager designs the analysis form per project»; `marketing-notifications.test.ts` | ✅ M1 |
| §12.1 | عدد المشاركات — قياس انتشار المحتوى | Built-in metric of the analysis form (`MKT_BUILTIN_METRICS`, `analysis: true`) | `marketing-m1.test.ts` «the manager designs the analysis form per project»; `marketing-notifications.test.ts` | ✅ M1 |
| §12.1 | عدد مرات الحفظ — قياس اهتمام الجمهور | Built-in metric of the analysis form (`MKT_BUILTIN_METRICS`, `analysis: true`) | `marketing-m1.test.ts` «the manager designs the analysis form per project»; `marketing-notifications.test.ts` | ✅ M1 |
| §12.1 | عدد الزيارات — قياس زيارات الحساب أو الرابط | Built-in metric of the analysis form (`MKT_BUILTIN_METRICS`, `analysis: true`) | `marketing-m1.test.ts` «the manager designs the analysis form per project»; `marketing-notifications.test.ts` | ✅ M1 |
| §12.1 | عدد الإضافات — يحدد نوع الإضافة المقصود، مثل إضافات التطبيق أو متابعين جدد | Metric `additions`; the kind of addition is the metric description, or a new metric the manager adds | `marketing-m1.test.ts` «the manager designs the analysis form per project» | ✅ M1 |
| §12.1 | عدد العملاء المحتملين (Leads) — قياس فرص العملاء الناتجة | Built-in metric of the analysis form (`MKT_BUILTIN_METRICS`, `analysis: true`) | `marketing-m1.test.ts` «the manager designs the analysis form per project»; `marketing-notifications.test.ts` | ✅ M1 |
| §12.1 | عدد العملاء من الترويج — قياس العملاء الذين استجابوا للحملة | Built-in metric of the analysis form (`MKT_BUILTIN_METRICS`, `analysis: true`) | `marketing-m1.test.ts` «the manager designs the analysis form per project»; `marketing-notifications.test.ts` | ✅ M1 |
| §12.1 | أبرز المناطق — تحديد المناطق الجغرافية الأعلى تفاعلاً أو استجابة | `mktAnalysisNotes` (`topRegions[]`, `notes`) per month | `marketing-m1.test.ts` «actuals: typed and imported numbers are never mixed» | ✅ M1 |
| §12.1 | الملاحظات — تدوين التحليل والتوصيات | `mktAnalysisNotes` (`topRegions[]`, `notes`) per month | `marketing-m1.test.ts` «actuals: typed and imported numbers are never mixed» | ✅ M1 |
| §12.2 | يستطيع مدير القسم اختيار الحقول المطلوبة لكل مشروع. | `mktAnalysisForms` (versions) — `PUT /marketing/projects/:id/analysis/form` | `marketing-m1.test.ts` «the manager designs the analysis form per project» | ✅ M1 |
| §12.2 | إمكانية إضافة مؤشرات جديدة عند الحاجة. | `POST /marketing/metrics` (custom metric, usable at once) | `marketing-m1.test.ts` «the manager designs the analysis form per project» | ✅ M1 |
| §12.2 | إمكانية تحديد مستهدف شهري لكل مؤشر. | `mktTargets` per metric, month and scope (department / project / campaign, optional platform) | `marketing-m1.test.ts` «targets are append-only versions» | ✅ M1 |
| §12.2 | تسجيل النتائج الفعلية لكل منصة وحملة. | `mktActuals` cell = month × project × campaign × platform × metric | `marketing-m1.test.ts` «actuals: typed and imported numbers are never mixed» | ✅ M1 |
| §12.2 | مقارنة النتائج الفعلية بالمستهدف. | Cards with target, actual, ratio, remaining, status | `marketing-m1.test.ts` «the manager designs the analysis form per project»; `marketing-m1.test.ts` «the example of MKT §13» | ✅ M1 |
| §12.2 | الاحتفاظ بالبيانات التاريخية للمقارنة بين الأشهر. | Cards with target, actual, ratio, remaining, status | `marketing-m1.test.ts` «the manager designs the analysis form per project»; `marketing-m1.test.ts` «the example of MKT §13» | ✅ M1 |
| §12.2 | إتاحة عرض التقرير للفريق وفق صلاحيات القسم. | `marketing.analysis:view` for the people on the project, the manager and the executive | `marketing-m1.test.ts` «staff see the figures of their own projects only»; `marketing-m1.test.ts` «Q13: every member sees the basic card» | ✅ M1 |
| §12.2 | إمكانية تصدير التقرير. | «تصدير التقرير (Excel)» → `marketing.report.target_vs_actual` filtered to the project | `marketing-m1.test.ts` «reports run on the export builder» | ✅ M1 |
| §12.2 ملاحظة | يجب أن يتيح النظام إدخال البيانات يدوياً أو استيرادها من المنصات عند توفر الربط التقني، مع تسجيل مصدر البيانات وتاريخ تحديثها؛ حتى لا تختلط الأرقام اليدوية بالأرقام المستخرجة آلياً. | `source` manual / imported / computed with `sourceDetail`, `asOf`, who and when; one value per cell per source, never summed across sources; import form names the file or tool | `marketing-m1.test.ts` «actuals: typed and imported numbers are never mixed» | 🟡 M1 — numbers copied from a platform export; file parsing M3, platform APIs M4 |

## §13 لوحة مؤشرات الأداء لقسم التسويق (Marketing Dashboard)

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §13 | إنشاء لوحة رئيسية تظهر لجميع موظفي قسم التسويق حسب الصلاحيات، وتعرض أداء القسم والمشاريع والحملات. | `/marketing/dashboard` for every Marketing member in the scope of his projects; `modules/marketing/analysis.service.ts` `marketingDashboard` | `marketing-m1.test.ts` «staff see the figures of their own projects only»; `marketing-m1.test.ts` «the example of MKT §13» | ✅ M1 |
| §13 المؤشرات المعروضة | نسبة إنجاز الخطة التشغيلية. | Dashboard card (`DASHBOARD_CODES`, spec order) | `marketing-m1.test.ts` «the example of MKT §13»; `marketing-m1.test.ts` «an approved plan changes only through a new version»; «a new version keeps what was done»; «Q13: the operating plan of a project follows the project file» | ✅ M1 |
| §13 المؤشرات المعروضة | نسبة إنجاز خطة المحتوى. | Dashboard card (`DASHBOARD_CODES`, spec order) | `marketing-m1.test.ts` «the example of MKT §13»; `marketing-m1.test.ts` «staff see the figures of their own projects only» | ✅ M1 |
| §13 المؤشرات المعروضة | عدد الحملات المنفذة. | Dashboard card (`DASHBOARD_CODES`, spec order) | `marketing-m1.test.ts` «the example of MKT §13» | ✅ M1 |
| §13 المؤشرات المعروضة | عدد المنشورات والصور والفيديوهات والريلز. | Dashboard card (`DASHBOARD_CODES`, spec order) | `marketing-m1.test.ts` «the example of MKT §13» | ✅ M1 |
| §13 المؤشرات المعروضة | عدد المشاهدات والتفاعلات. | Dashboard card (`DASHBOARD_CODES`, spec order) | `marketing-m1.test.ts` «the example of MKT §13» | ✅ M1 |
| §13 المؤشرات المعروضة | عدد العملاء المحتملين. | — | — | 🔜 M3 — Q7 |
| §13 المؤشرات المعروضة | عدد العملاء الناتجين عن الترويج. | — | — | 🔜 M3 — Q2 |
| §13 المؤشرات المعروضة | عدد تحميلات التطبيق الناتجة عن الحملات. | — | — | 🔜 M3 — Q2 |
| §13 المؤشرات المعروضة | عدد الطلبات الناتجة عن الحملات. | — | — | 🔜 M3 — Q2 |
| §13 المؤشرات المعروضة | نسبة التحويل من التحميل إلى أول طلب. | — | — | 🔜 M3 — Q2 |
| §13 المؤشرات المعروضة | المصروفات التسويقية. | Card `spend` = paid by Finance in the month; opens `/marketing/expenses?paidPeriod=…&state=paid` | `marketing-m2.test.ts` «monthly report against the budget» | ✅ M2 |
| §13 المؤشرات المعروضة | تكلفة اكتساب العميل. | Card `cac` = paid ÷ «عدد العملاء من الترويج» | `marketing-m2.test.ts` «monthly report against the budget» | 🟡 M2 — customers typed / imported until attribution (M3) |
| §13 المؤشرات المعروضة | مقارنة النتائج الفعلية بالمستهدف الشهري. | Dashboard card (`DASHBOARD_CODES`, spec order) | `marketing-m1.test.ts` «the example of MKT §13» | ✅ M1 |
| §13 طريقة العرض | عرض نسبة الإنجاز لكل مؤشر. | `KpiCardView`: target, actual, ratio, remaining | `marketing-m1.test.ts` «the example of MKT §13» | ✅ M1 |
| §13 طريقة العرض | عرض المستهدف والنتيجة الفعلية بالأرقام. | `KpiCardView`: target, actual, ratio, remaining | `marketing-m1.test.ts` «the example of MKT §13» | ✅ M1 |
| §13 طريقة العرض | تحديد الفترة الزمنية للمؤشر. | Month picker (`period`) | `marketing-m1.test.ts` «the example of MKT §13» | ✅ M1 |
| §13 طريقة العرض | إظهار حالة المؤشر: محقق، أقل من المستهدف، متجاوز للمستهدف. | `cardStatus`: محقق / أقل من المستهدف / متجاوز للمستهدف, «قيد التنفيذ» while the month is open | `marketing-m1.test.ts` «the example of MKT §13» | ✅ M1 |
| §13 طريقة العرض | إظهار نسبة الإنجاز حتى التاريخ الحالي مقارنة بالجدول الزمني المحدد. | Pace: expected to date = target × elapsed share of the month (`kpiPace`) | `marketing-m1.test.ts` «the example of MKT §13» | ✅ M1 |
| §13 طريقة العرض | إمكانية الانتقال من المؤشر إلى المشروع أو الحملة أو التقرير المرتبط به. | Every card carries the link of the list, project or report behind it (`cardLink`) | `marketing-m1.test.ts` «the example of MKT §13» | ✅ M1 |
| §13 مثال توضيحي | إذا كان المستهدف الشهري نشر 20 قطعة محتوى، وتم نشر 15 قطعة حتى تاريخ 20 من الشهر، يعرض النظام: | `buildCards` + `cardStatus` | `marketing-m1.test.ts` «the example of MKT §13» | ✅ M1 |
| §13 مثال توضيحي | المستهدف: 20. | `buildCards` + `cardStatus` | `marketing-m1.test.ts` «the example of MKT §13» | ✅ M1 |
| §13 مثال توضيحي | المنجز: 15. | `buildCards` + `cardStatus` | `marketing-m1.test.ts` «the example of MKT §13» | ✅ M1 |
| §13 مثال توضيحي | نسبة الإنجاز: 75%. | `buildCards` + `cardStatus` | `marketing-m1.test.ts` «the example of MKT §13» | ✅ M1 |
| §13 مثال توضيحي | المتبقي: 5. | `buildCards` + `cardStatus` | `marketing-m1.test.ts` «the example of MKT §13» | ✅ M1 |
| §13 مثال توضيحي | حالة المؤشر: قيد التنفيذ. | `buildCards` + `cardStatus` | `marketing-m1.test.ts` «the example of MKT §13» | ✅ M1 |

## §14 الصلاحيات والمسؤوليات

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §14 | موظف التسويق — إضافة المهام والتقارير والمحتوى والطلبات ومتابعة المشاريع المسندة إليه | Role `marketing_staff` (implied by membership): tasks, documents, content, actuals on assigned projects | `marketing-m1.test.ts` «roles are implied by the department»; `marketing-m1.test.ts` «Q13: every member sees the basic card» | ✅ M1 + M2 (requests: `marketing-m2.test.ts`) |
| §14 | مدير التسويق — إنشاء المشاريع، تحديد المؤشرات والمستهدفات، توزيع المهام، مراجعة التقارير، متابعة المصروفات | Role `marketing_manager` (implied for the department manager): projects, metrics and targets, tasks, lists | `marketing-m1.test.ts` «roles are implied by the department»; `marketing-m1.test.ts` «only the manager creates a project»; `marketing-m1.test.ts` «targets are append-only versions» | ✅ M1 + M2 (expenses and their report: `marketing-m2.test.ts`) |
| §14 | الإدارة العليا — الاطلاع على الخطط والتقارير ومؤشرات الأداء واعتماد الخطط وفق الصلاحيات | `MARKETING_EXECUTIVE_GRANTS`: reads projects, plans, reports and KPIs; approves plans | `marketing-m1.test.ts` «the manager prepares and submits; the author never decides»; `marketing-m1.test.ts` «segregation of duties» | ✅ M1 |
| §14 | المالية — مراجعة المصروفات واعتمادها أو رفضها وتحديث حالة الصرف | Thin Finance stage on the Marketing record: queue `/incoming/marketing-expenses`, `finance_return` / `finance_approve` / `finance_reject` / `start_payment` / `mark_paid` (relations `finance_staff`, `finance_manager`) | `marketing-m2.test.ts` «the whole cycle on one record and one number»; «who sees which queue» | ✅ M2 — thin stage until the Finance module takes it over |
| §14 | المشتريات — استلام طلبات التجهيز وتوفير عروض الأسعار وتنفيذ الطلبات | Thin Procurement stage: queue `/incoming/marketing-procurement`, quotes, `send_to_finance`, `start_execution`, `mark_processing`, `deliver` (members of the department `procurement`) | `marketing-m2.test.ts` «the whole route on one ticket and one number» | ✅ M2 — thin stage until the Procurement module takes it over |
| §14 | المبيعات — الاطلاع على المناسبات المشتركة والعملاء المحتملين المحولين إليه | Sales members see and add shared events | `marketing-m1.test.ts` «a shared event is visible to the three departments only» | 🟡 M1 — referred leads M3 (Q7) |
| §14 | التنمية — الاطلاع على المناسبات والفعاليات المشتركة | Members of «التنمية المستدامة والشراكات» see and add shared events | `marketing-m1.test.ts` «a shared event is visible to the three departments only» | ✅ M1 |
| §14 | التقنية — إدارة الصلاحيات والربط التقني والدعم والصيانة | Existing admin screens: roles and grants (`/admin/roles`), settings group «التسويق», workflows; no approval right | `marketing-m1.test.ts` «roles are implied by the department» | 🟡 M1 — integrations M4 |

## §15 المتطلبات التقنية العامة

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §15.1 | ربط المشاريع والحملات والمهام والتقارير والمصروفات ببعضها. | Project ↔ campaigns, plans, content, tasks (sources), documents, targets and actuals | `marketing-m1.test.ts` «task calendar: the manager assigns a task»; `marketing-m1.test.ts` «a campaign always belongs to a project» | ✅ M1 + M2 |
| §15.2 | توفير نظام إشعارات للطلبات والاعتمادات والمواعيد والمهام. | Eight Marketing / shared-calendar types + task, meeting and document types | `marketing-notifications.test.ts` | ✅ M1 + M2 (seven request types) |
| §15.3 | دعم اللغة العربية واتجاه العرض من اليمين إلى اليسار (RTL). | All copy in `locales/ar` (`mkt.*`), logical Tailwind utilities | web `source-hygiene.test.ts` | 🟡 M1 — not checked in a browser |
| §15.4 | إمكانية استخدام النظام عبر الكمبيوتر والجوال. | Responsive layouts (phone-first cards, dialogs as bottom sheets) | — | 🟡 M1 — not checked at 375 px in a browser |
| §15.5 | حفظ سجل العمليات والتعديلات لكل مشروع وطلب. | `mktEvents` (append-only) per project, campaign, plan; stage log; audit | `marketing-m1.test.ts` «project states are the five of MKT §7.1»; `marketing-m1.test.ts` «the manager prepares and submits; the author never decides» | ✅ M1 + M2 (`mktEvents` for expenses and tickets) |
| §15.6 | إمكانية رفع الصور والفيديوهات والملفات والمستندات. | Presigned uploads: PDF, images, Excel, Word, CSV up to 25 MB | `marketing-m1.test.ts` «documents and contracts are kept in the project file» | 🟡 M1 — video files are not accepted by the file store (owner question in DECISIONS §25) |
| §15.7 | دعم تصدير التقارير إلى Excel وPDF. | Core export: Excel and printable HTML | `marketing-m1.test.ts` «reports run on the export builder» | 🟡 M1 — PDF renderer pending (DECISIONS §1) |
| §15.8 | توفير صلاحيات منفصلة للاطلاع والإضافة والتعديل والاعتماد والحذف. | Resources `marketing.*` × view / create / edit / approve / delete / export | `marketing-m1.test.ts` «roles are implied by the department» | ✅ M1 |
| §15.9 | توفير إمكانية إضافة مؤشرات وحقول جديدة دون الحاجة إلى إعادة بناء القسم بالكامل. | Custom metrics at runtime; lists as settings | `marketing-m1.test.ts` «the manager designs the analysis form per project»; `marketing-m1.test.ts` «the manager edits the Marketing lists» | ✅ M1 |
| §15.10 | دعم الربط المستقبلي مع منصات التواصل الاجتماعي ومتاجر التطبيقات وأدوات التحليل التسويقي. | — | — | 🔜 M4 — adapter seams from M3 |
| §15.11 | حماية بيانات الحسابات وكلمات المرور الخاصة بمنصات التواصل. | No password stored (Q1); sensitive field rules; audited views | `marketing-m1.test.ts` «Q1: a platform account never stores a password» | ✅ M1 |
| §15.12 | الاحتفاظ بالبيانات التاريخية للمشاريع والحملات ومؤشرات الأداء. | Append-only targets, actuals, forms and events; soft delete only | `marketing-m1.test.ts` «targets are append-only versions»; `marketing-m1.test.ts` «actuals: typed and imported numbers are never mixed» | ✅ M1 |

## §16 أولويات التنفيذ المقترحة

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §16 | المرحلة الأولى — المشاريع، الخطط التشغيلية، المهام، التقويم المشترك، التقارير، مؤشرات الأداء | This slice | all M1 tests | ✅ M1 |
| §16 | المرحلة الثانية — المصروفات، طلبات المشتريات، مسارات الموافقة والإشعارات | Slice M2 on `marketing-m2`: `requests.service.ts`, workflows `marketing_expense` and `marketing_procurement`, seven notification types | `marketing-m2.test.ts`; `marketing-notifications.test.ts` | ✅ M2 |
| §16 | المرحلة الثالثة — تتبع الحملات والتحميلات والعملاء المحتملين وتحليل المحتوى | — | — | 🔜 M3 |
| §16 | المرحلة الرابعة — جدولة المحتوى والربط الآلي بمنصات التواصل وبرنامج الإحالة | — | — | 🔜 M4 |

## §17 المخرجات المطلوبة من قسم التقنية

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §17 | صفحة رئيسية لقسم التسويق. | `/marketing` (`MarketingHomePage`) | `marketing-m1.test.ts` «task calendar: the manager assigns a task»; web `departments.test.ts` | 🟡 M1 — API tested; screen not checked in a browser |
| §17 | صفحة لإدارة المشاريع والحملات. | `/marketing/projects`, `/marketing/projects/:id`, `/marketing/campaigns`, `/marketing/plans` | `marketing-m1.test.ts` «Q13: every member sees the basic card»; web `departments.test.ts` | 🟡 M1 — API tested; screen not checked in a browser |
| §17 | صفحة لإدارة المصروفات. | `/marketing/expenses`, `/marketing/expenses/:id`, report tab, project tab «المصروفات» | `marketing-m2.test.ts`; `departments.test.ts` | 🟡 M2 — API tested; screen to be walked by the owner |
| §17 | صفحة لطلبات المشتريات والتجهيزات. | `/marketing/procurement`, `/marketing/procurement/:id`, project tab «طلبات المشتريات» | `marketing-m2.test.ts`; `departments.test.ts` | 🟡 M2 — API tested; screen to be walked by the owner |
| §17 | تقويم مشترك مع المبيعات والتنمية. | `/calendar/shared` | `marketing-m1.test.ts` «a shared event is visible to the three departments only»; web `departments.test.ts` | 🟡 M1 — API tested; screen not checked in a browser |
| §17 | تقويم خاص بمهام قسم التسويق. | `/marketing/tasks` | `marketing-m1.test.ts` «task calendar: the manager assigns a task»; web `departments.test.ts` | 🟡 M1 — API tested; screen not checked in a browser |
| §17 | صفحة للتقارير والتحليل. | Project tab «التقارير والتحليل», `/marketing/reports` | `marketing-m1.test.ts` «reports run on the export builder»; web `departments.test.ts` | 🟡 M1 — API tested; screen not checked in a browser |
| §17 | لوحة مؤشرات أداء تفاعلية. | `/marketing/dashboard`, `/marketing/kpi` | `marketing-m1.test.ts` «the example of MKT §13»; web `departments.test.ts` | 🟡 M1 — API tested; screen not checked in a browser |
| §17 | نظام إشعارات واعتمادات. | Notification center group «التسويق»; plan approval queue for the executive | `marketing-notifications.test.ts`; `marketing-m1.test.ts` «the manager prepares and submits; the author never decides» | ✅ M1 + M2 (queues «الوارد من التسويق») |
| §17 | صلاحيات مستخدمين وسجل عمليات. | Roles, field rules, «السجل» tabs, audit | `marketing-m1.test.ts` «roles are implied by the department»; web `departments.test.ts` | 🟡 M1 — API tested; screen not checked in a browser |
| §17 | إمكانية تطوير وربط أدوات التحليل التسويقي مستقبلاً. | — | — | 🔜 M3 — first adapters M4 |
| §17 ملاحظة ختامية | يجب تصميم قسم التسويق بحيث تكون المشاريع هي الوحدة الأساسية للتنظيم؛ بحيث ترتبط بكل مشروع خطته التشغيلية، وحملاته، ومنصاته، وميزانيته، ومهامه، وطلبات المشتريات، وعقوده، وتقاريره، ومؤشرات أدائه. ويتيح ذلك للإدارة معرفة أداء كل مشروع بصورة مستقلة، ومقارنة نتائجه بالتكاليف والمستهدفات المعتمدة. | `mktProjects` ties plan, campaigns, platforms, planned budget, tasks, contracts, reports and KPIs | `marketing-m1.test.ts` «Q13: every member sees the basic card»; `marketing-m1.test.ts` «staff see the figures of their own projects only» | ✅ M1 + M2 |
