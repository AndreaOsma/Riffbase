/**
 * Setlist editor: drag order, transition notes, linked events, stage mode.
 */

import { t } from "../../i18n";
import { API_EVENTS, API_SETLISTS, API_SONGS } from "../../config";
import { fetchJson, fetchOk } from "../../utils/http";
import { transposeKeyLabel, transposeTextChords } from "../../utils/music";
import { escapeHtml } from "../../utils/sanitize";
import { openStudioTeleprompter } from "../../utils/studio-teleprompter";
import { confirmAction } from "../../utils/ui";
import { formatDuration, formatLyricsForPerformance } from "./format-utils";

/**
 * Setlist detail: drag-and-drop song order, linked events, transition notes.
 */
export const renderSetlistDetail = (container: HTMLElement, set_id: string, showToast: Function, hideScoresModule = false) => {
  const transitionStorageKey = `setlist-transition-notes-${set_id}`;
  const readTransitionNotes = (): Record<string, string> => {
    try {
      const raw = localStorage.getItem(transitionStorageKey);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  };
  const writeTransitionNotes = (notes: Record<string, string>): void => {
    localStorage.setItem(transitionStorageKey, JSON.stringify(notes));
  };
  const scheduleUndoableDelete = (opts: {
    pendingMessage: string;
    onCommit: () => Promise<void>;
    onUndoMessage?: string;
    onSuccessMessage?: string;
  }) => {
    const timer = window.setTimeout(async () => {
      await opts.onCommit();
      if (opts.onSuccessMessage) showToast(opts.onSuccessMessage, "success", 1400);
    }, 5000);
    showToast(opts.pendingMessage, "info", 5200, {
      label: t("undo"),
      onClick: () => {
        window.clearTimeout(timer);
        showToast(opts.onUndoMessage || t("actionCancelled"), "info", 1200);
      }
    });
  };

  const fetchSet = async () => {
    const params = new URLSearchParams(window.location.search);
    const autoOpenPerformance = params.get("open_performance") === "1";
    const [set, evs, allS] = await Promise.all([
      fetchJson<any>(`${API_SETLISTS}/${set_id}`, { credentials: "same-origin" }),
      fetchJson<any[]>(API_EVENTS, { credentials: "same-origin" }),
      fetchJson<any[]>(API_SONGS, { credentials: "same-origin" })
    ]);

    const songs = set.songs || [];
    const pauseStorageKey = "setlist-pause-seconds";
    const savedPause = Number(localStorage.getItem(pauseStorageKey) || "12");
    const pauseSeconds = Number.isFinite(savedPause) ? Math.max(0, savedPause) : 12;
    const songsTotalSeconds = songs.reduce((acc: number, song: any) => acc + (Number(song.duration_seconds) || 0), 0);
    const transitionsCount = Math.max(0, songs.length - 1);
    const pausesTotalSeconds = transitionsCount * pauseSeconds;
    const showTotalSeconds = songsTotalSeconds + pausesTotalSeconds;
    const transitionNotes = readTransitionNotes();
    const linkedEventId = (set.events && set.events.length) ? String(set.events[0].id) : "";
    const scoreHrefForSong = (songId: number, idx: number): string =>
      `/?song=${songId}&score_setlist=${set_id}&score_idx=${idx}${linkedEventId ? `&score_event=${linkedEventId}` : ""}`;

    container.innerHTML = `
      <div class="detail-topbar">
        <nav class="breadcrumb">
          <a href="/?view=setlists">${t("menuSetlists")}</a>
          <span>/</span>
          <span>${t("crumbDetail")}</span>
        </nav>
        <div class="detail-title-row">
          <h1>${escapeHtml(set.title)}</h1>
          <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
            <button class="btn btn-primary" id="btn-open-performance">${t("setlistStageMode")}</button>
            ${hideScoresModule ? "" : `<a class="btn btn-ghost" id="btn-open-scores-linked" href="/?score_setlist=${set_id}&score_idx=0${linkedEventId ? `&score_event=${linkedEventId}` : ""}">${t("setlistLinkedScores")}</a>`}
            <a class="btn btn-ghost" href="/?view=calendar&open_new_event=1&preset_setlist=${set_id}">${t("setlistScheduleEvent")}</a>
            <button class="btn btn-ghost" id="btn-del-setlist" style="color:red;">${t("setlistDeleteBtn")}</button>
          </div>
        </div>
      </div>

      <div class="responsive-grid-2">
        <div class="stack" style="gap:2rem;">
          <!-- EVENTOS VINCULADOS -->
          <div class="panel">
            <h2>${t("setlistLinkedEventsTitle")}</h2>
            <div id="setlist-events-list" class="stack" style="gap:0.5rem; margin-bottom:1rem;">
               ${(set.events || []).map((e: any) => `
                 <div class="panel" style="background:rgba(255,255,255,0.02); font-size:0.8rem; padding:0.5rem;">
                   <a href="/?view=event&event=${e.id}" style="color:var(--accent); text-decoration:none;">📅 ${escapeHtml(e.event_date)} - ${escapeHtml(e.title)}</a>
                 </div>
               `).join("") || `<p style="font-size:0.8rem; color:var(--muted);">${t("setlistNoLinkedEvents")}</p>`}
            </div>
            <div class="stack" style="gap:0.5rem; border-top:1px solid var(--border); padding-top:1rem;">
              <label class="label-muted">${t("setlistLinkOtherEvent")}</label>
              <select id="sel-ev-set" style="width:100%;"><option value="">${t("setlistPickEvent")}</option>${evs.map((e: any) => `<option value="${e.id}">${escapeHtml(e.event_date)} - ${escapeHtml(e.title)}</option>`).join("")}</select>
              <button class="btn btn-primary btn-compact" id="btn-link-ev">${t("setlistLinkVerb")}</button>
            </div>
          </div>
        </div>

        <div class="panel">
          <h2>${t("setlistRepertoireDrag")}</h2>
          <div class="panel" style="background:rgba(255,255,255,0.03); margin-bottom:1rem;">
            <h2 style="margin-bottom:0.5rem;">${t("setlistTransitionNotesTitle")}</h2>
            <div class="stack" style="gap:0.45rem;">
              ${songs.length > 1 ? songs.slice(0, -1).map((song: any, idx: number) => {
                const nextSong = songs[idx + 1];
                const key = String(song.id);
                const note = escapeHtml(transitionNotes[key] || "");
                return `<label class="stack" style="gap:0.25rem;">
                  <span class="label-muted" style="margin:0;">${escapeHtml(song.title)} → ${escapeHtml(nextSong?.title || t("setlistEndLabel"))}</span>
                  <input type="text" data-transition-song="${song.id}" placeholder="${escapeHtml(t("setlistTransitionPlaceholder"))}" value="${note}" />
                </label>`;
              }).join("") : `<p style="margin:0; font-size:0.78rem; color:var(--muted);">${t("setlistTransitionsNeedTwo")}</p>`}
            </div>
          </div>
          <div class="panel" style="background:rgba(255,255,255,0.03); margin-bottom:1rem;">
            <h2 style="margin-bottom:0.5rem;">${t("setlistShowTimerTitle")}</h2>
            <div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:0.5rem; font-size:0.82rem;">
              <div>${t("setlistShowTimerSongs")} <strong>${formatDuration(songsTotalSeconds)}</strong></div>
              <div>${t("setlistShowTimerPauses")} <strong>${formatDuration(pausesTotalSeconds)}</strong></div>
              <div>${t("setlistShowTimerTotal")} <strong>${formatDuration(showTotalSeconds)}</strong></div>
            </div>
            <div style="margin-top:0.75rem; display:flex; align-items:center; gap:0.5rem;">
              <label for="setlist-pause-seconds" style="font-size:0.75rem; color:var(--muted);">${t("setlistPauseBetweenLabel")}</label>
              <input id="setlist-pause-seconds" type="number" min="0" step="1" value="${pauseSeconds}" style="width:5.5rem;" />
            </div>
            <p style="margin:0.5rem 0 0; font-size:0.72rem; color:var(--muted);">
              ${t("setlistDurationHint")}
            </p>
          </div>
          <div id="set-songs-drag" class="stack" style="gap:0.5rem; margin-bottom:1.5rem;"></div>
          <div style="display:flex; gap:0.5rem; border-top:1px solid var(--border); padding-top:1.5rem;">
            <select id="sel-add-s-set" style="flex:1;">${allS.map((s: any) => `<option value="${s.id}">${escapeHtml(s.title)}</option>`).join("")}</select>
            <button class="btn btn-primary" id="btn-add-s-set">+</button>
          </div>
        </div>
      </div>
    `;

    let perfIndex = 0;
    let perfTranspose = 0;
    const doneSongIds = new Set<number>();
    const detailCache = new Map<number, any>();
    const loadSongDetail = async (songId: number) => {
      const cached = detailCache.get(songId);
      if (cached) return cached;
      const detail = await fetchJson<any>(`${API_SONGS}/${songId}`, { credentials: "same-origin" });
      detailCache.set(songId, detail);
      return detail;
    };
    const openPerformanceMode = () => {
      if (!songs.length) {
        showToast(t("toastSetlistNoSongs"), "info");
        return;
      }
      const overlay = document.createElement("div");
      overlay.className = "performance-overlay";
      let keyHandler: ((ev: KeyboardEvent) => void) | null = null;
      const renderPerf = async () => {
        const current = songs[perfIndex];
        const next = songs[perfIndex + 1] || null;
        const currentTransition = transitionNotes[String(current.id)] || "";
        const detail = await loadSongDetail(current.id).catch(() => null);
        const performanceLyrics = detail ? formatLyricsForPerformance(String(detail.lyrics || ""), perfTranspose) : t("perfLoadingLyrics");
        const shownKey = current.key_center ? transposeKeyLabel(String(current.key_center), perfTranspose) : "";
        overlay.innerHTML = `
          <div class="performance-dialog">
            <div class="performance-top">
              <span class="performance-kicker">${t("setlistStageMode")}</span>
              <button class="btn btn-ghost btn-compact" id="btn-close-performance">${t("perfExit")}</button>
            </div>
            <h2>${escapeHtml(set.title)}</h2>
            <div class="performance-main">
              <div class="performance-index">${perfIndex + 1}/${songs.length}</div>
              <h1>${escapeHtml(current.title || t("untitled"))}</h1>
              <p class="performance-meta">
                ${Number(current.duration_seconds) > 0 ? `⏱ ${formatDuration(Number(current.duration_seconds))}` : t("perfNoDurationMeta")} · 
                ${shownKey ? `🎼 ${escapeHtml(shownKey)}` : t("perfKeyDash")} · 
                ${Number.isFinite(current.capo_position) ? `Capo ${current.capo_position}` : t("perfCapoDash")} · 
                ${current.tuning ? `${t("scoreGroupTune")} ${escapeHtml(current.tuning)}` : t("perfTuningDash")}
              </p>
              <div style="display:flex; gap:0.4rem; align-items:center; flex-wrap:wrap;">
                <button class="btn btn-ghost btn-compact" id="btn-perf-transpose-down">-1</button>
                <span class="label-muted" style="margin:0;">${t("perfTransposeLabel")} ${perfTranspose > 0 ? "+" : ""}${perfTranspose}</span>
                <button class="btn btn-ghost btn-compact" id="btn-perf-transpose-up">+1</button>
                <button class="btn btn-ghost btn-compact" id="btn-perf-transpose-reset">Reset</button>
              </div>
              ${current.keyboard_patch ? `<p class="performance-note">🎹 ${escapeHtml(current.keyboard_patch)}</p>` : ""}
              ${Number.isFinite(current.intro_count_in) ? `<p class="performance-note">🪘 Count-in: ${current.intro_count_in}</p>` : ""}
              ${current.vocal_notes ? `<p class="performance-note">🎤 ${escapeHtml(current.vocal_notes)}</p>` : ""}
              ${currentTransition ? `<p class="performance-note">${t("perfTransitionPrefix")} ${escapeHtml(currentTransition)}</p>` : ""}
              <div>
                <div style="display:flex; gap:0.45rem; flex-wrap:wrap;">
                  <button class="btn btn-primary btn-compact" id="btn-perf-teleprompter">${t("scoreTeleprompter")}</button>
                  <a class="btn btn-ghost btn-compact" href="${scoreHrefForSong(current.id, perfIndex)}">${t("perfCurrentScore")}</a>
                  ${next ? `<a class="btn btn-ghost btn-compact" href="${scoreHrefForSong(next.id, perfIndex + 1)}">${t("perfNextScore")}</a>` : ""}
                </div>
              </div>
              <pre class="performance-lyrics">${escapeHtml(performanceLyrics)}</pre>
              <div class="performance-actions">
                <button class="btn btn-ghost" id="btn-perf-prev" ${perfIndex === 0 ? "disabled" : ""}>${t("perfPrev")}</button>
                <button class="btn btn-primary" id="btn-perf-toggle-done">${doneSongIds.has(current.id) ? t("perfUnmarkPlayed") : t("perfMarkPlayed")}</button>
                <button class="btn btn-primary" id="btn-perf-next" ${perfIndex >= songs.length - 1 ? "disabled" : ""}>${t("perfNext")}</button>
              </div>
            </div>
            <div class="performance-footer">
              ${next ? `${t("perfFooterNext")} <strong>${escapeHtml(next.title)}</strong>` : t("perfFooterEnd")}
              ${next && transitionNotes[String(next.id)] ? `${t("perfFooterNextNote")} ${escapeHtml(transitionNotes[String(next.id)])}` : ""}
            </div>
          </div>
        `;
        const toggleDoneBtn = overlay.querySelector("#btn-perf-toggle-done") as HTMLButtonElement | null;
        if (toggleDoneBtn && doneSongIds.has(current.id)) toggleDoneBtn.classList.add("btn-performance-done");
        overlay.querySelector("#btn-close-performance")?.addEventListener("click", () => {
          if (keyHandler) document.removeEventListener("keydown", keyHandler);
          overlay.remove();
        });
        overlay.querySelector("#btn-perf-prev")?.addEventListener("click", () => { perfIndex = Math.max(0, perfIndex - 1); void renderPerf(); });
        overlay.querySelector("#btn-perf-next")?.addEventListener("click", () => { perfIndex = Math.min(songs.length - 1, perfIndex + 1); void renderPerf(); });
        overlay.querySelector("#btn-perf-transpose-down")?.addEventListener("click", () => { perfTranspose = Math.max(-6, perfTranspose - 1); void renderPerf(); });
        overlay.querySelector("#btn-perf-transpose-up")?.addEventListener("click", () => { perfTranspose = Math.min(6, perfTranspose + 1); void renderPerf(); });
        overlay.querySelector("#btn-perf-transpose-reset")?.addEventListener("click", () => { perfTranspose = 0; void renderPerf(); });
        overlay.querySelector("#btn-perf-teleprompter")?.addEventListener("click", async () => {
          await openStudioTeleprompter({
            title: String(current.title || "Teleprompter"),
            content: performanceLyrics,
            songId: String(current.id),
            fallbackScoreXml: String(detail?.song_musicxml || ""),
            fallbackTabText: String(detail?.tab_text || ""),
            fallbackTabInstrument: String(detail?.tab_instrument || "guitar"),
          });
        });
        overlay.querySelector("#btn-perf-toggle-done")?.addEventListener("click", () => {
          if (doneSongIds.has(current.id)) doneSongIds.delete(current.id);
          else doneSongIds.add(current.id);
          void renderPerf();
        });
        if (keyHandler) document.removeEventListener("keydown", keyHandler);
        keyHandler = (ev: KeyboardEvent) => {
          if (ev.key === "ArrowRight" || ev.key === "PageDown") {
            ev.preventDefault();
            if (perfIndex < songs.length - 1) {
              perfIndex += 1;
              void renderPerf();
            }
          } else if (ev.key === "ArrowLeft" || ev.key === "PageUp") {
            ev.preventDefault();
            if (perfIndex > 0) {
              perfIndex -= 1;
              void renderPerf();
            }
          } else if (ev.key.toLowerCase() === "d") {
            ev.preventDefault();
            if (doneSongIds.has(current.id)) doneSongIds.delete(current.id);
            else doneSongIds.add(current.id);
            void renderPerf();
          } else if (ev.key.toLowerCase() === "t") {
            ev.preventDefault();
            (overlay.querySelector("#btn-perf-teleprompter") as HTMLButtonElement | null)?.click();
          } else if (ev.key.toLowerCase() === "s") {
            ev.preventDefault();
            location.href = scoreHrefForSong(current.id, perfIndex);
          } else if (ev.key === "Escape") {
            ev.preventDefault();
            if (keyHandler) document.removeEventListener("keydown", keyHandler);
            overlay.remove();
          }
        };
        document.addEventListener("keydown", keyHandler);
      };
      void renderPerf();
      document.body.appendChild(overlay);
    };

    const list = document.getElementById("set-songs-drag")!;
    list.innerHTML = songs.map((s: any, idx: number) => `
      <div class="panel draggable-song" draggable="true" data-id="${s.id}" style="display:flex; justify-content:space-between; align-items:center; background:rgba(255,255,255,0.03); cursor:grab; padding:0.6rem 0.8rem;">
        <div style="display:flex; align-items:center; gap:0.8rem;">
          <span style="opacity:0.3; font-weight:700;">${idx + 1}</span>
          <a href="/?view=song&song=${s.id}" style="color:white; text-decoration:none; font-weight:600;">${escapeHtml(s.title)}</a>
          <span style="font-size:0.72rem; color:var(--muted);">${Number(s.duration_seconds) > 0 ? formatDuration(Number(s.duration_seconds)) : t("setlistNoDuration")}</span>
        </div>
        <div style="display:flex; gap:0.4rem; align-items:center;">
          <a class="btn btn-ghost btn-compact" href="/?song=${s.id}&score_setlist=${set_id}&score_idx=${idx}${linkedEventId ? `&score_event=${linkedEventId}` : ""}">🎼</a>
          <button class="btn btn-ghost btn-compact del-set-s" data-sid="${s.id}">✕</button>
        </div>
      </div>
    `).join("");

    document.getElementById("setlist-pause-seconds")?.addEventListener("input", (e: any) => {
      const nextPause = parseInt(e.target.value, 10);
      localStorage.setItem(pauseStorageKey, String(Number.isFinite(nextPause) ? Math.max(0, nextPause) : 0));
      fetchSet();
    });
    document.querySelectorAll("[data-transition-song]").forEach((el) => {
      el.addEventListener("input", (evt: Event) => {
        const input = evt.target as HTMLInputElement;
        const songId = input.dataset.transitionSong;
        if (!songId) return;
        const nextNotes = readTransitionNotes();
        const value = input.value.trim();
        if (value) nextNotes[songId] = value;
        else delete nextNotes[songId];
        writeTransitionNotes(nextNotes);
      });
    });

    // --- Drag-and-drop reorder ---
    let draggedItem: HTMLElement | null = null;

    list.addEventListener("dragstart", (e: any) => {
      const item = (e.target as HTMLElement).closest(".draggable-song") as HTMLElement | null;
      if (!item) return;
      draggedItem = item;
      item.classList.add("dragging");
      item.style.opacity = "0.4";
    });

    list.addEventListener("dragend", (e: any) => {
      const item = (e.target as HTMLElement).closest(".draggable-song") as HTMLElement | null;
      if (!item) return;
      item.classList.remove("dragging");
      item.style.opacity = "1";
      const newOrder = Array.from(list.querySelectorAll(".draggable-song")).map(el => (el as HTMLElement).dataset.id);
      saveNewOrder(newOrder);
    });

    list.addEventListener("dragover", (e: any) => {
      e.preventDefault();
      const afterElement = getDragAfterElement(list, e.clientY);
      if (!draggedItem) return;
      if (afterElement == null) list.appendChild(draggedItem);
      else list.insertBefore(draggedItem, afterElement);
    });

    function getDragAfterElement(container: HTMLElement, y: number) {
      const draggableElements = [...container.querySelectorAll(".draggable-song:not(.dragging)")];
      return draggableElements.reduce((closest: any, child: any) => {
        const box = child.getBoundingClientRect();
        const offset = y - box.top - box.height / 2;
        if (offset < 0 && offset > closest.offset) return { offset: offset, element: child };
        else return closest;
      }, { offset: Number.NEGATIVE_INFINITY }).element;
    }

    const saveNewOrder = async (ids: (string|undefined)[]) => {
       await fetchOk(`${API_SETLISTS}/${set_id}`, { method: "PATCH", headers: {"Content-Type":"application/json"}, body: JSON.stringify({song_order: ids}), credentials: "same-origin"});
       fetchSet(); // Reload so slot numbers stay in sync
       showToast(t("toastOrderSaved"), "success", 1000);
    };

    // Toolbar actions
    document.getElementById("btn-add-s-set")?.addEventListener("click", async () => {
      const sid = (document.getElementById("sel-add-s-set") as any).value;
      await fetchOk(`${API_SETLISTS}/${set_id}`, { method: "PATCH", headers: {"Content-Type":"application/json"}, body: JSON.stringify({add_song: sid}), credentials: "same-origin"});
      fetchSet();
    });

    document.querySelectorAll(".del-set-s").forEach(b => b.addEventListener("click", async () => {
      const sid = b.getAttribute("data-sid");
      const ok = await confirmAction({
        title: t("setlistRemoveSongTitle"),
        message: t("setlistRemoveSongMessage"),
        confirmText: t("albumRemoveSongConfirm"),
        danger: true
      });
      if (!ok) return;
      scheduleUndoableDelete({
        pendingMessage: t("setlistSongPendingRemove"),
        onCommit: async () => {
          await fetchOk(`${API_SETLISTS}/${set_id}`, { method: "PATCH", headers: {"Content-Type":"application/json"}, body: JSON.stringify({remove_song: sid}), credentials: "same-origin"});
          fetchSet();
        },
        onUndoMessage: t("setlistSongRemoveKept"),
        onSuccessMessage: t("setlistSongRemoved")
      });
    }));

    document.getElementById("btn-link-ev")?.addEventListener("click", async () => {
      const eid = (document.getElementById("sel-ev-set") as any).value;
      if (!eid) return;
      await fetchOk(`${API_EVENTS}/${eid}`, { method: "PATCH", headers: {"Content-Type":"application/json"}, body: JSON.stringify({setlist_id: set_id}), credentials: "same-origin"});
      showToast(t("toastSetlistLinkedEvent"), "success");
      fetchSet();
    });

    document.getElementById("btn-del-setlist")?.addEventListener("click", async () => {
      const ok = await confirmAction({
        title: t("setlistDeleteTitle"),
        message: t("setlistDeleteMessage"),
        confirmText: t("setlistDeleteConfirm"),
        danger: true
      });
      if (!ok) return;
      scheduleUndoableDelete({
        pendingMessage: t("setlistPendingDelete"),
        onCommit: async () => {
          await fetchOk(`${API_SETLISTS}/${set_id}`, { method: "DELETE", credentials: "same-origin"});
          location.href="/?view=setlists";
        },
        onUndoMessage: t("setlistNotDeleted")
      });
    });
    document.getElementById("btn-open-performance")?.addEventListener("click", openPerformanceMode);
    if (autoOpenPerformance) {
      window.setTimeout(() => openPerformanceMode(), 0);
    }
  };

  fetchSet();
};
