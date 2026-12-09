import { z } from "zod";

/** Languages the interface is translated into. A new one also needs its strings in the web app. */
export const LANGUAGES = ["en", "ru"] as const;
export const languageSchema = z.enum(LANGUAGES);
export type Language = z.infer<typeof languageSchema>;
