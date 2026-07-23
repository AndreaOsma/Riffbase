/**
 * Day / night / auto appearance for studio (body[data-theme]).
 */

import { t } from "../i18n";

export type AppearanceMode = "day" | "night" | "auto";

/** Markup for ☀️ / 🌙 / 🌘 toggle (bind with bindAppearanceToggle). */
export function appearanceToggleMarkup(className = "appearance-toggle"): string {
  return `<div class="${className}" role="group" aria-label="${t("shellAppearanceLabel")}">
    <button type="button" class="appearance-toggle__btn" data-appearance="day" aria-pressed="false" title="${t("shellAppearanceDay")}">☀️</button>
    <button type="button" class="appearance-toggle__btn" data-appearance="night" aria-pressed="false" title="${t("shellAppearanceNight")}">🌙</button>
    <button type="button" class="appearance-toggle__btn" data-appearance="auto" aria-pressed="false" title="${t("shellAppearanceAuto")}">🌘</button>
  </div>`;
}

const STORAGE_KEY = "studio-appearance";

function storedMode(): AppearanceMode {
  const raw = (localStorage.getItem(STORAGE_KEY) || "").trim().toLowerCase();
  if (raw === "day" || raw === "night" || raw === "auto") return raw;
  return "night";
}

function systemPrefersLight(): boolean {
  return window.matchMedia("(prefers-color-scheme: light)").matches;
}

export function resolvedAppearanceTheme(): "light" | "dark" {
  const mode = storedMode();
  if (mode === "day") return "light";
  if (mode === "night") return "dark";
  return systemPrefersLight() ? "light" : "dark";
}

export function getAppearanceMode(): AppearanceMode {
  return storedMode();
}

export function applyAppearanceTheme(theme: "light" | "dark"): void {
  document.body.dataset.theme = theme;
  document.documentElement.dataset.appearanceMode = storedMode();
  document.documentElement.dataset.appearanceResolved = theme;
  syncAppearanceToggleUi();
  void import("./mobile-chrome").then(({ syncThemeColorMeta }) => syncThemeColorMeta());
}

/** Re-apply stored day/night/auto (call after branding/theme preset updates). */
export function reapplyStoredAppearance(): void {
  applyAppearanceTheme(resolvedAppearanceTheme());
}

export function setAppearanceMode(mode: AppearanceMode): void {
  localStorage.setItem(STORAGE_KEY, mode);
  reapplyStoredAppearance();
  window.dispatchEvent(new CustomEvent("studio-appearance-changed", { detail: { mode } }));
}

/**
 * Only when the user explicitly saves theme preset light/dark in Ajustes.
 * Does not run on background branding refresh (would erase day/auto choice).
 */
export function syncAppearanceFromThemePreset(preset: string): void {
  const p = preset.trim().toLowerCase();
  if (p === "light") setAppearanceMode("day");
  else if (p === "dark") setAppearanceMode("night");
}

export function syncAppearanceToggleUi(): void {
  const mode = storedMode();
  document.querySelectorAll<HTMLButtonElement>("[data-appearance]").forEach((btn) => {
    const active = btn.dataset.appearance === mode;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
}

let mediaBound = false;

export function initAppearanceMode(): void {
  reapplyStoredAppearance();
  if (!mediaBound) {
    mediaBound = true;
    window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => {
      if (storedMode() === "auto") reapplyStoredAppearance();
    });
    window.addEventListener("storage", (ev) => {
      if (ev.key === STORAGE_KEY) reapplyStoredAppearance();
    });
    window.addEventListener("studio-appearance-changed", () => reapplyStoredAppearance());
  }
}

export function bindAppearanceToggle(root: ParentNode = document): void {
  root.querySelectorAll<HTMLButtonElement>("[data-appearance]").forEach((btn) => {
    if (btn.dataset.appearanceBound === "1") return;
    btn.dataset.appearanceBound = "1";
    btn.addEventListener("click", () => {
      const mode = btn.dataset.appearance as AppearanceMode;
      if (mode === "day" || mode === "night" || mode === "auto") setAppearanceMode(mode);
    });
  });
  syncAppearanceToggleUi();
}
