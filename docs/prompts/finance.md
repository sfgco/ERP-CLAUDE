# Start the Finance department [FIN], phase 1 — step zero (owner prompt, 2026-12-02)

Start the Finance department, phase 1 (FIN — «المالية», department code `finance`). This folder was created with wt:new; work only here. Use pnpm. Don't use my Chrome; skip visual checks.

Step zero, before any code (same approach as CS_PLAN.md and OPS_PLAN.md):
1. Read the FIN chapter of docs/SPECS.md (phase 1 per FIN §16: department financial requests, review and approval, expenses and payments, archive, basic reports), the PRC chapter where it meets Finance, CLAUDE.md and docs/DECISIONS.md. Read what already exists and must be taken over or reused, not rebuilt: the Finance thin stages on Sales records (at_finance, «يحتاج استكمال بيانات», invoices and collection states with external invoice numbers), HR payroll review, approval and payment, the Operations notices and «العمليات التشغيلية المنفذة» page, the party master (FIN §8), files, workflow, notifications, the KPI registry, export, and two-factor login for Finance users. List every place where Finance already acts today.
2. Write docs/FINANCE_PLAN.md: scope of phase 1, data model, permissions (FIN §12, segregation of duties), screens (FIN §14), the slices you propose, what is taken over and how (no second record for the same request or invoice), what waits for phase 2 (revenue, issuing customer invoices) and phase 3 (ZATCA), and open questions for me, each with options and your recommendation. Include at least:
   - Accounting depth: FIN has no chart of accounts or journal entries. Does the ledger stay in the cooperative's current accounting program, fed by this system (export or API), or is it built here later? What phase 1 records so either path works.
   - The approval authority matrix by role and amount (FIN §12), the monthly cut-off date (FIN §4) and the advance limit: settings, values from me, nothing invented.
   - Expense categories, cost centres per department, payment methods, and the proof of payment.
   - VAT on supplier invoices: who types amounts (golden rule 5: only Finance types financial figures), how VAT is checked.
   - Weekly and monthly batches of invoices (FIN §4 أ/ب).
   - The archive: retention, search and who sees which documents.
   - Reference for phases 2–3 (do not build now): the owner showed two invoices his current program issues — a purchase invoice and a tax invoice with a QR code. Their layout: logo; invoice number, issue date (time on the tax invoice), supply date, due date; supplier and customer blocks (name, VAT number, address, phone, commercial registration numbers); lines with product code, product, description, unit price, quantity, discount (% and amount), VAT %, VAT amount, total after VAT; totals before VAT, VAT, after VAT and amount due; accountant and customer signatures; a bank account footer; the QR on the tax invoice. Gaps to fix when we issue invoices: no unit of measure on weighed materials, and typos in the English labels. Do not put any real number, name or account from those invoices in the repo.
3. Create docs/FINANCE_COVERAGE.md: one row per spec bullet, all 🔜.
4. Save this prompt as docs/prompts/finance.md.
5. Commit (docs only), push the branch, and reply with one line. No code before my approval.

Public repo rule: no real customer, supplier, VAT, commercial registration, IBAN, phone, email or account data in the repository. Describe access in general terms only.
