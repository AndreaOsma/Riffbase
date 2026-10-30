/**
 * Import tablature from exchange binary, MusicXML, or TuxGuitar (.tg).
 */

import { buildTabDataFromXml } from "../musicxml";
import { buildTabDataFromTuxGuitarBytes } from "../osmd/tuxguitar-import";
import { t } from "../i18n";
import { showToast } from "../utils/toast";
import { RS } from "./rehearsal-state";
import {
  activateCanvasTabView,
  importExchangeBytesToCanvasTab,
  setScoreOverlayVisible,
  syncTabEditorToMusicXml,
} from "./notation-view";
import type { TabEditorCanvas } from "../osmd/TabEditorCanvas";
import { markTabNotationEdited } from "./tab-notation-autosave";

export const TAB_SCORE_IMPORT_ACCEPT =
  ".gp,.gp3,.gp4,.gp5,.gpx,.gp7,.ptb,.tg,.xml,.musicxml,.mxl";

export type TabScoreImportKind = "exchange" | "musicxml" | "tuxguitar";

export function detectTabScoreImportKind(filename: string, bytes: Uint8Array): TabScoreImportKind {
  const ext = (filename.split(".").pop() || "").toLowerCase();
  if (ext === "tg") return "tuxguitar";
  if (ext === "xml" || ext === "musicxml") return "musicxml";
  // Compressed MusicXML is a zip: alphaTab's importer unpacks it, so it takes the binary path.
  if (ext === "mxl") return "exchange";
  if (["gp", "gp3", "gp4", "gp5", "gpx", "gp7", "ptb"].includes(ext)) return "exchange";
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) return "tuxguitar";
  const head = new TextDecoder().decode(bytes.slice(0, Math.min(256, bytes.length))).trimStart();
  if (head.startsWith("<?xml") || head.startsWith("<")) return "musicxml";
  // Zip without a known extension: .mxl or GP7 — both handled by alphaTab.
  return "exchange";
}

function applyTabDataToEditor(data: import("../osmd/tab-data").TabData): void {
  const tabEditor = document.getElementById("tab-editor") as HTMLTextAreaElement | null;
  if (!tabEditor) throw new Error("no editor");
  tabEditor.value = JSON.stringify(data);
  (RS.tabCanvasEditor as TabEditorCanvas | null)?.loadFromTextarea();
  syncTabEditorToMusicXml();
  activateCanvasTabView();
  setScoreOverlayVisible(false);
  markTabNotationEdited();
}

export async function importMusicXmlToCanvasTab(xml: string): Promise<boolean> {
  const { data } = buildTabDataFromXml(xml);
  applyTabDataToEditor(data);
  return true;
}

export async function importTabScoreFile(file: File): Promise<boolean> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = detectTabScoreImportKind(file.name, bytes);

  try {
    if (kind === "musicxml") {
      const xml = new TextDecoder().decode(bytes);
      await importMusicXmlToCanvasTab(xml);
      showToast(t("tabImportOkMusicXml"), "success", 2400);
      return true;
    }
    if (kind === "tuxguitar") {
      const data = await buildTabDataFromTuxGuitarBytes(bytes);
      applyTabDataToEditor(data);
      showToast(t("tabImportOkTuxGuitar"), "success", 2400);
      return true;
    }
    const ok = await importExchangeBytesToCanvasTab(bytes);
    if (!ok) throw new Error("exchange");
    showToast(t("tabImportOkExchange"), "success", 2400);
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes(t("tabImportTgLegacyBinary"))) {
      showToast(t("tabImportTgLegacyBinary"), "error", 5000);
    } else {
      showToast(t("tabImportFail", { name: file.name }), "error", 3600);
    }
    console.warn("tab import failed", err);
    return false;
  }
}

export function openTabScoreImportPicker(onSuccess?: () => void): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = TAB_SCORE_IMPORT_ACCEPT;
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (!file) return;
    void importTabScoreFile(file).then((ok) => {
      if (ok) onSuccess?.();
    });
  });
  input.click();
}
