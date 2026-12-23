/**
 * Small pure helpers of the phone audit `pnpm check:mobile` (scripts/check-mobile.mjs), unit-tested in
 * apps/web/src/test/mobileCheck.test.ts: the loopback-only rule for the server and the database, the second factor
 * (RFC 6238, as otplib's authenticator: SHA-1, 6 digits, 30 seconds), and which department owns an area of the app.
 */
import { createHmac } from 'node:crypto';

const LOOPBACK = ['127.0.0.1', 'localhost', '::1', '[::1]'];

/**
 * The audit signs in with the seed's sample password: it runs only against this machine (the seed's own rule).
 * `tool` names the calling tool in the message (the QA sweep passes `check:qa`).
 */
export function assertLoopbackUrl(url, what = 'server', tool = 'check:mobile') {
  let host;
  try {
    host = new URL(url).hostname;
  } catch {
    throw new Error(`${tool}: ${what} address «${url}» is not a URL`);
  }
  if (!LOOPBACK.includes(host))
    throw new Error(`${tool} runs against this machine only — the ${what} ${host} is not local`);
}

/** The database the accounts are read from: loopback only, never an SRV (Atlas) address. */
export function assertLocalMongo(uri, tool = 'check:mobile') {
  if (uri.startsWith('mongodb+srv://'))
    throw new Error(`${tool} reads accounts from the local database only — SRV/Atlas is not local`);
  const host = new URL(uri.replace(/^mongodb:\/\//, 'http://')).hostname;
  if (!LOOPBACK.includes(host))
    throw new Error(`${tool} reads accounts from the local database only — ${host} is not local`);
}

function base32(s) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of s.replace(/=+$/, '').replace(/\s+/g, '').toUpperCase()) {
    const v = alphabet.indexOf(c);
    if (v < 0) throw new Error('the second-factor key is not base32 (check:mobile, check:qa)');
    bits += v.toString(2).padStart(5, '0');
  }
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
}

/** The current 6-digit code of a base32 key at `at` (milliseconds). */
export function totp(secret, at = Date.now(), digits = 6) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const h = createHmac('sha1', base32(secret)).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 10 ** digits).padStart(digits, '0');
}

/** The department code that owns an area of the app (its first address segment), or null for a shared area. */
const AREA_DEPARTMENT = {
  hr: 'hr',
  sales: 'sales',
  cs: 'cs',
  ops: 'ops',
  procurement: 'procurement',
  finance: 'finance',
  marketing: 'marketing',
  sustainability: 'sustainability',
  it: 'it',
  legal: 'legal',
  governance: 'governance',
  bd: 'business_development',
};
export function departmentOfArea(area) {
  return AREA_DEPARTMENT[area] ?? null;
}

/**
 * The app's refusal messages, from the Arabic locale: every string under a key named like a refusal
 * (`errors.forbidden`, `bd.common.membersOnly`, `…noAccess`, `…restricted`, `…notAllowed`, `gov.letters.noPlace`,
 * `…authorsOnly`). A new refusal message
 * under such a name is picked up by itself.
 */
export function refusalTexts(locale) {
  const out = [];
  const walk = (o, key) => {
    if (typeof o === 'string') {
      if (
        /^(forbidden|membersOnly|noAccess|restricted|notAllowed|forbiddenTitle|noPlace|authorsOnly)$/.test(
          key,
        )
      )
        out.push(o.split('{{')[0].trim());
      return;
    }
    if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) walk(v, k);
  };
  walk(locale, '');
  return [...new Set(out.filter((t) => t.length >= 8))];
}
