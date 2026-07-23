/**
 * Human-readable section type (verse, chorus, …) for measure badges.
 */

import { t } from "../i18n";

export function sectionTypeLabel(type: string): string {
  const raw = String(type || "").trim();
  if (!raw) return t("songSectionOther");
  const key = raw.toLowerCase().replace(/[\s_-]+/g, "");
  const map: Record<string, string> = {
    intro: t("songSectionIntro"),
    verse: t("songSectionVerse"),
    verso: t("songSectionVerse"),
    estrofa: t("songSectionVerse"),
    prechorus: t("songSectionPrechorus"),
    preestribillo: t("songSectionPrechorus"),
    chorus: t("songSectionChorus"),
    estribillo: t("songSectionChorus"),
    bridge: t("songSectionBridge"),
    puente: t("songSectionBridge"),
    outro: t("songSectionOutro"),
    final: t("songSectionOutro"),
    instrumental: t("songSectionInstrumental"),
    solo: t("songSectionSolo"),
    other: t("songSectionOther"),
  };
  return map[key] || raw.charAt(0).toUpperCase() + raw.slice(1);
}
