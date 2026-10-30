/**
 * Live band name / studio title (build-time defaults, then API branding settings).
 */

import { BAND_NAME } from "../config";
import type { ActType } from "../types/studio";
import type { LocaleKey } from "../i18n";

let runtimeBandName = BAND_NAME;
let runtimeBrandTitle = BAND_NAME;
let runtimeActType: ActType = "band";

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

export function setRuntimeActType(actType: ActType): void {
  runtimeActType = actType === "solo" ? "solo" : "band";
}

export function getRuntimeActType(): ActType {
  return runtimeActType;
}

export function isSoloAct(): boolean {
  return runtimeActType === "solo";
}

/** Type-safe pick between a band-framed and solo-artist-framed i18n key based on the current act type. */
export function actLabel(bandKey: LocaleKey, soloKey: LocaleKey): LocaleKey {
  return isSoloAct() ? soloKey : bandKey;
}
