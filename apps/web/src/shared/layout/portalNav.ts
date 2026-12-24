import type { LucideIcon } from 'lucide-react';
import {
  AlertTriangle,
  ArrowLeftRight,
  AtSign,
  Award,
  BarChart3,
  Bell,
  BellRing,
  Boxes,
  Briefcase,
  Building2,
  CalendarDays,
  CalendarHeart,
  CalendarRange,
  ClipboardCheck,
  ClipboardList,
  Clock3,
  Contact,
  CreditCard,
  Crosshair,
  FileBarChart,
  FileCheck2,
  FileClock,
  FileCode2,
  FilePlus2,
  FileSignature,
  FileText,
  FolderKanban,
  Gauge,
  Gavel,
  GraduationCap,
  HandCoins,
  HandHeart,
  Handshake,
  Hash,
  Headphones,
  History,
  Home,
  Hourglass,
  IdCard,
  Images,
  Inbox,
  KanbanSquare,
  Landmark,
  Laptop,
  LayoutDashboard,
  Leaf,
  Library,
  LifeBuoy,
  Lightbulb,
  ListChecks,
  LogOut,
  MailPlus,
  MapPin,
  Megaphone,
  MessagesSquare,
  Network,
  Palmtree,
  Percent,
  PiggyBank,
  Receipt,
  Scale,
  ScanLine,
  ScrollText,
  Send,
  Server,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Sprout,
  Tag,
  Tags,
  Target,
  Truck,
  UserMinus,
  UserPlus,
  UserRound,
  Users,
  Wallet,
  Workflow,
} from 'lucide-react';

/**
 * The portal's menu, in one place [EP §4, §17; DECISIONS §40]: the seven basic sections every department shares, the
 * tabs of the sections that have them, the department groups below them, the phone's bottom bar, and the owner's menu
 * rules. `AppShell` draws the menu from it and the sections draw their tab bars from it; nothing else lists menu
 * entries.
 *
 * An entry is shown to whom the API already lets read its page (golden rule 1): `show` reads the user's grants, roles,
 * department and the modules' `/meta` answers, never a guess. The owner's later decisions about who finds an entry in
 * the menu, or under which name (DECISIONS §42 «The menu»: hidden outside a department, hidden for some roles, hidden
 * for an own scope, another label for one department), are written as `MENU_RULES`: data, each naming its decision.
 */

/** What the modules' `/meta` endpoints answer (undefined until they answer). */
export interface NavMetas {
  crm?: { canReferLeads: boolean };
  salesRequests?: { incomingHolders: string[] };
  finance?: { finance: boolean; executive: boolean; reader: boolean; canRaise: boolean; canSend: boolean };
  procurement?: { reader: boolean; canRaise: boolean };
  it?: { reader: boolean; staff: boolean; manager: boolean; admin?: boolean };
  legal?: { place: boolean; officer: boolean; manager: boolean; canSend: boolean };
  governance?: {
    member: boolean;
    manager: boolean;
    executive: boolean;
    reader: boolean;
    targetsReader: boolean;
    /** «المرفقات الإدارية المعتمدة» belongs in the user's Governance menu (BD-r د). */
    attachments?: boolean;
    /** The categories of the «الحوكمة» menu the user reads a file in — all five for Governance, BD and the executive (GOV-r ج). */
    library?: string[];
    /** «الخطابات الصادرة» (DECISIONS §34 GOV-r): Governance, the executive and every department manager. */
    letters?: boolean;
    /** «الوارد» (DECISIONS §47 «الوارد» I9): Governance, the executive and every department manager. */
    incoming?: boolean;
  };
  bd?: { member: boolean; manager: boolean; executive: boolean; reader: boolean; door: boolean };
  /** «الترميز» (DECISIONS §47): who reads «سجل الترميز» and who reads the registry screen. */
  coding?: { register: boolean; registry: boolean; editor: boolean };
  sharedCalendar?: { member: boolean; reader?: boolean };
  marketingRequests?: { incomingHolders: string[] };
  csTransfers?: { receiving: string | null };
  cs?: { marketing: boolean };
  ops?: { member: boolean; desk: boolean; manager: boolean; reader: boolean; finance: boolean };
  sustainability?: { operations: boolean; finance: boolean };
}

/** What the menu knows about the signed-in user. */
export interface NavContext {
  can: (resource: string, action: string) => boolean;
  /** The scope of the user's grant on a resource (`own`, `team`, `department`, `all`); undefined without one. */
  scope: (resource: string) => string | undefined;
  hasRole: (...roles: string[]) => boolean;
  /** The code of the user's own department (DEPARTMENT_CODES); null without one, or until the departments load. */
  department: string | null;
  /**
   * The user has an employee file (`/auth/me` `hasEmployeeFile`); the system admin may have none (DECISIONS §40 Q29).
   * Without one, every «ملفي» tab that reads the file leaves the menu and its page asks nothing (QA HR-5, owner 2026-12-24).
   */
  employee: boolean;
  /** `GET /hr/team` lists someone: direct reports, or a department manager's department (DECISIONS §15, §18). */
  team: boolean;
  /** Requests waiting on the user (`GET /hr/requests?view=inbox`). */
  teamInbox: number;
  meta: NavMetas;
}

export interface NavEntry {
  to: string;
  /** A key of the `ar` locale. */
  label: string;
  icon: LucideIcon;
  show: (c: NavContext) => boolean;
  /** The addresses of the tabs inside the entry's page (SR3): the entry is the current one on each of them. */
  also?: string[];
}

export interface NavTab {
  to: string;
  /** A key of the `ar` locale. */
  label: string;
  show: (c: NavContext) => boolean;
}

export type SectionKey =
  'home' | 'profile' | 'tasks' | 'team' | 'calendar' | 'sharedCalendar' | 'discussions';

export interface NavSection extends NavEntry {
  key: SectionKey;
  /** One URL per tab; the section's own address opens the first tab the user sees. */
  tabs?: NavTab[];
  /** Detail pages that belong to the section although they live outside its address (old notification links). */
  also?: string[];
}

export type GroupCode =
  | 'sales'
  | 'marketing'
  | 'sustainability'
  | 'ops'
  | 'cs'
  | 'procurement'
  | 'it'
  | 'legal'
  | 'governanceLibrary'
  | 'governance'
  | 'bd'
  | 'finance'
  | 'hr'
  | 'admin';

export interface NavGroup {
  code: GroupCode;
  /** A key of the `ar` locale. */
  label: string;
  /** Who finds the group open until they close it (DECISIONS §40 Q26: the user's own department). */
  openFor: (c: NavContext) => boolean;
  items: NavEntry[];
}

/** A condition on the user, as data. Every condition given must hold; none given = every user. */
export interface NavWhen {
  /** The user's own department is one of these codes (DEPARTMENT_CODES). */
  departments?: readonly string[];
  /** The user's own department is none of these (a user without a department matches). */
  notDepartments?: readonly string[];
  /** The user holds at least one of these roles. */
  roles?: readonly string[];
  /** The user holds none of these roles. */
  notRoles?: readonly string[];
  /** The user's grant on `resource` has one of these scopes (no grant matches nothing). */
  scope?: { resource: string; in: readonly string[] };
  /** The user holds this grant. */
  can?: { resource: string; action: string };
}

/**
 * One of the owner's menu decisions, applied over an entry, a section or a tab that `show` already lets through. It
 * only hides or renames: the page, its route and its API stay, and no rule can show what `show` hides.
 */
export interface NavRule {
  /** The address of the entry, section or tab. */
  to: string;
  /** Only the entry of this group (an address may sit in two groups), or the tab of this section. */
  in?: GroupCode | SectionKey;
  when?: NavWhen;
  hide?: true;
  /** Another key of the `ar` locale for the label. */
  label?: string;
  /** The decision the rule records, e.g. `DECISIONS §42 Q25`. */
  why: string;
}

const wider = (c: NavContext, resource: string) => (c.scope(resource) ?? 'own') !== 'own';
const isFinance = (c: NavContext) => c.hasRole('finance_staff', 'finance_manager');
const own = (code: string) => (c: NavContext) => c.department === code;
/** Whoever quotes a container sale finds Procurement's price list in the Sales group (DECISIONS §51); one entry a person. */
const quotesContainers = (c: NavContext) =>
  c.can('sales.quotes', 'create') && c.can('procurement.prices', 'view');
/** The manager of the user's own department — a reader of its «الملخص الأسبوعي» (DECISIONS §45 Q14 (a)). */
const managesOwn = (c: NavContext, code: string) => c.hasRole('department_manager') && c.department === code;
const always = () => true;
/** A member of Governance and Oversight (staff or manager), as `/governance/meta` answers it. */
const govMember = (c: NavContext) => !!c.meta.governance?.member;
/** An entry of the «الحوكمة» menu (GOV-r ج): one category of «المرفقات الإدارية المعتمدة», for whoever reads a file in it. */
const reads = (category: string) => (c: NavContext) => !!c.meta.governance?.library?.includes(category);

/** The seven basic sections, the same for every department and every role (DECISIONS §40 «The menu», Q26, Q29). */
export const SECTIONS: NavSection[] = [
  { key: 'home', to: '/', label: 'nav.portal.home', icon: Home, show: always },
  {
    key: 'profile',
    to: '/me/profile',
    label: 'nav.portal.profile',
    icon: UserRound,
    // «الأمان والإعدادات» is everyone's, so the section always has a tab.
    show: always,
    tabs: [
      // A user without an employee file has no data to show (Q29).
      { to: '/me/profile/data', label: 'nav.portal.tabs.data', show: (c) => c.employee },
      // The financial details and bank-change requests [EP §8], then the payslips [HR §3.6.9] (Q16) — all of them the
      // file's: without one the tab leaves the menu, payslip grant or not (QA HR-5).
      { to: '/me/profile/finance', label: 'nav.portal.tabs.finance', show: (c) => c.employee },
      // HR requests, the tickets I opened and the resignation [EP §9, §11; HR §3.10] (Q10–Q12). An HR request and a
      // resignation need the file; the tickets do not (QA HR-5).
      {
        to: '/me/profile/requests',
        label: 'nav.portal.tabs.requests',
        show: (c) =>
          c.can('tickets', 'view') ||
          (c.employee && (c.can('hr.requests', 'create') || c.can('hr.offboarding', 'create'))),
      },
      {
        to: '/me/profile/attendance',
        label: 'nav.portal.tabs.attendance',
        show: (c) => c.employee && c.can('hr.attendance', 'create'),
      },
      // Appraisals, courses and certificates [HR §3.7, §3.8] (Q15), the file's (QA HR-5).
      {
        to: '/me/profile/performance',
        label: 'nav.portal.tabs.performance',
        show: (c) => c.employee && (c.can('hr.goals', 'view') || c.can('hr.training', 'view')),
      },
      // The actions delivered to me, with «إقرار بالاستلام» and «تظلم» inside the legal window [HR §3.7] (Q13).
      {
        to: '/me/profile/warnings',
        label: 'nav.portal.tabs.warnings',
        show: (c) => c.employee && c.can('hr.discipline', 'view'),
      },
      // The HR custody register, then the Finance custodies I hold, read-only [HR §3.3; FIN §3] (Q14).
      {
        to: '/me/profile/custody',
        label: 'nav.portal.tabs.custody',
        show: (c) => c.employee && c.can('hr.custody', 'view'),
      },
      // Password, second factor, sessions [EP §3] and the Gregorian/Hijri preference (Q18).
      { to: '/me/profile/security', label: 'nav.portal.tabs.security', show: always },
    ],
    also: ['/me/requests', '/me/offboarding'],
  },
  {
    key: 'tasks',
    to: '/tasks',
    label: 'nav.portal.tasks',
    icon: ClipboardList,
    show: (c) => c.can('tasks', 'view'),
    tabs: [
      // Tasks assigned to me and «أعمال مسندة إليّ من الأقسام» [EP §10] (Q2).
      { to: '/tasks', label: 'nav.portal.tabs.assignedToMe', show: (c) => c.can('tasks', 'view') },
      // What I gave to someone else — the home card «المهام المسندة» opens it (EP5; Q1).
      { to: '/tasks/assigned', label: 'nav.portal.tabs.assignedByMe', show: (c) => c.can('tasks', 'create') },
      // My secondments and their reports, one door (EP5; Q19 (a)).
      { to: '/tasks/secondments', label: 'nav.portal.tabs.secondments', show: (c) => c.can('tasks', 'view') },
      // The department's board for whoever assigns tasks (Q21).
      { to: '/tasks/board', label: 'nav.portal.tabs.board', show: (c) => c.can('tasks', 'create') },
    ],
  },
  {
    key: 'team',
    to: '/manager',
    label: 'nav.portal.team',
    icon: Users,
    // Whoever has a team by the rule of `GET /hr/team`, or a request waiting on them (DECISIONS §15, §18; Q20). A member of
    // Governance and Oversight has the whole organisation for a team (GOV-r (a), DECISIONS §34): «نظرة عامة» and «الفريق»
    // show every department and employee through Governance's own API; his direct reports keep the other tabs.
    show: (c) => c.team || c.teamInbox > 0 || govMember(c),
    tabs: [
      { to: '/manager/dashboard', label: 'nav.portal.tabs.overview', show: (c) => c.team || govMember(c) },
      // Always present in the section, with its empty state.
      {
        to: '/manager/requests',
        label: 'nav.portal.tabs.teamRequests',
        show: (c) => c.team || c.teamInbox > 0,
      },
      { to: '/manager/team', label: 'nav.portal.tabs.team', show: (c) => c.team || govMember(c) },
      { to: '/manager/attendance', label: 'nav.portal.tabs.teamAttendance', show: (c) => c.team },
      { to: '/manager/appraisals', label: 'nav.portal.tabs.teamAppraisals', show: (c) => c.team },
      // The team's secondments and their reports (EP5; Q19).
      { to: '/manager/secondments', label: 'nav.portal.tabs.teamSecondments', show: (c) => c.team },
    ],
  },
  {
    key: 'calendar',
    to: '/calendar',
    label: 'nav.portal.calendar',
    icon: CalendarDays,
    show: (c) => c.can('calendar', 'view'),
    tabs: [
      { to: '/calendar', label: 'nav.portal.tabs.calendar', show: (c) => c.can('calendar', 'view') },
      // «محاضر الاجتماعات» [EP §13; DECISIONS §47 NUM2 M10]: the minutes the user reads; the API decides which.
      {
        to: '/calendar/minutes',
        label: 'nav.portal.tabs.minutes',
        show: (c) => c.can('calendar', 'view') && c.can('calendar.minutes', 'view'),
      },
    ],
  },
  {
    // MKT §9's members, the departments the shared-calendar rules name and the participants of a shared event — the
    // meta's `reader` (EP7, Q24); the API decides who sees which event.
    key: 'sharedCalendar',
    to: '/calendar/shared',
    label: 'nav.portal.sharedCalendar',
    icon: CalendarHeart,
    show: (c) =>
      !!c.meta.sharedCalendar?.member ||
      !!c.meta.sharedCalendar?.reader ||
      c.can('marketing.plans', 'approve'),
  },
  {
    key: 'discussions',
    to: '/discussions',
    label: 'nav.portal.discussions',
    icon: MessagesSquare,
    show: (c) => c.can('discussions', 'view'),
  },
];

/** The phone's bottom bar, under the `lg` width (Q28); the fifth place is the button that opens the menu. */
export const BOTTOM_BAR: NavEntry[] = [
  { to: '/', label: 'nav.dashboard', icon: Home, show: always },
  { to: '/tasks', label: 'nav.tasks', icon: ClipboardList, show: (c) => c.can('tasks', 'view') },
  { to: '/calendar', label: 'nav.calendar', icon: CalendarDays, show: (c) => c.can('calendar', 'view') },
  { to: '/notifications', label: 'nav.notifications', icon: Bell, show: always },
];

/** The department groups below the seven, unchanged in content (DECISIONS §40 «The menu»). */
export const GROUPS: NavGroup[] = [
  {
    code: 'sales',
    label: 'nav.sales',
    openFor: own('sales'),
    items: [
      { to: '/sales', label: 'nav.salesHome', icon: HandCoins, show: (c) => c.can('crm.customers', 'view') },
      {
        to: '/sales/dashboard',
        label: 'nav.salesDashboard',
        icon: LayoutDashboard,
        show: (c) => c.can('sales.dashboard', 'view'),
      },
      {
        to: '/sales/customers',
        label: 'nav.customers',
        icon: Building2,
        show: (c) => c.can('crm.customers', 'view'),
      },
      {
        to: '/sales/pipeline',
        label: 'nav.pipeline',
        icon: KanbanSquare,
        show: (c) => c.can('sales.opportunities', 'view'),
      },
      { to: '/sales/leads', label: 'nav.leads', icon: Inbox, show: (c) => c.can('crm.leads', 'view') },
      {
        to: '/sales/requests',
        label: 'nav.salesRequests',
        icon: ClipboardList,
        show: (c) => c.can('sales.requests', 'view'),
      },
      // «الطلبات الواردة من المبيعات»: members of Procurement, Finance and Operations [SAL §3 ملاحظة, §19].
      {
        to: '/incoming',
        label: 'nav.incomingFromSales',
        icon: Inbox,
        show: (c) => !!c.meta.salesRequests?.incomingHolders.length,
      },
      {
        to: '/sales/quotes',
        label: 'nav.quotes',
        icon: FileText,
        show: (c) => c.can('sales.quotes', 'view'),
      },
      {
        to: '/sales/pricelist',
        label: 'nav.pricelist',
        icon: HandCoins,
        show: (c) => c.can('sales.pricelist', 'view'),
      },
      // DECISIONS §51: what Sales sells a container for; it opens Procurement's page, to read.
      {
        to: '/procurement/prices',
        label: 'nav.salesContainerPrices',
        icon: Tag,
        show: (c) => quotesContainers(c),
      },
      // Shown to whoever its route admits (sales.pricelist:view); the API narrows the approvals log to the reader's own
      // (ERP-006, accepted as intended — DECISIONS §41.2).
      {
        to: '/sales/discount-matrix',
        label: 'nav.salesDiscountMatrix',
        icon: Percent,
        show: (c) => c.can('sales.pricelist', 'view'),
      },
      {
        to: '/sales/contracts',
        label: 'nav.contracts',
        icon: FileCheck2,
        show: (c) => c.can('sales.contracts', 'view'),
      },
      {
        to: '/sales/invoices',
        label: 'nav.invoices',
        icon: Landmark,
        show: (c) => c.can('finance.invoices', 'view') && !isFinance(c),
      },
      // Sales reads its own customers' statements (the API narrows them); Finance and the executive find the page under
      // Finance (ERP-007, accepted as intended — DECISIONS §41.2).
      {
        to: '/finance/statement',
        label: 'nav.finCustomerStatement',
        icon: FileText,
        show: (c) => c.can('finance.invoices', 'view') && !isFinance(c) && !c.meta.finance?.executive,
      },
      { to: '/sales/kpi', label: 'nav.salesKpi', icon: Gauge, show: (c) => c.can('sales.kpi', 'view') },
      {
        to: '/sales/targets',
        label: 'nav.salesTargets',
        icon: Target,
        show: (c) => c.can('sales.targets', 'view'),
      },
      {
        to: '/sales/tasks',
        label: 'nav.salesTasks',
        icon: ListChecks,
        show: (c) => c.can('sales.dashboard', 'view'),
      },
      {
        to: '/sales/library',
        label: 'nav.salesLibrary',
        icon: Library,
        show: (c) => c.can('sales.library', 'view'),
      },
      {
        to: '/sales/reports',
        label: 'nav.salesReports',
        icon: FileBarChart,
        show: (c) => c.can('sales.reports', 'export'),
      },
      // I9 part 3a [INSIGHTS_PLAN §3.6; DECISIONS §45 Q14 (a)]: «الملخص الأسبوعي» for the Sales manager and the executive.
      {
        to: '/insights/weekly',
        label: 'nav.weeklySummary',
        icon: ScrollText,
        show: (c) => c.hasRole('sales_manager', 'executive'),
      },
    ],
  },
  {
    // Marketing M1 [MKT §17]. «الوارد من التسويق»: members of Finance and Procurement act on Marketing's expenses and
    // tickets [MKT §8.2, §10.2].
    code: 'marketing',
    label: 'nav.marketing',
    openFor: own('marketing'),
    items: [
      {
        to: '/marketing',
        label: 'nav.mktHome',
        icon: Megaphone,
        show: (c) => c.can('marketing.projects', 'view'),
      },
      {
        to: '/marketing/dashboard',
        label: 'nav.mktDashboard',
        icon: LayoutDashboard,
        show: (c) => c.can('marketing.dashboard', 'view'),
      },
      {
        to: '/marketing/projects',
        label: 'nav.mktProjects',
        icon: FolderKanban,
        show: (c) => c.can('marketing.projects', 'view'),
      },
      {
        to: '/marketing/campaigns',
        label: 'nav.mktCampaigns',
        icon: Megaphone,
        show: (c) => c.can('marketing.campaigns', 'view'),
      },
      {
        to: '/marketing/plans',
        label: 'nav.mktPlans',
        icon: ScrollText,
        show: (c) => c.can('marketing.plans', 'view'),
      },
      {
        to: '/marketing/content',
        label: 'nav.mktContent',
        icon: Images,
        show: (c) => c.can('marketing.content', 'view'),
      },
      {
        to: '/marketing/tasks',
        label: 'nav.mktTasks',
        icon: ListChecks,
        show: (c) => c.can('marketing.projects', 'view'),
      },
      {
        to: '/marketing/assets',
        label: 'nav.mktAssets',
        icon: Images,
        show: (c) => c.can('marketing.assets', 'view'),
      },
      {
        to: '/marketing/leads',
        label: 'nav.mktLeads',
        icon: Send,
        show: (c) => c.can('marketing.leads', 'view'),
      },
      // MKT-r2 [DECISIONS §25 MKT-r2 (a), (b), (d)]: for Marketing's members and the executive only.
      {
        to: '/marketing/influencers',
        label: 'nav.mktInfluencers',
        icon: Users,
        show: (c) => c.hasRole('marketing_manager', 'marketing_staff', 'executive'),
      },
      {
        to: '/marketing/social-accounts',
        label: 'nav.mktSocialAccounts',
        icon: AtSign,
        show: (c) => c.hasRole('marketing_manager', 'marketing_staff', 'executive'),
      },
      {
        to: '/marketing/expenses',
        label: 'nav.mktExpenses',
        icon: Wallet,
        show: (c) => c.can('marketing.expenses', 'view'),
      },
      {
        to: '/marketing/procurement',
        label: 'nav.mktProcurement',
        icon: Inbox,
        show: (c) => c.can('marketing.procurement', 'view'),
      },
      {
        to: '/incoming/marketing-procurement',
        label: 'nav.mktIncomingProcurement',
        icon: Inbox,
        show: (c) => (c.meta.marketingRequests?.incomingHolders.length ?? 0) > 0,
      },
      { to: '/marketing/kpi', label: 'nav.mktKpi', icon: Gauge, show: (c) => c.can('marketing.kpi', 'view') },
      {
        to: '/marketing/reports',
        label: 'nav.mktReports',
        icon: FileBarChart,
        show: (c) => c.can('marketing.reports', 'export'),
      },
      // I9 part 3b [INSIGHTS_PLAN §3.6; DECISIONS §45 Q14 (a)]: «الملخص الأسبوعي» for the department's manager and the executive.
      {
        to: '/insights/weekly',
        label: 'nav.weeklySummary',
        icon: ScrollText,
        show: (c) => c.hasRole('marketing_manager', 'executive'),
      },
    ],
  },
  {
    // Sustainability SU1 [SUS §5, §13]; SR3 [DECISIONS §43 Q7 (a)]: the home page, «الجهات», and SUS §5's six options in
    // their order — eight entries; what left the menu is a tab of its page (`pages/sustainability/_ui.tsx` SusTabs), and
    // every address still opens its page.
    code: 'sustainability',
    label: 'nav.sustainability',
    openFor: own('sustainability'),
    items: [
      {
        to: '/sustainability',
        label: 'nav.susHome',
        icon: Leaf,
        show: (c) => c.can('sustainability.initiatives', 'view'),
      },
      {
        to: '/sustainability/partners',
        label: 'nav.susEntities',
        icon: Building2,
        show: (c) => c.can('sustainability.entities', 'view'),
      },
      {
        to: '/sustainability/initiatives',
        label: 'nav.susInitiatives',
        icon: Sprout,
        show: (c) => c.can('sustainability.initiatives', 'view'),
        also: ['/sustainability/destruction'],
      },
      {
        to: '/sustainability/partnerships',
        label: 'nav.susPartnerships',
        icon: Handshake,
        show: (c) => c.can('sustainability.partnerships', 'view'),
        also: ['/sustainability/agreements', '/sustainability/grants', '/sustainability/leads'],
      },
      // The approver (the executive) keeps his own door to the agreements, read as «اعتماد اتفاقيات الشراكات»: MENU_RULES.
      {
        to: '/sustainability/agreements',
        label: 'nav.susAgreements',
        icon: ScrollText,
        show: (c) => c.can('sustainability.agreements', 'approve'),
      },
      {
        to: '/sustainability/volunteering',
        label: 'nav.susVolunteering',
        icon: HandHeart,
        show: (c) => c.can('sustainability.volunteering', 'view'),
      },
      {
        to: '/sustainability/dashboard',
        label: 'nav.susKpiReports',
        icon: Gauge,
        show: (c) => c.can('sustainability.dashboard', 'view'),
        also: [
          '/sustainability/reports',
          '/sustainability/annual-report',
          '/sustainability/impact',
          '/sustainability/targets',
        ],
      },
      {
        to: '/sustainability/plans',
        label: 'nav.susPlans',
        icon: ScrollText,
        show: (c) => c.can('sustainability.plans', 'view'),
      },
      {
        to: '/sustainability/revenue',
        label: 'nav.susCertsRevenue',
        icon: Wallet,
        show: (c) => c.can('sustainability.revenue', 'view'),
        also: ['/sustainability/certificates'],
      },
      // I9 part 3b: «الملخص الأسبوعي» beside the eight entries, for the manager and the executive only (the staff's menu stays).
      {
        to: '/insights/weekly',
        label: 'nav.weeklySummary',
        icon: ScrollText,
        show: (c) => c.hasRole('sustainability_manager', 'executive'),
      },
    ],
  },
  {
    // Operations O1 [OPS §7, §8; DECISIONS §28 Q11]: the desk, field staff (their own work) and readers (the executive).
    code: 'ops',
    label: 'nav.operations',
    openFor: own('ops'),
    items: [
      {
        to: '/ops',
        label: 'nav.opsHome',
        icon: Truck,
        show: (c) => !!c.meta.ops?.member || !!c.meta.ops?.reader,
      },
      {
        to: '/ops/dashboard',
        label: 'nav.opsDashboard',
        icon: Gauge,
        show: (c) => c.can('ops.dashboard', 'view'),
      },
      { to: '/ops/field', label: 'nav.opsField', icon: CalendarDays, show: (c) => !!c.meta.ops?.member },
      { to: '/ops/requests', label: 'nav.opsRequests', icon: Inbox, show: (c) => !!c.meta.ops?.reader },
      // OR7 [OPS §3, §8; DECISIONS §44 Q37 (c)]: «الزيارات الميدانية» left the menu — the list's filters are in the calendar.
      // `/ops/visits` stays the list a figure, a report line or a stored link opens; the calendar's entry is current there.
      {
        to: '/ops/calendar',
        label: 'nav.opsCalendar',
        icon: CalendarDays,
        show: (c) => !!c.meta.ops?.member || !!c.meta.ops?.reader,
        also: ['/ops/visits'],
      },
      { to: '/ops/scrap', label: 'nav.opsScrap', icon: Inbox, show: (c) => !!c.meta.ops?.reader },
      { to: '/ops/deliveries', label: 'nav.opsDeliveries', icon: Truck, show: (c) => !!c.meta.ops?.reader },
      { to: '/ops/containers', label: 'nav.opsContainers', icon: Boxes, show: (c) => !!c.meta.ops?.reader },
      { to: '/ops/vehicles', label: 'nav.opsVehicles', icon: Truck, show: (c) => !!c.meta.ops?.reader },
      {
        to: '/ops/availability',
        label: 'nav.opsAvailability',
        icon: MapPin,
        show: (c) => !!c.meta.ops?.reader,
      },
      // DECISIONS §51: Operations reviews the delivery and crane rates on Procurement's page (its two service lists only).
      {
        to: '/procurement/prices',
        label: 'nav.opsDeliveryPrices',
        icon: Tag,
        show: (c) => c.can('procurement.deliveryPrices', 'view') && !c.can('procurement.prices', 'view'),
      },
      { to: '/ops/scan', label: 'nav.opsScan', icon: ScanLine, show: (c) => !!c.meta.ops?.member },
      {
        to: '/ops/reports',
        label: 'nav.opsReports',
        icon: FileBarChart,
        show: (c) => c.can('ops.reports', 'export'),
      },
      // OR6 [OPS §5, §6; DECISIONS §44 N5]: «التقرير الشهري», for the Operations manager and the executive.
      {
        to: '/ops/monthly-report',
        label: 'nav.opsMonthlyReport',
        icon: FileBarChart,
        show: (c) => c.can('ops.reports', 'view'),
      },
      // O2 (Q8, Q19): the weights form and the daily report moved from the Sustainability group.
      { to: '/ops/weights/new', label: 'nav.susWeightsForm', icon: Scale, show: (c) => !!c.meta.ops?.desk },
      {
        to: '/ops/weights',
        label: 'nav.susWeightsDaily',
        icon: ClipboardList,
        show: (c) => !!c.meta.ops?.reader,
      },
      { to: '/ops/settings', label: 'nav.opsSettings', icon: Settings, show: (c) => !!c.meta.ops?.desk },
      // I9 [INSIGHTS_PLAN §3.6; DECISIONS §45 Q14 (a)]: «الملخص الأسبوعي» for the department's manager and the executive;
      // the API decides which summaries each reads.
      {
        to: '/insights/weekly',
        label: 'nav.weeklySummary',
        icon: ScrollText,
        show: (c) => c.hasRole('ops_manager', 'executive'),
      },
    ],
  },
  {
    // Customer Service C1 [CS §6.13]: «إحالة عميل محتمل» stays for whoever the API lets refer.
    code: 'cs',
    label: 'nav.customerService',
    openFor: own('cs'),
    items: [
      { to: '/cs', label: 'nav.csHome', icon: Headphones, show: (c) => c.can('cs.conversations', 'view') },
      {
        to: '/cs/dashboard',
        label: 'nav.csDashboard',
        icon: Gauge,
        show: (c) => c.can('cs.dashboard', 'view'),
      },
      { to: '/cs/inbox', label: 'nav.csInbox', icon: Inbox, show: (c) => c.can('cs.conversations', 'view') },
      {
        to: '/cs/transfers',
        label: 'nav.csTransfers',
        icon: ArrowLeftRight,
        show: (c) => c.can('cs.transfers', 'view'),
      },
      { to: '/cs/leads', label: 'nav.csLeads', icon: UserPlus, show: (c) => c.can('cs.leads', 'view') },
      {
        to: '/cs/customers',
        label: 'nav.csCustomers',
        icon: Contact,
        show: (c) => c.can('cs.customers', 'view'),
      },
      {
        to: '/cs/individuals',
        label: 'nav.csIndividuals',
        icon: Users,
        show: (c) => c.can('cs.customers', 'view'),
      },
      {
        to: '/cs/organizations',
        label: 'nav.csOrganizations',
        icon: Building2,
        show: (c) => c.can('cs.customers', 'view'),
      },
      {
        to: '/cs/share-log',
        label: 'nav.csShareLog',
        icon: History,
        show: (c) => c.can('cs.customers', 'view'),
      },
      {
        to: '/cs/inactive',
        label: 'nav.csInactive',
        icon: UserMinus,
        show: (c) => c.can('cs.customers', 'view'),
      },
      // «بالتنسيق مع التسويق» [CS §6.2 step 7]: Customer Service and the members of Marketing.
      {
        to: '/cs/reactivation',
        label: 'nav.csReactivation',
        icon: Megaphone,
        show: (c) => c.can('cs.reactivation', 'view') || !!c.meta.cs?.marketing,
      },
      { to: '/cs/kpi', label: 'nav.csKpi', icon: Target, show: (c) => c.can('cs.kpi', 'view') },
      {
        to: '/cs/reports',
        label: 'nav.csReports',
        icon: FileBarChart,
        show: (c) => c.can('cs.reports', 'export'),
      },
      {
        to: '/cs/share-policy',
        label: 'nav.csSharePolicy',
        icon: ShieldCheck,
        show: (c) => c.can('cs.customers', 'view') || c.can('settings', 'edit'),
      },
      // Customer Service users may refer leads to Sales without any Sales grant [SAL §3]; the API decides.
      {
        to: '/cs/refer-lead',
        label: 'nav.referLead',
        icon: Send,
        show: (c) => !!c.meta.crm?.canReferLeads && !c.can('crm.leads', 'view'),
      },
      { to: '/cs/settings', label: 'nav.csSettings', icon: Settings, show: (c) => c.can('cs.lists', 'view') },
      // I9 [INSIGHTS_PLAN §3.6; DECISIONS §45 Q14 (a)]: «الملخص الأسبوعي», as in the Operations group.
      {
        to: '/insights/weekly',
        label: 'nav.weeklySummary',
        icon: ScrollText,
        show: (c) => c.hasRole('cs_manager', 'executive'),
      },
      // «الأقسام المستلمة» [CS §6.12]: members of a department Customer Service transfers to.
      {
        to: '/incoming/cs',
        label: 'nav.csIncoming',
        icon: Inbox,
        show: (c) => !!c.meta.csTransfers?.receiving,
      },
    ],
  },
  {
    // «المشتريات» [PRC §9, §10.1; DECISIONS §31]: Procurement and the executive read the inbox; department managers and
    // their delegates raise «طلب شراء».
    code: 'procurement',
    label: 'nav.procurement',
    openFor: own('procurement'),
    items: [
      {
        to: '/procurement/dashboard',
        label: 'nav.prcDashboard',
        icon: LayoutDashboard,
        show: (c) => !!c.meta.procurement?.reader,
      },
      {
        to: '/procurement/requests',
        label: 'nav.prcInbox',
        icon: Inbox,
        show: (c) => !!c.meta.procurement?.reader,
      },
      {
        to: '/purchase-requests',
        label: 'nav.prcRequests',
        icon: ShoppingCart,
        show: (c) => !!c.meta.procurement?.canRaise || !!c.meta.procurement?.reader,
      },
      {
        to: '/procurement/to-finance',
        label: 'nav.prcToFinance',
        icon: Send,
        show: (c) => !!c.meta.procurement?.reader,
      },
      {
        to: '/procurement/supply',
        label: 'nav.prcSupply',
        icon: Truck,
        show: (c) => !!c.meta.procurement?.reader,
      },
      {
        to: '/procurement/invoices',
        label: 'nav.prcInvoices',
        icon: Receipt,
        show: (c) => !!c.meta.procurement?.reader,
      },
      // Finance reads the suppliers as Procurement sees them and decides «طلب إضافة مورد» (Q8).
      {
        to: '/procurement/suppliers',
        label: 'nav.prcSuppliers',
        icon: Building2,
        show: (c) => !!c.meta.procurement?.reader || isFinance(c),
      },
      {
        to: '/procurement/supplier-requests',
        label: 'nav.prcSupplierRequests',
        icon: UserPlus,
        show: (c) => !!c.meta.procurement?.reader || isFinance(c),
      },
      // «قائمة أسعار الحاويات والتوصيل» [DECISIONS §51]: Procurement, Finance and the executive.
      {
        to: '/procurement/prices',
        label: 'nav.prcPrices',
        icon: Tag,
        show: (c) => c.can('procurement.prices', 'view') && !quotesContainers(c),
      },
      {
        to: '/procurement/reports',
        label: 'nav.prcReports',
        icon: FileBarChart,
        show: (c) => c.can('procurement.reports', 'view'),
      },
      {
        to: '/procurement/settings',
        label: 'nav.prcSettings',
        icon: Settings,
        show: (c) => !!c.meta.procurement?.reader,
      },
      // I9 part 2 [INSIGHTS_PLAN §3.6; DECISIONS §45 Q14 (a)]: «الملخص الأسبوعي», as in the Operations group.
      {
        to: '/insights/weekly',
        label: 'nav.weeklySummary',
        icon: ScrollText,
        show: (c) => c.hasRole('procurement_manager', 'executive'),
      },
    ],
  },
  {
    // «التقنية» [IT §7; DECISIONS §32]: IT staff, its manager and the executive read the inbox.
    code: 'it',
    label: 'nav.it',
    openFor: own('it'),
    items: [
      {
        to: '/it',
        label: 'nav.itDashboard',
        icon: LayoutDashboard,
        show: (c) => !!c.meta.it?.reader || !!c.meta.it?.admin,
      },
      { to: '/it/support', label: 'nav.itSupport', icon: LifeBuoy, show: (c) => !!c.meta.it?.reader },
      { to: '/it/assets', label: 'nav.itAssets', icon: Laptop, show: (c) => !!c.meta.it?.reader },
      {
        to: '/it/subscriptions',
        label: 'nav.itSubscriptions',
        icon: CreditCard,
        show: (c) => !!c.meta.it?.reader,
      },
      { to: '/it/projects', label: 'nav.itProjects', icon: FolderKanban, show: (c) => !!c.meta.it?.reader },
      { to: '/it/systems', label: 'nav.itSystems', icon: Server, show: (c) => !!c.meta.it?.reader },
      { to: '/it/outages', label: 'nav.itOutages', icon: AlertTriangle, show: (c) => !!c.meta.it?.reader },
      {
        to: '/it/infrastructure',
        label: 'nav.itInfrastructure',
        icon: Network,
        show: (c) => !!c.meta.it?.reader,
      },
      {
        to: '/it/contracts',
        label: 'nav.itContracts',
        icon: FileSignature,
        show: (c) => !!c.meta.it?.reader,
      },
      {
        to: '/it/security',
        label: 'nav.itSecurity',
        icon: ShieldCheck,
        show: (c) => !!c.meta.it?.reader || !!c.meta.it?.admin,
      },
      { to: '/it/reports', label: 'nav.itReports', icon: BarChart3, show: (c) => !!c.meta.it?.reader },
      // HR's thin stage on the end of service (H3b), under «التقنية» beside the inbox that also lists it.
      {
        to: '/it/offboarding',
        label: 'nav.itOffboarding',
        icon: LogOut,
        show: (c) => c.can('it.offboarding', 'view'),
      },
      { to: '/it/settings', label: 'nav.itSettings', icon: Settings, show: (c) => !!c.meta.it?.reader },
      // I9 part 2: «الملخص الأسبوعي» for IT's manager and the executive.
      {
        to: '/insights/weekly',
        label: 'nav.weeklySummary',
        icon: ScrollText,
        show: (c) => c.hasRole('it_manager', 'executive'),
      },
    ],
  },
  {
    // «الشؤون القانونية» [LEG; DECISIONS §33 d]: Legal and the four sending departments; the executive and the admin have
    // no place.
    code: 'legal',
    label: 'nav.legal',
    openFor: own('legal'),
    items: [
      { to: '/legal', label: 'nav.legalSummary', icon: LayoutDashboard, show: (c) => !!c.meta.legal?.place },
      { to: '/legal/requests', label: 'nav.legalRequests', icon: Scale, show: (c) => !!c.meta.legal?.place },
      {
        to: '/legal/requests/new',
        label: 'nav.legalNew',
        icon: FileText,
        show: (c) => !!c.meta.legal?.canSend,
      },
      { to: '/legal/outbox', label: 'nav.legalOutbox', icon: Send, show: (c) => !!c.meta.legal?.officer },
      {
        to: '/legal/unmatched',
        label: 'nav.legalUnmatched',
        icon: Inbox,
        show: (c) => !!c.meta.legal?.officer,
      },
      {
        to: '/legal/reports',
        label: 'nav.legalReports',
        icon: BarChart3,
        show: (c) => !!c.meta.legal?.officer,
      },
      {
        to: '/legal/settings',
        label: 'nav.legalSettings',
        icon: Settings,
        show: (c) => !!c.meta.legal?.officer,
      },
    ],
  },
  {
    // «الحوكمة» [GOV-r ج, the reviewer's note of 2026-12-20; DECISIONS §34]: one entry per category of «المرفقات الإدارية
    // المعتمدة», each the list of its files' names — for whoever reads a file in it (Governance, BD and the executive: all
    // seven). The API decides who reads which file.
    code: 'governanceLibrary',
    label: 'nav.govLibrary.group',
    openFor: own('governance'),
    items: [
      {
        to: '/governance/library/regulations',
        label: 'nav.govLibrary.regulations',
        icon: ScrollText,
        show: reads('regulations'),
      },
      {
        to: '/governance/library/policies',
        label: 'nav.govLibrary.policies',
        icon: FileCheck2,
        show: reads('policies'),
      },
      {
        to: '/governance/library/bylaws',
        label: 'nav.govLibrary.bylaws',
        icon: Landmark,
        show: reads('bylaws'),
      },
      {
        to: '/governance/library/financial_statements',
        label: 'nav.govLibrary.financialStatements',
        icon: Receipt,
        show: reads('financial_statements'),
      },
      {
        to: '/governance/library/surveys',
        label: 'nav.govLibrary.surveys',
        icon: ClipboardCheck,
        show: reads('surveys'),
      },
      // The two categories the coding policy adds (POL-ADM-001 «PRO-DOC», «MAN-DOC»; DECISIONS §47 NUM2 G6).
      {
        to: '/governance/library/procedures',
        label: 'nav.govLibrary.procedures',
        icon: ListChecks,
        show: reads('procedures'),
      },
      {
        to: '/governance/library/manuals',
        label: 'nav.govLibrary.manuals',
        icon: FileText,
        show: reads('manuals'),
      },
    ],
  },
  {
    // «الحوكمة والرقابة» [GOV; DECISIONS §34]: Governance and the executive read.
    code: 'governance',
    label: 'nav.governance',
    openFor: own('governance'),
    items: [
      {
        to: '/governance',
        label: 'nav.govHome',
        icon: LayoutDashboard,
        show: (c) => !!c.meta.governance?.reader,
      },
      {
        to: '/governance/compliance',
        label: 'nav.govCompliance',
        icon: ShieldCheck,
        show: (c) => !!c.meta.governance?.reader,
      },
      {
        to: '/governance/stale',
        label: 'nav.govStale',
        icon: Hourglass,
        show: (c) => !!c.meta.governance?.reader,
      },
      {
        to: '/governance/departments',
        label: 'nav.govDepartments',
        icon: Building2,
        show: (c) => !!c.meta.governance?.reader,
      },
      {
        to: '/governance/employees',
        label: 'nav.govEmployees',
        icon: Users,
        show: (c) => !!c.meta.governance?.reader,
      },
      {
        to: '/governance/tasks',
        label: 'nav.govTasks',
        icon: ListChecks,
        show: (c) => !!c.meta.governance?.reader,
      },
      {
        to: '/governance/tasks/new',
        label: 'nav.govNewTask',
        icon: FileText,
        show: (c) => !!c.meta.governance?.member,
      },
      {
        to: '/governance/notices',
        label: 'nav.govNotices',
        icon: Megaphone,
        show: (c) => !!c.meta.governance?.reader,
      },
      {
        to: '/governance/notices/new',
        label: 'nav.govNewNotice',
        icon: Send,
        show: (c) => !!c.meta.governance?.member,
      },
      { to: '/governance/notes', label: 'nav.govNotes', icon: ShieldAlert, show: (c) => !!c.meta.governance },
      {
        to: '/governance/notes/new',
        label: 'nav.govNewNote',
        icon: FilePlus2,
        show: (c) => !!c.meta.governance?.member,
      },
      {
        to: '/governance/targets',
        label: 'nav.govTargets',
        icon: Target,
        show: (c) => !!c.meta.governance?.targetsReader,
      },
      {
        to: '/governance/targets/new',
        label: 'nav.govNewTarget',
        icon: Crosshair,
        show: (c) => !!c.meta.governance?.member,
      },
      // DECISIONS §40 Q27: the group's personal entries stay for its members. Everyone else finds the Governance tasks
      // in «مهامي» (their work source, §34 Q9) and the notices in the notifications.
      {
        to: '/governance/my-tasks',
        label: 'nav.govMyTasks',
        icon: ClipboardCheck,
        show: (c) => !!c.meta.governance?.member,
      },
      {
        to: '/governance/my-notices',
        label: 'nav.govMyNotices',
        icon: Bell,
        show: (c) => !!c.meta.governance?.member,
      },
      { to: '/governance/log', label: 'nav.govLog', icon: History, show: (c) => !!c.meta.governance?.reader },
      // BD-r د [DECISIONS §35 «BD-r part 2»]: Governance and the executive, and every employee once something is shared with
      // their department; Business Development's members find it in their own group.
      {
        to: '/governance/attachments',
        label: 'nav.govAttachments',
        icon: Library,
        show: (c) => !!c.meta.governance?.attachments,
      },
      // GOV-r د «الخطابات الصادرة» [DECISIONS §34 GOV-r]: Governance, the executive and every department manager.
      {
        to: '/governance/letters',
        label: 'nav.govLetters',
        icon: FileText,
        show: (c) => !!c.meta.governance?.letters,
      },
      // NUM2 G9 «الخطابات والمستندات الواردة» [POL-ADM-001 control 8; DECISIONS §47 «الوارد» I9]: beside the outgoing
      // letters, for the same readers; a department manager reads what is referred to his department.
      {
        to: '/governance/incoming',
        label: 'nav.govIncoming',
        icon: Inbox,
        show: (c) => !!c.meta.governance?.incoming,
      },
      // NUM1 «سجل الترميز» [POL-ADM-001; DECISIONS §47 C10]: Governance and the executive (every number) and every
      // department manager (his department's); «الترميز» for Governance, the executive and the registry's editors.
      {
        to: '/coding/register',
        label: 'nav.codingRegister',
        icon: Hash,
        show: (c) => !!c.meta.coding?.register,
      },
      {
        to: '/coding/settings',
        label: 'nav.codingSettings',
        icon: Tags,
        show: (c) => !!c.meta.coding?.registry,
      },
      {
        to: '/governance/settings',
        label: 'nav.govSettings',
        icon: Settings,
        show: (c) => !!c.meta.governance?.reader,
      },
      // I9 part 3b: «الملخص الأسبوعي» (Governance's own work of the week) for its manager and the executive.
      {
        to: '/insights/weekly',
        label: 'nav.weeklySummary',
        icon: ScrollText,
        show: (c) => c.hasRole('gov_manager', 'executive'),
      },
    ],
  },
  {
    // «تطوير الأعمال» [BD; DECISIONS §35]: BD and the executive read; the door to the other departments is BD's own.
    code: 'bd',
    label: 'nav.bd',
    openFor: own('business_development'),
    items: [
      { to: '/bd', label: 'nav.bdHome', icon: LayoutDashboard, show: (c) => !!c.meta.bd?.reader },
      { to: '/bd/targets', label: 'nav.bdTargets', icon: Target, show: (c) => !!c.meta.bd?.reader },
      { to: '/bd/analysis', label: 'nav.bdAnalysis', icon: BarChart3, show: (c) => !!c.meta.bd?.reader },
      { to: '/bd/kpi', label: 'nav.bdKpi', icon: Gauge, show: (c) => !!c.meta.bd?.reader },
      { to: '/bd/alerts', label: 'nav.bdAlerts', icon: BellRing, show: (c) => !!c.meta.bd?.reader },
      { to: '/bd/projects', label: 'nav.bdProjects', icon: FolderKanban, show: (c) => !!c.meta.bd?.reader },
      { to: '/bd/plans', label: 'nav.bdPlans', icon: ClipboardCheck, show: (c) => !!c.meta.bd?.reader },
      {
        to: '/bd/improvements',
        label: 'nav.bdImprovements',
        icon: Lightbulb,
        show: (c) => !!c.meta.bd?.reader,
      },
      { to: '/bd/risks', label: 'nav.bdRisks', icon: ShieldAlert, show: (c) => !!c.meta.bd?.reader },
      {
        to: '/bd/recommendations',
        label: 'nav.bdRecommendations',
        icon: FileText,
        show: (c) => !!c.meta.bd?.reader,
      },
      { to: '/bd/growth', label: 'nav.bdGrowth', icon: Crosshair, show: (c) => !!c.meta.bd?.reader },
      { to: '/bd/archive', label: 'nav.bdArchive', icon: FilePlus2, show: (c) => !!c.meta.bd?.reader },
      // BD-r د: Governance's one place of approved attachments, through BD's desk.
      { to: '/bd/attachments', label: 'nav.bdAttachments', icon: Library, show: (c) => !!c.meta.bd?.reader },
      { to: '/legal/requests', label: 'nav.bdLegal', icon: ShieldAlert, show: (c) => !!c.meta.bd?.member },
      { to: '/bd/tasks', label: 'nav.bdTasks', icon: ListChecks, show: (c) => !!c.meta.bd?.reader },
      { to: '/bd/notices', label: 'nav.bdNotices', icon: Megaphone, show: (c) => !!c.meta.bd?.reader },
      // DECISIONS §40 Q27: for the group's members; everyone else finds BD's notices in the notifications.
      { to: '/bd/my-notices', label: 'nav.bdMyNotices', icon: Bell, show: (c) => !!c.meta.bd?.member },
      { to: '/bd/departments', label: 'nav.bdDepartments', icon: Building2, show: (c) => !!c.meta.bd?.door },
      { to: '/bd/employees', label: 'nav.bdEmployees', icon: Users, show: (c) => !!c.meta.bd?.door },
      { to: '/bd/log', label: 'nav.bdLog', icon: History, show: (c) => !!c.meta.bd?.reader },
      { to: '/bd/savings', label: 'nav.bdSavings', icon: PiggyBank, show: (c) => !!c.meta.bd?.reader },
      { to: '/bd/settings', label: 'nav.bdSettings', icon: Settings, show: (c) => !!c.meta.bd?.reader },
      // I9 part 3b: «الملخص الأسبوعي» (BD's own work of the week) for its manager and the executive.
      {
        to: '/insights/weekly',
        label: 'nav.weeklySummary',
        icon: ScrollText,
        show: (c) => c.hasRole('bd_manager', 'executive'),
      },
    ],
  },
  {
    // «المالية» [FIN §12, §14]: one group for the Finance roles; department managers and their delegates see «الطلبات
    // المالية» in it.
    code: 'finance',
    label: 'nav.finance',
    openFor: own('finance'),
    items: [
      {
        to: '/finance',
        label: 'nav.finDashboard',
        icon: LayoutDashboard,
        show: (c) => !!c.meta.finance?.reader || !!c.meta.finance?.canRaise,
      },
      { to: '/finance/inbox', label: 'nav.finInbox', icon: Inbox, show: (c) => !!c.meta.finance?.reader },
      { to: '/bd/savings', label: 'nav.bdSavings', icon: PiggyBank, show: isFinance },
      {
        to: '/finance/payables',
        label: 'nav.finPayables',
        icon: Wallet,
        show: (c) => !!c.meta.finance?.reader,
      },
      {
        to: '/finance/payments',
        label: 'nav.finPayments',
        icon: Wallet,
        show: (c) => !!c.meta.finance?.reader,
      },
      {
        to: '/finance/expenses',
        label: 'nav.finExpenses',
        icon: FileText,
        show: (c) => !!c.meta.finance?.reader,
      },
      {
        to: '/finance/custodies',
        label: 'nav.finCustodies',
        icon: Wallet,
        show: (c) => !!c.meta.finance?.canRaise || !!c.meta.finance?.reader,
      },
      {
        to: '/financial-requests',
        label: 'nav.finRequests',
        icon: Wallet,
        show: (c) => !!c.meta.finance?.canRaise || !!c.meta.finance?.reader,
      },
      {
        to: '/financial-requests/statements',
        label: 'nav.finStatements',
        icon: FileText,
        show: (c) => !!c.meta.finance?.canRaise || !!c.meta.finance?.reader,
      },
      {
        to: '/financial-requests/delegates',
        label: 'nav.finDelegates',
        icon: Users,
        show: (c) => !!c.meta.finance?.canSend,
      },
      {
        to: '/finance/parties',
        label: 'nav.finParties',
        icon: Building2,
        show: (c) => c.can('parties', 'view') && (isFinance(c) || !!c.meta.finance?.executive),
      },
      {
        to: '/finance/invoices',
        label: 'nav.finInvoices',
        icon: Landmark,
        show: (c) => c.can('finance.invoices', 'view') && isFinance(c),
      },
      {
        to: '/finance/invoices/ready',
        label: 'nav.finInvoicesReady',
        icon: Inbox,
        show: (c) => c.can('finance.invoices', 'create') && isFinance(c),
      },
      // F6 [DECISIONS §30 Q5, Q13]: the receipts ledger for Finance and the executive; statement and ageing for them too —
      // Sales reaches its own customers' statement from the customer file.
      {
        to: '/finance/receipts',
        label: 'nav.finReceipts',
        icon: Wallet,
        show: (c) => isFinance(c) || !!c.meta.finance?.executive,
      },
      {
        to: '/finance/revenue',
        label: 'nav.finRevenue',
        icon: Landmark,
        show: (c) => isFinance(c) || !!c.meta.finance?.executive,
      },
      {
        to: '/finance/statement',
        label: 'nav.finCustomerStatement',
        icon: FileText,
        show: (c) => c.can('finance.invoices', 'view') && (isFinance(c) || !!c.meta.finance?.executive),
      },
      {
        to: '/finance/ageing',
        label: 'nav.finAgeing',
        icon: FileText,
        show: (c) => c.can('finance.invoices', 'view') && (isFinance(c) || !!c.meta.finance?.executive),
      },
      {
        to: '/incoming/marketing-expenses',
        label: 'nav.mktIncomingExpenses',
        icon: Wallet,
        show: (c) => !!c.meta.marketingRequests?.incomingHolders.includes('finance'),
      },
      {
        to: '/finance/sustainability-revenue',
        label: 'nav.susFinanceRevenue',
        icon: Wallet,
        show: (c) => !!c.meta.sustainability?.finance,
      },
      { to: '/ops/finance', label: 'nav.opsFinance', icon: Wallet, show: (c) => !!c.meta.ops?.finance },
      {
        to: '/finance/payroll',
        label: 'nav.financePayroll',
        icon: Wallet,
        show: (c) => c.can('finance.payroll', 'view'),
      },
      {
        to: '/finance/settlements',
        label: 'nav.financeSettlements',
        icon: Wallet,
        show: (c) => c.can('finance.settlements', 'view'),
      },
      {
        to: '/finance/reports',
        label: 'nav.finReports',
        icon: FileText,
        show: (c) =>
          (c.can('finance.reports', 'view') || c.can('finance.revenueReports', 'view')) &&
          c.can('exports', 'create'),
      },
      {
        to: '/finance/archive',
        label: 'nav.finArchive',
        icon: FileText,
        show: (c) => !!c.meta.finance?.reader || !!c.meta.finance?.canRaise,
      },
      {
        to: '/finance/ledger-exports',
        label: 'nav.finLedgerExports',
        icon: FileText,
        show: (c) => !!c.meta.finance?.finance,
      },
      {
        to: '/finance/settings',
        label: 'nav.finSettings',
        icon: Settings,
        show: (c) => !!c.meta.finance?.finance || !!c.meta.finance?.executive,
      },
      // I9 part 3a: «الملخص الأسبوعي» for «مدير المالية» (or the department's manager) and the executive.
      {
        to: '/insights/weekly',
        label: 'nav.weeklySummary',
        icon: ScrollText,
        show: (c) => c.hasRole('finance_manager', 'executive') || managesOwn(c, 'finance'),
      },
    ],
  },
  {
    code: 'hr',
    label: 'nav.hr',
    openFor: own('hr'),
    items: [
      {
        // «واجهة رئيسية لقسم الموارد البشرية» [HR §9.1]: HR officers and managers (who may approve requests or create files).
        to: '/hr',
        label: 'nav.hrHome',
        icon: Home,
        show: (c) =>
          c.can('hr.employees', 'view') &&
          c.scope('hr.employees') === 'all' &&
          (c.can('hr.requests', 'approve') || c.can('hr.employees', 'create')),
      },
      {
        to: '/hr/employees',
        label: 'nav.employees',
        icon: IdCard,
        show: (c) =>
          c.can('hr.employees', 'view') &&
          (c.can('hr.employees', 'create') ||
            c.can('hr.employees', 'export') ||
            c.hasRole('department_manager', 'executive')),
      },
      {
        // Same rule the API applies to the dashboard (review H5): whoever sees all employees.
        to: '/hr/dashboard',
        label: 'nav.hrDashboard',
        icon: Home,
        show: (c) => c.can('hr.employees', 'view') && c.scope('hr.employees') === 'all',
      },
      {
        // «واجهة الهيكل التنظيمي» [HR §9.2]: anyone who may see employee files; the tree is limited to their scope.
        to: '/hr/org-chart',
        label: 'nav.orgChart',
        icon: Building2,
        show: (c) =>
          c.can('hr.employees', 'view') &&
          (c.can('hr.employees', 'create') || c.hasRole('department_manager', 'executive')),
      },
      { to: '/hr/export', label: 'nav.export', icon: FileText, show: (c) => c.can('hr.employees', 'export') },
      {
        to: '/hr/requests',
        label: 'nav.hrRequests',
        icon: Inbox,
        show: (c) => c.can('hr.requests', 'approve'),
      },
      {
        to: '/hr/secondments',
        label: 'nav.secondments',
        icon: Briefcase,
        show: (c) => c.can('hr.employees', 'create'),
      },
      // H2 [HR §3.4, §3.5.1]: HR's attendance log, the shifts and the leave balances (department managers read-only).
      {
        to: '/hr/attendance',
        label: 'nav.hrAttendance',
        icon: Clock3,
        show: (c) => c.can('hr.attendance', 'view') && wider(c, 'hr.attendance'),
      },
      {
        to: '/hr/shifts',
        label: 'nav.shifts',
        icon: CalendarRange,
        show: (c) => c.can('hr.shifts', 'create'),
      },
      {
        to: '/hr/leave',
        label: 'nav.leave',
        icon: Palmtree,
        show: (c) => c.can('hr.leave', 'view') && wider(c, 'hr.leave'),
      },
      // H3a [HR §3.6–3.8]
      { to: '/hr/payroll', label: 'nav.payroll', icon: Wallet, show: (c) => c.can('hr.payroll', 'view') },
      {
        to: '/hr/performance',
        label: 'nav.performance',
        icon: Award,
        show: (c) =>
          c.can('hr.appraisals', 'view') &&
          wider(c, 'hr.appraisals') &&
          c.hasRole('hr_officer', 'hr_manager', 'executive'),
      },
      {
        to: '/hr/discipline',
        label: 'nav.discipline',
        icon: Gavel,
        show: (c) =>
          c.can('hr.discipline', 'create') ||
          (c.can('hr.discipline', 'view') && (c.scope('hr.discipline') ?? 'own') === 'all'),
      },
      // H3b [HR §3.2, §3.10]: recruitment for HR and department managers; end of service for HR.
      {
        to: '/hr/recruitment',
        label: 'nav.recruitment',
        icon: UserPlus,
        show: (c) =>
          c.can('hr.recruitment', 'create') ||
          (c.can('hr.recruitment', 'view') && wider(c, 'hr.recruitment')),
      },
      {
        to: '/hr/offboarding',
        label: 'nav.offboarding',
        icon: LogOut,
        show: (c) => c.can('hr.offboarding', 'view') && wider(c, 'hr.offboarding'),
      },
      {
        to: '/hr/training',
        label: 'nav.training',
        icon: GraduationCap,
        show: (c) => c.can('hr.training', 'view') && wider(c, 'hr.training'),
      },
      {
        to: '/hr/profile-changes',
        label: 'nav.profileChanges',
        icon: FileCheck2,
        show: (c) => wider(c, 'hr.profile_changes'),
      },
      // «دعوات تفعيل الحسابات» [DECISIONS §49]: HR invites employees to activate their accounts and follows each link.
      {
        to: '/hr/invitations',
        label: 'nav.invitations',
        icon: MailPlus,
        show: (c) => c.can('hr.invitations', 'view'),
      },
      // I9 part 3a: «الملخص الأسبوعي» for «مدير الموارد البشرية» (or the department's manager) and the executive.
      {
        to: '/insights/weekly',
        label: 'nav.weeklySummary',
        icon: ScrollText,
        show: (c) => c.hasRole('hr_manager', 'executive') || managesOwn(c, 'hr'),
      },
    ],
  },
  {
    code: 'admin',
    label: 'nav.admin',
    openFor: (c) => c.hasRole('system_admin'),
    items: [
      { to: '/admin/users', label: 'nav.users', icon: Users, show: (c) => c.can('users', 'view') },
      { to: '/admin/roles', label: 'nav.roles', icon: Shield, show: (c) => c.can('roles', 'view') },
      {
        to: '/admin/departments',
        label: 'nav.departments',
        icon: Building2,
        show: (c) => c.can('org.departments', 'edit'),
      },
      {
        to: '/admin/branches',
        label: 'nav.branches',
        icon: Building2,
        show: (c) => c.can('org.branches', 'edit'),
      },
      { to: '/admin/units', label: 'nav.units', icon: Building2, show: (c) => c.can('org.units', 'edit') },
      {
        to: '/admin/positions',
        label: 'nav.positions',
        icon: Briefcase,
        show: (c) => c.can('org.positions', 'edit'),
      },
      {
        to: '/admin/holidays',
        label: 'nav.holidays',
        icon: CalendarDays,
        show: (c) => c.can('holidays', 'edit'),
      },
      {
        to: '/admin/workflows',
        label: 'nav.workflows',
        icon: Workflow,
        show: (c) => c.can('workflows', 'view'),
      },
      {
        to: '/admin/settings',
        label: 'nav.settings',
        icon: Settings,
        show: (c) => c.can('settings', 'view'),
      },
      { to: '/admin/audit', label: 'nav.audit', icon: FileClock, show: (c) => c.can('audit', 'view') },
      { to: '/admin/outbox', label: 'nav.outbox', icon: Send, show: (c) => c.can('outbox', 'view') },
      // Server-rendered API document [SAL §18 (20)]; a plain link, not a client route.
      { to: '/api/v1/docs', label: 'nav.apiDocs', icon: FileCode2, show: (c) => c.can('api.docs', 'view') },
    ],
  },
];

/**
 * A department manager outside the department that owns an entry [DECISIONS §43 Q18–Q20, S9]: the owner's ruling keeps
 * what his work needs there and moves the rest into his own pages. The owning department's people keep every entry.
 */
const managerOutside = (dept: string, ownRoles: readonly string[]): NavWhen => ({
  roles: ['department_manager'],
  notDepartments: [dept],
  notRoles: ownRoles,
});
const FINANCE_ROLES = ['finance_staff', 'finance_manager'] as const;
const HR_ROLES = ['hr_officer', 'hr_manager'] as const;

/**
 * The owner's menu decisions over the entries above (DECISIONS §40 Q26; §42 «The menu»; §43 «The menu outside the
 * department»). A rule hides or renames an entry for the users its `when` describes; the page, its route and its API
 * stay. §42 Q25–Q27 are written here with §43's S9, for every department; slice R8 adds the rest of the Sales review's
 * menu (Q43 and «طلب تعاون مع موردين»).
 */
export const MENU_RULES: NavRule[] = [
  {
    to: '/sustainability/agreements',
    when: { can: { resource: 'sustainability.agreements', action: 'approve' } },
    label: 'nav.susAgreementApprovals',
    why: 'DECISIONS §26 Q7: the executive approves agreements [SUS §2.2]',
  },
  // ---- §42 Q25–Q27, every department ----
  {
    to: '/governance/notes',
    in: 'governance',
    when: { notDepartments: ['governance'], notRoles: ['executive'] },
    hide: true,
    why: 'DECISIONS §42 Q25, Q42: hidden outside Governance; a note reaches the department manager as a notification',
  },
  {
    to: '/financial-requests/delegates',
    in: 'finance',
    hide: true,
    why: 'DECISIONS §42 Q26: reached from the financial requests page (its delegates link)',
  },
  {
    to: '/hr/org-chart',
    in: 'hr',
    when: { roles: ['department_manager', 'executive'], notDepartments: ['hr'], notRoles: HR_ROLES },
    hide: true,
    why: 'DECISIONS §42 Q27: hidden for department managers and the executive, kept for HR',
  },
  // ---- §43 Q18–Q20 (S9): a department manager outside Finance keeps «الطلبات المالية» and «الأرشيف الإلكتروني» ----
  ...(['/finance', '/finance/custodies', '/financial-requests/statements', '/finance/reports'] as const).map(
    (to): NavRule => ({
      to,
      in: 'finance',
      when: managerOutside('finance', FINANCE_ROLES),
      hide: true,
      why: 'DECISIONS §43 Q18 (a): inside the financial requests page; the Finance dashboard leaves the menu',
    }),
  ),
  // ---- outside HR: his people, their attendance, leave and actions are in «لوحة تحكم الفريق» ----
  ...(['/hr/employees', '/hr/attendance', '/hr/leave', '/hr/discipline'] as const).map((to): NavRule => ({
    to,
    in: 'hr',
    when: managerOutside('hr', HR_ROLES),
    hide: true,
    why: 'DECISIONS §43 Q19 (a), §40 Q20: the team pages carry his people, attendance, leave and actions',
  })),
  // ---- GOV-r (b): Governance and Oversight reads no attendance (the API caps its grants to its own days) ----
  {
    to: '/manager/attendance',
    in: 'team',
    when: { departments: ['governance'] },
    hide: true,
    why: 'DECISIONS §34 GOV-r (b): Governance does not see attendance, lateness or absence; the API refuses it too',
  },
  // ---- outside Governance: he sets his department's targets in his own department, in the same store ----
  {
    to: '/governance/targets',
    in: 'governance',
    when: managerOutside('governance', []),
    hide: true,
    why: "DECISIONS §43 Q20 (a): his department's targets are set in his own department",
  },
  // ---- R8: the rest of the Sales review's menu ----
  // R8 [SAL §5; PRC §2; DECISIONS §42 «The menu», Q22–Q24]: the entry shows to the department managers and delegates who
  // raise a purchase request (`canRaise`); for the Sales department it is «طلب تعاون مع موردين» (R7's form).
  {
    to: '/purchase-requests',
    in: 'procurement',
    when: { departments: ['sales'] },
    label: 'nav.prcSupplierCooperation',
    why: 'DECISIONS §42 «The menu»: the supplier-cooperation label for the Sales department',
  },
  // ---- OR7: one table for every source in Operations ----
  // OR7 [OPS §2.1; DECISIONS §44 Q2 (a)]: the Operations desk works Sales' requests and Customer Service's transfers in
  // «الطلبات الواردة»; the two older pages leave its menu, and their addresses open the intake on that source (the
  // router's `OpsDeskToIntake`). The other receiving departments keep both entries.
  {
    to: '/incoming',
    in: 'sales',
    when: { departments: ['ops'] },
    hide: true,
    why: 'DECISIONS §44 Q2 (a): the Operations desk works these requests in its intake (/ops/requests)',
  },
  {
    to: '/incoming/cs',
    in: 'cs',
    when: { departments: ['ops'] },
    hide: true,
    why: 'DECISIONS §44 Q2 (a): the Operations desk works these transfers in its intake (/ops/requests)',
  },
  // R8 [SAL §11, §15; DECISIONS §42 Q43 (a)]: the representative reads his own target inside «مؤشرات الأداء» (R10), and the
  // address `/sales/targets` sends him there for the same month; the manager and the executive keep the entry.
  {
    to: '/sales/targets',
    in: 'sales',
    when: { scope: { resource: 'sales.targets', in: ['own'] } },
    hide: true,
    why: 'DECISIONS §42 Q43 (a): out of the menu of a user whose scope is own',
  },
];

// ---- Resolution -------------------------------------------------------------------------------------------------

/** Whether the user matches a rule's condition. */
export function matchesWhen(when: NavWhen | undefined, c: NavContext): boolean {
  if (!when) return true;
  if (when.departments && !(c.department && when.departments.includes(c.department))) return false;
  if (when.notDepartments && c.department && when.notDepartments.includes(c.department)) return false;
  if (when.roles && !c.hasRole(...when.roles)) return false;
  if (when.notRoles && c.hasRole(...when.notRoles)) return false;
  if (when.scope) {
    const s = c.scope(when.scope.resource);
    if (!s || !when.scope.in.includes(s)) return false;
  }
  if (when.can && !c.can(when.can.resource, when.can.action)) return false;
  return true;
}

/** An entry, section or tab as the user meets it: hidden (null) or with its label after the rules. */
export function resolve<T extends { to: string; label: string; show: (c: NavContext) => boolean }>(
  entry: T,
  where: GroupCode | SectionKey,
  c: NavContext,
  rules: readonly NavRule[] = MENU_RULES,
): T | null {
  if (!entry.show(c)) return null;
  let label = entry.label;
  for (const r of rules) {
    if (r.to !== entry.to || (r.in && r.in !== where) || !matchesWhen(r.when, c)) continue;
    if (r.hide) return null;
    if (r.label) label = r.label;
  }
  return label === entry.label ? entry : { ...entry, label };
}

/** The tabs of a section this user sees, in order. */
export function visibleTabs(
  section: NavSection,
  c: NavContext,
  rules: readonly NavRule[] = MENU_RULES,
): NavTab[] {
  return (section.tabs ?? []).flatMap((t) => resolve(t, section.key, c, rules) ?? []);
}

/** The seven sections this user sees (a section whose tabs are all hidden is hidden too — DECISIONS §40 Q29). */
export function visibleSections(c: NavContext, rules: readonly NavRule[] = MENU_RULES): NavSection[] {
  return SECTIONS.flatMap((s) => {
    const r = resolve(s, s.key, c, rules);
    if (!r) return [];
    if (s.tabs && !visibleTabs(s, c, rules).length) return [];
    return [r];
  });
}

/** The department groups this user sees, each with its visible entries; a group with none is left out. */
export function visibleGroups(c: NavContext, rules: readonly NavRule[] = MENU_RULES): NavGroup[] {
  return GROUPS.flatMap((g) => {
    const items = g.items.flatMap((i) => resolve(i, g.code, c, rules) ?? []);
    return items.length ? [{ ...g, items }] : [];
  });
}

/** The address a section opens on: its first tab the user sees, or its own address without tabs. */
export function landingOf(
  section: NavSection,
  c: NavContext,
  rules: readonly NavRule[] = MENU_RULES,
): string | undefined {
  if (!section.tabs) return section.to;
  return visibleTabs(section, c, rules)[0]?.to;
}

export const sectionByKey = (key: SectionKey): NavSection => SECTIONS.find((s) => s.key === key)!;

/** `path` is `to` or under it, segment by segment ('/' only matches itself). */
export function under(path: string, to: string): boolean {
  if (to === '/') return path === '/';
  return path === to || path.startsWith(`${to}/`);
}

/** The one address among `candidates` the current path belongs to: the longest that contains it. */
export function activeAddress(path: string, candidates: readonly string[]): string | undefined {
  let best: string | undefined;
  for (const to of candidates) if (under(path, to) && (!best || to.length > best.length)) best = to;
  return best;
}

/** Every address a section answers for: its own, its tabs' and its detail pages'. */
export const sectionAddresses = (s: NavSection): string[] => [
  s.to,
  ...(s.tabs ?? []).map((t) => t.to),
  ...(s.also ?? []),
];
