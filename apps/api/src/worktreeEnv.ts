import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

/**
 * Per-worktree settings guard (docs/WORKTREES.md §3). Every department worktree has its own `.env` with its API port,
 * web port and local database name. Those three must come from the folder the command runs in — never from the shell:
 * a terminal can carry another checkout's values (VS Code's Python extension injects the first workspace folder's `.env`
 * into every terminal when `python.terminal.useEnvFile` is on), and a seed in `erp-1-hr` then writes into `eayni_main`.
 *
 * Rules, local development only:
 *  1. The folder's `.env` always wins for API_PORT, WEB_PORT and DEV_DB_NAME (a differing shell value is reported).
 *  2. A linked worktree (a department folder) refuses to run without a `.env` that sets all three.
 *  3. A linked worktree refuses the main checkout's database (`eayni_main`), by DEV_DB_NAME or by MONGODB_URI.
 */
export const WORKTREE_ENV_KEYS = ['API_PORT', 'WEB_PORT', 'DEV_DB_NAME'] as const;
export const MAIN_DB_NAME = 'eayni_main';

export interface WorktreeEnvOverride {
  key: string;
  shell: string;
  file: string;
}
export class WorktreeEnvError extends Error {}

/** `KEY=value` lines; comments, blank lines and `export ` prefixes are skipped, surrounding quotes removed. */
export function parseEnvText(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(raw);
    if (!m || raw.trimStart().startsWith('#')) continue;
    out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

/** A linked git worktree has a `.git` *file* pointing at the main checkout; the main checkout has a `.git` directory. */
export function isLinkedWorktree(rootDir: string): boolean {
  try {
    return statSync(join(rootDir, '.git')).isFile();
  } catch {
    return false;
  }
}

/** The database a MongoDB URI names (`mongodb://host/db?…` → `db`), or null. */
export function dbNameOfUri(uri: string | undefined): string | null {
  if (!uri) return null;
  const m = /^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]*)/.exec(uri);
  return m && m[1] ? m[1] : null;
}

/**
 * Apply `rootDir/.env` to `env` under the rules above. Keys other than the three are filled only when the shell has
 * not set them (the usual dotenv behaviour). Returns the shell values that were replaced.
 */
export function applyWorktreeEnv(rootDir: string, env: NodeJS.ProcessEnv): { overridden: WorktreeEnvOverride[]; linked: boolean; hasFile: boolean } {
  const file = join(rootDir, '.env');
  const linked = isLinkedWorktree(rootDir);
  const hasFile = existsSync(file);
  const folder = basename(rootDir);
  const overridden: WorktreeEnvOverride[] = [];
  if (!hasFile) {
    if (linked) throw new WorktreeEnvError(`${folder}: no .env in this worktree — refusing to run on another checkout's ports and database. Write it with: npm run wt:env <department>  (docs/WORKTREES.md)`);
    return { overridden, linked, hasFile };
  }
  const values = parseEnvText(readFileSync(file, 'utf8'));
  if (linked) {
    const missing = WORKTREE_ENV_KEYS.filter((k) => !values[k]);
    if (missing.length) throw new WorktreeEnvError(`${folder}/.env does not set ${missing.join(', ')} — rewrite it with: npm run wt:env <department>  (docs/WORKTREES.md)`);
  }
  for (const [key, value] of Object.entries(values)) {
    if ((WORKTREE_ENV_KEYS as readonly string[]).includes(key)) {
      if (env[key] !== undefined && env[key] !== value) overridden.push({ key, shell: env[key]!, file: value });
      env[key] = value;
    } else if (env[key] === undefined) env[key] = value;
  }
  if (linked) {
    if (env.DEV_DB_NAME === MAIN_DB_NAME) throw new WorktreeEnvError(`${folder}/.env sets DEV_DB_NAME=${MAIN_DB_NAME} — that database belongs to the main checkout only. Rewrite it with: npm run wt:env <department>`);
    if (dbNameOfUri(env.MONGODB_URI) === MAIN_DB_NAME) throw new WorktreeEnvError(`${folder}: MONGODB_URI points at ${MAIN_DB_NAME} — that database belongs to the main checkout only. Unset MONGODB_URI or fix it.`);
  }
  return { overridden, linked, hasFile };
}
