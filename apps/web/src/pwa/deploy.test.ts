import { afterAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));

/**
 * AWS credentials and profiles never reach the script under test, and the AWS config and credential files point at
 * nothing, so even a bug in the fakes cannot reach an account (the fake `aws` first on PATH is the main guard).
 */
const AWS_CREDENTIALS = [
  'AWS_PROFILE',
  'AWS_DEFAULT_PROFILE',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
];

/**
 * Runs scripts/deploy-web.sh against a fake build in `work` with fake `pnpm` and `aws`; returns each aws call's
 * arguments and the AWS credential variables the fake `aws` saw.
 */
function deployCalls(work: string): { calls: string[][]; credentials: string } {
  for (const file of [
    'index.html',
    'sw.js',
    'manifest.webmanifest',
    'assets/index-abc.js',
    'icons/eayni-app-192.png',
  ]) {
    mkdirSync(dirname(join(work, 'apps/web/dist', file)), { recursive: true });
    writeFileSync(join(work, 'apps/web/dist', file), file);
  }
  const bin = join(work, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'pnpm'), '#!/usr/bin/env bash\nexit 0\n');
  writeFileSync(
    join(bin, 'aws'),
    [
      '#!/usr/bin/env bash',
      'cat > /dev/null 2>&1 <&0 || true',
      `env | grep -E '^(${AWS_CREDENTIALS.join('|')})=' >> "${work}/aws-env.log" || true`,
      `printf '%s\\x1f' "$@" >> "${work}/aws.log"`,
      `echo >> "${work}/aws.log"`,
      '',
    ].join('\n'),
  );
  chmodSync(join(bin, 'pnpm'), 0o755);
  chmodSync(join(bin, 'aws'), 0o755);
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  for (const key of AWS_CREDENTIALS) delete env[key];
  Object.assign(env, {
    AWS_SHARED_CREDENTIALS_FILE: '/dev/null',
    AWS_CONFIG_FILE: '/dev/null',
    AWS_EC2_METADATA_DISABLED: 'true',
  });
  execFileSync(join(repo, 'scripts/deploy-web.sh'), ['staging', 'DIST123'], {
    cwd: work,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const calls = readFileSync(join(work, 'aws.log'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\x1f').filter(Boolean));
  return { calls, credentials: readFileSync(join(work, 'aws-env.log'), 'utf8') };
}

describe('PWA — the web deploy uploads the worker and the manifest uncached [DECISIONS §46, §39]', () => {
  const work = mkdtempSync(join(tmpdir(), 'deploy-web-'));
  afterAll(() => rmSync(work, { recursive: true, force: true }));
  const { calls, credentials } = deployCalls(work);
  const at = (pred: (args: string[]) => boolean) => calls.findIndex(pred);
  const upload = (file: string) =>
    at((a) => a[0] === 's3' && a[1] === 'cp' && a[2] === `apps/web/dist/${file}`);

  it('runs with no AWS credentials or profile in its environment', () => {
    expect(calls.length).toBeGreaterThan(0);
    expect(credentials).toBe('');
  });

  it('the immutable sync leaves out index.html, sw.js and manifest.webmanifest', () => {
    const sync = calls[at((a) => a[0] === 's3' && a[1] === 'sync')];
    expect(sync.join(' ')).toContain('--exclude index.html --exclude sw.js --exclude manifest.webmanifest');
    expect(sync).toContain('public,max-age=31536000,immutable');
  });

  it('sw.js and the manifest are uploaded with no-cache and their content types; the worker goes last, after index.html', () => {
    const sw = calls[upload('sw.js')];
    expect(sw.slice(3)).toEqual([
      's3://eayni-system-staging-web/sw.js',
      '--cache-control',
      'no-cache',
      '--content-type',
      'text/javascript; charset=utf-8',
    ]);
    const manifest = calls[upload('manifest.webmanifest')];
    expect(manifest.slice(3)).toEqual([
      's3://eayni-system-staging-web/manifest.webmanifest',
      '--cache-control',
      'no-cache',
      '--content-type',
      'application/manifest+json; charset=utf-8',
    ]);
    const sync = at((a) => a[1] === 'sync');
    expect(sync).toBeLessThan(upload('manifest.webmanifest'));
    expect(upload('manifest.webmanifest')).toBeLessThan(upload('index.html'));
    expect(upload('index.html')).toBeLessThan(upload('sw.js'));
    const invalidation = calls[at((a) => a[0] === 'cloudfront')];
    expect(invalidation).toEqual(expect.arrayContaining(['/index.html', '/sw.js', '/manifest.webmanifest']));
    expect(at((a) => a[0] === 'cloudfront')).toBeGreaterThan(upload('sw.js'));
  });

  it('prune only ever removes keys under assets/, so the worker, the manifest and the icons are never pruned', () => {
    const prune = readFileSync(join(repo, 'scripts/prune-web-assets.sh'), 'utf8');
    expect(prune).toMatch(/list-objects-v2[^\n]*--prefix assets\//);
    expect(prune.match(/s3 rm/g)).toHaveLength(1);
  });
});
