import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, loginAs, makeUser, testApp } from '../../test/helpers';
import { AuditLog } from '../audit/model';
import { currentTotp } from '../auth/totp';

const app = () => testApp();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Every answer carries one request id a phone app can quote (docs/MOBILE_PLAN.md «جاهزية الـAPI»; DECISIONS §46). */
describe('X-Request-Id on every answer [CLAUDE.md golden rule 9]', () => {
  it('a request without one gets a new UUID, on success and on refusal alike', async () => {
    const health = await request(app()).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.headers['x-request-id']).toMatch(UUID);

    const unknown = await request(app()).get('/api/v1/no-such-path');
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('not_found');
    expect(unknown.headers['x-request-id']).toMatch(UUID);

    const anonymous = await request(app()).get('/api/v1/auth/me');
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers['x-request-id']).toMatch(UUID);

    const second = await request(app()).get('/api/health');
    expect(second.headers['x-request-id']).not.toBe(health.headers['x-request-id']);
  });

  it("the caller's own safe id is sent back as it is", async () => {
    const res = await request(app()).get('/api/health').set('X-Request-Id', 'ios-1.0:7f3a.b2_c-9');
    expect(res.headers['x-request-id']).toBe('ios-1.0:7f3a.b2_c-9');
  });

  it('an unsafe id is replaced, never echoed', async () => {
    for (const bad of [
      'short',
      'has space-in-it',
      'x'.repeat(129),
      'semi;colon-id',
      'caf\u00e9-12345',
      'a\tb-1234567',
    ]) {
      const res = await request(app()).get('/api/health').set('X-Request-Id', bad);
      expect(res.headers['x-request-id']).toMatch(UUID);
    }
  });

  it('the audit entry of a write carries the id the answer carried', async () => {
    await makeUser('reqid1@eayni.local');
    const token = await loginAs('reqid1@eayni.local');
    const start = await request(app()).post('/api/v1/auth/mfa/enroll/start').set(auth(token));
    expect(start.status).toBe(200);
    const id = 'android-2.3:req-0001';
    const confirm = await request(app())
      .post('/api/v1/auth/mfa/enroll/confirm')
      .set(auth(token))
      .set('X-Request-Id', id)
      .send({ code: currentTotp(start.body.manualKey) });
    expect(confirm.status).toBe(200);
    expect(confirm.headers['x-request-id']).toBe(id);
    const entry = await AuditLog.findOne({ resource: 'users', 'meta.mfa': 'enabled' })
      .sort({ _id: -1 })
      .lean();
    expect(entry?.requestId).toBe(id);
  });
});

/** No staff answer is kept in a browser's or a phone's HTTP cache (docs/MOBILE_PLAN.md «جاهزية الـAPI»; DECISIONS §46). */
describe('Cache-Control: no-store on every /api/v1 answer [CLAUDE.md golden rules 4, 9; EP §5.2]', () => {
  it('a signed-in read, a refusal and an unknown path are all no-store; the health check is untouched', async () => {
    await makeUser('nostore1@eayni.local');
    const token = await loginAs('nostore1@eayni.local');
    const me = await request(app()).get('/api/v1/auth/me').set(auth(token));
    expect(me.status).toBe(200);
    expect(me.headers['cache-control']).toBe('no-store');

    const notifications = await request(app()).get('/api/v1/notifications').set(auth(token));
    expect(notifications.status).toBe(200);
    expect(notifications.headers['cache-control']).toBe('no-store');

    const anonymous = await request(app()).get('/api/v1/auth/me');
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers['cache-control']).toBe('no-store');

    const unknown = await request(app()).get('/api/v1/no-such-path').set(auth(token));
    expect(unknown.status).toBe(404);
    expect(unknown.headers['cache-control']).toBe('no-store');

    const login = await request(app())
      .post('/api/v1/auth/login')
      .send({ email: 'nostore1@eayni.local', password: 'wrong-password-1' });
    expect(login.status).toBe(401);
    expect(login.headers['cache-control']).toBe('no-store');

    const health = await request(app()).get('/api/health');
    expect(health.headers['cache-control']).toBeUndefined();
  });
});

/** The JSON body parser's refusals keep the one error shape (docs/MOBILE_PLAN.md «جاهزية الـAPI»; DECISIONS §46). */
describe('a malformed or oversized body is the caller’s mistake, not a 500 [CLAUDE.md golden rule 9]', () => {
  it('malformed JSON → 400 invalid_json, with the request id and no-store', async () => {
    const res = await request(app())
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": "a@eayni.local", ');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid_json');
    expect(res.body.error.message).toMatch(/[\u0600-\u06FF]/);
    expect(res.headers['x-request-id']).toMatch(UUID);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('a body over the 2 MB limit → 413 payload_too_large', async () => {
    const res = await request(app())
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ email: 'a@eayni.local', password: 'x'.repeat(2.2 * 1024 * 1024) }));
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('payload_too_large');
    expect(res.headers['cache-control']).toBe('no-store');
  });
});
