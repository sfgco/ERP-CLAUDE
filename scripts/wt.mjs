#!/usr/bin/env node
/**
 * Department worktrees — docs/WORKTREES.md.
 *
 *   pnpm wt:list                      every department: folder, branch, ports, database
 *   pnpm wt:new   <dept> <slice>      ../erp-1-<dept> on branch <prefix>-<slice> (the prefix is the code unless the row names one) from the latest origin/main (or an existing branch), .env, pnpm install, seed
 *   pnpm wt:env   <dept>              (re)write that worktree's .env from the table
 *   pnpm wt:dev   <dept>              start its API + web on its own ports and database (main = the erp-1 checkout)
 *   pnpm wt:sync  <dept> [--rebase]   bring origin/main into the branch (merge by default; --rebase needs the owner's OK to force-push)
 *   pnpm wt:check [<dept>] [--full|--plan] quick check (DECISIONS §37): lint + typecheck + format of the changed files + web
 *                                     build when touched + the smoke tests and the tests of the modules the branch changed;
 *                                     --full runs every department's tests instead; --plan only prints what it would run.
 *                                     Then the shared files it touched and ff-mergeable? Without <dept>: the worktree it
 *                                     runs from (an erp-1-infra-… folder too).
 *                                     The full suite is mandatory in CI (static + the four api-tests shards + security) before a merge.
 *   pnpm wt:rm    <dept>              remove the worktree folder when clean and pushed; the branch is always kept
 *
 * wt:new also adds the folder to ../eayni-erp.code-workspace (the VS Code multi-root workspace beside the worktrees, outside
 * every repo, never committed) under the department's Arabic name, and wt:rm removes it — so each department is its own
 * Explorer folder and departments never get mixed (owner decision 2026-11-26).
 *
 * Plain Node, no dependencies. Never deletes a branch, never force-pushes, never touches `deploy-aws`, never checks
 * out another branch in the main checkout (erp-1 ALWAYS stays on main).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, posix, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * One row per department (CLAUDE.md "Modules"); ports and databases never overlap. `main` is the erp-1 checkout itself.
 * API ports 4000 + 100 per department; web ports 5200 + 10 per department — deliberately outside Vite's default range
 * (5173, 5174, …), which the owner's other local Vite projects occupy (owner decision 2026-11-25). API 5000 is skipped:
 * macOS AirPlay Receiver listens on it, so Legal takes 5100 (owner prompt 2026-12-07). Governance takes API 5400 and web
 * 5310: API 5200 and 5300 are already web ports (main's and Legal's), so the API goes to the next free hundred (owner
 * prompt 2026-12-08). Business Development takes API 5500 and web 5320, the next free pair after Governance's (owner
 * prompt 2026-12-09).
 */
export const DEPARTMENTS = {
  main: { api: 4000, web: 5200, db: 'eayni_main', nameAr: 'الفرع الرئيسي', owns: [] },
  sales: {
    api: 4100,
    web: 5210,
    db: 'eayni_sales',
    nameAr: 'المبيعات',
    owns: ['apps/api/src/modules/sales/', 'apps/api/src/modules/crm/', 'apps/api/src/seedSales.ts', 'apps/web/src/pages/sales/', 'packages/shared/src/schemas/sales', 'packages/shared/src/schemas/crm.ts', 'docs/SALES', 'docs/prompts/sales.md'],
  },
  hr: {
    api: 4200,
    web: 5220,
    db: 'eayni_hr',
    nameAr: 'الموارد البشرية',
    owns: [
      'apps/api/src/modules/hr/',
      'apps/api/src/seedHr.ts',
      'apps/api/src/seedAttendance.ts',
      'apps/api/src/seedRequests.ts',
      'apps/api/src/seedEmployeeReports.ts',
      'apps/api/src/seedH3a.ts',
      'apps/web/src/pages/hr/',
      'apps/web/src/pages/me/',
      'apps/web/src/pages/manager/',
      'apps/web/src/pages/requests/',
      'apps/web/src/pages/reports/',
      'apps/web/src/pages/dashboards/HrDashboardPage.tsx',
      'packages/shared/src/schemas/hr',
      'packages/shared/src/schemas/attendance.ts',
      'packages/shared/src/schemas/payroll.ts',
      'packages/shared/src/schemas/performance.ts',
      'packages/shared/src/schemas/training.ts',
      'packages/shared/src/schemas/portal.ts',
      'docs/HR',
      'docs/prompts/hr.md',
    ],
  },
  finance: { api: 4300, web: 5230, db: 'eayni_finance', nameAr: 'المالية', owns: ['apps/api/src/modules/finance/', 'apps/web/src/pages/finance/', 'packages/shared/src/schemas/finance', 'docs/FINANCE', 'docs/prompts/finance.md'] },
  cs: { api: 4400, web: 5240, db: 'eayni_cs', nameAr: 'خدمة العملاء', owns: ['apps/api/src/modules/cs/', 'apps/api/src/seedCs.ts', 'apps/web/src/pages/cs/', 'packages/shared/src/schemas/cs', 'docs/CS', 'docs/prompts/cs.md'] },
  ops: { api: 4500, web: 5250, db: 'eayni_ops', nameAr: 'التشغيل', owns: ['apps/api/src/modules/ops/', 'apps/api/src/seedOps.ts', 'apps/api/src/test/opsFixtures.ts', 'apps/web/src/pages/ops/', 'packages/shared/src/schemas/ops', 'docs/OPS', 'docs/prompts/ops.md'] },
  procurement: { api: 4600, web: 5260, db: 'eayni_procurement', nameAr: 'المشتريات', owns: ['apps/api/src/modules/procurement/', 'apps/api/src/seedProcurement.ts', 'apps/api/src/test/prcFixtures.ts', 'apps/web/src/pages/procurement/', 'packages/shared/src/schemas/procurement', 'docs/PRC', 'docs/prompts/procurement.md'] },
  marketing: { api: 4700, web: 5270, db: 'eayni_marketing', nameAr: 'التسويق', owns: ['apps/api/src/modules/marketing/', 'apps/web/src/pages/marketing/', 'packages/shared/src/schemas/marketing', 'docs/MARKETING', 'docs/prompts/marketing.md', 'apps/api/src/seedMarketing.ts'] },
  sustainability: { api: 4800, web: 5280, db: 'eayni_sustainability', nameAr: 'الاستدامة', owns: ['apps/api/src/modules/sustainability/', 'apps/web/src/pages/sustainability/', 'packages/shared/src/schemas/sustainability', 'docs/SUS', 'docs/prompts/sustainability.md'] },
  it: { api: 4900, web: 5290, db: 'eayni_it', nameAr: 'التقنية', owns: ['apps/api/src/modules/it/', 'apps/api/src/seedIt.ts', 'apps/api/src/test/itFixtures.ts', 'apps/web/src/pages/it/', 'packages/shared/src/schemas/it', 'docs/IT', 'docs/prompts/it.md'] },
  // API 5100, not 5000: macOS AirPlay Receiver listens on 5000 (owner prompt 2026-12-07).
  legal: { api: 5100, web: 5300, db: 'eayni_legal', nameAr: 'الشؤون القانونية', owns: ['apps/api/src/modules/legal/', 'apps/api/src/seedLegal.ts', 'apps/api/src/test/legalFixtures.ts', 'apps/web/src/pages/legal/', 'packages/shared/src/schemas/legal', 'docs/LEGAL', 'docs/prompts/legal.md'] },
  // API 5400 and web 5310: the next free pair after Legal's — API 5200 is main's web port and 5300 Legal's (owner prompt 2026-12-08).
  // Branch prefix gov- (gov-g1, gov-g2, …), not the code (owner prompt 2026-12-08): `prefix` overrides `<code>-`.
  governance: {
    prefix: 'gov',
    api: 5400,
    web: 5310,
    db: 'eayni_governance',
    nameAr: 'الحوكمة والرقابة',
    owns: ['apps/api/src/modules/governance/', 'apps/api/src/seedGovernance.ts', 'apps/api/src/test/govFixtures.ts', 'apps/web/src/pages/governance/', 'packages/shared/src/schemas/governance', 'docs/GOV', 'docs/prompts/governance.md'],
  },
  // API 5500 and web 5320: the next free pair after Governance's — every hundred from 4000 to 5400 is taken or skipped
  // (5000 AirPlay, 5200 and 5300 web ports) and 5310 is Governance's web port (owner prompt 2026-12-09).
  // Code bd = branch prefix bd- (bd-b1, bd-b2, …); the org-chart department it serves is `business_development`.
  bd: {
    api: 5500,
    web: 5320,
    db: 'eayni_bd',
    nameAr: 'تطوير الأعمال',
    owns: ['apps/api/src/modules/bd/', 'apps/api/src/seedBd.ts', 'apps/api/src/test/bdFixtures.ts', 'apps/web/src/pages/bd/', 'packages/shared/src/schemas/bd', 'docs/BD', 'docs/prompts/business-development.md'],
  },
};

const PROTECTED_BRANCHES = ['main', 'deploy-aws'];

// ---------------------------------------------------------------------------------------------------------------------
const here = dirname(fileURLToPath(import.meta.url));
function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', stdio: opts.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'], cwd: opts.cwd, env: { ...process.env, ...(opts.env ?? {}) } });
  if (r.error) throw r.error;
  if (r.status !== 0 && !opts.allowFail) {
    const msg = (r.stderr || r.stdout || '').trim();
    throw new Error(`${cmd} ${args.join(' ')} failed${msg ? `: ${msg}` : ''}`);
  }
  return (r.stdout ?? '').trim();
}
const git = (args, opts) => sh('git', args, opts);

/** The main checkout (erp-1): git's common dir lives there whichever worktree this script runs from. */
const mainRoot = dirname(resolve(here, git(['rev-parse', '--git-common-dir'], { cwd: here })));
const parent = dirname(mainRoot);
const mainName = basename(mainRoot); // erp-1
const folderOf = (dept) => (dept === 'main' ? mainRoot : join(parent, `${mainName}-${dept}`));

function fail(msg) {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
}
function dept(code) {
  if (!code || !DEPARTMENTS[code]) fail(`unknown department "${code ?? ''}". Known: ${Object.keys(DEPARTMENTS).join(', ')}`);
  return { code, prefix: code, ...DEPARTMENTS[code], folder: folderOf(code) };
}
function branchOf(folder) {
  return git(['branch', '--show-current'], { cwd: folder });
}
function isDirty(folder) {
  return git(['status', '--porcelain'], { cwd: folder }).length > 0;
}
function envText(d) {
  return `# ${d.nameAr} — written by \`pnpm wt:env ${d.code}\` (docs/WORKTREES.md). Gitignored; edit freely.\nAPI_PORT=${d.api}\nWEB_PORT=${d.web}\nDEV_DB_NAME=${d.db}\n`;
}
/** process.env with API_PORT / WEB_PORT / DEV_DB_NAME forced to the folder's own .env (docs/WORKTREES.md §3). */
export function worktreeEnvFor(d, shellEnv = process.env) {
  const env = { ...shellEnv };
  const text = readFileSync(join(d.folder, '.env'), 'utf8');
  for (const key of ['API_PORT', 'WEB_PORT', 'DEV_DB_NAME']) {
    const value = new RegExp(`^\\s*${key}\\s*=\\s*["']?([^"'\\s#]+)`, 'm').exec(text)?.[1];
    if (!value) fail(`${d.folder}/.env does not set ${key} — pnpm wt:env <department>`);
    if (env[key] !== undefined && env[key] !== value) console.log(`  ${key}=${env[key]} from the shell ignored — ${basename(d.folder)}/.env says ${value}`);
    env[key] = value;
  }
  return env;
}
function writeEnv(d) {
  writeFileSync(join(d.folder, '.env'), envText(d));
  console.log(`  .env → API ${d.api} · web ${d.web} · DB ${d.db}`);
}
// ---------------------------------------------------------------------------------------------------------------------
// VS Code multi-root workspace beside the worktrees: ../eayni-erp.code-workspace (outside every repo, gitignored by location).
const WORKSPACE_FILE = join(parent, 'eayni-erp.code-workspace');
const MAIN_FOLDER_NAME = 'main — لا تعدّل هنا';
function readWorkspace() {
  if (!existsSync(WORKSPACE_FILE)) return { folders: [{ path: mainName, name: MAIN_FOLDER_NAME }] };
  try {
    const ws = JSON.parse(readFileSync(WORKSPACE_FILE, 'utf8'));
    if (!Array.isArray(ws.folders)) ws.folders = [];
    return ws;
  } catch (err) {
    fail(`${WORKSPACE_FILE} is not valid JSON (${err.message}) — fix it by hand, nothing was changed`);
  }
}
function writeWorkspace(ws) {
  writeFileSync(WORKSPACE_FILE, `${JSON.stringify(ws, null, 2)}\n`);
}
/** Add the department folder to the workspace (creates the file with the main entry when missing); idempotent. */
function workspaceAdd(d) {
  const ws = readWorkspace();
  const rel = basename(d.folder);
  const existing = ws.folders.find((f) => f.path === rel);
  if (existing) existing.name = d.nameAr;
  else ws.folders.push({ path: rel, name: d.nameAr });
  writeWorkspace(ws);
  console.log(`  workspace → ${basename(WORKSPACE_FILE)}: «${d.nameAr}» (${rel})`);
}
function workspaceRemove(d) {
  if (!existsSync(WORKSPACE_FILE)) return;
  const ws = readWorkspace();
  const rel = basename(d.folder);
  const before = ws.folders.length;
  ws.folders = ws.folders.filter((f) => f.path !== rel);
  if (ws.folders.length !== before) {
    writeWorkspace(ws);
    console.log(`  workspace → removed «${d.nameAr}» (${rel}) from ${basename(WORKSPACE_FILE)}`);
  }
}

function assertMainStaysOnMain() {
  const b = branchOf(mainRoot);
  if (b !== 'main') fail(`${mainName} is on "${b}". It must ALWAYS stay on main (docs/WORKTREES.md); switch it back with: git -C ${mainRoot} checkout main`);
}

// ---------------------------------------------------------------------------------------------------------------------
function list() {
  assertMainStaysOnMain();
  const rows = Object.keys(DEPARTMENTS).map((code) => {
    const d = dept(code);
    const exists = existsSync(join(d.folder, '.git')) || code === 'main';
    const branch = exists ? branchOf(d.folder) : '—';
    const head = exists ? git(['log', '--oneline', '-1', '--format=%h'], { cwd: d.folder }) : '—';
    const env = exists && existsSync(join(d.folder, '.env')) ? '.env ✓' : exists ? '.env ✗' : '';
    const inWorkspace = existsSync(WORKSPACE_FILE) && readWorkspace().folders.some((f) => f.path === basename(d.folder)) ? '✓' : exists ? '✗' : '';
    return { department: code, folder: basename(d.folder), present: exists ? '✓' : '', branch, head, api: d.api, web: d.web, db: d.db, env, workspace: inWorkspace };
  });
  console.table(rows);
  console.log(`main checkout: ${mainRoot} (always on main)\nVS Code workspace: ${WORKSPACE_FILE}${existsSync(WORKSPACE_FILE) ? '' : ' (missing — wt:new creates it)'}\nshared MongoDB: 127.0.0.1:27117 · data ${join(mainRoot, 'apps/api/.data/mongo')} · start it alone with: pnpm mongo`);
}

function envCmd(code) {
  const d = dept(code);
  if (!existsSync(d.folder)) fail(`${d.folder} does not exist — create it with: pnpm wt:new ${code} <slice>`);
  writeEnv(d);
  if (code !== 'main') workspaceAdd(d);
}

function newWorktree(code, slice) {
  assertMainStaysOnMain();
  const d = dept(code);
  if (code === 'main') fail('main is the erp-1 checkout itself');
  if (!slice || !/^[a-z0-9][a-z0-9-]*$/.test(slice)) fail(`give the slice name: pnpm wt:new ${code} <slice>  (branch ${d.prefix}-<slice>, e.g. ${d.prefix}-s6 or ${d.prefix}-h3b)`);
  const branch = `${d.prefix}-${slice}`;
  if (existsSync(d.folder)) fail(`${d.folder} already exists (one worktree per department). Remove it first: pnpm wt:rm ${code}`);
  console.log(`▸ fetching origin`);
  git(['fetch', '--quiet', 'origin'], { cwd: mainRoot });
  const localExists = git(['branch', '--list', branch], { cwd: mainRoot }) !== '';
  const remoteExists = git(['branch', '-r', '--list', `origin/${branch}`], { cwd: mainRoot }) !== '';
  if (localExists) {
    console.log(`▸ worktree ${d.folder} on the existing branch ${branch}`);
    git(['worktree', 'add', d.folder, branch], { cwd: mainRoot, inherit: true });
  } else if (remoteExists) {
    console.log(`▸ worktree ${d.folder} tracking origin/${branch}`);
    git(['worktree', 'add', '--track', '-b', branch, d.folder, `origin/${branch}`], { cwd: mainRoot, inherit: true });
  } else {
    console.log(`▸ worktree ${d.folder} on the new branch ${branch} from origin/main`);
    git(['worktree', 'add', '-b', branch, d.folder, 'origin/main'], { cwd: mainRoot, inherit: true });
  }
  writeEnv(d);
  workspaceAdd(d);
  console.log('▸ pnpm install');
  sh('pnpm', ['install'], { cwd: d.folder, inherit: true });
  console.log(`▸ seed → ${d.db} (every department's sample data; starts the shared MongoDB if it is not running)`);
  sh('pnpm', ['seed'], { cwd: d.folder, inherit: true });
  console.log(`\n✓ ${d.nameAr}: ${d.folder} on ${branch}\n  start:  pnpm wt:dev ${code}     → API http://localhost:${d.api} · web http://localhost:${d.web} · DB ${d.db}\n  sync:   pnpm wt:sync ${code}\n  check:  pnpm wt:check ${code}\n  push:   git -C ${d.folder} push -u origin ${branch}`);
}

function dev(code) {
  const d = dept(code);
  if (!existsSync(d.folder)) fail(`${d.folder} does not exist — pnpm wt:new ${code} <slice>`);
  if (code === 'main') assertMainStaysOnMain();
  if (!existsSync(join(d.folder, '.env'))) writeEnv(d);
  console.log(`▸ ${d.nameAr} (${branchOf(d.folder)}): API http://localhost:${d.api} · web http://localhost:${d.web} · DB ${d.db}`);
  // The folder's own .env always wins over whatever this shell carries (another checkout's ports / database).
  const r = spawnSync('pnpm', ['dev'], { cwd: d.folder, stdio: 'inherit', env: worktreeEnvFor(d) });
  process.exit(r.status ?? 0);
}

function sync(code, flags) {
  const d = dept(code);
  if (code === 'main') fail('main is synced with: git -C ' + mainRoot + ' pull --ff-only');
  if (!existsSync(d.folder)) fail(`${d.folder} does not exist`);
  const branch = branchOf(d.folder);
  if (PROTECTED_BRANCHES.includes(branch)) fail(`${branch} is protected`);
  if (isDirty(d.folder)) fail(`${d.folder} has uncommitted changes — commit or stash them first (never discard)`);
  git(['fetch', '--quiet', 'origin'], { cwd: d.folder });
  const behind = git(['rev-list', '--count', `${branch}..origin/main`], { cwd: d.folder });
  if (behind === '0') return console.log(`✓ ${branch} already contains origin/main`);
  if (flags.includes('--rebase')) {
    console.log(`▸ rebasing ${branch} onto origin/main (${behind} new commits on main)`);
    git(['rebase', 'origin/main'], { cwd: d.folder, inherit: true });
    const pushed = git(['branch', '-r', '--list', `origin/${branch}`], { cwd: d.folder }) !== '';
    if (pushed) console.log(`\n! ${branch} was already pushed. A rebase rewrites it, so the push needs the owner's explicit OK and then:\n  git -C ${d.folder} push --force-with-lease origin ${branch}\nThis script never force-pushes.`);
  } else {
    console.log(`▸ merging origin/main into ${branch} (${behind} new commits on main) — no history rewritten, a plain push follows`);
    git(['merge', '--no-edit', 'origin/main'], { cwd: d.folder, inherit: true });
  }
  console.log(`✓ ${branch} now contains origin/main. Rerun the checks: pnpm wt:check ${code}`);
}

/** The worktree a command runs from: the main checkout, a department's folder, or a platform folder (erp-1-infra-…). */
function currentWorktree() {
  const top = git(['rev-parse', '--show-toplevel'], { cwd: process.cwd() });
  if (resolve(top) === resolve(mainRoot)) return dept('main');
  const name = basename(top);
  const code = name.startsWith(`${mainName}-`) ? name.slice(mainName.length + 1) : name;
  if (DEPARTMENTS[code]) return dept(code);
  // Platform work (infra-*) has no row: it owns no folder, so every file it changes is listed as shared.
  return { code, prefix: 'infra', nameAr: 'المنصة', owns: [], folder: top, platform: true };
}

/** Every file the branch changed since it left origin/main: committed, staged, unstaged or new (deleted ones too). */
function changedFiles(d) {
  const base = git(['merge-base', 'origin/main', 'HEAD'], { cwd: d.folder });
  const tracked = git(['diff', '--name-only', base], { cwd: d.folder }).split('\n');
  const untracked = git(['ls-files', '--others', '--exclude-standard'], { cwd: d.folder }).split('\n');
  return { base, files: [...new Set([...tracked, ...untracked].filter(Boolean))].sort() };
}

const ownedByDepartment = (file) => Object.entries(DEPARTMENTS).some(([code, row]) => code !== 'main' && row.owns.some((o) => file.startsWith(o)));

/**
 * Prettier on the files the branch changed. 638 files on main were never formatted (2026-12-13) and CI does not check
 * formatting, so a file fails only when the branch made it so: a new file, or one that was in Prettier's style where
 * the branch started. One already out of style there is reported, not failed. Markdown is in .prettierignore.
 */
function formatCheck(d, base, files) {
  const prettier = join(d.folder, 'node_modules', '.bin', 'prettier');
  if (!existsSync(prettier)) fail(`${prettier} is missing — run pnpm install in ${d.folder}`);
  const present = files.filter((f) => existsSync(join(d.folder, f)));
  if (!present.length) return { checked: 0, broken: [], inherited: [] };
  const r = spawnSync(prettier, ['--list-different', '--ignore-unknown', '--no-error-on-unmatched-pattern', ...present], { cwd: d.folder, encoding: 'utf8' });
  if (r.error) throw r.error;
  if (r.status !== 0 && r.status !== 1) throw new Error(`prettier failed: ${(r.stderr || r.stdout).trim()}`);
  const broken = [];
  const inherited = [];
  for (const f of r.stdout.split('\n').filter(Boolean)) {
    const before = spawnSync('git', ['show', `${base}:${f}`], { cwd: d.folder, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const wasInStyle = before.status === 0 && spawnSync(prettier, ['--check', '--stdin-filepath', f], { cwd: d.folder, input: before.stdout, encoding: 'utf8' }).status === 0;
    (before.status !== 0 || wasInStyle ? broken : inherited).push(f);
  }
  return { checked: present.length, broken, inherited };
}

const SMOKE_API_TEST = 'apps/api/src/departments.smoke.test.ts';
const UNIT = /^apps\/api\/src\/(modules|core)\/([^/]+)\//; // a module (modules/sales) or a core capability (core/kpi)
const withoutExtension = (p) => p.replace(/\.(ts|tsx|mts|js|mjs)$/, '').replace(/\/index$/, '');

/** Every API test file, as apps/api/src/… paths. */
function apiTestFiles(folder) {
  return readdirSync(join(folder, 'apps/api/src'), { recursive: true })
    .map((p) => `apps/api/src/${String(p).split(sep).join('/')}`)
    .filter((p) => p.endsWith('.test.ts'))
    .sort();
}

/** The relative imports of a test file, as repo paths without their extension. */
function importsOf(folder, testFile) {
  const text = readFileSync(join(folder, testFile), 'utf8');
  const dir = posix.dirname(testFile);
  return [...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"]+)['"]/g)].map((m) => withoutExtension(posix.normalize(posix.join(dir, m[1]))));
}

/**
 * The API tests of the quick check (DECISIONS §37): the departments' smoke test; every test of each module or core
 * capability the branch changed — a file under apps/api/src/modules/<m>/ or core/<c>/, or a file a department owns (its
 * pages, schemas, seed, fixtures: then every API module that department owns); and every test file that is changed
 * itself or imports a changed file directly.
 */
function selectApiTests(folder, files) {
  const all = apiTestFiles(folder);
  const units = new Set();
  for (const f of files) {
    const u = UNIT.exec(f);
    if (u) units.add(`${u[1]}/${u[2]}`);
    for (const [code, row] of Object.entries(DEPARTMENTS)) {
      if (code === 'main' || !row.owns.some((o) => f.startsWith(o))) continue;
      for (const o of row.owns) {
        const m = /^apps\/api\/src\/modules\/([^/]+)\/$/.exec(o);
        if (m) units.add(`modules/${m[1]}`);
      }
    }
  }
  const changed = new Set(files.map(withoutExtension));
  const tests = all.filter((t) => {
    if (t === SMOKE_API_TEST || changed.has(withoutExtension(t))) return true;
    const u = UNIT.exec(t);
    if (u && units.has(`${u[1]}/${u[2]}`)) return true;
    return importsOf(folder, t).some((i) => changed.has(i));
  });
  return { tests, units: [...units].sort() };
}

/** Minutes the given API test files took on a CI runner (apps/api/test-durations.json + the per-file overhead). */
function ciMinutes(folder, tests) {
  const file = join(folder, 'apps/api/test-durations.json');
  const durations = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const known = Object.values(durations).sort((a, b) => a - b);
  const median = known.length ? known[Math.floor(known.length / 2)] : 1;
  const seconds = tests.reduce((s, t) => s + (durations[t.slice('apps/api/'.length)] ?? median) + 4, 0);
  return Math.max(1, Math.round(seconds / 60));
}

const WEB_INPUTS = /^(apps\/web\/|packages\/shared\/|pnpm-lock\.yaml$|package\.json$|tsconfig[^/]*\.json$)/;

function check(code, flags) {
  const full = flags.includes('--full');
  const d = code ? dept(code) : currentWorktree();
  if (!existsSync(d.folder)) fail(`${d.folder} does not exist`);
  const branch = branchOf(d.folder);
  git(['fetch', '--quiet', 'origin'], { cwd: d.folder });
  const { base, files } = changedFiles(d);
  const pnpm = (args) => sh('pnpm', args, { cwd: d.folder, inherit: true });
  if (flags.includes('--plan')) {
    // What the quick check would do, without running anything (no lint, no build, no test).
    const api = selectApiTests(d.folder, files);
    const format = formatCheck(d, base, files);
    console.log(`▸ ${d.nameAr} · ${branch} · plan of the quick check — ${files.length} files changed since origin/main:\n  ${files.join('\n  ')}`);
    console.log(`format: ${format.broken.length ? `✗ ${format.broken.join(', ')}` : '✓'} (${format.checked} files${format.inherited.length ? `; already out of style: ${format.inherited.join(', ')}` : ''})`);
    console.log(`web build: ${files.some((f) => WEB_INPUTS.test(f)) ? 'yes' : 'no (web not touched)'} · web + shared tests: yes`);
    console.log(`API: ${api.tests.length} test files (${api.units.join(', ') || 'smoke only'}) — about ${ciMinutes(d.folder, api.tests)} min on a CI runner:\n  ${api.tests.join('\n  ')}`);
    return;
  }
  console.log(full ? `▸ ${d.nameAr} · ${branch} · full checks (every department's tests run, not only ${d.code}'s)` : `▸ ${d.nameAr} · ${branch} · quick check (DECISIONS §37) — ${files.length} files changed since origin/main; CI runs the full suite`);

  pnpm(['lint']);
  pnpm(['typecheck']);
  const format = formatCheck(d, base, files);
  if (format.broken.length) fail(`not in Prettier's style (format them: pnpm exec prettier --write <file>):\n  ${format.broken.join('\n  ')}`);
  const buildWeb = full || files.some((f) => WEB_INPUTS.test(f));
  if (buildWeb) pnpm(['build']);

  let testsLine;
  if (full) {
    pnpm(['test']);
    testsLine = 'every department ✓';
  } else {
    // The web and shared suites are pure units (6 s in CI's static job) and hold the web smoke test, so they always run.
    pnpm(['--filter', '@eayni/shared', '--filter', '@eayni/web', 'test']);
    const api = selectApiTests(d.folder, files);
    console.log(`▸ API: ${api.tests.length} test files (${api.units.join(', ') || 'smoke only'}) — about ${ciMinutes(d.folder, api.tests)} min on a CI runner`);
    pnpm(['--filter', '@eayni/api', 'exec', 'vitest', 'run', ...api.tests.map((t) => t.slice('apps/api/'.length))]);
    testsLine = `web + shared ✓ · API ${api.tests.length} files ✓ (smoke${api.units.length ? `, ${api.units.join(', ')}` : ''})`;
  }

  const shared = d.code === 'main' ? [] : files.filter((f) => !d.owns.some((o) => f.startsWith(o)));
  const behind = d.code === 'main' ? '0' : git(['rev-list', '--count', `${branch}..origin/main`], { cwd: d.folder });
  const formatted = `format ✓ (${format.checked} changed files${format.inherited.length ? `; ${format.inherited.length} already out of style where the branch started, not counted` : ''})`;
  console.log('\n──────── summary ────────');
  console.log(`checks: lint ✓ typecheck ✓ ${formatted} web build ${buildWeb ? '✓' : '— (web not touched)'}`);
  console.log(`tests: ${testsLine}`);
  if (!full) {
    const wide = files.filter((f) => /^(apps\/api\/src|packages\/shared\/src)\//.test(f) && !/\.test\.tsx?$/.test(f) && !ownedByDepartment(f));
    if (wide.length) console.log(`shared code that every department's tests reach — ran its own tests and the smoke tests here, the rest in CI (or: pnpm wt:check ${code ?? ''}${code ? ' ' : ''}--full):\n  ${wide.join('\n  ')}`);
    console.log('merge: only after CI is green on the pushed branch — static, the four api-tests shards and security, the full suite (DECISIONS §37, §48) — and the owner says so');
  }
  if (d.code !== 'main') {
    const sync = d.platform ? `git -C ${d.folder} merge origin/main` : `pnpm wt:sync ${d.code}`;
    console.log(behind === '0' ? `fast-forward: ✓ ${branch} contains origin/main — \`git merge --ff-only ${branch}\` on main is possible` : `fast-forward: ✗ origin/main has ${behind} commits not in ${branch} — run: ${sync}`);
    console.log(shared.length ? `shared files changed (list each with its reason in the report):\n  ${shared.join('\n  ')}` : 'shared files changed: none — the branch stays inside its own folders');
  }
}

function rm(code) {
  const d = dept(code);
  if (code === 'main') fail('the main checkout is never removed');
  if (!existsSync(d.folder)) fail(`${d.folder} does not exist`);
  const branch = branchOf(d.folder);
  if (isDirty(d.folder)) fail(`${d.folder} has uncommitted changes — commit or stash them first; nothing is discarded by this script`);
  git(['fetch', '--quiet', 'origin'], { cwd: d.folder });
  const remote = git(['branch', '-r', '--list', `origin/${branch}`], { cwd: d.folder }) !== '';
  const unpushed = remote ? git(['rev-list', '--count', `origin/${branch}..${branch}`], { cwd: d.folder }) : 'all';
  if (unpushed !== '0') fail(`${branch} has ${unpushed} commits not on origin — push first: git -C ${d.folder} push -u origin ${branch}`);
  git(['worktree', 'remove', d.folder], { cwd: mainRoot, inherit: true });
  workspaceRemove(d);
  console.log(`✓ removed ${d.folder}. Branch ${branch} is kept (local and origin); recreate the worktree any time with: pnpm wt:new ${code} ${branch.replace(`${d.prefix}-`, '')}`);
}

// ---------------------------------------------------------------------------------------------------------------------
const [cmd, arg1, ...rest] = process.argv.slice(2);
try {
  switch (cmd) {
    case 'list':
    case undefined:
      list();
      break;
    case 'new':
      newWorktree(arg1, rest[0]);
      break;
    case 'env':
      envCmd(arg1);
      break;
    case 'dev':
      dev(arg1);
      break;
    case 'sync':
      sync(arg1, rest);
      break;
    case 'check': {
      const args = [arg1, ...rest].filter(Boolean);
      check(args.find((a) => !a.startsWith('--')), args);
      break;
    }
    case 'rm':
      rm(arg1);
      break;
    default:
      fail(`unknown command "${cmd}". See the header of scripts/wt.mjs or docs/WORKTREES.md`);
  }
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
}
