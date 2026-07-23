/**
 * SPA entry: theme bootstrap, globals, and studio mount.
 */

import "./themes/index.css";
import { applyBandSkinBootstrap } from "./app/band-skin";
import { initAppearanceMode } from "./app/appearance-mode";
import { initMobileChrome } from "./app/mobile-chrome";
import { syncDefaultTeleprompterCopy } from "./app/rehearsal-state";
import { initStudioGlobals } from "./app/studio-globals";
import { mountStudio, navigateSPA } from "./app/studio-mount";
import { canChooseLocale, initializeLocale, t } from "./i18n";
import { createInitialRuntimeBranding } from "./app/theme-branding";

applyBandSkinBootstrap();
initAppearanceMode();
initMobileChrome();

const ENV = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
const SHOW_LANGUAGE_SELECTOR = canChooseLocale();
initializeLocale();
syncDefaultTeleprompterCopy();

const APP_TITLE = ENV.VITE_APP_TITLE || t("appTitleDefault");
const runtimeBranding = createInitialRuntimeBranding(ENV, t("topbarBrandDefault"));
const ROUTE_INDEX = ENV.VITE_ROUTE_INDEX || "/";

initStudioGlobals();

const studioMountOptions = {
  appTitle: APP_TITLE,
  routeIndex: ROUTE_INDEX,
  showLanguageSelector: SHOW_LANGUAGE_SELECTOR,
  runtimeBranding,
};

const remountStudio = () => void mountStudio(studioMountOptions);

(window as unknown as { __navigateSPA?: (url: string) => void }).__navigateSPA = (url: string) => {
  navigateSPA(url, remountStudio, ROUTE_INDEX);
};

void mountStudio(studioMountOptions);
