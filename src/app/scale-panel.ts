import { getScalePositions, drawFretboard } from "../utils/scale-library";

export function registerScalePanel(): void {
  const toggleBtn = document.getElementById("btn-scale-panel-toggle");
  const panel = document.getElementById("scale-panel");
  if (!toggleBtn || !panel) return;

  toggleBtn.addEventListener("click", () => {
    const visible = panel.style.display !== "none";
    panel.style.display = visible ? "none" : "";
    toggleBtn.classList.toggle("btn-primary", !visible);
    toggleBtn.classList.toggle("btn-ghost", visible);
    if (!visible) renderScale();
  });

  panel.querySelector<HTMLSelectElement>("#scale-key-select")?.addEventListener("change", renderScale);
  panel.querySelector<HTMLSelectElement>("#scale-type-select")?.addEventListener("change", renderScale);
}

function renderScale(): void {
  const keySelect = document.getElementById("scale-key-select") as HTMLSelectElement | null;
  const typeSelect = document.getElementById("scale-type-select") as HTMLSelectElement | null;
  const canvas = document.getElementById("scale-fretboard") as HTMLCanvasElement | null;
  if (!canvas) return;

  const key = keySelect?.value ?? "A";
  const type = typeSelect?.value ?? "pentatonicMinor";
  const notes = getScalePositions(key, type, 0, 14);
  drawFretboard(canvas, notes, { dark: true });
}

