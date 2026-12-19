import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * OR2, web side [DECISIONS §44 Q6–Q8]: the request page of Operations shows the source record's threads (a Sales
 * request, an initiative, a free destruction request — not a Customer Service transfer, which keeps its question and
 * answer), the visit page its own, and a new thread is addressed to the referring department unless another is chosen.
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');

describe('OR2 — the discussions panel on Operations’ pages', () => {
  it('the request page ties the panel to the source record, not to a transfer', () => {
    const job = read('../pages/ops/JobPage.tsx');
    expect(job).toContain("sales_request: 'sales_request'");
    expect(job).toContain("sus_initiative: 'sustainability_initiative'");
    expect(job).toContain("sus_destruction: 'sustainability_destruction'");
    expect(job).not.toMatch(/cs_transfer:\s*'/);
    expect(job).toContain('recordId={j.sourceId} defaultDepartmentCode={j.departmentCode}');
  });
  it('the visit page has its own threads, addressed to the referring department by default', () => {
    expect(read('../pages/ops/VisitsPages.tsx')).toContain('<DiscussionPanel recordType="ops_visit" recordId={v._id} defaultDepartmentCode={OPS_SOURCE_DEPARTMENT[');
  });
  it('the dialog preselects the department by its code until another is chosen', () => {
    const page = read('../pages/discussions/DiscussionsPage.tsx');
    expect(page).toContain('defaultDepartmentCode');
    expect(page).toContain('chosen.targetDepartmentId || preset');
  });
});
