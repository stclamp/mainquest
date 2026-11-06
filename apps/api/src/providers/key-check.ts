export const KEY_CHECK_TIMEOUT_MS = 5000;

/** `unreachable` means the service never gave a verdict, not that the key is bad. */
export type KeyCheck = "valid" | "invalid" | "unreachable";

export type Fetch = typeof globalThis.fetch;

/** Errors are dropped on purpose: their text can carry the address, and with it a key. */
export async function checkKey(
  send: (signal: AbortSignal) => Promise<Response>,
  rejectedStatuses: number[],
): Promise<KeyCheck> {
  try {
    const response = await send(AbortSignal.timeout(KEY_CHECK_TIMEOUT_MS));
    if (response.ok) return "valid";
    return rejectedStatuses.includes(response.status) ? "invalid" : "unreachable";
  } catch {
    return "unreachable";
  }
}
