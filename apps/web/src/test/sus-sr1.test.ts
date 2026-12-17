import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
const ar = JSON.parse(src('locales/ar/common.json')) as Record<string, unknown>;
const value = (key: string) =>
  key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], ar);

const ENTITIES = 'pages/sustainability/EntitiesPage.tsx';
const PARTNERSHIPS = 'pages/sustainability/PartnershipsPages.tsx';

/**
 * SR1 on the web side [SUS §1, §2.2; DECISIONS §43 Q1–Q5]. The API test proves the rules; here the screens are held to
 * the labels the owner ruled and to Arabic copy for every key they ask for.
 */
describe('SR1 — sectors and the agreements’ two documents [DECISIONS §43]', () => {
  it('the two documents of an agreement say what they are, and the second says when it comes (Q5 (b))', () => {
    expect(value('sus.agreements.file')).toBe('الوثيقة قبل التوقيع');
    expect(value('sus.agreements.signedFile')).toBe('الوثيقة بعد التوقيع');
    expect(value('sus.agreements.notSignedYet')).toBe(
      'الوثيقة بعد التوقيع: لم تُرفع بعد — تُرفع عند التوقيع',
    );
    const page = src(PARTNERSHIPS);
    expect(page).toContain("t('sus.agreements.filesHint')");
    expect(page).toContain("t('sus.agreements.notSignedYet')");
    // Shown only while the agreement can still be signed.
    expect(page).toMatch(
      /UNSIGNED_STATES: string\[\] = \['draft', 'awaiting_approval', 'approved', 'returned'\]/,
    );
  });

  it('an old sector is marked «قيمة سابقة», stays a filter value, and is not offered again in the form (Q3)', () => {
    expect(value('sus.entities.legacy')).toBe('قيمة سابقة');
    expect(value('sus.entities.needsSectorTitle')).toBe('جهات تحتاج اختيار قطاع');
    const page = src(ENTITIES);
    // The table and the entity page show the mark.
    expect(page.match(/<SectorText sector=\{e\.sector\} legacy=\{e\.sectorLegacy\} \/>/g)).toHaveLength(2);
    // The filter keeps the old values.
    expect(page).toContain('meta.data?.legacySectors.map');
    // The edit form starts with no sector when the old one is not on the list, and says why.
    expect(page).toContain("sector: legacySector ? '' : (entity?.sector ?? '')");
    expect(page).toContain("t('sus.entities.legacyHint', { value: legacySector })");
    // The banner and the move are the manager's (the API refuses anyone else).
    expect(page).toContain('if (!m?.can.editLists || !m.needsSector) return null;');
    expect(page).toContain("post<{ moved: number; left: number }>('/sustainability/entities/sector-moves')");
  });

  it('every sus.entities and sus.agreements label these screens ask for is in the Arabic file', () => {
    const keys = new Set<string>();
    for (const p of [ENTITIES, PARTNERSHIPS])
      for (const m of src(p).matchAll(/'(sus\.(?:entities|agreements)\.[A-Za-z0-9_.]+)'/g)) keys.add(m[1]);
    expect(keys.size).toBeGreaterThan(20);
    for (const k of keys) expect(typeof value(k), k).toBe('string');
  });
});
