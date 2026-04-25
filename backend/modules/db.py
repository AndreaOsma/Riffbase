"""SQLite connection helpers, settings accessors, schema bootstrap."""
from __future__ import annotations

import os
import sqlite3
from datetime import datetime, timezone

from modules.constants import APP_RUNTIME, DB_PATH


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def get_setting(conn: sqlite3.Connection, key: str) -> str | None:
    row = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchone()
    if not row:
        return None
    return row["value"]


def set_setting(conn: sqlite3.Connection, key: str, value: str | None) -> None:
    if value is None:
        conn.execute("DELETE FROM app_settings WHERE key = ?", (key,))
        return
    conn.execute(
        "INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
        (key, value, now_iso()),
    )


def migrate_schema(conn: sqlite3.Connection) -> None:
    if APP_RUNTIME == "saas":
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS saas_pro_grants (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              band_key TEXT NOT NULL UNIQUE,
              band_name TEXT,
              contact_email TEXT,
              seats INTEGER NOT NULL DEFAULT 5,
              starts_at TEXT,
              ends_at TEXT,
              active INTEGER NOT NULL DEFAULT 1,
              note TEXT,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            )
            """
        )
    cols_events = {row[1] for row in conn.execute("PRAGMA table_info(events)").fetchall()}
    if "location" not in cols_events:
        conn.execute("ALTER TABLE events ADD COLUMN location TEXT")
    if "arrival_time" not in cols_events:
        conn.execute("ALTER TABLE events ADD COLUMN arrival_time TEXT")
    if "start_time" not in cols_events:
        conn.execute("ALTER TABLE events ADD COLUMN start_time TEXT")
    if "end_time" not in cols_events:
        conn.execute("ALTER TABLE events ADD COLUMN end_time TEXT")
    if "setlist_id" not in cols_events:
        conn.execute(
            "ALTER TABLE events ADD COLUMN setlist_id INTEGER REFERENCES setlists(id) ON DELETE SET NULL"
        )
    if "tech_notes" not in cols_events:
        conn.execute("ALTER TABLE events ADD COLUMN tech_notes TEXT")
    if "series_id" not in cols_events:
        conn.execute("ALTER TABLE events ADD COLUMN series_id TEXT")
    if "recurrence_rule" not in cols_events:
        conn.execute("ALTER TABLE events ADD COLUMN recurrence_rule TEXT")
    if "recurrence_index" not in cols_events:
        conn.execute("ALTER TABLE events ADD COLUMN recurrence_index INTEGER")

    cols_albums = {row[1] for row in conn.execute("PRAGMA table_info(albums)").fetchall()}
    if "album_type" not in cols_albums:
        conn.execute("ALTER TABLE albums ADD COLUMN album_type TEXT DEFAULT 'LP'")
    if "published" not in cols_albums:
        conn.execute("ALTER TABLE albums ADD COLUMN published INTEGER DEFAULT 0")
    if "published_at" not in cols_albums:
        conn.execute("ALTER TABLE albums ADD COLUMN published_at TEXT")

    cols_songs = {row[1] for row in conn.execute("PRAGMA table_info(songs)").fetchall()}
    if "gear_notes" not in cols_songs:
        conn.execute("ALTER TABLE songs ADD COLUMN gear_notes TEXT")
    if "bpm" not in cols_songs:
        conn.execute("ALTER TABLE songs ADD COLUMN bpm INTEGER")
    if "published_at" not in cols_songs:
        conn.execute("ALTER TABLE songs ADD COLUMN published_at TEXT")
    if "duration_seconds" not in cols_songs:
        conn.execute("ALTER TABLE songs ADD COLUMN duration_seconds INTEGER")
    if "key_center" not in cols_songs:
        conn.execute("ALTER TABLE songs ADD COLUMN key_center TEXT")
    if "capo_position" not in cols_songs:
        conn.execute("ALTER TABLE songs ADD COLUMN capo_position INTEGER")
    if "tuning" not in cols_songs:
        conn.execute("ALTER TABLE songs ADD COLUMN tuning TEXT")
    if "keyboard_patch" not in cols_songs:
        conn.execute("ALTER TABLE songs ADD COLUMN keyboard_patch TEXT")
    if "vocal_notes" not in cols_songs:
        conn.execute("ALTER TABLE songs ADD COLUMN vocal_notes TEXT")
    if "intro_count_in" not in cols_songs:
        conn.execute("ALTER TABLE songs ADD COLUMN intro_count_in INTEGER")

    cols_hist = {row[1] for row in conn.execute("PRAGMA table_info(song_lyrics_history)").fetchall()}
    if "author" not in cols_hist:
        conn.execute("ALTER TABLE song_lyrics_history ADD COLUMN author TEXT")

    cols_sessions = {row[1] for row in conn.execute("PRAGMA table_info(photo_sessions)").fetchall()}
    if "cover_url" not in cols_sessions:
        conn.execute("ALTER TABLE photo_sessions ADD COLUMN cover_url TEXT")
    cols_members = {row[1] for row in conn.execute("PRAGMA table_info(band_members)").fetchall()}
    if "instrument" not in cols_members:
        conn.execute("ALTER TABLE band_members ADD COLUMN instrument TEXT")
    if "instruments_json" not in cols_members:
        conn.execute("ALTER TABLE band_members ADD COLUMN instruments_json TEXT NOT NULL DEFAULT '[]'")
    cols_recordings = {row[1] for row in conn.execute("PRAGMA table_info(song_recordings)").fetchall()}
    if "recording_type" not in cols_recordings:
        conn.execute("ALTER TABLE song_recordings ADD COLUMN recording_type TEXT NOT NULL DEFAULT 'take'")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS video_clips (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          url TEXT NOT NULL,
          source_type TEXT NOT NULL DEFAULT 'upload',
          created_at TEXT NOT NULL
        )
        """
    )

    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS transcription_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          external_id TEXT NOT NULL UNIQUE,
          created_at TEXT NOT NULL,
          finished_at TEXT NOT NULL,
          filename TEXT NOT NULL,
          status TEXT NOT NULL,
          song_id INTEGER REFERENCES songs(id) ON DELETE SET NULL,
          saved_to_song INTEGER NOT NULL DEFAULT 0,
          error_message TEXT,
          musicxml TEXT,
          meta_json TEXT NOT NULL DEFAULT '{}'
        )
        """
    )
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS song_arrangements (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          is_default INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_song_arrangements_song_default
          ON song_arrangements(song_id, is_default) WHERE is_default = 1;
        CREATE INDEX IF NOT EXISTS idx_song_arrangements_song ON song_arrangements(song_id);

        CREATE TABLE IF NOT EXISTS arrangement_tracks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          arrangement_id INTEGER NOT NULL REFERENCES song_arrangements(id) ON DELETE CASCADE,
          instrument TEXT NOT NULL,
          slot_index INTEGER NOT NULL DEFAULT 1,
          display_name TEXT,
          position INTEGER NOT NULL DEFAULT 0,
          enabled INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_arrangement_tracks_arrangement ON arrangement_tracks(arrangement_id);

        CREATE TABLE IF NOT EXISTS arrangement_track_score (
          track_id INTEGER PRIMARY KEY REFERENCES arrangement_tracks(id) ON DELETE CASCADE,
          musicxml TEXT NOT NULL DEFAULT '',
          revision INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS arrangement_track_tab (
          track_id INTEGER PRIMARY KEY REFERENCES arrangement_tracks(id) ON DELETE CASCADE,
          tab_text TEXT NOT NULL DEFAULT '',
          tab_instrument TEXT NOT NULL DEFAULT 'guitar',
          sections_json TEXT NOT NULL DEFAULT '{}',
          revision INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL
        );
        """
    )
    cols_track_tab = {row[1] for row in conn.execute("PRAGMA table_info(arrangement_track_tab)").fetchall()}
    if "sections_json" not in cols_track_tab:
        conn.execute("ALTER TABLE arrangement_track_tab ADD COLUMN sections_json TEXT NOT NULL DEFAULT '{}'")


def init_db() -> None:
    os.makedirs(os.path.dirname(DB_PATH) or ".", exist_ok=True)
    with db() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS songs (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              title TEXT NOT NULL,
              slug TEXT NOT NULL UNIQUE,
              published INTEGER DEFAULT 0,
              published_at TEXT,
              lyrics TEXT,
              song_type TEXT DEFAULT 'Original',
              lyrics_finalized INTEGER DEFAULT 0,
              gear_notes TEXT,
              bpm INTEGER,
              duration_seconds INTEGER,
              key_center TEXT,
              capo_position INTEGER,
              tuning TEXT,
              keyboard_patch TEXT,
              vocal_notes TEXT,
              intro_count_in INTEGER,
              created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS song_lyrics_history (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
              lyrics TEXT NOT NULL,
              author TEXT,
              created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS albums (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              title TEXT NOT NULL,
              album_type TEXT DEFAULT 'LP',
              published INTEGER DEFAULT 0,
              published_at TEXT,
              cover_url TEXT,
              created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS album_songs (
              album_id INTEGER REFERENCES albums(id) ON DELETE CASCADE,
              song_id INTEGER REFERENCES songs(id) ON DELETE CASCADE,
              position INTEGER DEFAULT 0,
              PRIMARY KEY (album_id, song_id)
            );
            CREATE TABLE IF NOT EXISTS song_images (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              song_id INTEGER REFERENCES songs(id) ON DELETE CASCADE,
              image_url TEXT NOT NULL,
              is_primary INTEGER DEFAULT 0,
              created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS song_recordings (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              song_id INTEGER REFERENCES songs(id) ON DELETE CASCADE,
              label TEXT NOT NULL,
              url TEXT NOT NULL,
              recording_type TEXT NOT NULL DEFAULT 'take',
              is_preferred INTEGER DEFAULT 0,
              created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS setlists (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              title TEXT NOT NULL,
              created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS setlist_songs (
              setlist_id INTEGER REFERENCES setlists(id) ON DELETE CASCADE,
              song_id INTEGER REFERENCES songs(id) ON DELETE CASCADE,
              position INTEGER DEFAULT 0,
              PRIMARY KEY (setlist_id, song_id)
            );
            CREATE TABLE IF NOT EXISTS events (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              title TEXT NOT NULL,
              description TEXT,
              event_date TEXT NOT NULL,
              event_type TEXT DEFAULT 'Rehearsal',
              location TEXT,
              arrival_time TEXT,
              start_time TEXT,
              end_time TEXT,
              tech_notes TEXT,
              series_id TEXT,
              recurrence_rule TEXT,
              recurrence_index INTEGER,
              setlist_id INTEGER REFERENCES setlists(id) ON DELETE SET NULL,
              created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS song_musicxml (
              song_id INTEGER PRIMARY KEY REFERENCES songs(id) ON DELETE CASCADE,
              musicxml TEXT NOT NULL DEFAULT '',
              updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS song_arrangements (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
              name TEXT NOT NULL,
              is_default INTEGER NOT NULL DEFAULT 0,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS idx_song_arrangements_song_default
              ON song_arrangements(song_id, is_default) WHERE is_default = 1;
            CREATE INDEX IF NOT EXISTS idx_song_arrangements_song ON song_arrangements(song_id);
            CREATE TABLE IF NOT EXISTS arrangement_tracks (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              arrangement_id INTEGER NOT NULL REFERENCES song_arrangements(id) ON DELETE CASCADE,
              instrument TEXT NOT NULL,
              slot_index INTEGER NOT NULL DEFAULT 1,
              display_name TEXT,
              position INTEGER NOT NULL DEFAULT 0,
              enabled INTEGER NOT NULL DEFAULT 1,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_arrangement_tracks_arrangement ON arrangement_tracks(arrangement_id);
            CREATE TABLE IF NOT EXISTS arrangement_track_score (
              track_id INTEGER PRIMARY KEY REFERENCES arrangement_tracks(id) ON DELETE CASCADE,
              musicxml TEXT NOT NULL DEFAULT '',
              revision INTEGER NOT NULL DEFAULT 0,
              updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS arrangement_track_tab (
              track_id INTEGER PRIMARY KEY REFERENCES arrangement_tracks(id) ON DELETE CASCADE,
              tab_text TEXT NOT NULL DEFAULT '',
              tab_instrument TEXT NOT NULL DEFAULT 'guitar',
              sections_json TEXT NOT NULL DEFAULT '{}',
              revision INTEGER NOT NULL DEFAULT 0,
              updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS photo_sessions (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              title TEXT NOT NULL,
              session_date TEXT NOT NULL,
              location TEXT,
              created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS session_photos (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              session_id INTEGER REFERENCES photo_sessions(id) ON DELETE CASCADE,
              image_url TEXT NOT NULL,
              created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS telemetry_events (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              event TEXT NOT NULL,
              path TEXT,
              referrer TEXT,
              target TEXT,
              client_ts TEXT,
              created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS app_settings (
              key TEXT PRIMARY KEY,
              value TEXT,
              updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS band_members (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              email TEXT NOT NULL UNIQUE,
              name TEXT,
              role TEXT NOT NULL DEFAULT 'member',
              instrument TEXT,
              instruments_json TEXT NOT NULL DEFAULT '[]',
              active INTEGER NOT NULL DEFAULT 1,
              cf_user_id TEXT,
              source TEXT NOT NULL DEFAULT 'manual',
              last_seen_at TEXT,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS video_clips (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              title TEXT NOT NULL,
              url TEXT NOT NULL,
              source_type TEXT NOT NULL DEFAULT 'upload',
              created_at TEXT NOT NULL
            );
        """
        )
        if APP_RUNTIME == "saas":
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS saas_pro_grants (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  band_key TEXT NOT NULL UNIQUE,
                  band_name TEXT,
                  contact_email TEXT,
                  seats INTEGER NOT NULL DEFAULT 5,
                  starts_at TEXT,
                  ends_at TEXT,
                  active INTEGER NOT NULL DEFAULT 1,
                  note TEXT,
                  created_at TEXT NOT NULL,
                  updated_at TEXT NOT NULL
                )
                """
            )
        migrate_schema(conn)
