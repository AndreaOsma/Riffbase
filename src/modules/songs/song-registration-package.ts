/**
 * Registration package: readiness checklist modal + ZIP download.
 */

import { API_SONGS } from "../../config";
import { t } from "../../i18n";
import type { ShowToast } from "../../types/api";
import { escapeHtml } from "../../utils/sanitize";
import type { SongRow } from "./types";
import { icon } from "../../utils/icons";

export type RegistrationAuthor = {
  name: string;
  role: "music" | "lyrics" | "music_lyrics" | "arrangement";
  percent: number;
};

export function parseRegistrationAuthors(raw: unknown): RegistrationAuthor[] {
  if (!raw) return [];
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    const text = raw.trim();
    if (!text) return [];
    try {
      parsed = JSON.parse(text);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const name = String((item as RegistrationAuthor).name || "").trim();
      if (!name) return null;
      const role = String((item as RegistrationAuthor).role || "music_lyrics") as RegistrationAuthor["role"];
      const percent = Math.max(0, Math.min(100, Number((item as RegistrationAuthor).percent) || 0));
      return { name, role, percent };
    })
    .filter((x): x is RegistrationAuthor => Boolean(x));
}

export function assessRegistrationReadiness(s: SongRow) {
  const hasLyrics = Boolean(String(s.lyrics || "").trim());
  const lyricsFinalized = Number(s.lyrics_finalized || 0) === 1;
  const recordings = s.recordings || [];
  const hasMaster = recordings.some(
    (r) => String(r.recording_type || "take").trim().toLowerCase() === "master",
  );
  const hasScore = Boolean(s.has_score);
  const hasTitle = Boolean(String(s.title || "").trim());
  const hasType = Boolean(String(s.song_type || "").trim());
  const authors = parseRegistrationAuthors(s.registration_authors_json);
  const hasAuthors = authors.length > 0;

  const items: { key: string; ok: boolean; required: boolean }[] = [
    { key: "regCheckTitle", ok: hasTitle, required: true },
    { key: "regCheckType", ok: hasType, required: true },
    { key: "regCheckLyrics", ok: hasLyrics, required: true },
    { key: "regCheckLyricsFinal", ok: lyricsFinalized, required: true },
    { key: "regCheckMusic", ok: hasMaster || hasScore, required: true },
    { key: "regCheckAuthors", ok: hasAuthors, required: false },
  ];

  const ready = items.filter((i) => i.required).every((i) => i.ok);
  return { items, ready, authors };
}

function roleOptionsMarkup(selected: string): string {
  const roles: RegistrationAuthor["role"][] = ["music_lyrics", "music", "lyrics", "arrangement"];
  const label = (key: string) => t(key as Parameters<typeof t>[0]);
  return roles
    .map(
      (r) =>
        `<option value="${r}" ${r === selected ? "selected" : ""}>${escapeHtml(label(`regAuthorRole_${r}`))}</option>`,
    )
    .join("");
}

export function mountRegistrationAuthorsEditor(
  container: HTMLElement,
  authors: RegistrationAuthor[],
  onChange: () => void,
): void {
  const render = () => {
    container.innerHTML =
      authors.length === 0
        ? `<p class="label-muted" style="margin:0 0 0.5rem; font-size:0.78rem;">${t("regAuthorsEmpty")}</p>`
        : authors
            .map(
              (a, idx) => `
        <div class="reg-author-row" data-idx="${idx}" style="display:grid; grid-template-columns:1fr minmax(110px,0.9fr) 64px auto; gap:0.35rem; align-items:center; margin-bottom:0.35rem;">
          <input type="text" class="reg-author-name" value="${escapeHtml(a.name)}" placeholder="${escapeHtml(t("regAuthorNamePh"))}" />
          <select class="reg-author-role">${roleOptionsMarkup(a.role)}</select>
          <input type="number" class="reg-author-percent" min="0" max="100" value="${a.percent}" aria-label="%" />
          <button type="button" class="btn btn-danger btn-compact reg-author-remove" aria-label="${t("regAuthorRemove")}" title="${t("regAuthorRemove")}">${icon("close", { size: 14 })}</button>
        </div>`,
            )
            .join("");

    container.querySelectorAll(".reg-author-name, .reg-author-role, .reg-author-percent").forEach((el) => {
      el.addEventListener("change", () => syncFromDom());
      el.addEventListener("input", () => syncFromDom());
    });
    container.querySelectorAll(".reg-author-remove").forEach((btn) => {
      btn.addEventListener("click", () => {
        const row = (btn as HTMLElement).closest(".reg-author-row");
        const idx = Number((row as HTMLElement | null)?.dataset.idx);
        if (Number.isFinite(idx)) authors.splice(idx, 1);
        render();
        onChange();
      });
    });
  };

  const syncFromDom = () => {
    const rows = container.querySelectorAll(".reg-author-row");
    authors.length = 0;
    rows.forEach((row) => {
      const name = (row.querySelector(".reg-author-name") as HTMLInputElement | null)?.value.trim() || "";
      if (!name) return;
      const role = (row.querySelector(".reg-author-role") as HTMLSelectElement | null)?.value || "music_lyrics";
      const percent = Number((row.querySelector(".reg-author-percent") as HTMLInputElement | null)?.value || 0);
      authors.push({
        name,
        role: role as RegistrationAuthor["role"],
        percent: Math.max(0, Math.min(100, percent)),
      });
    });
    onChange();
  };

  render();
  container.dataset.mountRegistrationAuthors = "1";
  (container as HTMLElement & { __addAuthor?: () => void }).__addAuthor = () => {
    authors.push({ name: "", role: "music_lyrics", percent: 0 });
    render();
  };
}

export function readAuthorsFromEditor(container: HTMLElement): RegistrationAuthor[] {
  const authors: RegistrationAuthor[] = [];
  container.querySelectorAll(".reg-author-row").forEach((row) => {
    const name = (row.querySelector(".reg-author-name") as HTMLInputElement | null)?.value.trim() || "";
    if (!name) return;
    const role = (row.querySelector(".reg-author-role") as HTMLSelectElement | null)?.value || "music_lyrics";
    const percent = Number((row.querySelector(".reg-author-percent") as HTMLInputElement | null)?.value || 0);
    authors.push({
      name,
      role: role as RegistrationAuthor["role"],
      percent: Math.max(0, Math.min(100, percent)),
    });
  });
  return authors;
}

export function openRegistrationPackageModal(
  song: SongRow,
  sid: string,
  showToast: ShowToast,
  onBeforeDownload?: () => Promise<void>,
): void {
  const { items, ready } = assessRegistrationReadiness(song);
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.style.cssText =
    "position:fixed; inset:0; z-index:1200; background:rgba(0,0,0,0.55); display:flex; align-items:center; justify-content:center; padding:1rem;";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-labelledby", "reg-modal-title");

  const checklistHtml = items
    .map((item) => {
      const glyph = icon(item.ok ? "check" : item.required ? "circle" : "dot", { size: 14 });
      const color = item.ok ? "var(--accent)" : item.required ? "#ff9f7a" : "var(--muted)";
      return `<li style="display:flex; gap:0.5rem; align-items:flex-start; color:${color}; font-size:0.85rem;">
        <span style="flex-shrink:0; width:1rem; line-height:0; padding-top:0.15rem;" aria-hidden="true">${glyph}</span>
        <span>${escapeHtml(t(item.key as Parameters<typeof t>[0]))}${item.required ? "" : ` <em style="font-size:0.75rem; color:var(--muted);">(${escapeHtml(t("regCheckOptional"))})</em>`}</span>
      </li>`;
    })
    .join("");

  overlay.innerHTML = `
    <div class="panel" style="max-width:440px; width:100%; padding:1.1rem;">
      <h2 id="reg-modal-title" style="margin:0 0 0.35rem; font-size:1.15rem;">${escapeHtml(t("regModalTitle"))}</h2>
      <p style="margin:0 0 0.85rem; font-size:0.82rem; color:var(--muted);">${escapeHtml(t("regModalHint"))}</p>
      <ul style="margin:0 0 1rem; padding-left:0; list-style:none; display:grid; gap:0.35rem;">${checklistHtml}</ul>
      ${
        ready
          ? `<p style="margin:0 0 0.85rem; font-size:0.82rem; color:var(--accent);">${escapeHtml(t("regModalReady"))}</p>`
          : `<p style="margin:0 0 0.85rem; font-size:0.82rem; color:#ff9f7a;">${escapeHtml(t("regModalIncomplete"))}</p>`
      }
      <div style="display:flex; gap:0.5rem; flex-wrap:wrap; justify-content:flex-end;">
        <button type="button" class="btn btn-ghost" id="reg-modal-cancel">${escapeHtml(t("sessionsCancel"))}</button>
        ${ready ? "" : `<button type="button" class="btn btn-ghost" id="reg-modal-download-anyway">${escapeHtml(t("regModalDownloadAnyway"))}</button>`}
        <button type="button" class="btn btn-primary" id="reg-modal-download">${escapeHtml(t("regModalDownloadZip"))}</button>
      </div>
    </div>`;

  const close = () => overlay.remove();

  const runDownload = async (btn: HTMLButtonElement) => {
    btn.disabled = true;
    const prev = btn.textContent;
    btn.textContent = t("btnExporting");
    try {
      if (onBeforeDownload) await onBeforeDownload();
      const response = await fetch(`${API_SONGS}/${sid}/registration-package.zip`, { credentials: "include" });
      if (!response.ok) throw new Error("registration_package_failed");
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      const contentDisposition = response.headers.get("content-disposition") || "";
      const match = contentDisposition.match(/filename=\"([^\"]+)\"/);
      link.download = match?.[1] || `cancion_${sid}_para-registrar.zip`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(href);
      showToast(t("toastRegistrationPackageOk"), "success", 2200);
      close();
    } catch {
      showToast(t("toastRegistrationPackageFail"), "error", 2400);
    } finally {
      btn.disabled = false;
      btn.textContent = prev || t("regModalDownloadZip");
    }
  };

  overlay.querySelector("#reg-modal-cancel")?.addEventListener("click", close);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  overlay.querySelector("#reg-modal-download")?.addEventListener("click", () => {
    void runDownload(overlay.querySelector("#reg-modal-download") as HTMLButtonElement);
  });
  overlay.querySelector("#reg-modal-download-anyway")?.addEventListener("click", () => {
    void runDownload(overlay.querySelector("#reg-modal-download-anyway") as HTMLButtonElement);
  });

  document.body.appendChild(overlay);
}
