// Epic's sign-in page ends on a page of plain JSON with the code in it. It can be copied raw, or
// from a browser that shows JSON as a tree and leaves its quotes, colons and commas out.
const CODE_FIELD = /authorizationCode["']?\s*:?\s*["']?([0-9a-f]{32})(?![0-9a-f])/iu;
const NO_CODE_FIELD = /authorizationCode["']?\s*:?\s*null\b/iu;
const BARE_CODE = /^["']?([0-9a-f]{32})["']?$/iu;

export type EpicSignInText =
  | { kind: "code"; code: string }
  /** Epic's page, opened by someone who isn't signed in there: it has no code. */
  | { kind: "not_signed_in" }
  | { kind: "invalid" };

/** The one-time code in the text copied from Epic's page, or the code alone. */
export function parseEpicSignIn(text: string): EpicSignInText {
  const code = (BARE_CODE.exec(text.trim()) ?? CODE_FIELD.exec(text))?.[1];
  if (code !== undefined) return { kind: "code", code };
  return { kind: NO_CODE_FIELD.test(text) ? "not_signed_in" : "invalid" };
}
