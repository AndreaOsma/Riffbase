/** Canvas tab editor colors — read from CSS custom properties (day/night). */

export type TabCanvasPalette = {
  stringLabel: string;
  stringLabelActive: string;
  stringLine: string;
  measureBar: string;
  measureBarEnd: string;
  measureNum: string;
  timeSig: string;
  dur: string;
  durActive: string;
  rest: string;
  fret: string;
  fretActive: string;
  fretMask: string;
  cursorCol: string;
  cursorRow: string;
  cursorBorder: string;
  beatHover: string;
  playback: string;
  selection: string;
  pending: string;
  artic: string;
  palmMute: string;
  chordLabel: string;
  measureBg: string;
  measureAlt: string;
  measureActive: string;
  stringGutter: string;
};

const FALLBACK: TabCanvasPalette = {
  stringLabel: "rgba(203, 213, 225, 0.55)",
  stringLabelActive: "#fb7185",
  stringLine: "rgba(148, 163, 184, 0.35)",
  measureBar: "rgba(148, 163, 184, 0.65)",
  measureBarEnd: "rgba(148, 163, 184, 0.45)",
  measureNum: "rgba(148, 163, 184, 0.5)",
  timeSig: "rgba(251, 113, 133, 0.9)",
  dur: "rgba(148, 163, 184, 0.45)",
  durActive: "#fb7185",
  rest: "rgba(148, 163, 184, 0.7)",
  fret: "rgba(241, 245, 249, 0.94)",
  fretActive: "#fb7185",
  fretMask: "rgba(10, 15, 26, 0.97)",
  cursorCol: "rgba(225, 29, 72, 0.16)",
  cursorRow: "rgba(225, 29, 72, 0.34)",
  cursorBorder: "rgba(251, 113, 133, 0.95)",
  beatHover: "rgba(225, 29, 72, 0.06)",
  playback: "rgba(52, 211, 153, 0.24)",
  selection: "rgba(225, 29, 72, 0.18)",
  pending: "#eab308",
  artic: "rgba(134, 239, 172, 0.92)",
  palmMute: "rgba(167, 139, 250, 0.88)",
  chordLabel: "rgba(56, 189, 248, 0.95)",
  measureBg: "transparent",
  measureAlt: "rgba(225, 29, 72, 0.04)",
  measureActive: "rgba(225, 29, 72, 0.12)",
  stringGutter: "rgba(15, 23, 42, 0.35)",
};

function pick(style: CSSStyleDeclaration, name: string, fallback: string): string {
  const v = style.getPropertyValue(name).trim();
  return v || fallback;
}

/** Resolve palette from the canvas panel (inherits theme tokens). */
export function readTabCanvasPalette(root?: Element | null): TabCanvasPalette {
  const el = root ?? document.getElementById("tab-canvas-editor") ?? document.body;
  const s = getComputedStyle(el);
  return {
    stringLabel: pick(s, "--tab-canvas-string-label", FALLBACK.stringLabel),
    stringLabelActive: pick(s, "--tab-canvas-string-label-active", FALLBACK.stringLabelActive),
    stringLine: pick(s, "--tab-canvas-string-line", FALLBACK.stringLine),
    measureBar: pick(s, "--tab-canvas-measure-bar", FALLBACK.measureBar),
    measureBarEnd: pick(s, "--tab-canvas-measure-bar-end", FALLBACK.measureBarEnd),
    measureNum: pick(s, "--tab-canvas-measure-num", FALLBACK.measureNum),
    timeSig: pick(s, "--tab-canvas-time-sig", FALLBACK.timeSig),
    dur: pick(s, "--tab-canvas-dur", FALLBACK.dur),
    durActive: pick(s, "--tab-canvas-dur-active", FALLBACK.durActive),
    rest: pick(s, "--tab-canvas-rest", FALLBACK.rest),
    fret: pick(s, "--tab-canvas-fret", FALLBACK.fret),
    fretActive: pick(s, "--tab-canvas-fret-active", FALLBACK.fretActive),
    fretMask: pick(s, "--tab-canvas-fret-mask", FALLBACK.fretMask),
    cursorCol: pick(s, "--tab-canvas-cursor-col", FALLBACK.cursorCol),
    cursorRow: pick(s, "--tab-canvas-cursor-row", FALLBACK.cursorRow),
    cursorBorder: pick(s, "--tab-canvas-cursor-border", FALLBACK.cursorBorder),
    beatHover: pick(s, "--tab-canvas-beat-hover", FALLBACK.beatHover),
    playback: pick(s, "--tab-canvas-playback", FALLBACK.playback),
    selection: pick(s, "--tab-canvas-selection", FALLBACK.selection),
    pending: pick(s, "--tab-canvas-pending", FALLBACK.pending),
    artic: pick(s, "--tab-canvas-artic", FALLBACK.artic),
    palmMute: pick(s, "--tab-canvas-palm-mute", FALLBACK.palmMute),
    chordLabel: pick(s, "--tab-canvas-chord-label", FALLBACK.chordLabel),
    measureBg: pick(s, "--tab-canvas-measure-bg", FALLBACK.measureBg),
    measureAlt: pick(s, "--tab-canvas-measure-alt", FALLBACK.measureAlt),
    measureActive: pick(s, "--tab-canvas-measure-active", FALLBACK.measureActive),
    stringGutter: pick(s, "--tab-canvas-string-gutter", FALLBACK.stringGutter),
  };
}
