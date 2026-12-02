# Start Finance [FIN] phase 2 — step zero (owner prompt, 2026-12-02)

The owner was away from the Mac, so this step zero was carried out by Claude in a cloud session on the merged `main` (`209c17b`), docs only. Claude Code re-reads the code named in `docs/FINANCE_PHASE2_PLAN.md` §2 before F5 and reports anything the plan misread.

Start Finance phase 2 (FIN §16 «المرحلة الثانية»: revenue and collection, issuing customer invoices, linking invoices to sales, contracts and procurement, advanced financial reports). The owner moved it ahead of Procurement; record that when the plan is approved, not now. Work only in this folder (erp-1-finance). It is on finance-f4, already merged into main: fetch, then create branch finance-f5 from origin/main. Use pnpm. Don't use my Chrome; skip visual checks.

Step zero, before any code (same approach as FINANCE_PLAN.md):
1. Read FIN §2, §7, §8, §9, §10, §11, §15, §16, SAL §7.3 and §11, CLAUDE.md, DECISIONS §20 (Q4 option A: invoices are issued in the current program and recorded here) and §29. Read what exists and must be taken over or reused, not rebuilt: the phase-0 invoice register (external numbers, collection states, the ZATCA fields stored from day one), the payments ledger, share.ts, the revenue cards of the Finance dashboard, Sustainability's initiative revenue and the scrap transfer stage, the customer file and the party master. List every place where revenue and collection already live.
2. Write docs/FINANCE_PHASE2_PLAN.md: scope, data model, permissions, screens, slices, takeover (no second record for an invoice or a receipt), what stays for phase 3, and open questions for me with options and your recommendation. Include at least:
   - Issuing customer invoices here versus keeping option A. If the cooperative is in a mandatory ZATCA integration wave, its invoices must come from a solution integrated with Fatoora, so issuing here before phase 3 could break that. Give the options (keep option A and build revenue and collection on the recorded invoices; issue here only as drafts or pro-formas until phase 3; bring phase 3 forward) and what you need from me (the current program, whether it is already integrated, the wave). Do not decide the legal question, and do not hand-roll signing or XML.
   - Collection: receipts against invoices (partial, method, proof, reversal), customer statements of account, ageing of dues, overdue alerts, who records and who approves (segregation of duties).
   - Revenue besides Sales invoices: scrap transfers, initiative revenue, grants and donations, taken over on their own records.
   - Corrections and cancellation: only by a credit note, never by editing an issued invoice.
   - Invoice layout and numbering: use the owner's two invoice layouts described in docs/FINANCE_PLAN.md §12, and fix the gaps (unit of measure on weighed materials, typos in the English labels). No real data.
   - Linking invoices to Procurement: Procurement is not built yet, so keep it as a seam.
   - Advanced reports and the revenue side of the dashboard; the output side of the VAT report.
3. Add phase-2 rows to docs/FINANCE_COVERAGE.md (all 🔜), or a new coverage file; say which.
4. Save this prompt as docs/prompts/finance-phase2.md.
5. Commit (docs only), push finance-f5, and reply with one line. No code before my approval.

Public repo rule: no real customer, supplier, VAT, commercial registration, IBAN, phone, email or account data in the repository. Describe access in general terms only.

Done as asked: `docs/FINANCE_PHASE2_PLAN.md`; the existing `docs/FINANCE_COVERAGE.md` was kept (no new file) — its 45 «phase 2» rows and 12 partial rows now name their slice F5–F8.
