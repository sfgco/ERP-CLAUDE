/**
 * The QA sweep's report (scripts/qa-sweep.mjs): findings grouped so one cause is one row — the same kind, page (or API
 * route) and detail seen by several accounts or at both widths is one finding with the accounts listed. Pure; tested in
 * apps/web/src/test/qaSweep.test.ts.
 */
import { KINDS, SEVERITY, SEVERITY_ORDER } from './classify.mjs';
import { areaName } from '../mobile-check/routes.mjs';

/**
 * One finding: { kind, area, where (page pattern or `METHOD /api/v1/…`), detail, account, width?, example? }. A text
 * finding carries `token` (the key, the word, the value) and `context` instead of `detail`: the tokens of one kind on
 * one page are one row («fin.inv.notes، fin.inv.total — «…»»), since they share a cause more often than not.
 */
export function group(findings) {
  const groups = new Map();
  for (const f of findings) {
    const key = f.token !== undefined ? `${f.kind}|${f.where}` : `${f.kind}|${f.where}|${f.detail}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        kind: f.kind,
        severity: KINDS[f.kind]?.severity ?? 'low',
        area: f.area ?? '',
        where: f.where,
        detail: f.detail,
        context: f.context,
        tokens: new Set(),
        example: f.example ?? f.where,
        accounts: new Set(),
        widths: new Set(),
        count: 0,
      };
      groups.set(key, g);
    }
    g.count++;
    if (f.token !== undefined) g.tokens.add(f.token);
    if (f.account) g.accounts.add(f.account);
    if (f.width) g.widths.add(f.width);
  }
  const detailOf = (g) => {
    if (!g.tokens.size) return g.detail;
    const t = [...g.tokens];
    return `${t.slice(0, 8).join('، ')}${t.length > 8 ? ` و${t.length - 8} غيرها` : ''}${g.context ? ` — «${g.context}»` : ''}`;
  };
  return [...groups.values()]
    .map(({ tokens, context: _context, ...g }) => ({
      ...g,
      detail: detailOf({ ...g, tokens, context: _context }),
      tokens: [...tokens],
      accounts: [...g.accounts].sort(),
      widths: [...g.widths].sort((a, b) => a - b),
    }))
    .sort(
      (a, b) =>
        SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) ||
        a.area.localeCompare(b.area) ||
        a.kind.localeCompare(b.kind) ||
        a.where.localeCompare(b.where),
    );
}

/** Counts by severity, and by area and severity. */
export function counts(groups) {
  const bySeverity = Object.fromEntries(SEVERITY_ORDER.map((s) => [s, 0]));
  const byArea = new Map();
  const byKind = new Map();
  for (const g of groups) {
    bySeverity[g.severity]++;
    if (!byArea.has(g.area)) byArea.set(g.area, Object.fromEntries(SEVERITY_ORDER.map((s) => [s, 0])));
    byArea.get(g.area)[g.severity]++;
    byKind.set(g.kind, (byKind.get(g.kind) ?? 0) + 1);
  }
  return { total: groups.length, bySeverity, byArea, byKind };
}

const cell = (s) =>
  String(s ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\n/g, ' ')
    .slice(0, 300);

export function toMarkdown({ startedAt, finishedAt, baseUrl, accounts, stats, groups }) {
  const c = counts(groups);
  const lines = [];
  lines.push('# جولة الفحص الشاملة — نتيجة الأداة (`pnpm check:qa`)', '');
  lines.push(
    `- الخادم: \`${baseUrl}\` · من ${startedAt} إلى ${finishedAt} · الحسابات: ${accounts.filter((a) => a.signedIn).length} من ${accounts.length}`,
  );
  lines.push(
    `- الصفحات المفتوحة: ${stats.pages} (بعرض 1280 ثم 375) · طلبات القراءة: ${stats.gets} · الإجراءات المجرّبة من حسابات ممنوعة: ${stats.mutations}${stats.mutationsByGrant !== undefined ? ` (منها ${stats.mutationsByGrant} بلا صلاحية الإجراء)` : ''}${stats.probes !== undefined ? ` · أزرار ضُغطت: ${stats.probes}` : ''}`,
  );
  const limited = accounts.filter((a) => a.limit);
  if (limited.length)
    lines.push(
      `- **حسابات ما اكتملت جولتها: ${limited.length}** (حد الصفحات أو الوقت — جدول الحسابات): ${limited.map((a) => a.email).join('، ')}`,
    );
  lines.push(
    `- **المشاكل (بعد الدمج): ${c.total}** — ${SEVERITY_ORDER.map((s) => `${SEVERITY[s]} ${c.bySeverity[s]}`).join(' · ')}`,
    '',
  );
  lines.push('## حسب القسم', '', `| القسم | ${SEVERITY_ORDER.map((s) => SEVERITY[s]).join(' | ')} |`);
  lines.push(`|---|${SEVERITY_ORDER.map(() => '---').join('|')}|`);
  for (const [area, n] of [...c.byArea.entries()].sort((a, b) => a[0].localeCompare(b[0])))
    lines.push(`| ${areaName(area)} | ${SEVERITY_ORDER.map((s) => n[s]).join(' | ')} |`);
  lines.push('', '## حسب النوع', '', '| النوع | الخطورة | العدد |', '|---|---|---|');
  for (const [kind, n] of [...c.byKind.entries()].sort((a, b) => b[1] - a[1]))
    lines.push(`| ${KINDS[kind]?.ar ?? kind} | ${SEVERITY[KINDS[kind]?.severity ?? 'low']} | ${n} |`);
  lines.push('', '## المشاكل', '');
  lines.push('| الخطورة | القسم | النوع | الصفحة أو المسار | التفاصيل | الحسابات | العرض | مثال |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const g of groups)
    lines.push(
      `| ${SEVERITY[g.severity]} | ${cell(areaName(g.area))} | ${cell(KINDS[g.kind]?.ar ?? g.kind)} | \`${cell(g.where)}\` | ${cell(g.detail)} | ${cell(g.accounts.length > 3 ? `${g.accounts.slice(0, 3).join('، ')} و${g.accounts.length - 3} غيرهم` : g.accounts.join('، '))} | ${g.widths.join('/') || '—'} | \`${cell(g.example)}\` |`,
    );
  lines.push(
    '',
    '## الحسابات',
    '',
    '| الحساب | الأدوار | دخل؟ | صفحات | الحد | ملاحظة |',
    '|---|---|---|---|---|---|',
  );
  for (const a of accounts)
    lines.push(
      `| ${a.email} | ${cell(a.signature)} | ${a.signedIn ? 'نعم' : 'لا'} | ${a.pages ?? 0} | ${cell(a.limit ?? '—')} | ${cell(a.note ?? '')} |`,
    );
  return lines.join('\n') + '\n';
}
