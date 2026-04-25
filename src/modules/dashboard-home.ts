/**
 * Dashboard landing: quick links and upcoming events snippet.
 */

import { API_EVENTS } from "../config";
import type { LocaleKey } from "../i18n/types";
import type { BandEvent } from "./calendar";
import { escapeHtml } from "../utils/sanitize";
import { fetchJson } from "../utils/http";

type Translate = (key: LocaleKey, replacements?: Record<string, string | number>) => string;

export function mountDashboardHome(
  cont: HTMLElement,
  ctx: {
    bandName: string;
    t: Translate;
    escapeHtml: typeof escapeHtml;
  }
): void {
  cont.innerHTML = `
      <div style="display:grid; gap:2rem;">
        <div style="display:flex; flex-direction:column; gap:0.3rem;"><span class="badge" style="background:var(--accent); color:white; padding:0.2rem 0.6rem; border-radius:99px; font-size:0.7rem; font-weight:700; width:fit-content; text-transform:uppercase;">${ctx.t("dashboardInternal")}</span><h1 id="dashboard-band-name" style="margin:0; font-size:2.2rem; letter-spacing:-0.03em;">${ctx.escapeHtml(ctx.bandName)}</h1><p style="color:var(--muted); margin:0; font-size:0.95rem;">${ctx.t("dashboardWelcome")}</p></div>
        <div id="upcoming-events" class="panel" style="border-color:var(--accent); background:rgba(212,114,168,0.05); cursor:pointer;"><h2 style="font-size:1.1rem; margin-top:0; margin-bottom:1rem;">📅 ${ctx.t("upcomingEvents")}</h2><div id="upcoming-list" class="stack" style="gap:0.75rem;">${ctx.t("dashLoading")}</div></div>
        <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 1.2rem;">
          <a class="panel" href="/?view=songs" style="text-decoration:none; display:flex; flex-direction:column; gap:0.6rem; padding:1.5rem; transition:transform 0.2s ease;" onmouseover="this.style.borderColor='var(--accent)'" onmouseout="this.style.borderColor='var(--border)'"><span style="font-size:1.8rem;">🎼</span><strong>${ctx.t("menuSongs")}</strong><p style="margin:0; font-size:0.8rem; color:var(--muted);">${ctx.t("dashSongsBlurb")}</p></a>
          <a class="panel" href="/?view=calendar" style="text-decoration:none; display:flex; flex-direction:column; gap:0.6rem; padding:1.5rem; transition:transform 0.2s ease;" onmouseover="this.style.borderColor='var(--accent)'" onmouseout="this.style.borderColor='var(--border)'"><span style="font-size:1.8rem;">📅</span><strong>${ctx.t("menuCalendar")}</strong><p style="margin:0; font-size:0.8rem; color:var(--muted);">${ctx.t("dashCalendarBlurb")}</p></a>
          <a class="panel" href="/?view=setlists" style="text-decoration:none; display:flex; flex-direction:column; gap:0.6rem; padding:1.5rem; transition:transform 0.2s ease;" onmouseover="this.style.borderColor='var(--accent)'" onmouseout="this.style.borderColor='var(--border)'"><span style="font-size:1.8rem;">📋</span><strong>${ctx.t("menuSetlists")}</strong><p style="margin:0; font-size:0.8rem; color:var(--muted);">${ctx.t("dashSetlistsBlurb")}</p></a>
          <a class="panel" href="/?view=albums" style="text-decoration:none; display:flex; flex-direction:column; gap:0.6rem; padding:1.5rem; transition:transform 0.2s ease;" onmouseover="this.style.borderColor='var(--accent)'" onmouseout="this.style.borderColor='var(--border)'"><span style="font-size:1.8rem;">💿</span><strong>${ctx.t("menuAlbums")}</strong><p style="margin:0; font-size:0.8rem; color:var(--muted);">${ctx.t("dashAlbumsBlurb")}</p></a>
          <a class="panel" href="/?view=sessions" style="text-decoration:none; display:flex; flex-direction:column; gap:0.6rem; padding:1.5rem; transition:transform 0.2s ease;" onmouseover="this.style.borderColor='var(--accent)'" onmouseout="this.style.borderColor='var(--border)'"><span style="font-size:1.8rem;">📸</span><strong>${ctx.t("menuSessions")}</strong><p style="margin:0; font-size:0.8rem; color:var(--muted);">${ctx.t("dashSessionsBlurb")}</p></a>
          <a class="panel" href="/?view=socials" style="text-decoration:none; display:flex; flex-direction:column; gap:0.6rem; padding:1.5rem; transition:transform 0.2s ease;" onmouseover="this.style.borderColor='var(--accent)'" onmouseout="this.style.borderColor='var(--border)'"><span style="font-size:1.8rem;">📱</span><strong>${ctx.t("menuSocials")}</strong><p style="margin:0; font-size:0.8rem; color:var(--muted);">${ctx.t("dashSocialsBlurb")}</p></a>
          <a class="panel" href="/?view=videoclips" style="text-decoration:none; display:flex; flex-direction:column; gap:0.6rem; padding:1.5rem; transition:transform 0.2s ease;" onmouseover="this.style.borderColor='var(--accent)'" onmouseout="this.style.borderColor='var(--border)'"><span style="font-size:1.8rem;">🎬</span><strong>${ctx.t("menuVideoclips")}</strong><p style="margin:0; font-size:0.8rem; color:var(--muted);">${ctx.t("dashVideoclipsBlurb")}</p></a>
          <a class="panel" href="/?view=tools" style="text-decoration:none; display:flex; flex-direction:column; gap:0.6rem; padding:1.5rem; transition:transform 0.2s ease;" onmouseover="this.style.borderColor='var(--accent)'" onmouseout="this.style.borderColor='var(--border)'"><span style="font-size:1.8rem;">🛠️</span><strong>${ctx.t("menuTools")}</strong><p style="margin:0; font-size:0.8rem; color:var(--muted);">${ctx.t("dashToolsBlurb")}</p></a>
        </div>
      </div>
    `;
  fetchJson<BandEvent[]>(API_EVENTS, { credentials: "same-origin" }).then((evs: BandEvent[]) => {
    const list = document.getElementById("upcoming-list")!;
    const now_str = new Date().toISOString().split("T")[0];
    const future = evs.filter((e) => e.event_date >= now_str).slice(0, 3);
    if (!future.length) {
      list.innerHTML = ctx.t("noUpcomingEvents");
      return;
    }
    list.innerHTML = future
      .map(
        (e) =>
          `<div class="upcoming-item" data-id="${e.id}" style="display:flex; gap:1rem; padding:0.4rem; border-bottom:1px solid rgba(255,255,255,0.05); cursor:pointer;"><div style="color:var(--accent); font-weight:700; min-width:85px;">${escapeHtml(e.event_date)}</div><div style="flex:1;">${e.event_type === "Concert" ? "🎸" : "🎙️"} <strong>${escapeHtml(e.title)}</strong>${e.location ? ` @ ${escapeHtml(e.location)}` : ""}${e.setlist_id ? `<div style="margin-top:0.35rem;"><a class="upcoming-setlist-link" href="/?view=setlist&setlist=${e.setlist_id}" style="font-size:0.75rem; color:var(--accent); text-decoration:none;">🎼 ${ctx.t("menuSetlists")}: ${escapeHtml(String(e.setlist_title || ctx.t("dashOpenSetlist")))}</a></div>` : ""}</div></div>`
      )
      .join("");
    document.querySelectorAll(".upcoming-item").forEach((i) =>
      i.addEventListener("click", (evt) => {
        if ((evt.target as HTMLElement | null)?.closest(".upcoming-setlist-link")) return;
        location.href = `/?view=event&event=${(i as HTMLElement).dataset.id}`;
      })
    );
  }).catch(() => {
    const list = document.getElementById("upcoming-list");
    if (list) list.textContent = ctx.t("dashEventsLoadError");
  });
}
