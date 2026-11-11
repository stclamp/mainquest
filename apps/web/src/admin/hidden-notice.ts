// Lasts until the next sign-in, which forgets it.
const HIDDEN_KEY = "mainquest.tokenNoticeHidden";

export function wasHidden(notice: string): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === notice;
  } catch {
    return false;
  }
}

export function rememberHidden(notice: string): void {
  try {
    localStorage.setItem(HIDDEN_KEY, notice);
  } catch {
    // Without storage it stays hidden until the page reloads, which is enough.
  }
}

/** Called on sign-in: the warning comes back with every new sign-in. */
export function forgetHiddenNotice(): void {
  try {
    localStorage.removeItem(HIDDEN_KEY);
  } catch {
    // Nothing was stored then either.
  }
}
