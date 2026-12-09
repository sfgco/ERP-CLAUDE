import { afterEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { withTransaction } from '../db';

/**
 * Test infrastructure, not a feature: a driver heartbeat that lands while a test fakes `Date` (as hr-h1 and hr-h2 do) must not
 * make the connection look stale, neither in that test nor in the next one. Without `stampHeartbeatsWithRealClock()` in
 * src/test/setup.ts both tests below see `readyState` 0, and a transaction fails after 10 s ("Connection operation buffering
 * timed out") — the intermittent 500 that failed hr-h1 «أرشفة الطلب» on main 62fceeb [HR §3.5].
 */
const heartbeat = () =>
  (mongoose.connection.getClient() as unknown as NodeJS.EventEmitter).emit('serverHeartbeatSucceeded', {});

const startsAtOnce = async () => {
  const started = performance.now();
  await withTransaction(async () => undefined);
  return performance.now() - started;
};

afterEach(() => {
  vi.useRealTimers();
});

describe('test setup — a faked Date and the mongoose heartbeat', () => {
  it('a heartbeat while Date is faked to an earlier day leaves the connection usable in that test', async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-11-18T07:00:00Z'));
    heartbeat();
    expect(mongoose.connection.readyState).toBe(1);
    expect(await startsAtOnce()).toBeLessThan(5_000);
  });

  it('… and in the next test, back on the real clock', async () => {
    expect(mongoose.connection.readyState).toBe(1);
    expect(await startsAtOnce()).toBeLessThan(5_000);
  });
});
