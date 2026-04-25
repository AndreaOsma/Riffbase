/**
 * Builds simple 4/4 MusicXML from a linear list of quick rehearsal events.
 */

import { midiToPitch } from "./pitch";
import { escapeXml } from "./xml-utils";

export type QuickDurationType = "eighth" | "quarter" | "half" | "whole";

export type QuickDuration = {
  name: string;
  divisions: number;
  type: QuickDurationType;
};

export type QuickEvent = {
  midi: number | null;
  duration: QuickDuration;
};

export const QUICK_DURATIONS: Record<string, QuickDuration> = {
  "1": { name: "Corchea", divisions: 2, type: "eighth" },
  "2": { name: "Negra", divisions: 4, type: "quarter" },
  "3": { name: "Blanca", divisions: 8, type: "half" },
  "4": { name: "Redonda", divisions: 16, type: "whole" },
};

function durationTypeForDivisions(chunk: number): QuickDurationType {
  if (chunk >= 16) return "whole";
  if (chunk >= 8) return "half";
  if (chunk >= 4) return "quarter";
  return "eighth";
}

/**
 * Turns a linear sequence of quick events (notes or rests) into 4/4 MusicXML,
 * splitting measures automatically when a bar is full.
 */
export function quickEventsToMusicXml(title: string, events: QuickEvent[]): string {
  const divisions = 4;
  const beats = 4;
  const measureCapacity = divisions * beats;
  const safeEvents: QuickEvent[] = events.length
    ? events
    : [{ midi: null, duration: QUICK_DURATIONS["4"] }];

  const measures: string[] = [];
  let currentMeasure = 1;
  let used = 0;
  let notesXml = "";

  const flush = (): void => {
    const attrs =
      currentMeasure === 1
        ? `<attributes><divisions>${divisions}</divisions><key><fifths>0</fifths></key><time><beats>${beats}</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>`
        : "";
    measures.push(`<measure number="${currentMeasure}">${attrs}${notesXml}</measure>`);
    currentMeasure += 1;
    used = 0;
    notesXml = "";
  };

  safeEvents.forEach((ev) => {
    let remain = ev.duration.divisions;
    while (remain > 0) {
      const free = measureCapacity - used;
      if (free <= 0) {
        flush();
        continue;
      }
      const chunk = Math.min(remain, free);
      const durType = durationTypeForDivisions(chunk);
      if (ev.midi === null) {
        notesXml += `<note><rest/><duration>${chunk}</duration><voice>1</voice><type>${durType}</type></note>`;
      } else {
        const p = midiToPitch(ev.midi);
        const alterXml = p.alter ? `<alter>${p.alter}</alter>` : "";
        notesXml += `<note><pitch><step>${p.step}</step>${alterXml}<octave>${p.octave}</octave></pitch><duration>${chunk}</duration><voice>1</voice><type>${durType}</type></note>`;
      }
      used += chunk;
      remain -= chunk;
      if (used >= measureCapacity) flush();
    }
  });

  if (used > 0 || !measures.length) flush();

  return `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <work><work-title>${escapeXml(title)}</work-title></work>
  <part-list><score-part id="P1"><part-name>${escapeXml(title)}</part-name></score-part></part-list>
  <part id="P1">${measures.join("")}</part>
</score-partwise>`;
}
