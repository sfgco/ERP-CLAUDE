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

/** The departments for the filter: one option per Arabic name, carrying every code prefix that has that name. */
export function auditModuleOptions(modules: LabelMap): { value: string; label: string }[] {
  const byLabel = new Map<string, string[]>();
  for (const [code, label] of Object.entries(modules))
    byLabel.set(label, [...(byLabel.get(label) ?? []), code]);
  return [...byLabel.entries()]
    .map(([label, codes]) => ({ value: codes.sort().join(','), label }))
    .sort((a, b) => a.label.localeCompare(b.label, 'ar'));
}
