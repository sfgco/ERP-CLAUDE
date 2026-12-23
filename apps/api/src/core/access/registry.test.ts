import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AuthedRequest } from '../http/context';
import {
  canOpenRecordPage,
  hasRecordPageAccess,
  registerRecordAccess,
  registerRecordPageAccess,
} from './registry';

/**
 * QA-c SAL-4, OPS-3 — the page of a record [SAL §10.3; OPS §3]: a link to a record is drawn for whom its own page lets in,
 * which may be fewer than whom its files open for (Finance opens a Sales request's files, not its page). The owning
 * module registers the page check where the two differ; a failing check answers no instead of failing the asking page.
 */
const req = {} as AuthedRequest;

describe('QA-c — the record page check', () => {
  it('the page check answers where the module registered one, the record check otherwise, nothing for an unknown type', async () => {
    registerRecordAccess('qa_c_with_files', async () => true);
    registerRecordPageAccess('qa_c_with_files', async () => false);
    registerRecordAccess('qa_c_plain', async () => true);
    expect(await canOpenRecordPage(req, 'qa_c_with_files', 'x')).toBe(false);
    expect(await canOpenRecordPage(req, 'qa_c_plain', 'x')).toBe(true);
    expect(hasRecordPageAccess('qa_c_plain')).toBe(true);
    expect(hasRecordPageAccess('qa_c_unknown')).toBe(false);
    expect(await canOpenRecordPage(req, 'qa_c_unknown', 'x')).toBe(false);
  });

  it('a check that throws answers no', async () => {
    registerRecordPageAccess('qa_c_throws', async () => {
      throw new Error('checker failed');
    });
    expect(await canOpenRecordPage(req, 'qa_c_throws', 'x')).toBe(false);
  });

  it("Sales and Operations register their pages' own checks: the request's readers, the visit's people", () => {
    const src = (p: string) => readFileSync(join(__dirname, '..', '..', p), 'utf8');
    expect(src('modules/sales/index.ts')).toContain(
      "registerRecordPageAccess('sales_request', (req, id) => canAccessRequest(req, id));",
    );
    expect(src('modules/ops/index.ts')).toContain(
      "registerRecordPageAccess('ops_visit', (req, id) => canOpenVisit(req, id));",
    );
  });
});
