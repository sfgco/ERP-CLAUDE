import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WHOSE_DEFAULT, readWhoseData, writeWhoseData } from './WhoseDataFilter';

/**
 * The whose-data bar of a manager's home [DECISIONS §42 Q2 — provisional]: «الكل» by default, the last choice kept in the
 * browser, and a missing, broken or blocked store never breaks the page.
 */
function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  };
}

describe('WhoseDataFilter — the kept choice', () => {
  beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
  afterEach(() => vi.unstubAllGlobals());

  it('starts at «الكل» and keeps the last choice', () => {
    expect(readWhoseData('k')).toEqual(WHOSE_DEFAULT);
    writeWhoseData('k', { scope: 'user', userId: 'u1', tasksOnly: true });
    expect(readWhoseData('k')).toEqual({ scope: 'user', userId: 'u1', tasksOnly: true });
    writeWhoseData('k', { scope: 'team', userId: 'u1', tasksOnly: false });
    expect(readWhoseData('k')).toEqual({ scope: 'team', userId: undefined, tasksOnly: false });
  });

  it('falls back to the default on a value it does not know', () => {
    localStorage.setItem('k', '{"scope":"everyone"}');
    expect(readWhoseData('k')).toEqual(WHOSE_DEFAULT);
    localStorage.setItem('k', 'not json');
    expect(readWhoseData('k')).toEqual(WHOSE_DEFAULT);
    localStorage.setItem('k', '{"scope":"user","tasksOnly":true}');
    expect(readWhoseData('k')).toEqual({ ...WHOSE_DEFAULT, tasksOnly: true });
  });

  it('never throws when the store is blocked or absent', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(readWhoseData('k')).toEqual(WHOSE_DEFAULT);
    expect(() => writeWhoseData('k', WHOSE_DEFAULT)).not.toThrow();
    vi.stubGlobal('localStorage', undefined);
    expect(readWhoseData('k')).toEqual(WHOSE_DEFAULT);
    expect(() => writeWhoseData('k', WHOSE_DEFAULT)).not.toThrow();
  });
});
