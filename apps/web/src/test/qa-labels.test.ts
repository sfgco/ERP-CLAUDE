import { beforeAll, describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EVENT_STATUSES,
  IT_ASSET_STATUS_AR,
  MODULE_TASK_SOURCE_TYPES,
  OFFBOARDING_EVENT_TYPES,
  OFFBOARDING_STATES,
  OFFER_TRANSITIONS,
  OPS_VISIT_STATES,
  OPS_VISIT_STATE_AR,
  REQUISITION_TRANSITIONS,
  TASK_HISTORY_NOTE_CODES,
  TASK_SOURCE_TYPES,
  type ItAssetStatus,
} from '@eayni/shared';
import i18n from '@/i18n';
import ar from '../locales/ar/common.json';
import { actorLabel, labelOf } from '@/lib/labels';
import { departmentsLine } from '@/pages/hr/_h3a';
import { hearingLine } from '@/pages/hr/_h3b';
import { eventStatusLabel, statusTone } from '@/pages/calendar/eventStatus';
import { historyNote } from '@/pages/tasks/_data';
import { movementLine } from '@/pages/it/_data';
import { requestDetailValue, type DetailFormat } from '@/pages/sales/requests/_data';
import { receiptSourceLine } from '@/pages/sustainability/_data';

/**
 * QA-b — common cause 1 of docs/QA_SWEEP_2026-12.md («أسماء ناقصة»): a page showed a code, a key, «undefined» or
 * «null» where a value had no Arabic name. One test per finding (HR-1 … OPS-1); the dictionaries are checked against
 * the shared lists the API writes from, so a new code without its name fails here instead of on screen.
 */
beforeAll(async () => {
  await i18n.loadLanguages('ar');
});

const webSrc = fileURLToPath(new URL('..', import.meta.url));
const at = (path: string): unknown =>
  path
    .split('.')
    .reduce<unknown>(
      (o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined),
      ar,
    );
/** Codes of `list` the dictionary at `path` does not name with a non-empty string. */
const unnamed = (path: string, list: readonly string[]) => {
  const map = at(path) as Record<string, unknown> | undefined;
  return list.filter((c) => typeof map?.[c] !== 'string' || !String(map[c]).trim());
};
const ARABIC = /[؀-ۿ]/;

describe('QA-b — labelOf never shows a code, a key or «undefined»', () => {
  it('names a known code, «—» for an empty value, «غير معروف» for an unknown code or a key that holds a section', () => {
    expect(labelOf('tasks.status', 'done')).toBe('مكتملة');
    expect(labelOf('tasks.status', undefined)).toBe('—');
    expect(labelOf('tasks.status', null)).toBe('—');
    expect(labelOf('tasks.status', '')).toBe('—');
    expect(labelOf('tasks.status', 'no_such_status')).toBe('غير معروف');
    expect(labelOf('fin', 'inv')).toBe('غير معروف');
  });
  it('the system actor reads «النظام»; a person keeps the e-mail the log stores', () => {
    expect(actorLabel('system')).toBe('النظام');
    expect(actorLabel('noura@eayni.local')).toBe('noura@eayni.local');
    expect(actorLabel(undefined)).toBe('');
  });
});

describe('QA-b HR-1 — a course without `departmentIds` does not bring the page down [HR §3.8]', () => {
  const names: Record<string, string> = { d1: 'التشغيل', d2: 'المبيعات' };
  it('reads «كل الأقسام» when the record has no list or an empty one, and the names otherwise', () => {
    expect(departmentsLine(undefined, (id) => names[id])).toBe('كل الأقسام');
    expect(departmentsLine(null, (id) => names[id])).toBe('كل الأقسام');
    expect(departmentsLine([], (id) => names[id])).toBe('كل الأقسام');
    expect(departmentsLine(['d1', 'd2'], (id) => names[id])).toBe('التشغيل، المبيعات');
  });
  it('the training pages read the list through the guard, never `.departmentIds.length` of a record', () => {
    const offenders = ['TrainingCoursePage.tsx', 'TrainingPage.tsx'].filter((f) =>
      /\b(?:c|i|t|course|item)\.departmentIds\.length/.test(
        readFileSync(join(webSrc, 'pages', 'hr', f), 'utf8'),
      ),
    );
    expect(offenders).toEqual([]);
  });
});

describe('QA-b HR-2 — the end-of-service log names every entry [HR §3.10]', () => {
  it('every type of the event log has its Arabic name', () => {
    expect(unnamed('offboarding.eventTypes', OFFBOARDING_EVENT_TYPES)).toEqual([]);
    expect(unnamed('offboarding.states', OFFBOARDING_STATES)).toEqual([]);
    for (const c of OFFBOARDING_EVENT_TYPES) expect(labelOf('offboarding.eventTypes', c)).toMatch(ARABIC);
  });
  it('a record with no hearing shows no «undefined — undefined» line; the date is written by the page', () => {
    const day = (d: string) => `«${d}»`;
    expect(hearingLine({}, 'رفض', day)).toBe('');
    expect(hearingLine(undefined, 'رفض', day)).toBe('');
    expect(hearingLine({ heldAt: '2026-12-01', summary: 'أفاد الموظف' }, 'رفض', day)).toBe(
      '«2026-12-01» — أفاد الموظف',
    );
    expect(hearingLine({ heldAt: '2026-12-01', employeeDeclined: true }, 'رفض الحضور', day)).toBe(
      '«2026-12-01» (رفض الحضور)',
    );
    expect(hearingLine({ summary: 'أفاد الموظف' }, 'رفض', day)).toBe('أفاد الموظف');
  });
});

describe('QA-b HR-3 — the recruitment stage logs name every transition [HR §3.2]', () => {
  it('every transition of the requisition and the offer has its Arabic name', () => {
    expect(unnamed('recruitment.requisitionTransitions', REQUISITION_TRANSITIONS)).toEqual([]);
    expect(unnamed('recruitment.offerTransitions', OFFER_TRANSITIONS)).toEqual([]);
    expect(labelOf('recruitment.offerStates', 'pending_approval')).toBe('بانتظار الاعتماد');
  });
});

describe('QA-b FIN-1 — no field label is a key that holds a section', () => {
  function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p, out);
      else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.test.ts')) out.push(p);
    }
    return out;
  }
  it("every literal `t('a.b')` resolves to a word, not an object (FIN-1 showed «returned an object instead of string»)", () => {
    const hits: string[] = [];
    for (const file of walk(webSrc)) {
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        for (const m of line.matchAll(
          /\bt\(\s*'([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+)'(\s*,\s*\{[^}]*returnObjects)?/g,
        )) {
          if (m[2]) continue; // asked for the section on purpose
          const v = at(m[1]);
          const plural = v && typeof v === 'object' && ('one' in v || 'other' in v);
          if (v && typeof v === 'object' && !plural) hits.push(`${relative(webSrc, file)}: ${m[1]}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });
  it('the notes field of invoices and receipts reads «ملاحظات»', () => {
    expect(i18n.t('fin.fields.notes')).toBe('ملاحظات');
  });
});

describe('QA-b CAL-1 — the calendar names a visit by «حالات الزيارة» [EP §13; OPS §2.4]', () => {
  it('the visit dictionary is OPS §2.4 verbatim, as Operations names it', () => {
    expect(ar.calendar.visitStatuses).toEqual(OPS_VISIT_STATE_AR);
  });
  it('every visit state and every event status has a name and a tone, never the raw key', () => {
    for (const s of OPS_VISIT_STATES) {
      expect(eventStatusLabel({ type: 'visit', status: s })).toBe(OPS_VISIT_STATE_AR[s]);
      expect(statusTone[s]).toBeTruthy();
    }
    for (const s of EVENT_STATUSES) {
      expect(eventStatusLabel({ type: 'meeting', status: s })).toMatch(ARABIC);
      expect(eventStatusLabel({ type: 'visit', status: s })).toMatch(ARABIC);
      expect(statusTone[s]).toBeTruthy();
    }
    expect(eventStatusLabel({ type: 'meeting', status: 'in_progress' })).toBe('غير معروف');
  });
  it('no screen renders `calendar.statuses.${…}` of an item; only the event status picker lists its own codes', () => {
    const files = readdirSync(join(webSrc, 'pages'), { recursive: true })
      .map(String)
      .filter(
        (f) =>
          /\.tsx?$/.test(f) &&
          readFileSync(join(webSrc, 'pages', f), 'utf8').includes('calendar.statuses.${'),
      );
    expect(files.map((f) => f.replace(/\\/g, '/'))).toEqual(['calendar/EventDialog.tsx']);
    expect(readFileSync(join(webSrc, 'pages', 'calendar', 'EventDialog.tsx'), 'utf8')).toMatch(
      /EVENT_STATUSES\.filter[\s\S]{0,200}calendar\.statuses\.\$\{s\}/,
    );
  });
});

describe('QA-b TSK-1, TSK-2 — a task reads its source, its history note and its actor in Arabic [EP §10]', () => {
  it('every source a task may carry — from the form or from a module — has its name (TSK-1: `offboarding`)', () => {
    expect(unnamed('tasks.sources', [...TASK_SOURCE_TYPES, ...MODULE_TASK_SOURCE_TYPES])).toEqual([]);
    expect(labelOf('tasks.sources', 'offboarding')).toBe('إنهاء خدمة');
  });
  it('a note the system writes as a code is named; a person’s note stays as written (TSK-2: `overdue`)', () => {
    expect(unnamed('tasks.historyNotes', TASK_HISTORY_NOTE_CODES)).toEqual([]);
    expect(historyNote('overdue')).toBe('تجاوزت موعد الاستحقاق');
    expect(historyNote('أعدها للاستكمال')).toBe('أعدها للاستكمال');
    expect(historyNote(undefined)).toBe('');
    expect(actorLabel('system')).toBe('النظام');
  });

  // A module writing a task with `Task.create` (training, end of service, discipline…) bypasses the typed
  // `createSystemTask`; the API's own source is scanned so a new literal source type or code note fails here.
  const apiSrc = join(webSrc, '..', '..', 'api', 'src');
  const apiFiles = (readdirSync(apiSrc, { recursive: true }) as string[])
    .map(String)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .map((f) => ({ f, s: readFileSync(join(apiSrc, f), 'utf8') }));
  it('every task source type the API writes or queries is in the shared lists and named', () => {
    const known: readonly string[] = [...TASK_SOURCE_TYPES, ...MODULE_TASK_SOURCE_TYPES];
    const written = new Set<string>();
    for (const { s } of apiFiles.filter(({ s }) =>
      /\b(?:Task\.create|createSystemTask|createTask)\(/.test(s),
    ))
      for (const m of s.matchAll(/source: \{ type: '([a-z_]+)'|'source\.type': '([a-z_]+)'/g))
        written.add(m[1] ?? m[2]);
    expect(written.size).toBeGreaterThan(5);
    expect([...written].filter((c) => !known.includes(c))).toEqual([]);
    expect(unnamed('tasks.sources', [...written])).toEqual([]);
  });
  it('every code-like note the API writes on a task history is a TASK_HISTORY_NOTE_CODES entry and named', () => {
    const codes = new Set<string>();
    for (const { s } of apiFiles.filter(({ s }) => /\bTaskEvent\.create\(/.test(s)))
      for (const m of s.matchAll(/\bnote: '([A-Za-z_]+)'/g)) codes.add(m[1]);
    expect(codes.has('overdue')).toBe(true);
    expect([...codes].filter((c) => !(TASK_HISTORY_NOTE_CODES as readonly string[]).includes(c))).toEqual([]);
    expect(unnamed('tasks.historyNotes', [...codes])).toEqual([]);
  });
});

describe('QA-b IT-1 — a device movement shows names, never an employee id or a state code [IT §7.3]', () => {
  const statusName = (c: string) => IT_ASSET_STATUS_AR[c as ItAssetStatus];
  it('a hand-over names the holder only', () => {
    const line = movementLine(
      { from: null, to: { holder: 'عمر عبدالرحمن', employeeId: '6b2b0fbc8633839e916694c8' } },
      statusName,
    );
    expect(line).toBe('عمر عبدالرحمن');
    expect(line).not.toContain('6b2b');
  });
  it('a registration stored the state as a code: it reads by its name', () => {
    expect(movementLine({ from: null, to: { status: 'working', order: 'PO-2026-00001' } }, statusName)).toBe(
      'يعمل',
    );
    expect(movementLine({ from: null, to: { status: 'working', location: null } }, statusName)).toBe('يعمل');
  });
  it('a state change and a return read «من ← إلى» by names', () => {
    expect(movementLine({ from: { status: 'يعمل' }, to: { status: 'تالف' } }, statusName)).toBe(
      'يعمل ← تالف',
    );
    expect(
      movementLine({ from: { holder: 'عمر عبدالرحمن', employeeId: '6b2b' }, to: null }, statusName),
    ).toBe('عمر عبدالرحمن');
    expect(movementLine({ from: { location: 'الدمام' }, to: { location: 'الخبر' } }, statusName)).toBe(
      'الدمام ← الخبر',
    );
  });
});

describe('QA-b SAL-1 — the request page names «المواد», never the code `none` [SAL §5]', () => {
  const f: DetailFormat = {
    t: (k) => i18n.t(k),
    sar: (h) => `${h / 100}`,
    formatDate: (d) => d,
    formatDateTime: (d) => d,
  };
  it('«لا يوجد» and the materials by name, read from the record before the raw list', () => {
    expect(
      requestDetailValue({ type: 'containerSale', materialsAr: ['لا يوجد'] }, 'materialCodes', ['none'], f),
    ).toBe('لا يوجد');
    expect(
      requestDetailValue(
        { type: 'scrap', materialsAr: ['كرتون', 'حديد'] },
        'materialCodes',
        ['cardboard', 'iron'],
        f,
      ),
    ).toBe('كرتون، حديد');
    expect(requestDetailValue({ type: 'containerSale' }, 'materialCodes', ['none'], f)).toBe('—');
  });
  it('a select value the dictionary lacks reads «غير معروف», not the code', () => {
    expect(requestDetailValue({ type: 'containerRental' }, 'deliveryZone', 'no_such_zone', f)).toBe(
      'غير معروف',
    );
    expect(requestDetailValue({ type: 'containerSale' }, 'count', 50, f)).toBe('50');
  });
});

describe('QA-b OPS-1 — a weights row without its request number shows no «null —» [SUS §10; OPS §2.4]', () => {
  it('the number and the name, whichever the row carries', () => {
    expect(receiptSourceLine({ sourceNumber: 'SRT-2026-00001', sourceLabel: 'الخليج للتغليف' })).toBe(
      'SRT-2026-00001 — الخليج للتغليف',
    );
    expect(receiptSourceLine({ sourceNumber: null, sourceLabel: 'الخليج للتغليف' })).toBe('الخليج للتغليف');
    expect(receiptSourceLine({ sourceNumber: 'SRT-2026-00001', sourceLabel: null })).toBe('SRT-2026-00001');
    expect(receiptSourceLine({ sourceNumber: null, sourceLabel: null })).toBe('—');
  });
});
