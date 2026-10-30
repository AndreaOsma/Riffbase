/** Mobile bottom tabs + drawer link active state. */

import { icon } from "../../utils/icons";
import { t } from "../../i18n";
import { setShellMenuOpen } from "./menu";

export function updateShellNavActiveState(routeIndex = "/"): void {
  const search = window.location.search || "";
  const view = new URLSearchParams(search).get("view") || "";
  const currentPath = search || routeIndex;

  // Compare by view, not raw URL (location.search is "?view=x", hrefs are "/?view=x" — they
  // never matched, so the drawer never showed where you are). Detail views light their section.
  const SECTION_OF: Record<string, string> = {
    song: "songs", scores: "songs", setlist: "setlists", event: "calendar", album: "albums",
    session: "sessions", member: "members", "performance-order": "setlists",
  };
  const params = new URLSearchParams(search);
  const currentSection = SECTION_OF[view] ?? (view || (params.has("song") || params.has("score_setlist") ? "songs" : ""));
  document.querySelectorAll(".menu-link").forEach((link) => {
    const href = link.getAttribute("href") || "";
    if (!href || href === "#") return;
    const linkView = new URL(href, window.location.origin).searchParams.get("view") || "";
    const current = linkView === currentSection && (linkView !== "" || currentPath === routeIndex || !search);
    link.classList.toggle("menu-link--active", current);
    if (current) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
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
    if (active) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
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
      <span class="mobile-tab__icon" aria-hidden="true">${icon("home", { size: 22 })}</span>
      <span class="mobile-tab__label">${t("menuIndex")}</span>
    </a>
    <a class="mobile-tab" href="/?view=calendar" data-tab-view="calendar">
      <span class="mobile-tab__icon" aria-hidden="true">${icon("calendar", { size: 22 })}</span>
      <span class="mobile-tab__label">${t("menuCalendar")}</span>
    </a>
    <a class="mobile-tab" href="/?view=songs" data-tab-view="songs">
      <span class="mobile-tab__icon" aria-hidden="true">${icon("music", { size: 22 })}</span>
      <span class="mobile-tab__label">${t("menuSongs")}</span>
    </a>
    <a class="mobile-tab" href="/?view=setlists" data-tab-view="setlists">
      <span class="mobile-tab__icon" aria-hidden="true">${icon("setlist", { size: 22 })}</span>
      <span class="mobile-tab__label">${t("menuSetlists")}</span>
    </a>
    <button type="button" id="mobile-tab-more" class="mobile-tab" aria-label="${t("ariaOpenMenu")}">
      <span class="mobile-tab__icon" aria-hidden="true">${icon("menu", { size: 22 })}</span>
      <span class="mobile-tab__label">${t("shellMobileTabMore")}</span>
    </button>
  `;
  footer.insertAdjacentElement("beforebegin", nav);
  document.getElementById("mobile-tab-more")?.addEventListener("click", () => setShellMenuOpen(true));
}
