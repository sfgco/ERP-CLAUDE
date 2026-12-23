import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as itUi from '@/pages/it/_ui';
import * as prcUi from '@/pages/procurement/_ui';

/**
 * M7 «المشتريات والتقنية» [CLAUDE.md golden rule 9; PRC §7; IT §7.5; DECISIONS §46 M7]: the Procurement and IT pages
 * fitted to a phone below the `md` width and unchanged from it up. As in M1 and M2 the web tests run without a DOM:
 * the choices are locked on the pages' source, and the checks ignore line breaks and spacing so a Prettier pass does
 * not break them.
 */
const web = join(__dirname, '..');
const read = (p: string) => readFileSync(join(web, p), 'utf8');
const prc = (f: string) => read(`pages/procurement/${f}`);
const it_ = (f: string) => read(`pages/it/${f}`);
const flat = (src: string) => src.replace(/\s+/g, '').replace(/,([)\]}])/g, '$1');
const has = (src: string, snippet: string, msg?: string) => expect(flat(src), msg).toContain(flat(snippet));
const lacks = (src: string, snippet: string, msg?: string) =>
  expect(flat(src), msg).not.toContain(flat(snippet));

const files = (dir: string) =>
  readdirSync(join(web, dir))
    .filter((f) => f.endsWith('.tsx'))
    .map((f) => `${dir}/${f}`);
const M7_FILES = [...files('pages/procurement'), ...files('pages/it')];

describe('M7 — the phone classes change nothing from md up', () => {
  it('every helper class of the two departments is a phone-only class (max-md:)', () => {
    for (const cls of [
      prcUi.TAP,
      prcUi.TAP_ROW,
      prcUi.FILTER_CARD,
      itUi.TAP,
      itUi.TAP_ROW,
      itUi.FILTER_CARD,
    ]) {
      const parts = cls.split(/\s+/);
      expect(parts.length).toBeGreaterThan(0);
      for (const p of parts) expect(p, cls).toMatch(/^max-md:/);
    }
    for (const tap of [prcUi.TAP, itUi.TAP]) {
      expect(tap).toContain('max-md:min-h-11');
      expect(tap).toContain('max-md:min-w-11');
    }
  });

  it('no page of the slice uses a breakpoint other than md for its phone layout', () => {
    for (const f of M7_FILES) expect(read(f), f).not.toMatch(/\bmax-sm:|\bmax-lg:/);
  });
});

describe('M7 — the list pages fold their filters behind «تصفية»', () => {
  it('the Procurement inbox, the purchase requests, the suppliers, the IT assets, IT support and the security register', () => {
    has(prc('InboxPages.tsx'), '<FilterBar active={activeFilterCount(filters)}');
    has(
      prc('RequestsPages.tsx'),
      '<FilterBar as="form" className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-5" active={activeFilterCount(sp)}',
    );
    has(prc('SuppliersPages.tsx'), 'active={activeFilterCount({ q, supplies })}');
    has(it_('AssetsPages.tsx'), '<FilterBar active={activeFilterCount(filters)}');
    has(it_('SupportPages.tsx'), '<FilterBar active={activeFilterCount(filters)} onClear={clearFilters}>');
    has(
      it_('SecurityPages.tsx'),
      '<FilterBar className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4" active={activeFilterCount(f)}',
    );
  });

  it('a card that only holds filters steps aside on a phone, so «تصفية» stands on the page', () => {
    has(prc('InboxPages.tsx'), '<Card className={FILTER_CARD}>');
    has(prc('SuppliersPages.tsx'), '<Card className={FILTER_CARD}>');
    has(it_('AssetsPages.tsx'), '<Card className={FILTER_CARD}>');
    has(it_('SupportPages.tsx'), '<Card className={FILTER_CARD}>');
  });

  it('a list with one control keeps it on the page (contracts, systems)', () => {
    const infra = it_('InfraPages.tsx');
    lacks(infra, '<FilterBar');
    has(infra, '<div className="mb-3 max-w-xs">');
  });
});

describe('M7 — dialogs and forms keep their buttons at the bottom of a phone', () => {
  it('no dialog or form row of the slice is a hand-made «flex … justify-end» any more, whatever its other classes', () => {
    // The only exception is recorded in DECISIONS §46 M7: the Procurement settings' single «حفظ» after each card,
    // with more cards under it (`mt-2` / `mt-3`).
    const row = /<div className="([^"]*)">/g;
    for (const f of M7_FILES)
      for (const [, cls] of read(f).matchAll(row)) {
        const parts = cls.split(/\s+/);
        if (!parts.includes('flex') || !parts.includes('justify-end')) continue;
        const settingsSave =
          f.endsWith('procurement/SettingsPage.tsx') && parts.some((p) => /^mt-[23]$/.test(p));
        expect(settingsSave, `${f}: ${cls}`).toBe(true);
      }
  });

  it('the new asset form ends in FormActions; a cancel inside a link fills its slot on a phone', () => {
    has(
      it_('AssetsPages.tsx'),
      '<FormActions className="sm:col-span-2"> <Link to="/it/assets"> <Button type="button" variant="secondary" className="max-md:w-full">',
    );
    has(
      prc('RequestsPages.tsx'),
      '<Link to={id ? `/purchase-requests/${id}` : \'/purchase-requests\'}> <Button type="button" variant="secondary" className="max-md:w-full">',
    );
  });

  it('the shared footers of Procurement and IT are FormActions', () => {
    for (const f of ['InvoicesPages.tsx', 'SupplyPages.tsx'])
      has(
        prc(f),
        'function Footer({ pending, onClose, label }: { pending: boolean; onClose: () => void; label?: string }) { const { t } = useTranslation(); return ( <FormActions>',
        f,
      );
    has(
      it_('AssetsPages.tsx'),
      'export function DialogButtons({ onClose, loading }: { onClose: () => void; loading: boolean }) { const { t } = useTranslation(); return ( <FormActions>',
    );
    has(prc('RequestsPages.tsx'), '<FormActions className="flex-wrap">');
  });

  it('the settings pages keep their single «حفظ» after each card, with more content under it', () => {
    has(prc('SettingsPage.tsx'), '<div className="mt-3 flex justify-end">');
  });
});

describe('M7 — date fields', () => {
  it('every left-to-right date field of the slice is the shared DateInput', () => {
    for (const f of M7_FILES) {
      const src = flat(read(f));
      expect(src, f).not.toMatch(/<Inputtype="(date|month|datetime-local)"dir="ltr"/);
      expect(src, f).not.toMatch(/<Inputdir="ltr"type="(date|month|datetime-local)"/);
    }
    has(prc('DashboardPages.tsx'), '<DateInput type="month"');
  });
});

describe('M7 — touch targets of 44px on a phone', () => {
  it('Procurement: the links outside the tables and a line’s «حذف»', () => {
    has(prc('InboxPages.tsx'), 'className={`text-sm text-brand-700 hover:underline ${TAP}`}');
    has(
      prc('SupplyPages.tsx'),
      '<Link to={order.link} className={`font-mono text-brand-700 hover:underline ${TAP}`} dir="ltr">',
    );
    has(
      prc('SupplyPages.tsx'),
      '<Link to={o.sourceLink} className={`text-sm text-brand-700 hover:underline ${TAP}`}>',
    );
    has(
      prc('SuppliersPages.tsx'),
      '<Link to="/procurement/supplier-requests" className={`text-sm text-brand-700 hover:underline ${TAP}`}>',
    );
    has(prc('RequestsPages.tsx'), 'className={`mt-1 text-xs text-red-700 hover:underline ${TAP}`}');
    has(prc('_ui.tsx'), 'className={`shrink-0 text-red-700 hover:underline ${TAP}`}');
  });

  it("Procurement: the reports' checkboxes and the dashboard's figures", () => {
    has(
      prc('DashboardPages.tsx'),
      '<label key={x.key} className={`flex items-center gap-1 text-sm ${TAP_ROW}`}>',
    );
    has(prc('DashboardPages.tsx'), 'className="hover:underline max-md:min-w-11"');
  });

  it('IT: «فتح السجل الأصلي», the record links of the files and the infrastructure cards', () => {
    has(
      it_('SupportPages.tsx'),
      '<Link to={c.sourceLink} className={`text-sm text-brand-700 hover:underline ${TAP}`}>',
    );
    const infra = flat(it_('InfraPages.tsx'));
    expect(infra.match(/\$\{TAP\}`\}/g)?.length ?? 0).toBeGreaterThanOrEqual(13);
    has(it_('ProjectsPages.tsx'), 'className={`min-w-0 text-brand-700 hover:underline ${TAP}`}');
    has(
      it_('DashboardPages.tsx'),
      '<Link to={link} className={`text-sm text-brand-700 hover:underline ${TAP}`}>',
    );
  });

  it("IT: the dashboard's figure rows and the reports panel's rows are 44px on a phone (review, blocking)", () => {
    const rows = flat(it_('DashboardPages.tsx')).match(
      /className="flexitems-baselinejustify-betweengap-2rounded-mdpx-2py-1hover:bg-slate-50max-md:min-h-11max-md:items-center"/g,
    );
    expect(rows?.length ?? 0).toBe(2);
  });

  it("IT: a security item's asset chips, the users link and the subscription's device links are 44px on a phone", () => {
    has(
      it_('SecurityPages.tsx'),
      '<button key={id} type="button" onClick={() => pick(\'assetIds\', id, false)} className={TAP}>',
    );
    has(
      it_('SecurityPages.tsx'),
      '<Link to="/admin/users" className={`text-brand-700 hover:underline ${TAP}`}>',
    );
    has(it_('AssetsPages.tsx'), 'className={`font-mono text-brand-700 ${TAP}`} dir="ltr"');
  });

  it('IT: the checkbox rows are 44px on a phone, the device picker one label per row', () => {
    has(it_('SupportPages.tsx'), '<label className={`inline-flex min-h-9 items-center gap-2 ${TAP_ROW}`}>');
    has(it_('OffboardingPage.tsx'), 'className={`mb-3 flex items-center gap-2 text-sm ${TAP_ROW}`}');
    has(it_('AssetsPages.tsx'), '<label className={`flex min-w-0 flex-1 items-center gap-2 ${TAP_ROW}`}>');
  });
});

describe('M7 — phone cards show what matters first', () => {
  it('the hand-made phone list of the quotes is gone; the table names its card columns', () => {
    const quotes = prc('QuotesPanel.tsx');
    lacks(quotes, '<ul className="space-y-2 md:hidden">');
    has(quotes, '<Table primary={[0, 3, 4, 5, 6]}');
  });

  it('the one-tap phone lists stay, as Operations’ intake (M2): the Procurement inbox, the assets and IT support', () => {
    for (const src of [prc('InboxPages.tsx'), it_('AssetsPages.tsx'), it_('SupportPages.tsx')])
      has(src, '<ul className="space-y-2 md:hidden">');
  });

  it('Procurement and IT tables name their card columns, with the state kept', () => {
    has(prc('InvoicesPages.tsx'), '<Table primary={[0, 2, 3, 4, 5]}');
    has(prc('InvoicesPages.tsx'), '<Table primary={[0, 2, 4, 5]}');
    has(prc('SupplyPages.tsx'), '<Table primary={[0, 2, 3, 4, 6]}');
    has(prc('SupplyPages.tsx'), '<Table primary={[0, 1, 3, 5]}');
    has(prc('ToFinancePage.tsx'), '<Table primary={[0, 2, 4, 5]}');
    has(prc('DashboardPages.tsx'), '<Table primary={[0, 1, 3, 4]}');
    has(it_('InfraPages.tsx'), '<Table primary={[0, 1, 3, 4, 5]}');
    has(it_('InfraPages.tsx'), '<Table primary={[0, 2, 3, 5]}');
    has(it_('ProjectsPages.tsx'), '<Table primary={[0, 2, 3, 4, 5]}');
    has(it_('OffboardingPage.tsx'), '<Table primary={[0, 1, 2, 3, 5]}');
    has(it_('SecurityPages.tsx'), '<Table primary={[0, 1, 3, 4]}');
    // IT's indicators: the name, the actual, the target and the state (the basis behind «عرض التفاصيل»), as Procurement's.
    has(it_('DashboardPages.tsx'), "t('it.kpi.status')]} primary={[0, 1, 3, 4]}>");
  });
});
