import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { NOT_A_CALENDAR_DAY } from '@eayni/shared';
import { auth, loginAs, makeDepartment, makeUser, testApp } from '../../test/helpers';
import { setSetting } from '../settings/service';
import { SYSTEM_ACTOR } from '../http/context';
import { riyadhDate } from './businessDays';
import { Training } from '../../modules/hr/training.model';

/**
 * Owner's decision 2026-12-13 (DECISIONS §38): the API's own date checks follow the shared rule. A date field refuses a
 * day the calendar does not have (`2026-02-30` is not 2 March); a list filter that ignored a malformed day ignores an
 * impossible one the same way, instead of reading it as 2 March. Every name is invented (public repo rule).
 */
const FAKE_ID = '0'.repeat(23) + '1';
const api = (token: string) => ({
  get: (path: string) => request(testApp()).get(`/api/v1${path}`).set(auth(token)),
  post: (path: string, body: object) => request(testApp()).post(`/api/v1${path}`).set(auth(token)).send(body),
});
const messages = (res: { body: { error?: { details?: { path: string; message: string }[] } } }) =>
  (res.body.error?.details ?? []).map((d) => `${d.path}: ${d.message}`);

async function setup() {
  await setSetting('auth.mfaRequiredRoles', [], SYSTEM_ACTOR);
  const marketing = await makeDepartment('marketing', 'التسويق');
  await makeUser('dates-hr@eayni.local', [
    { role: 'employee' },
    { role: 'hr_officer' },
    { role: 'hr_manager' },
  ]);
  await makeUser('dates-admin@eayni.local', [{ role: 'employee' }, { role: 'system_admin' }]);
  await makeUser('dates-mkt@eayni.local', [{ role: 'employee' }], { departmentId: marketing._id });
  await makeUser('dates-field@eayni.local', [{ role: 'employee' }]);
  return {
    hr: await loginAs('dates-hr@eayni.local'),
    admin: await loginAs('dates-admin@eayni.local'),
    mkt: await loginAs('dates-mkt@eayni.local'),
    field: await loginAs('dates-field@eayni.local'),
  };
}

describe('API dates: a day the calendar does not have (owner 2026-12-13, DECISIONS §38)', () => {
  it('date fields refuse it on their own path; a valid day or date-time passes validation as before', async () => {
    const t = await setup();
    // Shared fields through their routes: the calendar's window, payroll's paid date [CLAUDE.md Calendar; HR §3.6].
    const events = await api(t.hr).get('/calendar/events?from=2026-02-30&to=2026-03-31');
    expect(events.status).toBe(400);
    expect(messages(events)).toEqual([`from: ${NOT_A_CALENDAR_DAY}`]);
    expect(
      (await api(t.hr).get('/calendar/events?from=2026-02-28&to=2026-03-31T23:59:59%2B03:00')).status,
    ).toBe(200);
    const paid = await api(t.hr).post(`/hr/payroll/${FAKE_ID}/transition`, {
      transition: 'record_payment',
      paidAt: '2027-02-29T10:00:00+03:00',
    });
    expect(paid.status).toBe(400);
    expect(messages(paid)).toEqual([`paidAt: ${NOT_A_CALENDAR_DAY}`]);
    // A valid day passes validation; the step itself is then refused on its own rule (Finance records the payment).
    expect(
      (
        await api(t.hr).post(`/hr/payroll/${FAKE_ID}/transition`, {
          transition: 'record_payment',
          paidAt: '2028-02-29',
        })
      ).status,
    ).not.toBe(400);
    // The API's own fields: the audit log's window [CLAUDE.md Audit], a Marketing project document [MKT §7.1], the
    // government exit of end of service [HR §3.10].
    const audit = await api(t.admin).get('/audit?from=2026-04-31');
    expect(audit.status).toBe(400);
    expect(messages(audit)).toEqual([`from: ${NOT_A_CALENDAR_DAY}`]);
    expect((await api(t.admin).get('/audit?from=2026-04-30&to=2026-05-01T00:00:00Z')).status).toBe(200);
    const doc = { type: 'profile', titleAr: 'مستند تجريبي', attachmentId: FAKE_ID };
    const badDoc = await api(t.mkt).post(`/marketing/projects/${FAKE_ID}/documents`, {
      ...doc,
      issueDate: '2026-02-30',
      expiryDate: '2026-06-31',
    });
    expect(badDoc.status).toBe(400);
    expect(messages(badDoc)).toEqual([
      `issueDate: ${NOT_A_CALENDAR_DAY}`,
      `expiryDate: ${NOT_A_CALENDAR_DAY}`,
    ]);
    expect(
      (
        await api(t.mkt).post(`/marketing/projects/${FAKE_ID}/documents`, {
          ...doc,
          issueDate: '2026-02-28',
          expiryDate: null,
        })
      ).status,
    ).toBe(404);
    const exit = await api(t.hr).post(`/hr/offboarding/${FAKE_ID}/gov-exit`, {
      gosiExitAt: '2026-02-30',
      qiwaExitAt: '2027-02-29',
    });
    expect(exit.status).toBe(400);
    expect(messages(exit)).toEqual([
      `gosiExitAt: ${NOT_A_CALENDAR_DAY}`,
      `qiwaExitAt: ${NOT_A_CALENDAR_DAY}`,
    ]);
    expect(
      (
        await api(t.hr).post(`/hr/offboarding/${FAKE_ID}/gov-exit`, {
          gosiExitAt: '2026-02-28',
          qiwaExitAt: '2028-02-29',
        })
      ).status,
    ).toBe(404);
  });

  it('list filters ignore it as they ignore a malformed day, instead of reading it as the next month', async () => {
    const t = await setup();
    const today = riyadhDate(new Date());
    // HR dashboard request cards [HR §5 رابعاً]: an impossible day falls back to the default period.
    const dash = await api(t.hr).get('/hr/dashboard/hr?from=2026-02-30&to=2026-04-31');
    expect(dash.status).toBe(200);
    expect(dash.body.attendance.period).toEqual({ from: `${today.slice(0, 7)}-01`, to: today });
    // The field screen's day [OPS §7]: today, not 2 March.
    const day = await api(t.field).get('/ops/visits/day?day=2026-02-30');
    expect(day.status).toBe(200);
    expect(day.body.day).toBe(today);
    expect((await api(t.field).get('/ops/visits/day?day=2028-02-29')).body.day).toBe('2028-02-29');
    // Trainings that ended in a window [HR §5 خامساً]: a course that ended on 1 March 2026 is inside «from 30 February»
    // (no lower bound), where 30 February read as 2 March left it out.
    await Training.create({
      number: 'TRN-2026-99001',
      title: 'دورة تجريبية',
      startAt: new Date('2026-02-25T06:00:00Z'),
      endAt: new Date('2026-03-01T10:00:00Z'),
    });
    const ended = await api(t.hr).get('/hr/training/trainings?endFrom=2026-02-30&endTo=2026-03-31');
    expect(ended.status).toBe(200);
    expect(ended.body.items.map((x: { number: string }) => x.number)).toContain('TRN-2026-99001');
    const window = await api(t.hr).get('/hr/training/trainings?endFrom=2026-03-02&endTo=2026-03-31');
    expect(window.body.items.map((x: { number: string }) => x.number)).not.toContain('TRN-2026-99001');
  });

  it('no API source checks a day by its shape alone or reads a date with z.coerce.date() again', () => {
    const root = fileURLToPath(new URL('../..', import.meta.url)); // apps/api/src
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (name.endsWith('.ts') && !name.endsWith('.test.ts'))
          readFileSync(path, 'utf8')
            .split('\n')
            .forEach((line, i) => {
              if (line.includes('\\d{4}-\\d{2}-\\d{2}$/') || /z\.coerce\.date\(/.test(line))
                offenders.push(`${path.slice(root.length)}:${i + 1}`);
            });
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
