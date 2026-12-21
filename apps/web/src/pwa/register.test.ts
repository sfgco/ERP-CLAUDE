import { describe, expect, it, vi } from 'vitest';
import { registerServiceWorker } from './register';

const now = (run: () => void) => run();

describe('PWA — the service worker is registered in production builds only [DECISIONS §46]', () => {
  it('registers /sw.js for the whole app, bypassing the HTTP cache on update checks', () => {
    const register = vi.fn(async () => ({}) as ServiceWorkerRegistration);
    expect(registerServiceWorker({ prod: true, container: { register }, whenLoaded: now })).toBe(true);
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/', updateViaCache: 'none' });
  });

  it('never in development or tests, and not where the browser has no service workers', () => {
    const register = vi.fn(async () => ({}) as ServiceWorkerRegistration);
    expect(registerServiceWorker({ prod: false, container: { register }, whenLoaded: now })).toBe(false);
    // the defaults: this test run is not a production build
    expect(registerServiceWorker({ container: { register }, whenLoaded: now })).toBe(false);
    expect(registerServiceWorker({ prod: true, container: undefined, whenLoaded: now })).toBe(false);
    expect(register).not.toHaveBeenCalled();
  });

  it('waits for the page to load, and a failed registration does not break the app', async () => {
    const register = vi.fn(async () => {
      throw new Error('blocked');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let later: (() => void) | undefined;
    registerServiceWorker({ prod: true, container: { register }, whenLoaded: (run) => (later = run) });
    expect(register).not.toHaveBeenCalled();
    later!();
    await Promise.resolve();
    await Promise.resolve();
    expect(register).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
