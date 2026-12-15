import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  Truck,
  Boxes,
  MapPin,
  ScanLine,
  Briefcase,
  Building2,
  IdCard,
  CalendarDays,
  ClipboardList,
  FileClock,
  Home,
  UserRound,
  Inbox,
  Send,
  FileCheck2,
  LogOut,
  Menu,
  Settings,
  Shield,
  ShieldCheck,
  Users,
  Workflow,
  FileText,
  Newspaper,
  Ticket,
  X,
  KanbanSquare,
  HandCoins,
  Landmark,
  LayoutDashboard,
  Gauge,
  Target,
  ListChecks,
  Library,
  MessagesSquare,
  FileBarChart,
  FileCode2,
  Percent,
  Fingerprint,
  Clock3,
  CalendarRange,
  Palmtree,
  Wallet,
  Award,
  GraduationCap,
  Gavel,
  UserPlus,
  Megaphone,
  FolderKanban,
  ScrollText,
  Images,
  CalendarHeart,
  Leaf,
  Sprout,
  Trash2,
  BarChart3,
  Scale,
  Handshake,
  HandHeart,
  Headphones,
  Contact,
  ArrowLeftRight,
  History,
  UserMinus,
  ShoppingCart, Receipt, LifeBuoy, Laptop, CreditCard, Server, AlertTriangle, Network, FileSignature, ClipboardCheck, ShieldAlert, FilePlus2, Crosshair, Lightbulb, BellRing, PiggyBank } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { usePrefs } from '@/lib/preferences';
import { get } from '@/lib/api';
import { cx } from '@/shared/ui';
import { BrandLockup } from './BrandLockup';

/** RTL application shell: sidebar on the start side, phone-first collapsible (EP §17, golden rule 9). */
export function AppShell() {
  const { t } = useTranslation();
  const { user, logout, can } = useAuth();
  const { calendar, setCalendar } = usePrefs();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const inbox = useQuery({
    queryKey: ['hr-requests', 'inbox', 'count'],
    queryFn: () => get<{ total: number }>('/hr/requests?view=inbox&limit=1', { background: true }),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const unread = useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: () => get<{ unread: number }>('/notifications?limit=1', { background: true }),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  const team = useQuery({
    queryKey: ['team'],
    queryFn: () => get<{ items: unknown[] }>('/hr/team'),
    staleTime: 5 * 60_000,
  });
  // Customer Service users may refer leads to Sales without any Sales grant [SAL §3]; the API decides.
  const crmMeta = useQuery({
    queryKey: ['crm', 'meta'],
    queryFn: () => get<{ canReferLeads: boolean }>('/crm/meta'),
    staleTime: 5 * 60_000,
  });
  // «الطلبات الواردة من المبيعات»: members of Procurement, Finance and Operations [SAL §3 ملاحظة, §19].
  const reqMeta = useQuery({
    queryKey: ['sales', 'requests', 'meta'],
    queryFn: () => get<{ incomingHolders: string[] }>('/sales/requests/meta'),
    staleTime: 5 * 60_000,
  });
  // «المالية» [FIN §12, §14]: one group for the Finance roles; department managers and their delegates see «الطلبات المالية» in it.
  const finMeta = useQuery({
    queryKey: ['finance', 'meta'],
    queryFn: () => get<{ finance: boolean; executive: boolean; reader: boolean; canRaise: boolean; canSend: boolean }>('/finance/meta'),
    staleTime: 60_000,
  });
  const isFinance = !!user?.roles.some((r) => ['finance_staff', 'finance_manager'].includes(r.role));
  // «المشتريات» [PRC §9, §10.1; DECISIONS §31]: Procurement and the executive read the inbox; department managers and
  // their delegates raise «طلب شراء». The API decides; the meta only tells the navigation what to show.
  const prcMeta = useQuery({
    queryKey: ['procurement', 'meta'],
    queryFn: () => get<{ reader: boolean; canRaise: boolean }>('/procurement/meta'),
    staleTime: 60_000,
  });
  // «التقنية» [IT §7; DECISIONS §32]: IT staff, its manager and the executive read the inbox; the API decides.
  const itMeta = useQuery({
    queryKey: ['it', 'meta'],
    queryFn: () => get<{ reader: boolean; staff: boolean; manager: boolean; admin?: boolean }>('/it/meta'),
    staleTime: 60_000,
  });
  // «الشؤون القانونية» [LEG; DECISIONS §33 d]: Legal and the four sending departments; the executive and the admin have no place.
  const legalMeta = useQuery({
    queryKey: ['legal', 'meta'],
    queryFn: () => get<{ place: boolean; officer: boolean; manager: boolean; canSend: boolean }>('/legal/meta'),
    staleTime: 60_000,
  });
  // «الحوكمة والرقابة» [GOV; DECISIONS §34]: Governance and the executive read; anyone responsible for a task answers it.
  const govMeta = useQuery({
    queryKey: ['governance', 'meta'],
    queryFn: () => get<{ member: boolean; manager: boolean; executive: boolean; reader: boolean; targetsReader: boolean }>('/governance/meta'),
    staleTime: 60_000,
  });
  // «تطوير الأعمال» [BD; DECISIONS §35]: BD and the executive read; the door to the other departments is BD's own.
  const bdMeta = useQuery({
    queryKey: ['bd', 'meta'],
    queryFn: () => get<{ member: boolean; manager: boolean; executive: boolean; reader: boolean; door: boolean }>('/bd/meta'),
    staleTime: 60_000,
  });
  const salesItems = [
    { to: '/sales', label: t('nav.salesHome'), icon: HandCoins, show: can('crm.customers', 'view') },
    {
      to: '/sales/dashboard',
      label: t('nav.salesDashboard'),
      icon: LayoutDashboard,
      show: can('sales.dashboard', 'view'),
    },
    {
      to: '/sales/customers',
      label: t('nav.customers'),
      icon: Building2,
      show: can('crm.customers', 'view'),
    },
    {
      to: '/sales/pipeline',
      label: t('nav.pipeline'),
      icon: KanbanSquare,
      show: can('sales.opportunities', 'view'),
    },
    { to: '/sales/leads', label: t('nav.leads'), icon: Inbox, show: can('crm.leads', 'view') },
    {
      to: '/sales/requests',
      label: t('nav.salesRequests'),
      icon: ClipboardList,
      show: can('sales.requests', 'view'),
    },
    {
      to: '/incoming',
      label: t('nav.incomingFromSales'),
      icon: Inbox,
      show: !!reqMeta.data?.incomingHolders.length,
    },
    { to: '/sales/quotes', label: t('nav.quotes'), icon: FileText, show: can('sales.quotes', 'view') },
    {
      to: '/sales/pricelist',
      label: t('nav.pricelist'),
      icon: HandCoins,
      show: can('sales.pricelist', 'view'),
    },
    {
      // Shown to whoever its route admits (sales.pricelist:view); the API narrows the approvals log to the reader's own
      // (ERP-006, accepted as intended — DECISIONS §41.2).
      to: '/sales/discount-matrix',
      label: t('nav.salesDiscountMatrix'),
      icon: Percent,
      show: can('sales.pricelist', 'view'),
    },
    {
      to: '/sales/contracts',
      label: t('nav.contracts'),
      icon: FileCheck2,
      show: can('sales.contracts', 'view'),
    },
    {
      to: '/sales/invoices',
      label: t('nav.invoices'),
      icon: Landmark,
      show: can('finance.invoices', 'view') && !isFinance,
    },
    {
      // Sales reads its own customers' statements (the API narrows them); Finance and the executive find the page under
      // Finance (ERP-007, accepted as intended — DECISIONS §41.2).
      to: '/finance/statement',
      label: t('nav.finCustomerStatement'),
      icon: FileText,
      show: can('finance.invoices', 'view') && !isFinance && !finMeta.data?.executive,
    },
    { to: '/sales/kpi', label: t('nav.salesKpi'), icon: Gauge, show: can('sales.kpi', 'view') },
    { to: '/sales/targets', label: t('nav.salesTargets'), icon: Target, show: can('sales.targets', 'view') },
    {
      to: '/sales/tasks',
      label: t('nav.salesTasks'),
      icon: ListChecks,
      show: can('sales.dashboard', 'view'),
    },
    { to: '/sales/library', label: t('nav.salesLibrary'), icon: Library, show: can('sales.library', 'view') },
    {
      to: '/sales/reports',
      label: t('nav.salesReports'),
      icon: FileBarChart,
      show: can('sales.reports', 'export'),
    },
  ];

  // «التقويم المشترك» for the members of Marketing, Sales and «التنمية» [MKT §9]; the API decides.
  const sharedMeta = useQuery({
    queryKey: ['calendar', 'shared', 'meta'],
    queryFn: () => get<{ member: boolean }>('/calendar/shared/meta'),
    enabled: can('calendar', 'view'),
    staleTime: 5 * 60_000,
  });
  // Marketing M1 [MKT §17]: landing page, projects and campaigns, plans, content, task calendar, dashboard, KPIs, reports.
  // «الوارد من التسويق»: members of Finance and Procurement act on Marketing's expenses and tickets [MKT §8.2, §10.2].
  const mktRequests = useQuery({
    queryKey: ['mkt', 'requests', 'meta'],
    queryFn: () => get<{ incomingHolders: string[] }>('/marketing/requests/meta'),
    staleTime: 5 * 60_000,
  });
  const mktIncoming = mktRequests.data?.incomingHolders ?? [];
  const marketingItems = [
    { to: '/marketing', label: t('nav.mktHome'), icon: Megaphone, show: can('marketing.projects', 'view') },
    {
      to: '/marketing/dashboard',
      label: t('nav.mktDashboard'),
      icon: LayoutDashboard,
      show: can('marketing.dashboard', 'view'),
    },
    {
      to: '/marketing/projects',
      label: t('nav.mktProjects'),
      icon: FolderKanban,
      show: can('marketing.projects', 'view'),
    },
    {
      to: '/marketing/campaigns',
      label: t('nav.mktCampaigns'),
      icon: Megaphone,
      show: can('marketing.campaigns', 'view'),
    },
    { to: '/marketing/plans', label: t('nav.mktPlans'), icon: ScrollText, show: can('marketing.plans', 'view') },
    { to: '/marketing/content', label: t('nav.mktContent'), icon: Images, show: can('marketing.content', 'view') },
    { to: '/marketing/tasks', label: t('nav.mktTasks'), icon: ListChecks, show: can('marketing.projects', 'view') },
    { to: '/marketing/assets', label: t('nav.mktAssets'), icon: Images, show: can('marketing.assets', 'view') },
    { to: '/marketing/leads', label: t('nav.mktLeads'), icon: Send, show: can('marketing.leads', 'view') },
    { to: '/marketing/expenses', label: t('nav.mktExpenses'), icon: Wallet, show: can('marketing.expenses', 'view') },
    { to: '/marketing/procurement', label: t('nav.mktProcurement'), icon: Inbox, show: can('marketing.procurement', 'view') },
    { to: '/incoming/marketing-procurement', label: t('nav.mktIncomingProcurement'), icon: Inbox, show: mktIncoming.length > 0 },
    { to: '/marketing/kpi', label: t('nav.mktKpi'), icon: Gauge, show: can('marketing.kpi', 'view') },
    {
      to: '/marketing/reports',
      label: t('nav.mktReports'),
      icon: FileBarChart,
      show: can('marketing.reports', 'export'),
    },
  ];

  // Customer Service C1 [CS §6.13]: the department's screens; «إحالة عميل محتمل» stays for whoever the API lets refer.
  const csTransfers = useQuery({
    queryKey: ['cs', 'transfers', 'meta'],
    queryFn: () => get<{ receiving: string | null }>('/cs/transfers/meta'),
    staleTime: 5 * 60_000,
  });
  const csMeta = useQuery({
    queryKey: ['cs', 'meta'],
    queryFn: () => get<{ marketing: boolean }>('/cs/meta'),
    staleTime: 5 * 60_000,
  });
  const csItems = [
    { to: '/cs', label: t('nav.csHome'), icon: Headphones, show: can('cs.conversations', 'view') },
    { to: '/cs/dashboard', label: t('nav.csDashboard'), icon: Gauge, show: can('cs.dashboard', 'view') },
    { to: '/cs/inbox', label: t('nav.csInbox'), icon: Inbox, show: can('cs.conversations', 'view') },
    { to: '/cs/transfers', label: t('nav.csTransfers'), icon: ArrowLeftRight, show: can('cs.transfers', 'view') },
    { to: '/cs/leads', label: t('nav.csLeads'), icon: UserPlus, show: can('cs.leads', 'view') },
    { to: '/cs/customers', label: t('nav.csCustomers'), icon: Contact, show: can('cs.customers', 'view') },
    { to: '/cs/individuals', label: t('nav.csIndividuals'), icon: Users, show: can('cs.customers', 'view') },
    { to: '/cs/organizations', label: t('nav.csOrganizations'), icon: Building2, show: can('cs.customers', 'view') },
    { to: '/cs/share-log', label: t('nav.csShareLog'), icon: History, show: can('cs.customers', 'view') },
    { to: '/cs/inactive', label: t('nav.csInactive'), icon: UserMinus, show: can('cs.customers', 'view') },
    // «بالتنسيق مع التسويق» [CS §6.2 step 7]: Customer Service and the members of Marketing.
    { to: '/cs/reactivation', label: t('nav.csReactivation'), icon: Megaphone, show: can('cs.reactivation', 'view') || !!csMeta.data?.marketing },
    { to: '/cs/kpi', label: t('nav.csKpi'), icon: Target, show: can('cs.kpi', 'view') },
    { to: '/cs/reports', label: t('nav.csReports'), icon: FileBarChart, show: can('cs.reports', 'export') },
    { to: '/cs/share-policy', label: t('nav.csSharePolicy'), icon: ShieldCheck, show: can('cs.customers', 'view') || can('settings', 'edit') },
    { to: '/cs/refer-lead', label: t('nav.referLead'), icon: Send, show: !!crmMeta.data?.canReferLeads && !can('crm.leads', 'view') },
    { to: '/cs/settings', label: t('nav.csSettings'), icon: Settings, show: can('cs.lists', 'view') },
    // «الأقسام المستلمة» [CS §6.12]: members of a department Customer Service transfers to.
    { to: '/incoming/cs', label: t('nav.csIncoming'), icon: Inbox, show: !!csTransfers.data?.receiving },
  ];

  // Operations O1 [OPS §7, §8; DECISIONS §28 Q11]: the desk, field staff (their own work) and readers (the executive).
  const opsMeta = useQuery({
    queryKey: ['ops', 'meta'],
    queryFn: () => get<{ member: boolean; desk: boolean; manager: boolean; reader: boolean; finance: boolean }>('/ops/meta'),
    staleTime: 5 * 60_000,
  });
  const opsItems = [
    { to: '/ops', label: t('nav.opsHome'), icon: Truck, show: !!opsMeta.data?.member || !!opsMeta.data?.reader },
    { to: '/ops/dashboard', label: t('nav.opsDashboard'), icon: Gauge, show: can('ops.dashboard', 'view') },
    { to: '/ops/field', label: t('nav.opsField'), icon: CalendarDays, show: !!opsMeta.data?.member },
    { to: '/ops/requests', label: t('nav.opsRequests'), icon: Inbox, show: !!opsMeta.data?.reader },
    { to: '/ops/visits', label: t('nav.opsVisits'), icon: ClipboardList, show: !!opsMeta.data?.reader },
    { to: '/ops/calendar', label: t('nav.opsCalendar'), icon: CalendarDays, show: !!opsMeta.data?.member || !!opsMeta.data?.reader },
    { to: '/ops/scrap', label: t('nav.opsScrap'), icon: Inbox, show: !!opsMeta.data?.reader },
    { to: '/ops/deliveries', label: t('nav.opsDeliveries'), icon: Truck, show: !!opsMeta.data?.reader },
    { to: '/ops/containers', label: t('nav.opsContainers'), icon: Boxes, show: !!opsMeta.data?.reader },
    { to: '/ops/vehicles', label: t('nav.opsVehicles'), icon: Truck, show: !!opsMeta.data?.reader },
    { to: '/ops/availability', label: t('nav.opsAvailability'), icon: MapPin, show: !!opsMeta.data?.reader },
    { to: '/ops/scan', label: t('nav.opsScan'), icon: ScanLine, show: !!opsMeta.data?.member },
    { to: '/ops/reports', label: t('nav.opsReports'), icon: FileBarChart, show: can('ops.reports', 'export') },
    // §4: «العمليات المنفذة» for Finance (weights and documents, no amount).
    // O2 (Q8, Q19): the weights form and the daily report moved from the Sustainability group.
    { to: '/ops/weights/new', label: t('nav.susWeightsForm'), icon: Scale, show: !!opsMeta.data?.desk },
    { to: '/ops/weights', label: t('nav.susWeightsDaily'), icon: ClipboardList, show: !!opsMeta.data?.reader },
    { to: '/ops/settings', label: t('nav.opsSettings'), icon: Settings, show: !!opsMeta.data?.desk },
  ];

  // Sustainability SU1 [SUS §5, §13]: the department's screens; «الوارد من التنمية المستدامة» for members of Operations.
  const susMeta = useQuery({
    queryKey: ['sus', 'meta'],
    queryFn: () => get<{ operations: boolean; finance: boolean }>('/sustainability/meta'),
    staleTime: 5 * 60_000,
  });
  const sustainabilityItems = [
    { to: '/sustainability', label: t('nav.susHome'), icon: Leaf, show: can('sustainability.initiatives', 'view') },
    { to: '/sustainability/initiatives', label: t('nav.susInitiatives'), icon: Sprout, show: can('sustainability.initiatives', 'view') },
    { to: '/sustainability/destruction', label: t('nav.susDestruction'), icon: Trash2, show: can('sustainability.destruction', 'view') },
    { to: '/sustainability/partnerships', label: t('nav.susPartnerships'), icon: Handshake, show: can('sustainability.partnerships', 'view') },
    { to: '/sustainability/agreements', label: can('sustainability.agreements', 'approve') ? t('nav.susAgreementApprovals') : t('nav.susAgreements'), icon: ScrollText, show: can('sustainability.agreements', 'view') },
    { to: '/sustainability/grants', label: t('nav.susGrants'), icon: HandCoins, show: can('sustainability.grants', 'view') },
    { to: '/sustainability/leads', label: t('nav.susLeads'), icon: Send, show: can('sustainability.leads', 'view') },
    { to: '/sustainability/partners', label: t('nav.susEntities'), icon: Building2, show: can('sustainability.entities', 'view') },
    { to: '/sustainability/volunteering', label: t('nav.susVolunteering'), icon: HandHeart, show: can('sustainability.volunteering', 'view') },
    { to: '/sustainability/plans', label: t('nav.susPlans'), icon: ScrollText, show: can('sustainability.plans', 'view') },
    { to: '/sustainability/annual-report', label: t('nav.susAnnualReport'), icon: FileText, show: can('sustainability.reports', 'view') },
    { to: '/sustainability/dashboard', label: t('nav.susDashboard'), icon: Gauge, show: can('sustainability.dashboard', 'view') },
    { to: '/sustainability/reports', label: t('nav.susReports'), icon: BarChart3, show: can('sustainability.receipts', 'view') },
    { to: '/sustainability/impact', label: t('nav.susImpact'), icon: Leaf, show: can('sustainability.impact', 'view') },
    { to: '/sustainability/certificates', label: t('nav.susCertificates'), icon: Award, show: can('sustainability.certificates', 'view') },
    { to: '/sustainability/revenue', label: t('nav.susRevenue'), icon: Wallet, show: can('sustainability.revenue', 'view') },
  ];

  const itItems = [
    { to: '/it', label: t('nav.itDashboard'), icon: LayoutDashboard, show: !!itMeta.data?.reader || !!itMeta.data?.admin },
    { to: '/it/support', label: t('nav.itSupport'), icon: LifeBuoy, show: !!itMeta.data?.reader },
    // HR's thin stage on the end of service (H3b), now under «التقنية» beside the inbox that also lists it.
    { to: '/it/assets', label: t('nav.itAssets'), icon: Laptop, show: !!itMeta.data?.reader },
    { to: '/it/subscriptions', label: t('nav.itSubscriptions'), icon: CreditCard, show: !!itMeta.data?.reader },
    { to: '/it/projects', label: t('nav.itProjects'), icon: FolderKanban, show: !!itMeta.data?.reader },
    { to: '/it/systems', label: t('nav.itSystems'), icon: Server, show: !!itMeta.data?.reader },
    { to: '/it/outages', label: t('nav.itOutages'), icon: AlertTriangle, show: !!itMeta.data?.reader },
    { to: '/it/infrastructure', label: t('nav.itInfrastructure'), icon: Network, show: !!itMeta.data?.reader },
    { to: '/it/contracts', label: t('nav.itContracts'), icon: FileSignature, show: !!itMeta.data?.reader },
    { to: '/it/security', label: t('nav.itSecurity'), icon: ShieldCheck, show: !!itMeta.data?.reader || !!itMeta.data?.admin },
    { to: '/it/reports', label: t('nav.itReports'), icon: BarChart3, show: !!itMeta.data?.reader },
    { to: '/it/offboarding', label: t('nav.itOffboarding'), icon: LogOut, show: can('it.offboarding', 'view') },
    { to: '/it/settings', label: t('nav.itSettings'), icon: Settings, show: !!itMeta.data?.reader },
  ];
  const legalItems = [
    { to: '/legal', label: t('nav.legalSummary'), icon: LayoutDashboard, show: !!legalMeta.data?.place },
    { to: '/legal/requests', label: t('nav.legalRequests'), icon: Scale, show: !!legalMeta.data?.place },
    { to: '/legal/requests/new', label: t('nav.legalNew'), icon: FileText, show: !!legalMeta.data?.canSend },
    { to: '/legal/outbox', label: t('nav.legalOutbox'), icon: Send, show: !!legalMeta.data?.officer },
    { to: '/legal/unmatched', label: t('nav.legalUnmatched'), icon: Inbox, show: !!legalMeta.data?.officer },
    { to: '/legal/reports', label: t('nav.legalReports'), icon: BarChart3, show: !!legalMeta.data?.officer },
    { to: '/legal/settings', label: t('nav.legalSettings'), icon: Settings, show: !!legalMeta.data?.officer },
  ];
  const govItems = [
    { to: '/governance', label: t('nav.govHome'), icon: LayoutDashboard, show: !!govMeta.data?.reader },
    { to: '/governance/compliance', label: t('nav.govCompliance'), icon: ShieldCheck, show: !!govMeta.data?.reader },
    { to: '/governance/departments', label: t('nav.govDepartments'), icon: Building2, show: !!govMeta.data?.reader },
    { to: '/governance/employees', label: t('nav.govEmployees'), icon: Users, show: !!govMeta.data?.reader },
    { to: '/governance/tasks', label: t('nav.govTasks'), icon: ListChecks, show: !!govMeta.data?.reader },
    { to: '/governance/tasks/new', label: t('nav.govNewTask'), icon: FileText, show: !!govMeta.data?.member },
    { to: '/governance/notices', label: t('nav.govNotices'), icon: Megaphone, show: !!govMeta.data?.reader },
    { to: '/governance/notices/new', label: t('nav.govNewNotice'), icon: Send, show: !!govMeta.data?.member },
    { to: '/governance/notes', label: t('nav.govNotes'), icon: ShieldAlert, show: !!govMeta.data },
    { to: '/governance/notes/new', label: t('nav.govNewNote'), icon: FilePlus2, show: !!govMeta.data?.member },
    { to: '/governance/targets', label: t('nav.govTargets'), icon: Target, show: !!govMeta.data?.targetsReader },
    { to: '/governance/targets/new', label: t('nav.govNewTarget'), icon: Crosshair, show: !!govMeta.data?.member },
    { to: '/governance/my-tasks', label: t('nav.govMyTasks'), icon: ClipboardCheck, show: !!govMeta.data },
    { to: '/governance/my-notices', label: t('nav.govMyNotices'), icon: Bell, show: !!govMeta.data },
    { to: '/governance/log', label: t('nav.govLog'), icon: History, show: !!govMeta.data?.reader },
    { to: '/governance/settings', label: t('nav.govSettings'), icon: Settings, show: !!govMeta.data?.reader },
  ];
  const bdItems = [
    { to: '/bd', label: t('nav.bdHome'), icon: LayoutDashboard, show: !!bdMeta.data?.reader },
    { to: '/bd/targets', label: t('nav.bdTargets'), icon: Target, show: !!bdMeta.data?.reader },
    { to: '/bd/analysis', label: t('nav.bdAnalysis'), icon: BarChart3, show: !!bdMeta.data?.reader },
    { to: '/bd/kpi', label: t('nav.bdKpi'), icon: Gauge, show: !!bdMeta.data?.reader },
    { to: '/bd/alerts', label: t('nav.bdAlerts'), icon: BellRing, show: !!bdMeta.data?.reader },
    { to: '/bd/projects', label: t('nav.bdProjects'), icon: FolderKanban, show: !!bdMeta.data?.reader },
    { to: '/bd/plans', label: t('nav.bdPlans'), icon: ClipboardCheck, show: !!bdMeta.data?.reader },
    { to: '/bd/improvements', label: t('nav.bdImprovements'), icon: Lightbulb, show: !!bdMeta.data?.reader },
    { to: '/bd/risks', label: t('nav.bdRisks'), icon: ShieldAlert, show: !!bdMeta.data?.reader },
    { to: '/bd/recommendations', label: t('nav.bdRecommendations'), icon: FileText, show: !!bdMeta.data?.reader },
    { to: '/bd/growth', label: t('nav.bdGrowth'), icon: Crosshair, show: !!bdMeta.data?.reader },
    { to: '/bd/archive', label: t('nav.bdArchive'), icon: FilePlus2, show: !!bdMeta.data?.reader },
    { to: '/legal/requests', label: t('nav.bdLegal'), icon: ShieldAlert, show: !!bdMeta.data?.member },
    { to: '/bd/tasks', label: t('nav.bdTasks'), icon: ListChecks, show: !!bdMeta.data?.reader },
    { to: '/bd/notices', label: t('nav.bdNotices'), icon: Megaphone, show: !!bdMeta.data?.reader },
    { to: '/bd/my-notices', label: t('nav.bdMyNotices'), icon: Bell, show: !!bdMeta.data },
    { to: '/bd/departments', label: t('nav.bdDepartments'), icon: Building2, show: !!bdMeta.data?.door },
    { to: '/bd/employees', label: t('nav.bdEmployees'), icon: Users, show: !!bdMeta.data?.door },
    { to: '/bd/log', label: t('nav.bdLog'), icon: History, show: !!bdMeta.data?.reader },
    { to: '/bd/savings', label: t('nav.bdSavings'), icon: PiggyBank, show: !!bdMeta.data?.reader },
    { to: '/bd/settings', label: t('nav.bdSettings'), icon: Settings, show: !!bdMeta.data?.reader },
  ];
  const procurementItems = [
    { to: '/procurement/dashboard', label: t('nav.prcDashboard'), icon: LayoutDashboard, show: !!prcMeta.data?.reader },
    { to: '/procurement/requests', label: t('nav.prcInbox'), icon: Inbox, show: !!prcMeta.data?.reader },
    { to: '/purchase-requests', label: t('nav.prcRequests'), icon: ShoppingCart, show: !!prcMeta.data?.canRaise || !!prcMeta.data?.reader },
    { to: '/procurement/to-finance', label: t('nav.prcToFinance'), icon: Send, show: !!prcMeta.data?.reader },
    { to: '/procurement/supply', label: t('nav.prcSupply'), icon: Truck, show: !!prcMeta.data?.reader },
    { to: '/procurement/invoices', label: t('nav.prcInvoices'), icon: Receipt, show: !!prcMeta.data?.reader },
    // Finance reads the suppliers as Procurement sees them and decides «طلب إضافة مورد» (Q8).
    { to: '/procurement/suppliers', label: t('nav.prcSuppliers'), icon: Building2, show: !!prcMeta.data?.reader || isFinance },
    { to: '/procurement/supplier-requests', label: t('nav.prcSupplierRequests'), icon: UserPlus, show: !!prcMeta.data?.reader || isFinance },
    { to: '/procurement/reports', label: t('nav.prcReports'), icon: FileBarChart, show: can('procurement.reports', 'view') },
    { to: '/procurement/settings', label: t('nav.prcSettings'), icon: Settings, show: !!prcMeta.data?.reader },
  ];

  const financeItems = [
    { to: '/finance', label: t('nav.finDashboard'), icon: LayoutDashboard, show: !!finMeta.data?.reader || !!finMeta.data?.canRaise },
    { to: '/finance/inbox', label: t('nav.finInbox'), icon: Inbox, show: !!finMeta.data?.reader },
    { to: '/bd/savings', label: t('nav.bdSavings'), icon: PiggyBank, show: isFinance },
    { to: '/finance/payables', label: t('nav.finPayables'), icon: Wallet, show: !!finMeta.data?.reader },
    { to: '/finance/payments', label: t('nav.finPayments'), icon: Wallet, show: !!finMeta.data?.reader },
    { to: '/finance/expenses', label: t('nav.finExpenses'), icon: FileText, show: !!finMeta.data?.reader },
    { to: '/finance/custodies', label: t('nav.finCustodies'), icon: Wallet, show: !!finMeta.data?.canRaise || !!finMeta.data?.reader },
    { to: '/financial-requests', label: t('nav.finRequests'), icon: Wallet, show: !!finMeta.data?.canRaise || !!finMeta.data?.reader },
    { to: '/financial-requests/statements', label: t('nav.finStatements'), icon: FileText, show: !!finMeta.data?.canRaise || !!finMeta.data?.reader },
    { to: '/financial-requests/delegates', label: t('nav.finDelegates'), icon: Users, show: !!finMeta.data?.canSend },
    { to: '/finance/parties', label: t('nav.finParties'), icon: Building2, show: can('parties', 'view') && (isFinance || !!finMeta.data?.executive) },
    { to: '/finance/invoices', label: t('nav.finInvoices'), icon: Landmark, show: can('finance.invoices', 'view') && isFinance },
    { to: '/finance/invoices/ready', label: t('nav.finInvoicesReady'), icon: Inbox, show: can('finance.invoices', 'create') && isFinance },
    // F6 [DECISIONS §30 Q5, Q13]: the receipts ledger for Finance and the executive; statement and ageing for them too —
    // Sales reaches its own customers' statement from the customer file.
    { to: '/finance/receipts', label: t('nav.finReceipts'), icon: Wallet, show: isFinance || !!finMeta.data?.executive },
    { to: '/finance/revenue', label: t('nav.finRevenue'), icon: Landmark, show: isFinance || !!finMeta.data?.executive },
    { to: '/finance/statement', label: t('nav.finCustomerStatement'), icon: FileText, show: can('finance.invoices', 'view') && (isFinance || !!finMeta.data?.executive) },
    { to: '/finance/ageing', label: t('nav.finAgeing'), icon: FileText, show: can('finance.invoices', 'view') && (isFinance || !!finMeta.data?.executive) },
    { to: '/incoming/marketing-expenses', label: t('nav.mktIncomingExpenses'), icon: Wallet, show: mktIncoming.includes('finance') },
    { to: '/finance/sustainability-revenue', label: t('nav.susFinanceRevenue'), icon: Wallet, show: !!susMeta.data?.finance },
    { to: '/ops/finance', label: t('nav.opsFinance'), icon: Wallet, show: !!opsMeta.data?.finance },
    { to: '/finance/payroll', label: t('nav.financePayroll'), icon: Wallet, show: can('finance.payroll', 'view') },
    { to: '/finance/settlements', label: t('nav.financeSettlements'), icon: Wallet, show: can('finance.settlements', 'view') },
    { to: '/finance/reports', label: t('nav.finReports'), icon: FileText, show: (can('finance.reports', 'view') || can('finance.revenueReports', 'view')) && can('exports', 'create') },
    { to: '/finance/archive', label: t('nav.finArchive'), icon: FileText, show: !!finMeta.data?.reader || !!finMeta.data?.canRaise },
    { to: '/finance/ledger-exports', label: t('nav.finLedgerExports'), icon: FileText, show: !!finMeta.data?.finance },
    { to: '/finance/settings', label: t('nav.finSettings'), icon: Settings, show: !!finMeta.data?.finance || !!finMeta.data?.executive },
  ];

  const items = [
    { to: '/', label: t('nav.dashboard'), icon: Home, show: true },
    { to: '/me/profile', label: t('nav.profile'), icon: UserRound, show: true },
    { to: '/me/requests', label: t('nav.myRequests'), icon: Send, show: can('hr.requests', 'create') },
    // «الحضور والانصراف» for every employee with a file [HR §3.4 ثالثاً]; the team view for direct managers.
    { to: '/me/attendance', label: t('nav.attendance'), icon: Fingerprint, show: can('hr.attendance', 'create') },
    { to: '/manager/attendance', label: t('nav.teamAttendance'), icon: Clock3, show: !!team.data?.items.length },
    // H3a [HR §3.6.9, §3.7, §3.8]: own payslips, own performance and training; the manager's appraisals.
    { to: '/me/payslips', label: t('nav.myPayslips'), icon: Wallet, show: can('hr.payslips', 'view') },
    { to: '/me/performance', label: t('nav.myPerformance'), icon: Award, show: can('hr.goals', 'view') },
    { to: '/me/training', label: t('nav.myTraining'), icon: GraduationCap, show: can('hr.training', 'view') },
    { to: '/me/offboarding', label: t('nav.myOffboarding'), icon: LogOut, show: can('hr.offboarding', 'create') },
    { to: '/manager/appraisals', label: t('nav.teamAppraisals'), icon: Award, show: !!team.data?.items.length },
    { to: '/me/tickets', label: t('nav.myTickets'), icon: Ticket, show: can('tickets', 'view') },
    { to: '/manager/requests', label: t('nav.teamRequests'), icon: Inbox, show: !!inbox.data?.total },
    { to: '/manager/team', label: t('nav.team'), icon: Users, show: !!team.data?.items.length },
    {
      to: '/manager/dashboard',
      label: t('nav.managerDashboard'),
      icon: Home,
      show: !!team.data?.items.length,
    },
    { to: '/tasks', label: t('nav.tasks'), icon: ClipboardList, show: can('tasks', 'view') },
    { to: '/tasks/board', label: t('nav.taskBoard'), icon: ClipboardList, show: can('tasks', 'create') },
    { to: '/calendar', label: t('nav.calendar'), icon: CalendarDays, show: can('calendar', 'view') },
    {
      to: '/calendar/shared',
      label: t('nav.sharedCalendar'),
      icon: CalendarHeart,
      show: !!sharedMeta.data?.member || can('marketing.plans', 'approve'),
    },
    {
      to: '/discussions',
      label: t('nav.discussions'),
      icon: MessagesSquare,
      show: can('discussions', 'view'),
    },
    { to: '/me/reports', label: t('nav.myReports'), icon: FileText, show: can('hr.reports', 'view') },
    { to: '/news', label: t('nav.news'), icon: Newspaper, show: can('news', 'view') },
    { to: '/notifications', label: t('nav.notifications'), icon: Bell, show: true },
    { to: '/me/security', label: t('nav.security'), icon: ShieldCheck, show: true },
  ];
  const seesAllEmployees =
    can('hr.employees', 'view') && user?.permissions.find((p) => p.resource === 'hr.employees')?.scope === 'all';
  const hrItems = [
    {
      // «واجهة رئيسية لقسم الموارد البشرية» [HR §9.1]: HR officers and managers (who may approve requests or create files).
      to: '/hr',
      label: t('nav.hrHome'),
      icon: Home,
      show: seesAllEmployees && (can('hr.requests', 'approve') || can('hr.employees', 'create')),
    },
    {
      to: '/hr/employees',
      label: t('nav.employees'),
      icon: IdCard,
      show:
        can('hr.employees', 'view') &&
        (can('hr.employees', 'create') ||
          can('hr.employees', 'export') ||
          user?.roles.some((r) => r.role === 'department_manager' || r.role === 'executive')),
    },
    {
      to: '/hr/dashboard',
      label: t('nav.hrDashboard'),
      icon: Home,
      // Same rule the API applies to the dashboard (review H5): whoever sees all employees.
      show:
        can('hr.employees', 'view') &&
        user?.permissions.find((p) => p.resource === 'hr.employees')?.scope === 'all',
    },
    {
      // «واجهة الهيكل التنظيمي» [HR §9.2]: anyone who may see employee files; the tree is limited to their scope.
      to: '/hr/org-chart',
      label: t('nav.orgChart'),
      icon: Building2,
      show:
        can('hr.employees', 'view') &&
        (can('hr.employees', 'create') ||
          user?.roles.some((r) => r.role === 'department_manager' || r.role === 'executive')),
    },
    {
      to: '/hr/export',
      label: t('nav.export'),
      icon: FileText,
      show: can('hr.employees', 'export'),
    },
    {
      to: '/hr/requests',
      label: t('nav.hrRequests'),
      icon: Inbox,
      show: can('hr.requests', 'approve'),
    },
    {
      to: '/hr/secondments',
      label: t('nav.secondments'),
      icon: Briefcase,
      show: can('hr.employees', 'create'),
    },
    // H2 [HR §3.4, §3.5.1]: HR's attendance log, the shifts and the leave balances (department managers read-only).
    {
      to: '/hr/attendance',
      label: t('nav.hrAttendance'),
      icon: Clock3,
      show: can('hr.attendance', 'view') && (user?.permissions.find((p) => p.resource === 'hr.attendance')?.scope ?? 'own') !== 'own',
    },
    {
      to: '/hr/shifts',
      label: t('nav.shifts'),
      icon: CalendarRange,
      show: can('hr.shifts', 'create'),
    },
    {
      to: '/hr/leave',
      label: t('nav.leave'),
      icon: Palmtree,
      show: can('hr.leave', 'view') && (user?.permissions.find((p) => p.resource === 'hr.leave')?.scope ?? 'own') !== 'own',
    },
    // H3a [HR §3.6–3.8]
    { to: '/hr/payroll', label: t('nav.payroll'), icon: Wallet, show: can('hr.payroll', 'view') },
    {
      to: '/hr/performance',
      label: t('nav.performance'),
      icon: Award,
      show: can('hr.appraisals', 'view') && (user?.permissions.find((p) => p.resource === 'hr.appraisals')?.scope ?? 'own') !== 'own' && !!user?.roles.some((r) => ['hr_officer', 'hr_manager', 'executive'].includes(r.role)),
    },
    {
      to: '/hr/discipline',
      label: t('nav.discipline'),
      icon: Gavel,
      show: can('hr.discipline', 'create') || (can('hr.discipline', 'view') && (user?.permissions.find((p) => p.resource === 'hr.discipline')?.scope ?? 'own') === 'all'),
    },
    // H3b [HR §3.2, §3.10]: recruitment for HR and department managers; end of service for HR; the IT and Finance thin stages.
    {
      to: '/hr/recruitment',
      label: t('nav.recruitment'),
      icon: UserPlus,
      show: can('hr.recruitment', 'create') || (can('hr.recruitment', 'view') && (user?.permissions.find((p) => p.resource === 'hr.recruitment')?.scope ?? 'own') !== 'own'),
    },
    {
      to: '/hr/offboarding',
      label: t('nav.offboarding'),
      icon: LogOut,
      show: can('hr.offboarding', 'view') && (user?.permissions.find((p) => p.resource === 'hr.offboarding')?.scope ?? 'own') !== 'own',
    },
    {
      to: '/hr/training',
      label: t('nav.training'),
      icon: GraduationCap,
      show: can('hr.training', 'view') && (user?.permissions.find((p) => p.resource === 'hr.training')?.scope ?? 'own') !== 'own',
    },
    {
      to: '/hr/profile-changes',
      label: t('nav.profileChanges'),
      icon: FileCheck2,
      show: (user?.permissions.find((p) => p.resource === 'hr.profile_changes')?.scope ?? 'own') !== 'own',
    },
  ];
  const admin = [
    { to: '/admin/users', label: t('nav.users'), icon: Users, show: can('users', 'view') },
    { to: '/admin/roles', label: t('nav.roles'), icon: Shield, show: can('roles', 'view') },
    {
      to: '/admin/departments',
      label: t('nav.departments'),
      icon: Building2,
      show: can('org.departments', 'edit'),
    },
    { to: '/admin/branches', label: t('nav.branches'), icon: Building2, show: can('org.branches', 'edit') },
    { to: '/admin/units', label: t('nav.units'), icon: Building2, show: can('org.units', 'edit') },
    {
      to: '/admin/positions',
      label: t('nav.positions'),
      icon: Briefcase,
      show: can('org.positions', 'edit'),
    },
    { to: '/admin/holidays', label: t('nav.holidays'), icon: CalendarDays, show: can('holidays', 'edit') },
    { to: '/admin/workflows', label: t('nav.workflows'), icon: Workflow, show: can('workflows', 'view') },
    { to: '/admin/settings', label: t('nav.settings'), icon: Settings, show: can('settings', 'view') },
    { to: '/admin/audit', label: t('nav.audit'), icon: FileClock, show: can('audit', 'view') },
    { to: '/admin/outbox', label: t('nav.outbox'), icon: Send, show: can('outbox', 'view') },
    // Server-rendered API document [SAL §18 (20)]; a plain link, not a client route.
    { to: '/api/v1/docs', label: t('nav.apiDocs'), icon: FileCode2, show: can('api.docs', 'view') },
  ];

  const link = (to: string, label: string, Icon: typeof Home) =>
    to.startsWith('/api/') ? (
      <a
        key={to}
        href={to}
        target="_blank"
        rel="noreferrer"
        className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-100"
      >
        <Icon className="size-5 shrink-0" aria-hidden />
        <span>{label}</span>
      </a>
    ) : (
      <NavLink
        key={to}
        to={to}
        end={to === '/'}
        onClick={() => setOpen(false)}
        className={({ isActive }) =>
          cx(
            'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition',
            isActive ? 'bg-brand-50 text-brand-800' : 'text-slate-700 hover:bg-slate-100',
          )
        }
      >
        <Icon className="size-5 shrink-0" aria-hidden />
        <span>{label}</span>
      </NavLink>
    );

  const sidebar = (
    <nav className="flex h-full flex-col gap-1 p-3" aria-label={t('nav.mainMenu')}>
      <div className="mb-3 flex items-center justify-between px-2 py-1">
        <BrandLockup className="h-9 w-auto min-w-0 max-w-full object-contain" />
        <button
          className="rounded-md p-1 text-slate-500 lg:hidden"
          onClick={() => setOpen(false)}
          aria-label={t('actions.close')}
        >
          <X className="size-5" />
        </button>
      </div>
      {items.filter((i) => i.show).map((i) => link(i.to, i.label, i.icon))}
      {salesItems.some((a) => a.show) && (
        <>
          <div className="mt-4 mb-1 px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
            {t('nav.sales')}
          </div>
          {salesItems.filter((i) => i.show).map((i) => link(i.to, i.label, i.icon))}
        </>
      )}
      {marketingItems.some((a) => a.show) && (
        <>
          <div className="mt-4 mb-1 px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
            {t('nav.marketing')}
          </div>
          {marketingItems.filter((i) => i.show).map((i) => link(i.to, i.label, i.icon))}
        </>
      )}
      {sustainabilityItems.some((a) => a.show) && (
        <>
          <div className="mt-4 mb-1 px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
            {t('nav.sustainability')}
          </div>
          {sustainabilityItems.filter((i) => i.show).map((i) => link(i.to, i.label, i.icon))}
        </>
      )}
      {opsItems.some((a) => a.show) && (
        <>
          <div className="mt-4 mb-1 px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
            {t('nav.operations')}
          </div>
          {opsItems.filter((i) => i.show).map((i) => link(i.to, i.label, i.icon))}
        </>
      )}
      {csItems.some((a) => a.show) && (
        <>
          <div className="mt-4 mb-1 px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
            {t('nav.customerService')}
          </div>
          {csItems.filter((i) => i.show).map((i) => link(i.to, i.label, i.icon))}
        </>
      )}
      {procurementItems.some((a) => a.show) && (
        <>
          <div className="mt-4 mb-1 px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
            {t('nav.procurement')}
          </div>
          {procurementItems.filter((i) => i.show).map((i) => link(i.to, i.label, i.icon))}
        </>
      )}
      {itItems.some((a) => a.show) && (
        <>
          <div className="mt-4 mb-1 px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
            {t('nav.it')}
          </div>
          {itItems.filter((i) => i.show).map((i) => link(i.to, i.label, i.icon))}
        </>
      )}
      {legalItems.some((a) => a.show) && (
        <>
          <div className="mt-4 mb-1 px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
            {t('nav.legal')}
          </div>
          {legalItems.filter((i) => i.show).map((i) => link(i.to, i.label, i.icon))}
        </>
      )}
      {govItems.some((a) => a.show) && (
        <>
          <div className="mt-4 mb-1 px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
            {t('nav.governance')}
          </div>
          {govItems.filter((i) => i.show).map((i) => link(i.to, i.label, i.icon))}
        </>
      )}
      {bdItems.some((a) => a.show) && (
        <>
          <div className="mt-4 mb-1 px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
            {t('nav.bd')}
          </div>
          {bdItems.filter((i) => i.show).map((i) => link(i.to, i.label, i.icon))}
        </>
      )}
      {financeItems.some((a) => a.show) && (
        <>
          <div className="mt-4 mb-1 px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
            {t('nav.finance')}
          </div>
          {financeItems.filter((i) => i.show).map((i) => link(i.to, i.label, i.icon))}
        </>
      )}
      {hrItems.some((a) => a.show) && (
        <>
          <div className="mt-4 mb-1 px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
            {t('nav.hr')}
          </div>
          {hrItems.filter((i) => i.show).map((i) => link(i.to, i.label, i.icon))}
        </>
      )}
      {admin.some((a) => a.show) && (
        <>
          <div className="mt-4 mb-1 px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">
            {t('nav.admin')}
          </div>
          {admin.filter((i) => i.show).map((i) => link(i.to, i.label, i.icon))}
        </>
      )}
      <div className="mt-auto border-t border-slate-200 pt-3">
        <div className="truncate px-3 text-sm font-medium text-slate-800">{user?.displayNameAr}</div>
        <div className="truncate px-3 text-xs text-slate-500">{user?.email}</div>
        <button
          onClick={() => logout().then(() => nav('/login'))}
          className="mt-2 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-100"
        >
          <LogOut className="size-5" aria-hidden />
          {t('actions.logout')}
        </button>
      </div>
    </nav>
  );

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="hidden border-e border-slate-200 bg-white lg:block">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden" onClick={() => setOpen(false)}>
          <aside className="h-full w-72 max-w-[85vw] bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
            {sidebar}
          </aside>
        </div>
      )}
      <div className="flex min-h-dvh min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-slate-200 bg-white/90 px-3 py-2 backdrop-blur sm:px-5">
          <button
            className="rounded-md p-2 text-slate-600 lg:hidden"
            onClick={() => setOpen(true)}
            aria-label={t('nav.openMenu')}
          >
            <Menu className="size-5" />
          </button>
          <BrandLockup className="h-9 w-auto min-w-0 max-w-full object-contain lg:hidden" />
          <div className="ms-auto flex items-center gap-1 sm:gap-2">
            <div
              className="flex rounded-lg border border-slate-200 p-0.5 text-xs"
              role="group"
              aria-label={t('nav.calendarKind')}
            >
              {(['gregorian', 'hijri'] as const).map((c) => (
                <button
                  key={c}
                  onClick={() => setCalendar(c)}
                  className={cx(
                    'rounded-md px-2.5 py-1.5',
                    calendar === c ? 'bg-brand-700 text-white' : 'text-slate-600',
                  )}
                >
                  {c === 'gregorian' ? t('common.calendarG') : t('common.calendarH')}
                </button>
              ))}
            </div>
            <NavLink
              to="/notifications"
              className="relative rounded-md p-2 text-slate-600 hover:bg-slate-100"
              aria-label={t('nav.notifications')}
            >
              <Bell className="size-5" />
              {!!unread.data?.unread && (
                <span className="absolute -top-0.5 -end-0.5 min-w-5 rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-5 text-white">
                  {unread.data.unread > 99 ? '99+' : unread.data.unread}
                </span>
              )}
            </NavLink>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 sm:px-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
