/**
 * Locale detection, `t()` lookup with interpolation, and list count helpers.
 */

import { en, es, type LocaleContent, type LocaleKey } from "./catalog";
import type { Locale } from "./types";

export type { LocaleContent, LocaleKey } from "./catalog";
export type { Locale } from "./types";

let currentLocale: Locale = "es";

const dictionaries: Record<Locale, LocaleContent> = {
  en,
  es,
};

export function setLocale(locale: Locale): void {
  currentLocale = locale;
  localStorage.setItem("studio-locale", locale);
}

export function getLocale(): Locale {
  return currentLocale;
}

export function detectInitialLocale(fallback: Locale = "es"): Locale {
  const saved = localStorage.getItem("studio-locale") as Locale;
  if (saved && (saved === "es" || saved === "en")) return saved;
  const nav = navigator.language.split("-")[0];
  if (nav === "es" || nav === "en") return nav as Locale;
  return fallback;
}

export function initializeLocale(fallback: Locale = "es"): Locale {
  currentLocale = detectInitialLocale(fallback);
  return currentLocale;
}

export function canChooseLocale(): boolean {
  return true;
}

function safeFallbackLabel(locale: Locale): string {
  return locale === "es" ? "Texto no disponible" : "Text unavailable";
}

function interpolate(template: string, replacements?: Record<string, string | number>): string {
  if (!replacements) return String(template);
  let s = String(template);
  for (const [k, v] of Object.entries(replacements)) {
    s = s.replaceAll(`{${k}}`, String(v));
  }
  return s;
}

export function t(key: LocaleKey, replacements?: Record<string, string | number>): string {
  const dict = dictionaries[currentLocale];
  if (typeof key !== "string" || !key.trim()) {
    return safeFallbackLabel(currentLocale);
  }
  const raw = (dict[key] as string) || safeFallbackLabel(currentLocale);
  return interpolate(raw, replacements);
}

export function listResultsCount(n: number): string {
  if (n === 0) return t("listCountZero");
  if (n === 1) return t("listCountOne");
  return t("listCountMany", { n });
}
