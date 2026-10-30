/**
 * AlphaTab wrapper: render + playback of tab exchange binaries, MusicXML and AlphaTex.
 * Worker / audio worklet / Bravura fonts are wired by `@coderline/alphatab-vite`.
 *
 * Usage:
 *   const r = new AlphaTabRenderer(containerEl);
 *   await r.loadGp(uint8Array);   // exchange binary (.gp, .gpx, …) or compressed MusicXML (.mxl)
 *   await r.loadXml(xmlString);   // MusicXML
 */

import * as alphaTab from "@coderline/alphatab";

/** Copied from the alphaTab package by `@coderline/alphatab-vite` (see vite.config.ts). */
const ALPHATAB_ASSETS = `${import.meta.env.BASE_URL}alphatab/`;
const SOUNDFONT_URL = `${ALPHATAB_ASSETS}soundfont/sonivox.sf2`;
const FONT_DIRECTORY = `${ALPHATAB_ASSETS}font/`;

export interface AlphaTabTrack {
  index: number;
  name: string;
  shortName: string;
}

/** Which staves are drawn: tab only, standard notation only, or both. */
export type ScoreStaveView = "tab" | "score" | "both";
export type ScoreLayout = "page" | "horizontal";

export interface PlayerTime {
  currentMs: number;
  endMs: number;
}

const STAVE_PROFILE: Record<ScoreStaveView, alphaTab.StaveProfile> = {
  tab: alphaTab.StaveProfile.Tab,
  score: alphaTab.StaveProfile.Score,
  both: alphaTab.StaveProfile.ScoreTab,
};

function workersSupported(): boolean {
  return typeof Worker !== "undefined" && typeof AudioWorkletNode !== "undefined";
}

/** Read a CSS custom property from body (day/night tokens) as an alphaTab colour. */
function themeColor(name: string): alphaTab.model.Color | null {
  try {
    const raw = getComputedStyle(document.body).getPropertyValue(name).trim();
    return raw ? alphaTab.model.Color.fromJson(raw) : null;
  } catch {
    return null;
  }
}

export class AlphaTabRenderer {
  private api: alphaTab.AlphaTabApi | null = null;
  private _loaded = false;
  private _renderDone = false;
  private _scale = 0.9;
  private _staveView: ScoreStaveView = "both";
  private _layout: ScoreLayout = "page";
  private _mutedTracks = new Set<number>();
  private _soloedTracks = new Set<number>();
  private _trackVolume = new Map<number, number>();
  private _beatHint: alphaTab.midi.MidiTickLookupFindBeatResult | null = null;
  private _positionHandler: ((e: alphaTab.synth.PositionChangedEventArgs) => void) | null = null;
  private _stateHandler: ((e: alphaTab.synth.PlayerStateChangedEventArgs) => void) | null = null;
  private _themeHandler = () => this.applyTheme(true);

  onScoreLoaded?: (tracks: AlphaTabTrack[]) => void;
  /** Fired during playback with 0-based measure and beat indices. */
  onPlaybackBeat?: (measureIndex: number, beatIndex: number) => void;
  onPlaybackStopped?: () => void;
  onPlayingChange?: (playing: boolean) => void;
  onTimeChange?: (time: PlayerTime) => void;
  /** User dragged a selection on the score (null = selection cleared). */
  onSelectionRange?: (range: { startMeasure: number; endMeasure: number } | null) => void;
  onPlayerReady?: () => void;

  constructor(
    private readonly container: HTMLElement,
    private readonly options: { scrollElement?: HTMLElement | string } = {},
  ) {}

  private wirePlayerEvents(): void {
    if (!this.api) return;
    if (this._positionHandler) this.api.playerPositionChanged.off(this._positionHandler);
    if (this._stateHandler) this.api.playerStateChanged.off(this._stateHandler);

    this._positionHandler = (e) => {
      this.onTimeChange?.({ currentMs: e.currentTime, endMs: e.endTime });
      const cache = this.api?.tickCache;
      if (!cache) return;
      const result = cache.findBeat(new Set([0]), e.currentTick, this._beatHint);
      if (!result) return;
      this._beatHint = result;
      const masterBar = result.masterBar?.masterBar as { index?: number } | undefined;
      const beat = result.beat as { index?: number } | undefined;
      this.onPlaybackBeat?.(masterBar?.index ?? 0, beat?.index ?? 0);
    };
    this.api.playerPositionChanged.on(this._positionHandler);

    this._stateHandler = (e) => {
      const playing = e.state === alphaTab.synth.PlayerState.Playing;
      this.onPlayingChange?.(playing);
      if (e.stopped) {
        this._beatHint = null;
        this.onPlaybackStopped?.();
      }
    };
    this.api.playerStateChanged.on(this._stateHandler);
  }

  private init(): void {
    if (this.api) {
      this.api.destroy();
      this.api = null;
    }
    this._loaded = false;
    this._renderDone = false;
    this._mutedTracks.clear();
    this._soloedTracks.clear();
    this._trackVolume.clear();
    this.container.innerHTML = "";

    const useWorkers = workersSupported();
    const settings: alphaTab.json.SettingsJson = {
      core: {
        useWorkers,
        fontDirectory: FONT_DIRECTORY,
        // Note bounds let the editor place its cursor on notes and string lines.
        includeNoteBounds: true,
        logLevel: alphaTab.LogLevel.Error,
      },
      player: {
        playerMode: alphaTab.PlayerMode.EnabledSynthesizer,
        enableUserInteraction: true,
        enableCursor: true,
        enableAnimatedBeatCursor: true,
        soundFont: SOUNDFONT_URL,
        outputMode: useWorkers
          ? alphaTab.PlayerOutputMode.WebAudioAudioWorklets
          : alphaTab.PlayerOutputMode.WebAudioScriptProcessor,
        scrollMode: alphaTab.ScrollMode.Continuous,
        ...(this.options.scrollElement ? { scrollElement: this.options.scrollElement } : {}),
      },
      display: {
        scale: this._scale,
        layoutMode: this._layout === "horizontal" ? alphaTab.LayoutMode.Horizontal : alphaTab.LayoutMode.Page,
        staveProfile: STAVE_PROFILE[this._staveView],
      },
    };
    this.api = new alphaTab.AlphaTabApi(this.container, settings);
    this.applyTheme(false);
    window.removeEventListener("studio-appearance-changed", this._themeHandler);
    window.addEventListener("studio-appearance-changed", this._themeHandler);

    this.api.scoreLoaded.on(() => {
      this._loaded = true;
      const profile = this.effectiveProfile();
      if (this.api && this.api.settings.display.staveProfile !== profile) {
        this.api.settings.display.staveProfile = profile;
        this.api.updateSettings();
      }
      this.onScoreLoaded?.(this.getTracks());
    });
    this.api.renderFinished.on(() => {
      this._renderDone = true;
    });
    this.api.playerReady.on(() => this.onPlayerReady?.());
    this.api.playbackRangeChanged.on((e) => {
      const range = e.playbackRange;
      if (!range) {
        this.onSelectionRange?.(null);
        return;
      }
      const start = this.measureAtTick(range.startTick);
      const end = this.measureAtTick(Math.max(range.startTick, range.endTick - 1));
      this.onSelectionRange?.(start && end ? { startMeasure: start, endMeasure: end } : null);
    });
    this.wirePlayerEvents();
  }

  /** 1-based measure number containing `tick`, or 0 when unknown. */
  private measureAtTick(tick: number): number {
    const bars = this.api?.tickCache?.masterBars;
    if (!bars?.length) return 0;
    const idx = bars.findIndex((b) => tick >= b.start && tick < b.end);
    return idx >= 0 ? idx + 1 : bars.length;
  }

  private applyTheme(rerender: boolean): void {
    if (!this.api) return;
    const res = this.api.settings.display.resources;
    const text = themeColor("--text");
    const muted = themeColor("--muted");
    const border = themeColor("--border");
    if (text) {
      res.mainGlyphColor = text;
      res.scoreInfoColor = text;
    }
    if (muted) {
      res.secondaryGlyphColor = muted;
      res.barNumberColor = muted;
    }
    if (border) res.staffLineColor = border;
    if (text) res.barSeparatorColor = text;
    if (rerender && this._loaded) {
      this.api.updateSettings();
      this.api.render();
    }
  }

  private loadAndWait(load: (api: alphaTab.AlphaTabApi) => void): Promise<void> {
    this.init();
    return new Promise((resolve) => {
      const handler = () => {
        this.api?.renderFinished.off(handler);
        resolve();
      };
      this.api!.renderFinished.on(handler);
      load(this.api!);
    });
  }

  /** Binary formats alphaTab detects itself: GP3–7, GPX, CapXML, MusicXML (.xml/.mxl). */
  async loadGp(bytes: Uint8Array): Promise<void> {
    return this.loadAndWait((api) => api.load(bytes, [0]));
  }

  async loadXml(xml: string): Promise<void> {
    return this.loadAndWait((api) => api.load(new TextEncoder().encode(xml), [0]));
  }

  getTracks(): AlphaTabTrack[] {
    if (!this.api?.score) return [];
    return this.api.score.tracks.map((tr) => ({
      index: tr.index,
      name: String(tr.name || ""),
      shortName: String(tr.shortName || ""),
    }));
  }

  private trackByIndex(index: number): alphaTab.model.Track | undefined {
    return this.api?.score?.tracks.find((tr) => tr.index === index);
  }

  /** Track indices currently rendered (alphaTab renders a subset of the score). */
  getRenderedTrackIndices(): number[] {
    return (this.api?.tracks ?? []).map((tr) => tr.index);
  }

  renderTracks(indices: number[]): void {
    if (!this.api?.score) return;
    const tracks = this.api.score.tracks.filter((tr) => indices.includes(tr.index));
    if (tracks.length > 0) this.api.renderTracks(tracks);
  }

  muteTrack(index: number, muted: boolean): void {
    const track = this.trackByIndex(index);
    if (!track || !this.api) return;
    if (muted) this._mutedTracks.add(index);
    else this._mutedTracks.delete(index);
    this.api.changeTrackMute([track], muted);
  }

  soloTrack(index: number, soloed: boolean): void {
    const track = this.trackByIndex(index);
    if (!track || !this.api) return;
    if (soloed) this._soloedTracks.add(index);
    else this._soloedTracks.delete(index);
    this.api.changeTrackSolo([track], soloed);
  }

  /** Relative track volume, 0 (silent) … 1 (as written) … 2 (boost). */
  setTrackVolume(index: number, volume: number): void {
    const track = this.trackByIndex(index);
    if (!track || !this.api) return;
    const v = Math.max(0, Math.min(2, volume));
    this._trackVolume.set(index, v);
    this.api.changeTrackVolume([track], v);
  }

  getTrackVolume(index: number): number {
    return this._trackVolume.get(index) ?? 1;
  }

  /** Playback-only transposition for every track, in semitones. */
  setTransposition(semitones: number): void {
    if (!this.api?.score) return;
    const s = Math.max(-12, Math.min(12, Math.round(semitones)));
    this.api.changeTrackTranspositionPitch(this.api.score.tracks, s);
  }

  isMuted(index: number): boolean { return this._mutedTracks.has(index); }
  isSoloed(index: number): boolean { return this._soloedTracks.has(index); }

  setPlaybackSpeed(speed: number): void {
    if (!this.api) return;
    this.api.playbackSpeed = Math.max(0.1, Math.min(4, speed));
  }

  get playbackSpeed(): number {
    return this.api?.playbackSpeed ?? 1;
  }

  /** Written tempo of the first bar (BPM), used to map a target BPM to a speed factor. */
  getScoreTempo(): number {
    return this.api?.score?.tempo || 120;
  }

  setMetronome(on: boolean): void {
    if (this.api) this.api.metronomeVolume = on ? 1 : 0;
  }

  get metronomeOn(): boolean {
    return (this.api?.metronomeVolume ?? 0) > 0;
  }

  /** One bar of click before playback starts. */
  setCountIn(on: boolean): void {
    if (this.api) this.api.countInVolume = on ? 1 : 0;
  }

  get countInOn(): boolean {
    return (this.api?.countInVolume ?? 0) > 0;
  }

  setLooping(on: boolean): void {
    if (this.api) this.api.isLooping = on;
  }

  get isLooping(): boolean {
    return this.api?.isLooping ?? false;
  }

  getMeasureCount(): number {
    return this.api?.score?.masterBars.length ?? 0;
  }

  /**
   * Restrict playback to [startMeasure, endMeasure] (1-indexed) and enable looping.
   * Requires tickCache to be populated (available after MIDI loads, shortly after score loads).
   */
  setPlaybackRange(startMeasure: number, endMeasure: number): boolean {
    if (!this.api) return false;
    const cache = this.api.tickCache;
    if (!cache?.masterBars?.length) return false;
    const bars = cache.masterBars;
    const startBar = bars[Math.max(0, startMeasure - 1)];
    const endBarIdx = Math.min(bars.length - 1, endMeasure - 1);
    const endBar = bars[endBarIdx];
    if (!startBar || !endBar) return false;
    const range = new alphaTab.synth.PlaybackRange();
    range.startTick = startBar.start;
    range.endTick = endBar.end;
    this.api.playbackRange = range;
    this.api.isLooping = true;
    return true;
  }

  clearPlaybackRange(): void {
    if (!this.api) return;
    this.api.playbackRange = null;
    this.api.isLooping = false;
  }

  get hasPlaybackRange(): boolean {
    return this.api?.playbackRange != null;
  }

  setScale(scale: number): void {
    this._scale = scale;
    if (!this.api) return;
    this.api.settings.display.scale = scale;
    this.api.updateSettings();
    this.api.render();
  }

  get scale(): number {
    return this._scale;
  }

  /** True when at least one rendered track has a stringed staff (TAB can be drawn). */
  hasTablature(): boolean {
    const tracks = this.api?.tracks?.length ? this.api.tracks : this.api?.score?.tracks ?? [];
    return tracks.some((tr) => tr.staves.some((st) => st.isStringed && !st.isPercussion));
  }

  /** "TAB only" on a score without stringed staves crashes alphaTab's layout: fall back to notation. */
  private effectiveProfile(): alphaTab.StaveProfile {
    if (this._staveView === "tab" && this.api?.score && !this.hasTablature()) return STAVE_PROFILE.score;
    return STAVE_PROFILE[this._staveView];
  }

  setStaveView(view: ScoreStaveView): void {
    this._staveView = view;
    if (!this.api) return;
    this.api.settings.display.staveProfile = this.effectiveProfile();
    this.api.updateSettings();
    this.api.render();
  }

  get staveView(): ScoreStaveView {
    return this._staveView;
  }

  setLayout(layout: ScoreLayout): void {
    this._layout = layout;
    if (!this.api) return;
    this.api.settings.display.layoutMode =
      layout === "horizontal" ? alphaTab.LayoutMode.Horizontal : alphaTab.LayoutMode.Page;
    this.api.updateSettings();
    this.api.render();
  }

  get layout(): ScoreLayout {
    return this._layout;
  }

  /**
   * Show an in-memory score (from the editor). Keeps the api — and so the loaded
   * soundfont — alive between edits; re-renders the given tracks.
   */
  async showScore(score: alphaTab.model.Score, trackIndexes?: number[]): Promise<void> {
    if (!this.api) this.init();
    const api = this.api!;
    return new Promise((resolve) => {
      const handler = () => {
        api.postRenderFinished.off(handler);
        resolve();
      };
      api.postRenderFinished.on(handler);
      api.renderScore(score, trackIndexes);
    });
  }

  /** The underlying alphaTab API (editor wiring: bounds lookup, mouse events). */
  get alphaTabApi(): alphaTab.AlphaTabApi | null {
    return this.api;
  }

  async loadAlphaTex(tex: string): Promise<void> {
    if (!this.api) this.init();
    else this.wirePlayerEvents();
    return new Promise((resolve) => {
      const handler = () => { this.api?.scoreLoaded.off(handler); resolve(); };
      this.api!.scoreLoaded.on(handler);
      this.api!.tex(tex);
    });
  }

  /** Call after score load when tickCache is ready (e.g. shortly before play). */
  trySetPlaybackRange(startMeasure: number, endMeasure: number): boolean {
    return this.setPlaybackRange(startMeasure, endMeasure);
  }

  whenMidiReady(cb: () => void): void {
    if (this.api?.tickCache?.masterBars?.length) {
      cb();
      return;
    }
    if (!this.api) return;
    const handler = () => {
      this.api?.midiLoaded.off(handler);
      cb();
    };
    this.api.midiLoaded.on(handler);
  }

  /** Toggle play / pause. */
  play(): void {
    this.api?.playPause();
  }

  get isPlaying(): boolean {
    return this.api?.playerState === alphaTab.synth.PlayerState.Playing;
  }

  stop(): void {
    this._beatHint = null;
    this.api?.stop();
  }

  /** Opens alphaTab's print view (browser print dialog → PDF). */
  print(): void {
    this.api?.print();
  }

  destroy(): void {
    window.removeEventListener("studio-appearance-changed", this._themeHandler);
    this._beatHint = null;
    this._positionHandler = null;
    this._stateHandler = null;
    if (this.api) {
      try { this.api.destroy(); } catch { /* ignore */ }
      this.api = null;
    }
    this._loaded = false;
    this._renderDone = false;
  }

  /** Container this renderer draws into (to detect a remounted view). */
  get hostElement(): HTMLElement { return this.container; }

  get isLoaded(): boolean { return this._loaded; }
  get isReady(): boolean { return this._renderDone; }

  getScore(): alphaTab.model.Score | null {
    return this.api?.score ?? null;
  }

  exportGp7(): Uint8Array | null {
    const score = this.getScore();
    if (!score) return null;
    try {
      return new alphaTab.exporter.Gp7Exporter().export(score, this.api?.settings);
    } catch (err) {
      console.warn("GP7 export failed", err);
      return null;
    }
  }

  /** Standard MIDI file of the whole score (all tracks). */
  exportMidi(): Uint8Array | null {
    const score = this.getScore();
    if (!score || !this.api) return null;
    try {
      const midi = new alphaTab.midi.MidiFile();
      const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(midi, true);
      new alphaTab.midi.MidiFileGenerator(score, this.api.settings, handler).generate();
      return midi.toBinary();
    } catch (err) {
      console.warn("MIDI export failed", err);
      return null;
    }
  }

  /** Offline-render the score with the loaded soundfont into a 16-bit stereo WAV. */
  async exportWav(onProgress?: (ratio: number) => void): Promise<Blob | null> {
    if (!this.api) return null;
    const options = new alphaTab.synth.AudioExportOptions();
    options.sampleRate = 44100;
    options.masterVolume = 1;
    options.metronomeVolume = 0;
    const exporter = await this.api.exportAudio(options);
    const chunks: Float32Array[] = [];
    try {
      for (;;) {
        const chunk = await exporter.render(500);
        if (!chunk) break;
        chunks.push(chunk.samples);
        if (chunk.endTime > 0) onProgress?.(Math.min(1, chunk.currentTime / chunk.endTime));
      }
    } finally {
      exporter.destroy();
    }
    return encodeWav(chunks, options.sampleRate);
  }
}

/** Interleaved stereo float samples → 16-bit PCM WAV. */
function encodeWav(chunks: Float32Array[], sampleRate: number): Blob {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const buf = new ArrayBuffer(44 + total * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  const channels = 2;
  str(0, "RIFF");
  v.setUint32(4, 36 + total * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * channels * 2, true);
  v.setUint16(32, channels * 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, total * 2, true);
  let o = 44;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++, o += 2) {
      const s = Math.max(-1, Math.min(1, c[i]));
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
  }
  return new Blob([buf], { type: "audio/wav" });
}
