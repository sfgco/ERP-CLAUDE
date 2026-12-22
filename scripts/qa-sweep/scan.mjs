/* global document, getComputedStyle, Node, NodeFilter -- runs in the browser */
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
          attr: a,
        });
    }
  }
  const main = document.querySelector('main');
  const mainText = (main?.innerText ?? '').replace(/\s+/g, ' ').trim();
  const media = main
    ? main.querySelectorAll('table, img, svg, canvas, video, iframe, input, select, textarea').length
    : 0;
  const routeError = !!routeErrorTitle && (document.body.innerText ?? '').includes(routeErrorTitle);
  return { texts, attrs, mainTextLength: mainText.length, hasMain: !!main, media, routeError };
}
