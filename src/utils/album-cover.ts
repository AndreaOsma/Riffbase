import { escapeHtml } from "./sanitize";
import { icon } from "./icons";

const THUMB_BOX =
  "width:100%; aspect-ratio:1; border-radius:8px; background:rgba(255,255,255,0.05); overflow:hidden;";

/** Album cover tile: disc placeholder when missing; list thumbs opt out of global lightbox. */
export function renderAlbumCoverThumb(
  coverUrl: string | null | undefined,
  mode: "list" | "detail" = "list",
): string {
  const url = String(coverUrl || "").trim();
  if (!url) {
    const detailSize =
      mode === "detail" ? "font-size:clamp(4rem,42%,9rem);" : "font-size:clamp(2.75rem,38%,5.5rem);";
    return `<div style="${THUMB_BOX} display:flex; align-items:center; justify-content:center; ${detailSize} line-height:1; color:var(--muted);" aria-hidden="true">${icon("album", { size: mode === "detail" ? 96 : 56 })}</div>`;
  }
  if (mode === "list") {
    return `<img src="${escapeHtml(url)}" alt="" data-no-image-lightbox="1" style="${THUMB_BOX} object-fit:cover; display:block;" />`;
  }
  return `<img src="${escapeHtml(url)}" alt="" class="zoomable" style="${THUMB_BOX} object-fit:cover; display:block; cursor:zoom-in;" />`;
}
