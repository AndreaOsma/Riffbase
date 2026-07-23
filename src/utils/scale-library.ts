/**
 * Guitar scale library — fretboard note positions.
 * Standard tuning: E2 A2 D3 G3 B3 E4 (strings 6→1)
 */

export interface FretboardNote {
  string: number; // 1 = high e, 6 = low E
  fret: number;
  isRoot: boolean;
}

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const NOTE_NAMES_FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

// Standard tuning open note MIDI values (E2=40, A2=45, D3=50, G3=55, B3=59, E4=64)
const OPEN_NOTES = [40, 45, 50, 55, 59, 64]; // low E to high e
// String 1 = high e (index 5), String 6 = low E (index 0)

const SCALES: Record<string, { name: string; intervals: number[] }> = {
  major:       { name: "Major",           intervals: [0,2,4,5,7,9,11] },
  minor:       { name: "Minor (natural)", intervals: [0,2,3,5,7,8,10] },
  pentatonicMinor: { name: "Pentatonic minor", intervals: [0,3,5,7,10] },
  pentatonicMajor: { name: "Pentatonic major", intervals: [0,2,4,7,9] },
  blues:       { name: "Blues",           intervals: [0,3,5,6,7,10] },
  dorian:      { name: "Dorian",          intervals: [0,2,3,5,7,9,10] },
  mixolydian:  { name: "Mixolydian",      intervals: [0,2,4,5,7,9,10] },
  phrygian:    { name: "Phrygian",        intervals: [0,1,3,5,7,8,10] },
  lydian:      { name: "Lydian",          intervals: [0,2,4,6,7,9,11] },
  harmonicMinor: { name: "Harmonic minor", intervals: [0,2,3,5,7,8,11] },
};

export const SCALE_TYPES = Object.entries(SCALES).map(([id, s]) => ({ id, name: s.name }));

function noteNameToMidi(name: string): number {
  const idx = NOTE_NAMES.indexOf(name) !== -1
    ? NOTE_NAMES.indexOf(name)
    : NOTE_NAMES_FLAT.indexOf(name);
  return idx === -1 ? 0 : idx;
}

export function getScalePositions(
  keyName: string,
  scaleType: string,
  fretMin = 0,
  fretMax = 14
): FretboardNote[] {
  const scale = SCALES[scaleType];
  if (!scale) return [];
  const rootMidi = noteNameToMidi(keyName);
  const scaleNotes = new Set(scale.intervals.map((i) => (rootMidi + i) % 12));

  const notes: FretboardNote[] = [];

  for (let strIdx = 0; strIdx < 6; strIdx++) {
    const openMidi = OPEN_NOTES[strIdx];
    const stringNum = 6 - strIdx; // 6=low E, 1=high e

    for (let fret = fretMin; fret <= fretMax; fret++) {
      const midi = openMidi + fret;
      const noteClass = midi % 12;
      if (scaleNotes.has(noteClass)) {
        notes.push({
          string: stringNum,
          fret,
          isRoot: noteClass === rootMidi % 12,
        });
      }
    }
  }

  return notes;
}

export function drawFretboard(
  canvas: HTMLCanvasElement,
  notes: FretboardNote[],
  opts: { fretMin?: number; fretMax?: number; dark?: boolean } = {}
): void {
  const fretMin = opts.fretMin ?? 0;
  const fretMax = opts.fretMax ?? 14;
  const FRETS = fretMax - fretMin + 1;
  const STRINGS = 6;

  const W = Math.max(300, FRETS * 36 + 40);
  const H = 130;
  canvas.width = W;
  canvas.height = H;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const bg = opts.dark !== false ? "#1a1a2e" : "#fff";
  const fg = opts.dark !== false ? "rgba(255,255,255,0.2)" : "rgba(0,0,0,0.2)";
  const rootColor = "#d472a8";
  const noteColor = opts.dark !== false ? "#a8d8ea" : "#1976d2";

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const padL = 30, padT = 12, padR = 12, padB = 20;
  const gridW = W - padL - padR;
  const gridH = H - padT - padB;
  const fretSpacing = gridW / FRETS;
  const stringSpacing = gridH / (STRINGS - 1);

  // Nut
  if (fretMin === 0) {
    ctx.fillStyle = opts.dark !== false ? "rgba(255,255,255,0.5)" : "#333";
    ctx.fillRect(padL, padT, 3, gridH);
  }

  // Fret lines + numbers
  ctx.strokeStyle = fg;
  ctx.lineWidth = 1;
  ctx.fillStyle = opts.dark !== false ? "rgba(255,255,255,0.35)" : "#666";
  ctx.font = "9px ui-monospace, monospace";
  ctx.textAlign = "center";
  for (let f = 0; f <= FRETS; f++) {
    const x = padL + f * fretSpacing;
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + gridH);
    ctx.stroke();
    if (f < FRETS) {
      ctx.fillText(String(fretMin + f), x + fretSpacing / 2, H - 4);
    }
  }

  // String lines
  ctx.lineWidth = 1.2;
  for (let s = 0; s < STRINGS; s++) {
    const y = padT + s * stringSpacing;
    ctx.strokeStyle = opts.dark !== false ? `rgba(255,255,255,${0.15 + s * 0.07})` : `rgba(0,0,0,${0.2 + s * 0.07})`;
    ctx.lineWidth = 0.8 + s * 0.2;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + gridW, y);
    ctx.stroke();
  }

  // Fretboard markers (3, 5, 7, 9, 12...)
  const markers = [3, 5, 7, 9, 12, 15, 17, 19, 21];
  ctx.fillStyle = opts.dark !== false ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.06)";
  for (const m of markers) {
    if (m >= fretMin && m < fretMax) {
      const x = padL + (m - fretMin + 0.5) * fretSpacing;
      const cy = padT + gridH / 2;
      ctx.beginPath();
      ctx.arc(x, cy, stringSpacing * 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Draw notes
  for (const note of notes) {
    // string: 6=low E=top, 1=high e=bottom
    const strIdx = 6 - note.string; // 0=low E, 5=high e
    if (note.fret < fretMin || note.fret > fretMax) continue;
    const x = padL + (note.fret - fretMin + 0.5) * fretSpacing;
    const y = padT + strIdx * stringSpacing;
    const r = Math.min(fretSpacing, stringSpacing) * 0.38;
    ctx.fillStyle = note.isRoot ? rootColor : noteColor;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
}
