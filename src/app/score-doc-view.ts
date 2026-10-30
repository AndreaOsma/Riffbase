/**
 * Score document view: the alphaTab TAB editor + player for one arrangement track,
 * persisted as Guitar Pro 7 (`/api/arrangement-tracks/<id>/doc`, with history).
 *
 * Initial document for a track, in order: saved doc → migrated legacy tab_text →
 * the song's attached Guitar Pro file → blank score in the instrument's tuning.
 * Opening never writes; the first edit saves. `?legacyTab=1` keeps the classic editor.
 */

import * as alphaTab from "@coderline/alphatab";
import { API_MEMBER_ME } from "../config";
import { t, type LocaleKey } from "../i18n";
import { escapeHtml } from "../utils/sanitize";
import { icon } from "../utils/icons";
import { bindRadioGroupKeys, syncRovingTabindex } from "../utils/radio-group";
import { AlphaTabEditor, type SaveState } from "../integrations/alphatab/editor/AlphaTabEditor";
import { defaultTuningFor, isStringedInstrument, migrateLegacyTab, tabDataToAlphaTex } from "../integrations/alphatab/editor/migrate-legacy";
import { blankScore, listSections, rebuild, setSection } from "../integrations/alphatab/editor/score-ops";
import { isMidiBytes, midiToScore } from "../integrations/alphatab/editor/midi-import";
import { scoreToMusicXml } from "../integrations/alphatab/editor/musicxml-export";
import { AlphaTabRenderer } from "../osmd/AlphaTabRenderer";
import { buildTabDataFromTuxGuitarBytes } from "../osmd/tuxguitar-import";
import { getTrackDoc, putTrackDoc } from "../services/arrangements";
import { listSidebarChordNames, resolveChordVoicing } from "../utils/chord-apply-canvas";
import { RS } from "./rehearsal-state";
import { mountScorePlayerBar, type ScorePlayerBar } from "./score-player-bar";
import { ScoreDocVersionsPanel } from "./score-doc-versions";

const LEGACY_KEY = "riffbase-legacy-tab-editor";
export const SCORE_DOC_IMPORT_ACCEPT = ".gp,.gp3,.gp4,.gp5,.gpx,.gp7,.xml,.musicxml,.mxl,.capx,.tg,.mid,.midi";

export interface ScoreDocContext {
  trackId: string;
  instrument: string;
  tabText: string;
  songTitle: string;
  bpm: number;
  gpBytes: Uint8Array | null;
  /** Song sections from the lyrics (1-based bars) — seeded as section markers on new docs. */
  sections?: Array<{ label: string; startMeasure: number; endMeasure: number }>;
}

type Source = "doc" | "migrated" | "gp" | "blank";

interface Mounted {
  trackId: string;
  renderer: AlphaTabRenderer;
  bar: ScorePlayerBar;
  editor: AlphaTabEditor;
  versions: ScoreDocVersionsPanel;
  revision: number;
  readOnly: boolean;
  title: string;
}

let mounted: Mounted | null = null;
let memberRole: string | null = null;
let mountSeq = 0;

export function isScoreDocEnabled(): boolean {
  try {
    if (new URLSearchParams(location.search).get("legacyTab") === "1") return false;
    return localStorage.getItem(LEGACY_KEY) !== "1";
  } catch {
    return true;
  }
}

function setLegacyPreference(on: boolean): void {
  try {
    if (on) localStorage.setItem(LEGACY_KEY, "1");
    else localStorage.removeItem(LEGACY_KEY);
  } catch {
    /* storage unavailable: preference lasts this page only */
  }
}

async function currentRole(): Promise<string> {
  if (memberRole !== null) return memberRole;
  try {
    const res = await fetch(API_MEMBER_ME, { credentials: "include" });
    const data = res.ok ? ((await res.json()) as { role?: string }) : {};
    memberRole = String(data.role || "member");
  } catch {
    memberRole = "member";
  }
  return memberRole;
}

export function getScoreDocEditor(): AlphaTabEditor | null {
  return mounted?.editor ?? null;
}

function els() {
  return {
    panel: document.getElementById("tab-view-panel"),
    view: document.getElementById("score-doc-view"),
    banner: document.getElementById("score-doc-banner"),
    player: document.getElementById("score-doc-player"),
    toolbar: document.getElementById("score-doc-toolbar"),
    surface: document.getElementById("score-doc-container"),
    versions: document.getElementById("score-doc-versions"),
  };
}

/** Sticky bars sit below the app's sticky top bar (WCAG 2.4.11: focus not obscured). */
function syncStickyOffset(): void {
  const bar = document.querySelector<HTMLElement>(".topbar");
  const h = bar && getComputedStyle(bar).position === "sticky" ? Math.ceil(bar.getBoundingClientRect().height) : 0;
  document.documentElement.style.setProperty("--score-sticky-top", `${h}px`);
}

function setActive(on: boolean): void {
  const { panel, view } = els();
  panel?.classList.toggle("score-doc-active", on);
  document.body.classList.toggle("score-doc-on", on);
  if (view) view.hidden = !on;
  if (on) {
    syncStickyOffset();
    window.removeEventListener("resize", syncStickyOffset);
    window.addEventListener("resize", syncStickyOffset);
  }
}

/** Flush pending edits and tear the editor down (track switch / leaving the view). */
export async function unmountScoreDoc(): Promise<void> {
  const m = mounted;
  mounted = null;
  RS.scoreDocEditor = null;
  if (!m) return;
  try {
    await m.editor.flush();
  } catch {
    /* save errors were already shown in the toolbar */
  }
  m.versions.destroy();
  m.editor.destroy();
  m.bar.destroy();
  m.renderer.destroy();
  setActive(false);
}

async function scoreFromBytes(bytes: Uint8Array, filename = ""): Promise<alphaTab.model.Score> {
  const settings = new alphaTab.Settings();
  if (isMidiBytes(bytes)) return midiToScore(bytes, filename.replace(/\.(mid|midi)$/i, ""), settings);
  if (/\.tg$/i.test(filename) || (bytes[0] === 0x1f && bytes[1] === 0x8b)) {
    const data = await buildTabDataFromTuxGuitarBytes(bytes);
    return alphaTab.importer.ScoreLoader.loadAlphaTex(tabDataToAlphaTex(data), settings);
  }
  return alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
}

/** Section markers from the song's lyric sections, only when the score has none yet. */
function seedSections(score: alphaTab.model.Score, sections: ScoreDocContext["sections"]): alphaTab.model.Score {
  if (!sections?.length || listSections(score).length) return score;
  let changed = false;
  for (const sec of sections) {
    if (sec.startMeasure >= 1 && sec.startMeasure <= score.masterBars.length && sec.label.trim()) {
      changed = setSection(score, sec.startMeasure - 1, sec.label) || changed;
    }
  }
  return changed ? rebuild(score) : score;
}

async function initialScore(ctx: ScoreDocContext): Promise<{ score: alphaTab.model.Score; source: Source; revision: number }> {
  const loaded = await loadInitialScore(ctx);
  if (loaded.source !== "doc") loaded.score = seedSections(loaded.score, ctx.sections);
  return loaded;
}

async function loadInitialScore(ctx: ScoreDocContext): Promise<{ score: alphaTab.model.Score; source: Source; revision: number }> {
  const { bytes, revision } = await getTrackDoc(ctx.trackId);
  if (bytes) return { score: await scoreFromBytes(bytes), source: "doc", revision };
  const migrated = migrateLegacyTab(ctx.tabText, ctx.instrument, { title: ctx.songTitle, tempo: ctx.bpm });
  if (migrated) return { score: migrated, source: "migrated", revision };
  if (ctx.gpBytes?.length) {
    try {
      return { score: await scoreFromBytes(ctx.gpBytes), source: "gp", revision };
    } catch {
      /* unreadable attachment: fall through to a blank score */
    }
  }
  const { tuning, program } = defaultTuningFor(ctx.instrument);
  const isBass = tuning.length <= 5 && tuning[0] < 50;
  return {
    score: blankScore({ title: ctx.songTitle, tempo: ctx.bpm, bars: 4, tuning, program, trackName: isBass ? t("edNewTrackName") : "Guitar" }),
    source: "blank",
    revision,
  };
}

function showBanner(source: Source, readOnly: boolean): void {
  const { banner } = els();
  if (!banner) return;
  const msg: Record<Source, string> = {
    doc: "",
    migrated: t("docMigrated"),
    gp: t("docFromGp"),
    blank: t("docBlank"),
  };
  const text = readOnly ? t("docReadOnly") : msg[source];
  banner.hidden = !text;
  banner.textContent = text;
}

/**
 * Mount the editor for a track. Returns false when the classic editor should stay
 * (disabled, or a non-stringed instrument such as keys, drums or vocals).
 */
export async function mountScoreDocForTrack(ctx: ScoreDocContext): Promise<boolean> {
  const seq = ++mountSeq;
  if (mounted?.trackId === ctx.trackId && mounted.renderer.hostElement.isConnected) return true;
  await unmountScoreDoc();
  if (!isScoreDocEnabled() || !isStringedInstrument(ctx.instrument)) return false;
  const { view, player, toolbar, surface } = els();
  if (!view || !player || !toolbar || !surface) return false;
  bindScoreDocViewActions();

  let loaded: Awaited<ReturnType<typeof initialScore>>;
  try {
    loaded = await initialScore(ctx);
  } catch (err) {
    console.warn("score doc load failed — keeping classic editor", err);
    return false;
  }
  if (seq !== mountSeq) return false;
  const readOnly = (await currentRole()) === "viewer";
  if (seq !== mountSeq) return false;

  setActive(true);
  surface.innerHTML = "";
  const renderer = new AlphaTabRenderer(surface);
  const bar = mountScorePlayerBar(player, renderer, { filename: () => ctx.songTitle || "riffbase" });
  const state: Mounted = {
    trackId: ctx.trackId,
    renderer,
    bar,
    editor: null as unknown as AlphaTabEditor,
    versions: null as unknown as ScoreDocVersionsPanel,
    revision: loaded.revision,
    readOnly,
    title: ctx.songTitle,
  };

  const save = async (bytes: Uint8Array, durationSeconds: number) => {
    try {
      state.revision = await putTrackDoc(ctx.trackId, bytes, { revision: state.revision, durationSeconds });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("(403)")) throw new Error("forbidden");
      throw err;
    }
  };
  const reload = async () => {
    const fresh = await getTrackDoc(ctx.trackId);
    state.revision = fresh.revision;
    if (fresh.bytes) state.editor.resetScore(await scoreFromBytes(fresh.bytes));
  };

  state.editor = new AlphaTabEditor(toolbar, renderer, loaded.score, {
    save,
    reload,
    readOnly,
    onRendered: () => bar.refreshTracks(),
    resolveChord: (name, strings) => resolveChordVoicing(name, strings === 4 || strings === 5 ? "bass" : "guitar")?.frets ?? null,
    chordSuggestions: (strings) => listSidebarChordNames(strings === 4 || strings === 5 ? "bass" : "guitar"),
    onSaveState: (s: SaveState) => {
      view.dataset.saveState = s;
      const label = view.querySelector<HTMLElement>("[data-el='doc-save']");
      const text: Partial<Record<SaveState, string>> = {
        dirty: t("edUnsaved"), saving: t("edSaving"), saved: t("edSaved"), error: t("edSaveError"), conflict: t("edConflict"),
      };
      if (label) {
        label.textContent = text[s] ?? "";
        label.dataset.state = s;
      }
    },
    editing: false,
    onAutoEdit: () => setScoreDocMode("edit"),
  });
  renderer.onScoreLoaded = () => bar.refreshTracks();
  const { versions: versionsHost } = els();
  state.versions = new ScoreDocVersionsPanel(versionsHost ?? document.createElement("div"), {
    trackId: ctx.trackId,
    readOnly,
    revision: () => state.revision,
    flush: () => state.editor.flush(),
    afterRestore: async (revision) => {
      state.revision = revision;
      await reload();
    },
    filename: () => ctx.songTitle || "riffbase",
  });
  view.querySelectorAll<HTMLElement>("[data-write]").forEach((el) => { el.hidden = readOnly; });
  mounted = state;
  RS.scoreDocEditor = state.editor;
  showBanner(loaded.source, readOnly);
  // Blank tracks open ready to write; otherwise the last mode used on this device (play by default).
  setScoreDocMode(loaded.source === "blank" && !readOnly ? "edit" : storedMode() ?? "play", false);
  return true;
}

/** Import a file into the current track (replaces the document; undo-able, history keeps the old one). */
export async function importIntoScoreDoc(file: File): Promise<boolean> {
  const m = mounted;
  if (!m) return false;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const score = await scoreFromBytes(bytes, file.name);
  m.editor.replaceScore(score);
  const { banner } = els();
  if (banner) banner.hidden = true;
  return true;
}

function openImportPicker(): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = SCORE_DOC_IMPORT_ACCEPT;
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (!file) return;
    void importIntoScoreDoc(file).catch((err) => {
      console.warn("score import failed", err);
      window.alert(t("tabImportFail", { name: file.name }));
    });
  });
  input.click();
}

async function saveNamedVersion(): Promise<void> {
  const m = mounted;
  if (!m || m.readOnly) return;
  const label = window.prompt(t("verNamePrompt"), "");
  if (!label?.trim()) return;
  await m.editor.flush();
  m.revision = await putTrackDoc(m.trackId, m.editor.exportGp7(), { revision: m.revision, label: label.trim() });
  if (m.versions.isOpen) await m.versions.open();
}

function download(data: BlobPart, type: string, ext: string): void {
  const m = mounted;
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${(m?.title || "riffbase").replace(/[^\w.-]+/g, "-")}.${ext}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportAs(kind: "tex" | "musicxml" | "midi" | "gp"): void {
  const m = mounted;
  if (!m) return;
  const score = m.editor.getScore();
  if (kind === "tex") download(new alphaTab.exporter.AlphaTexExporter().exportToString(score), "text/plain;charset=utf-8", "alphatex");
  if (kind === "musicxml") download(scoreToMusicXml(score), "application/vnd.recordare.musicxml+xml", "musicxml");
  if (kind === "gp") download(m.editor.exportGp7(), "application/octet-stream", "gp");
  if (kind === "midi") {
    const midi = new alphaTab.midi.MidiFile();
    new alphaTab.midi.MidiFileGenerator(score, new alphaTab.Settings(), new alphaTab.midi.AlphaSynthMidiFileHandler(midi, true)).generate();
    download(midi.toBinary(), "audio/midi", "mid");
  }
}

const MODE_KEY = "riffbase-score-mode";

function storedMode(): "play" | "edit" | null {
  try {
    const v = localStorage.getItem(MODE_KEY);
    return v === "play" || v === "edit" ? v : null;
  } catch {
    return null;
  }
}

/** Play (read & listen) vs edit (toolbar, cursor, keyboard entry). */
export function setScoreDocMode(mode: "play" | "edit", persist = true): void {
  const m = mounted;
  const { view } = els();
  const editing = mode === "edit" && !!m && !m.readOnly;
  m?.editor.setEditing(editing);
  view?.classList.toggle("is-editing", editing);
  view?.querySelectorAll<HTMLElement>("[data-mode]").forEach((b) =>
    b.setAttribute("aria-checked", String((b.dataset.mode === "edit") === editing)));
  const group = view?.querySelector<HTMLElement>(".score-doc-modes");
  if (group) {
    bindRadioGroupKeys(group);
    syncRovingTabindex(group);
  }
  if (persist) {
    try {
      localStorage.setItem(MODE_KEY, editing ? "edit" : "play");
    } catch {
      /* per-device preference only */
    }
  }
}

function menuEls() {
  const { view } = els();
  return {
    button: view?.querySelector<HTMLButtonElement>("[data-doc-act='menu']") ?? null,
    menu: document.getElementById("score-doc-menu"),
  };
}

function setMenuOpen(open: boolean, focusFirst = false): void {
  const { button, menu } = menuEls();
  if (!button || !menu) return;
  menu.hidden = !open;
  button.setAttribute("aria-expanded", String(open));
  const items = [...menu.querySelectorAll<HTMLElement>("[role='menuitem']")].filter((i) => !i.hidden);
  if (open && focusFirst) items[0]?.focus();
  if (!open && menu.contains(document.activeElement)) button.focus();
}

function onMenuKey(e: KeyboardEvent): void {
  const { menu } = menuEls();
  if (!menu || menu.hidden) return;
  const items = [...menu.querySelectorAll<HTMLElement>("[role='menuitem']")].filter((i) => !i.hidden);
  const idx = items.indexOf(document.activeElement as HTMLElement);
  if (e.key === "Escape") setMenuOpen(false);
  else if (e.key === "ArrowDown") items[(idx + 1) % items.length]?.focus();
  else if (e.key === "ArrowUp") items[(idx - 1 + items.length) % items.length]?.focus();
  else if (e.key === "Home") items[0]?.focus();
  else if (e.key === "End") items[items.length - 1]?.focus();
  else return;
  e.preventDefault();
  e.stopPropagation();
}

function openShortcuts(): void {
  const dlg = document.getElementById("score-doc-shortcuts") as HTMLDialogElement | null;
  if (dlg && !dlg.open) dlg.showModal();
}

/** Header, file menu and dialogs (delegated once on the view; survives track switches). */
export function bindScoreDocViewActions(): void {
  const { view } = els();
  if (!view || view.dataset.bound === "1") return;
  view.dataset.bound = "1";
  view.addEventListener("keydown", onMenuKey);
  document.addEventListener("click", (e) => {
    const { menu } = menuEls();
    const target = e.target as HTMLElement;
    if (menu && !menu.hidden && !target.closest(".score-doc-menu-wrap")) setMenuOpen(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "?" || !mounted || view.hidden) return;
    const tgt = e.target as HTMLElement | null;
    if (tgt?.closest("input, textarea, select, [contenteditable='true']")) return;
    e.preventDefault();
    openShortcuts();
  });
  view.addEventListener("click", (e) => {
    const modeBtn = (e.target as HTMLElement).closest<HTMLElement>("[data-mode]");
    if (modeBtn) {
      setScoreDocMode(modeBtn.dataset.mode === "edit" ? "edit" : "play");
      return;
    }
    const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-doc-act]");
    if (!btn) return;
    const act = btn.dataset.docAct;
    if (act === "menu") {
      const { menu } = menuEls();
      setMenuOpen(Boolean(menu?.hidden), e.detail === 0);
      return;
    }
    if (btn.getAttribute("role") === "menuitem") setMenuOpen(false);
    switch (act) {
      case "shortcuts": openShortcuts(); break;
      case "close-dialog": (btn.closest("dialog") as HTMLDialogElement | null)?.close(); break;
      case "import": openImportPicker(); break;
      case "versions": void mounted?.versions.toggle(); break;
      case "save-version":
        void saveNamedVersion().catch((err) => {
          const msg = err instanceof Error ? err.message : String(err);
          window.alert(msg.startsWith("revision_conflict") ? t("verConflict") : t("verActionError"));
        });
        break;
      case "export-tex": exportAs("tex"); break;
      case "export-musicxml": exportAs("musicxml"); break;
      case "export-midi": exportAs("midi"); break;
      case "export-gp": exportAs("gp"); break;
      case "print": mounted?.renderer.print(); break;
      case "legacy":
        setLegacyPreference(true);
        void unmountScoreDoc().then(() => location.reload());
        break;
    }
  });
}

const SHORTCUTS: Array<[string, Array<[string, string]>]> = [
  ["scNav", [["← → ↑ ↓", "scNavMove"], ["Ctrl + ← →", "scNavBar"], ["@kbHome", "scNavHome"], ["@kbEnter", "scNavNext"]]],
  ["scNotes", [["0–9", "scFret"], ["@kbDel", "scDelete"], ["R", "scRest"], ["Insert", "scInsertBeat"]]],
  ["scRhythm", [["Alt + 1…7", "scValue"], ["+ / −", "scValueStep"], [".", "scDot"], ["/", "scTriplet"]]],
  ["scTech", [["H", "edHammer"], ["S", "edSlide"], ["B", "edBend"], ["V", "edVibrato"], ["P", "edPalmMute"], ["I", "edLetRing"], ["X", "edDead"], ["O", "edGhost"], ["L", "edTie"], ["T", "edTap"], ["N", "scHarmonic"]]],
  ["scEdit", [["Ctrl + Z / Y", "scUndoRedo"], ["Ctrl + C / V", "scCopyBar"]]],
  ["scPlay", [["@kbSpace", "scPlayPause"], ["?", "scHelp"]]],
];

function shortcutsDialog(): string {
  const groups = SHORTCUTS.map(([title, rows]) => `
    <section><h3>${escapeHtml(t(title as LocaleKey))}</h3><dl>
      ${rows.map(([k, label]) => `<dt><kbd>${escapeHtml(k.startsWith("@") ? t(k.slice(1) as LocaleKey) : k)}</kbd></dt><dd>${escapeHtml(t(label as LocaleKey))}</dd>`).join("")}
    </dl></section>`).join("");
  return `<dialog id="score-doc-shortcuts" class="score-doc-dialog" aria-labelledby="score-doc-shortcuts-title">
    <div class="score-doc-dialog-head">
      <h2 id="score-doc-shortcuts-title">${escapeHtml(t("scTitle"))}</h2>
      <button type="button" class="btn btn-ghost btn-compact" data-doc-act="close-dialog" aria-label="${escapeHtml(t("verClose"))}">${icon("close")}</button>
    </div>
    <div class="score-doc-shortcuts">${groups}</div>
  </dialog>`;
}

/** Markup injected into the TAB panel (see score-rehearsal-markup). */
export function scoreDocViewMarkup(): string {
  const item = (act: string, label: string, write = false) =>
    `<button type="button" role="menuitem" class="score-doc-menu-item" data-doc-act="${act}" ${write ? "data-write" : ""} tabindex="-1">${escapeHtml(label)}</button>`;
  return `
  <div id="score-doc-view" class="score-doc" hidden>
    <div class="score-doc-head">
      <div class="score-doc-modes" role="radiogroup" aria-label="${escapeHtml(t("modeLabel"))}">
        <button type="button" role="radio" class="score-doc-mode" data-mode="play" aria-checked="true">${icon("play", { size: 16 })} ${escapeHtml(t("modePlay"))}</button>
        <button type="button" role="radio" class="score-doc-mode" data-mode="edit" aria-checked="false" data-write>${icon("edit", { size: 16 })} ${escapeHtml(t("modeEdit"))}</button>
      </div>
      <span class="score-doc-save" data-el="doc-save" role="status" aria-live="polite"></span>
      <button type="button" class="btn btn-ghost btn-compact score-doc-icon" data-doc-act="shortcuts" aria-label="${escapeHtml(t("scTitle"))}" title="${escapeHtml(t("scTitle"))} (?)">${icon("keyboard")}</button>
      <div class="score-doc-menu-wrap">
        <button type="button" class="btn btn-ghost btn-compact" data-doc-act="menu" aria-haspopup="menu" aria-expanded="false" aria-controls="score-doc-menu">${icon("more")} ${escapeHtml(t("docFileMenu"))}</button>
        <div id="score-doc-menu" class="score-doc-menu" role="menu" aria-label="${escapeHtml(t("docFileMenu"))}" hidden>
          ${item("import", t("docImport"), true)}
          ${item("versions", t("verTitle"))}
          ${item("save-version", t("verSaveNamed"), true)}
          <div class="score-doc-menu-sep" role="separator"></div>
          <span class="score-doc-menu-label">${escapeHtml(t("playerExport"))}</span>
          ${item("export-gp", "Guitar Pro (.gp)")}
          ${item("export-midi", "MIDI (.mid)")}
          ${item("export-musicxml", "MusicXML")}
          ${item("export-tex", "AlphaTex")}
          ${item("print", t("playerPrint"))}
          <div class="score-doc-menu-sep" role="separator"></div>
          ${item("legacy", t("docUseLegacy"))}
        </div>
      </div>
    </div>
    <div id="score-doc-banner" class="score-doc-banner" role="status" hidden></div>
    <section id="score-doc-versions" class="score-doc-versions" aria-label="${escapeHtml(t("verTitle"))}" hidden></section>
    <div id="score-doc-player"></div>
    <div id="score-doc-toolbar"></div>
    <div id="score-doc-container" class="score-doc-surface"></div>
    ${shortcutsDialog()}
  </div>`;
}

/** "Try the new editor" button shown above the classic editor. */
export function bindLegacyNote(): void {
  const btn = document.getElementById("btn-score-doc-try-new");
  if (!btn || btn.dataset.bound === "1") return;
  btn.dataset.bound = "1";
  btn.addEventListener("click", () => {
    setLegacyPreference(false);
    const url = new URL(location.href);
    url.searchParams.delete("legacyTab");
    location.href = url.toString();
  });
}
