import { bindAppearanceToggle } from "../../app/appearance-mode";
import { bindMobileTopbarBackLabel, updateMobileTopbar } from "../../app/mobile-chrome";
import { buildInitialShellMarkup } from "./markup";
import { renderPersistentDock } from "./dock";
import { setupGlobalShellEvents } from "./events";
import { ensureMobileTabBar, updateShellNavActiveState } from "./nav";
import {
  ensureMobileTopbarChrome,
  ensureTopbarHomeButton,
  ensureTopbarLayout,
  removeTopbarAppearanceToggle,
  removeTopbarLocaleSelector,
} from "./topbar";
import { initBandSwitcher, initProfileLink } from "./profile";
import { initFeedbackWidget } from "./feedback-widget";
import { startHealthWatch } from "../../utils/health-watch";

export const renderShell = (
  container: HTMLElement,
  title: string,
  BRAND_TITLE: string,
  APP_TITLE: string,
  ROUTE_INDEX: string,
  _SHOW_LANGUAGE_SELECTOR: boolean,
  _HIDE_SCORES_MODULE: boolean,
  authMethod?: string,
) => {
  document.title = `${title} — ${APP_TITLE}`;

  let mainContent = document.getElementById("main-content");

  if (!document.getElementById("topbar-brand")) {
    container.innerHTML = buildInitialShellMarkup(BRAND_TITLE, ROUTE_INDEX, authMethod);
    setupGlobalShellEvents();
    bindAppearanceToggle(container);
    void initProfileLink();
    void initBandSwitcher();
    initFeedbackWidget();
    startHealthWatch();
    mainContent = document.getElementById("main-content");
  }

  ensureTopbarLayout();
  ensureMobileTopbarChrome();
  ensureTopbarHomeButton(ROUTE_INDEX);
  removeTopbarAppearanceToggle();
  removeTopbarLocaleSelector();
  bindAppearanceToggle(document);

  const dockWrapper = document.getElementById("persistent-player-dock-wrapper");
  if (dockWrapper) {
    renderPersistentDock(dockWrapper);
  }

  const tunerBtn = document.getElementById("btn-topbar-tuner");
  if (tunerBtn) {
    (tunerBtn as HTMLButtonElement).onclick = () => {
      (window as unknown as { __openTunerOverlay?: () => void }).__openTunerOverlay?.();
    };
  }
  const closeTunerBtn = document.getElementById("btn-close-tuner");
  if (closeTunerBtn) {
    (closeTunerBtn as HTMLButtonElement).onclick = () => {
      (window as unknown as { __closeTunerOverlay?: () => void }).__closeTunerOverlay?.();
    };
  }

  ensureMobileTabBar(ROUTE_INDEX);
  updateShellNavActiveState(ROUTE_INDEX);
  bindMobileTopbarBackLabel();
  updateMobileTopbar(title, ROUTE_INDEX);

  return mainContent!;
};
