/**
 * TuxGuitar .tg → tab-canvas-v1 (gzip+xml; best-effort).
 */

import { t } from "../i18n";
import {
  normalizeTabData,
  type TabBeat,
  type TabData,
  type TabDur,
  type TabMeasure,
  type TabTrack,
} from "./tab-data";

const TG_QUARTER = 960;

function elementsLocal(parent: ParentNode, local: string): Element[] {
  const want = local.toLowerCase();
  return Array.from(parent.getElementsByTagName("*")).filter(
    (el) => el.localName.toLowerCase() === want,
  );
}

function firstLocal(parent: ParentNode, local: string): Element | null {
  return elementsLocal(parent, local)[0] ?? null;
}

function tgDurationToTabDur(duration: number): TabDur {
  const q = duration / TG_QUARTER;
  if (q >= 3.5) return "w";
  if (q >= 2.5) return "h";
  if (q >= 1.25) return "q";
  if (q >= 0.6) return "e";
  if (q >= 0.3) return "s";
  if (q >= 0.15) return "t";
  return "f";
}

function beatDuration(el: Element): number {
  const attr = el.getAttribute("duration");
  if (attr) return Number(attr) || TG_QUARTER;
  const child = firstLocal(el, "duration");
  if (child?.textContent) return Number(child.textContent) || TG_QUARTER;
  return TG_QUARTER;
}

function trackInstrument(name: string): string {
  const n = name.toLowerCase();
  if (/bass|bajo/.test(n)) return "bass";
  if (/drum|bater/.test(n)) return "drums";
  if (/key|piano|tecl/.test(n)) return "keyboard";
  return "guitar";
}

function stringCount(trackEl: Element): number {
  const strings = elementsLocal(trackEl, "string");
  if (strings.length) return strings.length;
  return 6;
}

function parseBeat(beatEl: Element, nStr: number): TabBeat {
  const dur = tgDurationToTabDur(beatDuration(beatEl));
  const notes: Array<number | null> = Array(nStr).fill(null);
  const noteEls = elementsLocal(beatEl, "note");
  let any = false;
  for (const noteEl of noteEls) {
    const str = Number(noteEl.getAttribute("string") || "1") - 1;
    const fret = Number(noteEl.getAttribute("value") ?? noteEl.getAttribute("fret") ?? "0");
    if (str >= 0 && str < nStr) {
      notes[str] = Number.isFinite(fret) ? fret : 0;
      any = true;
    }
  }
  const restAttr = beatEl.getAttribute("rest");
  const rest = restAttr === "true" || (!any && noteEls.length === 0);
  return { dur, notes, rest: rest || !any };
}

function parseMeasure(measureEl: Element, nStr: number): TabMeasure {
  const beats: TabBeat[] = [];
  for (const beatEl of elementsLocal(measureEl, "beat")) {
    beats.push(parseBeat(beatEl, nStr));
  }
  if (!beats.length) beats.push({ dur: "q", notes: Array(nStr).fill(null), rest: true });
  const tsEl = firstLocal(measureEl, "timeSignature");
  if (tsEl) {
    const num = Number(tsEl.getAttribute("numerator") || tsEl.getAttribute("beats") || "4");
    const den = Number(tsEl.getAttribute("denominator") || tsEl.getAttribute("beatType") || "4");
    if (num > 0 && den > 0) return { beats, ts: [num, den] as [number, number] };
  }
  return { beats };
}

function parseTrack(trackEl: Element, index: number): TabTrack {
  const name =
    firstLocal(trackEl, "name")?.textContent?.trim() ||
    trackEl.getAttribute("name") ||
    `Track ${index + 1}`;
  const nStr = stringCount(trackEl);
  const measures: TabMeasure[] = [];
  for (const measureEl of elementsLocal(trackEl, "measure")) {
    measures.push(parseMeasure(measureEl, nStr));
  }
  if (!measures.length) {
    measures.push({ beats: [{ dur: "q", notes: Array(nStr).fill(null), rest: true }] });
  }
  return {
    name,
    instrument: trackInstrument(name),
    measures,
  };
}

export async function decompressTgBytes(bytes: Uint8Array): Promise<string> {
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return await new Response(stream).text();
  }
  return new TextDecoder().decode(bytes);
}

export function buildTabDataFromTuxGuitarXml(xml: string): TabData {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  if (doc.querySelector("parsererror")) throw new Error(t("tabImportTgInvalid"));

  const root = doc.documentElement;
  const trackEls = elementsLocal(root, "track");
  if (!trackEls.length) throw new Error(t("tabImportTgNoTracks"));

  const tracks = trackEls.map((el, i) => parseTrack(el, i));
  const first = tracks[0];
  return normalizeTabData({
    format: "tab-canvas-v1",
    instrument: first.instrument,
    tracks,
    activeTrack: 0,
    measures: first.measures,
  });
}

export async function buildTabDataFromTuxGuitarBytes(bytes: Uint8Array): Promise<TabData> {
  if (bytes.length >= 2 && bytes[0] === 0x1b && bytes[1] === 0x00) {
    throw new Error(t("tabImportTgLegacyBinary"));
  }
  const xml = await decompressTgBytes(bytes);
  if (!xml.includes("<")) throw new Error(t("tabImportTgInvalid"));
  return buildTabDataFromTuxGuitarXml(xml);
}
