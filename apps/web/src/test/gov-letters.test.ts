import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  formatOutgoingNumber,
  GOV_LETTER_SETTING_DEFINITIONS,
  GOV_LETTER_SETTING_KEYS,
  GOV_LETTER_STATES,
  GOV_LETTER_TRANSITIONS,
  govLetterInputSchema,
  SETTING_DEFINITIONS,
} from '@eayni/shared';
import ar from '../locales/ar/common.json';
import { GROUPS } from '../shared/layout/portalNav';

/**
 * GOV-r د «الخطابات الصادرة» [DECISIONS §34 GOV-r; §47 NUM2]: the web's side — the old number's shape, the workflow table
 * the API enforces, no number hold since POL-ADM-001, the empty values, the menu entry, the pages' copy. The web tests run without a DOM,
 * so the pages are checked on their source.
 */
const page = readFileSync(join(__dirname, '..', 'pages', 'governance', 'LettersPages.tsx'), 'utf8');

describe('GOV-r د — «رقم الصادر» and the workflow', () => {
  it('NNNNN/ع (the letters approved before POL-ADM-001): five digits, zero-padded, then «/ع»', () => {
    expect(formatOutgoingNumber(42)).toBe('00042/ع');
    expect(formatOutgoingNumber(1)).toBe('00001/ع');
    expect(formatOutgoingNumber(12345)).toBe('12345/ع');
  });

  it('author → Governance → the executive; returns carry a reason; nothing leaves «معتمد» or «ملغى»', () => {
    const by = Object.fromEntries(GOV_LETTER_TRANSITIONS.map((t) => [t.code, t.by]));
    expect(by).toEqual({
      submit: 'author',
      return: 'governance',
      forward: 'governance',
      exec_return: 'executive',
      approve: 'executive',
      // FLW-22 (DECISIONS §50): a draft is cancelled by its writer or the Governance manager.
      cancel: 'creator',
    });
    expect(GOV_LETTER_TRANSITIONS.filter((t) => t.reason).map((t) => t.code)).toEqual([
      'return',
      'exec_return',
    ]);
    for (const t of GOV_LETTER_TRANSITIONS)
      expect(
        t.from.some((f) => f === 'approved' || f === 'cancelled'),
        t.code,
      ).toBe(false);
    expect(GOV_LETTER_TRANSITIONS.find((t) => t.code === 'approve')!.from).toEqual(['with_executive']);
    expect(GOV_LETTER_STATES).toHaveLength(6);
  });

  it('no number hold (POL-ADM-001 replaced it); the types, the address, the contact numbers, the signature and the stamp stay empty', () => {
    expect(Object.keys(SETTING_DEFINITIONS)).not.toContain('governance.letters.holdHours');
    expect(GOV_LETTER_SETTING_KEYS).not.toContain('governance.letters.holdHours' as never);
    expect(GOV_LETTER_SETTING_DEFINITIONS['governance.letters.types'].default).toEqual([]);
    expect(GOV_LETTER_SETTING_DEFINITIONS['governance.letters.address'].default).toBe('');
    expect(GOV_LETTER_SETTING_DEFINITIONS['governance.letters.contactNumbers'].default).toEqual([]);
    expect(GOV_LETTER_SETTING_DEFINITIONS['governance.letters.signatureAttachmentId'].default).toBeNull();
    expect(GOV_LETTER_SETTING_DEFINITIONS['governance.letters.stampAttachmentId'].default).toBeNull();
    for (const d of Object.values(GOV_LETTER_SETTING_DEFINITIONS)) expect(d.group).toBe('governance');
  });

  it('the form says what is missing in Arabic', () => {
    const r = govLetterInputSchema.safeParse({});
    expect(r.success).toBe(false);
    const msgs = r.success ? [] : r.error.issues.map((i) => i.message);
    expect(msgs).toEqual(expect.arrayContaining(['موضوع الخطاب مطلوب', 'نص الخطاب مطلوب']));
  });
});

describe('GOV-r د — the menu and the pages', () => {
  const entry = GROUPS.find((g) => g.code === 'governance')!.items.find(
    (i) => i.to === '/governance/letters',
  )!;
  const ctx = (letters: boolean) =>
    ({
      meta: {
        governance: {
          member: false,
          manager: false,
          executive: false,
          reader: false,
          targetsReader: false,
          letters,
        },
      },
    }) as never;
  it('«الخطابات الصادرة» shows to whoever the API lets write, review or approve letters', () => {
    expect(entry.label).toBe('nav.govLetters');
    expect(entry.show(ctx(true))).toBe(true);
    expect(entry.show(ctx(false))).toBe(false);
    expect(ar.nav.govLetters).toBe('الخطابات الصادرة');
  });

  it('every copy key the pages use is in the Arabic file; the number is shown as written, right to left', () => {
    const keys = [...page.matchAll(/t\('(gov\.(?:letters|letterSettings)\.[\w.]+)'/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(20);
    const missing = keys.filter(
      (k) =>
        typeof k.split('.').reduce<unknown>((o, p) => (o as Record<string, unknown> | undefined)?.[p], ar) !==
        'string',
    );
    expect(missing).toEqual([]);
    // A plain <bdi>: `00042/ع` reads right to left in the Arabic page (no `dir="ltr"` that would turn it around).
    expect(page).toMatch(/<bdi className="whitespace-nowrap font-mono">\{value\}<\/bdi>/);
    // No number before approval (DECISIONS §47 NUM2 G2): no hold button, no hold time; «مسودة» in its place.
    expect(page).not.toMatch(/act\.mutate\('hold'\)|heldUntil|holdHours/);
    expect(page).toContain("'gov.letters.draftNumber'");
    expect(ar.gov.letters.draftNumber).toBe('مسودة');
    // The signature and stamp images are never asked for: the settings card shows a file name only.
    expect(page).not.toMatch(/files\/\$\{[^}]+\}\/url/);
  });
});
