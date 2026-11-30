# Start the Sustainability & Partnerships department [SUS] — step zero (owner prompt, 2026-11-30)

Start the Sustainability & Partnerships department (SUS — «التنمية المستدامة
والشراكات», department code `sustainability`). This folder was created with
wt:new; work only here. Use pnpm.

Step zero, before any code (same approach as MARKETING_PLAN.md):
1. Read the SUS chapter of docs/SPECS.md, CLAUDE.md and docs/DECISIONS.md
   (§25 already puts this department in the shared calendar). Read what SUS
   must reuse: the party master (partners are organizations, one record
   each), CRM leads (container requests go to Sales, SUS §6.2), the shared
   calendar (SUS §8), tasks, notifications, the KPI registry, export, file
   store, and the thin-stage method Sales and Marketing used.
2. Write docs/SUS_PLAN.md: scope, data model, permissions (§13), screens
   (§5 landing page with its six options), the slices you propose (the spec
   has no phases of its own), what reuses existing modules, and open
   questions for me, each with options and your recommendation. Include at
   least:
   - Operations is not built yet: visits, photos, weights and handover
     documents (§6.2, §7, §9, §10) as a thin Operations stage on the SUS
     record that Operations takes over later?
   - The weights form «أوزان الجمعيات والمبادرات 2026» filled by Operations
     «عبر رابط مخصص» (§10): a logged-in form, or a public link? I lean
     towards logged-in staff only, no public link.
   - The certificate rule (§6.2 «عند استيفاء شرط الوزن المعتمد، بحد أقصى
     200 كجم») is unclear: minimum weight, cap, or something else?
   - Impact factors (§11): per material, editable by an authorized role, with
     source, methodology, unit, effective date and history. Do not invent
     values; leave them empty until I provide them.
   - Revenue on an initiative (§6.2): read-only from Finance (golden rule 5)?
   - CSR requests (§7) are marked «غير مفعلة حالياً»: build behind a disabled
     setting, or defer?
   - MoU and agreement approval «حسب الصلاحيات» (§2.2, §13): who approves
     until the authority matrix is decided?
   - Volunteering (§12): opportunities are registered on the national
     platform; we only keep a reference or link?
3. Create docs/SUS_COVERAGE.md: one row per spec bullet, all 🔜.
4. Save this prompt as docs/prompts/sustainability.md.
5. Commit (docs only), push the branch, and reply with one line.
   No code before my approval.

Public repo rule: no real partner, donor, grant or government account data
in the repository. Describe access in general terms only.
