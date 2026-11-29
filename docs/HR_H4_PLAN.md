# HR H4 — التقارير والتكامل: scope and open questions

Branch `hr-h4`, created 2026-11-29 from `origin/main` (`ee5195a`, H3b merged). Last HR slice (HR §8 المرحلة الرابعة, `docs/HR_PLAN.md` §9). **Approved by the owner on 2026-11-29** with the answers recorded in §3 and in DECISIONS §23. Built the same day; results in `docs/HR_COVERAGE.md` and `docs/HR.md` «H4».

## 1. Scope checklist

- [x] **HR dashboard [HR §5]:** every card opens its filtered records. All cards exist; the known gap is «حسب الفروع» with no drill-down link. Every other card is re-checked one by one.
- [x] **Reports and export [HR §4]:** the seven steps (department or branch, employees, fields, filters, preview, Excel, permissions) verified on every HR export resource, and the full scope: employees, attendance and absence, leave, requests, payroll, appraisals, training, contracts and documents.
- [x] **`docs/HR_COVERAGE.md` update:** the §4 scope rows for attendance, leave, payroll, appraisals and training are still marked «🔜» although their export resources exist in the code; each row gets a test and its real status.
- [x] **API document [HR §7.2, §9.14]:** a test that every HR route appears in `/api/v1/docs` with its permission (today only the Sales routes are asserted).
- [x] **Integration tests [HR §7.1]:**
  - payroll and advances → Finance
  - end of service → IT
  - goals ↔ department KPIs
  - tasks, calendar and notifications
- [x] **CRUD tests for units, branches and positions (`core/org`):** deferred from H1 (DECISIONS §21 H1 notes). Shared file, listed in the slice report.
- [x] **Mobile readiness [HR §7.2, §7.10]:** attendance, requests, payslips and tasks checked at 375 px, with screenshots.
- [x] **Government integrations study [HR §7.12]:** `docs/HR_GOV_INTEGRATIONS.md` on Qiwa, GOSI and Mudad: what each platform offers, the access each needs, and the adapter seam. Study only: no integration code, no API calls.
- [x] **Acceptance walk [HR §9]:** the 14 outputs in `HR_COVERAGE.md`, each with its screen, API and test.
- [x] **Close:** demo script in `docs/HR.md`, `wt:check`, CI green, then stop for the owner's approval.

## 2. What touches a legal rule or a government platform

H4 adds no new legal rule and changes no computation. What it touches:

| Item | Effect in H4 | Reference |
|---|---|---|
| **Qiwa** (contract documentation, Nitaqat) | Study only. The Saudization rate stays a setting filled by the HR team from Qiwa, with no default | HR §7.12, §3.2 item 10; Labor Law art. 26 (art. 28 is the 4 % disability quota, kept in the same setting); DECISIONS §22 |
| **GOSI** (registration, wage updates, exclusion) | Study only. The effective-dated rates table by join date stays as approved | HR §7.12; DECISIONS §21 Q8 |
| **Registration and exit deadlines** (`hr.gov.*`) | Still blank by the owner's decision until the HR team confirms them. The study names the official deadline for each with its source; the settings are not filled | DECISIONS §22 question 3 |
| **Mudad / Wage Protection System** | Study only. The payroll bank file stays out of scope; Finance records what it did outside the system | HR_PLAN §1 and Q8; Labor Law art. 90 (text to be verified while writing the study) |
| **Export of sensitive data** (salaries, identity numbers, the pregnancy record, applicant data) | A test that every export resource hides sensitive fields from users without the right and audits the export | HR §4.7, §7.8; Personal Data Protection Law |
| **Provisional settings** | The H4 report lists every setting still marked «مؤقت حتى اعتماد الموارد البشرية» | DECISIONS §21 |

## 3. Open questions for the owner

### Q15 — Which government accounts does the cooperative have?

Needed for the study [HR §7.12]:
1. On which platforms does the cooperative have a real establishment account: Qiwa, GOSI (أعمالي), Mudad?
2. Is payroll uploaded today through Mudad, or as a Wage Protection file through the bank directly?
3. Is there any API access or a certified intermediary provider, or is everything entered by hand in the portals?

| Option | Meaning |
|---|---|
| **a. Keep the approved assumption (recommended until answered)** | An establishment account on each platform and no API access (DECISIONS §21, Q15 as proposed). The study is written on this basis and every assumption is marked as such |
| b. The owner gives the real list | The study describes the actual situation and drops the platforms that do not apply |

**Recommendation:** (b) if the answers are at hand, since the access section of the study depends on them; otherwise (a), and the study is corrected when the answers arrive. Either way no code depends on it.

**Answer (2026-11-29): (a)** — keep the approved assumption; the owner confirms the real accounts with the HR team later. The (b) line of the answer was left as an unfilled template and was not used.

### Q19 — Source of the study

| Option | Meaning |
|---|---|
| **a. Research the platforms' official sources (recommended)** | Every statement carries a link and the date it was read; whatever could not be verified is marked «غير مؤكد» |
| b. Write only from what the owner provides | Nothing from the web; the study is limited to the owner's material and what is already in DECISIONS |

**Recommendation:** (a). The platforms change their services and rates, and a study without sources cannot be checked by the HR team.

**Answer (2026-11-29): (a)** — a link and the date read for each statement; anything unverified marked «غير مؤكد».

### Q20 — Breadth of the study

The spec names Qiwa and GOSI; the plan added Mudad.

| Option | Meaning |
|---|---|
| **a. Add a short appendix on Muqeem and the Council of Health Insurance (recommended)** | One paragraph each: what it offers and what access it needs. The employee file already tracks iqama expiry and medical insurance |
| b. Qiwa, GOSI and Mudad only | As the plan says, nothing more |

**Recommendation:** (a), as an appendix only, with no adapter seam and no settings.

**Answer (2026-11-29): (a)** — a short appendix, no adapter seam, no settings.

**Rule added by the owner for the study:** the repository is public, so no account detail of the cooperative goes into it (establishment numbers, unified number, user names, bank or IBAN data); access is described in general terms only.

### Answered

- **Push the branch now or at the first delivery?** Answered 2026-11-29: push `hr-h4` now, so CI runs from the first commit.
