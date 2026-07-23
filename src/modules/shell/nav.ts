/** Mobile bottom tabs + drawer link active state. */

import { t } from "../../i18n";
import { setShellMenuOpen } from "./menu";

export function updateShellNavActiveState(routeIndex = "/"): void {
  const search = window.location.search || "";
  const view = new URLSearchParams(search).get("view") || "";
  const currentPath = search || routeIndex;

  document.querySelectorAll(".menu-link").forEach((link) => {
    const href = link.getAttribute("href") || "";
    link.classList.toggle("menu-link--active", currentPath === href);
  });

  document.querySelectorAll(".mobile-tab[data-tab-view]").forEach((el) => {
    const tabView = el.getAttribute("data-tab-view") || "";
    let active = false;
    if (tabView === "") {
      active = !view;
    } else if (tabView === "calendar") {
      active = view === "calendar" || view === "event";
    } else if (tabView === "songs") {
      active = view === "songs" || view === "song" || view === "scores";
    } else if (tabView === "setlists") {
      active = view === "setlists" || view === "setlist";
    }
    el.classList.toggle("mobile-tab--active", active);
  });
}

export function ensureMobileTabBar(routeIndex: string): void {
  if (document.getElementById("mobile-tab-bar")) return;
  const footer = document.querySelector(".app-footer");
  if (!footer) return;
  const nav = document.createElement("nav");
  nav.id = "mobile-tab-bar";
  nav.className = "mobile-tab-bar";
  nav.setAttribute("aria-label", t("shellMobileNavLabel"));
  nav.innerHTML = `
    <a class="mobile-tab" href="${routeIndex}" data-tab-view="">
      <span class="mobile-tab__icon" aria-hidden="true">🏠</span>
      <span class="mobile-tab__label">${t("menuIndex")}</span>
    </a>
    <a class="mobile-tab" href="/?view=calendar" data-tab-view="calendar">
      <span class="mobile-tab__icon" aria-hidden="true">📅</span>
      <span class="mobile-tab__label">${t("menuCalendar")}</span>
    </a>
    <a class="mobile-tab" href="/?view=songs" data-tab-view="songs">
      <span class="mobile-tab__icon" aria-hidden="true">🎵</span>
      <span class="mobile-tab__label">${t("menuSongs")}</span>
    </a>
    <a class="mobile-tab" href="/?view=setlists" data-tab-view="setlists">
      <span class="mobile-tab__icon" aria-hidden="true">📋</span>
      <span class="mobile-tab__label">${t("menuSetlists")}</span>
    </a>
    <button type="button" id="mobile-tab-more" class="mobile-tab" aria-label="${t("ariaOpenMenu")}">
      <span class="mobile-tab__icon" aria-hidden="true">☰</span>
      <span class="mobile-tab__label">${t("shellMobileTabMore")}</span>
    </button>
  `;
  footer.insertAdjacentElement("beforebegin", nav);
  document.getElementById("mobile-tab-more")?.addEventListener("click", () => setShellMenuOpen(true));
}
