const OUTSIDE_APP = new Set(["/login", "/setup"]);
const PARSE_BASE = "http://mainquest.invalid";

export function normalizePath(pathname: string): string {
  return pathname.replace(/(?<=.)\/$/, "").toLowerCase();
}

export function isOutsideApp(pathname: string): boolean {
  return OUTSIDE_APP.has(normalizePath(pathname));
}

/**
 * Where to go after signing in. Takes only paths on this site, and asks the URL
 * parser rather than matching the text: browsers drop tabs and line breaks and read
 * backslashes as slashes, so "/\t/host" and "/\\host" both lead elsewhere.
 */
export function safeNext(next: string | undefined): string {
  if (!next?.startsWith("/") || !URL.canParse(next, PARSE_BASE)) return "/";

  const url = new URL(next, PARSE_BASE);
  const target = `${url.pathname}${url.search}${url.hash}`;
  // Dot segments can collapse into a leading "//" that the parser only reveals here.
  return url.origin === PARSE_BASE && !target.startsWith("//") ? target : "/";
}
