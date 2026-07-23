/**
 * Mobile viewport class, system theme-color, and compact top bar (title + back).
 */

import { resolvedAppearanceTheme } from "./appearance-mode";
import { t } from "../i18n";

const MOBILE_MQ = "(max-width: 720px)";

export function isTouchViewport(): boolean {
  return window.matchMedia(MOBILE_MQ).matches;
}

export function syncThemeColorMeta(): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) return;
  const light = resolvedAppearanceTheme() === "light";
  meta.content = light ? "#f4f4f5" : "#0a0f1a";
}

export function initMobileChrome(): void {
  const applyViewportClass = () => {
    document.documentElement.classList.toggle("touch-viewport", isTouchViewport());
  };
  applyViewportClass();
  window.matchMedia(MOBILE_MQ).addEventListener("change", applyViewportClass);
  syncThemeColorMeta();
  window.addEventListener("studio-appearance-changed", syncThemeColorMeta);
}

function isDashboardRoute(): boolean {
  const qs = new URLSearchParams(window.location.search);
  if (qs.get("view")) return false;
  if (qs.get("song") || qs.get("score_setlist") || qs.get("score_event")) return false;
  return true;
}

/** Update sticky header for phone/tablet narrow layout. */
export function updateMobileTopbar(pageTitle: string, routeIndex = "/"): void {
  const brand = document.getElementById("topbar-brand");
  const titleEl = document.getElementById("topbar-page-title");
  const back = document.getElementById("topbar-back") as HTMLButtonElement | null;
  if (!brand || !titleEl || !back) return;

  const touch = isTouchViewport();
  const home = isDashboardRoute();

  if (!touch) {
    brand.hidden = false;
    titleEl.hidden = true;
    back.hidden = true;
    document.querySelector(".topbar")?.classList.remove("topbar--subpage");
    return;
  }

  document.querySelector(".topbar")?.classList.toggle("topbar--subpage", !home);

  if (home) {
    brand.hidden = false;
    titleEl.hidden = true;
    back.hidden = true;
  } else {
    brand.hidden = true;
    titleEl.textContent = pageTitle;
    titleEl.hidden = false;
    back.hidden = false;
  }

  if (back.dataset.bound !== "1") {
    back.dataset.bound = "1";
    back.addEventListener("click", () => {
      if (window.history.length > 1) {
        window.history.back();
        return;
      }
      window.location.href = routeIndex;
    });
  }
}

export function bindMobileTopbarBackLabel(): void {
  const back = document.getElementById("topbar-back");
  if (back) back.setAttribute("aria-label", t("shellMobileBack"));
}
