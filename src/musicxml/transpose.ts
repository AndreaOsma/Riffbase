/**
 * Transposes a MusicXML document by a semitone delta.
 */

import { midiToPitch, pitchToMidi } from "./pitch";
import { parseMusicXml } from "./xml-utils";

/**
 * Transposes a MusicXML score by N semitones (positive or negative).
 * Returns serialized XML; if `semitones === 0`, returns the input unchanged.
 */
export function transposeXml(xml: string, semitones: number): string {
  if (!semitones) return xml;
  const doc = parseMusicXml(xml);
  const notes = Array.from(doc.getElementsByTagName("note"));
  notes.forEach((note) => {
    const pitch = note.getElementsByTagName("pitch")[0];
    if (!pitch) return;
    const stepEl = pitch.getElementsByTagName("step")[0];
    const octaveEl = pitch.getElementsByTagName("octave")[0];
    if (!stepEl || !octaveEl) return;
    const alterEl = pitch.getElementsByTagName("alter")[0];
    const step = (stepEl.textContent || "C").trim().toUpperCase();
    const alter = Number((alterEl?.textContent || "0").trim()) || 0;
    const octave = Number((octaveEl.textContent || "4").trim()) || 4;
    const next = midiToPitch(pitchToMidi(step, alter, octave) + semitones);
    stepEl.textContent = next.step;
    octaveEl.textContent = String(next.octave);
    if (next.alter === 0) {
      if (alterEl) alterEl.remove();
    } else if (alterEl) {
      alterEl.textContent = String(next.alter);
    } else {
      const a = doc.createElement("alter");
      a.textContent = String(next.alter);
      stepEl.insertAdjacentElement("afterend", a);
    }
  });
  return new XMLSerializer().serializeToString(doc);
}
