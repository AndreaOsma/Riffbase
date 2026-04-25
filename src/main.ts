/**
 * SPA bootstrap: view routing from the URL, mounts feature modules, and global audio dock.
 */

import "./app.css";
import { syncDefaultTeleprompterCopy } from "./app/rehearsal-state";
import { canChooseLocale, initializeLocale, t } from "./i18n";
import { API_RUNTIME_FEATURES } from "./config";
import { refreshBrandingFromServer, createInitialRuntimeBranding } from "./app/theme-branding";
import {
  applyPersistedScoreZoom,
  bumpScoreZoomAndApply,
  dockWavesurferPlayPause,
  ensureContextMenuUnlocked,
  mountScoreRehearsalView,
  playGlobalAudioInDock,
  resetStudioTransientUi,
} from "./app/studio-session";
import { readSessionState } from "./utils/session-storage";
import { renderShell } from "./modules/shell";
import { renderSongsList, renderSongProfile } from "./modules/songs";
import { renderCalendar } from "./modules/calendar";
import { mountEventDetailView } from "./modules/event-detail-view";
import { mountDashboardHome } from "./modules/dashboard-home";
import { renderAlbumDetail } from "./modules/albums";
import { renderSetlistsList, renderSetlistDetail } from "./modules/setlists";
import { renderSessionsList, renderSessionDetail } from "./modules/sessions";
import { renderMembers } from "./modules/members";
import { mountAlbumsListView } from "./modules/albums-list-page";
import { mountSettingsMainView } from "./modules/settings-page";
import { mountToolsPage } from "./modules/tools-page";
import { renderSocials } from "./modules/socials";
import { renderVideoclips } from "./modules/videoclips";
import { resumeTranscriptionFromStorage } from "./services/transcription-background";
import { showToast } from "./utils/toast";
import { escapeHtml } from "./utils/sanitize";
import { fetchJson } from "./utils/http";

const ENV = import.meta.env;
const SHOW_LANGUAGE_SELECTOR = canChooseLocale();
initializeLocale();
syncDefaultTeleprompterCopy();
const APP_TITLE = ENV.VITE_APP_TITLE || t("appTitleDefault");
const runtimeBranding = createInitialRuntimeBranding(ENV, t("topbarBrandDefault"));

const ROUTE_INDEX = ENV.VITE_ROUTE_INDEX || "/";

async function mount(): Promise<void> {
  resumeTranscriptionFromStorage();
  ensureContextMenuUnlocked();
  resetStudioTransientUi();
  const app_el = document.getElementById("app")!;
  const qs = new URLSearchParams(window.location.search);
  const view = qs.get("view");
  const sid_param = qs.get("song");
  const aid_param = qs.get("album");
  const set_param = qs.get("setlist");
  const ev_param = qs.get("event");
  const sess_param = qs.get("session");
  const settingsSection = qs.get("section");
  const scoreSetlistParam = qs.get("score_setlist");
  const scoreEventParam = qs.get("score_event");
  const arrangementParam = qs.get("arrangement");
  const trackParam = qs.get("track");
  const scoreIdxParam = Number.parseInt(qs.get("score_idx") || "", 10);
  const scoreIdx = Number.isFinite(scoreIdxParam) && scoreIdxParam >= 0 ? scoreIdxParam : 0;
  const session = readSessionState();
  applyPersistedScoreZoom(session);
  void refreshBrandingFromServer(runtimeBranding);
  let hideScoresModule = false;
  try {
    const runtime = await fetchJson<{ module_visibility?: { hide_scores?: boolean } }>(API_RUNTIME_FEATURES, { credentials: "same-origin" });
    hideScoresModule = !!runtime?.module_visibility?.hide_scores;
  } catch {
    hideScoresModule = false;
  }

  const runShell = (title: string) =>
    renderShell(app_el, title, runtimeBranding.brandTitle, APP_TITLE, ROUTE_INDEX, SHOW_LANGUAGE_SELECTOR, hideScoresModule);
  const bindGlobalDock = () => {
    document.getElementById("dock-play")?.addEventListener("click", () => dockWavesurferPlayPause());
    document.getElementById("dock-zoom-in")?.addEventListener("click", () => {
      void bumpScoreZoomAndApply(0.1);
    });
    document.getElementById("dock-zoom-out")?.addEventListener("click", () => {
      void bumpScoreZoomAndApply(-0.1);
    });
  };

  if (view === "calendar") {
    const cont = runShell(t("menuCalendar"));
    bindGlobalDock();
    renderCalendar(cont, showToast);
  } else if (view === "event" && ev_param) {
    const cont = runShell(t("menuEvent"));
    bindGlobalDock();
    mountEventDetailView(cont, ev_param, showToast, hideScoresModule);
  } else if (view === "songs") {
    const cont = runShell(t("menuSongs"));
    bindGlobalDock();
    renderSongsList(cont, showToast, playGlobalAudioInDock, hideScoresModule);
  } else if (view === "song" && sid_param) {
    const cont = runShell(t("songProfile"));
    bindGlobalDock();
    renderSongProfile(cont, sid_param, showToast, playGlobalAudioInDock, hideScoresModule);
  } else if (view === "scores") {
    const redirectTarget = scoreSetlistParam
      ? `/?score_setlist=${encodeURIComponent(scoreSetlistParam)}&score_idx=0`
      : "/?view=songs";
    window.history.replaceState({}, "", redirectTarget);
    mount();
    return;
  } else if (view === "setlists") {
    const cont = runShell(t("menuSetlists"));
    bindGlobalDock();
    renderSetlistsList(cont, showToast);
  } else if (view === "setlist" && set_param) {
    const cont = runShell(t("menuSetlistDetail"));
    bindGlobalDock();
    renderSetlistDetail(cont, set_param, showToast, hideScoresModule);
  } else if (view === "albums") {
    const cont = runShell(t("menuAlbums"));
    bindGlobalDock();
    mountAlbumsListView(cont, () => mount());
  } else if (view === "album" && aid_param) {
    const cont = runShell(t("menuAlbumDetail"));
    bindGlobalDock();
    renderAlbumDetail(cont, aid_param, showToast);
  } else if (view === "sessions") {
    const cont = runShell(t("menuSessions"));
    bindGlobalDock();
    renderSessionsList(cont, showToast);
  } else if (view === "tools") {
    const cont = runShell(t("toolsPageTitle"));
    bindGlobalDock();
    mountToolsPage(cont, showToast);
  } else if (view === "socials") {
    const cont = runShell(t("menuSocials"));
    bindGlobalDock();
    renderSocials(cont);
  } else if (view === "videoclips") {
    const cont = runShell(t("menuVideoclips"));
    bindGlobalDock();
    void renderVideoclips(cont, showToast);
  } else if (view === "settings") {
    const cont = runShell(t("menuSettings"));
    bindGlobalDock();
    if (settingsSection === "members") {
      renderMembers(cont, showToast);
    } else {
      mountSettingsMainView(cont, runtimeBranding);
    }
  } else if (view === "members") {
    window.history.replaceState({}, "", "/?view=settings&section=members");
    const cont = runShell(t("menuSettings"));
    bindGlobalDock();
    renderMembers(cont, showToast);
  } else if (view === "session" && sess_param) {
    const cont = runShell(t("menuSessionDetail"));
    bindGlobalDock();
    renderSessionDetail(cont, sess_param, showToast);
  } else if (!view && !sid_param) {
    const cont = runShell(t("menuDashboard"));
    bindGlobalDock();
    mountDashboardHome(cont, {
      bandName: runtimeBranding.bandName,
      t,
      escapeHtml,
    });
  } else {
    if (hideScoresModule) {
      window.history.replaceState({}, "", "/?view=songs");
      mount();
      return;
    }
    const cont = runShell(t("toolbarScore"));
    bindGlobalDock();
    mountScoreRehearsalView(cont, {
      APP_TITLE,
      ROUTE_INDEX,
      sidParam: sid_param,
      arrangementParam,
      trackParam,
      scoreSetlistParam,
      scoreEventParam,
      scoreIdx,
    });
  }
}

void mount();
