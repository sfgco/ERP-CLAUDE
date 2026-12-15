import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OPS_MANAGER_SETTINGS, SETTING_DEFINITIONS } from '@eayni/shared';
import { OPS_SETTING_KIND } from '@/pages/ops/settingKinds';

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
