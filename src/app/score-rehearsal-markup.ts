/**
 * HTML string builders for the score rehearsal layout and controls.
 */

import { scoreDocViewMarkup } from "./score-doc-view";
import { t } from "../i18n";
import { buildTunerControlsHtml, buildTunerDisplayHtml } from "../utils/tuner-ui";
import { icon } from "../utils/icons";

/** Static HTML shell for the score + TAB rehearsal view. */
export function buildScoreRehearsalMarkup(): string {
  return `<!-- Chord panel -->
<div id="chord-panel" style="display:none; margin-top:0.5rem; background:rgba(0,0,0,0.35); border-radius:10px; border:1px solid var(--border); padding:0.75rem 1rem;">
  <div style="display:flex; align-items:center; gap:0.6rem; margin-bottom:0.6rem; flex-wrap:wrap;">
    <strong style="font-size:0.85rem;">${t("chordPanelTitle")}</strong>
    <input id="chord-search" type="text" placeholder="${t("chordSearchPh")}" class="input-compact" style="flex:1; min-width:160px; font-size:0.82rem;" />
  </div>
  <div id="chord-diagram-grid" style="display:flex; flex-wrap:wrap; gap:0.6rem; align-items:flex-start;"></div>
</div>

<!-- Scale panel -->
<div id="scale-panel" style="display:none; margin-top:0.5rem; background:rgba(0,0,0,0.35); border-radius:10px; border:1px solid var(--border); padding:0.75rem 1rem;">
  <div style="display:flex; align-items:center; gap:0.6rem; flex-wrap:wrap; margin-bottom:0.6rem;">
    <strong style="font-size:0.85rem;">${t("scalePanelTitle")}</strong>
    <select id="scale-key-select" class="input-compact" style="width:68px;">
      <option>C</option><option>C#</option><option>D</option><option>D#</option>
      <option>E</option><option>F</option><option>F#</option><option>G</option>
      <option>G#</option><option value="A" selected>A</option><option>A#</option><option>B</option>
    </select>
    <select id="scale-type-select" class="input-compact" style="min-width:160px;">
      <option value="pentatonicMinor">Pentatonic minor</option>
      <option value="pentatonicMajor">Pentatonic major</option>
      <option value="blues">Blues</option>
      <option value="major">Major</option>
      <option value="minor">Minor (natural)</option>
      <option value="dorian">Dorian</option>
      <option value="mixolydian">Mixolydian</option>
      <option value="phrygian">Phrygian</option>
      <option value="lydian">Lydian</option>
      <option value="harmonicMinor">Harmonic minor</option>
    </select>
  </div>
  <canvas id="scale-fretboard" style="max-width:100%; border-radius:6px; display:block;"></canvas>
</div>

<!-- Tuner panel -->
<div id="tuner-panel" class="tuner-root panel" data-tuner-variant="panel" style="display:none; margin-top:0.5rem; padding:0.75rem 1rem;">
  ${buildTunerControlsHtml("panel")}
  ${buildTunerDisplayHtml()}
</div>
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
<details class="panel song-panel" open style="margin-top:1.5rem;"><summary>${t("scorePanelSong")}</summary><div class="panel-body stack" style="gap:0.5rem;"><select id="song-select" style="width:100%; padding:0.6rem;"></select><div style="display:flex; gap:0.5rem; flex-wrap:wrap;"><select id="arrangement-select" style="min-width:200px; padding:0.5rem;"></select><button id="btn-arrangement-new" class="btn btn-ghost btn-compact">${t("scoreArrNewBtn")}</button><select id="track-select" style="min-width:220px; padding:0.5rem;"></select><button id="btn-track-new" class="btn btn-ghost btn-compact">${t("scoreTrackNewBtn")}</button></div></div></details>
<div class="rehearsal-ui-sink" hidden aria-hidden="true">
  <span id="measure-now"></span>
  <input type="range" id="notation-cursor-range" min="1" max="1" value="1" />
  <button id="btn-save-score" type="button"></button>
  <button id="btn-play" type="button"></button>
  <button id="btn-bpm-ramp-toggle" type="button"></button>
  <button id="btn-rec" type="button" disabled></button>
  <button id="btn-rec-stop" type="button"></button>
  <span id="rec-elapsed"></span>
</div>

<!-- BPM Ramp trainer -->
<div id="bpm-ramp-panel" style="display:none; margin-top:0.5rem; background:rgba(212,114,168,0.06); border-radius:8px; border:1px solid rgba(212,114,168,0.25); padding:0.5rem 0.8rem;">
  <div style="display:flex; align-items:center; gap:0.7rem; flex-wrap:wrap;">
    <span class="label-muted" style="font-size:0.62rem; text-transform:uppercase; letter-spacing:0.5px; white-space:nowrap;">${t("bpmRampLabel")}</span>
    <label class="label-muted" style="font-size:0.72rem;">${t("bpmRampTarget")}</label>
    <input id="bpm-ramp-target" type="number" min="40" max="280" value="140" class="input-compact" style="width:56px; font-size:0.82rem;" />
    <label class="label-muted" style="font-size:0.72rem;">+</label>
    <input id="bpm-ramp-step" type="number" min="1" max="20" value="5" class="input-compact" style="width:44px; font-size:0.82rem;" />
    <label class="label-muted" style="font-size:0.72rem;">${t("bpmRampLabel")} / </label>
    <input id="bpm-ramp-bars" type="number" min="1" max="16" value="2" class="input-compact" style="width:44px; font-size:0.82rem;" />
    <span class="label-muted" style="font-size:0.72rem;">${t("bpmRampBars")}</span>
    <button id="btn-bpm-ramp-start" class="btn btn-primary btn-compact" style="font-size:0.72rem;">${t("bpmRampStart")}</button>
    <button id="btn-bpm-ramp-stop" class="btn btn-ghost btn-compact" style="font-size:0.72rem; display:none;">${t("bpmRampStop")}</button>
  </div>
  <div id="bpm-ramp-progress" style="display:none; margin-top:0.4rem;">
    <div style="position:relative; height:8px; background:var(--border); border-radius:4px; overflow:hidden;">
      <div class="ramp-fill" style="position:absolute; left:0; top:0; height:100%; background:var(--accent); border-radius:4px; width:0%; transition:width 0.3s;"></div>
    </div>
    <div class="ramp-label" style="font-size:0.7rem; color:var(--muted); margin-top:0.2rem; text-align:center;"></div>
  </div>
</div>

<!-- Recording takes -->
<div id="rec-takes-panel" style="display:none; margin-top:0.5rem; background:rgba(0,0,0,0.2); border-radius:8px; border:1px solid var(--border); padding:0.6rem 0.8rem; font-size:0.82rem;">
  <strong style="font-size:0.72rem; text-transform:uppercase; letter-spacing:0.5px; color:var(--muted);">${t("recBtn")}</strong>
</div>

<div id="notation-technical-header" class="panel notation-song-head">
  <div class="notation-song-head__main">
    <h1 id="notation-song-title" class="notation-song-head__title"></h1>
    <div id="notation-song-artist" class="notation-song-head__artist"></div>
  </div>
  <div class="notation-technical-header-meta notation-song-head__meta">
    <div class="notation-header-instrument">
      <label for="tab-instrument" class="notation-header-instrument-label">${t("tabStudioLabelInstrument")}</label>
      <select id="tab-instrument" class="tab-tg-select tab-tg-instrument-select notation-header-instrument-select" aria-label="${t("tabStudioLabelInstrument")}">
        <option value="guitar">${t("scoreTabGuitar")}</option>
        <option value="bass">${t("scoreTabBass")}</option>
        <option value="drums">${t("scoreTabDrums")}</option>
        <option value="keyboard">${t("songTrackInstrumentKeyboard")}</option>
        <option value="harmonica">${t("scoreTabHarmonica")}</option>
        <option value="vocal">${t("scoreVocalOption")}</option>
      </select>
    </div>
    <div id="notation-song-key" class="notation-song-head__key"></div>
    <div id="notation-song-tempo-display" class="notation-header-tempo">
      <label class="rehearsal-bpm-chip notation-header-bpm-chip" for="input-bpm-direct">
        <span class="label-muted">${t("scoreTempoLabel")}</span>
        <input id="input-bpm-direct" type="number" min="40" max="280" value="120" class="input-compact" />
        <span class="label-muted">${t("scoreBpmUnit")}</span>
      </label>
    </div>
    <button
      id="btn-teleprompter"
      type="button"
      class="btn btn-ghost btn-compact notation-rehearsal-mode-btn"
      title="${t("scoreTeleprompter")}"
      aria-label="${t("notationRehearsalModeBtn")}"
    >${t("notationRehearsalModeBtn")}</button>
  </div>
</div>

<section id="tab-view-panel" class="panel tab-view-panel">
  <div class="score-empty" role="status">
    <p class="score-empty-title">${t("scoreEmptyTitle")}</p>
    <p class="score-empty-hint">${t("scoreEmptyHint")}</p>
    <a class="btn btn-primary" href="/?view=songs" data-spa-link>${t("scoreEmptyCta")}</a>
  </div>
  ${scoreDocViewMarkup()}
  <div id="score-doc-legacy-note" class="score-doc-legacy-note" hidden>
    <button type="button" class="btn btn-ghost btn-compact" id="btn-score-doc-try-new">${t("docTryNew")}</button>
  </div>
  <div id="tab-canvas-view" class="tab-studio tab-tg-shell tab-studio--canvas">
    <header class="tab-tg-main-toolbar" aria-label="Transporte">
      <button id="btn-tab-canvas-play" class="tab-tg-tool tab-tg-tool--play tab-tg-tool--labeled" type="button" title="${t("tabStudioListen")}" aria-label="${t("tabStudioListen")}" aria-pressed="false">
        <span class="tab-tg-tool-icon" aria-hidden="true">${icon("play")}</span>
        <span class="tab-tg-tool-text">${t("tabStudioListen")}</span>
      </button>
      <span class="tab-tg-toolbar-sep" aria-hidden="true"></span>
      <button id="btn-tab-canvas-zoom-out" class="tab-tg-tool" type="button" title="${t("tabStudioZoomOut")}" aria-label="${t("tabStudioZoomOut")}">−</button>
      <span id="tab-tg-zoom-label" class="tab-tg-zoom-label" aria-live="polite">100%</span>
      <button id="btn-tab-canvas-zoom-in" class="tab-tg-tool" type="button" title="${t("tabStudioZoomIn")}" aria-label="${t("tabStudioZoomIn")}">+</button>
      <span class="tab-tg-toolbar-sep" aria-hidden="true"></span>
      <button type="button" class="tab-tg-tool tab-tg-tool--labeled" id="btn-tab-toggle-score" aria-pressed="false" title="${t("tabStudioShowScore")}" aria-label="${t("tabStudioShowScore")}">
        <span class="tab-tg-tool-icon" aria-hidden="true">${icon("score")}</span>
        <span class="tab-tg-tool-text">${t("menuScores")}</span>
      </button>
      <button type="button" class="tab-tg-tool tab-tg-tool--labeled" id="btn-tab-toggle-lyrics" aria-pressed="false" title="${t("tabStudioShowLyrics")}" aria-label="${t("tabStudioShowLyrics")}">
        <span class="tab-tg-tool-icon" aria-hidden="true">${icon("mic")}</span>
        <span class="tab-tg-tool-text">${t("menuLyrics")}</span>
      </button>
      <span class="tab-tg-toolbar-sep" aria-hidden="true"></span>
      <details class="tab-advanced-settings tab-tg-toolbar-audio">
        <summary class="tab-tg-tool tab-tg-tool--icon" title="${t("scoreTabAudioSettings")}" aria-label="${t("scoreTabAudioSettings")}">${icon("settings")}</summary>
        <div class="tab-tg-audio-settings-panel stack">
          <div class="tab-tg-audio-settings-grid">
            <div class="stack" style="gap:0.3rem;">
              <label class="label-muted">${t("scoreTabSoundPreset")}</label>
              <select id="tab-sim-preset" style="min-width:160px;"></select>
            </div>
            <div class="stack" style="gap:0.3rem;">
              <label class="label-muted">${t("toneSimSongTone")}</label>
              <select id="tab-sim-tone-asset" style="min-width:200px;" aria-label="${t("toneSimSongTone")}">
                <option value="">${t("toneSimBuiltinOnly")}</option>
              </select>
            </div>
            <div class="stack" style="gap:0.3rem;">
              <label class="label-muted">${t("scoreSwing")}</label>
              <input id="tab-sim-swing" type="range" min="0" max="30" value="0" />
            </div>
            <div class="stack" style="gap:0.3rem;">
              <label class="label-muted">${t("scoreHuman")}</label>
              <input id="tab-sim-humanize" type="range" min="0" max="30" value="8" />
            </div>
            <div class="stack" style="gap:0.3rem;">
              <label class="label-muted">${t("scoreVol")}</label>
              <input id="tab-sim-volume" type="range" min="20" max="160" value="100" />
            </div>
            <div class="stack" style="gap:0.3rem;">
              <label class="label-muted">${t("scoreDecay")}</label>
              <input id="tab-sim-decay" type="range" min="45" max="150" value="100" />
            </div>
          </div>
          <div class="tab-tg-audio-settings-loop">
            <label class="label-muted">${t("scoreLoopLabel")}</label>
            <input id="tab-loop-start" type="number" min="1" value="1" style="width:60px;" />
            <span>${t("scoreLoopTo")}</span>
            <input id="tab-loop-end" type="number" min="1" value="16" style="width:60px;" />
            <button id="btn-tab-loop-toggle" class="btn btn-ghost btn-compact">${t("scoreLoopOff")}</button>
            <button id="btn-tab-reset-cursor" class="btn btn-ghost btn-compact tab-tg-audio-settings-reset">${t("scoreResetCursor")}</button>
          </div>
        </div>
      </details>
      <span id="rehearsal-autosave-status" class="rehearsal-autosave-status tab-tg-autosave-status" aria-live="polite"></span>
      <span id="tab-status" class="tab-tg-status" aria-live="polite"></span>
    </header>

    <div class="tab-tg-workspace">
      <aside class="tab-tg-edit-bar" aria-label="Herramientas de edición">
        <div class="tab-tg-edit-block tab-tg-edit-block--dur" role="group" aria-label="${t("tabStudioLabelDuration")}">
          <span class="tab-tg-block-label">${t("tabStudioLabelDuration")}</span>
          <button class="tab-tg-tool tab-tg-dur-btn" data-dur="w" type="button" title="Redonda" aria-label="Redonda">1</button>
          <button class="tab-tg-tool tab-tg-dur-btn" data-dur="h" type="button" title="Blanca" aria-label="Blanca">2</button>
          <button class="tab-tg-tool tab-tg-dur-btn is-active" data-dur="q" type="button" title="Negra" aria-label="Negra">4</button>
          <button class="tab-tg-tool tab-tg-dur-btn" data-dur="e" type="button" title="Corchea" aria-label="Corchea">8</button>
          <button class="tab-tg-tool tab-tg-dur-btn" data-dur="s" type="button" title="Semicorchea" aria-label="Semicorchea">16</button>
          <button class="tab-tg-tool tab-tg-dur-btn" data-dur="t" type="button" title="Fusa" aria-label="Fusa">32</button>
          <button class="tab-tg-tool tab-tg-dur-btn" data-dur="f" type="button" title="Semifusa" aria-label="Semifusa">64</button>
          <button id="btn-tab-dotted" class="tab-tg-tool" type="button" title="${t("tabStudioDotted")}" aria-label="${t("tabStudioDotted")}">·</button>
          <button id="btn-tab-rest" class="tab-tg-tool" type="button" title="${t("tabStudioRest")}" aria-label="${t("tabStudioRest")}">R</button>
        </div>
        <div class="tab-tg-edit-block">
          <span class="tab-tg-block-label">${t("tabStudioLabelTimeSig")}</span>
          <select id="tab-ts-select" class="tab-tg-select" aria-label="${t("tabStudioLabelTimeSig")}">
            <option value="4/4" selected>4/4</option>
            <option value="3/4">3/4</option>
            <option value="6/8">6/8</option>
            <option value="2/4">2/4</option>
          </select>
        </div>
        <div class="tab-tg-edit-block tab-tg-edit-block--fx" role="group" aria-label="${t("tabStudioLabelFx")}">
          <span class="tab-tg-block-label">${t("tabStudioLabelFx")}</span>
          <button class="tab-tg-tool tab-fx-btn" data-fx="h" type="button" title="${t("tabStudioFxHammer")}" aria-label="${t("tabStudioFxHammer")}">h</button>
          <button class="tab-tg-tool tab-fx-btn" data-fx="p" type="button" title="${t("tabStudioFxPull")}" aria-label="${t("tabStudioFxPull")}">p</button>
          <button class="tab-tg-tool tab-fx-btn" data-fx="b" type="button" title="${t("tabStudioFxBend")}" aria-label="${t("tabStudioFxBend")}">b</button>
        </div>
        <details class="tab-tg-edit-block tab-tg-chord-more">
          <summary class="tab-tg-tool tab-tg-chord-more-trigger" title="${t("tabStudioLabelChords")}" aria-label="${t("tabStudioLabelChords")}">♯</summary>
          <div class="tab-tg-chord-panel" role="group" aria-label="${t("tabStudioLabelChords")}">
            <span class="tab-tg-chord-panel-title">${t("tabStudioLabelChords")}</span>
            <div class="tab-tg-chord-build">
              <select id="tab-tg-chord-root" class="tab-tg-select tab-tg-chord-select" aria-label="${t("scoreChordRoot")}">
                <option value="C">C</option>
                <option value="D">D</option>
                <option value="E">E</option>
                <option value="F">F</option>
                <option value="G">G</option>
                <option value="A">A</option>
                <option value="B">B</option>
              </select>
              <select id="tab-tg-chord-quality" class="tab-tg-select tab-tg-chord-select" aria-label="${t("scoreChordQuality")}">
                <option value="">${t("scoreChordMaj")}</option>
                <option value="m">${t("scoreChordMin")}</option>
                <option value="7">${t("scoreChord7")}</option>
                <option value="maj7">${t("scoreChordMaj7")}</option>
                <option value="m7">${t("scoreChordMin7")}</option>
                <option value="sus2">${t("scoreChordSus2")}</option>
                <option value="sus4">${t("scoreChordSus4")}</option>
                <option value="dim">${t("scoreChordDim")}</option>
                <option value="aug">${t("scoreChordAug")}</option>
                <option value="5">${t("scoreChord5")}</option>
              </select>
              <button id="tab-tg-chord-insert" class="tab-tg-tool tab-tg-chord-insert" type="button" title="${t("tabStudioInsertChord")}" aria-label="${t("tabStudioInsertChord")}">+</button>
            </div>
            <input id="tab-tg-chord-search" class="tab-tg-chord-search" type="search" autocomplete="off" placeholder="${t("tabStudioChordSearch")}" aria-label="${t("tabStudioChordSearch")}" />
            <div id="tab-tg-chord-palette" class="tab-tg-chord-palette"></div>
          </div>
        </details>
        <div class="tab-tg-edit-block">
          <span class="tab-tg-block-label">${t("scoreUndo")}</span>
          <button id="btn-tab-undo" class="tab-tg-tool" type="button" title="${t("scoreUndo")}" aria-label="${t("scoreUndo")}">↩</button>
          <button id="btn-tab-redo" class="tab-tg-tool" type="button" title="${t("scoreRedo")}" aria-label="${t("scoreRedo")}">↪</button>
        </div>
        <div class="tab-tg-edit-block">
          <span class="tab-tg-block-label">${t("tabStudioLabelMeasures")}</span>
          <button id="btn-tab-add-measure" class="tab-tg-tool" type="button" title="${t("tabStudioAddMeasure")}" aria-label="${t("tabStudioAddMeasure")}">+‖</button>
          <button id="btn-tab-del-measure" class="tab-tg-tool" type="button" title="${t("tabStudioDelMeasure")}" aria-label="${t("tabStudioDelMeasure")}">−‖</button>
          <button id="btn-tab-dup-measure" class="tab-tg-tool" type="button" title="${t("tabStudioDupMeasure")}" aria-label="${t("tabStudioDupMeasure")}">⧉</button>
          <button id="btn-tab-insert-beat" class="tab-tg-tool" type="button" title="${t("tabStudioInsertBeat")}" aria-label="${t("tabStudioInsertBeat")}">+♩</button>
          <button id="btn-tab-delete-beat" class="tab-tg-tool" type="button" title="${t("tabStudioDeleteBeat")}" aria-label="${t("tabStudioDeleteBeat")}">−♩</button>
        </div>
        <details class="tab-tg-edit-more">
          <summary class="tab-tg-tool" title="${t("tabStudioMore")}" aria-label="${t("tabStudioMore")}">⋯</summary>
          <div class="tab-tg-edit-more-panel">
            <div class="tab-gp-attach-row">
              <span id="tab-gp-attach-status" class="tab-gp-attach-status">${t("songGpNone")}</span>
              <button id="btn-tab-gp-upload" class="tab-tg-tool tab-tg-tool--labeled" type="button" title="${t("songGpUpload")}" aria-label="${t("songGpUpload")}">
                <span class="tab-tg-tool-text tab-tg-tool-text--short">GP</span>
              </button>
              <button id="btn-tab-gp-delete" class="tab-tg-tool" type="button" title="${t("songGpDelete")}" aria-label="${t("songGpDelete")}" hidden>${icon("close")}</button>
            </div>
            <input type="file" id="input-tab-gp-file" accept=".gp,.gp3,.gp4,.gp5,.gpx,.gp7" hidden />
            <span class="tab-tg-edit-more-sep"></span>
            <button class="tab-tg-tool tab-fx-btn" data-fx="nh" type="button">NH</button>
            <button class="tab-tg-tool tab-fx-btn" data-fx="ah" type="button">AH</button>
            <button class="tab-tg-tool tab-fx-btn" data-fx="ph" type="button">PH</button>
            <button class="tab-tg-tool tab-fx-btn" data-fx="T" type="button">T</button>
            <span class="tab-tg-edit-more-sep"></span>
            <button id="btn-tab-import-score" class="tab-tg-tool" type="button" title="${t("tabStudioImportScore")}" aria-label="${t("tabStudioImportScore")}">↑</button>
            <button id="btn-tab-export-exchange" class="tab-tg-tool" type="button" title="${t("tabStudioExportExchange")}" aria-label="${t("tabStudioExportExchange")}">↓</button>
            <button id="btn-tab-export-musicxml" class="tab-tg-tool tab-tg-tool--labeled" type="button" title="${t("tabStudioExportMusicXml")}" aria-label="${t("tabStudioExportMusicXml")}">
              <span class="tab-tg-tool-text tab-tg-tool-text--short">XML</span>
            </button>
            <button id="btn-tab-canvas-export-png" class="tab-tg-tool" type="button" title="PNG" aria-label="PNG">${icon("image")}</button>
            <button id="btn-tab-template" class="tab-tg-tool" type="button" title="Plantilla" aria-label="Plantilla">${icon("lyrics")}</button>
            <button id="btn-tab-canvas-metro" class="tab-tg-tool" type="button" title="Metrónomo" aria-label="Metrónomo">${icon("metronome")}</button>
            <button id="btn-tab-speed-start" class="tab-tg-tool" type="button" title="${t("bpmRampLabel")}" aria-label="${t("bpmRampLabel")}">${icon("arrowUp")}</button>
          </div>
        </details>
      </aside>

      <div id="tab-preview-panel" class="tab-tg-editor tab-studio-canvas-panel tab-preview-panel notation-sheet">
        <div id="notation-sheet-scroll" class="notation-sheet-scroll">
          <div class="notation-sheet-inner">
            <div class="notation-sheet-stack">
              <div
                id="notation-measures-board"
                class="notation-measures-board"
                role="group"
                aria-label="${t("menuLyrics")}"
                tabindex="-1"
                hidden
                aria-hidden="true"
              ></div>
              <div class="notation-sheet-tab">
                <canvas
                  id="tab-canvas-editor"
                  class="tab-canvas-export-buffer"
                  tabindex="-1"
                  aria-hidden="true"
                  role="presentation"
                ></canvas>
              </div>
            </div>
          </div>
        </div>
        <div id="osmd-host-hidden" class="notation-osmd-fallback" hidden aria-hidden="true">
          <div id="osmd-container"></div>
          <div id="err-score" class="error"></div>
        </div>
        <div id="tab-preview-grid" style="display:none;"></div>
      </div>
    </div>

    <footer class="tab-tg-status-bar" aria-label="Posición en la tablatura">
      <span id="tab-tg-stat-measure" class="tab-tg-stat">${t("tabStudioStatMeasure", { n: 1 })}</span>
      <span id="tab-tg-stat-beat" class="tab-tg-stat">${t("tabStudioStatBeat", { n: 1 })}</span>
      <span id="tab-tg-stat-string" class="tab-tg-stat tab-tg-stat--string">${t("tabStudioStatString", { s: "e" })}</span>
      <span id="tab-tg-stat-duration" class="tab-tg-stat tab-tg-stat--dur">Negra</span>
    </footer>

    <div id="at-canvas-container" style="display:none; height:0; overflow:hidden;" aria-hidden="true"></div>

    <details class="tab-studio-legacy tab-legacy-toolbar">
      <summary>ASCII tab · sections · simulator</summary>
      <div class="tab-toolbar tab-toolbar--ascii-play" style="margin-top:0.5rem;">
        <div class="tab-toolbar-group">
          <button id="btn-notation-simulate" class="btn btn-primary btn-compact" type="button">${icon("play", { size: 16 })} ${t("scoreTabPlay")}</button>
          <button id="btn-tab-export-wav" class="btn btn-ghost btn-compact" type="button" title="WAV" aria-label="WAV">${icon("save")}</button>
        </div>
        <div class="tab-toolbar-group">
          <button id="btn-tab-prev-page" class="btn btn-ghost btn-compact" type="button" aria-label="${t("scorePagePrev")}">${icon("arrowLeft")}</button>
          <span id="tab-page-inline" class="badge">${t("scorePageDash")}</span>
          <button id="btn-tab-next-page" class="btn btn-ghost btn-compact" type="button" aria-label="${t("scorePageNext")}">${icon("arrowRight")}</button>
          <span id="tab-play-step" class="badge badge-accent">${t("scoreTabStepDash")}</span>
        </div>
      </div>
      <div class="tab-toolbar" style="margin-top:0.35rem;">
        <div class="tab-toolbar-group">
          <select id="tab-section-select" style="max-width:180px;"></select>
          <button id="btn-tab-apply-section" class="btn btn-ghost btn-compact" type="button">${t("scoreJump")}</button>
          <button id="btn-tab-save-section" class="btn btn-ghost btn-compact" type="button">${t("scoreSave")}</button>
          <button id="btn-tab-add-section" class="btn btn-primary btn-compact" type="button">${t("scoreTabAddSection")}</button>
        </div>
      </div>
      <div id="tab-keyboard-visual" class="tab-keyboard-visual" style="display:none; margin-top:0.5rem;"></div>
    </details>

    <textarea id="tab-editor" class="tab-editor" style="display:none;"></textarea>

    <div class="tab-composer">
      <div class="tab-composer-row">
        <button id="btn-tab-step-prev" class="btn btn-ghost btn-compact" aria-label="${t("scoreStepPrev")}">${icon("back")}</button>
        <input id="tab-step-input" type="number" min="1" value="1" style="width:4rem; text-align:center;" />
        <button id="btn-tab-step-next" class="btn btn-ghost btn-compact" aria-label="${t("scoreStepNext")}">${icon("chevronRight")}</button>
        <button id="btn-tab-clear-step" class="btn btn-ghost btn-compact" style="margin-left:0.5rem; color:var(--error);">${icon("trash", { size: 16 })} ${t("scoreTabClearStep")}</button>
      </div>
      <div id="tab-chord-area" class="stack" style="gap:0.6rem; border-top:1px solid var(--border); padding-top:1rem;">
        <div style="display:flex; gap:0.5rem; align-items:center;">
          <strong style="font-size:0.8rem;">${t("scoreTabChordPalette")}</strong>
          <select id="tab-chord-root" class="tab-select-compact"><option value="C">C</option><option value="D">D</option><option value="E">E</option><option value="F">F</option><option value="G">G</option><option value="A">A</option><option value="B">B</option></select>
          <select id="tab-chord-quality" class="tab-select-compact"><option value="">${t("scoreChordMaj")}</option><option value="m">${t("scoreChordMin")}</option><option value="7">${t("scoreChord7")}</option></select>
          <button id="btn-tab-insert-custom-chord" class="btn btn-primary btn-compact">+ ${t("scoreTabInsert")}</button>
        </div>
        <div id="tab-chord-palette" class="tab-chord-palette"></div>
      </div>
    </div>
  </div>
  <!-- Exchange file playback view (rendered tab + audio) -->
  <div id="at-gp-view" style="display:none; padding:0.75rem 1rem;">
    <div id="at-player-bar"></div>
    <div id="at-container"></div>
  </div>
</section>

<!-- Backing track controls: speed + A-B loop. Shown when audio is loaded. -->
<div id="backing-controls" style="display:none; margin-top:0.75rem; background:rgba(0,0,0,0.25); border-radius:8px; border:1px solid var(--border); padding:0.5rem 0.75rem;">
  <div style="display:flex; align-items:center; gap:0.6rem; flex-wrap:wrap;">
    <span class="label-muted" style="font-size:0.62rem; text-transform:uppercase; letter-spacing:0.5px; white-space:nowrap;">${t("backingSpeedLabel")}</span>
    <button class="btn btn-ghost btn-compact ws-speed-btn" data-speed="0.5" style="font-size:0.72rem; padding:0.15rem 0.45rem;">50%</button>
    <button class="btn btn-ghost btn-compact ws-speed-btn" data-speed="0.75" style="font-size:0.72rem; padding:0.15rem 0.45rem;">75%</button>
    <button class="btn btn-primary btn-compact ws-speed-btn" data-speed="1" id="ws-speed-1x" style="font-size:0.72rem; padding:0.15rem 0.45rem;">100%</button>
    <button class="btn btn-ghost btn-compact ws-speed-btn" data-speed="1.25" style="font-size:0.72rem; padding:0.15rem 0.45rem;">125%</button>
    <input id="ws-speed-slider" type="range" min="25" max="150" value="100" step="5" style="width:110px; cursor:pointer;" title="${t("backingSpeedSlider")}" />
    <span id="ws-speed-display" style="font-size:0.75rem; font-weight:700; color:var(--accent); min-width:36px;">100%</span>
    <div style="width:1px; height:18px; background:var(--border); margin:0 0.3rem; flex-shrink:0;"></div>
    <span class="label-muted" style="font-size:0.62rem; text-transform:uppercase; letter-spacing:0.5px; white-space:nowrap;">${t("backingLoopLabel")}</span>
    <button id="dock-loop-a" class="btn btn-ghost btn-compact" style="font-size:0.72rem; padding:0.15rem 0.5rem;" title="${t("backingLoopSetA")}">A</button>
    <button id="dock-loop-b" class="btn btn-ghost btn-compact" style="font-size:0.72rem; padding:0.15rem 0.5rem;" title="${t("backingLoopSetB")}">B</button>
    <button id="btn-loop-clear" class="btn btn-ghost btn-compact" style="font-size:0.72rem; padding:0.15rem 0.45rem; display:none; color:var(--accent);" title="${t("backingLoopClear")}" aria-label="${t("backingLoopClear")}">${icon("close", { size: 14 })}</button>
    <span id="backing-loop-display" style="font-size:0.7rem; color:var(--muted);"></span>
  </div>
  <div id="waveform" style="margin-top:0.4rem;"></div>
  <span id="transport-time" style="font-size:0.7rem; color:var(--muted); display:block; margin-top:0.2rem;" aria-hidden="true">0:00</span>
</div>
`;
}
