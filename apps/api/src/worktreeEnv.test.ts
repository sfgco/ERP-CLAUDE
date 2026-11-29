import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WorktreeEnvError, applyWorktreeEnv, dbNameOfUri, isLinkedWorktree, parseEnvText } from './worktreeEnv';

/**
 * The per-worktree guard (docs/WORKTREES.md §3): the folder's .env wins over the shell for the ports and the database,
 * and a department worktree never runs on the main checkout's database. Regression for 2026-11-29: a terminal carrying
 * main's DEV_DB_NAME made `npm run seed` in erp-1-hr write into eayni_main.
 */
const dirs: string[] = [];
function folder(name: string, opts: { linked: boolean; env?: string }): string {
  const base = mkdtempSync(join(tmpdir(), 'wt-env-'));
  dirs.push(base);
  const dir = join(base, name);
  mkdirSync(dir);
  if (opts.linked) writeFileSync(join(dir, '.git'), 'gitdir: /somewhere/erp-1/.git/worktrees/x\n');
  else mkdirSync(join(dir, '.git'));
  if (opts.env !== undefined) writeFileSync(join(dir, '.env'), opts.env);
  return dir;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const HR_ENV = '# eayni_hr\nAPI_PORT=4200\nWEB_PORT=5220\nDEV_DB_NAME=eayni_hr\n';
const MAIN_SHELL = { API_PORT: '4000', WEB_PORT: '5200', DEV_DB_NAME: 'eayni_main' };

describe('worktree .env guard', () => {
  it('erp-1-hr with main\'s variables in the shell: the folder\'s .env wins for the ports and the database', () => {
    const env: NodeJS.ProcessEnv = { ...MAIN_SHELL, PATH: '/usr/bin' };
    const r = applyWorktreeEnv(folder('erp-1-hr', { linked: true, env: HR_ENV }), env);
    expect(env).toMatchObject({ API_PORT: '4200', WEB_PORT: '5220', DEV_DB_NAME: 'eayni_hr', PATH: '/usr/bin' });
    expect(r.overridden).toEqual([
      { key: 'API_PORT', shell: '4000', file: '4200' },
      { key: 'WEB_PORT', shell: '5200', file: '5220' },
      { key: 'DEV_DB_NAME', shell: 'eayni_main', file: 'eayni_hr' },
    ]);
  });
  it('a clean shell: the .env is applied and nothing is reported', () => {
    const env: NodeJS.ProcessEnv = {};
    expect(applyWorktreeEnv(folder('erp-1-hr', { linked: true, env: HR_ENV }), env).overridden).toEqual([]);
    expect(env.DEV_DB_NAME).toBe('eayni_hr');
  });
  it('the main checkout: its own .env wins over a department\'s variables in the shell too', () => {
    const env: NodeJS.ProcessEnv = { API_PORT: '4200', WEB_PORT: '5220', DEV_DB_NAME: 'eayni_hr' };
    applyWorktreeEnv(folder('erp-1', { linked: false, env: 'API_PORT=4000\nWEB_PORT=5200\nDEV_DB_NAME=eayni_main\n' }), env);
    expect(env).toMatchObject(MAIN_SHELL);
  });
  it('other keys keep the usual rule: the shell wins, the file fills what is missing', () => {
    const env: NodeJS.ProcessEnv = { SEED_ADMIN_EMAIL: 'shell@x' };
    applyWorktreeEnv(folder('erp-1-hr', { linked: true, env: `${HR_ENV}SEED_ADMIN_EMAIL=file@x\nSEED_SAMPLE_PASSWORD="Abc 123"\n` }), env);
    expect(env.SEED_ADMIN_EMAIL).toBe('shell@x');
    expect(env.SEED_SAMPLE_PASSWORD).toBe('Abc 123');
  });
  it('a department worktree without a .env refuses to run (it would fall back to the shell or the defaults)', () => {
    const env: NodeJS.ProcessEnv = { ...MAIN_SHELL };
    expect(() => applyWorktreeEnv(folder('erp-1-hr', { linked: true }), env)).toThrow(WorktreeEnvError);
    expect(() => applyWorktreeEnv(folder('erp-1-hr', { linked: true }), env)).toThrow(/wt:env/);
  });
  it('a department worktree whose .env misses one of the three refuses to run', () => {
    expect(() => applyWorktreeEnv(folder('erp-1-hr', { linked: true, env: 'API_PORT=4200\nWEB_PORT=5220\n' }), { ...MAIN_SHELL })).toThrow(/DEV_DB_NAME/);
  });
  it('a department worktree never runs on eayni_main — by DEV_DB_NAME or by MONGODB_URI', () => {
    expect(() => applyWorktreeEnv(folder('erp-1-hr', { linked: true, env: 'API_PORT=4200\nWEB_PORT=5220\nDEV_DB_NAME=eayni_main\n' }), {})).toThrow(/eayni_main/);
    expect(() => applyWorktreeEnv(folder('erp-1-hr', { linked: true, env: HR_ENV }), { MONGODB_URI: 'mongodb://127.0.0.1:27117/eayni_main?replicaSet=eayni-dev' })).toThrow(/MONGODB_URI/);
    expect(() => applyWorktreeEnv(folder('erp-1-hr', { linked: true, env: HR_ENV }), { MONGODB_URI: 'mongodb://127.0.0.1:27117/eayni_hr' })).not.toThrow();
  });
  it('a plain clone without a .env (CI, a new developer) runs on the defaults', () => {
    const env: NodeJS.ProcessEnv = {};
    expect(applyWorktreeEnv(folder('ERP-CLAUDE', { linked: false }), env)).toMatchObject({ overridden: [], linked: false, hasFile: false });
    expect(env).toEqual({});
  });
  it('helpers', () => {
    expect(parseEnvText('# c\n\nexport A=1\n B = "two words" \nC=\'x\'\nnot a line\n')).toEqual({ A: '1', B: 'two words', C: 'x' });
    expect(isLinkedWorktree(folder('erp-1-hr', { linked: true }))).toBe(true);
    expect(isLinkedWorktree(folder('erp-1', { linked: false }))).toBe(false);
    expect(dbNameOfUri('mongodb://127.0.0.1:27117/eayni_main?replicaSet=x')).toBe('eayni_main');
    expect(dbNameOfUri('mongodb+srv://u:p@cluster.example.net/prod')).toBe('prod');
    expect(dbNameOfUri('mongodb://127.0.0.1:27117/?directConnection=true')).toBeNull();
    expect(dbNameOfUri(undefined)).toBeNull();
  });
});
