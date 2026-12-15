import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { WORKFLOW_ACTOR_AR, WORKFLOW_FIELD_AR } from '@eayni/shared';
import { auth, loginAs, makeUser, testApp } from '../test/helpers';
import { baselineDefinitions } from '../bootstrap';
import { setSetting } from './settings/service';
import { SYSTEM_ACTOR } from './http/context';
import { plainIp } from './http/origin';
import { SalesRequest } from '../modules/sales/requests.model';

/** The QA findings of 2026-12-14 that the API answers for; the web side is in apps/web/src/test/qa-2026-12-14.test.ts. */
const app = () => testApp();

async function as(email: string, roles: Parameters<typeof makeUser>[1]) {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  await makeUser(email, roles);
  return loginAs(email);
}

describe('QA 2026-12-14 — workflow definitions read in Arabic [ERP-026]', () => {
  it('every actor token and required field of every default workflow has an Arabic label', () => {
    const defs = baselineDefinitions();
    const roles = new Set(defs.roles.map((r) => r.code));
    const missing: string[] = [];
    for (const w of defs.workflows) {
      for (const t of w.transitions) {
        for (const a of t.allow)
          if (!roles.has(a) && !WORKFLOW_ACTOR_AR[a]) missing.push(`${w.type}.${t.code} allow ${a}`);
        for (const f of t.requiredFields ?? [])
          if (!WORKFLOW_FIELD_AR[f]) missing.push(`${w.type}.${t.code} field ${f}`);
      }
      for (const a of w.reopen?.allow ?? [])
        if (!roles.has(a) && !WORKFLOW_ACTOR_AR[a]) missing.push(`${w.type} reopen ${a}`);
    }
    expect(missing).toEqual([]);
  });

  it('GET /workflows labels who may act and what is required, with role names from the roles collection', async () => {
    const token = await as('wf-admin@eayni.local', [{ role: 'system_admin' }]);
    const res = await request(app()).get('/api/v1/workflows').set(auth(token));
    expect(res.status).toBe(200);
    const arabic = /[؀-ۿ]/;
    for (const w of res.body.items) {
      for (const t of w.transitions) {
        expect(t.allowAr.length).toBeGreaterThan(0);
        for (const a of t.allowAr) expect(a, `${w.type}.${t.code}`).toMatch(arabic);
        expect(t.requiredFieldsAr).toHaveLength(t.requiredFields.length);
        for (const f of t.requiredFieldsAr) expect(f, `${w.type}.${t.code}`).toMatch(arabic);
      }
    }
    const ticket = res.body.items.find((w: { type: string }) => w.type === 'ticket');
    const one = await request(app()).get('/api/v1/workflows/ticket').set(auth(token));
    expect(one.body.transitions).toEqual(ticket.transitions);
  });
});

describe('QA 2026-12-14 — sessions keep the plain client address [ERP-027]', () => {
  it('an IPv4 client over a dual-stack socket is stored as plain IPv4; IPv6 stays as it is', async () => {
    expect(plainIp('::ffff:127.0.0.1')).toBe('127.0.0.1');
    expect(plainIp('::FFFF:203.0.113.7')).toBe('203.0.113.7');
    expect(plainIp('2001:db8::1')).toBe('2001:db8::1');
    expect(plainIp('::1')).toBe('::1');
    expect(plainIp(undefined)).toBeUndefined();

    const token = await as('ip-check@eayni.local', [{ role: 'employee' }]);
    const res = await request(app()).get('/api/v1/auth/sessions').set(auth(token));
    expect(res.status).toBe(200);
    for (const s of res.body.items) expect(s.ip ?? '').not.toMatch(/^::ffff:/i);
  });
});

describe('QA 2026-12-14 — a sales request state is one the workflow labels [ERP-012]', () => {
  it('the model refuses a state with no Arabic label, such as the old `closed`', async () => {
    const doc = new SalesRequest({ state: 'closed' });
    const err = doc.validateSync(['state']);
    expect(err?.errors.state?.kind).toBe('enum');
    expect(new SalesRequest({ state: 'closed_success' }).validateSync(['state'])).toBeUndefined();
  });
});
