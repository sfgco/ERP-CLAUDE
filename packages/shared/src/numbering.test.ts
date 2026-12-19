import { describe, expect, it } from 'vitest';
import { DOC_NUMBER_NOT_SEARCHABLE, DOC_NUMBER_RECORDS, NUMBER_PREFIXES, normalizeDocNumber } from './numbering';

const full = (s: string) => {
  const r = normalizeDocNumber(s);
  return r.ok ? r.number : null;
};

describe('normalizeDocNumber [DECISIONS §45 Q16, Q17; INSIGHTS_PLAN §3.1]', () => {
  it('pads, upper-cases and joins the parts with a dash', () => {
    expect(full('csr-2026-12')).toBe('CSR-2026-00012');
    expect(full('  CSR 2026 12 ')).toBe('CSR-2026-00012');
    expect(full('CSR-2026-00012')).toBe('CSR-2026-00012');
    expect(full('CSR-2026-000012')).toBe('CSR-2026-00012');
    expect(full('so-2026-7')).toBe('SO-2026-00007');
    expect(full('CSR-2026-123456')).toBe('CSR-2026-123456');
  });

  it('turns Arabic-Indic and Persian digits into ASCII', () => {
    expect(full('CSR ٢٠٢٦ ١٢')).toBe('CSR-2026-00012');
    expect(full('CSR-۲۰۲۶-۱۲')).toBe('CSR-2026-00012');
  });

  it('strips the bidi and invisible marks of a number copied out of an RTL sentence', () => {
    expect(full('\u200FCSR-2026-00012\u200E')).toBe('CSR-2026-00012');
    expect(full('\u2067CSR\u061C-2026-00012\u2069')).toBe('CSR-2026-00012');
    expect(full('\u202BCSR-2026-00012\u202C')).toBe('CSR-2026-00012');
  });

  it('reads every dash variant, the tatweel and spaces as the separator', () => {
    for (const d of ['‐', '‑', '–', '—', '−', 'ـ', ' ', ' - '])
      expect(full(`CSR${d}2026${d}12`), JSON.stringify(d)).toBe('CSR-2026-00012');
  });

  it('maps a prefix typed on the Arabic keyboard back key by key', () => {
    expect(full('ؤسق-2026-12')).toBe('CSR-2026-00012');
    expect(full('ؤسق ٢٠٢٦ ١٢')).toBe('CSR-2026-00012');
    expect(full('لايح-2026-3')).toBe('BDP-2026-00003'); // «لا» is the B key
    expect(full('ىصس-2026-1')).toBe('NWS-2026-00001');
  });

  it('keeps a number without a year for a search over every year (Q17)', () => {
    expect(normalizeDocNumber('CSR-12')).toEqual({ ok: true, prefix: 'CSR', year: null, seq: '00012', number: null });
    expect(normalizeDocNumber('csr12')).toEqual({ ok: true, prefix: 'CSR', year: null, seq: '00012', number: null });
  });

  it('refuses digits alone, words, a zero sequence and empty input', () => {
    for (const s of ['2026-00012', '12', 'شركة الخليج', 'hello world', 'CSR-2026-0', 'CSR-', '', '   ', 'C-2026-1', 'ABCDEF-2026-1'])
      expect(normalizeDocNumber(s).ok, s).toBe(false);
  });
});

describe('the searchable prefixes (INSIGHTS_PLAN §4.1)', () => {
  it('lists every declared prefix once: searchable, or not searchable with a reason', () => {
    const declared = Object.values(NUMBER_PREFIXES);
    for (const p of declared) {
      const inSearch = p in DOC_NUMBER_RECORDS;
      const out = p in DOC_NUMBER_NOT_SEARCHABLE;
      expect(inSearch !== out, `${p}: searchable=${inSearch} notSearchable=${out}`).toBe(true);
    }
    for (const p of [...Object.keys(DOC_NUMBER_RECORDS), ...Object.keys(DOC_NUMBER_NOT_SEARCHABLE)])
      expect(declared, p).toContain(p);
  });
});
