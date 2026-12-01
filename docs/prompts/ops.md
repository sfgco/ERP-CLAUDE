# Start the Operations department [OPS] — step zero (owner prompt, 2026-12-01)

Start the Operations department (OPS — «التشغيل», department code `ops`). This folder was created with wt:new; work only here. Use pnpm. Don't use my Chrome; skip visual checks.

Step zero, before any code (same approach as SUS_PLAN.md and CS_PLAN.md):
1. Read the OPS chapter of docs/SPECS.md, CLAUDE.md and docs/DECISIONS.md. Read what already exists and must be taken over or reused, not rebuilt: the Operations thin stages on Sales records (SAL §6, rental §5.5, scrap §5.6; the Sales decisions on the Operations stage), the Operations stage of Sustainability initiatives and the weights form (SUS §6.2, §10), the «الوارد من خدمة العملاء» transfers (CS §6.7, DECISIONS §27), Operations tickets, the shared calendar, tasks, notifications, files, the KPI registry, export, the customer file and the party master. List every place where Operations already acts today.
2. Write docs/OPS_PLAN.md: scope, data model, permissions (§7, including field staff), screens (§8), the slices you propose, what is taken over and how (no second record for the same request, container or visit), and open questions for me, each with options and your recommendation. Include at least:
   - Intake (§2.1): one Operations request pointing to its source record (Sales request, initiative, CS transfer, Procurement delivery), or keep the stage on each source record as today? How the existing thin stages move over without losing history.
   - Scrap (§2.2): the spec has Operations document «السعر المتفق عليه», but golden rule 5 says only Finance types financial figures. Who types the price, and where?
   - Containers (§2.3): numbering and QR (server-side QR, browser camera scan), the types list (provisional), statuses verbatim, append-only movements, where the starting inventory comes from (no real data in the repo).
   - Vehicles: what is recorded, drivers as employees, bookings.
   - Regions and cities (§2.3 رابعاً): which list, and how "resources in other regions that could be moved" works.
   - Maps and location (§7): a map provider, or coordinates plus a link that opens the phone's maps app? I lean towards no paid provider for now.
   - Field staff on the phone (§7): today's tasks, photos, weights, location capture; what happens when the network drops.
   - Weights: one weights record shared with Sustainability (SUS §10–11); who records and who corrects.
   - Departments not built yet: Procurement deliveries into the inventory and Finance notifications (§4), as thin stages until those modules exist.
   - Scheduling targets (Sales says Operations schedules within 3 business days) and late rules: settings, values from me, nothing invented.
   - Dashboard (§5) and reports (§6): which cards exist now, and what «أداء الموظفين والفرق الميدانية» measures.
3. Create docs/OPS_COVERAGE.md: one row per spec bullet, all 🔜.
4. Save this prompt as docs/prompts/ops.md.
5. Commit (docs only), push the branch, and reply with one line. No code before my approval.

Public repo rule: no real customer, partner, phone, email, address, vehicle plate or account data in the repository. Describe access in general terms only.
