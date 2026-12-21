/**
 * The phone audit's report (docs/MOBILE_PLAN.md): per area of the app, how many pages were opened and how many have
 * each problem, then every page with a problem. Pure functions over the results of `scripts/check-mobile.mjs`.
 */
import { areaName } from './routes.mjs';

/** A page has a problem at a width when it scrolls sideways, has a small target, or has a table wider than the screen. */
export const problemsOf = (m) => ({
  overflow: m.overflowPx > 1,
  small: m.smallCount > 0,
  table: m.wideTables > 0,
});

/** One row per area, worst first: pages opened, pages with each problem (at any width), and a state word. */
export function summarize(results) {
  const areas = new Map();
  for (const r of results) {
    if (r.status !== 'measured') continue;
    const a = areas.get(r.area) ?? {
      area: r.area,
      pages: 0,
      overflow: 0,
      small: 0,
      table: 0,
      clean: 0,
      smallTargets: 0,
    };
    a.pages++;
    const p = Object.values(r.widths).map(problemsOf);
    const any = (k) => p.some((x) => x[k]);
    if (any('overflow')) a.overflow++;
    if (any('small')) a.small++;
    if (any('table')) a.table++;
    if (!any('overflow') && !any('small') && !any('table')) a.clean++;
    a.smallTargets += Math.max(...Object.values(r.widths).map((m) => m.smallCount));
    areas.set(r.area, a);
  }
  return [...areas.values()]
    .map((a) => ({
      ...a,
      state: a.overflow || a.table ? 'يحتاج إصلاح' : a.small ? 'أهداف لمس صغيرة' : 'سليم',
    }))
    .sort(
      (x, y) =>
        y.overflow + y.table - (x.overflow + x.table) || y.small - x.small || x.area.localeCompare(y.area),
    );
}

const cell = (s) => String(s).replace(/\|/g, '\\|');

/** The report as Markdown (Arabic headings, the addresses as code). */
export function toMarkdown({ results, accounts, widths, startedAt, finishedAt, baseUrl }) {
  const measured = results.filter((r) => r.status === 'measured');
  const rows = summarize(results);
  const lines = [];
  lines.push(`# فحص الجوال — ${startedAt.slice(0, 10)}`, '');
  lines.push(
    `- الخادم: \`${baseUrl}\` · العروض: ${widths.join(' و')} بكسل · الصفحات المقاسة: ${measured.length} (${new Set(measured.map((r) => r.pattern)).size} صفحة مختلفة، والرئيسية مرة لكل حساب) · ` +
      `الحسابات: ${accounts.filter((a) => a.signedIn).length} من ${accounts.length} · المدة: ${Math.round((Date.parse(finishedAt) - Date.parse(startedAt)) / 60000)} دقيقة`,
    `- الصفحة «تمدد أفقي» تتمرر الشاشة فيها جانبياً؛ «أهداف صغيرة» زر أو رابط أو حقل في محتوى الصفحة أصغر من 44 بكسل عرضاً أو ارتفاعاً (عناصر الإطار المشترك في قسم خاص)؛ «جداول عريضة» جدول أعرض من الشاشة (داخل صندوق يتمرر أو يمدد الصفحة).`,
    '',
  );
  lines.push(
    '## حسب القسم',
    '',
    '| القسم | الصفحات | تمدد أفقي | أهداف صغيرة | جداول عريضة | سليمة | الحالة |',
    '|---|---|---|---|---|---|---|',
  );
  for (const a of rows)
    lines.push(
      `| ${cell(areaName(a.area))} | ${a.pages} | ${a.overflow} | ${a.small} | ${a.table} | ${a.clean} | ${a.state} |`,
    );
  const total = rows.reduce(
    (t, a) => ({
      pages: t.pages + a.pages,
      overflow: t.overflow + a.overflow,
      small: t.small + a.small,
      table: t.table + a.table,
      clean: t.clean + a.clean,
    }),
    { pages: 0, overflow: 0, small: 0, table: 0, clean: 0 },
  );
  lines.push(
    `| **المجموع** | ${total.pages} | ${total.overflow} | ${total.small} | ${total.table} | ${total.clean} | |`,
    '',
  );

  lines.push('## الصفحات اللي فيها مشكلة', '');
  for (const a of rows) {
    const pages = measured.filter(
      (r) =>
        r.area === a.area && Object.values(r.widths).some((m) => Object.values(problemsOf(m)).some(Boolean)),
    );
    if (!pages.length) continue;
    lines.push(
      `### ${areaName(a.area)}`,
      '',
      '| الصفحة | الحساب | العرض | تمدد | أهداف صغيرة | جداول | أمثلة |',
      '|---|---|---|---|---|---|---|',
    );
    for (const r of pages)
      for (const [w, m] of Object.entries(r.widths)) {
        const p = problemsOf(m);
        if (!p.overflow && !p.small && !p.table) continue;
        const examples = [...m.culprits.slice(0, 2), ...m.tables.slice(0, 1), ...m.small.slice(0, 2)].join(
          '؛ ',
        );
        lines.push(
          `| \`${cell(r.path)}\` | ${cell(r.account)} | ${w} | ${p.overflow ? `${m.overflowPx}px` : '—'} | ${m.smallCount || '—'} | ${m.wideTables || '—'} | ${cell(examples)} |`,
        );
      }
    lines.push('');
  }

  const skipped = results.filter((r) => r.status !== 'measured');
  if (skipped.length) {
    lines.push('## صفحات ما انفتحت', '', '| الصفحة | السبب |', '|---|---|');
    for (const r of skipped) lines.push(`| \`${cell(r.path)}\` | ${cell(r.note ?? r.status)} |`);
    lines.push('');
  }

  // The shell (menu, top and bottom bars) repeats on every page: its small targets are listed once, with how many
  // pages showed each.
  const shell = new Map();
  for (const r of measured) {
    const seen = new Set(Object.values(r.widths).flatMap((m) => m.shellSmall ?? []));
    for (const d of seen) shell.set(d, (shell.get(d) ?? 0) + 1);
  }
  if (shell.size) {
    lines.push('## الإطار المشترك (القائمة والشريط العلوي والسفلي)', '', '| العنصر | الصفحات |', '|---|---|');
    for (const [d, n] of [...shell.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30))
      lines.push(`| ${cell(d)} | ${n} |`);
    lines.push('');
  }

  lines.push('## الحسابات', '', '| الحساب | الأدوار | دخل؟ | صفحات قاسها |', '|---|---|---|---|');
  for (const a of accounts)
    lines.push(
      `| ${cell(a.email)} | ${cell(a.signature)} | ${a.signedIn ? 'نعم' : `لا (${cell(a.note ?? '')})`} | ${a.measured ?? 0} |`,
    );
  lines.push('');
  return lines.join('\n');
}
