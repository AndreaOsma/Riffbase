/**
 * Lightweight instrument simulation for TAB/score rehearsal audio.
 */

import type { TabInstrument } from "../musicxml/tabs";

export type TabMatrixLike = {
  order: string[];
  rows: Map<string, string[]>;
  length: number;
};

export type SimPreset =
  | "clean"
  | "crunch"
  | "muted"
  | "finger"
  | "pick"
  | "tight"
  | "room";

export type InstrumentSimSettings = {
  bpm: number;
  swing: number; // 0..1
  humanize: number; // 0..1
  volume: number; // 0..2
  /** Note / hit decay multiplier (gate), typically 0.45–1.5 */
  decayScale?: number;
  preset: SimPreset;
  startStep: number;
  endStep: number;
  loop: boolean;
  /** Optional IR from song tone bridge (convolution wet mix). */
  irBuffer?: AudioBuffer | null;
  irWet?: number;
  onStep?: (step: number) => void;
  onState?: (playing: boolean, message: string) => void;
};

type SimVoice = {
  waveform: OscillatorType;
  decay: number;
  gain: number;
};

const CLAMP = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

const PRESET_VOICES: Record<SimPreset, SimVoice> = {
  clean: { waveform: "triangle", decay: 0.22, gain: 0.05 },
  crunch: { waveform: "sawtooth", decay: 0.18, gain: 0.058 },
  muted: { waveform: "square", decay: 0.09, gain: 0.046 },
  finger: { waveform: "sine", decay: 0.24, gain: 0.072 },
  pick: { waveform: "sawtooth", decay: 0.2, gain: 0.078 },
  tight: { waveform: "square", decay: 0.08, gain: 0.07 },
  room: { waveform: "triangle", decay: 0.12, gain: 0.085 },
};

export function defaultPresetForInstrument(instrument: TabInstrument): SimPreset {
  if (instrument === "bass") return "finger";
  if (instrument === "drums") return "tight";
  return "clean";
}

function tabLaneBaseFrequency(instrument: TabInstrument, lane: string): number {
  const key = lane.toUpperCase();
  if (instrument === "bass") {
    if (key === "G") return 98.0;
    if (key === "D") return 73.42;
    if (key === "A") return 55.0;
    if (key === "E") return 41.2;
    return 55.0;
  }
  if (key === "E") return 329.63;
  if (key === "B") return 246.94;
  if (key === "G") return 196.0;
  if (key === "D") return 146.83;
  if (key === "A") return 110.0;
  if (key === "E6") return 82.41;
  return 110.0;
}

export function parseTabToken(token: string): { fret: number | null; accent: boolean; ghost: boolean; choke: boolean } {
  const text = String(token || "").trim();
  if (!text || text === "-" || text.toLowerCase() === "x") {
    return { fret: null, accent: false, ghost: false, choke: false };
  }
  const match = text.match(/\d+/);
  const fret = match ? Number.parseInt(match[0], 10) : null;
  return {
    fret: Number.isFinite(fret as number) ? Math.max(0, Number(fret)) : null,
    accent: text.includes(">"),
    ghost: /[g~]/i.test(text),
    choke: /c/i.test(text),
  };
}

export type DrumSimLane = {
  frequency: number;
  baseGain: number;
  decay: number;
  noiseHat: boolean;
};

/** Canonical drum lane params for TAB sim + WAV export (mix-balanced, no clipping when sparse). */
export function drumSimLane(lane: string): DrumSimLane | null {
  const key = lane.toUpperCase();
  if (key === "HH") return { frequency: 1700, baseGain: 0.058, decay: 0.075, noiseHat: true };
  if (key === "SD") return { frequency: 320, baseGain: 0.068, decay: 0.095, noiseHat: false };
  if (key === "BD") return { frequency: 110, baseGain: 0.088, decay: 0.115, noiseHat: false };
  if (key === "LT") return { frequency: 200, baseGain: 0.05, decay: 0.09, noiseHat: false };
  if (key === "HT") return { frequency: 280, baseGain: 0.048, decay: 0.082, noiseHat: false };
  if (key === "FT") return { frequency: 150, baseGain: 0.052, decay: 0.1, noiseHat: false };
  if (key === "CR") return { frequency: 1250, baseGain: 0.038, decay: 0.32, noiseHat: false };
  if (key === "RD") return { frequency: 880, baseGain: 0.04, decay: 0.38, noiseHat: false };
  return null;
}

function writeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const numChannels = 1;
  const bitsPerSample = 16;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const writeString = (offset: number, value: string): void => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i));
  };
  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeString(36, "data");
  view.setUint32(40, dataSize, true);
  let o = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const s = CLAMP(samples[i], -1, 1);
    view.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    o += 2;
  }
  return bytes;
}

export function exportTabSimulationWav(
  matrix: TabMatrixLike,
  instrument: TabInstrument,
  settings: InstrumentSimSettings,
  sampleRate = 44100
): Uint8Array {
  const safeBpm = CLAMP(settings.bpm || 120, 40, 280);
  const startStep = CLAMP(settings.startStep || 0, 0, Math.max(0, matrix.length - 1));
  const endStep = CLAMP(settings.endStep || matrix.length - 1, startStep, Math.max(0, matrix.length - 1));
  const stepSec = (60000 / safeBpm / 4) / 1000;
  const totalSec = Math.max(0.2, (endStep - startStep + 1) * stepSec + 0.4);
  const out = new Float32Array(Math.ceil(totalSec * sampleRate));
  const preset = PRESET_VOICES[settings.preset] || PRESET_VOICES[defaultPresetForInstrument(instrument)];
  const volume = CLAMP(settings.volume || 1, 0, 2);
  const decayScale = CLAMP(settings.decayScale ?? 1, 0.45, 1.5);

  for (let step = startStep; step <= endStep; step += 1) {
    const t0 = (step - startStep) * stepSec;
    matrix.order.forEach((lane) => {
      const token = String((matrix.rows.get(lane) || [])[step] || "").trim();
      if (!token || token === "-") return;
      const parsed = parseTabToken(token);
      const startSample = Math.floor(t0 * sampleRate);
      let dur: number;
      let freq = 0;
      let gain = preset.gain * volume;
      let noiseHat = false;
      if (instrument === "drums") {
        const def = drumSimLane(lane);
        if (!def) return;
        freq = def.frequency;
        dur = Math.max(0.05, def.decay * decayScale);
        gain = def.baseGain * volume * (parsed.accent ? 1.22 : 1);
        if (parsed.ghost) gain *= 0.72;
        noiseHat = def.noiseHat;
      } else {
        if (parsed.fret === null) return;
        freq = tabLaneBaseFrequency(instrument, lane) * Math.pow(2, parsed.fret / 12);
        dur = Math.max(0.05, preset.decay * decayScale);
        if (parsed.ghost) gain *= 0.65;
        if (parsed.accent) gain *= 1.18;
      }
      const samplesCount = Math.floor(dur * sampleRate);
      for (let i = 0; i < samplesCount; i += 1) {
        const idx = startSample + i;
        if (idx >= out.length) break;
        const tt = i / sampleRate;
        const env = Math.exp(-(tt / dur) * 3.1);
        const wave = noiseHat
          ? (Math.random() * 2 - 1) * 0.55
          : Math.sin(2 * Math.PI * freq * tt);
        out[idx] += wave * env * gain;
      }
    });
  }
  return writeWav(out, sampleRate);
}

const MAX_SIM_VOICE_NODES = 52;

export class InstrumentSimEngine {
  private timeoutId: number | null = null;
  private oscillators: OscillatorNode[] = [];
  private gains: GainNode[] = [];
  private convolvers: ConvolverNode[] = [];
  private playing = false;
  private hhOpen: OscillatorNode[] = [];
  private stateCb: ((playing: boolean, message: string) => void) | null = null;
  private irBuffer: AudioBuffer | null = null;
  private irWet = 0.38;

  constructor(private readonly getAudioContext: () => AudioContext) {}

  setImpulseResponse(buffer: AudioBuffer | null, wetMix = 0.38): void {
    this.irBuffer = buffer;
    this.irWet = Math.max(0, Math.min(1, wetMix));
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  stop(message = "Listo"): void {
    if (this.timeoutId !== null) {
      window.clearTimeout(this.timeoutId);
      this.timeoutId = null;
    }
    this.oscillators.forEach((osc) => {
      try { osc.stop(); } catch { }
      try { osc.disconnect(); } catch { }
    });
    this.gains.forEach((gain) => {
      try { gain.disconnect(); } catch { }
    });
    this.convolvers.forEach((node) => {
      try { node.disconnect(); } catch { }
    });
    this.hhOpen = [];
    this.oscillators = [];
    this.gains = [];
    this.convolvers = [];
    this.playing = false;
    this.onState(false, message);
  }

  start(matrix: TabMatrixLike, instrument: TabInstrument, settings: InstrumentSimSettings): boolean {
    if (!matrix.length) return false;
    const ac = this.getAudioContext();
    void ac.resume().catch(() => { });
    this.stop("Listo");
    const safeBpm = CLAMP(settings.bpm || 120, 40, 280);
    const startStep = CLAMP(settings.startStep || 0, 0, Math.max(0, matrix.length - 1));
    const endStep = CLAMP(settings.endStep || matrix.length - 1, startStep, Math.max(0, matrix.length - 1));
    const swing = CLAMP(settings.swing || 0, 0, 1);
    const humanize = CLAMP(settings.humanize || 0, 0, 1);
    const volume = CLAMP(settings.volume || 1, 0, 2);
    const decayScale = CLAMP(settings.decayScale ?? 1, 0.45, 1.5);
    const preset = PRESET_VOICES[settings.preset] || PRESET_VOICES[defaultPresetForInstrument(instrument)];
    this.setImpulseResponse(settings.irBuffer ?? null, settings.irWet ?? 0.38);
    this.stateCb = settings.onState || null;
    const stepMs = 60000 / safeBpm / 4;
    let step = startStep;
    this.playing = true;
    const span = endStep - startStep + 1;
    const loopHint = settings.loop ? ` · Loop ${startStep + 1}–${endStep + 1}` : "";
    this.onState(true, `Simulando TAB · ${span} paso(s) / ${matrix.length}${loopHint}`);

    const tick = (): void => {
      if (!this.playing) return;
      settings.onStep?.(step);
      this.playStep(ac, matrix, instrument, step, preset, volume, decayScale);
      if (step >= endStep) {
        if (settings.loop) {
          step = startStep;
        } else {
          this.stop("Simulación completada");
          return;
        }
      } else {
        step += 1;
      }
      const odd = ((step - startStep) % 2) === 1;
      const swingDelay = odd ? (stepMs * swing * 0.48) : 0;
      const jitter = ((Math.random() * 2 - 1) * humanize * stepMs * 0.16);
      const nextDelay = Math.max(18, Math.round(stepMs + swingDelay + jitter));
      this.timeoutId = window.setTimeout(tick, nextDelay);
    };
    tick();
    return true;
  }

  private playStep(
    ac: AudioContext,
    matrix: TabMatrixLike,
    instrument: TabInstrument,
    step: number,
    preset: SimVoice,
    volume: number,
    decayScale: number
  ): void {
    matrix.order.forEach((lane) => {
      const token = String((matrix.rows.get(lane) || [])[step] || "").trim();
      if (!token || token === "-") return;
      const parsed = parseTabToken(token);
      if (instrument === "drums") {
        const key = lane.toUpperCase();
        if (parsed.choke && key === "HH") {
          this.hhOpen.forEach((osc) => {
            try { osc.stop(); } catch { }
          });
          this.hhOpen = [];
        }
        const def = drumSimLane(key);
        if (!def) return;
        const gain =
          def.baseGain * (parsed.accent ? 1.2 : 1) * (parsed.ghost ? 0.7 : 1) * volume;
        const decay = def.decay * decayScale;
        this.spawnTone(
          ac,
          def.frequency,
          def.noiseHat ? "square" : "triangle",
          decay,
          gain,
          def.noiseHat
        );
        return;
      }
      if (parsed.fret === null) return;
      const freq = tabLaneBaseFrequency(instrument, lane) * Math.pow(2, parsed.fret / 12);
      const gain = preset.gain * (parsed.accent ? 1.18 : 1) * (parsed.ghost ? 0.62 : 1) * volume;
      this.spawnTone(ac, freq, preset.waveform, preset.decay * decayScale, gain, false);
    });
  }

  private spawnTone(
    ac: AudioContext,
    frequency: number,
    waveform: OscillatorType,
    decay: number,
    gainValue: number,
    keepOpenForChoke: boolean
  ): void {
    while (this.oscillators.length >= MAX_SIM_VOICE_NODES) {
      const oldOsc = this.oscillators.shift();
      const oldGain = this.gains.shift();
      if (oldOsc) {
        this.hhOpen = this.hhOpen.filter((o) => o !== oldOsc);
        try { oldOsc.stop(); } catch { }
        try { oldOsc.disconnect(); } catch { }
      }
      if (oldGain) {
        try { oldGain.disconnect(); } catch { }
      }
    }
    if (!Number.isFinite(frequency) || frequency <= 0) return;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = waveform;
    osc.frequency.value = frequency;
    gain.gain.value = gainValue;
    osc.connect(gain);
    if (this.irBuffer && this.irWet > 0.02) {
      const dry = ac.createGain();
      dry.gain.value = gainValue * (1 - this.irWet * 0.85);
      const wet = ac.createGain();
      wet.gain.value = gainValue * this.irWet;
      const conv = ac.createConvolver();
      conv.buffer = this.irBuffer;
      gain.connect(dry);
      dry.connect(ac.destination);
      gain.connect(conv);
      conv.connect(wet);
      wet.connect(ac.destination);
      this.convolvers.push(conv);
      this.gains.push(dry, wet);
    } else {
      gain.connect(ac.destination);
    }
    osc.start();
    osc.stop(ac.currentTime + Math.max(0.03, decay));
    this.oscillators.push(osc);
    this.gains.push(gain);
    if (keepOpenForChoke) this.hhOpen.push(osc);
    window.setTimeout(() => {
      try { osc.disconnect(); } catch { }
      try { gain.disconnect(); } catch { }
      this.oscillators = this.oscillators.filter((node) => node !== osc);
      this.gains = this.gains.filter((node) => node !== gain);
      this.hhOpen = this.hhOpen.filter((node) => node !== osc);
    }, Math.max(90, decay * 1000 + 180));
  }

  private onState(playing: boolean, message: string): void {
    this.stateCb?.(playing, message);
  }
}
