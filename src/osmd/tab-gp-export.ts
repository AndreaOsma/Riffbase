/**
 * Export AlphaTab Score → Guitar Pro 7 (.gp) bytes.
 */

import * as alphaTab from "@coderline/alphatab";

export function exportScoreToGp7(score: alphaTab.Score | null | undefined): Uint8Array | null {
  if (!score) return null;
  try {
    const exporter = new alphaTab.exporter.Gp7Exporter();
    return exporter.export(score);
  } catch (err) {
    console.warn("GP export failed", err);
    return null;
  }
}

export function downloadGp7File(bytes: Uint8Array, filename: string): void {
  const blob = new Blob([bytes], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".gp") ? filename : `${filename}.gp`;
  a.click();
  URL.revokeObjectURL(url);
}
