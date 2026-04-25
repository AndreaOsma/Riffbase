/**
 * Setlist strip in score mode: navigation, context links, and song order UI.
 */

import { t } from "../i18n";
import { fetchJson } from "../utils/http";
import { API_SETLISTS } from "../config";
import { buildScoreContextHref } from "./score-context-href";

export type ScoreContextSong = { id: number; title: string };

export type ScoreSetlistPanelDeps = {
  hasScoreContext: boolean;
  scoreSetlistParam: string | null;
  scoreEventParam: string | null;
  scoreIdx: number;
  sidParam: string | null;
  contextPanel: HTMLDivElement | null;
  contextTitleEl: HTMLElement | null;
  contextSubEl: HTMLElement | null;
  contextSetlistLink: HTMLAnchorElement | null;
  contextEventLink: HTMLAnchorElement | null;
  btnScorePrevSong: HTMLButtonElement | null;
  btnScoreNextSong: HTMLButtonElement | null;
  songSelect: HTMLSelectElement | null;
};

/** Setlist navigation strip when opening score from a setlist (URL context). */
export function registerScoreSetlistPanel(deps: ScoreSetlistPanelDeps): void {
  const {
    hasScoreContext,
    scoreSetlistParam,
    scoreEventParam,
    scoreIdx,
    sidParam,
    contextPanel,
    contextTitleEl,
    contextSubEl,
    contextSetlistLink,
    contextEventLink,
    btnScorePrevSong,
    btnScoreNextSong,
    songSelect,
  } = deps;

  let scoreContextSongs: ScoreContextSong[] = [];
  let scoreContextTitle = "";

  const updateScoreContextDisplay = () => {
    if (!hasScoreContext || !songSelect || !contextSubEl || !btnScorePrevSong || !btnScoreNextSong) return;
    const selectedSongId = Number.parseInt(songSelect.value || "", 10);
    const activeIdx = scoreContextSongs.findIndex((s) => s.id === selectedSongId);
    if (activeIdx < 0) {
      contextSubEl.textContent = t("scoreContextSetlistSongs", { n: scoreContextSongs.length });
      btnScorePrevSong.disabled = true;
      btnScoreNextSong.disabled = true;
      return;
    }
    contextSubEl.textContent = t("scoreContextPosition", {
      i: activeIdx + 1,
      n: scoreContextSongs.length,
      title: scoreContextSongs[activeIdx].title,
    });
    btnScorePrevSong.disabled = activeIdx <= 0;
    btnScoreNextSong.disabled = activeIdx >= scoreContextSongs.length - 1;
    const nextHref = buildScoreContextHref({
      songId: selectedSongId,
      setlistId: scoreSetlistParam,
      eventId: scoreEventParam,
      idx: activeIdx,
    });
    if (location.search !== nextHref.slice(1)) {
      history.replaceState(null, "", nextHref);
    }
  };

  if (!hasScoreContext || !contextPanel) return;

  contextPanel.style.display = "block";
  if (contextTitleEl) contextTitleEl.textContent = t("scoreContextTitle");
  if (contextSubEl) contextSubEl.textContent = t("scoreContextLoading");
  if (contextSetlistLink) contextSetlistLink.href = `/?view=setlist&setlist=${scoreSetlistParam}`;
  if (contextEventLink && scoreEventParam) {
    contextEventLink.style.display = "";
    contextEventLink.href = `/?view=event&event=${scoreEventParam}`;
  }
  void fetchJson<unknown>(`${API_SETLISTS}/${scoreSetlistParam}`, { credentials: "same-origin" })
    .then((set) => {
      const s = set as { title?: string; songs?: { id: unknown; title?: string }[] };
      scoreContextTitle = String(s?.title || t("defaultSetlistTitle"));
      scoreContextSongs = Array.isArray(s?.songs)
        ? s.songs!
            .map((song) => ({ id: Number(song.id), title: String(song.title || t("genericSong")) }))
            .filter((song: ScoreContextSong) => Number.isFinite(song.id))
        : [];
      if (contextTitleEl) contextTitleEl.textContent = scoreContextTitle;
      if (contextSubEl) {
        if (!scoreContextSongs.length) contextSubEl.textContent = t("scoreContextEmpty");
        else {
          const i = Math.max(1, scoreIdx + 1);
          const title = scoreContextSongs[Math.min(scoreIdx, scoreContextSongs.length - 1)].title;
          contextSubEl.textContent = t("scoreContextPosition", { i, n: scoreContextSongs.length, title });
        }
      }
      if (songSelect && scoreContextSongs.length > 0) {
        const fallbackIdx = Math.min(scoreIdx, scoreContextSongs.length - 1);
        const sidAsNum = Number.parseInt(String(sidParam || ""), 10);
        const sidIdx = Number.isFinite(sidAsNum) ? scoreContextSongs.findIndex((song) => song.id === sidAsNum) : -1;
        const startIdx = sidIdx >= 0 ? sidIdx : fallbackIdx;
        const currentCandidate = Number.parseInt(songSelect.value || "", 10);
        const shouldForceContextSong =
          !Number.isFinite(currentCandidate) || !scoreContextSongs.some((song) => song.id === currentCandidate);
        if (shouldForceContextSong || currentCandidate !== scoreContextSongs[startIdx].id) {
          songSelect.value = String(scoreContextSongs[startIdx].id);
          songSelect.dispatchEvent(new Event("change"));
        }
      }
      updateScoreContextDisplay();
    })
    .catch(() => {
      if (contextSubEl) contextSubEl.textContent = t("scoreContextLoadError");
    });
  btnScorePrevSong?.addEventListener("click", () => {
    if (!songSelect || !scoreContextSongs.length) return;
    const selectedSongId = Number.parseInt(songSelect.value || "", 10);
    const activeIdx = scoreContextSongs.findIndex((s) => s.id === selectedSongId);
    if (activeIdx <= 0) return;
    location.href = buildScoreContextHref({
      songId: scoreContextSongs[activeIdx - 1].id,
      setlistId: scoreSetlistParam,
      eventId: scoreEventParam,
      idx: activeIdx - 1,
    });
  });
  btnScoreNextSong?.addEventListener("click", () => {
    if (!songSelect || !scoreContextSongs.length) return;
    const selectedSongId = Number.parseInt(songSelect.value || "", 10);
    const activeIdx = scoreContextSongs.findIndex((s) => s.id === selectedSongId);
    if (activeIdx < 0 || activeIdx >= scoreContextSongs.length - 1) return;
    location.href = buildScoreContextHref({
      songId: scoreContextSongs[activeIdx + 1].id,
      setlistId: scoreSetlistParam,
      eventId: scoreEventParam,
      idx: activeIdx + 1,
    });
  });
  songSelect?.addEventListener("change", updateScoreContextDisplay);
}
