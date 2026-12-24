import { Navigate, type RouteObject } from 'react-router';
import { AppShell } from './shared/layout/AppShell';
import { MovedTo, PortalSection, SectionIndex } from './shared/layout/PortalSection';
import { MyPerformanceTab, MyRequestsTab } from './pages/me/ProfileTabs';
import {
  RequireAuth,
  RequireGate,
  RequireGuest,
  RequirePermission,
  registerPageRoutes,
} from './shared/layout/guards';
import { NotFoundPage, ServerAddressPage } from './shared/layout/StatusPages';
import { LoginPage } from './pages/auth/LoginPage';
import { ForgotPasswordPage } from './pages/auth/ForgotPasswordPage';
import { ResetPasswordPage } from './pages/auth/ResetPasswordPage';
import { InvitePage } from './pages/auth/InvitePage';
import { MfaPage } from './pages/auth/MfaPage';
import { ChangePasswordPage } from './pages/auth/ChangePasswordPage';
import { DashboardPage } from './pages/DashboardPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { SearchPage } from './pages/search/SearchPage';
import { StalePage } from './pages/insights/StalePage';
import { WeeklySummaryPage } from './pages/insights/WeeklySummaryPage';
import { GovStalePage } from './pages/governance/StalePage';
import { SecurityPage } from './pages/me/SecurityPage';
import { TasksPage } from './pages/tasks/TasksPage';
import { MySecondmentsPage, TeamSecondmentsPage } from './pages/tasks/Secondments';
import { CalendarPage } from './pages/calendar/CalendarPage';
import { MinutesListPage, MinutesPage } from './pages/calendar/MinutesPages';
import { UsersPage } from './pages/admin/UsersPage';
import { RolesPage } from './pages/admin/RolesPage';
import { DepartmentsPage } from './pages/admin/DepartmentsPage';
import { BranchesPage } from './pages/admin/BranchesPage';
import { HolidaysPage } from './pages/admin/HolidaysPage';
import { SettingsPage } from './pages/admin/SettingsPage';
import { AuditPage } from './pages/admin/AuditPage';
import { OutboxPage } from './pages/admin/OutboxPage';
import { WorkflowsPage } from './pages/admin/WorkflowsPage';
import { UnitsPage } from './pages/admin/UnitsPage';
import { PositionsPage } from './pages/admin/PositionsPage';
import { EmployeesPage } from './pages/hr/EmployeesPage';
import { EmployeePage } from './pages/hr/EmployeePage';
import { ProfilePage } from './pages/me/ProfilePage';
import { ProfileChangesPage } from './pages/hr/ProfileChangesPage';
import { InvitationsPage } from './pages/hr/InvitationsPage';
import { SecondmentsPage } from './pages/hr/SecondmentsPage';
import { OrgChartPage } from './pages/hr/OrgChartPage';
import { HrHomePage } from './pages/hr/HrHomePage';
import { RequestsListPage } from './pages/requests/RequestsListPage';
import { RequestDetailPage } from './pages/requests/RequestDetailPage';
import { TeamPage } from './pages/manager/TeamPage';
import { BoardPage } from './pages/tasks/BoardPage';
import { TicketsListPage } from './pages/tickets/TicketsListPage';
import { TicketDetailPage } from './pages/tickets/TicketDetailPage';
import { NewsPage } from './pages/news/NewsPage';
import { NewsDetailPage } from './pages/news/NewsDetailPage';
import { ReportsListPage } from './pages/reports/ReportsListPage';
import { ReportDetailPage } from './pages/reports/ReportDetailPage';
import { ManagerDashboardPage } from './pages/dashboards/ManagerDashboardPage';
import { HrDashboardPage } from './pages/dashboards/HrDashboardPage';
import { ExportPage } from './pages/hr/ExportPage';
import { ExpiringPage } from './pages/hr/ExpiringPage';
import { JobChangesPage } from './pages/hr/JobChangesPage';
import { RouteError } from './shared/layout/RouteError';
import { SalesHomePage } from './pages/sales/SalesHomePage';
import { CustomersPage } from './pages/sales/CustomersPage';
import { CustomerPage } from './pages/sales/CustomerPage';
import { PipelinePage } from './pages/sales/PipelinePage';
import { LeadsPage } from './pages/sales/LeadsPage';
import { ReferLeadPage } from './pages/cs/ReferLeadPage';
import { CsHomePage } from './pages/cs/CsHomePage';
import { IntakePage, OpsHomePage } from './pages/ops/IntakePages';
import { JobPage } from './pages/ops/JobPage';
import { OpsDeskToIntake } from './pages/ops/OpsDeskToIntake';
import { OpsSettingsPage } from './pages/ops/SettingsPage';
import { InboxPage } from './pages/cs/InboxPage';
import { ConversationPage } from './pages/cs/ConversationPage';
import { CsCustomerPage, CsCustomersKindPage, CsCustomersPage } from './pages/cs/CustomersPages';
import { CsSettingsPage } from './pages/cs/CsSettingsPage';
import { IncomingTransfersPage, TransferPage, TransfersPage } from './pages/cs/TransfersPages';
import { CsLeadsPage } from './pages/cs/LeadsPage';
import { ShareLogPage, SharePolicyPage } from './pages/cs/SharePages';
import {
  CsDashboardPage,
  CsKpiPage,
  CsReportsPage,
  InactivePage,
  ReactivationPage,
  ReactivationsPage,
} from './pages/cs/ManagementPages';
import { RequestsPage } from './pages/sales/requests/RequestsPage';
import { NewRequestPage } from './pages/sales/requests/NewRequestPage';
import { RequestDetailPage as SalesRequestDetailPage } from './pages/sales/requests/RequestDetailPage';
import { PriceListPage } from './pages/sales/pricing/PriceListPage';
import { QuotesPage } from './pages/sales/pricing/QuotesPage';
import { QuotePage } from './pages/sales/pricing/QuotePage';
import { ContractsPage, ContractPage } from './pages/sales/pricing/ContractsPage';
import {
  FinInvoicePage,
  FinInvoicesPage,
  FinInvoicesReadyPage,
  SalesInvoicesRedirect,
} from './pages/finance/InvoicesPages';
import {
  FinAgeingPage,
  FinCustomerStatementPage,
  FinOtherReceiptNewPage,
  FinReceiptNewPage,
  FinReceiptPage,
  FinReceiptsPage,
} from './pages/finance/ReceiptsPages';
import { FinRevenuePage } from './pages/finance/RevenuePage';
import { SalesDashboardPage } from './pages/sales/management/SalesDashboardPage';
import { SalesAchievedPage } from './pages/sales/management/SalesAchievedPage';
import { SalesKpiPage } from './pages/sales/management/SalesKpiPage';
import { SalesTargetsPage } from './pages/sales/management/SalesTargetsPage';
import { SalesLibraryPage } from './pages/sales/management/SalesLibraryPage';
import { SalesTasksPage } from './pages/sales/management/SalesTasksPage';
import { SalesReportsPage } from './pages/sales/management/SalesReportsPage';
import { DiscountMatrixPage } from './pages/sales/pricing/DiscountMatrixPage';
import { MarketingHomePage } from './pages/marketing/MarketingHomePage';
import { ProjectsPage } from './pages/marketing/ProjectsPage';
import { ProjectPage } from './pages/marketing/ProjectPage';
import { CampaignPage, CampaignsPage } from './pages/marketing/CampaignsPage';
import { PlanPage, PlansPage } from './pages/marketing/PlansPage';
import { ContentPage } from './pages/marketing/ContentPage';
import { MarketingDashboardPage } from './pages/marketing/MarketingDashboardPage';
import { MarketingKpiPage } from './pages/marketing/MarketingKpiPage';
import { MarketingReportsPage } from './pages/marketing/MarketingReportsPage';
import { MarketingTasksPage } from './pages/marketing/MarketingTasksPage';
import { ExpensePage, ExpensesPage, ProcurementPage, TicketPage } from './pages/marketing/RequestsPages';
import { AssetsPage, MarketingLeadsPage } from './pages/marketing/GrowthPages';
import { InfluencersPage, SocialAccountsPage } from './pages/marketing/TeamFilesPages';
import { OAuthCallbackPage } from './pages/marketing/SocialPages';
import { SharedCalendarPage } from './pages/marketing/SharedCalendarPage';
import { SustainabilityHomePage } from './pages/sustainability/SustainabilityHomePage';
import { EntitiesPage, EntityPage } from './pages/sustainability/EntitiesPage';
import { DailyWeightsPage, WeightsFormPage } from './pages/ops/WeightsPages';
import { FieldDayPage, VisitPage, VisitsPage } from './pages/ops/VisitsPages';
import { OpsCalendarPage } from './pages/ops/CalendarPage';
import { ScrapPage } from './pages/ops/ScrapPage';
import {
  ContainerPage,
  ContainersPage,
  LabelsPage,
  QrLandingPage,
  ScanPage,
} from './pages/ops/ContainersPages';
import { AvailabilityPage, DeliveriesPage, VehiclePage, VehiclesPage } from './pages/ops/VehiclesPages';
import { FinanceOperationsPage, OpsDashboardPage, OpsReportsPage } from './pages/ops/ManagementPages';
import { OpsMonthlyReportPage } from './pages/ops/MonthlyReportPage';
import {
  ImpactPage,
  SustainabilityDashboardPage,
  SustainabilityReportsPage,
  SustainabilityTargetsPage,
} from './pages/sustainability/ImpactPages';
import { CertificatesPage, RevenuePage } from './pages/sustainability/OutcomesPages';
import { AgreementsPage, PartnershipPage, PartnershipsPage } from './pages/sustainability/PartnershipsPages';
import { GrantPage, GrantsPage, SustainabilityLeadsPage } from './pages/sustainability/GrantsPages';
import {
  AnnualReportPage,
  SustainabilityPlansPage,
  VolunteeringOpportunityPage,
  VolunteeringPage,
} from './pages/sustainability/CommunityPages';
import { MonthlyReportPage } from './pages/sustainability/MonthlyReportPage';
import {
  DestructionRequestPage,
  DestructionRequestsPage,
  InitiativePage,
  InitiativesPage,
} from './pages/sustainability/RequestsPages';
import { DiscussionPage, DiscussionsPage } from './pages/discussions/DiscussionsPage';
import { AttendancePage } from './pages/me/AttendancePage';
import { TeamAttendancePage } from './pages/manager/TeamAttendancePage';
import { HrAttendancePage } from './pages/hr/AttendancePage';
import { ShiftsPage } from './pages/hr/ShiftsPage';
import { LeaveBalancesPage } from './pages/hr/LeaveBalancesPage';
import { PayrollPage } from './pages/hr/PayrollPage';
import { PayrollRunPage } from './pages/hr/PayrollRunPage';
import { MyFinanceTab } from './pages/me/FinanceTab';
import { MyWarningsTab } from './pages/me/WarningsTab';
import { MyCustodyTab } from './pages/me/CustodyTab';
import { PerformancePage } from './pages/hr/PerformancePage';
import { AppraisalPage } from './pages/hr/AppraisalPage';
import { ImprovementPlanPage } from './pages/hr/ImprovementPlanPage';
import { TeamAppraisalsPage } from './pages/manager/TeamAppraisalsPage';
import { DisciplinaryActionPage, DisciplinePage } from './pages/hr/DisciplinePage';
import { TrainingPage } from './pages/hr/TrainingPage';
import { TrainingCoursePage } from './pages/hr/TrainingCoursePage';
import { RecruitmentPage } from './pages/hr/RecruitmentPage';
import { RequisitionPage } from './pages/hr/RequisitionPage';
import { OfferPage } from './pages/hr/OfferPage';
import { OffboardingPage } from './pages/hr/OffboardingPage';
import { OffboardingDetailPage } from './pages/hr/OffboardingDetailPage';
import { MyOffboardingPage } from './pages/me/OffboardingPage';
import { ItOffboardingPage } from './pages/it/OffboardingPage';
import { ItSupportFilePage, ItSupportPage } from './pages/it/SupportPages';
import { ItSettingsPage } from './pages/it/SettingsPage';
import {
  ItAssetFilePage,
  ItAssetNewPage,
  ItAssetsPage,
  ItReceivedPage,
  ItSubscriptionsPage,
} from './pages/it/AssetsPages';
import {
  ItContractPage,
  ItContractsPage,
  ItInfrastructurePage,
  ItOutagePage,
  ItOutagesPage,
  ItSystemPage,
  ItSystemsPage,
} from './pages/it/InfraPages';
import { ItProjectPage, ItProjectsPage } from './pages/it/ProjectsPages';
import { ItDashboardPage, ItReportsPage } from './pages/it/DashboardPages';
import { ItSecurityItemPage, ItSecurityPage } from './pages/it/SecurityPages';
import { LegalNewRequestPage, LegalRequestPage, LegalRequestsPage } from './pages/legal/RequestsPages';
import { LegalOutboxPage } from './pages/legal/MailPages';
import { LegalUnmatchedPage } from './pages/legal/InboundPages';
import { LegalResendPage } from './pages/legal/ResendPage';
import { LegalReportsPage, LegalSummaryPage } from './pages/legal/SummaryPages';
import { LegalSettingsPage } from './pages/legal/SettingsPage';
import { GovNewTaskPage, GovTaskPage, GovTasksPage } from './pages/governance/TasksPages';
import { GovSettingsPage } from './pages/governance/SettingsPage';
import { GovHomePage } from './pages/governance/HomePage';
import {
  GovMyNoticePage,
  GovMyNoticesPage,
  GovNewNoticePage,
  GovNoticePage,
  GovNoticesPage,
} from './pages/governance/NoticesPages';
import { GovNewNotePage, GovNotePage, GovNotesPage } from './pages/governance/NotesPages';
import { GovNewTargetPage, GovTargetPage, GovTargetsPage } from './pages/governance/TargetsPages';
import { GovCompliancePage } from './pages/governance/CompliancePage';
import { GovDepartmentPage, GovDepartmentsPage, GovEmployeesPage } from './pages/governance/HubPages';
import { GovLogPage } from './pages/governance/LogPage';
import { ApprovedAttachmentPage, ApprovedAttachmentsPage } from './pages/governance/AttachmentsPage';
import { GovLibraryPage } from './pages/governance/LibraryPage';
import { GovLetterPage, GovLettersPage, GovNewLetterPage } from './pages/governance/LettersPages';
import { GovIncomingListPage, GovIncomingPage, GovNewIncomingPage } from './pages/governance/IncomingPages';
import { CodingRegisterPage } from './pages/coding/RegisterPage';
import { CodingSettingsPage } from './pages/coding/SettingsPage';
import { BdHomePage } from './pages/bd/HomePage';
import { BdDepartmentPage, BdDepartmentsPage, BdEmployeesPage } from './pages/bd/DoorPages';
import { BdAnalysisPage } from './pages/bd/AnalysisPage';
import { BdNewProjectPage, BdProjectPage, BdProjectsPage } from './pages/bd/ProjectsPages';
import { BdTasksPage } from './pages/bd/TasksPage';
import { BdNewRecordPage, BdRecordPage, BdRegisterPage } from './pages/bd/RegisterPages';
import { IMPROVEMENTS, PLANS, RECOMMENDATIONS, RISKS } from './pages/bd/registers';
import { ARCHIVE, GROWTH } from './pages/bd/growth';
import { BdAlertsPage, BdKpiPage, BdLogPage, BdSavingsPage, BdSettingsPage } from './pages/bd/insights';
import { SettlementsPage } from './pages/finance/SettlementsPage';
import { FinRequestsPage } from './pages/finance/RequestsPage';
import { FinRequestFormPage } from './pages/finance/RequestFormPage';
import { FinRequestPage } from './pages/finance/RequestPage';
import { FinDelegatesPage, FinStatementPage, FinStatementsPage } from './pages/finance/StatementsPages';
import { FinPartiesPage, FinPartyPage } from './pages/finance/PartiesPages';
import { FinSettingsPage } from './pages/finance/SettingsPage';
import { FinInboxPage } from './pages/finance/InboxPage';
import { FinReviewPage } from './pages/finance/ReviewPage';
import {
  FinCustodiesPage,
  FinCustodyPage,
  FinExpensesPage,
  FinPayablesPage,
  FinPaymentsPage,
} from './pages/finance/PaymentsPages';
import {
  FinArchivePage,
  FinDashboardPage,
  FinLedgerExportsPage,
  FinReportsPage,
} from './pages/finance/ManagementPages';
import {
  PurchaseRequestFormPage,
  PurchaseRequestPage,
  PurchaseRequestsPage,
} from './pages/procurement/RequestsPages';
import { PrcCasePage, PrcInboxPage } from './pages/procurement/InboxPages';
import { PrcSettingsPage } from './pages/procurement/SettingsPage';
import { PrcPricesPage } from './pages/procurement/PricesPage';
import {
  PrcSupplierPage,
  PrcSupplierRequestsPage,
  PrcSuppliersPage,
} from './pages/procurement/SuppliersPages';
import { PrcToFinancePage } from './pages/procurement/ToFinancePage';
import { PrcOrderPage, PrcSupplyPage } from './pages/procurement/SupplyPages';
import { PrcInvoicesPage } from './pages/procurement/InvoicesPages';
import { PrcDashboardPage, PrcReportsPage } from './pages/procurement/DashboardPages';

/**
 * The app's routes; their guards also tell a link whether its page opens for the reader (guards.tsx `useCanOpen`). The
 * browser router is created from them in main.tsx, so this tree can be read without a browser (QA-c tests).
 */
export const routes: RouteObject[] = [
  {
    // Arabic error boundary for every route (review C12).
    errorElement: <RouteError />,
    children: [
      // An address the server answers (the API document): load it from the server, never as an app page
      // (QA ERP-016).
      { path: '/api/*', element: <ServerAddressPage /> },
      // «تفعيل حسابك» [DECISIONS §49]: the invitation link, open whether or not someone is signed in on this browser.
      { path: '/invite/:token', element: <InvitePage /> },
      {
        element: <RequireGuest />,
        children: [
          { path: '/login', element: <LoginPage /> },
          { path: '/forgot-password', element: <ForgotPasswordPage /> },
          { path: '/reset-password', element: <ResetPasswordPage /> },
        ],
      },
      {
        element: <RequireAuth />,
        children: [
          { path: '/mfa', element: <MfaPage /> },
          { path: '/change-password', element: <ChangePasswordPage /> },
          {
            element: <AppShell />,
            children: [
              { path: '/', element: <DashboardPage /> },
              { path: '/notifications', element: <NotificationsPage /> },
              // The chooser of the search by document number [DECISIONS §45 Q18].
              { path: '/search', element: <SearchPage /> },
              // «الطلبات الواقفة» [DECISIONS §45 Q6–Q9]: each caller within his own lists; the API decides.
              { path: '/insights/stale', element: <StalePage /> },
              { path: '/insights/weekly', element: <WeeklySummaryPage /> },
              // «الملف الشخصي» [EP §5–8, §11; HR §3.4–3.10] (DECISIONS §40 Q10–Q18): one URL per tab, the section's own
              // address opens the first tab the user sees. The old addresses below lead to their tab.
              {
                element: <PortalSection section="profile" />,
                children: [
                  { path: '/me/profile', element: <SectionIndex section="profile" /> },
                  { path: '/me/profile/data', element: <ProfilePage /> },
                  { path: '/me/profile/finance', element: <MyFinanceTab /> },
                  { path: '/me/profile/requests', element: <MyRequestsTab /> },
                  { path: '/me/profile/attendance', element: <AttendancePage /> },
                  { path: '/me/profile/performance', element: <MyPerformanceTab /> },
                  { path: '/me/profile/warnings', element: <MyWarningsTab /> },
                  { path: '/me/profile/custody', element: <MyCustodyTab /> },
                  { path: '/me/profile/security', element: <SecurityPage /> },
                ],
              },
              { path: '/me/security', element: <MovedTo to="/me/profile/security" /> },
              { path: '/me/requests', element: <MovedTo to="/me/profile/requests" /> },
              { path: '/me/attendance', element: <MovedTo to="/me/profile/attendance" /> },
              { path: '/me/payslips', element: <MovedTo to="/me/profile/finance" /> },
              { path: '/me/performance', element: <MovedTo to="/me/profile/performance" /> },
              { path: '/me/training', element: <MovedTo to="/me/profile/performance" /> },
              { path: '/me/tickets', element: <MovedTo to="/me/profile/requests?list=tickets" /> },
              { path: '/me/requests/:id', element: <RequestDetailPage /> },
              { path: '/hr/requests/:id', element: <RequestDetailPage /> },
              // «لوحة تحكم الفريق» [EP §4; HR §3.4, §3.5, §3.7] (DECISIONS §40 Q19–Q20): the manager's pages as tabs.
              {
                element: <PortalSection section="team" />,
                children: [
                  { path: '/manager', element: <SectionIndex section="team" /> },
                  { path: '/manager/dashboard', element: <ManagerDashboardPage /> },
                  { path: '/manager/requests', element: <RequestsListPage view="inbox" /> },
                  { path: '/manager/team', element: <TeamPage /> },
                  { path: '/manager/attendance', element: <TeamAttendancePage /> },
                  { path: '/manager/appraisals', element: <TeamAppraisalsPage /> },
                  { path: '/manager/secondments', element: <TeamSecondmentsPage /> },
                ],
              },
              // The resignation / end of service keeps its own page; it is also a list of «طلباتي» (Q12).
              { path: '/me/offboarding', element: <MyOffboardingPage /> },
              // Appraisal, plan and action details: the API decides per record (employee / manager / HR).
              { path: '/hr/performance/appraisals/:id', element: <AppraisalPage /> },
              { path: '/hr/performance/plans/:id', element: <ImprovementPlanPage /> },
              { path: '/hr/discipline/:id', element: <DisciplinaryActionPage /> },
              { path: '/hr/training/:id', element: <TrainingCoursePage /> },
              { path: '/tickets', element: <TicketsListPage view="assigned" /> },
              { path: '/tickets/:id', element: <TicketDetailPage /> },
              { path: '/news', element: <NewsPage /> },
              { path: '/news/:id', element: <NewsDetailPage /> },
              { path: '/me/reports', element: <ReportsListPage view="mine" /> },
              { path: '/reports', element: <ReportsListPage view="team" /> },
              { path: '/reports/:id', element: <ReportDetailPage /> },
              { path: '/hr/requests', element: <RequestsListPage view="queue" /> },
              {
                element: <RequirePermission resource="tasks" action="view" />,
                children: [
                  // «مهامي» [EP §10] (DECISIONS §40 Q2, Q21): assigned to me, and the department's board for who assigns.
                  {
                    element: <PortalSection section="tasks" />,
                    children: [
                      { path: '/tasks', element: <TasksPage /> },
                      // «المسندة» and «تقارير الانتداب» (EP5; DECISIONS §40 Q1, Q19).
                      { path: '/tasks/assigned', element: <TasksPage view="assigned" /> },
                      { path: '/tasks/assigned/:id', element: <TasksPage view="assigned" /> },
                      { path: '/tasks/secondments', element: <MySecondmentsPage /> },
                      { path: '/tasks/board', element: <BoardPage /> },
                      { path: '/tasks/:id', element: <TasksPage /> },
                    ],
                  },
                ],
              },
              {
                element: <RequirePermission resource="calendar" action="view" />,
                children: [
                  // «التقويم» and its tab «محاضر الاجتماعات» [EP §13; DECISIONS §47 NUM2 M10].
                  {
                    element: <PortalSection section="calendar" />,
                    children: [
                      { path: '/calendar', element: <CalendarPage /> },
                      {
                        element: <RequirePermission resource="calendar.minutes" action="view" />,
                        children: [
                          { path: '/calendar/minutes', element: <MinutesListPage /> },
                          { path: '/calendar/minutes/:id', element: <MinutesPage /> },
                        ],
                      },
                    ],
                  },
                  // «التقويم المشترك» of Marketing, Sales and «التنمية» [MKT §9]; the API decides who sees which event.
                  { path: '/calendar/shared', element: <SharedCalendarPage /> },
                ],
              },
              {
                element: <RequirePermission resource="users" action="view" />,
                children: [{ path: '/admin/users', element: <UsersPage /> }],
              },
              {
                element: <RequirePermission resource="roles" action="view" />,
                children: [{ path: '/admin/roles', element: <RolesPage /> }],
              },
              {
                element: <RequirePermission resource="org.departments" action="edit" />,
                children: [{ path: '/admin/departments', element: <DepartmentsPage /> }],
              },
              {
                element: <RequirePermission resource="org.branches" action="edit" />,
                children: [{ path: '/admin/branches', element: <BranchesPage /> }],
              },
              {
                element: <RequirePermission resource="org.units" action="edit" />,
                children: [{ path: '/admin/units', element: <UnitsPage /> }],
              },
              {
                element: <RequirePermission resource="org.positions" action="edit" />,
                children: [{ path: '/admin/positions', element: <PositionsPage /> }],
              },
              {
                element: <RequirePermission resource="hr.profile_changes" action="view" />,
                children: [{ path: '/hr/profile-changes', element: <ProfileChangesPage /> }],
              },
              {
                // «دعوات تفعيل الحسابات» [DECISIONS §49].
                element: <RequirePermission resource="hr.invitations" action="view" />,
                children: [{ path: '/hr/invitations', element: <InvitationsPage /> }],
              },
              {
                element: <RequirePermission resource="hr.employees" action="view" />,
                children: [
                  { path: '/hr', element: <HrHomePage /> },
                  { path: '/hr/org-chart', element: <OrgChartPage /> },
                  { path: '/hr/dashboard', element: <HrDashboardPage /> },
                  { path: '/hr/export', element: <ExportPage /> },
                  { path: '/hr/expiring', element: <ExpiringPage /> },
                  { path: '/hr/changes', element: <JobChangesPage /> },
                  { path: '/hr/employees', element: <EmployeesPage /> },
                  { path: '/hr/employees/:id', element: <EmployeePage /> },
                  { path: '/hr/secondments', element: <SecondmentsPage /> },
                ],
              },
              {
                element: <RequirePermission resource="hr.attendance" action="view" />,
                children: [{ path: '/hr/attendance', element: <HrAttendancePage /> }],
              },
              {
                element: <RequirePermission resource="hr.shifts" action="view" />,
                children: [{ path: '/hr/shifts', element: <ShiftsPage /> }],
              },
              {
                element: <RequirePermission resource="hr.leave" action="view" />,
                children: [{ path: '/hr/leave', element: <LeaveBalancesPage /> }],
              },
              {
                element: <RequirePermission resource="hr.payroll" action="view" />,
                children: [
                  { path: '/hr/payroll', element: <PayrollPage /> },
                  { path: '/hr/payroll/:id', element: <PayrollRunPage /> },
                ],
              },
              {
                element: <RequirePermission resource="finance.payroll" action="view" />,
                children: [
                  { path: '/finance/payroll', element: <PayrollPage finance /> },
                  { path: '/finance/payroll/:id', element: <PayrollRunPage finance /> },
                ],
              },
              {
                element: <RequirePermission resource="hr.appraisals" action="view" />,
                children: [{ path: '/hr/performance', element: <PerformancePage /> }],
              },
              {
                element: <RequirePermission resource="hr.discipline" action="view" />,
                children: [{ path: '/hr/discipline', element: <DisciplinePage /> }],
              },
              {
                element: <RequirePermission resource="hr.training" action="view" />,
                children: [{ path: '/hr/training', element: <TrainingPage /> }],
              },
              // H3b [HR §3.2, §3.10]: recruitment (department managers raise, HR runs), end of service, the thin IT and Finance stages.
              {
                element: <RequirePermission resource="hr.recruitment" action="view" />,
                children: [
                  { path: '/hr/recruitment', element: <RecruitmentPage /> },
                  { path: '/hr/recruitment/requisitions/:id', element: <RequisitionPage /> },
                ],
              },
              {
                element: <RequirePermission resource="hr.offers" action="view" />,
                children: [{ path: '/hr/recruitment/offers/:id', element: <OfferPage /> }],
              },
              {
                element: <RequirePermission resource="hr.offboarding" action="view" />,
                children: [
                  { path: '/hr/offboarding', element: <OffboardingPage /> },
                  { path: '/hr/offboarding/:id', element: <OffboardingDetailPage /> },
                ],
              },
              {
                element: <RequirePermission resource="it.offboarding" action="view" />,
                children: [{ path: '/it/offboarding', element: <ItOffboardingPage /> }],
              },
              {
                element: <RequirePermission resource="finance.settlements" action="view" />,
                children: [{ path: '/finance/settlements', element: <SettlementsPage /> }],
              },
              // Finance F1 [FIN §3–§5, §8, §14]: department managers, their delegates, Finance and the executive — the API decides who reads what.
              { path: '/financial-requests', element: <FinRequestsPage /> },
              { path: '/financial-requests/new', element: <FinRequestFormPage /> },
              { path: '/financial-requests/statements', element: <FinStatementsPage /> },
              { path: '/financial-requests/statements/:id', element: <FinStatementPage /> },
              { path: '/financial-requests/delegates', element: <FinDelegatesPage /> },
              { path: '/financial-requests/:id', element: <FinRequestPage /> },
              { path: '/financial-requests/:id/edit', element: <FinRequestFormPage /> },
              {
                element: <RequireGate gate="financeReader" />,
                children: [{ path: '/finance/settings', element: <FinSettingsPage /> }],
              },
              // Finance F2 [FIN §5, §11, §14.3]: the inbox over every source and the file of one record — Finance and the executive (the API decides).
              { path: '/finance/inbox', element: <FinInboxPage /> },
              { path: '/finance/review/:sourceType/:id', element: <FinReviewPage /> },
              { path: '/finance/expenses', element: <FinExpensesPage /> },
              { path: '/finance/payables', element: <FinPayablesPage /> },
              {
                element: <RequireGate gate="financeReader" />,
                children: [{ path: '/finance/payments', element: <FinPaymentsPage /> }],
              },
              { path: '/finance/custodies', element: <FinCustodiesPage /> },
              { path: '/finance/custodies/:id', element: <FinCustodyPage /> },
              { path: '/finance', element: <FinDashboardPage /> },
              { path: '/finance/reports', element: <FinReportsPage /> },
              { path: '/finance/archive', element: <FinArchivePage /> },
              { path: '/finance/ledger-exports', element: <FinLedgerExportsPage /> },
              // Procurement P1 [PRC §2–§4, §9, §10.1; DECISIONS §31]: department managers and their delegates raise «طلب شراء»;
              // Procurement works one inbox over every source; the executive reads — the API decides who reads what.
              { path: '/purchase-requests', element: <PurchaseRequestsPage /> },
              { path: '/purchase-requests/new', element: <PurchaseRequestFormPage /> },
              { path: '/purchase-requests/:id', element: <PurchaseRequestPage /> },
              { path: '/purchase-requests/:id/edit', element: <PurchaseRequestFormPage /> },
              { path: '/procurement/requests', element: <PrcInboxPage /> },
              { path: '/procurement/requests/:type/:id', element: <PrcCasePage /> },
              {
                element: <RequireGate gate="procurementReader" />,
                children: [{ path: '/procurement/settings', element: <PrcSettingsPage /> }],
              },
              // P2 [PRC §3, §4, §10.2, §10.3]: suppliers, «طلب إضافة مورد» and the hand-over page.
              { path: '/procurement/to-finance', element: <PrcToFinancePage /> },
              {
                element: <RequireGate gate="procurementSuppliers" />,
                children: [{ path: '/procurement/suppliers', element: <PrcSuppliersPage /> }],
              },
              { path: '/procurement/suppliers/:id', element: <PrcSupplierPage /> },
              // «قائمة الأسعار» [DECISIONS §51]: Operations opens it on the delivery and crane rates only.
              {
                element: <RequireGate gate="procurementPrices" />,
                children: [{ path: '/procurement/prices', element: <PrcPricesPage /> }],
              },
              { path: '/procurement/supplier-requests', element: <PrcSupplierRequestsPage /> },
              // P3 [PRC §5, §10.4]: supply follow-up and the order page (also opened by the requesting side).
              { path: '/procurement/supply', element: <PrcSupplyPage /> },
              { path: '/procurement/orders/:id', element: <PrcOrderPage /> },
              { path: '/procurement/invoices', element: <PrcInvoicesPage /> },
              // P5 [PRC §7, §8, §10.6]: the dashboard with the KPIs, and the short reports.
              { path: '/procurement/dashboard', element: <PrcDashboardPage /> },
              { path: '/procurement/reports', element: <PrcReportsPage /> },
              // IT it1 [IT §7.1; DECISIONS §32]: «طلبات الدعم الفني» over the three sources, one file, the settings.
              { path: '/it/support', element: <ItSupportPage /> },
              { path: '/it/support/:type/:id', element: <ItSupportFilePage /> },
              {
                element: <RequireGate gate="itReader" />,
                children: [{ path: '/it/settings', element: <ItSettingsPage /> }],
              },
              { path: '/it/assets', element: <ItAssetsPage /> },
              { path: '/it/assets/new', element: <ItAssetNewPage /> },
              { path: '/it/assets/received', element: <ItReceivedPage /> },
              { path: '/it/assets/:id', element: <ItAssetFilePage /> },
              { path: '/it/subscriptions', element: <ItSubscriptionsPage /> },
              // it3 [IT §7.4, §7.5, §7.6; DECISIONS §32 Q17–Q20, Q22–Q24]: vendor contracts, systems, outages, infrastructure.
              { path: '/it/contracts', element: <ItContractsPage /> },
              { path: '/it/contracts/:id', element: <ItContractPage /> },
              { path: '/it/systems', element: <ItSystemsPage /> },
              { path: '/it/systems/:id', element: <ItSystemPage /> },
              { path: '/it/outages', element: <ItOutagesPage /> },
              { path: '/it/outages/:id', element: <ItOutagePage /> },
              { path: '/it/infrastructure', element: <ItInfrastructurePage /> },
              { path: '/it/projects', element: <ItProjectsPage /> },
              { path: '/it/projects/:id', element: <ItProjectPage /> },
              // it5 [IT §7.5, §7.1, §7.2, §7.4; DECISIONS §32 Q25–Q30]: the dashboard, security and access, KPIs and reports.
              { path: '/it', element: <ItDashboardPage /> },
              {
                element: <RequireGate gate="itSecurity" />,
                children: [{ path: '/it/security', element: <ItSecurityPage /> }],
              },
              { path: '/it/security/items/:id', element: <ItSecurityItemPage /> },
              { path: '/it/reports', element: <ItReportsPage /> },
              // Legal Affairs [LEG; DECISIONS §33]: each page asks /legal/meta and the API decides who reaches what.
              { path: '/legal', element: <LegalSummaryPage /> },
              { path: '/legal/requests', element: <LegalRequestsPage /> },
              { path: '/legal/requests/new', element: <LegalNewRequestPage /> },
              { path: '/legal/requests/:id', element: <LegalRequestPage /> },
              { path: '/legal/requests/:id/edit', element: <LegalResendPage /> },
              { path: '/legal/outbox', element: <LegalOutboxPage /> },
              { path: '/legal/unmatched', element: <LegalUnmatchedPage /> },
              { path: '/legal/reports', element: <LegalReportsPage /> },
              { path: '/legal/settings', element: <LegalSettingsPage /> },
              // Governance and Oversight [GOV; DECISIONS §34]: each page asks /governance/meta and the API decides who reaches what.
              { path: '/governance', element: <GovHomePage /> },
              { path: '/governance/tasks', element: <GovTasksPage /> },
              { path: '/governance/tasks/new', element: <GovNewTaskPage /> },
              { path: '/governance/tasks/:id', element: <GovTaskPage /> },
              { path: '/governance/my-tasks', element: <GovTasksPage mine /> },
              {
                element: <RequireGate gate="governanceReader" />,
                children: [{ path: '/governance/settings', element: <GovSettingsPage /> }],
              },
              { path: '/governance/notices', element: <GovNoticesPage /> },
              { path: '/governance/notices/new', element: <GovNewNoticePage /> },
              { path: '/governance/notices/:id', element: <GovNoticePage /> },
              { path: '/governance/my-notices', element: <GovMyNoticesPage /> },
              { path: '/governance/my-notices/:id', element: <GovMyNoticePage /> },
              { path: '/governance/notes', element: <GovNotesPage /> },
              { path: '/governance/notes/new', element: <GovNewNotePage /> },
              { path: '/governance/notes/:id', element: <GovNotePage /> },
              { path: '/governance/targets', element: <GovTargetsPage /> },
              { path: '/governance/targets/new', element: <GovNewTargetPage /> },
              { path: '/governance/targets/:id', element: <GovTargetPage /> },
              { path: '/governance/compliance', element: <GovCompliancePage /> },
              { path: '/governance/stale', element: <GovStalePage /> },
              { path: '/governance/departments', element: <GovDepartmentsPage /> },
              { path: '/governance/departments/:code', element: <GovDepartmentPage /> },
              { path: '/governance/employees', element: <GovEmployeesPage /> },
              { path: '/governance/log', element: <GovLogPage /> },
              // BD-r د [DECISIONS §35 «BD-r part 2»]: «المرفقات الإدارية المعتمدة» — one place with Business Development; every
              // employee reads here what names their department (`?category=` opens one category).
              { path: '/governance/attachments', element: <ApprovedAttachmentsPage /> },
              { path: '/governance/attachments/:id', element: <ApprovedAttachmentPage /> },
              // GOV-r ج [DECISIONS §34]: the «الحوكمة» menu — one category's file names, each opening its file.
              { path: '/governance/library/:category', element: <GovLibraryPage /> },
              // GOV-r د «الخطابات الصادرة» [DECISIONS §34 GOV-r]: the API decides who sees and does what.
              { path: '/governance/letters', element: <GovLettersPage /> },
              { path: '/governance/letters/new', element: <GovNewLetterPage /> },
              { path: '/governance/letters/:id', element: <GovLetterPage /> },
              // NUM2 G9 «الخطابات والمستندات الواردة» [POL-ADM-001 control 8; DECISIONS §47 «الوارد»]: the page asks its meta.
              { path: '/governance/incoming', element: <GovIncomingListPage /> },
              { path: '/governance/incoming/new', element: <GovNewIncomingPage /> },
              { path: '/governance/incoming/:id', element: <GovIncomingPage /> },
              // «الترميز» [POL-ADM-001; DECISIONS §47]: each page asks /coding/meta and the API decides who reads what.
              { path: '/coding/register', element: <CodingRegisterPage /> },
              { path: '/coding/settings', element: <CodingSettingsPage /> },
              // Business Development [BD; DECISIONS §35]: each page asks /bd/meta and the API decides who reaches what.
              { path: '/bd', element: <BdHomePage /> },
              { path: '/bd/departments', element: <BdDepartmentsPage /> },
              { path: '/bd/departments/:code', element: <BdDepartmentPage /> },
              { path: '/bd/employees', element: <BdEmployeesPage /> },
              // b2 [BD §3, §1.2, §1.3]: the one target store through BD's API — Governance's screens with base '/bd'.
              { path: '/bd/targets', element: <GovTargetsPage base="/bd" /> },
              { path: '/bd/targets/new', element: <GovNewTargetPage base="/bd" /> },
              { path: '/bd/targets/:id', element: <GovTargetPage base="/bd" /> },
              { path: '/bd/analysis', element: <BdAnalysisPage /> },
              // b3 [BD §4, §1.4, §1.7]: development projects, «إدارة المهام», «الإشعارات» (Governance's notice screens with base '/bd').
              { path: '/bd/projects', element: <BdProjectsPage /> },
              { path: '/bd/projects/new', element: <BdNewProjectPage /> },
              { path: '/bd/projects/:id', element: <BdProjectPage /> },
              { path: '/bd/tasks', element: <BdTasksPage /> },
              { path: '/bd/notices', element: <GovNoticesPage base="/bd" /> },
              { path: '/bd/notices/new', element: <GovNewNoticePage base="/bd" /> },
              { path: '/bd/notices/:id', element: <GovNoticePage base="/bd" /> },
              { path: '/bd/my-notices', element: <GovMyNoticesPage base="/bd" /> },
              { path: '/bd/my-notices/:id', element: <GovMyNoticePage base="/bd" /> },
              // b4 [BD §1.4, §1.7]: operating plans, development opportunities, risks and challenges, recommendations.
              { path: '/bd/plans', element: <BdRegisterPage key="plans" cfg={PLANS} /> },
              { path: '/bd/plans/new', element: <BdNewRecordPage key="plans-new" cfg={PLANS} /> },
              { path: '/bd/plans/:id', element: <BdRecordPage key="plans-one" cfg={PLANS} /> },
              { path: '/bd/improvements', element: <BdRegisterPage key="improvements" cfg={IMPROVEMENTS} /> },
              {
                path: '/bd/improvements/new',
                element: <BdNewRecordPage key="improvements-new" cfg={IMPROVEMENTS} />,
              },
              {
                path: '/bd/improvements/:id',
                element: <BdRecordPage key="improvements-one" cfg={IMPROVEMENTS} />,
              },
              { path: '/bd/risks', element: <BdRegisterPage key="risks" cfg={RISKS} /> },
              { path: '/bd/risks/new', element: <BdNewRecordPage key="risks-new" cfg={RISKS} /> },
              { path: '/bd/risks/:id', element: <BdRecordPage key="risks-one" cfg={RISKS} /> },
              {
                path: '/bd/recommendations',
                element: <BdRegisterPage key="recommendations" cfg={RECOMMENDATIONS} />,
              },
              {
                path: '/bd/recommendations/new',
                element: <BdNewRecordPage key="recommendations-new" cfg={RECOMMENDATIONS} />,
              },
              {
                path: '/bd/recommendations/:id',
                element: <BdRecordPage key="recommendations-one" cfg={RECOMMENDATIONS} />,
              },
              // b5 [BD §1.7; Q22, Q26]: growth opportunities and the archive.
              { path: '/bd/kpi', element: <BdKpiPage /> },
              { path: '/bd/alerts', element: <BdAlertsPage /> },
              { path: '/bd/log', element: <BdLogPage /> },
              { path: '/bd/savings', element: <BdSavingsPage /> },
              // BD-r د: the same place through BD's desk.
              {
                path: '/bd/attachments',
                element: <ApprovedAttachmentsPage key="bd-attachments" base="/bd" />,
              },
              {
                path: '/bd/attachments/:id',
                element: <ApprovedAttachmentPage key="bd-attachment" base="/bd" />,
              },
              {
                element: <RequireGate gate="bdReader" />,
                children: [{ path: '/bd/settings', element: <BdSettingsPage /> }],
              },
              { path: '/bd/growth', element: <BdRegisterPage key="growth" cfg={GROWTH} /> },
              { path: '/bd/growth/new', element: <BdNewRecordPage key="growth-new" cfg={GROWTH} /> },
              { path: '/bd/growth/:id', element: <BdRecordPage key="growth-one" cfg={GROWTH} /> },
              { path: '/bd/archive', element: <BdRegisterPage key="archive" cfg={ARCHIVE} /> },
              { path: '/bd/archive/new', element: <BdNewRecordPage key="archive-new" cfg={ARCHIVE} /> },
              { path: '/bd/archive/:id', element: <BdRecordPage key="archive-one" cfg={ARCHIVE} /> },
              {
                element: <RequirePermission resource="parties" action="view" />,
                children: [
                  { path: '/finance/parties', element: <FinPartiesPage /> },
                  { path: '/finance/parties/:id', element: <FinPartyPage /> },
                ],
              },
              {
                element: <RequirePermission resource="crm.customers" action="view" />,
                children: [
                  { path: '/sales', element: <SalesHomePage /> },
                  { path: '/sales/customers', element: <CustomersPage /> },
                  { path: '/sales/customers/:id', element: <CustomerPage /> },
                  { path: '/sales/pipeline', element: <PipelinePage /> },
                  { path: '/sales/leads', element: <LeadsPage /> },
                  { path: '/sales/requests/new/:type', element: <NewRequestPage /> },
                ],
              },
              // Requests are visible to Sales and to the receiving departments; the API decides per record.
              { path: '/sales/requests', element: <RequestsPage /> },
              { path: '/sales/requests/:id', element: <SalesRequestDetailPage /> },
              // OR7 (DECISIONS §44 Q2 (a)): the Operations desk is sent to «الطلبات الواردة» on Sales' requests.
              {
                path: '/incoming',
                element: (
                  <OpsDeskToIntake source="sales_request">
                    <RequestsPage incoming />
                  </OpsDeskToIntake>
                ),
              },
              {
                element: <RequirePermission resource="sales.pricelist" action="view" />,
                children: [
                  { path: '/sales/pricelist', element: <PriceListPage /> },
                  { path: '/sales/discount-matrix', element: <DiscountMatrixPage /> },
                ],
              },
              {
                element: <RequirePermission resource="sales.quotes" action="view" />,
                children: [
                  { path: '/sales/quotes', element: <QuotesPage /> },
                  { path: '/sales/quotes/:id', element: <QuotePage /> },
                ],
              },
              {
                element: <RequirePermission resource="sales.contracts" action="view" />,
                children: [
                  { path: '/sales/contracts', element: <ContractsPage /> },
                  { path: '/sales/contracts/:id', element: <ContractPage /> },
                ],
              },
              {
                element: <RequirePermission resource="finance.invoices" action="view" />,
                children: [
                  // F5 [DECISIONS §30]: the register moved to Finance; the old addresses redirect with their query.
                  { path: '/sales/invoices', element: <SalesInvoicesRedirect /> },
                  { path: '/sales/invoices/:id', element: <SalesInvoicesRedirect /> },
                  { path: '/finance/invoices', element: <FinInvoicesPage /> },
                  { path: '/finance/invoices/ready', element: <FinInvoicesReadyPage /> },
                  { path: '/finance/invoices/:id', element: <FinInvoicePage /> },
                  { path: '/finance/receipts', element: <FinReceiptsPage /> },
                  { path: '/finance/receipts/new', element: <FinReceiptNewPage /> },
                  { path: '/finance/receipts/other/new', element: <FinOtherReceiptNewPage /> },
                  { path: '/finance/revenue', element: <FinRevenuePage /> },
                  { path: '/finance/receipts/:id', element: <FinReceiptPage /> },
                  { path: '/finance/statement', element: <FinCustomerStatementPage /> },
                  { path: '/finance/ageing', element: <FinAgeingPage /> },
                ],
              },
              // Sales S4 — management and follow-up [SAL §17 المرحلة الرابعة]
              {
                element: <RequirePermission resource="sales.dashboard" action="view" />,
                children: [
                  { path: '/sales/dashboard', element: <SalesDashboardPage /> },
                  { path: '/sales/tasks', element: <SalesTasksPage /> },
                ],
              },
              {
                element: <RequirePermission resource="sales.kpi" action="view" />,
                children: [
                  { path: '/sales/kpi', element: <SalesKpiPage /> },
                  // The invoices and notes behind one «المحقق» figure [SAL §13; DECISIONS §42].
                  { path: '/sales/achieved', element: <SalesAchievedPage /> },
                ],
              },
              {
                element: <RequirePermission resource="sales.targets" action="view" />,
                children: [{ path: '/sales/targets', element: <SalesTargetsPage /> }],
              },
              {
                element: <RequirePermission resource="sales.library" action="view" />,
                children: [{ path: '/sales/library', element: <SalesLibraryPage /> }],
              },
              {
                element: <RequirePermission resource="sales.reports" action="export" />,
                children: [{ path: '/sales/reports', element: <SalesReportsPage /> }],
              },
              // Sustainability SU1 [SUS §5, §6, §9]: initiatives and free destruction requests are opened by Sustainability
              // and by Operations (thin stage); the API decides per record.
              { path: '/sustainability/initiatives', element: <InitiativesPage /> },
              { path: '/sustainability/initiatives/:id', element: <InitiativePage /> },
              { path: '/sustainability/destruction', element: <DestructionRequestsPage /> },
              { path: '/sustainability/destruction/:id', element: <DestructionRequestPage /> },
              // O2 (DECISIONS §28 Q19): the Sustainability queue of Operations is the Operations intake now; old links land there.
              {
                path: '/ops/sustainability',
                element: <Navigate to="/ops/requests?department=sustainability" replace />,
              },
              // SU2 [SUS §10, §11]: the weights form is for logged-in Operations staff (no public link); the API decides.
              {
                element: <RequireGate gate="opsWeights" />,
                children: [{ path: '/ops/weights', element: <DailyWeightsPage /> }],
              },
              { path: '/ops/weights/new', element: <WeightsFormPage /> },
              { path: '/sustainability/reports', element: <SustainabilityReportsPage /> },
              { path: '/finance/sustainability-revenue', element: <RevenuePage finance /> },
              {
                element: <RequirePermission resource="sustainability.impact" action="view" />,
                children: [{ path: '/sustainability/impact', element: <ImpactPage /> }],
              },
              {
                element: <RequirePermission resource="sustainability.dashboard" action="view" />,
                children: [{ path: '/sustainability/dashboard', element: <SustainabilityDashboardPage /> }],
              },
              {
                element: <RequirePermission resource="sustainability.kpi" action="view" />,
                children: [{ path: '/sustainability/targets', element: <SustainabilityTargetsPage /> }],
              },
              {
                element: <RequirePermission resource="sustainability.certificates" action="view" />,
                children: [{ path: '/sustainability/certificates', element: <CertificatesPage /> }],
              },
              // SU4 [SUS §12, §5.5, §4]: volunteering (a linked department opens its opportunities — the API decides),
              // the plan files and the annual sustainability report.
              { path: '/sustainability/volunteering/:id', element: <VolunteeringOpportunityPage /> },
              {
                element: <RequirePermission resource="sustainability.volunteering" action="view" />,
                children: [{ path: '/sustainability/volunteering', element: <VolunteeringPage /> }],
              },
              {
                element: <RequirePermission resource="sustainability.plans" action="view" />,
                children: [{ path: '/sustainability/plans', element: <SustainabilityPlansPage /> }],
              },
              {
                element: <RequirePermission resource="sustainability.reports" action="view" />,
                children: [
                  { path: '/sustainability/annual-report', element: <AnnualReportPage /> },
                  { path: '/sustainability/monthly-report', element: <MonthlyReportPage /> },
                ],
              },
              // SU3 [SUS §2.2]: partnerships, agreements (the executive approves), grants, leads from Customer Service.
              {
                element: <RequirePermission resource="sustainability.partnerships" action="view" />,
                children: [
                  { path: '/sustainability/partnerships', element: <PartnershipsPage /> },
                  { path: '/sustainability/partnerships/:id', element: <PartnershipPage /> },
                ],
              },
              {
                element: <RequirePermission resource="sustainability.agreements" action="view" />,
                children: [{ path: '/sustainability/agreements', element: <AgreementsPage /> }],
              },
              {
                element: <RequirePermission resource="sustainability.grants" action="view" />,
                children: [
                  { path: '/sustainability/grants', element: <GrantsPage /> },
                  { path: '/sustainability/grants/:id', element: <GrantPage /> },
                ],
              },
              {
                element: <RequirePermission resource="sustainability.leads" action="view" />,
                children: [{ path: '/sustainability/leads', element: <SustainabilityLeadsPage /> }],
              },
              {
                element: <RequirePermission resource="sustainability.revenue" action="view" />,
                children: [{ path: '/sustainability/revenue', element: <RevenuePage /> }],
              },
              {
                element: <RequirePermission resource="sustainability.initiatives" action="view" />,
                children: [{ path: '/sustainability', element: <SustainabilityHomePage /> }],
              },
              {
                element: <RequirePermission resource="sustainability.entities" action="view" />,
                children: [
                  { path: '/sustainability/partners', element: <EntitiesPage /> },
                  { path: '/sustainability/partners/:id', element: <EntityPage /> },
                ],
              },
              // Marketing M2 [MKT §8, §10]: expenses and procurement tickets are opened by Marketing and by the
              // receiving departments (Finance, Procurement); the API decides per record.
              {
                element: <RequirePermission resource="marketing.expenses" action="view" />,
                children: [{ path: '/marketing/expenses', element: <ExpensesPage /> }],
              },
              { path: '/marketing/expenses/:id', element: <ExpensePage /> },
              { path: '/marketing/procurement', element: <ProcurementPage /> },
              { path: '/marketing/procurement/:id', element: <TicketPage /> },
              { path: '/incoming/marketing-expenses', element: <ExpensesPage incoming /> },
              { path: '/incoming/marketing-procurement', element: <ProcurementPage incoming /> },
              // Marketing M4 [MKT §7.1]: where a platform sends the manager back after authorizing the link.
              {
                element: <RequirePermission resource="marketing.accounts" action="edit" />,
                children: [{ path: '/marketing/oauth/callback', element: <OAuthCallbackPage /> }],
              },
              // Marketing M3 [MKT §4, §14, MKT-03]
              {
                element: <RequirePermission resource="marketing.leads" action="view" />,
                children: [{ path: '/marketing/leads', element: <MarketingLeadsPage /> }],
              },
              {
                element: <RequirePermission resource="marketing.assets" action="view" />,
                children: [{ path: '/marketing/assets', element: <AssetsPage /> }],
              },
              // Marketing M1 [MKT §17 المخرجات المطلوبة]
              {
                element: <RequirePermission resource="marketing.projects" action="view" />,
                children: [
                  { path: '/marketing', element: <MarketingHomePage /> },
                  { path: '/marketing/projects', element: <ProjectsPage /> },
                  { path: '/marketing/projects/:id', element: <ProjectPage /> },
                  { path: '/marketing/tasks', element: <MarketingTasksPage /> },
                  // MKT-r2 [DECISIONS §25 MKT-r2]: Marketing's own files; the API decides (Marketing uploads, the executive reads).
                  { path: '/marketing/influencers', element: <InfluencersPage /> },
                  { path: '/marketing/social-accounts', element: <SocialAccountsPage /> },
                ],
              },
              {
                element: <RequirePermission resource="marketing.campaigns" action="view" />,
                children: [
                  { path: '/marketing/campaigns', element: <CampaignsPage /> },
                  { path: '/marketing/campaigns/:id', element: <CampaignPage /> },
                ],
              },
              {
                element: <RequirePermission resource="marketing.plans" action="view" />,
                children: [
                  { path: '/marketing/plans', element: <PlansPage /> },
                  { path: '/marketing/plans/:id', element: <PlanPage /> },
                ],
              },
              {
                element: <RequirePermission resource="marketing.content" action="view" />,
                children: [{ path: '/marketing/content', element: <ContentPage /> }],
              },
              {
                element: <RequirePermission resource="marketing.dashboard" action="view" />,
                children: [{ path: '/marketing/dashboard', element: <MarketingDashboardPage /> }],
              },
              {
                element: <RequirePermission resource="marketing.kpi" action="view" />,
                children: [{ path: '/marketing/kpi', element: <MarketingKpiPage /> }],
              },
              {
                element: <RequirePermission resource="marketing.reports" action="export" />,
                children: [{ path: '/marketing/reports', element: <MarketingReportsPage /> }],
              },
              {
                element: <RequirePermission resource="discussions" action="view" />,
                children: [
                  { path: '/discussions', element: <DiscussionsPage /> },
                  { path: '/discussions/:id', element: <DiscussionPage /> },
                ],
              },
              { path: '/cs/refer-lead', element: <ReferLeadPage /> },
              // Customer Service C1 [CS §6.13]: home, unified inbox, conversation, the department's view of the customer file.
              {
                element: <RequirePermission resource="cs.conversations" action="view" />,
                children: [
                  { path: '/cs', element: <CsHomePage /> },
                  { path: '/cs/inbox', element: <InboxPage /> },
                  { path: '/cs/conversations/:id', element: <ConversationPage /> },
                ],
              },
              {
                element: <RequirePermission resource="cs.customers" action="view" />,
                children: [
                  { path: '/cs/customers', element: <CsCustomersPage /> },
                  { path: '/cs/customers/:id', element: <CsCustomerPage /> },
                  // C3 [CS §6.13.1–2, §6.6]: the two customer pages and the share log.
                  { path: '/cs/individuals', element: <CsCustomersKindPage kind="individual" /> },
                  { path: '/cs/organizations', element: <CsCustomersKindPage kind="organization" /> },
                  { path: '/cs/share-log', element: <ShareLogPage /> },
                  { path: '/cs/inactive', element: <InactivePage /> },
                ],
              },
              {
                element: <RequirePermission resource="cs.lists" action="view" />,
                children: [{ path: '/cs/settings', element: <CsSettingsPage /> }],
              },
              // C2 [CS §6.7, §6.8]: the transfer page and «الوارد من خدمة العملاء» serve the receiving departments too — the API decides.
              { path: '/cs/transfers/:id', element: <TransferPage /> },
              // OR7 (DECISIONS §44 Q2 (a)): the Operations desk is sent to «الطلبات الواردة» on the transfers.
              {
                path: '/incoming/cs',
                element: (
                  <OpsDeskToIntake source="cs_transfer">
                    <IncomingTransfersPage />
                  </OpsDeskToIntake>
                ),
              },
              // Operations O1 [OPS §2.1, §7, §8.1; DECISIONS §28]: the desk, field staff and readers — the API decides who sees what.
              { path: '/ops', element: <OpsHomePage /> },
              { path: '/ops/requests', element: <IntakePage /> },
              // QA-c OPS-2 [OPS §7]: one request opens for Operations' readers only (`getJob`); anyone else meets the
              // no-permission page before the page asks, and a link to it is shown as text (guards.tsx `useCanOpen`).
              {
                element: <RequireGate gate="opsReader" />,
                children: [{ path: '/ops/requests/:type/:id', element: <JobPage /> }],
              },
              { path: '/ops/settings', element: <OpsSettingsPage /> },
              // O2 [OPS §2.2, §2.4, §3, §8.2, §8.6, §8.7]
              { path: '/ops/visits', element: <VisitsPage /> },
              { path: '/ops/visits/:id', element: <VisitPage /> },
              { path: '/ops/field', element: <FieldDayPage /> },
              { path: '/ops/calendar', element: <OpsCalendarPage /> },
              { path: '/ops/scrap', element: <ScrapPage /> },
              // O3 [OPS §2.3, §8.3–§8.5]
              { path: '/ops/containers', element: <ContainersPage /> },
              { path: '/ops/containers/labels', element: <LabelsPage /> },
              { path: '/ops/containers/:id', element: <ContainerPage /> },
              { path: '/ops/c/:token', element: <QrLandingPage /> },
              { path: '/ops/scan', element: <ScanPage /> },
              { path: '/ops/vehicles', element: <VehiclesPage /> },
              { path: '/ops/vehicles/:id', element: <VehiclePage /> },
              { path: '/ops/availability', element: <AvailabilityPage /> },
              { path: '/ops/deliveries', element: <DeliveriesPage /> },
              // O4 [OPS §4, §5, §6, §8.8]
              { path: '/ops/finance', element: <FinanceOperationsPage /> },
              {
                element: <RequirePermission resource="ops.dashboard" action="view" />,
                children: [{ path: '/ops/dashboard', element: <OpsDashboardPage /> }],
              },
              {
                element: <RequirePermission resource="ops.reports" action="export" />,
                children: [{ path: '/ops/reports', element: <OpsReportsPage /> }],
              },
              // OR6 [OPS §5, §6; DECISIONS §44 N5]: «التقرير الشهري» — the Operations manager and the executive.
              {
                element: <RequirePermission resource="ops.reports" action="view" />,
                children: [{ path: '/ops/monthly-report', element: <OpsMonthlyReportPage /> }],
              },
              // The policy page: Customer Service reads it, the executive and the system admin change it — the API decides.
              { path: '/cs/share-policy', element: <SharePolicyPage /> },
              // C4 [CS §6.2]: reactivation requests — Customer Service follows them, Marketing answers them; the API decides.
              { path: '/cs/reactivation', element: <ReactivationsPage /> },
              { path: '/cs/reactivation/:id', element: <ReactivationPage /> },
              {
                element: <RequirePermission resource="cs.dashboard" action="view" />,
                children: [{ path: '/cs/dashboard', element: <CsDashboardPage /> }],
              },
              {
                element: <RequirePermission resource="cs.kpi" action="view" />,
                children: [{ path: '/cs/kpi', element: <CsKpiPage /> }],
              },
              {
                element: <RequirePermission resource="cs.reports" action="export" />,
                children: [{ path: '/cs/reports', element: <CsReportsPage /> }],
              },
              {
                element: <RequirePermission resource="cs.transfers" action="view" />,
                children: [{ path: '/cs/transfers', element: <TransfersPage /> }],
              },
              {
                element: <RequirePermission resource="cs.leads" action="view" />,
                children: [{ path: '/cs/leads', element: <CsLeadsPage /> }],
              },
              {
                element: <RequirePermission resource="holidays" action="edit" />,
                children: [{ path: '/admin/holidays', element: <HolidaysPage /> }],
              },
              {
                element: <RequirePermission resource="workflows" action="view" />,
                children: [{ path: '/admin/workflows', element: <WorkflowsPage /> }],
              },
              {
                element: <RequirePermission resource="settings" action="view" />,
                children: [{ path: '/admin/settings', element: <SettingsPage /> }],
              },
              {
                element: <RequirePermission resource="audit" action="view" />,
                children: [{ path: '/admin/audit', element: <AuditPage /> }],
              },
              {
                element: <RequirePermission resource="outbox" action="view" />,
                children: [{ path: '/admin/outbox', element: <OutboxPage /> }],
              },
              // No route matches: the not-found page inside the shell, not the error boundary (QA ERP-029).
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
  },
];
registerPageRoutes(routes);
