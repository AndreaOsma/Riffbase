/**
 * Global Search / Command Palette (Ctrl+K)
 */

import { fetchJson } from "./http";
import { API_SONGS, API_EVENTS } from "../config";
import { escapeHtml } from "./sanitize";
import { t } from "../i18n";
import { icon } from "./icons";

export function initCommandPalette() {
  const overlay = document.createElement("div");
  overlay.id = "command-palette-overlay";
  overlay.style.cssText = `
    display:none; position:fixed; inset:0; background:rgba(0,0,0,0.85); 
    backdrop-filter:blur(10px); z-index:20000; padding:10vh 1rem;
    align-items:flex-start; justify-content:center;
  `;
  
  overlay.innerHTML = `
    <div style="width:min(600px, 100%); background:var(--bg-panel); border:1px solid var(--accent); border-radius:12px; box-shadow:0 20px 60px rgba(0,0,0,0.8); overflow:hidden;">
      <input id="palette-search" type="text" placeholder="${t("songsSearchPh")}" 
        style="width:100%; padding:1.2rem; background:transparent; border:none; border-bottom:1px solid var(--border); color:white; font-size:1.1rem; outline:none;" />
      <div id="palette-results" class="stack" style="max-height:60vh; overflow:auto; padding:0.5rem;"></div>
      <div style="padding:0.6rem 1rem; background:rgba(255,255,255,0.02); font-size:0.7rem; color:var(--muted); display:flex; justify-content:space-between;">
        <span>${t("commandPaletteHint")}</span>
        <span style="color:var(--accent); font-weight:700;">${t("commandPaletteTitle")}</span>
      </div>
    </div>
  `;
  
  document.body.appendChild(overlay);

  const input = overlay.querySelector("#palette-search") as HTMLInputElement;
  const resultsCont = overlay.querySelector("#palette-results") as HTMLDivElement;

  const toggle = (show?: boolean) => {
    const isShowing = show ?? (overlay.style.display === "none");
    overlay.style.display = isShowing ? "flex" : "none";
    if (isShowing) {
      input.value = "";
      resultsCont.innerHTML = "";
      input.focus();
    }
  };

  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "k") {
      e.preventDefault();
      toggle(true);
    }
    if (e.key === "Escape") toggle(false);
  });

  overlay.addEventListener("click", (e) => { if (e.target === overlay) toggle(false); });

  input.addEventListener("input", async () => {
    const q = input.value.trim().toLowerCase();
    if (q.length < 2) { resultsCont.innerHTML = ""; return; }
    
    try {
      const [songs, evs] = await Promise.all([
        fetchJson<any[]>(API_SONGS, { credentials: "include" }),
        fetchJson<any[]>(API_EVENTS, { credentials: "include" })
      ]);

      const resSongs = songs.filter(s => s.title.toLowerCase().includes(q)).slice(0, 5);
      const resEvs = evs.filter(e => e.title.toLowerCase().includes(q)).slice(0, 5);

      resultsCont.innerHTML = `
        ${resSongs.map(s => `<div class="palette-item" data-url="/?view=song&song=${s.id}">${icon("score", { size: 16 })} ${escapeHtml(s.title)} <span style="font-size:0.7rem; opacity:0.5; margin-left:auto;">${t("genericSong")}</span></div>`).join("")}
        ${resEvs.map(e => `<div class="palette-item" data-url="/?view=event&event=${e.id}">${icon("calendar", { size: 16 })} ${escapeHtml(e.title)} <span style="font-size:0.7rem; opacity:0.5; margin-left:auto;">${t("menuEvent")}</span></div>`).join("")}
      `;

      document.querySelectorAll(".palette-item").forEach(item => {
        item.addEventListener("click", () => {
          const url = (item as HTMLElement).dataset.url;
          if (url && (window as any).__navigateSPA) {
            (window as any).__navigateSPA(url);
            toggle(false);
          }
        });
      });
    } catch {
       resultsCont.innerHTML = `<p style="padding:1rem; color:var(--error);">${t("dashEventsLoadError")}</p>`;
    }
  });
}
