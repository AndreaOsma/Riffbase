/**
 * Song catalog: browse, play preview, quick record; tap row opens song profile.
 */

import { listResultsCount, t } from "../../i18n";
import { API_SONGS } from "../../config";
import { fetchJson, fetchOk } from "../../utils/http";
import { escapeHtml } from "../../utils/sanitize";
import { AudioRecorder } from "../../utils/audio-recorder";
import { promptTextAction } from "../../utils/ui";
import { getBestAudioUrl, songDurationListMarkup, songTypeListMarkup } from "./helpers";
import type { PlayGlobalAudio, ShowToast } from "../../types/api";
import type { SongRow } from "./types";

export const renderSongsList = (
  container: HTMLElement,
  showToast: ShowToast,
  playGlobalAudio: PlayGlobalAudio,
) => {
  let songsCache: SongRow[] = [];
  const SONGS_PAGE_SIZE = 12;
  let songsPage = 1;
  const recorder = new AudioRecorder();
  let recordingSongId: string | null = null;
  let cleanMode = localStorage.getItem("songs_clean_mode") === "1";
  let showArchived = false;

  container.innerHTML = `
    <div class="page-header">
      <h1>${t("menuSongs")}</h1>
      <button class="btn btn-primary" id="btn-show-new-song">${t("songsBtnNew")}</button>
    </div>
    <div class="list-toolbar">
      <input id="songs-search" type="search" placeholder="${t("songsSearchPh")}" />
      <div style="display:flex; align-items:center; gap:0.8rem; margin-left:auto;">
        <label style="display:flex; align-items:center; gap:0.35rem; font-size:0.78rem; color:var(--muted); cursor:pointer;">
          <input type="checkbox" id="songs-clean-mode-check" ${cleanMode ? "checked" : ""} />
          ${t("songsViewModeCompact")}
        </label>
        <button class="btn btn-ghost btn-compact" id="btn-toggle-archived" type="button" style="font-size:0.78rem;">${t("songsShowArchived")}</button>
      </div>
      <span id="songs-count" class="list-count"></span>
    </div>
    <div id="songs-list" class="stack" style="gap:0.4rem;">${t("dashLoading")}</div>
    <div id="songs-pagination" style="display:flex; justify-content:flex-end; gap:0.45rem; align-items:center; margin-top:0.7rem;"></div>
  `;

  const rowActionsMarkup = (s: SongRow, audioUrl: string | null, compact: boolean) => {
    const playSize = compact ? 24 : 32;
    const playFont = compact ? "0.65rem" : "0.75rem";
    return `
      <div style="display:flex; gap:0.3rem; align-items:center; flex-shrink:0;">
        ${
          audioUrl
            ? `<button class="btn btn-primary btn-compact play-btn" data-url="${escapeHtml(audioUrl)}" data-title="${escapeHtml(s.title)}" type="button" aria-label="▶" style="width:${playSize}px; height:${playSize}px; border-radius:50%; padding:0; font-size:${playFont}; display:flex; align-items:center; justify-content:center;">▶</button>`
            : ""
        }
        <button class="btn btn-ghost btn-compact mic-record-btn" data-id="${s.id}" data-title="${escapeHtml(s.title)}" type="button" style="font-size:${compact ? "0.72rem" : "0.8rem"};">
          ${recordingSongId === String(s.id) ? t("songsMicStopShort") : t("songsMicRecShort")}
        </button>
      </div>`;
  };

  const renderSongs = () => {
    const listCont = document.getElementById("songs-list");
    const paginationCont = document.getElementById("songs-pagination");
    const countCont = document.getElementById("songs-count");
    if (!listCont) return;

    const query = (document.getElementById("songs-search") as HTMLInputElement)?.value.toLowerCase() || "";
    const filtered = songsCache.filter((s) => s.title.toLowerCase().includes(query));
    const totalPages = Math.max(1, Math.ceil(filtered.length / SONGS_PAGE_SIZE));
    if (songsPage > totalPages) songsPage = totalPages;
    const pageStart = (songsPage - 1) * SONGS_PAGE_SIZE;
    const pageItems = filtered.slice(pageStart, pageStart + SONGS_PAGE_SIZE);

    if (countCont) {
      countCont.textContent = listResultsCount(filtered.length);
    }

    listCont.innerHTML = pageItems
      .map((s) => {
        const prog = Math.round(
          (((s.lyrics ? 1 : 0) +
            (s.primary_image ? 1 : 0) +
            (s.has_score ? 1 : 0) +
            (s.has_master ||
            (s.recordings || []).some(
              (r: { recording_type?: string }) => r.recording_type === "master",
            )
              ? 1
              : 0)) /
            4) *
            100,
        );
        const audioUrl = getBestAudioUrl(s);
        const safeImage = escapeHtml(s.primary_image || s.album_cover || "");
        const typeLabel = songTypeListMarkup(s.song_type, cleanMode ? "0.64rem" : "0.66rem");
        const durationLabel = songDurationListMarkup(s.duration_seconds, cleanMode ? "0.64rem" : "0.66rem");
        const archivedBadge = s.archived ? `<span style="font-size:0.62rem; background:rgba(128,128,128,0.18); color:var(--muted); border-radius:3px; padding:0.05rem 0.35rem; flex-shrink:0;">${t("songsArchivedBadge")}</span>` : "";

        if (cleanMode) {
          return `
          <div class="panel song-card-row" data-id="${s.id}" style="padding:0.4rem 0.8rem; cursor:pointer; display:flex; align-items:center; gap:0.5rem;">
            <div style="display:flex; align-items:center; gap:0.5rem; flex:1; min-width:0;">
              <div title="${prog}%" style="width:26px; height:2px; background:rgba(128,128,128,0.15); border-radius:2px; overflow:hidden; flex-shrink:0;">
                <div style="width:${prog}%; height:100%; background:var(--accent); border-radius:2px;"></div>
              </div>
              <span style="font-size:0.9rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-weight:600;">${escapeHtml(s.title)}</span>
              ${s.key_center ? `<span style="font-size:0.64rem; color:var(--muted); flex-shrink:0;">${escapeHtml(s.key_center)}</span>` : ""}
              ${typeLabel}
              ${durationLabel}
              ${s.bpm ? `<span style="font-size:0.64rem; color:var(--muted); flex-shrink:0;">${s.bpm} bpm</span>` : ""}
            </div>
            ${rowActionsMarkup(s, audioUrl, true)}
          </div>`;
        }

        return `
        <div class="panel song-card-row" data-id="${s.id}" style="padding:0.75rem 1rem; cursor:pointer;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:1rem;">
            <div style="display:flex; align-items:center; gap:0.9rem; flex:1; min-width:0;">
              <div class="zoomable" data-src="${safeImage}" style="width:42px; height:42px; border-radius:7px; overflow:hidden; background:rgba(255,255,255,0.05); display:flex; align-items:center; justify-content:center; flex-shrink:0;">
                ${safeImage ? `<img src="${safeImage}" alt="" style="width:100%; height:100%; object-fit:cover;" />` : `<span style="font-size:1rem;" aria-hidden="true">🎼</span>`}
              </div>
              <div style="flex:1; min-width:0;">
                <div style="display:flex; align-items:center; gap:0.4rem;"><strong style="display:block; font-size:0.98rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(s.title)}</strong>${archivedBadge}</div>
                <div style="display:flex; align-items:center; gap:0.5rem; margin-top:0.25rem; flex-wrap:wrap;">
                  <div title="${prog}%" style="width:48px; height:2px; background:rgba(128,128,128,0.15); border-radius:2px; overflow:hidden; flex-shrink:0;">
                    <div style="width:${prog}%; height:100%; background:var(--accent); border-radius:2px;"></div>
                  </div>
                  ${s.key_center ? `<span style="font-size:0.66rem; color:var(--muted);">${escapeHtml(s.key_center)}</span>` : ""}
                  ${typeLabel}
                  ${durationLabel}
                  ${s.bpm ? `<span style="font-size:0.66rem; color:var(--muted);">${s.bpm} bpm</span>` : ""}
                </div>
              </div>
            </div>
            ${rowActionsMarkup(s, audioUrl, false)}
          </div>
        </div>`;
      })
      .join("");

    if (paginationCont) {
      paginationCont.innerHTML =
        filtered.length > SONGS_PAGE_SIZE
          ? `
        <button class="btn btn-ghost btn-compact" id="songs-prev-page" ${songsPage <= 1 ? "disabled" : ""}>${t("songsPrevPage")}</button>
        <span class="label-muted" style="margin:0;">${t("songsPageLabel", { page: songsPage, total: totalPages })}</span>
        <button class="btn btn-ghost btn-compact" id="songs-next-page" ${songsPage >= totalPages ? "disabled" : ""}>${t("songsNextPage")}</button>
      `
          : "";
    }
  };

  container.addEventListener("click", async (e) => {
    const target = e.target as HTMLElement;

    const playBtn = target.closest(".play-btn") as HTMLElement;
    if (playBtn) {
      e.stopPropagation();
      const url = playBtn.dataset.url;
      if (url) playGlobalAudio(url, playBtn.dataset.title);
      return;
    }

    const micBtn = target.closest(".mic-record-btn") as HTMLElement | null;
    if (micBtn) {
      e.stopPropagation();
      const sid = String(micBtn.dataset.id || "").trim();
      if (!sid) return;
      try {
        if (recorder.state === "recording") {
          const blob = await recorder.stop();
          const prevSongId = recordingSongId;
          recordingSongId = null;
          renderSongs();
          if (!prevSongId) return;
          const label = await promptTextAction({
            title: t("songMicSaveTitle"),
            message: t("songMicSaveMsg"),
            defaultValue: t("songMicSavePlaceholder"),
          });
          if (!label) return;
          const fd = new FormData();
          fd.append("file", blob, "rec.wav");
          fd.append("label", label);
          fd.append("recording_type", "take");
          await fetchOk(`${API_SONGS}/${prevSongId}/recordings`, {
            method: "POST",
            body: fd,
            credentials: "same-origin",
          });
          songsCache = await fetchJson<SongRow[]>(API_SONGS, { credentials: "same-origin" });
          renderSongs();
        } else {
          recordingSongId = sid;
          await recorder.start();
          renderSongs();
        }
      } catch (err) {
        recordingSongId = null;
        renderSongs();
        showToast(err instanceof Error ? err.message : String(err), "error", 2200);
      }
      return;
    }

    const row = target.closest(".song-card-row");
    if (row && !target.closest("button, a")) {
      (window as { __navigateSPA?: (url: string) => void }).__navigateSPA?.(
        `/?view=song&song=${(row as HTMLElement).dataset.id}`,
      );
    }

    if (target.closest("#songs-prev-page")) {
      if (songsPage > 1) {
        songsPage -= 1;
        renderSongs();
      }
      return;
    }
    if (target.closest("#songs-next-page")) {
      const query =
        (document.getElementById("songs-search") as HTMLInputElement)?.value.toLowerCase() || "";
      const totalPages = Math.max(
        1,
        Math.ceil(songsCache.filter((s) => s.title.toLowerCase().includes(query)).length / SONGS_PAGE_SIZE),
      );
      if (songsPage < totalPages) {
        songsPage += 1;
        renderSongs();
      }
    }
  });

  const loadSongs = () => {
    const url = showArchived ? `${API_SONGS}?archived=1` : API_SONGS;
    fetchJson<SongRow[]>(url, { credentials: "same-origin" })
      .then((songs) => {
        songsCache = songs || [];
        songsPage = 1;
        renderSongs();
      })
      .catch((err) => {
        const listCont = document.getElementById("songs-list");
        if (listCont) {
          listCont.innerHTML = `<p class="label-muted">${escapeHtml(err instanceof Error ? err.message : String(err))}</p>`;
        }
      });
  };

  loadSongs();

  window.addEventListener("riffbase:cover-changed", ((e: Event) => {
    const { songId, coverUrl } = (e as CustomEvent).detail as { songId: string; coverUrl: string };
    const idx = songsCache.findIndex((s) => String(s.id) === String(songId));
    if (idx >= 0) {
      songsCache[idx] = { ...songsCache[idx], primary_image: coverUrl };
      renderSongs();
    }
  }) as EventListener);

  document.getElementById("btn-show-new-song")?.addEventListener("click", async () => {
    const title = await promptTextAction({
      title: t("songsBtnNew"),
      message: t("requiredTitle"),
      placeholder: t("untitled"),
    });
    const safeTitle = String(title || "").trim();
    if (!safeTitle) return;
    try {
      const created = await fetchJson<{ id?: number }>(API_SONGS, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: safeTitle }),
        credentials: "same-origin",
      });
      if (created?.id) {
        (window as { __navigateSPA?: (url: string) => void }).__navigateSPA?.(`/?view=song&song=${created.id}`);
        return;
      }
      loadSongs();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "error", 2400);
    }
  });

  document.getElementById("songs-clean-mode-check")?.addEventListener("change", (e: Event) => {
    cleanMode = (e.target as HTMLInputElement).checked;
    localStorage.setItem("songs_clean_mode", cleanMode ? "1" : "0");
    renderSongs();
  });
  document.getElementById("songs-search")?.addEventListener("input", () => {
    songsPage = 1;
    renderSongs();
  });
  document.getElementById("btn-toggle-archived")?.addEventListener("click", () => {
    showArchived = !showArchived;
    const btn = document.getElementById("btn-toggle-archived");
    if (btn) btn.textContent = showArchived ? t("songsHideArchived") : t("songsShowArchived");
    loadSongs();
  });
};
