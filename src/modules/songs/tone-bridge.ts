/**
 * Song profile — tone bridge panel (IR upload, preview, export pack).
 */

import { t } from "../../i18n";
import { escapeHtml } from "../../utils/sanitize";
import type { ShowToast } from "../../types/api";
import type { ToneAssetRow } from "../../types/tone-assets";
import { TONE_INSTRUMENT_OPTIONS, TONE_KIND_OPTIONS } from "../../types/tone-assets";
import {
  deleteToneAsset,
  downloadToneAssetFile,
  tonePackDownloadUrl,
  uploadToneAsset,
} from "../../utils/tone-assets-api";
import { decodeDataUrlToAudioBuffer, previewToneAsset } from "../../utils/tone-preview";
import type { SimPreset } from "../../utils/instrument-sim";

const IR_CACHE = new Map<number, AudioBuffer | null>();

function instrumentLabel(id: string): string {
  const hit = TONE_INSTRUMENT_OPTIONS.find((o) => o.id === id);
  return hit ? t(hit.labelKey) : id;
}

function kindLabel(id: string): string {
  const hit = TONE_KIND_OPTIONS.find((o) => o.id === id);
  return hit ? t(hit.labelKey) : id;
}

function defaultPreviewFrequency(instrument: string): number {
  if (instrument === "bass") return 82.41;
  if (instrument === "drums") return 200;
  if (instrument === "keyboard") return 261.63;
  return 220;
}

export function mountToneBridgePanel(
  songId: number,
  host: HTMLElement,
  initialAssets: ToneAssetRow[],
  showToastFn: ShowToast,
  onAssetsChange?: (assets: ToneAssetRow[]) => void,
): () => void {
  let assets = [...initialAssets];
  let previewAc: AudioContext | null = null;
  let previewStop: (() => void) | null = null;

  const getAc = (): AudioContext => {
    if (!previewAc) previewAc = new AudioContext();
    return previewAc;
  };

  const emit = (): void => {
    onAssetsChange?.(assets);
    render();
  };

  const render = (): void => {
    const instrumentOpts = TONE_INSTRUMENT_OPTIONS.map(
      (o) => `<option value="${o.id}">${escapeHtml(t(o.labelKey))}</option>`,
    ).join("");
    const kindOpts = TONE_KIND_OPTIONS.map(
      (o) => `<option value="${o.id}">${escapeHtml(t(o.labelKey))}</option>`,
    ).join("");
    const simOpts = ["clean", "crunch", "muted", "finger", "pick", "tight", "room"]
      .map((p) => `<option value="${p}">${p}</option>`)
      .join("");

    const listHtml = assets.length
      ? assets
          .map((a) => {
            const chain = a.chain || {};
            const meta = [
              instrumentLabel(a.instrument),
              kindLabel(a.asset_kind),
              a.source_device ? escapeHtml(a.source_device) : "",
            ]
              .filter(Boolean)
              .join(" · ");
            const chainHint =
              chain.plugins || chain.pedalboard
                ? `<span class="tone-bridge-item__chain">${escapeHtml(
                    String(chain.plugins || chain.pedalboard || ""),
                  )}</span>`
                : "";
            return `
          <article class="tone-bridge-item" data-tone-id="${a.id}">
            <div class="tone-bridge-item__head">
              <strong class="tone-bridge-item__label">${escapeHtml(a.label)}</strong>
              <span class="tone-bridge-item__meta">${meta}</span>
            </div>
            ${a.notes ? `<p class="tone-bridge-item__notes">${escapeHtml(a.notes)}</p>` : ""}
            ${chainHint}
            <div class="tone-bridge-item__actions">
              <button type="button" class="btn btn-ghost btn-compact tone-bridge-preview" data-id="${a.id}">${t("toneBridgePreview")}</button>
              <button type="button" class="btn btn-ghost btn-compact tone-bridge-download" data-id="${a.id}">${t("toneBridgeDownload")}</button>
              <button type="button" class="btn btn-ghost btn-compact tone-bridge-delete" data-id="${a.id}">${t("genericDelete")}</button>
            </div>
          </article>`;
          })
          .join("")
      : `<p class="tone-bridge-empty">${t("toneBridgeEmpty")}</p>`;

    host.innerHTML = `
      <div class="tone-bridge stack">
        <p class="label-muted tone-bridge-intro">${t("toneBridgeIntro")}</p>
        <div class="tone-bridge-upload panel">
          <div class="tone-bridge-upload-grid">
            <label class="stack song-field">
              <span class="label-muted">${t("toneBridgeLabelName")}</span>
              <input type="text" id="tone-upload-label" class="song-input" maxlength="120" placeholder="${escapeHtml(t("toneBridgeLabelPlaceholder"))}" />
            </label>
            <label class="stack song-field">
              <span class="label-muted">${t("toneBridgeInstrument")}</span>
              <select id="tone-upload-instrument" class="song-select">${instrumentOpts}</select>
            </label>
            <label class="stack song-field">
              <span class="label-muted">${t("toneBridgeKind")}</span>
              <select id="tone-upload-kind" class="song-select">${kindOpts}</select>
            </label>
            <label class="stack song-field">
              <span class="label-muted">${t("toneBridgeSimPreset")}</span>
              <select id="tone-upload-sim" class="song-select"><option value="">—</option>${simOpts}</select>
            </label>
            <label class="stack song-field">
              <span class="label-muted">${t("toneBridgeSourceDevice")}</span>
              <input type="text" id="tone-upload-source" class="song-input" placeholder="Line 6 Pod Go, Logic…" maxlength="120" />
            </label>
            <label class="stack song-field tone-bridge-upload-file">
              <span class="label-muted">${t("toneBridgeFile")}</span>
              <input type="file" id="tone-upload-file" accept="audio/wav,audio/*,.irs,.json,.txt" />
            </label>
          </div>
          <label class="stack song-field">
            <span class="label-muted">${t("toneBridgeChainNotes")}</span>
            <textarea id="tone-upload-chain" class="song-textarea" rows="2" placeholder="${escapeHtml(t("toneBridgeChainPlaceholder"))}"></textarea>
          </label>
          <label class="stack song-field">
            <span class="label-muted">${t("toneBridgeNotes")}</span>
            <textarea id="tone-upload-notes" class="song-textarea" rows="2"></textarea>
          </label>
          <div class="tone-bridge-upload-actions">
            <button type="button" class="btn btn-primary" id="btn-tone-upload">${t("toneBridgeUpload")}</button>
            <span id="tone-upload-status" class="save-status-inline" aria-live="polite"></span>
          </div>
        </div>
        <div class="tone-bridge-list">${listHtml}</div>
        <div class="tone-bridge-footer">
          <a class="btn btn-ghost" id="btn-tone-pack-export" href="${tonePackDownloadUrl(songId)}" download>${t("toneBridgeExportPack")}</a>
        </div>
      </div>`;

    host.querySelector("#btn-tone-upload")?.addEventListener("click", () => void handleUpload());
    host.querySelectorAll(".tone-bridge-preview").forEach((btn) => {
      btn.addEventListener("click", () => void handlePreview(Number((btn as HTMLElement).dataset.id)));
    });
    host.querySelectorAll(".tone-bridge-download").forEach((btn) => {
      btn.addEventListener("click", () => {
        const asset = assets.find((a) => a.id === Number((btn as HTMLElement).dataset.id));
        if (asset) downloadToneAssetFile(asset);
      });
    });
    host.querySelectorAll(".tone-bridge-delete").forEach((btn) => {
      btn.addEventListener("click", () => void handleDelete(Number((btn as HTMLElement).dataset.id)));
    });
    const packBtn = host.querySelector("#btn-tone-pack-export") as HTMLAnchorElement | null;
    if (packBtn && !assets.length) {
      packBtn.classList.add("is-disabled");
      packBtn.setAttribute("aria-disabled", "true");
      packBtn.addEventListener("click", (e) => e.preventDefault());
    }
  };

  const handleUpload = async (): Promise<void> => {
    const fileInput = host.querySelector("#tone-upload-file") as HTMLInputElement | null;
    const file = fileInput?.files?.[0];
    if (!file) {
      showToastFn(t("toneBridgePickFile"), "info", 1600);
      return;
    }
    const status = host.querySelector("#tone-upload-status");
    if (status) status.textContent = t("btnUploading");
    const fd = new FormData();
    fd.append("file", file, file.name);
    const label = (host.querySelector("#tone-upload-label") as HTMLInputElement | null)?.value.trim();
    if (label) fd.append("label", label);
    fd.append("instrument", (host.querySelector("#tone-upload-instrument") as HTMLSelectElement).value);
    fd.append("asset_kind", (host.querySelector("#tone-upload-kind") as HTMLSelectElement).value);
    const sim = (host.querySelector("#tone-upload-sim") as HTMLSelectElement).value;
    if (sim) fd.append("sim_preset", sim);
    const source = (host.querySelector("#tone-upload-source") as HTMLInputElement | null)?.value.trim();
    if (source) fd.append("source_device", source);
    const notes = (host.querySelector("#tone-upload-notes") as HTMLTextAreaElement | null)?.value.trim();
    if (notes) fd.append("notes", notes);
    const chainRaw = (host.querySelector("#tone-upload-chain") as HTMLTextAreaElement | null)?.value.trim();
    if (chainRaw) {
      const chain = chainRaw.startsWith("{")
        ? chainRaw
        : JSON.stringify({ pedalboard: chainRaw });
      fd.append("chain_json", chain);
    }
    try {
      const row = await uploadToneAsset(songId, fd);
      assets = [row, ...assets.filter((a) => a.id !== row.id)];
      IR_CACHE.delete(row.id);
      if (fileInput) fileInput.value = "";
      showToastFn(t("toneBridgeUploaded", { label: row.label }), "success", 2000);
      emit();
    } catch {
      showToastFn(t("toneBridgeUploadFail"), "error", 2200);
    } finally {
      if (status) status.textContent = "";
    }
  };

  const handlePreview = async (id: number): Promise<void> => {
    const asset = assets.find((a) => a.id === id);
    if (!asset) return;
    previewStop?.();
    const ac = getAc();
    let ir: AudioBuffer | null = null;
    if (asset.asset_kind === "ir" || asset.asset_kind === "sample") {
      if (!IR_CACHE.has(id)) {
        IR_CACHE.set(id, await decodeDataUrlToAudioBuffer(asset.url, ac));
      }
      ir = IR_CACHE.get(id) ?? null;
    }
    const handle = previewToneAsset({
      audioContext: ac,
      irBuffer: ir,
      frequency: defaultPreviewFrequency(asset.instrument),
      gain: asset.gain ?? 1,
    });
    previewStop = handle.stop;
  };

  const handleDelete = async (id: number): Promise<void> => {
    try {
      await deleteToneAsset(songId, id);
      assets = assets.filter((a) => a.id !== id);
      IR_CACHE.delete(id);
      showToastFn(t("toneBridgeDeleted"), "success", 1400);
      emit();
    } catch {
      showToastFn(t("toneBridgeDeleteFail"), "error", 1800);
    }
  };

  render();

  return () => {
    previewStop?.();
    void previewAc?.close();
    previewAc = null;
    host.replaceChildren();
  };
}

/** Resolve IR buffer for tab simulation (cached per asset id). */
export async function loadToneIrBuffer(
  asset: ToneAssetRow | null | undefined,
  audioContext: AudioContext,
): Promise<AudioBuffer | null> {
  if (!asset || (asset.asset_kind !== "ir" && asset.asset_kind !== "sample")) return null;
  if (!IR_CACHE.has(asset.id)) {
    IR_CACHE.set(asset.id, await decodeDataUrlToAudioBuffer(asset.url, audioContext));
  }
  return IR_CACHE.get(asset.id) ?? null;
}

export function simPresetForToneAsset(asset: ToneAssetRow | null | undefined): SimPreset | undefined {
  const p = asset?.sim_preset;
  if (!p) return undefined;
  const allowed = ["clean", "crunch", "muted", "finger", "pick", "tight", "room"] as const;
  return (allowed as readonly string[]).includes(p) ? (p as SimPreset) : undefined;
}

export function setSongToneAssetsCache(assets: ToneAssetRow[]): void {
  IR_CACHE.clear();
  void assets;
}
