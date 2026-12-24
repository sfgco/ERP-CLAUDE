import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACTIONS,
  CORE_RESOURCES,
  DEPARTMENT_CODES,
  DEPARTMENT_NAMES_AR,
  SCOPES,
  SETTING_DEFINITIONS,
} from '@eayni/shared';
import { auth, loginAs, makeUser, testApp } from './test/helpers';
import { csApi, csSetup, conversation } from './test/csFixtures';
import { publishedValues } from './test/eventTypes';
import { baselineDefinitions } from './bootstrap';
import { collectRoutes } from './core/openapi/service';
import { setSetting } from './core/settings/service';
import { SYSTEM_ACTOR } from './core/http/context';
import { recordAudit, documentNumberOf } from './core/audit/service';
import { AuditLog } from './core/audit/model';

/**
 * The owner's decisions of 2026-12-24 on the QA sweep (docs/QA_SWEEP_2026-12.md; DECISIONS §50):
 *  - ADM-1: «سجل التدقيق» names each entry's resource and action in Arabic and its document by number — the API adds
 *    `documentNumber`;
 *  - ADM-2: the system admin's screens name every code in Arabic — the names live in the web locale, and this file fails
 *    when a setting, a permission resource, an action, a scope, a role, a department or an event type the code uses has
 *    none (the lists are read from the code, never typed here);
 *  - BD-1: a setting's explanation never shows an internal code.
 */
const apiSrc = fileURLToPath(new URL('.', import.meta.url));
const locale = JSON.parse(
  readFileSync(new URL('../../web/src/locales/ar/common.json', import.meta.url), 'utf8'),
) as {
  admin: {
    settings: { groups: Record<string, string> };
    audit: { resourceNames: Record<string, string>; modules: Record<string, string> };
    roles: { actions: Record<string, string>; scopes: Record<string, string> };
    outbox: {
      events: Record<string, string>;
      families: Record<string, string>;
      records: Record<string, string>;
    };
  };
};
const ARABIC = /[\u0600-\u06FF]/;
/** An internal value in a text — `snake_case` or `lowerCamel`, the QA sweep's own rule (scripts/qa-sweep/classify.mjs). */
const INTERNAL_VALUE = /\b(?:[a-z]+(?:_[a-z0-9]+)+|[a-z]+(?:[A-Z][a-z0-9]+)+)\b/;

let read: ReturnType<typeof publishedValues> | undefined;
/** What the API publishes, read once for the file (one TypeScript parse per publishing file). */
const published = () => (read ??= publishedValues(apiSrc));

async function as(email: string, roles: Parameters<typeof makeUser>[1]) {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  await makeUser(email, roles);
  return loginAs(email);
}
const auditOf = (token: string, query: string) =>
  request(testApp()).get(`/api/v1/audit?limit=200&action=${query}`).set(auth(token));

describe('QA ADM-1 — the audit log names each entry’s document by its number', () => {
  it('a number is the entry’s own `number`, employee number or reference-shaped `code`; a technical code is not one', () => {
    expect(documentNumberOf({ after: { number: 'CSR-2026-00001', state: 'new' } })).toBe('CSR-2026-00001');
    expect(documentNumberOf({ after: { employeeNumber: 'E-1024', fullNameAr: 'موظف' } })).toBe('E-1024');
    expect(documentNumberOf({ before: { number: 'PRQ-2026-00002' }, after: { state: 'sent' } })).toBe(
      'PRQ-2026-00002',
    );
    expect(documentNumberOf({ after: { code: 'CTR-SRV-2026-00003' } })).toBe('CTR-SRV-2026-00003');
    // A department, a position or a role code is a code, not a document's number.
    for (const code of ['business_development', 'pos_1_1', 'bd_manager', 'new_service'])
      expect(documentNumberOf({ after: { code } }), code).toBeNull();
    expect(documentNumberOf({ after: { state: 'closed' } })).toBeNull();
    expect(documentNumberOf({ after: ['x'] })).toBeNull();
    expect(documentNumberOf({})).toBeNull();
    // Blank or longer than 60 characters is no number; the next field is read.
    expect(documentNumberOf({ after: { number: '   ' }, before: { number: ' PRQ-2026-00004 ' } })).toBe(
      'PRQ-2026-00004',
    );
    expect(documentNumberOf({ after: { number: 'N'.repeat(61), employeeNumber: 'E-7' } })).toBe('E-7');
  });

  it('GET /audit: the record’s earliest number follows the same rules — a blank or over-long value and a view never hide a valid one', async () => {
    const resource = 'qa.adm1';
    const resourceId = '65f0c0ffee0000000000beef';
    const at = (s: number) => new Date(Date.UTC(2026, 11, 24, 8, 0, s));
    await AuditLog.create([
      // A view comes first and carries another number: views are not read for the record's number.
      { at: at(1), action: 'view', resource, resourceId, after: { number: 'VIEW-2026-00001' } },
      { at: at(2), action: 'create', resource, resourceId, after: { number: '   ' } },
      // An over-long value on one field, the valid number on the next.
      {
        at: at(3),
        action: 'update',
        resource,
        resourceId,
        after: { number: 'N'.repeat(61) },
        before: { number: 'PRQ-2026-00009' },
      },
      { at: at(4), action: 'update', resource, resourceId, after: { state: 'sent' } },
    ]);
    const admin = await as('adm1-rules@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }]);
    const res = await request(testApp()).get(`/api/v1/audit?resource=${resource}&limit=200`).set(auth(admin));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const byAt = Object.fromEntries(
      (res.body.items as { at: string; action: string; documentNumber: string | null }[]).map((r) => [
        new Date(r.at).getUTCSeconds(),
        r.documentNumber,
      ]),
    );
    expect(byAt).toEqual({
      1: 'VIEW-2026-00001',
      2: 'PRQ-2026-00009',
      3: 'PRQ-2026-00009',
      4: 'PRQ-2026-00009',
    });
  });

  it('GET /audit: an update reads the number of its record’s creation; an entry with none stays null; HR reads the log, an employee does not', async () => {
    const fx = await csSetup();
    const made = await csApi(fx.t.arwa).post('/cs/conversations', conversation());
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const id = made.body._id as string;
    expect(made.body.number).toMatch(/^CNV-\d{4}-\d{5}$/);
    // The edit's own entry carries only the changed fields (no number).
    expect(
      (await csApi(fx.t.arwa).patch(`/cs/conversations/${id}`, { subject: 'استفسار معدّل' })).status,
    ).toBe(200);
    // A record whose entries never carried a number, and a key that is not a database id.
    await recordAudit(SYSTEM_ACTOR, {
      action: 'update',
      resource: 'org.departments',
      resourceId: '65f0c0ffee0000000000abcd',
      after: { code: 'business_development' },
    });
    await recordAudit(SYSTEM_ACTOR, {
      action: 'update',
      resource: 'settings',
      resourceId: 'sales.facilitySizes',
      after: { value: ['صغيرة'] },
    });

    const admin = await as('adm1-admin@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }]);
    const hr = await as('adm1-hr@eayni.local', [{ role: 'employee' }, { role: 'hr_officer' }]);
    for (const token of [admin, hr]) {
      const res = await auditOf(token, 'update');
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const rows = res.body.items as {
        resource: string;
        resourceId: string;
        documentNumber: string | null;
      }[];
      expect(rows.find((r) => r.resource === 'cs.conversations' && r.resourceId === id)?.documentNumber).toBe(
        made.body.number,
      );
      expect(rows.find((r) => r.resource === 'org.departments')?.documentNumber).toBeNull();
      expect(
        rows.find((r) => r.resource === 'settings' && r.resourceId === 'sales.facilitySizes')?.documentNumber,
      ).toBeNull();
      // Every row carries the field (null when none), so the screen never guesses.
      for (const r of rows) expect(r).toHaveProperty('documentNumber');
    }
    const created = (await auditOf(admin, 'create')).body.items as {
      resource: string;
      resourceId: string;
      documentNumber: string | null;
    }[];
    expect(
      created.find((r) => r.resource === 'cs.conversations' && r.resourceId === id)?.documentNumber,
    ).toBe(made.body.number);

    const employee = await as('adm1-employee@eayni.local', [{ role: 'employee' }]);
    expect((await auditOf(employee, 'update')).status).toBe(403);
  });
});

describe('QA ADM-2 — every code the system admin’s screens show has an Arabic name (read from the code)', () => {
  it('every setting has an Arabic label and a named group; no label or explanation shows an internal code [BD-1]', () => {
    const defs = Object.values(SETTING_DEFINITIONS) as {
      key: string;
      labelAr: string;
      descriptionAr?: string;
      group: string;
    }[];
    expect(defs.length).toBeGreaterThan(150);
    expect(defs.filter((d) => !ARABIC.test(d.labelAr)).map((d) => d.key)).toEqual([]);
    expect([...new Set(defs.map((d) => d.group))].filter((g) => !locale.admin.settings.groups[g])).toEqual(
      [],
    );
    const coded = defs.filter(
      (d) => INTERNAL_VALUE.test(d.labelAr) || INTERNAL_VALUE.test(d.descriptionAr ?? ''),
    );
    expect(coded.map((d) => `${d.key}: ${d.descriptionAr ?? d.labelAr}`)).toEqual([]);
    // BD-1: «خدمة جديدة» is named by its Arabic name only.
    expect(SETTING_DEFINITIONS['bd.improvementKinds'].descriptionAr).toContain('«خدمة جديدة»');
    expect(SETTING_DEFINITIONS['bd.improvementKinds'].descriptionAr).not.toContain('new_service');
  });

  it('every permission resource — of the seeded roles, of every route’s authorize() and of the core list — is named, after its department', () => {
    const { resourceNames, modules } = locale.admin.audit;
    const resources = new Set<string>(CORE_RESOURCES);
    for (const r of baselineDefinitions().roles) {
      for (const g of r.grants) resources.add(g.resource);
      for (const f of r.fieldRules) resources.add(f.resource);
    }
    const routes = collectRoutes(testApp());
    for (const r of routes) if (r.permission) resources.add(r.permission.resource);
    expect(resources.size).toBeGreaterThan(140);
    expect([...resources].filter((r) => !resourceNames[r]).sort()).toEqual([]);
    expect([...resources].filter((r) => !modules[r.split('.')[0]]).sort()).toEqual([]);
  });

  it('every permission action and scope is named; every route checks one of those actions', () => {
    expect(ACTIONS.filter((a) => !locale.admin.roles.actions[a])).toEqual([]);
    expect(SCOPES.filter((s) => !locale.admin.roles.scopes[s])).toEqual([]);
    const used = new Set(
      collectRoutes(testApp()).flatMap((r) => (r.permission ? [r.permission.action] : [])),
    );
    expect([...used].filter((a) => !(ACTIONS as readonly string[]).includes(a))).toEqual([]);
  });

  it('every seeded role and every official department has an Arabic name', () => {
    const roles = baselineDefinitions().roles;
    expect(roles.length).toBeGreaterThan(20);
    expect(roles.filter((r) => !ARABIC.test(r.nameAr)).map((r) => r.code)).toEqual([]);
    expect(DEPARTMENT_CODES.filter((c) => !ARABIC.test(DEPARTMENT_NAMES_AR[c] ?? ''))).toEqual([]);
  });

  it('every event type the API publishes has its own name; a type built at run time is named by its family', () => {
    const { events, families } = locale.admin.outbox;
    const { modules } = locale.admin.audit;
    const found = published().types;
    // Every `publish()` call's type was followed to its strings; a new call the reader cannot follow fails here.
    expect(found.unresolved).toEqual([]);
    expect(found.literals.length).toBeGreaterThan(100);
    expect(found.literals.filter((t) => !events[t])).toEqual([]);
    // `cs.transfer.${event}` → «تحويلات خدمة العملاء»; `sustainability.${kind}.…` → the department.
    const unnamed = found.templateHeads.filter((head) => {
      const parts = head.replace(/\.$/, '').split('.');
      return parts.length >= 2
        ? !families[parts.slice(0, 2).join('.')]
        : !families[parts[0]] && !modules[parts[0]];
    });
    expect(found.templateHeads.length).toBeGreaterThan(5);
    expect(unnamed).toEqual([]);
    expect(Object.values(events).filter((v) => !ARABIC.test(v))).toEqual([]);
  });
  it('every kind of record an event is about (`aggregateType`) has an Arabic name; one built at run time has its expansions named', () => {
    const { records } = locale.admin.outbox;
    const found = published().aggregateTypes;
    expect(found.unresolved).toEqual([]);
    expect(found.literals.length).toBeGreaterThan(30);
    expect(found.literals.filter((t) => !records[t])).toEqual([]);
    // `marketing_${kind}` → «طلب مصروف تسويقي», «تذكرة مشتريات تسويقية».
    expect(found.templateHeads).toEqual(['marketing_']);
    for (const head of found.templateHeads)
      expect(Object.keys(records).filter((r) => r.startsWith(head)).length, head).toBeGreaterThan(0);
    expect(records.marketing_expense).toBeTruthy();
    expect(Object.values(records).filter((v) => !ARABIC.test(v))).toEqual([]);
  });

  it('the reader fails on what it cannot vouch for: a mistyped value in a map, an exported helper called from another file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'qa-adm2-'));
    try {
      mkdirSync(join(dir, 'mod'));
      const file = (name: string, text: string) => writeFileSync(join(dir, name), text);
      file(
        'mod/a.ts',
        [
          "import { publish } from '../core/outbox/service';",
          "import { RECORD } from './records';",
          "const EVENT = { done: 'mod.thing.done', oops: 'Mod Thing Oops' };",
          "export async function step(k: 'done' | 'oops') { await publish({ type: EVENT[k], aggregateType: RECORD, payload: {} }); }",
          'export async function emit(type: string) { await publish({ type, payload: {} }); }',
        ].join('\n'),
      );
      file('mod/records.ts', "export const RECORD = 'mod_thing' as const;\n");
      file('mod/b.ts', "import { emit } from './a';\nexport const go = () => emit('mod.thing.other');\n");
      const r = publishedValues(dir);
      expect(r.types.literals).toEqual(['mod.thing.done']);
      // A constant imported from another file is followed.
      expect(r.aggregateTypes.literals).toEqual(['mod_thing']);
      expect(r.types.unresolved).toEqual([
        expect.stringMatching(/^mod\/a\.ts:3 'Mod Thing Oops' is not a type among the map's values$/),
        expect.stringMatching(/^mod\/a\.ts:5 emit\(\) carries the type and is called from mod\/b\.ts$/),
        expect.stringMatching(/^mod\/a\.ts:5 type$/),
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
