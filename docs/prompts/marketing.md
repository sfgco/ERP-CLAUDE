# Start the Marketing department [MKT] — step zero (owner prompt, 2026-11-29)

Start the Marketing department (MKT). This folder was created with wt:new; work only here.

Step zero, before any code (same approach as SALES_PLAN.md and HR_PLAN.md):
1. Read the Marketing spec (docs/specs, originals/marketing.pdf), CLAUDE.md,
   docs/DECISIONS.md, and what Marketing must reuse from Sales and HR: CRM leads
   (leads handed to Sales), the shared calendar, tasks, notifications, the KPI
   registry, export, and the thin Finance and Procurement stages
2. Write docs/MARKETING_PLAN.md: scope, data model, permissions, screens (§17),
   slices following the spec's own priorities in §16 (M1 projects, plans, tasks,
   calendar, reports, KPIs · M2 expenses, procurement tickets, approvals ·
   M3 campaign tracking, leads, content analysis · M4 content scheduling, social
   integration, referral), what reuses existing modules, and open questions for
   me, each with options and your recommendation. Include at least:
   - Social account passwords (§7.1): I lean towards never storing them in the ERP
   - The customer app: MKT-01, MKT-02 and MKT-05 depend on it
   - «التنمية» in the shared calendar (§9): which department it is in our org
   - Finance-stage state labels (open decision: FIN §5 vs PRC §4 vs MKT §8)
3. Create a docs/MARKETING_COVERAGE.md skeleton: one row per spec bullet, all 🔜
4. Commit (docs only), push the branch, and reply with one line.
   No code before my approval.
