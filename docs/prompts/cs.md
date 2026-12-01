# Start the Customer Service department [CS] — step zero (owner prompt, 2026-12-01)

Start the Customer Service department (CS — «خدمة العملاء», department code
`cs`). This folder was created with wt:new; work only here. Use pnpm.

Step zero, before any code (same approach as MARKETING_PLAN.md and
SUS_PLAN.md):
1. Read the CS chapter of docs/SPECS.md, CLAUDE.md and docs/DECISIONS.md.
   Read what already exists and must be reused, not rebuilt: CRM leads and
   the refer-a-lead page Sales built (CS §6.8), the customer file and party
   master, the tickets module, the shared calendar, tasks, notifications,
   the KPI registry, export, file store, and the thin-stage method of Sales,
   Marketing and Sustainability. Note which files under pages/cs/ the Sales
   worktree already owns.
2. Write docs/CS_PLAN.md: scope, data model, permissions (§6.12), screens
   (§6.13), the slices you propose, what reuses existing modules, and open
   questions for me, each with options and your recommendation. Include at
   least:
   - Channels (§6.4, §6.9): WhatsApp Business, social DMs, email, the
     unified phone number, the app, the website. I lean towards manual entry
     first with adapter seams; no provider is chosen yet.
   - Transfers to departments not built yet (§6.7: Operations, Finance, IT):
     a generic transfer record each department sees in its own inbox, or
     reuse of the tickets module?
   - Data shared with CS (§6.6): which fields of contracts, invoices,
     visits, weights and certificates are visible or sendable, and the
     access and sending log.
   - App customers, points and rewards (§6.2): the customer-app decision
     is still open; what is built now and what waits.
   - Company portal (§6.3): build now or later?
   - Target response and resolution times, priorities, satisfaction rating
     (§6.5, §6.10, §6.11): settings, values from me, nothing invented.
   - Inactive customers after 60 days (§6.2): what counts as activity
     before Operations and the app exist?
3. Create docs/CS_COVERAGE.md: one row per spec bullet, all 🔜.
4. Save this prompt as docs/prompts/cs.md.
5. Commit (docs only), push the branch, and reply with one line.
   No code before my approval.

Public repo rule: no real customer, phone number, email or account data in
the repository. Describe access in general terms only.
