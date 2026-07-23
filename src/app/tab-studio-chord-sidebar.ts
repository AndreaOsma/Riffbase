/**
 * Canvas tab editor — chord palette in the left edit bar (TuxGuitar-style library insert).
 */

import { t } from "../i18n";
import { showToast } from "../utils/toast";
import type { TabInstrument } from "../musicxml/tabs";
import type { TabEditorCanvas } from "../osmd/TabEditorCanvas";
import { buildChordName, listSidebarChordNames } from "../utils/chord-apply-canvas";
import { setTabStatus } from "./rehearsal-session";

function readInstrument(select: HTMLSelectElement | null): TabInstrument {
  const raw = String(select?.value || "guitar");
  if (raw === "bass" || raw === "drums") return raw;
  return "guitar";
}

export function mountTabChordSidebar(
  editor: TabEditorCanvas,
  instrumentSelect: HTMLSelectElement | null,
): void {
  const root = document.getElementById("tab-tg-chord-palette");
  const rootSelect = document.getElementById("tab-tg-chord-root") as HTMLSelectElement | null;
  const qualitySelect = document.getElementById("tab-tg-chord-quality") as HTMLSelectElement | null;
  const searchInput = document.getElementById("tab-tg-chord-search") as HTMLInputElement | null;
  const insertBtn = document.getElementById("tab-tg-chord-insert") as HTMLButtonElement | null;
  if (!root) return;

  const insertChord = (name: string) => {
    if (!name.trim()) return;
    if (editor.insertChord(name)) {
      setTabStatus(t("tabChordInserted", { chord: name }));
      return;
    }
    showToast(t("toastChordNoVoicing", { chord: name }), "error", 1800);
  };

  const renderPalette = () => {
    const instrument = readInstrument(instrumentSelect);
    const names = listSidebarChordNames(instrument, {
      root: rootSelect?.value,
      quality: qualitySelect?.value ?? "",
      query: searchInput?.value ?? "",
    });
    if (!names.length) {
      root.innerHTML = `<span class="tab-tg-chord-empty">${t("scorePaletteDrums")}</span>`;
      return;
    }
    root.replaceChildren();
    for (const name of names) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tab-tg-chord-btn";
      btn.textContent = name;
      btn.title = t("tabStudioInsertChordNamed", { chord: name });
      btn.setAttribute("aria-label", t("tabStudioInsertChordNamed", { chord: name }));
      btn.addEventListener("click", () => {
        insertChord(name);
        btn.closest("details")?.removeAttribute("open");
      });
      root.appendChild(btn);
    }
  };

  insertBtn?.addEventListener("click", () => {
    const name = buildChordName(rootSelect?.value || "C", qualitySelect?.value ?? "");
    insertChord(name);
    insertBtn.closest("details")?.removeAttribute("open");
  });

  rootSelect?.addEventListener("change", renderPalette);
  qualitySelect?.addEventListener("change", renderPalette);
  searchInput?.addEventListener("input", renderPalette);
  instrumentSelect?.addEventListener("change", renderPalette);

  renderPalette();
}
