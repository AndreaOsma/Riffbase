/**
 * Fetches runtime branding/theme from the API and applies CSS variables to the document.
 */

import { fetchJson } from "../utils/http";
import { API_SETTINGS, BAND_NAME } from "../config";
import type { BrandingSettings, ThemeCustom, ThemePreset } from "../types/studio";

const PRESET_THEME_VARS: Record<Exclude<ThemePreset, "dark" | "light" | "custom">, ThemeCustom> = {
  midnight: {
    bg: "#090b18",
    surface: "rgba(10, 16, 34, 0.86)",
    border: "rgba(122, 164, 255, 0.35)",
    text: "#e9f0ff",
    muted: "rgba(226, 236, 255, 0.84)",
    accent: "#3b82f6",
    accent_dim: "#1d4ed8",
    wave: "#1e3a8a",
  },
  sunset: {
    bg: "#1a0f0c",
    surface: "rgba(36, 16, 11, 0.84)",
    border: "rgba(255, 196, 161, 0.34)",
    text: "#fff3ea",
    muted: "rgba(255, 229, 207, 0.84)",
    accent: "#ef6c42",
    accent_dim: "#b13a20",
    wave: "#7f2d1b",
  },
  forest: {
    bg: "#08140e",
    surface: "rgba(10, 25, 18, 0.86)",
    border: "rgba(162, 219, 176, 0.32)",
    text: "#eaf9ee",
    muted: "rgba(213, 245, 223, 0.84)",
    accent: "#2e9f62",
    accent_dim: "#1f6e44",
    wave: "#15573a",
  },
};

export type RuntimeBranding = {
  bandName: string;
  brandTitle: string;
};

export function createInitialRuntimeBranding(env: ImportMetaEnv, topbarDefault: string): RuntimeBranding {
  const bandName = BAND_NAME || "BAND";
  return {
    bandName,
    brandTitle: (env.VITE_BRAND_STUDIO_TITLE || "").trim() || bandName || topbarDefault,
  };
}

export function parseThemeCustom(rawJson: string | undefined): ThemeCustom {
  const text = String(rawJson || "").trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const out: ThemeCustom = {};
    const keys: Array<keyof ThemeCustom> = ["bg", "surface", "border", "text", "muted", "accent", "accent_dim", "wave"];
    keys.forEach((key) => {
      const value = parsed[key];
      if (typeof value === "string" && value.trim()) {
        out[key] = value.trim();
      }
    });
    return out;
  } catch {
    return {};
  }
}

export function applyThemePreset(preset: ThemePreset, custom: ThemeCustom = {}): void {
  const body = document.body;
  body.dataset.theme = preset === "light" ? "light" : "dark";
  const rootStyle = document.documentElement.style;
  const keys: Array<keyof ThemeCustom> = ["bg", "surface", "border", "text", "muted", "accent", "accent_dim", "wave"];
  const cssVarName = (key: keyof ThemeCustom) => (key === "accent_dim" ? "--accent-dim" : `--${key}`);
  keys.forEach((key) => rootStyle.removeProperty(cssVarName(key)));
  const vars =
    preset === "custom" ? custom : preset === "dark" || preset === "light" ? {} : PRESET_THEME_VARS[preset];
  keys.forEach((key) => {
    const value = vars[key];
    if (value) rootStyle.setProperty(cssVarName(key), value);
  });
}

function emojiFaviconDataUri(emoji: string): string {
  const safeEmoji = (emoji || "🎵").trim() || "🎵";
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='0.9em' font-size='90%'>${safeEmoji}</text></svg>`
  )}`;
}

export function applyFavicon(settings: BrandingSettings): void {
  const href = (settings.favicon_image_url || "").trim() || emojiFaviconDataUri(settings.favicon_emoji || "🎵");
  const ensureLink = (selector: string, rel: string) => {
    let link = document.head.querySelector(selector) as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement("link");
      link.rel = rel;
      document.head.appendChild(link);
    }
    link.href = href;
  };
  ensureLink("link[rel='icon']", "icon");
  ensureLink("link[rel='shortcut icon']", "shortcut icon");
}

export function applyRuntimeBranding(branding: RuntimeBranding, settings: BrandingSettings): void {
  branding.bandName = (settings.band_name || "").trim() || BAND_NAME || "BAND";
  branding.brandTitle = (settings.brand_title || "").trim() || branding.bandName;
  const topbarBrand = document.getElementById("topbar-brand");
  if (topbarBrand) topbarBrand.textContent = branding.brandTitle;
  const dashboardBandName = document.getElementById("dashboard-band-name");
  if (dashboardBandName) dashboardBandName.textContent = branding.bandName;
  const preset = (settings.theme_preset || "dark") as ThemePreset;
  const customTheme = settings.theme_custom || parseThemeCustom(settings.theme_custom_json);
  applyThemePreset(preset, customTheme);
  applyFavicon(settings);
}

export async function refreshBrandingFromServer(branding: RuntimeBranding): Promise<void> {
  try {
    const settings = await fetchJson<BrandingSettings>(`${API_SETTINGS}/branding`, { credentials: "same-origin" });
    applyRuntimeBranding(branding, settings);
  } catch {
    applyThemePreset("dark", {});
    applyFavicon({ favicon_emoji: "🎵", favicon_image_url: "" });
  }
}
