import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { z } from 'zod';
import yaml from 'js-yaml';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_FILE_BYTES } from '@eayni/shared';
import { createApp } from '../../app';
import { env, resetEnvCache } from '../../config';
import { PASSWORD, auth, loginAs, makeUser, testApp, tokenFromCookies } from '../../test/helpers';
import { encrypt } from '../auth/crypto';
import { currentTotp, generateTotpSecret } from '../auth/totp';
import { Attachment } from '../files/model';
import { LocalStorageAdapter, S3StorageAdapter, localStorageAdapter } from '../files/storage';
import { collectRoutes } from '../openapi/service';
import { SESSION_COOKIE } from '../auth/session';
import { CSRF_EXEMPT_PATHS, allowedOrigins } from './csrf';
import { MAX_JSON_ARRAY_ITEMS, hasLongArray } from './bodyLimits';
import { limiterIp } from './origin';
import { MAX_DETAILS, errorHandler, notFoundHandler } from './errors';

/**
 * The security review before the launch (owner, 2026-12-23 «سو المفيد»; DECISIONS §48): sensitive paths, error
 * answers, uploads, rate limits, the session on every route, CSRF by Origin, the content security policy.
 */
const app = () => testApp();
const root = fileURLToPath(new URL('../../../../../', import.meta.url));
const EVIL = 'https://evil.example';
const appOrigin = () => new URL(env().APP_URL).origin;
/** A request by the route's method name (`get`, `post`, …) as collectRoutes gives it. */
const send = (method: string, url: string): request.Test =>
  (request(app()) as unknown as Record<string, (u: string) => request.Test>)[method](url);

afterEach(() => {
  delete process.env.AUTH_RATE_LIMITS;
  delete process.env.CSRF_ALLOWED_ORIGINS;
  delete process.env.ORIGIN_SECRET;
  process.env.NODE_ENV = 'test';
  resetEnvCache();
});

/** No stack, no file name, no source line, no secret in an answer. */
function expectNothingLeaks(text: string): void {
  expect(text).not.toMatch(/\bat [\w$.<>]+ \(|node_modules|\/home\/|\/var\/task|\.ts:\d+|\.m?js:\d+|stack/i);
  expect(text).not.toMatch(/APP_SECRET|ORIGIN_SECRET|MONGODB_URI|mongodb(\+srv)?:\/\//);
}

// ---------------------------------------------------------------------------------------------------------------------
describe('sensitive paths answer 404 with no content [DECISIONS §48 «المسارات الحساسة»]', () => {
  const PATHS = [
    '/.env',
    '/.env.local',
    '/.git/config',
    '/.git/HEAD',
    '/.aws/credentials',
    '/.ssh/id_rsa',
    '/.DS_Store',
    '/admin',
    '/wp-admin',
    '/wp-login.php',
    '/server-status',
    '/phpmyadmin',
    '/config.json',
    '/package.json',
    '/serverless.yml',
    '/api/.env',
    '/api/v1/.env',
    '/api/v1/.git/config',
    '/api/v1/../../.env',
    '/api/v1/%2e%2e/.env',
  ];
  it('the API answers each with its generic 404 — no file, no path echoed, no stack', async () => {
    for (const path of PATHS) {
      for (const method of ['get', 'post'] as const) {
        const res = await request(app())[method](path);
        expect(res.status, `${method} ${path}`).toBe(404);
        expect(res.body, path).toEqual({ error: { code: 'not_found', message: 'المسار غير موجود' } });
        expect(res.text).not.toContain('.env');
        expect(res.text).not.toContain('Cannot ');
        expectNothingLeaks(res.text);
        expect(res.headers['x-powered-by']).toBeUndefined();
      }
    }
  });

  it('the web distribution answers dot-files and server probes with an empty 404, and keeps the app routes', () => {
    const CFN = yaml.DEFAULT_SCHEMA.extend(
      ['Ref', 'GetAtt', 'Sub', 'Select', 'Split', 'Join'].flatMap((tag) =>
        (['scalar', 'sequence', 'mapping'] as const).map(
          (kind) => new yaml.Type(`!${tag}`, { kind, construct: (data) => ({ [`Fn::${tag}`]: data }) }),
        ),
      ),
    );
    const sls = yaml.load(readFileSync(root + 'serverless.yml', 'utf8'), { schema: CFN }) as {
      resources: { Resources: Record<string, { Properties: { FunctionCode?: string } }> };
    };
    const code = sls.resources.Resources.WebSpaRewriteFunction.Properties.FunctionCode!;
    const handler = new Function(`${code}; return handler;`)() as (e: { request: { uri: string } }) => {
      uri?: string;
      statusCode?: number;
      body?: unknown;
    };
    const run = (uri: string) => handler({ request: { uri } });
    for (const uri of [
      '/.env',
      '/.git/config',
      '/.aws/credentials',
      '/a/.htaccess',
      '/.well-known/../.env',
      '/.well-known/.git/config',
      '/wp-admin',
      '/wp-admin/setup.php',
      '/WP-LOGIN.php',
      '/server-status',
      '/phpmyadmin/index.php',
      '/cgi-bin/x',
      '/admin',
      '/admin/',
      '/ADMIN',
    ]) {
      const out = run(uri);
      expect(out.statusCode, uri).toBe(404);
      expect(out.body, uri).toBeUndefined();
    }
    // The app's own routes, its files, the phone app's link files (with or without an extension) and /api/* are
    // untouched; bare /admin is not an app route (its pages live under it).
    expect(run('/admin/roles').uri).toBe('/index.html');
    expect(run('/admin/audit').uri).toBe('/index.html');
    expect(run('/.well-known/apple-app-site-association').uri).toBe(
      '/.well-known/apple-app-site-association',
    );
    expect(run('/tasks/board').uri).toBe('/index.html');
    expect(run('/assets/index-1a2b.js').uri).toBe('/assets/index-1a2b.js');
    expect(run('/.well-known/assetlinks.json').uri).toBe('/.well-known/assetlinks.json');
    expect(run('/api/v1/.env').uri).toBe('/api/v1/.env');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('error answers carry no stack and no file name [DECISIONS §48 «رسائل الأخطاء»]', () => {
  it('an unexpected error is a generic 500 whatever its text; its details stay in the log', async () => {
    const probe = express();
    probe.get('/boom', () => {
      const e = new Error(
        "ENOENT: no such file '/var/task/apps/api/src/secret.ts' MONGODB_URI=mongodb://u:p@h",
      );
      e.stack = `Error: x\n    at handler (/var/task/apps/api/src/app.ts:12:3)`;
      throw e;
    });
    probe.get('/type', () => JSON.parse('{oops'));
    probe.use(notFoundHandler);
    probe.use(errorHandler);
    for (const path of ['/boom', '/type']) {
      const res = await request(probe).get(path);
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: { code: 'internal', message: 'حدث خطأ غير متوقع' } });
      expectNothingLeaks(res.text);
    }
  });

  it('a validation answer lists the first 50 field messages and says how many there were', async () => {
    const probe = express();
    probe.get('/many', () =>
      z
        .array(z.string())
        .max(200)
        .parse(Array.from({ length: 120 }, () => 0)),
    );
    // zod 4.6.6 (GHSA-mrhx-c7xc-m3w5) stops at a list's size limit: it answers the limit alone, not each item.
    probe.get('/over', () =>
      z
        .array(z.string())
        .max(10)
        .parse(Array.from({ length: 120 }, () => 0)),
    );
    probe.get('/few', () => z.object({ a: z.string(), b: z.string() }).parse({}));
    probe.use(errorHandler);
    const many = await request(probe).get('/many');
    expect(many.status).toBe(400);
    expect(many.body.error.details).toHaveLength(MAX_DETAILS);
    expect(many.body.error.detailsTotal).toBe(120); // one per item
    const over = await request(probe).get('/over');
    expect(over.status).toBe(400);
    expect(over.body.error.details).toHaveLength(1);
    expect(over.body.error).not.toHaveProperty('detailsTotal');
    const few = await request(probe).get('/few');
    expect(few.body.error.details).toHaveLength(2);
    expect(few.body.error).not.toHaveProperty('detailsTotal');
  });

  it('a JSON body holding a list over 5,000 items is refused before any form reads it', async () => {
    const send = (body: unknown) =>
      request(app())
        .post('/api/v1/auth/login')
        .send(body as object);
    const flat = await send({
      email: 'x@eayni.local',
      password: 'x',
      extra: Array(MAX_JSON_ARRAY_ITEMS + 1).fill(0),
    });
    expect(flat.status).toBe(413);
    expect(flat.body).toEqual({
      error: { code: 'payload_too_large', message: 'عدد العناصر في بيانات الطلب أكبر من المسموح' },
    });
    const nested = await send({ a: { b: [{ c: Array(MAX_JSON_ARRAY_ITEMS + 1).fill('') }] } });
    expect(nested.status).toBe(413);
    const top = await request(app())
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify(Array(MAX_JSON_ARRAY_ITEMS + 1).fill(0)));
    expect(top.status).toBe(413);
    // At the limit the request goes on to the form (which refuses it as a form error).
    expect((await send({ extra: Array(MAX_JSON_ARRAY_ITEMS).fill(0) })).status).toBe(400);
    expect(hasLongArray({ a: [[1, 2], { b: [3] }] }, 2)).toBe(false);
    expect(hasLongArray({ a: [[1, 2, 3]] }, 2)).toBe(true);
    // Deep nesting is walked without recursion.
    let deep: unknown = [];
    for (let i = 0; i < 100_000; i++) deep = [deep];
    expect(hasLongArray(deep)).toBe(false);
  });

  it('in production mode: malformed JSON, an undecodable address and an unknown path answer without any detail', async () => {
    process.env.NODE_ENV = 'production';
    process.env.ORIGIN_SECRET = 'origin-secret-for-the-security-test-0123';
    resetEnvCache();
    const prod = createApp();
    const via = (r: request.Test) => r.set('x-origin-secret', 'origin-secret-for-the-security-test-0123');

    const json = await via(request(prod).post('/api/v1/auth/login'))
      .set('Content-Type', 'application/json')
      .send('{"email": "a@b.c", "password": ');
    expect(json.status).toBe(400);
    expect(json.body).toEqual({ error: { code: 'invalid_json', message: 'صيغة بيانات الطلب غير صحيحة' } });
    expectNothingLeaks(json.text);
    expect(json.text).not.toMatch(/SyntaxError|position|Unexpected/);

    const undecodable = await via(request(prod).get('/api/v1/tasks/%E0%A4%A'));
    expect([400, 401]).toContain(undecodable.status);
    expectNothingLeaks(undecodable.text);
    expect(undecodable.text).not.toMatch(/decode|%E0/i);

    const unknown = await via(request(prod).get('/api/v1/no-such/route.php'));
    expect(unknown.status).toBe(404);
    expect(unknown.text).not.toContain('route.php');
    expectNothingLeaks(unknown.text);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('uploads: the server refuses a type or a size it did not allow [DECISIONS §48 «رفع الملفات»]', () => {
  async function presign(token: string, body: Record<string, unknown>) {
    return request(app()).post('/api/v1/files/presign').set(auth(token)).send(body);
  }

  it('/presign refuses a type outside the list, an empty file and a file over the limit', async () => {
    await makeUser('up1@eayni.local');
    const t = await loginAs('up1@eayni.local');
    for (const mimeType of [
      'text/html',
      'image/svg+xml',
      'application/javascript',
      'application/x-msdownload',
      'application/zip',
    ])
      expect((await presign(t, { fileName: 'x.pdf', mimeType, size: 10 })).status, mimeType).toBe(400);
    expect((await presign(t, { fileName: 'x.pdf', mimeType: 'application/pdf', size: 0 })).status).toBe(400);
    expect(
      (await presign(t, { fileName: 'x.pdf', mimeType: 'application/pdf', size: MAX_FILE_BYTES + 1 })).status,
    ).toBe(400);
    expect(
      (await presign(t, { fileName: 'x.pdf', mimeType: 'application/pdf', size: MAX_FILE_BYTES })).status,
    ).toBe(201);
  });

  it('the local upload URL refuses another Content-Type and more bytes than signed, and keeps nothing', async () => {
    await makeUser('up2@eayni.local');
    const t = await loginAs('up2@eayni.local');
    const put = async (contentType: string, bytes: Buffer) => {
      const pre = await presign(t, { fileName: 'scan.pdf', mimeType: 'application/pdf', size: 11 });
      expect(pre.status).toBe(201);
      const u = new URL(pre.body.upload.url);
      const res = await request(app())
        .put(u.pathname + u.search)
        .set('Content-Type', contentType)
        .send(bytes);
      return { res, key: pre.body.key as string, id: pre.body.attachmentId as string };
    };
    const html = await put('text/html', Buffer.from('<script>1</script>'));
    expect(html.res.status).toBe(415);
    expect(html.res.body.error.code).toBe('unsupported_media_type');
    const big = await put('application/pdf', Buffer.alloc(12, 1));
    expect(big.res.status).toBe(413);
    for (const { key, id } of [html, big]) {
      expect(localStorageAdapter()!.exists(key)).toBe(false);
      expect((await Attachment.findById(id).lean())!.status).toBe('pending');
    }
    const ok = await put('application/pdf', Buffer.from('%PDF-1.4 ok'));
    expect(ok.res.status).toBe(200);
    expect(localStorageAdapter()!.exists(ok.key)).toBe(true);
  });

  it('a stream longer than signed stops at the limit and leaves no file, also without a Content-Length', async () => {
    const local = new LocalStorageAdapter(join(env().LOCAL_STORAGE_DIR, 'cap-test'));
    expect(await local.write('cap/a.bin', Readable.from([Buffer.alloc(8), Buffer.alloc(8)]), 10)).toBe(-1);
    expect(local.exists('cap/a.bin')).toBe(false);
    expect(await local.write('cap/b.bin', Readable.from([Buffer.alloc(8), Buffer.alloc(2)]), 10)).toBe(10);
    await local.delete('cap/b.bin');
  });

  it('an S3 upload URL signs the Content-Type and the Content-Length, so S3 refuses any other', async () => {
    process.env.S3_BUCKET = 'eayni-test-files';
    process.env.AWS_REGION = 'me-south-1';
    resetEnvCache();
    try {
      const s3 = new S3StorageAdapter({
        credentials: { accessKeyId: 'test-access-key', secretAccessKey: 'test-secret-key' },
      });
      const target = await s3.createUploadUrl('2026/12/a.pdf', 'application/pdf', 11);
      const signed = new URL(target.url).searchParams.get('X-Amz-SignedHeaders')!.split(';');
      expect(signed).toEqual(expect.arrayContaining(['content-type', 'content-length', 'host']));
      expect(target.headers).toEqual({ 'Content-Type': 'application/pdf' });
    } finally {
      delete process.env.S3_BUCKET;
      delete process.env.AWS_REGION;
      resetEnvCache();
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('rate limits on password reset and the second factor, at their production ceilings [DECISIONS §48 «حد المحاولات»]', () => {
  let ip = 10;
  /** Each test its own client address (X-Forwarded-For, one trusted hop in tests): the limiters' buckets are shared. */
  const from = () => `198.51.100.${ip++}`;

  it('reset requests: 5 per address and IP in 15 minutes, though each one answers 200; the address is read as the form reads it', async () => {
    process.env.AUTH_RATE_LIMITS = 'real';
    await makeUser('rl1@eayni.local');
    const addr = from();
    const ask = (email: string) =>
      request(app()).post('/api/v1/auth/password/forgot').set('X-Forwarded-For', addr).send({ email });
    // Spaces and capitals are one address, not five buckets (the schema trims it).
    for (const email of [
      'rl1@eayni.local',
      ' rl1@eayni.local',
      'rl1@eayni.local ',
      'RL1@eayni.local',
      '  Rl1@Eayni.local',
    ])
      expect((await ask(email)).status, JSON.stringify(email)).toBe(200);
    const sixth = await ask('rl1@eayni.local');
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe('rate_limited');
    // Another address from the same IP still gets its own five.
    expect((await ask('someone-else@eayni.local')).status).toBe(200);
  });

  it('reset requests: 10 per address across every IP', async () => {
    process.env.AUTH_RATE_LIMITS = 'real';
    const ask = () =>
      request(app())
        .post('/api/v1/auth/password/forgot')
        .set('X-Forwarded-For', from())
        .send({ email: 'everywhere@eayni.local' });
    for (let i = 0; i < 10; i++) expect((await ask()).status, `request ${i + 1}`).toBe(200);
    expect((await ask()).status).toBe(429);
  });

  it('reset requests: 30 per IP across addresses; IPv6 counts by its /64', async () => {
    process.env.AUTH_RATE_LIMITS = 'real';
    const ask = (addr: string, n: number) =>
      request(app())
        .post('/api/v1/auth/password/forgot')
        .set('X-Forwarded-For', addr)
        .send({ email: `n${n}@eayni.local` });
    const v4 = from();
    for (let i = 0; i < 30; i++) expect((await ask(v4, i)).status, `request ${i + 1}`).toBe(200);
    expect((await ask(v4, 99)).status).toBe(429);
    // Thirty addresses of one /64 are one client.
    for (let i = 0; i < 30; i++)
      expect((await ask(`2001:db8:48:1::${(i + 1).toString(16)}`, 100 + i)).status, `v6 ${i + 1}`).toBe(200);
    expect((await ask('2001:db8:48:1:ffff:ffff:ffff:ffff', 199)).status).toBe(429);
    expect((await ask('2001:db8:48:2::1', 200)).status).toBe(200); // the next /64 is another client
    expect(limiterIp('2001:0db8:0048:0001::0a')).toBe('2001:db8:48:1::/64');
    expect(limiterIp('203.0.113.7')).toBe('203.0.113.7');
    expect(limiterIp(undefined)).toBeUndefined();
  });

  it('reset confirmations: 10 failures per IP; a successful reset does not count', async () => {
    process.env.AUTH_RATE_LIMITS = 'real';
    const addr = from();
    const confirm = (token = 'not-a-real-reset-token-0123456789', newPassword = 'Another-pass-2026!') =>
      request(app())
        .post('/api/v1/auth/password/reset')
        .set('X-Forwarded-For', addr)
        .send({ token, newPassword });
    // Twelve good resets from one office address (two people, six links each): none of them counts.
    for (const email of ['rc1@eayni.local', 'rc2@eayni.local']) {
      await makeUser(email);
      for (let i = 0; i < 6; i++) {
        const forgot = await request(app())
          .post('/api/v1/auth/password/forgot')
          .set('X-Forwarded-For', from())
          .send({ email });
        expect(forgot.body.debugToken, email).toBeTruthy();
        expect((await confirm(forgot.body.debugToken, `New-pass-${i}-2026`)).status, `${email} ${i}`).toBe(
          200,
        );
      }
    }
    for (let i = 0; i < 10; i++) expect((await confirm()).status, `failure ${i + 1}`).toBe(400);
    expect((await confirm()).status).toBe(429);
  });

  it('second-factor codes: 30 wrong ones per IP on verification and enrolment; a good code does not count', async () => {
    process.env.AUTH_RATE_LIMITS = 'real';
    for (const path of ['/api/v1/auth/mfa/verify', '/api/v1/auth/mfa/enroll/confirm']) {
      const addr = from();
      const send = () => request(app()).post(path).set('X-Forwarded-For', addr).send({ code: '123456' });
      // The limiter shares one bucket per IP across the two paths, so each path here has its own IP.
      for (let i = 0; i < 30; i++) expect((await send()).status, `${path} ${i + 1}`).toBe(401);
      const over = await send();
      expect(over.status, path).toBe(429);
      expect(over.body.error.code).toBe('rate_limited');
    }
    // One office address: a colleague's verified session answers 200 again and again and never fills the bucket.
    const secret = generateTotpSecret();
    await makeUser('mfa-ok@eayni.local', [{ role: 'employee' }], {
      totpEnabled: true,
      totpSecret: encrypt(secret, 'totp'),
      totpEnabledAt: new Date(),
    });
    const office = from();
    const login = await request(app())
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', office)
      .send({ email: 'mfa-ok@eayni.local', password: PASSWORD });
    expect(login.body.mfa).toBe('required');
    const token = tokenFromCookies(login);
    const verify = (code: string) =>
      request(app())
        .post('/api/v1/auth/mfa/verify')
        .set('X-Forwarded-For', office)
        .set(auth(token))
        .send({ code });
    expect((await verify(currentTotp(secret))).status).toBe(200);
    for (let i = 0; i < 35; i++) expect((await verify('000000')).status, `verified ${i + 1}`).toBe(200);
  });

  it('turning the second factor off: 5 wrong codes per signed-in account, after the session is checked', async () => {
    process.env.AUTH_RATE_LIMITS = 'real';
    // Without a session it is a plain 401, never a 429: the limiter sits after requireAuth.
    for (let i = 0; i < 8; i++)
      expect((await request(app()).post('/api/v1/auth/mfa/disable').send({ code: '123456' })).status).toBe(
        401,
      );
    const secret = generateTotpSecret();
    await makeUser('mfa-off@eayni.local', [{ role: 'employee' }], {
      totpEnabled: true,
      totpSecret: encrypt(secret, 'totp'),
      totpEnabledAt: new Date(),
    });
    const login = await request(app())
      .post('/api/v1/auth/login')
      .send({ email: 'mfa-off@eayni.local', password: PASSWORD });
    const token = tokenFromCookies(login);
    expect(
      (
        await request(app())
          .post('/api/v1/auth/mfa/verify')
          .set(auth(token))
          .send({ code: currentTotp(secret) })
      ).status,
    ).toBe(200);
    const off = (code: string) =>
      request(app())
        .post('/api/v1/auth/mfa/disable')
        .set('X-Forwarded-For', from())
        .set(auth(token))
        .send({ code });
    // Every try from another address: the count follows the account.
    for (let i = 0; i < 5; i++) expect((await off('000000')).status, `wrong ${i + 1}`).toBe(401);
    expect((await off('000000')).status).toBe(429);
  });

  it('under the tests the ceilings stay high unless a test asks for the real ones', async () => {
    const addr = from();
    for (let i = 0; i < 8; i++)
      expect(
        (
          await request(app())
            .post('/api/v1/auth/password/forgot')
            .set('X-Forwarded-For', addr)
            .send({ email: 'same@eayni.local' })
        ).status,
      ).toBe(200);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
/**
 * The only routes open without a session. A new route without `requireAuth` fails this test until it is added here
 * with its reason (DECISIONS §48 «المسارات المفتوحة»).
 */
const OPEN_ROUTES: Record<string, string> = {
  'GET /api/health': 'the monitors and the smoke check',
  'POST /api/v1/auth/login': 'signing in',
  'POST /api/v1/auth/password/forgot': 'asking for a reset link (always 200, rate-limited)',
  'POST /api/v1/auth/password/reset': 'setting a password with the link’s token (rate-limited)',
  'POST /api/v1/auth/invitations/open':
    'an employee opens his invitation link: the token is the only key (rate-limited; DECISIONS §49)',
  'POST /api/v1/auth/invitations/photo':
    'the invitation page’s photo upload target, for that invitation only (rate-limited; DECISIONS §49)',
  'POST /api/v1/auth/invitations/activate':
    'the employee chooses his password and activates his account (rate-limited; DECISIONS §49)',
  'PUT /api/v1/files/local/:key':
    'the local upload URL, authorised by its signature (development storage only)',
  'GET /api/v1/files/local/:key':
    'the local download URL, authorised by its signature (development storage only)',
};

describe('every API route needs a session, except an explicit list [DECISIONS §48 «المسارات المفتوحة»]', () => {
  const fill = (path: string) =>
    path.replace(/:([A-Za-z0-9_]+)/g, (_m, name: string) =>
      /id$/i.test(name) ? '0123456789abcdef01234567' : 'x',
    );

  it('without a session every mounted route answers 401, apart from the open list', async () => {
    const routes = collectRoutes(app());
    expect(routes.length).toBeGreaterThan(500); // the walk sees the routers
    const seen = new Set(routes.map((r) => `${r.method.toUpperCase()} ${r.path}`));
    for (const key of Object.keys(OPEN_ROUTES)) expect(seen.has(key), `${key} is still a route`).toBe(true);
    const open: string[] = [];
    for (const r of routes) {
      const key = `${r.method.toUpperCase()} ${r.path}`;
      if (key in OPEN_ROUTES) continue;
      const res = await send(r.method, fill(r.path));
      if (res.status !== 401) open.push(`${key} → ${res.status}`);
    }
    expect(open, 'routes answering without a session').toEqual([]);
  });

  it('an invalid or expired token is refused the same way', async () => {
    const routes = collectRoutes(app()).filter(
      (r) => !(`${r.method.toUpperCase()} ${r.path}` in OPEN_ROUTES),
    );
    for (const r of routes.filter((_r, i) => i % 25 === 0)) {
      const res = await send(r.method, fill(r.path))
        .set('Authorization', 'Bearer not-a-session-token')
        .set('Cookie', `${SESSION_COOKIE}=not-a-session-token`)
        .set('Origin', appOrigin());
      expect(res.status, `${r.method} ${r.path}`).toBe(401);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('CSRF: writes must come from the web app’s origin [DECISIONS §48 «CSRF»]', () => {
  const pick = (method: string) =>
    collectRoutes(app()).find(
      (r) =>
        r.method === method &&
        r.path.startsWith('/api/v1/') &&
        !(`${method.toUpperCase()} ${r.path}` in OPEN_ROUTES),
    )!;
  const call = (method: string, path: string) =>
    send(method, path.replace(/:[A-Za-z0-9_]+/g, '0123456789abcdef01234567'));

  it('a foreign Origin is refused on POST, PUT, PATCH and DELETE with a generic Arabic error; the app’s own passes', async () => {
    for (const method of ['post', 'put', 'patch', 'delete']) {
      const r = pick(method);
      const refused = await call(method, r.path).set('Origin', EVIL);
      expect(refused.status, `${method} ${r.path}`).toBe(403);
      expect(refused.body).toEqual({
        error: { code: 'cross_origin_refused', message: 'تعذّر قبول الطلب لأنه لم يصدر من واجهة النظام' },
      });
      // The app's origin goes on to the route, which then asks for a session.
      expect((await call(method, r.path).set('Origin', appOrigin())).status, `${method} ${r.path}`).toBe(401);
    }
  });

  it('reads are never blocked; `Origin: null`, a look-alike host and another port are refused', async () => {
    expect((await request(app()).get('/api/v1/auth/me').set('Origin', EVIL)).status).toBe(401);
    expect((await request(app()).get('/api/health').set('Origin', EVIL)).status).toBe(200);
    const u = new URL(appOrigin());
    for (const origin of [
      'null',
      `${u.protocol}//${u.hostname}.evil.example`,
      `${u.protocol}//${u.hostname}:1`,
      'not a url',
    ])
      expect(
        (await request(app()).post('/api/v1/auth/login').set('Origin', origin).send({})).status,
        origin,
      ).toBe(403);
  });

  it('without Origin the Referer’s origin decides', async () => {
    const login = () =>
      request(app()).post('/api/v1/auth/login').send({ email: 'x@eayni.local', password: 'whatever-1' });
    expect((await login().set('Referer', `${EVIL}/page`)).status).toBe(403);
    expect((await login().set('Referer', `${appOrigin()}/login`)).status).toBe(401);
  });

  it('with neither header, a request carrying the session cookie is refused and one without it passes', async () => {
    await makeUser('csrf@eayni.local');
    const res = await request(app())
      .post('/api/v1/auth/login')
      .set('Origin', appOrigin())
      .send({ email: 'csrf@eayni.local', password: PASSWORD });
    expect(res.status).toBe(200);
    const cookie = (res.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith(`${SESSION_COOKIE}=`))!
      .split(';')[0];
    const logout = () => request(app()).post('/api/v1/auth/logout').set('Cookie', cookie);
    expect((await logout()).status).toBe(403); // a forged form sends the cookie but never the app's origin
    expect((await logout().set('Origin', EVIL)).status).toBe(403);
    expect((await request(app()).get('/api/v1/auth/me').set('Cookie', cookie)).status).toBe(200); // still signed in
    expect((await logout().set('Origin', appOrigin())).status).toBe(204);
    // A client with no browser headers and no cookie (a script, the phone app's Bearer token) is not a CSRF target.
    const token = await loginAs('csrf@eayni.local');
    expect((await request(app()).post('/api/v1/auth/logout').set(auth(token))).status).toBe(204);
  });

  it('the external realm /api/portal is covered too', async () => {
    expect((await request(app()).post('/api/portal/anything').set('Origin', EVIL)).status).toBe(403);
    expect((await request(app()).post('/api/portal/anything').set('Origin', appOrigin())).status).toBe(404);
  });

  it('a signed local upload URL is a write too: refused from a foreign origin', async () => {
    await makeUser('csrf2@eayni.local');
    const t = await loginAs('csrf2@eayni.local');
    const pre = await request(app())
      .post('/api/v1/files/presign')
      .set(auth(t))
      .send({ fileName: 'a.pdf', mimeType: 'application/pdf', size: 11 });
    const u = new URL(pre.body.upload.url);
    const put = () =>
      request(app())
        .put(u.pathname + u.search)
        .set('Content-Type', 'application/pdf')
        .send(Buffer.from('%PDF-1.4 ok'));
    expect((await put().set('Origin', EVIL)).status).toBe(403);
    expect((await put().set('Origin', appOrigin())).status).toBe(200);
  });

  it('the allowed origins: APP_URL’s, its loopback aliases outside production, and CSRF_ALLOWED_ORIGINS', async () => {
    const own = new URL(appOrigin());
    const origins = allowedOrigins();
    expect(origins.has(own.origin)).toBe(true);
    if (own.hostname === 'localhost')
      expect(origins.has(`${own.protocol}//127.0.0.1:${own.port}`)).toBe(true);
    expect(origins.has(EVIL)).toBe(false);
    process.env.CSRF_ALLOWED_ORIGINS = ' https://second.example , not a url,https://third.example:8443/path ';
    resetEnvCache();
    expect([...allowedOrigins()]).toEqual(
      expect.arrayContaining(['https://second.example', 'https://third.example:8443']),
    );
    expect(
      (await request(createApp()).post('/api/v1/auth/login').set('Origin', 'https://second.example').send({}))
        .status,
    ).toBe(400); // past the guard, refused by the form's validation
    // In production APP_URL alone (and the list): no loopback alias.
    process.env.NODE_ENV = 'production';
    process.env.ORIGIN_SECRET = 'origin-secret-for-the-security-test-0123';
    process.env.APP_URL = 'http://localhost:5200';
    resetEnvCache();
    try {
      expect(allowedOrigins().has('http://127.0.0.1:5200')).toBe(false);
      expect(allowedOrigins().has('http://localhost:5200')).toBe(true);
    } finally {
      delete process.env.APP_URL;
    }
  });

  it('no route is exempt yet: the list is for signed inbound webhooks', () => {
    expect(CSRF_EXEMPT_PATHS).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('content security policy: every inline script the server writes is allowed by its hash [DECISIONS §48 «CSP»]', () => {
  it('the hashes in custom.csp are exactly the inline scripts of apps/api/src, none of them built from data', () => {
    const scripts: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (name.endsWith('.ts') && !name.endsWith('.test.ts'))
          for (const m of readFileSync(p, 'utf8').matchAll(/<script>([\s\S]*?)<\/script>/g))
            scripts.push(m[1]);
      }
    };
    walk(join(root, 'apps/api/src'));
    expect(scripts.length).toBeGreaterThan(0);
    for (const s of scripts) expect(s, 'an inline script may not carry data').not.toContain('${');
    const CFN = yaml.DEFAULT_SCHEMA.extend(
      ['Ref', 'GetAtt', 'Sub', 'Select', 'Split', 'Join'].flatMap((tag) =>
        (['scalar', 'sequence', 'mapping'] as const).map(
          (kind) => new yaml.Type(`!${tag}`, { kind, construct: (data) => ({ [`Fn::${tag}`]: data }) }),
        ),
      ),
    );
    const csp = (
      yaml.load(readFileSync(root + 'serverless.yml', 'utf8'), { schema: CFN }) as { custom: { csp: string } }
    ).custom.csp;
    const scriptSrc = csp
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .find(([name]) => name === 'script-src')!
      .slice(1);
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'unsafe-eval'");
    const hashes = [...new Set(scripts)].map(
      (s) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`,
    );
    expect(scriptSrc.filter((v) => v.startsWith("'sha256-")).sort()).toEqual(hashes.sort());
  });

  it('the web build loads no inline script (index.html)', () => {
    const html = readFileSync(join(root, 'apps/web/index.html'), 'utf8');
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
      expect(m[1]).toMatch(/\bsrc=/);
      expect(m[2].trim()).toBe('');
    }
    expect(existsSync(join(root, 'scripts/check-csp.mjs'))).toBe(true);
  });
});
