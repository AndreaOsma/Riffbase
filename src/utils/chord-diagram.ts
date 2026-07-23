import type { ChordShape } from "./chord-library";

const STRINGS = 6;
const FRETS_SHOWN = 5;

export function drawChordDiagram(
  canvas: HTMLCanvasElement,
  chord: ChordShape,
  opts: { width?: number; height?: number; dark?: boolean } = {}
): void {
  const W = opts.width ?? 110;
  const H = opts.height ?? 130;
  canvas.width = W;
  canvas.height = H;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const bg = opts.dark !== false ? "#1a1a2e" : "#fff";
  const fg = opts.dark !== false ? "#e0e0e0" : "#111";
  const accent = "#d472a8";
  const mutedColor = "#666";

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const padL = 18, padT = 28, padR = 10, padB = 12;
  const gridW = W - padL - padR;
  const gridH = H - padT - padB;
  const stringSpacing = gridW / (STRINGS - 1);
  const fretSpacing = gridH / FRETS_SHOWN;

  // Chord name
  ctx.fillStyle = accent;
  ctx.font = `bold 13px ui-monospace, monospace`;
  ctx.textAlign = "center";
  ctx.fillText(chord.name, W / 2, 14);

  // Fret position label
  if (chord.baseFret > 1) {
    ctx.fillStyle = fg;
    ctx.font = `10px ui-monospace, monospace`;
    ctx.textAlign = "left";
    ctx.fillText(`${chord.baseFret}fr`, 1, padT + fretSpacing / 2 + 4);
  }

  // Nut (thick top bar only at open position)
  if (chord.baseFret === 1) {
    ctx.fillStyle = fg;
    ctx.fillRect(padL, padT - 3, gridW, 4);
  }

  // Fret lines
  ctx.strokeStyle = opts.dark !== false ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.15)";
  ctx.lineWidth = 1;
  for (let f = 0; f <= FRETS_SHOWN; f++) {
    const y = padT + f * fretSpacing;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + gridW, y);
    ctx.stroke();
  }

  // String lines
  ctx.strokeStyle = opts.dark !== false ? "rgba(255,255,255,0.3)" : "rgba(0,0,0,0.4)";
  ctx.lineWidth = 1.2;
  for (let s = 0; s < STRINGS; s++) {
    const x = padL + s * stringSpacing;
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + gridH);
    ctx.stroke();
  }

  // Dots and markers
  // chord.frets: [e, B, G, D, A, E] → string index 0 = high e, 5 = low E
  for (let s = 0; s < STRINGS; s++) {
    const fret = chord.frets[s];
    const x = padL + s * stringSpacing;

    if (fret === -1) {
      // Muted
      ctx.fillStyle = mutedColor;
      ctx.font = "bold 11px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("×", x, padT - 5);
    } else if (fret === 0) {
      // Open
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, padT - 6, 4, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      // Fretted dot
      const relFret = fret - chord.baseFret + 1;
      if (relFret >= 1 && relFret <= FRETS_SHOWN) {
        const dotY = padT + (relFret - 0.5) * fretSpacing;
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.arc(x, dotY, Math.min(stringSpacing, fretSpacing) * 0.38, 0, Math.PI * 2);
        ctx.fill();
        // Fret number inside dot
        ctx.fillStyle = "#fff";
        ctx.font = `bold 8px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(fret), x, dotY);
        ctx.textBaseline = "alphabetic";
      }
    }
  }
}
