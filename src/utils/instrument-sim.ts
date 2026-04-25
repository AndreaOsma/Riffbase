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
  onStep?: (step: number) => void;
  onState?: (playing: boolean, message: string) => void;
};

type SimVoice = {
  waveform: OscillatorType;
  decay: number;
  gain: number;
  attack: number;
  release: number;
  brightness: number;
  detuneCents: number;
  noiseClick: number;
};

const CLAMP = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
const SOFT_CLIP = (x: number): number => Math.tanh(x * 1.35) / Math.tanh(1.35);

const PRESET_VOICES: Record<SimPreset, SimVoice> = {
  clean: { waveform: "triangle", decay: 0.25, gain: 0.046, attack: 0.005, release: 0.09, brightness: 0.62, detuneCents: 2.4, noiseClick: 0.1 },
  crunch: { waveform: "sawtooth", decay: 0.21, gain: 0.052, attack: 0.003, release: 0.08, brightness: 0.82, detuneCents: 4.5, noiseClick: 0.2 },
  muted: { waveform: "square", decay: 0.11, gain: 0.044, attack: 0.0018, release: 0.05, brightness: 0.75, detuneCents: 3.0, noiseClick: 0.28 },
  finger: { waveform: "triangle", decay: 0.34, gain: 0.072, attack: 0.008, release: 0.12, brightness: 0.43, detuneCents: 1.2, noiseClick: 0.06 },
  pick: { waveform: "sawtooth", decay: 0.28, gain: 0.074, attack: 0.0026, release: 0.1, brightness: 0.68, detuneCents: 2.2, noiseClick: 0.12 },
  tight: { waveform: "square", decay: 0.085, gain: 0.068, attack: 0.001, release: 0.04, brightness: 0.86, detuneCents: 1.2, noiseClick: 0.22 },
  room: { waveform: "triangle", decay: 0.14, gain: 0.081, attack: 0.002, release: 0.09, brightness: 0.66, detuneCents: 2.0, noiseClick: 0.16 },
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
  if (instrument === "keyboard") {
    if (key === "C5") return 523.25;
    if (key === "A4") return 440.0;
    if (key === "F4") return 349.23;
    if (key === "C4") return 261.63;
    return 261.63;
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
    const beatAccent = ((step - startStep) % 4) === 0 ? 1.1 : ((step - startStep) % 2 === 0 ? 1.04 : 0.97);
    const stepJitter = (Math.random() * 2 - 1) * settings.humanize * 0.0028;
    let voiceN = 0;
    matrix.order.forEach((lane) => {
      const token = String((matrix.rows.get(lane) || [])[step] || "").trim();
      if (!token || token === "-") return;
      const parsed = parseTabToken(token);
      const localJitter = (Math.random() * 2 - 1) * settings.humanize * 0.0016;
      const strumSpread = Math.min(0.006, voiceN * 0.0017);
      const startSample = Math.floor((t0 + stepJitter + localJitter + strumSpread) * sampleRate);
      let dur: number;
      let freq = 0;
      let gain = preset.gain * volume;
      let noiseHat = false;
      if (instrument === "drums") {
        const def = drumSimLane(lane);
        if (!def) return;
        freq = def.frequency;
        dur = Math.max(0.05, def.decay * decayScale);
        gain = def.baseGain * volume * beatAccent * (parsed.accent ? 1.22 : 1);
        if (parsed.ghost) gain *= 0.72;
        noiseHat = def.noiseHat;
      } else {
        if (parsed.fret === null) return;
        freq = tabLaneBaseFrequency(instrument, lane) * Math.pow(2, parsed.fret / 12);
        dur = Math.max(0.05, preset.decay * decayScale);
        if (parsed.ghost) gain *= 0.65;
        if (parsed.accent) gain *= 1.18;
        gain *= beatAccent;
      }
      const samplesCount = Math.floor(dur * sampleRate);
      const atk = Math.max(0.0015, preset.attack);
      const rel = Math.max(0.02, preset.release);
      const driftCents = (Math.random() * 2 - 1) * (preset.detuneCents + settings.humanize * 9);
      const freqVar = Math.pow(2, driftCents / 1200);
      const f = freq * freqVar;
      for (let i = 0; i < samplesCount; i += 1) {
        const idx = startSample + i;
        if (idx >= out.length) break;
        const tt = i / sampleRate;
        const envAtk = Math.min(1, tt / atk);
        const tailStart = Math.max(0, dur - rel);
        const envRel = tt <= tailStart ? 1 : Math.max(0, 1 - (tt - tailStart) / rel);
        const env = envAtk * envRel * Math.exp(-(tt / dur) * 2.25);
        const bassish = instrument === "bass" && !noiseHat;
        const baseWave = noiseHat ? (Math.random() * 2 - 1) * 0.55 : Math.sin(2 * Math.PI * f * tt);
        const wave = bassish
          ? (
            Math.sin(2 * Math.PI * f * tt) * 0.76
            + Math.sin(2 * Math.PI * (f * 0.5) * tt) * 0.26
            + Math.sin(2 * Math.PI * (f * 2) * tt) * 0.14
          )
          : baseWave;
        const pickNoise = Math.random() * 2 - 1;
        const clickEnv = Math.exp(-tt * 120);
        const sample = (wave * env + pickNoise * clickEnv * preset.noiseClick) * gain;
        out[idx] += bassish ? SOFT_CLIP(sample) : sample;
      }
      voiceN += 1;
    });
  }
  if (instrument === "bass") {
    for (let i = 0; i < out.length; i += 1) {
      out[i] = SOFT_CLIP(out[i] * 1.06);
    }
  }
  return writeWav(out, sampleRate);
}

const MAX_SIM_VOICE_NODES = 52;

export class InstrumentSimEngine {
  private timeoutId: number | null = null;
  private oscillators: OscillatorNode[] = [];
  private gains: GainNode[] = [];
  private playing = false;
  private hhOpen: OscillatorNode[] = [];
  private stateCb: ((playing: boolean, message: string) => void) | null = null;

  constructor(private readonly getAudioContext: () => AudioContext) {}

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
    this.hhOpen = [];
    this.oscillators = [];
    this.gains = [];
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
    this.stateCb = settings.onState || null;
    const stepMs = 60000 / safeBpm / 4;
    let step = startStep;
    this.playing = true;
    const span = endStep - startStep + 1;
    const loopHint = settings.loop ? ` · Loop ${startStep + 1}–${endStep + 1}` : "";
    this.onState(true, `Simulating TAB · ${span} step(s) / ${matrix.length}${loopHint}`);

    const tick = (): void => {
      if (!this.playing) return;
      settings.onStep?.(step);
      this.playStep(ac, matrix, instrument, step, preset, volume, decayScale, humanize);
      if (step >= endStep) {
        if (settings.loop) {
          step = startStep;
        } else {
          this.stop("Simulation completed");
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
    decayScale: number,
    humanize: number
  ): void {
    let voiceN = 0;
    const beatAccent = (step % 4) === 0 ? 1.1 : (step % 2 === 0 ? 1.04 : 0.97);
    matrix.order.forEach((lane) => {
      const token = String((matrix.rows.get(lane) || [])[step] || "").trim();
      if (!token || token === "-") return;
      const parsed = parseTabToken(token);
      const strumDelayMs = Math.min(10, voiceN * 3);
      const humanDelayMs = (Math.random() * 2 - 1) * 12 * humanize;
      const delaySec = Math.max(0, (strumDelayMs + humanDelayMs) / 1000);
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
          def.baseGain * beatAccent * (parsed.accent ? 1.2 : 1) * (parsed.ghost ? 0.7 : 1) * volume;
        const decay = def.decay * decayScale;
        this.spawnTone(
          ac,
          def.frequency,
          def.noiseHat ? "square" : "triangle",
          decay,
          gain,
          def.noiseHat,
          {
            attack: preset.attack,
            release: preset.release,
            brightness: preset.brightness,
            detuneCents: preset.detuneCents + humanize * 8,
            noiseClick: preset.noiseClick,
            delaySec,
          }
        );
        voiceN += 1;
        return;
      }
      if (parsed.fret === null) return;
      const freq = tabLaneBaseFrequency(instrument, lane) * Math.pow(2, parsed.fret / 12);
      const isBass = instrument === "bass";
      const gain = preset.gain * beatAccent * (parsed.accent ? 1.18 : 1) * (parsed.ghost ? 0.62 : 1) * volume;
      this.spawnTone(ac, freq, preset.waveform, preset.decay * decayScale, gain, false, {
        attack: isBass ? Math.max(0.004, preset.attack) : preset.attack,
        release: isBass ? Math.max(0.1, preset.release) : preset.release,
        brightness: isBass ? Math.max(0.22, preset.brightness * 0.82) : preset.brightness,
        detuneCents: (isBass ? preset.detuneCents * 0.7 : preset.detuneCents) + humanize * 10,
        noiseClick: isBass ? Math.min(0.1, preset.noiseClick) : preset.noiseClick,
        delaySec,
      });
      if (isBass && freq > 46) {
        // Add a subtle sub-oscillator to reinforce low end without muddying articulation.
        this.spawnTone(ac, freq * 0.5, "sine", preset.decay * decayScale * 0.95, gain * 0.3, false, {
          attack: Math.max(0.005, preset.attack * 1.2),
          release: Math.max(0.12, preset.release * 1.15),
          brightness: 0.1,
          detuneCents: 0.35 + humanize * 1.6,
          noiseClick: 0,
          delaySec,
        });
      }
      voiceN += 1;
    });
  }

  private spawnTone(
    ac: AudioContext,
    frequency: number,
    waveform: OscillatorType,
    decay: number,
    gainValue: number,
    keepOpenForChoke: boolean,
    dynamics?: {
      attack: number;
      release: number;
      brightness: number;
      detuneCents: number;
      noiseClick: number;
      delaySec: number;
    }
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
    const attack = Math.max(0.001, dynamics?.attack ?? 0.003);
    const release = Math.max(0.018, dynamics?.release ?? 0.06);
    const delay = Math.max(0, dynamics?.delaySec ?? 0);
    const detune = (Math.random() * 2 - 1) * Math.max(0, dynamics?.detuneCents ?? 0);
    const brightness = CLAMP(dynamics?.brightness ?? 0.6, 0, 1);
    const osc = ac.createOscillator();
    const filter = ac.createBiquadFilter();
    const clickOsc = ac.createOscillator();
    const clickGain = ac.createGain();
    const gain = ac.createGain();
    osc.type = waveform;
    osc.frequency.value = frequency;
    osc.detune.value = detune;
    filter.type = "lowpass";
    filter.frequency.value = 520 + brightness * 3600 + frequency * 0.45;
    filter.Q.value = 0.7 + brightness * 2.4;
    const now = ac.currentTime + delay;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, gainValue), now + attack);
    const toneDur = Math.max(0.03, decay);
    const relStart = Math.max(now + attack + 0.004, now + toneDur - release);
    gain.gain.setValueAtTime(Math.max(0.0001, gainValue), relStart);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + toneDur);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ac.destination);
    clickOsc.type = "square";
    clickOsc.frequency.value = 2200 + Math.random() * 700;
    clickGain.gain.setValueAtTime(0.0001, now);
    clickGain.gain.exponentialRampToValueAtTime(
      Math.max(0.0001, gainValue * CLAMP(dynamics?.noiseClick ?? 0, 0, 0.4)),
      now + 0.0015
    );
    clickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.014);
    clickOsc.connect(clickGain);
    clickGain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + toneDur);
    clickOsc.start(now);
    clickOsc.stop(now + 0.015);
    this.oscillators.push(osc);
    this.oscillators.push(clickOsc);
    this.gains.push(gain);
    this.gains.push(clickGain);
    if (keepOpenForChoke) this.hhOpen.push(osc);
    window.setTimeout(() => {
      try { osc.disconnect(); } catch { }
      try { filter.disconnect(); } catch { }
      try { clickOsc.disconnect(); } catch { }
      try { clickGain.disconnect(); } catch { }
      try { gain.disconnect(); } catch { }
      this.oscillators = this.oscillators.filter((node) => node !== osc);
      this.oscillators = this.oscillators.filter((node) => node !== clickOsc);
      this.gains = this.gains.filter((node) => node !== gain);
      this.gains = this.gains.filter((node) => node !== clickGain);
      this.hhOpen = this.hhOpen.filter((node) => node !== osc);
    }, Math.max(110, decay * 1000 + 220));
  }

  private onState(playing: boolean, message: string): void {
    this.stateCb?.(playing, message);
  }
}
