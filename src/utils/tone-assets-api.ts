import { API_SONGS } from "../config";
import { fetchJson, fetchOk } from "./http";
import type { ToneAssetRow } from "../types/tone-assets";

export async function listToneAssets(songId: number): Promise<ToneAssetRow[]> {
  return fetchJson<ToneAssetRow[]>(`${API_SONGS}/${songId}/tone-assets`, {
    credentials: "include",
  });
}

export async function uploadToneAsset(
  songId: number,
  form: FormData,
): Promise<ToneAssetRow> {
  return fetchJson<ToneAssetRow>(`${API_SONGS}/${songId}/tone-assets`, {
    method: "POST",
    body: form,
    credentials: "include",
  });
}

export async function deleteToneAsset(songId: number, assetId: number): Promise<void> {
  await fetchOk(`${API_SONGS}/${songId}/tone-assets/${assetId}`, {
    method: "DELETE",
    credentials: "include",
  });
}

export function tonePackDownloadUrl(songId: number): string {
  return `${API_SONGS}/${songId}/tone-pack.zip`;
}

export function downloadToneAssetFile(asset: ToneAssetRow): void {
  const name = asset.file_name || `${asset.label || "tone"}.wav`;
  const a = document.createElement("a");
  a.href = asset.url;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}
