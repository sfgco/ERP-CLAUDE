# HR — government platforms: integration study [HR §7.12]

«دراسة إمكانية التكامل مع المنصات الحكومية ذات العلاقة، مثل قوى والتأمينات الاجتماعية، وفق الإمكانات التقنية والصلاحيات المتاحة».

**Study only.** No integration code, no API call and no setting value comes out of this document (HR_PLAN §1, slice H4). It says what each platform offers an employer, what access it needs, where the ERP already holds the matching data by hand, and where an adapter would plug in later.

## 0. How to read this document

- **Date read: 2026-11-29** for every link below.
- **Sources (owner decision Q19):** official pages first. Every statement carries its link and one of three marks:

| Mark | Meaning |
|---|---|
| ✅ | Read on the official page itself |
| ◐ ثانوي | Read on a non-official page (bank, vendor, consulting firm). A lead, not a fact |
| ⚠ غير مؤكد | Could not be read on the page itself: the official page is script-only, moved or empty, or only a search excerpt of it was seen |

- **What could not be read at all:** `qiwa.sa`, `mudad.com.sa`, `muqeem.sa` and the new `gosi.gov.sa` render only with scripts, so nothing was read on them directly; the older GOSI pages now return empty bodies; the ministry's and Elm's PDFs could not be text-extracted. Statements that depend on them are marked ⚠.
- **Assumption (owner decision Q15, option a, 2026-11-29):** the cooperative has an establishment account on Qiwa, GOSI and Mudad, used by hand through the portals, with no API access. The real accounts will be confirmed with the HR team later; §7 lists what to ask.
- **This repository is public.** The document names no account, establishment number, unified number, user name or bank detail of the cooperative, and none may be added to it. Access is described in general terms only.

## 1. Summary

| Platform | What it gives an employer | Public API? | Realistic route today | Verdict |
|---|---|---|---|---|
| **Qiwa** (وزارة الموارد البشرية والتنمية الاجتماعية) | Contract documentation, Nitaqat rate, work permits, employee transfer, certificates | None found ⚠ | An authorised user works in the portal; the ERP stores the reference and date | Manual now. Revisit if the ministry publishes a partner programme |
| **GOSI** (التأمينات الاجتماعية) | Register and exclude contributors, wage changes, contribution bills | None documented; an «API Access» item inside the employer account is reported by one vendor ◐ | Portal by hand; the ERP computes the shares and stores the references | Manual now. First thing to check inside the account (§7) |
| **Mudad** (مدد) + حماية الأجور | Wage-file upload and compliance rate, payroll for small establishments | None found ⚠; partner integrations reported ◐ | Finance pays through the bank and the wage file goes to Mudad; the ERP records date, reference and proof | Manual now. A **wage-file export** is the first useful step, and it needs no API |
| **Muqeem** (appendix) | Iqama and visa transactions, expiry reports | A paid API package is reported ⚠ ◐ | Portal by hand; the ERP tracks expiry dates | Manual. Not planned |
| **مجلس الضمان الصحي** (appendix) | Insurance obligation and a public status inquiry | None for employers ⚠ | Through the insurer | Manual. Not planned |

Across all five: **no open, publicly documented API was found.** The government integration channel (GSB) is for government entities only ✅ ([SDAIA](https://sdaia.gov.sa/ar/Services/Pages/GSB.aspx): «the service provider or the beneficiary must be a government entity»), so it is not a route for the cooperative. What exists is (a) the portals, (b) the bank for wage files ◐, (c) contractual or per-establishment access granted by the platform operator ◐ ⚠, and (d) HR vendors that hold such access ◐.

## 2. Qiwa (قوى)

### 2.1 What it offers

| Statement | Mark | Source |
|---|---|---|
| «إدارة العقود»: the establishment creates and documents the employee's contract electronically; the employee approves, rejects or asks for changes from their own account; the contract is documented when both agree. Conditions: the establishment is running and the employee has no valid contract on Qiwa. Immediate | ✅ | [hrsd.gov.sa — إدارة العقود](https://www.hrsd.gov.sa/en/ministry-services/services/%D8%A5%D8%AF%D8%A7%D8%B1%D8%A9-%D8%A7%D9%84%D8%B9%D9%82%D9%88%D8%AF) |
| Labor Law art. 51 (amended by M/44): the contract is written in two copies and must be documented «وفق الأحكام النظامية ذات الصلة وفي ضوء ما تحدده اللائحة». The law gives no number of days | ✅ | [laws.boe.gov.sa — نظام العمل](https://laws.boe.gov.sa/BoeLaws/Laws/LawDetails/08381293-6388-48e2-8ad2-a9a700f2aa94/1) |
| Art. 52 (amended by M/44): the ministry issues a unified contract template with minimum contents | ✅ | same |
| From 15 April 2026 the Nitaqat rates are calculated only from contracts documented on Qiwa; a Saudi employee counts only with a documented contract (ministry news, 3 May 2026) | ✅ | [hrsd.gov.sa — توثيق عقود العمل إلكترونياً](https://www.hrsd.gov.sa/en/media-center/news/%D8%AA%D9%88%D8%AB%D9%8A%D9%82-%D8%B9%D9%82%D9%88%D8%AF-%D8%A7%D9%84%D8%B9%D9%85%D9%84-%D8%A5%D9%84%D9%83%D8%AA%D8%B1%D9%88%D9%86%D9%8A%D8%A7%D9%8B) |
| 2026 targets: 85 % of contracts documented by 30 April 2026 and 90 % by 30 June 2026, per establishment | ◐ ثانوي | [KPMG flash alert 2026-116](https://kpmg.com/xx/en/our-insights/gms-flash-alert/2026/flash-alert-2026-116.html) |
| **A deadline in days to document a new employee's contract** | ⚠ غير مؤكد — not found on the ministry's pages, in the law or in press notes | — |
| Nitaqat calculator: the rate depends on the economic activity and the number of workers | ✅ | [hrsd.gov.sa — حاسبة نطاقات](https://www.hrsd.gov.sa/en/ministry-services/services/%D8%AD%D8%A7%D8%B3%D8%A8%D8%A9-%D9%86%D8%B7%D8%A7%D9%82%D8%A7%D8%AA) |
| Bands (بلاتيني / أخضر مرتفع / متوسط / منخفض / أحمر), 26-week average, weights per worker | ⚠ غير مؤكد (excerpt of a script-only Qiwa page) | [qiwa.sa](https://www.qiwa.sa/en/business-owners/manage-establishment/what-nitaqat-and-how-it-calculated) |
| Labor Law art. 26: at least 75 % Saudis, and the Minister may lower it temporarily. Nitaqat sets the operative rate | ✅ | [laws.boe.gov.sa — نظام العمل](https://laws.boe.gov.sa/BoeLaws/Laws/LawDetails/08381293-6388-48e2-8ad2-a9a700f2aa94/1) |
| Art. 28 is a different duty: an employer with 25 or more workers employs at least 4 % qualified persons with disabilities | ✅ | same |
| Certificates (Saudization certificate, wage-protection certificate), free, for establishments between Platinum and Low Green | ✅ | [hrsd.gov.sa — إصدار الشهادات](https://www.hrsd.gov.sa/en/ministry-services/services/%D8%A5%D8%B5%D8%AF%D8%A7%D8%B1-%D8%A7%D9%84%D8%B4%D9%87%D8%A7%D8%AF%D8%A7%D8%AA) |
| Transfer of expatriate workers; conditions include **commitment to wage protection** | ✅ | [hrsd.gov.sa — طلب نقل العمالة الوافدة](https://www.hrsd.gov.sa/en/ministry-services/services/%D8%B7%D9%84%D8%A8-%D9%86%D9%82%D9%84-%D8%A7%D9%84%D8%B9%D9%85%D8%A7%D9%84%D8%A9-%D8%A7%D9%84%D9%88%D8%A7%D9%81%D8%AF%D8%A9) |
| Work permits and visas through the business account | ⚠ غير مؤكد (excerpt) | [hrsd.gov.sa](https://www.hrsd.gov.sa/en/ministry-services/services/%D8%B7%D9%84%D8%A8-%D8%A5%D8%B5%D8%AF%D8%A7%D8%B1-%D8%A7%D9%84%D8%AA%D8%A3%D8%B4%D9%8A%D8%B1%D8%A7%D8%AA) |

### 2.2 Access

| Statement | Mark | Source |
|---|---|---|
| Sign-in with national ID or iqama (or e-mail) and a password, with a Nafath option | ⚠ غير مؤكد (excerpt; the page is script-only) | [sso.qiwa.sa](https://sso.qiwa.sa/en-GB/) |
| Roles inside the establishment account, delegation to an account manager, paid packages | ⚠ غير مؤكد — nothing readable found | — |
| **An official API, developer portal or partner programme for establishments or HR vendors** | ⚠ غير مؤكد — **none found.** The operator's product page describes Qiwa as the labour market's interface with no API product. Vendors advertise Qiwa integrations but none documents an official programme ◐ | [takamol.sa](https://www.takamol.sa/en/products) |

### 2.3 In the ERP today, and the seam

- **By hand:** the offer stores `govRegistration.qiwaRef` / `qiwaAt` after the hire [HR §3.2 item 10]; end of service stores the Qiwa exit reference (`/hr/offboarding/:id/gov-exit`); `hr.saudization` holds the required rate that the HR team reads from Qiwa with the band and the reading date, and the dashboard warns below it (never a block — DECISIONS §22).
- **Deadline setting:** `hr.gov.qiwaContractDays` and `hr.gov.qiwaExitDays` stay **blank** (DECISIONS §22, question 3). This study found no official number of days to put in them (§2.1), so the alert stays off until the HR team gives the value and its source.
- **What an integration would do:** send the contract for documentation from the hire step and read back its status; read the Nitaqat rate into `hr.saudization`. Both are the adapter operations `submitContract` / `contractStatus` / `readSaudization` in §6.
- **Consequence for our data:** since Nitaqat now counts documented contracts only ✅, a Saudi employee with a blank `qiwaRef` is not counted by the ministry. The dashboard API counts the hires whose Qiwa or GOSI reference is still blank (`recruitment.govRegistrationMissing`), and the «العروض الوظيفية» export lists both references per hire.

## 3. GOSI (التأمينات الاجتماعية)

### 3.1 Contribution rates — checked against what the payroll uses

| Statement | Mark | Source |
|---|---|---|
| Former law, art. 18: annuities 18 % of the contributory wage (9 % employer + 9 % contributor); occupational hazards 2 % on the employer | ✅ | [laws.boe.gov.sa — نظام التأمينات الاجتماعية](https://laws.boe.gov.sa/BoeLaws/Laws/LawDetails/8ff3cd90-e466-4bf9-a071-a9a700f2a70d/1) |
| New law (M/273), in force 3 July 2024, for new entrants with no earlier contribution periods | ✅ | [awareness.gosi.gov.sa](https://awareness.gosi.gov.sa/journey3.html) |
| New law, art. 15 and the transitional clause: pensions 18 % in the first 12 months, then 19 % (month 13), 20 % (month 25), 21 % (month 37), 22 % (month 49), shared equally | ✅ | [beta.gosi.gov.sa — النظام الجديد](https://beta.gosi.gov.sa/new-system) |
| The same in GOSI's words: +0.5 point a year for each party from the second year to the fifth, reaching 11 % each | ✅ | [awareness.gosi.gov.sa — رحلة المنشآت](https://awareness.gosi.gov.sa/businessJourney.html) |
| Occupational hazards 2 % on the employer; SANED 1.5 % (0.75 % employer + 0.75 % contributor) | ✅ | same |
| Non-Saudis: the hazards branch only (2 %, employer) | ✅ | [beta.gosi.gov.sa — النظام الجديد](https://beta.gosi.gov.sa/new-system) |
| Maximum contributory wage SAR 45,000; the wage is the basic wage (with commission) plus the housing allowance | ✅ | same, and [awareness.gosi.gov.sa](https://awareness.gosi.gov.sa/businessJourney.html) |
| Minimum contributory wage SAR 1,500 | ⚠ غير مؤكد (excerpt of an older GOSI page that is now empty) | [gosi.gov.sa](https://www.gosi.gov.sa/GOSIOnline/FAQ_Employer) |
| Whether each yearly step is billed from 1 July or 3 July | ⚠ غير مؤكد | [spa.gov.sa](https://www.spa.gov.sa/N2349640) |
| GOSI asks employers to «prepare the establishment's internal systems» for the stepped rates | ✅ | [awareness.gosi.gov.sa](https://awareness.gosi.gov.sa/businessJourney.html) |

**Result of the check.** The effective-dated table the payroll uses (DECISIONS §21 Q8) agrees with the official figures:

| Group | Employee | Employer | Built from |
|---|---|---|---|
| Saudi, joined GOSI before 3 Jul 2024 | 9.75 % | 11.75 % | 9 + 0.75 · 9 + 2 + 0.75 |
| Saudi, joined on or after 3 Jul 2024 — since July 2026 | 10.75 % | 12.75 % | 10 + 0.75 · 10 + 2 + 0.75 |
| …rising to (July 2028) | 11.75 % | 13.75 % | 11 + 0.75 · 11 + 2 + 0.75 |
| Non-Saudi | 0 % | 2 % | hazards only |

Two points stay open for the HR team (they change no code, the values are settings): the SAR 1,500 lower bound, and the day of July on which a step starts. That the 0.75 / 0.75 SANED split also applies to contributors under the former law is how GOSI's employer page reads; the SANED page itself does not show the split.

### 3.2 Deadlines

| Statement | Mark | Source |
|---|---|---|
| The new law leaves the periods to its regulation: registering and removing workers (art. 7), wage data (art. 8), payment (art. 9) | ✅ | [beta.gosi.gov.sa — النظام الجديد](https://beta.gosi.gov.sa/new-system) |
| Since 1 February 2022: add a contributor **by the end of the month of joining**; exclude **by the end of the month of exclusion**; contributions by days worked | ⚠ غير مؤكد (excerpts of GOSI and SPA news; the pages no longer open) | [gosi.gov.sa](https://www.gosi.gov.sa/GOSIOnline/news110?locale=en_US) · [spa.gov.sa](https://www.spa.gov.sa/2323638) |
| The same change stopped the yearly (January) wage update: a wage change is submitted in its own month and cannot be back-dated | ⚠ غير مؤكد (same excerpts) | same |
| Older text still quoted on legacy pages: register within 15 days of the following month, wage data by the end of January | ⚠ غير مؤكد — conflicts with the row above | [gosi.gov.sa](https://www.gosi.gov.sa/GOSIOnline/Registration) |
| Contributions are due in the first 15 days of the following month; late fine 2 % per month or part of it | ✅ (former law art. 19; new law art. 9 for the fine) | [laws.boe.gov.sa](https://laws.boe.gov.sa/BoeLaws/Laws/LawDetails/8ff3cd90-e466-4bf9-a071-a9a700f2a70d/1) |

So `hr.gov.gosiRegisterDays` and `hr.gov.gosiExitDays` **stay blank** as decided. The likely current rule is «by the end of the month», which is a calendar rule, not a number of days; if the HR team confirms it, the setting needs a second form (`end_of_month`) — a small change, to decide when they answer. HR_PLAN Q15 described GOSI as «registration and wage updates»; if the 2022 change is confirmed, a wage change in the ERP (promotion, new allowance) should raise a same-month reminder to update GOSI.

### 3.3 Access and integration

| Statement | Mark | Source |
|---|---|---|
| GOSI has a «Business» service area for employers, by user name and password. The list of services could not be read | ✅ for the area; ⚠ غير مؤكد for the list | [beta.gosi.gov.sa](https://beta.gosi.gov.sa/en/services) |
| The employer account has an «API Access» item that issues credentials; one HR vendor uses it to read each employee's contribution rates | ◐ ثانوي (a vendor's help article). No GOSI page describes it | [vendor help article](https://zenhrsolutions.freshdesk.com/en/support/solutions/articles/43000766003-general-organization-for-social-insurance-gosi-contribution-rates-integration) |
| Official API documentation: scope, whether it can register or exclude a contributor | ⚠ غير مؤكد — **none found** | — |

### 3.4 In the ERP today, and the seam

- **By hand:** `gosiJoinDate` on the employee file decides the rate group; the offer stores `govRegistration.gosiRef` / `gosiAt`; end of service stores `gosiExitRef` / `gosiExitAt`; each payslip snapshots the group and both shares; the payroll register exports them.
- **What an integration would do, in order of value:** (1) read the rates GOSI holds per contributor and compare them with the payslip (a reconciliation report, read-only); (2) register and exclude; (3) submit wage changes. Operation (1) is the only one any evidence suggests is available, and it changes nothing on the GOSI side.

## 4. Mudad (مدد) and the Wage Protection System

| Statement | Mark | Source |
|---|---|---|
| Labor Law art. 90: wages in the official currency, once a month for monthly-paid workers, **paid into the workers' accounts through the approved banks**; the Minister may exempt some establishments | ✅ | [laws.boe.gov.sa — نظام العمل](https://laws.boe.gov.sa/BoeLaws/Laws/LawDetails/08381293-6388-48e2-8ad2-a9a700f2aa94/1) |
| Wage files are uploaded **only through Mudad's compliance system**, free; the file is checked against social-insurance data, the compliance rate updates, and the owner or delegate justifies the differences | ✅ | [hrsd.gov.sa — رفع ملف حماية الأجور](https://hrsd.gov.sa/en/ministry-services/services/wage-protection-file-upload-service) |
| Prerequisites: the establishment is registered with the ministry and with GOSI, and the establishment and its employees have bank accounts. All private establishments are covered, in stages | ✅ | same |
| The last stage (2020) covered establishments with 1–5 employees | ✅ | [hrsd.gov.sa](https://www.hrsd.gov.sa/en/media-center/news/36125100) |
| **From 1 March 2025 the upload window is 30 days instead of 60** | ✅ | [hrsd.gov.sa — تعديل المدة المسموحة](https://www.hrsd.gov.sa/en/media-center/news/%D9%88%D8%B2%D8%A7%D8%B1%D8%A9-%D8%A7%D9%84%D9%85%D9%88%D8%A7%D8%B1%D8%AF-%D8%A7%D9%84%D8%A8%D8%B4%D8%B1%D9%8A%D8%A9-%D9%88%D8%A7%D9%84%D8%AA%D9%86%D9%85%D9%8A%D8%A9-%D8%A7%D9%84%D8%A7%D8%AC%D8%AA%D9%85%D8%A7%D8%B9%D9%8A%D8%A9-%D8%AA%D8%B9%D9%84%D9%86-%D8%B9%D9%86-%D8%AA%D8%B9%D8%AF%D9%8A%D9%84-%D8%A7%D9%84%D9%85%D8%AF%D8%A9-%D8%A7%D9%84%D9%85%D8%B3%D9%85%D9%88%D8%AD%D8%A9-%D9%84%D8%B1%D9%81%D8%B9-%D9%85%D9%84%D9%81%D8%A7%D8%AA-%D8%AD%D9%85%D8%A7%D9%8A%D8%A9-%D8%A7%D9%84%D8%A3%D8%AC%D9%88%D8%B1-%D9%81%D9%8A) |
| From which day the 30 days run | ⚠ غير مؤكد — the page does not say it in so many words | same |
| Wage file contents: net wage, account number, name, bank, basic salary, housing allowance, other allowances, deductions, ID or iqama number, transfer reference, status and date | ✅ on an older ministry page; ⚠ غير مؤكد that it is today's Mudad layout | [hrsd.gov.sa — برنامج حماية الأجور](https://www.hrsd.gov.sa/en/knowledge-centre/initiatives/national-transformation-initiatives-bank/108808) |
| The ministry's technical specification of the wage file (PDF, 2017) | ⚠ غير مؤكد (the file exists; its content was not read) | [hrsd.gov.sa PDF](https://www.hrsd.gov.sa/sites/default/files/2017-06/WPS%20Wages%20File%20Technical%20Specification.pdf) |
| Consequences of delay: services suspended after two months, further after three, a fine per worker | ✅ on the same older page; ⚠ غير مؤكد that the thresholds are current | same programme page |
| Mudad offers small and medium establishments payroll management linked with banks | ✅ | [hrsd.gov.sa](https://www.hrsd.gov.sa/en/media-center/news/717723) |
| Banks upload the wage file to Mudad on the customer's behalf after the payroll is processed; the customer stays responsible | ◐ ثانوي (two banks' pages) | [bank page 1](https://www.alrajhibank.com.sa/en/Business/Cash-Management/payroll/WPS) · [bank page 2](https://www.sab.com/en/sme/services-and-solutions/payment-management-services/faqs-mudad-service/) |
| Packages: the compliance system is free; payroll management has free and paid tiers | ◐ ثانوي | [third-party guide](https://www.wdeftksa.com/sa/guides/mudad-business.md) |
| **A Mudad API or ERP integration** | ⚠ غير مؤكد — **none found.** Vendors and a developer note say programmatic access is given to technology partners under an agreement ◐ | [developer note](https://noqta.tn/blog/mudad-payroll-integration-saudi-wps-developer-guide-2026) |

**In the ERP today.** The payroll run ends at Finance: `finance.paidAt`, `finance.paymentRef` and the transfer proof are recorded by hand (HR_PLAN Q8, «Finance records what it did outside the system»). The payslips already hold every figure the wage file lists.

**The seam, and the first useful step.** A wage-file **export** from an approved run (one row per payslip, in the layout Mudad or the bank asks for) removes the retyping without any API or agreement. It is a new export resource, permitted to Finance, and it waits on two things: the current file layout (§7) and the owner's decision, because it puts IBANs in a file. It is not built in H4.

## 5. Appendix — Muqeem and the Council of Health Insurance

Short by decision (Q20, option a): what each offers and what access it needs. No adapter seam and no setting is proposed.

### 5.1 Muqeem (مقيم)

| Statement | Mark | Source |
|---|---|---|
| A portal where establishments see their resident employees' data and complete their passport-directorate transactions online | ✅ | [muqeem.sa](https://muqeem.sa/) |
| Operated by Elm | ✅ | [elm.sa](https://elm.sa/ar/our-business/digital-products/Pages/security-products.aspx) |
| Services: iqama issue and renewal, exit and re-entry visas, final exit, reports; three subscription tiers, paid yearly | ⚠ غير مؤكد (excerpts of Elm's page and PDF) | [elm.sa PDF](https://elm.sa/ar/our-business/digital-products/Documents/Ar/Muqeem.pdf) |
| The top tier includes an API to link the establishment's systems, in «direct» and «indirect» forms; the indirect one is bought inside the portal with an integration partner | ⚠ غير مؤكد · ◐ ثانوي | [muqeem.sa](https://muqeem.sa/?s=08) · [vendor help article](https://zenhrsolutions.freshdesk.com/en/support/solutions/articles/43000689493-integrating-with-muqeem-api) |

Access: a paid subscription of the establishment. The ERP already tracks what matters day to day: the identity and iqama expiry dates on the employee file, with the expiry alerts and the «قاربت على الانتهاء» lists [HR §3.9].

### 5.2 Council of Health Insurance (مجلس الضمان الصحي)

| Statement | Mark | Source |
|---|---|---|
| Cooperative Health Insurance Law art. 3: whoever sponsors a resident insures them, and **no iqama is issued or renewed without a policy covering its period** | ✅ | [laws.boe.gov.sa — نظام الضمان الصحي التعاوني](https://laws.boe.gov.sa/BoeLaws/Laws/LawDetails/87c1482d-fa95-41ea-98b6-a9a700f2a529/1) |
| Art. 14: an employer who does not insure pays the premiums due plus a fine, and may be barred from recruitment | ✅ | same |
| One policy covers all the employer's workers and their family members, including those on probation (Council statement, 2018) | ✅ (may predate later changes) | [chi.gov.sa](https://www.chi.gov.sa/MediaCenter/NEWS/Pages/news23-10-2018.aspx) |
| A free public inquiry of a person's insurance status by ID or iqama number | ✅ | [ia.gov.sa](https://www.ia.gov.sa/en/eservices-ia/service-details/Health-Insurance-Information-Inquiry) |
| An integration offered to employers | ⚠ غير مؤكد — **none found.** The employer's data reaches the Council through its insurer | — |

Access: none of its own; the employer deals with the insurer. The ERP holds «وجود تأمين طبي» and the policy number and expiry on the employee file, and the HR export lists them [HR §4].

## 6. The adapter seam (design only)

The rule for every integration in this system (CLAUDE.md «Integrations»): manual entry works first; an adapter later fills **the same fields**. HR already follows it, so an integration adds no collection and no screen:

| Operation | Trigger in HR | Fields it would fill (today typed by hand) |
|---|---|---|
| `submitContract` / `contractStatus` (Qiwa) | the hire step of an accepted offer | `offer.govRegistration.qiwaRef`, `qiwaAt` |
| `readSaudization` (Qiwa) | scheduled, or on demand from the setting screen | `hr.saudization` rate, band and reading date |
| `registerContributor` / `excludeContributor` (GOSI) | hire · end of service approved | `govRegistration.gosiRef`, `gosiAt` · `gosiExitRef`, `gosiExitAt` |
| `readContributionRates` (GOSI) | before a payroll run is approved | a reconciliation flag on the payslip (new, read-only) |
| `exportWageFile` (Mudad / bank) | payroll run approved by Finance | a file; then `finance.paymentRef` and the proof as today |

Shape, when one is built:

1. One interface per platform in `apps/api/src/modules/hr/gov/`, with a `manual` implementation that does nothing (today's behaviour) and is the default.
2. Calls leave through the **outbox** (`hr.offboarding.approved` and `hr.payroll.sent_to_finance` already exist; the hire step would publish its own event), so a platform outage never blocks or loses an HR step; the result comes back as an update of the same fields plus a log row (request, response, time, actor), append-only.
3. Credentials in the secrets store, never in settings, the database or the repository.
4. Every call that sends personal data (ID number, wage, IBAN) is audited as a sensitive send [HR §7.6, §7.8], and needs the permission of the role that performs the step by hand today.
5. A failed or rejected call shows on the record with the platform's message and leaves the manual fields editable, so the HR officer can finish in the portal.

## 7. What to confirm, and with whom

**Inside the cooperative (Q15):**

1. Which platforms have a working establishment account, and who in the cooperative is authorised on each. Answer in a private channel; nothing of it goes into this repository.
2. How wages are paid today: a bank payroll file that the bank passes to Mudad, or an upload to Mudad by the cooperative.
3. Whether the GOSI employer account shows an «API Access» item, and what it says it covers.
4. The Mudad or bank wage-file layout in use now.

**With the authority or its portal:**

5. Qiwa: any deadline in days to document a new contract; whether a partner or API programme exists.
6. GOSI: the current deadlines to add and exclude a contributor and the same-month wage-change rule; the minimum contributory wage; the day in July a rate step starts.
7. Mudad: the day the 30-day upload window starts from; whether the suspension thresholds on the older page still apply.

## 8. Recommendation

1. **Keep the manual route** for Qiwa, GOSI and Mudad. Nothing found justifies building against an undocumented interface, and the references, dates and alerts the ERP holds already cover the HR steps.
2. **First candidate after the Finance module (phase 4):** the wage-file export of §4, once the layout and the owner's decision on IBANs are in hand.
3. **Second candidate:** the read-only GOSI rate reconciliation, only if the account really offers the access (§7 item 3).
4. **Fill `hr.gov` only from a confirmed source.** This study could not confirm a single number of days for it; the settings stay blank and the dashboard card «إعدادات نظامية غير مكتملة» stays visible, as decided in DECISIONS §22.
5. Review this document when Finance phase 3 (ZATCA) is planned: the secrets store, the outbox delivery and the response log designed there are the same pieces these adapters need.
