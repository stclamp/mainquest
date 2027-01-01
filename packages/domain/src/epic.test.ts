import { describe, expect, it } from "vitest";
import { parseEpicSignIn } from "./epic.js";

const CODE = "0123456789abcdef0123456789abcdef";

const page = (authorizationCode: string | null, indent?: number) =>
  JSON.stringify(
    {
      warning: "Do not share this code with any 3rd party service.",
      redirectUrl: `https://localhost/launcher/authorized?code=${authorizationCode ?? ""}`,
      authorizationCode,
      exchangeCode: null,
      sid: null,
      ssoV2Enabled: true,
    },
    null,
    indent,
  );

describe("parseEpicSignIn", () => {
  it.each([
    ["the page's text", page(CODE)],
    ["the page's text over several lines", page(CODE, 2)],
    ["a browser's tree of the page", `sid null\nauthorizationCode\t"${CODE}"\nexchangeCode null`],
    ["the code alone", CODE],
    ["the code with its quotes and spaces", `  "${CODE}"\n`],
  ])("finds the code in %s", (_, text) => {
    expect(parseEpicSignIn(text)).toEqual({ kind: "code", code: CODE });
  });

  it("tells a page opened without signing in", () => {
    expect(parseEpicSignIn(page(null))).toEqual({ kind: "not_signed_in" });
    expect(parseEpicSignIn(page(null, 2))).toEqual({ kind: "not_signed_in" });
  });

  it.each([
    ["nothing", ""],
    ["other text", "https://www.epicgames.com/id/login"],
    ["a code of another length", CODE.slice(1)],
    ["a longer code in the page", page(`${CODE}0`)],
    ["other JSON", '{"exchangeCode":null}'],
  ])("refuses %s", (_, text) => {
    expect(parseEpicSignIn(text)).toEqual({ kind: "invalid" });
  });
});
