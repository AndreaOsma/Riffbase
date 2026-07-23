/**
 * Render a single MusicXML measure into a fixed-width cell (aligned with tab canvas).
 */

import { OpenSheetMusicDisplay } from "opensheetmusicdisplay";
import { resolvedAppearanceTheme } from "../app/appearance-mode";

const MAX_MEASURES_PER_STRIP = 48;

export function scoreMeasureStripCap(): number {
  return MAX_MEASURES_PER_STRIP;
}

export async function renderOsmdMeasureCell(
  container: HTMLElement,
  xml: string,
  measureNumber1: number,
  zoom: number,
): Promise<void> {
  container.innerHTML = "";
  const osmd = new OpenSheetMusicDisplay(container, {
    autoResize: true,
    backend: "svg",
    drawingParameters: "compacttight",
    disableCursor: true,
    followCursor: false,
    pageFormat: "Endless",
    darkMode: resolvedAppearanceTheme() === "dark",
    drawFromMeasureNumber: measureNumber1,
    drawUpToMeasureNumber: measureNumber1,
  });
  await osmd.load(xml);
  osmd.EngravingRules.StaffLineWidth = 0.2;
  osmd.Zoom = Math.max(0.35, Math.min(1.4, zoom * 0.72));
  await osmd.render();
}
