/**
 * Dashboard landing: quick links and upcoming events snippet.
 */

import { API_EVENTS } from "../config";
import type { LocaleKey } from "../i18n/types";
import type { BandEvent } from "./calendar";
import { escapeHtml } from "../utils/sanitize";
import { fetchJson } from "../utils/http";
import { fetchAllTasks } from "./tasks";
import { effectiveEndDate, eventIntervalMs, formatEventDateRange } from "../utils/event-schedule";

type Translate = (key: LocaleKey, replacements?: Record<string, string | number>) => string;

function isUpcomingEvent(event: BandEvent, now: Date): boolean {
  const interval = eventIntervalMs(event);
  if (interval) return interval.end >= now.getTime();
  const endDate = effectiveEndDate(event);
  if (!endDate) return false;
  const [y, m, d] = endDate.split("-").map((x) => Number(x));
  if (!y || !m || !d) return false;
  return new Date(y, m - 1, d, 23, 59, 59, 999).getTime() >= now.getTime();
}

function formatUpcomingEventItem(
  e: BandEvent,
  escape: typeof escapeHtml,
): string {
  const place = String(e.location || "").trim();
  const placeShort = place ? escape(place.split(",")[0]) : "";
  const start = String(e.start_time || "").trim();
  const end = String(e.end_time || "").trim();
  const meta: string[] = [];
  if (placeShort) meta.push(`@ ${placeShort}`);
  if (start && end) meta.push(`${escape(start)}–${escape(end)}`);
  const icon = e.event_type === "Concert" ? "🎸" : "🎙️";
  const metaBlock = meta.length
    ? `<div class="upcoming-item__meta">${meta.join(" · ")}</div>`
    : "";
  const dateLabel = formatEventDateRange(e);
  return `<article class="upcoming-item" data-id="${e.id}" tabindex="0" role="button">
    <time class="upcoming-item__date" datetime="${escape(e.event_date)}">${escape(dateLabel)}</time>
    <div class="upcoming-item__body">
      <div class="upcoming-item__title">${icon} <strong>${escape(e.title)}</strong></div>
      ${metaBlock}
    </div>
  </article>`;
}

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
        <div style="display:flex; flex-direction:column; gap:0.3rem;">
          <span class="badge" style="background:var(--accent); color:white; padding:0.2rem 0.6rem; border-radius:99px; font-size:0.7rem; font-weight:700; width:fit-content; text-transform:uppercase;">${ctx.t("dashboardInternal")}</span>
          <h1 id="dashboard-band-name" style="margin:0; font-size:2.2rem; letter-spacing:-0.03em;">${ctx.escapeHtml(ctx.bandName)}</h1>
          <p style="color:var(--muted); margin:0; font-size:0.95rem;">${ctx.t("dashboardWelcome")}</p>
        </div>
        
        <div class="dash-panels-row">
          <div class="panel dash-panel dash-panel--highlight">
            <div class="dash-panel__head">
              <h2>📅 ${ctx.t("upcomingEvents")}</h2>
              <button type="button" class="btn btn-ghost btn-compact dash-collapse-btn" data-target="upcoming-list-container">${ctx.t("songsHide")}</button>
            </div>
            <div id="upcoming-list-container" class="dash-panel__body">
              <div id="upcoming-list" class="upcoming-list stack">${ctx.t("dashLoading")}</div>
              <div class="dash-panel__foot">
                 <a href="/?view=calendar" class="btn btn-ghost btn-compact">${ctx.t("taskViewFullCalendar")}</a>
              </div>
            </div>
          </div>

          <div class="panel dash-panel dash-panel--highlight">
            <div class="dash-panel__head">
              <h2>📝 ${ctx.t("tasksTitle")}</h2>
              <button type="button" class="btn btn-ghost btn-compact dash-collapse-btn" data-target="dashboard-tasks-container">${ctx.t("songsHide")}</button>
            </div>
            <div id="dashboard-tasks-container" class="dash-panel__body">
              <div id="dashboard-tasks-list" class="dash-task-list stack">${ctx.t("dashLoading")}</div>
              <div class="dash-panel__foot">
                 <a href="/?view=tasks" class="btn btn-ghost btn-compact">${ctx.t("taskViewAllTasks")}</a>
              </div>
            </div>
          </div>
        </div>

        <div class="dash-shortcuts-grid" style="display:grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); gap: 1.2rem;">
          <a class="panel" href="/?view=songs" style="text-decoration:none; display:flex; flex-direction:column; gap:0.6rem; padding:1.5rem; transition:transform 0.2s ease;" onmouseover="this.style.borderColor='var(--accent)'" onmouseout="this.style.borderColor='var(--border)'"><span style="font-size:1.8rem;">🎼</span><strong>${ctx.t("menuSongs")}</strong><p style="margin:0; font-size:0.8rem; color:var(--muted);">${ctx.t("dashSongsBlurb")}</p></a>
          <a class="panel" href="/?view=calendar" style="text-decoration:none; display:flex; flex-direction:column; gap:0.6rem; padding:1.5rem; transition:transform 0.2s ease;" onmouseover="this.style.borderColor='var(--accent)'" onmouseout="this.style.borderColor='var(--border)'"><span style="font-size:1.8rem;">📅</span><strong>${ctx.t("menuCalendar")}</strong><p style="margin:0; font-size:0.8rem; color:var(--muted);">${ctx.t("dashCalendarBlurb")}</p></a>
          <a class="panel" href="/?view=setlists" style="text-decoration:none; display:flex; flex-direction:column; gap:0.6rem; padding:1.5rem; transition:transform 0.2s ease;" onmouseover="this.style.borderColor='var(--accent)'" onmouseout="this.style.borderColor='var(--border)'"><span style="font-size:1.8rem;">📋</span><strong>${ctx.t("menuSetlists")}</strong><p style="margin:0; font-size:0.8rem; color:var(--muted);">${ctx.t("dashSetlistsBlurb")}</p></a>
          <a class="panel" href="/?view=albums" style="text-decoration:none; display:flex; flex-direction:column; gap:0.6rem; padding:1.5rem; transition:transform 0.2s ease;" onmouseover="this.style.borderColor='var(--accent)'" onmouseout="this.style.borderColor='var(--border)'"><span style="font-size:1.8rem;">💿</span><strong>${ctx.t("menuAlbums")}</strong><p style="margin:0; font-size:0.8rem; color:var(--muted);">${ctx.t("dashAlbumsBlurb")}</p></a>
          <a class="panel" href="/?view=lore" style="text-decoration:none; display:flex; flex-direction:column; gap:0.6rem; padding:1.5rem; transition:transform 0.2s ease;" onmouseover="this.style.borderColor='var(--accent)'" onmouseout="this.style.borderColor='var(--border)'"><span style="font-size:1.8rem;">📖</span><strong>${ctx.t("menuLore")}</strong><p style="margin:0; font-size:0.8rem; color:var(--muted);">${ctx.t("dashLoreBlurb")}</p></a>
          <a class="panel" href="/?view=sessions" style="text-decoration:none; display:flex; flex-direction:column; gap:0.6rem; padding:1.5rem; transition:transform 0.2s ease;" onmouseover="this.style.borderColor='var(--accent)'" onmouseout="this.style.borderColor='var(--border)'"><span style="font-size:1.8rem;">📸</span><strong>${ctx.t("menuSessions")}</strong><p style="margin:0; font-size:0.8rem; color:var(--muted);">${ctx.t("dashSessionsBlurb")}</p></a>
          <a class="panel" href="/?view=socials" style="text-decoration:none; display:flex; flex-direction:column; gap:0.6rem; padding:1.5rem; transition:transform 0.2s ease;" onmouseover="this.style.borderColor='var(--accent)'" onmouseout="this.style.borderColor='var(--border)'"><span style="font-size:1.8rem;">📱</span><strong>${ctx.t("menuSocials")}</strong><p style="margin:0; font-size:0.8rem; color:var(--muted);">${ctx.t("dashSocialsBlurb")}</p></a>
          <a class="panel" href="/?view=videoclips" style="text-decoration:none; display:flex; flex-direction:column; gap:0.6rem; padding:1.5rem; transition:transform 0.2s ease;" onmouseover="this.style.borderColor='var(--accent)'" onmouseout="this.style.borderColor='var(--border)'"><span style="font-size:1.8rem;">🎬</span><strong>${ctx.t("menuVideoclips")}</strong><p style="margin:0; font-size:0.8rem; color:var(--muted);">${ctx.t("dashVideoclipsBlurb")}</p></a>
          <a class="panel" href="/?view=tools" style="text-decoration:none; display:flex; flex-direction:column; gap:0.6rem; padding:1.5rem; transition:transform 0.2s ease;" onmouseover="this.style.borderColor='var(--accent)'" onmouseout="this.style.borderColor='var(--border)'"><span style="font-size:1.8rem;">🛠️</span><strong>${ctx.t("menuTools")}</strong><p style="margin:0; font-size:0.8rem; color:var(--muted);">${ctx.t("dashToolsBlurb")}</p></a>
        </div>
      </div>
    `;

  // Collapse Logic
  document.querySelectorAll(".dash-collapse-btn").forEach(btn => {
    btn.addEventListener("click", () => {
       const targetId = (btn as HTMLElement).dataset.target || "";
       const target = document.getElementById(targetId);
       if (target) {
          const isHidden = target.style.display === "none";
          target.style.display = isHidden ? "block" : "none";
          btn.textContent = isHidden ? ctx.t("songsHide") : ctx.t("songProfileShow");
       }
    });
  });

  const renderUpcomingEvents = (evs: BandEvent[]) => {
    const list = document.getElementById("upcoming-list");
    if (!list) return;
    const now = new Date();
    const future = evs
      .filter((e) => isUpcomingEvent(e, now))
      .sort((a, b) => {
        const left = `${a.event_date} ${a.start_time || "99:99"}`;
        const right = `${b.event_date} ${b.start_time || "99:99"}`;
        return left.localeCompare(right);
      })
      .slice(0, 3);
    if (!future.length) {
      list.innerHTML = `<p class="upcoming-list__empty">${ctx.t("noUpcomingEvents")}</p>`;
      return;
    }
    list.innerHTML = future.map((e) => formatUpcomingEventItem(e, ctx.escapeHtml)).join("");
    const openEvent = (id: string | undefined) => {
      if (id && (window as unknown as { __navigateSPA?: (url: string) => void }).__navigateSPA) {
        (window as unknown as { __navigateSPA: (url: string) => void }).__navigateSPA(
          `/?view=event&event=${id}`,
        );
      }
    };
    list.querySelectorAll(".upcoming-item").forEach((i) => {
      const el = i as HTMLElement;
      const id = el.dataset.id;
      el.addEventListener("click", () => openEvent(id));
      el.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          openEvent(id);
        }
      });
    });
  };

  const renderDashboardTasks = (tasks: Awaited<ReturnType<typeof fetchAllTasks>>) => {
    const list = document.getElementById("dashboard-tasks-list");
    if (!list) return;
    const chunk = tasks.slice(0, 3);
    if (!chunk.length) {
      list.innerHTML = `<p style="font-size:0.8rem; color:var(--muted);">${ctx.t("tasksEmpty")}</p>`;
      return;
    }
    list.innerHTML = chunk
      .map(
        (task) => `
      <article class="dash-task-item" data-song="${task.songId}" tabindex="0" role="button">
        <div class="dash-task-item__body">
          <div class="dash-task-item__label">${ctx.escapeHtml(task.taskLabel)}</div>
          <div class="dash-task-item__song">${ctx.escapeHtml(task.songTitle)}</div>
        </div>
        <span class="dash-task-item__chevron" aria-hidden="true">→</span>
      </article>`,
      )
      .join("");
    const openTaskSong = (songId: string | undefined) => {
      if (songId) {
        (window as unknown as { __navigateSPA?: (url: string) => void }).__navigateSPA?.(
          `/?view=song&song=${songId}`,
        );
      }
    };
    list.querySelectorAll(".dash-task-item").forEach((item) => {
      const el = item as HTMLElement;
      const songId = el.dataset.song;
      el.addEventListener("click", () => openTaskSong(songId));
      el.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          openTaskSong(songId);
        }
      });
    });
  };

  void (async () => {
    const [eventsResult, tasksResult] = await Promise.allSettled([
      fetchJson<BandEvent[]>(API_EVENTS, { credentials: "same-origin" }),
      fetchAllTasks(),
    ]);

    if (eventsResult.status === "fulfilled") {
      renderUpcomingEvents(eventsResult.value);
    } else {
      const list = document.getElementById("upcoming-list");
      if (list) list.textContent = ctx.t("dashEventsLoadError");
    }

    if (tasksResult.status === "fulfilled") {
      renderDashboardTasks(tasksResult.value);
    } else {
      const list = document.getElementById("dashboard-tasks-list");
      if (list) list.textContent = ctx.t("taskLoadError");
    }
  })();
}
