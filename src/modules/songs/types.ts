/**
 * Shared TypeScript types for the songs UI layer.
 */

// Shared row types for song list / detail
export type SongRow = { 
  id: number; 
  title: string; 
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
  recordings?: Array<{ id: number; label: string; url: string; recording_type?: string; created_at?: string }>;
  images?: any[];
  has_score?: boolean;
};
