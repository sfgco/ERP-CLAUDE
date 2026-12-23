import { afterAll, beforeAll, beforeEach } from 'vitest';
import mongoose from 'mongoose';
import { connectDb, disconnectDb } from '../db';
import { ensureBaseline } from '../bootstrap';
import { clearCrmCache } from '../modules/crm/service';
import { clearSettingsCache } from '../core/settings/service';
import { clearRoleCache } from '../core/rbac/service';
import { clearWorkflowCache } from '../core/workflow/engine';
import { clearSubscribers } from '../core/outbox/service';
import { ensureCodingRegistry } from '../core/coding';

process.env.NODE_ENV = 'test';
process.env.APP_SECRET = 'test-secret-test-secret-test-secret';
process.env.LOCAL_STORAGE_DIR = '.data/test-files';
process.env.LOG_LEVEL = 'silent';
process.env.SCRYPT_LOG2_N = '14';

beforeAll(async () => {
  // Base URI looks like mongodb://127.0.0.1:PORT/?replicaSet=testset — insert a per-worker database name before the query.
  const uri = String(process.env.MONGODB_URI_TEST).replace('/?', `/eayni_test_${process.pid}?`);
  await connectDb(uri);
  stampHeartbeatsWithRealClock();
  await ensureBaseline();
});

/**
 * hr-h1 and hr-h2 fake `Date` (a fixed 2026-11-18 clock). Mongoose 8 stamps each driver heartbeat with the global `Date`
 * (`conn._lastHeartbeatAt = Date.now()`, drivers/node-mongodb-native/connection.js), but its `readyState` getter compares
 * that stamp with the `Date` it captured at load (`const Date = globalThis.Date`, lib/connection.js) — the real clock. A
 * heartbeat that lands while `Date` is faked therefore looks weeks old: `readyState` reads `disconnected`, and every
 * `startSession()` (each `withTransaction`) waits for a reconnect that never comes and fails after 10 s with "Connection
 * operation buffering timed out" — a 500, in that test or the next one. Intermittent (it needs a heartbeat, every 10 s,
 * inside a faked window): main 62fceeb failed hr-h1 «أرشفة الطلب» this way. Our listener runs after mongoose's and
 * re-stamps with the real clock, the one the getter reads. src/test/fakeClock.test.ts proves it.
 */
const realNow = globalThis.Date.now.bind(globalThis.Date); // captured before any test fakes Date
function stampHeartbeatsWithRealClock(): void {
  const conn = mongoose.connection as unknown as { _lastHeartbeatAt?: number | null };
  mongoose.connection.getClient().on('serverHeartbeatSucceeded', () => {
    conn._lastHeartbeatAt = realNow();
  });
}

beforeEach(async () => {
  const collections = await mongoose.connection.db!.collections();
  for (const c of collections) {
    if (c.collectionName === 'roles' || c.collectionName === 'workflowdefs') continue;
    await c.deleteMany({});
  }
  clearSettingsCache();
  clearRoleCache();
  clearCrmCache();
  clearWorkflowCache();
  clearSubscribers();
  // The policy's 26 coding classifications, as bootstrap seeds them on every start in a deployment
  // (POL-ADM-001; DECISIONS §47): every module's approval may issue a code (NUM2).
  await ensureCodingRegistry();
});

afterAll(async () => {
  await mongoose.connection.db?.dropDatabase();
  await disconnectDb();
});
