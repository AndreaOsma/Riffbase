// Shared callback signatures passed into module renderers
export type ToastAction = { label: string; onClick: () => void };
export type ShowToast = (message: string, variant?: "success" | "error" | "info", ms?: number, action?: ToastAction) => void;
export type PlayGlobalAudio = (url: string, title?: string) => void;

// Lyrics section (stored as JSON array in the lyrics field)
export type LyricsSection = {
  type?: string;
  voice?: string;
  text?: string;
  repeat?: number;
  repeats?: number;
  times?: number;
  startMeasure?: number;
  measureCount?: number;
  vocalNotes?: string;
};

// Production note comment (stored as JSON inside gear_notes)
export type GearComment = { time: number; text: string; author: string };
export type GearNotes = { comments?: GearComment[] };

// Song image (song_images table)
export type SongImage = {
  id: number;
  image_url?: string;
  url?: string;
  src?: string;
  is_primary?: number;
  created_at?: string;
};

// Song recording (song_recordings table)
export type RecordingRow = {
  id: number;
  song_id?: number;
  label: string;
  url: string;
  is_preferred?: number;
  is_master?: number;
  recording_type?: string;
  section?: string | null;
  created_at?: string;
};

// Song arrangement (song_arrangements table)
export type ArrangementRow = {
  id: number;
  song_id: number;
  name: string;
  is_default: number;
  created_at?: string;
  updated_at?: string;
};

// Arrangement track (arrangement_tracks table)
export type TrackRow = {
  id: number;
  arrangement_id: number;
  instrument: string;
  display_name?: string;
  position: number;
  score_revision?: string;
  tab_revision?: string;
  tab_instrument?: string;
};

// Album list entry (albums table)
export type AlbumRow = {
  id: number;
  title: string;
  cover_url?: string;
  album_type?: string;
  published?: number;
  published_at?: string;
  created_at?: string;
  songs?: AlbumSongRef[];
};

// Song reference inside album detail
export type AlbumSongRef = {
  id: number;
  title: string;
  published?: number;
  published_at?: string;
  position?: number;
};

// Setlist list entry (setlists table)
export type SetlistRow = {
  id: number;
  title: string;
  created_at?: string;
  event_title?: string;
  event_date?: string;
};

// Setlist detail (includes songs and linked events)
export type SetlistDetailRow = SetlistRow & {
  songs: SetlistSongRef[];
  events: SetlistEventRef[];
  pause_seconds?: number;
};

// Song reference inside setlist detail
export type SetlistSongRef = {
  id: number;
  title: string;
  duration_seconds?: number;
  key_center?: string;
  capo_position?: number;
  tuning?: string;
  keyboard_patch?: string;
  vocal_notes?: string;
  intro_count_in?: number;
  position: number;
  outcome?: "played" | "skipped" | "partial" | null;
};

// Event reference inside setlist detail
export type SetlistEventRef = {
  id: number;
  title: string;
  event_date: string;
};

// Calendar event (events table)
export type EventRow = {
  id: number;
  title: string;
  event_date: string;
  end_date?: string | null;
  event_type?: string;
  description?: string;
  location?: string;
  arrival_time?: string;
  start_time?: string;
  end_time?: string;
  setlist_id?: number;
  setlist_title?: string;
  task_refs?: EventTaskRef[];
  series_id?: string;
  recurrence_rule?: string;
  tech_notes?: string;
};

export type EventTaskRef = {
  song_id: number;
  task_type: string;
  song_title: string;
};

// Song lyrics history entry (/api/songs/:id/history)
export type SongHistoryRow = {
  id?: number;
  lyrics?: string;
  author?: string;
  created_by?: string;
  created_at?: string;
  version_label?: string;
  label?: string;
};
