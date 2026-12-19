import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalStorageAdapter } from '../../core/files/storage';
import { BRAND_LOCKUP } from '../../core/templates/brandLogo';
import { renderCustomerQuoteHtml, type CustomerQuoteDto } from '../sales/quotes.service';
import { SELLER_DOCUMENT_FIELDS } from './reads';

/**
 * R6 without a database [SAL §7.3; DECISIONS §39, §42 Q14]: how the quotation's head carries Finance's seller read, and
 * how a stored image comes back to be carried inline. Every name, number and address here is invented.
 */
const dto: CustomerQuoteDto = {
  number: 'QUO-2026-00001',
  version: 1,
  issuedAt: '2026-12-19T09:00:00.000Z',
  validUntil: '2027-01-18T09:00:00.000Z',
  customer: { nameAr: 'عميل تجريبي' },
  lines: [
    {
      itemNameAr: 'كرتون',
      descriptionAr: 'كرتون',
      unit: 'طن',
      quantity: 2,
      unitPriceHalalas: 60_000_00,
      lineTotalHalalas: 120_000_00,
      vatRateBp: 1500,
      vatHalalas: 18_000_00,
    },
  ],
  subtotalHalalas: 120_000_00,
  vatTotalHalalas: 18_000_00,
  totalHalalas: 138_000_00,
};
const lockup = {
  dataUri: BRAND_LOCKUP.dataUri,
  altAr: BRAND_LOCKUP.altAr,
  uploaded: false,
  width: BRAND_LOCKUP.width,
  height: BRAND_LOCKUP.height,
};

describe("R6 — the quotation's head from Finance's seller read (DECISIONS §42 Q14)", () => {
  it('prints the name, the national address, the mobile and the tax number, in that order, before the customer', () => {
    const html = renderCustomerQuoteHtml(dto, 'اسم الجهة', {
      nameAr: 'جمعية تجريبية',
      nationalAddress: 'حي تجريبي 00000',
      phone: '0500000009',
      vatNumber: '399999999900003',
      logo: lockup,
    });
    const at = [
      'عرض سعر',
      'Quotation',
      'جمعية تجريبية',
      'حي تجريبي 00000',
      'الجوال',
      '0500000009',
      'الرقم الضريبي',
      '399999999900003',
      'تفاصيل بيانات العميل',
    ].map((w) => html.indexOf(w));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html).not.toContain('اسم الجهة');
    expect(html).toContain(`width="${BRAND_LOCKUP.width}"`);
  });

  it('leaves out each empty line — no placeholder — and prints an uploaded logo with its own proportions', () => {
    const html = renderCustomerQuoteHtml(dto, 'اسم الجهة', {
      nameAr: 'جمعية تجريبية',
      nationalAddress: '',
      phone: '',
      vatNumber: '',
      logo: { dataUri: 'data:image/png;base64,AAAA', altAr: 'شعار', uploaded: true },
    });
    expect(html).not.toMatch(/الجوال|الرقم الضريبي/);
    expect(html).toContain(
      '<img src="data:image/png;base64,AAAA" alt="شعار" style="height:56px;width:auto">',
    );
    expect(html).not.toContain(BRAND_LOCKUP.dataUri);
  });

  it("without a seller read it keeps R3's head: the name from «اسم الجهة» and the committed lockup", () => {
    const html = renderCustomerQuoteHtml(dto, 'اسم الجهة');
    expect(html).toContain('اسم الجهة');
    expect(html).toContain(BRAND_LOCKUP.dataUri);
    expect(html).not.toMatch(/الجوال|الرقم الضريبي/);
  });

  it('the seller lines the notice names are the three the head prints beside the name', () => {
    expect(SELLER_DOCUMENT_FIELDS).toEqual(['vatNumber', 'nationalAddress', 'phone']);
  });

  it('a script in a typed field is printed as text', () => {
    const html = renderCustomerQuoteHtml(dto, 'x', {
      nameAr: '<script>x</script>',
      nationalAddress: '<b>',
      phone: '"',
      vatNumber: '',
      logo: lockup,
    });
    expect(html).not.toContain('<script>x</script>');
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('R6 — a stored file read back by the server (core storage)', () => {
  it('the local adapter returns the bytes it was given', async () => {
    const root = mkdtempSync(join(tmpdir(), 'r6-'));
    try {
      const s = new LocalStorageAdapter(root);
      await s.putObject('logos/a.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'image/png');
      expect([...(await s.getObject('logos/a.png'))]).toEqual([0x89, 0x50, 0x4e, 0x47]);
      await expect(s.getObject('logos/missing.png')).rejects.toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
