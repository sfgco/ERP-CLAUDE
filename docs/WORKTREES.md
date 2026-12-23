# Department worktrees

One git worktree per department, side by side with the main checkout, each with its own ports and its own local
database — so work on one department never breaks or hides another (owner decision 2026-11-25). The single source of
code stays one repository and one `main`; the worktrees are checkouts of department branches.

## 1. The table

| Department | Folder (next to `erp-1`) | Branch prefix | API | Web | Local DB | Owns (a branch changes only these) |
|---|---|---|---|---|---|---|
| **main** (demo of everything merged) | `erp-1` | `main` only — **never check out another branch here** | 4000 | 5200 | `eayni_main` | — |
| Sales + shared CRM | `erp-1-sales` | `sales-<slice>` (`sales-s6`, …) | 4100 | 5210 | `eayni_sales` | `apps/api/src/modules/{sales,crm}/`, `apps/api/src/seedSales.ts`, `apps/web/src/pages/sales/`, `packages/shared/src/schemas/sales*.ts`, `crm.ts`, `docs/SALES*.md`, `docs/prompts/sales.md` |
| HR + Employee Portal | `erp-1-hr` | `hr-<slice>` (`hr-h3b`, `hr-h4`, …) | 4200 | 5220 | `eayni_hr` | `apps/api/src/modules/hr/`, `apps/api/src/seed{Hr,Attendance,Requests,EmployeeReports,H3a}.ts`, `apps/web/src/pages/{hr,me,manager,requests,reports}/`, `apps/web/src/pages/dashboards/HrDashboardPage.tsx`, `packages/shared/src/schemas/{hr*,attendance,payroll,performance,training,portal}.ts`, `docs/HR*.md`, `docs/prompts/hr.md` |
| Finance | `erp-1-finance` | `finance-<slice>` | 4300 | 5230 | `eayni_finance` | `apps/api/src/modules/finance/`, `apps/web/src/pages/finance/`, `packages/shared/src/schemas/finance*.ts`, `docs/FINANCE*.md` |
| Customer Service | `erp-1-cs` | `cs-<slice>` | 4400 | 5240 | `eayni_cs` | `modules/cs/`, `apps/api/src/seedCs.ts`, `pages/cs/` (the whole folder, with `ReferLeadPage.tsx` that Sales built — owner decision 2026-12-01, DECISIONS §27), `schemas/cs*.ts`, `docs/CS*.md`, `docs/prompts/cs.md` |
| Operations | `erp-1-ops` | `ops-<slice>` | 4500 | 5250 | `eayni_ops` | `modules/ops/`, `apps/api/src/seedOps.ts`, `apps/api/src/test/opsFixtures.ts`, `pages/ops/`, `schemas/ops*.ts`, `docs/OPS*.md`, `docs/prompts/ops.md` |
| Procurement | `erp-1-procurement` | `procurement-<slice>` | 4600 | 5260 | `eayni_procurement` | `modules/procurement/`, `apps/api/src/seedProcurement.ts`, `apps/api/src/test/prcFixtures.ts`, `pages/procurement/`, `schemas/procurement*.ts`, `docs/PRC*.md` |
| Marketing | `erp-1-marketing` | `marketing-<slice>` | 4700 | 5270 | `eayni_marketing` | `modules/marketing/`, `pages/marketing/`, `schemas/marketing*.ts`, `docs/MARKETING*.md` |
| Sustainability (الاستدامة) | `erp-1-sustainability` | `sustainability-<slice>` | 4800 | 5280 | `eayni_sustainability` | `modules/sustainability/`, `pages/sustainability/`, `schemas/sustainability*.ts`, `docs/SUS*.md` |
| IT | `erp-1-it` | `it-<slice>` | 4900 | 5290 | `eayni_it` | `modules/it/`, `apps/api/src/seedIt.ts`, `apps/api/src/test/itFixtures.ts`, `pages/it/`, `schemas/it*.ts`, `docs/IT*.md`, `docs/prompts/it.md` |
| Legal Affairs (الشؤون القانونية) | `erp-1-legal` | `legal-<slice>` | 5100 | 5300 | `eayni_legal` | `modules/legal/`, `apps/api/src/seedLegal.ts`, `apps/api/src/test/legalFixtures.ts`, `pages/legal/`, `schemas/legal*.ts`, `docs/LEGAL*.md`, `docs/prompts/legal.md` |
| Governance and Oversight (الحوكمة والرقابة) | `erp-1-governance` | `gov-<slice>` (`gov-g1`, …) | 5400 | 5310 | `eayni_governance` | `modules/governance/`, `apps/api/src/seedGovernance.ts`, `apps/api/src/test/govFixtures.ts`, `pages/governance/`, `schemas/governance*.ts`, `docs/GOV*.md`, `docs/prompts/governance.md` |
| Business Development (تطوير الأعمال) | `erp-1-bd` | `bd-<slice>` (`bd-b1`, …) | 5500 | 5320 | `eayni_bd` | `modules/bd/`, `apps/api/src/seedBd.ts`, `apps/api/src/test/bdFixtures.ts`, `pages/bd/`, `schemas/bd*.ts`, `docs/BD*.md`, `docs/prompts/business-development.md` |

The table is code: `scripts/wt.mjs` (`DEPARTMENTS`). Web ports are 5200 + 10 per department, outside Vite's default range
(5173, 5174, …) so they never collide with other local Vite projects; API ports are 4000 + 100 per department, except
that 5000 is skipped because macOS AirPlay Receiver listens on it — Legal, the eleventh row, takes API 5100 and web 5300
(owner prompt 2026-12-07). Governance, the twelfth, takes web 5310 and API 5400: 5200 and 5300 are already web ports
(main's and Legal's), so its API goes to the next free hundred (owner prompt 2026-12-08). Business Development, the
thirteenth, takes web 5320 and API 5500, the next free pair after Governance's (owner prompt 2026-12-09). A row may name its own branch
prefix (`prefix` in `scripts/wt.mjs`): Governance's branches are `gov-<slice>`, every other department's are
`<code>-<slice>`. `wt:new` creates a department's folder when its work starts. CI runs on every prefix above
plus `infra-*` (platform work).

**Everything not in the "Owns" column is shared code**: `apps/api/src/core/`, `app.ts`, `bootstrap.ts`, `config.ts`,
`seed.ts`, `subscribers.ts`, `packages/shared/src/` (permissions, notifications, settings, enums, common schemas),
`apps/web/src/{router.tsx,lib/,shared/,locales/,test/}`, `AppShell.tsx`, `.github/`, root `package.json`,
`serverless.yml`, `docs/DECISIONS.md`, `CLAUDE.md`. The one Arabic locale file, the one navigation file and `seed.ts`
are the usual collision points between departments.

## 2. Ports, databases and `.env`

Each worktree has its own `.env` in its root (gitignored; `.env.example` documents it):

```
API_PORT=4200
WEB_PORT=5220
DEV_DB_NAME=eayni_hr
```

- The API reads the worktree's `.env` once at start (`apps/api/src/config.ts`; shell variables win; never loaded in
  tests or deployed stages). Vite reads the same file for the web port and the `/api` proxy target (`strictPort`: a
  busy port is an error, not a hop to the next one).
- **One local MongoDB for all worktrees**: `127.0.0.1:27117`, replica set `eayni-dev`, data under the main checkout's
  `apps/api/.data/mongo` whichever worktree starts it. Every worktree uses its own database name on that server, so
  the departments' demos never see each other's data and a reseed of one never touches another. Start it alone with
  `pnpm mongo` (any worktree), or let the first `pnpm dev` / `pnpm seed` start it.
- **The folder's `.env` always wins over the shell for `API_PORT`, `WEB_PORT` and `DEV_DB_NAME`** (owner rule 2026-11-29,
  `apps/api/src/worktreeEnv.ts`, `apps/web/vite.config.ts`, `wt:dev`). A terminal can carry another checkout's values: VS
  Code's Python extension injects the first workspace folder's `.env` into every terminal when
  `python.terminal.useEnvFile` is on, and on 2026-11-29 a seed in `erp-1-hr` wrote into `eayni_main` that way. A
  differing shell value is ignored with a `[worktree-env]` warning. A department worktree **refuses to run** (seed, API,
  local MongoDB) without a `.env` that sets the three, or when its database would be `eayni_main` (by `DEV_DB_NAME` or
  by `MONGODB_URI`). Never turn `python.terminal.useEnvFile` on in this workspace.
- `MONGODB_URI` in `.env` replaces all of that (another server); leave it empty locally.
- **pnpm** (DECISIONS §24): every worktree has its own `node_modules`, linked from pnpm's one content-addressed store on
  the machine, so a second worktree installs in seconds and costs almost no disk. After a `wt:sync` that changes
  `pnpm-lock.yaml`, run `pnpm install` in that worktree before `pnpm dev`. Never run `npm install` in any worktree: it
  would write a `package-lock.json` and a hoisted `node_modules` that hides undeclared imports.

## 3. Commands (run from any worktree; the script finds the main checkout by itself)

| Command | What it does |
|---|---|
| `pnpm wt:list` | the table above with what exists: folder, branch, HEAD, `.env` |
| `pnpm wt:new <dept> <slice>` | `git fetch`; worktree `../erp-1-<dept>` on branch `<prefix>-<slice>` (the code, or the row's `prefix`: `gov-` for `governance`) **from the latest `origin/main`** (an existing local or remote branch of that name is checked out instead, so in-progress work moves without losing a commit); writes `.env`; `pnpm install`; `pnpm seed` into the department's database |
| `pnpm wt:dev <dept>` | `pnpm dev` in that worktree → its API and web ports, its database (`main` = the `erp-1` checkout) |
| `pnpm wt:sync <dept>` | `git fetch`, then **merges `origin/main` into the branch** (no history rewritten, a plain push follows). `--rebase` rebases instead and prints the `--force-with-lease` command for the owner — the script never force-pushes |
| `pnpm wt:check [<dept>]` | **the quick check** (DECISIONS §37): lint, typecheck, Prettier on the files the branch changed (fails only for a file the branch put out of style), the web build when the branch touches `apps/web/`, `packages/shared/`, the lock file, the root `package.json` or a `tsconfig`, the web and shared tests, the department smoke tests and **the API tests of the modules the branch changed**; then: is the branch fast-forwardable onto `origin/main`, and which **shared files** it changed. Without `<dept>`: the worktree it is run from (an `erp-1-infra-…` folder too) |
| `pnpm wt:check [<dept>] --full` | the same with the **full test suite** (every department) and the web build always — on demand; CI runs it on every push |
| `pnpm wt:check [<dept>] --plan` | prints the changed files, the format result and the API tests the quick check would run, without running anything |
| `pnpm wt:rm <dept>` | removes the worktree folder only when it is clean and fully pushed; **the branch is always kept** (local and origin) |
| `pnpm wt:env <dept>` | rewrites `.env` from the table |
| `pnpm mongo` | the shared local MongoDB on its own, for all worktrees |
| `pnpm seed` | **one seed with every department's sample data** (org, users, HR, attendance, requests, tasks, tickets, news, reports, Sales/CRM, payroll/performance/training) into this worktree's database — every demo shows the whole app |

Typical day on HR:

```bash
pnpm wt:dev hr                 # http://localhost:5220 (API 4200, DB eayni_hr)
# … work on erp-1-hr, commit with the spec citation …
git -C ../erp-1-hr push -u origin hr-h3b
pnpm wt:sync hr                # pick up what landed on main
pnpm wt:check hr               # quick check + shared-files list + ff-mergeable? (--full: every department's tests)
```

## 4. Rules that protect each department

**Departments and folders (owner rule 2026-11-26):**
1. Every department has its own worktree folder `../erp-1-<dept>` and its own entry in the VS Code multi-root workspace
   `../eayni-erp.code-workspace` (beside the worktrees, outside every repo, never committed) under its Arabic name:
   المبيعات، الموارد البشرية، المالية، خدمة العملاء، التشغيل، المشتريات، التسويق، الاستدامة، التقنية، الشؤون القانونية،
   الحوكمة والرقابة، تطوير الأعمال; `erp-1` appears as
   «main — لا تعدّل هنا».
2. A new department always starts with `pnpm wt:new <dept> <slice>`: the folder from the latest `main`, its `.env`,
   `pnpm install`, the seed, and the workspace entry (the file is created with the main entry when missing). `wt:rm` removes
   the folder and its workspace entry; the branch stays.
3. Work on a department only inside its own folder — never in `erp-1`, never in another department's folder.
4. `erp-1` always stays on `main`: no edits, no commits, no branch switches there.

1. **`erp-1` ALWAYS stays on `main`.** Never check out another branch there; it is the demo of everything merged
   (API 4000, web 5200, DB `eayni_main`). Department work happens in the department's worktree. `wt:*` refuses to run
   while `erp-1` is on another branch.
2. **One worktree per department, one branch prefix per department**, always created from the latest `origin/main`.
   Never create a worktree inside another, never share a folder between branches.
3. **A department branch changes only its own folders** (the "Owns" column). When it must touch shared code, the
   slice report lists **every shared file changed and why** (`wt:check` prints the list). Shared changes that other
   departments depend on (permissions, navigation, locale keys, workflow engine) are called out explicitly to the owner.
4. **Department smoke tests run on every branch** — `apps/api/src/departments.smoke.test.ts` (each department's API
   routes answer 200 for a user with that department's roles, its permissions are granted) and
   `apps/web/src/test/departments.test.ts` (routes in the router, navigation entries and their Arabic labels, API
   mounts, module registration). If any department disappears, CI fails before the branch can merge. Add a row for a
   new department in the same slice that creates it.
5. **Before merging a department branch into `main`** (DECISIONS §37, owner's approval 2026-12-13): `pnpm wt:sync <dept>`
   so the branch contains `origin/main`; `pnpm wt:check <dept>` — the quick check (lint, typecheck, format of the changed
   files, the web build when touched, the smoke tests and the tests of the modules the branch changed; shared files
   listed); push; **CI green on the branch with the full suite** — the `check` status, which needs `static`, all four
   `api-tests` shards and `security` (the secret scan and the dependency audit, DECISIONS §48); the owner's explicit
   approval; then on `erp-1`:
   `git pull --ff-only && git merge --ff-only <branch> && git push`. The full suite runs locally only on demand
   (`pnpm wt:check <dept> --full`). Never a merge commit on `main`, never a force-push, never a merge without the
   owner's word.
6. **Sync often.** Run `wt:sync` after every merge into `main` so departments do not drift. The default is a merge of
   `main` into the branch, which keeps the "never rebase or force-push a pushed branch" rule; a rebase (`--rebase`) is
   only for an unpushed branch or with the owner's explicit OK for that push.
7. **Never delete** a worktree folder with changes, a branch, the `local-s4-attempt-2026-11-12` stash, or anything on
   `deploy-aws` (Ahmed Khaled's branch). `wt:rm` removes a folder only when it is clean and pushed, and keeps the branch.
8. **`.env` is per worktree and gitignored.** Ports and database names come from the table; do not hard-code them in
   code or docs, and do not reuse one worktree's `.env` in another.

## 5. Today's layout (2026-11-25)

| Folder | Branch | State |
|---|---|---|
| `erp-1` | `main` | Sales S1–S5, HR H1–H3a merged; main demo |
| `erp-1-hr` | `hr-h3b` | H3b step 0 (`docs/HR_H3B_LEGAL.md`), awaiting the owner's approval of the legal rules |
| `erp-1-sales` | `sales-s6` | empty branch from `main`, ready for the next Sales slice (rename the slice when it is defined) |
| `erp-1-infra` | `infra-worktrees` | this setup (temporary; removed after the merge) |

Merged branches kept for history: `sales-s4`, `sales-s5`, `hr-h1`, `hr-h2`, `hr-h3a`. Removed worktree folders
(branches kept): `erp-1-hr-h2`, `erp-1-hr-h3a`.
