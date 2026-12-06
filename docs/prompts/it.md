# Start and finish the IT module [IT] in one run (owner prompt, 2026-12-06)

Start and finish the IT module [IT] in one run. I'm away until tomorrow and can't answer, so never stop to ask me: where you would ask, take your recommendation, mark it «مؤقت حتى اعتماد المالك», record it and go on. Stop only for something that can't be undone; do everything else first and list it in your final reply.

Rules for the whole run:
- Work only in ./erp-1-it (branch prefix it-, API 4900, web 5290, database eayni_it). Use pnpm.
- Don't touch erp-1 (it stays on main) or any other department folder. Another terminal is merging Procurement into main right now; don't interfere with it.
- Don't merge anything into main. Don't delete anything. Don't touch deploy-aws.
- Don't use my Chrome; skip visual checks.
- Public repo: no real employee, customer, supplier, VAT, CR, IBAN, phone, email, address or account data, and none of the cooperative's account details (establishment numbers, unified number, usernames, bank data). Describe access in general terms only. All sample data is fictional.

0. Folder. Wait until Procurement is in main: every 5 minutes run git fetch and check that origin/procurement-p5 is an ancestor of origin/main and that main's CI for it is green. Wait up to 2 hours. Then run `pnpm wt:new it it1` from ./erp-1-finance (any worktree works; change nothing there) and continue in ./erp-1-it. If Procurement still isn't in main after 2 hours, create the folder from the current main anyway, read Procurement from origin/procurement-p5, and when it lands run `pnpm wt:sync it` and merge it forward through your later slices.

1. Read the IT chapter of docs/SPECS.md: IT §7.1–§7.6 and the closing note on subscriptions and budget per device (it is the owner's PDF docs/specs/originals/it.pdf). Also read CLAUDE.md, docs/WORKTREES.md, and the DECISIONS on IT:
   - §8 tickets: ticket_it with متعثر, processingStartedAt, the IT request types and priority labels, rating at close, requester-only close.
   - The custody register that IT assets link to.
   - The IT thin stage on HR end of service (it_staff, it.offboarding).
   - Customer Service transfers to IT.
   - The system admin's rights (FIN §12: no financial approval).
   - FIN §11 (IT inputs to Finance), PRC §3 (suppliers shared with IT vendor contracts) and §31 (Procurement).
   Then list every piece of existing code that already does IT's work and must be taken over on the same record, never copied:
   - Portal tickets addressed to IT.
   - The offboarding IT stage.
   - HR custody.
   - CS transfers to IT.
   - The supplier parties and Procurement's suppliers.
   - Finance's department requests for IT expenses.
   - Procurement's purchase requests and receipts for devices.
   - The tasks store.
   - What the platform already logs for the security panel: logins, sessions, audit, settings, users.

2. Write docs/IT_PLAN.md with:
   - Scope and data model.
   - The takeover table: one record per real thing; an IT request is the portal ticket, with no second number.
   - Workflow and states, with the spec's Arabic labels verbatim.
   - Permissions and segregation of duties.
   - Screens.
   - The dashboard's eight panels (IT §7.5).
   - Every KPI in IT §7.1, §7.2 and the §7.4 KPI table, each with its source and formula; targets stay empty.
   - Networks and infrastructure (IT §7.6), per branch and operating site.
   - Slices (it1, it2, …), each with its tests and the shared files it touches.
   - What waits for other modules or decisions.
   - Open questions, each with options and your recommendation. Include at least:
     - Target resolution times per priority (an empty setting).
     - Projects: who approves deliverables; whether progress is entered or computed from tasks; how the project budget relates to Finance (spending goes only through Finance requests).
     - Assets: numbering; devices received through Procurement entering the register (like containers into the Operations registry); the link to HR custody; warranty and preventive-maintenance alerts (empty days).
     - Vendor contracts: kept on the party master; renewal alerts (empty days); response time.
     - Subscriptions, with their budget on each device.
     - Outages and incidents.
     - Security: vulnerabilities, backups and access reviews.

3. Write docs/IT_COVERAGE.md: one row per IT bullet, all 🔜, with the slice that will build it. Save this prompt as docs/prompts/it.md. Commit the docs on it-it1 and push.

4. Approval. I approve your recommendations in advance. Add DECISIONS §32 "IT module — plan approval", listing each question with its answer. Every answer is «مؤقت حتى اعتماد المالك», and every owner value (times, days, targets, thresholds) stays empty; nothing is flagged or late on an empty rule. Commit and push.

5. Build every slice in order on stacked branches (it-it1, then it-it2 from it-it1, and so on), the way Procurement was built. Each slice needs:
   - The API, with permission checks before validation (403 before 400).
   - The Arabic RTL screens.
   - Refusals that say why.
   - Seed data for the demo.
   - Tests for every rule and every refusal.
   - In the first slice, the IT row in the department smoke tests.
   Then run `pnpm wt:check it`, commit with the spec citation, push, and add one line for the slice to a "Build log" at the end of docs/IT_PLAN.md, so a resumed session knows where it stopped. Don't wait for CI between slices.

6. Walk. Seed demo users with the seed's usual sample password: an IT manager, an IT staff member, an ordinary employee, another department's manager, an executive and a Finance user. Write docs/IT.md: a step-by-step walk for me with those users, the screens to open, what each user should see, and the refusals to try. Update docs/IT_COVERAGE.md (✅, or 🟡 with the reason). Leave CLAUDE.md's build order alone; I mark IT done after my walk.

7. Check yourself: start the API and web on 4900/5290 against eayni_it, and run the walk's main flows and refusals through the API. Fix what fails, with tests.

8. Wait until CI is green on every it-* branch, and fix any red one. Then reply briefly in Arabic with:
   - The branches and their last commits.
   - The CI result.
   - The questions you answered for me.
   - Anything left undone, and why.
   - The ports for my walk.
   Don't merge.

If the session stops (login, connection or usage limit), pick up from the Build log when I say continue.
