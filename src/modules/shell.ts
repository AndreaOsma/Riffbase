/**
 * Application chrome: top nav, mobile menu, panel container, and language switcher.
 */

import { t, getLocale, setLocale } from "../i18n";
import type { Locale } from "../i18n/types";
import { getAppCopyrightLine } from "../config";

/**
 * Renders the main app chrome (top bar + slide-out navigation).
 */
export const renderShell = (
  container: HTMLElement, 
  title: string, 
  BRAND_STUDIO_TITLE: string, 
  APP_TITLE: string, 
  ROUTE_INDEX: string, 
  SHOW_LANGUAGE_SELECTOR: boolean,
  HIDE_SCORES_MODULE: boolean
) => {
  document.title = `${title} — ${APP_TITLE}`;
  
  container.innerHTML = `
    <div class="topbar">
      <button id="menu-toggle" class="menu-toggle" aria-label="${t("ariaOpenMenu")}" aria-expanded="false" aria-controls="menu-panel">☰</button>
      <strong id="topbar-brand">${BRAND_STUDIO_TITLE}</strong>
      ${SHOW_LANGUAGE_SELECTOR ? `
        <label style="margin-left:auto;display:flex;align-items:center;gap:.35rem;font-size:.78rem">
          <span>${t("shellLangLabel")}</span>
          <select id="lang-select">
            <option value="es">ES</option>
            <option value="en">EN</option>
          </select>
        </label>` : ""}
    </div>
    <nav id="menu-panel" class="menu-panel" hidden>
      <a class="menu-link" href="${ROUTE_INDEX}">${t("menuIndex")}</a>
      <a class="menu-link" href="/?view=calendar">${t("menuCalendar")}</a>
      <a class="menu-link" href="/?view=songs">${t("menuSongs")}</a>
      <a class="menu-link" href="/?view=setlists">${t("menuSetlists")}</a>
      <a class="menu-link" href="/?view=albums">${t("menuAlbums")}</a>
      <a class="menu-link" href="/?view=sessions">${t("menuSessions")}</a>
      <div class="menu-section" role="group" aria-label="${t("menuToolsSection")}">
        <div class="menu-section-title">${t("menuToolsSection")}</div>
        <a class="menu-link" href="/?view=tools">${t("menuTools")}</a>
        <a class="menu-link" href="/?view=socials">${t("menuSocials")}</a>
        <a class="menu-link" href="/?view=videoclips">${t("menuVideoclips")}</a>
      </div>
      <a class="menu-link" href="/?view=settings">${t("menuSettings")}</a>
    </nav>
    <main id="main-content" style="padding: 1.5rem 0; animation: fadeIn 0.3s ease-out;"></main>
    <div id="global-waveform" style="display:none;"></div>
    <div class="transport-dock" style="display:none; position:fixed; bottom:0; left:0; right:0; z-index:9999; background:rgba(0,0,0,0.8); backdrop-filter:blur(10px); padding:0.75rem 1.5rem; border-top:1px solid var(--border); align-items:center; gap:1.5rem;">
      <div style="flex:1;">
        <span id="dock-song" style="font-weight:700; font-size:0.9rem; color:white; display:block;">...</span>
        <span id="dock-rec" style="font-size:0.7rem; color:var(--muted);"></span>
      </div>
      <div style="display:flex; align-items:center; gap:1rem;">
        <span id="dock-time" style="font-family:ui-monospace, monospace; font-size:0.8rem;">0:00</span>
        <button id="dock-play" class="btn btn-primary" style="border-radius:50%; width:40px; height:40px; padding:0; display:flex; align-items:center; justify-content:center; font-size:1.2rem;">▶</button>
      </div>
      <div style="display:flex; align-items:center; gap:0.5rem;">
        <button id="dock-zoom-out" class="btn btn-ghost btn-compact">− Z</button>
        <span id="dock-zoom" style="font-size:0.75rem; min-width:35px; text-align:center;">100%</span>
        <button id="dock-zoom-in" class="btn btn-ghost btn-compact">+ Z</button>
      </div>
    </div>
    <footer class="app-footer" role="contentinfo">
      <p id="app-footer-copy" class="app-footer__text"></p>
    </footer>
  `;

  const footerCopy = document.getElementById("app-footer-copy");
  if (footerCopy) footerCopy.textContent = getAppCopyrightLine();

  // Hamburger menu toggle
  const menuToggle = document.getElementById("menu-toggle");
  const menuPanel = document.getElementById("menu-panel");
  const closeMenu = () => {
    if (!menuPanel) return;
    menuPanel.setAttribute("hidden", "");
    menuToggle?.setAttribute("aria-expanded", "false");
  };
  
  menuToggle?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!menuPanel) return;
    const willOpen = menuPanel.hasAttribute("hidden");
    menuPanel.toggleAttribute("hidden");
    menuToggle?.setAttribute("aria-expanded", willOpen ? "true" : "false");
  });

  // Close menu when clicking outside
  document.addEventListener("click", (e) => {
    if (menuPanel && !menuPanel.hasAttribute("hidden") && !menuPanel.contains(e.target as Node) && e.target !== menuToggle) {
      closeMenu();
    }
  });
  document.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Escape") closeMenu();
  });

  // Locale selector
  if (SHOW_LANGUAGE_SELECTOR) {
    const ls = document.getElementById("lang-select") as HTMLSelectElement;
    if (ls) {
      ls.value = getLocale();
      ls.addEventListener("change", () => {
        setLocale(ls.value as Locale);
        window.location.reload();
      });
    }
  }

  return document.getElementById("main-content")!;
};
