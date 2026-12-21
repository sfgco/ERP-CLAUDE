/* global document, getComputedStyle -- runs in the browser */
/**
 * What the phone audit measures on one page at one width (docs/MOBILE_PLAN.md). `pageMetrics` runs inside the browser
 * (Playwright `page.evaluate`), so it must stay self-contained: no imports, no outer variables.
 *
 * - overflow: the page scrolls sideways (the document is wider than the screen), with the outermost elements that stick
 *   out and are not inside a box that scrolls or clips sideways;
 * - small targets: links, buttons, tabs and form controls smaller than `minTarget` (44 px) in width or height — a link
 *   inside running text is exempt (WCAG 2.5.8), a checkbox counts by its label; the page's own targets (inside
 *   `<main>`) are counted apart from the shell's (the menu, the top and bottom bars), which every page repeats;
 * - wide tables: tables wider than the screen, whether the page or a box around them scrolls.
 */
export function pageMetrics(minTarget) {
  const vw = document.documentElement.clientWidth;
  const overflowPx = Math.max(0, document.documentElement.scrollWidth - vw);

  const visible = (el) => {
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const describe = (el) => {
    const tag = el.tagName.toLowerCase();
    const label = (
      el.getAttribute('aria-label') ||
      el.textContent ||
      el.getAttribute('placeholder') ||
      el.getAttribute('name') ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40);
    const cls = typeof el.className === 'string' ? el.className.split(/\s+/).slice(0, 4).join('.') : '';
    return `${tag}${cls ? '.' + cls : ''}${label ? ` «${label}»` : ''}`;
  };
  /** Inside a box that scrolls or clips sideways, or fixed to the screen: it cannot widen the page. */
  const contained = (el) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.position === 'fixed') return true;
      if (['auto', 'scroll', 'hidden', 'clip'].includes(s.overflowX)) return true;
    }
    return getComputedStyle(el).position === 'fixed';
  };
  // Measured against the page's own box, not the screen: a phone browser widens and scrolls the view of a page that
  // overflows (in RTL to the left), so screen coordinates move with it.
  const page = document.documentElement.getBoundingClientRect();
  const sticksOut = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && (r.right > page.right + 1 || r.left < page.left - 1);
  };

  const culprits = [];
  if (overflowPx > 0) {
    for (const el of document.body.querySelectorAll('*')) {
      if (!sticksOut(el) || !visible(el) || contained(el)) continue;
      if (
        el.parentElement &&
        el.parentElement !== document.body &&
        sticksOut(el.parentElement) &&
        !contained(el.parentElement)
      )
        continue; // its parent already sticks out: report the outermost one only
      const r = el.getBoundingClientRect();
      culprits.push(`${describe(el)} (${Math.round(r.width)}px)`);
      if (culprits.length >= 5) break;
    }
    if (!culprits.length) culprits.push('نص أو عنصر غير محدد');
  }

  const TARGETS =
    'a[href], button, [role="button"], [role="tab"], [role="link"], [role="menuitem"], [role="switch"], summary, select, textarea, input:not([type="hidden"])';
  const small = [];
  const shellSmall = [];
  let smallCount = 0;
  let targets = 0;
  const main = document.querySelector('main');
  for (const el of document.querySelectorAll(TARGETS)) {
    if (el.closest('[aria-hidden="true"], [inert]') || el.disabled) continue;
    // Inside a closed <details>, only its <summary> can be touched.
    const closed = el.closest('details:not([open])');
    if (closed && !el.closest('summary')) continue;
    let box = el;
    // A checkbox, a radio or a file input is touched through its label (`for` or wrapping).
    if (el.matches('input[type="checkbox"], input[type="radio"], input[type="file"]'))
      box = el.labels?.[0] || el.closest('label') || el;
    if (!visible(box)) continue;
    const own = box.getBoundingClientRect();
    if (box === el && own.width <= 1 && own.height <= 1) continue; // visually hidden (sr-only), not a target
    if (el.tagName === 'A' && getComputedStyle(el).display === 'inline') {
      // A link inside running text (WCAG 2.5.8): compared with the text of its nearest block, through inline wrappers.
      let block = el.parentElement;
      while (block && block !== document.body && getComputedStyle(block).display === 'inline')
        block = block.parentElement;
      const text = (block?.textContent || '').trim().length;
      if (text > (el.textContent || '').trim().length + 10) continue;
    }
    targets++;
    const r = box.getBoundingClientRect();
    if (r.width + 0.5 < minTarget || r.height + 0.5 < minTarget) {
      const what = `${describe(el)} ${Math.round(r.width)}×${Math.round(r.height)}`;
      if (main && !main.contains(el)) {
        if (shellSmall.length < 20) shellSmall.push(what);
        continue;
      }
      smallCount++;
      if (small.length < 6) small.push(what);
    }
  }

  const tables = [];
  let wideTables = 0;
  for (const t of document.querySelectorAll('table')) {
    if (!visible(t)) continue;
    const r = t.getBoundingClientRect();
    if (r.width <= vw + 1) continue;
    wideTables++;
    if (tables.length < 3) {
      const head = [...t.querySelectorAll('thead th')]
        .map((th) => (th.textContent || '').trim())
        .filter(Boolean);
      tables.push(`${Math.round(r.width)}px, ${head.length} أعمدة${contained(t) ? '' : '، تمدد الصفحة'}`);
    }
  }

  return { width: vw, overflowPx, culprits, targets, smallCount, small, shellSmall, wideTables, tables };
}

/**
 * A page that opened but only says the reader may not use it: its <main> holds no form control or table, and one of
 * its alerts says one of the app's refusals (`refusals`: the locale's no-permission messages — the module's own
 * «هذه الصفحة لقسم …», a refused query's «ليست لديك صلاحية …») and the alerts carry most of its text. Such a page is
 * a refusal for that account, not a page to measure. Runs inside the browser.
 */
export function pageRefused(refusals) {
  const main = document.querySelector('main');
  if (!main) return false;
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  if ([...main.querySelectorAll('input:not([type="hidden"]), select, textarea, table')].some(shown))
    return false;
  const said = [...main.querySelectorAll('[role="alert"], [role="status"]')]
    .filter(shown)
    .map((a) => (a.textContent || '').replace(/\s+/g, ' ').trim());
  if (!said.some((text) => refusals.some((r) => text.includes(r)))) return false;
  // …and the alerts are most of the page: a partial refusal on a page that shows other things is not a refusal.
  const all = (main.textContent || '').replace(/\s+/g, '').length;
  const alerts = said.join('').replace(/\s+/g, '').length;
  return all > 0 && alerts / all >= 0.5;
}
