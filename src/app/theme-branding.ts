/**
 * Fetches runtime branding/theme from the API and applies CSS variables to the document.
 */

import { setRuntimeBrandingNames, setRuntimeActType } from "./runtime-branding-state";
import { fetchJson } from "../utils/http";
import { reapplyStoredAppearance } from "./appearance-mode";
import { API_SETTINGS, BAND_NAME } from "../config";
import type { ActType, BrandingSettings, ThemeCustom, ThemePreset } from "../types/studio";

const THEME_TOKEN_KEYS: Array<keyof ThemeCustom> = [
  "bg",
  "surface",
  "border",
  "text",
  "muted",
  "accent",
  "accent_dim",
  "wave",
];

/** Extra vars derived for elevated surfaces / inputs when applying a custom palette. */
const THEME_DERIVED_VARS = ["--surface-elevated", "--input-bg", "--border-strong"] as const;

const cssVarName = (key: keyof ThemeCustom): string =>
  key === "accent_dim" ? "--accent-dim" : `--${key}`;

const PRESET_THEME_VARS: Record<Exclude<ThemePreset, "dark" | "light" | "custom">, ThemeCustom> = {
  midnight: {
    bg: "#090b18",
    surface: "rgba(10, 16, 34, 0.94)",
    border: "rgba(122, 164, 255, 0.35)",
    text: "#e9f0ff",
    muted: "rgba(226, 236, 255, 0.84)",
    accent: "#3b82f6",
    accent_dim: "#1d4ed8",
    wave: "#1e3a8a",
  },
  sunset: {
    bg: "#1a0f0c",
    surface: "rgba(36, 16, 11, 0.94)",
    border: "rgba(255, 196, 161, 0.34)",
    text: "#fff3ea",
    muted: "rgba(255, 229, 207, 0.84)",
    accent: "#ef6c42",
    accent_dim: "#b13a20",
    wave: "#7f2d1b",
  },
  forest: {
    bg: "#08140e",
    surface: "rgba(10, 25, 18, 0.94)",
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
  actType: ActType;
};

export function createInitialRuntimeBranding(env: ImportMetaEnv, topbarDefault: string): RuntimeBranding {
  const bandName = BAND_NAME || "BAND";
  const brandTitle = (env.VITE_BRAND_TITLE || "").trim() || bandName || topbarDefault;
  setRuntimeBrandingNames(bandName, brandTitle);
  setRuntimeActType("band");
  return { bandName, brandTitle, actType: "band" };
}

export function parseThemeCustom(rawJson: string | undefined): ThemeCustom {
  const text = String(rawJson || "").trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const out: ThemeCustom = {};
    THEME_TOKEN_KEYS.forEach((key) => {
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

function clearThemeInlineOverrides(rootStyle: CSSStyleDeclaration): void {
  THEME_TOKEN_KEYS.forEach((key) => rootStyle.removeProperty(cssVarName(key)));
  THEME_DERIVED_VARS.forEach((name) => rootStyle.removeProperty(name));
}

function applyDerivedThemeVars(rootStyle: CSSStyleDeclaration, vars: ThemeCustom): void {
  if (vars.surface) {
    rootStyle.setProperty("--surface-elevated", vars.surface);
  }
  if (vars.bg) {
    rootStyle.setProperty("--input-bg", `color-mix(in srgb, ${vars.bg} 62%, black)`);
  }
  if (vars.border) {
    rootStyle.setProperty("--border-strong", vars.border);
  }
  if (vars.accent) {
    const rgb = hexToRgbChannels(vars.accent);
    if (rgb) {
      rootStyle.setProperty("--accent-rgb", rgb);
      rootStyle.setProperty("--focus-ring", `rgba(${rgb}, 0.35)`);
      rootStyle.setProperty("--accent-soft", `rgba(${rgb}, 0.12)`);
    }
  }
}

/** Parse #rgb / #rrggbb into "r, g, b" for CSS rgba(var(--accent-rgb), …). */
function hexToRgbChannels(hex: string): string | null {
  const raw = hex.trim().replace(/^#/, "");
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((c) => c + c)
          .join("")
      : raw;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  const n = Number.parseInt(full, 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

/** Apply saved or preview theme tokens to the document. */
export function applyThemePreset(preset: ThemePreset, custom: ThemeCustom = {}): void {
  const html = document.documentElement;
  const body = document.body;
  html.dataset.themePreset = preset;

  const rootStyle = html.style;
  clearThemeInlineOverrides(rootStyle);

  const usesStudioPalette = preset === "dark" || preset === "light";
  const vars: ThemeCustom =
    preset === "custom"
      ? custom
      : usesStudioPalette
        ? {}
        : PRESET_THEME_VARS[preset as keyof typeof PRESET_THEME_VARS];

  THEME_TOKEN_KEYS.forEach((key) => {
    const value = vars[key];
    if (value) rootStyle.setProperty(cssVarName(key), value);
  });

  if (!usesStudioPalette && Object.keys(vars).length > 0) {
    applyDerivedThemeVars(rootStyle, vars);
  }

  reapplyStoredAppearance();
}

function emojiFaviconDataUri(emoji: string): string {
  const safeEmoji = (emoji || "🎵").trim() || "🎵";
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='0.9em' font-size='90%'>${safeEmoji}</text></svg>`,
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
  branding.actType = settings.act_type === "solo" ? "solo" : "band";
  setRuntimeBrandingNames(branding.bandName, branding.brandTitle);
  setRuntimeActType(branding.actType);
  window.dispatchEvent(new CustomEvent("studio-branding-updated"));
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
    const settings = await fetchJson<BrandingSettings>(`${API_SETTINGS}/branding`, { credentials: "include" });
    applyRuntimeBranding(branding, settings);
  } catch {
    applyThemePreset("dark", {});
    applyFavicon({ favicon_emoji: "🎵", favicon_image_url: "" });
  }
}
