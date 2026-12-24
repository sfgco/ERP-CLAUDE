import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * «تقرير الزيارة ومحضر الاستلام» as a PDF, web side [OPS §2.2, §2.4; DECISIONS §52 ط]: the visit page carries the one
 * «تنزيل PDF» button of the printable route, in the header's actions beside «فتح الطلب» — both direct children of the
 * header's action row, so on a phone each grows to fill it (DECISIONS §46 M1) and nothing overflows at 375px.
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');

describe('the visit page’s «تنزيل PDF»', () => {
  const page = read('../pages/ops/VisitsPages.tsx');
  it('opens the registered document of the visit', () => {
    expect(page).toContain("import { PdfButton } from '@/shared/ui/PdfButton';");
    expect(page).toContain('<PdfButton kind="ops.visit" id={v._id} />');
  });
  it('sits in the header actions with the link to the request, for every reader of the visit', () => {
    const header = page.slice(
      page.indexOf('title={`${v.number} — ${v.typeAr}`}'),
      page.indexOf('<div className="grid grid-cols-1 gap-4 lg:grid-cols-3">'),
    );
    expect(header).toContain('actions={');
    expect(header).toContain('{v.can.openJob && (');
    expect(header).toContain('<PdfButton kind="ops.visit" id={v._id} />');
    // A fragment, not a wrapper: the link and the button stay direct children of the header's action row.
    expect(header).toMatch(/actions=\{\s*<>/);
  });
});
