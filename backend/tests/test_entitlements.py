"""Tests for seat entitlements."""
import importlib
import os
import sys
import tempfile
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]


class EntitlementsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        os.environ["RIFFBASE_DB_PATH"] = str(Path(self.tmp.name) / "riffbase.db")
        os.environ["APP_RUNTIME"] = "saas"
        os.environ["SAAS_SEAT_LIMIT"] = "2"
        if str(BACKEND_DIR) not in sys.path:
            sys.path.insert(0, str(BACKEND_DIR))
        for mod in (
            "app",
            "modules.constants",
            "modules.entitlements",
            "modules.db",
            "repositories.sqlite",
        ):
            sys.modules.pop(mod, None)
        importlib.import_module("modules.constants")
        self.ent = importlib.import_module("modules.entitlements")
        from modules.db import db, init_db

        init_db()
        self.db = db

    def tearDown(self) -> None:
        self.tmp.cleanup()
        os.environ.pop("APP_RUNTIME", None)
        os.environ.pop("SAAS_SEAT_LIMIT", None)
        # Drop the module that bound SAAS_SEAT_LIMIT at import time, so a
        # later test that imports it lazily does not keep this limit.
        sys.modules.pop("modules.entitlements", None)
        sys.modules.pop("modules.constants", None)

    def test_seat_limit_from_env(self) -> None:
        with self.db() as conn:
            self.assertEqual(self.ent.get_seat_limit(conn), 2)
            self.assertEqual(self.ent.count_active_seats(conn), 0)

    def test_no_seat_limit_without_env(self) -> None:
        os.environ.pop("SAAS_SEAT_LIMIT", None)
        sys.modules.pop("modules.entitlements", None)
        sys.modules.pop("modules.constants", None)
        importlib.import_module("modules.constants")
        ent = importlib.import_module("modules.entitlements")
        with self.db() as conn:
            self.assertIsNone(ent.get_seat_limit(conn))
            ent.assert_can_add_active_member(conn)

    def test_assert_blocks_when_full(self) -> None:
        with self.db() as conn:
            now = "2026-01-01T00:00:00Z"
            conn.execute(
                "INSERT INTO band_members (email, name, role, active, source, last_seen_at, created_at, updated_at)"
                " VALUES ('a@test.com', 'A', 'member', 1, 'manual', ?, ?, ?)",
                (now, now, now),
            )
            conn.execute(
                "INSERT INTO band_members (email, name, role, active, source, last_seen_at, created_at, updated_at)"
                " VALUES ('b@test.com', 'B', 'member', 1, 'manual', ?, ?, ?)",
                (now, now, now),
            )
            with self.assertRaises(Exception):
                self.ent.assert_can_add_active_member(conn)


if __name__ == "__main__":
    unittest.main()
