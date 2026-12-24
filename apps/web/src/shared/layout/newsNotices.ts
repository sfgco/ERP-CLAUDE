import type { NewsNotice, NewsNoticesPoll } from '@eayni/shared';

/**
 * DECISIONS §52 ب — «قرار المالك» [EP §12.3.5, §15.9]: what the page shows of the news the employee has not seen. The
 * server decides what is unseen and sends it with the page's periodic notifications request (`news` of
 * `/notifications?with=news`, AppShell); this store only decides, answer by answer, how to show it:
 *  - the first answer after he enters the site opens the list of his unseen items (closing it marks them seen — only
 *    what was live at the last answer's `asOf`, so an item that arrived since is not marked unshown);
 *  - an item that appears in a later answer — published while he is inside — raises the notice at the top of the page,
 *    which hides by itself after `toastSeconds` (the setting `news.toastSeconds`, 60 — the owner's value) or when he
 *    closes it; its time stops while the pointer or the focus is on it. Showing it is seeing it: its items are marked
 *    seen at once («مؤقت حتى اعتماد المالك»).
 * Plain TypeScript (no React), so its timing is tested with fake timers.
 */
export interface NewsNoticesState {
  /** The first-entry list: the unseen items when he entered, and how many there are in all. */
  list: { items: NewsNotice[]; total: number } | null;
  /** The top notice: the items published while he is inside, newest first. */
  toast: { items: NewsNotice[]; seconds: number } | null;
}

export type NewsSeenBody = { ids: string[] } | { all: true; asOf?: string };

export interface NewsNoticesStore {
  getState(): NewsNoticesState;
  subscribe(listener: () => void): () => void;
  /** One answer of the periodic request (`undefined` while it has none). */
  receive(poll: NewsNoticesPoll | undefined): void;
  /** Close the first-entry list: every item still unseen at the last answer is marked seen. */
  closeList(): void;
  /** Close the top notice before its time. */
  closeToast(): void;
  /** Stop the notice's time while he reads it (pointer or focus on it); `resumeToast` lets the rest of it run. */
  pauseToast(): void;
  resumeToast(): void;
  /** Stop the notice's timer (the shell unmounts). */
  dispose(): void;
}

export function createNewsNotices(markSeen: (body: NewsSeenBody) => Promise<unknown>): NewsNoticesStore {
  let state: NewsNoticesState = { list: null, toast: null };
  let first = true;
  let asOf: string | undefined;
  const known = new Set<string>();
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deadline = 0;
  /** While paused: the time the notice still has. */
  let remaining: number | undefined;
  const set = (next: NewsNoticesState) => {
    state = next;
    for (const l of listeners) l();
  };
  const stopTimer = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const startTimer = (ms: number) => {
    stopTimer();
    deadline = Date.now() + ms;
    timer = setTimeout(() => {
      timer = undefined;
      set({ ...state, toast: null });
    }, ms);
  };
  const send = (body: NewsSeenBody) => {
    // A failed mark is not the page's error: the item comes back as unseen at the next entry.
    void markSeen(body).catch(() => undefined);
  };
  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    receive(poll) {
      if (!poll) return;
      asOf = poll.asOf ?? asOf;
      const fresh = poll.items.filter((i) => !known.has(i._id));
      for (const i of poll.items) known.add(i._id);
      if (first) {
        first = false;
        if (poll.items.length) set({ ...state, list: { items: poll.items, total: poll.total } });
        return;
      }
      if (!fresh.length) return;
      set({
        ...state,
        toast: { items: [...fresh, ...(state.toast?.items ?? [])], seconds: poll.toastSeconds },
      });
      // A new item gives the notice its full time again; while he holds it, the time waits for him.
      if (remaining !== undefined) remaining = poll.toastSeconds * 1000;
      else startTimer(poll.toastSeconds * 1000);
      send({ ids: fresh.map((i) => i._id) });
    },
    closeList() {
      if (!state.list) return;
      set({ ...state, list: null });
      send(asOf ? { all: true, asOf } : { all: true });
    },
    closeToast() {
      stopTimer();
      remaining = undefined;
      if (state.toast) set({ ...state, toast: null });
    },
    pauseToast() {
      if (!state.toast || timer === undefined) return;
      remaining = Math.max(0, deadline - Date.now());
      stopTimer();
    },
    resumeToast() {
      if (remaining === undefined) return;
      const ms = remaining;
      remaining = undefined;
      if (state.toast) startTimer(ms);
    },
    dispose: stopTimer,
  };
}
