import { icon } from "../../utils/icons";
import { t } from "../../i18n";
import { getAppFooterCopyrightHtml, SAAS_PORTAL_ENABLED } from "../../config";
import { buildTunerControlsHtml, buildTunerDisplayHtml } from "../../utils/tuner-ui";

export function buildInitialShellMarkup(
  BRAND_TITLE: string,
  ROUTE_INDEX: string,
  authMethod?: string,
): string {
  return `
      <a class="skip-link" href="#main-content">${t("shellSkipToContent")}</a>
      <div class="topbar">
        <div class="topbar-start">
          <button type="button" id="topbar-back" class="topbar-back-btn" hidden aria-label="${t("shellMobileBack")}">${icon("back", { size: 22 })}</button>
          <button id="menu-toggle" class="menu-toggle" aria-label="${t("ariaOpenMenu")}" aria-expanded="false" aria-controls="menu-panel">${icon("menu")}</button>
          <a id="topbar-home-link" class="btn btn-ghost btn-compact topbar-home-btn" href="${ROUTE_INDEX}" aria-label="${t("shellHomeTitle")}" title="${t("shellHomeTitle")}">${icon("home")}</a>
          <button type="button" id="btn-topbar-tuner" class="btn btn-ghost btn-compact topbar-tuner-btn" title="${t("shellTunerTitle")}" aria-label="${t("shellTunerTitle")}">${icon("guitar")}</button>
        </div>
        <div class="topbar-center">
          <strong id="topbar-brand">${BRAND_TITLE}</strong>
          <span id="topbar-page-title" class="topbar-page-title" hidden></span>
        </div>
        <div class="topbar-end">
          <a id="topbar-profile-link" href="#" style="display:none; width:28px; height:28px; border-radius:50%; background:var(--accent); color:#000; font-size:0.68rem; font-weight:800; align-items:center; justify-content:center; text-decoration:none; flex-shrink:0;" title="Mi perfil"></a>
        </div>
      </div>
      <div id="menu-overlay" class="menu-overlay" hidden aria-hidden="true">
        <nav id="menu-panel" class="menu-panel" role="dialog" aria-modal="true" aria-label="${t("menuNavTitle")}">
          <div class="menu-panel__head">
            <span class="menu-panel__title">${t("menuNavTitle")}</span>
            <button type="button" class="btn btn-ghost btn-compact menu-panel__close" data-menu-close aria-label="${t("ariaCloseMenu")}">${icon("close")}</button>
          </div>
          <div class="menu-panel__body">
            <a class="menu-link" href="${ROUTE_INDEX}">${t("menuIndex")}</a>
            <a class="menu-link" href="/?view=calendar">${t("menuCalendar")}</a>
            <a class="menu-link" href="/?view=songs">${t("menuSongs")}</a>
            <a class="menu-link" href="/?view=setlists">${t("menuSetlists")}</a>
            <a class="menu-link" href="/?view=albums">${t("menuAlbums")}</a>
            <a class="menu-link" href="/?view=lore">${t("menuLore")}</a>
            <a class="menu-link" href="/?view=sessions">${t("menuSessions")}</a>
            <a class="menu-link" href="/?view=tasks">${t("menuTasks")}</a>
            <a class="menu-link" href="/?view=gear">${t("menuGear")}</a>
            <a class="menu-link" href="/?view=places">${t("menuPlaces")}</a>
            <div class="menu-section" role="group" aria-label="${t("menuToolsSection")}">
              <div class="menu-section-title">${t("menuToolsSection")}</div>
              <a class="menu-link" href="/?view=tools">${t("menuTools")}</a>
              <a class="menu-link" href="/?view=socials">${t("menuSocials")}</a>
              <a class="menu-link" href="/?view=videoclips">${t("menuVideoclips")}</a>
            </div>
            <a class="menu-link" href="/?view=settings">${t("menuSettings")}</a>
            ${SAAS_PORTAL_ENABLED ? `<a class="menu-link" href="/?view=organization">${t("menuOrganization")}</a>` : ""}
            ${authMethod === "native" ? `<a id="btn-nav-logout" class="menu-link menu-link--logout" href="#">${t("authLogoutBtn")}</a>` : ""}
          </div>
        </nav>
        <button type="button" class="menu-overlay__backdrop" data-menu-close tabindex="-1" aria-label="${t("ariaCloseMenu")}"></button>
      </div>
      <main id="main-content" tabindex="-1" style="padding: 1.5rem 0; animation: fadeIn 0.3s ease-out; min-height: 80vh;"></main>
      <div id="global-waveform" style="display:none;"></div>
      <div id="persistent-player-dock-wrapper"></div>
      <div id="tuner-overlay" class="tuner-overlay-shell tuner-root" data-tuner-variant="overlay" hidden>
        <button type="button" id="btn-close-tuner" class="btn btn-ghost" style="position:absolute; top:20px; right:20px; font-size:1.5rem;" aria-label="${t("perfExit")}">${icon("close", { size: 24 })}</button>
        <div style="width:min(520px,100%); display:flex; flex-direction:column; align-items:center; gap:1rem;">
          <h2 style="margin:0; font-size:1rem; color:var(--muted); letter-spacing:0.06em;">${t("shellTunerTitle")}</h2>
          ${buildTunerControlsHtml("overlay")}
          ${buildTunerDisplayHtml()}
          <button type="button" data-tuner-mic class="btn btn-primary">${t("tunerOn")}</button>
        </div>
      </div>
      <nav id="mobile-tab-bar" class="mobile-tab-bar" aria-label="${t("shellMobileNavLabel")}">
        <a class="mobile-tab" href="${ROUTE_INDEX}" data-tab-view="">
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
      </nav>
      <footer class="app-footer" role="contentinfo">
        <p id="app-footer-copy" class="app-footer__text">${getAppFooterCopyrightHtml()}</p>
      </footer>
    `;
}
