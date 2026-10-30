/**
 * Version history panel for a track's score document: list, preview (read-only
 * alphaTab), restore (as a new revision), download and name versions.
 */

import { getLocale, t } from "../i18n";
import { AlphaTabRenderer } from "../osmd/AlphaTabRenderer";
import {
  getTrackDocVersion,
  labelTrackDocVersion,
  listTrackDocHistory,
  restoreTrackDocVersion,
  type TrackDocVersion,
} from "../services/arrangements";
import { escapeHtml } from "../utils/sanitize";
import { icon } from "../utils/icons";

export interface VersionsPanelDeps {
  trackId: string;
  readOnly: boolean;
  /** Current server revision of the document (for the restore lock). */
  revision: () => number;
  /** Save pending edits before restoring. */
  flush: () => Promise<void>;
  /** Reload the document after a restore; receives the new revision. */
  afterRestore: (revision: number) => Promise<void>;
  filename: () => string;
}

function fmtDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(getLocale() === "en" ? "en-GB" : "es-ES", { dateStyle: "medium", timeStyle: "short" });
}

function fmtSize(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} KB`;
}

export class ScoreDocVersionsPanel {
  private preview: AlphaTabRenderer | null = null;
  private versions: TrackDocVersion[] = [];
  private readonly onClick = (e: Event) => void this.handleClick(e);

  constructor(private readonly host: HTMLElement, private readonly deps: VersionsPanelDeps) {
    host.addEventListener("click", this.onClick);
  }

  get isOpen(): boolean {
    return !this.host.hidden;
  }

  async toggle(): Promise<void> {
    if (this.isOpen) this.close();
    else await this.open();
  }

  async open(): Promise<void> {
    this.host.hidden = false;
    this.host.innerHTML = `<p class="sdv-empty" role="status">${escapeHtml(t("verLoading"))}</p>`;
    try {
      await this.deps.flush();
      this.versions = await listTrackDocHistory(this.deps.trackId);
      this.render();
    } catch {
      this.host.innerHTML = `<p class="sdv-empty" role="alert">${escapeHtml(t("verLoadError"))}</p>`;
    }
  }

  close(): void {
    this.preview?.destroy();
    this.preview = null;
    this.host.hidden = true;
    this.host.innerHTML = "";
  }

  destroy(): void {
    this.close();
    this.host.removeEventListener("click", this.onClick);
  }

  private render(): void {
    const ro = this.deps.readOnly;
    const rows = this.versions
      .map((v, i) => {
        const label = v.label ? `<strong class="sdv-label">${escapeHtml(v.label)}</strong>` : "";
        const current = i === 0 ? `<span class="sdv-current">${escapeHtml(t("verCurrent"))}</span>` : "";
        return `<li class="sdv-item" data-id="${v.id}">
          <div class="sdv-meta">
            ${label}${current}
            <span>${escapeHtml(fmtDate(v.created_at))}</span>
            <span class="sdv-muted">${escapeHtml(v.author || "—")} · v${v.revision} · ${fmtSize(v.size_bytes)}</span>
          </div>
          <div class="sdv-actions">
            <button type="button" class="btn btn-ghost btn-compact" data-ver="preview">${escapeHtml(t("verPreview"))}</button>
            <button type="button" class="btn btn-ghost btn-compact" data-ver="download">${escapeHtml(t("verDownload"))}</button>
            ${ro ? "" : `<button type="button" class="btn btn-ghost btn-compact" data-ver="label">${escapeHtml(t("verName"))}</button>`}
            ${ro || i === 0 ? "" : `<button type="button" class="btn btn-primary btn-compact" data-ver="restore">${escapeHtml(t("verRestore"))}</button>`}
          </div>
        </li>`;
      })
      .join("");
    this.host.innerHTML = `
      <div class="sdv-head">
        <h3>${escapeHtml(t("verTitle"))}</h3>
        <button type="button" class="btn btn-ghost btn-compact" data-ver="close" aria-label="${escapeHtml(t("verClose"))}">${icon("close")}</button>
      </div>
      <p class="sdv-muted">${escapeHtml(t("verHelp"))}</p>
      ${rows ? `<ol class="sdv-list">${rows}</ol>` : `<p class="sdv-empty">${escapeHtml(t("verEmpty"))}</p>`}
      <div class="sdv-preview-wrap" hidden>
        <div class="sdv-preview-head"><span data-el="preview-title"></span></div>
        <div class="sdv-preview"></div>
      </div>`;
  }

  private async handleClick(e: Event): Promise<void> {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-ver]");
    if (!btn || btn.disabled) return;
    if (btn.dataset.ver === "close") {
      this.close();
      return;
    }
    const id = Number(btn.closest<HTMLElement>("[data-id]")?.dataset.id);
    const version = this.versions.find((v) => v.id === id);
    if (!version) return;
    btn.disabled = true;
    try {
      switch (btn.dataset.ver) {
        case "preview": await this.showPreview(version); break;
        case "download": await this.download(version); break;
        case "label": await this.rename(version); break;
        case "restore": await this.restore(version); break;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      window.alert(msg.startsWith("revision_conflict") ? t("verConflict") : t("verActionError"));
    } finally {
      btn.disabled = false;
    }
  }

  private async showPreview(v: TrackDocVersion): Promise<void> {
    const wrap = this.host.querySelector<HTMLElement>(".sdv-preview-wrap");
    const surface = this.host.querySelector<HTMLElement>(".sdv-preview");
    if (!wrap || !surface) return;
    wrap.hidden = false;
    const title = this.host.querySelector<HTMLElement>("[data-el='preview-title']");
    if (title) title.textContent = t("verPreviewOf", { when: fmtDate(v.created_at) });
    this.preview?.destroy();
    this.preview = new AlphaTabRenderer(surface);
    this.preview.setScale(0.75);
    await this.preview.loadGp(await getTrackDocVersion(this.deps.trackId, v.id));
    wrap.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  private async download(v: TrackDocVersion): Promise<void> {
    const bytes = await getTrackDocVersion(this.deps.trackId, v.id);
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${this.deps.filename().replace(/[^\w.-]+/g, "-")}-v${v.revision}.gp`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private async rename(v: TrackDocVersion): Promise<void> {
    const label = window.prompt(t("verNamePrompt"), v.label ?? "");
    if (label === null) return;
    await labelTrackDocVersion(this.deps.trackId, v.id, label.trim() || null);
    v.label = label.trim() || null;
    this.render();
  }

  private async restore(v: TrackDocVersion): Promise<void> {
    if (!window.confirm(t("verRestoreConfirm", { when: fmtDate(v.created_at) }))) return;
    await this.deps.flush();
    const revision = await restoreTrackDocVersion(this.deps.trackId, v.id, this.deps.revision());
    await this.deps.afterRestore(revision);
    await this.open();
  }
}
