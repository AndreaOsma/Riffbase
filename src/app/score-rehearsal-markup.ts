/**
 * HTML string builders for the score rehearsal layout and controls.
 */

import { t } from "../i18n";
import { escapeHtml } from "../utils/sanitize";

/** Static HTML shell for the score + TAB rehearsal view. */
export function buildScoreRehearsalMarkup(appTitle: string, routeIndex: string): string {
  return `<div id="visual-pulse" style="position:fixed; inset:0; pointer-events:none; z-index:9998; background:var(--accent); opacity:0; transition:opacity 0.1s;"></div>
<header style="margin-top:1rem; display:flex; justify-content:space-between; align-items:center;"><h1>${appTitle}</h1><a class="theme-toggle" href="${routeIndex}" style="text-decoration:none; font-size:1.5rem;">🏠</a></header>
<div id="score-context-panel" class="panel" style="display:none; margin-top:1rem; border-color:var(--accent);">
  <div style="display:flex; justify-content:space-between; align-items:center; gap:0.8rem; flex-wrap:wrap;">
    <div>
      <strong id="score-context-title">${t("scoreContextTitle")}</strong>
      <div id="score-context-sub" style="font-size:0.78rem; color:var(--muted); margin-top:0.2rem;">${t("scoreContextLoading")}</div>
    </div>
    <div style="display:flex; gap:0.45rem; flex-wrap:wrap;">
      <button id="btn-score-prev-song" class="btn btn-ghost btn-compact">${t("scoreBtnPrevSong")}</button>
      <button id="btn-score-next-song" class="btn btn-primary btn-compact">${t("scoreBtnNextSong")}</button>
      <a id="lnk-score-open-setlist" class="btn btn-ghost btn-compact" href="/?view=setlists">${t("scoreLnkSetlist")}</a>
      <a id="lnk-score-open-event" class="btn btn-ghost btn-compact" href="/?view=calendar" style="display:none;">${t("scoreLnkEvent")}</a>
    </div>
  </div>
</div>
<details class="panel song-panel" open style="margin-top:1.5rem;"><summary>${t("scorePanelSong")}</summary><div class="panel-body stack" style="gap:0.5rem;"><select id="song-select" style="width:100%; padding:0.6rem;"></select><div style="display:flex; gap:0.5rem; flex-wrap:wrap;"><select id="arrangement-select" style="min-width:200px; padding:0.5rem;"></select><button id="btn-arrangement-new" class="btn btn-ghost btn-compact">+ Arr.</button><select id="track-select" style="min-width:220px; padding:0.5rem;"></select><button id="btn-track-new" class="btn btn-ghost btn-compact">+ Track</button></div></div></details>
<nav class="toolbar" style="margin-top:1rem;">
  <a class="btn btn-ghost btn-compact" href="/?view=songs">${t("scoreNavLyrics")}</a>
  <button id="btn-view-score" class="btn btn-primary btn-compact">${t("menuScores")}</button>
  <button id="btn-view-tab" class="btn btn-ghost btn-compact">${t("scorePanelTab")}</button>
  <label class="label-muted" style="margin:0; display:flex; align-items:center; gap:0.45rem;">${t("scoreNavCursor")}<input id="notation-cursor-range" type="range" min="1" max="1" value="1" style="width:160px;" /><span id="notation-cursor-label" class="badge" style="font-size:0.62rem;">1/1</span></label>
  <details class="toolbar-group">
    <summary>${t("scoreGroupTasks")}</summary>
    <div class="toolbar-group-body">
      <button id="btn-prev-measure" class="btn btn-ghost btn-compact">${t("scoreBtnPrevMeas")}</button>
      <span id="measure-now" class="badge" style="font-size:0.62rem;">${t("scoreMeasureDash")}</span>
      <button id="btn-next-measure" class="btn btn-ghost btn-compact">${t("scoreBtnNextMeas")}</button>
      <span id="active-section" class="badge" style="font-size:0.62rem;">${t("scoreSectionDash")}</span>
      <button id="btn-prev-page" class="btn btn-ghost btn-compact" style="display:none;">${t("scorePagePrev")}</button>
      <span id="score-page-inline" class="badge" style="font-size:0.62rem; display:none;">${t("scorePageDash")}</span>
      <button id="btn-next-page" class="btn btn-ghost btn-compact" style="display:none;">${t("scorePageNext")}</button>
      <button id="btn-zoom-out-inline" class="btn btn-ghost btn-compact">${t("scoreZoomMinus")}</button>
      <span id="score-zoom-inline" class="badge" style="font-size:0.62rem;">100%</span>
      <button id="btn-zoom-in-inline" class="btn btn-ghost btn-compact">${t("scoreZoomPlus")}</button>
      <button id="btn-zoom-reset" class="btn btn-ghost btn-compact">${t("scoreZoomReset")}</button>
      <button id="btn-live-mode" class="btn btn-ghost">${t("scoreLiveMode")}</button>
      <button id="btn-auto-scroll" class="btn btn-ghost">${t("scoreAutoScroll")}</button>
      <button id="btn-click-track" class="btn btn-ghost">${t("scoreClick")}</button>
      <span id="metronome-status" class="badge" style="font-size:0.62rem;">${t("scoreClickOff")}</span>
      <span id="metronome-count" class="badge" style="font-size:0.62rem;">${t("scoreMetronomeCountDash")}</span>
      <button id="btn-teleprompter" class="btn btn-ghost">${t("scoreTeleprompter")}</button>
      <span id="bpm-badge" class="badge" style="font-size:0.62rem;">120 BPM</span>
      <button id="btn-bpm-half" class="btn btn-ghost btn-compact">${t("scoreBpmHalf")}</button>
      <button id="btn-bpm-double" class="btn btn-ghost btn-compact">${t("scoreBpmDouble")}</button>
      <button id="btn-member-mode" class="btn btn-ghost btn-compact" title="Personaliza el ensayo para tus instrumentos">Modo ensayo</button>
      <select id="sel-loop-section" style="max-width:170px;"><option value="">${t("scoreSectionFull")}</option></select>
      <button id="btn-jump-section" class="btn btn-ghost">${t("scoreJump")}</button>
      <button id="btn-loop-section" class="btn btn-ghost">${t("scoreLoop")}</button>
      <button id="btn-notation-simulate" class="btn btn-ghost btn-compact" title="${t("scoreTabSimulate")}">▶</button>
      <button id="tune-e" class="btn btn-ghost btn-compact">E</button>
      <button id="tune-eb" class="btn btn-ghost btn-compact">Eb</button>
      <button id="tune-dropd" class="btn btn-ghost btn-compact">Drop D</button>
      <button id="tune-stop" class="btn btn-ghost btn-compact">${t("scoreTuneStop")}</button>
    </div>
  </details>
</nav>
<section id="score-view-panel" class="panel score-panel" style="margin-top:2rem;"><div id="osmd-container"></div><div id="err-score" class="error"></div></section>
<section id="tab-view-panel" class="panel" style="margin-top:1rem; display:none;">
  <h2 style="margin:0 0 0.8rem 0;">${t("scorePanelTab")}</h2>
  <div class="panel-body stack" style="padding:1rem;">
    <div style="display:flex; gap:0.6rem; flex-wrap:wrap; align-items:center;">
      <select id="tab-instrument" style="max-width:180px;">
        <option value="guitar">${t("scoreTabGuitar")}</option>
        <option value="bass">${t("scoreTabBass")}</option>
        <option value="drums">${t("scoreTabDrums")}</option>
        <option value="keyboard">${t("songTrackInstrumentKeyboard")}</option>
      </select>
      <select id="tab-sim-preset" style="max-width:190px;"></select>
      <button id="btn-tab-template" class="btn btn-ghost btn-compact">${t("scoreTabTemplate")}</button>
      <button id="btn-tab-export-wav" class="btn btn-ghost btn-compact">${t("scoreTabExportWav")}</button>
      <span id="tab-status" class="badge" style="font-size:0.62rem;">${t("scoreTabReady")}</span>
      <span id="tab-play-step" class="badge" style="font-size:0.62rem;">${t("scoreTabStepDash")}</span>
    </div>
    <div style="display:flex; gap:0.65rem; flex-wrap:wrap; align-items:center;">
      <select id="tab-section-select" style="max-width:220px;">
        <option value="">${t("scoreSectionFull")}</option>
      </select>
      <button id="btn-tab-save-section" class="btn btn-ghost btn-compact">${t("scoreSave")} · ${t("songSectionLabel")}</button>
      <button id="btn-tab-apply-section" class="btn btn-ghost btn-compact">${t("scoreJump")} · ${t("songSectionLabel")}</button>
      <label class="label-muted" style="margin:0;">${t("scoreSwing")} <input id="tab-sim-swing" type="range" min="0" max="30" value="0" style="width:120px;" /></label>
      <label class="label-muted" style="margin:0;">${t("scoreHuman")} <input id="tab-sim-humanize" type="range" min="0" max="30" value="8" style="width:120px;" /></label>
      <label class="label-muted" style="margin:0;">${t("scoreVol")} <input id="tab-sim-volume" type="range" min="20" max="160" value="100" style="width:120px;" /></label>
      <label class="label-muted" style="margin:0;">${t("scoreDecay")} <input id="tab-sim-decay" type="range" min="45" max="150" value="100" style="width:120px;" title="${t("scoreDecayTitle")}" /></label>
      <label class="label-muted" style="margin:0;">${t("scoreLoopStart")} <input id="tab-loop-start" type="number" min="1" value="1" style="width:70px;" /></label>
      <label class="label-muted" style="margin:0;">${t("scoreLoopEnd")} <input id="tab-loop-end" type="number" min="1" value="16" style="width:70px;" /></label>
      <button id="btn-tab-loop-toggle" class="btn btn-ghost btn-compact">${t("scoreLoopOff")}</button>
      <button id="btn-tab-reset-cursor" type="button" class="btn btn-ghost btn-compact">${t("scoreResetCursor")}</button>
    </div>
    <div id="tab-keyboard-visual" class="tab-keyboard-visual" style="display:none;"></div>
    <div id="tab-preview-panel" class="tab-preview-panel">
      <div class="tab-preview-scroll">
        <div id="tab-preview-grid" class="tab-preview-host" role="img" aria-label="${escapeHtml(t("scoreTabPreviewAria"))}"></div>
      </div>
      <div style="display:flex; gap:0.45rem; align-items:center; flex-wrap:wrap;">
        <button id="btn-tab-prev-page" class="btn btn-ghost btn-compact">${t("scorePagePrev")}</button>
        <span id="tab-page-inline" class="badge" style="font-size:0.62rem;">${t("scorePageDash")}</span>
        <button id="btn-tab-next-page" class="btn btn-ghost btn-compact">${t("scorePageNext")}</button>
      </div>
    </div>
    <textarea id="tab-editor" class="tab-editor" spellcheck="false" style="display:none;" aria-hidden="true" placeholder="E| 0 - 2 - 3 - 2 - 0 - - -&#10;B| - - - - - - - -&#10;G| - - - - - - - -&#10;D| - - - - - - - -&#10;A| - - - - - - - -&#10;E| - - - - - - - -"></textarea>
    <div id="tab-active-ruler-wrap" class="tab-active-ruler-wrap" hidden>
      <div id="tab-active-ruler" class="tab-active-ruler" role="presentation"></div>
    </div>
    <div class="tab-composer">
      <div class="tab-composer-row">
        <button id="btn-tab-step-prev" class="btn btn-ghost btn-compact">${t("scoreStepPrev")}</button>
        <label class="label-muted" style="margin:0;">${t("scoreStepLabel")}</label>
        <input id="tab-step-input" type="number" min="1" value="1" style="width:4.6rem;" />
        <button id="btn-tab-step-next" class="btn btn-ghost btn-compact">${t("scoreStepNext")}</button>
        <button id="btn-tab-clear-step" class="btn btn-ghost btn-compact">${t("scoreClearStep")}</button>
        <button id="btn-tab-undo" class="btn btn-ghost btn-compact">${t("scoreUndo")}</button>
        <button id="btn-tab-redo" class="btn btn-ghost btn-compact">${t("scoreRedo")}</button>
      </div>
      <div class="tab-composer-row">
        <label class="label-muted" style="margin:0;">${t("scoreChordLabel")}</label>
        <select id="tab-chord-root" style="max-width:80px;">
          <option value="C">C</option><option value="D">D</option><option value="E">E</option><option value="F">F</option><option value="G">G</option><option value="A">A</option><option value="B">B</option>
        </select>
        <select id="tab-chord-quality" style="max-width:80px;">
          <option value="">${t("scoreChordMaj")}</option><option value="m">${t("scoreChordMin")}</option><option value="7">${t("scoreChord7")}</option>
        </select>
        <button id="btn-tab-insert-custom-chord" class="btn btn-primary btn-compact">${t("scoreInsertChord")}</button>
      </div>
      <div id="tab-chord-palette" class="tab-chord-palette"></div>
    </div>
  </div>
</section>
<div id="waveform" style="display:none;"></div>
<span id="transport-time" style="display:none;" aria-hidden="true">0:00</span>
`;
}
