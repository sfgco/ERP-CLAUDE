import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, BACKGROUND_HEADER, GET_RETRIES, retryDelayMs, setUnauthorizedHandler } from './api';

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn(
    async () =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
  setUnauthorizedHandler(undefined);
});

describe('C14 — background polling is not user activity', () => {
  it('adds the background header only when asked', async () => {
    const f = mockFetch(200, { unread: 0 });
    await api('/notifications?limit=1', { background: true });
    await api('/notifications?limit=1');
    const first = (f.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    const second = (f.mock.calls[1] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(first[BACKGROUND_HEADER]).toBe('1');
    expect(second[BACKGROUND_HEADER]).toBeUndefined();
  });
});

describe('C16 — a lost session clears the client state', () => {
  it('calls the unauthorized handler when the session is gone, not for a wrong password or code', async () => {
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    mockFetch(401, { error: { code: 'session_idle', message: 'انتهت الجلسة' } });
    await expect(api('/hr/me')).rejects.toBeInstanceOf(ApiError);
    expect(handler).toHaveBeenCalledTimes(1);
    mockFetch(401, { error: { code: 'invalid_credentials', message: 'خطأ' } });
    await expect(api('/auth/login', { method: 'POST', body: {} })).rejects.toBeInstanceOf(ApiError);
    mockFetch(401, { error: { code: 'mfa_invalid', message: 'خطأ' } });
    await expect(api('/auth/mfa/verify', { method: 'POST', body: {} })).rejects.toBeInstanceOf(ApiError);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

/** A fetch that answers with each status in turn (the last one repeats). */
function sequenceFetch(...statuses: number[]) {
  let i = 0;
  const fn = vi.fn(async () => {
    const status = statuses[Math.min(i++, statuses.length - 1)]!;
    const body = status < 400 ? { ok: true } : status === 503 ? { message: 'Service Unavailable' } : { error: { code: 'x', message: '' } };
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}
/** Runs the call to its end under fake timers; resolves to its value or its error. */
async function settle<T>(call: Promise<T>): Promise<T | ApiError> {
  const p = call.catch((e: ApiError) => e);
  await vi.runAllTimersAsync();
  return p;
}

describe('staging 2026-12-08 — GET retried on 429 and 503 (Lambda concurrency throttling), writes never', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('a GET refused with 503 or 429 is retried and succeeds', async () => {
    vi.useFakeTimers();
    let f = sequenceFetch(503, 200);
    expect(await settle(api('/hr/me'))).toEqual({ ok: true });
    expect(f).toHaveBeenCalledTimes(2);
    f = sequenceFetch(429, 503, 429, 200);
    expect(await settle(api('/dashboard', { background: true }))).toEqual({ ok: true });
    expect(f).toHaveBeenCalledTimes(4);
  });

  it('gives up after three retries with the last answer', async () => {
    vi.useFakeTimers();
    const f = sequenceFetch(503);
    const e = await settle(api('/hr/me'));
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).status).toBe(503);
    expect(f).toHaveBeenCalledTimes(1 + GET_RETRIES);
    expect(GET_RETRIES).toBe(3);
  });

  it('never retries a write, and never retries other errors', async () => {
    vi.useFakeTimers();
    for (const method of ['POST', 'PATCH', 'PUT', 'DELETE', 'post']) {
      const f = sequenceFetch(503, 200);
      const e = await settle(api('/tickets', { method, body: {} }));
      expect((e as ApiError).status, method).toBe(503);
      expect(f, method).toHaveBeenCalledTimes(1);
    }
    for (const status of [500, 502, 504, 404, 401, 403]) {
      const f = sequenceFetch(status, 200);
      expect(await settle(api('/hr/me'))).toBeInstanceOf(ApiError);
      expect(f, String(status)).toHaveBeenCalledTimes(1);
    }
  });

  it('waits a jittered 200–400 ms before the first retry and 400–800 ms before the next ones', async () => {
    for (const r of [0, 0.5, 0.999]) {
      expect(retryDelayMs(1, () => r)).toBeGreaterThanOrEqual(200);
      expect(retryDelayMs(1, () => r)).toBeLessThanOrEqual(400);
      for (const retry of [2, 3]) {
        expect(retryDelayMs(retry, () => r)).toBeGreaterThanOrEqual(400);
        expect(retryDelayMs(retry, () => r)).toBeLessThanOrEqual(800);
      }
    }
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const f = sequenceFetch(503, 503, 200);
    const p = api('/hr/me');
    await vi.advanceTimersByTimeAsync(199);
    expect(f).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(f).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(399);
    expect(f).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(f).toHaveBeenCalledTimes(3);
    expect(await p).toEqual({ ok: true });
  });
});
