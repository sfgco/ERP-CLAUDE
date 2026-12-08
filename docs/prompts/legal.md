# Start and finish a new department, Legal Affairs [LEG] (owner prompt, 2026-12-07)

Start and finish a new department, Legal Affairs [LEG] (الشؤون القانونية), in one run. Don't stop to ask me: where you would ask, take your recommendation, mark it «مؤقت حتى اعتماد المالك», record it and go on. Stop only for something that can't be undone; do everything else first and list it in your final reply.

Rules for the whole run:
- Don't touch erp-1 (it stays on main) or any other department's folder. Don't delete anything. Don't touch deploy-aws. Don't use my Chrome; skip visual checks.
- Public repo: no real names, emails, phone numbers, addresses or account data. The legal representative's email is an empty setting; sample data is fictional.
- The only merge into main I approve in this prompt is step 0. Don't merge the Legal branches.

0. Register the department. Legal is not in scripts/wt.mjs yet. On a short branch infra-legal from origin/main, in its own temporary worktree (the way infra-workspace was done), add legal to DEPARTMENTS: nameAr «الشؤون القانونية», branch prefix legal-, database eayni_legal, the next free port pair (not 5000, which macOS AirPlay uses; for example API 5100 and web 5300), and its owns list (its module, pages, schemas, seed, fixtures, docs/LEGAL*, docs/prompts/legal.md). Update docs/WORKTREES.md to match. Run the checks, push, wait for green CI, fast-forward main to infra-legal (I approve this one merge now), and remove only that temporary worktree, keeping its branch. Then run `pnpm wt:new legal l1` from ./erp-1-it (change nothing there) and work only in ./erp-1-legal.

1. Spec. The owner's requirements are below, transcribed from his PDF «متطلبات_تطوير_قسم_الشؤون_القانونية.pdf». Add them verbatim to docs/SPECS.md as a new chapter "# LEG — الشؤون القانونية". The original has no section numbers, so number them §1–§3 as below and note that the numbers are ours. Add the LEG row to CLAUDE.md's specs table. If that PDF is in ~/Downloads or ~/Desktop, copy it to docs/specs/originals/legal.pdf; otherwise note that the original is pending.

---
# LEG — الشؤون القانونية
متطلبات تطوير قسم الشؤون القانونية – منصة ERB.

## §1
القانونية مطلع على هذه الاقسام بينما كل قسم فقط يظهر له خانته، يلزم تفعيل الربط ثنائي الاتجاه مع البريد الإلكتروني (Email Integration)، حتى يتمكن الممثل القانوني من الرد من بريده مباشرة دون الحاجة إلى الدخول لمنصة ERB، مع انعكاس الرد داخل المنصة تلقائيًا.
1. إتاحة إرسال الطلبات والمستندات القانونية مباشرة من منصة ERB إلى البريد الإلكتروني للممثل القانوني.
2. ربط البريد الإلكتروني بالمنصة بحيث يتم استقبال الردود والمرفقات تلقائيًا في البريد الإلكتروني والمنصة.
3. ربط جميع المراسلات برقم الطلب الأصلي.
4. حصر صلاحيات الإرسال والاستقبال والتعديل على إدارات الحوكمة، وتطوير الأعمال، والمالية، والموارد البشرية.
5. إتاحة تعديل المستندات وإعادة إرسالها من الإدارة المعنية مباشرة.
6. الاحتفاظ بسجل التعديلات، متضمنًا اسم الموظف وتاريخ التعديل والنسخ السابقة.
7. إرسال إشعار تلقائي للإدارة المعنية عند استلام الرد القانوني.
8. أرشفة جميع الطلبات والمراسلات والمستندات القانونية مع إمكانية البحث والاسترجاع.

## §2 خانات إرسال الطلب القانوني
| الخانة | التفاصيل |
|---|---|
| رقم الطلب | تلقائي من النظام |
| الإدارة المرسلة | تلقائي حسب حساب الموظف |
| اسم مقدم الطلب | تلقائي |
| تاريخ الإرسال | تلقائي |
| نوع الطلب | مراجعة عقد – استشارة قانونية – صياغة عقد – مراجعة خطاب – أخرى |
| عنوان الطلب | كتابة نص |
| تفاصيل الطلب | كتابة نص |
| المرفقات | رفع ملفات ومستندات |
| الأولوية | عادي – عاجل |
| الإرسال | إلى البريد الإلكتروني للممثل القانوني |

## §3 خانات الاستقبال والمتابعة
| الخانة | التفاصيل |
|---|---|
| رقم الطلب | مرتبط بالطلب الأصلي |
| تاريخ الاستلام | تلقائي |
| الرد القانوني | الرد الوارد من الممثل القانوني |
| المرفقات | المستندات بعد المراجعة |
| حالة الطلب | مرسل – قيد المراجعة – يتطلب تعديلًا – مكتمل |
| التعديلات | إجراء التعديلات المطلوبة |
| إعادة الإرسال | إرسال النسخة المعدلة |
| سجل التعديلات | حفظ جميع النسخ السابقة |
---

2. The owner's answers. These are decisions, not provisional:
   a) The legal side is both: an internal legal officer with an account, who sees every request of the four departments and works and replies inside the platform, and an external legal representative (a lawyer or firm) who receives requests by email and replies from his email without logging in.
   b) الحوكمة and تطوير الأعمال are independent departments. Add them to the organization structure in the demo seed; HR adds the real ones in the org chart.
   c) The cooperative's email system is not known yet. Build the two-way email link behind an adapter: outgoing mail through the platform's email port, with a visible dev outbox; incoming replies and attachments through an inbound port, with a dev simulator for a representative's reply. Match every message to its request by the request number and a per-request reply token. Accept replies only from the configured representative addresses; anything unmatched or from an unknown sender goes to a «ردود غير مطابقة» queue for the internal legal officer to attach or discard, never attached automatically. Add the real provider to CLAUDE.md's open decisions (IT to name the cooperative's email system; it waits for staging, DECISIONS §1).
   d) The executive does NOT see legal requests: only Legal and the sending department. Each of the four departments sees only its own requests («كل قسم فقط يظهر له خانته»).

3. Plan. Read CLAUDE.md, docs/WORKTREES.md, the LEG chapter, and the platform pieces you will reuse: files and attachments with versions, notifications, the numbering service, the audit log, the export builder, the email or notification ports, and the org structure. Write docs/LEGAL_PLAN.md covering:
   - The data model, with one request number (for example LEG-2026-00001) carrying every message, reply, attachment and document version.
   - Workflow and states, with the spec's Arabic labels verbatim. Settle who moves each state: a reply arriving, the internal officer, or the sending department on edit and resend.
   - Permissions and segregation: who in the four departments may send, edit and resend; the department manager's view; the internal legal officer; that the executive and the system admin don't read content.
   - The version history: every edit and resend keeps the employee, the date and the previous file, append-only and downloadable.
   - Notifications, the archive and search (number, department, type, status, dates, text), screens, a simple summary of counts by status (no invented KPIs or targets), reports through the export builder, and the slices with their tests and the shared files they touch.
   - Open questions, each with options and your recommendation.
   Write docs/LEGAL_COVERAGE.md with one row per LEG item, all 🔜, with its slice. Save this prompt as docs/prompts/legal.md. Commit and push on legal-l1.

4. Approval. I approve your recommendations in advance. Add a new DECISIONS section, "Legal Affairs — plan approval": record a)–d) as the owner's decisions of 2026-12-07, and every other answer as «مؤقت حتى اعتماد المالك». Owner values stay empty: the representative's addresses, alert days, size limits beyond the platform's defaults. Commit and push.

5. Build every slice in order on stacked branches (legal-l1, then legal-l2 from legal-l1, and so on). Each slice needs:
   - The API, with permission checks before validation (403 before 400).
   - Arabic RTL screens.
   - Refusals that say why, and an Arabic message for every missing required field.
   - Seed data.
   - Tests for every rule and refusal, including a test that sends every write an empty body and fails on any English message.
   - In the first slice, the Legal row in the department smoke tests.
   Run `pnpm wt:check legal`, commit with the spec citation, push, and add a line to a "Build log" at the end of docs/LEGAL_PLAN.md. Don't wait for CI between slices.

6. Walk. Seed demo users with the seed's usual sample password: the internal legal officer; a sender in each of الحوكمة، تطوير الأعمال، المالية، الموارد البشرية; a department manager among them; an employee of another department (for example Sales); and the executive. My walk can't log in to accounts that require two-factor, so give every walk user a role that doesn't need it, or say which ones do. Write docs/LEGAL.md: a step-by-step walk with those users, including the outbox, a simulated reply from the representative, an unmatched reply, an edit and resend with the versions, and the refusals to try. Update docs/LEGAL_COVERAGE.md (✅, or 🟡 with the reason).

7. Check yourself: start the API and web on Legal's ports against eayni_legal, run the walk's flows and refusals through the API, and fix what fails, with tests. Leave the servers running for my walk.

8. Wait until CI is green on every legal-* branch, and fix any red one. Then reply briefly in Arabic with:
   - The infra merge commit on main.
   - The branches and their last commits.
   - The CI result.
   - The questions you answered for me.
   - Anything left undone, and why.
   - The ports for my walk.
   Don't merge the Legal branches.

If the session stops (login, connection or usage limit), pick up from the Build log when I say continue.
