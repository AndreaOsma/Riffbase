/**
 * Guitar chord library — fretboard fingerings for common chord shapes.
 *
 * Format: [e, B, G, D, A, E] (high to low, standard tuning)
 * -1 = muted (x), 0 = open, 1-20 = fret number
 * baseFret: the lowest numbered fret shown (1 = open position)
 */

export interface ChordShape {
  name: string;
  frets: [number, number, number, number, number, number]; // e B G D A E
  fingers?: [number, number, number, number, number, number]; // 0=none, 1-4=finger
  baseFret: number;
}

const SHAPES: ChordShape[] = [
  // === OPEN POSITION ===
  // C
  { name: "C",     frets: [0,1,0,2,3,-1], fingers: [0,1,0,2,3,0], baseFret: 1 },
  { name: "Cm",    frets: [3,4,5,5,3,-1], fingers: [1,1,2,3,1,0], baseFret: 3 },
  { name: "C7",    frets: [0,1,3,2,3,-1], fingers: [0,1,3,2,3,0], baseFret: 1 },
  { name: "Cmaj7", frets: [0,0,0,2,3,-1], fingers: [0,0,0,1,2,0], baseFret: 1 },
  { name: "Cm7",   frets: [3,4,3,5,3,-1], fingers: [1,2,1,4,1,0], baseFret: 3 },
  { name: "Cdim",  frets: [2,1,2,1,-1,-1], fingers: [2,1,3,1,0,0], baseFret: 1 },
  { name: "Caug",  frets: [1,1,0,3,3,-1], fingers: [1,1,0,3,4,0], baseFret: 1 },
  { name: "Csus2", frets: [3,3,0,0,3,-1], fingers: [3,4,0,0,2,0], baseFret: 1 },
  { name: "Csus4", frets: [1,1,0,3,3,-1], fingers: [1,1,0,3,4,0], baseFret: 1 },
  { name: "Cm7b5", frets: [2,4,3,4,-1,-1], fingers: [1,3,2,4,0,0], baseFret: 3 },

  // D
  { name: "D",     frets: [2,3,2,0,-1,-1], fingers: [1,3,2,0,0,0], baseFret: 1 },
  { name: "Dm",    frets: [1,3,2,0,-1,-1], fingers: [1,3,2,0,0,0], baseFret: 1 },
  { name: "D7",    frets: [2,1,2,0,-1,-1], fingers: [2,1,3,0,0,0], baseFret: 1 },
  { name: "Dmaj7", frets: [2,2,2,0,-1,-1], fingers: [1,2,3,0,0,0], baseFret: 1 },
  { name: "Dm7",   frets: [1,1,2,0,-1,-1], fingers: [1,1,2,0,0,0], baseFret: 1 },
  { name: "Ddim",  frets: [1,0,1,0,-1,-1], fingers: [1,0,2,0,0,0], baseFret: 1 },
  { name: "Daug",  frets: [2,3,2,1,-1,-1], fingers: [1,4,3,2,0,0], baseFret: 1 },
  { name: "Dsus2", frets: [0,3,2,0,-1,-1], fingers: [0,3,2,0,0,0], baseFret: 1 },
  { name: "Dsus4", frets: [3,3,2,0,-1,-1], fingers: [3,4,2,0,0,0], baseFret: 1 },
  { name: "Dm7b5", frets: [1,1,2,1,-1,-1], fingers: [1,1,2,1,0,0], baseFret: 1 },

  // E
  { name: "E",     frets: [0,0,1,2,2,0], fingers: [0,0,1,3,2,0], baseFret: 1 },
  { name: "Em",    frets: [0,0,0,2,2,0], fingers: [0,0,0,2,1,0], baseFret: 1 },
  { name: "E7",    frets: [0,3,1,2,2,0], fingers: [0,3,1,2,2,0], baseFret: 1 },
  { name: "Emaj7", frets: [0,0,1,1,2,0], fingers: [0,0,1,2,3,0], baseFret: 1 },
  { name: "Em7",   frets: [0,3,0,2,2,0], fingers: [0,3,0,2,1,0], baseFret: 1 },
  { name: "Edim",  frets: [0,0,2,1,-1,-1], fingers: [0,0,2,1,0,0], baseFret: 1 },
  { name: "Eaug",  frets: [0,1,1,2,2,0], fingers: [0,1,1,2,2,0], baseFret: 1 },
  { name: "Esus2", frets: [0,0,4,2,2,0], fingers: [0,0,4,2,1,0], baseFret: 1 },
  { name: "Esus4", frets: [0,0,2,2,2,0], fingers: [0,0,2,3,4,0], baseFret: 1 },
  { name: "Em7b5", frets: [0,3,0,1,2,0], fingers: [0,3,0,1,2,0], baseFret: 1 },

  // F
  { name: "F",     frets: [1,1,2,3,3,1], fingers: [1,1,2,4,3,1], baseFret: 1 },
  { name: "Fm",    frets: [1,1,1,3,3,1], fingers: [1,1,1,3,4,1], baseFret: 1 },
  { name: "F7",    frets: [1,1,2,1,3,1], fingers: [1,1,2,1,3,1], baseFret: 1 },
  { name: "Fmaj7", frets: [0,1,2,3,3,1], fingers: [0,1,2,4,3,1], baseFret: 1 },
  { name: "Fm7",   frets: [1,1,1,1,3,1], fingers: [1,1,1,1,3,1], baseFret: 1 },
  { name: "Fdim",  frets: [0,0,1,2,2,1], fingers: [0,0,1,3,2,1], baseFret: 1 },
  { name: "Faug",  frets: [2,1,2,3,-1,-1], fingers: [3,1,2,4,0,0], baseFret: 1 },
  { name: "Fsus2", frets: [1,1,3,3,3,1], fingers: [1,1,3,4,4,1], baseFret: 1 },
  { name: "Fsus4", frets: [1,1,3,3,3,1], fingers: [1,1,3,4,4,1], baseFret: 1 },
  { name: "Fm7b5", frets: [4,4,4,5,-1,-1], fingers: [1,1,1,2,0,0], baseFret: 4 },

  // G
  { name: "G",     frets: [3,0,0,0,2,3], fingers: [4,0,0,0,1,3], baseFret: 1 },
  { name: "Gm",    frets: [3,3,3,5,5,3], fingers: [1,1,1,3,4,1], baseFret: 3 },
  { name: "G7",    frets: [1,0,0,0,2,3], fingers: [1,0,0,0,2,3], baseFret: 1 },
  { name: "Gmaj7", frets: [2,0,0,0,2,3], fingers: [2,0,0,0,1,3], baseFret: 1 },
  { name: "Gm7",   frets: [3,3,3,3,5,3], fingers: [1,1,1,1,4,1], baseFret: 3 },
  { name: "Gdim",  frets: [2,1,2,1,-1,-1], fingers: [2,1,3,1,0,0], baseFret: 3 },
  { name: "Gaug",  frets: [3,0,0,1,2,3], fingers: [4,0,0,1,2,3], baseFret: 1 },
  { name: "Gsus2", frets: [3,0,0,0,3,3], fingers: [3,0,0,0,2,4], baseFret: 1 },
  { name: "Gsus4", frets: [3,1,0,0,2,3], fingers: [4,1,0,0,2,3], baseFret: 1 },
  { name: "Gm7b5", frets: [3,3,4,3,-1,-1], fingers: [1,1,2,1,0,0], baseFret: 3 },

  // A
  { name: "A",     frets: [0,2,2,2,0,-1], fingers: [0,2,3,4,0,0], baseFret: 1 },
  { name: "Am",    frets: [0,1,2,2,0,-1], fingers: [0,1,2,3,0,0], baseFret: 1 },
  { name: "A7",    frets: [0,2,0,2,0,-1], fingers: [0,2,0,3,0,0], baseFret: 1 },
  { name: "Amaj7", frets: [0,1,2,1,0,-1], fingers: [0,1,2,1,0,0], baseFret: 1 },
  { name: "Am7",   frets: [0,1,0,2,0,-1], fingers: [0,1,0,2,0,0], baseFret: 1 },
  { name: "Adim",  frets: [0,1,2,1,0,-1], fingers: [0,1,3,2,0,0], baseFret: 1 },
  { name: "Aaug",  frets: [1,2,2,2,0,-1], fingers: [1,2,3,4,0,0], baseFret: 1 },
  { name: "Asus2", frets: [0,0,2,2,0,-1], fingers: [0,0,2,3,0,0], baseFret: 1 },
  { name: "Asus4", frets: [0,3,2,2,0,-1], fingers: [0,4,2,1,0,0], baseFret: 1 },
  { name: "Am7b5", frets: [0,1,2,1,0,-1], fingers: [0,1,3,2,0,0], baseFret: 1 },

  // B
  { name: "B",     frets: [2,4,4,4,2,-1], fingers: [1,3,4,4,1,0], baseFret: 2 },
  { name: "Bm",    frets: [2,3,4,4,2,-1], fingers: [1,2,3,4,1,0], baseFret: 2 },
  { name: "B7",    frets: [2,4,2,4,2,-1], fingers: [1,3,1,4,1,0], baseFret: 2 },
  { name: "Bmaj7", frets: [2,3,4,3,2,-1], fingers: [1,2,4,3,1,0], baseFret: 2 },
  { name: "Bm7",   frets: [2,3,2,4,2,-1], fingers: [1,2,1,4,1,0], baseFret: 2 },
  { name: "Bdim",  frets: [2,0,0,1,2,-1], fingers: [2,0,0,1,3,0], baseFret: 1 },
  { name: "Baug",  frets: [3,4,4,4,2,-1], fingers: [2,3,4,4,1,0], baseFret: 2 },
  { name: "Bsus2", frets: [2,2,4,4,2,-1], fingers: [1,1,3,4,1,0], baseFret: 2 },
  { name: "Bsus4", frets: [2,5,4,4,2,-1], fingers: [1,4,3,3,1,0], baseFret: 2 },
  { name: "Bm7b5", frets: [2,3,2,3,2,-1], fingers: [1,2,1,3,1,0], baseFret: 2 },

  // === BARRE POSITIONS for remaining chromatic notes ===
  // C# / Db
  { name: "C#",    frets: [4,6,6,6,4,4], fingers: [1,3,4,4,1,1], baseFret: 4 },
  { name: "C#m",   frets: [4,5,6,6,4,4], fingers: [1,2,3,4,1,1], baseFret: 4 },
  { name: "C#7",   frets: [4,6,4,6,4,4], fingers: [1,3,1,4,1,1], baseFret: 4 },
  { name: "C#maj7",frets: [4,5,6,5,4,4], fingers: [1,2,4,3,1,1], baseFret: 4 },
  { name: "C#m7",  frets: [4,5,4,6,4,4], fingers: [1,2,1,4,1,1], baseFret: 4 },
  { name: "C#dim", frets: [3,2,3,2,-1,-1], fingers: [2,1,3,1,0,0], baseFret: 3 },
  { name: "C#aug", frets: [2,2,1,4,4,-1], fingers: [2,2,1,4,3,0], baseFret: 1 },
  { name: "C#m7b5",frets: [4,5,4,5,-1,-1], fingers: [1,2,1,3,0,0], baseFret: 4 },

  // D# / Eb
  { name: "Eb",    frets: [3,4,5,5,6,3], fingers: [1,2,3,4,4,1], baseFret: 3 },
  { name: "Ebm",   frets: [3,4,4,6,6,3], fingers: [1,2,2,4,4,1], baseFret: 3 },
  { name: "Eb7",   frets: [3,3,5,3,6,3], fingers: [1,1,3,1,4,1], baseFret: 3 },
  { name: "Ebmaj7",frets: [3,4,5,4,6,3], fingers: [1,2,4,3,4,1], baseFret: 3 },
  { name: "Ebm7",  frets: [3,4,3,6,6,3], fingers: [1,2,1,4,4,1], baseFret: 3 },
  { name: "Ebdim", frets: [4,3,4,3,-1,-1], fingers: [2,1,3,1,0,0], baseFret: 3 },
  { name: "Ebaug", frets: [3,4,4,3,6,3], fingers: [1,3,4,2,4,1], baseFret: 3 },

  // F# / Gb
  { name: "F#",    frets: [2,2,3,4,4,2], fingers: [1,1,2,4,3,1], baseFret: 2 },
  { name: "F#m",   frets: [2,2,2,4,4,2], fingers: [1,1,1,3,4,1], baseFret: 2 },
  { name: "F#7",   frets: [2,2,3,2,4,2], fingers: [1,1,2,1,3,1], baseFret: 2 },
  { name: "F#maj7",frets: [2,2,3,3,4,2], fingers: [1,1,2,3,4,1], baseFret: 2 },
  { name: "F#m7",  frets: [2,2,2,2,4,2], fingers: [1,1,1,1,3,1], baseFret: 2 },
  { name: "F#dim", frets: [1,0,1,0,-1,-1], fingers: [2,0,3,0,0,0], baseFret: 1 },
  { name: "F#aug", frets: [3,2,3,4,-1,-1], fingers: [3,1,2,4,0,0], baseFret: 2 },
  { name: "F#m7b5",frets: [2,2,3,2,-1,-1], fingers: [1,1,2,1,0,0], baseFret: 2 },

  // G# / Ab
  { name: "Ab",    frets: [4,4,5,6,6,4], fingers: [1,1,2,4,3,1], baseFret: 4 },
  { name: "Abm",   frets: [4,4,4,6,6,4], fingers: [1,1,1,3,4,1], baseFret: 4 },
  { name: "Ab7",   frets: [4,4,5,4,6,4], fingers: [1,1,2,1,3,1], baseFret: 4 },
  { name: "Abmaj7",frets: [4,4,5,5,6,4], fingers: [1,1,2,3,4,1], baseFret: 4 },
  { name: "Abm7",  frets: [4,4,4,4,6,4], fingers: [1,1,1,1,3,1], baseFret: 4 },
  { name: "Abdim", frets: [3,2,3,2,-1,-1], fingers: [2,1,3,1,0,0], baseFret: 4 },
  { name: "Abaug", frets: [4,4,5,4,6,4], fingers: [1,2,3,1,4,1], baseFret: 4 },

  // A# / Bb
  { name: "Bb",    frets: [1,3,3,3,1,-1], fingers: [1,3,4,4,1,0], baseFret: 1 },
  { name: "Bbm",   frets: [1,2,3,3,1,-1], fingers: [1,2,3,4,1,0], baseFret: 1 },
  { name: "Bb7",   frets: [1,3,1,3,1,-1], fingers: [1,3,1,4,1,0], baseFret: 1 },
  { name: "Bbmaj7",frets: [1,2,3,2,1,-1], fingers: [1,2,4,3,1,0], baseFret: 1 },
  { name: "Bbm7",  frets: [1,2,1,3,1,-1], fingers: [1,2,1,4,1,0], baseFret: 1 },
  { name: "Bbdim", frets: [0,1,2,1,0,-1], fingers: [0,1,3,2,0,0], baseFret: 1 },
  { name: "Bbaug", frets: [2,3,3,3,1,-1], fingers: [2,3,4,4,1,0], baseFret: 1 },
  { name: "Bbm7b5",frets: [1,2,1,2,1,-1], fingers: [1,2,1,3,1,0], baseFret: 1 },

  // === Power chords (most common positions) ===
  { name: "C5",    frets: [-1,-1,-1,5,3,-1], fingers: [0,0,0,4,1,0], baseFret: 3 },
  { name: "D5",    frets: [-1,-1,-1,7,5,-1], fingers: [0,0,0,4,1,0], baseFret: 5 },
  { name: "E5",    frets: [-1,-1,-1,2,2,0],  fingers: [0,0,0,2,3,0], baseFret: 1 },
  { name: "F5",    frets: [-1,-1,-1,3,3,1],  fingers: [0,0,0,3,4,1], baseFret: 1 },
  { name: "G5",    frets: [-1,-1,-1,5,5,3],  fingers: [0,0,0,3,4,1], baseFret: 3 },
  { name: "A5",    frets: [-1,-1,-1,2,0,-1],  fingers: [0,0,0,2,0,0], baseFret: 1 },
  { name: "B5",    frets: [-1,-1,-1,4,2,-1],  fingers: [0,0,0,3,1,0], baseFret: 2 },
];

/** Search chords by name (case-insensitive substring match). */
export function searchChords(query: string): ChordShape[] {
  if (!query.trim()) return SHAPES.slice(0, 20);
  const q = query.trim().toLowerCase();
  return SHAPES.filter((c) => c.name.toLowerCase().includes(q)).slice(0, 12);
}

export function getChord(name: string): ChordShape | undefined {
  return SHAPES.find((c) => c.name.toLowerCase() === name.toLowerCase());
}
