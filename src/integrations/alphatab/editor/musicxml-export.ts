/**
 * alphaTab Score → MusicXML 4.0 (score-partwise). alphaTab imports MusicXML but has no
 * exporter; this one covers what the TAB editor produces so files open in MuseScore,
 * OSMD or Guitar Pro with fingering intact:
 *
 * - one part per (non-percussion) track, standard notation + `<technical><string/><fret/>`
 *   on every note and the tuning / capo in `<staff-details>`;
 * - note values, dots, triplets, rests, chords, all voices (`<backup>`);
 * - ties, hammer-on / pull-off, slides, bends, harmonics, vibrato, palm mute, dead /
 *   ghost notes, staccato, accent, tapping;
 * - time / key signatures, tempo changes, repeats, section markers, beat text, chord symbols.
 */

import * as alphaTab from "@coderline/alphatab";

type Score = alphaTab.model.Score;
type Track = alphaTab.model.Track;
type Staff = alphaTab.model.Staff;
type Beat = alphaTab.model.Beat;
type Note = alphaTab.model.Note;

const { model } = alphaTab;

/** alphaTab works in 960 ticks per quarter; MusicXML durations reuse that. */
const DIVISIONS = 960;

const TYPE: Record<number, string> = {
  [-4]: "long", [-2]: "breve", 1: "whole", 2: "half", 4: "quarter", 8: "eighth",
  16: "16th", 32: "32nd", 64: "64th", 128: "128th", 256: "256th",
};
const SHARP_NAMES: Array<[string, number]> = [["C", 0], ["C", 1], ["D", 0], ["D", 1], ["E", 0], ["F", 0], ["F", 1], ["G", 0], ["G", 1], ["A", 0], ["A", 1], ["B", 0]];
const FLAT_NAMES: Array<[string, number]> = [["C", 0], ["D", -1], ["D", 0], ["E", -1], ["E", 0], ["F", 0], ["G", -1], ["G", 0], ["A", -1], ["A", 0], ["B", -1], ["B", 0]];

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function pitchXml(midi: number, preferFlats: boolean, tag = "pitch"): string {
  const [step, alter] = (preferFlats ? FLAT_NAMES : SHARP_NAMES)[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  const prefix = tag === "pitch" ? "" : `${tag}-`;
  return `<${tag}><${prefix || ""}step>${step}</${prefix}step>${alter ? `<${prefix}alter>${alter}</${prefix}alter>` : ""}<${prefix}octave>${octave}</${prefix}octave></${tag}>`;
}

function tuningXml(staff: Staff): string {
  const tuning = staff.tuning;
  if (!staff.isStringed || !tuning.length) return "";
  const n = tuning.length;
  // MusicXML staff-tuning line 1 = lowest string; alphaTab tuning[0] = highest string.
  const lines = tuning
    .map((_, i) => {
      const midi = tuning[n - 1 - i];
      const [step, alter] = SHARP_NAMES[((midi % 12) + 12) % 12];
      return `<staff-tuning line="${i + 1}"><tuning-step>${step}</tuning-step>${alter ? `<tuning-alter>${alter}</tuning-alter>` : ""}<tuning-octave>${Math.floor(midi / 12) - 1}</tuning-octave></staff-tuning>`;
    })
    .join("");
  return `<staff-details><staff-lines>${n}</staff-lines>${lines}${staff.capo ? `<capo>${staff.capo}</capo>` : ""}</staff-details>`;
}

function clefXml(staff: Staff): string {
  // Guitar / bass sound an octave below written pitch.
  const low = Math.min(...(staff.tuning.length ? staff.tuning : [60]));
  if (staff.isStringed && low < 40) return `<clef><sign>F</sign><line>4</line><clef-octave-change>-1</clef-octave-change></clef>`;
  if (staff.isStringed) return `<clef><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef>`;
  return `<clef><sign>G</sign><line>2</line></clef>`;
}

const KIND: Array<[RegExp, string]> = [
  [/^maj7$/i, "major-seventh"], [/^m7b5$/i, "half-diminished"], [/^m7$/i, "minor-seventh"],
  [/^7$/, "dominant"], [/^m(in)?$/i, "minor"], [/^dim7?$/i, "diminished"], [/^aug$|^\+$/i, "augmented"],
  [/^sus2$/i, "suspended-second"], [/^sus4?$/i, "suspended-fourth"], [/^6$/, "major-sixth"],
  [/^m6$/i, "minor-sixth"], [/^9$/, "dominant-ninth"], [/^5$/, "power"], [/^$/, "major"],
];

function harmonyXml(name: string): string {
  const m = /^([A-G])([#b]?)(.*)$/.exec(name.trim());
  if (!m) return "";
  const [, step, acc, rest] = m;
  const kind = KIND.find(([re]) => re.test(rest))?.[1] ?? "major";
  const alter = acc === "#" ? 1 : acc === "b" ? -1 : 0;
  return `<harmony><root><root-step>${step}</root-step>${alter ? `<root-alter>${alter}</root-alter>` : ""}</root><kind text="${esc(rest)}">${kind}</kind></harmony>`;
}

function noteXml(beat: Beat, note: Note | null, opts: {
  chord: boolean; voice: number; staff: Staff; preferFlats: boolean;
}): string {
  const parts: string[] = ["<note>"];
  const grace = beat.graceType !== model.GraceType.None;
  if (grace) parts.push(`<grace${beat.graceType === model.GraceType.OnBeat ? "" : ' slash="yes"'}/>`);
  if (opts.chord) parts.push("<chord/>");
  if (!note) parts.push("<rest/>");
  else parts.push(pitchXml(note.realValueWithoutHarmonic, opts.preferFlats));
  if (!grace) parts.push(`<duration>${Math.max(1, Math.round(beat.playbackDuration))}</duration>`);
  if (note?.isTieDestination) parts.push('<tie type="stop"/>');
  if (note?.isTieOrigin) parts.push('<tie type="start"/>');
  parts.push(`<voice>${opts.voice}</voice>`);
  if (TYPE[beat.duration]) parts.push(`<type>${TYPE[beat.duration]}</type>`);
  for (let i = 0; i < beat.dots; i++) parts.push("<dot/>");
  if (beat.hasTuplet) {
    parts.push(`<time-modification><actual-notes>${beat.tupletNumerator}</actual-notes><normal-notes>${beat.tupletDenominator}</normal-notes></time-modification>`);
  }
  if (note?.isDead) parts.push("<notehead>x</notehead>");
  else if (note?.isGhost) parts.push('<notehead parentheses="yes">normal</notehead>');

  const notations: string[] = [];
  const technical: string[] = [];
  const articulations: string[] = [];
  const ornaments: string[] = [];
  if (note) {
    if (note.isTieDestination) notations.push('<tied type="stop"/>');
    if (note.isTieOrigin) notations.push('<tied type="start"/>');
    if (note.isSlurOrigin && !note.isHammerPullOrigin) notations.push('<slur type="start"/>');
    if (note.slideTarget) notations.push('<slide type="start" line-type="solid"/>');
    if (note.slideOrigin) notations.push('<slide type="stop" line-type="solid"/>');
    if (note.isHammerPullOrigin && note.hammerPullDestination) {
      const pull = note.hammerPullDestination.fret < note.fret;
      technical.push(pull ? '<pull-off type="start">P</pull-off>' : '<hammer-on type="start">H</hammer-on>');
    }
    if (note.isHammerPullDestination && note.hammerPullOrigin) {
      const pull = note.fret < note.hammerPullOrigin.fret;
      technical.push(pull ? '<pull-off type="stop"/>' : '<hammer-on type="stop"/>');
    }
    if (note.harmonicType === model.HarmonicType.Natural) technical.push("<harmonic><natural/></harmonic>");
    else if (note.harmonicType !== model.HarmonicType.None) technical.push("<harmonic><artificial/></harmonic>");
    if (note.hasBend && note.bendPoints?.length) {
      const max = Math.max(...note.bendPoints.map((p) => p.value));
      const last = note.bendPoints[note.bendPoints.length - 1].value;
      technical.push(`<bend><bend-alter>${max / 2}</bend-alter></bend>`);
      if (max > 0 && last === 0) technical.push(`<bend><bend-alter>${-max / 2}</bend-alter><release/></bend>`);
    }
    if (note.isLeftHandTapped) technical.push("<tap/>");
    if (note.isPalmMute) technical.push("<other-technical>P.M.</other-technical>");
    if (opts.staff.isStringed) {
      const n = opts.staff.tuning.length;
      technical.push(`<string>${n - note.string + 1}</string><fret>${note.fret}</fret>`);
    }
    if (note.isStaccato) articulations.push("<staccato/>");
    if (note.accentuated === model.AccentuationType.Normal) articulations.push("<accent/>");
    else if (note.accentuated === model.AccentuationType.Heavy) articulations.push("<strong-accent/>");
    if (note.vibrato !== model.VibratoType.None) ornaments.push('<wavy-line type="start"/><wavy-line type="stop"/>');
  }
  if (technical.length) notations.push(`<technical>${technical.join("")}</technical>`);
  if (articulations.length) notations.push(`<articulations>${articulations.join("")}</articulations>`);
  if (ornaments.length) notations.push(`<ornaments>${ornaments.join("")}</ornaments>`);
  if (notations.length) parts.push(`<notations>${notations.join("")}</notations>`);
  parts.push("</note>");
  return parts.join("");
}

function trackXml(score: Score, track: Track, partId: string): string {
  const staff = track.staves.find((s) => s.isStringed && !s.isPercussion) ?? track.staves[0];
  const out: string[] = [`<part id="${partId}">`];
  let tempo = score.tempo || 120;
  let lastKey: number | null = null;
  let lastTs = "";
  staff.bars.forEach((bar, i) => {
    const mb = bar.masterBar;
    out.push(`<measure number="${i + 1}">`);
    if (mb.isRepeatStart) out.push('<barline location="left"><bar-style>heavy-light</bar-style><repeat direction="forward"/></barline>');
    const attrs: string[] = [];
    if (i === 0) attrs.push(`<divisions>${DIVISIONS}</divisions>`);
    const key = Number(bar.keySignature) || 0;
    if (key !== lastKey) {
      attrs.push(`<key><fifths>${key}</fifths></key>`);
      lastKey = key;
    }
    const ts = `${mb.timeSignatureNumerator}/${mb.timeSignatureDenominator}`;
    if (ts !== lastTs) {
      attrs.push(`<time><beats>${mb.timeSignatureNumerator}</beats><beat-type>${mb.timeSignatureDenominator}</beat-type></time>`);
      lastTs = ts;
    }
    if (i === 0) attrs.push(clefXml(staff), tuningXml(staff));
    if (attrs.length) out.push(`<attributes>${attrs.join("")}</attributes>`);

    const tempoChange = mb.tempoAutomations.find((a) => a.ratioPosition === 0)?.value;
    if (i === 0 || (tempoChange && tempoChange !== tempo)) {
      tempo = tempoChange || tempo;
      out.push(`<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${Math.round(tempo)}</per-minute></metronome></direction-type><sound tempo="${Math.round(tempo)}"/></direction>`);
    }
    if (mb.section?.text) {
      out.push(`<direction placement="above"><direction-type><rehearsal>${esc(mb.section.text)}</rehearsal></direction-type></direction>`);
    }

    const preferFlats = key < 0;
    let voiceTicks = 0;
    bar.voices.forEach((voice, vi) => {
      const beats = voice.beats.filter((b) => !b.isEmpty);
      if (!beats.length) return;
      if (vi > 0) {
        if (voiceTicks > 0) out.push(`<backup><duration>${voiceTicks}</duration></backup>`);
        voiceTicks = 0;
      }
      for (const beat of beats) {
        if (beat.text) out.push(`<direction placement="above"><direction-type><words>${esc(beat.text)}</words></direction-type></direction>`);
        if (vi === 0 && beat.chord?.name) out.push(harmonyXml(beat.chord.name));
        const notes = [...beat.notes].sort((a, b) => b.string - a.string);
        if (!notes.length) out.push(noteXml(beat, null, { chord: false, voice: vi + 1, staff, preferFlats }));
        notes.forEach((note, ni) => out.push(noteXml(beat, note, { chord: ni > 0, voice: vi + 1, staff, preferFlats })));
        if (beat.graceType === model.GraceType.None) voiceTicks += Math.round(beat.playbackDuration);
      }
    });

    if (mb.repeatCount > 0) {
      out.push(`<barline location="right"><bar-style>light-heavy</bar-style><repeat direction="backward" times="${mb.repeatCount}"/></barline>`);
    } else if (i === staff.bars.length - 1) {
      out.push('<barline location="right"><bar-style>light-heavy</bar-style></barline>');
    }
    out.push("</measure>");
  });
  out.push("</part>");
  return out.join("");
}

export function scoreToMusicXml(score: Score): string {
  const tracks = score.tracks.filter((t) => !t.staves.every((s) => s.isPercussion));
  const partList = tracks
    .map((tr, i) => {
      const staff = tr.staves[0];
      return `<score-part id="P${i + 1}"><part-name>${esc(tr.name || `Track ${i + 1}`)}</part-name>${tr.shortName ? `<part-abbreviation>${esc(tr.shortName)}</part-abbreviation>` : ""}<score-instrument id="P${i + 1}-I1"><instrument-name>${esc(tr.name || "")}</instrument-name></score-instrument><midi-instrument id="P${i + 1}-I1"><midi-channel>${(tr.playbackInfo.primaryChannel % 16) + 1}</midi-channel><midi-program>${tr.playbackInfo.program + 1}</midi-program></midi-instrument></score-part>${staff ? "" : ""}`;
    })
    .join("");
  const work = score.title ? `<work><work-title>${esc(score.title)}</work-title></work>` : "";
  const creators = [
    score.artist ? `<creator type="composer">${esc(score.artist)}</creator>` : "",
    score.words ? `<creator type="lyricist">${esc(score.words)}</creator>` : "",
  ].join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">${work}<identification>${creators}<encoding><software>Riffbase</software></encoding></identification><part-list>${partList}</part-list>${tracks.map((tr, i) => trackXml(score, tr, `P${i + 1}`)).join("")}</score-partwise>
`;
}
