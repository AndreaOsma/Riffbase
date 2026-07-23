/** Localized display labels for member / track instrument slugs. */

import { t } from "../i18n";
import type { LocaleKey } from "../i18n/types";

const INSTRUMENT_I18N: Record<string, LocaleKey> = {
  guitar: "scoreTabGuitar",
  bass: "scoreTabBass",
  drums: "scoreTabDrums",
  keyboard: "membersInstrumentKeyboard",
  voice: "membersInstrumentVoice",
  other: "membersInstrumentOther",
  harmonica: "scoreTabHarmonica",
};

export const MEMBER_INSTRUMENT_SLUGS = [
  "guitar",
  "bass",
  "drums",
  "keyboard",
  "voice",
  "other",
] as const;

export function formatInstrumentLabel(raw: unknown): string {
  const code = String(raw ?? "").trim().toLowerCase();
  const key = INSTRUMENT_I18N[code];
  if (key) return t(key);
  const original = String(raw ?? "").trim();
  return original || t("membersInstrumentOther");
}

export function formatMemberInstrumentsList(
  instruments: string[] | null | undefined,
  legacyInstrument?: string | null,
): string {
  const list = instruments?.length
    ? instruments
    : legacyInstrument
      ? [legacyInstrument]
      : [];
  if (!list.length) return "";
  return list.map((code) => formatInstrumentLabel(code)).join(", ");
}
