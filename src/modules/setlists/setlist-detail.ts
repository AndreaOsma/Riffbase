/**
 * Setlist editor: drag order, transition notes, linked events, stage mode.
 */

import { t } from "../../i18n";
import { API_EVENTS, API_SETLISTS, API_SONGS } from "../../config";
import { fetchJson, fetchOk } from "../../utils/http";
import { transposeKeyLabel } from "../../utils/music";
import { escapeHtml } from "../../utils/sanitize";
import { openStudioTeleprompter } from "../../utils/studio-teleprompter";
import { confirmAction } from "../../utils/ui";
import { formatDuration, formatLyricsForPerformance, parseSectionNames } from "./format-utils";
import type { EventRow, SetlistDetailRow, SetlistEventRef, SetlistSongRef, ShowToast } from "../../types/api";
import type { SongRow } from "../songs/types";
import { icon } from "../../utils/icons";

export const renderSetlistDetail = (container: HTMLElement, set_id: string, showToast: ShowToast, hideScoresModule = false) => {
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
      fetchJson<SetlistDetailRow>(`${API_SETLISTS}/${set_id}`, { credentials: "include" }),
      fetchJson<EventRow[]>(API_EVENTS, { credentials: "include" }),
      fetchJson<SongRow[]>(API_SONGS, { credentials: "include" })
    ]);

    const songs = set.songs || [];
    const pauseStorageKey = "setlist-pause-seconds";
    const savedPause = Number(localStorage.getItem(pauseStorageKey) || "12");
    const pauseSeconds = Number.isFinite(savedPause) ? Math.max(0, savedPause) : 12;
    const songsTotalSeconds = songs.reduce((acc: number, song: SetlistSongRef) => acc + (Number(song.duration_seconds) || 0), 0);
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
          <span>${t("setlistCrumbDetail")}</span>
        </nav>
        <div class="detail-title-row">
          <h1>${escapeHtml(set.title)}</h1>
          <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
            <button class="btn btn-primary" id="btn-open-performance">${t("setlistStageMode")}</button>
            <button class="btn btn-ghost" id="btn-print-setlist">${t("setlistPrintPdf")}</button>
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
               ${(set.events || []).map((e: SetlistEventRef) => `
                 <div class="panel" style="background:rgba(255,255,255,0.02); font-size:0.8rem; padding:0.5rem;">
                   <a href="/?view=event&event=${e.id}" style="color:var(--accent); text-decoration:none;">${icon("calendar", { size: 14 })} ${escapeHtml(e.event_date)} - ${escapeHtml(e.title)}</a>
                 </div>
               `).join("") || `<p style="font-size:0.8rem; color:var(--muted);">${t("setlistNoLinkedEvents")}</p>`}
            </div>
            <div class="stack" style="gap:0.5rem; border-top:1px solid var(--border); padding-top:1rem;">
              <label class="label-muted">${t("setlistLinkOtherEvent")}</label>
              <select id="sel-ev-set" style="width:100%;"><option value="">${t("setlistPickEvent")}</option>${evs.map((e: EventRow) => `<option value="${e.id}">${escapeHtml(e.event_date)} - ${escapeHtml(e.title)}</option>`).join("")}</select>
              <button class="btn btn-primary btn-compact" id="btn-link-ev">${t("setlistLinkVerb")}</button>
            </div>
          </div>
        </div>

        <div class="panel">
          <h2>${t("setlistRepertoireDrag")}</h2>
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
            <select id="sel-add-s-set" style="flex:1;">${allS.map((s: SongRow) => `<option value="${s.id}">${escapeHtml(s.title)}</option>`).join("")}</select>
            <button class="btn btn-primary" id="btn-add-s-set">+</button>
          </div>
        </div>
      </div>
    `;

    let perfIndex = 0;
    let perfTranspose = 0;
    let perfSectionIndex = 0;
    const songOutcomes = new Map<number, string | null>(songs.map(s => [s.id, s.outcome ?? null]));
    const detailCache = new Map<number, SongRow>();
    const saveOutcome = async (songId: number, outcome: string | null) => {
      songOutcomes.set(songId, outcome);
      await fetchOk(`${API_SETLISTS}/${set_id}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ song_outcome: { song_id: songId, outcome } }),
      }).catch(() => {/* best-effort */});
    };
    const loadSongDetail = async (songId: number) => {
      const cached = detailCache.get(songId);
      if (cached) return cached;
      const detail = await fetchJson<SongRow>(`${API_SONGS}/${songId}`, { credentials: "include" });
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
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      let keyHandler: ((ev: KeyboardEvent) => void) | null = null;

      const closeOverlay = () => {
        if (keyHandler) document.removeEventListener("keydown", keyHandler);
        keyHandler = null;
        delete document.documentElement.dataset.stageMode;
        overlay.remove();
      };

      document.documentElement.dataset.stageMode = "1";

      const renderPerf = async () => {
        const current = songs[perfIndex];
        const next = songs[perfIndex + 1] || null;
        const liveNotes = readTransitionNotes();
        const currentTransition = liveNotes[String(current.id)] || "";
        const detail = await loadSongDetail(current.id).catch(() => null);
        
        const performanceLyrics = detail ? formatLyricsForPerformance(String(detail.lyrics || ""), perfTranspose) : t("perfLoadingLyrics");
        const sectionNames = detail ? parseSectionNames(String(detail.lyrics || "")) : [];
        if (perfSectionIndex >= sectionNames.length) perfSectionIndex = 0;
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
                ${Number(current.duration_seconds) > 0 ? `${icon("timer", { size: 14 })} ${formatDuration(Number(current.duration_seconds))}` : t("perfNoDurationMeta")} · 
                ${shownKey ? `${icon("music", { size: 14 })} ${escapeHtml(shownKey)}` : t("perfKeyDash")} · 
                ${Number.isFinite(current.capo_position) ? t("perfCapoLabel", { capo: current.capo_position ?? 0 }) : t("perfCapoDash")} ·
                ${current.tuning ? `${t("scoreGroupTune")} ${escapeHtml(current.tuning)}` : t("perfTuningDash")}
              </p>
              <div style="display:flex; gap:0.4rem; align-items:center; flex-wrap:wrap;">
                <button class="btn btn-ghost btn-compact" id="btn-perf-transpose-down">-1</button>
                <span class="label-muted" style="margin:0;">${t("perfTransposeLabel")} ${perfTranspose > 0 ? "+" : ""}${perfTranspose}</span>
                <button class="btn btn-ghost btn-compact" id="btn-perf-transpose-up">+1</button>
                <button class="btn btn-ghost btn-compact" id="btn-perf-transpose-reset">${t("perfTransposeReset")}</button>
              </div>
              ${current.keyboard_patch ? `<p class="performance-note">${icon("piano", { size: 16 })} ${escapeHtml(current.keyboard_patch)}</p>` : ""}
              ${Number.isFinite(current.intro_count_in) ? `<p class="performance-note">${icon("drum", { size: 16 })} ${t("perfCountInLabel", { count: current.intro_count_in ?? 0 })}</p>` : ""}
              ${current.vocal_notes ? `<p class="performance-note">${icon("vocals", { size: 16 })} ${escapeHtml(current.vocal_notes)}</p>` : ""}
              ${currentTransition ? `<p class="performance-transition">⇢ ${escapeHtml(currentTransition)}</p>` : ""}
              <div>
                <div style="display:flex; gap:0.45rem; flex-wrap:wrap;">
                  <button class="btn btn-primary btn-compact" id="btn-perf-teleprompter">${t("scoreTeleprompter")}</button>
                  <a class="btn btn-ghost btn-compact" href="${scoreHrefForSong(current.id, perfIndex)}">${t("perfCurrentScore")}</a>
                  ${next ? `<a class="btn btn-ghost btn-compact" href="${scoreHrefForSong(next.id, perfIndex + 1)}">${t("perfNextScore")}</a>` : ""}
                </div>
              </div>
              ${sectionNames.length > 1 ? `
              <div id="perf-section-nav" style="display:flex; gap:0.3rem; flex-wrap:wrap; margin:0.4rem 0;">
                ${sectionNames.map((name, i) => `<button class="btn btn-compact ${i === perfSectionIndex ? "btn-primary" : "btn-ghost"}" data-section-idx="${i}">${escapeHtml(name)}</button>`).join("")}
              </div>` : ""}
              <pre class="performance-lyrics" id="perf-lyrics-pre">${escapeHtml(performanceLyrics)}</pre>
              <div class="performance-actions">
                <button class="btn btn-ghost" id="btn-perf-prev" ${perfIndex === 0 ? "disabled" : ""}>${t("perfPrev")}</button>
                <div style="display:flex; gap:0.3rem;">
                  <button class="btn btn-compact ${songOutcomes.get(current.id) === "played" ? "btn-primary" : "btn-ghost"}" id="btn-perf-outcome-played" title="${t("perfOutcomePlayed")}" aria-label="${t("perfOutcomePlayed")}">${icon("check")}</button>
                  <button class="btn btn-compact ${songOutcomes.get(current.id) === "partial" ? "btn-primary" : "btn-ghost"}" id="btn-perf-outcome-partial" title="${t("perfOutcomePartial")}">~</button>
                  <button class="btn btn-compact ${songOutcomes.get(current.id) === "skipped" ? "btn-primary" : "btn-ghost"}" id="btn-perf-outcome-skipped" title="${t("perfOutcomeSkipped")}" aria-label="${t("perfOutcomeSkipped")}">${icon("close")}</button>
                </div>
                <button class="btn btn-primary" id="btn-perf-next" ${perfIndex >= songs.length - 1 ? "disabled" : ""}>${t("perfNext")}</button>
              </div>
            </div>
            <div class="performance-footer">
              ${next ? `${t("perfFooterNext")} <strong>${escapeHtml(next.title)}</strong>` : t("perfFooterEnd")}
            </div>
          </div>
        `;
        overlay.querySelector("#btn-close-performance")?.addEventListener("click", closeOverlay);
        overlay.querySelector("#btn-perf-prev")?.addEventListener("click", () => { perfIndex = Math.max(0, perfIndex - 1); perfSectionIndex = 0; void renderPerf(); });
        overlay.querySelector("#btn-perf-next")?.addEventListener("click", () => { perfIndex = Math.min(songs.length - 1, perfIndex + 1); perfSectionIndex = 0; void renderPerf(); });
        overlay.querySelector("#btn-perf-transpose-down")?.addEventListener("click", () => { perfTranspose = Math.max(-6, perfTranspose - 1); void renderPerf(); });
        overlay.querySelector("#btn-perf-transpose-up")?.addEventListener("click", () => { perfTranspose = Math.min(6, perfTranspose + 1); void renderPerf(); });
        overlay.querySelector("#btn-perf-transpose-reset")?.addEventListener("click", () => { perfTranspose = 0; void renderPerf(); });
        overlay.querySelector("#btn-perf-teleprompter")?.addEventListener("click", async () => {
          await openStudioTeleprompter({
            title: String(current.title || t("scoreTeleprompter")),
            content: performanceLyrics,
            songId: String(current.id),
            fallbackScoreXml: String(detail?.song_musicxml || ""),
            fallbackTabText: String(detail?.tab_text || ""),
            fallbackTabInstrument: String(detail?.tab_instrument || "guitar"),
          });
        });
        const handleOutcome = (outcome: string) => {
          const current2 = songs[perfIndex];
          const existing = songOutcomes.get(current2.id);
          const newOutcome = existing === outcome ? null : outcome;
          void saveOutcome(current2.id, newOutcome);
          void renderPerf();
        };
        overlay.querySelector("#btn-perf-outcome-played")?.addEventListener("click", () => handleOutcome("played"));
        overlay.querySelector("#btn-perf-outcome-partial")?.addEventListener("click", () => handleOutcome("partial"));
        overlay.querySelector("#btn-perf-outcome-skipped")?.addEventListener("click", () => handleOutcome("skipped"));
        overlay.querySelector("#perf-section-nav")?.querySelectorAll("[data-section-idx]").forEach(btn => {
          btn.addEventListener("click", () => {
            perfSectionIndex = Number((btn as HTMLElement).dataset.sectionIdx ?? 0);
            const lyricsEl = overlay.querySelector("#perf-lyrics-pre");
            if (lyricsEl) {
              const lines = lyricsEl.textContent?.split("\n\n") ?? [];
              const target = lines[perfSectionIndex];
              if (target) {
                const idx = lyricsEl.textContent?.indexOf(target) ?? -1;
                if (idx >= 0) {
                  const range = document.createRange();
                  const textNode = lyricsEl.firstChild;
                  if (textNode) {
                    range.setStart(textNode, Math.min(idx, textNode.textContent?.length ?? 0));
                    const sel = window.getSelection();
                    sel?.removeAllRanges();
                    sel?.addRange(range);
                  }
                }
                lyricsEl.scrollTop = (lyricsEl as HTMLElement).scrollHeight * (perfSectionIndex / Math.max(1, sectionNames.length - 1));
              }
            }
            overlay.querySelectorAll("[data-section-idx]").forEach((b, i) => {
              b.classList.toggle("btn-primary", i === perfSectionIndex);
              b.classList.toggle("btn-ghost", i !== perfSectionIndex);
            });
          });
        });

        if (keyHandler) document.removeEventListener("keydown", keyHandler);
        keyHandler = (ev: KeyboardEvent) => {
          if (ev.key === "ArrowRight" || ev.key === "PageDown") {
            ev.preventDefault();
            if (perfIndex < songs.length - 1) {
              perfIndex += 1;
              perfSectionIndex = 0;
              void renderPerf();
            }
          } else if (ev.key === "ArrowLeft" || ev.key === "PageUp") {
            ev.preventDefault();
            if (perfIndex > 0) {
              perfIndex -= 1;
              perfSectionIndex = 0;
              void renderPerf();
            }
          } else if (ev.key.toLowerCase() === "d") {
            ev.preventDefault();
            handleOutcome("played");
          } else if (ev.key.toLowerCase() === "t") {
            ev.preventDefault();
            (overlay.querySelector("#btn-perf-teleprompter") as HTMLButtonElement | null)?.click();
          } else if (ev.key.toLowerCase() === "s") {
            ev.preventDefault();
            location.href = scoreHrefForSong(current.id, perfIndex);
          } else if (ev.key === "Escape") {
            ev.preventDefault();
            closeOverlay();
          }
        };
        document.addEventListener("keydown", keyHandler);
      };

      void renderPerf();
      document.body.appendChild(overlay);
    };

    const list = document.getElementById("set-songs-drag")!;

    const renderTransitionSlot = (songId: string, notes: Record<string, string>): string => {
      const note = notes[songId] || "";
      const hasNote = Boolean(note);
      return `<div class="transition-slot${hasNote ? " has-note" : ""}" data-trans-after="${songId}">
        <span class="transition-slot-arrow">↓</span>
        <input type="text" class="transition-inline-input" data-transition-song="${songId}"
          placeholder="${escapeHtml(t("setlistTransitionAddBtn"))}"
          value="${escapeHtml(note)}" />
        ${hasNote ? `<button class="btn btn-ghost btn-compact btn-clear-trans" data-trans-song="${songId}" title="Borrar nota" aria-label="Borrar nota">${icon("close", { size: 14 })}</button>` : ""}
      </div>`;
    };

    const buildSongList = (notes: Record<string, string>) => {
      list.innerHTML = songs.map((s: SetlistSongRef, idx: number) => {
        const songRow = `<div class="panel draggable-song" draggable="true" data-id="${s.id}" style="display:flex; justify-content:space-between; align-items:center; background:rgba(255,255,255,0.03); cursor:grab; padding:0.6rem 0.8rem;">
          <div style="display:flex; align-items:center; gap:0.8rem;">
            <span style="opacity:0.3; font-weight:700;">${idx + 1}</span>
            <a href="/?view=song&song=${s.id}" style="color:var(--text); text-decoration:none; font-weight:600;">${escapeHtml(s.title)}</a>
            <span style="font-size:0.72rem; color:var(--muted);">${Number(s.duration_seconds) > 0 ? formatDuration(Number(s.duration_seconds)) : t("setlistNoDuration")}</span>
          </div>
          <div style="display:flex; gap:0.4rem; align-items:center;">
            <a class="btn btn-ghost btn-compact" href="/?song=${s.id}&score_setlist=${set_id}&score_idx=${idx}${linkedEventId ? `&score_event=${linkedEventId}` : ""}" aria-label="${escapeHtml(t("playerViewScore"))}">${icon("score", { size: 16 })}</a>
            <button class="btn btn-ghost btn-compact del-set-s" data-sid="${s.id}" aria-label="${t("genericDelete")}">${icon("close", { size: 14 })}</button>
          </div>
        </div>`;
        if (idx < songs.length - 1) return songRow + renderTransitionSlot(String(s.id), notes);
        return songRow;
      }).join("");
    };

    buildSongList(transitionNotes);

    document.getElementById("setlist-pause-seconds")?.addEventListener("input", (e: Event) => {
      const nextPause = parseInt((e.target as HTMLInputElement).value, 10);
      localStorage.setItem(pauseStorageKey, String(Number.isFinite(nextPause) ? Math.max(0, nextPause) : 0));
      fetchSet();
    });
    list.addEventListener("input", (evt: Event) => {
      const input = evt.target as HTMLInputElement;
      if (!input.classList.contains("transition-inline-input")) return;
      const songId = input.dataset.transitionSong;
      if (!songId) return;
      const nextNotes = readTransitionNotes();
      const value = input.value.trim();
      if (value) nextNotes[songId] = value;
      else delete nextNotes[songId];
      writeTransitionNotes(nextNotes);
      const slot = input.closest(".transition-slot") as HTMLElement | null;
      if (slot) {
        const hadNote = slot.classList.contains("has-note");
        if (value && !hadNote) {
          slot.classList.add("has-note");
          const btn = document.createElement("button");
          btn.className = "btn btn-ghost btn-compact btn-clear-trans";
          btn.dataset.transSong = songId;
          btn.title = "Borrar nota";
          btn.setAttribute("aria-label", "Borrar nota");
          btn.innerHTML = icon("close", { size: 14 });
          slot.appendChild(btn);
        } else if (!value && hadNote) {
          slot.classList.remove("has-note");
          slot.querySelector(".btn-clear-trans")?.remove();
        }
      }
    });

    list.addEventListener("click", (evt: Event) => {
      const btn = (evt.target as HTMLElement).closest(".btn-clear-trans") as HTMLElement | null;
      if (!btn) return;
      const songId = btn.dataset.transSong;
      if (!songId) return;
      const nextNotes = readTransitionNotes();
      delete nextNotes[songId];
      writeTransitionNotes(nextNotes);
      const slot = btn.closest(".transition-slot") as HTMLElement | null;
      if (slot) {
        const input = slot.querySelector("input") as HTMLInputElement | null;
        if (input) input.value = "";
        slot.classList.remove("has-note");
        btn.remove();
      }
    });

    // --- Drag-and-drop reorder ---
    let draggedItem: HTMLElement | null = null;

    list.addEventListener("dragstart", (e: DragEvent) => {
      const item = (e.target as HTMLElement).closest(".draggable-song") as HTMLElement | null;
      if (!item) return;
      draggedItem = item;
      item.classList.add("dragging");
      item.style.opacity = "0.4";
    });

    list.addEventListener("dragend", (e: DragEvent) => {
      const item = (e.target as HTMLElement).closest(".draggable-song") as HTMLElement | null;
      if (!item) return;
      item.classList.remove("dragging");
      item.style.opacity = "1";
      const newOrder = Array.from(list.querySelectorAll(".draggable-song")).map(el => (el as HTMLElement).dataset.id);
      saveNewOrder(newOrder);
    });

    list.addEventListener("dragover", (e: DragEvent) => {
      e.preventDefault();
      const afterElement = getDragAfterElement(list, e.clientY);
      if (!draggedItem) return;
      if (afterElement == null) list.appendChild(draggedItem);
      else list.insertBefore(draggedItem, afterElement);
    });

    function getDragAfterElement(container: HTMLElement, y: number) {
      const draggableElements = [...container.querySelectorAll(".draggable-song:not(.dragging)")];
      type ClosestAcc = { offset: number; element: Element | null };
      return draggableElements.reduce((closest: ClosestAcc, child: Element) => {
        const box = child.getBoundingClientRect();
        const offset = y - box.top - box.height / 2;
        if (offset < 0 && offset > closest.offset) return { offset: offset, element: child };
        else return closest;
      }, { offset: Number.NEGATIVE_INFINITY, element: null }).element;
    }

    const saveNewOrder = async (ids: (string|undefined)[]) => {
       await fetchOk(`${API_SETLISTS}/${set_id}`, { method: "PATCH", headers: {"Content-Type":"application/json"}, body: JSON.stringify({song_order: ids}), credentials: "include"});
       fetchSet(); // Reload so slot numbers stay in sync
       showToast(t("toastOrderSaved"), "success", 1000);
    };

    // Toolbar actions
    document.getElementById("btn-add-s-set")?.addEventListener("click", async () => {
      const sid = (document.getElementById("sel-add-s-set") as any).value;
      await fetchOk(`${API_SETLISTS}/${set_id}`, { method: "PATCH", headers: {"Content-Type":"application/json"}, body: JSON.stringify({add_song: sid}), credentials: "include"});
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
          await fetchOk(`${API_SETLISTS}/${set_id}`, { method: "PATCH", headers: {"Content-Type":"application/json"}, body: JSON.stringify({remove_song: sid}), credentials: "include"});
          fetchSet();
        },
        onUndoMessage: t("setlistSongRemoveKept"),
        onSuccessMessage: t("setlistSongRemoved")
      });
    }));

    document.getElementById("btn-link-ev")?.addEventListener("click", async () => {
      const eid = (document.getElementById("sel-ev-set") as any).value;
      if (!eid) return;
      await fetchOk(`${API_EVENTS}/${eid}`, { method: "PATCH", headers: {"Content-Type":"application/json"}, body: JSON.stringify({setlist_id: set_id}), credentials: "include"});
      showToast(t("toastSetlistLinkedEvent"), "success");
      fetchSet();
    });

    document.getElementById("btn-print-setlist")?.addEventListener("click", async () => {
      showToast(t("setlistGeneratingPdf"), "info", 1000);

      const metaBadges = (song: SetlistSongRef, detail: SongRow | null): string => {
        const items: string[] = [];
        const key = song.key_center || detail?.key_center;
        const bpm = detail?.bpm;
        const capo = song.capo_position ?? detail?.capo_position ?? 0;
        const tuning = song.tuning || detail?.tuning;
        const patch = song.keyboard_patch || detail?.keyboard_patch;
        if (key) items.push(escapeHtml(String(key)));
        if (bpm) items.push(`&#9833;&nbsp;${bpm}`);
        if (capo > 0) items.push(`Capo&nbsp;${capo}`);
        if (tuning) items.push(escapeHtml(String(tuning)));
        if (patch) items.push(escapeHtml(String(patch)));
        return items.map(b => `<span class="badge">${b}</span>`).join("");
      };

      const eventLine = [
        set.event_title ? escapeHtml(set.event_title) : "",
        set.event_date
          ? new Date(set.event_date).toLocaleDateString("es-ES", { weekday: "long", year: "numeric", month: "long", day: "numeric" })
          : ""
      ].filter(Boolean).join(" · ");

      let html = `<!DOCTYPE html><html lang="es"><head>
<meta charset="utf-8">
<title>${escapeHtml(set.title)}</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
@page{margin:18mm 22mm}
body{font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;background:#fff;color:#000;font-size:11pt}
.print-bar{position:fixed;top:0;left:0;right:0;z-index:999;display:flex;align-items:center;justify-content:space-between;padding:10px 18px;background:#111;color:#fff;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;font-size:12px}
.print-bar button{background:#fff;color:#111;border:none;border-radius:4px;padding:7px 18px;font-size:12px;font-weight:700;cursor:pointer;letter-spacing:.04em;text-transform:uppercase}
.print-bar button:hover{background:#e0e0e0}
@media print{.print-bar{display:none}}

/* cover */
.cover{min-height:100vh;display:flex;flex-direction:column;justify-content:space-between;padding:42px 12mm 12mm;page-break-after:always}
.cover-eyebrow{font-size:6.5pt;letter-spacing:.4em;text-transform:uppercase;font-weight:700;color:#aaa;margin-bottom:5mm}
.cover-title{font-family:Impact,'Arial Narrow',Arial,sans-serif;font-size:58pt;font-weight:900;text-transform:uppercase;letter-spacing:.03em;line-height:.9;word-break:break-word}
.cover-subtitle{margin-top:5mm;font-size:10pt;letter-spacing:.12em;text-transform:uppercase;font-weight:700;color:#555}
.cover-divider{border:none;border-top:3px solid #000;margin:8mm 0 5mm}
.tl-row{display:flex;align-items:baseline;gap:8pt;padding:3.5pt 0;border-bottom:1px solid #e8e8e8;font-size:9.5pt}
.tl-num{font-family:Impact,'Arial Narrow',Arial,sans-serif;font-size:10pt;color:#ccc;min-width:20pt;font-weight:900;line-height:1}
.tl-title{flex:1;font-weight:700}
.tl-type{font-size:6.5pt;font-weight:700;letter-spacing:.1em;text-transform:uppercase;border:1px solid #ccc;border-radius:2pt;padding:0.5pt 3.5pt;color:#888;margin-left:4pt;vertical-align:middle;white-space:nowrap}
.tl-type.is-cover{border-color:#999;color:#555}
.tl-meta{font-size:8pt;color:#888;letter-spacing:.03em}
.cover-brand{font-size:6.5pt;letter-spacing:.22em;text-transform:uppercase;color:#ccc;text-align:right;padding-top:6mm;border-top:1px solid #ebebeb}

/* song pages */
.song-page{padding:10mm 12mm 14mm;page-break-before:always}
.song-pos{font-family:Impact,'Arial Narrow',Arial,sans-serif;font-size:9.5pt;color:#ccc;font-weight:900;letter-spacing:.12em;margin-bottom:1.5mm}
.song-title{font-family:Impact,'Arial Narrow',Arial,sans-serif;font-size:32pt;font-weight:900;text-transform:uppercase;letter-spacing:.04em;line-height:.92;word-break:break-word}
.song-meta{display:flex;flex-wrap:wrap;gap:3.5pt;margin-top:4mm}
.badge{background:#111;color:#fff;font-size:7.5pt;font-weight:700;letter-spacing:.09em;text-transform:uppercase;padding:2pt 5.5pt;border-radius:2pt}
.song-divider{border:none;border-top:2.5px solid #000;margin:4mm 0 5mm}
.song-lyrics{font-family:'Courier New',Courier,monospace;font-size:10.5pt;line-height:1.65;white-space:pre-wrap;font-weight:700}
.section-label{display:inline-block;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;font-size:6.5pt;font-weight:700;letter-spacing:.12em;text-transform:uppercase;background:#111;color:#fff;padding:1.5pt 5pt;border-radius:2pt;box-shadow:0 1.5pt 4pt rgba(0,0,0,.38);margin-bottom:1pt}
.transition{margin-top:7mm;padding:3mm 4mm;border-left:3px solid #000;font-size:8.5pt;font-style:italic;color:#444;background:#f7f7f7}
</style></head><body>`;

      // ── cover
      html += `<div class="cover">
  <div>
    <div class="cover-eyebrow">setlist</div>
    <div class="cover-title">${escapeHtml(set.title)}</div>`;
      if (eventLine) html += `<div class="cover-subtitle">${eventLine}</div>`;
      html += `<hr class="cover-divider">
    <div>`;
      for (let i = 0; i < songs.length; i++) {
        const s = songs[i];
        const d = await loadSongDetail(s.id).catch(() => null);
        const key = s.key_center || d?.key_center;
        const bpm = d?.bpm;
        const capo = s.capo_position ?? d?.capo_position ?? 0;
        const parts: string[] = [];
        if (key) parts.push(escapeHtml(String(key)));
        if (bpm) parts.push(`♩ ${bpm}`);
        if (capo > 0) parts.push(`Capo ${capo}`);
        const songType = (d?.song_type || "").trim();
        const isCover = songType.toLowerCase() === "cover";
        const typeTag = songType
          ? ` <span class="tl-type${isCover ? " is-cover" : ""}">${escapeHtml(isCover ? "Cover" : "Original")}</span>`
          : "";
        html += `<div class="tl-row">
          <span class="tl-num">${String(i + 1).padStart(2, "0")}</span>
          <span class="tl-title">${escapeHtml(s.title)}${typeTag}</span>
          <span class="tl-meta">${parts.join(" · ")}</span>
        </div>`;
      }
      html += `</div>
  </div>
  <div class="cover-brand">generado por riffbase</div>
</div>`;

      // ── song pages
      for (let i = 0; i < songs.length; i++) {
        const song = songs[i];
        const detail = await loadSongDetail(song.id).catch(() => null);
        const lyrics = detail ? formatLyricsForPerformance(String(detail.lyrics || ""), 0) : "";
        const badges = metaBadges(song, detail);
        const note = transitionNotes[String(song.id)];
        html += `<div class="song-page">
  <div class="song-pos">${String(i + 1).padStart(2, "0")} / ${songs.length}</div>
  <div class="song-title">${escapeHtml(song.title)}</div>`;
        if (badges) html += `<div class="song-meta">${badges}</div>`;
        const lyricsHtml = lyrics.split(/\r?\n/).map(line => {
          const tr = line.trim();
          if (tr.startsWith("[") && tr.endsWith("]") && tr.length > 2) {
            return `<span class="section-label">${escapeHtml(tr.slice(1, -1).trim())}</span>`;
          }
          return escapeHtml(line);
        }).join("\n");
        html += `<hr class="song-divider">
  <pre class="song-lyrics">${lyricsHtml}</pre>`;
        if (note) html += `<div class="transition">${escapeHtml(t("perfTransitionPrefix"))} ${escapeHtml(note)}</div>`;
        html += `</div>`;
      }

      html += `<div class="print-bar">
  <span>riffbase · ${escapeHtml(set.title)}</span>
  <button type="button" id="print-now">Imprimir / Guardar PDF</button>
</div>
</body></html>`;
      const blob = new Blob([html], { type: "text/html;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const w = window.open(url, "_blank");
      if (!w) {
        URL.revokeObjectURL(url);
        showToast(t("setlistPrintEnablePopups"), "error");
        return;
      }
      w.addEventListener("unload", () => URL.revokeObjectURL(url), { once: true });
      // Sin onclick en el HTML (la CSP no deja scripts en línea): el botón se engancha desde aquí.
      w.addEventListener("load", () => w.document.getElementById("print-now")?.addEventListener("click", () => w.print()), { once: true });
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
          await fetchOk(`${API_SETLISTS}/${set_id}`, { method: "DELETE", credentials: "include"});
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
