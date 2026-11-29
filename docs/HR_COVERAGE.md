# HR coverage — every bullet of `docs/SPECS.md` `# HR — الموارد البشرية` → where it lives → the test that proves it

Rule (prompt §0): nothing is dropped silently. A row that is not built yet names its slice or the decision it waits for. Spec text is verbatim. Slices (HR §8, `docs/HR_PLAN.md` §9): H1 التأسيس (audit of phase 1 + gaps), H2 التشغيل اليومي (schedules, GPS attendance, violations, leave ledger, attendance reports, two request types), H3a (payroll, performance, training), H3b (recruitment, end of service), H4 التقارير والتكامل (dashboard, export scope, API document, integration tests, government study). Phase-1 rows were filled **from the code on `hr-h1` (2026-11-24)**, not from memory. Tests are in `apps/api/src/**/*.test.ts` unless noted; "— (no test)" marks a built bullet without a dedicated test.

Status legend: ✅ built · 🔜 planned slice · ⏸ waits for an owner answer (HR_PLAN §11 / DECISIONS §21) or another module.

## §1–§2 المقدمة والهدف الرئيسي

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §1 | إدارة جميع العمليات المتعلقة بالموظفين من التخطيط والاستقطاب والتوظيف، مروراً بالحضور والانصراف والطلبات والإجازات وتقييم الأداء، وصولاً إلى إنهاء الخدمة | `apps/api/src/modules/hr/` (one module, owns every HR collection); phase 1 covers the file, requests, contracts; H2 attendance and leave, H3a payroll / performance / training, H3b recruitment / end of service, H4 dashboard / export / API document / integration | per section below | ✅ (H1–H4) |
| §1 | قابلاً للتوسع والتطوير والربط مع بقية أقسام النظام | modular monolith (CLAUDE.md), outbox events `hr.*` (`modules/hr/events.ts`), core/kpi, core/tasks, core/calendar reused | `core/outbox/outbox.test.ts` «B11b: events nobody handles stay "unhandled" and are replayed…» | ✅ |
| §2 | أتمتة إجراءات الموارد البشرية وتقليل المعاملات الورقية | self-service requests (§3.5), certificates generated from templates (`modules/hr/certificates.ts`) | `requests.test.ts` «salary and experience certificates are generated…» | ✅ (phase 1 scope) |
| §2 | قاعدة بيانات موحدة وشاملة لجميع الموظفين | `employees` collection, one record per employee, blind-index duplicate check | `hr.test.ts` «HR creates an employee…»; `core/golive-g.test.ts` «G12: the blind index…» | ✅ |
| §2 | تنظيم الهيكل الإداري والوظيفي | `core/org` (departments, units, branches, sites, positions) + org-chart view `/hr/org-chart` (`GET /hr/org-chart`, H1) | `core/org/org.test.ts`; `hr-h1.test.ts` «§9.2 org chart…» | ✅ |
| §2 | تسهيل متابعة الحضور والانصراف والرواتب والإجازات | attendance + leave ledger H2; payroll H3a | `hr-h2.test.ts`, `hr-h3a.test.ts` | ✅ H2 / H3a |
| §2 | توحيد إجراءات رفع الطلبات واعتمادها | one request form, one workflow `hr_request`, routes as setting `hr.requestRoutes` | `requests.test.ts` | ✅ |
| §2 | تحسين متابعة أداء الموظفين وقياس إنتاجيتهم | goals, appraisals, improvement plans | `hr-h3a.test.ts` §3.7 | ✅ H3a |
| §2 | توفير تقارير دقيقة تساعد الإدارة في اتخاذ القرارات | HR dashboard (§5) + field-picker export (§4); every card drills down, every resource passes the seven steps (H4) | `hr-h4.test.ts` «every card opens the records it counts», «the seven steps on every HR resource» | ✅ H4 |
| §2 | ربط بيانات الموظفين مع الأقسام الأخرى داخل نظام ERP | portal reads `/hr/me` (EP §20.1); Finance hand-off of advances; Sales reads employees for owners/assignees | `portal.test.ts`, `requests.test.ts` «advance: … hands off to Finance with the same number» | ✅ |

## §3.1 الهيكل التنظيمي وإدارة الموظفين

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §3.1 | ربط الموظفين بالإدارات والأقسام والفروع والمواقع التشغيلية | `employees.departmentId / unitId / branchId / siteId` (`modules/hr/model.ts`), set on create / update / transfer | `hr.test.ts` «HR creates an employee…», «transfer, promotion and manager change…» | ✅ |
| §3.1.1 | إنشاء الهيكل التنظيمي للمنشأة | `core/org` CRUD `GET/POST/PATCH/DELETE /org/departments|units|branches|sites|positions` (`core/org/routes.ts`), admin pages `/admin/departments`, `/admin/units`, `/admin/branches`, `/admin/positions`; org-chart tree `/hr/org-chart` (`GET /hr/org-chart`, scope-limited, H1) | `core/org/org.test.ts` «creates, updates and soft-deletes a department…»; `hr-h1.test.ts` «§9.2 org chart: every employee within the viewer’s scope…» | ✅ |
| §3.1.2 | إضافة الإدارات والأقسام والوحدات التابعة لها | `departments` (ten of DECISIONS §3 seeded by the baseline), `units` with `departmentId`, `/admin/units` | `core/org/org.test.ts` (departments); units — (no test) | ✅ |
| §3.1.3 | تحديد المدير المباشر لكل موظف | `employees.directManagerId`; `POST /hr/employees/:id/manager` (`changeManager`); team scope derived from it (`TEAM_LEAD_GRANTS`, DECISIONS §4) | `hr.test.ts` «transfer, promotion and manager change append history…»; `core/rbac/rbac.test.ts` | ✅ |
| §3.1.4 | تحديد المسمى الوظيفي والوصف الوظيفي | `positions.titleAr / descriptionAr` (`/admin/positions`), `employees.positionId`; the description is shown read-only on the employee file (job tab) and the portal profile (`labels.jobDescription`, H1); job-description document type `job_description` on the file | `hr-h1.test.ts` «§9.2 org chart… the profile shows the job description» | ✅ |
| §3.1.5 | تحديد الفرع أو موقع العمل | `branchId`, `siteId`; sites carry GeoJSON point + `geofenceRadiusM` (`core/org/model.ts`) | `core/org/org.test.ts` «stores sites as GeoJSON points with a geofence radius» | ✅ (real sites ⏸ Q2 — sample site seeded) |
| §3.1.6 | تحديد نوع التوظيف (دوام كامل، دوام جزئي، وغيرها) | `employmentType` enum `EMPLOYMENT_TYPES` دوام كامل / دوام جزئي / متعاقد / متدرب / أخرى (`packages/shared/src/schemas/hr.ts`); UI label «نوع الدوام» (`hr.employmentType`) | `hr.test.ts` first test | ✅ (one field for §3.1.6 and §3.3 «نوع الدوام» — HR_PLAN §2, Q1 note) |
| §3.1.7 | تحديد حالة الموظف (على رأس العمل، إجازة، موقوف، منتهي الخدمة) | `EMPLOYEE_STATUSES` merged list of DECISIONS §6 (على رأس العمل، إجازة، عمل ميداني، انتداب، موقوف، مستقيل، منتهي الخدمة), `POST /hr/employees/:id/status` | `hr.test.ts` «end of service keeps access until the last working day…» | ✅ |
| §3.1.8 | إمكانية نقل الموظف بين الأقسام والفروع | `POST /hr/employees/:id/transfer` (`transferEmployee`): names the new manager, moves pending items, notifies both managers (DECISIONS §11.4) | `hr.test.ts` «transfer names the new manager; pending items move…»; `requests.test.ts` «a transfer moves requests waiting for the old manager…» | ✅ |
| §3.1.9 | تسجيل الترقيات والتغييرات الوظيفية | `POST /hr/employees/:id/promote` (`promoteEmployee`), `employeeEvents.type` promotion / transfer / manager_change / status_change | `hr.test.ts` «transfer, promotion and manager change append history and notify the employee» | ✅ |
| §3.1.10 | الاحتفاظ بسجل تاريخي للتعديلات على بيانات الموظف | append-only `employeeEvents` (`created / updated / transfer / promotion / manager_change / status_change / secondment_report`), `GET /hr/employees/:id/history`, tab «الوظيفة والسجل» | same test | ✅ |

## §3.2 التوظيف واستقطاب الكفاءات

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §3.2 م1 | تقديم طلب احتياج وظيفي من القسم المعني | `jobRequisitions` `REQ-YYYY-#####`, workflow `hr_requisition`; the department manager raises for their department (`hr.recruitment:create` department), HR too (`/hr/recruitment`) | `hr-h3b.test.ts` «T1/T3/T12 + Q10: the department manager raises…» (another department's manager → 404 / 403) | ✅ H3b |
| §3.2 م2 | تحديد المسمى الوظيفي والعدد المطلوب ومبررات الاحتياج | requisition fields `positionId / titleAr`, `headcount`, `justification`, `requirements` (professional only — T1), `salaryRange` (sensitive, hidden from managers), `recruitmentCosts` (T12) | `hr-h3b.test.ts` «T1/T3/T12 + Q10…» | ✅ H3b |
| §3.2 م3 | اعتماد الطلب من صاحب الصلاحية | `approve` / `return` / `reject` by `hr.recruitment.requisitionApproverRole` (HR manager; the executive above the Q10 thresholds); the requester never approves; the Saudization warning (T3) travels with the submission | `hr-h3b.test.ts` «T1/T3/T12 + Q10…» (officer 403, requester 403, return → needs_completion → resubmit) | ✅ H3b |
| §3.2 م4 | الإعلان عن الوظيفة واستقبال طلبات التوظيف | `post` with the policy's channels (unknown channel refused) + external refs + `closesAt`; applicants by hand and by **CSV import** (row-by-row report), duplicates by phone / e-mail refused (DECISIONS §22 Q6) | `hr-h3b.test.ts` «T1: applicants by hand and by CSV…» | ✅ H3b |
| §3.2 م5 | فرز السير الذاتية وتحديد المرشحين | stages new → screened → shortlisted (→ interviewing → offered → hired / rejected / withdrawn), `APPLICANT_STAGE_NEXT` drag rules; rejection only with a reason from the professional list (T1, art. 3); CVs of rejected applicants purged after 12 months (job `hr.recruitment.jobs`, PDPL) | `hr-h3b.test.ts` «T1: applicants…», «T13 deadlines and the CV retention job…» | ✅ H3b |
| §3.2 م6 | جدولة المقابلات وتسجيل نتائجها | `interviews` + calendar event type `interview` (panel notified), scores on the policy criteria within the scale, recommendation; the panel or HR records the result | `hr-h3b.test.ts` «T1: applicants…» (unknown criterion / out-of-scale → 400) | ✅ H3b |
| §3.2 م7 | إصدار العرض الوظيفي | `offers` `OFR-YYYY-#####`, workflow `hr_offer`; creation runs T2 (age), T6 (art. 37), T7 (art. 53 ≤ 180), T9 (renewal clause), T10 (art. 57), E9 (art. 83), E13 (art. 86 clause ref); the creator never approves; above the salary range → executive | `hr-h3b.test.ts` «T2/T4/T5/T6/T7/T9/T10/T13/T14 + Q10…» | ✅ H3b |
| §3.2 م8 | موافقة المرشح على العرض الوظيفي | `send` → `accept` (date + signed file) / `decline` (reason) / `expire` (job) / `withdraw` | `hr-h3b.test.ts` «T2/T4/T5…», «T13 deadlines…» (expiry job) | ✅ H3b |
| §3.2 م9 | استكمال إجراءات التعاقد | `contract`: employee file + contract (through `createContract`, T6–T8) + portal account from the offer and the applicant — only identity, e-mail, gender, bank and insurance policy (T14) are typed; a refused contract withdraws the file (nothing half-hired); applicant `hired`, requisition `hiredCount` (+ auto-close), event `hr.employee.hired`, the direct manager notified | `hr-h3b.test.ts` «T2/T4/T5…» | ✅ H3b |
| §3.2 م10 | تسجيل الموظف في الأنظمة ذات العلاقة، مثل قوى والتأمينات الاجتماعية وفق الإجراءات المعتمدة | `record_gov_registration` {qiwaRef, qiwaAt, gosiRef, gosiAt} by hand (the GOSI date lands on the file); overdue alerts once `hr.gov` is filled (blank by owner decision O2); integration = study (§7.12, H4) | `hr-h3b.test.ts` «T2/T4/T5…», «T13 deadlines…» | ✅ H3b · study ✅ H4 (`docs/HR_GOV_INTEGRATIONS.md`; real accounts ⏸ Q15) |
| §3.2 إضافية | إمكانية حفظ طلب التوظيف كمسودة واستكماله لاحقاً | `draft: true` keeps the requisition in «مسودة»; `PATCH` while draft / needs_completion | `hr-h3b.test.ts` «T1/T3/T12…» | ✅ H3b |
| §3.2 إضافية | متابعة حالة كل مرشح | `applicants.stage` + append-only `applicantEvents` (stage moves, notes, interviews, offers) | `hr-h3b.test.ts` | ✅ H3b |
| §3.2 إضافية | توثيق مراحل التوظيف والموافقات | stage log on `hr_requisition` and `hr_offer` (shown on both screens) | `hr-h3b.test.ts` | ✅ H3b |
| §3.2 إضافية | إمكانية الرجوع إلى سجل طلبات التوظيف السابقة | `/hr/recruitment` with the state filter (closed / rejected / cancelled kept); export `hr.requisitions`, `hr.applicants`, `hr.offers` | `hr-h3b.test.ts` «Visibility and exports…» | ✅ H3b |

## §3.3 ملف الموظف الإلكتروني

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §3.3 | ملف إلكتروني شامل ومستقل لكل موظف، مرجع لجميع بياناته ومستنداته وإجراءاته | `employees` + `GET /hr/employees/:id` (`serializeEmployee` with field rules), page `/hr/employees/:id` (tabs البيانات / الوظيفة والسجل / العقود / الوثائق / العهد / التقارير); the portal profile `/me/profile` reads `GET /hr/me` (EP §20.1) | `hr.test.ts` first test; `portal.test.ts` «serves the own file with labels and contract…» | ✅ |
| §3.3 أساسية | الاسم الكامل | `firstNameAr`, `lastNameAr`, `fullNameAr`, `fullNameEn` | `hr.test.ts` | ✅ |
| §3.3 أساسية | الرقم الوظيفي | `employeeNumber` generated `EMP-YYYY-#####` or kept on import (DECISIONS §10) | «HR creates an employee with a generated number…» | ✅ |
| §3.3 أساسية | رقم الهوية أو الإقامة | `identity.type / numberEnc / hash / last4 / expiryDate` — AES-256-GCM + HMAC blind index, sensitive field rule | same; `golive-access.test.ts` «E1: sensitive fields are default-deny…»; `golive-g.test.ts` «G12…» | ✅ |
| §3.3 أساسية | الجنسية | `nationality` | `hr.test.ts` | ✅ |
| §3.3 أساسية | تاريخ الميلاد | `birthDate` (sensitive) | `golive-access.test.ts` E1 | ✅ |
| §3.3 أساسية | رقم التواصل | `mobile`, `extension`; employee edits via `PATCH /hr/me/contact` (DECISIONS §10) | `portal.test.ts` «…contact info saves directly, is logged and HR is notified» | ✅ |
| §3.3 أساسية | البريد الإلكتروني | `workEmail` (= login, DECISIONS §2) | `hr.test.ts` | ✅ |
| §3.3 أساسية | الإدارة والقسم | `departmentId`, `unitId` | `hr.test.ts` | ✅ |
| §3.3 أساسية | المسمى الوظيفي | `positionId` (+ `grade`) | `hr.test.ts` | ✅ |
| §3.3 أساسية | المدير المباشر | `directManagerId` | `hr.test.ts` | ✅ |
| §3.3 أساسية | الفرع وموقع العمل | `branchId`, `siteId` shown as «الفرع» / «موقع العمل» rows in the file and the profile (label fixed in H1); export column «موقع العمل» | `hr-h1.test.ts` «§4 step 2…» (export field label) | ✅ |
| §3.3 أساسية | تاريخ المباشرة | `hireDate` | `hr.test.ts` | ✅ |
| §3.3 أساسية | نوع العقد | `contracts.type` محدد المدة / غير محدد المدة / موسمي / أخرى (`CONTRACT_TYPES`), shown with the current contract | `hr.test.ts` «contracts: renewal supersedes…» | ✅ |
| §3.3 أساسية | نوع الدوام | `employmentType` (same field as §3.1.6; export column «نوع الدوام») | `dashboard.test.ts` (export) | ✅ (HR_PLAN §2 decision; H2 adds «جدول الدوام») |
| §3.3 أساسية | الحالة الوظيفية | `status` (§3.1.7) | `hr.test.ts` | ✅ |
| §3.3 مستندات | عقد العمل | `contracts` with `attachmentId` claimed as a sensitive employee document (`routes.ts` «Contract files are sensitive employee documents») | `hr.test.ts` contracts test; `golive-access.test.ts` «E2: sensitive documents list as type + expiry only…» | ✅ |
| §3.3 مستندات | الهوية الوطنية أو الإقامة | document type `identity` (`EMPLOYEE_DOCUMENT_TYPES`), always sensitive | `golive-access.test.ts` E2 | ✅ |
| §3.3 مستندات | المؤهلات العلمية | document type `qualification` | — (no dedicated test; generic documents path covered by `hr.test.ts` «…documents of an employee are reachable only within scope») | ✅ |
| §3.3 مستندات | الشهادات المهنية | document type `professional_certificate` | same | ✅ |
| §3.3 مستندات | الوصف الوظيفي | document type `job_description` | same | ✅ |
| §3.3 مستندات | المستندات الرسمية الأخرى | document type `other` (sensitive by default, HR may untick — DECISIONS §19 follow-up 3) | `golive-followup.test.ts` | ✅ |
| §3.3 مستندات | سجل العهد المسلمة للموظف | `custody` collection, `GET/POST /hr/employees/:id/custody`, `POST …/custody/:cid/return` (condition سليمة / تالفة / مفقودة), tab «العهد» | `hr.test.ts` «custody items are issued and returned…» | ✅ |
| §3.3 نظام | إمكانية رفع الملفات وتنزيلها | S3 presigned upload (`core/files`), `POST /documents`, `GET /files/:id/url`; documents tab | `core/files/files.test.ts`, `core/files/access.test.ts` | ✅ |
| §3.3 نظام | إمكانية تحديث البيانات والمستندات | `PATCH /hr/employees/:id` (HR), `PATCH /hr/me/contact` (employee), new document version = new row (`documents.version / previousId`) | `hr.test.ts`; `portal.test.ts`; `golive-g.test.ts` «G5: … only the latest document version» | ✅ |
| §3.3 نظام | تحديد صلاحيات الاطلاع والتعديل | resource `hr.employees` × scope (own / team / department / all) + field rules `SENSITIVE_FIELDS_BY_RESOURCE` default-deny (DECISIONS §11.2, §19) | `golive-access.test.ts` E1, E2; `core/rbac/rbac.test.ts` «applies field-level rules…» | ✅ |
| §3.3 نظام | الاحتفاظ بسجل التعديلات | `employeeEvents` + audit log with before/after (`core/audit`) | `hr.test.ts`; `core/org/org.test.ts` (audit shape) | ✅ |
| §3.3 نظام | إرسال تنبيهات عند قرب انتهاء الوثائق أو العقود | jobs `hr.contracts.alerts`, `hr.identity.alerts`, core `runDocumentExpiryAlerts` (offsets `documents.expiryAlertOffsetsDays` 90/30/7) → notifications `contract.expiring`, `document.expiring` | `hr.test.ts` «contracts: … expiry and probation alerts fire once per offset»; `golive-g.test.ts` G5 | ✅ |

## §3.4 إدارة الحضور والانصراف

Built in **H2** (2026-11-24, branch `hr-h2`): `apps/api/src/modules/hr/attendance.{model,service,routes,exports}.ts`, `leave.service.ts`, tests `hr-h2.test.ts`; screens `pages/me/AttendancePage.tsx`, `pages/manager/TeamAttendancePage.tsx`, `pages/hr/{AttendancePage,ShiftsPage,LeaveBalancesPage,EmployeeAttendanceTabs}.tsx`. Values marked provisional carry «مؤقت حتى اعتماد الموارد البشرية» on the screens until an admin confirms the setting (DECISIONS §21).

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §3.4 | استخدامه من خلال موقع ERP حالياً، مع إمكانية تحويله مستقبلاً إلى تطبيق للهواتف الذكية | `/me/attendance` phone-first (`pages/me/AttendancePage.tsx`); the same JSON API a native client would call: `POST /hr/attendance/me/punch` {type, location, locationError, idempotencyKey, source web/mobile} with the server stamping the time | `hr-h2.test.ts` «records server time inside the fence…»; «API document» assertion | ✅ |
| §3.4 أولاً 1 | تعريف فترات الدوام المختلفة | `shifts` (`attendance.model.ts`), `GET/POST/PATCH /hr/shifts`, screen `/hr/shifts`; every change writes a `shiftVersions` row | `hr-h2.test.ts` «shifts are created, versioned on change and assigned with sites…» | ✅ (hours ⏸ Q1 provisional — flag on the setting) |
| §3.4 أولاً 2 | تحديد وقت بداية ونهاية كل فترة | `shifts.periods[] {start, end, crossesMidnight}` + `ramadanPeriods[]` (applied in the Hijri month 9) | same | ✅ |
| §3.4 أولاً 3 | تحديد أيام العمل والإجازات الأسبوعية | `shifts.workDays[]` (default Sun–Thu; the rest is the weekly rest) + the `holidays` collection → statuses «إجازة أسبوعية» / «عطلة رسمية» | `hr-h2.test.ts` «derives every status…» (Friday → weekend, holiday) | ✅ |
| §3.4 أولاً 4 | إسناد الموظفين إلى فترات العمل | `shiftAssignments` (`POST /hr/shifts/assignments`; no assignment = the default shift `hr.attendance.defaultShiftCode`) | same | ✅ |
| §3.4 أولاً 5 | ربط الموظفين بفروعهم ومواقع تشغيلهم | `shiftAssignments.siteIds[] / branchId`; empty = the site on the file | same | ✅ |
| §3.4 أولاً 6 | إمكانية تعديل جدول الدوام حسب طبيعة العمل | a new assignment row closes the previous one (`toDay`), the history is the collection; shift edits are versioned; days from the new start are recomputed | same («the assignment history closes the previous row») | ✅ |
| §3.4 أولاً 7 | دعم الموظفين العاملين بنظام الورديات والعمل الميداني | `shifts.kind` fixed / rotating / field / flexible; periods may cross midnight (a post-midnight punch belongs to the shift's day); several sites per field employee (seed: field staff on two sites) | same; `seed.test.ts` | ✅ |
| §3.4 ثانياً 1 | تسجيل الوقت والتاريخ تلقائياً عند تنفيذ العملية | `attendancePunches.at` = server time, `day` = the Riyadh day of the shift | `hr-h2.test.ts` «records server time inside the fence…» | ✅ |
| §3.4 ثانياً 2 | التحقق من الموقع الجغرافي للموظف عند التسجيل | browser fix `{lat, lng, accuracyM}` → `evaluateLocation` (haversine to the nearest allowed site, accuracy ≤ factor × radius) → `distanceM`, `withinGeofence`; pre-check `POST /hr/attendance/me/check` | same («inaccurate fix counts as unavailable») | ✅ |
| §3.4 ثانياً 3 | تحديد نطاق جغرافي مسموح للتسجيل حول مقر العمل أو موقع التشغيل (Geofencing) | `sites.geofenceRadiusM` or `hr.attendance.geofenceDefaultRadiusM` (150, provisional) | `core/org/org.test.ts`; `hr-h2.test.ts` (inside 23 m accepted, 7 km refused) | ✅ (⏸ Q2 real sites) |
| §3.4 ثانياً 4 | ربط كل موظف بموقع العمل أو الفرع المحدد له | `employees.siteId / branchId` + `shiftAssignments.siteIds` decide the allowed sites of a punch | `hr.test.ts`; `hr-h2.test.ts` | ✅ |
| §3.4 ثانياً 5 | إمكانية تحديد مواقع مختلفة حسب الفروع ومواقع التشغيل | `sites` per branch (`/admin/branches`) | `core/org/org.test.ts` | ✅ |
| §3.4 ثانياً 6 | منع التسجيل خارج النطاق الجغرافي المعتمد، إلا وفق صلاحية أو استثناء معتمد | 400 `outside_geofence` with the distance (refusal audited `hr.attendance.refused`) unless an `attendanceExceptions` row covers the day (approved «طلب استثناء من النطاق الجغرافي», max `hr.attendance.exceptionMaxDays` = 5, or approved remote work); the punch then carries `exceptionId` | same («honours an approved exception»; «too long an exception is refused») | ✅ (Q3 defaults) |
| §3.4 ثانياً 7 | تسجيل الموقع المرتبط بكل عملية حضور وانصراف | stored on every punch (`location`, `siteId`, `distanceM`, `withinGeofence`, `ip`, `userAgent`); coordinates returned to the employee and HR only, HR views audited as sensitive; managers see inside / outside and the site (HR_PLAN §10.10) | `hr-h2.test.ts` «coordinates are visible to the employee and HR only…» | ✅ |
| §3.4 ثانياً 8 | دعم تسجيل الحضور للموظفين العاملين ميدانياً وفق المواقع المخصصة لهم | the nearest of the assigned sites is matched; «لا يوجد موقع بإحداثيات» is accepted flagged `no_site` | same (assignment with a site) | ✅ |
| §3.4 ثالثاً | زر تسجيل الحضور | «تسجيل الحضور» on `/me/attendance` (reads the location on press only) | `hr-h2.test.ts` (`/me/punch` in) | ✅ |
| §3.4 ثالثاً | زر تسجيل الانصراف | «تسجيل الانصراف»; in / out must alternate (`already_punched`, `no_check_in`) | same | ✅ |
| §3.4 ثالثاً | عرض الوقت والتاريخ تلقائياً | live Riyadh clock and the full date (Gregorian / Hijri per the toggle) | — (UI) | ✅ |
| §3.4 ثالثاً | التحقق من الموقع الجغرافي | browser geolocation → `/me/check` → «داخل النطاق: تبعد n م عن …» / «خارج النطاق…» / «تعذر تحديد الموقع» | `hr-h2.test.ts` (verdicts) | ✅ |
| §3.4 ثالثاً | عرض حالة التسجيل | «حالة اليوم» badge (حاضر / متأخر / لم يُسجَّل الحضور / …) + today's punches | `GET /hr/attendance/me` in `hr-h2.test.ts` | ✅ |
| §3.4 ثالثاً | عرض جميع سجلات الحضور والانصراف السابقة | «سجل الحضور والانصراف» (this month / last 30 days) from `GET /hr/attendance/me/days` + `/me/punches` | same | ✅ |
| §3.4 ثالثاً | عرض ساعات العمل الفعلية | `attendanceDays.workedMinutes` (paired in → out), month total card | `hr-h2.test.ts` «derives every status…» (490 min) | ✅ |
| §3.4 ثالثاً | عرض التأخير والغياب | `lateMinutes` beyond the grace, statuses «متأخر» / «غائب», month cards | same (late 25 min, 08:08 within grace, absent) | ✅ (Q4 defaults) |
| §3.4 ثالثاً | عرض ساعات العمل الإضافية | `overtimeMinutes` (beyond the end, rounded to 15 min) and `overtimeApprovedMinutes` (only what an approved «طلب عمل إضافي» covers) | same (120 / 0 then 120 / 120) | ✅ (Q5 defaults; payroll line H3a) |
| §3.4 ثالثاً | إمكانية رفع طلب تعديل بصمة أو معالجة تسجيل مفقود | request type `attendance_correction` {day, kind missing_in / missing_out / wrong_time, requestedTime, punchId, reason} from the screen's button; same HRQ- series, manager → HR | `hr-h2.test.ts` «a correction request inserts the punch on approval…» | ✅ (Q6 defaults) |
| §3.4 رابعاً | إشعار الموظف عند نسيان تسجيل الحضور أو الانصراف | frequent job `hr.attendance.compute`: notification `attendance.missed_punch` once per day and punch, after `missedCheckInAlertMinutes` / `missedCheckOutAlertMinutes`, scheduled days only | `hr-h2.test.ts` «the frequent job computes the days and reminds the employee once…» | ✅ |
| §3.4 رابعاً | رصد التأخير وفق جدول الدوام المعتمد | `computeDay`: first check-in vs the shift start (+ grace); counted per the provisional setting `hr.attendance.rules.latenessCounting` (whole lateness from the start, or only beyond the grace — owner request 2026-11-24); an approved permission inside the window excuses the lateness | `hr-h2.test.ts` (permission 08:00–10:00 excuses a 09:50 arrival) | ✅ |
| §3.4 رابعاً | رصد الغياب وفق جدول العمل | a scheduled day with no check-in by the shift end and no leave / remote / holiday → «غائب» (Q4) | same | ✅ |
| §3.4 رابعاً | احتساب ساعات العمل الفعلية تلقائياً | in → out pairs; a missing check-out leaves the hours uncounted until a correction (`missingCheckoutPolicy` wait_correction) | same («missing_out, workedMinutes 0»; after the correction 490) | ✅ |
| §3.4 رابعاً | احتساب ساعات التأخير والعمل الإضافي وفق السياسات المعتمدة | settings `hr.attendance.rules` (grace 10, early-leave grace 10, absent rule, missed-checkout policy, alert offsets), `hr.overtime` (pre-approval, 150 %, rounding 15, cap, compensation pay / leave / employee_choice), per-shift grace | same; `settings.test.ts` | ✅ (values accepted 2026-11-24; Q1/Q2/Q7 marked provisional) |
| §3.4 رابعاً | تسجيل طلبات تعديل البصمة ومتابعة اعتمادها | the request travels the normal route (manager inbox → HR queue, stage log, notifications); approval inserts a `source: correction` punch (a `wrong_time` punch supersedes the old one, which stays) and recomputes the day; deadline 7 days, 3 per month then flagged | `hr-h2.test.ts` | ✅ |
| §3.4 خامساً | سجل الحضور والانصراف | export resource `hr.attendance_log` (punches with site, inside / outside, source) | `hr-h2.test.ts` «the eight reports are export resources…» | ✅ |
| §3.4 خامساً | سجل التأخير | `hr.lateness_log` (days with lateness: expected start, first in, minutes, permission minutes) | same | ✅ |
| §3.4 خامساً | سجل الغياب | `hr.absence_log` | same | ✅ |
| §3.4 خامساً | إجمالي ساعات العمل | `hr.hours_overtime` (worked hours per day) | same | ✅ |
| §3.4 خامساً | ساعات العمل الإضافية | `hr.hours_overtime` (recorded and approved overtime columns) | same | ✅ |
| §3.4 خامساً | طلبات تعديل البصمة | `hr.corrections` | `hr-h2.test.ts` (3 rows after the correction flow) | ✅ |
| §3.4 خامساً | تقرير الحضور الشهري لكل موظف | `hr.attendance_monthly_employee` (filters month or from / to, department, branch, employees) | same (row «عمر العنزي» 1 / 1 / 1 / 7.5 h) | ✅ |
| §3.4 خامساً | تقرير إجمالي الحضور لكل قسم أو فرع | `hr.attendance_totals` (`groupBy` department / branch, attendance rate) | same | ✅ |
| §3.4 ملاحظة | سياسة واضحة لاستخدام الموقع الجغرافي: نطاق التحقق، أوقات التسجيل، الاستثناءات، الصلاحيات، آلية التعامل مع تعذر تحديد الموقع، مع مراعاة خصوصية الموظفين وعدم تتبع مواقعهم خارج عملية التسجيل | settings `hr.attendance.locationPolicy` {requireLocation, maxAccuracyFactor, onUnavailable refuse / allow_flagged}, geofence radius, exception max days; the browser reads the location only when a button is pressed and the API stores it only on the punch; coordinates visible to HR and the employee; `GET /hr/attendance/policy` shows the policy and the provisional markers | `hr-h2.test.ts` (refuse vs allow_flagged) | ✅ (Q3 defaults) |

## §3.5 إدارة طلبات الموظفين والخدمات الذاتية

| § | Bullet | Implementation | Test (`modules/hr/requests.test.ts` unless noted) | Status |
|---|---|---|---|---|
| §3.5 | واجهة خدمة ذاتية تتيح للموظف تقديم الطلبات ومتابعة حالتها إلكترونياً | «رفع طلب» → `NewRequestDialog` / `_form.tsx`, `POST /hr/requests`, `/me/requests` (view=mine), `/me/requests/:id` | «validates per-type fields and routes leave via the direct manager…» | ✅ |
| §3.5.1 | طلب إجازة: نوع الإجازة، تاريخ بداية الإجازة، تاريخ نهاية الإجازة، السبب، المرفقات عند الحاجة | `leave` {leaveType (14 types: the Labor Law list + 2025 amendments, DECISIONS §21 Q7), startDate, endDate, reason, eventDate for مولود / وضع} + `attachmentIds`; H2 checks the **ledger balance** (annual over balance → refused; others flagged; no ledger yet → flagged «الرصيد غير محمّل»), the longest request, the 7-day birth rule, the 6-weeks-after-birth maternity rule, and flags a missing attachment; approval writes the `taken` ledger row and marks the days «في إجازة» | `requests.test.ts`; `hr-h2.test.ts` «opening balances, over-balance refusal…», «approved leave marks the days on_leave and writes the ledger» | ✅ (entitlements of اضطرارية / أخرى ⏸ provisional) |
| §3.5.2 | طلب استئذان: التاريخ، وقت بداية الاستئذان، وقت نهاية الاستئذان، السبب، المرفقات | `permission` {date, startTime, endTime, reason} | same | ✅ |
| §3.5.3 | طلب عمل عن بُعد: التاريخ، المدة، السبب، المرفقات | `remote_work` {startDate, days, reason}; approval writes an `attendanceExceptions` row (scope remote) so the days compute as «عمل عن بُعد» and punches are accepted from anywhere (HR_PLAN §10.5) | `requests.test.ts`; `hr-h2.test.ts` («approved remote work marks them remote») | ✅ |
| §3.5.4 | طلب تعريف بالراتب: جهة التوجيه، الغرض من الخطاب، نوع التعريف (تفصيلي أو غير تفصيلي)، تحديد الحاجة إلى التصديق من الغرفة التجارية | `salary_certificate` {addressedTo, purpose, detailed, chamberAttestation}; certificate `CRT-YYYY-#####` from template on HR approval | «salary and experience certificates are generated from the employee file on approval…» | ✅ (PDF renderer ⏸ DECISIONS §1.11 — HTML now) |
| §3.5.5 | طلب شهادة خبرة: تاريخ الطلب، الغرض من الشهادة، إنشاء الشهادة من قالب موحد مع تعبئة البيانات الوظيفية والتواريخ تلقائياً | `experience_certificate` {purpose}; `createdAt` = request date; `certificates.ts` fills name, position, department, hire date, contract type | same | ✅ |
| §3.5.6 | طلب سلفة: المبلغ المطلوب، سبب الطلب، ملاحظات إضافية؛ يوجّه إلى الموارد البشرية مع تطبيق صلاحيات الاعتماد | `advance` {amountHalalas, reason, notes}; route `hr_then_finance`; flag `advance_limit_unset` until `hr.advanceLimitHalalas`; Finance decides the final step on the same number | «advance: flagged while the limit is unset, HR approval hands off to Finance with the same number, Finance decides»; «A7: only a finance manager or the executive decides the final step» | ✅ (limit ⏸ DECISIONS §1.9; disbursement ⏸ Finance module; instalments ✅ H3a — `hr-h4.test.ts` «advance → payroll → Finance») |
| §3.5.7 | طلب تحديث بيانات: تحديد البيانات المطلوب تعديلها، إدخال البيانات الجديدة، إرفاق المستندات المؤيدة | `data_update` {changes[] {field, currentValue, newValue}, reason} | «validates per-type fields…» | ✅ |
| §3.5.8 | طلب خطاب رسمي: نوع الخطاب، الجهة الموجه إليها، الغرض من الخطاب، المرفقات | `official_letter` {letterType, addressedTo, purpose} | same | ✅ (letter template ⏸ DECISIONS §13 — written by HR outside the system) |
| §3.5 بيانات 1 | رقم الطلب (يُنشأ تلقائياً) | `hrRequests.number` `HRQ-YYYY-#####` (`core/numbering`) | «validates…»; `core/numbering/numbering.test.ts` | ✅ |
| §3.5 بيانات 2 | اسم مقدم الطلب | `employeeId` → name in list and detail | same | ✅ |
| §3.5 بيانات 3 | الرقم الوظيفي | shown from the employee file in the detail page | — (no test) | ✅ |
| §3.5 بيانات 4 | تاريخ تقديم الطلب | `createdAt` | same | ✅ |
| §3.5 بيانات 5 | نوع الطلب | `type` (`HR_REQUEST_TYPE_AR` verbatim: طلب إجازة … طلب خطاب رسمي) | same | ✅ |
| §3.5 بيانات 6 | تفاصيل الطلب | `details` (validated per type) | same | ✅ |
| §3.5 بيانات 7 | المرفقات | `attachmentIds` claimed on creation / resubmission (DECISIONS §14.A) | `core/golive-g.test.ts` «G9: an HR request is created atomically…» | ✅ |
| §3.5 بيانات 8 | المسؤول عن الموافقة | `pendingWith` (requester / direct_manager / hr / finance) + `directManagerUserId`; label «بانتظار …» | «manager approves → HR approves…» | ✅ |
| §3.5 بيانات 9 | حالة الطلب | `state` (nine codes, labels verbatim in `HR_REQUEST_STATE_AR` and `requests.states.*`) | same | ✅ |
| §3.5 بيانات 10 | الملاحظات | `notes` | — (no test) | ✅ |
| §3.5 بيانات 11 | سجل الإجراءات والتعديلات | `hrRequestActions` (append-only: action, from/to, actor, note, changes) + core stage log, `GET /hr/requests/:id` history | «manager approves → HR approves → requester notified; HR return → requester fixes and resubmits…»; `integrity.test.ts` «B9: two concurrent approvals → one 200 and one 409; one stage log» | ✅ |
| §3.5 م1 الموظف | تقديم الطلب إلكترونياً؛ إرفاق المستندات المطلوبة؛ إرسال الطلب للمدير المباشر | `createRequest` → `submit_to_manager` / `submit_to_hr` per `hr.requestRoutes` (DECISIONS §5) | «validates per-type fields and routes leave via the direct manager, certificates directly to HR» | ✅ |
| §3.5 م2 المدير | مراجعة الطلب؛ الموافقة أو الرفض؛ إضافة الملاحظات؛ تحويل الطلب إلى الموارد البشرية في حال الموافقة | transitions `manager_approve` → awaiting_hr, `manager_reject` (reason required), note on every action; inbox `/manager/requests` | «manager approves → HR approves…»; «A6: nobody decides their own request» | ✅ |
| §3.5 م3 الموارد البشرية | مراجعة البيانات والمستندات؛ التأكد من استيفاء الشروط؛ اعتماد الطلب أو إعادته لاستكمال البيانات؛ تحويله للاعتماد النهائي حسب نوع الطلب والصلاحيات | `hr_approve`, `hr_return` (reason) → needs_completion → resubmit, `hr_forward_final` (advance → Finance), queue `/hr/requests` | same tests; «advance: …» | ✅ |
| §3.5 م4 الإغلاق | تحديث حالة الطلب؛ إشعار الموظف بالنتيجة؛ حفظ جميع الإجراءات في سجل الطلب؛ أرشفة الطلب إلكترونياً | approved / rejected + notification `request.decided` to the requester; action log + stage log; **archive** = the `close` transition to «مغلق», run by the daily job `hr.requests.autoclose` after `hr.requestAutoCloseBusinessDays` (default 5) business days, through the workflow (stage log, action log `close` by `system`, audit); HR may still close by hand (H1, DECISIONS §21 note) | `requests.test.ts`; `hr-h1.test.ts` «§3.5 المرحلة الرابعة «أرشفة الطلب»: decided requests close automatically…» | ✅ |
| §3.5 حالات | جديد – قيد المراجعة – بانتظار موافقة المدير – بانتظار الموارد البشرية – بانتظار الاعتماد النهائي – يحتاج استكمال – معتمد – مرفوض – مغلق | workflow `hr_request` v3 (`core/workflow/defaults.ts`; v3 adds `manager_final_approve` for routes whose final approver is the direct manager — overtime, Q16), labels verbatim | `core/workflow/workflow.test.ts`; `requests.test.ts`; `hr-h2.test.ts` (overtime approved by the manager alone, absent from the HR queue) | ✅ |
| §3.5 (SLA) | — stage SLA | `hr.requestStageSlaBusinessDays` (2), job `hr.requests.overdue` | «overdue stages notify the pending party once per stage» | ✅ |
| §7.5 ↔ §3.5 | حفظ الطلبات كمسودات واستكمالها لاحقاً | «حفظ كمسودة» in `NewRequestDialog` on the core drafts store (`PUT/GET/DELETE /drafts`, formKey `hr_request`); the draft is offered on the next «رفع طلب» and removed on submission (H1) | `hr-h1.test.ts` «§7.5 drafts: a request form can be saved as a draft…» | ✅ |
| H2 types | طلب تعديل بصمة أو معالجة تسجيل مفقود / طلب استثناء من النطاق الجغرافي / طلب عمل إضافي (Q16) | `HR_REQUEST_TYPES` + detail schemas (`hrRequests.ts`), routes in `hr.requestRoutes` (manager → HR; overtime: manager final), validations in `attendance.service.validateAttendanceRequest`, effects on approval in `applyApprovedRequest`; form fields in `_form.tsx`, labels verbatim | `hr-h2.test.ts` (all three flows) | ✅ |

## §3.6 إدارة الرواتب والمزايا

Built in **H3a** (2026-11-24, branch `hr-h3a`; owner reviews of 2026-11-24 and 2026-11-25 applied before the merge — DECISIONS §21 «H3a review» and «H3a second review») together with §3.7 and §3.8: `modules/hr/payroll.{model,service,routes}.ts`, `performance.{model,service,routes}.ts`, `training.{model,service,routes}.ts`, `workflows.ts`, `h3a.exports.ts`, `core/kpi/registry.ts`; tests `hr-h3a.test.ts`. Provisional (Q8 / Q11): payroll policy, appraisal dates and template, the warnings ladder.

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §3.6 | ربطها ببيانات الحضور والانصراف والإجازات | `computePayslip` reads the window's `attendanceDays` (absence, lateness, approved overtime, leave days with the leave policy's paid share) and locks them at submission | `hr-h3a.test.ts` «prepares a run from the salary master and the locked attendance window…» | ✅ |
| §3.6.1 | تسجيل الراتب الأساسي والبدلات والاستحقاقات | `employees.basicSalaryHalalas`, `allowances[] {type, amountHalalas}`, `bank` (IBAN encrypted); HR edits, Finance reads (DECISIONS §7); portal «التفاصيل المالية» read-only | `hr.test.ts` first test (own sensitive data visible, colleagues not); `golive-access.test.ts` E1 (Finance sees pay and bank only) | ✅ (allowance list ⏸ Q8 provisional) |
| §3.6.2 | إعداد مسير الرواتب الشهري | `payrollRuns` `PAY-YYYY-#####` (one per period, Q18: everyone, contractors excluded), workflow `hr_payroll_run`, `POST /hr/payroll` prepares, `/recompute` while draft / returned, screen `/hr/payroll`; daily cut-off reminder `hr.payroll.cutoff` | same | ✅ (cut-off / pay day ⏸ provisional Q8) |
| §3.6.3 | احتساب الاستقطاعات وفق السياسات والأنظمة المعتمدة | `hr.payroll.policy` (absence day = wage ÷ 30, lateness none, cap 50 % per art. 92 with the excess rolled into the next run, unpaid leave share) and `hr.payroll.gosiRates` (effective-dated by group: Saudi before / from 3 Jul 2024 by `gosiJoinDate`, non-Saudi 2 % employer); **GOSI wage = basic + housing + Sales commissions (setting, on) bounded to 1 500 – 45 000 SAR** (owner 2026-11-24, flag `gosi_wage_bounded`); advance instalments from `advanceSchedules` (**an instalment over 10 % of the wage needs the employee's written consent, else the advance is split and the employee is notified of the new schedule** — `request.instalments_rescheduled`); fines from upheld disciplinary actions **capped at 5 days of wage per month, the excess carried as a fine** (art. 70); adjustments consumed once | `hr-h3a.test.ts` (a: 9.75 %, b: 10.75 %, c: non-Saudi, capped; «overtime hour per art. 107 and the GOSI wage…»; «an advance instalment above 10 %…»; «art. 70 — the fines deducted in one month…») | ✅ (Q8 values provisional) |
| §3.6.4 | ربط بيانات الحضور والتأخير والغياب بالمسير | absence line = `status === 'absent'` days only (**a missing check-out is never an absence**, DECISIONS §21), lateness minutes as stored by the provisional rule, `submit_for_review` locks the days (`lockedByPayrollRunId`), `cancel` unlocks | same (2 absences, 1 missing check-out, locked days, correction refused) | ✅ |
| §3.6.5 | تسجيل العمل الإضافي وفق الاعتمادات | `overtimeApprovedMinutes` of the window × **(actual wage ÷ 30 ÷ daily hours + 50 % × basic ÷ 30 ÷ daily hours)** (art. 107, owner 2026-11-24), only when the request's compensation is pay | same (2 h → 6 250 halalas on 500 000 with no allowances); «overtime hour per art. 107…» (4 000 + 2 000, 8 h → 33.33 SAR) | ✅ |
| §3.6.6 | مراجعة مسير الرواتب قبل اعتماده | `submit_for_review` → «قيد مراجعة الموارد البشرية»; the HR manager returns or approves; **the preparer can never approve** (403, FIN §12); approval freezes the run and its payslips | same | ✅ |
| §3.6.7 | رفع مسير الرواتب إلى الإدارة المالية | HR approval sends the run to Finance at once on the same record (`send_to_finance` by the system, event `hr.payroll.sent_to_finance`, notification to Finance); thin queue `/finance/payroll`: staff return, the manager approves, someone else records the payment (date, reference, proof) → `hr.payroll.paid` | same | ✅ (the Finance module takes the stage over later) |
| §3.6.8 | حفظ سجل مسيرات الرواتب السابقة | runs frozen at approval (`frozenAt`), payslip snapshots, stage log; register `/hr/payroll`, export `hr.payroll_register` | same | ✅ |
| §3.6.9 | توفير صلاحيات محددة للاطلاع على بيانات الرواتب | field rules on the file (phase 1) + resources `hr.payroll` (HR; executive read), `hr.payslips` (employee own once visible, HR / Finance all, admin none), `finance.payroll` (Finance roles); HR / Finance views of payslips and runs audited as sensitive; the register's amounts are sensitive export columns | `hr-h3a.test.ts` (b 404 on a's payslip, admin 403 on runs, fm reads audited) | ✅ |

## §3.7 متابعة وتقييم أداء الموظفين

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §3.7 | تحديد الأهداف الوظيفية لكل موظف | `goals` (direct manager / HR create; weight, target, due date), `/hr/performance/goals`, screens `/manager/appraisals`, `/hr/performance`, `/me/performance`; the employee is notified (`goal.assigned`) | `hr-h3a.test.ts` «goals validate the KPI code…» | ✅ |
| §3.7 | ربط الأهداف بمؤشرات أداء القسم | `goals.kpiCode` must exist in the KPI registry (`core/kpi/registry.ts`: Sales' five + HR's four), `GET /hr/performance/kpis` | same (unknown code → 400) | ✅ |
| §3.7 | تسجيل المهام المسندة للموظف | core tasks (EP §10); the appraisal snapshots `tasksCompletion` {assigned, done, late} of the cycle window and the `tasks` criterion is scored from it | `core/tasks/*.test.ts`; `hr-h3a.test.ts` | ✅ |
| §3.7 | متابعة نسبة الإنجاز | `goals.progress[]` (append-only, the employee / manager / HR update it), `goals.percent`, `appraisals.tasksCompletion` | same | ✅ |
| §3.7 | تقييم الأداء نصف سنوي وسنوي | `appraisalCycles` (semi_annual_1 / semi_annual_2 / annual, template snapshot at opening), one `appraisal` per eligible employee pinned to the direct manager, workflow `hr_appraisal` (manager → HR → employee acknowledgement), daily job opens due cycles and reminds managers | same (open → 5 appraisals, job opens the planned cycle) | ✅ (Q11 dates provisional) |
| §3.7 | تسجيل نتائج التقييم وملاحظات المدير المباشر | `POST /appraisals/:id/score` (manager only; goals / tasks criteria pre-filled), `overallScoreBp` + rating label from the template, `managerNotes`, HR `hrNotes`, employee `employeeComment` | same (70 % → «جيد جداً») | ✅ |
| §3.7 | متابعة خطط تحسين الأداء | `improvementPlans` offered when the score is under the template threshold, objectives, append-only reviews, 30-day review reminders, close with outcome | same (offer → create → review → complete) | ✅ |
| §3.7 | تسجيل الدورات التدريبية والشهادات | `trainingParticipants` with `certificateAttachmentId` (§3.8); employee tab «الأداء والتدريب» | `hr-h3a.test.ts` §3.8 test | ✅ |
| §3.7 | تسجيل الإنذارات والإجراءات الإدارية وفق الصلاحيات | `disciplinaryActions` `DIS-YYYY-#####` on the `hr.discipline` ladder (arts. 66–73, provisional), workflow `hr_disciplinary` v2 (issuer ≠ approver, written delivery, **appeal within 30 employee days — Fri–Sat and official holidays skipped by the setting `employeeDeadlinesExcludeWeekend`, default on — decided in writing within 15 calendar days through a task for the approver, escalated to the HR manager when it passes**, auto-uphold after the window without an appeal; **a rejected or undecided appeal opens the 30-day court-objection window (`objection_window`), «اعتراض أمام المحكمة» holds the fine until the ruling (`court_uphold` / `court_cancel`), the window's end finalises it**), **art. 71 windows from `discoveryDate` and the mandatory `investigationEndDate` with the investigation record (text or attachment; oral questioning only for a warning or a fine ≤ 1 day), one penalty per violation (409 unless `separateViolation`), fine ≤ 5 days per violation**; a fine becomes a payroll adjustment only once final; resource `hr.discipline` (employee sees delivered and later states, never withdrawn drafts) | `hr-h3a.test.ts` «disciplinary actions follow the ladder…», «art. 72 (1) — a rejected appeal opens a 30-day court-objection window…», «art. 72 (2) — an appeal undecided after 15 days is escalated…», «art. 71 — every penalty needs the investigation end date and its record…», «deadlines — the employee's skip Friday–Saturday…» | ✅ (ladder ⏸ Q11) |
| §3.7 | تسجيل الترقيات والتغييرات الوظيفية | `POST /hr/employees/:id/promote`, `/transfer`, `/manager`, `/status` → `employeeEvents` | `hr.test.ts` «transfer, promotion and manager change append history and notify the employee» | ✅ |
| §3.7 | إرسال إشعار للموظف عند اعتماد ترقيته أو تغيير وضعه الوظيفي | `employee.promotion` on promote and on every status change (employee + direct manager, with the old and new status and the reason, H1); `employee.manager_or_department_changed` on transfer / manager change | `hr.test.ts` (promotion, transfer); `hr-h1.test.ts` «§3.7 … a status change notifies the employee and the direct manager» | ✅ |

## §3.8 إدارة التدريب والتطوير

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §3.8 | سجل إلكتروني لتطوير الموظفين ومتابعة احتياجاتهم التدريبية | `/hr/training` (courses, needs, plan), `/hr/training/:id`, `/me/training`, employee tab | `hr-h3a.test.ts` «department managers raise needs, HR plans and runs courses…» | ✅ |
| §3.8.1 | إعداد خطة تدريب سنوية | `trainingPlans` per year (items by quarter with estimated cost and linked needs), draft → submitted → approved by `hr.training.planApproverRole` (Q12: HR manager; never the submitter) → closed | same | ✅ |
| §3.8.2 | تحديد الاحتياجات التدريبية لكل قسم | `trainingNeeds` raised by department managers (`hr.training.needsSubmitters`) or HR; HR accepts / plans / rejects; a plan item or course marks them planned / done | same | ✅ |
| §3.8.3 | ربط التدريب بنتائج تقييم الأداء | `trainingNeeds.source = appraisal` + `appraisalId` | seed (`seedH3a.ts` need 2) | ✅ |
| §3.8.4 | تسجيل اسم الدورة والجهة المقدمة | `trainings` `TRN-YYYY-#####` with `providerName` or `providerPartyId`, kind داخلي / خارجي / عن بُعد | same | ✅ |
| §3.8.5 | تحديد تاريخ بداية ونهاية الدورة | `trainings.startAt / endAt`; a calendar event of type `training` is created with the course and gains each nominated participant; the daily job reminds participants the day before | same (event exists, participants added) | ✅ |
| §3.8.6 | تسجيل حالة المشاركة والإكمال | `trainingParticipants.status` مرشَّح / مسجَّل / حضر / أكمل / لم يُكمل / انسحب with history; nomination creates a task in «مهامي» and a notification; completion closes the task | same | ✅ |
| §3.8.7 | رفع الشهادات التدريبية | the employee uploads their own certificate (`PATCH /participants/:id` with the attachment, owned by the employee file); HR records the result | same | ✅ |
| §3.8.8 | استخراج تقارير التدريب لكل موظف وقسم | export resources `hr.trainings` and `hr.training_participants` (department managers export their department) | same | ✅ |

## §3.9 إدارة العقود والوثائق والتنبيهات

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §3.9 | حفظ عقود العمل | `contracts` (`GET/POST /hr/employees/:id/contracts`, addenda, status), file claimed as sensitive document | `hr.test.ts` «contracts: renewal supersedes the previous one…» | ✅ |
| §3.9 (H3b) | قواعد العقد من نظام العمل | `createContract` (one helper for the route and the hire): non-Saudi fixed-term with the permit period (art. 37, T6), probation ≤ 180 with the excluded days (Eids, National Day, Founding Day, sick leave — `holidays.kind`, art. 53, T7), no second probation within six months unless a different profession (art. 54, T8), renewal chain with `originalStartDate` (art. 56), the art. 55 paths by the daily job `hr.contracts.fixedterm` + `POST …/contracts/:cid/continue` (T9), `wagePeriod`, `nonCompete` ≤ 24 months (art. 83), `awardExcludesVariableWage` + clause (art. 86) | `hr-h3b.test.ts` «T7…», «T6…», «T8…», «T9…» | ✅ H3b |
| §3.9 | حفظ الهويات الوطنية والإقامات | `identity.*` on the file + document type `identity` | `golive-access.test.ts` E2 | ✅ |
| §3.9 | حفظ المؤهلات العلمية | document type `qualification` | — (no dedicated test) | ✅ |
| §3.9 | حفظ الشهادات المهنية | document type `professional_certificate` | — (no dedicated test) | ✅ |
| §3.9 | حفظ الأوصاف الوظيفية | document type `job_description` + `positions.descriptionAr` | — (no dedicated test) | ✅ |
| §3.9 | تسجيل تواريخ إصدار وانتهاء الوثائق | `documents.issueDate / expiryDate`; `identity.expiryDate`; `contracts.startDate / endDate` | `golive-g.test.ts` G5 | ✅ |
| §3.9 | متابعة حالة العقود | `CONTRACT_STATUSES` ساري / منتهي / قيد التجديد / منتهٍ بإنهاء الخدمة; job flips expired contracts the day after the end (Riyadh) | `golive-g.test.ts` «G3: a contract expires the day after its end date…» | ✅ |
| §3.9 | إرسال تنبيهات قبل انتهاء العقود والوثائق | jobs `hr.contracts.alerts` (90/30/7 to HR + employee), `hr.identity.alerts`, core document alerts; probation alerts 30/7 | `hr.test.ts` contracts test; `golive-g.test.ts` G5 | ✅ |
| §3.9 | توفير سجل تاريخي للوثائق والتجديدات | contract `version / previousId` chain (renewal marks the old one منتهي «renewed»); document versions (`?includeOld`) | `hr.test.ts` contracts test; `golive-g.test.ts` G3 | ✅ |
| §3.9 | إمكانية استخراج تقارير بالوثائق التي قاربت على الانتهاء | screen `/hr/expiring?kind=…&within=N` (`GET /hr/dashboard/expiring`) and the Excel resource `hr.documents_expiring` (kind / within / department / employees filters) — both read `modules/hr/expiring.ts` (H1) | `golive-h.test.ts` «H5…»; `hr-h1.test.ts` «§4 step 2 … expiring-documents export» | ✅ |

## §3.10 إنهاء الخدمة

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §3.10.1 | تسجيل طلب إنهاء الخدمة | `offboardings` `EOS-YYYY-#####`, workflow `hr_offboarding` (`/hr/offboarding`); HR files the ending; the employee's **resignation** comes through «رفع طلب» → `/me/offboarding` with the art. 79 bis clock (E25) | `hr-h3b.test.ts` «E1/E2/E3/E4…», «E25 (art. 79 bis)…» | ✅ H3b |
| §3.10.2 | تحديد سبب وتاريخ إنهاء الخدمة | the **closed** reasons list of docs/HR_H3B_LEGAL.md E1 (art. 74 as amended + arts. 79, 80, 81, 53, 77, 87), each with its article; reason-specific fields: art. 80 case from the nine + hearing record, art. 81 case, art. 87 event date, medical certificate, written agreement; notice (E2) and the legal gates (E6, E8, E10, E14, E26) at creation and again at approval | `hr-h3b.test.ts` «E1…», «E6 (art. 80)…», «E7/E9/E10/E14…», «E8 (art. 82)…», «E26 (art. 155)…» | ✅ H3b |
| §3.10.3 | مراجعة واعتماد الإجراء | HR manager `approve` (requester never) → status مستقيل / منتهي الخدمة with the last working day (existing `changeStatus`), the settlement deadline (E15), the custody checklist, the IT task; `reject` / `cancel` (reverts status) | `hr-h3b.test.ts` «E1/E2/E3/E4…» | ✅ H3b |
| §3.10.4 | إعداد المخالصة النهائية | `computeSettlement`: award on the last actual wage (art. 2, E11) with the art. 85 fractions (E12) and the art. 86 clause (E13), unused leave (art. 111, E16), overtime leave, the last month's days / absence / overtime from H2 (E18), notice compensation (art. 76, E3), art. 77 (E5), return ticket (art. 40, E20), outstanding advances / unreturned custody / fines (art. 88, E17); editable lines with a reason (audited); HR manager approves (never the computer) → **a separate payslip to Finance** (`/finance/settlements`, DECISIONS §22 Q2); Finance records the payment; due-date alerts (E15) | `hr-h3b.test.ts` «E11–E13, E15–E18, E20…», «E12 … E13 … E5…» | ✅ H3b |
| §3.10.5 | استرداد العهد المسلمة للموظف | checklist seeded from the open custody at approval; each item returned (condition) or «لم تُرجَع» with an approved charge → settlement deduction; the step closes when nothing is open | `hr-h3b.test.ts` «E19, E21–E24…» | ✅ H3b |
| §3.10.6 | إغلاق الصلاحيات والحسابات المرتبطة بالموظف | the thin **IT stage**: a core task in the IT department queue (`source: offboarding`) + `hr.offboarding.it_requested`; IT members (`it_staff`, implied by the department) and the system admin confirm on `/it/offboarding` → `hr.offboarding.it_confirmed`; the existing deactivation job still disables the account after the last day | `hr-h3b.test.ts` «E19, E21–E24…» (HR officer / department manager → 403) · `hr.test.ts`, `golive-g.test.ts` (job) | ✅ H3b |
| §3.10.7 | إجراء مقابلة الخروج وتوثيق نتائجها | `exitInterview` from the versioned template `hr.exitInterview.template` (Q13); unknown keys refused; «امتنع» allowed | `hr-h3b.test.ts` «E19, E21–E24…» | ✅ H3b |
| §3.10.8 | إصدار شهادة الخبرة عند الطلب | request type `experience_certificate` (exists) + `POST /hr/offboarding/:id/certificate` after approval (art. 64, E19): numbered CRT-, stored, audited, once | `requests.test.ts`; `hr-h3b.test.ts` «E19, E21–E24…» | ✅ H3b |
| §3.10.9 | تحديث حالة الموظف إلى منتهي الخدمة | `complete` (HR or the daily job) once the four steps are done and the last day passed → `terminated` («منتهي الخدمة»), the contract «منتهٍ بإنهاء الخدمة» | `hr-h3b.test.ts` «E19, E21–E24…» | ✅ H3b |
| §3.10.10 | الاحتفاظ بملف الموظف وسجله الوظيفي وفق سياسات حفظ البيانات | `retention.keepUntil` = last day + `hr.eos.retentionYears` (10, Q14); the file stays readable; nothing deleted by code (E23); no waiver field anywhere (art. 8, E24) | `hr-h3b.test.ts` «E19, E21–E24…» | ✅ H3b |

## §4 التقارير والتصدير (Reports & Export)

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §4 | تحديد الحقول التي يرغب بإظهارها في ملف Excel ثم عرض البيانات وفق الاختيارات | `GET /export/resources`, `POST /export` {resource, fields, filters, format preview/xlsx} (`core/export`), page `/hr/export` | `core/export/export.test.ts` «previews chosen fields only, produces xlsx, refuses unknown fields and audits» | ✅ |
| §4 مثال | الاسم، الجنسية، نوع الدوام، وجود تأمين طبي، حالة الموظف | fields `fullNameAr` «الاسم», `nationality` «الجنسية», `employmentType` «نوع الدوام», `medicalInsurance` «وجود تأمين طبي» (label fixed in H1), `status` «حالة الموظف» on resource `employees` (`modules/hr/index.ts`) | `dashboard.test.ts` «…export is permission-filtered and audited as sensitive» | ✅ (label «وجود تأمين طبي» — see audit) |
| §4.1 | اختيار القسم أو الفرع المطلوب | filters `departmentId`, `branchId` | same | ✅ |
| §4.2 | تحديد الموظفين المستهدفين | employee picker on `/hr/export` (search by name / number, chips) → `filters.employeeIds`, intersected with the viewer's scope on `employees`, `hr.documents_expiring` and `hr.requests` (H1) | `hr-h1.test.ts` «§4 step 2 «تحديد الموظفين المستهدفين»…» | ✅ |
| §4.3 | اختيار الحقول المطلوب تصديرها | field picker (allow-list per resource) | `core/export/export.test.ts` | ✅ |
| §4.4 | تطبيق الفلاتر على البيانات | `status`, `nationality`, `departmentId`, `branchId` | `dashboard.test.ts` | ✅ |
| §4.5 | عرض معاينة للبيانات قبل التصدير | `format: 'preview'` (50 rows), columns typed for dates / money | `golive-h.test.ts` «H7: the export preview names the kind of each column…» | ✅ |
| §4.6 | تصدير النتائج إلى Excel | `toXlsx` (RTL sheet) | `core/export/export.test.ts` | ✅ |
| §4.7 | الالتزام بصلاحيات المستخدم عند استخراج البيانات | `exports:create` + resource `export` action + field rules; sensitive export audited with the field list | `dashboard.test.ts`; `core/export/export.test.ts` | ✅ |
| §4 نطاق | بيانات الموظفين | resource `employees` | `dashboard.test.ts` | ✅ |
| §4 نطاق | الحضور والغياب | `hr.attendance_log`, `hr.lateness_log`, `hr.absence_log`, `hr.hours_overtime`, `hr.corrections`, `hr.attendance_monthly_employee`, `hr.attendance_totals` (H2) | `hr-h4.test.ts` «the seven steps on every HR resource» | ✅ |
| §4 نطاق | الإجازات | `hr.leave_balances`, `hr.leave_taken` (H2) | `hr-h4.test.ts` «the seven steps on every HR resource» | ✅ |
| §4 نطاق | الطلبات | export resource `hr.requests` (number, type, employee, department, dates, state, pending party, decision, reason, notes; filters type / state / department / period / employees; permission `hr.requests:export`) (H1) | `hr-h1.test.ts` «§4 step 2 … §4 «الطلبات» export» | ✅ |
| §4 نطاق | الرواتب | `hr.payroll_register` (sensitive columns, H3a) | `hr-h4.test.ts` «the seven steps on every HR resource» | ✅ |
| §4 نطاق | التقييمات | `hr.appraisals`, `hr.goals`, `hr.discipline` (H3a) | `hr-h4.test.ts` «the seven steps on every HR resource» | ✅ |
| §4 نطاق | التدريب | `hr.trainings`, `hr.training_participants` (H3a) | `hr-h4.test.ts` «the seven steps on every HR resource» | ✅ |
| §4 نطاق | العقود والوثائق | contract type / end on `employees`; `hr.documents_expiring` (contracts, identities, documents) (H1) | `hr-h1.test.ts` «§4 step 2…» | ✅ |
| §4 نطاق | (beyond the list) التوظيف وإنهاء الخدمة، تقارير الموظفين | `hr.requisitions`, `hr.applicants`, `hr.offers`, `hr.offboardings` (H3b), `employee_reports` | same | ✅ |
| §4 الخطوات السبع | على كل مورد تصدير للموارد البشرية (23 مورداً) | one table in the test names every HR resource; a new resource fails the test until it is added and passes: department and branch narrow per-employee resources, `employeeIds` narrows them, only chosen fields come back, an unknown field is refused, preview ≤ 50 rows with the total, xlsx, and for five other roles: resource outside their list → 403, hidden field → 400, department scope never widened. **H4 fixes:** `hr.offers` ignored `departmentId`; `hr.offboardings` ignored `employeeIds` and `branchId` | `hr-h4.test.ts` «the seven steps on every HR resource» | ✅ H4 |

## §5 لوحة التحكم الرئيسية للموارد البشرية

| § | Bullet | Implementation (`GET /hr/dashboard/hr`, page `/hr/dashboard`) | Test (`modules/hr/dashboard.test.ts` «HR dashboard aggregates headcount, expiries, request queues, probation and recent changes…») | Status |
|---|---|---|---|---|
| §5 أولاً | إجمالي عدد الموظفين | `headcount.total` → `/hr/employees` | ✓ | ✅ |
| §5 أولاً | عدد الموظفين على رأس العمل | `headcount.byStatus` (active) → `/hr/employees?status=active` | ✓ | ✅ |
| §5 أولاً | عدد الموظفين في إجازة | `attendance.onLeaveToday` = approved leave covering today (card «عدد الموظفين في إجازة اليوم»); `byStatus` (on_leave) kept for the status bar | `hr-h2.test.ts` (`onLeaveToday`) | ✅ |
| §5 أولاً | عدد الموظفين حسب الإدارات والأقسام | `byDepartment` with drill-down `/hr/employees?departmentId=` | ✓ | ✅ |
| §5 أولاً | عدد الموظفين حسب الفروع | `byBranch` with `branchId` → `/hr/employees?onStaff=1&branchId=`; files with no branch → `noBranch=1` (H4) | `hr-h4.test.ts` «every card opens the records it counts» | ✅ |
| §5 أولاً | توزيع الموظفين حسب الجنسية ونوع التوظيف | `headcount.byNationality` → `/hr/employees?nationality=`, `headcount.byEmploymentType` → `/hr/employees?employmentType=` (card «بحسب نوع التوظيف», H1); contract type kept as its own card | `hr-h1.test.ts` «§5 رابعاً: the dashboard counts…» (byEmploymentType) | ✅ |
| §5 ثانياً | عدد حالات الغياب | `attendance.absent` over the dashboard period → `/hr/attendance?from&to&status=absent` | `hr-h2.test.ts` «…the dashboard counts the period» | ✅ |
| §5 ثانياً | عدد حالات التأخير | `attendance.late` → `?status=late` | same | ✅ |
| §5 ثانياً | إجمالي ساعات العمل | `attendance.workedMinutes` (+ approved overtime) → `/hr/attendance?from&to` | same (960 min) | ✅ |
| §5 ثانياً | حالات عدم تسجيل الحضور أو الانصراف | `attendance.missingPunches` (final days with a missing in / out) → `?exceptionsOnly=1` | same | ✅ |
| §5 ثالثاً | العقود التي قاربت على الانتهاء | `expiring.contracts` 30/60/90 → `/hr/expiring?kind=contracts` | ✓; `golive-h.test.ts` H5 | ✅ |
| §5 ثالثاً | الوثائق والإقامات التي قاربت على الانتهاء | `expiring.identities`, `expiring.documents` → `/hr/expiring?kind=…` | ✓; `golive-g.test.ts` G5 | ✅ |
| §5 ثالثاً | المستندات التي تحتاج إلى تحديث | `expiring.needsUpdate` = documents and identities already past their expiry (latest version), card «مستندات تحتاج إلى تحديث» → `/hr/expiring?kind=documents&within=30` (expired rows show a negative «المتبقي») (H1) | `hr-h1.test.ts` «§5 رابعاً…» (`needsUpdate`) | ✅ |
| §5 رابعاً | الطلبات الجديدة | `requestsByState.new` = submitted in the period (`?from&to`, default this month) → `/hr/requests?view=all&from&to` (H1) | `hr-h1.test.ts` «§5 رابعاً: the dashboard counts new / pending / approved / rejected / needs-completion…» | ✅ |
| §5 رابعاً | الطلبات المعلقة | `requestsByState.pending` = open and awaiting a decision now (`PENDING_STATES`) → `/hr/requests?view=all&pending=1` | same | ✅ |
| §5 رابعاً | الطلبات المعتمدة | `requestsByState.approved` = decided approved in the period (`decision.at`, survives archiving) → `/hr/requests?view=all&outcome=approved&from&to` | same | ✅ |
| §5 رابعاً | الطلبات المرفوضة | `requestsByState.rejected` → `?outcome=rejected` | same | ✅ |
| §5 رابعاً | الطلبات التي تحتاج إلى استكمال | `requestsByState.needsCompletion` = in «يحتاج استكمال» now → `?state=needs_completion` | same | ✅ |
| §5 خامساً | نسبة اكتمال تقييمات الموظفين | `performance.appraisalCompletionBp` of the open cycles (approved + acknowledged ÷ total) → `/hr/performance` | `hr-h3a.test.ts` (dashboard 2 of 10 = 20 %) | ✅ |
| §5 خامساً | عدد الموظفين الذين لديهم أهداف وظيفية | `performance.employeesWithGoals` (active or achieved goals) | same | ✅ |
| §5 خامساً | الدورات التدريبية المنفذة | `performance.trainingsCompleted` in the dashboard period → `/hr/training` | same | ✅ |
| §5 خامساً | الترقيات والتغييرات الوظيفية | `performance.promotions` (last 30 days, no longer capped at the latest 20 events) → `/hr/changes?type=promotion`; the card «نقل وترقيات» lists the latest 20 with «عرض الكل» → `/hr/changes` (`GET /hr/dashboard/changes`, H4) | `hr-h4.test.ts` «every card opens the records it counts» | ✅ |
| §5 | الانتقال من المؤشر الإجمالي إلى التفاصيل، مثل عرض الموظفين المتأخرين أو الطلبات المعلقة أو العقود المنتهية | **H4:** one definition per card in `packages/shared/src/schemas/hrDashboard.ts` (`hrDashboardDrills`: web route + API list + query); the page builds every link from it and each list screen forwards the same query to the API, so a card and its list cannot drift. Lists gained the filters the cards needed (`onStaff`, `noBranch`, `contractType`, `withGoals`, `activeOn`, `decidedFrom/To`, `pendingWith`, `minAgeDays/maxAgeDays`, `missingPunch`, `openCycles`/`done`, `endFrom/To`, `kind=expired`). Fixed on the way: `/hr/requests?view=all` opened the HR queue only; «في إجازة اليوم» opened employees by status; «تحتاج إلى تحديث» opened documents expiring in 30 days; performance cards opened unfiltered screens; contract-type, pending-party and age figures had no link; «آخر 90 يوماً» attendance links exceeded the 62-day list window (now 92) | `hr-h4.test.ts` «every card opens the records it counts» — 40+ figures × three periods on the sample data, each asserted non-zero at least once | ✅ H4 |

## §6 الصلاحيات وإدارة المستخدمين (Access Control)

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §6 | صلاحيات مختلفة حسب الدور الوظيفي | RBAC resource × action × scope + field rules (`packages/shared/permissions.ts`, `core/rbac`), system roles in `core/rbac/defaults.ts` | `core/rbac/rbac.test.ts` «enforces on the server: forbidden action returns 403…» | ✅ |
| §6.1 | الموظف: الاطلاع على ملفه الشخصي وتقديم الطلبات ومتابعتها | role `employee`: `hr.employees:view` own, `hr.requests:view/create` own | `hr.test.ts` first test; `requests.test.ts` | ✅ |
| §6.2 | المدير المباشر: الاطلاع على بيانات موظفيه ومراجعة الطلبات وتقييم الأداء | derived `TEAM_LEAD_GRANTS` (team scope: employees view, requests view, tasks, reports) from `directManagerId`; inbox decisions; appraisal of the team via `/manager/appraisals` (H3a) | `requests.test.ts` «…scope hides others' requests»; `golive-access.test.ts` E1 (lead sees no sensitive field) | ✅ |
| §6.3 | مسؤول الموارد البشرية: إدارة ملفات الموظفين والطلبات والحضور والعقود والتقارير | role `hr_officer` grants (`hr.employees / hr.contracts / hr.custody / hr.requests:approve / hr.reports / exports`); attendance, shifts and leave resources (H2) | `core/auth/users.test.ts` «HR officer creates a user…»; `requests.test.ts` | ✅ |
| §6.4 | مدير الموارد البشرية: مراجعة واعتماد الإجراءات وفق الصلاحيات | role `hr_manager` (all HR actions + `workflows:edit`) | `requests.test.ts` «A6: nobody decides their own request, even with an HR or Finance role» | ✅ |
| §6.5 | الإدارة التنفيذية: الاطلاع على المؤشرات والتقارير المعتمدة | role `executive`: `hr.employees:view all` (dashboard), `hr.reports:view`, `hr.requests:view/approve`, no sensitive fields | `golive-access.test.ts` E1, E3 | ✅ |
| §6.6 | مدير النظام: إدارة إعدادات النظام والمستخدمين والصلاحيات التقنية | role `system_admin`: users, roles (grantable matrix), settings, workflows, audit, outbox; **no `hr.employees:export`, no financial approval** | `core/rbac/rbac.test.ts` «the system admin has no financial approval right»; `dashboard.test.ts` | ✅ |
| §6 | صلاحيات الاطلاع والتعديل والاعتماد والتصدير قابلة للتخصيص حسب الهيكل التنظيمي | `/admin/roles` edits grants; department-scoped roles; team scope from the org chart; admin-edited roles survive restarts (DECISIONS §20 change 1) | `core/rbac/rbac-sales.test.ts` «1: a default grant the admin removed from a system role stays removed…» | ✅ |

## §7 المتطلبات التقنية والتكامل المستقبلي

| § | Bullet | Implementation | Test | Status |
|---|---|---|---|---|
| §7.1 | التكامل مع بقية وحدات ERP | outbox events `hr.employee.*`, `hr.request.*`, `hr.payroll.sent_to_finance` / `paid`, `hr.offboarding.it_requested` / `it_confirmed` / `settlement_to_finance`; thin Finance and IT stages on the HR record; goals read the shared KPI registry; tasks, calendar and notifications from the core stores | `hr-h4.test.ts` «integration with the other modules» (advance → payroll → Finance; end of service → IT; goals ↔ KPIs; tasks, calendar, notifications); `core/outbox/outbox.test.ts` | ✅ H4 |
| §7.2 | واجهات برمجية (APIs) تسمح بربط النظام بتطبيق للهواتف الذكية مستقبلاً | REST `/api/v1/hr/*` with cookie session; generated API document `/api/v1/docs` (`core/openapi`) lists every mounted route and its permission | `hr-h4.test.ts` «API document: every HR route with its permission» — 196 routes, each with `x-permission` or its self-service rule (`modules/hr/apiAccess.ts`) | ✅ H4 |
| §7.3 | دعم تعدد الفروع ومواقع التشغيل | `branches`, `sites` (per branch), employee `branchId / siteId`, dashboard by branch | `core/org/org.test.ts` (units, branches, sites, positions CRUD and roles — H4) | ✅ |
| §7.4 | دعم الموظفين العاملين في المواقع الميدانية | status «عمل ميداني» counts as on duty (`ON_DUTY_STATUSES`); field shift with several sites and GPS punching (H2) | `core/tasks/distribution.test.ts`; `hr-h2.test.ts` | ✅ |
| §7.5 | حفظ الطلبات والمعاملات كمسودات واستكمالها لاحقاً | `core/drafts` (`PUT /drafts` per `formKey`); HR request form wired (H1); recruitment requisition saved as a draft (H3b) | `hr-h1.test.ts` «§7.5 drafts…» | ✅ |
| §7.6 | سجل تدقيق (Audit Log) لجميع العمليات والتعديلات | `core/audit` on every write, sensitive views / exports flagged; `/admin/audit` | `core/org/org.test.ts` (before/after); `dashboard.test.ts` (sensitive export audited) | ✅ |
| §7.7 | نظام إشعارات داخلي للموظفين والمديرين | `core/notifications` + center `/notifications`; HR types `contract.expiring`, `probation.ending`, `employee.birthday`, `secondment.report_reminder`, `employee.manager_or_department_changed`, `employee.promotion`, `employee.data_updated`, `document.expiring`, `request.decided`, `attendance.missed_punch` (H2) | `core/notifications/notifications.test.ts`; `apps/web/src/test/source-hygiene.test.ts` «every notification type has a badge label» | ✅ |
| §7.8 | حماية البيانات الشخصية والوظيفية وتقييد الوصول إليها | AES-256-GCM identity / IBAN, HKDF per-purpose keys, default-deny sensitive fields, scrypt passwords, TOTP for HR / Finance / admin | `core/auth/hardening.test.ts`, `security.test.ts`; `golive-access.test.ts` E1 | ✅ |
| §7.9 | توفير نسخ احتياطية للبيانات | configuration, not code: `docs/DEPLOY.md` «Backups» (Atlas cloud backup checklist) | — | ✅ (documented; ⏸ DECISIONS §1 infrastructure) |
| §7.10 | واجهات سهلة الاستخدام ومتوافقة مع الأجهزة المختلفة | Tailwind RTL; attendance / payslips phone-first; wide tables scroll inside their card | `source-hygiene.test.ts` (copy, keys). **375 px pass (H4, 2026-11-29):** headless Chrome at 375 × 812 on the sample data — `/me/attendance`, `/me/requests`, `/me/payslips`, `/tasks`, `/`, `/me/performance`, `/me/training` as an employee and `/hr`, `/hr/dashboard`, the nine drill-down lists, `/hr/export`, `/hr/recruitment` as the HR manager: no horizontal page scroll, no element outside the viewport except inside scrolling tables, no failed API call (manual run, not in CI) | ✅ H4 |
| §7.11 | دعم التوسع وإضافة وظائف جديدة دون إعادة بناء النظام | module registration (`registerHrModule`), settings registry, workflow definitions editable | `core/settings/settings.test.ts`; `core/workflow/workflow.test.ts` | ✅ |
| §7.12 | دراسة إمكانية التكامل مع المنصات الحكومية (قوى، التأمينات الاجتماعية) | `docs/HR_GOV_INTEGRATIONS.md` — Qiwa, GOSI, Mudad, appendix Muqeem and health insurance; sources with the date read; adapter seam; no code | — (document) | ✅ H4 (real accounts ⏸ Q15) |

## §8 متطلبات أساسية قبل بدء التنفيذ (ترتيب المراحل)

| § | Bullet | Implementation | Status |
|---|---|---|---|
| §8 الأولى | بناء الهيكل التنظيمي؛ تعريف الإدارات والأقسام والفروع؛ إعداد بيانات الموظفين؛ إنشاء ملفات الموظفين الإلكترونية؛ تحديد المستخدمين والصلاحيات | phase 1 (`docs/PHASE1.md`) + H1 audit | ✅ → H1 |
| §8 الثانية | إعداد جداول وفترات العمل؛ بناء نظام الحضور والانصراف؛ تفعيل الموقع الجغرافي؛ بناء طلبات الموظفين ومسارات الاعتماد؛ تفعيل الإشعارات | H2: schedules, GPS attendance with geofence, the request types and routes, notifications | ✅ |
| §8 الثالثة | إدارة العقود والوثائق؛ إدارة الرواتب والمزايا؛ متابعة الأداء والتقييم؛ إدارة التدريب والتطوير؛ إنهاء الخدمة | contracts (phase 1 + H3b legal rules), payroll / performance / training (H3a), end of service (H3b) | ✅ |
| §8 الرابعة | بناء لوحة تحكم الموارد البشرية؛ تفعيل التقارير والتصدير المرن؛ تجهيز واجهات الربط البرمجية (APIs)؛ اختبار التكامل مع بقية وحدات ERP؛ تهيئة النظام للتطبيق المستقبلي | H4: every dashboard card drills down, the seven export steps on every resource, every HR route in the API document, integration tests with Finance / IT / KPIs / tasks / calendar / notifications, 375 px pass, government study | ✅ |

## §9 مخرجات التنفيذ المطلوبة (acceptance walk — completed in H4, 2026-11-29)

| # | Output | Screen | API | Test | Status |
|---|---|---|---|---|---|
| 1 | واجهة رئيسية لقسم الموارد البشرية | `/hr` landing (`HrHomePage`): queues (requests awaiting HR, needs completion, pending profile changes, secondments without report), alerts (expiring within 30 days, probation, headcount), shortcuts; later queues arrive with H2–H3 | `/hr/dashboard/hr`, `/hr/requests?view=queue`, `/hr/profile-changes` | `hr-h1.test.ts` (dashboard counts), web hygiene tests (routes, keys) | ✅ |
| 2 | واجهة الهيكل التنظيمي | `/admin/departments|units| `core/org/org.test.ts` (4 tests, H4 adds units / branches / sites / positions); `hr-h1.test.ts` «§9.2 org chart…» | ✅ | `/org/*`, `GET /hr/org-chart` | `core/org/org.test.ts`; `hr-h1.test.ts` «§9.2 org chart…» | ✅ |
| 3 | واجهة ملف الموظف الإلكتروني | `/hr/employees/:id` (8 tabs: + الحضور, الإجازات in H2), `/me/profile` | `/hr/employees/*`, `/hr/me`, `/hr/attendance/days`, `/hr/leave/*` | `hr.test.ts`, `portal.test.ts`, `hr-h2.test.ts` | ✅ |
| 4 | واجهة التوظيف وإجراءات مباشرة الموظف | `/hr/recruitment`, `/hr/recruitment/requisitions/:id` (requisition, applicants, interviews), `/hr/recruitment/offers/:id` (offer → hire → government references) | `/hr/recruitment/*` | `hr-h3b.test.ts` §3.2 (4 tests) | ✅ |
| 5 | واجهة الحضور والانصراف | `/me/attendance` (phone-first), `/manager/attendance`, `/hr/attendance`, `/hr/shifts`, `/hr/leave` | `/hr/attendance/*`, `/hr/shifts/*`, `/hr/leave/*` | `hr-h2.test.ts` (10 tests); web hygiene and label-parity tests | ✅ |
| 6 | واجهة طلبات الموظفين والخدمات الذاتية | `/me/requests`, `/manager/requests`, `/hr/requests`, detail page; eleven types since H2 | `/hr/requests/*` | `requests.test.ts`; `hr-h1.test.ts` (drafts, archive); `hr-h2.test.ts` | ✅ |
| 7 | واجهة العقود والوثائق | employee tabs العقود / الوثائق, `/hr/expiring` | `/hr/employees/:id/contracts*`, `/documents` | `hr.test.ts`, `golive-h.test.ts` H5; `hr-h1.test.ts` (`hr.documents_expiring`) | ✅ |
| 8 | واجهة الرواتب والمزايا | `/hr/payroll`, `/hr/payroll/:id`, `/finance/payroll` (thin stage), `/me/payslips` (phone-first), employee tab «الرواتب» | `/hr/payroll/*`, `/hr/payslips/*`, `/finance/payroll/*` | `hr-h3a.test.ts` | ✅ |
| 9 | واجهة تقييم الأداء والتدريب | `/hr/performance` (cycles, appraisals, goals, plans, template), `/hr/performance/appraisals/:id`, `/hr/performance/plans/:id`, `/manager/appraisals`, `/me/performance`, `/hr/discipline`, `/hr/training`, `/hr/training/:id`, `/me/training`, employee tabs | `/hr/performance/*`, `/hr/discipline/*`, `/hr/training/*` | `hr-h3a.test.ts` | ✅ |
| 10 | واجهة إنهاء الخدمة | `/hr/offboarding`, `/hr/offboarding/:id` (eight steps), `/me/offboarding` (resignation), `/it/offboarding`, `/finance/settlements` | `/hr/offboarding/*`, `/me/offboarding/*`, `/it/offboarding/*`, `/finance/settlements/*` | `hr-h3b.test.ts` §3.10; `hr-h4.test.ts` «end of service → IT» | ✅ |
| 11 | لوحة تحكم الموارد البشرية | `/hr/dashboard` — the five §5 groups, every tile and bar a link; `/hr/changes`, `/hr/expiring` | `/hr/dashboard/hr`, `/hr/dashboard/expiring`, `/hr/dashboard/changes` | `hr-h4.test.ts` «every card opens the records it counts»; `dashboard.test.ts`, `hr-h1.test.ts`, `hr-h2.test.ts`, `hr-h3a.test.ts` | ✅ |
| 12 | نظام التقارير والتصدير إلى Excel | `/hr/export` | `/export/resources`, `/export` | `hr-h4.test.ts` «the seven steps on every HR resource»; `core/export/export.test.ts` | ✅ |
| 13 | نظام الصلاحيات والإشعارات | `/admin/roles`, `/notifications` | `/roles`, `/notifications` | `core/rbac/rbac.test.ts`, `core/notifications/notifications.test.ts` | ✅ |
| 14 | توثيق واجهات الربط البرمجية وإمكانية التوسع مستقبلاً | `/api/v1/docs` | generated | `hr-h4.test.ts` «API document: every HR route with its permission»; `docs/HR_GOV_INTEGRATIONS.md` | ✅ |

## H3b — docs/HR_H3B_LEGAL.md rules → tests (built 2026-11-25, branch `hr-h3b`)

Every rule of the approved legal list has a test in `apps/api/src/modules/hr/hr-h3b.test.ts` (28 tests) — pure functions in «H3b legal rules — pure functions», the rest through the API with each role's allowed and forbidden actions.

| Rule | Where | Test |
|---|---|---|
| T1 art. 3 | professional rejection reasons only; interview scores on the policy criteria | «T1: applicants by hand and by CSV…» |
| T2 arts. 162–163 | offer refused under 15, flagged under 18 | «T2/T4/T5/T6/T7/T9/T10/T13/T14…», pure `ageOn` |
| T3 arts. 26, 28 | `hr.saudization` from Qiwa (blank by default), warning on submission / offer / dashboard, never a block | «T1/T3/T12 + Q10…», «E1 retirement…» (legal-settings card) |
| T4 arts. 33, 38 | `workPermit` on the offer → the file; flag when missing | «T2/T4/T5…» |
| T5 arts. 50–52 | hire needs identity + e-mail + gender; everything else from the offer | «T2/T4/T5…» |
| T6 art. 37 | open-ended refused for a non-Saudi; permit period as the default term | «T2/T4/T5…», «T6: a non-Saudi…» |
| T7 art. 53 (1446H) | ≤ 180; end skips the four typed holidays + sick days; both parties may terminate (no one-sided field) | «T7: the probation end…», pure `probationEndDay` |
| T8 art. 54 | re-probation refused within six months unless `differentProfession` | «T8 (art. 54)…» |
| T9 art. 55 | renewal clause → renew / convert after 3 renewals or 4 years; no clause → HR confirms the continuation (Saudi → indefinite, non-Saudi → permit period) | «T9 (art. 55)…», pure `fixedTermExpiryOutcome` |
| T10 art. 57 | `specific_work` needs the work description | «T2/T4/T5…» |
| T12 art. 40 | `recruitmentCosts` on the requisition | «T1/T3/T12…» |
| T13 | gov registration by hand; `hr.gov` deadlines blank → no alert, filled → one alert | «T2/T4/T5…», «T13 deadlines…» |
| T14 | medical insurance policy at hire | «T2/T4/T5…» |
| E1 art. 74 / 79 | closed reasons list; retirement from `hr.retirement.rules` (blank → warning, no number in code); 90-day alert | «E1/E2/E3/E4…», «E1 retirement…», pure `retirementAgeFor` |
| E2 art. 75 | 60 / 30 monthly, 30 non-monthly | «E1/E2/E3/E4…», pure `noticeRequiredDays` |
| E3 art. 76 | shortfall line (earning or deduction by party) | «E1/E2/E3/E4…» |
| E4 (O1) | warning only, setting on by default | «E1/E2/E3/E4…» |
| E5 art. 77 | remaining term or 15 days per year, min two months | «E12 … E13 … E5…», pure `art77CompensationHalalas` |
| E6 art. 80 | nine cases from a list, hearing mandatory, absence case from H2 + the H3a written warning within the contract year, zero award | «E6 (art. 80)…», pure `contractYearWindow` |
| E7 art. 81 | case required, full award | «E7/E9/E10/E14…» |
| E8 art. 82 | blocks employer-initiated endings only; art. 80 warns; exhausted balance does not protect | «E8 (art. 82)…» ×2 |
| E9 art. 83 | non-compete ≤ 24 months shown on the record | «E7/E9/E10/E14…» |
| E10 arts. 53–54 | probation ending only inside the computed probation; art. 155 block | «E7/E9/E10/E14…», «E26…» |
| E11 arts. 84, 2 | award on basic + all allowances + commissions (12-month average, O3) | «E11–E13, E15–E18, E20…», pure `eosAwardHalalas`, `awardWageOf` |
| E12 art. 85 | 0 / ⅓ / ⅔ / full for a resignation only | «E12…», pure `resignationFractionBp` |
| E13 art. 86 | excluded only with the contract clause reference | «E12 … E13…», «T2/T4/T5…» |
| E14 art. 87 | 6 months marriage / 3 months birth from the leave event or a dated attachment | «E7/E9/E10/E14…», «E25…» (resignation path), pure `art87WithinLimit` |
| E15 art. 88 | due in 7 / 14 days; separate payslip to Finance on approval; alerts before and after | «E11–E13…», «E12…» |
| E16 art. 111 | unused annual leave on the monthly wage | «E11–E13…» |
| E17 arts. 88, 91–92 | advances, custody charge, fines as deductions; adjustments consumed once | «E11–E13…» |
| E18 | last month's days / absences / overtime from H2; `payroll_overlap` flag | «E11–E13…» |
| E19 art. 64 | service certificate after approval, once, audited | «E19, E21–E24…» |
| E20 art. 40 | return ticket for a non-Saudi ended by the employer; amount needed before approval | «E11–E13…» |
| E21 | IT task + confirmation (IT only) | «E19, E21–E24…» |
| E22 | gov exit references; overdue alert once the deadline is set | «E19, E21–E24…» |
| E23 | 10-year retention, file readable | «E19, E21–E24…» |
| E24 art. 8 | no waiver field on the record | «E19, E21–E24…» |
| E25 art. 79 bis | 30 / 60 / 7 days, earliest date, deemed acceptance and postponement end by the job, employee cannot decide their own | «E25 (art. 79 bis)…», pure `resignationEndDay` |
| E26 art. 155 | block on endings and on the final warning / termination of the H3a ladder; pregnancy record HR-only, hidden from managers; maternity leave counts | «E26 (art. 155)…» |

## H1 audit — gaps found in the code (2026-11-24) and what H1 did about them

| # | Gap | H1 outcome |
|---|---|---|
| planned 1–8 | five request cards, request drafts, employee multi-select, expiring-documents export, org-chart view, `/hr` landing, `gosiJoinDate`, seed-on-empty-database test | ✅ all built — rows above, `hr-h1.test.ts`, `seed.test.ts` |
| 1 | no notification on a status change | ✅ `changeStatus` notifies employee + direct manager |
| 2 | no employment-type distribution | ✅ `headcount.byEmploymentType` + card |
| 3 | branch / nationality / contract bars without drill-down; list lacked filters | ✅ links + `nationality` / `employmentType` list filters (contract-type bar stays unlinked: a contract type is not an employee filter) |
| 4 | no export resource for HR requests | ✅ `hr.requests` |
| 5 | «أرشفة الطلب» never happened | ✅ daily job `hr.requests.autoclose` + setting `hr.requestAutoCloseBusinessDays` (5) — **default to confirm, DECISIONS §21** |
| 6 | job description not shown on the file / profile | ✅ read-only rows |
| 7 | «تأمين طبي» vs «وجود تأمين طبي» | ✅ relabelled (export + file) |
| 8 | site shown as «المواقع التشغيلية» | ✅ «موقع العمل» on file and profile |
| 9 | built bullets without tests | ✅ drafts, HR routes in the API document, GOSI date, org chart; units / branches / sites / positions CRUD and role tests added in H4 (`core/org/org.test.ts`) |
| 10 | «المستندات التي تحتاج إلى تحديث» had no meaning | ✅ `expiring.needsUpdate` (already expired) + card |
| 11 | drafts unused by the web | ✅ wired |
| 12 | no parity test between shared labels and the locale | ✅ `apps/web/src/test/hr-labels.test.ts` |
| 13 | direct manager lacks `hr.contracts:view` team | noted, not a spec defect — unchanged |
| 14 | seed swallowed a failing block | ✅ try/catch removed; `seed.test.ts` runs the whole seed on an empty database |

### Original findings (kept for the record)

Beyond the eight gaps already planned for H1 (five request cards, request drafts, employee multi-select in export, expiring-documents export, org-chart view, `/hr` landing, `gosiJoinDate`, seed-on-empty-database test):

1. **§3.7 «إرسال إشعار للموظف عند … تغيير وضعه الوظيفي» — no notification on a status change.** `changeStatus` (`apps/api/src/modules/hr/service.ts` ~L542–615) writes the event, the audit row and the outbox event `hr.employee.status_changed`, but calls no `notify(...)`; `events.ts` has no subscriber for it either. Promotion and transfer do notify (`employee.promotion`, `employee.manager_or_department_changed`). An employee suspended, seconded, put on leave or reinstated is never told. Fix: notify the employee (and the direct manager) from `changeStatus`.
2. **§5 أولاً «توزيع الموظفين حسب … نوع التوظيف» — the dashboard has no employment-type distribution.** `dashboard.routes.ts` returns `headcount.byContractType` (from live contracts) and the page shows it under «حسب نوع العقد»; `employmentType` is never aggregated. Add `byEmploymentType` (and keep the contract-type card).
3. **§5 last paragraph — branch and nationality bars have no drill-down.** `HrDashboardPage.tsx` passes `linkFor` only for `byDepartment` and `to` only for `byStatus`; `byBranch`, `byNationality`, `byContractType` render without links although `/hr/employees` accepts `branchId` (and would need `nationality` / `employmentType` query filters — `listEmployeesQuerySchema` has `branchId`, `status`, `departmentId`, `managerId` only).
4. **§4 scope «الطلبات» — no export resource for HR requests.** Only `employees`, `employee_reports` (and `users`, Sales resources) are registered; HR requests (number, type, employee, state, dates, approver) cannot be exported from `/hr/export` although §4 lists «الطلبات» explicitly. Add `hr.requests` resource (permission `hr.requests:export`, already granted to HR roles).
5. **§3.5 م4 «أرشفة الطلب إلكترونياً» — closing is manual and never happens.** The `close` transition (approved / rejected → مغلق) is allowed to HR and `system`, but nothing calls it: no job, no UI button found (`requests.service.ts` only filters on `closedAt`). Decide: auto-close N business days after the decision (as tickets do, DECISIONS §8) or an explicit HR action — then test it.
6. **§3.3 / §3.1.4 «الوصف الوظيفي» is editable on `/admin/positions` but not shown on the employee file or the portal profile.** `hr.jobDescription` is used only in `PositionsPage.tsx`; `EmployeePage.tsx` and `ProfilePage.tsx` show the position title only. Show the position's `descriptionAr` in the job section (read-only).
7. **§4 example label paraphrased:** the export field reads «تأمين طبي» (`modules/hr/index.ts`) while the spec says «وجود تأمين طبي»; the employee-file label `hr.medicalInsurance` is also «تأمين طبي». Harmless, but the prompt asks for verbatim labels — rename the export column.
8. **§3.3 «الفرع وموقع العمل» label:** the file shows the site under `admin.org.sites` «المواقع التشغيلية» (admin wording) rather than the spec's «موقع العمل»; the create/edit form uses `hr.branch` «الفرع» only. Consider labels «الفرع» / «موقع العمل» in the HR file.
9. **Tests missing for built bullets:** units / branches / positions CRUD (only departments and sites are tested in `core/org/org.test.ts`); the employee-file rows «الفرع وموقع العمل», «الملاحظات» on requests, «الرقم الوظيفي» on the request detail; the document types المؤهلات العلمية / الشهادات المهنية / الوصف الوظيفي (covered only by the generic documents test); the drafts API (`core/drafts` has no test at all); the `/api/v1/docs` content for HR routes (only Sales/CRM routes are asserted in `sales-s5.test.ts`).
10. **§3.9 «المستندات التي تحتاج إلى تحديث» (§5 ثالثاً) has no distinct meaning in the code:** already-expired documents are folded into the 30-day bucket because the query has no lower bound (`expiryDate <= d(90)`); there is no «منتهية» count or filter on `/hr/expiring`. Add an `expired` bucket / `kind=expired` or document that «تحتاج إلى تحديث» = expired.
11. **§7.5 drafts:** `core/drafts` exists but `_form.tsx` / `NewRequestDialog.tsx` never call `/drafts`; `saveDraftSchema` is unused by the web app (grep found no `drafts` usage under `apps/web/src`). Already an H1 item; noting that the API side also lacks a test and an access check beyond `userId` (fine, drafts are per user).
12. **§3.1.7 spec list vs merged list:** the spec names four statuses; the code ships seven (DECISIONS §6). Covered by a decision, but the coverage row should keep saying so, and `EMPLOYEE_STATUS_AR` is the only place the labels live (locale `hr.status.*` duplicates them — a hygiene test for parity between `packages/shared` Arabic maps and `common.json` would catch drift; none exists for HR enums).
13. **§6.2 «تقييم الأداء» for the direct manager** has no grant yet (expected, H3a) — but `TEAM_LEAD_GRANTS` also lacks `hr.contracts:view` team, so a direct manager cannot see a report's contract end date on «فريقي»; the spec only requires «الاطلاع على بيانات موظفيه», which the public file satisfies. Noting, not a defect.
14. **Seed:** `seedSales.ts` wraps the S5 every-state block in `try { … } catch (err) { log; skip }` (L570–805). The prompt's rule «the seed never swallows errors» means this catch must go (rethrow) when the seed test is added.
