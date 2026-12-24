/* global document, getComputedStyle, Node, NodeFilter, window, MutationObserver -- runs in the browser */
/**
 * What the QA sweep reads from one page (scripts/qa-sweep.mjs). `scanPage` runs inside the browser (Playwright
 * `page.evaluate`), so it must stay self-contained: no imports, no outer variables. It returns the visible text in
 * pieces (with whether each sits inside `dir="ltr"` and inside `<main>`), the visible placeholders, titles and
 * aria-labels, and what tells a blank page or the route's error screen apart; the rules are in classify.mjs.
 */
export function scanPage({ routeErrorTitle, maxChars = 120000, mainOnly = false }) {
  const visible = (el) => {
    if (!el) return false;
    if (typeof el.checkVisibility === 'function')
      return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const root = mainOnly ? (document.querySelector('main') ?? document.body) : document.body;
  const texts = [];
  let total = 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const p = node.parentElement;
      if (!p || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'].includes(p.tagName))
        return NodeFilter.FILTER_REJECT;
      return node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const seenParents = new Map();
  for (let n = walker.nextNode(); n && total < maxChars; n = walker.nextNode()) {
    const p = n.parentElement;
    let ok = seenParents.get(p);
    if (ok === undefined) {
      ok = visible(p);
      seenParents.set(p, ok);
    }
    if (!ok) continue;
    const t = n.nodeValue.replace(/\s+/g, ' ').trim();
    total += t.length;
    texts.push({
      t,
      ltr: !!p.closest('[dir="ltr"], code, pre, kbd, samp'),
      code: !!p.closest('code, pre'),
      // A technical code shown beside its Arabic name on purpose (TechCode — QA ADM-1, ADM-2).
      tech: !!p.closest('[data-tech-code]'),
      main: !!p.closest('main, [role="dialog"]'),
    });
  }
  const attrs = [];
  for (const el of root.querySelectorAll('[placeholder], [title], [aria-label]')) {
    if (el.nodeType !== Node.ELEMENT_NODE || !visible(el)) continue;
    for (const a of ['placeholder', 'title', 'aria-label']) {
      const v = el.getAttribute(a);
      if (v && v.trim())
        attrs.push({
          t: v.trim(),
          ltr: !!el.closest('[dir="ltr"]'),
          main: !!el.closest('main, [role="dialog"]'),
          // The full value of a technical code shown short (TechCode's title) — QA ADM-1.
          tech: !!el.closest('[data-tech-code]'),
          attr: a,
        });
    }
  }
  const main = document.querySelector('main');
  const mainText = (main?.innerText ?? '').replace(/\s+/g, ' ').trim();
  // Content that is not text: a table, an image, a field — and an svg only when it is large (a chart, a map), since
  // every icon is an svg and a page stuck on its spinner is not content.
  const media = main
    ? main.querySelectorAll('table, img, canvas, video, iframe, input, select, textarea').length +
      [...main.querySelectorAll('svg')].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width >= 48 && r.height >= 48;
      }).length
    : 0;
  const spinners = [...document.querySelectorAll('.animate-spin')].filter(visible).length;
  const routeError = !!routeErrorTitle && (document.body.innerText ?? '').includes(routeErrorTitle);
  return { texts, attrs, mainTextLength: mainText.length, hasMain: !!main, media, spinners, routeError };
}

/**
 * The click probe's candidates on a page (runs in the browser, self-contained): every visible `button` and `a` inside
 * `<main>`, marked `data-qa-probe="<n>"` so the sweep can press it by that mark, with what isProbeCandidate
 * (classify.mjs) needs to decide. `max` bounds how many are read.
 */
export function probeCandidates({ max = 60 }) {
  const main = document.querySelector('main');
  if (!main) return [];
  const out = [];
  for (const el of main.querySelectorAll('button, a')) {
    if (out.length >= max) break;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ checkVisibilityCSS: true }))
      continue;
    const n = out.length;
    el.setAttribute('data-qa-probe', String(n));
    out.push({
      n,
      tag: el.tagName.toLowerCase(),
      type: el.getAttribute('type'),
      href: el.tagName === 'A' ? el.getAttribute('href') : undefined,
      inForm: !!el.closest('form'),
      inShell: !!el.closest('aside, header, nav, [role="dialog"]'),
      disabled: !!el.disabled || el.getAttribute('aria-disabled') === 'true',
      // The raw attributes isChosenOption (classify.mjs) reads to tell the chosen option of a set from a lone toggle.
      role: el.getAttribute('role'),
      groupRole:
        el.parentElement
          ?.closest('[role="group"], [role="tablist"], [role="radiogroup"], [role="toolbar"]')
          ?.getAttribute('role') ?? null,
      pressed: el.getAttribute('aria-pressed'),
      ariaSelected: el.getAttribute('aria-selected'),
      ariaChecked: el.getAttribute('aria-checked'),
      ariaCurrent: el.getAttribute('aria-current'),
      label: (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60),
    });
  }
  return out;
}

/** Starts counting DOM changes (runs in the browser): the probe reads `window.__qaMutations` after each press. */
export function watchMutations() {
  const w = window;
  if (w.__qaObserver) w.__qaObserver.disconnect();
  w.__qaMutations = 0;
  w.__qaObserver = new MutationObserver((list) => {
    for (const m of list)
      if (!(m.type === 'attributes' && m.attributeName === 'data-qa-probe')) w.__qaMutations++;
  });
  w.__qaObserver.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
}
