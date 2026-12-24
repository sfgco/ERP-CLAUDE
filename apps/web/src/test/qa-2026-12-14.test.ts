import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as shared from '@eayni/shared';
import { OPS_MANAGER_SETTINGS, SETTING_DEFINITIONS } from '@eayni/shared';
import { OPS_SETTING_KIND } from '@/pages/ops/settingKinds';
import { describeDevice } from '@/lib/device';
import { auditModuleOptions, auditResourceLabel } from '@/lib/auditLabels';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ApiError } from '@/lib/api';
import { isForbidden, retryQuery } from '@/lib/errors';
import { ACCESS_GATES } from '@/lib/accessGates';
import { Field, Input, Select, Textarea } from '@/shared/ui';

/** Regression tests for the QA findings of 2026-12-14 (ERP-001 … ERP-032). */

const webSrc = fileURLToPath(new URL('..', import.meta.url));
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.test.ts')) out.push(p);
  }
  return out;
}
const pages = walk(join(webSrc, 'pages'));
const read = (p: string) => readFileSync(p, 'utf8');
const rel = (p: string) => relative(webSrc, p);

describe('ERP-001 — a page never casts a nullable editing state to read its id', () => {
  it('no `(editing as X)._id`: the dialog body renders while editing is null', () => {
    const offenders = pages
      .filter((p) => /\((?:editing|edit|selected)\s+as\s+\w+\)\._id/.test(read(p)))
      .map(rel);
    expect(offenders).toEqual([]);
  });
});

describe('ERP-002 — every Operations setting has an editor kind that fits its value', () => {
  it('each key of OPS_MANAGER_SETTINGS has an explicit kind', () => {
    expect(Object.keys(OPS_SETTING_KIND).sort()).toEqual([...OPS_MANAGER_SETTINGS].sort());
  });
  it("each kind matches the shape of the setting's default", () => {
    const fits = (kind: string, v: unknown): boolean => {
      switch (kind) {
        case 'cities':
          return !!v && typeof v === 'object' && !Array.isArray(v);
        case 'boolean':
          return typeof v === 'boolean';
        case 'number':
          return v === null || typeof v === 'number';
        case 'numberList':
          return v === null || (Array.isArray(v) && v.every((x) => typeof x === 'number'));
        case 'textList':
          return Array.isArray(v) && v.every((x) => typeof x === 'string');
        // OR6: the monthly report's areas and the ids of its paper items.
        case 'areas':
          return (
            Array.isArray(v) &&
            v.every(
              (x) => !!x && typeof x === 'object' && typeof x.key === 'string' && Array.isArray(x.cities),
            )
          );
        case 'itemList':
          return Array.isArray(v) && v.every((x) => typeof x === 'string');
        // OR10: each visit type's photo fields.
        case 'photoFields':
          return (
            !!v &&
            typeof v === 'object' &&
            !Array.isArray(v) &&
            Object.values(v).every(
              (l) => Array.isArray(l) && l.every((f) => !!f && typeof f.key === 'string' && typeof f.required === 'boolean'),
            )
          );
        default:
          return false;
      }
    };
    const defs = SETTING_DEFINITIONS as Record<string, { default: unknown }>;
    const misfits = Object.entries(OPS_SETTING_KIND)
      .filter(([key, kind]) => !fits(kind, defs[key]?.default))
      .map(([key, kind]) => `${key}: ${kind} ≠ ${JSON.stringify(defs[key]?.default)}`);
    expect(misfits).toEqual([]);
  });
});

describe('ERP-003 — every notification type has Arabic text', () => {
  it('i18n resolves notifications.types.<type> for each NOTIFICATION_TYPES entry', async () => {
    const { NOTIFICATION_TYPES } = await import('@eayni/shared');
    const { default: i18n } = await import('@/i18n');
    await i18n.loadLanguages('ar');
    const missing = NOTIFICATION_TYPES.filter((type) => {
      const v = i18n.t(`notifications.types.${type}`, { defaultValue: '' });
      return typeof v !== 'string' || !v || /^[a-z_.]+$/.test(v);
    });
    expect(missing).toEqual([]);
  });
});

describe('QA 2026-12-14 — the session device reads as browser and system [ERP-027]', () => {
  it('names the browser and system of common user agents, Chromium-based browsers before Chrome', () => {
    const mac =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    const iphone =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
    const edge =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
    const android =
      'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36';
    expect(describeDevice(mac)).toEqual({ browser: 'Chrome', os: 'macOS' });
    expect(describeDevice(iphone)).toEqual({ browser: 'Safari', os: 'iOS' });
    expect(describeDevice(edge)).toEqual({ browser: 'Edge', os: 'Windows' });
    expect(describeDevice(android)).toEqual({ browser: 'Samsung Internet', os: 'Android' });
    expect(describeDevice('curl/8.7.1')).toEqual({ browser: undefined, os: undefined });
    expect(describeDevice(undefined)).toEqual({});
  });
});

/**
 * Locale maps the screens read a code through (`t(`ns.${code}`)`), paired with the code list they label (ERP-003,
 * ERP-010, ERP-011): a code added to the list without a label here fails, instead of showing the raw key on screen.
 */
const LOCALE_LABELS: [string, keyof typeof shared][] = [
  ['performance.cycleStates', 'APPRAISAL_CYCLE_STATES'],
  ['performance.states', 'APPRAISAL_STATES'],
  ['performance.goalStates', 'GOAL_STATES'],
  ['performance.planStates', 'IMPROVEMENT_PLAN_STATES'],
  ['attendance.statuses', 'ATTENDANCE_DAY_STATUSES'],
  ['hr.status', 'EMPLOYEE_STATUSES'],
  ['hr.contractStatuses', 'CONTRACT_STATUSES'],
  ['discipline.states', 'DISCIPLINARY_STATES'],
  ['payroll.states', 'PAYROLL_RUN_STATES'],
  ['recruitment.states', 'REQUISITION_STATES'],
  ['recruitment.interviewStates', 'INTERVIEW_STATES'],
  ['recruitment.offerStates', 'OFFER_STATES'],
  ['training.states', 'TRAINING_STATES'],
  ['training.planStates', 'TRAINING_PLAN_STATES'],
  ['training.needStates', 'TRAINING_NEED_STATES'],
  ['training.participantStatuses', 'PARTICIPANT_STATUSES'],
  ['offboarding.states', 'OFFBOARDING_STATES'],
  ['offboarding.settlementStates', 'SETTLEMENT_STATES'],
  ['profile.changeStates', 'PROFILE_CHANGE_STATES'],
  ['tickets.states', 'TICKET_STATES'],
  ['tasks.status', 'TASK_STATUSES'],
  ['tasks.priorities', 'PRIORITIES'],
  ['calendar.statuses', 'EVENT_STATUSES'],
  ['reports.states', 'REPORT_STATES'],
  ['news.states', 'NEWS_STATES'],
  ['sales.statuses', 'CUSTOMER_STATUSES'],
  ['sales.leadStates', 'LEAD_STATES'],
  ['sales.quoteStates', 'QUOTE_STATES'],
  ['sales.orderStates', 'SALES_ORDER_STATES'],
  ['sales.contractStates', 'CONTRACT_STATES'],
  ['sales.collectionStates', 'COLLECTION_STATES'],
  ['sales.contracts.scheduleStatuses', 'SCHEDULE_STATUSES'],
  ['sales.kpi.statuses', 'KPI_STATUSES'],
  ['cs.kpi.statuses', 'KPI_STATUSES'],
  ['prc.kpi.statuses', 'KPI_STATUSES'],
  ['mkt.projectStates', 'MKT_PROJECT_STATES'],
  ['mkt.campaignStates', 'MKT_CAMPAIGN_STATES'],
  ['mkt.contentStates', 'MKT_CONTENT_STATES'],
  ['mkt.planStates', 'MKT_PLAN_STATES'],
  ['mkt.plans.itemStatuses', 'MKT_PLAN_ITEM_STATUSES'],
  ['mkt.expenseStates', 'MKT_EXPENSE_STATES'],
  ['mkt.ticketStates', 'MKT_TICKET_STATES'],
  ['mkt.assets.states', 'MKT_ASSET_STATES'],
  ['fin.states', 'FIN_REQUEST_STATES'],
  ['fin.priorities', 'FIN_PRIORITIES'],
  ['fin.pay.states', 'FIN_PAYMENT_STATES'],
  ['fin.custody.states', 'FIN_CUSTODY_STATES'],
  ['fin.statements.states', 'FIN_STATEMENT_STATES'],
  ['fin.inv.notes.states', 'INVOICE_NOTE_STATES'],
  ['prc.states', 'PRC_REQUEST_STATES'],
  ['prc.suppliers.requestStates', 'PRC_SUPPLIER_REQUEST_STATES'],
  ['gov.notes.states', 'GOV_NOTE_STATES'],
  ['gov.home.status', 'GOV_TASK_STATUSES'],
  ['gov.targets.statuses', 'TARGET_STATUSES'],
  ['bd.growth.states', 'BD_GROWTH_STATES'],
  ['bd.improvements.states', 'BD_IMPROVEMENT_STATES'],
  ['bd.plans.states', 'BD_PLAN_STATES'],
  ['bd.projects.states', 'BD_PROJECT_STATES'],
  ['bd.recommendations.states', 'BD_RECOMMENDATION_STATES'],
  ['bd.risks.states', 'BD_RISK_STATES'],
  ['bd.savings.states', 'BD_SAVING_STATES'],
  ['bd.tasks.priorities', 'BD_TASK_PRIORITIES'],
];

describe('QA 2026-12-14 — every status, priority and state code has an Arabic label [ERP-003, ERP-010, ERP-011]', () => {
  const locale = JSON.parse(readFileSync(join(webSrc, 'locales', 'ar', 'common.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  const at = (path: string) =>
    path
      .split('.')
      .reduce<unknown>(
        (o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined),
        locale,
      );

  it.each(LOCALE_LABELS)('%s labels every code of %s', (path, list) => {
    const map = at(path) as Record<string, unknown> | undefined;
    const codes = shared[list] as unknown as readonly string[];
    expect(Array.isArray(codes), list).toBe(true);
    expect(codes.filter((c) => typeof map?.[c] !== 'string' || !String(map[c]).trim())).toEqual([]);
  });

  it('every shared state, status and priority list with an `_AR` map labels all its codes', () => {
    const missing: string[] = [];
    for (const [name, value] of Object.entries(shared)) {
      const m = /^(.*)_(STATES|STATUSES|PRIORITIES)$/.exec(name);
      if (!m || !Array.isArray(value)) continue;
      const mapName = `${m[1]}_${{ STATES: 'STATE', STATUSES: 'STATUS', PRIORITIES: 'PRIORITY' }[m[2]]}_AR`;
      const map = (shared as Record<string, unknown>)[mapName] as Record<string, unknown> | undefined;
      if (!map) continue;
      // A map keyed by kind first (SUS_REQUEST_STATE_AR[kind][state]) labels the codes once per kind.
      const nested = Object.values(map).every((v) => v && typeof v === 'object');
      const maps = nested
        ? Object.entries(map).map(([k, v]) => [`${mapName}.${k}`, v as Record<string, unknown>] as const)
        : [[mapName, map] as const];
      for (const [label, labels] of maps)
        for (const c of value as string[]) if (typeof labels[c] !== 'string') missing.push(`${label}.${c}`);
    }
    expect(missing).toEqual([]);
  });
});

/** Internal references (spec sections, decision numbers, plan questions) belong in code comments, never on screen. */
const INTERNAL_REF = /§|DECISIONS|(^|[\s(«])Q\d+\b/;

describe('QA 2026-12-14 — screens show no internal references [ERP-023]', () => {
  it('no Arabic copy carries a section sign, a DECISIONS number or a plan question tag', () => {
    const locale = JSON.parse(readFileSync(join(webSrc, 'locales', 'ar', 'common.json'), 'utf8')) as unknown;
    const hits: string[] = [];
    (function visit(o: unknown, path: string) {
      if (typeof o === 'string') {
        if (INTERNAL_REF.test(o)) hits.push(`${path}: ${o}`);
      } else if (o && typeof o === 'object')
        for (const [k, v] of Object.entries(o)) visit(v, path ? `${path}.${k}` : k);
    })(locale, '');
    expect(hits).toEqual([]);
  });

  it('no setting label or description carries one either', () => {
    const hits = Object.values(SETTING_DEFINITIONS).flatMap((d) =>
      [d.labelAr, d.descriptionAr]
        .filter((s): s is string => !!s && INTERNAL_REF.test(s))
        .map((s) => `${d.key}: ${s}`),
    );
    expect(hits).toEqual([]);
  });
});

describe('QA 2026-12-14 — numbers use the digits dates use [ERP-013]', () => {
  // Business Development shows Arabic-Indic digits at the owner's request (DECISIONS §35, BD walk point 1); Customer
  // Service and Governance do as well. Whether one digit system applies everywhere is the owner's call (DECISIONS §41.4).
  const ARABIC_INDIC_BY_DECISION = ['pages/bd/', 'pages/cs/', 'pages/governance/'];
  it('outside those, no formatter asks for bare ar-SA, which renders Arabic-Indic digits beside Latin dates', () => {
    const bare = walk(webSrc)
      .map((p) => relative(webSrc, p))
      .filter((p) => !ARABIC_INDIC_BY_DECISION.some((d) => p.startsWith(d)))
      .filter((p) => /['"`]ar-SA['"`]/.test(readFileSync(join(webSrc, p), 'utf8')));
    expect(bare).toEqual([]);
  });
});

describe('QA 2026-12-14 — a page asks the API only what its reader may read [ERP-009, ERP-021, ERP-022]', () => {
  const src = (p: string) => readFileSync(join(webSrc, p), 'utf8');

  it('the export resources are asked through one hook, gated on exports:view', () => {
    const callers = walk(webSrc)
      .filter((p) => readFileSync(p, 'utf8').includes("'/export/resources'"))
      .map((p) => relative(webSrc, p));
    expect(callers).toEqual(['lib/exportResources.ts']);
    expect(src('lib/exportResources.ts')).toContain("enabled: enabled && can('exports', 'view')");
  });

  it('the quote and contract dialogs, which list customers, are mounted only while open', () => {
    expect(src('pages/sales/pricing/QuotesPage.tsx')).toMatch(/\{open && \(\s*<QuoteBuilderDialog/);
    const contracts = src('pages/sales/pricing/ContractsPage.tsx');
    expect(contracts).toMatch(/\{open && <ContractDialog/);
    expect(contracts).toMatch(/\{renewOpen && <ContractDialog/);
  });

  it("Marketing's incoming pages do not list Marketing's projects", () => {
    expect(src('pages/marketing/RequestsPages.tsx')).toContain('useProjects({}, !incoming)');
  });
});

describe('QA 2026-12-14 — the page fits a phone [ERP-015, ERP-028]', () => {
  it('a grid with no column below a breakpoint gets one column that may shrink, in the base layer', () => {
    const css = read(join(webSrc, 'styles.css'));
    // In the base layer, so every grid-cols-* utility still wins; :where() keeps it at zero specificity.
    expect(css).toMatch(
      /@layer base\s*\{\s*:where\(\.grid\)\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\);/,
    );
  });
});

describe('QA 2026-12-14 — the audit log screen names what it shows [ERP-017]', () => {
  const audit = (
    JSON.parse(read(join(webSrc, 'locales', 'ar', 'common.json'))) as {
      admin: {
        audit: Record<'actions' | 'modules' | 'resourceNames' | 'fieldNames', Record<string, string>>;
      };
    }
  ).admin.audit;
  const apiSrc = fileURLToPath(new URL('../../../api/src', import.meta.url));

  it('every audit action has an Arabic name', () => {
    expect(shared.AUDIT_ACTIONS.filter((a) => !audit.actions[a])).toEqual([]);
  });

  it('every resource code the API writes is named, after its department', () => {
    const codes = new Set<string>();
    const pattern =
      // QA ADM-2: camelCase segments too (`finance.ledgerExport`), which the first pattern left out.
      /(?:\bresource|\bRESOURCE|\bRES|[aA]uditResource)\s*[:=]\s*['`]([a-z][a-zA-Z_]*(?:\.[a-zA-Z_]+)*)['`]/g;
    for (const f of walk(apiSrc)) for (const m of read(f).matchAll(pattern)) codes.add(m[1]);
    codes.add('sales.report.monthly_revenue'); // SALES_REPORT_RESOURCE(code) builds `sales.report.<code>`
    expect(codes.size).toBeGreaterThan(200);
    const named = (code: string) => {
      const parts = code.split('.');
      return parts.some((_, n) => audit.resourceNames[parts.slice(0, n + 1).join('.')]);
    };
    expect([...codes].filter((c) => !named(c) || !audit.modules[c.split('.')[0]])).toEqual([]);
  });

  it('a code reads as its department and its name; an unknown one is shown as stored', () => {
    expect(auditResourceLabel('hr.discipline', audit.resourceNames, audit.modules)).toBe(
      'الموارد البشرية — الإنذارات والجزاءات',
    );
    expect(auditResourceLabel('sales.report.monthly_revenue', audit.resourceNames, audit.modules)).toBe(
      'المبيعات — تقرير',
    );
    expect(auditResourceLabel('tasks', audit.resourceNames, audit.modules)).toBe('المهام');
    expect(auditResourceLabel('nobody.knows', audit.resourceNames, audit.modules)).toBe('nobody.knows');
  });

  it('the department filter offers each Arabic name once, with every code that carries it', () => {
    const options = auditModuleOptions(audit.modules);
    expect(new Set(options.map((o) => o.label)).size).toBe(options.length);
    expect(options.find((o) => o.label === 'المالية')?.value).toBe('fin,finance');
    for (const o of options) expect(o.value).toMatch(/^[a-z_]+(,[a-z_]+)*$/);
  });

  it('the fields the seeded log changes most are named', () => {
    for (const f of ['status', 'statusReason', 'reportOverdueNotifiedAt', 'state', 'assigneeUserId', 'note'])
      expect(audit.fieldNames[f], f).toBeTruthy();
  });
});

describe('QA 2026-12-14 — one no-permission page, before the page loads [ERP-020]', () => {
  const router = read(join(webSrc, 'router.tsx'));
  const guards = read(join(webSrc, 'shared/layout/guards.tsx'));

  it('a missing grant shows the no-permission page, never a silent jump home', () => {
    const body = guards.slice(
      guards.indexOf('export function RequirePermission'),
      guards.indexOf('export function RequireGate'),
    );
    expect(body).toContain('<ForbiddenPage />');
    expect(body).not.toContain('Navigate');
  });

  it("the pages QA opened without reach sit behind a guard that answers from the module's reach", () => {
    const gated: Record<string, string> = {
      '/finance/settings': 'financeReader',
      '/finance/payments': 'financeReader',
      '/procurement/settings': 'procurementReader',
      '/procurement/suppliers': 'procurementSuppliers',
      '/it/settings': 'itReader',
      '/it/security': 'itSecurity',
      '/governance/settings': 'governanceReader',
      '/bd/settings': 'bdReader',
      '/ops/weights': 'opsWeights',
    };
    for (const [path, gate] of Object.entries(gated))
      expect(router, path).toMatch(
        new RegExp(`element: <RequireGate gate="${gate}" />,\\s*children: \\[\\{ path: '${path}',`),
      );
    expect(router).toMatch(
      /<RequirePermission resource="marketing\.expenses" action="view" \/>,\s*children: \[\{ path: '\/marketing\/expenses',/,
    );
  });

  it("each gate equals the API's reach for the page", () => {
    const none = () => false;
    expect(ACCESS_GATES.financeReader.allow([{ reader: true }], none)).toBe(true);
    expect(ACCESS_GATES.financeReader.allow([{ reader: false, finance: false }], none)).toBe(false);
    // Finance edits the party master, so it reads Procurement's suppliers without being a Procurement reader
    expect(
      ACCESS_GATES.procurementSuppliers.allow([{ reader: false }], (r, a) => r === 'parties' && a === 'edit'),
    ).toBe(true);
    expect(ACCESS_GATES.procurementSuppliers.allow([{ reader: false }], none)).toBe(false);
    expect(ACCESS_GATES.itSecurity.allow([{ reader: false, admin: true }], none)).toBe(true);
    expect(ACCESS_GATES.itReader.allow([{ reader: false, admin: true }], none)).toBe(false);
    expect(ACCESS_GATES.opsWeights.allow([{ reader: false }, { can: { viewWeights: true } }], none)).toBe(
      true,
    );
    expect(ACCESS_GATES.opsWeights.allow([{ reader: false }, { can: {} }], none)).toBe(false);
  });

  it('a refusal is not retried: no second request, no retry button', () => {
    const refused = new ApiError(403, 'forbidden', '');
    expect(isForbidden(refused)).toBe(true);
    expect(retryQuery(0, refused)).toBe(false);
    expect(retryQuery(0, new ApiError(404, 'not_found', ''))).toBe(false);
    expect(retryQuery(0, new ApiError(500, 'server', ''))).toBe(true);
    expect(retryQuery(0, new ApiError(0, 'network', ''))).toBe(true);
    expect(retryQuery(1, new ApiError(500, 'server', ''))).toBe(false);
    const ui = read(join(webSrc, 'shared/ui/index.tsx'));
    expect(ui).toContain('{onRetry && !isForbidden(error) && (');
    expect(read(join(webSrc, 'main.tsx'))).toContain('retry: retryQuery');
  });
});

describe('QA 2026-12-14 — an unknown address and a server address [ERP-029, ERP-016]', () => {
  const router = read(join(webSrc, 'router.tsx'));
  it('no route matches → the not-found page inside the shell, after every other route', () => {
    expect(router).toContain("{ path: '*', element: <NotFoundPage /> }");
    expect(router.indexOf("{ path: '*'")).toBeGreaterThan(router.indexOf("path: '/admin/outbox'"));
  });
  it('/api/… reached inside the app is loaded from the server, not shown as an app page', () => {
    expect(router).toContain("{ path: '/api/*', element: <ServerAddressPage /> }");
    const page = read(join(webSrc, 'shared/layout/StatusPages.tsx'));
    expect(page).toContain('window.location.replace(href)');
  });
});

describe('QA 2026-12-14 — sign-in fields say what is wrong, to the eye and to a screen reader [ERP-030, ERP-031]', () => {
  it('an empty email is «required»; a malformed one is «invalid»', () => {
    const empty = shared.loginSchema.safeParse({ email: '', password: 'x' });
    expect(empty.success).toBe(false);
    expect(empty.error!.issues[0]).toMatchObject({ path: ['email'], message: 'البريد الإلكتروني مطلوب' });
    const spaces = shared.forgotPasswordSchema.safeParse({ email: '   ' });
    expect(spaces.error!.issues[0].message).toBe('البريد الإلكتروني مطلوب');
    const bad = shared.loginSchema.safeParse({ email: 'not-an-email', password: 'x' });
    expect(bad.error!.issues[0].message).toBe('بريد إلكتروني غير صالح');
  });

  it('a control inside a Field with an error is aria-invalid and described by the message; with a hint, by the hint', () => {
    for (const control of [Input, Select, Textarea] as const) {
      const html = renderToStaticMarkup(
        createElement(Field, { label: 'L', error: 'E', children: createElement(control as never) }),
      );
      const id = /<span id="([^"]+)" class="[^"]*text-red-600">E<\/span>/.exec(html)?.[1];
      expect(id, html).toBeTruthy();
      expect(html).toContain('aria-invalid="true"');
      expect(html).toContain(`aria-describedby="${id}"`);
    }
    const hinted = renderToStaticMarkup(
      createElement(Field, { label: 'L', hint: 'H', children: createElement(Input) }),
    );
    expect(hinted).not.toContain('aria-invalid');
    expect(hinted).toMatch(/aria-describedby="([^"]+)"[\s\S]*<span id="\1"[^>]*>H<\/span>/);
    const plain = renderToStaticMarkup(createElement(Field, { label: 'L', children: createElement(Input) }));
    expect(plain).not.toContain('aria-');
  });

  it('the forgot-password email offers the saved address [ERP-031]', () => {
    expect(read(join(webSrc, 'pages/auth/ForgotPasswordPage.tsx'))).toMatch(
      /<Input type="email"[^>]*autoComplete="email"/,
    );
  });
});
