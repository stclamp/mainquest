export type PlatformFamily = "pc" | "playstation" | "xbox" | "mac" | "linux" | "phone";

const FAMILIES: Record<string, PlatformFamily> = {
  win: "pc",
  ps: "playstation",
  ps2: "playstation",
  ps3: "playstation",
  "ps4--1": "playstation",
  ps5: "playstation",
  psp: "playstation",
  psvita: "playstation",
  xbox: "xbox",
  xbox360: "xbox",
  xboxone: "xbox",
  "series-x-s": "xbox",
  mac: "mac",
  linux: "linux",
  ios: "phone",
  android: "phone",
};

/** The mark a catalog platform is shown with, or none for a platform without one. */
export const platformFamily = (slug: string): PlatformFamily | undefined => FAMILIES[slug];

const FAMILY_ORDER: PlatformFamily[] = ["pc", "playstation", "xbox", "mac", "linux", "phone"];
const SWITCH_SLUGS = new Set(["switch", "switch-2"]);
const WORDS_SHOWN = 2;

export interface PlatformSource {
  slug: string;
  name: string;
}

export interface PlatformGroups {
  families: { family: PlatformFamily; names: string[] }[];
  hasSwitch: boolean;
  switchNames: string[];
  /** Platforms without a mark, the first few spelled out and the rest only counted. */
  words: string[];
  moreWords: string[];
}

/** One mark per family: seven consoles of one maker tell a reader no more than one does. */
export function groupPlatforms(platforms: PlatformSource[]): PlatformGroups {
  const byFamily = new Map<PlatformFamily, string[]>();
  const switchNames: string[] = [];
  const others: string[] = [];

  for (const { slug, name } of platforms) {
    const family = FAMILIES[slug];
    if (family) byFamily.set(family, [...(byFamily.get(family) ?? []), name]);
    else if (SWITCH_SLUGS.has(slug)) switchNames.push(name);
    else others.push(name);
  }

  return {
    families: FAMILY_ORDER.flatMap((family) => {
      const names = byFamily.get(family);
      return names ? [{ family, names }] : [];
    }),
    hasSwitch: switchNames.length > 0,
    switchNames,
    words: others.slice(0, WORDS_SHOWN),
    moreWords: others.slice(WORDS_SHOWN),
  };
}
