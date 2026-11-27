import { useCallback } from "react";

import { useSettings } from "../stores/settings";
import { type Messages, messages } from "./messages";

export type Language = keyof typeof messages;

export const LANGUAGES: { value: Language; label: string }[] = [
  { value: "en", label: "English" },
  { value: "es", label: "Español" },
];

export const DEFAULT_LANGUAGE: Language = "en";

export function isLanguage(value: unknown): value is Language {
  return LANGUAGES.some((language) => language.value === value);
}

/** Every message key, as `namespace.key` (e.g. `"connection.title"`) */
export type MessageKey = {
  [N in keyof Messages]: `${N & string}.${keyof Messages[N] & string}`;
}[keyof Messages];

/** Values for the `{placeholders}` of a message */
export type MessageParams = Record<string, string | number>;

export type Translate = (key: MessageKey, params?: MessageParams) => string;

/** Message in that language, with its `{placeholders}` filled in. Falls back to English, then to the key */
export function translate(language: Language, key: MessageKey, params?: MessageParams): string {
  const dot = key.indexOf(".");
  const namespace = key.slice(0, dot);
  const name = key.slice(dot + 1);
  const lookup = (lang: Language) =>
    (messages[lang] as Record<string, Record<string, string> | undefined>)[namespace]?.[name];
  const template = lookup(language) ?? lookup(DEFAULT_LANGUAGE) ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, param: string) => (param in params ? String(params[param]) : match));
}

/** The chosen language (English until the user picks one) */
export function currentLanguage(): Language {
  return useSettings.getState().language ?? DEFAULT_LANGUAGE;
}

/**
 * Translates in the current language. For code outside components (toasts, confirmations,
 * stores); components use `useT()` so they re-render when the language changes.
 */
export const t: Translate = (key, params) => translate(currentLanguage(), key, params);

/** `t` for components: re-renders the component when the language changes */
export function useT(): Translate {
  const language = useSettings((s) => s.language ?? DEFAULT_LANGUAGE);
  return useCallback((key, params) => translate(language, key, params), [language]);
}

/** BCP 47 locale for dates and numbers (`toLocaleDateString`, `Intl`) in the current language */
export function currentLocale(language: Language = currentLanguage()): string {
  return language === "es" ? "es" : "en-US";
}
