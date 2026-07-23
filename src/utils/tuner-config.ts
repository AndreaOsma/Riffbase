import {
  defaultPresetForInstrument,
  getPresetById,
  type TunerInstrument,
} from "./tuner-presets";

export type TunerViewMode = "chromatic" | "instrument";

export interface TunerUserConfig {
  instrument: TunerInstrument;
  mode: TunerViewMode;
  presetId: string;
  referenceHz: number;
}

const STORAGE_KEY = "studio-tuner-config";

const DEFAULTS: TunerUserConfig = {
  instrument: "guitar",
  mode: "chromatic",
  presetId: "gtr-standard",
  referenceHz: 440,
};

export function loadTunerConfig(): TunerUserConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<TunerUserConfig>;
    const instrument: TunerInstrument =
      parsed.instrument === "bass" ? "bass" : "guitar";
    const mode: TunerViewMode =
      parsed.mode === "instrument" ? "instrument" : "chromatic";
    let presetId = String(parsed.presetId || "").trim();
    const preset = getPresetById(presetId);
    if (!preset || preset.instrument !== instrument) {
      presetId = defaultPresetForInstrument(instrument).id;
    }
    const referenceHz = Number(parsed.referenceHz);
    return {
      instrument,
      mode,
      presetId,
      referenceHz: Number.isFinite(referenceHz)
        ? Math.min(480, Math.max(400, referenceHz))
        : DEFAULTS.referenceHz,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveTunerConfig(config: TunerUserConfig): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
}
