import { icon } from "../../utils/icons";
import { t } from "../../i18n";

export function ensureMobileTopbarChrome(): void {
  const start = document.querySelector(".topbar-start");
  if (!start) return;
  if (!document.getElementById("topbar-back")) {
    const back = document.createElement("button");
    back.type = "button";
    back.id = "topbar-back";
    back.className = "topbar-back-btn";
    back.hidden = true;
    back.setAttribute("aria-label", t("shellMobileBack"));
    back.innerHTML = icon("back", { size: 22 });
    start.insertBefore(back, start.firstChild);
  }
  const center = document.querySelector(".topbar-center");
  if (center && !document.getElementById("topbar-page-title")) {
    const title = document.createElement("span");
    title.id = "topbar-page-title";
    title.className = "topbar-page-title";
    title.hidden = true;
    center.appendChild(title);
  }
}

export function ensureTopbarLayout(): void {
  const topbar = document.querySelector(".topbar");
  const brand = document.getElementById("topbar-brand");
  if (!topbar || !brand || topbar.querySelector(".topbar-center")) return;

  const start = document.createElement("div");
  start.className = "topbar-start";
  const center = document.createElement("div");
  center.className = "topbar-center";
  const end = document.createElement("div");
  end.className = "topbar-end";

  const backBtn = document.getElementById("topbar-back");
  const menuToggle = document.getElementById("menu-toggle");
  const homeLink = document.getElementById("topbar-home-link");
  const tuner = document.getElementById("btn-topbar-tuner");
  if (backBtn) start.appendChild(backBtn);
  if (menuToggle) start.appendChild(menuToggle);
  if (homeLink) start.appendChild(homeLink);
  if (tuner) {
    tuner.classList.add("topbar-tuner-btn");
    start.appendChild(tuner);
  }

  const brandHost = brand.closest(".topbar-band-switch") ?? brand;
  center.appendChild(brandHost);
  if (!document.getElementById("topbar-page-title")) {
    const pageTitle = document.createElement("span");
    pageTitle.id = "topbar-page-title";
    pageTitle.className = "topbar-page-title";
    pageTitle.hidden = true;
    center.appendChild(pageTitle);
  }

  const legacyEnd = Array.from(topbar.children).find((node) => {
    if (!(node instanceof HTMLElement)) return false;
    if (node === menuToggle || node === tuner || node === brand || node === brandHost) return false;
    return (
      node.querySelector("#lang-select, #topbar-profile-link") != null || node.style.marginLeft === "auto"
    );
  }) as HTMLElement | undefined;

  if (legacyEnd) {
    while (legacyEnd.firstChild) end.appendChild(legacyEnd.firstChild);
    legacyEnd.remove();
  }

  topbar.replaceChildren(start, center, end);
  removeTopbarChromePreferences();
}

function removeTopbarChromePreferences(): void {
  document.querySelector(".topbar-end .appearance-toggle")?.remove();
  document.getElementById("lang-select")?.remove();
}

export function removeTopbarAppearanceToggle(): void {
  removeTopbarChromePreferences();
}

export function removeTopbarLocaleSelector(): void {
  document.getElementById("lang-select")?.remove();
}

export function ensureTopbarHomeButton(routeIndex: string): void {
  if (document.getElementById("topbar-home-link")) return;
  const menuToggle = document.getElementById("menu-toggle");
  const start = document.querySelector(".topbar-start");
  if (!menuToggle || !start) return;
  const link = document.createElement("a");
  link.id = "topbar-home-link";
  link.href = routeIndex;
  link.className = "btn btn-ghost btn-compact topbar-home-btn";
  link.setAttribute("aria-label", t("shellHomeTitle"));
  link.title = t("shellHomeTitle");
  link.innerHTML = icon("home");
  menuToggle.insertAdjacentElement("afterend", link);
}
