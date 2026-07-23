/** Song tone bridge — IRs, preset refs, and signal-chain metadata. */

export type ToneInstrument =
  | "guitar"
  | "bass"
  | "drums"
  | "keyboard"
  | "vocal"
  | "harmonica"
  | "other";

export type ToneAssetKind = "ir" | "preset_ref" | "chain_notes" | "sample";

export type ToneChainMeta = {
  plugins?: string;
  pedalboard?: string;
  logic_channel_strip?: string;
  export_hint?: string;
  [key: string]: unknown;
};

export type ToneAssetRow = {
  id: number;
  song_id?: number;
  arrangement_id?: number | null;
  arrangement_track_id?: number | null;
  label: string;
  instrument: ToneInstrument;
  asset_kind: ToneAssetKind;
  mime_type?: string | null;
  file_name?: string | null;
  url: string;
  chain?: ToneChainMeta;
  sim_preset?: string | null;
  gain?: number;
  notes?: string | null;
  source_device?: string | null;
  created_at?: string;
  updated_at?: string;
};

export const TONE_INSTRUMENT_OPTIONS = [
  { id: "guitar" as const, labelKey: "toneInstrumentGuitar" as const },
  { id: "bass" as const, labelKey: "toneInstrumentBass" as const },
  { id: "drums" as const, labelKey: "toneInstrumentDrums" as const },
  { id: "keyboard" as const, labelKey: "toneInstrumentKeyboard" as const },
  { id: "vocal" as const, labelKey: "toneInstrumentVocal" as const },
  { id: "harmonica" as const, labelKey: "toneInstrumentHarmonica" as const },
  { id: "other" as const, labelKey: "toneInstrumentOther" as const },
] satisfies ReadonlyArray<{ id: ToneInstrument; labelKey: string }>;

export const TONE_KIND_OPTIONS = [
  { id: "ir" as const, labelKey: "toneKindIr" as const },
  { id: "sample" as const, labelKey: "toneKindSample" as const },
  { id: "preset_ref" as const, labelKey: "toneKindPresetRef" as const },
  { id: "chain_notes" as const, labelKey: "toneKindChainNotes" as const },
] satisfies ReadonlyArray<{ id: ToneAssetKind; labelKey: string }>;
