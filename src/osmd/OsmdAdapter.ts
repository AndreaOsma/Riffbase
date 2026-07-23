/**
 * Thin typed wrapper over OpenSheetMusicDisplay: load, zoom, cursor, and measure steps.
 * Long scores: compact engraving, fast step estimate from XML, then accurate count in chunks
 * (requestAnimationFrame) so the tab stays responsive.
 */

import { OpenSheetMusicDisplay } from "opensheetmusicdisplay";
import { resolvedAppearanceTheme } from "../app/appearance-mode";
import { countMusicXmlMeasures, estimateCursorStepsFromMusicXml } from "../utils/musicxml-measures";

export type OsmdLoadOptions = {
  /**
   * When set and the piece has more measures, only the first N bars are rendered.
   * Use for embedded previews (e.g. song list); rehearsal view passes undefined for full score.
   */
  scorePreviewMaxMeasures?: number;
};

/**
 * Thin wrapper around OpenSheetMusicDisplay: owns the OSMD instance, zoom,
 * and cursor step bookkeeping, and hides untyped iterator quirks (e.g.
 * reading the current measure via casts).
 *
 * Any logic that touches `osmd.cursor.iterator` belongs here; the rest of
 * the app should call typed methods on this class only.
 */
export class OsmdAdapter {
  private osmd: OpenSheetMusicDisplay | null = null;
  private steps = 1;
  private zoom = 1;
  private cursorStepIndex: number | null = 0;
  private stepCountGeneration = 0;
  private pagedMode = false;
  private pageIndex = 0;
  private pageCount = 1;

  constructor(private readonly container: HTMLElement) {}

  /**
   * Loads MusicXML into the container. Recreates the OSMD instance to avoid
   * leaks across successive loads.
   */
  async load(xml: string, zoom: number, loadOpts?: OsmdLoadOptions): Promise<void> {
    this.stepCountGeneration += 1;
    const gen = this.stepCountGeneration;
    this.zoom = zoom;
    this.container.innerHTML = "";
    const totalMeasures = countMusicXmlMeasures(xml);
    const cap = loadOpts?.scorePreviewMaxMeasures;
    const useSlice = typeof cap === "number" && cap > 8 && totalMeasures > cap;
    const enablePaged = !useSlice;
    this.pagedMode = enablePaged;
    this.pageIndex = 0;
    this.pageCount = 1;

    this.osmd = new OpenSheetMusicDisplay(this.container, {
      autoResize: true,
      backend: "svg",
      drawingParameters: useSlice || enablePaged ? "compacttight" : "compact",
      disableCursor: false,
      followCursor: true,
      pageFormat: enablePaged ? "A4_P" : "Endless",
      darkMode: resolvedAppearanceTheme() === "dark",
      ...(useSlice ? { drawFromMeasureNumber: 1, drawUpToMeasureNumber: cap } : {}),
    });
    await this.osmd.load(xml);
    this.osmd.EngravingRules.StaffLineWidth = 0.2;
    this.osmd.EngravingRules.LedgerLineWidth = 2;
    this.osmd.Zoom = zoom;
    await this.osmd.render();
    this.osmd.cursor.show();
    this.steps = useSlice
      ? Math.min(12_000, Math.max(64, cap! * 28))
      : estimateCursorStepsFromMusicXml(xml);
    this.osmd.cursor.reset();
    this.osmd.cursor.update();
    this.cursorStepIndex = 0;
    this.refreshPageMetrics();
    this.scrollToCurrentPage();
    void this.refineStepCountAsync(gen);
  }

  /**
   * Applies zoom and recomputes how many atomic cursor steps exist.
   */
  async applyZoom(zoom: number): Promise<void> {
    if (!this.osmd) return;
    this.stepCountGeneration += 1;
    const gen = this.stepCountGeneration;
    const prevSteps = this.steps;
    this.zoom = zoom;
    this.osmd.Zoom = zoom;
    await this.osmd.render();
    this.osmd.cursor.show();
    this.steps = Math.max(1, prevSteps);
    this.osmd.cursor.reset();
    this.osmd.cursor.update();
    this.cursorStepIndex = 0;
    this.refreshPageMetrics();
    this.scrollToCurrentPage();
    void this.refineStepCountAsync(gen);
  }

  private getPageElements(): SVGElement[] {
    return Array.from(this.container.querySelectorAll("svg"));
  }

  private refreshPageMetrics(): void {
    if (!this.pagedMode) {
      this.pageCount = 1;
      this.pageIndex = 0;
      return;
    }
    const pages = this.getPageElements();
    this.pageCount = Math.max(1, pages.length);
    this.pageIndex = Math.max(0, Math.min(this.pageCount - 1, this.pageIndex));
  }

  private scrollToCurrentPage(): void {
    if (!this.pagedMode) return;
    const pages = this.getPageElements();
    const page = pages[this.pageIndex];
    if (!page) return;
    page.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  private async refineStepCountAsync(gen: number): Promise<void> {
    const osmd = this.osmd;
    if (!osmd?.cursor?.iterator) return;
    await new Promise<void>((r) => {
      requestAnimationFrame(() => r());
    });
    if (gen !== this.stepCountGeneration || this.osmd !== osmd) return;
    const accurate = await this.countStepsChunked(osmd, gen);
    if (gen !== this.stepCountGeneration || this.osmd !== osmd) return;
    this.steps = Math.max(1, accurate);
  }

  /**
   * Walks the cursor to the end in slices yielded to the main thread (avoids minutes-long freezes).
   */
  private async countStepsChunked(osmd: OpenSheetMusicDisplay, gen: number): Promise<number> {
    if (!osmd.cursor?.iterator) return 1;
    osmd.cursor.reset();
    const ended = (): boolean =>
      Boolean((osmd.cursor!.iterator as { EndReached?: boolean }).EndReached);
    let n = 0;
    const max = 120_000;
    const slice = 900;
    while (n < max) {
      for (let c = 0; c < slice && n < max; c += 1) {
        if (ended()) {
          osmd.cursor.reset();
          return Math.max(n, 1);
        }
        osmd.cursor.next();
        n += 1;
        if (ended()) {
          osmd.cursor.reset();
          return Math.max(n, 1);
        }
      }
      await new Promise<void>((r) => {
        requestAnimationFrame(() => r());
      });
      if (gen !== this.stepCountGeneration || this.osmd !== osmd) {
        try {
          osmd.cursor.reset();
        } catch {
          /* */
        }
        return Math.max(n, 1);
      }
    }
    osmd.cursor.reset();
    return Math.max(n, 1);
  }

  previous(): number | null {
    if (!this.osmd?.cursor) return null;
    try {
      this.osmd.cursor.previous();
      this.osmd.cursor.update();
      if (this.cursorStepIndex !== null) this.cursorStepIndex = Math.max(0, this.cursorStepIndex - 1);
    } catch {
      /* cursor start */
    }
    return this.getCurrentMeasureNumber();
  }

  next(): number | null {
    if (!this.osmd?.cursor) return null;
    try {
      this.osmd.cursor.next();
      this.osmd.cursor.update();
      if (this.cursorStepIndex !== null) this.cursorStepIndex = Math.min(Math.max(0, this.steps - 1), this.cursorStepIndex + 1);
    } catch {
      /* cursor end */
    }
    return this.getCurrentMeasureNumber();
  }

  previousMeasure(): number | null {
    if (!this.osmd?.cursor) return null;
    try {
      this.osmd.cursor.previousMeasure();
      this.osmd.cursor.update();
      this.cursorStepIndex = null;
    } catch {
      /* */
    }
    return this.getCurrentMeasureNumber();
  }

  nextMeasure(): number | null {
    if (!this.osmd?.cursor) return null;
    try {
      this.osmd.cursor.nextMeasure();
      this.osmd.cursor.update();
      this.cursorStepIndex = null;
    } catch {
      /* */
    }
    return this.getCurrentMeasureNumber();
  }

  /**
   * Seeks the cursor using normalized progress in [0..1], usually
   * `currentTime / duration` from the backing audio transport.
   */
  seekByProgress(p: number): number | null {
    if (!this.osmd?.cursor || this.steps < 1) return null;
    const clamped = Math.min(1, Math.max(0, p));
    const maxIndex = Math.max(0, this.steps - 1);
    const targetStep = Math.min(maxIndex, Math.floor(clamped * maxIndex));
    const currentStep = this.cursorStepIndex;
    if (currentStep === targetStep) return this.getCurrentMeasureNumber();

    if (currentStep === null || targetStep < currentStep || targetStep - currentStep > 48) {
      this.osmd.cursor.reset();
      for (let i = 0; i < targetStep; i++) this.osmd.cursor.next();
    } else {
      for (let i = currentStep; i < targetStep; i++) this.osmd.cursor.next();
    }
    this.cursorStepIndex = targetStep;
    this.osmd.cursor.update();
    return this.getCurrentMeasureNumber();
  }

  /**
   * Jumps to a 1-based measure index. `totalFallback` clamps the target when
   * OSMD does not expose a reliable total measure count.
   */
  jumpToMeasure(target: number, totalFallback: number): number {
    if (!this.osmd?.cursor) return 1;
    const total = Math.max(1, totalFallback);
    const safe = Math.max(1, Math.min(total, Math.round(target)));
    this.osmd.cursor.reset();
    for (let i = 1; i < safe; i += 1) {
      try {
        this.osmd.cursor.nextMeasure();
      } catch {
        break;
      }
    }
    this.osmd.cursor.update();
    this.cursorStepIndex = null;
    if (this.pagedMode) this.scrollToCurrentPage();
    return safe;
  }

  previousPage(): number {
    this.refreshPageMetrics();
    this.pageIndex = Math.max(0, this.pageIndex - 1);
    this.scrollToCurrentPage();
    return this.pageIndex + 1;
  }

  nextPage(): number {
    this.refreshPageMetrics();
    this.pageIndex = Math.min(this.pageCount - 1, this.pageIndex + 1);
    this.scrollToCurrentPage();
    return this.pageIndex + 1;
  }

  getPageState(): { enabled: boolean; current: number; total: number } {
    this.refreshPageMetrics();
    return {
      enabled: this.pagedMode,
      current: this.pageIndex + 1,
      total: this.pageCount,
    };
  }

  /**
   * Returns the current 1-based measure number, or null if the iterator
   * does not expose it. Hides untyped `cursor.iterator` field access.
   */
  getCurrentMeasureNumber(): number | null {
    if (!this.osmd?.cursor) return null;
    try {
      const it = this.osmd.cursor.iterator as unknown as {
        currentMeasure?: {
          MeasureNumber?: number;
          measureNumber?: number;
          measureListIndex?: number;
        };
        CurrentMeasure?: {
          MeasureNumber?: number;
          measureNumber?: number;
          measureListIndex?: number;
        };
        EndReached?: boolean;
      };
      const m = it?.CurrentMeasure || it?.currentMeasure;
      const known = Number(m?.MeasureNumber ?? m?.measureNumber ?? -1);
      if (Number.isFinite(known) && known >= 1) return known;
      const idx = Number(m?.measureListIndex ?? -1);
      if (Number.isFinite(idx) && idx >= 0) return idx + 1;
      return null;
    } catch {
      return null;
    }
  }

  loadScore(xml: string): Promise<void> {
    return this.load(xml, this.zoom);
  }

  render(): Promise<void> {
    return this.osmd?.render() ?? Promise.resolve();
  }

  goToMeasure(target: number): number {
    return this.jumpToMeasure(target, this.steps);
  }

  get isReady(): boolean {
    return this.osmd !== null;
  }

  get currentZoom(): number {
    return this.zoom;
  }
}
