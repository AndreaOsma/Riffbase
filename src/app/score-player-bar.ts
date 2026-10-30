/**
 * Player bar for an AlphaTab-rendered score: transport, speed, loop, metronome / count-in
 * (minimal) plus view, layout, zoom, transpose, mixer, print and export (detailed).
 */

import { t } from "../i18n";
import type { AlphaTabRenderer, ScoreLayout, ScoreStaveView } from "../osmd/AlphaTabRenderer";
import { readRehearsalPrefs, writeRehearsalPrefs } from "../utils/rehearsal-prefs";
import { escapeHtml } from "../utils/sanitize";
import { icon } from "../utils/icons";
import { listSections } from "../integrations/alphatab/editor/score-ops";

export interface ScorePlayerBar {
  /** Rebuild the mixer after a (re)load. */
  refreshTracks(): void;
  destroy(): void;
}

const NARROW_QUERY = "(max-width: 720px)";

function fmtTime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function markup(detailed: boolean): string {
  const view = (v: ScoreStaveView, label: string) =>
    `<button type="button" class="btn btn-ghost btn-compact spb-seg" data-view="${v}" aria-pressed="false">${label}</button>`;
  const layout = (l: ScoreLayout, label: string) =>
    `<button type="button" class="btn btn-ghost btn-compact spb-seg" data-layout="${l}" aria-pressed="false">${label}</button>`;
  return `
  <div class="spb-row spb-row--main">
    <button type="button" class="btn btn-primary spb-play" data-act="play" aria-label="${t("playerPlay")}" disabled>${icon("play")}</button>
    <button type="button" class="btn btn-ghost spb-icon" data-act="stop" aria-label="${t("playerStop")}" disabled>${icon("stop", { size: 16 })}</button>
    <span class="spb-time" aria-live="off"><span data-el="cur">0:00</span> / <span data-el="end">0:00</span></span>
    <span class="spb-status" data-el="status" role="status">${t("playerLoading")}</span>
    <label class="spb-speed">
      <span class="spb-label">${t("playerSpeed")}</span>
      <input type="range" min="25" max="150" step="5" value="100" data-el="speed" aria-label="${t("playerSpeed")}" />
      <output data-el="speed-out">100%</output>
    </label>
    <button type="button" class="btn btn-ghost spb-toggle" data-act="metronome" aria-pressed="false" aria-label="${t("playerMetronome")}" title="${t("playerMetronome")}">${icon("metronome")}<span class="spb-text"> ${t("playerMetronome")}</span></button>
    <button type="button" class="btn btn-ghost spb-toggle" data-act="countin" aria-pressed="false" aria-label="${t("playerCountIn")}" title="${t("playerCountIn")}">1·2·3·4</button>
    <button type="button" class="btn btn-ghost spb-toggle" data-act="loop" aria-pressed="false" disabled title="${t("playerLoopHint")}" aria-label="${t("playerLoop")}">${icon("loop")} <span data-el="loop-label" class="spb-text">${t("playerLoop")}</span></button>
    <label class="spb-group" data-el="section-wrap" hidden>
      <span class="spb-label">${t("playerSection")}</span>
      <select data-el="section" aria-label="${t("playerSectionLoop")}"></select>
    </label>
    <button type="button" class="btn btn-ghost spb-more" data-act="more" aria-expanded="${detailed}" aria-label="${detailed ? t("playerLessControls") : t("playerMoreControls")}">${icon("settings")}<span class="spb-text"> ${detailed ? t("playerLessControls") : t("playerMoreControls")}</span></button>
  </div>
  <div class="spb-row spb-row--detail" data-el="detail" ${detailed ? "" : "hidden"}>
    <div class="spb-group" role="group" aria-label="${t("playerView")}">
      <span class="spb-label">${t("playerView")}</span>
      ${view("tab", t("playerViewTab"))}${view("score", t("playerViewScore"))}${view("both", t("playerViewBoth"))}
    </div>
    <div class="spb-group" role="group" aria-label="${t("playerLayout")}">
      <span class="spb-label">${t("playerLayout")}</span>
      ${layout("page", t("playerLayoutPage"))}${layout("horizontal", t("playerLayoutHorizontal"))}
    </div>
    <div class="spb-group">
      <button type="button" class="btn btn-ghost spb-icon" data-act="zoom-out" aria-label="${t("playerZoomOut")}">−</button>
      <output data-el="zoom">90%</output>
      <button type="button" class="btn btn-ghost spb-icon" data-act="zoom-in" aria-label="${t("playerZoomIn")}">+</button>
    </div>
    <label class="spb-group">
      <span class="spb-label">${t("playerTranspose")}</span>
      <select data-el="transpose" aria-label="${t("playerTranspose")}">
        ${Array.from({ length: 25 }, (_, i) => i - 12)
          .map((n) => `<option value="${n}" ${n === 0 ? "selected" : ""}>${n > 0 ? `+${n}` : n}</option>`)
          .join("")}
      </select>
    </label>
    <div class="spb-group">
      <button type="button" class="btn btn-ghost btn-compact" data-act="print">${t("playerPrint")}</button>
      <span class="spb-label">${t("playerExport")}</span>
      <button type="button" class="btn btn-ghost btn-compact" data-act="export-gp">${t("playerExportGp")}</button>
      <button type="button" class="btn btn-ghost btn-compact" data-act="export-midi">${t("playerExportMidi")}</button>
      <button type="button" class="btn btn-ghost btn-compact" data-act="export-wav">${t("playerExportWav")}</button>
    </div>
    <div class="spb-mixer" data-el="mixer" role="group" aria-label="${t("playerTracks")}"></div>
  </div>`;
}

/**
 * Mount the player bar into `host`, driving `renderer`. `filename` (no extension) names exports.
 * Space toggles play/pause while focus is not in a text field.
 */
export function mountScorePlayerBar(
  host: HTMLElement,
  renderer: AlphaTabRenderer,
  opts: { filename?: () => string } = {},
): ScorePlayerBar {
  const prefs = readRehearsalPrefs();
  let detailed = prefs.playerDetailed;
  host.classList.add("score-player-bar");
  host.setAttribute("role", "toolbar");
  host.setAttribute("aria-label", t("playerBarLabel"));
  host.innerHTML = markup(detailed);

  const q = <T extends HTMLElement>(sel: string) => host.querySelector<T>(sel);
  const el = (name: string) => q<HTMLElement>(`[data-el="${name}"]`);
  const act = (name: string) => q<HTMLButtonElement>(`[data-act="${name}"]`);
  const status = el("status")!;
  const baseName = () => (opts.filename?.() || "riffbase-score").replace(/[^\w.-]+/g, "-");

  let selection: { startMeasure: number; endMeasure: number } | null = null;

  // ── initial settings from prefs ──
  const narrow = window.matchMedia(NARROW_QUERY);
  const effectiveLayout = (): ScoreLayout => readRehearsalPrefs().playerLayout ?? (narrow.matches ? "horizontal" : "page");
  renderer.setStaveView(prefs.playerView);
  renderer.setLayout(effectiveLayout());
  renderer.setScale(prefs.playerScale);

  function setStatus(text: string): void {
    status.textContent = text;
    status.hidden = !text;
  }

  function syncPressed(): void {
    const hasTab = renderer.hasTablature();
    host.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.view === renderer.staveView));
      if (b.dataset.view === "tab") b.disabled = !hasTab;
    });
    host.querySelectorAll<HTMLButtonElement>("[data-layout]").forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.layout === renderer.layout)));
    act("metronome")?.setAttribute("aria-pressed", String(renderer.metronomeOn));
    act("countin")?.setAttribute("aria-pressed", String(renderer.countInOn));
    act("loop")?.setAttribute("aria-pressed", String(renderer.isLooping && renderer.hasPlaybackRange));
    const zoom = el("zoom");
    if (zoom) zoom.textContent = `${Math.round(renderer.scale * 100)}%`;
  }

  function setPlaying(playing: boolean): void {
    const btn = act("play");
    if (!btn) return;
    btn.innerHTML = icon(playing ? "pause" : "play");
    btn.setAttribute("aria-label", playing ? t("playerPause") : t("playerPlay"));
  }

  renderer.onPlayerReady = () => {
    act("play")!.disabled = false;
    act("stop")!.disabled = false;
    setStatus("");
    renderer.setMetronome(readRehearsalPrefs().playerMetronome);
    renderer.setCountIn(readRehearsalPrefs().playerCountIn);
    renderer.setPlaybackSpeed(Number((el("speed") as HTMLInputElement).value) / 100);
    syncPressed();
  };
  renderer.onPlayingChange = setPlaying;
  renderer.onTimeChange = ({ currentMs, endMs }) => {
    el("cur")!.textContent = fmtTime(currentMs);
    el("end")!.textContent = fmtTime(endMs);
  };
  renderer.onSelectionRange = (range) => {
    selection = range;
    const loop = act("loop")!;
    loop.disabled = !range;
    el("loop-label")!.textContent = range
      ? t("playerLoopRange", { a: range.startMeasure, b: range.endMeasure })
      : t("playerLoop");
    // alphaTab already restricted playback to the drag selection; loop only when the toggle is on.
    if (!range) renderer.setLooping(false);
    syncPressed();
  };

  // ── listeners ──
  const onClick = (e: Event) => {
    const target = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!target || !host.contains(target)) return;
    if (target.dataset.view) {
      renderer.setStaveView(target.dataset.view as ScoreStaveView);
      writeRehearsalPrefs({ playerView: renderer.staveView });
      syncPressed();
      return;
    }
    if (target.dataset.layout) {
      renderer.setLayout(target.dataset.layout as ScoreLayout);
      writeRehearsalPrefs({ playerLayout: renderer.layout });
      syncPressed();
      return;
    }
    const trackIdx = Number(target.dataset.trackIdx ?? -1);
    switch (target.dataset.act) {
      case "play": renderer.play(); break;
      case "stop": renderer.stop(); break;
      case "metronome":
        renderer.setMetronome(!renderer.metronomeOn);
        writeRehearsalPrefs({ playerMetronome: renderer.metronomeOn });
        break;
      case "countin":
        renderer.setCountIn(!renderer.countInOn);
        writeRehearsalPrefs({ playerCountIn: renderer.countInOn });
        break;
      case "loop":
        if (selection) {
          const on = !(renderer.isLooping && renderer.hasPlaybackRange);
          if (on) renderer.setPlaybackRange(selection.startMeasure, selection.endMeasure);
          else renderer.setLooping(false);
        }
        break;
      case "more":
        detailed = !detailed;
        el("detail")!.hidden = !detailed;
        target.setAttribute("aria-expanded", String(detailed));
        target.setAttribute("aria-label", detailed ? t("playerLessControls") : t("playerMoreControls"));
        target.querySelector(".spb-text")!.textContent = ` ${detailed ? t("playerLessControls") : t("playerMoreControls")}`;
        writeRehearsalPrefs({ playerDetailed: detailed });
        break;
      case "zoom-in":
      case "zoom-out": {
        const next = Math.round((renderer.scale + (target.dataset.act === "zoom-in" ? 0.1 : -0.1)) * 10) / 10;
        renderer.setScale(Math.min(1.6, Math.max(0.5, next)));
        writeRehearsalPrefs({ playerScale: renderer.scale });
        break;
      }
      case "print": renderer.print(); break;
      case "export-gp": {
        const bytes = renderer.exportGp7();
        if (bytes) downloadBlob(new Blob([bytes], { type: "application/octet-stream" }), `${baseName()}.gp`);
        else setStatus(t("playerExportFailed"));
        break;
      }
      case "export-midi": {
        const bytes = renderer.exportMidi();
        if (bytes) downloadBlob(new Blob([bytes], { type: "audio/midi" }), `${baseName()}.mid`);
        else setStatus(t("playerExportFailed"));
        break;
      }
      case "export-wav":
        target.disabled = true;
        setStatus(t("playerExportWavProgress", { pct: 0 }));
        renderer
          .exportWav((r) => setStatus(t("playerExportWavProgress", { pct: Math.round(r * 100) })))
          .then((blob) => {
            if (!blob) throw new Error("empty");
            downloadBlob(blob, `${baseName()}.wav`);
            setStatus(t("playerExportDone"));
          })
          .catch(() => setStatus(t("playerExportFailed")))
          .finally(() => { target.disabled = false; });
        break;
      case "mute":
        renderer.muteTrack(trackIdx, !renderer.isMuted(trackIdx));
        target.setAttribute("aria-pressed", String(renderer.isMuted(trackIdx)));
        break;
      case "solo":
        renderer.soloTrack(trackIdx, !renderer.isSoloed(trackIdx));
        target.setAttribute("aria-pressed", String(renderer.isSoloed(trackIdx)));
        break;
      default:
        return;
    }
    syncPressed();
  };

  const onInput = (e: Event) => {
    const target = e.target as HTMLInputElement | HTMLSelectElement;
    if (target.dataset.el === "speed") {
      const pct = Number(target.value);
      renderer.setPlaybackSpeed(pct / 100);
      el("speed-out")!.textContent = `${pct}%`;
    } else if (target.dataset.el === "section") {
      const [a, b] = target.value.split("-").map(Number);
      if (a && b) {
        const apply = () => {
          if (renderer.setPlaybackRange(a, b)) {
            selection = { startMeasure: a, endMeasure: b };
            el("loop-label")!.textContent = t("playerLoopRange", { a, b });
            act("loop")!.disabled = false;
            syncPressed();
          }
        };
        renderer.whenMidiReady(apply);
      } else {
        renderer.clearPlaybackRange();
        selection = null;
        act("loop")!.disabled = true;
        el("loop-label")!.textContent = t("playerLoop");
        syncPressed();
      }
    } else if (target.dataset.el === "transpose") {
      renderer.setTransposition(Number(target.value));
    } else if (target.dataset.trackVol !== undefined) {
      renderer.setTrackVolume(Number(target.dataset.trackVol), Number(target.value) / 100);
    }
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.code !== "Space" || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    const tgt = e.target as HTMLElement | null;
    if (tgt?.closest("input, textarea, select, [contenteditable='true'], button")) return;
    if (!host.isConnected || host.offsetParent === null || act("play")?.disabled) return;
    e.preventDefault();
    renderer.play();
  };

  const onNarrowChange = () => {
    if (readRehearsalPrefs().playerLayout === null) {
      renderer.setLayout(effectiveLayout());
      syncPressed();
    }
  };

  host.addEventListener("click", onClick);
  host.addEventListener("input", onInput);
  document.addEventListener("keydown", onKey);
  narrow.addEventListener("change", onNarrowChange);
  syncPressed();

  function refreshSections(): void {
    const wrap = el("section-wrap");
    const select = q<HTMLSelectElement>('[data-el="section"]');
    const score = renderer.getScore();
    if (!wrap || !select) return;
    const sections = score ? listSections(score) : [];
    wrap.hidden = sections.length === 0;
    const current = select.value;
    select.innerHTML = `<option value="">—</option>` + sections
      .map((sec) => `<option value="${sec.startMeasure}-${sec.endMeasure}">${escapeHtml(sec.label)} (${sec.startMeasure}–${sec.endMeasure})</option>`)
      .join("");
    if ([...select.options].some((o) => o.value === current)) select.value = current;
  }

  function refreshTracks(): void {
    syncPressed();
    refreshSections();
    const mixer = el("mixer");
    if (!mixer) return;
    const tracks = renderer.getTracks();
    mixer.hidden = tracks.length === 0;
    mixer.innerHTML = tracks
      .map((tr) => {
        const raw = tr.name || tr.shortName || `Track ${tr.index + 1}`;
        const name = escapeHtml(raw);
        const vol = Math.round(renderer.getTrackVolume(tr.index) * 100);
        return `<div class="spb-track">
          <span class="spb-track-name" title="${name}">${name}</span>
          <button type="button" class="btn btn-ghost btn-compact spb-ms" data-act="mute" data-track-idx="${tr.index}" aria-pressed="${renderer.isMuted(tr.index)}" aria-label="${escapeHtml(t("playerMute", { name: raw }))}">M</button>
          <button type="button" class="btn btn-ghost btn-compact spb-ms" data-act="solo" data-track-idx="${tr.index}" aria-pressed="${renderer.isSoloed(tr.index)}" aria-label="${escapeHtml(t("playerSolo", { name: raw }))}">S</button>
          <input type="range" min="0" max="200" step="5" value="${vol}" data-track-vol="${tr.index}" aria-label="${escapeHtml(t("playerVolume", { name: raw }))}" />
        </div>`;
      })
      .join("");
  }

  return {
    refreshTracks,
    destroy() {
      host.removeEventListener("click", onClick);
      host.removeEventListener("input", onInput);
      document.removeEventListener("keydown", onKey);
      narrow.removeEventListener("change", onNarrowChange);
      renderer.onPlayerReady = undefined;
      renderer.onPlayingChange = undefined;
      renderer.onTimeChange = undefined;
      renderer.onSelectionRange = undefined;
      host.innerHTML = "";
    },
  };
}
