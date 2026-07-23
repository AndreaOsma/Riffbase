/**
 * Live band name / studio title (build-time defaults, then API branding settings).
 */

import { BAND_NAME } from "../config";

let runtimeBandName = BAND_NAME;
let runtimeBrandTitle = BAND_NAME;

export function setRuntimeBrandingNames(bandName: string, brandTitle: string): void {
  runtimeBandName = (bandName || "").trim() || BAND_NAME;
  runtimeBrandTitle = (brandTitle || "").trim() || runtimeBandName;
}

export function getRuntimeBandName(): string {
  return runtimeBandName;
}

export function getRuntimeBrandTitle(): string {
  return runtimeBrandTitle;
}
