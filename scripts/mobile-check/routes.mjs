/**
 * The pages of the staff web app, read from apps/web/src/router.tsx (the one place they are declared), for the phone
 * audit `pnpm check:mobile` (docs/MOBILE_PLAN.md). Pure functions: no browser, no server — unit-tested in
 * apps/web/src/test/mobileCheck.test.ts against the real router.
 */

/** Pages outside the signed-in shell, or answered by the server: audited once without an account, or never. */
export const GUEST_PATHS = ['/login', '/forgot-password'];
// The second factor, the forced password change and the reset link are reached in a state, not by a link: the audit
// opens them apart (scripts/check-mobile.mjs, STATE_PATHS). The invitation page opens only with a live, personal link
// (DECISIONS §49), never from another page.
const NEVER = new Set(['*', '/api/*', '/reset-password', '/mfa', '/change-password', '/invite/:token']);

/**
 * Every `path: '…'` of the router. `static` are addresses that can be opened as they are; `params` hold a `:name`
 * segment and are opened only through a link found on another page (a real record of the sample data).
 */
export function parseRoutes(source) {
  const all = [...source.matchAll(/\bpath:\s*'([^']+)'/g)].map((m) => m[1]);
  const unique = [...new Set(all)].filter((p) => !NEVER.has(p) && !GUEST_PATHS.includes(p));
  return {
    static: unique.filter((p) => !p.includes(':')).sort(),
    params: unique.filter((p) => p.includes(':')).sort(),
  };
}

/** Compiled patterns, the static ones first so `/tasks/board` wins over `/tasks/:id`. */
export function compilePatterns({ static: fixed, params }) {
  const toRe = (p) =>
    new RegExp(
      '^' +
        p
          .split('/')
          .map((seg) => (seg.startsWith(':') ? '[^/]+' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
          .join('/') +
        '/?$',
    );
  return [
    ...fixed.map((p) => ({ pattern: p, re: toRe(p), param: false })),
    ...params
      // more literal segments first: `/hr/performance/appraisals/:id` before `/hr/:x/:y`
      .slice()
      .sort(
        (a, b) =>
          b.split('/').filter((s) => !s.startsWith(':')).length -
          a.split('/').filter((s) => !s.startsWith(':')).length,
      )
      .map((p) => ({ pattern: p, re: toRe(p), param: true })),
  ];
}

/** The router pattern an address belongs to (query and hash ignored), or null for an address outside the app. */
export function matchRoute(href, patterns) {
  let path = href;
  try {
    path = new URL(href, 'http://x').pathname;
  } catch {
    return null;
  }
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  return patterns.find((p) => p.re.test(path)) ?? null;
}

/** Arabic names of the app's areas, by the first segment of the address (the report groups pages by them). */
const AREAS = {
  '': 'الرئيسية (لكل حساب)',
  me: 'الملف الشخصي',
  manager: 'لوحة الفريق',
  tasks: 'مهامي',
  calendar: 'التقويم',
  notifications: 'الإشعارات',
  news: 'الأخبار',
  reports: 'تقارير الموظفين',
  tickets: 'التذاكر',
  search: 'البحث',
  insights: 'المؤشرات',
  discussions: 'النقاشات',
  incoming: 'الوارد',
  'financial-requests': 'الطلبات المالية',
  'purchase-requests': 'طلبات الشراء',
  admin: 'إدارة النظام',
  hr: 'الموارد البشرية',
  sales: 'المبيعات',
  cs: 'خدمة العملاء',
  ops: 'التشغيل',
  procurement: 'المشتريات',
  finance: 'المالية',
  marketing: 'التسويق',
  sustainability: 'التنمية المستدامة',
  it: 'التقنية',
  legal: 'الشؤون القانونية',
  governance: 'الحوكمة والرقابة',
  bd: 'تطوير الأعمال',
  coding: 'الترميز',
  login: 'الدخول',
  mfa: 'المصادق',
  'change-password': 'تغيير كلمة المرور',
  'reset-password': 'إعادة تعيين كلمة المرور',
  'forgot-password': 'استعادة كلمة المرور',
};

/** The area key of an address: its first segment. */
export function areaOf(path) {
  return path.split('?')[0].split('/')[1] ?? '';
}

export function areaName(key) {
  return AREAS[key] ?? key;
}
