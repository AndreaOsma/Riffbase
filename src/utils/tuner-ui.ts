/**
 * Shared tuner controls + display (panel and fullscreen overlay).
 */

import { t } from "../i18n";
import { ChromaticTuner, TUNER_CHROMATIC_NOTES, type TunerUpdate } from "./tuner";
import {
  loadTunerConfig,
  saveTunerConfig,
  type TunerUserConfig,
  type TunerViewMode,
} from "./tuner-config";
import {
  getPresetById,
  presetsForInstrument,
  defaultPresetForInstrument,
  type TunerInstrument,
  type TuningPreset,
} from "./tuner-presets";
import { playReferenceTone, stopReferenceTone } from "./tuner-reference-tone";

export type TunerUiVariant = "panel" | "overlay";

function midiToHz(midi: number, refHz: number): number {
  return refHz * 2 ** ((midi - 69) / 12);
}

function centsColor(cents: number, noSignal: boolean, inTune: boolean): string {
  if (noSignal) return "var(--muted)";
  if (inTune) return "var(--success, #22c55e)";
  const abs = Math.abs(cents);
  if (abs <= 5) return "var(--success, #4caf50)";
  if (abs <= 15) return "#ffb300";
  return "var(--error, #f44336)";
}

function renderChromaticRing(container: HTMLElement, activeNote: string | null): void {
  container.innerHTML = TUNER_CHROMATIC_NOTES.map(
    (n) =>
      `<span class="tuner-chromatic-cell${n === activeNote ? " is-active" : ""}" data-chromatic-note="${n}">${n}</span>`,
  ).join("");
}

function renderStringsLadder(
  container: HTMLElement,
  preset: TuningPreset | undefined,
  activeIndex: number | undefined,
  refHz: number,
): void {
  if (!preset) {
    container.innerHTML = "";
    container.hidden = true;
    return;
  }
  container.hidden = false;
  container.innerHTML = preset.strings
    .map((s, i) => {
      const hz = midiToHz(s.midi, refHz).toFixed(1);
      return `<button type="button" class="tuner-string-pill${i === activeIndex ? " is-active" : ""}" data-string-idx="${i}" data-ref-hz="${hz}" title="${t("tunerPlayRef")} (${hz} Hz)">${s.label}</button>`;
    })
    .join("");
}

function presetOptionLabel(p: TuningPreset): string {
  return t(p.labelKey as "tunerPresetGtrStandard");
}

export function buildTunerControlsHtml(variant: TunerUiVariant): string {
  const cfg = loadTunerConfig();
  const presets = presetsForInstrument(cfg.instrument);
  const presetOptions = presets
    .map((p) => `<option value="${p.id}"${p.id === cfg.presetId ? " selected" : ""}>${presetOptionLabel(p)}</option>`)
    .join("");

  const compact = variant === "panel";
  return `
    <div class="tuner-toolbar" data-tuner-toolbar>
      <label class="tuner-field">
        <span class="tuner-field__label">${t("tunerInstrument")}</span>
        <select data-tuner-instrument class="input-compact">
          <option value="guitar"${cfg.instrument === "guitar" ? " selected" : ""}>${t("tunerInstrumentGuitar")}</option>
          <option value="bass"${cfg.instrument === "bass" ? " selected" : ""}>${t("tunerInstrumentBass")}</option>
        </select>
      </label>
      <label class="tuner-field">
        <span class="tuner-field__label">${t("tunerMode")}</span>
        <select data-tuner-mode class="input-compact">
          <option value="chromatic"${cfg.mode === "chromatic" ? " selected" : ""}>${t("tunerModeChromatic")}</option>
          <option value="instrument"${cfg.mode === "instrument" ? " selected" : ""}>${t("tunerModeInstrument")}</option>
        </select>
      </label>
      <label class="tuner-field tuner-field--preset" data-tuner-preset-wrap${cfg.mode === "chromatic" ? " hidden" : ""}>
        <span class="tuner-field__label">${t("tunerPreset")}</span>
        <select data-tuner-preset class="input-compact">${presetOptions}</select>
      </label>
      <label class="tuner-field">
        <span class="tuner-field__label">${t("tunerRef")}</span>
        <input data-tuner-ref type="number" min="400" max="480" value="${cfg.referenceHz}" class="input-compact tuner-ref-input" />
        <span class="tuner-field__suffix">Hz</span>
      </label>
      ${compact ? `<button type="button" data-tuner-mic class="btn btn-ghost btn-compact">${t("tunerOn")}</button>` : ""}
    </div>
    <div class="tuner-strings-ladder" data-tuner-strings hidden></div>
    <div class="tuner-chromatic-ring" data-tuner-chromatic hidden></div>
  `;
}

export function buildTunerDisplayHtml(): string {
  return `
    <div class="tuner-signal-row">
      <span class="tuner-signal-label">${t("tunerSignal")}</span>
      <div class="tuner-signal-meter"><div class="tuner-signal-meter__fill" data-tuner-signal></div></div>
    </div>
    <div class="tuner-status-badge" data-tuner-status hidden></div>
    <div class="tuner-display-row">
      <div class="tuner-note-block">
        <div class="tuner-direction" data-tuner-direction aria-hidden="true"></div>
        <div class="tuner-note-display" data-tuner-note>—</div>
        <div class="tuner-note-sub" data-tuner-sub></div>
      </div>
      <div class="tuner-gauge" data-tuner-gauge>
        <div class="tuner-gauge__track">
          <div class="tuner-gauge__fill" data-tuner-gauge-fill></div>
          <div class="tuner-gauge__needle" data-tuner-needle></div>
        </div>
        <div class="tuner-meter-scale">
          <span>−50¢</span><span>${t("tunerInTune")}</span><span>+50¢</span>
        </div>
        <div class="tuner-cents-readout" data-tuner-cents></div>
        <div class="tuner-pitch-readout" data-tuner-pitch></div>
      </div>
    </div>
    <div class="tuner-chord-readout" data-tuner-chord></div>
  `;
}

export type TunerUiController = {
  applyConfig: () => void;
  startMic: () => Promise<void>;
  stopMic: () => void;
  isMicActive: () => boolean;
  destroy: () => void;
};

export function mountTunerUi(
  root: HTMLElement,
  variant: TunerUiVariant,
  opts?: { onMicError?: (msg: string) => void },
): TunerUiController {
  let config = loadTunerConfig();
  let tuner: ChromaticTuner | null = null;
  let micActive = false;

  const noteEl = root.querySelector<HTMLElement>("[data-tuner-note]");
  const subEl = root.querySelector<HTMLElement>("[data-tuner-sub]");
  const centsEl = root.querySelector<HTMLElement>("[data-tuner-cents]");
  const pitchEl = root.querySelector<HTMLElement>("[data-tuner-pitch]");
  const chordEl = root.querySelector<HTMLElement>("[data-tuner-chord]");
  const needleEl = root.querySelector<HTMLElement>("[data-tuner-needle]");
  const gaugeFillEl = root.querySelector<HTMLElement>("[data-tuner-gauge-fill]");
  const gaugeEl = root.querySelector<HTMLElement>("[data-tuner-gauge]");
  const signalEl = root.querySelector<HTMLElement>("[data-tuner-signal]");
  const statusEl = root.querySelector<HTMLElement>("[data-tuner-status]");
  const directionEl = root.querySelector<HTMLElement>("[data-tuner-direction]");
  const stringsEl = root.querySelector<HTMLElement>("[data-tuner-strings]");
  const chromaticEl = root.querySelector<HTMLElement>("[data-tuner-chromatic]");
  const instrumentSel = root.querySelector<HTMLSelectElement>("[data-tuner-instrument]");
  const modeSel = root.querySelector<HTMLSelectElement>("[data-tuner-mode]");
  const presetSel = root.querySelector<HTMLSelectElement>("[data-tuner-preset]");
  const presetWrap = root.querySelector<HTMLElement>("[data-tuner-preset-wrap]");
  const refInput = root.querySelector<HTMLInputElement>("[data-tuner-ref]");
  const micBtn = root.querySelector<HTMLButtonElement>("[data-tuner-mic]");

  const persist = (): void => {
    saveTunerConfig(config);
  };

  const refreshPresetOptions = (): void => {
    if (!presetSel) return;
    const presets = presetsForInstrument(config.instrument);
    if (!presets.some((p) => p.id === config.presetId)) {
      config.presetId = defaultPresetForInstrument(config.instrument).id;
    }
    presetSel.innerHTML = presets.map((p) => `<option value="${p.id}">${presetOptionLabel(p)}</option>`).join("");
    presetSel.value = config.presetId;
  };

  const syncModeUi = (): void => {
    if (presetWrap) presetWrap.hidden = config.mode === "chromatic";
    if (chromaticEl) chromaticEl.hidden = config.mode !== "chromatic";
    if (stringsEl) stringsEl.hidden = config.mode !== "instrument";
    if (config.mode === "chromatic" && chromaticEl) {
      renderChromaticRing(chromaticEl, null);
    }
    const preset = getPresetById(config.presetId);
    if (config.mode === "instrument" && stringsEl) {
      renderStringsLadder(stringsEl, preset, undefined, config.referenceHz);
    }
  };

  const syncControls = (): void => {
    if (instrumentSel) instrumentSel.value = config.instrument;
    if (modeSel) modeSel.value = config.mode;
    if (refInput) refInput.value = String(config.referenceHz);
    refreshPresetOptions();
    syncModeUi();
  };

  const pushOptionsToEngine = (): void => {
    tuner?.setOptions({
      instrument: config.instrument,
      mode: config.mode,
      presetId: config.presetId,
      referenceHz: config.referenceHz,
    });
  };

  const render = (data: TunerUpdate): void => {
    const noSignal = data.pitch < 0;
    const holding = data.holding === true;
    const quiet = !noSignal && !holding && data.signalLevel < 0.02;
    const displayNote =
      data.mode === "instrument" && data.targetLabel && !noSignal
        ? data.targetLabel
        : data.noteLabel;

    let subText = "";
    if (noSignal) {
      subText = t("tunerTooQuiet");
    } else if (holding) {
      subText = t("tunerHolding");
    } else if (quiet) {
      subText = t("tunerTooQuiet");
    } else if (data.mode === "instrument" && data.noteLabel !== data.targetLabel) {
      subText = `${data.noteLabel} · ${t("tunerHeard")}`;
    } else if (data.inTune) {
      subText = t("tunerStatusInTune");
    } else if (data.direction === "sharp") {
      subText = t("tunerSharp");
    } else if (data.direction === "flat") {
      subText = t("tunerFlat");
    }

    if (noteEl) {
      noteEl.textContent = noSignal ? "—" : displayNote;
      noteEl.classList.toggle("is-in-tune", !noSignal && data.inTune);
      noteEl.classList.toggle("is-holding", holding);
    }
    if (subEl) subEl.textContent = subText;
    if (pitchEl) pitchEl.textContent = noSignal ? "" : `${data.pitch.toFixed(1)} Hz`;

    if (directionEl) {
      directionEl.textContent =
        noSignal || data.inTune ? "" : data.direction === "sharp" ? "♯" : data.direction === "flat" ? "♭" : "";
      directionEl.classList.toggle("is-sharp", data.direction === "sharp");
      directionEl.classList.toggle("is-flat", data.direction === "flat");
    }

    if (centsEl) {
      centsEl.textContent = noSignal ? "" : `${data.cents > 0 ? "+" : ""}${data.cents}¢`;
      centsEl.style.color = centsColor(data.cents, noSignal || quiet, data.inTune);
    }

    const offset = noSignal ? 0 : Math.max(-50, Math.min(50, data.cents));
    const pct = 50 + (offset / 50) * 50;
    const color = centsColor(data.cents, noSignal || quiet, data.inTune);

    if (gaugeFillEl) {
      const from = Math.min(50, pct);
      const to = Math.max(50, pct);
      gaugeFillEl.style.background = noSignal
        ? "transparent"
        : `linear-gradient(90deg, transparent ${from}%, ${color} ${from}%, ${color} ${to}%, transparent ${to}%)`;
    }

    if (needleEl) {
      needleEl.style.left = `${pct}%`;
      needleEl.style.background = color;
    }

    if (gaugeEl) {
      gaugeEl.classList.toggle("is-in-tune", !noSignal && data.inTune);
      gaugeEl.classList.toggle("is-holding", holding);
    }

    if (signalEl) {
      const lvl = noSignal ? 0 : data.signalLevel;
      signalEl.style.width = `${Math.round(lvl * 100)}%`;
      signalEl.classList.toggle("is-hot", lvl > 0.65);
    }

    if (statusEl) {
      if (!noSignal && data.inTune) {
        statusEl.hidden = false;
        statusEl.textContent = t("tunerStatusInTune");
        statusEl.className = "tuner-status-badge is-in-tune";
      } else {
        statusEl.hidden = true;
      }
    }

    if (chordEl) {
      chordEl.textContent =
        data.chord && data.chord !== "—" ? `${t("tunerDetectedChord")} ${data.chord}` : "";
    }

    if (stringsEl && config.mode === "instrument") {
      const preset = getPresetById(config.presetId);
      renderStringsLadder(stringsEl, preset, noSignal ? undefined : data.stringIndex, config.referenceHz);
    }

    if (chromaticEl && config.mode === "chromatic") {
      renderChromaticRing(chromaticEl, noSignal ? null : data.note);
    }
  };

  const ensureTuner = (): ChromaticTuner => {
    if (!tuner) {
      tuner = new ChromaticTuner((data) => render(data), {
        instrument: config.instrument,
        mode: config.mode,
        presetId: config.presetId,
        referenceHz: config.referenceHz,
      });
    }
    return tuner;
  };

  const startMic = async (): Promise<void> => {
    try {
      await ensureTuner().start();
      micActive = true;
      if (micBtn) {
        micBtn.textContent = t("tunerOff");
        micBtn.classList.replace("btn-ghost", "btn-primary");
      }
    } catch (err) {
      micActive = false;
      opts?.onMicError?.(String(err));
      throw err;
    }
  };

  const stopMic = (): void => {
    stopReferenceTone();
    tuner?.stop();
    tuner = null;
    micActive = false;
    if (micBtn) {
      micBtn.textContent = t("tunerOn");
      micBtn.classList.replace("btn-primary", "btn-ghost");
    }
    render({
      pitch: -1,
      note: "—",
      octave: 0,
      noteLabel: "—",
      cents: 0,
      mode: config.mode,
      signalLevel: 0,
      inTune: false,
      direction: null,
      holding: false,
    });
  };

  const onConfigChange = (): void => {
    persist();
    syncControls();
    pushOptionsToEngine();
  };

  instrumentSel?.addEventListener("change", () => {
    config.instrument = instrumentSel.value as TunerInstrument;
    config.presetId = defaultPresetForInstrument(config.instrument).id;
    onConfigChange();
  });

  modeSel?.addEventListener("change", () => {
    config.mode = modeSel.value as TunerViewMode;
    onConfigChange();
  });

  presetSel?.addEventListener("change", () => {
    config.presetId = presetSel.value;
    onConfigChange();
  });

  refInput?.addEventListener("change", () => {
    const n = Number(refInput.value);
    if (Number.isFinite(n)) {
      config.referenceHz = Math.min(480, Math.max(400, n));
      onConfigChange();
    }
  });

  micBtn?.addEventListener("click", () => {
    if (micActive) stopMic();
    else void startMic().catch(() => {});
  });

  stringsEl?.addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>(".tuner-string-pill");
    if (!btn) return;
    const hz = Number(btn.dataset.refHz);
    if (Number.isFinite(hz)) playReferenceTone(hz);
  });

  syncControls();

  return {
    applyConfig: syncControls,
    startMic,
    stopMic,
    isMicActive: () => micActive,
    destroy: () => {
      stopMic();
    },
  };
}
