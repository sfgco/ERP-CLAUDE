# Start a new department, Business Development [BD], up to an approved plan (owner prompt, 2026-12-09)

Start a new department, Business Development [BD] (تطوير الأعمال), up to an approved plan. Don't build it yet: Governance and Oversight [GOV] is still being built on gov-g1 … gov-g6 and is not merged, and BD is built on top of it after it merges. Don't stop to ask me: where you would ask, take your recommendation, mark it «مؤقت حتى اعتماد المالك», record it and go on.

Rules for the whole run:
- Don't touch erp-1 (it stays on main), any other department's folder or any gov-* branch. Read the gov-* branches from git only (fetch, show, diff); never check them out in a worktree. Don't delete anything. Don't touch deploy-aws. Don't use my Chrome.
- Public repo: no real names, emails, phone numbers, addresses or account data; sample data is fictional.
- The only merge into main I approve in this prompt is step 1.
- My home network blocks new connections now and then for a few minutes. If GitHub or the API is unreachable, wait and retry; never work around it.
- Keep local checks light: lint, typecheck and the tests of the files you touch. GitHub CI runs the full suite.

1. Register the department, the way infra-governance was done: a short branch infra-bd from origin/main in its own temporary worktree; add the department to DEPARTMENTS in scripts/wt.mjs (nameAr «تطوير الأعمال», branch prefix bd-, a name and database that follow the existing rows, the next free port pair after Governance's API 5400 and web 5310, avoiding 5000 and every port already used, and its owns list: its module, pages, schemas, seed, fixtures, docs/BD*, docs/prompts/business-development.md), the CI branch filter, and docs/WORKTREES.md. Don't change DEPARTMENT_CODES here; that is BD's first build slice. Run lint, typecheck and the worktree script's tests, push, wait for green CI, fast-forward main to infra-bd (I approve this one merge now). Then run `pnpm wt:new` for the department's first slice b1 from that temporary worktree (identical to main; change nothing else there), remove only the temporary worktree, keep its branch, and work only in the new BD folder.
   Legal's seed already creates an org-chart department with the code `business_development` as one of Legal's sending departments. That is BD's department: keep its code, don't create a second one.

2. Spec. The owner's requirements are below, transcribed from his PDF «متطلبات_قسم_تطوير_الأعمال_-_amended.pdf». Add them verbatim to docs/SPECS.md as a new chapter "# BD — تطوير الأعمال"; the original has no section numbers, so number them §1–§6 as below and note that the numbers are ours (§1.7 is the PDF's menu, drawn as tiles). Add the BD row to CLAUDE.md's specs table. If that PDF is in ~/Downloads or ~/Desktop, copy it to docs/specs/originals/business-development.pdf with its author metadata blanked, as was done for Governance; otherwise note that the original is pending.

---
# BD — تطوير الأعمال
متطلبات قسم تطوير الأعمال – منصة ERB

## §1
اعتماد صلاحيات الاطلاع الشامل دون تعديل البيانات الأصلية للإدارات، مع استثناء البيانات الحساسة حسب الصلاحيات المعتمدة، حتى تكون مسؤولية كل إدارة عن صحة بياناتها واضحة.
1. إتاحة صلاحية الاطلاع على جميع إدارات الجمعية وبياناتها وتقاريرها وفق الصلاحيات المعتمدة.
2. توفير لوحة تحكم شاملة لمتابعة الأداء المالي والإداري والتشغيلي.
3. الربط التلقائي بين المستهدفات والنتائج الفعلية للإدارات، مع احتساب نسب الإنجاز والفجوات.
4. إدارة المشاريع التطويرية، وإسناد المهام والإشعارات، ورفع المستندات، ورصد الفرص والمخاطر والتوصيات ومتابعة تنفيذها.
5. توفير تنبيهات تلقائية عند انخفاض الأداء عن المستهدف أو تأخر تنفيذ المهام والمشاريع.
6. الاحتفاظ بسجل التعديلات والإجراءات والاعتمادات.
7. القائمة:
| القسم | الوصف |
|---|---|
| لوحة الأداء | أداء جميع الإدارات |
| المستهدفات | المالية والتشغيلية |
| الخطط التشغيلية | إعداد ومتابعة الخطط |
| المشاريع | المشاريع التطويرية |
| التحليل والتقارير | تحليل نتائج الإدارات |
| إدارة المهام | الإسناد والمتابعة |
| فرص التطوير | التحسين والابتكار |
| المخاطر والتحديات | رصد ومعالجة المعوقات |
| الفرص والشراكات | فرص نمو الجمعية |
| الشؤون القانونية | إرسال ومتابعة الطلبات |
| الإشعارات | التواصل مع الإدارات |
| الأرشيف | الدراسات والمستندات |

## §2 صلاحية الاطلاع على الإدارات
| الإدارة | البيانات المطلوب الاطلاع عليها |
|---|---|
| المبيعات | الإيرادات، المستهدفات، العقود، العملاء، الفرص البيعية |
| التسويق | الخطط، الحملات، نتائج الحملات، العملاء المحتملون |
| التشغيل | الطلبات، الزيارات، الحاويات، الكميات، الأخطاء التشغيلية |
| المالية | الإيرادات، المصروفات، التكاليف، الربحية |
| التنمية المستدامة | المبادرات، الفعاليات، الشراكات، الأثر البيئي |
| الموارد البشرية | الهيكل التنظيمي، أداء الموظفين، الاحتياجات الوظيفية |
| خدمة العملاء | الشكاوى، رضا العملاء، الطلبات، سرعة الاستجابة |
| التقنية | المشاريع التقنية، مراحل التنفيذ، التحديات |
| المشتريات | تكاليف المشتريات، الطلبات، الموردون |
| الحوكمة | الملاحظات الرقابية والإجراءات التصحيحية |
| القانونية | العقود والطلبات القانونية المصرح بالاطلاع عليها |

## §3 إدارة المستهدفات
| الخانة | التفاصيل |
|---|---|
| السنة | تحديد السنة المستهدفة |
| المنطقة | اختيار المنطقة |
| الإدارة | الإدارة المسؤولة |
| التصنيف | مادة – خدمة – مشروع |
| الحد الأدنى | المستهدف الأدنى |
| الحد الأقصى | المستهدف الأعلى |
| المحقق | مرتبط ببيانات الإيرادات المعتمدة |
| نسبة التحقيق | تحسب تلقائياً |
| الفجوة المالية | الفرق بين المستهدف والمحقق |
| الفترة | شهري – ربع سنوي – سنوي |
| الإجراءات التطويرية | الإجراءات المقترحة لرفع الأداء |

## §4 إدارة المشاريع التطويرية
| الخانة | التفاصيل |
|---|---|
| اسم المشروع | المشروع التطويري |
| الهدف | النتيجة المطلوبة |
| الإدارة المعنية | تحديد الإدارة |
| المسؤول | الموظف المسؤول عن التنفيذ |
| الجدول الزمني | تاريخ البداية والنهاية |
| الميزانية | التكلفة المعتمدة |
| نسبة الإنجاز | تحديث مستمر |
| المهام | مراحل تنفيذ المشروع |
| المعوقات | أسباب التأخير |
| التوصيات | الحلول المقترحة |
| المرفقات | الدراسات والملفات |
| حالة المشروع | جديد – جارٍ – متعثر – مكتمل |

## §5 التنبيهات الذكية لقسم التطوير
| مصدر التنبيه | سبب التنبيه |
|---|---|
| المبيعات | انخفاض الإيرادات عن المستهدف |
| المالية | ارتفاع التكاليف أو انخفاض الربحية |
| التشغيل | ارتفاع الأخطاء التشغيلية |
| التسويق | انخفاض معدل تحويل العملاء |
| التقنية | تأخر تنفيذ مشروع |
| الموارد البشرية | انخفاض مؤشرات الإنتاجية |
| التنمية المستدامة | تأخر تنفيذ المبادرات |
| خدمة العملاء | ارتفاع الشكاوى |
| المشتريات | ارتفاع تكلفة التوريد |

## §6 قياس أداء قسم التطوير نفسه
| مؤشر الأداء KPI | وحدة القياس |
|---|---|
| نسبة تنفيذ الخطة التشغيلية | % |
| نسبة تنفيذ المشاريع التطويرية | % |
| الإيرادات الناتجة عن الفرص الجديدة | ريال |
| الوفورات الناتجة عن تحسين الإجراءات | ريال |
| نسبة تقليل مدة الإجراءات | % |
| عدد التحديات التي تمت معالجتها | عدد |
| نسبة تنفيذ التوصيات المعتمدة | % |
| عدد الخدمات المستحدثة | عدد |
| نسبة تحسن أداء الإدارات | % |
---

3. The owner's answers (2026-12-08). These are decisions, not provisional:
   a) Targets: one target store for the whole association. Governance builds it (core/targets on gov-g4, with the module takeover on gov-g6); Business Development creates and edits the same records through the same core service, never a second copy. Every change by anyone is a new version with the reason, the editor and the time. The store already has every field in §3. «المحقق» is read from the owning module's approved figures, never typed.
   b) Legal: BD sees only its own legal requests (Legal's decision d). Contracts come from Sales' contract register, read-only.
   c) Employees: BD sees performance, the org structure and job needs. Employees' personal data and salaries are hidden. Customers' personal data is hidden too, as Governance's decision b) says.
   d) Order: Governance first; BD is built on top of it after Governance is merged.
   e) «المنطقة» means the operating and collection sites already in the system.
   f) BD reads every other department's records read-only (§1) and never edits them.

4. Plan. Read CLAUDE.md, docs/WORKTREES.md, the BD chapter, DECISIONS, and Governance's work on the gov-* branches (docs/GOV_PLAN.md and its Build log, core/targets, the read-only hub and its confidentiality rules, the dashboards, alerts, tasks and notices). BD must reuse these, not rebuild them: the target store, the masked read-only hub, the dashboards' data, the low-performance and late-work alerts, the tasks and notices machinery. Where reuse needs a change in Governance's or the platform's code, plan it as a shared port in BD's slices. Read also the platform pieces BD touches: Legal's requests (BD is already a sender), Sales' contracts and opportunities, Sustainability's partnerships, Finance's approved figures and budgets, the files and archive, the audit log and the export builder. Write docs/BD_PLAN.md covering:
   - The reuse and takeover table: what BD reads, what it writes through another module's service, and what it owns (same number, no second copy).
   - What BD owns: development projects (§4) with their tasks on the platform's tasks store, operating plans, development opportunities, risks and challenges, opportunities and partnerships, the archive of studies and documents, and recommendations with their follow-up.
   - The §5 smart alerts: each source, the figure it reads, and its threshold (owner values, empty until given).
   - The §6 KPIs: for each one, computed or manual, and its source.
   - The §2 read access per department, enforced in the API with the rules of 3b) and 3c).
   - The dashboard, permissions (BD staff, BD manager, the executive's view), screens for the twelve menu tiles, reports, and the slices with their tests and the shared files they touch. The first slice adds `business_development` («تطوير الأعمال») to DEPARTMENT_CODES and DEPARTMENT_NAMES_AR, keeps Legal's seed using the same department, and adds the BD row to the department smoke tests.
   - Open questions, each with options and your recommendation. Include at least: the project budget (golden rule 5 says financial figures outside Finance are read from Finance), the overlap of «الفرص والشراكات» with Sales' opportunities and Sustainability's partnerships, how «الإشعارات» relates to Governance's notices, and what an operating plan record holds.
   Write docs/BD_COVERAGE.md with one row per BD item, all 🔜, with its slice. Save this prompt as docs/prompts/business-development.md. Commit and push on the b1 branch.

5. Approval. I approve your recommendations in advance. Add a new DECISIONS section, "Business Development — plan approval": record a)–f) as the owner's decisions (2026-12-08), and every other answer as «مؤقت حتى اعتماد المالك». Owner values stay empty (alert thresholds, KPI targets). Commit and push, and wait for green CI on infra-bd and the b1 branch.

6. Stop here. Don't build any slice. Reply briefly in Arabic with:
   - The infra merge commit on main.
   - The BD folder, branch, ports and database.
   - The slices, one line each.
   - The questions you answered for me, each in one line, with the ones that most need my eye first.
   - Anything left undone, and why.
   When I tell you Governance is merged, you will sync from main and build the slices.

If the session stops (login, connection or usage limit), pick up from where you were when I say continue.
