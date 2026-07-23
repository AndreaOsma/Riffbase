/**
 * Generates a minimal empty-score MusicXML template.
 */

import { escapeXml } from "./xml-utils";

/**
 * Minimal blank score: one empty 4/4 measure, treble clef.
 */
export function templateBlank(title: string): string {
  const t = escapeXml(title || "Sin título");
  return `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <work><work-title>${t}</work-title></work>
  <part-list>
    <score-part id="P1"><part-name>${t}</part-name></score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <key><fifths>0</fifths></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <note>
        <rest/><duration>4</duration><voice>1</voice><type>whole</type>
      </note>
    </measure>
  </part>
</score-partwise>`;
}
