import type { NewsNotice, NewsNoticesPoll } from '@eayni/shared';

/**
 * DECISIONS §52 ب — «قرار المالك» [EP §12.3.5, §15.9]: what the page shows of the news the employee has not seen. The
 * server decides what is unseen and sends it with the page's periodic notifications request (`news` of
 * `/notifications?with=news`, AppShell); this store only decides, answer by answer, how to show it:
 *  - the first answer after he enters the site opens the list of his unseen items (closing it marks them seen);
 *  - an item that appears in a later answer — published while he is inside — raises the notice at the top of the page,
 *    which hides by itself after `toastSeconds` (the setting `news.toastSeconds`, 60 — the owner's value) or when he
 *    closes it. Showing it is seeing it: its items are marked seen at once («مؤقت حتى اعتماد المالك»).
 * Plain TypeScript (no React), so its timing is tested with fake timers.
 */
export interface NewsNoticesState {
  /** The first-entry list: the unseen items when he entered, and how many there are in all. */
  list: { items: NewsNotice[]; total: number } | null;
  /** The top notice: the items published while he is inside, newest first. */
  toast: { items: NewsNotice[]; seconds: number } | null;
}

export type NewsSeenBody = { ids: string[] } | { all: true };

export interface NewsNoticesStore {
  getState(): NewsNoticesState;
  subscribe(listener: () => void): () => void;
  /** One answer of the periodic request (`undefined` while it has none). */
  receive(poll: NewsNoticesPoll | undefined): void;
  /** Close the first-entry list: every item still unseen is marked seen. */
  closeList(): void;
  /** Close the top notice before its time. */
  closeToast(): void;
  /** Stop the notice's timer (the shell unmounts). */
  dispose(): void;
}

export function createNewsNotices(markSeen: (body: NewsSeenBody) => Promise<unknown>): NewsNoticesStore {
  let state: NewsNoticesState = { list: null, toast: null };
  let first = true;
  const known = new Set<string>();
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const set = (next: NewsNoticesState) => {
    state = next;
    for (const l of listeners) l();
  };
  const stopTimer = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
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
      const fresh = poll.items.filter((i) => !known.has(i._id));
      for (const i of poll.items) known.add(i._id);
      if (first) {
        first = false;
        if (poll.items.length) set({ ...state, list: { items: poll.items, total: poll.total } });
        return;
      }
      if (!fresh.length) return;
      stopTimer();
      set({
        ...state,
        toast: { items: [...fresh, ...(state.toast?.items ?? [])], seconds: poll.toastSeconds },
      });
      timer = setTimeout(() => {
        timer = undefined;
        set({ ...state, toast: null });
      }, poll.toastSeconds * 1000);
      send({ ids: fresh.map((i) => i._id) });
    },
    closeList() {
      if (!state.list) return;
      set({ ...state, list: null });
      send({ all: true });
    },
    closeToast() {
      stopTimer();
      if (state.toast) set({ ...state, toast: null });
    },
    dispose: stopTimer,
  };
}
