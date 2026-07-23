import { searchChords } from "../utils/chord-library";
import { drawChordDiagram } from "../utils/chord-diagram";
import { t } from "../i18n";

export function registerChordPanel(): void {
  const toggleBtn = document.getElementById("btn-chord-panel-toggle");
  const panel = document.getElementById("chord-panel");
  if (!toggleBtn || !panel) return;

  toggleBtn.addEventListener("click", () => {
    const visible = panel.style.display !== "none";
    panel.style.display = visible ? "none" : "";
    toggleBtn.classList.toggle("btn-primary", !visible);
    toggleBtn.classList.toggle("btn-ghost", visible);
    if (!visible) renderChords("");
  });

  const searchInput = document.getElementById("chord-search") as HTMLInputElement | null;
  searchInput?.addEventListener("input", () => {
    renderChords(searchInput.value);
  });

  // Initial render
  renderChords("");
}

function renderChords(query: string): void {
  const grid = document.getElementById("chord-diagram-grid");
  if (!grid) return;

  const results = searchChords(query);
  if (results.length === 0) {
    grid.innerHTML = `<p style="color:var(--muted);font-size:0.82rem;">${t("chordNoResults")}</p>`;
    return;
  }

  grid.innerHTML = "";
  for (const chord of results) {
    const wrapper = document.createElement("div");
    wrapper.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:0.2rem;cursor:default;";

    const canvas = document.createElement("canvas");
    drawChordDiagram(canvas, chord, { dark: true });
    wrapper.appendChild(canvas);
    grid.appendChild(wrapper);
  }
}
