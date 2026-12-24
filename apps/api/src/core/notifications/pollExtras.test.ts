import { describe, expect, it } from 'vitest';
import type { AuthedRequest } from '../http/context';
import { RESERVED_POLL_NAMES, collectPollExtras, registerPollExtra } from './pollExtras';

/**
 * DECISIONS §52 ب — the parts a module adds to the page's periodic notifications request sit beside the answer's own
 * fields, so a part may never take one of their names; an unknown part is ignored and a failing part is left out.
 */
const req = {} as AuthedRequest;

describe('notifications poll parts [DECISIONS §52 ب]', () => {
  it('a part named like one of the answer’s own fields is refused at registration', () => {
    expect(RESERVED_POLL_NAMES).toEqual(['items', 'total', 'unread', 'page', 'limit']);
    for (const name of [...RESERVED_POLL_NAMES, '', 'Items', 'a,b', '__proto__'])
      expect(() => registerPollExtra(name, async () => 1), name).toThrow();
  });

  it('only the parts asked for and registered are answered; a failing part is left out', async () => {
    registerPollExtra('poll_test_ok', async () => ({ ok: true }));
    registerPollExtra('poll_test_fails', async () => {
      throw new Error('boom');
    });
    expect(await collectPollExtras(req, undefined)).toEqual({});
    expect(await collectPollExtras(req, 'unknown,items')).toEqual({});
    expect(await collectPollExtras(req, 'poll_test_ok, poll_test_fails,poll_test_ok')).toEqual({
      poll_test_ok: { ok: true },
    });
  });
});
