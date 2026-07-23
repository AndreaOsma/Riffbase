/**
 * AlphaTab wrapper: playback/render of tab exchange binaries and MusicXML.
 * Runs without web workers (no separate worker asset).
 *
 * Usage:
 *   const r = new AlphaTabRenderer(containerEl);
 *   await r.loadGp(uint8Array);   // exchange binary (.gp, .gpx, …)
 *   await r.loadXml(xmlString);   // MusicXML
 */

import * as alphaTab from "@coderline/alphatab";

const SOUNDFONT_URL = "/alphatab/sonivox.sf2";

export interface AlphaTabTrack {
  index: number;
  name: string;
  shortName: string;
}

export class AlphaTabRenderer {
  private api: alphaTab.AlphaTabApi | null = null;
  private _loaded = false;
  private _renderDone = false;
  private _scale = 0.9;
  private _mutedTracks = new Set<number>();
  private _soloedTracks = new Set<number>();
  private _beatHint: alphaTab.MidiTickLookupFindBeatResult | null = null;
  private _positionHandler: ((e: alphaTab.PositionChangedEventArgs) => void) | null = null;
  private _stateHandler: ((e: alphaTab.PlayerStateChangedEventArgs) => void) | null = null;

  onScoreLoaded?: (tracks: AlphaTabTrack[]) => void;
  /** Fired during playback with 0-based measure and beat indices. */
  onPlaybackBeat?: (measureIndex: number, beatIndex: number) => void;
  onPlaybackStopped?: () => void;

  constructor(private readonly container: HTMLElement) {}

  private wirePlayerEvents(): void {
    if (!this.api) return;
    if (this._positionHandler) this.api.positionChanged.off(this._positionHandler);
    if (this._stateHandler) this.api.stateChanged.off(this._stateHandler);

    this._positionHandler = (e) => {
      const cache = this.api?.tickCache;
      if (!cache) return;
      const result = cache.findBeat(new Set([0]), e.currentTick, this._beatHint);
      if (!result) return;
      this._beatHint = result;
      const masterBar = result.masterBar?.masterBar as { index?: number } | undefined;
      const beat = result.beat as { index?: number } | undefined;
      this.onPlaybackBeat?.(masterBar?.index ?? 0, beat?.index ?? 0);
    };
    this.api.positionChanged.on(this._positionHandler);

    this._stateHandler = (e) => {
      if (e.stopped) {
        this._beatHint = null;
        this.onPlaybackStopped?.();
      }
    };
    this.api.stateChanged.on(this._stateHandler);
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
    this.container.innerHTML = "";

    this.api = new alphaTab.AlphaTabApi(this.container, {
      core: {
        useWorkers: false,
        logLevel: alphaTab.LogLevel.Error,
      },
      player: {
        enablePlayer: true,
        enableUserInteraction: true,
        enableCursor: true,
        soundFont: SOUNDFONT_URL,
      },
      display: {
        scale: this._scale,
        layoutMode: alphaTab.LayoutMode.Page,
        staveProfile: alphaTab.StaveProfile.ScoreTab,
      },
    } as alphaTab.Settings);

    this.api.scoreLoaded.on(() => {
      this._loaded = true;
      this.onScoreLoaded?.(this.getTracks());
    });
    this.api.renderFinished.on(() => {
      this._renderDone = true;
    });
    this.wirePlayerEvents();
  }

  async loadGp(bytes: Uint8Array): Promise<void> {
    this.init();
    return new Promise((resolve) => {
      const handler = () => {
        this.api?.renderFinished.off(handler);
        resolve();
      };
      this.api!.renderFinished.on(handler);
      this.api!.load(bytes, [0]);
    });
  }

  async loadXml(xml: string): Promise<void> {
    this.init();
    return new Promise((resolve) => {
      const handler = () => {
        this.api?.renderFinished.off(handler);
        resolve();
      };
      this.api!.renderFinished.on(handler);
      this.api!.load(xml);
    });
  }

  getTracks(): AlphaTabTrack[] {
    if (!this.api?.score) return [];
    return (this.api.score.tracks as unknown as Array<{ index: number; name: string; shortName: string }>).map((tr) => ({
      index: tr.index,
      name: String(tr.name || ""),
      shortName: String(tr.shortName || ""),
    }));
  }

  renderTracks(indices: number[]): void {
    if (!this.api?.score) return;
    const all = this.api.score.tracks as unknown as Array<{ index: number }>;
    const tracks = all.filter((tr) => indices.includes(tr.index));
    if (tracks.length > 0) this.api.renderTracks(tracks as any[]);
  }

  muteTrack(index: number, muted: boolean): void {
    if (!this.api?.score) return;
    const track = (this.api.score.tracks as unknown as Array<{ index: number }>).find((tr) => tr.index === index);
    if (!track) return;
    if (muted) this._mutedTracks.add(index);
    else this._mutedTracks.delete(index);
    this.api.changeTrackMute([track as any], muted);
  }

  soloTrack(index: number, soloed: boolean): void {
    if (!this.api?.score) return;
    const track = (this.api.score.tracks as unknown as Array<{ index: number }>).find((tr) => tr.index === index);
    if (!track) return;
    if (soloed) this._soloedTracks.add(index);
    else this._soloedTracks.delete(index);
    this.api.changeTrackSolo([track as any], soloed);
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

  getMeasureCount(): number {
    if (!this.api?.score) return 0;
    return (this.api.score.masterBars as unknown as unknown[]).length;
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
    // PlaybackRange is a plain value type — structural assignment works at runtime
    (this.api as any).playbackRange = { startTick: startBar.start, endTick: endBar.end };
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

  play(): void {
    this.api?.playPause();
  }

  stop(): void {
    this._beatHint = null;
    this.api?.stop();
  }

  destroy(): void {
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

  get isLoaded(): boolean { return this._loaded; }
  get isReady(): boolean { return this._renderDone; }

  getScore(): alphaTab.Score | null {
    return (this.api?.score as alphaTab.Score | undefined) ?? null;
  }

  exportGp7(): Uint8Array | null {
    const score = this.getScore();
    if (!score) return null;
    try {
      const exporter = new alphaTab.exporter.Gp7Exporter();
      return exporter.export(score);
    } catch (err) {
      console.warn("GP7 export failed", err);
      return null;
    }
  }
}
