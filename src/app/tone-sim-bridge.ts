/**
 * Links song tone assets to tab simulation (IR convolution + preset override).
 */

import { t } from "../i18n";
import { RS } from "./rehearsal-state";
import type { TabInstrument } from "../musicxml/tabs";
import type { ToneAssetRow } from "../types/tone-assets";
import {
  loadToneIrBuffer,
  simPresetForToneAsset,
} from "../modules/songs/tone-bridge";
import type { InstrumentSimSettings, SimPreset } from "../utils/instrument-sim";

function assetMatchesInstrument(asset: ToneAssetRow, instrument: TabInstrument): boolean {
  if (asset.instrument === instrument) return true;
  if (asset.instrument === "other") return true;
  if (instrument === "harmonica" && asset.instrument === "guitar") return true;
  if (instrument === "vocal" && (asset.instrument === "keyboard" || asset.instrument === "other")) {
    return true;
  }
  return false;
}

export function refreshToneSimSelect(instrument?: TabInstrument): void {
  const select = document.getElementById("tab-sim-tone-asset") as HTMLSelectElement | null;
  if (!select) return;
  const inst = instrument ?? "guitar";
  const assets = RS.songToneAssets.filter((a) => assetMatchesInstrument(a, inst));
  const options = [
    `<option value="">${t("toneSimBuiltinOnly")}</option>`,
    ...assets.map(
      (a) =>
        `<option value="${a.id}">${a.label} (${a.instrument}${a.asset_kind === "ir" ? " · IR" : ""})</option>`,
    ),
  ];
  select.innerHTML = options.join("");
  if (RS.selectedToneAssetId && assets.some((a) => String(a.id) === RS.selectedToneAssetId)) {
    select.value = RS.selectedToneAssetId;
  } else {
    select.value = "";
    RS.selectedToneAssetId = "";
  }
}

export async function enrichTabSimSettings(
  settings: InstrumentSimSettings,
  instrument: TabInstrument,
): Promise<InstrumentSimSettings> {
  const select = document.getElementById("tab-sim-tone-asset") as HTMLSelectElement | null;
  RS.selectedToneAssetId = select?.value || "";
  if (!RS.selectedToneAssetId) {
    return { ...settings, irBuffer: null };
  }
  const asset = RS.songToneAssets.find((a) => String(a.id) === RS.selectedToneAssetId);
  if (!asset || !assetMatchesInstrument(asset, instrument)) {
    return { ...settings, irBuffer: null };
  }
  const preset: SimPreset = simPresetForToneAsset(asset) ?? settings.preset;
  if (!RS.audioContext) RS.audioContext = new AudioContext();
  const ir =
    asset.asset_kind === "ir" || asset.asset_kind === "sample"
      ? await loadToneIrBuffer(asset, RS.audioContext)
      : null;
  const wet = Math.max(0.12, Math.min(0.72, 0.38 * (asset.gain ?? 1)));
  return { ...settings, preset, irBuffer: ir, irWet: ir ? wet : undefined };
}
