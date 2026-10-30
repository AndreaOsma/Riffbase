"""SQLite connection helpers, settings accessors, schema bootstrap."""
from __future__ import annotations

import os
import sqlite3
from datetime import datetime, timezone

from modules.constants import APP_RUNTIME, DB_PATH
from modules.extensions import ensure_extension_schemas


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
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS branding_versions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          label TEXT,
          payload_json TEXT NOT NULL,
          created_by TEXT,
          created_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS member_ui_prefs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          member_id INTEGER NOT NULL REFERENCES band_members(id) ON DELETE CASCADE,
          pref_key TEXT NOT NULL,
          pref_value TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(member_id, pref_key)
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
    if "end_date" not in cols_events:
        conn.execute("ALTER TABLE events ADD COLUMN end_date TEXT")

    conn.execute("""
        CREATE TABLE IF NOT EXISTS event_tasks (
            event_id  INTEGER NOT NULL REFERENCES events(id)  ON DELETE CASCADE,
            song_id   INTEGER NOT NULL REFERENCES songs(id)   ON DELETE CASCADE,
            task_type TEXT    NOT NULL CHECK(task_type IN ('lyrics','art','score','master')),
            PRIMARY KEY (event_id, song_id, task_type)
        )
    """)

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
    if "archived" not in cols_songs:
        conn.execute("ALTER TABLE songs ADD COLUMN archived INTEGER NOT NULL DEFAULT 0")
    if "registration_genre" not in cols_songs:
        conn.execute("ALTER TABLE songs ADD COLUMN registration_genre TEXT NOT NULL DEFAULT ''")
    if "registration_authors_json" not in cols_songs:
        conn.execute("ALTER TABLE songs ADD COLUMN registration_authors_json TEXT NOT NULL DEFAULT '[]'")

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
    if "alt_email" not in cols_members:
        conn.execute("ALTER TABLE band_members ADD COLUMN alt_email TEXT")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS band_member_alt_emails (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          member_id INTEGER NOT NULL REFERENCES band_members(id) ON DELETE CASCADE,
          email TEXT NOT NULL COLLATE NOCASE,
          created_at TEXT NOT NULL,
          UNIQUE(email),
          UNIQUE(member_id, email)
        )
        """
    )
    migrated_at = now_iso()
    conn.execute(
        """
        INSERT OR IGNORE INTO band_member_alt_emails (member_id, email, created_at)
        SELECT id, lower(trim(alt_email)), ?
        FROM band_members
        WHERE alt_email IS NOT NULL AND trim(alt_email) != ''
        """,
        (migrated_at,),
    )
    if "password_hash" not in cols_members:
        conn.execute("ALTER TABLE band_members ADD COLUMN password_hash TEXT")
    if "avatar_url" not in cols_members:
        conn.execute("ALTER TABLE band_members ADD COLUMN avatar_url TEXT")
    if "theme_preference" not in cols_members:
        conn.execute("ALTER TABLE band_members ADD COLUMN theme_preference TEXT")
    cols_recordings = {row[1] for row in conn.execute("PRAGMA table_info(song_recordings)").fetchall()}
    if "recording_type" not in cols_recordings:
        conn.execute("ALTER TABLE song_recordings ADD COLUMN recording_type TEXT NOT NULL DEFAULT 'take'")
    cols_setlist_songs = {row[1] for row in conn.execute("PRAGMA table_info(setlist_songs)").fetchall()}
    if "outcome" not in cols_setlist_songs:
        conn.execute("ALTER TABLE setlist_songs ADD COLUMN outcome TEXT")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS video_clips (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          url TEXT NOT NULL,
          source_type TEXT NOT NULL DEFAULT 'upload',
          clip_kind TEXT NOT NULL DEFAULT 'performance',
          created_at TEXT NOT NULL
        )
        """
    )
    cols_video_clips = {row[1] for row in conn.execute("PRAGMA table_info(video_clips)").fetchall()}
    if "clip_kind" not in cols_video_clips:
        conn.execute(
            "ALTER TABLE video_clips ADD COLUMN clip_kind TEXT NOT NULL DEFAULT 'performance'"
        )
    if "song_id" not in cols_video_clips:
        conn.execute(
            "ALTER TABLE video_clips ADD COLUMN song_id INTEGER REFERENCES songs(id) ON DELETE SET NULL"
        )
    if "setlist_id" not in cols_video_clips:
        conn.execute(
            "ALTER TABLE video_clips ADD COLUMN setlist_id INTEGER REFERENCES setlists(id) ON DELETE SET NULL"
        )
    if "event_id" not in cols_video_clips:
        conn.execute(
            "ALTER TABLE video_clips ADD COLUMN event_id INTEGER REFERENCES events(id) ON DELETE SET NULL"
        )
    if "youtube_air_status" not in cols_video_clips:
        conn.execute(
            "ALTER TABLE video_clips ADD COLUMN youtube_air_status TEXT NOT NULL DEFAULT 'not_on_air'"
        )
        conn.execute(
            "UPDATE video_clips SET youtube_air_status = 'on_air' WHERE source_type = 'youtube'"
        )
    if "poster_url" not in cols_video_clips:
        conn.execute("ALTER TABLE video_clips ADD COLUMN poster_url TEXT")
    if "captured_at" not in cols_video_clips:
        conn.execute("ALTER TABLE video_clips ADD COLUMN captured_at TEXT")
    if "location_label" not in cols_video_clips:
        conn.execute("ALTER TABLE video_clips ADD COLUMN location_label TEXT")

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
    # Per-track Guitar Pro 7 document (alphaTab Score) + version history (additive).
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS arrangement_track_doc (
          track_id INTEGER PRIMARY KEY REFERENCES arrangement_tracks(id) ON DELETE CASCADE,
          gp_data BLOB NOT NULL,
          size_bytes INTEGER NOT NULL DEFAULT 0,
          revision INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL,
          updated_by TEXT
        );
        CREATE TABLE IF NOT EXISTS arrangement_track_doc_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          track_id INTEGER NOT NULL REFERENCES arrangement_tracks(id) ON DELETE CASCADE,
          gp_data BLOB NOT NULL,
          size_bytes INTEGER NOT NULL DEFAULT 0,
          sha256 TEXT NOT NULL,
          revision INTEGER NOT NULL DEFAULT 0,
          author TEXT,
          label TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_track_doc_history_track ON arrangement_track_doc_history(track_id, id);
        """
    )
    cols_track_tab = {row[1] for row in conn.execute("PRAGMA table_info(arrangement_track_tab)").fetchall()}
    if "sections_json" not in cols_track_tab:
        conn.execute("ALTER TABLE arrangement_track_tab ADD COLUMN sections_json TEXT NOT NULL DEFAULT '{}'")

    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS song_tone_assets (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
          arrangement_id INTEGER REFERENCES song_arrangements(id) ON DELETE SET NULL,
          arrangement_track_id INTEGER REFERENCES arrangement_tracks(id) ON DELETE SET NULL,
          label TEXT NOT NULL,
          instrument TEXT NOT NULL DEFAULT 'guitar',
          asset_kind TEXT NOT NULL DEFAULT 'ir',
          mime_type TEXT,
          file_name TEXT,
          url TEXT NOT NULL,
          chain_json TEXT NOT NULL DEFAULT '{}',
          sim_preset TEXT,
          gain REAL NOT NULL DEFAULT 1.0,
          notes TEXT,
          source_device TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_song_tone_assets_song ON song_tone_assets(song_id)"
    )

    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS auth_sessions (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          token        TEXT NOT NULL UNIQUE,
          member_id    INTEGER NOT NULL REFERENCES band_members(id) ON DELETE CASCADE,
          created_at   TEXT NOT NULL,
          last_used_at TEXT NOT NULL,
          expires_at   TEXT NOT NULL
        )
        """
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_auth_sessions_token ON auth_sessions(token)"
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS password_reset_tokens (
          id         INTEGER PRIMARY KEY AUTOINCREMENT,
          token      TEXT NOT NULL UNIQUE,
          member_id  INTEGER NOT NULL REFERENCES band_members(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          used_at    TEXT
        )
        """
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_token ON password_reset_tokens(token)"
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS member_join_requests (
          id               INTEGER PRIMARY KEY AUTOINCREMENT,
          email            TEXT NOT NULL,
          name             TEXT,
          password_hash    TEXT NOT NULL,
          instruments_json TEXT NOT NULL DEFAULT '[]',
          status           TEXT NOT NULL DEFAULT 'pending',
          requested_at     TEXT NOT NULL,
          decided_at       TEXT
        )
        """
    )
    conn.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_member_join_requests_pending_email"
        " ON member_join_requests(email) WHERE status = 'pending'"
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS band_milestones (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          date TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS gear_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          image_url TEXT,
          created_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS instagram_media_cache (
          media_id TEXT PRIMARY KEY,
          ig_user_id TEXT NOT NULL,
          caption TEXT NOT NULL DEFAULT '',
          media_type TEXT NOT NULL DEFAULT '',
          permalink TEXT NOT NULL DEFAULT '',
          thumbnail_url TEXT,
          media_url TEXT,
          timestamp TEXT,
          synced_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_instagram_media_cache_user ON instagram_media_cache(ig_user_id)"
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS instagram_publish_staging (
          token TEXT PRIMARY KEY,
          mime_type TEXT NOT NULL,
          payload BLOB NOT NULL,
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS places (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          address TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          maps_url TEXT,
          created_at TEXT NOT NULL
        )
        """
    )

    cols_recordings = {row[1] for row in conn.execute("PRAGMA table_info(song_recordings)").fetchall()}
    if "source_type" not in cols_recordings:
        conn.execute("ALTER TABLE song_recordings ADD COLUMN source_type TEXT NOT NULL DEFAULT 'local'")
    if "drive_file_id" not in cols_recordings:
        conn.execute("ALTER TABLE song_recordings ADD COLUMN drive_file_id TEXT")
    if "section" not in cols_recordings:
        # Which song section this take covers (verse, chorus, ...) — same
        # canonical vocabulary as MusicXML measure section badges
        # (utils/section-type-label.ts), free-text so a recording made
        # before this field existed just shows unset instead of breaking.
        conn.execute("ALTER TABLE song_recordings ADD COLUMN section TEXT")

    runtime = os.environ.get("APP_RUNTIME", APP_RUNTIME).strip().lower()
    if runtime == "saas":
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS organizations (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              slug TEXT NOT NULL UNIQUE,
              name TEXT NOT NULL,
              plan_tier TEXT NOT NULL DEFAULT 'community',
              band_limit INTEGER NOT NULL DEFAULT 1,
              seat_limit_per_band INTEGER NOT NULL DEFAULT 0,
              active INTEGER NOT NULL DEFAULT 1,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS organization_members (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
              email TEXT NOT NULL,
              name TEXT,
              role TEXT NOT NULL DEFAULT 'org_admin',
              active INTEGER NOT NULL DEFAULT 1,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              UNIQUE(org_id, email)
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS organization_bands (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
              band_key TEXT NOT NULL,
              band_name TEXT NOT NULL,
              instance_url TEXT NOT NULL,
              seat_limit INTEGER NOT NULL DEFAULT 0,
              status TEXT NOT NULL DEFAULT 'pending',
              stats_json TEXT NOT NULL DEFAULT '{}',
              provisioned_at TEXT,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              UNIQUE(org_id, band_key)
            )
            """
        )

    ensure_extension_schemas(conn, runtime)


def init_db() -> None:
    """Crea y migra el esquema. gunicorn arranca varios workers y cada uno importa la app y llama
    aquí a la vez: con una base nueva, dos ALTER TABLE iguales chocaban («duplicate column name») y
    el worker que perdía tumbaba el contenedor (visto en la puerta a11y de la CI, y le pasaría al primer
    arranque de cada banda nueva). Un candado de fichero junto a la base hace que migre uno detrás de otro."""
    os.makedirs(os.path.dirname(DB_PATH) or ".", exist_ok=True)
    try:
        import fcntl
    except ImportError:  # Windows (app de escritorio): un solo proceso, no hay carrera
        _init_db()
        return
    if DB_PATH.startswith(":memory:") or DB_PATH.startswith("file::memory:"):
        _init_db()
        return
    with open(f"{DB_PATH}.init.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            _init_db()
        finally:
            fcntl.flock(lock, fcntl.LOCK_UN)


def _init_db() -> None:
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
              archived INTEGER NOT NULL DEFAULT 0,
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
              end_date TEXT,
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
            CREATE TABLE IF NOT EXISTS event_tasks (
              event_id  INTEGER NOT NULL REFERENCES events(id)  ON DELETE CASCADE,
              song_id   INTEGER NOT NULL REFERENCES songs(id)   ON DELETE CASCADE,
              task_type TEXT    NOT NULL CHECK(task_type IN ('lyrics','art','score','master')),
              PRIMARY KEY (event_id, song_id, task_type)
            );
            CREATE TABLE IF NOT EXISTS song_musicxml (
              song_id INTEGER PRIMARY KEY REFERENCES songs(id) ON DELETE CASCADE,
              musicxml TEXT NOT NULL DEFAULT '',
              updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS song_gp_file (
              song_id INTEGER PRIMARY KEY REFERENCES songs(id) ON DELETE CASCADE,
              gp_data BLOB NOT NULL,
              filename TEXT NOT NULL DEFAULT '',
              size_bytes INTEGER NOT NULL DEFAULT 0,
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
              alt_email TEXT,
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
            CREATE TABLE IF NOT EXISTS band_milestones (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              date TEXT NOT NULL,
              title TEXT NOT NULL,
              description TEXT NOT NULL DEFAULT '',
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS video_clips (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              title TEXT NOT NULL,
              url TEXT NOT NULL,
              source_type TEXT NOT NULL DEFAULT 'upload',
              clip_kind TEXT NOT NULL DEFAULT 'performance',
              created_at TEXT NOT NULL
            );
        """
        )
        migrate_schema(conn)
