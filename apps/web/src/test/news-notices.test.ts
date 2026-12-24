import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SETTING_DEFINITIONS, type NewsNotice, type NewsNoticesPoll } from '@eayni/shared';
import '../i18n';
import ar from '../locales/ar/common.json';
import { PreferencesProvider } from '@/lib/preferences';
import { createNewsNotices } from '@/shared/layout/newsNotices';
import { NewsToast, UnseenNewsDialog } from '@/shared/layout/NewsNotices';
import { toggleDepartment } from '@/pages/news/NewsEditorDialog';

/**
 * DECISIONS §52 ب — «قرار المالك» on news, the page's side [EP §12.3.5, §12.3.9, §15.9]: the first answer of the
 * periodic notifications request opens the list of unseen items; an item that appears later raises the notice at the
 * top of the page, which hides after `news.toastSeconds` (60, the owner's value); the editor picks several departments.
 */
const webSrc = fileURLToPath(new URL('..', import.meta.url));
const read = (p: string) => readFileSync(`${webSrc}${p}`, 'utf8');

const item = (id: string, title: string, over: Partial<NewsNotice> = {}): NewsNotice => ({
  _id: id,
  number: `NWS-2026-0000${id.slice(-1)}`,
  title,
  departmentCode: 'hr',
  departmentName: 'الموارد البشرية',
  publishFrom: '2026-12-24T07:00:00.000Z',
  ...over,
});
let clock = 0;
/** One answer of the poll; each carries its own server time (`asOf`). */
const poll = (items: NewsNotice[], total = items.length, toastSeconds = 60): NewsNoticesPoll => ({
  items,
  total,
  toastSeconds,
  asOf: new Date(Date.UTC(2026, 11, 24, 8, 0, clock++)).toISOString(),
});
const render = (el: ReactElement) =>
  renderToStaticMarkup(h(PreferencesProvider, null, h(MemoryRouter, null, el)));

describe('the news notices store [DECISIONS §52 ب]', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('the first answer after entering opens the list of unseen items; closing it marks them seen', () => {
    const markSeen = vi.fn().mockResolvedValue({ marked: 2 });
    const store = createNewsNotices(markSeen);
    store.receive(undefined); // no answer yet
    expect(store.getState()).toEqual({ list: null, toast: null });
    store.receive(poll([item('a1', 'خبر أول'), item('a2', 'خبر ثانٍ')], 12));
    expect(store.getState().list).toEqual({
      items: [item('a1', 'خبر أول'), item('a2', 'خبر ثانٍ')],
      total: 12,
    });
    expect(store.getState().toast).toBeNull();
    // The same items again (the list still open): no notice on top of it.
    store.receive(poll([item('a1', 'خبر أول'), item('a2', 'خبر ثانٍ')], 12));
    expect(store.getState().toast).toBeNull();
    expect(markSeen).not.toHaveBeenCalled();
    // Closed after a third answer: «all» is bounded by that answer's time — what arrived since stays unseen.
    const last = poll([item('a1', 'خبر أول'), item('a2', 'خبر ثانٍ')], 12);
    store.receive(last);
    store.closeList();
    expect(store.getState().list).toBeNull();
    expect(markSeen).toHaveBeenCalledWith({ all: true, asOf: last.asOf });
  });

  it('an item published while he is inside shows at the top and hides after toastSeconds (60 s, fake timers)', () => {
    const markSeen = vi.fn().mockResolvedValue({ marked: 1 });
    const store = createNewsNotices(markSeen);
    const seen: unknown[] = [];
    store.subscribe(() => seen.push(store.getState().toast));
    store.receive(poll([])); // entered with nothing unseen: no list
    expect(store.getState().list).toBeNull();
    store.receive(poll([item('b1', 'افتتاح مركز الفرز الجديد')]));
    expect(store.getState().toast).toEqual({ items: [item('b1', 'افتتاح مركز الفرز الجديد')], seconds: 60 });
    // Showing it is seeing it.
    expect(markSeen).toHaveBeenCalledWith({ ids: ['b1'] });
    vi.advanceTimersByTime(59_999);
    expect(store.getState().toast?.items[0].title).toBe('افتتاح مركز الفرز الجديد');
    vi.advanceTimersByTime(1);
    expect(store.getState().toast).toBeNull();
    expect(seen.at(-1)).toBeNull();
    // The same item in a later answer (the mark not yet through) is not shown twice.
    store.receive(poll([item('b1', 'افتتاح مركز الفرز الجديد')]));
    expect(store.getState().toast).toBeNull();
  });

  it('the duration is the setting’s; a second item joins the notice and restarts its time; closing hides it at once', () => {
    const store = createNewsNotices(vi.fn().mockResolvedValue({}));
    store.receive(poll([]));
    store.receive(poll([item('c1', 'خبر أ')], 1, 30));
    vi.advanceTimersByTime(20_000);
    store.receive(poll([item('c2', 'خبر ب'), item('c1', 'خبر أ')], 2, 30));
    expect(store.getState().toast?.items.map((i) => i._id)).toEqual(['c2', 'c1']);
    vi.advanceTimersByTime(29_000);
    expect(store.getState().toast).not.toBeNull();
    vi.advanceTimersByTime(1_000);
    expect(store.getState().toast).toBeNull();
    store.receive(poll([item('c3', 'خبر ج')], 1, 30));
    store.closeToast();
    expect(store.getState().toast).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the time stops while he holds the notice (pointer or focus) and the rest runs when he leaves it', () => {
    const store = createNewsNotices(vi.fn().mockResolvedValue({}));
    store.receive(poll([]));
    store.receive(poll([item('f1', 'خبر يُقرأ')]));
    vi.advanceTimersByTime(40_000);
    store.pauseToast();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5 * 60_000); // reading it: it stays
    expect(store.getState().toast?.items[0]._id).toBe('f1');
    // A new item while he holds it: both stay, and the full time waits for him.
    store.receive(poll([item('f2', 'خبر آخر')]));
    expect(store.getState().toast?.items.map((i) => i._id)).toEqual(['f2', 'f1']);
    expect(vi.getTimerCount()).toBe(0);
    store.resumeToast();
    vi.advanceTimersByTime(59_999);
    expect(store.getState().toast).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(store.getState().toast).toBeNull();
    // Paused, then the rest of its time: 20 s were left.
    store.receive(poll([item('f3', 'خبر ثالث')]));
    vi.advanceTimersByTime(40_000);
    store.pauseToast();
    store.pauseToast(); // twice is once
    vi.advanceTimersByTime(10_000);
    store.resumeToast();
    store.resumeToast();
    vi.advanceTimersByTime(19_999);
    expect(store.getState().toast).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(store.getState().toast).toBeNull();
  });
});

describe('the notice and the list as drawn [DECISIONS §52 ب]', () => {
  it('the top notice renders the title with a link to the item, in a polite live region, closable', () => {
    const html = render(
      h(NewsToast, { items: [item('d1', 'افتتاح مركز الفرز الجديد')], onClose: () => undefined }),
    );
    expect(html).toContain('افتتاح مركز الفرز الجديد');
    expect(html).toContain('href="/news/d1"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain(`aria-label="${ar.news.notice.close}"`);
    expect(html).toContain(ar.news.notice.toastTitle);
    // A circular says so; more than one item links to the news page.
    const two = render(
      h(NewsToast, {
        items: [item('d2', 'تعميم الدوام', { kind: 'circular' }), item('d1', 'خبر')],
        onClose: () => undefined,
      }),
    );
    expect(two).toContain(ar.news.notice.toastCircular);
    expect(two).toContain('href="/news"');
    // Nothing to show: the live region stays, empty.
    const empty = render(h(NewsToast, { items: [], onClose: () => undefined }));
    expect(empty).toContain('role="status"');
    expect(empty).not.toContain('href=');
  });

  it('phone width: the notice spans the screen with a margin, logical sides only, a 44px close target', () => {
    const src = read('shared/layout/NewsNotices.tsx');
    expect(src).toContain('inset-x-0');
    // Below the phone's notch, as the dialog's header (viewport-fit=cover).
    expect(src).toContain('top-[max(0.5rem,env(safe-area-inset-top))]');
    expect(src).toContain('max-w-md');
    expect(src).toContain('max-md:size-11');
    expect(src).not.toMatch(/\b(ml|mr|pl|pr|left|right)-\d/);
  });

  it('Escape closes the notice unless a dialog holds it; pointer and focus pause it (WCAG 2.2.1)', () => {
    const src = read('shared/layout/NewsNotices.tsx');
    expect(src).toContain(
      "e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[aria-modal=\"true\"]')",
    );
    for (const handler of ['onMouseEnter=', 'onMouseLeave=', 'onFocus=', 'onBlur='])
      expect(src, handler).toContain(handler);
    expect(src).toContain('onPauseToast={store.pauseToast}');
    expect(src).toContain('onResumeToast={store.resumeToast}');
  });

  it('the first-entry list names each unseen item with its link, and the rest by count', () => {
    const html = render(
      h(UnseenNewsDialog, {
        items: [item('e1', 'خبر أول'), item('e2', 'خبر ثانٍ')],
        total: 5,
        onClose: () => undefined,
      }),
    );
    expect(html).toContain(ar.news.notice.listTitle);
    expect(html).toContain('href="/news/e1"');
    expect(html).toContain('href="/news/e2"');
    expect(html).toContain('الموارد البشرية');
    expect(html).toContain('href="/news"');
    expect(html).toContain(ar.news.notice.more.replace('{{count}}', '3'));
  });
});

describe('it rides on the periodic request the page already makes [DECISIONS §52 ب «بلا خدمة جديدة»]', () => {
  it('the shell asks the notifications poll for the news part; nothing else polls or opens a socket', () => {
    const shell = read('shared/layout/AppShell.tsx');
    expect(shell).toContain("'/notifications?limit=1&with=news'");
    expect(shell.match(/refetchInterval:/g)).toHaveLength(1);
    expect(shell).toContain('<NewsNotices key=');
    for (const f of ['shared/layout/NewsNotices.tsx', 'shared/layout/newsNotices.ts']) {
      const src = read(f);
      expect(src, f).not.toMatch(/refetchInterval|setInterval|WebSocket|EventSource|useQuery/);
    }
  });

  it('the duration is the setting news.toastSeconds, 60 by default (the owner’s value), named in Arabic', () => {
    const def = SETTING_DEFINITIONS['news.toastSeconds'];
    expect(def.default).toBe(60);
    expect(def.group).toBe('general');
    expect(def.labelAr).toMatch(/[؀-ۿ]/);
    expect(def.schema.safeParse(60).success).toBe(true);
    expect(def.schema.safeParse(0).success).toBe(false);
  });
});

describe('the editor picks several departments [EP §12.2 «الفئة المستهدفة»; DECISIONS §52 ب «اختيار متعدد»]', () => {
  it('each department is a checkbox; checking two keeps both, unchecking one keeps the other', () => {
    let ids: string[] = [];
    ids = toggleDepartment(ids, 'ops');
    ids = toggleDepartment(ids, 'sales');
    ids = toggleDepartment(ids, 'it');
    expect(ids).toEqual(['ops', 'sales', 'it']);
    ids = toggleDepartment(ids, 'sales');
    expect(ids).toEqual(['ops', 'it']);
    const src = read('pages/news/NewsEditorDialog.tsx');
    expect(src).toContain('type="checkbox"');
    expect(src).toContain('checked={targets.includes(d._id)}');
    expect(src).not.toMatch(/<select\s+multiple/);
    expect(src).toContain("t('news.pickDepartment')");
    // The item names its departments.
    expect(read('pages/news/NewsDetailPage.tsx')).toContain('n.audienceDepartmentNames.join(');
  });
});
