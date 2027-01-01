// Lasts until the next sign-in, which forgets it. Each warning is hidden on its own.
const HIDDEN_KEYS = {
  psn: "mainquest.tokenNoticeHidden",
  xbox: "mainquest.xboxNoticeHidden",
  epic: "mainquest.epicNoticeHidden",
} as const;
type NoticeSlot = keyof typeof HIDDEN_KEYS;

export function wasHidden(notice: string, slot: NoticeSlot = "psn"): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEYS[slot]) === notice;
  } catch {
    return false;
  }
}

export function rememberHidden(notice: string, slot: NoticeSlot = "psn"): void {
  try {
    localStorage.setItem(HIDDEN_KEYS[slot], notice);
  } catch {
    // Without storage it stays hidden until the page reloads, which is enough.
  }
}

/** Called on sign-in: the warnings come back with every new sign-in. */
export function forgetHiddenNotice(): void {
  try {
    for (const key of Object.values(HIDDEN_KEYS)) localStorage.removeItem(key);
  } catch {
    // Nothing was stored then either.
  }
}
