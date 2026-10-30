/**
 * SPA mount: auth gate, shell, link interception, and view dispatch.
 */

import { focusNewPage } from "../utils/route-a11y";
import { applyBandSkin } from "./band-skin";
import {
  applyPersistedScoreZoom,
  ensureContextMenuUnlocked,
  resetStudioTransientUi,
} from "./studio-bootstrap";
import { refreshBrandingFromServer, type createInitialRuntimeBranding } from "./theme-branding";
import { isMaintenancePageActive } from "./maintenance-page";
import { dispatchSpaRoute } from "./spa-router";
import { checkAuth } from "./studio-auth";
import { purgeStudioPwaCaches, renderStudioBootError } from "./studio-globals";
import { closeShellMenu, renderShell, updateShellNavActiveState } from "../modules/shell";
import { API_RUNTIME_FEATURES } from "../config";
import { t } from "../i18n";
import { initCommandPalette } from "../utils/command-palette";
import { showToast } from "../utils/toast";
import { fetchJson } from "../utils/http";
import { isHttpError, maybeRenderMaintenanceForHttp } from "../utils/http-errors";
import { readSessionState } from "../utils/session-storage";

const STALE_RECOVER_KEY = "studio-stale-recover";

export type StudioMountOptions = {
  appTitle: string;
  routeIndex: string;
  showLanguageSelector: boolean;
  runtimeBranding: ReturnType<typeof createInitialRuntimeBranding>;
};

let _paletteInitialized = false;
let _spaLinksBound = false;

function deferAfterFirstPaint(fn: () => void, timeoutMs = 4000): void {
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(() => fn(), { timeout: timeoutMs });
  } else {
    window.setTimeout(fn, 800);
  }
}

function bindSpaLinkNavigation(remount: () => void, routeIndex: string): void {
  if (_spaLinksBound) return;
  document.addEventListener("click", (e: MouseEvent) => {
    const target = e.target as HTMLElement;
    const link = target.closest("a");
    if (!link?.href) return;
    const url = new URL(link.href);
    if (
      url.origin === window.location.origin &&
      !link.hasAttribute("download") &&
      link.target !== "_blank" &&
      !link.getAttribute("href")?.startsWith("#")
    ) {
      e.preventDefault();
      navigateSPA(link.href, remount, routeIndex);
    }
  });
  window.addEventListener("popstate", () => {
    void remount();
    focusNewPage();
  });
  _spaLinksBound = true;
}

export function navigateSPA(url: string, remount: () => void, routeIndex: string): void {
  const targetUrl = new URL(url, window.location.origin);
  if (window.location.href === targetUrl.href) return;
  window.history.pushState({}, "", targetUrl.href);
  void remount();
  closeShellMenu();
  focusNewPage();
  updateShellNavActiveState(routeIndex);
  void import("./mobile-chrome").then(({ updateMobileTopbar }) => {
    const shellTitle = document.title.replace(/\s*—\s*.+$/, "").trim();
    updateMobileTopbar(shellTitle || t("menuDashboard"), routeIndex);
  });
}

export async function mountStudio(options: StudioMountOptions): Promise<void> {
  const { appTitle, routeIndex, showLanguageSelector, runtimeBranding } = options;

  const remount = () => void mountStudio(options);

  try {
    sessionStorage.removeItem(STALE_RECOVER_KEY);
    const app_el = document.getElementById("app");
    if (app_el) app_el.classList.remove("boot-pending");
    ensureContextMenuUnlocked();
    resetStudioTransientUi();

    if (!_paletteInitialized) {
      initCommandPalette();
      _paletteInitialized = true;
    }

    if (!app_el) throw new Error("missing #app");

    const qsPrefetch = new URLSearchParams(window.location.search);
    const prefetchDashboard =
      !qsPrefetch.get("view") &&
      !qsPrefetch.get("song") &&
      !qsPrefetch.get("score_setlist") &&
      !qsPrefetch.get("score_event")
        ? import("../modules/dashboard-home")
        : null;

    const runtimePromise = fetchJson<{
      band_skin?: string;
      native_auth_enabled?: boolean;
      module_visibility?: { hide_scores?: boolean };
    }>(API_RUNTIME_FEATURES, { credentials: "include" }).catch(() => null);

    const [runtimeForAuth, authMethod] = await Promise.all([
      runtimePromise,
      runtimePromise.then((runtime) => checkAuth(app_el, remount, runtime)),
    ]);
    if (isMaintenancePageActive()) return;
    if (authMethod === null) return;

    deferAfterFirstPaint(() => {
      void import("../services/transcription-background").then(({ resumeTranscriptionFromStorage }) => {
        resumeTranscriptionFromStorage();
      });
      void import("./appearance-mode").then(({ syncAppearanceFromServer }) => {
        void syncAppearanceFromServer();
      });
    });

    const qs = new URLSearchParams(window.location.search);
    const sid_param = qs.get("song");
    const arrangementParam = qs.get("arrangement");
    const trackParam = qs.get("track");
    const scoreSetlistParam = qs.get("score_setlist");
    const scoreEventParam = qs.get("score_event");
    const scoreIdxParam = Number.parseInt(qs.get("score_idx") || "", 10);
    const scoreIdx = Number.isFinite(scoreIdxParam) && scoreIdxParam >= 0 ? scoreIdxParam : 0;

    const session = readSessionState();
    applyPersistedScoreZoom(session);
    void refreshBrandingFromServer(runtimeBranding);

    const runtime = runtimeForAuth;
    if (runtime?.band_skin) {
      applyBandSkin(runtime.band_skin);
    }
    const hideScoresModule = !!runtime?.module_visibility?.hide_scores;

    const runShell = (title: string) =>
      renderShell(
        app_el,
        title,
        runtimeBranding.brandTitle,
        appTitle,
        routeIndex,
        showLanguageSelector,
        hideScoresModule,
        authMethod,
      );

    bindSpaLinkNavigation(remount, routeIndex);

    const scoreParams = {
      APP_TITLE: appTitle,
      ROUTE_INDEX: routeIndex,
      sidParam: sid_param,
      arrangementParam,
      trackParam,
      scoreSetlistParam,
      scoreEventParam,
      scoreIdx,
    };

    const navigate = (url: string) => navigateSPA(url, remount, routeIndex);

    await dispatchSpaRoute({
      appEl: app_el,
      runShell,
      showToast,
      hideScoresModule,
      runtimeBranding,
      navigateSPA: navigate,
      remount,
      scoreParams,
      prefetchDashboard,
    });

    void purgeStudioPwaCaches();
    (window as unknown as { __studioMounted?: boolean }).__studioMounted = true;
  } catch (err) {
    if (isMaintenancePageActive()) return;
    if (isHttpError(err) && maybeRenderMaintenanceForHttp(err.status, err.url, err.message)) {
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    renderStudioBootError(msg || t("appBootErrorGeneric"));
    console.error("studio mount failed", err);
  }
}
