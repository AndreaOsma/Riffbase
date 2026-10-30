import type { ArrangementRow, RecordingRow, SongImage } from "../../types/api";
import type { ToneAssetRow } from "../../types/tone-assets";

// Shared row types for song list / detail
export type SongRow = {
  id: number;
  title: string;
  artist?: string;
  slug: string;
  image_url?: string;
  primary_image?: string;
  album_cover?: string;
  published?: number;
  published_at?: string;
  lyrics?: string;
  song_type?: string;
  lyrics_finalized?: number;
  bpm?: number;
  duration_seconds?: number;
  key_center?: string;
  capo_position?: number;
  tuning?: string;
  keyboard_patch?: string;
  vocal_notes?: string;
  intro_count_in?: number;
  gear_notes?: string;
  cover_url?: string;
  song_musicxml?: string;
  tab_text?: string;
  tab_instrument?: string;
  recordings?: RecordingRow[];
  images?: SongImage[];
  arrangements?: ArrangementRow[];
  has_score?: boolean;
  /** Any arrangement track has a TAB (score document or legacy tab text). */
  has_tab?: boolean | number;
  has_gp_file?: boolean;
  has_master?: boolean;
  preview_audio_url?: string | null;
  registration_genre?: string;
  registration_authors_json?: string;
  tone_assets?: ToneAssetRow[];
  archived?: number;
};
