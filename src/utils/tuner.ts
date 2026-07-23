/**
 * Chromatic / instrument tuner using Web Audio API pitch detection.
 */

import { t } from "../i18n";
import type { TunerUserConfig, TunerViewMode } from "./tuner-config";
import { getPresetById, type TuningString } from "./tuner-presets";
import { autoCorrelatePitch, bufferRms, refineFundamentalHz } from "./tuner-pitch";

export type TunerDirection = "flat" | "sharp" | "neutral";

export type TunerUpdate = {
  pitch: number;
  note: string;
  octave: number;
  noteLabel: string;
  cents: number;
  chord?: string;
  mode: TunerViewMode;
  stringIndex?: number;
  stringLabel?: string;
  targetLabel?: string;
  signalLevel: number;
  inTune: boolean;
  direction: TunerDirection | null;
  /** True while showing the last detected note after input dropped. */
  holding?: boolean;
};

export type TunerOptions = Pick<
  TunerUserConfig,
  "mode" | "presetId" | "referenceHz" | "instrument"
>;

const CHROMATIC = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

export class ChromaticTuner {
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private microphone: MediaStreamAudioSourceNode | null = null;
  private stream: MediaStream | null = null;
  private animationFrameId: number | null = null;
  private timeDomainBuffer: Float32Array | null = null;
  private freqDomainBuffer: Float32Array | null = null;

  private onUpdate: (data: TunerUpdate) => void = () => {};
  private options: TunerOptions;

  private minPitchHz = 30;
  private maxPitchHz = 1400;
  private readonly maxPitchHistory = 7;
  private pitchHistory: number[] = [];
  private smoothedPitchHz: number | null = null;
  private noteBuffer: string[] = [];
  private lastNoteTime = 0;

  private displayedMidi: number | null = null;
  private pendingMidi: number | null = null;
  private pendingMidiFrames = 0;

  /** Brief display after decay — long hold blocks the next note. */
  private readonly noteHoldMs = 750;
  private lastHeldUpdate: TunerUpdate | null = null;
  private lastHeldAt = 0;
  private readonly noteSwitchFrames = 5;
  private readonly noteSwitchFramesStrong = 3;

  constructor(onUpdate: (data: TunerUpdate) => void, options?: Partial<TunerOptions>) {
    this.onUpdate = onUpdate;
    this.options = {
      mode: options?.mode ?? "chromatic",
      presetId: options?.presetId ?? "gtr-standard",
      referenceHz: options?.referenceHz ?? 440,
      instrument: options?.instrument ?? "guitar",
    };
    this.applyInstrumentRange();
  }

  setOptions(options: Partial<TunerOptions>): void {
    Object.assign(this.options, options);
    this.applyInstrumentRange();
    this.resetStability();
  }

  private applyInstrumentRange(): void {
    if (this.options.instrument === "bass") {
      this.minPitchHz = 28;
      this.maxPitchHz = 420;
    } else {
      this.minPitchHz = 70;
      this.maxPitchHz = 1400;
    }
  }

  private resetStability(): void {
    this.displayedMidi = null;
    this.pendingMidi = null;
    this.pendingMidiFrames = 0;
  }

  private clearHoldState(): void {
    this.lastHeldUpdate = null;
    this.lastHeldAt = 0;
    this.pitchHistory = [];
    this.smoothedPitchHz = null;
    this.resetStability();
  }

  async start(): Promise<void> {
    if (this.audioContext) return;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      this.audioContext = new AudioContext();
      if (this.audioContext.state === "suspended") {
        await this.audioContext.resume();
      }
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 4096;
      this.analyser.smoothingTimeConstant = 0.15;

      this.microphone = this.audioContext.createMediaStreamSource(this.stream);
      this.microphone.connect(this.analyser);
      this.timeDomainBuffer = new Float32Array(this.analyser.fftSize);
      this.freqDomainBuffer = new Float32Array(this.analyser.frequencyBinCount);

      this.tick();
    } catch (err) {
      throw new Error(`${t("tunerMicAccessError")}: ${String(err)}`);
    }
  }

  stop(): void {
    if (this.animationFrameId) cancelAnimationFrame(this.animationFrameId);
    if (this.microphone) this.microphone.disconnect();
    if (this.stream) this.stream.getTracks().forEach((track) => track.stop());
    this.noteBuffer = [];
    this.clearHoldState();
    this.timeDomainBuffer = null;
    this.freqDomainBuffer = null;
    if (this.audioContext) {
      void this.audioContext.close();
      this.audioContext = null;
    }
  }

  private tick = (): void => {
    if (!this.analyser || !this.audioContext || !this.timeDomainBuffer || !this.freqDomainBuffer) {
      return;
    }

    this.analyser.getFloatTimeDomainData(this.timeDomainBuffer);
    const rms = bufferRms(this.timeDomainBuffer);
    const signalLevel = Math.min(1, rms / 0.12);

    let detected = autoCorrelatePitch(
      this.timeDomainBuffer,
      this.audioContext.sampleRate,
      this.minPitchHz,
      this.maxPitchHz,
    );

    const now = Date.now();
    const holding = this.lastHeldUpdate && now - this.lastHeldAt < this.noteHoldMs;

    // New pluck while still showing hold — release lock so the next note can register.
    if (!detected && holding && signalLevel > 0.05) {
      this.lastHeldAt = 0;
      this.lastHeldUpdate = null;
      this.resetStability();
      this.pitchHistory = [];
      this.smoothedPitchHz = null;
    }

    if (detected > 0) {
      this.analyser.getFloatFrequencyData(this.freqDomainBuffer);
      detected = refineFundamentalHz(
        detected,
        this.freqDomainBuffer,
        this.audioContext.sampleRate,
        this.analyser.fftSize,
        this.minPitchHz,
        this.maxPitchHz,
      );
      const pitch = this.smoothPitch(detected);
      this.prepareNoteSwitch(pitch, signalLevel);
      const update = this.buildUpdate(pitch, signalLevel);
      this.updateChordBuffer(update.note);
      const full: TunerUpdate = { ...update, chord: this.guessChord(), holding: false };
      this.lastHeldUpdate = full;
      this.lastHeldAt = Date.now();
      this.onUpdate(full);
      return;
    }

    if (this.lastHeldUpdate && now - this.lastHeldAt < this.noteHoldMs) {
      const fade = 1 - (now - this.lastHeldAt) / this.noteHoldMs;
      this.onUpdate({
        ...this.lastHeldUpdate,
        signalLevel: Math.min(this.lastHeldUpdate.signalLevel, signalLevel * 0.35 + fade * 0.2),
        holding: true,
        chord: this.lastHeldUpdate.chord,
      });
    } else {
      this.clearHoldState();
      this.onUpdate({ ...this.emptyUpdate(), signalLevel });
    }

    this.animationFrameId = requestAnimationFrame(this.tick);
  };

  private emptyUpdate(): Omit<TunerUpdate, "signalLevel"> {
    return {
      pitch: -1,
      note: "—",
      octave: 0,
      noteLabel: "—",
      cents: 0,
      chord: "—",
      mode: this.options.mode,
      inTune: false,
      direction: null,
    };
  }

  /** Reset smoothing / lock when a clearly different pitch arrives. */
  private prepareNoteSwitch(pitchHz: number, signalLevel: number): void {
    const rawMidi = this.freqToMidi(pitchHz, this.options.referenceHz);
    if (this.displayedMidi === null) return;
    if (rawMidi === this.displayedMidi) return;

    const gap = Math.abs(rawMidi - this.displayedMidi);
    const strong = signalLevel > 0.07;
    if (gap >= 2 || (gap === 1 && strong)) {
      this.resetStability();
      this.pitchHistory = [pitchHz];
      this.smoothedPitchHz = pitchHz;
    }
  }

  private lockMidi(rawMidi: number, signalLevel: number): number {
    const switchAfter =
      signalLevel > 0.07 ? this.noteSwitchFramesStrong : this.noteSwitchFrames;

    if (this.displayedMidi === null) {
      this.displayedMidi = rawMidi;
      return rawMidi;
    }
    if (rawMidi === this.displayedMidi) {
      this.pendingMidi = null;
      this.pendingMidiFrames = 0;
      return this.displayedMidi;
    }
    if (this.pendingMidi === rawMidi) {
      this.pendingMidiFrames += 1;
      if (this.pendingMidiFrames >= switchAfter) {
        this.displayedMidi = rawMidi;
        this.pendingMidi = null;
        this.pendingMidiFrames = 0;
      }
    } else {
      this.pendingMidi = rawMidi;
      this.pendingMidiFrames = 1;
    }
    return this.displayedMidi;
  }

  private buildUpdate(pitchHz: number, signalLevel: number): TunerUpdate {
    const ref = this.options.referenceHz;
    const rawMidi = this.freqToMidi(pitchHz, ref);
    const midi = this.lockMidi(rawMidi, signalLevel);
    const note = CHROMATIC[((midi % 12) + 12) % 12];
    const octave = Math.floor(midi / 12) - 1;
    const noteLabel = `${note}${octave}`;
    const standardFreq = this.midiToHz(midi, ref);
    const chromaticCents = Math.round(1200 * Math.log2(pitchHz / standardFreq));

    let cents = chromaticCents;
    let stringIndex: number | undefined;
    let stringLabel: string | undefined;
    let targetLabel: string | undefined;

    if (this.options.mode === "instrument") {
      const preset = getPresetById(this.options.presetId);
      if (preset?.strings.length) {
        const match = this.nearestString(pitchHz, preset.strings, ref);
        cents = match.cents;
        stringIndex = match.index;
        stringLabel = match.string.label;
        targetLabel = match.string.label;
      }
    }

    const inTune = Math.abs(cents) <= 5;
    const direction: TunerDirection | null =
      Math.abs(cents) < 2 ? "neutral" : cents > 0 ? "sharp" : "flat";

    return {
      pitch: pitchHz,
      note,
      octave,
      noteLabel,
      cents,
      mode: this.options.mode,
      stringIndex,
      stringLabel,
      targetLabel,
      signalLevel,
      inTune,
      direction,
    };
  }

  private nearestString(
    pitchHz: number,
    strings: TuningString[],
    refHz: number,
  ): { index: number; cents: number; string: TuningString } {
    let best = { index: 0, cents: 0, string: strings[0] };
    let minAbs = Infinity;
    for (let i = 0; i < strings.length; i++) {
      const s = strings[i];
      const baseHz = this.midiToHz(s.midi, refHz);
      for (const shift of [-24, -12, 0, 12]) {
        const targetHz = baseHz * 2 ** (shift / 12);
        if (targetHz < this.minPitchHz * 0.85 || targetHz > this.maxPitchHz * 1.15) continue;
        const cents = Math.round(1200 * Math.log2(pitchHz / targetHz));
        const abs = Math.abs(cents);
        if (abs < minAbs) {
          minAbs = abs;
          best = { index: i, cents, string: s };
        }
      }
    }
    return best;
  }

  private freqToMidi(freq: number, refHz: number): number {
    return Math.round(12 * Math.log2(freq / refHz) + 69);
  }

  private midiToHz(midi: number, refHz: number): number {
    return refHz * 2 ** ((midi - 69) / 12);
  }

  private updateChordBuffer(note: string): void {
    const now = Date.now();
    if (now - this.lastNoteTime > 2000) this.noteBuffer = [];
    this.lastNoteTime = now;
    if (note !== "—" && !this.noteBuffer.includes(note)) {
      this.noteBuffer.push(note);
      if (this.noteBuffer.length > 4) this.noteBuffer.shift();
    }
  }

  private guessChord(): string {
    const notes = [...this.noteBuffer].sort();
    if (notes.length < 3) return "—";
    const join = notes.join(",");
    if (join.includes("C") && join.includes("E") && join.includes("G")) return "C";
    if (join.includes("A") && join.includes("C") && join.includes("E")) return "Am";
    if (join.includes("G") && join.includes("B") && join.includes("D")) return "G";
    if (join.includes("D") && join.includes("F#") && join.includes("A")) return "D";
    if (join.includes("E") && join.includes("G#") && join.includes("B")) return "E";
    if (join.includes("E") && join.includes("G") && join.includes("B")) return "Em";
    if (join.includes("F") && join.includes("A") && join.includes("C")) return "F";
    return "?";
  }

  private smoothPitch(pitchHz: number): number {
    this.pitchHistory.push(pitchHz);
    if (this.pitchHistory.length > this.maxPitchHistory) this.pitchHistory.shift();
    const sorted = [...this.pitchHistory].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    if (this.smoothedPitchHz === null) {
      this.smoothedPitchHz = median;
      return median;
    }
    const alpha = this.pitchHistory.length < 3 ? 0.35 : 0.2;
    this.smoothedPitchHz += alpha * (median - this.smoothedPitchHz);
    return this.smoothedPitchHz;
  }
}

export { CHROMATIC as TUNER_CHROMATIC_NOTES };
