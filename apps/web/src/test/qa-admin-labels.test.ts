import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ar from '../locales/ar/common.json';
import { auditRecordRef, auditResourceLabel } from '@/lib/auditLabels';
import { outboxEventLabel } from '@/lib/outboxLabels';
import { TechCode } from '@/shared/ui';

/**
 * The owner's decisions of 2026-12-24 on the system admin's screens (QA ADM-1, ADM-2): Arabic names first, the stored code
 * beside them in small text, the document by its number. That every code the API uses has a name is checked from the
 * code itself in apps/api/src/qa-admin-labels.test.ts; this file checks how the screens pick and show them.
 */
const webSrc = fileURLToPath(new URL('..', import.meta.url));
const read = (p: string) => readFileSync(join(webSrc, p), 'utf8');
const { audit, outbox, roles } = ar.admin as unknown as {
  audit: { resourceNames: Record<string, string>; modules: Record<string, string>; document: string };
  outbox: { events: Record<string, string>; families: Record<string, string> };
  roles: { actions: Record<string, string> };
};

describe('QA ADM-1 — the audit log names the document of each entry', () => {
  it('the document number when the API found one, else a short internal id; never a full database id', () => {
    expect(
      auditRecordRef({ documentNumber: 'CSR-2026-00001', resourceId: '65f0c0ffee0000000000abcd' }),
    ).toEqual({
      kind: 'number',
      text: 'CSR-2026-00001',
    });
    expect(auditRecordRef({ documentNumber: null, resourceId: '65f0c0ffee0000000000abcd' })).toEqual({
      kind: 'id',
      text: '…00abcd',
    });
    expect(auditRecordRef({ resourceId: 'sales.facilitySizes' })).toEqual({
      kind: 'id',
      text: 'sales.facilitySizes',
    });
    expect(auditRecordRef({ resourceId: 'x'.repeat(60) })?.text).toHaveLength(40);
    expect(auditRecordRef({})).toBeNull();
    expect(audit.document).toBe('رقم المستند');
  });

  it('the screen shows the codes beside their names and no longer hides the record id in a tooltip', () => {
    const page = read('pages/admin/AuditPage.tsx');
    expect(page).toContain('<TechCode>{r.action}</TechCode>');
    expect(page).toContain('<TechCode>{r.resource}</TechCode>');
    expect(page).not.toMatch(/title=\{\[r\.resource, r\.resourceId\]/);
    // On a phone card the document's number shows without opening the details; the short id keeps the full one as a title.
    expect(page).toContain('primary={[0, 1, 2, 3, 4]}');
    expect(page).toContain('<TechCode title={row.resourceId}>{ref.text}</TechCode>');
    expect(page).toContain("t('admin.audit.noDocument')");
    expect(page).not.toMatch(/>—</);
  });
});

describe('QA ADM-2 — the admin screens name every code in Arabic, the code beside it', () => {
  it('a technical code is small, left to right, wraps anywhere, and is marked for the QA sweep', () => {
    const html = renderToStaticMarkup(createElement(TechCode, null, 'business_development'));
    expect(html).toMatch(/^<code dir="ltr" data-tech-code=""/);
    expect(html).toContain('break-all');
    // Readable contrast for small text (slate-500, not slate-400).
    expect(html).toContain('text-slate-500');
    expect(html).not.toContain('text-slate-400');
    expect(
      renderToStaticMarkup(
        createElement(TechCode, { title: '65f0c0ffee0000000000abcd', children: '…00abcd' }),
      ),
    ).toContain('title="65f0c0ffee0000000000abcd"');
    expect(html).toContain('business_development');
  });

  it('an event is named by itself, else by its family, else by its department, else shown as stored', () => {
    const name = (type: string) => outboxEventLabel(type, outbox.events, outbox.families, audit.modules);
    expect(name('cs.transfer.created')).toBe('تحويل طلب من خدمة العملاء');
    // A type built at run time from a workflow's code reads as its family.
    expect(name('cs.transfer.some_new_step')).toBe('تحويلات خدمة العملاء');
    expect(name('ticket.in_progress')).toBe('تذاكر الموظفين');
    expect(name('sustainability.unknown.step')).toBe('التنمية المستدامة');
    expect(name('nobody.knows.this')).toBe('nobody.knows.this');
  });

  it('the kind of record an event is about is named in Arabic, its code and id beside it', () => {
    const records = (ar.admin as unknown as { outbox: { records: Record<string, string> } }).outbox.records;
    expect(records.sales_request).toBe('طلب خدمة مبيعات');
    expect(records.hr_requisition).toBe('طلب احتياج وظيفي');
    const page = read('pages/admin/OutboxPage.tsx');
    expect(page).toContain('{labels.records[r.aggregateType] ?? r.aggregateType}');
    expect(page).toMatch(/<TechCode>\s*\{r\.aggregateType\} \{r\.aggregateId\}\s*<\/TechCode>/);
  });

  it('a permission resource reads as the audit log names it; every action has a name', () => {
    expect(auditResourceLabel('bd.records', audit.resourceNames, audit.modules)).toMatch(/^تطوير الأعمال — /);
    expect(auditResourceLabel('finance.ledgerExport', audit.resourceNames, audit.modules)).toBe(
      'المالية — ملف الفترة للبرنامج المحاسبي',
    );
    for (const a of ['view', 'create', 'edit', 'approve', 'delete', 'export'])
      expect(roles.actions[a], a).toBeTruthy();
  });

  it('roles, outbox, settings, departments and positions show their codes through TechCode', () => {
    for (const [file, code] of [
      ['pages/admin/RolesPage.tsx', '<TechCode>{g.resource}</TechCode>'],
      ['pages/admin/RolesPage.tsx', '<TechCode>{r.code}</TechCode>'],
      ['pages/admin/OutboxPage.tsx', '<TechCode>{r.type}</TechCode>'],
      ['pages/admin/SettingsPage.tsx', '<TechCode>{row.key}</TechCode>'],
      ['pages/admin/DepartmentsPage.tsx', '<TechCode>{d.code}</TechCode>'],
      ['pages/admin/PositionsPage.tsx', '<TechCode>{p.code}</TechCode>'],
    ])
      expect(read(file), file).toContain(code);
  });
});
