import { BAND_SKIN } from "../config";

/** Resolve visual skin from build-time env (generic data-band-skin hook). */
export function resolveBandSkin(): string {
  return BAND_SKIN.trim().toLowerCase();
}

/** Apply band skin on <html> (drives optional skin CSS via data-band-skin). */
export function applyBandSkin(skin: string): void {
  const normalized = String(skin || "").trim().toLowerCase();
  if (!normalized) {
    delete document.documentElement.dataset.bandSkin;
    return;
  }
  document.documentElement.dataset.bandSkin = normalized;
}

/** Build-time bootstrap (runs before first paint when possible). */
export function applyBandSkinBootstrap(): void {
  applyBandSkin(resolveBandSkin());
}
