/**
 * Shared Studio SPA TypeScript interfaces (sessions, members, events).
 */

export type StudioSessionState = {
  songId?: string;
  arrangementId?: string;
  trackId?: string;
  zoom?: number;
  memberModeEnabled?: boolean;
  /** Set after Tools → transcription saved to song; applied in score view Tab → Bass. */
  pendingTabBassForSongId?: string;
  pendingTabBassText?: string;
  /** Local tab draft while editing (restored if server tab empty). */
  tabDraftTrackId?: string;
  tabDraftText?: string;
};
export type ThemePreset = "dark" | "light" | "midnight" | "sunset" | "forest" | "custom";
export type ThemeCustom = Partial<Record<"bg" | "surface" | "border" | "text" | "muted" | "accent" | "accent_dim" | "wave", string>>;

export type ActType = "band" | "solo";

export type BrandingSettings = {
  band_name?: string;
  brand_title?: string;
  theme_preset?: ThemePreset;
  theme_custom_json?: string;
  theme_custom?: ThemeCustom;
  favicon_emoji?: string;
  favicon_image_url?: string;
  instagram_embed_url?: string;
  act_type?: ActType;
};

export type BrandingVersionRow = {
  id: number;
  label?: string;
  created_by?: string;
  created_at: string;
};

export type AdvancedSettings = {
  licensing: {
    rights_owner_default?: string;
    contact_email_default?: string;
    pro_default?: string;
    notes_default?: string;
  };
  regional: {
    timezone?: string;
    date_format?: string;
    time_format?: "24h" | "12h";
    default_locale?: "es" | "en";
  };
  workflow: {
    song_statuses_csv?: string;
  };
  naming: {
    song_title_prefix?: string;
    slug_style?: "kebab" | "snake";
    strict_duplicates?: boolean;
  };
  notifications: {
    enabled?: boolean;
    reminder_hours_before_event?: number;
    webhook_url?: string;
  };
  retention: {
    backup_retention_days?: number;
    monthly_licensing_export_enabled?: boolean;
  };
  templates: {
    event_default?: string;
    setlist_default?: string;
    contract_default?: string;
  };
  role_permissions: {
    viewer_can_export_licensing?: boolean;
    member_can_create_events?: boolean;
    member_can_edit_setlists?: boolean;
    member_can_publish_social?: boolean;
    manager_can_publish_social?: boolean;
  };
  module_visibility?: {
    hide_scores?: boolean;
  };
  branding_extended: {
    logo_light_url?: string;
    logo_dark_url?: string;
    og_image_url?: string;
    legal_footer?: string;
  };
  errors?: {
    generic_title?: string;
    generic_message?: string;
    api_unavailable_message?: string;
    retry_cta?: string;
  };
};

export type RehearsalPrefs = {
  teleprompterFontPx: number;
  teleprompterScrollSpeed: number;
  lastLoopSectionIdx: number;
  tabSimSwing: number;
  tabSimHumanize: number;
  tabSimVolume: number;
  tabSimPresetGuitar: "clean" | "crunch" | "muted";
  tabSimPresetBass: "finger" | "pick";
  tabSimPresetDrums: "tight" | "room";
  /** Multiplier for note/decay length (gate feel), ~0.5–1.5 */
  tabSimDecayScale: number;
  /** @deprecated Use scoreOverlayVisible; kept for localStorage migration. */
  notationViewMode?: "score" | "tab";
  /** Show OSMD score strip above the tab editor (stacked layout). */
  scoreOverlayVisible: boolean;
  /** Show per-measure lyrics strip in the unified notation sheet. */
  lyricsOverlayVisible: boolean;
  /** Score player: show advanced controls (detailed) or only transport (minimal). */
  playerDetailed: boolean;
  playerView: "tab" | "score" | "both";
  /** null = auto (single line on narrow screens, page otherwise). */
  playerLayout: "page" | "horizontal" | null;
  playerMetronome: boolean;
  playerCountIn: boolean;
  playerScale: number;
};

export type ArrangementRow = {
  id: number;
  song_id: number;
  name: string;
  is_default: number;
  created_at: string;
  updated_at: string;
};

export type ArrangementTrackRow = {
  id: number;
  arrangement_id: number;
  instrument: "guitar" | "bass" | "drums" | "keyboard" | "other";
  slot_index: number;
  display_name?: string | null;
  position: number;
  enabled: number;
  created_at: string;
  updated_at: string;
  score_revision?: number;
  tab_revision?: number;
  tab_instrument?: string;
  /** Revision of the track's Guitar Pro 7 score document (null/absent = none yet). */
  doc_revision?: number | null;
};
