/**
 * Arabic names on the audit log screen (QA ERP-017). The log keeps the codes it stores (golden rule 4); only the screen
 * names them. The maps come from the locale (`admin.audit.modules`, `.resourceNames`, `.fieldNames`).
 */
export type LabelMap = Record<string, string>;

/**
 * A resource code such as `hr.discipline` or `sales.report.monthly`, named by its longest known prefix, after the
 * department it belongs to: «الموارد البشرية — الإنذارات والجزاءات». A one-part code (`tasks`) is its own name. A code
 * whose department is unknown stays as it is, so nothing is ever hidden.
 */
export function auditResourceLabel(resource: string, names: LabelMap, modules: LabelMap): string {
  const parts = resource.split('.');
  const module = modules[parts[0]];
  for (let n = parts.length; n > 0; n--) {
    const name = names[parts.slice(0, n).join('.')];
    if (!name) continue;
    return n === 1 || !module || name === module ? name : `${module} — ${name}`;
  }
  return module ?? resource;
}

/**
 * What names the record of an entry on the screen (QA ADM-1, owner 2026-12-24): its document number when the API found
 * one (`documentNumber`), else a short form of the internal id — the last six characters of a database id, or the id
 * itself when it is a key (a setting's key, a period) — so a long id never fills the column. Null when there is none.
 */
export function auditRecordRef(row: {
  documentNumber?: string | null;
  resourceId?: string | null;
}): { kind: 'number' | 'id'; text: string } | null {
  if (row.documentNumber) return { kind: 'number', text: row.documentNumber };
  const id = row.resourceId ?? '';
  if (!id) return null;
  if (/^[0-9a-f]{24}$/i.test(id)) return { kind: 'id', text: `…${id.slice(-6)}` };
  return { kind: 'id', text: id.length > 40 ? `${id.slice(0, 39)}…` : id };
}

/** The departments for the filter: one option per Arabic name, carrying every code prefix that has that name. */
export function auditModuleOptions(modules: LabelMap): { value: string; label: string }[] {
  const byLabel = new Map<string, string[]>();
  for (const [code, label] of Object.entries(modules))
    byLabel.set(label, [...(byLabel.get(label) ?? []), code]);
  return [...byLabel.entries()]
    .map(([label, codes]) => ({ value: codes.sort().join(','), label }))
    .sort((a, b) => a.label.localeCompare(b.label, 'ar'));
}
