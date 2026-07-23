/**
 * SPA view dispatch: maps URL query params to lazy-loaded feature modules.
 */

import { renderMaintenancePage } from "./maintenance-page";
import { KNOWN_VIEWS } from "./known-views";
import { t } from "../i18n";
import type { ShowToast } from "../types/api";
import { escapeHtml } from "../utils/sanitize";
import type { createInitialRuntimeBranding } from "./theme-branding";

export type ScoreRouteParams = {
  APP_TITLE: string;
  ROUTE_INDEX: string;
  sidParam: string | null;
  arrangementParam: string | null;
  trackParam: string | null;
  scoreSetlistParam: string | null;
  scoreEventParam: string | null;
  scoreIdx: number;
};

export type SpaMountContext = {
  appEl: HTMLElement;
  runShell: (title: string) => HTMLElement;
  showToast: ShowToast;
  hideScoresModule: boolean;
  runtimeBranding: ReturnType<typeof createInitialRuntimeBranding>;
  navigateSPA: (url: string) => void;
  remount: () => void;
  scoreParams: ScoreRouteParams;
  prefetchDashboard: Promise<typeof import("../modules/dashboard-home")> | null;
};

export async function dispatchSpaRoute(ctx: SpaMountContext): Promise<void> {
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

  if (view === "calendar") {
    const { renderCalendar } = await import("../modules/calendar");
    renderCalendar(ctx.runShell(t("menuCalendar")), ctx.showToast);
    return;
  }
  if (view === "event" && ev_param) {
    const { mountEventDetailView } = await import("../modules/event-detail-view");
    mountEventDetailView(ctx.runShell(t("menuEvent")), ev_param, ctx.showToast, ctx.hideScoresModule);
    return;
  }
  if (view === "songs") {
    const [{ renderSongsList }, { playGlobalAudioInDock }] = await Promise.all([
      import("../modules/songs"),
      import("./rehearsal-session"),
    ]);
    renderSongsList(ctx.runShell(t("menuSongs")), ctx.showToast, playGlobalAudioInDock);
    return;
  }
  if (view === "song" && sid_param) {
    const [{ renderSongProfile }, { playGlobalAudioInDock }] = await Promise.all([
      import("../modules/songs"),
      import("./rehearsal-session"),
    ]);
    renderSongProfile(
      ctx.runShell(t("songProfile")),
      sid_param,
      ctx.showToast,
      playGlobalAudioInDock,
      ctx.hideScoresModule,
    );
    return;
  }
  if (view === "scores") {
    ctx.navigateSPA(
      scoreSetlistParam
        ? `/?score_setlist=${encodeURIComponent(scoreSetlistParam)}&score_idx=0`
        : "/?view=songs",
    );
    return;
  }
  if (view === "setlists") {
    const { renderSetlistsList } = await import("../modules/setlists");
    renderSetlistsList(ctx.runShell(t("menuSetlists")), ctx.showToast);
    return;
  }
  if (view === "setlist" && set_param) {
    const { renderSetlistDetail } = await import("../modules/setlists");
    renderSetlistDetail(ctx.runShell(t("menuSetlistDetail")), set_param, ctx.showToast, ctx.hideScoresModule);
    return;
  }
  if (view === "albums") {
    const { mountAlbumsListView } = await import("../modules/albums-list-page");
    mountAlbumsListView(ctx.runShell(t("menuAlbums")), ctx.remount);
    return;
  }
  if (view === "album" && aid_param) {
    const { renderAlbumDetail } = await import("../modules/albums");
    renderAlbumDetail(ctx.runShell(t("menuAlbumDetail")), aid_param, ctx.showToast);
    return;
  }
  if (view === "lore") {
    const { renderLore } = await import("../modules/lore");
    renderLore(ctx.runShell(t("menuLore")));
    return;
  }
  if (view === "sessions") {
    const { renderSessions } = await import("../modules/sessions");
    renderSessions(ctx.runShell(t("menuSessions")), ctx.showToast);
    return;
  }
  if (view === "session" && sess_param) {
    const { renderSessions } = await import("../modules/sessions");
    renderSessions(ctx.runShell(t("menuSessions")), ctx.showToast, { initialSessionId: sess_param });
    return;
  }
  if (view === "tools") {
    const { mountToolsPage } = await import("../modules/tools-page");
    mountToolsPage(ctx.runShell(t("toolsPageTitle")), ctx.showToast);
    return;
  }
  if (view === "socials") {
    const { renderSocials } = await import("../modules/socials");
    renderSocials(ctx.runShell(t("menuSocials")), ctx.showToast);
    return;
  }
  if (view === "videoclips") {
    const { renderVideoclips } = await import("../modules/videoclips");
    renderVideoclips(ctx.runShell(t("menuVideoclips")), ctx.showToast);
    return;
  }
  if (view === "tasks") {
    const { renderTasksList } = await import("../modules/tasks");
    renderTasksList(ctx.runShell(t("menuTasks")));
    return;
  }
  if (view === "gear") {
    const { renderGear } = await import("../modules/gear");
    void renderGear(ctx.runShell(t("menuGear")));
    return;
  }
  if (view === "places") {
    const { renderPlaces } = await import("../modules/places");
    void renderPlaces(ctx.runShell(t("menuPlaces")));
    return;
  }
  if (view === "practice-log") {
    const { mountPracticeLogPage } = await import("../modules/practice-log-page");
    mountPracticeLogPage(ctx.runShell(t("practiceLogTitle")));
    return;
  }
  if (view === "performance-order") {
    const { mountPerformanceOrderPage } = await import("../modules/performance-order");
    void mountPerformanceOrderPage(ctx.runShell(t("perfOrderTitle")));
    return;
  }
  if (view === "organization") {
    const { mountOrganizationPage } = await import("../modules/organization");
    await mountOrganizationPage(ctx.runShell(t("orgPageTitle")), ctx.showToast);
    return;
  }
  if (view === "settings") {
    const cont = ctx.runShell(t("menuSettings"));
    if (settingsSection === "members") {
      const { renderMembers } = await import("../modules/members");
      renderMembers(cont, ctx.showToast);
    } else {
      const { mountSettingsMainView } = await import("../modules/settings-page");
      mountSettingsMainView(cont, ctx.runtimeBranding);
    }
    return;
  }
  if (view === "member" && qs.get("id")) {
    const { mountMemberProfilePage } = await import("../modules/member-profile");
    const memberPageTitle = qs.get("from") === "lore" ? t("menuLore") : t("membersTitle");
    void mountMemberProfilePage(ctx.runShell(memberPageTitle), qs.get("id")!);
    return;
  }
  if (view === "members") {
    ctx.navigateSPA("/?view=settings&section=members");
    return;
  }
  if (view && !KNOWN_VIEWS.has(view)) {
    renderMaintenancePage(ctx.appEl, "not-found");
    return;
  }
  if (!view && !sid_param && !scoreSetlistParam && !scoreEventParam) {
    const { mountDashboardHome } = ctx.prefetchDashboard
      ? await ctx.prefetchDashboard
      : await import("../modules/dashboard-home");
    mountDashboardHome(ctx.runShell(t("menuDashboard")), {
      bandName: ctx.runtimeBranding.bandName,
      t,
      escapeHtml,
    });
    return;
  }

  const { mountScoreRehearsalView } = await import("./mount-score-rehearsal");
  mountScoreRehearsalView(ctx.runShell(t("toolbarScore")), ctx.scoreParams);
}
