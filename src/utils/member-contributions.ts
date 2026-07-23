import { t } from "../i18n";
import type { LocaleKey } from "../i18n/types";

const PART_LABEL_KEYS: Record<string, LocaleKey> = {
  voice: "membersInstrumentVoice",
  guitar: "scoreTabGuitar",
  bass: "scoreTabBass",
  drums: "scoreTabDrums",
  keyboard: "membersInstrumentKeyboard",
  other: "songTrackInstrumentOther",
};

export type MemberSongContribution = {
  id: number;
  title: string;
  key_center?: string;
  primary_image?: string;
  album_cover?: string;
  parts: string[];
};

export function formatContributionPart(code: string): string {
  const key = PART_LABEL_KEYS[String(code || "").trim().toLowerCase()];
  return key ? t(key) : code;
}

export function formatContributionParts(parts: string[]): string {
  return parts.map((code) => formatContributionPart(code)).join(" · ");
}
