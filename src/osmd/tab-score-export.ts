/**
 * Download helpers for tab exports (generic labels; .gp is interchange format).
 */

export function downloadExchangeTabFile(bytes: Uint8Array, filename: string): void {
  const base = filename.replace(/\.[^.]+$/, "");
  const blob = new Blob([bytes], { type: "application/octet-stream" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = base.endsWith(".gp") ? base : `${base}.gp`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function downloadMusicXmlFile(xml: string, filename: string): void {
  const base = filename.replace(/\.[^.]+$/, "");
  const blob = new Blob([xml], { type: "application/vnd.recordare.musicxml+xml" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = base.match(/\.(xml|musicxml)$/i) ? base : `${base}.musicxml`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** @deprecated Use downloadExchangeTabFile */
export const downloadGp7File = downloadExchangeTabFile;
