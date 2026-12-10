import { describe, expect, it } from "vitest";
import { trophyIconKey } from "./trophy-icons.js";

describe("trophyIconKey", () => {
  it.each([
    "https://images-eds-ssl.xboxlive.com/image?url=27S1DHqE.cHkmFg4nspsdyjWFAmhVAPyp0JmIEiKfANJTnfdOg6vRsSmd--",
    "https://image-ssl.xboxlive.com/global/t.4D5307F1/ach/0/26",
    "https://psnobj.prod.dl.playstation.net/psnobj/NPWR00001_00/abc.png",
  ])("names an icon of a service's own host: %s", (url) => {
    expect(trophyIconKey(url)).toMatch(/^[0-9a-f]{32}$/u);
  });

  it.each([
    "http://images-eds-ssl.xboxlive.com/image?url=abc",
    "https://images-eds-ssl.xboxlive.com.evil.test/image?url=abc",
    "https://evil.test/image?url=https://images-eds-ssl.xboxlive.com/image",
    "https://image-ssl.xboxlive.com/global/t.4D5307F1/../../secret",
    "https://images-eds-ssl.xboxlive.com/other?url=abc",
  ])("refuses any other address: %s", (url) => {
    expect(trophyIconKey(url)).toBeUndefined();
  });
});
