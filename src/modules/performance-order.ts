import { fetchJson } from "../utils/http";
import { t } from "../i18n";
import type { SongRow } from "./songs/types";
import type { LyricsSection } from "../types/api";
import { icon } from "../utils/icons";

const API_SONGS = "/api/songs";
const STORAGE_KEY = "riffbase:setlists";

interface SetlistEntry {
  songId: string;
  songTitle: string;
  keyCenter?: string;
  sectionOverrides?: Array<{ index: number; label: string; include: boolean; repeats: number }>;
}

interface Setlist {
  id: string;
  name: string;
  entries: SetlistEntry[];
  createdAt: string;
}

function loadSetlists(): Setlist[] {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
  } catch {
    return [];
  }
}

function saveSetlists(lists: Setlist[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(lists));
  } catch { /* ignore */ }
}

function parseSections(raw?: string): LyricsSection[] {
  if (!raw) return [];
  try {
    const p = JSON.parse(raw);
    return Array.isArray(p) ? p : [];
  } catch {
    return [];
  }
}

function esc(s: string): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export async function mountPerformanceOrderPage(cont: HTMLElement): Promise<void> {
  cont.innerHTML = `<div style="max-width:860px; margin:0 auto; padding:1rem 0;">
    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:1.2rem;">
      <h2 style="margin:0;">${t("perfOrderTitle")}</h2>
      <a href="/?view=songs" class="btn btn-ghost btn-compact">← ${t("menuSongs")}</a>
    </div>
    <div id="perf-loading" style="color:var(--muted); padding:1rem 0;">Cargando canciones…</div>
    <div id="perf-main" style="display:none;">
      <div style="display:flex; gap:0.7rem; flex-wrap:wrap; align-items:center; margin-bottom:1rem;">
        <input id="perf-setlist-name" type="text" class="input-compact" placeholder="${t("perfOrderTitle")}…" style="flex:1; min-width:160px; font-size:0.88rem;" />
        <button id="btn-perf-save" class="btn btn-primary btn-compact">${t("perfOrderSave")}</button>
        <select id="perf-setlist-select" class="input-compact" style="font-size:0.82rem;"></select>
        <button id="btn-perf-load" class="btn btn-ghost btn-compact">Cargar</button>
        <button id="btn-perf-delete" class="btn btn-ghost btn-compact" style="color:var(--error,#f44336);" aria-label="${t("genericDelete")}">${icon("trash", { size: 16 })}</button>
      </div>
      <div style="display:flex; gap:1rem; align-items:flex-start;">
        <div id="perf-song-picker" style="flex:0 0 220px; background:rgba(0,0,0,0.15); border-radius:8px; padding:0.6rem; max-height:60vh; overflow-y:auto;">
          <div style="font-size:0.62rem; text-transform:uppercase; letter-spacing:0.5px; color:var(--muted); margin-bottom:0.5rem;">${t("perfOrderAdd")}</div>
          <div id="perf-song-list"></div>
        </div>
        <div id="perf-setlist-area" style="flex:1; min-height:200px;">
          <div style="font-size:0.62rem; text-transform:uppercase; letter-spacing:0.5px; color:var(--muted); margin-bottom:0.5rem;">${t("perfOrderTitle")}</div>
          <div id="perf-entries-list"></div>
          <p id="perf-empty-hint" style="color:var(--muted); font-size:0.82rem; padding:1rem 0;">${t("perfOrderEmpty")}</p>
        </div>
      </div>
    </div>
  </div>`;

  let songs: SongRow[] = [];
  try {
    songs = await fetchJson<SongRow[]>(API_SONGS, { credentials: "include" });
  } catch { /* no songs */ }

  const loadingEl = cont.querySelector<HTMLElement>("#perf-loading");
  const mainEl = cont.querySelector<HTMLElement>("#perf-main");
  if (loadingEl) loadingEl.style.display = "none";
  if (mainEl) mainEl.style.display = "";

  // Current working setlist
  let currentEntries: SetlistEntry[] = [];

  const renderEntries = () => {
    const list = cont.querySelector<HTMLElement>("#perf-entries-list");
    const hint = cont.querySelector<HTMLElement>("#perf-empty-hint");
    if (!list) return;
    if (hint) hint.style.display = currentEntries.length ? "none" : "";

    list.innerHTML = currentEntries.map((entry, i) => {
      const song = songs.find(s => String(s.id) === entry.songId);
      const sections = parseSections(song?.lyrics);
      const sectionsHtml = sections.length ? sections.map((sec, si) => {
        const override = entry.sectionOverrides?.find(o => o.index === si);
        const included = override ? override.include : true;
        const repeats = override?.repeats ?? Number(sec?.repeats ?? sec?.repeat ?? sec?.times ?? 1);
        return `<div style="display:flex; align-items:center; gap:0.4rem; font-size:0.72rem; margin:0.2rem 0;">
          <label style="display:flex; align-items:center; gap:0.3rem; cursor:pointer;">
            <input type="checkbox" class="perf-sec-include" data-entry="${i}" data-sec="${si}" ${included ? "checked" : ""} style="cursor:pointer;" />
            <span style="color:${included ? "var(--text)" : "var(--muted)"};">${esc(String(sec?.type || `Sec ${si + 1}`).toUpperCase())}</span>
          </label>
          <span style="color:var(--muted);">×</span>
          <input type="number" class="input-compact perf-sec-repeats" data-entry="${i}" data-sec="${si}" value="${repeats}" min="1" max="10" style="width:36px; font-size:0.72rem;" />
        </div>`;
      }).join("") : "";

      return `<div class="panel perf-entry" style="margin-bottom:0.5rem; padding:0.6rem 0.8rem;" data-entry="${i}">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:0.5rem;">
          <div style="display:flex; align-items:center; gap:0.5rem; flex:1;">
            <span style="font-size:0.62rem; font-weight:700; color:var(--muted); min-width:18px;">${i + 1}</span>
            <div>
              <div style="font-weight:600; font-size:0.9rem;">${esc(entry.songTitle)}</div>
              ${entry.keyCenter ? `<div style="font-size:0.7rem; color:var(--accent);">${esc(entry.keyCenter)}</div>` : ""}
            </div>
          </div>
          <div style="display:flex; gap:0.3rem;">
            <button class="btn btn-ghost btn-compact perf-move-up" data-entry="${i}" style="font-size:0.7rem;" ${i === 0 ? "disabled" : ""}>↑</button>
            <button class="btn btn-ghost btn-compact perf-move-down" data-entry="${i}" style="font-size:0.7rem;" ${i === currentEntries.length - 1 ? "disabled" : ""}>↓</button>
            <button class="btn btn-ghost btn-compact perf-remove" data-entry="${i}" style="font-size:0.7rem; color:var(--error,#f44336);" aria-label="${t("genericDelete")}">${icon("close", { size: 14 })}</button>
          </div>
        </div>
        ${sectionsHtml ? `<details style="margin-top:0.4rem;"><summary style="font-size:0.68rem; cursor:pointer; color:var(--muted);">Secciones</summary><div style="padding:0.3rem 0;">${sectionsHtml}</div></details>` : ""}
      </div>`;
    }).join("");

    // Wire entry controls
    list.querySelectorAll<HTMLButtonElement>(".perf-move-up").forEach(btn => {
      btn.addEventListener("click", () => {
        const i = Number(btn.dataset.entry);
        if (i > 0) { [currentEntries[i - 1], currentEntries[i]] = [currentEntries[i], currentEntries[i - 1]]; renderEntries(); }
      });
    });
    list.querySelectorAll<HTMLButtonElement>(".perf-move-down").forEach(btn => {
      btn.addEventListener("click", () => {
        const i = Number(btn.dataset.entry);
        if (i < currentEntries.length - 1) { [currentEntries[i], currentEntries[i + 1]] = [currentEntries[i + 1], currentEntries[i]]; renderEntries(); }
      });
    });
    list.querySelectorAll<HTMLButtonElement>(".perf-remove").forEach(btn => {
      btn.addEventListener("click", () => {
        currentEntries.splice(Number(btn.dataset.entry), 1);
        renderEntries();
      });
    });
    list.querySelectorAll<HTMLInputElement>(".perf-sec-include").forEach(cb => {
      cb.addEventListener("change", () => {
        const ei = Number(cb.dataset.entry), si = Number(cb.dataset.sec);
        let overrides = currentEntries[ei].sectionOverrides ?? [];
        const existing = overrides.find(o => o.index === si);
        const song = songs.find(s => String(s.id) === currentEntries[ei].songId);
        const sec = parseSections(song?.lyrics)[si];
        const repeats = existing?.repeats ?? Number(sec?.repeats ?? sec?.repeat ?? sec?.times ?? 1);
        if (existing) { existing.include = cb.checked; }
        else { overrides = [...overrides, { index: si, label: String(sec?.type || ""), include: cb.checked, repeats }]; }
        currentEntries[ei].sectionOverrides = overrides;
        renderEntries();
      });
    });
    list.querySelectorAll<HTMLInputElement>(".perf-sec-repeats").forEach(inp => {
      inp.addEventListener("change", () => {
        const ei = Number(inp.dataset.entry), si = Number(inp.dataset.sec);
        let overrides = currentEntries[ei].sectionOverrides ?? [];
        const existing = overrides.find(o => o.index === si);
        const song = songs.find(s => String(s.id) === currentEntries[ei].songId);
        const sec = parseSections(song?.lyrics)[si];
        if (existing) { existing.repeats = Math.max(1, Number(inp.value) || 1); }
        else { overrides = [...overrides, { index: si, label: String(sec?.type || ""), include: true, repeats: Math.max(1, Number(inp.value) || 1) }]; }
        currentEntries[ei].sectionOverrides = overrides;
      });
    });
  };

  // Song picker
  const songListEl = cont.querySelector<HTMLElement>("#perf-song-list");
  if (songListEl) {
    songListEl.innerHTML = songs.map(s => `
      <div class="btn btn-ghost btn-compact perf-add-song" data-id="${esc(String(s.id))}" style="display:block; text-align:left; width:100%; margin-bottom:0.2rem; font-size:0.78rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${esc(s.title)}">
        + ${esc(s.title)}
      </div>`).join("");
    songListEl.querySelectorAll<HTMLElement>(".perf-add-song").forEach(el => {
      el.addEventListener("click", () => {
        const id = el.dataset.id ?? "";
        const song = songs.find(s => String(s.id) === id);
        if (!song) return;
        currentEntries.push({ songId: id, songTitle: song.title, keyCenter: song.key_center });
        renderEntries();
      });
    });
  }

  // Save setlist
  cont.querySelector("#btn-perf-save")?.addEventListener("click", () => {
    const nameEl = cont.querySelector<HTMLInputElement>("#perf-setlist-name");
    const name = nameEl?.value.trim() || `Setlist ${new Date().toLocaleDateString()}`;
    const lists = loadSetlists();
    const existing = lists.find(l => l.name === name);
    if (existing) {
      existing.entries = [...currentEntries];
    } else {
      lists.push({ id: crypto.randomUUID(), name, entries: [...currentEntries], createdAt: new Date().toISOString() });
    }
    saveSetlists(lists);
    refreshSetlistSelect();
    showToastBrief("Setlist guardado");
  });

  // Load setlist
  cont.querySelector("#btn-perf-load")?.addEventListener("click", () => {
    const sel = cont.querySelector<HTMLSelectElement>("#perf-setlist-select");
    const id = sel?.value;
    if (!id) return;
    const lists = loadSetlists();
    const found = lists.find(l => l.id === id);
    if (found) {
      currentEntries = [...found.entries];
      const nameEl = cont.querySelector<HTMLInputElement>("#perf-setlist-name");
      if (nameEl) nameEl.value = found.name;
      renderEntries();
    }
  });

  // Delete setlist
  cont.querySelector("#btn-perf-delete")?.addEventListener("click", () => {
    const sel = cont.querySelector<HTMLSelectElement>("#perf-setlist-select");
    const id = sel?.value;
    if (!id) return;
    const lists = loadSetlists().filter(l => l.id !== id);
    saveSetlists(lists);
    refreshSetlistSelect();
  });

  const refreshSetlistSelect = () => {
    const sel = cont.querySelector<HTMLSelectElement>("#perf-setlist-select");
    if (!sel) return;
    const lists = loadSetlists();
    sel.innerHTML = lists.length
      ? lists.map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join("")
      : `<option value="">— ${t("perfOrderEmpty")} —</option>`;
  };

  refreshSetlistSelect();
  renderEntries();
}

function showToastBrief(msg: string): void {
  const el = document.createElement("div");
  el.textContent = msg;
  el.style.cssText = "position:fixed; bottom:1.5rem; left:50%; transform:translateX(-50%); background:var(--accent); color:#fff; padding:0.4rem 1rem; border-radius:99px; font-size:0.82rem; z-index:9999; pointer-events:none;";
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2000);
}
