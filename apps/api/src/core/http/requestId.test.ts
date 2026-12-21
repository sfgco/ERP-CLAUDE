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
    for (const bad of ['short', 'has space-in-it', 'x'.repeat(129), 'semi;colon-id', 'بالعربية-12345']) {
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
