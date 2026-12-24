import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import '../i18n';
import ar from '../locales/ar/common.json';
import { GROUPS, visibleGroups, type NavContext } from '../shared/layout/portalNav';
import { DocumentCell, TitleCell } from '../pages/coding/RegisterPage';

/**
 * «سجل الترميز لجميع الأقسام» [the owner's decision, DECISIONS §52 ز; §47 C10]: every department reads the whole register,
 * read only; a number's link opens only for one who may open its document. The rule is the API's (core/coding/access.ts,
 * `register-every-department.test.ts`): the menu shows the entry from the API's `/coding/meta`, and the page draws a link
 * only when the API sent one — otherwise the number stays plain text and the title is held back. Every name is invented.
 */
const page = readFileSync(join(__dirname, '..', 'pages', 'coding', 'RegisterPage.tsx'), 'utf8');
const copy = ar.coding.register;

/** A Sales staff member: no Governance membership, no manager role — only what `/coding/meta` answers. */
const staff = (register: boolean): NavContext => ({
  can: () => false,
  scope: () => undefined,
  hasRole: () => false,
  department: 'sales',
  employee: true,
  team: false,
  teamInbox: 0,
  meta: {
    governance: { member: false, manager: false, executive: false, reader: false, targetsReader: false },
    coding: { register, registry: false, editor: false },
  },
});
const inRouter = (el: ReactElement) => renderToStaticMarkup(h(MemoryRouter, null, el));

describe('§52 ز — the menu: «سجل الترميز» for every department’s staff', () => {
  it('a staff member with the register finds «سجل الترميز», not «الترميز»; without it the group is not there', () => {
    const shown = visibleGroups(staff(true)).find((g) => g.code === 'governance');
    expect(shown?.items.map((i) => i.to)).toEqual(['/coding/register']);
    expect(visibleGroups(staff(false)).some((g) => g.code === 'governance')).toBe(false);
    const entry = GROUPS.find((g) => g.code === 'governance')!.items.find(
      (i) => i.to === '/coding/register',
    )!;
    expect(entry.show(staff(true))).toBe(true);
    expect(entry.show(staff(false))).toBe(false);
    expect(ar.nav.codingRegister).toBe('سجل الترميز');
  });
});

describe('§52 ز — a row without a link is plain text', () => {
  it('no link from the API: the number as plain text with why, never an anchor', () => {
    const html = inRouter(h(DocumentCell, { code: 'CTR-SRV-2026-001', link: null }));
    expect(html).not.toContain('<a');
    expect(html).toContain('CTR-SRV-2026-001');
    expect(html).toContain(copy.notOpenable);
  });

  it('a link from the API: «فتح المستند» to that page', () => {
    const html = inRouter(h(DocumentCell, { code: 'CIR-ADM-2026-001', link: '/governance/my-notices/n1' }));
    expect(html).toContain('href="/governance/my-notices/n1"');
    expect(html).toContain(copy.open);
  });

  it('a restricted row holds its title back; another shows it', () => {
    expect(
      renderToStaticMarkup(h(TitleCell, { row: { title: 'عنوان تجريبي', restricted: true } })),
    ).not.toContain('عنوان تجريبي');
    expect(renderToStaticMarkup(h(TitleCell, { row: { title: '', restricted: true } }))).toContain(
      copy.restricted,
    );
    expect(renderToStaticMarkup(h(TitleCell, { row: { title: 'عنوان تجريبي', restricted: false } }))).toBe(
      'عنوان تجريبي',
    );
  });

  it('the page never builds a link of its own: the table and the dialog both draw the API’s answer', () => {
    expect(page).not.toMatch(/to=\{r\.link\}/);
    expect(page.match(/<DocumentCell code=\{r\.code\} link=\{r\.link\} \/>/g)).toHaveLength(2);
    expect(page).toContain('<TitleCell row={r} />');
    expect(page).toContain("t('coding.register.restrictedNote')");
    // The issuer and a cancel reason are not drawn for a restricted row (the API sends them empty anyway).
    expect(page).toContain("!r.restricted && row(t('coding.register.issuedBy')");
  });

  it('every new caption is Arabic', () => {
    for (const k of [
      'subtitleReader',
      'subtitleDepartment',
      'searchHintCode',
      'notOpenable',
      'openCode',
      'restricted',
      'restrictedNote',
      'noPlace',
    ] as const)
      expect(copy[k], k).toMatch(/[؀-ۿ]/);
    expect(ar.admin.audit.resourceNames['coding.register.details']).toBe('تفاصيل سجل الترميز');
  });
});
