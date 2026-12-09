import { LANGUAGES, type Language } from "@mainquest/contracts";
import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import { en } from "./locales/en.js";
import { ru } from "./locales/ru.js";

export type { Language };

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "translation";
    resources: { translation: typeof en };
  }
}

/** Each language by its own name, so a person who can't read the current one still finds theirs. */
export const LANGUAGE_NAMES: Record<Language, string> = {
  en: en.languageName,
  ru: ru.languageName,
};

const STORAGE_KEY = "mainquest.language";

export function detectLanguage(browserLanguage: string): Language {
  return browserLanguage.toLowerCase().startsWith("ru") ? "ru" : "en";
}

export function browserLanguage(): Language {
  return detectLanguage(navigator.language);
}

function isLanguage(value: unknown): value is Language {
  return LANGUAGES.includes(value as Language);
}

/**
 * The account's language as this browser last heard it. The sign-in screen has no account
 * to ask yet, and without this it would greet someone who picked Russian in English.
 */
export function storedLanguage(): Language | undefined {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return isLanguage(value) ? value : undefined;
  } catch {
    // Storage can be switched off, and then the browser's language is all there is.
    return undefined;
  }
}

function storeLanguage(language: Language | null): void {
  try {
    if (language === null) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // Only the sign-in screen loses out: it falls back to the browser's language.
  }
}

export function currentLanguage(): Language {
  return isLanguage(i18next.language) ? i18next.language : "en";
}

export async function setLanguage(language: Language): Promise<void> {
  document.documentElement.lang = language;
  // Every translated component re-renders on a change, even to the same language.
  if (i18next.language === language) return;
  await i18next.changeLanguage(language);
}

/** Before anyone has signed in. */
export function startingLanguage(): Language {
  return storedLanguage() ?? browserLanguage();
}

/** Follows the signed-in person's choice, or the browser's language until they make one. */
export async function followAccount(language: Language | null): Promise<void> {
  if (language !== null) {
    storeLanguage(language);
    await setLanguage(language);
  } else if (storedLanguage() !== undefined) {
    // Left by someone else who used this browser: this account hasn't chosen anything.
    storeLanguage(null);
    await setLanguage(browserLanguage());
  }
}

void i18next.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: { en: { translation: en }, ru: { translation: ru } },
  interpolation: { escapeValue: false },
  initAsync: false,
});
